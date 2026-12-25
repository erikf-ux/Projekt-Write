//! Document commands (Phase 3): the Explorer lists library documents, the
//! writing surface reads and saves their text, dropped files are imported.
//!
//! Documents are referred to by id; paths never cross the boundary
//! (section 8). The text of `.txt` and `.md` documents is UTF-8.

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use tauri::State;
use ts_rs::TS;
use uuid::Uuid;

use crate::commands::input::{EmptyRequest, Input, Validate};
use crate::commands::structure::{structure_error, take_tags};
use crate::error::{CommandError, ErrorCode};
use crate::services::documents::{
    DocumentError, DocumentFormat, DocumentMeta, MAX_DOCUMENT_BYTES, validate_title,
};
use crate::services::history::{self, HistoryError, VersionKind, VersionSummary};
use crate::services::import::{self, ImportError, MAX_IMPORT_BYTES};
use crate::services::pwrite;
use crate::state::AppState;

/// What the interface shows of a document.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DocumentSummary {
    pub id: String,
    pub title: String,
    pub format: DocumentFormat,
    #[ts(type = "number")]
    pub size_bytes: u64,
    pub created_at: String,
    pub updated_at: String,
    /// File name at import, for imported documents.
    pub original_name: Option<String>,
    /// Favourite since, if it is one.
    pub favorited_at: Option<String>,
    /// Last opened in a tab ("Zuletzt verwendet").
    pub last_opened_at: Option<String>,
    /// Archived since ("Archiv").
    pub archived_at: Option<String>,
    /// In the trash since ("Papierkorb").
    pub deleted_at: Option<String>,
}

/// The documents of `documents_list` field by field: entry `i` of each
/// field belongs to the same document. Each field name then appears once
/// instead of once per document, and the answer of the reference library
/// shrinks from 2.7 to 1.5 MB (Phase 22, ADR 0042).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DocumentColumns {
    pub id: Vec<String>,
    pub title: Vec<String>,
    pub format: Vec<DocumentFormat>,
    #[ts(type = "Array<number>")]
    pub size_bytes: Vec<u64>,
    pub created_at: Vec<String>,
    pub updated_at: Vec<String>,
    pub original_name: Vec<Option<String>>,
    pub favorited_at: Vec<Option<String>>,
    pub last_opened_at: Vec<Option<String>>,
    pub archived_at: Vec<Option<String>>,
    pub deleted_at: Vec<Option<String>>,
}

impl DocumentColumns {
    fn with_capacity(capacity: usize) -> Self {
        Self {
            id: Vec::with_capacity(capacity),
            title: Vec::with_capacity(capacity),
            format: Vec::with_capacity(capacity),
            size_bytes: Vec::with_capacity(capacity),
            created_at: Vec::with_capacity(capacity),
            updated_at: Vec::with_capacity(capacity),
            original_name: Vec::with_capacity(capacity),
            favorited_at: Vec::with_capacity(capacity),
            last_opened_at: Vec::with_capacity(capacity),
            archived_at: Vec::with_capacity(capacity),
            deleted_at: Vec::with_capacity(capacity),
        }
    }

    fn push(&mut self, document: DocumentSummary) {
        let DocumentSummary {
            id,
            title,
            format,
            size_bytes,
            created_at,
            updated_at,
            original_name,
            favorited_at,
            last_opened_at,
            archived_at,
            deleted_at,
        } = document;
        self.id.push(id);
        self.title.push(title);
        self.format.push(format);
        self.size_bytes.push(size_bytes);
        self.created_at.push(created_at);
        self.updated_at.push(updated_at);
        self.original_name.push(original_name);
        self.favorited_at.push(favorited_at);
        self.last_opened_at.push(last_opened_at);
        self.archived_at.push(archived_at);
        self.deleted_at.push(deleted_at);
    }
}

