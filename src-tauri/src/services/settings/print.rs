//! Print templates (Phase 15, ADR 0030): header and footer of printing and
//! PDF export, page margins and paper size, saved as named templates in the
//! app settings (`settings.json`, key `print`). They belong to the user, not
//! to a library, and travel with the settings file (`.pwsettings`,
//! `app.print`).
//!
//! * One template is the default; the quick selection before printing
//!   preselects the one used last.
//! * The texts hold placeholders such as `{title}` or `{Seite}`; the
//!   frontend expands them (`src/modules/export/printTemplate.ts`). Rust only
//!   checks lengths and characters.
//! * Loading is lenient: a template that does not parse or check is dropped
//!   on its own, a dangling default or last used template is repaired, and
//!   without any valid template the defaults are used. Changes from the
//!   interface and imported files are checked strictly ([`validate`]).

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use ts_rs::TS;

/// Templates at most.
pub const MAX_TEMPLATES: usize = 20;
/// Characters of a template name at most.
pub const MAX_NAME_CHARS: usize = 60;
/// Characters of one header or footer field at most.
pub const MAX_FIELD_CHARS: usize = 200;
/// Characters of the author at most.
pub const MAX_AUTHOR_CHARS: usize = 100;
/// Characters of a template id at most (a UUID has 36).
const MAX_ID_CHARS: usize = 40;
/// Font size of header and footer in points.
pub const MIN_FONT_SIZE: u32 = 6;
pub const MAX_FONT_SIZE: u32 = 20;
pub const DEFAULT_FONT_SIZE: u32 = 9;
/// Page margins in millimetres.
pub const MIN_MARGIN: u32 = 5;
pub const MAX_MARGIN: u32 = 60;
pub const DEFAULT_MARGIN: u32 = 20;
/// Id of the template every fresh settings file has.
pub const DEFAULT_TEMPLATE_ID: &str = "standard";

/// Paper of the printed pages (CSS `@page { size }`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum PaperSize {
    /// 210 × 297 mm.
    #[default]
    A4,
    /// 148 × 210 mm.
    A5,
    /// 8.5 × 11 in.
    Letter,
    /// 8.5 × 14 in.
    Legal,
}

/// Header or footer: three fields with text and placeholders, and whether a
/// thin line separates it from the text.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct PrintBand {
    pub left: String,
    pub center: String,
    pub right: String,
    /// A line under the header or above the footer.
    pub line: bool,
}

/// Page margins in millimetres; header and footer sit in the top and bottom
/// margin.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct PageMargins {
    pub top: u32,
    pub right: u32,
    pub bottom: u32,
    pub left: u32,
}

impl Default for PageMargins {
    fn default() -> Self {
        Self {
            top: DEFAULT_MARGIN,
            right: DEFAULT_MARGIN,
            bottom: DEFAULT_MARGIN,
            left: DEFAULT_MARGIN,
        }
    }
}

/// A named set of header, footer and page layout.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct PrintTemplate {
    /// Stable id (lower-case letters, digits and `-`), made by the frontend.
    pub id: String,
    pub name: String,
    pub header: PrintBand,
    pub footer: PrintBand,
    /// Font size of header and footer in points.
    pub font_size: u32,
    /// Header and footer also on the first page.
    pub first_page: bool,
    pub paper: PaperSize,
    pub margins: PageMargins,
}

impl PrintTemplate {
    /// The template of a fresh settings file: title and date above, page
    /// numbers below; no address of the webview, no time stamp of the
    /// browser.
    pub fn standard() -> Self {
        Self {
            id: DEFAULT_TEMPLATE_ID.to_owned(),
            name: "Standard".to_owned(),
            header: PrintBand {
                left: "{title}".to_owned(),
                center: String::new(),
                right: "{date}".to_owned(),
                line: true,
            },
            footer: PrintBand {
                left: String::new(),
                center: "{page} / {pages}".to_owned(),
                right: String::new(),
                line: false,
            },
            font_size: DEFAULT_FONT_SIZE,
            first_page: true,
            paper: PaperSize::A4,
            margins: PageMargins::default(),
        }
    }

    pub fn validate(&self) -> Result<(), &'static str> {
        validate_id(&self.id)?;
        let name = self.name.trim();
        if name.is_empty() || name.chars().count() > MAX_NAME_CHARS || has_control(&self.name) {
            return Err("template name");
        }
        for band in [&self.header, &self.footer] {
            for field in [&band.left, &band.center, &band.right] {
                if field.chars().count() > MAX_FIELD_CHARS || has_control(field) {
                    return Err("header or footer text");
                }
            }
        }
        if !(MIN_FONT_SIZE..=MAX_FONT_SIZE).contains(&self.font_size) {
            return Err("font size");
        }
        let margins = self.margins;
        if [margins.top, margins.right, margins.bottom, margins.left]
            .iter()
            .any(|margin| !(MIN_MARGIN..=MAX_MARGIN).contains(margin))
        {
            return Err("margins");
        }
        Ok(())
    }
}

