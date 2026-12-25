//! The library: one folder with database, documents and media (sections 4
//! and 9). In version 1.0 exactly one library is open at a time.
//!
//! Opening a library, in this order:
//!
//! 1. Canonicalise the folder and read `library.json` (format and version).
//! 2. Refuse links at every fixed path of the structure.
//! 3. Take the exclusive lock on `library.lock`.
//! 4. Read the import journals in `tmp/` (ADR 0019), then empty `tmp/`.
//! 5. Classify the location: WAL locally, rollback journal in sync folders
//!    and on network drives.
//! 6. Open the database, `PRAGMA quick_check`: in WAL mode table by table
//!    without the search tables (the whole database follows in the
//!    background, ADR 0020 and 0040), with a
//!    rollback journal of the whole database.
//! 7. Refuse a newer schema; before pending migrations copy the database to
//!    `backups/pre-migration/` and check the copy; then migrate.
//! 8. Remove the files of unfinished imports (their journals name them),
//!    compare the document and media folders with the database (report
//!    only).
//! 9. Fill in the bodies the search index lacks (ADR 0020).
//!
//! Each step's duration goes to the log (F-67, ADR 0040). In the background
//! the whole database is checked (WAL) and the search index merged.

pub mod layout;
pub mod lock;
pub mod maintenance;
pub mod manifest;
pub mod relocate;
pub mod timing;

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::clock::Generators;
use crate::database::search as search_rows;
use crate::database::{Database, DatabaseError, JournalMode, diagnostics};
use crate::filesystem::location::{self, StorageLocation};
use crate::security::paths::{self, PathError, SafeRoot};
use crate::services::documents::{DocumentRepository, OwnWork};
use crate::services::media::{self, MediaLibrary};
use crate::services::search::{MergeReport, SearchIndex};
use crate::services::settings::library::{
    LibrarySettings, SearchTextsRefreshed, SearchUsedBytesAfterMerge, TrashRetentionDays,
};
use crate::services::structure::{Journal, Structure};

use layout::{
    DATABASE_FILE, GUARDED_PATHS, INITIAL_DIRS, KNOWN_TOP_LEVEL, LOCK_FILE, MANIFEST_FILE,
    PRE_MIGRATION_BACKUPS_DIR, PRE_MIGRATION_BACKUPS_KEPT, SYSTEM_JUNK_FILES,
};
use lock::{LibraryLock, LockError};
use maintenance::{DocumentScan, ScanError};
use manifest::{LibraryManifest, ManifestError, MovedTo};

#[derive(Debug, thiserror::Error)]
pub enum LibraryError {
    #[error("the folder does not contain a library")]
    NotALibrary,
    #[error("library.json is invalid: {0}")]
    InvalidManifest(String),
    #[error("library format {found} is newer than the supported version {supported}")]
    FormatTooNew { found: u64, supported: u32 },
    #[error("the library is open in another instance of Project Write")]
    Locked,
    #[error("file locks are not supported at this location")]
    LockUnsupported,
    #[error("the library was moved to {}", .0.path)]
    Moved(MovedTo),
    #[error("unsafe path in the library: {0}")]
    UnsafePath(PathError),
    #[error("the library database is missing")]
    DatabaseMissing,
    #[error("the library database is damaged")]
    DatabaseDamaged,
    #[error("the backup before the migration failed: {0}")]
    BackupFailed(String),
    #[error("the folder is not empty")]
    FolderNotEmpty,
    #[error("the folder already contains a library")]
    AlreadyALibrary,
    #[error("the path is not valid Unicode")]
    NonUnicodePath,
    #[error(transparent)]
    Database(DatabaseError),
    #[error("file system error: {0}")]
    Io(#[from] io::Error),
}

impl From<PathError> for LibraryError {
    fn from(error: PathError) -> Self {
        match error {
            PathError::Io { source, .. } | PathError::Root { source } => LibraryError::Io(source),
            other => LibraryError::UnsafePath(other),
        }
    }
}

impl From<DatabaseError> for LibraryError {
    fn from(error: DatabaseError) -> Self {
        LibraryError::Database(error)
    }
}

impl From<sqlx::Error> for LibraryError {
    fn from(error: sqlx::Error) -> Self {
        LibraryError::Database(DatabaseError::Sqlx(error))
    }
}

impl From<LockError> for LibraryError {
    fn from(error: LockError) -> Self {
        match error {
            LockError::Locked => LibraryError::Locked,
            LockError::Unsupported(_) => LibraryError::LockUnsupported,
            LockError::Io(error) => LibraryError::Io(error),
        }
    }
}

impl From<ManifestError> for LibraryError {
    fn from(error: ManifestError) -> Self {
        match error {
            ManifestError::Missing => LibraryError::NotALibrary,
            ManifestError::Invalid(reason) => LibraryError::InvalidManifest(reason),
            ManifestError::TooNew { found, supported } => {
                LibraryError::FormatTooNew { found, supported }
            }
            ManifestError::Path(error) => error.into(),
            ManifestError::Io(error) => LibraryError::Io(error),
        }
    }
}

impl From<ScanError> for LibraryError {
    fn from(error: ScanError) -> Self {
        match error {
            ScanError::Path(error) => error.into(),
            ScanError::Io(error) => LibraryError::Io(error),
            ScanError::Database(error) => error.into(),
        }
    }
}

/// Options for [`Library::open`].
#[derive(Debug, Clone, Copy, Default)]
pub struct OpenOptions {
    /// Open a library although `library.json` says it was moved elsewhere.
    pub accept_moved: bool,
}

/// What happened while a library was opened or created.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpenReport {
    /// Schema version found (0 for a new database).
    pub schema_version_before: i64,
    /// Schema version after migrating.
    pub schema_version: i64,
    /// Database copy made before migrating, relative to the library.
    pub migration_backup: Option<String>,
    /// What this backup does not contain because the file was missing.
    pub migration_backup_missing: Vec<String>,
    /// Entries removed from `tmp/`.
    pub cleared_tmp_entries: usize,
    /// Result of comparing the document folders with the database.
    pub documents: DocumentScan,
}

