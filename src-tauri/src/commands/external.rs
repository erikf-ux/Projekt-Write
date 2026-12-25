//! External file commands (Phase 5, ADR 0015): open through the system
//! dialog or "Zuletzt verwendet", read, check for changes from outside,
//! save, save as, take into the library. The frontend never sends a path;
//! files are referred to by the id Rust gave them (section 8).

use std::path::PathBuf;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::State;
use ts_rs::TS;

use crate::commands::documents::{DocumentSummary, ImportResult, document_error, import_error};
use crate::commands::input::{EmptyRequest, Input, Validate};
use crate::commands::structure::take_tags;
use crate::error::{CommandError, ErrorCode};
use crate::services::code::{self, CodeLanguage};
use crate::services::dialog::{FileDialog, FileFilter, FilePickRequest};
use crate::services::documents::DocumentFormat;
use crate::services::encoding::{LineEnding, TextEncoding};
use crate::services::external::{
    ExternalError, ExternalFileInfo, ExternalFiles, ExternalText, FileCheck, MAX_FILE_BYTES,
    RecentFileEntry, SaveOutcome, SaveRequest,
};
use crate::services::formats::DocumentFormats;
use crate::services::import;
use crate::services::locale::Locale;
use crate::services::recovery::external_key;
use crate::state::AppState;

/// Longest dialog title accepted from the frontend.
const MAX_TITLE_CHARS: usize = 120;

fn validate_id(id: &str) -> Result<(), CommandError> {
    let valid = id.len() == 32 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    if valid {
        Ok(())
    } else {
        Err(CommandError::invalid_input("id", "not a file id"))
    }
}

fn validate_dialog_title(title: &str) -> Result<(), CommandError> {
    let length = title.chars().count();
    if length == 0 || length > MAX_TITLE_CHARS {
        return Err(CommandError::invalid_input("title", "length"));
    }
    if title.chars().any(char::is_control) {
        return Err(CommandError::invalid_input("title", "control character"));
    }
    Ok(())
}

fn validate_text(text: &str) -> Result<(), CommandError> {
    if text.len() as u64 > MAX_FILE_BYTES {
        return Err(CommandError::new(ErrorCode::DocumentTooLarge));
    }
    Ok(())
}

/// Request of `external_open`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct OpenExternalRequest {
    /// Title of the dialog, in the language of the interface.
    pub title: String,
}

impl Validate for OpenExternalRequest {
    fn validate(&self) -> Result<(), CommandError> {
        validate_dialog_title(&self.title)
    }
}

/// Request of the commands that name one external file or recent entry.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct ExternalFileRequest {
    pub id: String,
}

impl Validate for ExternalFileRequest {
    fn validate(&self) -> Result<(), CommandError> {
        validate_id(&self.id)
    }
}

/// Request of `external_save`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct SaveExternalRequest {
    pub id: String,
    /// Text with LF line endings; for `.pwrite` the editor content as JSON.
    pub text: String,
    pub encoding: TextEncoding,
    pub line_ending: LineEnding,
    /// Write even if the file was changed outside the app.
    pub overwrite: bool,
}

impl Validate for SaveExternalRequest {
    fn validate(&self) -> Result<(), CommandError> {
        validate_id(&self.id)?;
        validate_text(&self.text)
    }
}

/// Request of `external_save_as`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct SaveExternalAsRequest {
    pub id: String,
    /// Title of the dialog, in the language of the interface.
    pub title: String,
    pub text: String,
    pub encoding: TextEncoding,
    pub line_ending: LineEnding,
    /// The user confirmed that the file named by `FILE_EXISTS` is replaced:
    /// writes to the target chosen before, without a second dialog.
    #[serde(default)]
    #[ts(as = "Option<bool>", optional)]
    pub replace: bool,
}

impl Validate for SaveExternalAsRequest {
    fn validate(&self) -> Result<(), CommandError> {
        validate_id(&self.id)?;
        validate_dialog_title(&self.title)?;
        validate_text(&self.text)
    }
}

/// Request of `external_import`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct ImportExternalRequest {
    pub id: String,
    /// The text the tab shows (it may differ from the file).
    pub text: String,
    /// Import even if a document with the same content exists.
    pub allow_duplicate: bool,
}

