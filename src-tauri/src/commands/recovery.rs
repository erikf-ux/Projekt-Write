//! Recovery commands (stage 2, "Absturz"; ADR 0016, decisions 8 and 9):
//! write and discard the draft of a tab, list the drafts after a start,
//! restore or drop them.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::State;
use ts_rs::TS;
use uuid::Uuid;

use crate::commands::documents::{DocumentSummary, document_error};
use crate::commands::external::external_error;
use crate::commands::input::{EmptyRequest, Input, Validate};
use crate::error::{CommandError, ErrorCode};
use crate::services::documents::{
    DocumentError, DocumentFormat, DocumentRepository, MAX_DOCUMENT_BYTES, sha256_hex,
};
use crate::services::encoding::{self, LineEnding, TextEncoding};
use crate::services::external::{ExternalFileInfo, ExternalFiles, kind_of_path};
use crate::services::locale::Locale;
use crate::services::pwrite;
use crate::services::recovery::{
    Draft, DraftOwner, Drafts, RecoveryError, external_key, is_external_key, library_key, valid_key,
};
use crate::state::AppState;

/// The tab a draft belongs to.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub enum DraftTarget {
    /// A library document by its id.
    Library { id: String },
    /// An external file by its session id.
    External { id: String },
}

impl DraftTarget {
    fn validate(&self) -> Result<(), CommandError> {
        match self {
            DraftTarget::Library { id } => Uuid::try_parse(id)
                .ok()
                .filter(|uuid| uuid.hyphenated().to_string() == *id)
                .map(|_| ())
                .ok_or_else(|| CommandError::invalid_input("id", "not a document id")),
            DraftTarget::External { id } => {
                let valid =
                    id.len() == 32 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
                if valid {
                    Ok(())
                } else {
                    Err(CommandError::invalid_input("id", "not a file id"))
                }
            }
        }
    }
}

/// Request of `recovery_write`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct WriteDraftRequest {
    pub target: DraftTarget,
    /// Text with LF line ends; `.pwrite`: the editor content as JSON.
    pub text: String,
    /// External files: how the text would be saved.
    #[ts(optional)]
    pub encoding: Option<TextEncoding>,
    #[ts(optional)]
    pub line_ending: Option<LineEnding>,
}

impl Validate for WriteDraftRequest {
    fn validate(&self) -> Result<(), CommandError> {
        self.target.validate()?;
        if self.text.len() as u64 > MAX_DOCUMENT_BYTES {
            return Err(CommandError::new(ErrorCode::DocumentTooLarge));
        }
        Ok(())
    }
}

/// Request of `recovery_discard`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct DiscardDraftRequest {
    pub target: DraftTarget,
}

impl Validate for DiscardDraftRequest {
    fn validate(&self) -> Result<(), CommandError> {
        self.target.validate()
    }
}

/// Request of `recovery_restore` and `recovery_drop`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct DraftRequest {
    /// Key from `recovery_list`.
    pub key: String,
}

impl Validate for DraftRequest {
    fn validate(&self) -> Result<(), CommandError> {
        if valid_key(&self.key) {
            Ok(())
        } else {
            Err(CommandError::invalid_input("key", "not a draft key"))
        }
    }
}

/// What has happened to the document or file since the draft was written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum DraftState {
    Same,
    /// Something else was saved after the draft.
    Changed,
    /// The document is in the trash; restoring takes it out.
    Trashed,
    /// The document has another format now: the draft becomes a new one.
    Converted,
    /// The document or file is gone: the draft becomes a new document.
    Missing,
}

/// A draft offered after a start.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DraftEntry {
    /// Drafts of the same tab share the part before the dot; for a library
    /// document it is the id.
    pub key: String,
    /// `library` or `external`.
    pub external: bool,
    /// Title of the document or name of the file.
    pub title: String,
    pub format: DocumentFormat,
    pub updated_at: String,
    pub state: DraftState,
}

/// What a restored draft became.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum RestoredDraft {
    /// The library document holds the draft now (the old state is a version).
    Library { document: DocumentSummary },
    /// The external file opens with the draft as unsaved change.
    External {
        file: ExternalFileInfo,
        text: String,
        /// The file was changed after the draft: the tab asks before saving.
        changed: bool,
    },
    /// The draft became a new library document (see [`DraftState`]).
    Created { document: DocumentSummary },
}