impl<'a> FromIterator<&'a DocumentMeta> for DocumentColumns {
    fn from_iter<I: IntoIterator<Item = &'a DocumentMeta>>(documents: I) -> Self {
        let documents = documents.into_iter();
        let mut columns = Self::with_capacity(documents.size_hint().0);
        for meta in documents {
            columns.push(DocumentSummary::from(meta));
        }
        columns
    }
}

impl From<&DocumentMeta> for DocumentSummary {
    fn from(meta: &DocumentMeta) -> Self {
        Self {
            id: meta.id.hyphenated().to_string(),
            title: meta.title.clone(),
            format: meta.format,
            size_bytes: meta.size_bytes,
            created_at: meta.created_at.clone(),
            updated_at: meta.updated_at.clone(),
            original_name: meta.original_name.clone(),
            favorited_at: meta.favorited_at.clone(),
            last_opened_at: meta.last_opened_at.clone(),
            archived_at: meta.archived_at.clone(),
            deleted_at: meta.deleted_at.clone(),
        }
    }
}

/// A document with its text (`.pwrite`: the content as editor JSON).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DocumentText {
    pub document: DocumentSummary,
    pub text: String,
    /// A `.pwrite` file of a newer format version: shown, never written.
    pub read_only: bool,
}

/// Formats a new document can have.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum TextFormat {
    Txt,
    Md,
    Pwrite,
}

impl From<TextFormat> for DocumentFormat {
    fn from(format: TextFormat) -> Self {
        match format {
            TextFormat::Txt => DocumentFormat::Txt,
            TextFormat::Md => DocumentFormat::Md,
            TextFormat::Pwrite => DocumentFormat::Pwrite,
        }
    }
}

fn parse_id(id: &str) -> Result<Uuid, CommandError> {
    Uuid::try_parse(id)
        .ok()
        .filter(|uuid| uuid.hyphenated().to_string() == id)
        .ok_or_else(|| CommandError::invalid_input("id", "not a document id"))
}

fn check_title(title: &str) -> Result<(), CommandError> {
    validate_title(title)
        .map(|_| ())
        .map_err(|error| match error {
            DocumentError::InvalidTitle(reason) => CommandError::invalid_input("title", reason),
            _ => CommandError::invalid_input("title", "invalid"),
        })
}

/// Request of `document_create`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct CreateDocumentRequest {
    pub title: String,
    pub format: TextFormat,
}

impl Validate for CreateDocumentRequest {
    fn validate(&self) -> Result<(), CommandError> {
        check_title(&self.title)
    }
}

/// Request of `document_read`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct DocumentRequest {
    pub id: String,
}

impl Validate for DocumentRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_id(&self.id).map(|_| ())
    }
}

/// Request of `document_save`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct SaveDocumentRequest {
    pub id: String,
    /// The whole text; stored as UTF-8.
    pub text: String,
}

impl Validate for SaveDocumentRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_id(&self.id)?;
        if self.text.len() as u64 > MAX_DOCUMENT_BYTES {
            return Err(CommandError::new(ErrorCode::DocumentTooLarge));
        }
        Ok(())
    }
}

/// Request of the commands that name one version.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct VersionRequest {
    /// Id of the version.
    pub id: String,
}

impl Validate for VersionRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_id(&self.id).map(|_| ())
    }
}

/// Request of `document_version_save`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct SaveVersionRequest {
    /// Id of the document.
    pub id: String,
    pub name: String,
}

impl Validate for SaveVersionRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_id(&self.id)?;
        history::validate_name(&self.name).map_err(history_error)?;
        Ok(())
    }
}

/// A version with its text: TXT and Markdown as stored, `.pwrite` as the
/// editor content (JSON).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct VersionText {
    pub version: VersionSummary,
    pub text: String,
}

/// Request of `document_archive`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct ArchiveDocumentRequest {
    pub id: String,
    pub archived: bool,
}

impl Validate for ArchiveDocumentRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_id(&self.id).map(|_| ())
    }
}

/// Request of `document_convert`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct ConvertDocumentRequest {
    pub id: String,
    pub format: TextFormat,
    /// The content in the new format (`.pwrite`: the editor content as JSON).
    pub text: String,
}