impl Validate for ImportExternalRequest {
    fn validate(&self) -> Result<(), CommandError> {
        validate_id(&self.id)?;
        validate_text(&self.text)
    }
}

/// Runs file work off the async runtime.
async fn blocking<T: Send + 'static>(
    external: &Arc<ExternalFiles>,
    work: impl FnOnce(&ExternalFiles) -> Result<T, ExternalError> + Send + 'static,
) -> Result<T, CommandError> {
    let external = Arc::clone(external);
    tauri::async_runtime::spawn_blocking(move || work(&external))
        .await
        .map_err(|error| {
            log::error!("external file task failed: {error}");
            CommandError::new(ErrorCode::Internal)
        })?
        .map_err(external_error)
}

/// The document of the open library that lies at `path`, if any. A library
/// file opens as its document: a second tab for the file alone would change
/// it behind the back of the first one (ADR 0015, decision 15).
async fn library_document(state: &State<'_, AppState>, path: PathBuf) -> Option<String> {
    state
        .session
        .with_documents(|documents| async move { Ok(documents.document_at(&path).await) })
        .await
        .ok()
        .flatten()
        .map(|meta| meta.id.hyphenated().to_string())
}

/// A file the user chose: a document of the library or an external file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(untagged)]
#[ts(export)]
pub enum OpenedFile {
    #[serde(rename_all = "camelCase")]
    Library {
        library_id: String,
    },
    External(ExternalFileInfo),
}

/// Shows the open dialog; `None` if the user cancels.
#[tauri::command]
pub async fn external_open(
    state: State<'_, AppState>,
    request: Input<OpenExternalRequest>,
) -> Result<Option<OpenedFile>, CommandError> {
    let request = request.into_inner();
    let locale = state.ui.locale();
    let formats = &state.extensions.document_formats;
    let pick = FilePickRequest {
        title: request.title,
        start_in: last_folder(&state.external),
        file_name: None,
        filters: open_filters(formats, locale),
    };
    let answer = state.files.pick_file(FileDialog::Open, pick);
    let Ok(Some(path)) = answer.await else {
        return Ok(None);
    };
    if let Some(library_id) = library_document(&state, path.clone()).await {
        return Ok(Some(OpenedFile::Library { library_id }));
    }
    let info = blocking(&state.external, move |external| external.register(&path)).await?;
    log::info!("external file {} opened", info.id);
    Ok(Some(OpenedFile::External(info)))
}

/// "Neue Code-Datei …" (ADR 0044, decision 10): shows the save dialog with
/// the code files and creates the chosen file empty. `None` if the user
/// cancels; a name without a code extension is refused.
#[tauri::command]
pub async fn external_new_code(
    state: State<'_, AppState>,
    request: Input<OpenExternalRequest>,
) -> Result<Option<ExternalFileInfo>, CommandError> {
    let request = request.into_inner();
    let locale = state.ui.locale();
    let pick = FilePickRequest {
        title: request.title,
        start_in: last_folder(&state.external),
        file_name: None,
        filters: vec![code_filter(locale)],
    };
    let answer = state.files.pick_file(FileDialog::Save, pick);
    let Ok(Some(target)) = answer.await else {
        return Ok(None);
    };
    let info = blocking(&state.external, move |external| {
        external.create_code_file(&target)
    })
    .await
    .map_err(|error| match error.code {
        // The save dialog is still in mind: say what the name lacks.
        ErrorCode::FileTypeUnsupported => CommandError::new(ErrorCode::CodeFileType),
        _ => error,
    })?;
    log::info!("code file {} created", info.id);
    Ok(Some(info))
}

/// Reads an opened file.
#[tauri::command]
pub async fn external_read(
    state: State<'_, AppState>,
    request: Input<ExternalFileRequest>,
) -> Result<ExternalText, CommandError> {
    let id = request.into_inner().id;
    blocking(&state.external, move |external| external.read(&id)).await
}

/// Compares the file with what was read or saved last.
#[tauri::command]
pub async fn external_check(
    state: State<'_, AppState>,
    request: Input<ExternalFileRequest>,
) -> Result<FileCheck, CommandError> {
    let id = request.into_inner().id;
    blocking(&state.external, move |external| external.check(&id)).await
}

