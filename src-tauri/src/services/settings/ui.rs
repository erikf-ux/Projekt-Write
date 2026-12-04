//! Interface settings in `settings.json` (section 9, "Einstellungen";
//! section 11): language, design, zoom, side bar, line width, shortcuts and
//! the window state.
//!
//! Every value is checked twice: when the frontend changes it
//! ([`UiSettings::validate`]) and when the file is loaded. An invalid value in
//! the file is replaced by its default and logged, so one bad entry never
//! makes the whole file unusable (the library path stays intact).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use ts_rs::TS;

use crate::error::CommandError;
use crate::services::settings::print::PrintSettings;

pub const MIN_ZOOM: f64 = 0.5;
pub const MAX_ZOOM: f64 = 2.0;
pub const MIN_SIDEBAR_WIDTH: u32 = 160;
pub const MAX_SIDEBAR_WIDTH: u32 = 640;
pub const DEFAULT_SIDEBAR_WIDTH: u32 = 260;
/// Reading speed for the reading time (section 12: "200 Wörter pro Minute
/// (einstellbar)").
pub const DEFAULT_WORDS_PER_MINUTE: u32 = 200;
pub const MIN_WORDS_PER_MINUTE: u32 = 50;
pub const MAX_WORDS_PER_MINUTE: u32 = 1000;
/// Characters per line of the writing surface while the line width is
/// limited (ADR 0032: the client found the 72 characters of section 11 too
/// narrow, so the width is a setting and starts wider).
pub const DEFAULT_LINE_WIDTH: u32 = 90;
pub const MIN_LINE_WIDTH: u32 = 50;
pub const MAX_LINE_WIDTH: u32 = 200;
/// Commands with their own shortcuts at most.
const MAX_BOUND_COMMANDS: usize = 300;
/// Shortcuts per command at most.
const MAX_KEYS_PER_COMMAND: usize = 4;
const MAX_COMMAND_ID_LEN: usize = 64;
const MAX_CHORD_LEN: usize = 40;
/// `custom:` followed by the 32 hex digits of an imported theme.
const CUSTOM_THEME_PREFIX: &str = "custom:";

/// Modifiers in their canonical order. On macOS `Ctrl` stands for `Cmd`
/// (section 11).
const MODIFIERS: [&str; 3] = ["Ctrl", "Alt", "Shift"];
/// Keys with a name instead of a character (`Plus` because `+` separates the
/// parts of a chord).
const NAMED_KEYS: [&str; 16] = [
    "Plus",
    "Space",
    "Enter",
    "Escape",
    "Tab",
    "Backspace",
    "Delete",
    "Insert",
    "Home",
    "End",
    "PageUp",
    "PageDown",
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
];

/// Language of the interface.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum LanguageSetting {
    /// Follows the system (section 11: "standardmäßig passend zum System").
    #[default]
    System,
    De,
    En,
}

/// The side bar (Explorer).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct SidebarSettings {
    pub visible: bool,
    /// Width in CSS pixels.
    pub width: u32,
}

impl Default for SidebarSettings {
    fn default() -> Self {
        Self {
            visible: true,
            width: DEFAULT_SIDEBAR_WIDTH,
        }
    }
}

/// The reading time of the writing statistics (section 12: "Lesezeit als
/// optionale Anzeige").
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct ReadingTimeSettings {
    /// Shown in the status bar and the statistics.
    pub visible: bool,
    pub words_per_minute: u32,
}

impl Default for ReadingTimeSettings {
    fn default() -> Self {
        Self {
            visible: false,
            words_per_minute: DEFAULT_WORDS_PER_MINUTE,
        }
    }
}

/// The language check (section 14, ADR 0025). The autocorrect is off until
/// the user turns it on; the first start asks (D5).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct LanguageCheckSettings {
    /// The whole language check.
    pub enabled: bool,
    /// Repeated words, double spaces, sentence start.
    pub rules: bool,
    pub autocorrect: bool,
    /// The first start asked about the autocorrect.
    pub autocorrect_asked: bool,
    /// Language of documents without a profile; none: from the interface
    /// language (`de-DE` or `en-US`).
    pub default_language: Option<String>,
    /// Detect the language of each paragraph.
    pub detect: bool,
}