/// The print templates of the user.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct PrintSettings {
    /// At least one, at most [`MAX_TEMPLATES`], ids unique.
    pub templates: Vec<PrintTemplate>,
    /// Id of the default template.
    pub default_template: String,
    /// Id of the template used last; the quick selection preselects it.
    pub last_used: Option<String>,
    /// What `{author}` (`{Autor}`) stands for; empty: nothing.
    pub author: String,
}

impl Default for PrintSettings {
    fn default() -> Self {
        Self {
            templates: vec![PrintTemplate::standard()],
            default_template: DEFAULT_TEMPLATE_ID.to_owned(),
            last_used: None,
            author: String::new(),
        }
    }
}

impl PrintSettings {
    /// Checks everything (changes from the interface, imported files).
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.templates.is_empty() {
            return Err("no template");
        }
        if self.templates.len() > MAX_TEMPLATES {
            return Err("too many templates");
        }
        for (index, template) in self.templates.iter().enumerate() {
            template.validate()?;
            if self.templates[..index]
                .iter()
                .any(|other| other.id == template.id)
            {
                return Err("duplicate template id");
            }
        }
        if !self.has_template(&self.default_template) {
            return Err("default template");
        }
        if let Some(id) = &self.last_used
            && !self.has_template(id)
        {
            return Err("last used template");
        }
        if self.author.chars().count() > MAX_AUTHOR_CHARS || has_control(&self.author) {
            return Err("author");
        }
        Ok(())
    }

    fn has_template(&self, id: &str) -> bool {
        self.templates.iter().any(|template| template.id == id)
    }

    /// Reads the settings of `settings.json` leniently (see the module
    /// documentation): what can be kept is kept, the rest gets defaults.
    pub fn from_value_lenient(value: Value) -> Self {
        let Value::Object(mut object) = value else {
            log::warn!("print settings are not an object; defaults used");
            return Self::default();
        };
        let mut templates: Vec<PrintTemplate> = Vec::new();
        if let Some(Value::Array(entries)) = object.remove("templates") {
            for entry in entries {
                match serde_json::from_value::<PrintTemplate>(entry) {
                    Ok(template)
                        if template.validate().is_ok()
                            && !templates.iter().any(|other| other.id == template.id) =>
                    {
                        templates.push(template);
                    }
                    _ => log::warn!("a print template is invalid and was dropped"),
                }
                if templates.len() == MAX_TEMPLATES {
                    break;
                }
            }
        }
        if templates.is_empty() {
            return Self {
                author: author_from(&mut object),
                ..Self::default()
            };
        }
        let id_of = |value: Option<Value>| match value {
            Some(Value::String(id)) if templates.iter().any(|template| template.id == id) => {
                Some(id)
            }
            _ => None,
        };
        let default_template =
            id_of(object.remove("defaultTemplate")).unwrap_or_else(|| templates[0].id.clone());
        let last_used = id_of(object.remove("lastUsed"));
        Self {
            author: author_from(&mut object),
            templates,
            default_template,
            last_used,
        }
    }
}

fn author_from(object: &mut Map<String, Value>) -> String {
    match object.remove("author") {
        Some(Value::String(author))
            if author.chars().count() <= MAX_AUTHOR_CHARS && !has_control(&author) =>
        {
            author
        }
        _ => String::new(),
    }
}

fn validate_id(id: &str) -> Result<(), &'static str> {
    let valid = !id.is_empty()
        && id.len() <= MAX_ID_CHARS
        && id
            .bytes()
            .all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-'));
    if valid { Ok(()) } else { Err("template id") }
}