/// An open, locked library.
#[derive(Debug)]
pub struct Library {
    root: SafeRoot,
    manifest: LibraryManifest,
    location: StorageLocation,
    database: Database,
    generators: Generators,
    write_lock: Arc<tokio::sync::Mutex<()>>,
    /// Undo journal of structural actions (ADR 0017), for this opening only.
    journal: Arc<std::sync::Mutex<Journal>>,
    /// The drafts and saves since the library was opened.
    own_work: OwnWork,
    /// Prepared media imports (ADR 0019), for this opening only.
    imports: Arc<std::sync::Mutex<media::import::Batches>>,
    /// Library exports in progress (ADR 0021), for this opening only.
    exports: crate::services::export::ExportRegistry,
    analyses: Arc<crate::services::mesh::suggestions::AnalysisRegistry>,
    /// Result of the check of the whole database (ADR 0020, decision 14).
    check: Arc<std::sync::Mutex<DatabaseCheck>>,
    /// The check running in the background; stopped when the library closes.
    check_task: std::sync::Mutex<Option<tokio::task::JoinHandle<()>>>,
    /// Reads the text of Office files (ADR 0038); woken after imports,
    /// stopped when the library closes.
    text_wake: Arc<tokio::sync::Notify>,
    text_task: std::sync::Mutex<Option<tokio::task::JoinHandle<()>>>,
    /// Merges the search index in the background (ADR 0040); stopped when
    /// the library closes.
    merge_task: std::sync::Mutex<Option<tokio::task::JoinHandle<()>>>,
    // Declared last: released after everything else.
    _lock: LibraryLock,
}

impl Library {
    /// Creates a library in `path`, which must be missing or empty.
    pub async fn create(
        path: &Path,
        generators: Generators,
    ) -> Result<(Self, OpenReport), LibraryError> {
        require_unicode(path)?;
        prepare_empty_folder(path)?;
        let root = SafeRoot::new(path)?;
        check_guarded_paths(&root)?;
        let lock = LibraryLock::acquire(&root.resolve(LOCK_FILE)?, generators.now())?;
        for dir in INITIAL_DIRS {
            root.create_dir_all(dir)?;
        }
        let location = location::classify(root.path());
        let database =
            Database::open_file(&root.resolve(DATABASE_FILE)?, location.journal_mode()).await?;
        let migrated = match database.migrate().await {
            Ok(report) => report,
            Err(error) => {
                database.close().await;
                return Err(error.into());
            }
        };
        // Written last: a folder is a library only once everything else exists.
        let manifest = LibraryManifest::new(generators.new_id(), generators.now());
        if let Err(error) = manifest.write(&root) {
            database.close().await;
            return Err(error.into());
        }
        log::info!("library {} created", manifest.id);
        let report = OpenReport {
            schema_version_before: 0,
            schema_version: migrated.version,
            migration_backup: None,
            migration_backup_missing: Vec::new(),
            cleared_tmp_entries: 0,
            documents: DocumentScan::default(),
        };
        Ok((
            {
                let library = Self::assemble(root, manifest, location, database, generators, lock);
                // A new database: nothing to check.
                *lock_check(&library.check) = DatabaseCheck::Passed;
                library.start_text_reader();
                library.start_index_merge(INDEX_MERGE_DELAY, INDEX_MERGE_INTERVAL);
                library
            },
            report,
        ))
    }