impl Default for LanguageCheckSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            rules: true,
            autocorrect: false,
            autocorrect_asked: false,
            default_language: None,
            detect: true,
        }
    }
}

/// How the writing surface stands out from what is around it (ADR 0035).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum SurfaceStyle {
    /// No sheet: the writing surface has the colour of the window.
    None,
    /// A frame around the text.
    Border,
    /// A sheet of its own colour.
    Background,
    /// A sheet of its own colour with a frame.
    Both,
}

/// The writing surface as a sheet (Phase 16, ADR 0035).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct SurfaceSettings {
    pub style: SurfaceStyle,
    /// The colour of the sheet (and of the frame) as `#rrggbb`; none: the
    /// colours of the design. The text gets a colour that is readable on it.
    pub color: Option<String>,
}

impl Default for SurfaceSettings {
    fn default() -> Self {
        Self {
            style: SurfaceStyle::Both,
            color: None,
        }
    }
}

/// Strength of zooming with the wheel and a pinch, 0.25 to 4 (ADR 0033).
pub const MIN_ZOOM_SPEED: f64 = 0.25;
pub const MAX_ZOOM_SPEED: f64 = 4.0;

/// The interface settings the frontend reads and changes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct UiSettings {
    pub language: LanguageSetting,
    /// `system`, `light`, `dark` or `custom:<id>` of an imported theme.
    pub theme: String,
    /// Zoom factor of the interface, 0.5 to 2.
    pub zoom: f64,
    pub sidebar: SidebarSettings,
    /// Lines of the writing surface at most [`UiSettings::line_width`]
    /// characters wide (section 11); off: the full width of the window.
    pub limit_line_width: bool,
    /// Characters per line while the width is limited, 50 to 200 (ADR 0032).
    /// Settings files without it (before Phase 15) get the default; their
    /// `limitLineWidth` keeps its meaning, so `false` stays the full width.
    pub line_width: u32,
    /// The writing surface as a sheet with frame and colour (ADR 0035).
    pub surface: SurfaceSettings,
    /// Strength of zooming with the mouse wheel and a touchpad pinch in the
    /// Mesh and the PDF view, 0.25 to 4 (ADR 0033).
    pub zoom_speed: f64,
    pub reading_time: ReadingTimeSettings,
    /// External files are saved automatically like library documents
    /// (ADR 0015: optional, off by default).
    pub autosave_external: bool,
    /// Shortcuts that differ from the defaults: command id → chords such as
    /// `Ctrl+Shift+P`. An empty list removes every shortcut of the command.
    pub keybindings: BTreeMap<String, Vec<String>>,
    pub language_check: LanguageCheckSettings,
    /// Print templates: header, footer and page layout (ADR 0030).
    pub print: PrintSettings,
}

impl Default for UiSettings {
    fn default() -> Self {
        Self {
            language: LanguageSetting::System,
            theme: "system".to_owned(),
            zoom: 1.0,
            sidebar: SidebarSettings::default(),
            limit_line_width: true,
            line_width: DEFAULT_LINE_WIDTH,
            surface: SurfaceSettings::default(),
            zoom_speed: 1.0,
            reading_time: ReadingTimeSettings::default(),
            autosave_external: false,
            keybindings: BTreeMap::new(),
            language_check: LanguageCheckSettings::default(),
            print: PrintSettings::default(),
        }
    }
}

/// Keys of [`UiSettings`] in `settings.json` (top level, next to
/// `libraryPath`).
const KEY_LANGUAGE: &str = "language";
const KEY_THEME: &str = "theme";
const KEY_ZOOM: &str = "zoom";
const KEY_SIDEBAR: &str = "sidebar";
const KEY_LIMIT_LINE_WIDTH: &str = "limitLineWidth";
const KEY_LINE_WIDTH: &str = "lineWidth";
const KEY_SURFACE: &str = "surface";
const KEY_ZOOM_SPEED: &str = "zoomSpeed";
const KEY_READING_TIME: &str = "readingTime";
const KEY_AUTOSAVE_EXTERNAL: &str = "autosaveExternal";
const KEY_KEYBINDINGS: &str = "keybindings";
const KEY_LANGUAGE_CHECK: &str = "languageCheck";
const KEY_PRINT: &str = "print";
const KEY_WINDOW: &str = "window";