/// Control characters (line breaks included) have no place in a header,
/// footer or name: the print CSS writes the text into one line.
fn has_control(text: &str) -> bool {
    text.chars().any(char::is_control)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn template(id: &str, name: &str) -> PrintTemplate {
        PrintTemplate {
            id: id.to_owned(),
            name: name.to_owned(),
            ..PrintTemplate::standard()
        }
    }

    #[test]
    fn the_defaults_are_valid_and_replace_the_address_of_the_webview() {
        let settings = PrintSettings::default();
        assert_eq!(settings.validate(), Ok(()));
        assert_eq!(settings.templates.len(), 1);
        assert_eq!(settings.default_template, DEFAULT_TEMPLATE_ID);
        assert_eq!(settings.last_used, None);
        let standard = &settings.templates[0];
        assert_eq!(standard.header.left, "{title}");
        assert_eq!(standard.footer.center, "{page} / {pages}");
        assert_eq!(standard.paper, PaperSize::A4);
        assert_eq!(standard.margins, PageMargins::default());
    }

    #[test]
    fn serialises_in_camel_case() {
        let value = serde_json::to_value(PrintSettings::default()).unwrap();
        assert_eq!(value["defaultTemplate"], "standard");
        assert_eq!(value["lastUsed"], Value::Null);
        assert_eq!(value["templates"][0]["fontSize"], 9);
        assert_eq!(value["templates"][0]["firstPage"], true);
        assert_eq!(value["templates"][0]["paper"], "a4");
        assert_eq!(value["templates"][0]["margins"]["top"], 20);
        let back: PrintSettings = serde_json::from_value(value).unwrap();
        assert_eq!(back, PrintSettings::default());
    }

    #[test]
    fn invalid_settings_are_refused() {
        let check = |change: fn(&mut PrintSettings)| {
            let mut settings = PrintSettings::default();
            change(&mut settings);
            settings.validate()
        };
        assert_eq!(check(|s| s.templates.clear()), Err("no template"));
        assert_eq!(
            check(|s| s.templates = (0..=MAX_TEMPLATES)
                .map(|n| template(&format!("t{n}"), "T"))
                .collect()),
            Err("too many templates")
        );
        assert_eq!(
            check(|s| s.templates.push(template(DEFAULT_TEMPLATE_ID, "Zwei"))),
            Err("duplicate template id")
        );
        assert_eq!(
            check(|s| s.default_template = "fehlt".to_owned()),
            Err("default template")
        );
        assert_eq!(
            check(|s| s.last_used = Some("fehlt".to_owned())),
            Err("last used template")
        );
        assert_eq!(
            check(|s| s.templates[0].id = "Gross".to_owned()),
            Err("template id")
        );
        assert_eq!(
            check(|s| s.templates[0].name = "  ".to_owned()),
            Err("template name")
        );
        assert_eq!(
            check(|s| s.templates[0].name = "x".repeat(61)),
            Err("template name")
        );
        assert_eq!(
            check(|s| s.templates[0].header.center = "Zeile\nzwei".to_owned()),
            Err("header or footer text")
        );
        assert_eq!(
            check(|s| s.templates[0].footer.right = "x".repeat(201)),
            Err("header or footer text")
        );
        assert_eq!(check(|s| s.templates[0].font_size = 5), Err("font size"));
        assert_eq!(check(|s| s.templates[0].font_size = 21), Err("font size"));
        assert_eq!(check(|s| s.templates[0].margins.bottom = 4), Err("margins"));
        assert_eq!(check(|s| s.templates[0].margins.left = 61), Err("margins"));
        assert_eq!(check(|s| s.author = "a\tb".to_owned()), Err("author"));
        // Placeholders and any other text are fine.
        assert_eq!(
            check(|s| s.templates[0].header.center =
                "{Titel} – {Bibliothek} – {unbekannt} {".to_owned()),
            Ok(())
        );
    }

    #[test]
    fn lenient_loading_keeps_what_is_valid() {
        let mut standard = serde_json::to_value(PrintTemplate::standard()).unwrap();
        standard["name"] = json!("Brief");
        let loaded = PrintSettings::from_value_lenient(json!({
            "templates": [
                { "id": "kaputt" },
                standard,
                { "id": "standard", "name": "Doppelt" },
                "kein Objekt"
            ],
            "defaultTemplate": "kaputt",
            "lastUsed": "standard",
            "author": "Anna Beispiel",
            "spaeter": true
        }));
        assert_eq!(loaded.templates.len(), 1);
        assert_eq!(loaded.templates[0].name, "Brief");
        assert_eq!(
            loaded.default_template, "standard",
            "dangling default repaired"
        );
        assert_eq!(loaded.last_used.as_deref(), Some("standard"));
        assert_eq!(loaded.author, "Anna Beispiel");
        assert_eq!(loaded.validate(), Ok(()));
    }

    #[test]
    fn lenient_loading_falls_back_to_the_defaults() {
        for value in [
            json!(null),
            json!("Standard"),
            json!({}),
            json!({ "templates": [] }),
            json!({ "templates": [{ "id": "x" }], "lastUsed": "x" }),
        ] {
            let loaded = PrintSettings::from_value_lenient(value.clone());
            assert_eq!(loaded, PrintSettings::default(), "{value}");
        }
        // The author survives broken templates.
        let loaded = PrintSettings::from_value_lenient(json!({ "author": "A. B." }));
        assert_eq!(loaded.author, "A. B.");
        assert_eq!(loaded.templates, PrintSettings::default().templates);
    }

    #[test]
    fn a_dangling_last_used_template_is_forgotten() {
        let loaded = PrintSettings::from_value_lenient(json!({
            "templates": [serde_json::to_value(template("brief", "Brief")).unwrap()],
            "defaultTemplate": "brief",
            "lastUsed": "geloescht"
        }));
        assert_eq!(loaded.default_template, "brief");
        assert_eq!(loaded.last_used, None);
    }
}