    /// Opens the library in `path`.
    pub async fn open(
        path: &Path,
        options: OpenOptions,
        generators: Generators,
    ) -> Result<(Self, OpenReport), LibraryError> {
        let mut times = timing::StepTimes::start();
        require_unicode(path)?;
        let root = SafeRoot::new(path).map_err(|error| match error {
            PathError::Root { source } if source.kind() == io::ErrorKind::NotFound => {
                LibraryError::NotALibrary
            }
            other => other.into(),
        })?;
        check_guarded_paths(&root)?;
        let mut manifest = LibraryManifest::read(&root)?;
        if let Some(moved) = &manifest.moved_to
            && !options.accept_moved
        {
            return Err(LibraryError::Moved(moved.clone()));
        }
        let lock = LibraryLock::acquire(&root.resolve(LOCK_FILE)?, generators.now())?;
        let import_journals = media::read_import_journals(&root);
        let cleared_tmp_entries = maintenance::clear_tmp(&root)?;
        times.step("folder");

        let location = location::classify(root.path());
        let database_path = root.resolve(DATABASE_FILE)?;
        if !database_path.is_file() {
            return Err(LibraryError::DatabaseMissing);
        }
        let database = Database::open_existing(&database_path, location.journal_mode())
            .await
            .map_err(|error| {
                if is_not_a_database(&error) {
                    LibraryError::DatabaseDamaged
                } else {
                    error.into()
                }
            })?;
        times.step("database");
        match Self::prepare_database(
            &root,
            &database,
            &generators,
            location.journal_mode(),
            &manifest,
        )
        .await
        {
            Ok((schema_version_before, schema_version, made)) => {
                let (migration_backup, migration_backup_missing) =
                    made.map_or((None, Vec::new()), |made| (Some(made.0), made.1));
                times.step("check and migration");
                if let Err(error) = media::recover_imports(&root, &database, &import_journals).await
                {
                    database.close().await;
                    log::error!("unfinished imports not cleaned up: {error}");
                    return Err(LibraryError::Io(io::Error::other(error.to_string())));
                }
                match media::scan_media(&root, &database).await {
                    Ok(scan)
                        if !scan.orphaned_files.is_empty() || !scan.missing_files.is_empty() =>
                    {
                        log::warn!(
                            "library {}: {} media files without database entry, {} media without file",
                            manifest.id,
                            scan.orphaned_files.len(),
                            scan.missing_files.len()
                        );
                    }
                    Ok(_) => {}
                    Err(error) => log::warn!("media folders not compared: {error}"),
                }
                times.step("media");
                let documents = match maintenance::scan_documents(&root, &database).await {
                    Ok(scan) => scan,
                    Err(error) => {
                        database.close().await;
                        return Err(error.into());
                    }
                };
                if !documents.orphaned_files.is_empty() || !documents.missing_files.is_empty() {
                    log::warn!(
                        "library {}: {} files without database entry, {} documents without file",
                        manifest.id,
                        documents.orphaned_files.len(),
                        documents.missing_files.len()
                    );
                }
                times.step("documents");
                let report = OpenReport {
                    schema_version_before,
                    schema_version,
                    migration_backup,
                    migration_backup_missing,
                    cleared_tmp_entries,
                    documents,
                };
                // The user decided to use this copy: it is not the old one any
                // more, or the next start would refuse it.
                if let Some(moved) = manifest.moved_to.take()
                    && let Err(error) = manifest.write(&root)
                {
                    log::warn!("note about the move not removed: {error}");
                    manifest.moved_to = Some(moved);
                }
                let library = Self::assemble(root, manifest, location, database, generators, lock);
                // Bodies missing from the search index (after migration 0009
                // or a rebuild) are filled in now; a failure only leaves them
                // for the next opening.
                if let Err(error) = library.search().fill_stale().await {
                    log::warn!("search index not completed: {error}");
                }
                times.step("search index");
                log::info!(
                    "library {} opened ({:?}, schema {schema_version}) in {}",
                    library.manifest.id,
                    library.journal_mode(),
                    times.summary()
                );
                library.start_text_reader();
                library.start_index_merge(INDEX_MERGE_DELAY, INDEX_MERGE_INTERVAL);
                if library.journal_mode() == JournalMode::Wal {
                    library.start_background_check(BACKGROUND_CHECK_DELAY);
                } else {
                    *lock_check(&library.check) = DatabaseCheck::Passed;
                }
                Ok((library, report))
            }
            Err(error) => {
                database.close().await;
                Err(error)
            }
        }
    }