impl UiSettings {
    /// Checks every value (for changes coming from the frontend).
    pub fn validate(&self) -> Result<(), CommandError> {
        validate_theme(&self.theme)
            .map_err(|reason| CommandError::invalid_input("theme", reason))?;
        validate_zoom(self.zoom).map_err(|reason| CommandError::invalid_input("zoom", reason))?;
        validate_sidebar(&self.sidebar)
            .map_err(|reason| CommandError::invalid_input("sidebar", reason))?;
        validate_line_width(self.line_width)
            .map_err(|reason| CommandError::invalid_input("lineWidth", reason))?;
        validate_surface(&self.surface)
            .map_err(|reason| CommandError::invalid_input("surface", reason))?;
        validate_zoom_speed(self.zoom_speed)
            .map_err(|reason| CommandError::invalid_input("zoomSpeed", reason))?;
        validate_reading_time(&self.reading_time)
            .map_err(|reason| CommandError::invalid_input("readingTime", reason))?;
        validate_keybindings(&self.keybindings)
            .map_err(|reason| CommandError::invalid_input("keybindings", reason))?;
        validate_language_check(&self.language_check)
            .map_err(|reason| CommandError::invalid_input("languageCheck", reason))?;
        self.print
            .validate()
            .map_err(|reason| CommandError::invalid_input("print", reason))?;
        Ok(())
    }

    /// Takes the interface settings out of the top-level object of
    /// `settings.json`. Missing or invalid values get their defaults.
    pub fn take_from(object: &mut Map<String, Value>) -> Self {
        let defaults = Self::default();
        Self {
            language: take(object, KEY_LANGUAGE, |_| Ok(())).unwrap_or(defaults.language),
            theme: take(object, KEY_THEME, |theme: &String| validate_theme(theme))
                .unwrap_or(defaults.theme),
            zoom: take(object, KEY_ZOOM, |zoom: &f64| validate_zoom(*zoom))
                .unwrap_or(defaults.zoom),
            sidebar: take(object, KEY_SIDEBAR, validate_sidebar).unwrap_or(defaults.sidebar),
            limit_line_width: take(object, KEY_LIMIT_LINE_WIDTH, |_| Ok(()))
                .unwrap_or(defaults.limit_line_width),
            line_width: take(object, KEY_LINE_WIDTH, |width: &u32| {
                validate_line_width(*width)
            })
            .unwrap_or(defaults.line_width),
            surface: take(object, KEY_SURFACE, validate_surface).unwrap_or(defaults.surface),
            zoom_speed: take(object, KEY_ZOOM_SPEED, |speed: &f64| {
                validate_zoom_speed(*speed)
            })
            .unwrap_or(defaults.zoom_speed),
            reading_time: take(object, KEY_READING_TIME, validate_reading_time)
                .unwrap_or(defaults.reading_time),
            autosave_external: take(object, KEY_AUTOSAVE_EXTERNAL, |_| Ok(()))
                .unwrap_or(defaults.autosave_external),
            keybindings: take(object, KEY_KEYBINDINGS, validate_keybindings)
                .unwrap_or(defaults.keybindings),
            language_check: take(object, KEY_LANGUAGE_CHECK, validate_language_check)
                .unwrap_or(defaults.language_check),
            // Lenient: one broken template does not cost the others.
            print: object
                .remove(KEY_PRINT)
                .map_or(defaults.print, PrintSettings::from_value_lenient),
        }
    }

    /// Writes the interface settings into the top-level object.
    pub fn put_into(&self, object: &mut Map<String, Value>) {
        let value = serde_json::to_value(self).expect("UiSettings serialize");
        if let Value::Object(fields) = value {
            object.extend(fields);
        }
    }
}

