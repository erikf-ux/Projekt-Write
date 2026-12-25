//! Backups as the app makes them (section 21, ADR 0021): the target and the
//! retention, what the user sees when something is missing, and restoring
//! through the session.

mod common;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use project_write_lib::clock::{Generators, ManualClock, RandomIds, Timestamp};
use project_write_lib::error::ErrorCode;
use project_write_lib::services::backup::{self, BackupStep};
use project_write_lib::services::documents::DocumentFormat;
use project_write_lib::services::recovery::{Draft, DraftOwner};
use project_write_lib::services::session::{AppDirs, LibrarySession};
use project_write_lib::services::settings::app::AppSettingsStore;
use uuid::Uuid;

const DAY_MILLIS: i64 = 24 * 60 * 60 * 1000;

fn session_with(base: &Path, generators: Generators) -> LibrarySession {
    let dirs = AppDirs {
        config: base.join("config"),
        logs: base.join("logs"),
        documents: Some(base.join("Dokumente")),
        dictionaries: None,
    };
    let (store, outcome) = AppSettingsStore::load(&dirs.config, Timestamp::now());
    let session = LibrarySession::new(dirs, generators, Arc::new(Mutex::new(store)), &outcome);
    session.disable_automatic_backups();
    session
}

/// A session with a new library in `<base>/Dokumente/ProjectWrite`.
async fn session_with_library(base: &Path, generators: Generators) -> (LibrarySession, PathBuf) {
    fs::create_dir_all(base.join("Dokumente")).unwrap();
    let session = session_with(base, generators);
    let choice = session.default_location().unwrap();
    session.create(&choice.token, true).await.unwrap();
    let path = session.library_path().await.unwrap();
    (session, path)
}

/// The sorted names in a folder; none if it does not exist.
fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

/// The clock was half a year ahead (empty battery, wrong year) while the
/// daily backups ran; then it is right again.
#[tokio::test]
async fn the_backup_just_made_stays_after_the_clock_was_corrected() {
    let dir = common::temp_dir("pw-backup-clock-");
    let at = |iso: &str| Timestamp::parse_iso(iso).unwrap();
    let clock = Arc::new(ManualClock::new(at("2027-06-01T08:00:00Z")));
    let generators = Generators::new(clock.clone(), Arc::new(RandomIds));
    let (session, _) = session_with_library(dir.path(), generators).await;
    let target = dir.path().join("Sicherungen");
    fs::create_dir_all(&target).unwrap();
    session
        .set_backup_target(Some(target.clone()))
        .await
        .unwrap();
    for _ in 0..7 {
        session.create_backup(|_| {}).await.unwrap();
        clock.advance(DAY_MILLIS);
    }
    clock.set(at("2026-12-01T08:00:00Z"));
    for _ in 0..7 {
        session.create_backup(|_| {}).await.unwrap();
        clock.advance(DAY_MILLIS);
        assert_eq!(names(&target).len(), 7);
    }
    session.close().await;
    // The backups of the wrong time went first, the oldest of them before
    // the others, none of the right time.
    let kept = names(&target);
    for day in 1..=7 {
        let stamp = format!("-202612{day:02}T");
        assert!(kept.iter().any(|name| name.contains(&stamp)), "{kept:?}");
    }
}

/// ADR 0021, decision 7: the app removes only files of its name pattern.
#[test]
fn retention_never_touches_files_the_user_named() {
    let dir = common::temp_dir("pw-backup-named-");
    let id = Uuid::new_v4();
    let id8 = id.simple().to_string()[..8].to_owned();
    let of_the_user = [
        format!("projectwrite-{id8}-20260101T100000000Z - Kopie.pwbackup"),
        format!("projectwrite-{id8}-20260101T100000000Z (1).pwbackup"),
        format!("projectwrite-{id8}-1.pwbackup"),
        format!("projectwrite-{id8}-Abgabe Masterarbeit.pwbackup"),
        format!("projectwrite-{id8}-Abgabe.pwbackup.part"),
    ];
    for name in &of_the_user {
        fs::write(dir.path().join(name), b"kept by hand").unwrap();
    }
    for day in 1..=9 {
        let name = format!("projectwrite-{id8}-202611{day:02}T100000000Z.pwbackup");
        fs::write(dir.path().join(name), b"daily").unwrap();
    }
    assert_eq!(backup::prune(dir.path(), id, 7, None).unwrap(), 2);
    assert_eq!(backup::remove_partial(dir.path(), id).unwrap(), 0);
    let left = names(dir.path());
    for name in &of_the_user {
        assert!(left.contains(name), "{name} was removed");
    }
    // They do not take the place of a daily backup either.
    assert_eq!(left.len(), of_the_user.len() + 7);
}