    /// Integrity check, schema check, backup and migration.
    async fn prepare_database(
        root: &SafeRoot,
        database: &Database,
        generators: &Generators,
        journal: JournalMode,
        manifest: &LibraryManifest,
    ) -> Result<(i64, i64, Option<MigrationBackup>), LibraryError> {
        // WAL: every table but the search tables now, the whole database in
        // the background (ADR 0020, decision 14; ADR 0040, decision 5).
        // Rollback journal: a long read there holds back every write, so the
        // whole check runs now.
        let check = match journal {
            JournalMode::Wal => diagnostics::quick_check_tables(database.writer()).await,
            JournalMode::Rollback => diagnostics::quick_check(database.writer()).await,
        };
        match check {
            Ok(true) => {}
            Ok(false) => return Err(LibraryError::DatabaseDamaged),
            Err(error) => {
                let error = DatabaseError::Sqlx(error);
                return Err(if is_not_a_database(&error) {
                    LibraryError::DatabaseDamaged
                } else {
                    error.into()
                });
            }
        }
        let before = database.schema_version().await?;
        let supported = Database::supported_version();
        if before > supported {
            return Err(DatabaseError::SchemaTooNew {
                found: before,
                supported,
            }
            .into());
        }
        // `create` writes `library.json` after the schema: a library always
        // has one. An empty database is what a full disk or a broken sync
        // left; filling it would hide the loss.
        if before == 0 {
            return Err(LibraryError::DatabaseDamaged);
        }
        let backup = if before < supported {
            Some(backup_before_migration(root, database, before, generators, manifest).await?)
        } else {
            None
        };
        let migrated = database.migrate().await?;
        for dir in INITIAL_DIRS {
            root.create_dir_all(dir)?;
        }
        Ok((before, migrated.version, backup))
    }

    fn assemble(
        root: SafeRoot,
        manifest: LibraryManifest,
        location: StorageLocation,
        database: Database,
        generators: Generators,
        lock: LibraryLock,
    ) -> Self {
        Self {
            root,
            manifest,
            location,
            database,
            generators,
            write_lock: Arc::new(tokio::sync::Mutex::new(())),
            journal: Arc::new(std::sync::Mutex::new(Journal::default())),
            own_work: OwnWork::default(),
            imports: Arc::new(std::sync::Mutex::new(media::import::Batches::default())),
            exports: crate::services::export::Exports::new_registry(),
            analyses: Arc::default(),
            check: Arc::new(std::sync::Mutex::new(DatabaseCheck::Pending)),
            check_task: std::sync::Mutex::new(None),
            text_wake: Arc::new(tokio::sync::Notify::new()),
            text_task: std::sync::Mutex::new(None),
            merge_task: std::sync::Mutex::new(None),
            _lock: lock,
        }
    }

    /// The canonical library folder.
    pub fn root(&self) -> &SafeRoot {
        &self.root
    }

    pub fn path(&self) -> &Path {
        self.root.path()
    }

    pub fn manifest(&self) -> &LibraryManifest {
        &self.manifest
    }

    pub fn location(&self) -> &StorageLocation {
        &self.location
    }

    pub fn journal_mode(&self) -> JournalMode {
        self.location.journal_mode()
    }

    pub fn database(&self) -> &Database {
        &self.database
    }

    pub fn generators(&self) -> &Generators {
        &self.generators
    }

    /// The document repository of this library.
    pub fn documents(&self) -> DocumentRepository {
        DocumentRepository::new(
            self.root.clone(),
            self.database.clone(),
            self.generators.clone(),
            self.write_lock.clone(),
            self.own_work.clone(),
        )
    }

    /// Subnets, memberships and tags, with the structural undo journal.
    pub fn structure(&self) -> Structure {
        Structure::new(
            self.database.clone(),
            self.generators.clone(),
            self.write_lock.clone(),
            self.journal.clone(),
        )
    }

    /// Media: import, thumbnails, files for the media handler, trash.
    pub fn media(&self) -> MediaLibrary {
        MediaLibrary::new(
            self.root.clone(),
            self.database.clone(),
            self.generators.clone(),
            self.write_lock.clone(),
            self.imports.clone(),
            self.text_wake.clone(),
        )
    }

