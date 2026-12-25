//! Uniform error format for every command (section 8):
//! `{ code, messageKey, details? }`.
//!
//! Internal errors are logged on the Rust side and mapped to a generic
//! [`CommandError`]. Stack traces, SQL messages and absolute paths never reach
//! the frontend.

use std::collections::BTreeMap;

use serde::Serialize;
use ts_rs::TS;

/// Maximum length of a single `details` value. Keeps responses small and
/// prevents large inputs from being echoed back.
const MAX_DETAIL_LEN: usize = 200;

/// Stable, machine-readable error codes shared with the frontend.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[ts(export)]
pub enum ErrorCode {
    /// The request was malformed or failed validation in Rust.
    InvalidInput,
    /// A database operation failed.
    Database,
    /// The database was written by a newer version of Project Write.
    SchemaTooNew,
    /// An unexpected internal error occurred.
    Internal,
    /// Tauri rejected the call before it reached a command (for example
    /// because the capability does not allow it). Produced by the frontend
    /// wrapper in `src/services/ipc.ts`, never by a command itself.
    IpcRejected,
    /// Reading or writing a file failed (disk full, no permission …).
    FileSystem,
    /// The command needs an open library.
    LibraryNotOpen,
    /// The folder does not contain a library.
    LibraryNotFound,
    /// `library.json` is damaged.
    LibraryInvalid,
    /// The library was written by a newer version of Project Write.
    LibraryTooNew,
    /// The library is open in another instance.
    LibraryLocked,
    /// The location does not support file locks.
    LibraryLockUnsupported,
    /// The library was moved; `details.path` names the new location.
    LibraryMoved,
    /// A link or an invalid name in the library; `details.path` names it.
    LibraryUnsafePath,
    /// `database/projectwrite.db` is missing.
    LibraryDatabaseMissing,
    /// The database fails the integrity check.
    LibraryDatabaseDamaged,
    /// The copy before a migration failed; nothing was migrated.
    LibraryBackupFailed,
    /// A library move is running.
    LibraryBusy,
    /// The chosen folder contains other files.
    FolderNotEmpty,
    /// The chosen folder already contains a library.
    FolderIsLibrary,
    /// The location needs a confirmation (sync folder or network drive).
    LocationNotAccepted,
    /// The chosen location is no longer known (choose again).
    LocationExpired,
    /// The path cannot be represented as text.
    PathNotUnicode,
    /// The move was cancelled; the library was not changed.
    MoveCancelled,
    /// The target is inside the library or contains it.
    MoveTargetInvalid,
    /// A copied file differed from the original; nothing was switched.
    MoveVerificationFailed,
    /// The moved library could not be opened; the old one stays in use.
    MoveSwitchFailed,
    /// `settings.json` comes from a newer version and is not changed.
    SettingsReadOnly,
    /// `settings.json` could not be written.
    SettingsNotSaved,
    /// No document with this id (or it is in the trash).
    DocumentNotFound,
    /// The document is there, its file in the library is not.
    DocumentFileMissing,
    /// The content exceeds the size limit.
    DocumentTooLarge,
    /// The content is not UTF-8 text.
    DocumentNotText,
    /// The format cannot be edited yet (`.pwrite` before Phase 4).
    DocumentFormatUnsupported,
    /// The file type is not on the import positive list.
    ImportUnsupportedType,
    /// A theme file is not valid (`details.field`).
    ThemeInvalid,
    /// A theme misses a contrast rule (`details.pair`, `details.ratio`).
    ThemeContrast,
    /// Too many imported themes.
    ThemeLimit,
    /// No imported theme with this id.
    ThemeNotFound,
    /// A link with another scheme than http, https or mailto.
    LinkNotAllowed,
    /// The system could not open a link.
    LinkOpenFailed,
    /// A `.pwrite` file that is not valid (format, version or content).
    PwriteInvalid,
    /// The document is read only (a newer `.pwrite` format version).
    DocumentReadOnly,
    /// No open external file with this id (its tab was closed).
    FileUnknown,
    /// The external file no longer exists.
    FileMissing,
    /// The external file was changed outside the app since it was read.
    FileChanged,
    /// The external file cannot be written.
    FileReadOnly,
    /// A file with the name the app completed (an added extension) exists,
    /// and the dialog did not ask about it (`details.name`).
    FileExists,
    /// The chosen encoding cannot represent a character of the text.
    FileUnencodable,
    /// Project Write does not open files with this extension.
    FileTypeUnsupported,
    /// The name for a new code file has no extension of a code language.
    CodeFileType,
    /// No version with this id (removed by the retention rules?).
    VersionNotFound,
    /// A stored version does not match its checksum.
    VersionDamaged,
    /// No subnet with this id.
    SubnetNotFound,
    /// A subnet would lie below itself or one of its subnets.
    SubnetCycle,
    /// A sibling subnet has this name (`details.existing`: its id).
    SubnetNameTaken,
    /// No tag with this id.
    TagNotFound,
    /// A tag has this name (`details.existing`: its id).
    TagNameTaken,
    /// The structure changed since a step of the undo journal.
    StructureChanged,
    /// No medium with this id.
    MediaNotFound,
    /// A file not on the positive list of section 20 (`details.reason`: `type`, `extension`, `macro`, `content`).
    MediaTypeRefused,
    /// A medium above a limit (`details.limit`: `bytes` or `megapixels`, `details.max`).
    MediaTooLarge,
    /// A medium still used by documents is not removed for good (`details.documents`).
    MediaInUse,
    /// No prepared import with this id (cancelled, finished or the library changed).
    ImportNotFound,
    /// The system could not open a medium with its standard program.
    MediaOpenFailed,
    /// A backup or package is damaged, changed or incomplete (`details.reason`).
    BackupRefused,
    /// A backup or package from a newer version of the app.
    BackupNewer,
    /// A backup is already running.
    BackupRunning,
    /// Unpacked, a backup would be far larger than its file explains.
    BackupTooLarge,
    /// The database could not be copied into the backup.
    BackupDatabaseFailed,
    /// The backup target lies inside the library (other than `backups/`).
    BackupTargetInsideLibrary,
    /// The backup was cancelled; nothing of it stays.
    BackupCancelled,
    /// A node of the Mesh does not exist (any more).
    MeshNodeNotFound,
    /// A connection of the Mesh does not exist (any more).
    MeshConnectionNotFound,
    /// The two nodes are already connected.
    MeshConnectionExists,
    /// A suggestion of the Mesh does not exist (any more).
    MeshSuggestionNotFound,
    /// The grouping analysis is already running.
    MeshAnalysisRunning,
    /// The grouping analysis was cancelled; what it found so far stays.
    MeshAnalysisCancelled,
    /// An own dictionary does not exist (any more).
    DictionaryNotFound,
    /// An own dictionary with this name exists.
    DictionaryNameTaken,
    /// The word is not in the own dictionary (any more).
    DictionaryWordNotFound,
    /// There is no dictionary for the language.
    LanguageNoDictionary,
    /// The chosen files are no usable Hunspell dictionary.
    LanguageDictionaryInvalid,
    /// A dictionary shipped with the app cannot be removed.
    LanguageDictionaryBundled,
    /// The chosen folder holds no LanguageTool server.
    LanguageToolNotFound,
    /// Not a settings file of Project Write, or not readable
    /// (`details.reason`: `size`, `json`, `format`, `formatVersion` …).
    SettingsFileInvalid,
    /// A settings file of a newer format version (`details.version`).
    SettingsFileNewer,
    /// A value in a settings file fails its check (`details.key`,
    /// `details.reason`); nothing was changed.
    SettingsValueInvalid,
    /// The previewed settings import is no longer waiting (applied,
    /// cancelled, replaced, or another library was opened).
    SettingsImportExpired,
    /// The system could not show a folder in the file manager.
    FolderOpenFailed,
    /// The cloud AI is switched off (ADR 0045, decision 1).
    AiDisabled,
    /// The system has no key store, so the AI assistant cannot be used.
    AiKeyStoreUnavailable,
    /// The key store of the system refused or failed (locked, access denied).
    AiKeyStoreFailed,
    /// No key is saved for the provider (`details.provider`).
    AiKeyMissing,
    /// No model is chosen for the provider (`details.provider`).
    AiModelMissing,
    /// The previewed request is no longer waiting (sent, discarded, older than ten minutes, or the assistant was switched off).
    AiRequestExpired,
    /// Another request of the assistant is on its way.
    AiBusy,
    /// The request was cancelled.
    AiCancelled,
    /// No connection to the provider.
    AiConnectionFailed,
    /// The provider did not answer in time.
    AiTimeout,
    /// The provider does not accept the key (`details.status`).
    AiKeyInvalid,
    /// The key has no access to the model or the service (`details.status`).
    AiAccessDenied,
    /// A limit of the provider is reached: too many requests or no credit left (`details.status`).
    AiLimitReached,
    /// The account has no credit, or its spend limit is reached (`details.status`).
    AiNoCredit,
    /// The key belongs to a whole organisation and names no workspace (`details.status`).
    AiKeyWithoutWorkspace,
    /// The provider offers the model only while it may keep the requests for a time (`details.status`).
    AiRetentionRequired,
    /// The provider does not offer the service in this country or without billing (`details.status`).
    AiNotAvailable,
    /// The provider does not know the model (`details.status`).
    AiModelUnknown,
    /// The model exists but answers no text questions here (`details.status`).
    AiModelUnsuitable,
    /// The request is too large for the model (`details.status`).
    AiRequestTooLarge,
    /// The provider rejected the request (`details.status`).
    AiRequestRejected,
    /// The model declined to answer.
    AiRefused,
    /// The provider is unavailable or overloaded (`details.status`).
    AiProviderUnavailable,
    /// The answer is larger than 4 MB.
    AiResponseTooLarge,
    /// The answer of the provider does not read.
    AiResponseInvalid,
    /// The answer reached its length limit before any text (all of it thinking).
    AiAnswerEmpty,
    /// The conversation is too long to send; a new one has to start.
    AiConversationTooLong,
}