/// "Meine Fassung behalten" after a change from outside.
#[tauri::command]
pub async fn external_keep_mine(
    state: State<'_, AppState>,
    request: Input<ExternalFileRequest>,
) -> Result<(), CommandError> {
    let id = request.into_inner().id;
    blocking(&state.external, move |external| external.keep_mine(&id)).await
}

/// Saves into the file (never if nothing changed).
#[tauri::command]
pub async fn external_save(
    state: State<'_, AppState>,
    request: Input<SaveExternalRequest>,
) -> Result<SaveOutcome, CommandError> {
    let request = request.into_inner();
    let id = request.id;
    let save = SaveRequest {
        text: request.text,
        encoding: request.encoding,
        line_ending: request.line_ending,
        overwrite: request.overwrite,
    };
    blocking(&state.external, move |external| external.save(&id, &save)).await
}

/// "Speichern unter": shows the save dialog and writes the new file; the
/// id then stands for it. `None` if the user cancels. `FILE_EXISTS` if the
/// completed name belongs to a file the dialog did not ask about; the same
/// request with `replace` then writes it.
#[tauri::command]
pub async fn external_save_as(
    state: State<'_, AppState>,
    request: Input<SaveExternalAsRequest>,
) -> Result<Option<ExternalFileInfo>, CommandError> {
    let request = request.into_inner();
    let id = request.id;
    let current = state.external.path(&id).map_err(external_error)?;
    let target = if request.replace {
        state
            .external
            .take_unconfirmed(&id)
            .ok_or_else(|| CommandError::new(ErrorCode::FileUnknown))?
    } else {
        let (format, language) =
            crate::services::external::kind_of_path(&current).map_err(external_error)?;
        let locale = state.ui.locale();
        let filter = match language {
            Some(language) => language_filter(language),
            None => format_filter(format, locale),
        };
        let pick = FilePickRequest {
            title: request.title,
            start_in: current.parent().map(PathBuf::from),
            file_name: current
                .file_name()
                .map(|name| name.to_string_lossy().into_owned()),
            filters: vec![filter],
        };
        let answer = state.files.pick_file(FileDialog::Save, pick);
        let Ok(Some(target)) = answer.await else {
            return Ok(None);
        };
        target
    };
    let save = SaveRequest {
        text: request.text,
        encoding: request.encoding,
        line_ending: request.line_ending,
        overwrite: request.replace,
    };
    let tab = id.clone();
    let info = blocking(&state.external, move |external| {
        external.save_as(&id, &target, &save)
    })
    .await?;
    // The text is saved; from now on the id finds the draft of the new file.
    let key = external_key(&current);
    if let Err(error) = state.external_drafts.discard_for(&key, &tab) {
        log::warn!("recovery draft of the first file not removed: {error}");
    }
    Ok(Some(info))
}

/// Ends the session of a file (its tab was closed). Unknown ids are fine.
#[tauri::command]
pub async fn external_close(
    state: State<'_, AppState>,
    request: Input<ExternalFileRequest>,
) -> Result<(), CommandError> {
    state.external.close(&request.into_inner().id);
    Ok(())
}

/// "In Bibliothek aufnehmen": a copy of the shown text becomes a library
/// document (UTF-8, LF); the file stays as it is. The id stays valid until
/// the tab closes it.
#[tauri::command]
pub async fn external_import(
    state: State<'_, AppState>,
    request: Input<ImportExternalRequest>,
) -> Result<ImportResult, CommandError> {
    let request = request.into_inner();
    let id = request.id.clone();
    let text = request.text;
    let (file_name, data) = blocking(&state.external, move |external| {
        external.import_source(&id, &text)
    })
    .await?;
    let checked = import::check(&file_name, &data).map_err(import_error)?;
    let allow_duplicate = request.allow_duplicate;
    state
        .session
        .with_structure(|structure, documents| async move {
            if !allow_duplicate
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
                .import(&checked.title, checked.format, &checked.content, &file_name)
                .await
                .map_err(document_error)?;
            log::info!("external file taken into the library as {}", meta.id);
            take_tags(&structure, meta.id, checked.format, &checked.content).await;
            Ok(ImportResult::Imported {
                document: DocumentSummary::from(&meta),
            })
        })
        .await
}

