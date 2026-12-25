//! Recovery drafts (stage 2, "Absturz"; section 9; ADR 0016, decisions 8
//! and 9).
//!
//! While a tab holds changes that are not saved, the frontend sends its
//! text here at least once per second; Rust writes it atomically to
//! `recovery/<key>.json`: in the library for its documents, beside
//! `settings.json` for external files, which belong to no library. A hard
//! crash therefore loses at most about a second of typing. Saving or
//! discarding the tab removes the draft. After the next start the drafts
//! that still differ from the saved state are offered for restoring.
//!
//! A draft an earlier run left behind is the only copy of its text until the
//! user decides ("Wiederherstellen", "Verwerfen"). The run that follows
//! writes drafts of the same tabs: the old one then gets a number
//! (`<key>.1.json`), and saving a tab removes only the draft of this run.
//!
//! Drafts of external files keep the path of the file inside the draft (it
//! never reaches the frontend). Like the documents, drafts are not
//! encrypted (section 20).

use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::filesystem::atomic;
use crate::services::documents::{DocumentFormat, MAX_DOCUMENT_BYTES};
use crate::services::encoding::{LineEnding, TextEncoding};
use crate::services::session::lock;

/// Folder of the drafts inside the library and beside the app settings.
pub const RECOVERY_DIR: &str = "recovery";
const DRAFT_FORMAT_VERSION: u32 = 1;
/// Largest draft file read back (text plus a little JSON).
const MAX_DRAFT_BYTES: u64 = MAX_DOCUMENT_BYTES * 2 + 64 * 1024;

/// What a draft belongs to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DraftOwner {
    Library { document_id: String },
    External { path: String },
}

/// One draft file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub format_version: u32,
    pub owner: DraftOwner,
    /// Library documents: the title (since Phase 24).
    pub title: Option<String>,
    pub format: DocumentFormat,
    /// External files: how the text is written back.
    pub encoding: Option<TextEncoding>,
    pub line_ending: Option<LineEnding>,
    /// SHA-256 of the saved state the changes started from.
    pub base_sha256: Option<String>,
    pub updated_at: String,
    /// Text with LF line ends; `.pwrite`: the editor content as JSON.
    pub text: String,
}

impl Draft {
    pub fn new(
        owner: DraftOwner,
        format: DocumentFormat,
        updated_at: String,
        text: String,
    ) -> Self {
        Self {
            format_version: DRAFT_FORMAT_VERSION,
            owner,
            title: None,
            format,
            encoding: None,
            line_ending: None,
            base_sha256: None,
            updated_at,
            text,
        }
    }

    /// The file name key of the draft.
    pub fn key(&self) -> String {
        match &self.owner {
            DraftOwner::Library { document_id } => document_id.clone(),
            DraftOwner::External { path } => external_key(Path::new(path)),
        }
    }
}

/// The key of a library document's draft.
pub fn library_key(id: Uuid) -> String {
    id.hyphenated().to_string()
}

/// The key of an external file's draft: `ext-` and the start of the SHA-256
/// of its path.
pub fn external_key(path: &Path) -> String {
    let hash = Sha256::digest(path.to_string_lossy().as_bytes());
    let hex: String = hash[..16]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    format!("ext-{hex}")
}

/// The key without the number of a draft that was put aside.
fn tab_key(key: &str) -> &str {
    match key.split_once('.') {
        Some((tab, number)) if number.parse::<u32>().is_ok_and(|n| n.to_string() == number) => tab,
        _ => key,
    }
}

/// Whether `key` is a key this module writes (no path parts).
pub fn valid_key(key: &str) -> bool {
    let key = tab_key(key);
    if let Some(hex) = key.strip_prefix("ext-") {
        return hex.len() == 32 && hex.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    }
    Uuid::try_parse(key).is_ok_and(|id| id.hyphenated().to_string() == key)
}

/// Whether a valid key belongs to an external file.
pub fn is_external_key(key: &str) -> bool {
    key.starts_with("ext-")
}