/// Stage 5 through the session: the open library stays the open one until
/// the interface has saved what is open in it, and "Abbrechen" stops a check
/// and a restore without leaving anything behind.
#[tokio::test]
async fn restoring_can_be_cancelled_and_switches_the_library_only_when_asked() {
    let dir = common::temp_dir("pw-backup-restore-");
    let (session, old) = session_with_library(dir.path(), Generators::system()).await;
    let session = Arc::new(session);
    let summary = session.create_backup(|_| {}).await.unwrap();
    let made = backup::own_backups(
        &old.join("backups"),
        Uuid::parse_str(&summary.library_id).unwrap(),
    )
    .unwrap()
    .remove(0);
    let parent = dir.path().join("Ziel");
    fs::create_dir_all(&parent).unwrap();

    let stop = Arc::clone(&session);
    let error = session
        .restore_backup(&made, &parent, move |_| {
            assert!(stop.cancel_backup());
        })
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::BackupCancelled);
    assert!(names(&parent).is_empty(), "{:?}", names(&parent));
    assert!(session.open_restored().await.is_err());

    let checking = session.start_unpacking();
    let stop = Arc::clone(&session);
    let scratch = dir.path().join("Prüfung");
    fs::create_dir_all(&scratch).unwrap();
    let result = backup::check_summary(
        &made,
        &scratch,
        Some(checking.cancel()),
        Arc::new(move |_| {
            stop.cancel_backup();
        }),
    )
    .await;
    assert!(matches!(result, Err(backup::BackupError::Cancelled)));
    drop(checking);
    assert!(names(&scratch).is_empty());
    assert!(!session.cancel_backup(), "nothing runs any more");

    session
        .restore_backup(&made, &parent, |_| {})
        .await
        .unwrap();
    assert_eq!(session.library_path().await.unwrap(), old);
    session.open_restored().await.unwrap();
    assert!(session.library_path().await.unwrap().starts_with(&parent));
    session.close().await;
}

/// Adds two documents and takes the file of "Verloren" away, as a virus
/// scanner or a sync client does.
async fn lose_a_document(session: &LibrarySession, library: &Path) {
    let lost = session
        .with_documents(|documents| async move {
            documents
                .create("Kapitel", DocumentFormat::Md, b"# Text\n")
                .await
                .unwrap();
            Ok(documents
                .create("Verloren", DocumentFormat::Md, b"# Weg\n")
                .await
                .unwrap()
                .id)
        })
        .await
        .unwrap();
    fs::remove_file(library.join(DocumentFormat::Md.relative_path(lost))).unwrap();
}

/// One lost file does not cost the backup of all the others; the backup
/// names it, also when it is checked later.
#[tokio::test]
async fn a_missing_file_is_named_and_does_not_stop_the_backup() {
    let dir = common::temp_dir("pw-backup-missing-");
    let (session, path) = session_with_library(dir.path(), Generators::system()).await;
    lose_a_document(&session, &path).await;
    let made = session.create_backup(|_| {}).await.unwrap();
    assert_eq!((made.documents, made.missing), (1, 1));
    assert_eq!(made.missing_names, ["Verloren"]);

    let file = backup::own_backups(
        &path.join("backups"),
        Uuid::parse_str(&made.library_id).unwrap(),
    )
    .unwrap()
    .remove(0);
    let scratch = dir.path().join("Prüfung");
    fs::create_dir_all(&scratch).unwrap();
    let checked = backup::check_summary(&file, &scratch, None, Arc::new(|_| {}))
        .await
        .unwrap();
    assert_eq!(checked, made);
    // What is there can be restored.
    let parent = dir.path().join("Ziel");
    fs::create_dir_all(&parent).unwrap();
    session
        .restore_backup(&file, &parent, |_| {})
        .await
        .unwrap();
    let status = serde_json::to_value(session.open_restored().await.unwrap()).unwrap();
    assert_eq!(status["library"]["notes"]["missingFiles"], 1);
    session.close().await;
}