/// Size and position of the main window (physical pixels), restored at
/// start. Rust writes it; the frontend never sees it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WindowState {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

pub const MIN_WINDOW_WIDTH: u32 = 400;
pub const MIN_WINDOW_HEIGHT: u32 = 300;
const MAX_WINDOW_EDGE: u32 = 16_384;
const MAX_WINDOW_COORDINATE: i32 = 65_536;

impl WindowState {
    pub fn validate(&self) -> Result<(), &'static str> {
        if !(MIN_WINDOW_WIDTH..=MAX_WINDOW_EDGE).contains(&self.width)
            || !(MIN_WINDOW_HEIGHT..=MAX_WINDOW_EDGE).contains(&self.height)
        {
            return Err("size");
        }
        if self.x.abs() > MAX_WINDOW_COORDINATE || self.y.abs() > MAX_WINDOW_COORDINATE {
            return Err("position");
        }
        Ok(())
    }

    /// Takes the window state out of the top-level object of `settings.json`.
    pub fn take_from(object: &mut Map<String, Value>) -> Option<Self> {
        take(object, KEY_WINDOW, Self::validate)
    }

    pub fn put_into(state: Option<&Self>, object: &mut Map<String, Value>) {
        if let Some(state) = state {
            object.insert(
                KEY_WINDOW.to_owned(),
                serde_json::to_value(state).expect("WindowState serialize"),
            );
        }
    }
}

/// Removes `key` from `object` and returns its value if it has the right
/// type and passes `check`; otherwise logs and returns `None`.
fn take<T: serde::de::DeserializeOwned>(
    object: &mut Map<String, Value>,
    key: &str,
    check: impl FnOnce(&T) -> Result<(), &'static str>,
) -> Option<T> {
    let value = object.remove(key)?;
    match serde_json::from_value::<T>(value) {
        Ok(parsed) => match check(&parsed) {
            Ok(()) => Some(parsed),
            Err(reason) => {
                log::warn!("setting {key} invalid ({reason}); default used");
                None
            }
        },
        Err(error) => {
            log::warn!("setting {key} invalid ({error}); default used");
            None
        }
    }
}

fn validate_theme(theme: &str) -> Result<(), &'static str> {
    match theme {
        "system" | "light" | "dark" => Ok(()),
        _ => {
            let id = theme
                .strip_prefix(CUSTOM_THEME_PREFIX)
                .ok_or("unknown theme")?;
            if is_theme_id(id) {
                Ok(())
            } else {
                Err("theme id")
            }
        }
    }
}

/// Ids of imported themes: 32 lower-case hex digits.
pub fn is_theme_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn validate_zoom(zoom: f64) -> Result<(), &'static str> {
    if zoom.is_finite() && (MIN_ZOOM..=MAX_ZOOM).contains(&zoom) {
        Ok(())
    } else {
        Err("zoom range")
    }
}

fn validate_sidebar(sidebar: &SidebarSettings) -> Result<(), &'static str> {
    if (MIN_SIDEBAR_WIDTH..=MAX_SIDEBAR_WIDTH).contains(&sidebar.width) {
        Ok(())
    } else {
        Err("width range")
    }
}

fn validate_surface(surface: &SurfaceSettings) -> Result<(), &'static str> {
    match &surface.color {
        Some(color) if !is_hex_color(color) => Err("surface colour"),
        _ => Ok(()),
    }
}

/// `#rrggbb`, as an `<input type="color">` gives it.
fn is_hex_color(value: &str) -> bool {
    value.len() == 7 && value.starts_with('#') && value[1..].chars().all(|c| c.is_ascii_hexdigit())
}

fn validate_zoom_speed(speed: f64) -> Result<(), &'static str> {
    if speed.is_finite() && (MIN_ZOOM_SPEED..=MAX_ZOOM_SPEED).contains(&speed) {
        Ok(())
    } else {
        Err("zoom speed range")
    }
}