#[derive(Debug, thiserror::Error)]
pub enum RecoveryError {
    #[error("no draft with this key")]
    NotFound,
    #[error("draft is too large")]
    TooLarge,
    #[error("draft is not readable: {0}")]
    Invalid(String),
    #[error("file error: {0}")]
    Io(#[from] io::Error),
}

/// What this run has written. Shared by all [`Drafts`] of one folder.
#[derive(Debug, Clone, Default)]
pub struct OwnDrafts(Arc<Mutex<Own>>);

#[derive(Debug, Default)]
struct Own {
    /// The names this run has written drafts under, with the name an older
    /// draft got that lay there.
    names: HashMap<String, Option<String>>,
    /// The name of the draft a tab has now, by its key and the tab: after
    /// "Speichern unter" two tabs can stand for one file.
    tabs: HashMap<(String, String), String>,
}

/// The drafts in one folder.
#[derive(Debug, Clone)]
pub struct Drafts {
    dir: PathBuf,
    own: OwnDrafts,
}

impl Drafts {
    /// `dir` is a `recovery/` folder (created when needed).
    pub fn new(dir: PathBuf, own: OwnDrafts) -> Self {
        Self { dir, own }
    }

    fn path(&self, key: &str) -> Result<PathBuf, RecoveryError> {
        if !valid_key(key) {
            return Err(RecoveryError::NotFound);
        }
        Ok(self.dir.join(format!("{key}.json")))
    }

    fn store(&self, key: &str, draft: &Draft) -> Result<(), RecoveryError> {
        if draft.text.len() as u64 > MAX_DOCUMENT_BYTES {
            return Err(RecoveryError::TooLarge);
        }
        fs::create_dir_all(&self.dir)?;
        let data =
            serde_json::to_vec(draft).map_err(|error| RecoveryError::Invalid(error.to_string()))?;
        atomic::write_atomic(&self.path(key)?, &data)?;
        Ok(())
    }

    /// Writes the draft of a document that has one tab at most.
    pub fn write(&self, draft: &Draft) -> Result<(), RecoveryError> {
        self.write_for(draft, "")
    }

    /// Writes the draft of `tab` atomically, replacing the previous one it
    /// wrote. One of an earlier run is put aside; while another tab has a
    /// draft of the same file, this one gets a name of its own.
    pub fn write_for(&self, draft: &Draft, tab: &str) -> Result<(), RecoveryError> {
        let key = draft.key();
        let mut own = lock(&self.own.0);
        let of_tab = (key.clone(), tab.to_owned());
        let name = if let Some(name) = own.tabs.get(&of_tab) {
            name.clone()
        } else {
            let name = if own.tabs.values().any(|name| *name == key) {
                self.free_number(&key, &own)?
            } else {
                key
            };
            if !own.names.contains_key(&name) {
                let aside = if self.path(&name)?.try_exists()? {
                    let aside = self.free_number(&name, &own)?;
                    fs::rename(self.path(&name)?, self.path(&aside)?)?;
                    Some(aside)
                } else {
                    None
                };
                own.names.insert(name.clone(), aside);
            }
            own.tabs.insert(of_tab, name.clone());
            name
        };
        self.store(&name, draft)
    }

    /// As [`Drafts::discard_for`], for a document that has one tab at most.
    pub fn discard(&self, key: &str) -> Result<(), RecoveryError> {
        self.discard_for(key, "")
    }

    /// `tab` was saved or its changes discarded: the draft it wrote in this
    /// run goes. One of an earlier run stays until the user decides.
    pub fn discard_for(&self, key: &str, tab: &str) -> Result<(), RecoveryError> {
        let mut own = lock(&self.own.0);
        let of_tab = (key.to_owned(), tab.to_owned());
        if let Some(name) = own.tabs.get(&of_tab) {
            // The name stays known: a list may still name the older draft by it.
            remove_file(&self.path(name)?)?;
            own.tabs.remove(&of_tab);
        }
        Ok(())
    }

    /// The first name `<key>.<number>` nothing has or had in this run.
    fn free_number(&self, key: &str, own: &Own) -> Result<String, RecoveryError> {
        let mut number = 1_u32;
        loop {
            let name = format!("{key}.{number}");
            let known = own.names.contains_key(&name)
                || own.names.values().flatten().any(|aside| *aside == name);
            if !known && !self.path(&name)?.try_exists()? {
                return Ok(name);
            }
            number += 1;
        }
    }

    /// Where a draft listed as `key` lies now: a tab may have needed its name
    /// since.
    fn current_name(&self, key: &str) -> Result<String, RecoveryError> {
        match lock(&self.own.0).names.get(key) {
            Some(Some(aside)) => Ok(aside.clone()),
            Some(None) => Err(RecoveryError::NotFound),
            None => Ok(key.to_owned()),
        }
    }