/// The chosen drive is not connected: the settings and the automatic backup
/// at start say so, with the folder; the backup goes into the library.
#[tokio::test]
async fn a_backup_target_that_is_gone_is_named() {
    let dir = common::temp_dir("pw-backup-stick-");
    let (session, path) = session_with_library(dir.path(), Generators::system()).await;
    let stick = dir.path().join("STICK");
    fs::create_dir_all(&stick).unwrap();
    let overview = session
        .set_backup_target(Some(stick.clone()))
        .await
        .unwrap();
    assert_eq!(overview.missing_target, None);
    fs::remove_dir_all(&stick).unwrap();
    let overview = session.backup_overview().await.unwrap();
    assert!(overview.default_target);
    let named = overview.missing_target.unwrap();
    assert!(named.ends_with("STICK"), "{named}");
    lose_a_document(&session, &path).await;
    session.close().await;
    drop(session);

    // The next start.
    let session = session_with(dir.path(), Generators::system());
    session.enable_automatic_backups(Duration::ZERO);
    let (sender, mut receiver) = tokio::sync::mpsc::unbounded_channel();
    session.on_automatic_backup(Arc::new(move |result| {
        let _ = sender.send(result);
    }));
    session.open_configured().await;
    let told = tokio::time::timeout(Duration::from_secs(20), receiver.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(told.missing_target, Some(named));
    assert_eq!(told.missing_names, ["Verloren"]);
    assert_eq!(told.error, None);
    assert_eq!(names(&path.join("backups")).len(), 1);
    session.close().await;
}

/// ADR 0021, addendum to decision 7: while the snapshot holds the write lock,
/// saves wait, but recovery drafts go on. The callback stands for a snapshot
/// that takes long: without hard links (FAT32, many network drives) every
/// document and medium is copied under the lock.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn drafts_are_written_while_a_save_waits_for_the_snapshot() {
    let dir = common::temp_dir("pw-backup-snapshot-");
    let (session, path) = session_with_library(dir.path(), Generators::system()).await;
    let session = Arc::new(session);
    let id = session
        .with_documents(|documents| async move {
            Ok(documents
                .create("Offen", DocumentFormat::Md, b"Anfang\n")
                .await
                .unwrap()
                .id)
        })
        .await
        .unwrap();

    let (started, has_started) = std::sync::mpsc::channel::<()>();
    let (go_on, may_go_on) = std::sync::mpsc::channel::<()>();
    let started = Mutex::new(started);
    let may_go_on = Mutex::new(may_go_on);
    let backup = tokio::spawn({
        let session = session.clone();
        async move {
            session
                .create_backup(move |progress| {
                    if progress.step == BackupStep::Snapshot {
                        started.lock().unwrap().send(()).unwrap();
                        let _ = may_go_on.lock().unwrap().recv();
                    }
                })
                .await
        }
    });
    tokio::task::spawn_blocking(move || has_started.recv().unwrap())
        .await
        .unwrap();
    let save = tokio::spawn({
        let session = session.clone();
        async move {
            session
                .with_documents(|documents| async move {
                    Ok(documents.save(id, b"Anfang, weiter\n").await.is_ok())
                })
                .await
        }
    });
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(!save.is_finished(), "the save waits for the snapshot");

    let written = tokio::time::timeout(
        Duration::from_secs(3),
        session.with_drafts(|documents| async move {
            let meta = documents.get(id).await.unwrap().unwrap();
            let draft = Draft::new(
                DraftOwner::Library {
                    document_id: id.hyphenated().to_string(),
                },
                meta.format,
                Timestamp::now().to_iso(),
                "Anfang, weiter und weiter\n".to_owned(),
            );
            documents.drafts().write(&draft).unwrap();
            Ok(())
        }),
    )
    .await;
    go_on.send(()).unwrap();
    backup.await.unwrap().unwrap();
    assert!(save.await.unwrap().unwrap());
    written.expect("the draft waited too").unwrap();
    assert_eq!(names(&path.join("recovery")).len(), 1);

    // A closed library takes no drafts any more.
    session.close().await;
    let closed = session.with_drafts(|_| async { Ok(()) }).await;
    assert_eq!(closed.unwrap_err().code, ErrorCode::LibraryNotOpen);
}

/// The restored library gets a place of its own: not in the open library,
/// not in another one.
#[tokio::test]
async fn a_backup_is_not_restored_into_a_library() {
    let dir = common::temp_dir("pw-backup-inside-");
    let (session, path) = session_with_library(dir.path(), Generators::system()).await;
    let summary = session.create_backup(|_| {}).await.unwrap();
    let made = backup::own_backups(
        &path.join("backups"),
        Uuid::parse_str(&summary.library_id).unwrap(),
    )
    .unwrap()
    .remove(0);
    for parent in [path.clone(), path.join("backups"), path.join("documents")] {
        let error = session
            .restore_backup(&made, &parent, |_| {})
            .await
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::BackupTargetInsideLibrary);
    }
    session.close().await;
}