/// External files opened last, newest first.
#[tauri::command]
pub async fn external_recent(
    state: State<'_, AppState>,
    request: Input<EmptyRequest>,
) -> Result<Vec<RecentFileEntry>, CommandError> {
    let _ = request.into_inner();
    blocking(&state.external, |external| Ok(external.recent())).await
}

/// Opens an entry of "Zuletzt verwendet".
#[tauri::command]
pub async fn external_open_recent(
    state: State<'_, AppState>,
    request: Input<ExternalFileRequest>,
) -> Result<OpenedFile, CommandError> {
    let recent = request.into_inner().id;
    let path = blocking(&state.external, move |external| {
        external.recent_path(&recent)
    })
    .await?;
    if let Some(library_id) = library_document(&state, path.clone()).await {
        return Ok(OpenedFile::Library { library_id });
    }
    blocking(&state.external, move |external| external.register(&path))
        .await
        .map(OpenedFile::External)
}

/// Removes an entry from "Zuletzt verwendet".
#[tauri::command]
pub async fn external_forget_recent(
    state: State<'_, AppState>,
    request: Input<ExternalFileRequest>,
) -> Result<Vec<RecentFileEntry>, CommandError> {
    let recent = request.into_inner().id;
    blocking(&state.external, move |external| {
        Ok(external.forget_recent(&recent))
    })
    .await
}

/// A file from outside, ready for a tab.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum OpenTarget {
    /// The file is a document of the open library.
    Library {
        id: String,
    },
    External {
        file: ExternalFileInfo,
    },
    /// The file cannot be opened; `name` is its file name.
    Failed {
        name: String,
        error: CommandError,
    },
}

/// The files passed at start or by a second start, oldest first (ADR 0015,
/// decision 15). The interface calls this once it is ready and after each
/// `openRequested` event; the queue is empty afterwards.
#[tauri::command]
pub async fn open_requests_take(
    state: State<'_, AppState>,
    request: Input<EmptyRequest>,
) -> Result<Vec<OpenTarget>, CommandError> {
    let _ = request.into_inner();
    let mut targets = Vec::new();
    for path in state.opening.take() {
        let name = path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
        if let Some(id) = library_document(&state, path.clone()).await {
            targets.push(OpenTarget::Library { id });
            continue;
        }
        match blocking(&state.external, move |external| external.register(&path)).await {
            Ok(file) => {
                log::info!("external file {} opened from outside", file.id);
                targets.push(OpenTarget::External { file });
            }
            Err(error) => targets.push(OpenTarget::Failed { name, error }),
        }
    }
    Ok(targets)
}

/// The folder of the newest recent file that still exists.
fn last_folder(external: &ExternalFiles) -> Option<PathBuf> {
    external
        .recent()
        .iter()
        .filter(|entry| !entry.missing)
        .find_map(|entry| external.recent_path(&entry.id).ok())
        .and_then(|path| path.parent().map(PathBuf::from))
}

/// The filters of the open dialog: everything that opens (the default),
/// the documents and the code files.
fn open_filters(formats: &DocumentFormats, locale: Locale) -> Vec<FileFilter> {
    let documents: Vec<String> = formats.accepted_extensions().map(str::to_owned).collect();
    let all = documents
        .iter()
        .cloned()
        .chain(code::all_extensions().map(str::to_owned))
        .collect();
    vec![
        FileFilter {
            name: match locale {
                Locale::De => "Alle unterstützten Dateien".to_owned(),
                Locale::En => "All supported files".to_owned(),
            },
            extensions: all,
        },
        FileFilter {
            name: open_filter_name(formats, locale),
            extensions: documents,
        },
        code_filter(locale),
    ]
}

/// Every code file (ADR 0044).
fn code_filter(locale: Locale) -> FileFilter {
    FileFilter {
        name: code::filter_name(locale).to_owned(),
        extensions: code::all_extensions().map(str::to_owned).collect(),
    }
}

/// The save filter of one language.
fn language_filter(language: CodeLanguage) -> FileFilter {
    FileFilter {
        name: code::language_filter_name(language),
        extensions: language
            .extensions()
            .iter()
            .map(|extension| (*extension).to_owned())
            .collect(),
    }
}