    /// Reads a draft from the list of [`Drafts::left_behind`].
    pub fn read(&self, key: &str) -> Result<Draft, RecoveryError> {
        self.load(&self.current_name(key)?)
    }

    fn load(&self, name: &str) -> Result<Draft, RecoveryError> {
        let path = self.path(name)?;
        let data = match atomic::read_limited(&path, MAX_DRAFT_BYTES) {
            Ok(data) => data,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                return Err(RecoveryError::NotFound);
            }
            Err(error) => return Err(error.into()),
        };
        let draft: Draft = serde_json::from_slice(&data)
            .map_err(|error| RecoveryError::Invalid(error.to_string()))?;
        if draft.key() != tab_key(name) {
            return Err(RecoveryError::Invalid("key does not match".to_owned()));
        }
        Ok(draft)
    }

    /// Removes a draft from the list of [`Drafts::left_behind`]; a missing
    /// one is fine.
    pub fn remove(&self, key: &str) -> Result<(), RecoveryError> {
        match self.current_name(key) {
            Ok(name) => remove_file(&self.path(&name)?),
            Err(RecoveryError::NotFound) => Ok(()),
            Err(error) => Err(error),
        }
    }

    /// Removes every draft of a document, whoever wrote it (it is gone for
    /// good).
    pub fn forget(&self, key: &str) -> Result<(), RecoveryError> {
        self.discard(key)?;
        for name in self.names().iter().filter(|name| tab_key(name) == key) {
            remove_file(&self.path(name)?)?;
        }
        Ok(())
    }

    /// Takes in a draft that was left behind in another folder.
    pub fn take_in(&self, draft: &Draft) -> Result<(), RecoveryError> {
        if self.left_behind().iter().any(|(_, known)| known == draft) {
            return Ok(());
        }
        let key = draft.key();
        let own = lock(&self.own.0);
        let name = if own.names.contains_key(&key) || self.path(&key)?.try_exists()? {
            self.free_number(&key, &own)?
        } else {
            key
        };
        self.store(&name, draft)
    }

    /// The names of all draft files. Files that are not drafts are left out.
    fn names(&self) -> Vec<String> {
        let Ok(entries) = fs::read_dir(&self.dir) else {
            return Vec::new();
        };
        entries
            .filter_map(Result::ok)
            .filter_map(|entry| {
                let name = entry
                    .file_name()
                    .to_str()?
                    .strip_suffix(".json")?
                    .to_owned();
                valid_key(&name).then_some(name)
            })
            .collect()
    }

    /// The readable drafts earlier runs left behind with their keys, newest
    /// change first. Unreadable ones are logged and stay.
    pub fn left_behind(&self) -> Vec<(String, Draft)> {
        let mut names = self.names();
        {
            let own = lock(&self.own.0);
            names.retain(|name| !own.names.contains_key(name));
        }
        let mut drafts: Vec<(String, Draft)> = names
            .into_iter()
            .filter_map(|name| match self.load(&name) {
                Ok(draft) => Some((name, draft)),
                Err(error) => {
                    log::warn!("recovery draft {name} not readable: {error}");
                    None
                }
            })
            .collect();
        drafts.sort_by(|(_, a), (_, b)| b.updated_at.cmp(&a.updated_at));
        drafts
    }
}