impl ErrorCode {
    /// All codes, used by tests to verify that every message key is translated.
    pub const ALL: [ErrorCode; 117] = [
        ErrorCode::InvalidInput,
        ErrorCode::Database,
        ErrorCode::SchemaTooNew,
        ErrorCode::Internal,
        ErrorCode::IpcRejected,
        ErrorCode::FileSystem,
        ErrorCode::LibraryNotOpen,
        ErrorCode::LibraryNotFound,
        ErrorCode::LibraryInvalid,
        ErrorCode::LibraryTooNew,
        ErrorCode::LibraryLocked,
        ErrorCode::LibraryLockUnsupported,
        ErrorCode::LibraryMoved,
        ErrorCode::LibraryUnsafePath,
        ErrorCode::LibraryDatabaseMissing,
        ErrorCode::LibraryDatabaseDamaged,
        ErrorCode::LibraryBackupFailed,
        ErrorCode::LibraryBusy,
        ErrorCode::FolderNotEmpty,
        ErrorCode::FolderIsLibrary,
        ErrorCode::LocationNotAccepted,
        ErrorCode::LocationExpired,
        ErrorCode::PathNotUnicode,
        ErrorCode::MoveCancelled,
        ErrorCode::MoveTargetInvalid,
        ErrorCode::MoveVerificationFailed,
        ErrorCode::MoveSwitchFailed,
        ErrorCode::SettingsReadOnly,
        ErrorCode::SettingsNotSaved,
        ErrorCode::DocumentNotFound,
        ErrorCode::DocumentFileMissing,
        ErrorCode::DocumentTooLarge,
        ErrorCode::DocumentNotText,
        ErrorCode::DocumentFormatUnsupported,
        ErrorCode::ImportUnsupportedType,
        ErrorCode::ThemeInvalid,
        ErrorCode::ThemeContrast,
        ErrorCode::ThemeLimit,
        ErrorCode::ThemeNotFound,
        ErrorCode::LinkNotAllowed,
        ErrorCode::LinkOpenFailed,
        ErrorCode::PwriteInvalid,
        ErrorCode::DocumentReadOnly,
        ErrorCode::FileUnknown,
        ErrorCode::FileMissing,
        ErrorCode::FileChanged,
        ErrorCode::FileReadOnly,
        ErrorCode::FileExists,
        ErrorCode::FileUnencodable,
        ErrorCode::FileTypeUnsupported,
        ErrorCode::CodeFileType,
        ErrorCode::VersionNotFound,
        ErrorCode::VersionDamaged,
        ErrorCode::SubnetNotFound,
        ErrorCode::SubnetCycle,
        ErrorCode::SubnetNameTaken,
        ErrorCode::TagNotFound,
        ErrorCode::TagNameTaken,
        ErrorCode::StructureChanged,
        ErrorCode::MediaNotFound,
        ErrorCode::MediaTypeRefused,
        ErrorCode::MediaTooLarge,
        ErrorCode::MediaInUse,
        ErrorCode::ImportNotFound,
        ErrorCode::MediaOpenFailed,
        ErrorCode::BackupRefused,
        ErrorCode::BackupNewer,
        ErrorCode::BackupTooLarge,
        ErrorCode::BackupDatabaseFailed,
        ErrorCode::BackupRunning,
        ErrorCode::BackupTargetInsideLibrary,
        ErrorCode::BackupCancelled,
        ErrorCode::MeshNodeNotFound,
        ErrorCode::MeshConnectionNotFound,
        ErrorCode::MeshConnectionExists,
        ErrorCode::MeshSuggestionNotFound,
        ErrorCode::MeshAnalysisRunning,
        ErrorCode::MeshAnalysisCancelled,
        ErrorCode::DictionaryNotFound,
        ErrorCode::DictionaryNameTaken,
        ErrorCode::DictionaryWordNotFound,
        ErrorCode::LanguageNoDictionary,
        ErrorCode::LanguageDictionaryInvalid,
        ErrorCode::LanguageDictionaryBundled,
        ErrorCode::LanguageToolNotFound,
        ErrorCode::SettingsFileInvalid,
        ErrorCode::SettingsFileNewer,
        ErrorCode::SettingsValueInvalid,
        ErrorCode::SettingsImportExpired,
        ErrorCode::FolderOpenFailed,
        ErrorCode::AiDisabled,
        ErrorCode::AiKeyStoreUnavailable,
        ErrorCode::AiKeyStoreFailed,
        ErrorCode::AiKeyMissing,
        ErrorCode::AiModelMissing,
        ErrorCode::AiRequestExpired,
        ErrorCode::AiBusy,
        ErrorCode::AiCancelled,
        ErrorCode::AiConnectionFailed,
        ErrorCode::AiTimeout,
        ErrorCode::AiKeyInvalid,
        ErrorCode::AiAccessDenied,
        ErrorCode::AiLimitReached,
        ErrorCode::AiNoCredit,
        ErrorCode::AiKeyWithoutWorkspace,
        ErrorCode::AiRetentionRequired,
        ErrorCode::AiNotAvailable,
        ErrorCode::AiModelUnknown,
        ErrorCode::AiModelUnsuitable,
        ErrorCode::AiRequestTooLarge,
        ErrorCode::AiRequestRejected,
        ErrorCode::AiRefused,
        ErrorCode::AiProviderUnavailable,
        ErrorCode::AiResponseTooLarge,
        ErrorCode::AiResponseInvalid,
        ErrorCode::AiAnswerEmpty,
        ErrorCode::AiConversationTooLong,
    ];

