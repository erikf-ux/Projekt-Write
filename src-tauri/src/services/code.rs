//! Programming languages of code files (ADR 0044).
//!
//! A code file is an external file (section 9) whose extension names one of
//! these languages. Rust decides which files open and offers the dialog
//! filters; the frontend shows the file in CodeMirror 6 with the language
//! it loads on demand. For saving, a code file is plain text: encoding and
//! line endings stay as they were (ADR 0015).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::services::locale::Locale;

/// A language of the code editor; the serde name is its id.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum CodeLanguage {
    Javascript,
    Typescript,
    Python,
    Html,
    Css,
    Scss,
    Json,
    Xml,
    Yaml,
    Toml,
    Rust,
    Go,
    C,
    Cpp,
    Csharp,
    Java,
    Kotlin,
    Swift,
    Php,
    Ruby,
    Lua,
    Sql,
    Shell,
    Powershell,
    Ini,
    Diff,
}

/// Name and file extensions of a language.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LanguageEntry {
    pub language: CodeLanguage,
    /// Shown in the status bar and the save dialog.
    pub name: &'static str,
    /// Without dot, lower case; the first one is the main extension.
    pub extensions: &'static [&'static str],
}

/// Every language with its extensions, in the order of ADR 0044.
pub const LANGUAGES: &[LanguageEntry] = &[
    entry(
        CodeLanguage::Javascript,
        "JavaScript",
        &["js", "mjs", "cjs", "jsx"],
    ),
    entry(
        CodeLanguage::Typescript,
        "TypeScript",
        &["ts", "mts", "cts", "tsx"],
    ),
    entry(CodeLanguage::Python, "Python", &["py", "pyw", "pyi"]),
    entry(CodeLanguage::Html, "HTML", &["html", "htm"]),
    entry(CodeLanguage::Css, "CSS", &["css"]),
    entry(CodeLanguage::Scss, "SCSS", &["scss"]),
    entry(CodeLanguage::Json, "JSON", &["json"]),
    entry(
        CodeLanguage::Xml,
        "XML",
        &["xml", "svg", "xsd", "xsl", "xslt"],
    ),
    entry(CodeLanguage::Yaml, "YAML", &["yaml", "yml"]),
    entry(CodeLanguage::Toml, "TOML", &["toml"]),
    entry(CodeLanguage::Rust, "Rust", &["rs"]),
    entry(CodeLanguage::Go, "Go", &["go"]),
    entry(CodeLanguage::C, "C", &["c", "h"]),
    entry(
        CodeLanguage::Cpp,
        "C++",
        &["cpp", "cc", "cxx", "hpp", "hh", "hxx"],
    ),
    entry(CodeLanguage::Csharp, "C#", &["cs"]),
    entry(CodeLanguage::Java, "Java", &["java"]),
    entry(CodeLanguage::Kotlin, "Kotlin", &["kt", "kts"]),
    entry(CodeLanguage::Swift, "Swift", &["swift"]),
    entry(CodeLanguage::Php, "PHP", &["php"]),
    entry(CodeLanguage::Ruby, "Ruby", &["rb"]),
    entry(CodeLanguage::Lua, "Lua", &["lua"]),
    entry(CodeLanguage::Sql, "SQL", &["sql"]),
    entry(CodeLanguage::Shell, "Shell", &["sh", "bash", "zsh"]),
    entry(CodeLanguage::Powershell, "PowerShell", &["ps1", "psm1"]),
    entry(
        CodeLanguage::Ini,
        "INI",
        &["ini", "cfg", "conf", "properties"],
    ),
    entry(CodeLanguage::Diff, "Diff", &["diff", "patch"]),
];

const fn entry(
    language: CodeLanguage,
    name: &'static str,
    extensions: &'static [&'static str],
) -> LanguageEntry {
    LanguageEntry {
        language,
        name,
        extensions,
    }
}

impl CodeLanguage {
    /// The language of a file extension (without dot, any case).
    pub fn from_extension(extension: &str) -> Option<Self> {
        LANGUAGES
            .iter()
            .find(|entry| {
                entry
                    .extensions
                    .iter()
                    .any(|known| known.eq_ignore_ascii_case(extension))
            })
            .map(|entry| entry.language)
    }