    /// The Mesh of this library (section 15, ADR 0022).
    pub fn mesh(&self) -> crate::services::mesh::Mesh {
        crate::services::mesh::Mesh::new(
            self.database.clone(),
            self.generators.clone(),
            self.write_lock.clone(),
            self.analyses.clone(),
        )
    }

    /// Own dictionaries, rejected autocorrections and language profiles
    /// (section 14, ADR 0025).
    pub fn language(&self) -> crate::services::language::own::OwnData {
        crate::services::language::own::OwnData::new(
            self.database.clone(),
            self.generators.clone(),
            self.write_lock.clone(),
        )
    }

    /// Exports of this library (section 21, ADR 0021).
    pub fn exports(&self) -> crate::services::export::Exports {
        crate::services::export::Exports::new(
            self.root.clone(),
            self.database.clone(),
            self.generators.clone(),
            self.exports.clone(),
        )
    }

    /// Backups of this library (section 21, ADR 0021).
    pub fn backups(&self) -> crate::services::backup::Backups {
        crate::services::backup::Backups::new(
            self.root.clone(),
            self.database.clone(),
            self.generators.clone(),
            self.write_lock.clone(),
            self.manifest.id,
            self.manifest.format_version,
        )
    }

    /// The search index (section 19, ADR 0020).
    pub fn search(&self) -> SearchIndex {
        SearchIndex::new(
            self.root.clone(),
            self.database.clone(),
            self.write_lock.clone(),
        )
    }

    /// The library-wide settings.
    pub fn settings(&self) -> LibrarySettings {
        LibrarySettings::new(self.database.clone(), self.generators.clone())
    }

    /// Work after opening (ADR 0016): documents past the retention period of
    /// the trash go for good, and so do versions past the retention rules.
    /// Failures are logged; the library stays open.
    pub async fn housekeeping(&self) {
        self.clean_up_trash().await;
        self.apply_history_retention().await;
    }

    /// The part of [`Self::housekeeping`] that changes what the lists of the
    /// start show: documents and media past the retention period of the
    /// trash go for good.
    pub async fn clean_up_trash(&self) {
        let days = match self.settings().get::<TrashRetentionDays>().await {
            Ok(days) => days,
            Err(error) => {
                log::warn!("trash retention not read: {error}");
                return;
            }
        };
        match self.documents().purge_expired(days).await {
            Ok(0) => {}
            Ok(removed) => {
                log::info!("{removed} documents removed from the trash after {days} days")
            }
            Err(error) => log::warn!("trash not cleaned up: {error}"),
        }
        match self.media().purge_expired(days).await {
            Ok(report) if report.removed > 0 || report.kept_in_use > 0 => log::info!(
                "{} media removed from the trash after {days} days, {} kept because documents use them",
                report.removed,
                report.kept_in_use
            ),
            Ok(_) => {}
            Err(error) => log::warn!("media trash not cleaned up: {error}"),
        }
    }

    /// The part of [`Self::housekeeping`] that no list of the start shows:
    /// versions past the retention rules go. The longer part in a large
    /// library (Phase 22).
    pub async fn apply_history_retention(&self) {
        match self.documents().history().apply_retention_all().await {
            Ok(0) => {}
            Ok(removed) => log::info!("{removed} old versions removed by the retention rules"),
            Err(error) => log::warn!("history retention not applied: {error}"),
        }
    }

    /// Result of the check of the whole database so far.
    pub fn database_check(&self) -> DatabaseCheck {
        *lock_check(&self.check)
    }

    /// Checks the whole database now (`PRAGMA quick_check` on a read-only
    /// connection) and repairs the search index if that is what fails: it
    /// holds nothing but data derived from the tables and files.
    pub async fn check_database(&self) -> DatabaseCheck {
        let outcome = check_whole_database(&self.database, &self.search()).await;
        *lock_check(&self.check) = outcome;
        outcome
    }

    /// Runs [`Self::check_database`] after `delay`, in the background: in WAL
    /// mode the read blocks no one. Started once per opening.
    fn start_background_check(&self, delay: std::time::Duration) {
        let database = self.database.clone();
        let search = self.search();
        let check = self.check.clone();
        let task = tokio::spawn(async move {
            tokio::time::sleep(delay).await;
            let outcome = check_whole_database(&database, &search).await;
            *lock_check(&check) = outcome;
        });
        *self
            .check_task
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(task);
    }

