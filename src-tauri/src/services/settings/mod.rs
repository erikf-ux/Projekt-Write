//! Settings (section 9, "Einstellungen").
//!
//! * [`app`]: app-wide settings in the configuration folder of the system,
//!   needed before a library is open.
//! * [`library`]: library-wide settings in `application_settings`.
//! * [`ui`]: interface settings and window state (part of `settings.json`).
//! * [`print`]: print templates (part of the interface settings, ADR 0030).
//! * [`transfer`]: export, import and reset (`.pwsettings`, ADR 0027).

pub mod app;
pub mod library;
pub mod print;
pub mod transfer;
pub mod ui;