fn recovery_error(error: RecoveryError) -> CommandError {
    match error {
        RecoveryError::NotFound => CommandError::invalid_input("key", "no such draft"),
        RecoveryError::TooLarge => CommandError::new(ErrorCode::DocumentTooLarge),
        RecoveryError::Invalid(reason) => {
            log::warn!("recovery draft not readable: {reason}");
            CommandError::new(ErrorCode::FileSystem)
        }
        RecoveryError::Io(error) => {
            log::error!("recovery draft: {error}");
            CommandError::new(ErrorCode::FileSystem)
        }
    }
}

fn parse_id(id: &str) -> Result<Uuid, CommandError> {
    Uuid::try_parse(id).map_err(|_| CommandError::invalid_input("id", "not a document id"))
}

fn external_path(external: &ExternalFiles, id: &str) -> Result<PathBuf, CommandError> {
    external.path(id).map_err(external_error)
}

/// Writes the draft of a tab (at most once a second while it has changes).
#[tauri::command]
pub async fn recovery_write(
    state: State<'_, AppState>,
    request: Input<WriteDraftRequest>,
) -> Result<(), CommandError> {
    let request = request.into_inner();
    let now = state.session.now();
    match request.target {
        DraftTarget::Library { id } => {
            let id = parse_id(&id)?;
            let text = request.text;
            state
                .session
                .with_drafts(|documents| async move {
                    let meta = documents
                        .get(id)
                        .await
                        .map_err(document_error)?
                        .ok_or_else(|| CommandError::new(ErrorCode::DocumentNotFound))?;
                    let mut draft = Draft::new(
                        DraftOwner::Library {
                            document_id: library_key(id),
                        },
                        meta.format,
                        now,
                        text,
                    );
                    draft.title = Some(meta.title);
                    draft.base_sha256 = Some(meta.content_sha256);
                    write_blocking(documents.drafts(), draft, String::new()).await
                })
                .await
        }
        DraftTarget::External { id } => {
            let path = external_path(&state.external, &id)?;
            // A code file (ADR 0044) is plain text.
            let (format, _) = kind_of_path(&path).map_err(external_error)?;
            let mut draft = Draft::new(
                DraftOwner::External {
                    path: path.to_string_lossy().into_owned(),
                },
                format,
                now,
                request.text,
            );
            draft.base_sha256 = state.external.known_sha256(&id);
            draft.encoding = request.encoding;
            draft.line_ending = request.line_ending;
            write_blocking(state.external_drafts.clone(), draft, id).await
        }
    }
}

async fn write_blocking(drafts: Drafts, draft: Draft, tab: String) -> Result<(), CommandError> {
    tauri::async_runtime::spawn_blocking(move || drafts.write_for(&draft, &tab))
        .await
        .map_err(|_| CommandError::new(ErrorCode::Internal))?
        .map_err(recovery_error)
}

/// The tab was saved or its changes discarded: its draft goes.
#[tauri::command]
pub async fn recovery_discard(
    state: State<'_, AppState>,
    request: Input<DiscardDraftRequest>,
) -> Result<(), CommandError> {
    match request.into_inner().target {
        DraftTarget::Library { id } => {
            let key = library_key(parse_id(&id)?);
            state
                .session
                .with_drafts(|documents| async move {
                    documents.drafts().discard(&key).map_err(recovery_error)
                })
                .await
        }
        DraftTarget::External { id } => {
            let key = external_key(&external_path(&state.external, &id)?);
            state
                .external_drafts
                .discard_for(&key, &id)
                .map_err(recovery_error)
        }
    }
}

/// Until Phase 24 the drafts of external files lay in the library that was
/// open: those left behind there move to the others.
fn take_over_external(library: &Drafts, app: &Drafts) {
    for (key, draft) in library.left_behind() {
        if matches!(draft.owner, DraftOwner::External { .. })
            && let Err(error) = app.take_in(&draft).and_then(|()| library.remove(&key))
        {
            log::warn!("recovery draft {key} not moved: {error}");
        }
    }
}