impl Validate for ConvertDocumentRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_id(&self.id)?;
        if self.text.len() as u64 > MAX_DOCUMENT_BYTES {
            return Err(CommandError::new(ErrorCode::DocumentTooLarge));
        }
        if DocumentFormat::from(self.format).is_rich_text() {
            serde_json::from_str::<serde_json::Value>(&self.text)
                .map_err(|_| CommandError::invalid_input("text", "not JSON"))?;
        }
        Ok(())
    }
}

/// Request of `document_rename`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct RenameDocumentRequest {
    pub id: String,
    pub title: String,
}

impl Validate for RenameDocumentRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_id(&self.id)?;
        check_title(&self.title)
    }
}

/// Request of `document_copy`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct CopyDocumentRequest {
    pub id: String,
    /// Title of the copy (the interface proposes "… (Kopie)").
    pub title: String,
}

impl Validate for CopyDocumentRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_id(&self.id)?;
        check_title(&self.title)
    }
}

/// Request of `document_set_favorite`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct SetFavoriteRequest {
    pub id: String,
    pub favorite: bool,
}

impl Validate for SetFavoriteRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_id(&self.id).map(|_| ())
    }
}

/// Request of `document_import`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct ImportDocumentRequest {
    /// Name of the dropped file (no path; the webview does not reveal it).
    pub file_name: String,
    /// The file content, Base64-encoded.
    pub content_base64: String,
    /// Import even if a document with the same content exists.
    pub allow_duplicate: bool,
}

/// Longest Base64 text of an accepted file.
const MAX_IMPORT_BASE64_LEN: usize = MAX_IMPORT_BYTES.div_ceil(3) * 4;

impl Validate for ImportDocumentRequest {
    fn validate(&self) -> Result<(), CommandError> {
        import::validate_file_name(&self.file_name)
            .map_err(|error| CommandError::invalid_input("fileName", error.to_string()))?;
        if self.content_base64.len() > MAX_IMPORT_BASE64_LEN {
            return Err(CommandError::new(ErrorCode::DocumentTooLarge));
        }
        Ok(())
    }
}

/// Result of `document_import`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum ImportResult {
    Imported {
        document: DocumentSummary,
    },
    /// A document with the same content exists; nothing was imported
    /// (section 9: ask "use the existing one or import anyway").
    Duplicate {
        existing: DocumentSummary,
    },
}

/// Documents of the open library (not in the trash), most recently changed
/// first, field by field.
#[tauri::command]
pub async fn documents_list(
    state: State<'_, AppState>,
    request: Input<EmptyRequest>,
) -> Result<DocumentColumns, CommandError> {
    let _ = request.into_inner();
    state
        .session
        .read_documents(|documents| async move {
            let list = documents.list().await.map_err(document_error)?;
            Ok(list.iter().collect())
        })
        .await
}

/// Creates an empty document.
#[tauri::command]
pub async fn document_create(
    state: State<'_, AppState>,
    request: Input<CreateDocumentRequest>,
) -> Result<DocumentSummary, CommandError> {
    let request = request.into_inner();
    let language = pwrite::language_tag(state.ui.locale());
    state
        .session
        .with_documents(|documents| async move {
            let meta = if DocumentFormat::from(request.format).is_rich_text() {
                documents
                    .create_pwrite(&request.title, language, pwrite::empty_content())
                    .await
            } else {
                documents
                    .create(&request.title, request.format.into(), b"")
                    .await
            }
            .map_err(document_error)?;
            Ok(DocumentSummary::from(&meta))
        })
        .await
}