/// The archive of a backup whose "pictures" are 512 MiB of zeros.
fn bomb(good: &Path, bomb: &Path) {
    use std::io::{Read as _, Write as _};
    const SIZE: usize = 256 * 1024 * 1024;
    let mut zip = zip::ZipArchive::new(fs::File::open(good).unwrap()).unwrap();
    let mut read = |name: &str| {
        let mut data = Vec::new();
        zip.by_name(name).unwrap().read_to_end(&mut data).unwrap();
        data
    };
    let mut manifest: serde_json::Value = serde_json::from_slice(&read("manifest.json")).unwrap();
    let zeros = vec![0u8; SIZE];
    let sha = project_write_lib::services::documents::sha256_hex(&zeros);
    let names: Vec<String> = (0..2)
        .map(|_| format!("media/images/{}.png", Uuid::new_v4().hyphenated()))
        .collect();
    for name in &names {
        manifest["files"]
            .as_array_mut()
            .unwrap()
            .push(serde_json::json!({ "path": name, "size": SIZE, "sha256": sha }));
    }
    let mut out = zip::ZipWriter::new(fs::File::create(bomb).unwrap());
    let options = zip::write::SimpleFileOptions::default();
    let mut add = |name: &str, data: &[u8]| {
        out.start_file(name, options).unwrap();
        out.write_all(data).unwrap();
    };
    add("manifest.json", &serde_json::to_vec(&manifest).unwrap());
    for name in ["library.json", "database/projectwrite.db"] {
        add(name, &read(name));
    }
    for name in &names {
        add(name, &zeros);
    }
    out.finish().unwrap();
}

/// Section 20: the unpacked size is limited in total, not only per file.
#[tokio::test]
async fn a_compression_bomb_is_neither_checked_nor_restored() {
    let dir = common::temp_dir("pw-backup-bomb-");
    let (session, path) = session_with_library(dir.path(), Generators::system()).await;
    session.create_backup(|_| {}).await.unwrap();
    let backups = path.join("backups");
    let good = backups.join(&names(&backups)[0]);
    let file = dir.path().join("bombe.pwbackup");
    bomb(&good, &file);
    let parent = dir.path().join("Ziel");
    fs::create_dir_all(&parent).unwrap();
    let error = session
        .restore_backup(&file, &parent, |_| {})
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::BackupTooLarge);
    assert!(names(&parent).is_empty());
    let scratch = dir.path().join("Prüfung");
    fs::create_dir_all(&scratch).unwrap();
    let checked = backup::check_summary(&file, &scratch, None, Arc::new(|_| {})).await;
    assert!(matches!(checked, Err(backup::BackupError::TooLarge)));
    session.close().await;
}

/// Review of phase 24 (R2-2): a backup without the lost file must not push
/// out the last backup that still holds it. Before the warning can be read
/// the only copy is gone (here with "keep 1"; with the default of 7 the
/// daily backups do it within a week).
#[tokio::test]
async fn the_last_backup_that_holds_a_lost_document_stays() {
    let dir = common::temp_dir("pw-backup-lost-");
    let (session, path) = session_with_library(dir.path(), Generators::system()).await;
    session.set_backup_options(None, Some(1)).await.unwrap();
    let id = session
        .with_documents(|documents| async move {
            Ok(documents
                .create("Roman", DocumentFormat::Md, b"# Mein Roman\n")
                .await
                .unwrap()
                .id)
        })
        .await
        .unwrap();
    let complete = session.create_backup(|_| {}).await.unwrap();
    assert_eq!((complete.documents, complete.missing), (1, 0));
    // A sync client or a virus scanner takes the file away.
    fs::remove_file(path.join(DocumentFormat::Md.relative_path(id))).unwrap();
    let made = session.create_backup(|_| {}).await.unwrap();
    assert_eq!((made.documents, made.missing), (0, 1));

    let scratch = dir.path().join("Prüfung");
    fs::create_dir_all(&scratch).unwrap();
    let mut documents = Vec::new();
    for file in backup::own_backups(
        &path.join("backups"),
        Uuid::parse_str(&made.library_id).unwrap(),
    )
    .unwrap()
    {
        let checked = backup::check_summary(&file, &scratch, None, Arc::new(|_| {}))
            .await
            .unwrap();
        documents.push(checked.documents);
    }
    session.close().await;
    assert!(
        documents.contains(&1),
        "no backup holds the document any more: {documents:?}"
    );
}