/// The drafts of earlier runs that differ from the saved state (after a
/// start), newest first. Only drafts that match it are removed: what cannot
/// be compared may be the only copy of its text. The drafts of this run
/// belong to its open tabs.
#[tauri::command]
pub async fn recovery_list(
    state: State<'_, AppState>,
    request: Input<EmptyRequest>,
) -> Result<Vec<DraftEntry>, CommandError> {
    let _ = request.into_inner();
    let app = state.external_drafts.clone();
    state
        .session
        .with_documents(|documents| async move {
            let library = documents.drafts();
            take_over_external(&library, &app);
            let mut entries = Vec::new();
            for drafts in [&library, &app] {
                for (key, draft) in drafts.left_behind() {
                    let entry = match &draft.owner {
                        DraftOwner::Library { document_id } => {
                            library_entry(&documents, &key, &draft, document_id).await
                        }
                        DraftOwner::External { path } => {
                            Ok(external_entry(&key, &draft, Path::new(path)))
                        }
                    };
                    match entry {
                        Ok(Some(entry)) => entries.push(entry),
                        Ok(None) => {
                            if let Err(error) = drafts.remove(&key) {
                                log::warn!("recovery draft {key} not removed: {error}");
                            }
                        }
                        // The next start offers it.
                        Err(error) => log::warn!("recovery draft {key} not compared: {error}"),
                    }
                }
            }
            entries.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
            Ok(entries)
        })
        .await
}

/// The offer for the draft of a library document; `None` when the document
/// holds the text already.
async fn library_entry(
    documents: &DocumentRepository,
    key: &str,
    draft: &Draft,
    document_id: &str,
) -> Result<Option<DraftEntry>, DocumentError> {
    let mut entry = DraftEntry {
        key: key.to_owned(),
        external: false,
        title: draft.title.clone().unwrap_or_default(),
        format: draft.format,
        updated_at: draft.updated_at.clone(),
        state: DraftState::Missing,
    };
    let Ok(id) = Uuid::try_parse(document_id) else {
        return Ok(Some(entry));
    };
    match documents.matches_stored(id, &draft.text).await {
        Ok(true) => return Ok(None),
        // Deleting a document for good takes its drafts along: this one was
        // lost in another way.
        Err(DocumentError::NotFound) => return Ok(Some(entry)),
        Ok(false) => {}
        Err(error) => log::warn!("document of the recovery draft {key} not readable: {error}"),
    }
    let Some(meta) = documents.get(id).await? else {
        return Ok(Some(entry));
    };
    entry.state = if meta.format != draft.format {
        DraftState::Converted
    } else if meta.deleted_at.is_some() {
        DraftState::Trashed
    } else if changed_since(draft, &meta.content_sha256) {
        DraftState::Changed
    } else {
        DraftState::Same
    };
    entry.title = meta.title;
    Ok(Some(entry))
}

/// Whether the saved state is another than the one the draft started from.
fn changed_since(draft: &Draft, sha256: &str) -> bool {
    draft
        .base_sha256
        .as_deref()
        .is_some_and(|base| base != sha256)
}

/// The same for an external file.
fn file_changed_since(draft: &Draft, path: &Path) -> bool {
    std::fs::read(path).is_ok_and(|data| changed_since(draft, &sha256_hex(&data)))
}

fn external_entry(key: &str, draft: &Draft, path: &Path) -> Option<DraftEntry> {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let missing = !path.is_file();
    if !missing && external_matches(draft, path) {
        return None;
    }
    Some(DraftEntry {
        key: key.to_owned(),
        external: true,
        title: name,
        format: draft.format,
        updated_at: draft.updated_at.clone(),
        state: if missing {
            DraftState::Missing
        } else if file_changed_since(draft, path) {
            DraftState::Changed
        } else {
            DraftState::Same
        },
    })
}