/// Reads the text of a document.
#[tauri::command]
pub async fn document_read(
    state: State<'_, AppState>,
    request: Input<DocumentRequest>,
) -> Result<DocumentText, CommandError> {
    let id = parse_id(&request.into_inner().id)?;
    state
        .session
        .with_documents(|documents| async move {
            let (meta, content) = documents.read(id).await.map_err(document_error)?;
            // Documents in the trash do not open (they come back first).
            if meta.deleted_at.is_some() {
                return Err(CommandError::new(ErrorCode::DocumentNotFound));
            }
            // Opening in a tab is what "Zuletzt verwendet" lists.
            let meta = documents.mark_opened(id).await.map_err(document_error)?;
            if meta.format.is_rich_text() {
                let parsed = pwrite::parse(&content)
                    .map_err(|_| CommandError::new(ErrorCode::PwriteInvalid))?;
                return Ok(DocumentText {
                    document: DocumentSummary::from(&meta),
                    text: parsed.content().to_string(),
                    read_only: parsed.read_only(),
                });
            }
            let text = String::from_utf8(content)
                .map_err(|_| CommandError::new(ErrorCode::DocumentNotText))?;
            Ok(DocumentText {
                document: DocumentSummary::from(&meta),
                text,
                read_only: false,
            })
        })
        .await
}

/// Saves the text of a document (unchanged text is not written again).
#[tauri::command]
pub async fn document_save(
    state: State<'_, AppState>,
    request: Input<SaveDocumentRequest>,
) -> Result<DocumentSummary, CommandError> {
    let request = request.into_inner();
    let id = parse_id(&request.id)?;
    state
        .session
        .with_documents(|documents| async move {
            let meta = documents.get(id).await.map_err(document_error)?;
            let outcome = match meta {
                Some(meta) if meta.deleted_at.is_some() => {
                    return Err(CommandError::new(ErrorCode::DocumentNotFound));
                }
                Some(meta) if meta.format.is_rich_text() => {
                    let content: serde_json::Value = serde_json::from_str(&request.text)
                        .map_err(|_| CommandError::invalid_input("text", "not JSON"))?;
                    documents.save_pwrite(id, content).await
                }
                Some(_) => documents.save(id, request.text.as_bytes()).await,
                None => return Err(CommandError::new(ErrorCode::DocumentNotFound)),
            }
            .map_err(document_error)?;
            Ok(DocumentSummary::from(outcome.meta()))
        })
        .await
}

/// Converts a document to another format; the frontend converted the
/// content and warned about losses (ADR 0015, decision 13).
#[tauri::command]
pub async fn document_convert(
    state: State<'_, AppState>,
    request: Input<ConvertDocumentRequest>,
) -> Result<DocumentSummary, CommandError> {
    let request = request.into_inner();
    let id = parse_id(&request.id)?;
    let language = pwrite::language_tag(state.ui.locale());
    state
        .session
        .with_documents(|documents| async move {
            let meta = documents
                .convert(id, request.format.into(), request.text.as_bytes(), language)
                .await
                .map_err(document_error)?;
            Ok(DocumentSummary::from(&meta))
        })
        .await
}

/// Moves a document to the trash (stage 3, ADR 0016). Row, file, links and
/// versions stay.
#[tauri::command]
pub async fn document_delete(
    state: State<'_, AppState>,
    request: Input<DocumentRequest>,
) -> Result<DocumentSummary, CommandError> {
    let id = parse_id(&request.into_inner().id)?;
    state
        .session
        .with_structure(|structure, documents| async move {
            // A step of the structural undo (ADR 0017, decision 10).
            structure
                .set_deleted(id, true)
                .await
                .map_err(structure_error)?;
            let meta = documents
                .get(id)
                .await
                .map_err(document_error)?
                .ok_or_else(|| CommandError::new(ErrorCode::DocumentNotFound))?;
            log::info!("document {} moved to the trash", meta.id);
            Ok(DocumentSummary::from(&meta))
        })
        .await
}

/// Takes a document out of the trash, with everything it had.
#[tauri::command]
pub async fn document_restore(
    state: State<'_, AppState>,
    request: Input<DocumentRequest>,
) -> Result<DocumentSummary, CommandError> {
    let id = parse_id(&request.into_inner().id)?;
    state
        .session
        .with_structure(|structure, documents| async move {
            structure
                .set_deleted(id, false)
                .await
                .map_err(structure_error)?;
            let meta = documents
                .get(id)
                .await
                .map_err(document_error)?
                .ok_or_else(|| CommandError::new(ErrorCode::DocumentNotFound))?;
            log::info!("document {} restored from the trash", meta.id);
            Ok(DocumentSummary::from(&meta))
        })
        .await
}