    /// Translation key for the user-facing message (see `src/i18n/*.json`).
    pub const fn message_key(self) -> &'static str {
        match self {
            ErrorCode::InvalidInput => "error.invalidInput",
            ErrorCode::Database => "error.database",
            ErrorCode::SchemaTooNew => "error.schemaTooNew",
            ErrorCode::Internal => "error.internal",
            ErrorCode::IpcRejected => "error.ipcRejected",
            ErrorCode::FileSystem => "error.fileSystem",
            ErrorCode::LibraryNotOpen => "error.libraryNotOpen",
            ErrorCode::LibraryNotFound => "error.libraryNotFound",
            ErrorCode::LibraryInvalid => "error.libraryInvalid",
            ErrorCode::LibraryTooNew => "error.libraryTooNew",
            ErrorCode::LibraryLocked => "error.libraryLocked",
            ErrorCode::LibraryLockUnsupported => "error.libraryLockUnsupported",
            ErrorCode::LibraryMoved => "error.libraryMoved",
            ErrorCode::LibraryUnsafePath => "error.libraryUnsafePath",
            ErrorCode::LibraryDatabaseMissing => "error.libraryDatabaseMissing",
            ErrorCode::LibraryDatabaseDamaged => "error.libraryDatabaseDamaged",
            ErrorCode::LibraryBackupFailed => "error.libraryBackupFailed",
            ErrorCode::LibraryBusy => "error.libraryBusy",
            ErrorCode::FolderNotEmpty => "error.folderNotEmpty",
            ErrorCode::FolderIsLibrary => "error.folderIsLibrary",
            ErrorCode::LocationNotAccepted => "error.locationNotAccepted",
            ErrorCode::LocationExpired => "error.locationExpired",
            ErrorCode::PathNotUnicode => "error.pathNotUnicode",
            ErrorCode::MoveCancelled => "error.moveCancelled",
            ErrorCode::MoveTargetInvalid => "error.moveTargetInvalid",
            ErrorCode::MoveVerificationFailed => "error.moveVerificationFailed",
            ErrorCode::MoveSwitchFailed => "error.moveSwitchFailed",
            ErrorCode::SettingsReadOnly => "error.settingsReadOnly",
            ErrorCode::SettingsNotSaved => "error.settingsNotSaved",
            ErrorCode::DocumentNotFound => "error.documentNotFound",
            ErrorCode::DocumentFileMissing => "error.documentFileMissing",
            ErrorCode::DocumentTooLarge => "error.documentTooLarge",
            ErrorCode::DocumentNotText => "error.documentNotText",
            ErrorCode::DocumentFormatUnsupported => "error.documentFormatUnsupported",
            ErrorCode::ImportUnsupportedType => "error.importUnsupportedType",
            ErrorCode::ThemeInvalid => "error.themeInvalid",
            ErrorCode::ThemeContrast => "error.themeContrast",
            ErrorCode::ThemeLimit => "error.themeLimit",
            ErrorCode::ThemeNotFound => "error.themeNotFound",
            ErrorCode::LinkNotAllowed => "error.linkNotAllowed",
            ErrorCode::LinkOpenFailed => "error.linkOpenFailed",
            ErrorCode::PwriteInvalid => "error.pwriteInvalid",
            ErrorCode::DocumentReadOnly => "error.documentReadOnly",
            ErrorCode::FileUnknown => "error.fileUnknown",
            ErrorCode::FileMissing => "error.fileMissing",
            ErrorCode::FileChanged => "error.fileChanged",
            ErrorCode::FileReadOnly => "error.fileReadOnly",
            ErrorCode::FileExists => "error.fileExists",
            ErrorCode::FileUnencodable => "error.fileUnencodable",
            ErrorCode::FileTypeUnsupported => "error.fileTypeUnsupported",
            ErrorCode::CodeFileType => "error.codeFileType",
            ErrorCode::VersionNotFound => "error.versionNotFound",
            ErrorCode::VersionDamaged => "error.versionDamaged",
            ErrorCode::SubnetNotFound => "error.subnetNotFound",
            ErrorCode::SubnetCycle => "error.subnetCycle",
            ErrorCode::SubnetNameTaken => "error.subnetNameTaken",
            ErrorCode::TagNotFound => "error.tagNotFound",
            ErrorCode::TagNameTaken => "error.tagNameTaken",
            ErrorCode::StructureChanged => "error.structureChanged",
            ErrorCode::MediaNotFound => "error.mediaNotFound",
            ErrorCode::MediaTypeRefused => "error.mediaTypeRefused",
            ErrorCode::MediaTooLarge => "error.mediaTooLarge",
            ErrorCode::MediaInUse => "error.mediaInUse",
            ErrorCode::ImportNotFound => "error.importNotFound",
            ErrorCode::MediaOpenFailed => "error.mediaOpenFailed",
            ErrorCode::BackupRefused => "error.backupRefused",
            ErrorCode::BackupNewer => "error.backupNewer",
            ErrorCode::BackupTooLarge => "error.backupTooLarge",
            ErrorCode::BackupDatabaseFailed => "error.backupDatabaseFailed",
            ErrorCode::BackupRunning => "error.backupRunning",
            ErrorCode::BackupTargetInsideLibrary => "error.backupTargetInsideLibrary",
            ErrorCode::BackupCancelled => "error.backupCancelled",
            ErrorCode::MeshNodeNotFound => "error.meshNodeNotFound",
            ErrorCode::MeshConnectionNotFound => "error.meshConnectionNotFound",
            ErrorCode::MeshConnectionExists => "error.meshConnectionExists",
            ErrorCode::MeshSuggestionNotFound => "error.meshSuggestionNotFound",
            ErrorCode::MeshAnalysisRunning => "error.meshAnalysisRunning",
            ErrorCode::MeshAnalysisCancelled => "error.meshAnalysisCancelled",
            ErrorCode::DictionaryNotFound => "error.dictionaryNotFound",
            ErrorCode::DictionaryNameTaken => "error.dictionaryNameTaken",
            ErrorCode::DictionaryWordNotFound => "error.dictionaryWordNotFound",
            ErrorCode::LanguageNoDictionary => "error.languageNoDictionary",
            ErrorCode::LanguageDictionaryInvalid => "error.languageDictionaryInvalid",
            ErrorCode::LanguageDictionaryBundled => "error.languageDictionaryBundled",
            ErrorCode::LanguageToolNotFound => "error.languageToolNotFound",
            ErrorCode::SettingsFileInvalid => "error.settingsFileInvalid",
            ErrorCode::SettingsFileNewer => "error.settingsFileNewer",
            ErrorCode::SettingsValueInvalid => "error.settingsValueInvalid",
            ErrorCode::SettingsImportExpired => "error.settingsImportExpired",
            ErrorCode::FolderOpenFailed => "error.folderOpenFailed",
            ErrorCode::AiDisabled => "error.aiDisabled",
            ErrorCode::AiKeyStoreUnavailable => "error.aiKeyStoreUnavailable",
            ErrorCode::AiKeyStoreFailed => "error.aiKeyStoreFailed",
            ErrorCode::AiKeyMissing => "error.aiKeyMissing",
            ErrorCode::AiModelMissing => "error.aiModelMissing",
            ErrorCode::AiRequestExpired => "error.aiRequestExpired",
            ErrorCode::AiBusy => "error.aiBusy",
            ErrorCode::AiCancelled => "error.aiCancelled",
            ErrorCode::AiConnectionFailed => "error.aiConnectionFailed",
            ErrorCode::AiTimeout => "error.aiTimeout",
            ErrorCode::AiKeyInvalid => "error.aiKeyInvalid",
            ErrorCode::AiAccessDenied => "error.aiAccessDenied",
            ErrorCode::AiLimitReached => "error.aiLimitReached",
            ErrorCode::AiNoCredit => "error.aiNoCredit",
            ErrorCode::AiKeyWithoutWorkspace => "error.aiKeyWithoutWorkspace",
            ErrorCode::AiRetentionRequired => "error.aiRetentionRequired",
            ErrorCode::AiNotAvailable => "error.aiNotAvailable",
            ErrorCode::AiModelUnknown => "error.aiModelUnknown",
            ErrorCode::AiModelUnsuitable => "error.aiModelUnsuitable",
            ErrorCode::AiRequestTooLarge => "error.aiRequestTooLarge",
            ErrorCode::AiRequestRejected => "error.aiRequestRejected",
            ErrorCode::AiRefused => "error.aiRefused",
            ErrorCode::AiProviderUnavailable => "error.aiProviderUnavailable",
            ErrorCode::AiResponseTooLarge => "error.aiResponseTooLarge",
            ErrorCode::AiResponseInvalid => "error.aiResponseInvalid",
            ErrorCode::AiAnswerEmpty => "error.aiAnswerEmpty",
            ErrorCode::AiConversationTooLong => "error.aiConversationTooLong",
        }
    }
}