    /// Checks every `interval`, the first time `delay` after opening,
    /// whether the database has grown enough since the search index was
    /// last merged, and merges it then (F-66, ADR 0040 and 0041). The check
    /// reads two numbers from the database header.
    fn start_index_merge(&self, delay: std::time::Duration, interval: std::time::Duration) {
        let search = self.search();
        let settings = self.settings();
        let database = self.database.clone();
        let task = tokio::spawn(async move {
            tokio::time::sleep(delay).await;
            if let Err(error) = refresh_old_texts(&search, &settings).await {
                log::warn!("old texts of the search index not read again: {error}");
            }
            loop {
                if let Err(error) = merge_index(&search, &settings, &database, false).await {
                    log::warn!("search index not merged: {error}");
                }
                tokio::time::sleep(interval).await;
            }
        });
        *self
            .merge_task
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(task);
    }

    /// Stops merging the search index in the background, for this session
    /// of the library. The reference generator needs this: a merge in the
    /// middle of generating would make the result depend on timing.
    pub fn stop_index_merge(&self) {
        if let Some(task) = self
            .merge_task
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take()
        {
            task.abort();
        }
    }

    /// Merges the search index if the database has grown enough since the
    /// last merge, as the background task does (ADR 0041). `None`: not due.
    pub async fn merge_search_index_when_due(&self) -> Result<Option<MergeReport>, String> {
        merge_index(&self.search(), &self.settings(), &self.database, false).await
    }

    /// Merges the search index now, whatever its growth, and records the
    /// size of the database afterwards as the point the next merge
    /// measures growth from (ADR 0041).
    pub async fn merge_search_index(&self) -> Result<MergeReport, String> {
        let report = merge_index(&self.search(), &self.settings(), &self.database, true).await?;
        Ok(report.unwrap_or_default())
    }

    /// Reads the text of Office files now and after every import.
    fn start_text_reader(&self) {
        let media = self.media();
        let wake = self.text_wake.clone();
        let task = tokio::spawn(async move {
            loop {
                match media.read_office_texts().await {
                    Ok(0) => {}
                    Ok(read) => log::info!("text of {read} Office files read"),
                    Err(error) => log::warn!("text of Office files not read: {error}"),
                }
                wake.notified().await;
            }
        });
        *self
            .text_task
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(task);
    }

    /// Stops reading the text of Office files in the background, for this
    /// session of the library. The reference generator needs this: the
    /// reader takes times from the library's clock, and the generator's
    /// clock hands out a new time with every call, so the generated library
    /// would depend on when the reader ran.
    pub fn stop_text_reader(&self) {
        if let Some(task) = self
            .text_task
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take()
        {
            task.abort();
        }
    }

    /// Closes the database, then releases the lock.
    pub async fn close(self) {
        let id = self.manifest.id;
        for slot in [&self.check_task, &self.text_task, &self.merge_task] {
            if let Some(task) = slot
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .take()
            {
                task.abort();
            }
        }
        // Wait for running writes to finish.
        let _guard = self.write_lock.lock().await;
        self.database.close().await;
        log::info!("library {id} closed");
    }
}

/// Growth of the used database since the last merge that starts the next
/// one: a tenth, at least 8 MiB (ADR 0041). Edits of the reference library
/// grow it by about 23 KB each, so a merge follows every few thousand edits
/// instead of after each one.
const MERGE_GROWTH_DIVISOR: u64 = 10;
const MERGE_GROWTH_MIN_BYTES: u64 = 8 * 1024 * 1024;

/// Whether `used` bytes are enough growth over `baseline` for a merge.
pub fn merge_due(baseline: Option<u64>, used: u64) -> bool {
    match baseline {
        // Never merged (or before Phase 21): once, to learn the size.
        None => true,
        Some(baseline) => {
            let growth = (baseline / MERGE_GROWTH_DIVISOR).max(MERGE_GROWTH_MIN_BYTES);
            used > baseline.saturating_add(growth)
        }
    }
}

/// Once per library: the texts an earlier version indexed with characters
/// without width are read again.
async fn refresh_old_texts(search: &SearchIndex, settings: &LibrarySettings) -> Result<(), String> {
    let text = |error: &dyn std::fmt::Display| error.to_string();
    if settings
        .get::<SearchTextsRefreshed>()
        .await
        .map_err(|error| text(&error))?
    {
        return Ok(());
    }
    search
        .refresh_old_texts()
        .await
        .map_err(|error| text(&error))?;
    settings
        .set::<SearchTextsRefreshed>(&true)
        .await
        .map_err(|error| text(&error))
}