fn remove_file(path: &Path) -> Result<(), RecoveryError> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir() -> tempfile::TempDir {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target");
        fs::create_dir_all(&root).unwrap();
        tempfile::Builder::new()
            .prefix("pw-recovery-")
            .tempdir_in(root)
            .unwrap()
    }

    /// The drafts as a new run of the app sees them.
    fn next_run(dir: &tempfile::TempDir) -> Drafts {
        Drafts::new(dir.path().join(RECOVERY_DIR), OwnDrafts::default())
    }

    fn library_draft(id: Uuid, minute: u32, text: &str) -> Draft {
        Draft::new(
            DraftOwner::Library {
                document_id: library_key(id),
            },
            DocumentFormat::Md,
            format!("2026-11-05T10:{minute:02}:00.000Z"),
            text.to_owned(),
        )
    }

    fn external_draft(minute: u32, text: &str) -> Draft {
        let mut draft = Draft::new(
            DraftOwner::External {
                path: "/home/a/Brief.txt".to_owned(),
            },
            DocumentFormat::Txt,
            format!("2026-11-05T10:{minute:02}:00.000Z"),
            text.to_owned(),
        );
        draft.encoding = Some(TextEncoding::Windows1252);
        draft
    }

    fn texts(drafts: &Drafts) -> Vec<String> {
        drafts
            .left_behind()
            .into_iter()
            .map(|(_, draft)| draft.text)
            .collect()
    }

    #[test]
    fn drafts_are_written_and_listed_read_and_removed_in_the_next_run() {
        let dir = dir();
        let first = next_run(&dir);
        assert!(first.left_behind().is_empty());
        let library = library_draft(Uuid::new_v4(), 1, "Ungespeichert\n");
        let external = external_draft(2, "Größe\n");
        first.write(&library).unwrap();
        first.write(&external).unwrap();
        // The drafts of the open tabs are not left behind.
        assert!(first.left_behind().is_empty());

        let second = next_run(&dir);
        assert_eq!(
            second.left_behind(),
            [
                (external.key(), external.clone()),
                (library.key(), library.clone())
            ]
        );
        assert!(is_external_key(&external.key()) && !is_external_key(&library.key()));
        assert_eq!(second.read(&library.key()).unwrap(), library);
        second.remove(&library.key()).unwrap();
        second.remove(&library.key()).unwrap();
        assert_eq!(texts(&second), ["Größe\n"]);
    }

    #[test]
    fn a_run_replaces_and_discards_only_its_own_drafts() {
        let dir = dir();
        let id = Uuid::new_v4();
        let key = library_key(id);
        for (minute, text) in [(1, "erster Absturz"), (2, "zweiter Absturz")] {
            let run = next_run(&dir);
            run.write(&library_draft(id, minute, "Anfang")).unwrap();
            run.write(&library_draft(id, minute, text)).unwrap();
        }

        let run = next_run(&dir);
        let listed: Vec<String> = run.left_behind().into_iter().map(|(key, _)| key).collect();
        // Nothing of this run yet: saving leaves the others alone.
        run.discard(&key).unwrap();
        assert_eq!(texts(&run), ["zweiter Absturz", "erster Absturz"]);
        // Writing takes the name of the newest one, which is still found.
        run.write(&library_draft(id, 3, "neu getippt")).unwrap();
        assert_eq!(texts(&run), ["zweiter Absturz", "erster Absturz"]);
        assert_eq!(run.read(&listed[0]).unwrap().text, "zweiter Absturz");
        run.discard(&key).unwrap();
        assert_eq!(texts(&run), ["zweiter Absturz", "erster Absturz"]);
        assert_eq!(run.read(&listed[0]).unwrap().text, "zweiter Absturz");

        run.write(&library_draft(id, 4, "noch neuer")).unwrap();
        run.remove(&listed[1]).unwrap();
        assert_eq!(texts(&run), ["zweiter Absturz"]);
        assert_eq!(texts(&next_run(&dir)), ["noch neuer", "zweiter Absturz"]);
        // The document is gone for good, so are all its drafts.
        run.forget(&key).unwrap();
        assert!(next_run(&dir).left_behind().is_empty());
    }

    #[test]
    fn drafts_of_another_folder_are_taken_in_beside_the_own_ones() {
        let dir = dir();
        let run = next_run(&dir);
        run.write(&external_draft(5, "offener Tab")).unwrap();
        let older = external_draft(1, "aus der Bibliothek");
        run.take_in(&older).unwrap();
        run.take_in(&older).unwrap();
        assert_eq!(texts(&run), ["aus der Bibliothek"]);
        run.discard(&older.key()).unwrap();
        assert_eq!(texts(&next_run(&dir)), ["aus der Bibliothek"]);
    }

    #[test]
    fn keys_cannot_name_other_files() {
        let drafts = next_run(&dir());
        let id = "1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c";
        for key in [
            "../library",
            "ext-zz",
            "ext-",
            "a/b",
            "1F8A9A4E-6C39-4D6B-9B7E-6C0F5D2A1B3C",
            &format!("{id}.x"),
            &format!("{id}.+1"),
            &format!("{id}.01"),
            &format!("{id}.1.1"),
            &format!("{id}./../library"),
        ] {
            assert!(!valid_key(key), "{key}");
            assert!(matches!(drafts.read(key), Err(RecoveryError::NotFound)));
        }
        assert!(valid_key(&external_key(Path::new("/x"))));
        assert!(valid_key(&format!("{id}.1")) && valid_key(&format!("{id}.12")));
    }
}