/// "Dokumente (.txt, .md, .pwrite)": the main extension of every
/// registered format.
fn open_filter_name(formats: &DocumentFormats, locale: Locale) -> String {
    let extensions: Vec<String> = formats
        .iter()
        .map(|entry| format!(".{}", entry.extension))
        .collect();
    let label = match locale {
        Locale::De => "Dokumente",
        Locale::En => "Documents",
    };
    format!("{label} ({})", extensions.join(", "))
}

/// The save filter of one format, from its registry entry.
fn format_filter(format: DocumentFormat, locale: Locale) -> FileFilter {
    let entry = format.spec();
    FileFilter {
        name: entry.filter_name.get(locale).to_owned(),
        extensions: entry
            .accepted_extensions
            .iter()
            .map(|extension| (*extension).to_owned())
            .collect(),
    }
}

pub(crate) fn external_error(error: ExternalError) -> CommandError {
    match error {
        ExternalError::Unknown => CommandError::new(ErrorCode::FileUnknown),
        ExternalError::Missing => CommandError::new(ErrorCode::FileMissing),
        ExternalError::UnsupportedType => CommandError::new(ErrorCode::FileTypeUnsupported),
        ExternalError::TooLarge => CommandError::new(ErrorCode::DocumentTooLarge),
        ExternalError::NotText => CommandError::new(ErrorCode::DocumentNotText),
        ExternalError::InvalidPwrite => CommandError::new(ErrorCode::PwriteInvalid),
        ExternalError::NewerFormat => CommandError::new(ErrorCode::DocumentReadOnly),
        ExternalError::Changed => CommandError::new(ErrorCode::FileChanged),
        ExternalError::ReadOnly => CommandError::new(ErrorCode::FileReadOnly),
        ExternalError::Exists(name) => {
            CommandError::new(ErrorCode::FileExists).with_detail("name", name)
        }
        ExternalError::Unencodable(code) => {
            let character = char::from_u32(code).map(String::from).unwrap_or_default();
            CommandError::new(ErrorCode::FileUnencodable)
                .with_detail("character", character)
                .with_detail("codePoint", format!("U+{code:04X}"))
        }
        ExternalError::TooManyOpen => {
            CommandError::new(ErrorCode::FileSystem).with_detail("reason", "too many open files")
        }
        ExternalError::Io(error) => {
            log::warn!("external file: {error}");
            CommandError::new(ErrorCode::FileSystem)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::extensions;

    /// The dialog filters come from the registry and read as before it.
    #[test]
    fn dialog_filters_come_from_the_format_registry() {
        let formats = &extensions::shared().document_formats;
        assert_eq!(
            open_filter_name(formats, Locale::De),
            "Dokumente (.txt, .md, .pwrite)"
        );
        assert_eq!(
            open_filter_name(formats, Locale::En),
            "Documents (.txt, .md, .pwrite)"
        );
        let markdown = format_filter(DocumentFormat::Md, Locale::De);
        assert_eq!(markdown.name, "Markdown (.md)");
        assert_eq!(markdown.extensions, ["md", "markdown"]);
        let pwrite = format_filter(DocumentFormat::Pwrite, Locale::En);
        assert_eq!(pwrite.name, "Rich text (.pwrite)");
        assert_eq!(pwrite.extensions, ["pwrite"]);
    }

    /// The open dialog offers everything first, then documents and code.
    #[test]
    fn the_open_dialog_offers_documents_and_code_files() {
        let formats = &extensions::shared().document_formats;
        let filters = open_filters(formats, Locale::De);
        let names: Vec<&str> = filters.iter().map(|filter| filter.name.as_str()).collect();
        assert_eq!(
            names,
            [
                "Alle unterstützten Dateien",
                "Dokumente (.txt, .md, .pwrite)",
                "Code-Dateien (JavaScript, Python, Rust …)"
            ]
        );
        for extension in ["txt", "md", "markdown", "pwrite", "py", "ts", "rs", "json"] {
            assert!(filters[0].extensions.iter().any(|known| known == extension));
        }
        assert!(!filters[1].extensions.iter().any(|known| known == "py"));
        assert!(!filters[2].extensions.iter().any(|known| known == "md"));
        let python = language_filter(CodeLanguage::Python);
        assert_eq!(python.name, "Python (.py, .pyw, .pyi)");
        assert_eq!(python.extensions, ["py", "pyw", "pyi"]);
    }
}