/// Merges the search index when `force` is set or it is due, and records
/// the used size of the database afterwards. `None`: not due.
async fn merge_index(
    search: &SearchIndex,
    settings: &LibrarySettings,
    database: &Database,
    force: bool,
) -> Result<Option<MergeReport>, String> {
    let used = |result: Result<i64, sqlx::Error>| {
        result
            .map(|bytes| u64::try_from(bytes).unwrap_or(0))
            .map_err(|error| error.to_string())
    };
    if !force {
        let baseline = settings
            .get::<SearchUsedBytesAfterMerge>()
            .await
            .map_err(|error| error.to_string())?;
        if !merge_due(
            baseline,
            used(search_rows::used_bytes(database.reader()).await)?,
        ) {
            return Ok(None);
        }
    }
    let started = std::time::Instant::now();
    let report = search.merge().await.map_err(|error| error.to_string())?;
    let after = used(search_rows::used_bytes(database.reader()).await)?;
    settings
        .set::<SearchUsedBytesAfterMerge>(&Some(after))
        .await
        .map_err(|error| error.to_string())?;
    if report.steps > 0 {
        log::info!(
            "search index merged in {} steps, {} ms",
            report.steps,
            started.elapsed().as_millis()
        );
    }
    Ok(Some(report))
}

/// After opening, the search index is first merged after this delay (after
/// the check of the whole database), then at this interval (ADR 0040).
pub const INDEX_MERGE_DELAY: std::time::Duration = std::time::Duration::from_secs(30);
pub const INDEX_MERGE_INTERVAL: std::time::Duration = std::time::Duration::from_secs(600);

/// Seconds after opening until the whole database is checked: the interface
/// loads first.
pub const BACKGROUND_CHECK_DELAY: std::time::Duration = std::time::Duration::from_secs(10);

/// Outcome of the check of the whole database (ADR 0020, decision 14).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DatabaseCheck {
    /// Not run yet (WAL: it runs in the background after opening).
    Pending,
    /// `quick_check` reported `ok`.
    Passed,
    /// It failed, the search index was rebuilt, and then it passed.
    RepairedSearchIndex,
    /// It fails with a rebuilt search index too, or could not run.
    Failed,
}

fn lock_check(check: &std::sync::Mutex<DatabaseCheck>) -> std::sync::MutexGuard<'_, DatabaseCheck> {
    check
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

async fn check_whole_database(database: &Database, search: &SearchIndex) -> DatabaseCheck {
    match diagnostics::quick_check(database.reader()).await {
        Ok(true) => return DatabaseCheck::Passed,
        Ok(false) => log::error!("database check failed; rebuilding the search index"),
        Err(error) => {
            log::error!("database check not run: {error}");
            return DatabaseCheck::Failed;
        }
    }
    if let Err(error) = search.rebuild().await {
        log::error!("search index not rebuilt: {error}");
        return DatabaseCheck::Failed;
    }
    match diagnostics::quick_check(database.reader()).await {
        Ok(true) => {
            log::warn!("search index rebuilt after a failed database check");
            DatabaseCheck::RepairedSearchIndex
        }
        Ok(false) => {
            log::error!("database check fails with a rebuilt search index too");
            DatabaseCheck::Failed
        }
        Err(error) => {
            log::error!("database check not run: {error}");
            DatabaseCheck::Failed
        }
    }
}

/// SQLite reports `SQLITE_NOTADB` (26) or `SQLITE_CORRUPT` (11) for files
/// that are damaged beyond opening.
fn is_not_a_database(error: &DatabaseError) -> bool {
    match error {
        DatabaseError::Sqlx(sqlx::Error::Database(db)) => {
            matches!(db.code().as_deref(), Some("26" | "11"))
        }
        _ => false,
    }
}

fn require_unicode(path: &Path) -> Result<(), LibraryError> {
    path.to_str()
        .map(|_| ())
        .ok_or(LibraryError::NonUnicodePath)
}

/// Creates `path` if missing; otherwise requires an empty folder. A folder
/// that holds only system files or the skeleton of an interrupted creation
/// (no `library.json` yet) counts as empty.
fn prepare_empty_folder(path: &Path) -> Result<(), LibraryError> {
    match fs::symlink_metadata(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)?;
            }
            paths::create_private_dir(path)?;
            Ok(())
        }
        Err(error) => Err(error.into()),
        Ok(metadata) if metadata.is_file() => Err(LibraryError::FolderNotEmpty),
        Ok(_) => {
            // A link to a folder is fine here: SafeRoot canonicalises it.
            for entry in fs::read_dir(path)? {
                let entry = entry?;
                let name = entry.file_name();
                let name = name.to_string_lossy();
                if name == MANIFEST_FILE {
                    return Err(LibraryError::AlreadyALibrary);
                }
                if SYSTEM_JUNK_FILES.contains(&name.as_ref()) {
                    continue;
                }
                if !KNOWN_TOP_LEVEL.contains(&name.as_ref()) || !is_skeleton(&entry.path())? {
                    return Err(LibraryError::FolderNotEmpty);
                }
            }
            Ok(())
        }
    }
}