fn validate_line_width(width: u32) -> Result<(), &'static str> {
    if (MIN_LINE_WIDTH..=MAX_LINE_WIDTH).contains(&width) {
        Ok(())
    } else {
        Err("line width range")
    }
}

fn validate_language_check(settings: &LanguageCheckSettings) -> Result<(), &'static str> {
    match &settings.default_language {
        Some(tag) if !crate::services::language::dictionaries::is_tag(tag) => {
            Err("defaultLanguage")
        }
        _ => Ok(()),
    }
}

fn validate_reading_time(reading_time: &ReadingTimeSettings) -> Result<(), &'static str> {
    if (MIN_WORDS_PER_MINUTE..=MAX_WORDS_PER_MINUTE).contains(&reading_time.words_per_minute) {
        Ok(())
    } else {
        Err("words per minute range")
    }
}

fn validate_keybindings(bindings: &BTreeMap<String, Vec<String>>) -> Result<(), &'static str> {
    if bindings.len() > MAX_BOUND_COMMANDS {
        return Err("too many commands");
    }
    for (command, chords) in bindings {
        validate_command_id(command)?;
        if chords.len() > MAX_KEYS_PER_COMMAND {
            return Err("too many shortcuts");
        }
        for (index, chord) in chords.iter().enumerate() {
            validate_chord(chord)?;
            if chords[..index].contains(chord) {
                return Err("duplicate shortcut");
            }
        }
    }
    Ok(())
}

/// Command ids look like `palette.show` or `document.new`.
pub fn validate_command_id(id: &str) -> Result<(), &'static str> {
    let valid = !id.is_empty()
        && id.len() <= MAX_COMMAND_ID_LEN
        && id.split('.').count() >= 2
        && id.split('.').all(|part| {
            let mut chars = part.chars();
            chars.next().is_some_and(|c| c.is_ascii_lowercase())
                && chars.all(|c| c.is_ascii_alphanumeric())
        });
    if valid { Ok(()) } else { Err("command id") }
}

/// Checks the canonical form of a shortcut, as the frontend writes it:
/// modifiers in the order `Ctrl`, `Alt`, `Shift`, then one key.
///
/// * A character key is upper case if it has case (`Ctrl+K`, not `Ctrl+k`).
/// * `Shift` combines only with letters and named keys; for other characters
///   the character itself already reflects `Shift` (`Ctrl+?`).
/// * Every key except `F1`–`F24` needs `Ctrl` or `Alt`, so a shortcut can
///   never swallow normal typing.
pub fn validate_chord(chord: &str) -> Result<(), &'static str> {
    if chord.is_empty() || chord.len() > MAX_CHORD_LEN {
        return Err("chord length");
    }
    let parts: Vec<&str> = chord.split('+').collect();
    let (key, modifiers) = parts.split_last().ok_or("chord empty")?;
    let mut previous: Option<usize> = None;
    for modifier in modifiers {
        let index = MODIFIERS
            .iter()
            .position(|known| known == modifier)
            .ok_or("unknown modifier")?;
        if previous.is_some_and(|before| index <= before) {
            return Err("modifier order");
        }
        previous = Some(index);
    }
    let has = |name: &str| modifiers.contains(&name);
    let command_modifier = has("Ctrl") || has("Alt");

    if is_function_key(key) {
        return Ok(());
    }
    if *key == "Plus" {
        // `+` is a character: Shift is part of typing it.
        return match (command_modifier, has("Shift")) {
            (true, false) => Ok(()),
            (_, true) => Err("Shift with a character"),
            (false, false) => Err("needs Ctrl or Alt"),
        };
    }
    if NAMED_KEYS.contains(key) {
        return if command_modifier {
            Ok(())
        } else {
            Err("needs Ctrl or Alt")
        };
    }
    let mut chars = key.chars();
    let (Some(character), None) = (chars.next(), chars.next()) else {
        return Err("unknown key");
    };
    if character.is_control() || character.is_whitespace() || character == '+' {
        return Err("unknown key");
    }
    let has_case = character.is_lowercase() || character.is_uppercase();
    // Canonical letters are upper case; `ß` and other letters without a
    // single upper-case form stay as they are.
    if character.is_lowercase() && character.to_uppercase().count() == 1 {
        return Err("key not upper case");
    }
    if has("Shift") && !has_case {
        return Err("Shift with a character");
    }
    if command_modifier {
        Ok(())
    } else {
        Err("needs Ctrl or Alt")
    }
}