/// Whether the draft text is what the external file holds now.
fn external_matches(draft: &Draft, path: &Path) -> bool {
    let Ok(data) = std::fs::read(path) else {
        return false;
    };
    if draft.format.is_rich_text() {
        let Ok(text) = serde_json::from_str::<serde_json::Value>(&draft.text) else {
            return false;
        };
        return pwrite::parse(&data).is_ok_and(|parsed| *parsed.content() == text);
    }
    encoding::decode(&data).is_ok_and(|decoded| decoded.text == draft.text)
}

/// The draft as a new document of the library.
async fn create_from(
    documents: &DocumentRepository,
    title: Option<&str>,
    draft: &Draft,
    locale: Locale,
) -> Result<RestoredDraft, CommandError> {
    let title = title
        .filter(|title| !title.trim().is_empty())
        .unwrap_or(match locale {
            Locale::De => "Wiederhergestellt",
            Locale::En => "Restored",
        });
    let meta = if draft.format.is_rich_text() {
        let content = serde_json::from_str(&draft.text)
            .map_err(|_| CommandError::new(ErrorCode::PwriteInvalid))?;
        documents
            .create_pwrite(title, pwrite::language_tag(locale), content)
            .await
    } else {
        documents
            .create(title, draft.format, draft.text.as_bytes())
            .await
    }
    .map_err(document_error)?;
    log::info!("recovery draft restored as the new document {}", meta.id);
    Ok(RestoredDraft::Created {
        document: DocumentSummary::from(&meta),
    })
}

/// Restores a draft (stage 2): a library document saves it after keeping
/// the current state as a version; where the draft does not fit any more
/// (vanished file or document, converted since) it becomes a new document;
/// both end the draft. An external file opens with it as an unsaved change:
/// the draft stays until the tab has written its own.
#[tauri::command]
pub async fn recovery_restore(
    state: State<'_, AppState>,
    request: Input<DraftRequest>,
) -> Result<RestoredDraft, CommandError> {
    let key = request.into_inner().key;
    let external = state.external.clone();
    let app = state.external_drafts.clone();
    let locale = state.ui.locale();
    state
        .session
        .with_documents(|documents| async move {
            let drafts = if is_external_key(&key) {
                app
            } else {
                documents.drafts()
            };
            let draft = drafts.read(&key).map_err(recovery_error)?;
            let restored = match &draft.owner {
                DraftOwner::Library { document_id } => {
                    let current = match Uuid::try_parse(document_id) {
                        Ok(id) => documents.get(id).await.map_err(document_error)?,
                        Err(_) => None,
                    };
                    match current {
                        Some(meta) if meta.format == draft.format => {
                            let language = pwrite::language_tag(locale);
                            let meta = documents
                                .apply_draft(meta.id, &draft.text, language)
                                .await
                                .map_err(document_error)?;
                            RestoredDraft::Library {
                                document: DocumentSummary::from(&meta),
                            }
                        }
                        current => {
                            let title = current.map(|meta| meta.title).or(draft.title.clone());
                            create_from(&documents, title.as_deref(), &draft, locale).await?
                        }
                    }
                }
                DraftOwner::External { path } => {
                    let path = PathBuf::from(path);
                    if path.is_file() {
                        return Ok(RestoredDraft::External {
                            changed: file_changed_since(&draft, &path),
                            file: external.register(&path).map_err(external_error)?,
                            text: draft.text.clone(),
                        });
                    }
                    let title = path.file_stem().map(|stem| stem.to_string_lossy());
                    create_from(&documents, title.as_deref(), &draft, locale).await?
                }
            };
            drafts.remove(&key).map_err(recovery_error)?;
            Ok(restored)
        })
        .await
}

/// "Verwerfen" in the recovery question: the draft goes.
#[tauri::command]
pub async fn recovery_drop(
    state: State<'_, AppState>,
    request: Input<DraftRequest>,
) -> Result<(), CommandError> {
    let key = request.into_inner().key;
    if is_external_key(&key) {
        return state.external_drafts.remove(&key).map_err(recovery_error);
    }
    state
        .session
        .with_documents(|documents| async move {
            documents.drafts().remove(&key).map_err(recovery_error)
        })
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_of_both_kinds_are_accepted() {
        let id = Uuid::new_v4();
        assert!(valid_key(&library_key(id)));
        assert!(valid_key(&external_key(Path::new("/a"))));
    }
}