/// Whether `path` holds nothing but empty folders and, in `database/`, the
/// database files of an interrupted creation.
fn is_skeleton(path: &Path) -> io::Result<bool> {
    let metadata = fs::symlink_metadata(path)?;
    if metadata.file_type().is_symlink() {
        return Ok(false);
    }
    if metadata.is_file() {
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default();
        let in_database_dir = path
            .parent()
            .and_then(Path::file_name)
            .is_some_and(|n| n == "database");
        return Ok(name == LOCK_FILE || (in_database_dir && name.starts_with("projectwrite.db")));
    }
    for entry in fs::read_dir(path)? {
        if !is_skeleton(&entry?.path())? {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Rejects links at every fixed path of the library structure.
fn check_guarded_paths(root: &SafeRoot) -> Result<(), LibraryError> {
    for relative in GUARDED_PATHS {
        root.resolve(relative)?;
    }
    Ok(())
}

/// A backup before a migration: its path in the library and the names of
/// what it does not contain.
type MigrationBackup = (String, Vec<String>);

/// Copies the database before a migration (section 18: "mit Sicherung
/// vorab") and checks the copy. Keeps the newest copies only.
async fn backup_before_migration(
    root: &SafeRoot,
    database: &Database,
    version: i64,
    generators: &Generators,
    manifest: &LibraryManifest,
) -> Result<MigrationBackup, LibraryError> {
    // Section 21: a full backup before every migration (ADR 0021,
    // decision 7). Nothing else runs yet, so the lock is a fresh one.
    root.create_dir_all(PRE_MIGRATION_BACKUPS_DIR)?;
    let target = root.resolve(PRE_MIGRATION_BACKUPS_DIR)?;
    let backups = crate::services::backup::Backups::new(
        root.clone(),
        database.clone(),
        generators.clone(),
        Arc::new(tokio::sync::Mutex::new(())),
        manifest.id,
        manifest.format_version,
    );
    let outcome = backups
        .create(
            &target,
            Arc::new(std::sync::atomic::AtomicBool::new(false)),
            |_| {},
        )
        .await
        .map_err(|error| LibraryError::BackupFailed(error.to_string()))?;
    // The backup is there: an old one that cannot be removed (in use, read
    // only) must not keep the library closed.
    if let Err(error) = crate::services::backup::prune(
        &target,
        manifest.id,
        PRE_MIGRATION_BACKUPS_KEPT,
        Some(&outcome.path),
    ) {
        log::warn!("old backups before migrations not removed: {error}");
    }
    if let Err(error) = prune_pre_migration_backups(root) {
        log::warn!("old database copies not removed: {error}");
    }
    let name = outcome
        .path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default()
        .to_owned();
    let relative = format!("{PRE_MIGRATION_BACKUPS_DIR}/{name}");
    log::info!("library backed up to {relative} before migrating from schema {version}");
    Ok((relative, outcome.summary.missing_names))
}

/// Database copies of versions before Phase 10 (`projectwrite-schema-*.db`):
/// the newest five stay.
fn prune_pre_migration_backups(root: &SafeRoot) -> Result<(), LibraryError> {
    let dir = root.resolve(PRE_MIGRATION_BACKUPS_DIR)?;
    let mut copies: Vec<PathBuf> = fs::read_dir(&dir)?
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|t| t.is_file()))
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name()
                .and_then(|n| n.to_str())
                .and_then(|n| n.strip_prefix("projectwrite-schema-")?.strip_suffix(".db"))
                .and_then(|n| n.split_once('-'))
                .is_some_and(|(_, stamp)| crate::services::backup::is_stamp(stamp))
        })
        .collect();
    // Names end with a fixed-width UTC time stamp: newest last after sorting
    // by that stamp.
    copies.sort_by_key(|path| {
        path.file_name()
            .and_then(|n| n.to_str())
            .and_then(|n| n.rsplit('-').next())
            .unwrap_or_default()
            .to_owned()
    });
    let excess = copies.len().saturating_sub(PRE_MIGRATION_BACKUPS_KEPT);
    for path in copies.into_iter().take(excess) {
        fs::remove_file(path)?;
    }
    Ok(())
}