    /// The language of a file name by its last extension.
    pub fn from_file_name(name: &str) -> Option<Self> {
        let (stem, extension) = name.rsplit_once('.')?;
        if stem.is_empty() {
            // `.gitignore` and similar names have no extension.
            return None;
        }
        Self::from_extension(extension)
    }

    pub fn entry(self) -> &'static LanguageEntry {
        LANGUAGES
            .iter()
            .find(|entry| entry.language == self)
            .expect("every language has an entry")
    }

    pub fn name(self) -> &'static str {
        self.entry().name
    }

    pub fn extensions(self) -> &'static [&'static str] {
        self.entry().extensions
    }
}

/// Every code extension, in the order of [`LANGUAGES`].
pub fn all_extensions() -> impl Iterator<Item = &'static str> {
    LANGUAGES
        .iter()
        .flat_map(|entry| entry.extensions.iter().copied())
}

/// Name of the dialog filter with every code file.
pub fn filter_name(locale: Locale) -> &'static str {
    match locale {
        Locale::De => "Code-Dateien (JavaScript, Python, Rust …)",
        Locale::En => "Code files (JavaScript, Python, Rust …)",
    }
}

/// Name of the dialog filter of one language, for example
/// `Python (.py, .pyw, .pyi)`.
pub fn language_filter_name(language: CodeLanguage) -> String {
    let extensions: Vec<String> = language
        .extensions()
        .iter()
        .map(|extension| format!(".{extension}"))
        .collect();
    format!("{} ({})", language.name(), extensions.join(", "))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::extensions;

    #[test]
    fn every_language_has_one_entry_with_lower_case_extensions() {
        for entry in LANGUAGES {
            assert_eq!(entry.language.entry(), entry);
            assert!(!entry.extensions.is_empty());
            for extension in entry.extensions {
                assert_eq!(*extension, extension.to_ascii_lowercase());
                assert!(!extension.starts_with('.'));
            }
        }
        // The list holds every variant once (serde ids are unique).
        let ids: std::collections::BTreeSet<String> = LANGUAGES
            .iter()
            .map(|entry| serde_json::to_string(&entry.language).unwrap())
            .collect();
        assert_eq!(ids.len(), LANGUAGES.len());
    }

    #[test]
    fn extensions_are_unique_and_never_a_document_format() {
        let mut seen = std::collections::BTreeSet::new();
        for extension in all_extensions() {
            assert!(seen.insert(extension), "{extension} appears twice");
        }
        let formats = &extensions::shared().document_formats;
        for extension in formats.accepted_extensions() {
            assert!(
                CodeLanguage::from_extension(extension).is_none(),
                "{extension} is a document format"
            );
        }
    }

    #[test]
    fn languages_come_from_the_extension_in_any_case() {
        assert_eq!(
            CodeLanguage::from_file_name("main.py"),
            Some(CodeLanguage::Python)
        );
        assert_eq!(
            CodeLanguage::from_file_name("App.TSX"),
            Some(CodeLanguage::Typescript)
        );
        assert_eq!(
            CodeLanguage::from_file_name("archiv.tar.rs"),
            Some(CodeLanguage::Rust)
        );
        assert_eq!(
            CodeLanguage::from_file_name("Makefile.h"),
            Some(CodeLanguage::C)
        );
        assert_eq!(CodeLanguage::from_file_name("notiz.txt"), None);
        assert_eq!(CodeLanguage::from_file_name("Makefile"), None);
        assert_eq!(CodeLanguage::from_file_name(".bashrc"), None);
        assert_eq!(CodeLanguage::from_file_name("bild.png"), None);
    }

    #[test]
    fn filter_names_list_the_extensions() {
        assert_eq!(
            language_filter_name(CodeLanguage::Python),
            "Python (.py, .pyw, .pyi)"
        );
        assert_eq!(language_filter_name(CodeLanguage::Csharp), "C# (.cs)");
        assert_eq!(
            serde_json::to_string(&CodeLanguage::Csharp).unwrap(),
            "\"csharp\""
        );
        assert_eq!(
            serde_json::to_string(&CodeLanguage::Cpp).unwrap(),
            "\"cpp\""
        );
    }
}