/// Archives a document or takes it out of the archive.
#[tauri::command]
pub async fn document_archive(
    state: State<'_, AppState>,
    request: Input<ArchiveDocumentRequest>,
) -> Result<DocumentSummary, CommandError> {
    let request = request.into_inner();
    let id = parse_id(&request.id)?;
    state
        .session
        .with_structure(|structure, documents| async move {
            structure
                .set_archived(id, request.archived)
                .await
                .map_err(structure_error)?;
            let meta = documents
                .get(id)
                .await
                .map_err(document_error)?
                .ok_or_else(|| CommandError::new(ErrorCode::DocumentNotFound))?;
            Ok(DocumentSummary::from(&meta))
        })
        .await
}

/// The documents in the trash, most recently deleted first. Documents past
/// the retention period are removed first.
#[tauri::command]
pub async fn documents_trash(
    state: State<'_, AppState>,
    request: Input<EmptyRequest>,
) -> Result<Vec<DocumentSummary>, CommandError> {
    let _ = request.into_inner();
    let days = state.session.trash_retention_days().await;
    state
        .session
        .read_documents(|documents| async move {
            if let Some(days) = days {
                documents
                    .purge_expired(days)
                    .await
                    .map_err(document_error)?;
            }
            let list = documents.list_trash().await.map_err(document_error)?;
            Ok(list.iter().map(DocumentSummary::from).collect())
        })
        .await
}

/// Removes a document in the trash for good ("Endgültig löschen").
#[tauri::command]
pub async fn document_purge(
    state: State<'_, AppState>,
    request: Input<DocumentRequest>,
) -> Result<(), CommandError> {
    let id = parse_id(&request.into_inner().id)?;
    state
        .session
        .with_documents(
            |documents| async move { documents.purge(id).await.map_err(document_error) },
        )
        .await
}

/// Empties the trash; returns how many documents were removed.
#[tauri::command]
pub async fn trash_empty(
    state: State<'_, AppState>,
    request: Input<EmptyRequest>,
) -> Result<u32, CommandError> {
    let _ = request.into_inner();
    state
        .session
        .with_documents(|documents| async move {
            let removed = documents.empty_trash().await.map_err(document_error)?;
            log::info!("trash emptied ({removed} documents)");
            Ok(u32::try_from(removed).unwrap_or(u32::MAX))
        })
        .await
}

/// The versions of a document, newest first (stage 4).
#[tauri::command]
pub async fn document_versions(
    state: State<'_, AppState>,
    request: Input<DocumentRequest>,
) -> Result<Vec<VersionSummary>, CommandError> {
    let id = parse_id(&request.into_inner().id)?;
    state
        .session
        .with_documents(|documents| async move {
            documents.history().list(id).await.map_err(history_error)
        })
        .await
}

/// The text of a version, for showing and comparing.
#[tauri::command]
pub async fn document_version_text(
    state: State<'_, AppState>,
    request: Input<VersionRequest>,
) -> Result<VersionText, CommandError> {
    let id = parse_id(&request.into_inner().id)?;
    state
        .session
        .with_documents(|documents| async move {
            let (version, content) = documents
                .history()
                .content(id)
                .await
                .map_err(history_error)?;
            let text = if version.format.is_rich_text() {
                match pwrite::parse(&content) {
                    Ok(parsed) => serde_json::to_string(parsed.content()).unwrap_or_default(),
                    Err(_) => return Err(CommandError::new(ErrorCode::PwriteInvalid)),
                }
            } else {
                String::from_utf8(content)
                    .map_err(|_| CommandError::new(ErrorCode::DocumentNotText))?
            };
            Ok(VersionText { version, text })
        })
        .await
}