fn is_function_key(key: &str) -> bool {
    key.strip_prefix('F')
        .and_then(|number| number.parse::<u8>().ok())
        .is_some_and(|number| (1..=24).contains(&number) && !key.starts_with("F0"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn canonical_chords_are_accepted() {
        for chord in [
            "Ctrl+Shift+P",
            "Ctrl+N",
            "Ctrl+W",
            "F11",
            "Shift+F10",
            "Ctrl+Plus",
            "Ctrl+=",
            "Ctrl+-",
            "Ctrl+0",
            "Ctrl+,",
            "Ctrl+PageDown",
            "Ctrl+Shift+PageUp",
            "Alt+Ö",
            "Ctrl+ß",
            "Ctrl+Alt+Shift+K",
            "Ctrl+?",
        ] {
            assert_eq!(validate_chord(chord), Ok(()), "{chord}");
        }
    }

    #[test]
    fn invalid_chords_are_rejected() {
        for chord in [
            "",
            "P",
            "Shift+P",
            "Ctrl+p",
            "Shift+Ctrl+P",
            "Ctrl+Ctrl+P",
            "Meta+P",
            "Ctrl+",
            "Ctrl++",
            "Ctrl+Shift+=",
            "Ctrl+Shift+Plus",
            "Plus",
            "Ctrl+ ",
            "Ctrl+\u{7}",
            "Ctrl+AB",
            "Enter",
            "Escape",
            "Shift+Tab",
            "F0",
            "F25",
            "F01",
            "Ctrl+Space+K",
            &"Ctrl+".repeat(10),
        ] {
            assert!(validate_chord(chord).is_err(), "{chord:?} accepted");
        }
    }

    #[test]
    fn command_ids_need_namespace_and_plain_characters() {
        for id in [
            "palette.show",
            "document.new",
            "view.zoomIn",
            "tab.move.left",
        ] {
            assert_eq!(validate_command_id(id), Ok(()), "{id}");
        }
        for id in [
            "palette",
            "",
            "Palette.show",
            "palette.",
            ".show",
            "a.b-c",
            "a.ü",
        ] {
            assert!(validate_command_id(id).is_err(), "{id:?} accepted");
        }
    }

    #[test]
    fn validate_reports_the_field() {
        let mut settings = UiSettings {
            zoom: 3.0,
            ..UiSettings::default()
        };
        let error = settings.validate().unwrap_err();
        assert_eq!(error.details.unwrap()["field"], "zoom");

        settings.zoom = 1.0;
        settings.theme = "custom:XYZ".to_owned();
        assert_eq!(
            settings.validate().unwrap_err().details.unwrap()["field"],
            "theme"
        );

        settings.theme = format!("custom:{}", "a".repeat(32));
        settings.keybindings.insert(
            "palette.show".to_owned(),
            vec!["Ctrl+K".into(), "Ctrl+K".into()],
        );
        assert_eq!(
            settings.validate().unwrap_err().details.unwrap()["field"],
            "keybindings"
        );
        settings
            .keybindings
            .insert("palette.show".to_owned(), vec!["Ctrl+K".into()]);
        assert_eq!(settings.validate(), Ok(()));
    }

    #[test]
    fn loading_keeps_valid_values_and_replaces_invalid_ones() {
        let mut object = json!({
            "language": "de",
            "theme": "neon",
            "zoom": 1.25,
            "sidebar": { "visible": false, "width": 9000 },
            "limitLineWidth": "yes",
            "lineWidth": 20,
            "readingTime": { "visible": true, "wordsPerMinute": 20 },
            "keybindings": { "palette.show": ["Ctrl+K"] },
            "window": { "x": 10, "y": 20, "width": 900, "height": 700, "maximized": true },
            "future": 1
        })
        .as_object()
        .unwrap()
        .clone();
        let settings = UiSettings::take_from(&mut object);
        assert_eq!(settings.language, LanguageSetting::De);
        assert_eq!(settings.theme, "system");
        assert_eq!(settings.zoom, 1.25);
        assert_eq!(settings.sidebar, SidebarSettings::default());
        assert!(settings.limit_line_width);
        // 20 characters per line are below the range: the default.
        assert_eq!(settings.line_width, DEFAULT_LINE_WIDTH);
        // 20 words per minute is below the range: the default.
        assert_eq!(settings.reading_time, ReadingTimeSettings::default());
        assert_eq!(settings.keybindings["palette.show"], vec!["Ctrl+K"]);
        let window = WindowState::take_from(&mut object).unwrap();
        assert_eq!(window.width, 900);
        assert!(window.maximized);
        // Only unknown keys remain.
        assert_eq!(object.keys().collect::<Vec<_>>(), vec!["future"]);
    }

    #[test]
    fn invalid_window_states_are_dropped() {
        for window in [
            json!({ "x": 0, "y": 0, "width": 10, "height": 700, "maximized": false }),
            json!({ "x": 9_999_999, "y": 0, "width": 900, "height": 700, "maximized": false }),
            json!({ "x": 0, "y": 0, "width": 900, "height": 700 }),
            json!("big"),
        ] {
            let mut object = Map::new();
            object.insert("window".to_owned(), window.clone());
            assert_eq!(WindowState::take_from(&mut object), None, "{window}");
        }
    }

    #[test]
    fn settings_round_trip_through_the_object() {
        let mut settings = UiSettings {
            language: LanguageSetting::En,
            theme: "dark".to_owned(),
            zoom: 0.8,
            sidebar: SidebarSettings {
                visible: false,
                width: 300,
            },
            limit_line_width: false,
            line_width: 120,
            surface: SurfaceSettings {
                style: SurfaceStyle::Background,
                color: Some("#fdf6e3".to_owned()),
            },
            zoom_speed: 2.5,
            reading_time: ReadingTimeSettings {
                visible: true,
                words_per_minute: 250,
            },
            autosave_external: true,
            keybindings: BTreeMap::new(),
            language_check: LanguageCheckSettings {
                autocorrect: true,
                default_language: Some("de-CH".to_owned()),
                ..LanguageCheckSettings::default()
            },
            print: PrintSettings {
                author: "Anna Beispiel".to_owned(),
                last_used: Some("standard".to_owned()),
                ..PrintSettings::default()
            },
        };
        settings
            .keybindings
            .insert("focus.toggle".to_owned(), vec![]);
        let mut object = Map::new();
        settings.put_into(&mut object);
        assert_eq!(object["limitLineWidth"], json!(false));
        assert_eq!(object["lineWidth"], json!(120));
        assert_eq!(object["autosaveExternal"], json!(true));
        assert_eq!(
            object["readingTime"],
            json!({ "visible": true, "wordsPerMinute": 250 })
        );
        assert_eq!(UiSettings::take_from(&mut object), settings);
        assert!(object.is_empty());
    }

    #[test]
    fn settings_before_the_line_width_load_compatibly() {
        // A file of Phase 14 knows only the switch: off stays the full width,
        // on gets the new default width.
        for limit in [false, true] {
            let mut object = json!({ "limitLineWidth": limit })
                .as_object()
                .unwrap()
                .clone();
            let settings = UiSettings::take_from(&mut object);
            assert_eq!(settings.limit_line_width, limit);
            assert_eq!(settings.line_width, DEFAULT_LINE_WIDTH);
            assert!(object.is_empty());
        }
        // No file yet: limited, with the default width.
        let settings = UiSettings::take_from(&mut Map::new());
        assert!(settings.limit_line_width);
        assert_eq!(settings.line_width, 90);
    }

    #[test]
    fn surface_and_zoom_speed_are_checked() {
        for color in [None, Some("#ffffff".to_owned()), Some("#1A2b3C".to_owned())] {
            let settings = UiSettings {
                surface: SurfaceSettings {
                    style: SurfaceStyle::Background,
                    color,
                },
                ..UiSettings::default()
            };
            assert_eq!(settings.validate(), Ok(()));
        }
        for color in ["ffffff", "#fff", "#gggggg", "#ffffff0", "rot", "url(x)"] {
            let settings = UiSettings {
                surface: SurfaceSettings {
                    style: SurfaceStyle::Both,
                    color: Some(color.to_owned()),
                },
                ..UiSettings::default()
            };
            assert_eq!(
                settings.validate().unwrap_err().details.unwrap()["field"],
                "surface",
                "{color}"
            );
        }
        for speed in [MIN_ZOOM_SPEED, 1.0, 2.5, MAX_ZOOM_SPEED] {
            let settings = UiSettings {
                zoom_speed: speed,
                ..UiSettings::default()
            };
            assert_eq!(settings.validate(), Ok(()), "{speed}");
        }
        for speed in [0.0, 0.2, 4.1, f64::NAN, f64::INFINITY] {
            let settings = UiSettings {
                zoom_speed: speed,
                ..UiSettings::default()
            };
            assert_eq!(
                settings.validate().unwrap_err().details.unwrap()["field"],
                "zoomSpeed",
                "{speed}"
            );
        }
    }

    #[test]
    fn files_before_phase_16_get_the_sheet_and_the_zoom_speed() {
        // A settings file of Phase 15: neither key; an invalid colour falls
        // back to the default alone.
        let mut object = json!({ "theme": "dark", "lineWidth": 120 })
            .as_object()
            .cloned()
            .unwrap();
        let settings = UiSettings::take_from(&mut object);
        assert_eq!(settings.surface, SurfaceSettings::default());
        assert_eq!(settings.surface.style, SurfaceStyle::Both);
        assert!((settings.zoom_speed - 1.0).abs() < f64::EPSILON);
        assert_eq!(settings.line_width, 120);

        let mut object = json!({
            "surface": { "style": "border", "color": "#336699" },
            "zoomSpeed": 2.0
        })
        .as_object()
        .cloned()
        .unwrap();
        let settings = UiSettings::take_from(&mut object);
        assert_eq!(settings.surface.style, SurfaceStyle::Border);
        assert_eq!(settings.surface.color.as_deref(), Some("#336699"));
        assert!((settings.zoom_speed - 2.0).abs() < f64::EPSILON);

        let mut object = json!({
            "surface": { "style": "both", "color": "javascript:alert(1)" },
            "zoomSpeed": 99
        })
        .as_object()
        .cloned()
        .unwrap();
        let settings = UiSettings::take_from(&mut object);
        assert_eq!(settings.surface, SurfaceSettings::default());
        assert!((settings.zoom_speed - 1.0).abs() < f64::EPSILON);
    }

    #[test]
    fn line_width_is_checked() {
        for width in [MIN_LINE_WIDTH, 72, DEFAULT_LINE_WIDTH, MAX_LINE_WIDTH] {
            let settings = UiSettings {
                line_width: width,
                ..UiSettings::default()
            };
            assert_eq!(settings.validate(), Ok(()), "{width}");
        }
        for width in [0, MIN_LINE_WIDTH - 1, MAX_LINE_WIDTH + 1, u32::MAX] {
            let settings = UiSettings {
                line_width: width,
                ..UiSettings::default()
            };
            assert_eq!(
                settings.validate().unwrap_err().details.unwrap()["field"],
                "lineWidth",
                "{width}"
            );
        }
        for value in [json!(49), json!(201), json!(90.5), json!("90"), json!(-1)] {
            let mut object = Map::new();
            object.insert("lineWidth".to_owned(), value.clone());
            assert_eq!(
                UiSettings::take_from(&mut object).line_width,
                DEFAULT_LINE_WIDTH,
                "{value}"
            );
        }
    }
}