/// The error value every command returns to the frontend.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS, thiserror::Error)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
#[error("{code:?} ({message_key})")]
pub struct CommandError {
    pub code: ErrorCode,
    pub message_key: String,
    /// Optional machine-readable context, for example the invalid field.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub details: Option<BTreeMap<String, String>>,
}

impl CommandError {
    pub fn new(code: ErrorCode) -> Self {
        Self {
            code,
            message_key: code.message_key().to_owned(),
            details: None,
        }
    }

    /// Validation failure for a named input field.
    pub fn invalid_input(field: &str, reason: impl Into<String>) -> Self {
        Self::new(ErrorCode::InvalidInput)
            .with_detail("field", field)
            .with_detail("reason", reason)
    }

    pub fn with_detail(mut self, key: &str, value: impl Into<String>) -> Self {
        let mut value: String = value.into();
        if value.len() > MAX_DETAIL_LEN {
            let mut cut = MAX_DETAIL_LEN;
            while !value.is_char_boundary(cut) {
                cut -= 1;
            }
            value.truncate(cut);
            value.push('…');
        }
        self.details
            .get_or_insert_with(BTreeMap::new)
            .insert(key.to_owned(), value);
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn serializes_to_uniform_format_without_details() {
        let value = serde_json::to_value(CommandError::new(ErrorCode::Internal)).unwrap();
        assert_eq!(
            value,
            json!({ "code": "INTERNAL", "messageKey": "error.internal" })
        );
    }

    #[test]
    fn serializes_details_for_invalid_input() {
        let value = serde_json::to_value(CommandError::invalid_input("checks", "empty")).unwrap();
        assert_eq!(
            value,
            json!({
                "code": "INVALID_INPUT",
                "messageKey": "error.invalidInput",
                "details": { "field": "checks", "reason": "empty" }
            })
        );
    }

    #[test]
    fn truncates_long_details_on_char_boundary() {
        let long = "ä".repeat(MAX_DETAIL_LEN);
        let error = CommandError::invalid_input("field", long);
        let reason = &error.details.unwrap()["reason"];
        assert!(reason.len() <= MAX_DETAIL_LEN + '…'.len_utf8());
        assert!(reason.ends_with('…'));
    }

    #[test]
    fn every_code_has_a_distinct_message_key() {
        let mut keys: Vec<_> = ErrorCode::ALL.iter().map(|c| c.message_key()).collect();
        keys.sort_unstable();
        keys.dedup();
        assert_eq!(keys.len(), ErrorCode::ALL.len());
    }
}