/// "Version speichern": the current content as a named version.
#[tauri::command]
pub async fn document_version_save(
    state: State<'_, AppState>,
    request: Input<SaveVersionRequest>,
) -> Result<VersionSummary, CommandError> {
    let request = request.into_inner();
    let id = parse_id(&request.id)?;
    state
        .session
        .with_documents(|documents| async move {
            documents
                .record_version(id, VersionKind::Named, Some(&request.name))
                .await
                .map_err(document_error)
        })
        .await
}

/// The tab of a document was closed: its content as a version `close`.
#[tauri::command]
pub async fn document_version_close(
    state: State<'_, AppState>,
    request: Input<DocumentRequest>,
) -> Result<VersionSummary, CommandError> {
    let id = parse_id(&request.into_inner().id)?;
    state
        .session
        .with_documents(|documents| async move {
            documents
                .record_version(id, VersionKind::Close, None)
                .await
                .map_err(document_error)
        })
        .await
}

/// Restores a version (stage 4); the current content becomes a version
/// first.
#[tauri::command]
pub async fn document_version_restore(
    state: State<'_, AppState>,
    request: Input<VersionRequest>,
) -> Result<DocumentSummary, CommandError> {
    let id = parse_id(&request.into_inner().id)?;
    let language = pwrite::language_tag(state.ui.locale());
    state
        .session
        .with_documents(|documents| async move {
            let meta = documents
                .restore_version(id, language)
                .await
                .map_err(document_error)?;
            Ok(DocumentSummary::from(&meta))
        })
        .await
}

/// The documents that link to a document ("Verbindungen", ADR 0015,
/// decision 14), by title.
#[tauri::command]
pub async fn document_backlinks(
    state: State<'_, AppState>,
    request: Input<DocumentRequest>,
) -> Result<Vec<DocumentSummary>, CommandError> {
    let id = parse_id(&request.into_inner().id)?;
    state
        .session
        .with_documents(|documents| async move {
            let list = documents.backlinks(id).await.map_err(document_error)?;
            Ok(list.iter().map(DocumentSummary::from).collect())
        })
        .await
}

/// Changes the title (only the title, section 13).
#[tauri::command]
pub async fn document_rename(
    state: State<'_, AppState>,
    request: Input<RenameDocumentRequest>,
) -> Result<DocumentSummary, CommandError> {
    let request = request.into_inner();
    let id = parse_id(&request.id)?;
    state
        .session
        .with_documents(|documents| async move {
            let meta = documents
                .rename(id, &request.title)
                .await
                .map_err(document_error)?;
            Ok(DocumentSummary::from(&meta))
        })
        .await
}

/// Copies a document: new id, same format and content (section 13).
#[tauri::command]
pub async fn document_copy(
    state: State<'_, AppState>,
    request: Input<CopyDocumentRequest>,
) -> Result<DocumentSummary, CommandError> {
    let request = request.into_inner();
    let id = parse_id(&request.id)?;
    state
        .session
        .with_structure(|structure, documents| async move {
            let meta = documents
                .copy(id, &request.title)
                .await
                .map_err(document_error)?;
            // Section 13: the copy keeps tags and subnets, not the history.
            if let Err(error) = structure.copy_to(id, meta.id).await {
                log::warn!(
                    "subnets and tags of {id} not copied to {}: {error}",
                    meta.id
                );
            }
            log::info!("document {id} copied to {}", meta.id);
            Ok(DocumentSummary::from(&meta))
        })
        .await
}

/// Makes a document a favourite or not (section 13).
#[tauri::command]
pub async fn document_set_favorite(
    state: State<'_, AppState>,
    request: Input<SetFavoriteRequest>,
) -> Result<DocumentSummary, CommandError> {
    let request = request.into_inner();
    let id = parse_id(&request.id)?;
    state
        .session
        .with_documents(|documents| async move {
            let meta = documents
                .set_favorite(id, request.favorite)
                .await
                .map_err(document_error)?;
            Ok(DocumentSummary::from(&meta))
        })
        .await
}

/// Imports a dropped text file as a library document (section 9).
#[tauri::command]
pub async fn document_import(
    state: State<'_, AppState>,
    request: Input<ImportDocumentRequest>,
) -> Result<ImportResult, CommandError> {
    let request = request.into_inner();
    let data = base64::engine::general_purpose::STANDARD
        .decode(request.content_base64.as_bytes())
        .map_err(|_| CommandError::invalid_input("contentBase64", "not Base64"))?;
    let checked = import::check(&request.file_name, &data).map_err(import_error)?;
    state
        .session
        .with_structure(|structure, documents| async move {
            if !request.allow_duplicate
                && let Some(existing) = documents
                    .find_duplicate(&checked.content)
                    .await
                    .map_err(document_error)?
            {
                return Ok(ImportResult::Duplicate {
                    existing: DocumentSummary::from(&existing),
                });
            }
            let meta = documents
                .import(
                    &checked.title,
                    checked.format,
                    &checked.content,
                    &request.file_name,
                )
                .await
                .map_err(document_error)?;
            log::info!("document {} imported", meta.id);
            take_tags(&structure, meta.id, checked.format, &checked.content).await;
            Ok(ImportResult::Imported {
                document: DocumentSummary::from(&meta),
            })
        })
        .await
}

pub(crate) fn import_error(error: ImportError) -> CommandError {
    match error {
        ImportError::UnsupportedType => CommandError::new(ErrorCode::ImportUnsupportedType),
        ImportError::NotText(reason) => {
            CommandError::new(ErrorCode::DocumentNotText).with_detail("reason", reason)
        }
        ImportError::TooLarge => CommandError::new(ErrorCode::DocumentTooLarge),
        ImportError::InvalidName(reason) => CommandError::invalid_input("fileName", reason),
    }
}

pub(crate) fn history_error(error: HistoryError) -> CommandError {
    match error {
        HistoryError::NotFound => CommandError::new(ErrorCode::VersionNotFound),
        HistoryError::Damaged(reason) => {
            log::error!("damaged version: {reason}");
            CommandError::new(ErrorCode::VersionDamaged)
        }
        HistoryError::InvalidName(reason) => CommandError::invalid_input("name", reason),
        HistoryError::Database(error) => {
            log::error!("history database error: {error}");
            CommandError::new(ErrorCode::Database)
        }
    }
}

pub(crate) fn document_error(error: DocumentError) -> CommandError {
    match error {
        DocumentError::NotFound | DocumentError::InTrash => {
            CommandError::new(ErrorCode::DocumentNotFound)
        }
        DocumentError::FileMissing => CommandError::new(ErrorCode::DocumentFileMissing),
        DocumentError::InvalidTitle(reason) => CommandError::invalid_input("title", reason),
        DocumentError::TooLarge => CommandError::new(ErrorCode::DocumentTooLarge),
        DocumentError::Path(error) => {
            log::error!("unsafe document path: {error}");
            CommandError::new(ErrorCode::LibraryUnsafePath).with_detail("path", "documents")
        }
        DocumentError::InvalidRow(reason) => {
            log::error!("invalid document row: {reason}");
            CommandError::new(ErrorCode::Database)
        }
        DocumentError::Io(error) => {
            log::error!("document file error: {error}");
            CommandError::new(ErrorCode::FileSystem)
        }
        DocumentError::Database(error) => {
            log::error!("document database error: {error}");
            CommandError::new(ErrorCode::Database)
        }
        DocumentError::InvalidPwrite => CommandError::new(ErrorCode::PwriteInvalid),
        DocumentError::ReadOnly => CommandError::new(ErrorCode::DocumentReadOnly),
        DocumentError::SameFormat => CommandError::invalid_input("format", "same format"),
        DocumentError::NotInTrash => CommandError::invalid_input("id", "not in the trash"),
        DocumentError::History(error) => history_error(error),
        DocumentError::NotText => CommandError::new(ErrorCode::DocumentNotText),
    }
}
