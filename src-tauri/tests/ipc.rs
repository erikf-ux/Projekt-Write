//! IPC contract tests through Tauri's real command pipeline (mock runtime):
//! a valid request yields the typed result, every invalid request yields the
//! uniform error format `{ code, messageKey, details? }` (section 8).
//!
//! Library commands run against temporary folders inside `target/`; the
//! folder dialog is replaced by a scripted one.

mod common;

use std::path::{Path, PathBuf};
use std::sync::Arc;

use project_write_lib::clock::Generators;
use project_write_lib::commands;
use project_write_lib::database::Database;
use project_write_lib::services::dialog::ScriptedPicker;
use project_write_lib::services::links::RecordingOpener;
use project_write_lib::services::session::AppDirs;
use project_write_lib::state::AppState;
use serde_json::{Value, json};
use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{
    INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets,
};
use tauri::webview::InvokeRequest;
use tauri::{App, WebviewWindow, WebviewWindowBuilder};

struct TestApp {
    base: PathBuf,
    _dir: Option<tempfile::TempDir>,
    picker: Arc<ScriptedPicker>,
    links: Arc<RecordingOpener>,
    _app: App<MockRuntime>,
    webview: WebviewWindow<MockRuntime>,
}

impl TestApp {
    fn path(&self, relative: &str) -> PathBuf {
        self.base.join(relative)
    }

    /// What the real app does on exit (RunEvent::Exit): close the library.
    fn shut_down(self) {
        use tauri::Manager;
        let state = self._app.state::<AppState>();
        tauri::async_runtime::block_on(state.session.close());
    }
}

fn dirs(base: &Path) -> AppDirs {
    AppDirs {
        config: base.join("config"),
        logs: base.join("logs"),
        documents: Some(base.join("Dokumente")),
        dictionaries: Some(Path::new(env!("CARGO_MANIFEST_DIR")).join("dictionaries")),
    }
}

/// An app instance whose settings and default library folder live in
/// `base`.
fn app_at(base: &Path, dir: Option<tempfile::TempDir>) -> TestApp {
    let picker = Arc::new(ScriptedPicker::default());
    let links = Arc::new(RecordingOpener::default());
    let state = tauri::async_runtime::block_on(AppState::initialize(
        dirs(base),
        picker.clone(),
        picker.clone(),
        links.clone(),
        Generators::system(),
    ))
    .unwrap();
    let app = mock_builder()
        .manage(state)
        .invoke_handler(commands::handler())
        .build(mock_context(noop_assets()))
        .expect("build mock app");
    let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("build mock webview");
    TestApp {
        base: base.to_path_buf(),
        _dir: dir,
        picker,
        links,
        _app: app,
        webview,
    }
}

fn app() -> TestApp {
    let dir = common::temp_dir("pw-ipc-");
    let base = dir.path().to_path_buf();
    app_at(&base, Some(dir))
}

/// Origin of the app's own pages: Tauri serves them from `http://tauri.localhost`
/// on Windows and from `tauri://localhost` elsewhere.
fn local_origin() -> &'static str {
    if cfg!(windows) {
        "http://tauri.localhost"
    } else {
        "tauri://localhost"
    }
}

fn invoke(
    webview: &WebviewWindow<MockRuntime>,
    command: &str,
    body: Value,
) -> Result<Value, Value> {
    invoke_from(webview, local_origin(), command, body)
}

/// Calls a command with `{ request }`.
fn call(app: &TestApp, command: &str, request: Value) -> Result<Value, Value> {
    invoke(&app.webview, command, json!({ "request": request }))
}

/// `documents_list` answers field by field (Phase 22); this turns the
/// answer back into one object per document. Every field has an entry for
/// every document.
fn documents_list(app: &TestApp) -> Vec<Value> {
    let columns = call(app, "documents_list", json!({})).unwrap();
    let columns = columns.as_object().unwrap();
    let count = columns["id"].as_array().unwrap().len();
    (0..count)
        .map(|index| {
            Value::Object(
                columns
                    .iter()
                    .map(|(field, values)| {
                        let values = values.as_array().unwrap();
                        assert_eq!(values.len(), count, "{field}");
                        (field.clone(), values[index].clone())
                    })
                    .collect(),
            )
        })
        .collect()
}

fn invoke_from(
    webview: &WebviewWindow<MockRuntime>,
    origin: &str,
    command: &str,
    body: Value,
) -> Result<Value, Value> {
    get_ipc_response(
        webview,
        InvokeRequest {
            cmd: command.into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: origin.parse().unwrap(),
            body: InvokeBody::Json(body),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        },
    )
    .map(|response| response.deserialize::<Value>().expect("JSON response"))
}

fn assert_error_code(error: &Value, code: &str) {
    let object = error
        .as_object()
        .unwrap_or_else(|| panic!("error is not an object: {error}"));
    assert!(
        object
            .keys()
            .all(|k| ["code", "messageKey", "details"].contains(&k.as_str())),
        "{error}"
    );
    assert_eq!(error["code"], code, "{error}");
    assert!(error["messageKey"].as_str().unwrap().starts_with("error."));
}

fn assert_uniform_error(error: &Value, field: &str) {
    let object = error
        .as_object()
        .unwrap_or_else(|| panic!("error is not an object: {error}"));
    let mut keys: Vec<&str> = object.keys().map(String::as_str).collect();
    keys.sort_unstable();
    assert_eq!(keys, ["code", "details", "messageKey"], "{error}");
    assert_eq!(error["code"], "INVALID_INPUT");
    assert_eq!(error["messageKey"], "error.invalidInput");
    assert_eq!(error["details"]["field"], field, "{error}");
    assert!(error["details"]["reason"].is_string());
}

#[test]
fn valid_request_returns_typed_result() {
    let app = app();
    let value = invoke(
        &app.webview,
        "system_check",
        json!({ "request": { "checks": ["database", "migrations", "foreignKeys", "fullTextSearch"] } }),
    )
    .expect("valid request succeeds");

    assert_eq!(value["appVersion"], env!("CARGO_PKG_VERSION"));
    assert_eq!(value["platform"], std::env::consts::OS);
    assert!(value["sqliteVersion"].as_str().unwrap().starts_with("3."));
    assert_eq!(value["schemaVersion"], Database::supported_version());
    let results = value["results"].as_array().unwrap();
    let checks: Vec<&str> = results
        .iter()
        .map(|r| r["check"].as_str().unwrap())
        .collect();
    assert_eq!(
        checks,
        ["database", "migrations", "foreignKeys", "fullTextSearch"]
    );
    assert!(results.iter().all(|r| r["passed"] == true), "{value}");
}

/// `extensions_list` (ADR 0027): exactly the built-in entries of the
/// registries in Rust, all of origin "builtin"; LanguageTool is the only
/// add-on. Works without a library.
#[test]
fn extensions_list_names_exactly_the_built_in_entries() {
    let app = app();
    let value = call(&app, "extensions_list", json!({})).expect("extensions_list succeeds");
    let entries: Vec<(String, String, String, bool)> = value
        .as_array()
        .expect("a list")
        .iter()
        .map(|entry| {
            let keys: Vec<&String> = entry.as_object().unwrap().keys().collect();
            assert_eq!(keys, ["addOn", "id", "origin", "registry"], "{entry}");
            (
                entry["registry"].as_str().unwrap().to_owned(),
                entry["id"].as_str().unwrap().to_owned(),
                entry["origin"].as_str().unwrap().to_owned(),
                entry["addOn"].as_bool().unwrap(),
            )
        })
        .collect();
    let expected = [
        ("documentFormats", "txt", false),
        ("documentFormats", "md", false),
        ("documentFormats", "pwrite", false),
        ("exporters", "txt", false),
        ("exporters", "markdown", false),
        ("exporters", "pack", false),
        ("exporters", "library", false),
        ("languageEngines", "spelling", false),
        ("languageEngines", "rules", false),
        ("languageEngines", "languagetool", true),
    ]
    .map(|(registry, id, add_on)| {
        (
            registry.to_owned(),
            id.to_owned(),
            "builtin".to_owned(),
            add_on,
        )
    });
    assert_eq!(entries, expected);

    // The request is checked like any other.
    let error = call(&app, "extensions_list", json!({ "extra": 1 })).unwrap_err();
    assert_uniform_error(&error, "request");
    let error = invoke(&app.webview, "extensions_list", json!({})).unwrap_err();
    assert_uniform_error(&error, "request");
}

#[test]
fn invalid_requests_return_the_uniform_error_format() {
    let app = app();
    let cases = [
        (json!({}), "request"),
        (json!({ "request": null }), "request"),
        (json!({ "request": "database" }), "request"),
        (json!({ "request": { "checks": "database" } }), "request"),
        (
            json!({ "request": { "checks": ["database", 7] } }),
            "request",
        ),
        (
            json!({ "request": { "checks": ["../../etc/passwd"] } }),
            "request",
        ),
        (
            json!({ "request": { "checks": ["database"], "path": "/etc" } }),
            "request",
        ),
        (json!({ "request": { "checks": [] } }), "checks"),
        (
            json!({ "request": { "checks": ["database", "database"] } }),
            "checks",
        ),
    ];
    for (body, field) in cases {
        let error = invoke(&app.webview, "system_check", body.clone())
            .expect_err(&format!("must fail: {body}"));
        assert_uniform_error(&error, field);
    }
}

#[test]
fn link_open_hands_web_and_mail_addresses_to_the_system() {
    let app = app();
    for url in [
        "https://example.org/seite?x=1#teil",
        "http://example.org",
        "mailto:anna@example.org",
    ] {
        assert_eq!(
            call(&app, "link_open", json!({ "url": url })),
            Ok(Value::Null),
            "{url}"
        );
    }
    assert_eq!(
        app.links.opened(),
        [
            "https://example.org/seite?x=1#teil",
            "http://example.org",
            "mailto:anna@example.org"
        ]
    );
}

#[test]
fn link_open_refuses_other_addresses_and_malformed_requests() {
    let app = app();
    for url in [
        "javascript:alert(1)",
        "file:///etc/passwd",
        "ftp://example.org",
        "pwrite://dokument",
        "https://example.org/mit leerzeichen",
    ] {
        let error = call(&app, "link_open", json!({ "url": url })).unwrap_err();
        assert_error_code(&error, "LINK_NOT_ALLOWED");
    }
    let too_long = format!("https://example.org/{}", "a".repeat(2048));
    for request in [
        json!({ "url": "" }),
        json!({ "url": too_long }),
        json!({}),
        json!({ "url": 7 }),
        json!({ "url": "https://example.org", "target": "_self" }),
    ] {
        let error = call(&app, "link_open", request.clone()).unwrap_err();
        assert_eq!(error["code"], "INVALID_INPUT", "{request}: {error}");
    }
    assert!(app.links.opened().is_empty());
}

#[test]
fn non_object_payload_is_rejected_in_the_uniform_format() {
    let app = app();
    let error = invoke(&app.webview, "system_check", json!([1, 2, 3])).unwrap_err();
    assert_uniform_error(&error, "request");
}

#[test]
fn unknown_commands_are_rejected_by_tauri() {
    // Tauri itself answers with a plain string here; the frontend wrapper
    // (src/services/ipc.ts) normalises it to IPC_REJECTED.
    let app = app();
    let error = invoke(
        &app.webview,
        "read_text_file",
        json!({ "path": "/etc/passwd" }),
    )
    .unwrap_err();
    assert!(error.is_string(), "{error}");
}

#[test]
fn commands_are_refused_for_remote_origins() {
    // Only the app's own pages may use IPC; there is no "remote" capability.
    let app = app();
    let body = json!({ "request": { "checks": ["database"] } });
    for origin in ["https://example.com", "http://tauri.localhost.example.net"] {
        let error = invoke_from(&app.webview, origin, "system_check", body.clone()).unwrap_err();
        assert!(error.is_string(), "{origin}: {error}");
    }
}

// ---------------------------------------------------------------- library

fn default_location(app: &TestApp) -> Value {
    call(app, "library_default_location", json!({})).unwrap()
}

#[test]
fn first_start_creates_the_library_at_the_default_location() {
    let app = app();
    let status = call(&app, "library_status", json!({})).unwrap();
    assert_eq!(status["state"], "closed", "{status}");
    assert_eq!(status["configuredPath"], Value::Null);

    let choice = default_location(&app);
    assert_eq!(choice["purpose"], "create");
    assert_eq!(choice["contents"], "missing");
    assert_eq!(choice["location"]["kind"], "local");
    let shown = choice["displayPath"].as_str().unwrap();
    assert!(shown.ends_with("ProjectWrite"), "{shown}");

    let status = call(
        &app,
        "library_create",
        json!({ "location": choice["token"], "acceptWarning": false }),
    )
    .unwrap();
    assert_eq!(status["state"], "open", "{status}");
    let library = &status["library"];
    assert_eq!(library["name"], "ProjectWrite");
    assert_eq!(library["journalMode"], "wal");
    assert_eq!(library["documentCount"], 0);
    assert_eq!(library["locationAccepted"], true);
    assert_eq!(library["schemaVersion"], Database::supported_version());
    assert!(app.path("Dokumente/ProjectWrite/library.json").is_file());

    // The path is remembered in the app settings.
    let settings: Value =
        serde_json::from_slice(&std::fs::read(app.path("config/settings.json")).unwrap()).unwrap();
    assert!(
        settings["libraryPath"]
            .as_str()
            .unwrap()
            .ends_with("ProjectWrite")
    );

    // The same location again: it is a library now.
    let again = default_location(&app);
    assert_eq!(again["contents"], "library");
    let error = call(
        &app,
        "library_create",
        json!({ "location": again["token"], "acceptWarning": false }),
    )
    .unwrap_err();
    assert_error_code(&error, "FOLDER_IS_LIBRARY");
}

#[test]
fn the_next_start_opens_the_remembered_library_and_a_second_instance_is_refused() {
    let dir = common::temp_dir("pw-ipc-");
    let first = app_at(dir.path(), None);
    let choice = default_location(&first);
    call(
        &first,
        "library_create",
        json!({ "location": choice["token"], "acceptWarning": false }),
    )
    .unwrap();

    // A second instance with the same settings while the first holds the
    // library: it starts without a library and names the reason.
    let second = app_at(dir.path(), None);
    let status = call(&second, "library_status", json!({})).unwrap();
    assert_eq!(status["state"], "closed", "{status}");
    assert_eq!(status["error"]["code"], "LIBRARY_LOCKED", "{status}");
    assert!(
        status["configuredPath"]
            .as_str()
            .unwrap()
            .ends_with("ProjectWrite")
    );
    let error = call(&second, "library_reopen", json!({})).unwrap_err();
    assert_error_code(&error, "LIBRARY_LOCKED");

    // Once the first instance has ended, "try again" opens it.
    first.shut_down();
    let status = call(&second, "library_reopen", json!({})).unwrap();
    assert_eq!(status["state"], "open", "{status}");
    second.shut_down();

    // A fresh start opens the remembered library by itself.
    let third = app_at(dir.path(), None);
    let status = call(&third, "library_status", json!({})).unwrap();
    assert_eq!(status["state"], "open", "{status}");
}

#[test]
fn folders_come_from_the_dialog_and_are_referred_to_by_token() {
    let app = app();
    let chosen = app.path("Auswahl");
    std::fs::create_dir_all(&chosen).unwrap();
    std::fs::write(chosen.join("Brief.txt"), b"x").unwrap();
    app.picker.push(Some(chosen.clone()));
    app.picker.push(None);

    let choice = call(
        &app,
        "library_choose_location",
        json!({ "purpose": "create", "title": "Ort wählen" }),
    )
    .unwrap();
    // A folder with other files gets the library as subfolder.
    assert_eq!(choice["contents"], "missing");
    assert!(
        choice["displayPath"]
            .as_str()
            .unwrap()
            .ends_with("ProjectWrite")
    );
    assert_eq!(app.picker.requests()[0].title, "Ort wählen");

    // Cancelled dialog.
    let cancelled = call(
        &app,
        "library_choose_location",
        json!({ "purpose": "open", "title": "Bibliothek öffnen" }),
    )
    .unwrap();
    assert_eq!(cancelled, Value::Null);

    // Writing commands need a token chosen for them.
    app.picker.push(Some(app.path("Ziel")));
    let open_choice = call(
        &app,
        "library_choose_location",
        json!({ "purpose": "open", "title": "Bibliothek öffnen" }),
    )
    .unwrap();
    let error = call(
        &app,
        "library_create",
        json!({ "location": open_choice["token"], "acceptWarning": false }),
    )
    .unwrap_err();
    assert_error_code(&error, "LOCATION_EXPIRED");
    assert!(!app.path("Ziel").exists());
    call(
        &app,
        "library_create",
        json!({ "location": choice["token"], "acceptWarning": false }),
    )
    .unwrap();
    assert!(chosen.join("ProjectWrite/library.json").is_file());
    assert_eq!(std::fs::read(chosen.join("Brief.txt")).unwrap(), b"x");

    // Opening accepts any token: the create token now points at a library.
    let status = call(
        &app,
        "library_open",
        json!({ "location": choice["token"], "acceptMoved": false }),
    )
    .unwrap();
    assert_eq!(status["state"], "open");
}

#[test]
fn sync_folders_need_a_confirmation_and_use_the_rollback_journal() {
    let app = app();
    let dropbox = app.path("Dropbox");
    std::fs::create_dir_all(&dropbox).unwrap();
    app.picker.push(Some(dropbox.clone()));
    let choice = call(
        &app,
        "library_choose_location",
        json!({ "purpose": "create", "title": "Ort wählen" }),
    )
    .unwrap();
    assert_eq!(choice["location"]["kind"], "syncFolder", "{choice}");
    assert_eq!(choice["location"]["provider"], "Dropbox");

    let error = call(
        &app,
        "library_create",
        json!({ "location": choice["token"], "acceptWarning": false }),
    )
    .unwrap_err();
    assert_error_code(&error, "LOCATION_NOT_ACCEPTED");
    assert!(!dropbox.join("library.json").exists());

    let status = call(
        &app,
        "library_create",
        json!({ "location": choice["token"], "acceptWarning": true }),
    )
    .unwrap();
    assert_eq!(status["library"]["journalMode"], "rollback", "{status}");
    assert_eq!(status["library"]["locationAccepted"], true);
}

#[test]
fn library_commands_reject_invalid_input_uniformly() {
    let app = app();
    let token = default_location(&app)["token"].clone();
    let cases: Vec<(&str, Value, &str)> = vec![
        ("library_status", json!({ "x": 1 }), "request"),
        ("library_default_location", json!(null), "request"),
        (
            "library_choose_location",
            json!({ "purpose": "delete", "title": "x" }),
            "request",
        ),
        (
            "library_choose_location",
            json!({ "purpose": "open" }),
            "request",
        ),
        (
            "library_choose_location",
            json!({ "purpose": "open", "title": "" }),
            "title",
        ),
        (
            "library_choose_location",
            json!({ "purpose": "open", "title": "a\nb" }),
            "title",
        ),
        ("library_create", json!({ "location": token }), "request"),
        (
            "library_create",
            json!({ "location": "../../etc", "acceptWarning": true }),
            "location",
        ),
        (
            "library_create",
            json!({ "location": "/home/a/ProjectWrite", "acceptWarning": true }),
            "location",
        ),
        (
            "library_create",
            json!({ "location": token, "acceptWarning": true, "path": "/tmp" }),
            "request",
        ),
        (
            "library_open",
            json!({ "location": 5, "acceptMoved": false }),
            "request",
        ),
        (
            "library_open",
            json!({ "location": "C:\\Windows", "acceptMoved": false }),
            "location",
        ),
        (
            "library_move",
            json!({ "location": "", "acceptWarning": false }),
            "location",
        ),
        ("library_cancel_move", json!([]), "request"),
        ("library_accept_location", json!("now"), "request"),
    ];
    for (command, request, field) in cases {
        let mut body = json!({ "request": request });
        if command == "library_move" {
            body["onProgress"] = json!("__CHANNEL__:1");
        }
        let error = invoke(&app.webview, command, body)
            .expect_err(&format!("{command} must fail: {request}"));
        assert_uniform_error(&error, field);
    }
    // Well-formed but unknown token.
    let error = call(
        &app,
        "library_open",
        json!({ "location": "0123456789abcdef0123456789abcdef", "acceptMoved": false }),
    )
    .unwrap_err();
    assert_error_code(&error, "LOCATION_EXPIRED");
}

#[test]
fn commands_that_need_a_library_say_so() {
    let app = app();
    let error = call(&app, "library_accept_location", json!({})).unwrap_err();
    assert_error_code(&error, "LIBRARY_NOT_OPEN");
    assert_eq!(call(&app, "library_cancel_move", json!({})).unwrap(), false);
    let status = call(&app, "library_reopen", json!({})).unwrap();
    assert_eq!(status["state"], "closed");
}

#[test]
fn opening_a_folder_without_a_library_fails_cleanly() {
    let app = app();
    let empty = app.path("leer");
    std::fs::create_dir_all(&empty).unwrap();
    app.picker.push(Some(empty.clone()));
    let choice = call(
        &app,
        "library_choose_location",
        json!({ "purpose": "open", "title": "Bibliothek öffnen" }),
    )
    .unwrap();
    assert_eq!(choice["contents"], "empty");
    let error = call(
        &app,
        "library_open",
        json!({ "location": choice["token"], "acceptMoved": false }),
    )
    .unwrap_err();
    assert_error_code(&error, "LIBRARY_NOT_FOUND");
    assert_eq!(std::fs::read_dir(&empty).unwrap().count(), 0);
}

#[test]
fn the_library_moves_through_the_command_with_progress() {
    let app = app();
    let choice = default_location(&app);
    call(
        &app,
        "library_create",
        json!({ "location": choice["token"], "acceptWarning": false }),
    )
    .unwrap();
    let target = app.path("Neu");
    app.picker.push(Some(target.clone()));
    let choice = call(
        &app,
        "library_choose_location",
        json!({ "purpose": "move", "title": "Neuer Ort" }),
    )
    .unwrap();
    let status = invoke(
        &app.webview,
        "library_move",
        json!({
            "request": { "location": choice["token"], "acceptWarning": false },
            "onProgress": "__CHANNEL__:7"
        }),
    )
    .unwrap();
    assert_eq!(status["state"], "open", "{status}");
    assert!(
        status["library"]["displayPath"]
            .as_str()
            .unwrap()
            .ends_with("Neu")
    );
    assert!(target.join("library.json").is_file());
    // The old folder stays.
    assert!(app.path("Dokumente/ProjectWrite/library.json").is_file());
}

// ---------------------------------------------------------------------------
// Interface settings (Phase 3)

fn default_ui_settings() -> Value {
    json!({
        "language": "system",
        "theme": "system",
        "zoom": 1.0,
        "sidebar": { "visible": true, "width": 260 },
        "limitLineWidth": true,
        "lineWidth": 90,
        "surface": { "style": "both", "color": null },
        "zoomSpeed": 1.0,
        "readingTime": { "visible": false, "wordsPerMinute": 200 },
        "autosaveExternal": false,
        "keybindings": {},
        "languageCheck": {
            "enabled": true,
            "rules": true,
            "autocorrect": false,
            "autocorrectAsked": false,
            "defaultLanguage": null,
            "detect": true
        },
        "print": {
            "templates": [{
                "id": "standard",
                "name": "Standard",
                "header": { "left": "{title}", "center": "", "right": "{date}", "line": true },
                "footer": { "left": "", "center": "{page} / {pages}", "right": "", "line": false },
                "fontSize": 9,
                "firstPage": true,
                "paper": "a4",
                "margins": { "top": 20, "right": 20, "bottom": 20, "left": 20 }
            }],
            "defaultTemplate": "standard",
            "lastUsed": null,
            "author": ""
        }
    })
}

#[test]
fn ui_state_returns_the_settings_language_and_platform() {
    let app = app();
    let state = call(&app, "ui_state", json!({})).unwrap();
    assert_eq!(state["settings"], default_ui_settings());
    assert!(["de", "en"].contains(&state["locale"].as_str().unwrap()));
    let platform = if cfg!(windows) {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    };
    assert_eq!(state["platform"], platform);
    assert_eq!(state["readOnly"], false);
    assert!(
        !app.path("config/settings.json").exists(),
        "reading must not write"
    );
    app.shut_down();
}

#[test]
fn ui_settings_are_saved_and_used_after_a_restart() {
    let dir = common::temp_dir("pw-ipc-");
    let base = dir.path().to_path_buf();
    let app = app_at(&base, None);
    let mut settings = default_ui_settings();
    settings["language"] = json!("de");
    settings["theme"] = json!("dark");
    settings["zoom"] = json!(1.25);
    settings["sidebar"] = json!({ "visible": false, "width": 320 });
    settings["limitLineWidth"] = json!(false);
    settings["lineWidth"] = json!(120);
    settings["readingTime"] = json!({ "visible": true, "wordsPerMinute": 250 });
    settings["keybindings"] = json!({ "palette.show": ["Ctrl+K"], "focus.toggle": [] });
    settings["languageCheck"]["autocorrect"] = json!(true);
    settings["languageCheck"]["defaultLanguage"] = json!("de-CH");
    settings["print"]["templates"][0]["footer"]["center"] = json!("Seite {Seite} von {Seiten}");
    settings["print"]["lastUsed"] = json!("standard");
    settings["print"]["author"] = json!("Anna Beispiel");
    let state = call(
        &app,
        "ui_update_settings",
        json!({ "settings": settings.clone() }),
    )
    .unwrap();
    assert_eq!(state["settings"], settings);
    assert_eq!(state["locale"], "de", "the setting overrides the system");

    let file: Value =
        serde_json::from_slice(&std::fs::read(app.path("config/settings.json")).unwrap()).unwrap();
    assert_eq!(file["zoom"], 1.25);
    assert_eq!(file["keybindings"]["palette.show"], json!(["Ctrl+K"]));
    app.shut_down();

    let again = app_at(&base, Some(dir));
    let state = call(&again, "ui_state", json!({})).unwrap();
    assert_eq!(state["settings"], settings);
    let mut english = settings.clone();
    english["language"] = json!("en");
    let state = call(&again, "ui_update_settings", json!({ "settings": english })).unwrap();
    assert_eq!(state["locale"], "en");
    again.shut_down();
}

#[test]
fn ui_update_rejects_invalid_settings_uniformly() {
    let app = app();
    let with = |key: &str, value: Value| {
        let mut settings = default_ui_settings();
        settings[key] = value;
        json!({ "settings": settings })
    };
    let mut missing = default_ui_settings();
    missing.as_object_mut().unwrap().remove("zoom");
    let mut unknown = default_ui_settings();
    unknown["fontUrl"] = json!("https://example.com/font.woff");
    let cases = [
        (json!({}), "request"),
        (json!({ "settings": missing }), "request"),
        (json!({ "settings": unknown }), "request"),
        (with("language", json!("fr")), "request"),
        (with("zoom", json!("big")), "request"),
        (with("sidebar", json!({ "visible": true })), "request"),
        (with("zoom", json!(3.0)), "zoom"),
        (with("lineWidth", json!(300)), "lineWidth"),
        (with("lineWidth", json!(49)), "lineWidth"),
        (with("zoom", json!(0.1)), "zoom"),
        (with("theme", json!("neon")), "theme"),
        (
            with(
                "readingTime",
                json!({ "visible": true, "wordsPerMinute": 5 }),
            ),
            "readingTime",
        ),
        (with("theme", json!("custom:../../evil")), "theme"),
        (
            with("sidebar", json!({ "visible": true, "width": 20 })),
            "sidebar",
        ),
        (
            with("keybindings", json!({ "palette.show": ["P"] })),
            "keybindings",
        ),
        (
            with(
                "keybindings",
                json!({ "palette.show": ["Ctrl+K", "Ctrl+K"] }),
            ),
            "keybindings",
        ),
        (
            with("keybindings", json!({ "../evil": ["Ctrl+K"] })),
            "keybindings",
        ),
        (
            with("print", {
                let mut print = default_ui_settings()["print"].clone();
                print["defaultTemplate"] = json!("geloescht");
                print
            }),
            "print",
        ),
        (
            with("print", {
                let mut print = default_ui_settings()["print"].clone();
                print["templates"][0]["header"]["left"] = json!("Zeile\nzwei");
                print
            }),
            "print",
        ),
    ];
    for (request, field) in cases {
        let error = call(&app, "ui_update_settings", request.clone())
            .expect_err(&format!("must fail: {request}"));
        assert_uniform_error(&error, field);
    }
    assert!(
        !app.path("config/settings.json").exists(),
        "nothing invalid was written"
    );
    app.shut_down();
}

#[test]
fn ui_settings_of_a_newer_version_are_used_but_not_changed() {
    let dir = common::temp_dir("pw-ipc-");
    let base = dir.path().to_path_buf();
    std::fs::create_dir_all(base.join("config")).unwrap();
    let content = r#"{"formatVersion": 9, "language": "de", "zoom": 1.5}"#;
    std::fs::write(base.join("config/settings.json"), content).unwrap();
    let app = app_at(&base, Some(dir));
    let state = call(&app, "ui_state", json!({})).unwrap();
    assert_eq!(state["readOnly"], true);
    assert_eq!(state["locale"], "de");
    assert_eq!(state["settings"]["zoom"], 1.5);
    let error = call(
        &app,
        "ui_update_settings",
        json!({ "settings": default_ui_settings() }),
    )
    .unwrap_err();
    assert_error_code(&error, "SETTINGS_READ_ONLY");
    assert_eq!(
        std::fs::read_to_string(base.join("config/settings.json")).unwrap(),
        content
    );
    app.shut_down();
}

#[test]
fn ui_event_menu_focus_and_close_commands_validate_their_input() {
    let app = app();
    // Valid requests.
    invoke(
        &app.webview,
        "ui_subscribe",
        json!({ "request": {}, "onEvent": "__CHANNEL__:3" }),
    )
    .unwrap();
    call(
        &app,
        "ui_menu_state",
        json!({ "items": {
            "document.new": { "enabled": true, "shortcut": "Strg+N" },
            "palette.show": { "enabled": true, "shortcut": null },
            "tab.close": { "enabled": false, "shortcut": "Strg+W" }
        } }),
    )
    .unwrap();
    call(&app, "ui_set_focus_mode", json!({ "enabled": true })).unwrap();
    call(&app, "ui_set_focus_mode", json!({ "enabled": false })).unwrap();
    call(&app, "ui_close_response", json!({ "close": false })).unwrap();

    // Invalid requests.
    let cases = [
        ("ui_menu_state", json!({}), "request"),
        (
            "ui_menu_state",
            json!({ "items": { "mesh.layout": { "enabled": true, "shortcut": null } } }),
            "request",
        ),
        (
            "ui_menu_state",
            json!({ "items": { "document.new": { "enabled": "yes", "shortcut": null } } }),
            "request",
        ),
        (
            "ui_menu_state",
            json!({ "items": { "document.new": { "enabled": true, "shortcut": "x".repeat(33) } } }),
            "shortcut",
        ),
        (
            "ui_menu_state",
            json!({ "items": { "document.new": { "enabled": true, "shortcut": "" } } }),
            "shortcut",
        ),
        (
            "ui_menu_state",
            json!({ "items": { "document.new": { "enabled": true, "shortcut": "Strg\nN" } } }),
            "shortcut",
        ),
        ("ui_set_focus_mode", json!({}), "request"),
        ("ui_set_focus_mode", json!({ "enabled": "yes" }), "request"),
        ("ui_close_response", json!({}), "request"),
        (
            "ui_close_response",
            json!({ "close": true, "force": true }),
            "request",
        ),
    ];
    for (command, request, field) in cases {
        let error = call(&app, command, request.clone())
            .expect_err(&format!("{command} must fail: {request}"));
        assert_uniform_error(&error, field);
    }
    let error =
        invoke(&app.webview, "ui_subscribe", json!({ "request": [] })).expect_err("array request");
    assert_uniform_error(&error, "request");
    app.shut_down();
}

// ---------------------------------------------------------------------------
// Documents (Phase 3)

/// An app with a new library at the default location.
fn app_with_library() -> TestApp {
    let app = app();
    let choice = default_location(&app);
    let status = call(
        &app,
        "library_create",
        json!({ "location": choice["token"], "acceptWarning": false }),
    )
    .unwrap();
    assert_eq!(status["state"], "open", "{status}");
    app
}

fn base64(data: &[u8]) -> String {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD.encode(data)
}

#[test]
fn documents_are_created_listed_read_saved_and_renamed() {
    let app = app_with_library();
    let created = call(
        &app,
        "document_create",
        json!({ "title": "  Notiz  ", "format": "txt" }),
    )
    .unwrap();
    assert_eq!(created["title"], "Notiz");
    assert_eq!(created["format"], "txt");
    assert_eq!(created["sizeBytes"], 0);
    assert_eq!(created["originalName"], Value::Null);
    let id = created["id"].as_str().unwrap().to_owned();

    let list = documents_list(&app);
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["id"], id.as_str());
    assert_eq!(list[0]["title"], "Notiz");
    assert_eq!(list[0]["format"], "txt");
    assert_eq!(list[0]["sizeBytes"], 0);
    assert_eq!(list[0]["deletedAt"], Value::Null);

    let read = call(&app, "document_read", json!({ "id": id })).unwrap();
    assert_eq!(read["text"], "");

    let text = "Größe, Maß und „Anführungszeichen“\n\tmit Tab";
    let saved = call(&app, "document_save", json!({ "id": id, "text": text })).unwrap();
    assert_eq!(saved["sizeBytes"], text.len());
    let read = call(&app, "document_read", json!({ "id": id })).unwrap();
    assert_eq!(read["text"], text);
    // Unchanged text is not written again.
    let again = call(&app, "document_save", json!({ "id": id, "text": text })).unwrap();
    assert_eq!(again["updatedAt"], saved["updatedAt"]);

    let renamed = call(
        &app,
        "document_rename",
        json!({ "id": id, "title": "Kapitel 1" }),
    )
    .unwrap();
    assert_eq!(renamed["title"], "Kapitel 1");
    assert_eq!(
        call(&app, "document_read", json!({ "id": id })).unwrap()["text"],
        text,
        "renaming changes only the title"
    );

    let markdown = call(
        &app,
        "document_create",
        json!({ "title": "Plan", "format": "md" }),
    )
    .unwrap();
    assert_eq!(markdown["format"], "md");
    assert_eq!(documents_list(&app).len(), 2);
    app.shut_down();
}

#[test]
fn documents_are_copied_marked_as_favorites_and_recently_opened() {
    let app = app_with_library();
    let created = call(
        &app,
        "document_create",
        json!({ "title": "Kapitel", "format": "md" }),
    )
    .unwrap();
    let id = created["id"].as_str().unwrap().to_owned();
    assert_eq!(created["favoritedAt"], Value::Null);
    assert_eq!(created["lastOpenedAt"], Value::Null);
    call(
        &app,
        "document_save",
        json!({ "id": id, "text": "# Kapitel\n" }),
    )
    .unwrap();

    // Opening is what "Zuletzt verwendet" lists; it changes no content.
    let read = call(&app, "document_read", json!({ "id": id })).unwrap();
    assert!(read["document"]["lastOpenedAt"].is_string(), "{read}");

    let favorite = call(
        &app,
        "document_set_favorite",
        json!({ "id": id, "favorite": true }),
    )
    .unwrap();
    assert!(favorite["favoritedAt"].is_string());
    assert_eq!(favorite["updatedAt"], read["document"]["updatedAt"]);
    let again = call(
        &app,
        "document_set_favorite",
        json!({ "id": id, "favorite": true }),
    )
    .unwrap();
    assert_eq!(
        again["favoritedAt"], favorite["favoritedAt"],
        "stays a favourite since then"
    );
    let plain = call(
        &app,
        "document_set_favorite",
        json!({ "id": id, "favorite": false }),
    )
    .unwrap();
    assert_eq!(plain["favoritedAt"], Value::Null);

    let copy = call(
        &app,
        "document_copy",
        json!({ "id": id, "title": "Kapitel (Kopie)" }),
    )
    .unwrap();
    assert_ne!(copy["id"], id.as_str());
    assert_eq!(copy["title"], "Kapitel (Kopie)");
    assert_eq!(copy["format"], "md");
    let copied = call(&app, "document_read", json!({ "id": copy["id"] })).unwrap();
    assert_eq!(copied["text"], "# Kapitel\n");
    // The copy is a document of its own.
    call(
        &app,
        "document_save",
        json!({ "id": copy["id"], "text": "anders\n" }),
    )
    .unwrap();
    assert_eq!(
        call(&app, "document_read", json!({ "id": id })).unwrap()["text"],
        "# Kapitel\n"
    );
    let missing = call(
        &app,
        "document_copy",
        json!({ "id": "1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c", "title": "X" }),
    )
    .unwrap_err();
    assert_error_code(&missing, "DOCUMENT_NOT_FOUND");
    app.shut_down();
}

#[test]
fn pwrite_documents_keep_their_envelope_and_unknown_fields() {
    let app = app_with_library();
    let created = call(
        &app,
        "document_create",
        json!({ "title": "Roman", "format": "pwrite" }),
    )
    .unwrap();
    assert_eq!(created["format"], "pwrite");
    let id = created["id"].as_str().unwrap().to_owned();
    let file = app.path(&format!(
        "Dokumente/ProjectWrite/documents/richtext/{id}.pwrite"
    ));
    let envelope: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    assert_eq!(envelope["format"], "pwrite");
    assert_eq!(envelope["formatVersion"], 4);
    assert_eq!(envelope["id"], id.as_str());
    assert_eq!(envelope["title"], "Roman");

    let read = call(&app, "document_read", json!({ "id": id })).unwrap();
    assert_eq!(read["readOnly"], false);
    let content: Value = serde_json::from_str(read["text"].as_str().unwrap()).unwrap();
    assert_eq!(content["type"], "doc");

    // A field of a later version survives saving.
    let mut stored = envelope.clone();
    stored["future"] = json!({ "keep": true });
    std::fs::write(&file, serde_json::to_vec(&stored).unwrap()).unwrap();
    let text = json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Hallo" }] }] });
    let saved = call(
        &app,
        "document_save",
        json!({ "id": id, "text": text.to_string() }),
    )
    .unwrap();
    let after: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    assert_eq!(after["content"], text);
    assert_eq!(after["future"], json!({ "keep": true }));
    // Unchanged content is not written again.
    let bytes = std::fs::read(&file).unwrap();
    let again = call(
        &app,
        "document_save",
        json!({ "id": id, "text": text.to_string() }),
    )
    .unwrap();
    assert_eq!(again["updatedAt"], saved["updatedAt"]);
    assert_eq!(std::fs::read(&file).unwrap(), bytes);

    // The copy has its own envelope.
    let copy = call(
        &app,
        "document_copy",
        json!({ "id": id, "title": "Roman (Kopie)" }),
    )
    .unwrap();
    let copy_id = copy["id"].as_str().unwrap();
    let copied: Value = serde_json::from_slice(
        &std::fs::read(app.path(&format!(
            "Dokumente/ProjectWrite/documents/richtext/{copy_id}.pwrite"
        )))
        .unwrap(),
    )
    .unwrap();
    assert_eq!(copied["id"], copy_id);
    assert_eq!(copied["title"], "Roman (Kopie)");
    assert_eq!(copied["content"], text);

    for bad in ["kein JSON", "[1]", r#"{"type": "paragraph"}"#] {
        let error = call(&app, "document_save", json!({ "id": id, "text": bad })).unwrap_err();
        assert!(
            error["code"] == "INVALID_INPUT" || error["code"] == "PWRITE_INVALID",
            "{bad}: {error}"
        );
    }

    // A newer format version opens read only and is never written.
    let mut newer = after.clone();
    newer["formatVersion"] = json!(5);
    std::fs::write(&file, serde_json::to_vec(&newer).unwrap()).unwrap();
    let read = call(&app, "document_read", json!({ "id": id })).unwrap();
    assert_eq!(read["readOnly"], true);
    let before = std::fs::read(&file).unwrap();
    let error = call(
        &app,
        "document_save",
        json!({ "id": id, "text": json!({ "type": "doc", "content": [] }).to_string() }),
    )
    .unwrap_err();
    assert_error_code(&error, "DOCUMENT_READ_ONLY");
    assert_eq!(std::fs::read(&file).unwrap(), before);

    std::fs::write(&file, b"{\"format\": \"other\"}").unwrap();
    let error = call(&app, "document_read", json!({ "id": id })).unwrap_err();
    assert_error_code(&error, "PWRITE_INVALID");
    app.shut_down();
}

#[test]
fn document_commands_need_an_open_library() {
    let app = app();
    let id = "1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c";
    for (command, request) in [
        ("documents_list", json!({})),
        ("document_create", json!({ "title": "A", "format": "txt" })),
        ("document_read", json!({ "id": id })),
        ("document_save", json!({ "id": id, "text": "" })),
        ("document_rename", json!({ "id": id, "title": "B" })),
        ("document_copy", json!({ "id": id, "title": "B" })),
        (
            "document_set_favorite",
            json!({ "id": id, "favorite": true }),
        ),
        (
            "document_import",
            json!({ "fileName": "a.txt", "contentBase64": "", "allowDuplicate": false }),
        ),
    ] {
        let error = call(&app, command, request).unwrap_err();
        assert_error_code(&error, "LIBRARY_NOT_OPEN");
    }
    app.shut_down();
}

#[test]
fn document_commands_reject_invalid_input_uniformly() {
    let app = app_with_library();
    let id = call(
        &app,
        "document_create",
        json!({ "title": "A", "format": "txt" }),
    )
    .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let cases = [
        ("documents_list", json!({ "all": true }), "request"),
        (
            "document_create",
            json!({ "title": "", "format": "txt" }),
            "title",
        ),
        (
            "document_create",
            json!({ "title": "a\nb", "format": "txt" }),
            "title",
        ),
        (
            "document_create",
            json!({ "title": "x".repeat(301), "format": "md" }),
            "title",
        ),
        (
            "document_create",
            json!({ "title": "A", "format": "docx" }),
            "request",
        ),
        ("document_create", json!({ "title": "A" }), "request"),
        ("document_read", json!({ "id": "../../library.json" }), "id"),
        ("document_read", json!({ "id": id.to_uppercase() }), "id"),
        (
            "document_read",
            json!({ "id": id, "path": "/etc" }),
            "request",
        ),
        ("document_save", json!({ "id": id }), "request"),
        ("document_save", json!({ "id": "x", "text": "" }), "id"),
        (
            "document_rename",
            json!({ "id": id, "title": " " }),
            "title",
        ),
        ("document_copy", json!({ "id": id, "title": "" }), "title"),
        ("document_copy", json!({ "id": "x", "title": "A" }), "id"),
        ("document_copy", json!({ "id": id }), "request"),
        (
            "document_set_favorite",
            json!({ "id": id, "favorite": "yes" }),
            "request",
        ),
        ("document_set_favorite", json!({ "id": id }), "request"),
        (
            "document_set_favorite",
            json!({ "id": "../x", "favorite": true }),
            "id",
        ),
        (
            "document_import",
            json!({ "fileName": "../a.txt", "contentBase64": "", "allowDuplicate": false }),
            "fileName",
        ),
        (
            "document_import",
            json!({ "fileName": "a.txt", "contentBase64": "%%%", "allowDuplicate": false }),
            "contentBase64",
        ),
        (
            "document_import",
            json!({ "fileName": "a.txt", "contentBase64": "" }),
            "request",
        ),
    ];
    for (command, request, field) in cases {
        let error = call(&app, command, request.clone())
            .expect_err(&format!("{command} must fail: {request}"));
        assert_uniform_error(&error, field);
    }
    let unknown = "1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c";
    for (command, request) in [
        ("document_read", json!({ "id": unknown })),
        ("document_save", json!({ "id": unknown, "text": "x" })),
        ("document_rename", json!({ "id": unknown, "title": "x" })),
    ] {
        assert_error_code(
            &call(&app, command, request).unwrap_err(),
            "DOCUMENT_NOT_FOUND",
        );
    }
    app.shut_down();
}

#[test]
fn dropped_text_files_are_imported_with_a_duplicate_question() {
    let app = app_with_library();
    let content = "\u{FEFF}# Notiz\r\nZeile zwei\r\n".as_bytes();
    let first = call(
        &app,
        "document_import",
        json!({ "fileName": "Notiz.md", "contentBase64": base64(content), "allowDuplicate": false }),
    )
    .unwrap();
    assert_eq!(first["kind"], "imported", "{first}");
    let document = &first["document"];
    assert_eq!(document["title"], "Notiz");
    assert_eq!(document["format"], "md");
    assert_eq!(document["originalName"], "Notiz.md");
    let text = call(&app, "document_read", json!({ "id": document["id"] })).unwrap();
    assert_eq!(
        text["text"], "# Notiz\nZeile zwei\n",
        "BOM removed, LF line ends"
    );

    // The same text again (also from another file name): ask first.
    let duplicate = call(
        &app,
        "document_import",
        json!({ "fileName": "Kopie.md", "contentBase64": base64("# Notiz\nZeile zwei\n".as_bytes()), "allowDuplicate": false }),
    )
    .unwrap();
    assert_eq!(duplicate["kind"], "duplicate", "{duplicate}");
    assert_eq!(duplicate["existing"]["id"], document["id"]);
    let anyway = call(
        &app,
        "document_import",
        json!({ "fileName": "Kopie.md", "contentBase64": base64(content), "allowDuplicate": true }),
    )
    .unwrap();
    assert_eq!(anyway["kind"], "imported");
    assert_ne!(anyway["document"]["id"], document["id"]);

    // Type checks: extension positive list and content.
    let png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";
    assert_error_code(
        &call(
            &app,
            "document_import",
            json!({ "fileName": "bild.png", "contentBase64": base64(png), "allowDuplicate": false }),
        )
        .unwrap_err(),
        "IMPORT_UNSUPPORTED_TYPE",
    );
    assert_error_code(
        &call(
            &app,
            "document_import",
            json!({ "fileName": "getarnt.txt", "contentBase64": base64(png), "allowDuplicate": false }),
        )
        .unwrap_err(),
        "DOCUMENT_NOT_TEXT",
    );
    assert_eq!(
        documents_list(&app).len(),
        2,
        "rejected files leave nothing behind"
    );
    app.shut_down();
}

// ---------------------------------------------------------------------------
// Themes (Phase 3)

fn theme_file(text_muted: &str) -> String {
    json!({
        "formatVersion": 1,
        "name": "Nacht",
        "base": "dark",
        "colors": {
            "surface": "#1E1E1E", "sidebar": "#252526", "text": "#D4D4D4",
            "textMuted": text_muted, "accent": "#6C9BFF", "error": "#F48771",
            "success": "#4EC97A", "clusterBlue": "#6C9BFF", "clusterGreen": "#4EC97A",
            "clusterViolet": "#B58CFF", "clusterOrange": "#F0A050", "clusterGrey": "#9AA0A6"
        }
    })
    .to_string()
}

#[test]
fn themes_are_imported_activated_and_removed() {
    let app = app();
    let state = call(
        &app,
        "theme_import",
        json!({ "content": theme_file("#A0A4AA") }),
    )
    .unwrap();
    let themes = state["customThemes"].as_array().unwrap();
    assert_eq!(themes.len(), 1);
    let id = themes[0]["id"].as_str().unwrap().to_owned();
    assert_eq!(themes[0]["name"], "Nacht");
    assert_eq!(themes[0]["colors"]["textMuted"], "#A0A4AA");
    assert_eq!(state["settings"]["theme"], format!("custom:{id}"));
    assert!(app.path(&format!("config/themes/{id}.json")).is_file());

    let state = call(&app, "theme_remove", json!({ "id": id })).unwrap();
    assert_eq!(state["settings"]["theme"], "system");
    assert!(state["customThemes"].as_array().unwrap().is_empty());
    assert!(!app.path(&format!("config/themes/{id}.json")).exists());
    app.shut_down();
}

#[test]
fn theme_commands_reject_invalid_files_and_input() {
    let app = app();
    let error = call(&app, "theme_import", json!({ "content": "{" })).unwrap_err();
    assert_error_code(&error, "THEME_INVALID");
    let error = call(
        &app,
        "theme_import",
        json!({ "content": theme_file("#555555") }),
    )
    .unwrap_err();
    assert_error_code(&error, "THEME_CONTRAST");
    assert_eq!(error["details"]["pair"], "textMuted/surface");
    let error = call(
        &app,
        "theme_import",
        json!({ "content": theme_file("rgb(1,2,3)") }),
    )
    .unwrap_err();
    assert_error_code(&error, "THEME_INVALID");
    assert_eq!(error["details"]["field"], "colors.textMuted");

    for (command, request, field) in [
        ("theme_import", json!({}), "request"),
        (
            "theme_import",
            json!({ "content": " ".repeat(64 * 1024 + 1) }),
            "content",
        ),
        (
            "theme_import",
            json!({ "content": "{}", "path": "/x" }),
            "request",
        ),
        ("theme_remove", json!({ "id": "../settings" }), "id"),
        (
            "theme_remove",
            json!({ "id": "ABCDEF0123456789ABCDEF0123456789" }),
            "id",
        ),
    ] {
        let error = call(&app, command, request.clone())
            .expect_err(&format!("{command} must fail: {request}"));
        assert_uniform_error(&error, field);
    }
    let error = call(
        &app,
        "theme_remove",
        json!({ "id": "0123456789abcdef0123456789abcdef" }),
    )
    .unwrap_err();
    assert_error_code(&error, "THEME_NOT_FOUND");
    assert!(!app.path("config/themes").exists(), "nothing was stored");
    app.shut_down();
}

/// A file of the user outside the library, inside the test folder.
fn user_file(app: &TestApp, name: &str, data: &[u8]) -> PathBuf {
    let path = app.path(&format!("Eigene Dateien/{name}"));
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, data).unwrap();
    path
}

fn open_external(app: &TestApp, path: &Path) -> Value {
    app.picker.push(Some(path.to_path_buf()));
    let info = call(app, "external_open", json!({ "title": "Öffnen" })).unwrap();
    assert_eq!(info["name"], path.file_name().unwrap().to_str().unwrap());
    info
}

#[test]
fn external_files_keep_encoding_line_endings_and_unchanged_bytes() {
    let app = app();
    // UTF-16 LE with byte order mark and CRLF.
    let original: Vec<u8> = [0xFF, 0xFE]
        .into_iter()
        .chain(
            "Größe\r\nZeile\r\n"
                .encode_utf16()
                .flat_map(u16::to_le_bytes),
        )
        .collect();
    let path = user_file(&app, "brief.txt", &original);
    let info = open_external(&app, &path);
    assert_eq!(info["format"], "txt");
    assert_eq!(info["large"], false);
    assert!(info["folder"].as_str().unwrap().ends_with("Eigene Dateien"));
    assert!(info.get("path").is_none());
    let id = info["id"].as_str().unwrap().to_owned();
    let (dialog, request) = app.picker.file_requests().pop().unwrap();
    assert_eq!(
        dialog,
        project_write_lib::services::dialog::FileDialog::Open
    );
    assert_eq!(request.title, "Öffnen");

    let text = call(&app, "external_read", json!({ "id": id })).unwrap();
    assert_eq!(text["text"], "Größe\nZeile\n");
    assert_eq!(text["encoding"], "utf16Le");
    assert_eq!(text["lineEnding"], "crlf");
    assert_eq!(text["mixedLineEndings"], false);
    assert_eq!(text["readOnly"], false);

    let save = |text: &str, overwrite: bool| {
        call(
            &app,
            "external_save",
            json!({ "id": id, "text": text, "encoding": "utf16Le", "lineEnding": "crlf", "overwrite": overwrite }),
        )
    };
    assert_eq!(save("Größe\nZeile\n", false).unwrap(), "unchanged");
    assert_eq!(std::fs::read(&path).unwrap(), original);
    assert_eq!(save("Größe\nZeile\nNeu\n", false).unwrap(), "saved");
    let expected: Vec<u8> = [0xFF, 0xFE]
        .into_iter()
        .chain(
            "Größe\r\nZeile\r\nNeu\r\n"
                .encode_utf16()
                .flat_map(u16::to_le_bytes),
        )
        .collect();
    assert_eq!(std::fs::read(&path).unwrap(), expected);
    let check = call(&app, "external_check", json!({ "id": id })).unwrap();
    assert_eq!(check, json!({ "status": "unchanged", "readOnly": false }));

    // A change from outside: reported, never overwritten without consent.
    std::fs::write(&path, b"von au\xC3\x9Fen\n").unwrap();
    let check = call(&app, "external_check", json!({ "id": id })).unwrap();
    assert_eq!(check["status"], "changed");
    assert_error_code(&save("Meine Fassung\n", false).unwrap_err(), "FILE_CHANGED");
    assert_eq!(std::fs::read(&path).unwrap(), "von außen\n".as_bytes());
    call(&app, "external_keep_mine", json!({ "id": id })).unwrap();
    assert_eq!(save("Meine Fassung\n", false).unwrap(), "saved");

    // Windows-1252 cannot hold every character: nothing is written.
    let error = call(
        &app,
        "external_save",
        json!({ "id": id, "text": "Pfeil →\n", "encoding": "windows1252", "lineEnding": "lf", "overwrite": false }),
    )
    .unwrap_err();
    assert_error_code(&error, "FILE_UNENCODABLE");
    assert_eq!(error["details"]["codePoint"], "U+2192");

    // Save as: the id stands for the new file, the old one stays.
    let target = app.path("Eigene Dateien/kopie");
    app.picker.push(Some(target.clone()));
    let copy = call(
        &app,
        "external_save_as",
        json!({ "id": id, "title": "Speichern unter", "text": "Kopie\n", "encoding": "utf8", "lineEnding": "lf" }),
    )
    .unwrap();
    assert_eq!(copy["id"], id.as_str());
    assert_eq!(copy["name"], "kopie.txt");
    assert_eq!(
        std::fs::read(app.path("Eigene Dateien/kopie.txt")).unwrap(),
        b"Kopie\n"
    );
    let (dialog, request) = app.picker.file_requests().pop().unwrap();
    assert_eq!(
        dialog,
        project_write_lib::services::dialog::FileDialog::Save
    );
    assert_eq!(request.file_name.as_deref(), Some("brief.txt"));
    // Cancelled dialogs change nothing.
    let cancelled = call(&app, "external_open", json!({ "title": "Öffnen" })).unwrap();
    assert_eq!(cancelled, Value::Null);

    // Recently used, newest first; a missing entry is marked and removable.
    let recent = call(&app, "external_recent", json!({})).unwrap();
    let names: Vec<_> = recent
        .as_array()
        .unwrap()
        .iter()
        .map(|entry| entry["name"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(names, ["kopie.txt", "brief.txt"]);
    std::fs::remove_file(&path).unwrap();
    let recent = call(&app, "external_recent", json!({})).unwrap();
    assert_eq!(recent[1]["missing"], true);
    let error = call(
        &app,
        "external_open_recent",
        json!({ "id": recent[1]["id"] }),
    )
    .unwrap_err();
    assert_error_code(&error, "FILE_MISSING");
    let left = call(
        &app,
        "external_forget_recent",
        json!({ "id": recent[1]["id"] }),
    )
    .unwrap();
    assert_eq!(left.as_array().unwrap().len(), 1);
    let again = call(
        &app,
        "external_open_recent",
        json!({ "id": recent[0]["id"] }),
    )
    .unwrap();
    assert_eq!(again["id"], id.as_str());
    let settings: Value =
        serde_json::from_slice(&std::fs::read(app.path("config/settings.json")).unwrap()).unwrap();
    assert_eq!(settings["recentFiles"].as_array().unwrap().len(), 1);

    call(&app, "external_close", json!({ "id": id })).unwrap();
    let error = call(&app, "external_read", json!({ "id": id })).unwrap_err();
    assert_error_code(&error, "FILE_UNKNOWN");
    app.shut_down();
}

/// Opens a file as "Datei öffnen …" does and reads it; its id.
fn read_external(app: &TestApp, path: &Path) -> String {
    let id = open_external(app, path)["id"].as_str().unwrap().to_owned();
    call(app, "external_read", json!({ "id": id })).unwrap();
    id
}

fn save_external(app: &TestApp, id: &str, text: &str) -> Result<Value, Value> {
    call(
        app,
        "external_save",
        json!({ "id": id, "text": text, "encoding": "utf8", "lineEnding": "lf", "overwrite": false }),
    )
}

/// "Speichern unter" with `target` as the answer of the dialog.
fn save_external_as(app: &TestApp, id: &str, target: &Path, text: &str) -> Result<Value, Value> {
    app.picker.push(Some(target.to_path_buf()));
    call(
        app,
        "external_save_as",
        json!({ "id": id, "title": "Speichern unter", "text": text, "encoding": "utf8", "lineEnding": "lf" }),
    )
}

/// The dialog asks before it replaces the name as typed. The app adds the
/// extension afterwards, so it has to ask about that file itself.
#[test]
fn save_as_asks_before_the_added_extension_hits_an_existing_file() {
    let app = app();
    for (old, new, typed) in [
        ("entwurf.md", "kapitel.md", "kapitel"),
        ("neu.py", "helfer.py", "helfer"),
    ] {
        let path = user_file(&app, old, b"alt\n");
        let precious = user_file(&app, new, b"wichtig\n");
        let typed = app.path(&format!("Eigene Dateien/{typed}"));
        let id = read_external(&app, &path);
        let error = save_external_as(&app, &id, &typed, "neu\n").unwrap_err();
        assert_error_code(&error, "FILE_EXISTS");
        assert_eq!(error["details"]["name"], new);
        assert_eq!(std::fs::read(&precious).unwrap(), b"wichtig\n");

        // "Ersetzen": written without a second dialog.
        let dialogs = app.picker.file_requests().len();
        let replace = json!({ "id": id, "title": "Speichern unter", "text": "neu\n", "encoding": "utf8", "lineEnding": "lf", "replace": true });
        let info = call(&app, "external_save_as", replace.clone()).unwrap();
        assert_eq!(info["name"], new);
        assert_eq!(app.picker.file_requests().len(), dialogs);
        assert_eq!(std::fs::read(&precious).unwrap(), b"neu\n");
        // The confirmation counts once.
        let error = call(&app, "external_save_as", replace).unwrap_err();
        assert_error_code(&error, "FILE_UNKNOWN");
    }
    app.shut_down();
}

/// The other tab learns of the new content like of a change by any other
/// program, and its unsaved text can still be saved.
#[test]
fn save_as_over_a_file_of_another_tab_leaves_that_tab_usable() {
    let app = app();
    let first = read_external(&app, &user_file(&app, "a.py", b"a = 1\n"));
    let b = user_file(&app, "b.py", b"b = 1\n");
    let second = read_external(&app, &b);
    save_external_as(&app, &first, &b, "a = 1\n").unwrap();
    let check = call(&app, "external_check", json!({ "id": second })).unwrap();
    assert_eq!(check["status"], "changed");
    let error = save_external(&app, &second, "b = 2\n").unwrap_err();
    assert_error_code(&error, "FILE_CHANGED");
    let copy = app.path("Eigene Dateien/c.py");
    save_external_as(&app, &second, &copy, "b = 2\n").unwrap();
    assert_eq!(std::fs::read(&copy).unwrap(), b"b = 2\n");
    assert_eq!(std::fs::read(&b).unwrap(), b"a = 1\n");
    app.shut_down();
}

/// "Speichern unter" onto a symbolic link writes the file behind it, as
/// saving through the link does.
#[cfg(unix)]
#[test]
fn save_as_onto_a_link_keeps_the_link() {
    let app = app();
    let real = user_file(&app, "echt/konfig.ini", b"[a]\n");
    let link = app.path("Eigene Dateien/konfig.ini");
    std::os::unix::fs::symlink(&real, &link).unwrap();
    let id = read_external(&app, &user_file(&app, "neu.ini", b"[b]\n"));
    save_external_as(&app, &id, &link, "[b]\nx=1\n").unwrap();
    assert!(
        std::fs::symlink_metadata(&link)
            .unwrap()
            .file_type()
            .is_symlink()
    );
    assert_eq!(std::fs::read(&real).unwrap(), b"[b]\nx=1\n");
    app.shut_down();
}

/// The temporary file must not need a longer name than the file has.
#[test]
fn external_files_with_long_names_can_be_saved() {
    let app = app();
    let name = format!("{}.md", "Ergebnisprotokoll ".repeat(13).trim_end());
    assert!(name.len() > 215 && name.len() < 255, "{}", name.len());
    let path = user_file(&app, &name, b"Alt\n");
    let id = read_external(&app, &path);
    save_external(&app, &id, "Neu\n").unwrap();
    assert_eq!(std::fs::read(&path).unwrap(), b"Neu\n");
    app.shut_down();
}

/// An old name that is not valid UTF-8.
#[cfg(target_os = "linux")]
#[test]
fn external_files_whose_name_is_not_unicode_can_be_saved() {
    use std::os::unix::ffi::OsStrExt;
    let app = app();
    let path = user_file(&app, "x.txt", b"")
        .with_file_name(std::ffi::OsStr::from_bytes(b"Gr\xF6\xDFe.txt"));
    std::fs::write(&path, b"Alt\n").unwrap();
    app.picker.push(Some(path.clone()));
    let info = call(&app, "external_open", json!({ "title": "Öffnen" })).unwrap();
    let id = info["id"].as_str().unwrap();
    call(&app, "external_read", json!({ "id": id })).unwrap();
    save_external(&app, id, "Neu\n").unwrap();
    assert_eq!(std::fs::read(&path).unwrap(), b"Neu\n");
    app.shut_down();
}

/// The check runs every two seconds; programs that watch the file take each
/// opening for writing as a change.
#[cfg(target_os = "linux")]
#[test]
fn the_check_for_changes_does_not_open_the_file_for_writing() {
    use std::os::unix::ffi::OsStrExt;
    let app = app();
    let path = user_file(&app, "main.go", b"package main\n");
    let id = read_external(&app, &path);
    let name = std::ffi::CString::new(path.as_os_str().as_bytes()).unwrap();
    // SAFETY: plain inotify calls with a valid path and buffer.
    let read = unsafe {
        let fd = libc::inotify_init1(libc::IN_NONBLOCK);
        assert!(fd >= 0);
        assert!(libc::inotify_add_watch(fd, name.as_ptr(), libc::IN_CLOSE_WRITE) >= 0);
        for _ in 0..3 {
            call(&app, "external_check", json!({ "id": id })).unwrap();
        }
        let mut buffer = [0u8; 256];
        let read = libc::read(fd, buffer.as_mut_ptr().cast(), buffer.len());
        libc::close(fd);
        read
    };
    assert!(read <= 0, "the checks opened the file for writing");
    app.shut_down();
}

/// A second tab for the file alone would change the document behind the
/// back of its own tab.
#[test]
fn library_files_chosen_in_the_open_dialog_open_as_their_document() {
    let app = app_with_library();
    let id = document_with_a_draft(&app, "md", "Kapitel 1\n", "Kapitel 1\n");
    let file = document_file(&app, "md", &id);
    assert!(file.exists());
    app.picker.push(Some(file));
    let opened = call(&app, "external_open", json!({ "title": "Öffnen" })).unwrap();
    assert_eq!(opened, json!({ "libraryId": id }));
    app.shut_down();
}

#[test]
fn external_files_refuse_binary_content_and_foreign_types() {
    let app = app();
    let binary = user_file(&app, "bild.md", b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR");
    let info = open_external(&app, &binary);
    let error = call(&app, "external_read", json!({ "id": info["id"] })).unwrap_err();
    assert_error_code(&error, "DOCUMENT_NOT_TEXT");
    let csv = user_file(&app, "tabelle.csv", b"a;b\n");
    app.picker.push(Some(csv));
    let error = call(&app, "external_open", json!({ "title": "Öffnen" })).unwrap_err();
    assert_error_code(&error, "FILE_TYPE_UNSUPPORTED");
    // A new code file needs the extension of a code language.
    for name in ["notiz", "notiz.md"] {
        let target = app.path(&format!("Eigene Dateien/{name}"));
        app.picker.push(Some(target.clone()));
        let error = call(&app, "external_new_code", json!({ "title": "Neu" })).unwrap_err();
        assert_error_code(&error, "CODE_FILE_TYPE");
        assert!(!target.exists());
    }
    app.shut_down();
}

#[test]
fn external_files_are_taken_into_the_library_as_a_copy() {
    let app = app_with_library();
    let original = b"# Kapitel\r\n\r\nText von au\xDFen\r\n".to_vec();
    let path = user_file(&app, "Kapitel 1.md", &original);
    let info = open_external(&app, &path);
    let id = info["id"].as_str().unwrap().to_owned();
    let text = call(&app, "external_read", json!({ "id": id })).unwrap();
    assert_eq!(text["encoding"], "windows1252");
    let result = call(
        &app,
        "external_import",
        json!({ "id": id, "text": text["text"], "allowDuplicate": false }),
    )
    .unwrap();
    assert_eq!(result["kind"], "imported");
    let document = &result["document"];
    assert_eq!(document["title"], "Kapitel 1");
    assert_eq!(document["format"], "md");
    let read = call(&app, "document_read", json!({ "id": document["id"] })).unwrap();
    assert_eq!(read["text"], "# Kapitel\n\nText von außen\n");
    // The original stays untouched.
    assert_eq!(std::fs::read(&path).unwrap(), original);
    let again = call(
        &app,
        "external_import",
        json!({ "id": id, "text": text["text"], "allowDuplicate": false }),
    )
    .unwrap();
    assert_eq!(again["kind"], "duplicate");
    app.shut_down();
}

#[test]
fn external_commands_reject_invalid_input_uniformly() {
    let app = app();
    let id = "0123456789abcdef0123456789abcdef";
    let cases = [
        ("external_open", json!({}), "request"),
        ("external_open", json!({ "title": "" }), "title"),
        ("external_open", json!({ "title": "a\u{7}" }), "title"),
        (
            "external_open",
            json!({ "title": "Öffnen", "path": "/etc/passwd" }),
            "request",
        ),
        ("external_read", json!({ "id": "../../etc/passwd" }), "id"),
        ("external_read", json!({ "id": id.to_uppercase() }), "id"),
        ("external_check", json!({ "id": 7 }), "request"),
        ("external_keep_mine", json!({}), "request"),
        (
            "external_save",
            json!({ "id": id, "text": "", "encoding": "latin9", "lineEnding": "lf", "overwrite": false }),
            "request",
        ),
        (
            "external_save",
            json!({ "id": id, "text": "", "encoding": "utf8", "lineEnding": "cr", "overwrite": false }),
            "request",
        ),
        (
            "external_save",
            json!({ "id": id, "text": "", "encoding": "utf8", "lineEnding": "lf" }),
            "request",
        ),
        (
            "external_save_as",
            json!({ "id": id, "title": "", "text": "", "encoding": "utf8", "lineEnding": "lf" }),
            "title",
        ),
        (
            "external_import",
            json!({ "id": id, "text": "" }),
            "request",
        ),
        ("external_recent", json!({ "limit": 3 }), "request"),
        ("external_open_recent", json!({ "id": "" }), "id"),
        ("external_forget_recent", json!({ "id": "/home" }), "id"),
        (
            "external_close",
            json!({ "id": id, "force": true }),
            "request",
        ),
    ];
    for (command, request, field) in cases {
        let error = call(&app, command, request.clone())
            .expect_err(&format!("{command} must fail: {request}"));
        assert_uniform_error(&error, field);
    }
    // Well-formed but unknown ids.
    for command in ["external_read", "external_check", "external_keep_mine"] {
        let error = call(&app, command, json!({ "id": id })).unwrap_err();
        assert_error_code(&error, "FILE_UNKNOWN");
    }
    let error = call(&app, "external_open_recent", json!({ "id": id })).unwrap_err();
    assert_error_code(&error, "FILE_UNKNOWN");
    app.shut_down();
}

#[test]
fn documents_are_converted_between_formats_keeping_their_id() {
    let app = app_with_library();
    let created = call(
        &app,
        "document_create",
        json!({ "title": "Wandel", "format": "txt" }),
    )
    .unwrap();
    let id = created["id"].as_str().unwrap().to_owned();
    call(
        &app,
        "document_save",
        json!({ "id": id, "text": "Erste Zeile" }),
    )
    .unwrap();
    let txt = app.path(&format!("Dokumente/ProjectWrite/documents/text/{id}.txt"));
    assert!(txt.exists());

    let md = call(
        &app,
        "document_convert",
        json!({ "id": id, "format": "md", "text": "# Erste Zeile\n" }),
    )
    .unwrap();
    assert_eq!(md["id"], id.as_str());
    assert_eq!(md["format"], "md");
    let md_file = app.path(&format!(
        "Dokumente/ProjectWrite/documents/markdown/{id}.md"
    ));
    assert_eq!(std::fs::read(&md_file).unwrap(), b"# Erste Zeile\n");
    assert!(!txt.exists());

    let content = json!({ "type": "doc", "content": [
        { "type": "heading", "attrs": { "level": 1 }, "content": [{ "type": "text", "text": "Erste Zeile" }] }
    ] });
    let rich = call(
        &app,
        "document_convert",
        json!({ "id": id, "format": "pwrite", "text": content.to_string() }),
    )
    .unwrap();
    assert_eq!(rich["format"], "pwrite");
    assert!(!md_file.exists());
    let read = call(&app, "document_read", json!({ "id": id })).unwrap();
    let stored: Value = serde_json::from_str(read["text"].as_str().unwrap()).unwrap();
    assert_eq!(stored, content);
    let envelope: Value = serde_json::from_slice(
        &std::fs::read(app.path(&format!(
            "Dokumente/ProjectWrite/documents/richtext/{id}.pwrite"
        )))
        .unwrap(),
    )
    .unwrap();
    assert_eq!(envelope["id"], id.as_str());
    assert_eq!(envelope["title"], "Wandel");
    assert_eq!(envelope["createdAt"], created["createdAt"]);

    // The same format, invalid content and unknown documents fail cleanly.
    let error = call(
        &app,
        "document_convert",
        json!({ "id": id, "format": "pwrite", "text": content.to_string() }),
    )
    .unwrap_err();
    assert_uniform_error(&error, "format");
    let error = call(
        &app,
        "document_convert",
        json!({ "id": id, "format": "md", "text": "Text" }),
    );
    assert!(error.is_ok());
    let error = call(
        &app,
        "document_convert",
        json!({ "id": id, "format": "pwrite", "text": "[1]" }),
    )
    .unwrap_err();
    assert_error_code(&error, "PWRITE_INVALID");
    let error = call(
        &app,
        "document_convert",
        json!({ "id": id, "format": "pwrite", "text": "kein JSON" }),
    )
    .unwrap_err();
    assert_uniform_error(&error, "text");
    let error = call(
        &app,
        "document_convert",
        json!({ "id": "1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c", "format": "md", "text": "" }),
    )
    .unwrap_err();
    assert_error_code(&error, "DOCUMENT_NOT_FOUND");
    let error = call(
        &app,
        "document_convert",
        json!({ "id": id, "format": "docx", "text": "" }),
    )
    .unwrap_err();
    assert_uniform_error(&error, "request");
    app.shut_down();
}

#[test]
fn files_from_start_arguments_open_as_library_documents_or_external_files() {
    use tauri::Manager;
    let app = app_with_library();
    assert_eq!(
        call(&app, "open_requests_take", json!({})).unwrap(),
        json!([])
    );
    let created = call(
        &app,
        "document_create",
        json!({ "title": "Kapitel", "format": "md" }),
    )
    .unwrap();
    let id = created["id"].as_str().unwrap().to_owned();
    let library_file = app.path(&format!(
        "Dokumente/ProjectWrite/documents/markdown/{id}.md"
    ));
    let external = user_file(&app, "Brief.pwrite", &{
        let file = project_write_lib::services::pwrite::new_file(
            "0b8f8f4e-6d0e-4f3e-9a3c-2a1d3c4b5e6f",
            "Brief",
            "2026-11-04T10:00:00Z",
            "de-DE",
            project_write_lib::services::pwrite::empty_content(),
        );
        project_write_lib::services::pwrite::to_bytes(&file)
    });
    let csv = user_file(&app, "Tabelle.csv", b"a;b\n");
    {
        let state = app._app.state::<AppState>();
        state.opening.push([
            library_file,
            external,
            app.path("Eigene Dateien/fehlt.md"),
            csv,
        ]);
    }
    let targets = call(&app, "open_requests_take", json!({})).unwrap();
    let targets = targets.as_array().unwrap();
    assert_eq!(targets.len(), 4);
    assert_eq!(targets[0], json!({ "kind": "library", "id": id }));
    assert_eq!(targets[1]["kind"], "external");
    assert_eq!(targets[1]["file"]["name"], "Brief.pwrite");
    assert_eq!(targets[1]["file"]["format"], "pwrite");
    assert_eq!(targets[2]["kind"], "failed");
    assert_eq!(targets[2]["name"], "fehlt.md");
    assert_error_code(&targets[2]["error"], "FILE_MISSING");
    assert_error_code(&targets[3]["error"], "FILE_TYPE_UNSUPPORTED");
    // Taken once.
    assert_eq!(
        call(&app, "open_requests_take", json!({})).unwrap(),
        json!([])
    );
    let error = call(&app, "open_requests_take", json!({ "path": "/etc" })).unwrap_err();
    assert_uniform_error(&error, "request");
    app.shut_down();
}

#[test]
fn internal_links_are_derived_on_save_and_listed_as_backlinks() {
    let app = app_with_library();
    let create = |title: &str, format: &str| -> String {
        call(
            &app,
            "document_create",
            json!({ "title": title, "format": format }),
        )
        .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let target = create("Ziel", "md");
    let source = create("Quelle", "md");
    let rich = create("Reich", "pwrite");
    let backlinks = |id: &str| -> Vec<String> {
        call(&app, "document_backlinks", json!({ "id": id }))
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .map(|summary| summary["title"].as_str().unwrap().to_owned())
            .collect()
    };
    assert!(backlinks(&target).is_empty());

    call(
        &app,
        "document_save",
        json!({ "id": source, "text": format!("Siehe [Ziel](pwrite://{target}).\n") }),
    )
    .unwrap();
    let content = json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [
        { "type": "text", "text": "Ziel", "marks": [{ "type": "link", "attrs": { "href": format!("pwrite://{target}"), "title": null } }] }
    ] }] });
    call(
        &app,
        "document_save",
        json!({ "id": rich, "text": content.to_string() }),
    )
    .unwrap();
    assert_eq!(backlinks(&target), ["Quelle", "Reich"]);

    // A copy links as well; removing the link removes the backlink.
    call(
        &app,
        "document_copy",
        json!({ "id": source, "title": "Quelle (Kopie)" }),
    )
    .unwrap();
    assert_eq!(backlinks(&target), ["Quelle", "Quelle (Kopie)", "Reich"]);
    call(
        &app,
        "document_save",
        json!({ "id": source, "text": "Kein Link mehr.\n" }),
    )
    .unwrap();
    assert_eq!(backlinks(&target), ["Quelle (Kopie)", "Reich"]);
    // Converting keeps the links of the new content.
    call(
        &app,
        "document_convert",
        json!({ "id": rich, "format": "txt", "text": "Ziel" }),
    )
    .unwrap();
    assert_eq!(backlinks(&target), ["Quelle (Kopie)"]);

    let error = call(&app, "document_backlinks", json!({ "id": "x" })).unwrap_err();
    assert_uniform_error(&error, "id");
    app.shut_down();
}

#[test]
fn documents_go_to_the_trash_come_back_and_are_archived() {
    let app = app_with_library();
    let create = |title: &str| -> String {
        call(
            &app,
            "document_create",
            json!({ "title": title, "format": "md" }),
        )
        .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let target = create("Ziel");
    let source = create("Quelle");
    call(
        &app,
        "document_save",
        json!({ "id": source, "text": format!("[Ziel](pwrite://{target})\n") }),
    )
    .unwrap();
    let titles = |command: &str, request: Value| -> Vec<String> {
        let entries = if command == "documents_list" {
            documents_list(&app)
        } else {
            call(&app, command, request)
                .unwrap()
                .as_array()
                .unwrap()
                .clone()
        };
        entries
            .iter()
            .map(|entry| entry["title"].as_str().unwrap().to_owned())
            .collect()
    };

    let deleted = call(&app, "document_delete", json!({ "id": source })).unwrap();
    assert!(deleted["deletedAt"].is_string());
    assert_eq!(titles("documents_list", json!({})), ["Ziel"]);
    assert_eq!(titles("documents_trash", json!({})), ["Quelle"]);
    assert!(titles("document_backlinks", json!({ "id": target })).is_empty());
    let error = call(&app, "document_read", json!({ "id": source })).unwrap_err();
    assert_error_code(&error, "DOCUMENT_NOT_FOUND");

    let restored = call(&app, "document_restore", json!({ "id": source })).unwrap();
    assert_eq!(restored["deletedAt"], Value::Null);
    assert_eq!(
        titles("document_backlinks", json!({ "id": target })),
        ["Quelle"]
    );
    assert!(titles("documents_trash", json!({})).is_empty());

    let archived = call(
        &app,
        "document_archive",
        json!({ "id": target, "archived": true }),
    )
    .unwrap();
    assert!(archived["archivedAt"].is_string());
    // Archived documents stay in the list (the interface shows them under "Archiv").
    assert!(
        documents_list(&app)
            .iter()
            .any(|d| d["id"] == target.as_str() && d["archivedAt"].is_string())
    );
    call(
        &app,
        "document_archive",
        json!({ "id": target, "archived": false }),
    )
    .unwrap();

    // For good: only from the trash.
    let error = call(&app, "document_purge", json!({ "id": target })).unwrap_err();
    assert_uniform_error(&error, "id");
    call(&app, "document_delete", json!({ "id": source })).unwrap();
    call(&app, "document_purge", json!({ "id": source })).unwrap();
    assert!(titles("documents_trash", json!({})).is_empty());
    assert!(
        !app.path(&format!(
            "Dokumente/ProjectWrite/documents/markdown/{source}.md"
        ))
        .exists()
    );
    call(&app, "document_delete", json!({ "id": target })).unwrap();
    assert_eq!(call(&app, "trash_empty", json!({})).unwrap(), 1);

    // Settings of the library.
    let defaults = json!({
        "trashRetentionDays": 30,
        "history": { "keepAllHours": 24, "dailyDays": 30, "weeklyDays": 365 }
    });
    assert_eq!(
        call(&app, "library_preferences", json!({})).unwrap(),
        defaults
    );
    let changed = json!({
        "trashRetentionDays": 7,
        "history": { "keepAllHours": 48, "dailyDays": 60, "weeklyDays": 730 }
    });
    assert_eq!(
        call(&app, "library_update_preferences", changed.clone()).unwrap(),
        changed
    );
    assert_eq!(
        call(&app, "library_preferences", json!({})).unwrap(),
        changed
    );
    let history = json!({ "keepAllHours": 24, "dailyDays": 30, "weeklyDays": 365 });
    for (bad, field) in [
        (
            json!({ "trashRetentionDays": 0, "history": history }),
            "trashRetentionDays",
        ),
        (
            json!({ "trashRetentionDays": 4000, "history": history }),
            "trashRetentionDays",
        ),
        (
            json!({ "trashRetentionDays": 30, "history": { "keepAllHours": 0, "dailyDays": 30, "weeklyDays": 365 } }),
            "keepAllHours",
        ),
        (json!({ "trashRetentionDays": 30 }), "request"),
    ] {
        let error = call(&app, "library_update_preferences", bad).unwrap_err();
        assert_uniform_error(&error, field);
    }
    let error = call(&app, "library_update_preferences", json!({ "days": 3 })).unwrap_err();
    assert_uniform_error(&error, "request");
    for (command, request, field) in [
        ("document_delete", json!({ "id": "x" }), "id"),
        ("document_restore", json!({}), "request"),
        ("document_archive", json!({ "id": target }), "request"),
        ("documents_trash", json!({ "all": true }), "request"),
        ("trash_empty", json!({ "force": true }), "request"),
    ] {
        let error = call(&app, command, request.clone()).unwrap_err();
        assert_uniform_error(&error, field);
    }
    app.shut_down();
}

#[test]
fn versions_are_listed_compared_named_and_restored() {
    let app = app_with_library();
    let id = call(
        &app,
        "document_create",
        json!({ "title": "Fassungen", "format": "md" }),
    )
    .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    call(
        &app,
        "document_save",
        json!({ "id": id, "text": "Erste\n" }),
    )
    .unwrap();
    let versions = call(&app, "document_versions", json!({ "id": id })).unwrap();
    assert_eq!(versions.as_array().unwrap().len(), 1);
    assert_eq!(versions[0]["kind"], "auto");
    let first = versions[0]["id"].as_str().unwrap().to_owned();

    let named = call(
        &app,
        "document_version_save",
        json!({ "id": id, "name": "Erste Fassung" }),
    )
    .unwrap();
    assert_eq!(named["id"], first.as_str());
    assert_eq!(named["kind"], "named");
    call(
        &app,
        "document_save",
        json!({ "id": id, "text": "Zweite\n" }),
    )
    .unwrap();
    let closed = call(&app, "document_version_close", json!({ "id": id })).unwrap();
    assert_eq!(closed["kind"], "close");

    let text = call(&app, "document_version_text", json!({ "id": first })).unwrap();
    assert_eq!(text["text"], "Erste\n");
    assert_eq!(text["version"]["name"], "Erste Fassung");

    let restored = call(&app, "document_version_restore", json!({ "id": first })).unwrap();
    assert_eq!(restored["id"], id.as_str());
    let read = call(&app, "document_read", json!({ "id": id })).unwrap();
    assert_eq!(read["text"], "Erste\n");
    let versions = call(&app, "document_versions", json!({ "id": id })).unwrap();
    let kinds: Vec<_> = versions
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v["kind"].as_str().unwrap().to_owned())
        .collect();
    // "Zweite" was the newest version already (close); nothing was lost.
    assert_eq!(kinds, ["close", "named"]);

    for (command, request, field) in [
        ("document_versions", json!({ "id": "x" }), "id"),
        ("document_version_text", json!({}), "request"),
        (
            "document_version_save",
            json!({ "id": id, "name": "  " }),
            "name",
        ),
        (
            "document_version_save",
            json!({ "id": id, "name": "x".repeat(201) }),
            "name",
        ),
        ("document_version_restore", json!({ "id": 7 }), "request"),
        (
            "document_version_close",
            json!({ "id": id, "x": 1 }),
            "request",
        ),
    ] {
        let error = call(&app, command, request.clone()).unwrap_err();
        assert_uniform_error(&error, field);
    }
    let missing = "1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c";
    let error = call(&app, "document_version_text", json!({ "id": missing })).unwrap_err();
    assert_error_code(&error, "VERSION_NOT_FOUND");
    let error = call(&app, "document_version_restore", json!({ "id": missing })).unwrap_err();
    assert_error_code(&error, "VERSION_NOT_FOUND");
    app.shut_down();
}

/// The app dies without saving anything and is started again.
fn after_a_crash(mut app: TestApp) -> TestApp {
    let dir = app._dir.take();
    let base = app.base.clone();
    app.shut_down();
    app_at(&base, dir)
}

fn offered_drafts(app: &TestApp) -> Vec<Value> {
    call(app, "recovery_list", json!({}))
        .unwrap()
        .as_array()
        .unwrap()
        .clone()
}

/// An external file, open in a tab with text that is not saved.
fn external_file_with_a_draft(app: &TestApp, saved: &str, text: &str) -> (PathBuf, Value) {
    let path = user_file(app, "Brief.txt", saved.as_bytes());
    let id = open_external(app, &path)["id"].clone();
    call(app, "external_read", json!({ "id": id })).unwrap();
    let target = json!({ "kind": "external", "id": id });
    call(
        app,
        "recovery_write",
        json!({ "target": target, "text": text, "encoding": "utf8", "lineEnding": "lf" }),
    )
    .unwrap();
    (path, id)
}

#[test]
fn recovery_drafts_are_offered_and_restored_after_saving_the_current_state() {
    let app = app_with_library();
    let id = call(
        &app,
        "document_create",
        json!({ "title": "Absturz", "format": "md" }),
    )
    .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    call(
        &app,
        "document_save",
        json!({ "id": id, "text": "Gespeichert\n" }),
    )
    .unwrap();
    let target = json!({ "kind": "library", "id": id });

    // A draft equal to the saved state is not offered (and goes).
    call(
        &app,
        "recovery_write",
        json!({ "target": target, "text": "Gespeichert\n" }),
    )
    .unwrap();
    let draft_file = app.path(&format!("Dokumente/ProjectWrite/recovery/{id}.json"));
    assert!(draft_file.exists());
    let app = after_a_crash(app);
    assert_eq!(call(&app, "recovery_list", json!({})).unwrap(), json!([]));
    assert!(!draft_file.exists());

    call(
        &app,
        "recovery_write",
        json!({ "target": target, "text": "Gespeichert\nUngesichert getippt\n" }),
    )
    .unwrap();
    // The draft of an open tab is not offered.
    assert_eq!(call(&app, "recovery_list", json!({})).unwrap(), json!([]));
    let app = after_a_crash(app);
    let list = call(&app, "recovery_list", json!({})).unwrap();
    assert_eq!(list[0]["key"], id.as_str());
    assert_eq!(list[0]["title"], "Absturz");
    assert_eq!(list[0]["external"], false);

    let restored = call(&app, "recovery_restore", json!({ "key": id })).unwrap();
    assert_eq!(restored["kind"], "library");
    let read = call(&app, "document_read", json!({ "id": id })).unwrap();
    assert_eq!(read["text"], "Gespeichert\nUngesichert getippt\n");
    // The saved state is kept as a version (here the automatic one of the
    // save; an equal "beforeRestore" is not stored twice).
    let versions = call(&app, "document_versions", json!({ "id": id })).unwrap();
    let saved = call(
        &app,
        "document_version_text",
        json!({ "id": versions[0]["id"] }),
    )
    .unwrap();
    assert_eq!(saved["text"], "Gespeichert\n");
    assert!(!draft_file.exists());

    // Discarding removes a draft.
    call(
        &app,
        "recovery_write",
        json!({ "target": target, "text": "x" }),
    )
    .unwrap();
    call(&app, "recovery_discard", json!({ "target": target })).unwrap();
    assert!(!draft_file.exists());

    // External files: opened again with the draft.
    let path = user_file(&app, "Notiz.txt", b"Gr\xF6\xDFe\r\n");
    let info = open_external(&app, &path);
    call(&app, "external_read", json!({ "id": info["id"] })).unwrap();
    let external = json!({ "kind": "external", "id": info["id"] });
    call(
        &app,
        "recovery_write",
        json!({ "target": external, "text": "Größe und mehr\n", "encoding": "windows1252", "lineEnding": "crlf" }),
    )
    .unwrap();
    assert_eq!(call(&app, "recovery_list", json!({})).unwrap(), json!([]));
    let app = after_a_crash(app);
    let list = call(&app, "recovery_list", json!({})).unwrap();
    assert_eq!(list[0]["title"], "Notiz.txt");
    assert_eq!(list[0]["external"], true);
    assert_eq!(list[0]["state"], "same");
    let key = list[0]["key"].as_str().unwrap().to_owned();
    let restored = call(&app, "recovery_restore", json!({ "key": key })).unwrap();
    assert_eq!(restored["kind"], "external");
    assert_eq!(restored["text"], "Größe und mehr\n");
    assert_eq!(restored["file"]["name"], "Notiz.txt");
    // The file is untouched until the tab saves.
    assert_eq!(std::fs::read(&path).unwrap(), b"Gr\xF6\xDFe\r\n");
    call(
        &app,
        "external_close",
        json!({ "id": restored["file"]["id"] }),
    )
    .unwrap();

    // A vanished file: the draft becomes a library document.
    std::fs::remove_file(&path).unwrap();
    let list = call(&app, "recovery_list", json!({})).unwrap();
    assert_eq!(list[0]["state"], "missing");
    let created = call(&app, "recovery_restore", json!({ "key": key })).unwrap();
    assert_eq!(created["kind"], "created");
    assert_eq!(created["document"]["title"], "Notiz");
    let read = call(
        &app,
        "document_read",
        json!({ "id": created["document"]["id"] }),
    )
    .unwrap();
    assert_eq!(read["text"], "Größe und mehr\n");
    assert_eq!(call(&app, "recovery_list", json!({})).unwrap(), json!([]));

    for (command, request, field) in [
        (
            "recovery_write",
            json!({ "target": { "kind": "library", "id": "x" }, "text": "" }),
            "id",
        ),
        (
            "recovery_write",
            json!({ "target": { "kind": "other", "id": id }, "text": "" }),
            "request",
        ),
        ("recovery_write", json!({ "target": target }), "request"),
        (
            "recovery_discard",
            json!({ "target": { "kind": "external", "id": "../a" } }),
            "id",
        ),
        ("recovery_restore", json!({ "key": "../library" }), "key"),
        ("recovery_drop", json!({ "key": "ext-zz" }), "key"),
        ("recovery_list", json!({ "all": true }), "request"),
    ] {
        let error = call(&app, command, request.clone()).unwrap_err();
        assert_uniform_error(&error, field);
    }
    app.shut_down();
}

#[test]
fn drafts_of_files_that_open_again_with_the_session_are_offered() {
    let app = app_with_library();
    let (_, id) = external_file_with_a_draft(&app, "Eins\n", "Eins\nZwei\n");
    call(
        &app,
        "session_save",
        json!({
            "tabs": [{ "target": { "kind": "external", "id": id }, "anchor": 1, "head": 1, "view": "plain" }],
            "active": 0
        }),
    )
    .unwrap();

    let app = after_a_crash(app);
    // The workbench opens the tabs first, then it asks for the drafts.
    let session = call(&app, "session_restore", json!({})).unwrap();
    let file = &session["tabs"][0]["target"]["file"];
    let offered = offered_drafts(&app);
    assert_eq!(offered.len(), 1);
    // The tab writes a draft of its own before the user has decided.
    let target = json!({ "kind": "external", "id": file["id"] });
    call(
        &app,
        "recovery_write",
        json!({ "target": target, "text": "Eins!\n", "encoding": "utf8", "lineEnding": "lf" }),
    )
    .unwrap();
    let key = &offered[0]["key"];
    let restored = call(&app, "recovery_restore", json!({ "key": key })).unwrap();
    assert_eq!(restored["text"], "Eins\nZwei\n");
    assert_eq!(restored["file"]["id"], file["id"]);
    call(&app, "recovery_drop", json!({ "key": key })).unwrap();
    // The draft of the open tab is still there.
    let app = after_a_crash(app);
    let offered = offered_drafts(&app);
    let restored = call(
        &app,
        "recovery_restore",
        json!({ "key": offered[0]["key"] }),
    )
    .unwrap();
    assert_eq!(restored["text"], "Eins!\n");
    app.shut_down();
}

#[test]
fn a_draft_put_off_with_later_survives_further_writing() {
    let app = app_with_library();
    let created = call(
        &app,
        "document_create",
        json!({ "title": "Roman", "format": "md" }),
    )
    .unwrap();
    let id = created["id"].as_str().unwrap();
    let target = json!({ "kind": "library", "id": id });
    // Two runs end with unsaved text; each time the user goes on writing.
    let mut app = app;
    for text in ["Kapitel 1\n", "Kapitel 2\n"] {
        call(
            &app,
            "recovery_write",
            json!({ "target": target, "text": text }),
        )
        .unwrap();
        app = after_a_crash(app);
        call(
            &app,
            "recovery_write",
            json!({ "target": target, "text": "ein Wort\n" }),
        )
        .unwrap();
        call(
            &app,
            "document_save",
            json!({ "id": id, "text": "ein Wort\n" }),
        )
        .unwrap();
        call(&app, "recovery_discard", json!({ "target": target })).unwrap();
    }
    let app = after_a_crash(app);
    let offered = offered_drafts(&app);
    assert_eq!(offered.len(), 2, "{offered:?}");
    for (draft, text) in offered.iter().zip(["Kapitel 2\n", "Kapitel 1\n"]) {
        assert_eq!(draft["title"], "Roman");
        call(&app, "recovery_restore", json!({ "key": draft["key"] })).unwrap();
        let read = call(&app, "document_read", json!({ "id": id })).unwrap();
        assert_eq!(read["text"], text);
    }
    assert_eq!(offered_drafts(&app), Vec::<Value>::new());
    app.shut_down();
}

/// A saved document whose tab held `text` when the app died.
fn document_with_a_draft(app: &TestApp, format: &str, saved: &str, text: &str) -> String {
    let document = json!({ "title": "Roman", "format": format });
    let id = call(app, "document_create", document).unwrap()["id"].clone();
    let save = json!({ "id": id, "text": saved });
    call(app, "document_save", save).unwrap();
    let target = json!({ "kind": "library", "id": id });
    let draft = json!({ "target": target, "text": text });
    call(app, "recovery_write", draft).unwrap();
    id.as_str().unwrap().to_owned()
}

fn rich_text(text: &str) -> String {
    json!({ "type": "doc", "content": [
        { "type": "paragraph", "content": [{ "type": "text", "text": text }] }
    ] })
    .to_string()
}

fn document_file(app: &TestApp, format: &str, id: &str) -> PathBuf {
    let folder = match format {
        "txt" => "text",
        "md" => "markdown",
        _ => "richtext",
    };
    app.path(&format!(
        "Dokumente/ProjectWrite/documents/{folder}/{id}.{format}"
    ))
}

fn text_of(app: &TestApp, id: &str) -> Value {
    call(app, "document_read", json!({ "id": id })).unwrap()["text"].clone()
}

/// Damages the file of a document; `None` removes it.
fn damage(file: &Path, left: Option<usize>) {
    match left {
        Some(bytes) => {
            let data = std::fs::read(file).unwrap();
            std::fs::write(file, &data[..bytes]).unwrap();
        }
        None => std::fs::remove_file(file).unwrap(),
    }
}

#[test]
fn a_draft_is_offered_and_restored_although_its_document_cannot_be_read() {
    for (format, left) in [("md", None), ("pwrite", None), ("pwrite", Some(40))] {
        let app = app_with_library();
        let (saved, text) = match format {
            "md" => ("Kapitel 1\n".to_owned(), "Kapitel 1 und 2\n".to_owned()),
            _ => (rich_text("Kapitel 1"), rich_text("Kapitel 1 und 2")),
        };
        let id = document_with_a_draft(&app, format, &saved, &text);
        damage(&document_file(&app, format, &id), left);
        let app = after_a_crash(app);
        // Exactly now the draft may be the only copy of the text.
        let offered = offered_drafts(&app);
        assert_eq!(offered.len(), 1, "{format} {left:?}");
        assert_eq!(offered[0]["title"], "Roman");
        let restored = call(&app, "recovery_restore", json!({ "key": id })).unwrap();
        assert_eq!(restored["document"]["id"], id, "{format} {left:?}");
        assert_eq!(text_of(&app, &id), text, "{format} {left:?}");
        assert_eq!(offered_drafts(&app), Vec::<Value>::new());
        app.shut_down();
    }
}

#[test]
fn a_version_is_restored_although_the_file_is_damaged_or_missing() {
    for (format, left) in [("md", None), ("pwrite", None), ("pwrite", Some(40))] {
        let app = app_with_library();
        let text = match format {
            "md" => "Kapitel 1\n".to_owned(),
            _ => rich_text("Kapitel 1"),
        };
        let id = document_with_a_draft(&app, format, &text, &text);
        let versions = call(&app, "document_versions", json!({ "id": id })).unwrap();
        damage(&document_file(&app, format, &id), left);

        // A missing file is no "unsafe name".
        let read = call(&app, "document_read", json!({ "id": id })).unwrap_err();
        let code = if left.is_none() {
            "DOCUMENT_FILE_MISSING"
        } else {
            "PWRITE_INVALID"
        };
        assert_eq!(read["code"], code, "{format} {left:?}");

        let version = json!({ "id": versions[0]["id"] });
        let restored = call(&app, "document_version_restore", version).unwrap();
        assert_eq!(restored["title"], "Roman");
        assert_eq!(text_of(&app, &id), text, "{format} {left:?}");
        // What was left of the damaged file stays in the history.
        let versions = call(&app, "document_versions", json!({ "id": id })).unwrap();
        let kept = versions
            .as_array()
            .unwrap()
            .iter()
            .any(|version| version["sizeBytes"].as_u64() == left.map(|bytes| bytes as u64));
        assert_eq!(kept, left.is_some(), "{versions}");
        app.shut_down();
    }
}

#[test]
fn a_draft_in_the_format_before_converting_becomes_a_document_of_its_own() {
    for (before, after) in [("pwrite", "md"), ("txt", "pwrite")] {
        let app = app_with_library();
        let text = |format: &str, text: &str| match format {
            "pwrite" => rich_text(text),
            _ => format!("{text}\n"),
        };
        let draft = text(before, "Eins und zwei");
        let id = document_with_a_draft(&app, before, &text(before, "Eins"), &draft);
        let converted = text(after, "Eins, umgewandelt");
        call(
            &app,
            "document_convert",
            json!({ "id": id, "format": after, "text": converted }),
        )
        .unwrap();
        let app = after_a_crash(app);
        let offered = offered_drafts(&app);
        assert_eq!(offered[0]["format"], before);
        assert_eq!(offered[0]["state"], "converted");
        let restored = call(&app, "recovery_restore", json!({ "key": id })).unwrap();
        assert_eq!(restored["kind"], "created");
        assert_eq!(restored["document"]["title"], "Roman");
        assert_eq!(restored["document"]["format"], before);
        let created = restored["document"]["id"].as_str().unwrap();
        assert_eq!(text_of(&app, created), draft);
        assert_eq!(text_of(&app, &id), converted);
        app.shut_down();
    }
}

#[test]
fn a_draft_brings_its_document_back_from_the_trash() {
    let app = app_with_library();
    let id = document_with_a_draft(&app, "md", "Eins\n", "Eins\nZwei Seiten\n");
    call(&app, "document_delete", json!({ "id": id })).unwrap();
    let app = after_a_crash(app);
    assert_eq!(offered_drafts(&app)[0]["state"], "trashed");
    let restored = call(&app, "recovery_restore", json!({ "key": id })).unwrap();
    assert_eq!(restored["document"]["id"], id);
    assert_eq!(text_of(&app, &id), "Eins\nZwei Seiten\n");
    assert_eq!(documents_list(&app)[0]["id"], id);

    // Deleted for good is deleted for good.
    let target = json!({ "kind": "library", "id": id });
    let draft = json!({ "target": target, "text": "Drei\n" });
    call(&app, "recovery_write", draft).unwrap();
    call(&app, "document_delete", json!({ "id": id })).unwrap();
    call(&app, "document_purge", json!({ "id": id })).unwrap();
    let app = after_a_crash(app);
    assert_eq!(offered_drafts(&app), Vec::<Value>::new());
    app.shut_down();
}

#[test]
fn a_draft_whose_document_the_library_does_not_know_becomes_a_new_document() {
    // A power failure can take the entry of a new document with it, a backup
    // brought back may be older than the document.
    let app = app_with_library();
    let id = document_with_a_draft(&app, "md", "Eins\n", "Eins\nZwei\n");
    let draft_file = |id: &str| app.path(&format!("Dokumente/ProjectWrite/recovery/{id}.json"));
    let unknown = "0b8f8f4e-6d0e-4f3e-9a3c-2a1d3c4b5e6f";
    let draft = std::fs::read_to_string(draft_file(&id)).unwrap();
    std::fs::remove_file(draft_file(&id)).unwrap();
    std::fs::write(draft_file(unknown), draft.replace(&id, unknown)).unwrap();
    let app = after_a_crash(app);
    let offered = offered_drafts(&app);
    assert_eq!(offered[0]["title"], "Roman");
    assert_eq!(offered[0]["state"], "missing");
    let restored = call(&app, "recovery_restore", json!({ "key": unknown })).unwrap();
    assert_eq!(restored["kind"], "created");
    let created = restored["document"]["id"].as_str().unwrap();
    assert_eq!(text_of(&app, created), "Eins\nZwei\n");
    assert_eq!(offered_drafts(&app), Vec::<Value>::new());
    app.shut_down();
}

#[test]
fn the_offer_says_when_something_was_saved_after_the_draft() {
    let app = app_with_library();
    let (path, _) = external_file_with_a_draft(&app, "Montag\n", "Montag\nnoch ein Satz\n");
    let id = document_with_a_draft(&app, "md", "Montag\n", "Montag\nein Satz mehr\n");
    let app = after_a_crash(app);
    let states = |app: &TestApp| -> Vec<Value> {
        offered_drafts(app)
            .iter()
            .map(|entry| entry["state"].clone())
            .collect()
    };
    assert_eq!(states(&app), ["same", "same"]);

    std::fs::write(&path, "Freitag, vier neue Seiten\n").unwrap();
    let save = json!({ "id": id, "text": "Freitag\n" });
    call(&app, "document_save", save).unwrap();
    assert_eq!(states(&app), ["changed", "changed"]);
    // The tab asks before it replaces the newer text of the file.
    let key = offered_drafts(&app)
        .iter()
        .find(|entry| entry["external"] == true)
        .unwrap()["key"]
        .clone();
    let restored = call(&app, "recovery_restore", json!({ "key": key })).unwrap();
    assert_eq!(restored["changed"], true);
    app.shut_down();
}

#[test]
fn saving_a_file_under_another_name_ends_its_draft() {
    let app = app_with_library();
    let (_, id) = external_file_with_a_draft(&app, "Eins\n", "Eins\nZwei\n");
    app.picker
        .push(Some(app.path("Eigene Dateien/Brief 2.txt")));
    call(
        &app,
        "external_save_as",
        json!({ "id": id, "title": "Speichern unter", "text": "Eins\nZwei\n", "encoding": "utf8", "lineEnding": "lf" }),
    )
    .unwrap();
    let app = after_a_crash(app);
    assert_eq!(offered_drafts(&app), Vec::<Value>::new());
    app.shut_down();
}

fn open_library(app: &TestApp, folder: &str, new: bool) {
    let folder = app.path(folder);
    std::fs::create_dir_all(&folder).unwrap();
    app.picker.push(Some(folder));
    let purpose = if new { "create" } else { "open" };
    let choice = call(
        app,
        "library_choose_location",
        json!({ "purpose": purpose, "title": "Bibliothek" }),
    )
    .unwrap();
    let status = if new {
        call(
            app,
            "library_create",
            json!({ "location": choice["token"], "acceptWarning": true }),
        )
    } else {
        call(
            app,
            "library_open",
            json!({ "location": choice["token"], "acceptMoved": false }),
        )
    }
    .unwrap();
    assert_eq!(status["state"], "open", "{status}");
}

/// The tab of an external file stays when another library is opened.
#[test]
fn drafts_of_external_files_do_not_depend_on_the_library() {
    let app = app_with_library();
    let (_, id) = external_file_with_a_draft(&app, "Eins\n", "Eins\nZwei\n");
    open_library(&app, "Zweite Bibliothek", true);
    assert_eq!(offered_drafts(&app), Vec::<Value>::new());
    // Saved there, the text is not offered in the first library either.
    call(
        &app,
        "external_save",
        json!({ "id": id, "text": "Eins\nDrei\n", "encoding": "utf8", "lineEnding": "lf", "overwrite": false }),
    )
    .unwrap();
    let target = json!({ "kind": "external", "id": id });
    call(&app, "recovery_discard", json!({ "target": target })).unwrap();
    open_library(&app, "Dokumente/ProjectWrite", false);
    assert_eq!(offered_drafts(&app), Vec::<Value>::new());

    // The app dies after the switch, before the next key stroke.
    call(
        &app,
        "recovery_write",
        json!({ "target": target, "text": "Eins\nVier\n", "encoding": "utf8", "lineEnding": "lf" }),
    )
    .unwrap();
    open_library(&app, "Zweite Bibliothek", false);
    let app = after_a_crash(app);
    assert_eq!(offered_drafts(&app).len(), 1);
    app.shut_down();
}

#[test]
fn drafts_of_external_files_that_older_versions_left_in_the_library_are_offered() {
    let app = app_with_library();
    external_file_with_a_draft(&app, "Eins\n", "Eins\nZwei\n");
    let drafts = |folder: &str| -> Vec<PathBuf> {
        std::fs::read_dir(app.path(folder))
            .map(|entries| entries.map(|entry| entry.unwrap().path()).collect())
            .unwrap_or_default()
    };
    let new = drafts("config/recovery").pop().unwrap();
    let old = app
        .path("Dokumente/ProjectWrite/recovery")
        .join(new.file_name().unwrap());
    std::fs::create_dir_all(old.parent().unwrap()).unwrap();
    std::fs::rename(&new, &old).unwrap();

    let app = after_a_crash(app);
    for _ in 0..2 {
        let offered = offered_drafts(&app);
        assert_eq!(offered.len(), 1, "{offered:?}");
        assert_eq!(offered[0]["title"], "Brief.txt");
        let restored = call(
            &app,
            "recovery_restore",
            json!({ "key": offered[0]["key"] }),
        )
        .unwrap();
        assert_eq!(restored["text"], "Eins\nZwei\n");
    }
    // It lies with the others now.
    assert!(!old.exists() && new.exists());
    app.shut_down();
}

#[test]
fn the_tabs_of_a_session_open_again_after_a_restart() {
    let dir = common::temp_dir("pw-ipc-");
    let first = app_at(dir.path(), None);
    let choice = default_location(&first);
    call(
        &first,
        "library_create",
        json!({ "location": choice["token"], "acceptWarning": false }),
    )
    .unwrap();
    let create = |title: &str| -> String {
        call(
            &first,
            "document_create",
            json!({ "title": title, "format": "md" }),
        )
        .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let a = create("Eins");
    let b = create("Zwei");
    let path = user_file(&first, "Extern.md", b"# Extern\n");
    let file = open_external(&first, &path);
    call(
        &first,
        "session_save",
        json!({
            "tabs": [
                { "target": { "kind": "library", "id": a }, "anchor": 3, "head": 5, "view": "rich" },
                { "target": { "kind": "external", "id": file["id"] }, "anchor": 1, "head": 1, "view": "source" },
                { "target": { "kind": "external", "id": "0123456789abcdef0123456789abcdef" }, "anchor": 1, "head": 1, "view": "rich" },
                { "target": { "kind": "library", "id": b }, "anchor": 1, "head": 1, "view": "rich" }
            ],
            "active": 3
        }),
    )
    .unwrap();
    let settings: Value =
        serde_json::from_slice(&std::fs::read(dir.path().join("config/settings.json")).unwrap())
            .unwrap();
    // The path of the external file stays in Rust (settings.json), the
    // unknown file id is left out.
    assert_eq!(settings["session"]["tabs"].as_array().unwrap().len(), 3);
    assert!(
        settings["session"]["tabs"][1]["path"]
            .as_str()
            .unwrap()
            .ends_with("Extern.md")
    );
    assert_eq!(settings["session"]["active"], 2);
    first.shut_down();

    let second = app_at(dir.path(), None);
    let restored = call(&second, "session_restore", json!({})).unwrap();
    let tabs = restored["tabs"].as_array().unwrap();
    assert_eq!(tabs.len(), 3);
    assert_eq!(tabs[0]["target"], json!({ "kind": "library", "id": a }));
    assert_eq!(tabs[0]["anchor"], 3);
    assert_eq!(tabs[0]["head"], 5);
    assert_eq!(tabs[1]["target"]["kind"], "external");
    assert_eq!(tabs[1]["target"]["file"]["name"], "Extern.md");
    assert_eq!(tabs[1]["view"], "source");
    assert_eq!(restored["active"], 2);

    // A deleted document and a vanished file are left out.
    call(&second, "document_delete", json!({ "id": b })).unwrap();
    std::fs::remove_file(&path).unwrap();
    let restored = call(&second, "session_restore", json!({})).unwrap();
    assert_eq!(restored["tabs"].as_array().unwrap().len(), 1);
    assert_eq!(restored["active"], Value::Null);

    for (request, field) in [
        (json!({ "tabs": [], "active": 0 }), "active"),
        (
            json!({ "tabs": [{ "target": { "kind": "library", "id": "x" }, "anchor": 1, "head": 1, "view": "rich" }], "active": null }),
            "id",
        ),
        (
            json!({ "tabs": [{ "target": { "kind": "library", "id": a }, "anchor": -1, "head": 1, "view": "rich" }], "active": null }),
            "request",
        ),
        (
            json!({ "tabs": [{ "target": { "kind": "library", "id": a }, "anchor": 1, "head": 1, "view": "html" }], "active": null }),
            "request",
        ),
        (json!({ "tabs": [], "open": true }), "request"),
        (
            json!({ "tabs": vec![json!({ "target": { "kind": "library", "id": a }, "anchor": 1, "head": 1, "view": "rich" }); 501], "active": null }),
            "tabs",
        ),
    ] {
        let error = call(&second, "session_save", request.clone()).unwrap_err();
        assert_uniform_error(&error, field);
    }
    second.shut_down();
}

#[test]
fn gallery_mesh_and_media_tabs_are_part_of_the_session() {
    let dir = common::temp_dir("pw-ipc-");
    let first = app_at(dir.path(), None);
    let choice = default_location(&first);
    call(
        &first,
        "library_create",
        json!({ "location": choice["token"], "acceptWarning": false }),
    )
    .unwrap();
    let gone = "1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c";
    call(
        &first,
        "session_save",
        json!({
            "tabs": [
                { "target": { "kind": "gallery" }, "anchor": 1, "head": 1, "view": "rich" },
                { "target": { "kind": "media", "id": gone, "page": 3 }, "anchor": 1, "head": 1, "view": "rich" },
                { "target": { "kind": "mesh" }, "anchor": 1, "head": 1, "view": "rich" }
            ],
            "active": 2
        }),
    )
    .unwrap();
    let settings: Value =
        serde_json::from_slice(&std::fs::read(dir.path().join("config/settings.json")).unwrap())
            .unwrap();
    assert_eq!(
        settings["session"]["tabs"][1],
        json!({ "kind": "media", "id": gone, "page": 3, "anchor": 1, "head": 1, "view": "rich" })
    );
    first.shut_down();

    // A medium that is not in the library (any more) stays closed.
    let second = app_at(dir.path(), None);
    let restored = call(&second, "session_restore", json!({})).unwrap();
    assert_eq!(
        restored["tabs"]
            .as_array()
            .unwrap()
            .iter()
            .map(|tab| tab["target"].clone())
            .collect::<Vec<_>>(),
        vec![json!({ "kind": "gallery" }), json!({ "kind": "mesh" })]
    );
    assert_eq!(restored["active"], 1);

    for (request, field) in [
        (
            json!({ "tabs": [{ "target": { "kind": "media", "id": "x", "page": null }, "anchor": 1, "head": 1, "view": "rich" }], "active": null }),
            "id",
        ),
        (
            json!({ "tabs": [{ "target": { "kind": "media", "id": gone, "page": 0 }, "anchor": 1, "head": 1, "view": "rich" }], "active": null }),
            "page",
        ),
        (
            json!({ "tabs": [{ "target": { "kind": "gallery", "id": gone }, "anchor": 1, "head": 1, "view": "rich" }], "active": null }),
            "request",
        ),
        (
            json!({ "tabs": [{ "target": { "kind": "settings" }, "anchor": 1, "head": 1, "view": "rich" }], "active": null }),
            "request",
        ),
    ] {
        let error = call(&second, "session_save", request.clone()).unwrap_err();
        assert_uniform_error(&error, field);
    }
    second.shut_down();
}

#[test]
fn subnets_memberships_and_tags_through_the_commands() {
    let app = app_with_library();
    let id = |value: &Value| value["subjectId"].as_str().unwrap().to_owned();
    let doc = call(
        &app,
        "document_create",
        json!({ "title": "Kapitel", "format": "md" }),
    )
    .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();

    let projects = call(&app, "subnet_create", json!({ "name": "Projekte" })).unwrap();
    assert_eq!(projects["step"]["action"], "subnetCreate");
    assert_eq!(projects["history"]["undo"]["subject"], "Projekte");
    let projects = id(&projects);
    let novel = id(&call(
        &app,
        "subnet_create",
        json!({ "name": "Roman", "parentId": projects, "description": "Erster Band" }),
    )
    .unwrap());
    let error = call(
        &app,
        "subnet_move",
        json!({ "id": projects, "parentId": novel }),
    )
    .unwrap_err();
    assert_error_code(&error, "SUBNET_CYCLE");
    let error = call(&app, "subnet_create", json!({ "name": "projekte" })).unwrap_err();
    assert_error_code(&error, "SUBNET_NAME_TAKEN");
    assert_eq!(error["details"]["existing"], projects.as_str());

    // One document in two subnets: one row, two memberships.
    call(
        &app,
        "document_assign",
        json!({ "id": doc, "subnetId": novel }),
    )
    .unwrap();
    let both = call(
        &app,
        "document_assign",
        json!({ "id": doc, "subnetId": projects }),
    )
    .unwrap();
    assert_eq!(both["documents"][0]["subnetIds"], json!([novel, projects]));
    assert_eq!(documents_list(&app).len(), 1);
    let moved = call(
        &app,
        "document_move",
        json!({ "id": doc, "subnetId": projects }),
    )
    .unwrap();
    assert_eq!(moved["documents"][0]["subnetIds"], json!([projects]));

    // Tags by name, unique without case.
    let tagged = call(
        &app,
        "document_tag",
        json!({ "id": doc, "name": "Entwurf" }),
    )
    .unwrap();
    let draft = id(&tagged);
    assert_eq!(tagged["tags"][0]["name"], "Entwurf");
    let error = call(&app, "tag_create", json!({ "name": "ENTWURF" })).unwrap_err();
    assert_error_code(&error, "TAG_NAME_TAKEN");
    assert_eq!(error["details"]["existing"], draft.as_str());

    // The state at start, and deleting a subnet keeps the document.
    let state = call(&app, "structure_state", json!({})).unwrap();
    assert_eq!(state["subnets"].as_array().unwrap().len(), 2);
    // Tags by position in the list of the same answer (Phase 22).
    assert_eq!(state["documents"]["ids"].as_array().unwrap().len(), 1);
    let position = state["documents"]["tags"][0][0].as_u64().unwrap() as usize;
    assert_eq!(state["tags"][position]["id"], draft.as_str());
    assert_eq!(state["documents"]["tags"][0].as_array().unwrap().len(), 1);
    let deleted = call(
        &app,
        "subnet_delete",
        json!({ "id": projects, "withChildren": false }),
    )
    .unwrap();
    assert_eq!(deleted["subnets"].as_array().unwrap().len(), 1);
    assert_eq!(deleted["subnets"][0]["parentId"], Value::Null);
    assert_eq!(deleted["documents"][0]["subnetIds"], json!([]));
    assert_eq!(documents_list(&app).len(), 1);

    // Undo brings the subnet and the membership back; redo removes them.
    let undone = call(&app, "structure_undo", json!({})).unwrap();
    assert_eq!(undone["step"]["action"], "subnetDelete");
    assert_eq!(undone["documents"][0]["subnetIds"], json!([projects]));
    assert_eq!(undone["history"]["redo"]["action"], "subnetDelete");
    let redone = call(&app, "structure_redo", json!({})).unwrap();
    assert_eq!(redone["documents"][0]["subnetIds"], json!([]));
    assert_eq!(
        call(&app, "structure_redo", json!({})).unwrap(),
        Value::Null
    );

    // Deleting a document is a step too.
    call(&app, "document_delete", json!({ "id": doc })).unwrap();
    let history = call(&app, "structure_history", json!({})).unwrap();
    assert_eq!(history["undo"]["action"], "documentDelete");
    assert_eq!(history["undo"]["subject"], "Kapitel");
    let undone = call(&app, "structure_undo", json!({})).unwrap();
    assert_eq!(undone["step"]["action"], "documentDelete");
    assert_eq!(call(&app, "documents_trash", json!({})).unwrap(), json!([]));

    let bad = "1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3";
    for (command, request, field) in [
        ("subnet_create", json!({ "name": "" }), "name"),
        (
            "subnet_create",
            json!({ "name": "A", "color": "red" }),
            "color",
        ),
        (
            "subnet_create",
            json!({ "name": "A", "color": "#ffffff" }),
            "color",
        ),
        (
            "subnet_create",
            json!({ "name": "A", "parentId": bad }),
            "parentId",
        ),
        (
            "subnet_create",
            json!({ "name": "A", "extra": 1 }),
            "request",
        ),
        (
            "subnet_update",
            json!({ "id": novel, "description": "a\u{0}b" }),
            "description",
        ),
        (
            "subnet_move",
            json!({ "id": "C:/Users", "parentId": null }),
            "id",
        ),
        ("subnet_delete", json!({ "id": novel }), "request"),
        (
            "document_assign",
            json!({ "id": doc, "subnetId": "../x" }),
            "subnetId",
        ),
        (
            "document_move",
            json!({ "id": bad, "subnetId": null }),
            "id",
        ),
        ("tag_create", json!({ "name": "a, b" }), "name"),
        ("tag_rename", json!({ "id": draft, "name": "  " }), "name"),
        (
            "tag_merge",
            json!({ "sourceId": draft, "targetId": draft }),
            "targetId",
        ),
        (
            "document_tag",
            json!({ "id": doc, "name": "x".repeat(101) }),
            "name",
        ),
        (
            "document_untag",
            json!({ "id": doc, "tagId": bad }),
            "tagId",
        ),
        ("structure_undo", json!({ "all": true }), "request"),
    ] {
        let error = call(&app, command, request.clone()).unwrap_err();
        assert_uniform_error(&error, field);
    }
    let missing = "1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c";
    let error = call(
        &app,
        "document_assign",
        json!({ "id": doc, "subnetId": missing }),
    )
    .unwrap_err();
    assert_error_code(&error, "SUBNET_NOT_FOUND");
    let error = call(&app, "tag_delete", json!({ "id": missing })).unwrap_err();
    assert_error_code(&error, "TAG_NOT_FOUND");
    let error = call(
        &app,
        "document_unassign",
        json!({ "id": doc, "subnetId": novel }),
    )
    .unwrap_err();
    assert_uniform_error(&error, "subnetId");
    app.shut_down();
}

#[test]
fn the_database_check_is_reported_and_needs_an_open_library() {
    let app = app();
    let error = call(&app, "library_database_check", json!({})).unwrap_err();
    assert_error_code(&error, "LIBRARY_NOT_OPEN");
    app.shut_down();

    // A library just created holds nothing to check; an opened one (WAL) is
    // checked 10 s after opening, in the background.
    let app = app_with_library();
    let state = call(&app, "library_database_check", json!({})).unwrap();
    assert_eq!(state, json!("passed"));
    let error = call(&app, "library_database_check", json!({ "now": true })).unwrap_err();
    assert_uniform_error(&error, "request");
    app.shut_down();
}

#[test]
fn search_finds_documents_and_rejects_invalid_requests_uniformly() {
    let app = app();
    let error = call(&app, "search_query", json!({ "query": "x" })).unwrap_err();
    assert_error_code(&error, "LIBRARY_NOT_OPEN");
    app.shut_down();

    let app = app_with_library();
    let created = call(
        &app,
        "document_create",
        json!({ "title": "Brief", "format": "txt" }),
    )
    .unwrap();
    let id = created["id"].as_str().unwrap().to_owned();
    call(
        &app,
        "document_save",
        json!({ "id": id, "text": "Sehr geehrter Herr Müller, Hauptstraße 5" }),
    )
    .unwrap();

    for query in ["Mueller", "strasse", "\"", "C++"] {
        let hits = call(&app, "search_query", json!({ "query": query })).unwrap();
        assert!(hits.is_array(), "{query}: {hits}");
    }
    let hits = call(&app, "search_query", json!({ "query": "Mueller" })).unwrap();
    assert_eq!(hits.as_array().unwrap().len(), 1);
    let hit = &hits[0];
    assert_eq!(hit["id"], id.as_str());
    assert_eq!(hit["kind"], "document");
    assert_eq!(hit["format"], "txt");
    assert_eq!(hit["match"], "words");
    assert_eq!(hit["archived"], false);
    assert!(
        hit["snippet"]
            .as_array()
            .unwrap()
            .iter()
            .any(|part| part["hit"] == true)
    );
    // Nothing else is in a hit: no path, no content beyond the snippet.
    let mut keys: Vec<&str> = hit
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    keys.sort_unstable();
    assert_eq!(
        keys,
        [
            "archived",
            "deleted",
            "favorite",
            "format",
            "id",
            "kind",
            "match",
            "snippet",
            "title",
            "updatedAt"
        ]
    );
    let hits = call(
        &app,
        "search_query",
        json!({
            "query": "strasse",
            "kinds": ["document"],
            "tagIds": [],
            "updatedFrom": "2000-01-01T00:00:00Z",
            "includeArchived": true,
            "limit": 5
        }),
    )
    .unwrap();
    assert_eq!(hits[0]["match"], "parts");

    let report = call(&app, "search_rebuild", json!({})).unwrap();
    assert_eq!(report["indexed"], 1);
    assert_eq!(report["unreadable"], 0);

    let bad = "../../etc/passwd";
    for (request, field) in [
        (json!({}), "request"),
        (json!({ "query": 5 }), "request"),
        (json!({ "query": "x", "path": "/" }), "request"),
        (json!({ "query": "x".repeat(1_001) }), "query"),
        (json!({ "query": "x", "kinds": ["folder"] }), "request"),
        (json!({ "query": "x", "tagIds": [bad] }), "tagIds"),
        (json!({ "query": "x", "subnetId": bad }), "subnetId"),
        (
            json!({ "query": "x", "updatedFrom": "gestern" }),
            "updatedFrom",
        ),
        (
            json!({ "query": "x", "updatedBefore": "2026-13-01" }),
            "updatedBefore",
        ),
        (json!({ "query": "x", "limit": 0 }), "limit"),
        (json!({ "query": "x", "limit": 201 }), "limit"),
        (
            json!({ "query": "x", "tagIds": vec!["1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c"; 51] }),
            "tagIds",
        ),
    ] {
        let error = call(&app, "search_query", request.clone()).unwrap_err();
        assert_uniform_error(&error, field);
    }
    let error = call(&app, "search_rebuild", json!({ "all": true })).unwrap_err();
    assert_uniform_error(&error, "request");
    app.shut_down();
}

/// The folder of the open library, from its status.
fn library_folder(app: &TestApp) -> PathBuf {
    let status = call(app, "library_status", json!({})).unwrap();
    PathBuf::from(status["library"]["displayPath"].as_str().unwrap())
}

#[test]
fn backups_are_created_checked_and_restored_through_the_commands() {
    let app = app_with_library();
    let created = call(
        &app,
        "document_create",
        json!({ "title": "Notiz", "format": "md" }),
    )
    .unwrap();
    let id = created["id"].as_str().unwrap().to_owned();
    call(
        &app,
        "document_save",
        json!({ "id": id, "text": "Gesichert\n" }),
    )
    .unwrap();

    let overview = call(&app, "backup_overview", json!({})).unwrap();
    assert_eq!(overview["defaultTarget"], true);
    assert_eq!(overview["sameDrive"], false);
    assert_eq!(overview["automatic"], true);
    assert_eq!(overview["keep"], 7);
    assert_eq!(overview["running"], false);
    assert_eq!(overview["lastBackupAt"], Value::Null);

    let summary = invoke(
        &app.webview,
        "backup_create",
        json!({ "request": {}, "onProgress": "__CHANNEL__:11" }),
    )
    .unwrap();
    assert_eq!(summary["documents"], 1);
    let overview = call(&app, "backup_overview", json!({})).unwrap();
    assert!(overview["lastBackupAt"].is_string(), "{overview}");
    let backups_dir = library_folder(&app).join("backups");
    let backup_file = std::fs::read_dir(&backups_dir)
        .unwrap()
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .find(|path| path.extension().is_some_and(|ext| ext == "pwbackup"))
        .expect("a backup in backups/");

    let overview = call(
        &app,
        "backup_set_options",
        json!({ "automatic": false, "keep": 3 }),
    )
    .unwrap();
    assert_eq!(overview["automatic"], false);
    assert_eq!(overview["keep"], 3);

    // Another target, outside the library; one inside is refused.
    let outside = app.path("Sicherungen");
    std::fs::create_dir_all(&outside).unwrap();
    app.picker.push(Some(outside.clone()));
    let overview = call(&app, "backup_choose_target", json!({ "title": "Ziel" })).unwrap();
    assert_eq!(overview["defaultTarget"], false, "{overview}");
    app.picker
        .push(Some(library_folder(&app).join("documents")));
    let error = call(&app, "backup_choose_target", json!({ "title": "Ziel" })).unwrap_err();
    assert_error_code(&error, "BACKUP_TARGET_INSIDE_LIBRARY");
    app.picker.push(None);
    assert_eq!(
        call(&app, "backup_choose_target", json!({ "title": "Ziel" })).unwrap(),
        Value::Null
    );
    let overview = call(&app, "backup_reset_target", json!({})).unwrap();
    assert_eq!(overview["defaultTarget"], true);

    // "Backup prüfen".
    app.picker.push(Some(backup_file.clone()));
    let checked = invoke(
        &app.webview,
        "backup_check",
        json!({ "request": { "title": "Backup prüfen" }, "onProgress": "__CHANNEL__:12" }),
    )
    .unwrap();
    assert_eq!(checked["documents"], 1);
    // A damaged file is refused in the uniform format.
    let damaged = app.path("kaputt.pwbackup");
    std::fs::write(&damaged, b"PK\x03\x04 kein Archiv").unwrap();
    app.picker.push(Some(damaged));
    let error = invoke(
        &app.webview,
        "backup_check",
        json!({ "request": { "title": "Backup prüfen" }, "onProgress": "__CHANNEL__:13" }),
    )
    .unwrap_err();
    assert_error_code(&error, "BACKUP_REFUSED");

    // Stage 5: into a new folder inside the chosen one. The open library
    // stays the open one until the interface has saved what is open in it.
    let error = call(&app, "backup_open_restored", json!({})).unwrap_err();
    assert_error_code(&error, "LIBRARY_NOT_FOUND");
    let before = library_folder(&app);
    let parent = app.path("Wiederherstellung");
    std::fs::create_dir_all(&parent).unwrap();
    app.picker.push(Some(backup_file));
    app.picker.push(Some(parent.clone()));
    let answer = invoke(
        &app.webview,
        "backup_restore",
        json!({
            "request": { "fileTitle": "Backup wählen", "folderTitle": "Ordner wählen" },
            "onProgress": "__CHANNEL__:14"
        }),
    )
    .unwrap();
    assert_eq!(library_folder(&app), before);
    let status = call(&app, "backup_open_restored", json!({})).unwrap();
    assert_eq!(status["state"], "open", "{status}");
    let restored = library_folder(&app);
    assert_eq!(answer["folder"], restored.to_string_lossy().as_ref());
    assert!(restored.starts_with(&parent), "{}", restored.display());
    let read = call(&app, "document_read", json!({ "id": id })).unwrap();
    assert_eq!(read["text"], "Gesichert\n");

    for (command, request, field) in [
        ("backup_check", json!({ "title": "" }), "title"),
        (
            "backup_choose_target",
            json!({ "title": "x", "path": "/" }),
            "request",
        ),
        ("backup_set_options", json!({ "keep": 0 }), "keep"),
        ("backup_set_options", json!({ "keep": 101 }), "keep"),
        ("backup_restore", json!({ "fileTitle": "a" }), "request"),
        ("backup_open_restored", json!({ "path": "/tmp" }), "request"),
        ("backup_create", json!({ "target": "/tmp" }), "request"),
    ] {
        let body = if matches!(command, "backup_check" | "backup_restore" | "backup_create") {
            json!({ "request": request, "onProgress": "__CHANNEL__:15" })
        } else {
            json!({ "request": request })
        };
        let error = invoke(&app.webview, command, body).unwrap_err();
        assert_uniform_error(&error, field);
    }
    app.shut_down();
}

// ---------------------------------------------------------------------------
// Settings transfer and storage locations (Phase 13, ADR 0027)

fn library_preferences(trash: u32) -> Value {
    json!({
        "trashRetentionDays": trash,
        "history": { "keepAllHours": 24, "dailyDays": 30, "weeklyDays": 365 }
    })
}

#[test]
fn settings_are_exported_imported_and_reset_through_the_commands() {
    let app = app_with_library();
    let mut settings = default_ui_settings();
    settings["theme"] = json!("dark");
    settings["zoom"] = json!(1.25);
    settings["keybindings"] = json!({ "palette.show": ["Ctrl+K"] });
    call(&app, "ui_update_settings", json!({ "settings": settings })).unwrap();
    call(&app, "library_update_preferences", library_preferences(12)).unwrap();

    // Export into the file the dialog names.
    let file = app.path("Austausch/meine.pwsettings");
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    app.picker.push(Some(file.clone()));
    assert_eq!(
        call(&app, "settings_export", json!({ "title": "Exportieren" })).unwrap(),
        true
    );
    let exported: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    assert_eq!(exported["format"], "projectwrite-settings");
    assert_eq!(exported["formatVersion"], 1);
    assert_eq!(exported["app"]["zoom"], 1.25);
    assert_eq!(exported["library"]["trash.retentionDays"], 12);
    assert!(exported["app"].get("libraryPath").is_none());
    let text = std::fs::read_to_string(&file).unwrap();
    assert!(
        !text.contains(app.base.to_str().unwrap()),
        "no path of this computer in the file"
    );
    // A cancelled dialog writes nothing.
    app.picker.push(None);
    assert_eq!(
        call(&app, "settings_export", json!({ "title": "Exportieren" })).unwrap(),
        false
    );

    // The extension the app adds must not hit a file the dialog did not
    // ask about.
    app.picker.push(Some(file.with_extension("")));
    let error = call(&app, "settings_export", json!({ "title": "Exportieren" })).unwrap_err();
    assert_error_code(&error, "FILE_EXISTS");

    // Change something, then import the file again.
    settings["zoom"] = json!(1.5);
    call(&app, "ui_update_settings", json!({ "settings": settings })).unwrap();
    call(&app, "library_update_preferences", library_preferences(40)).unwrap();
    app.picker.push(Some(file.clone()));
    let preview = call(
        &app,
        "settings_import_preview",
        json!({ "title": "Importieren" }),
    )
    .unwrap();
    assert_eq!(
        preview["changes"],
        json!([
            { "area": "app", "key": "zoom", "before": 1.5, "after": 1.25 },
            { "area": "library", "key": "trash.retentionDays", "before": 40, "after": 12 }
        ]),
        "{preview}"
    );
    assert_eq!(preview["skipped"], json!([]));
    assert!(preview["exportedAt"].is_string());
    // Nothing changes before "Übernehmen".
    let state = call(&app, "ui_state", json!({})).unwrap();
    assert_eq!(state["settings"]["zoom"], 1.5);

    let applied = call(
        &app,
        "settings_import_apply",
        json!({ "token": preview["token"] }),
    )
    .unwrap();
    assert_eq!(applied["ui"]["settings"]["zoom"], 1.25);
    assert_eq!(applied["ui"]["settings"]["theme"], "dark");
    assert_eq!(applied["libraryChanged"], true);
    assert_eq!(
        call(&app, "library_preferences", json!({})).unwrap()["trashRetentionDays"],
        12
    );
    let backups: Vec<PathBuf> = std::fs::read_dir(app.path("config/settings-backups"))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .collect();
    assert_eq!(backups.len(), 1, "{backups:?}");
    let error = call(
        &app,
        "settings_import_apply",
        json!({ "token": preview["token"] }),
    )
    .unwrap_err();
    assert_error_code(&error, "SETTINGS_IMPORT_EXPIRED");

    // Reset, each part on its own.
    let applied = call(&app, "settings_reset", json!({ "area": "app" })).unwrap();
    assert_eq!(applied["ui"]["settings"], default_ui_settings());
    assert_eq!(applied["libraryChanged"], false);
    assert_eq!(
        call(&app, "library_preferences", json!({})).unwrap()["trashRetentionDays"],
        12
    );
    let applied = call(&app, "settings_reset", json!({ "area": "library" })).unwrap();
    assert_eq!(applied["libraryChanged"], true);
    assert_eq!(
        call(&app, "library_preferences", json!({})).unwrap()["trashRetentionDays"],
        30
    );
    let file: Value =
        serde_json::from_slice(&std::fs::read(app.path("config/settings.json")).unwrap()).unwrap();
    assert!(
        file["libraryPath"].is_string(),
        "the library stays configured"
    );
    assert_eq!(
        std::fs::read_dir(app.path("config/settings-backups"))
            .unwrap()
            .count(),
        3
    );
    app.shut_down();
}

#[test]
fn settings_files_that_do_not_fit_are_refused_uniformly() {
    let app = app();
    let write = |name: &str, content: &str| {
        let path = app.path(name);
        std::fs::write(&path, content).unwrap();
        path
    };
    let cases = [
        (write("a.pwsettings", "kein JSON"), "SETTINGS_FILE_INVALID"),
        (
            write("b.pwsettings", r#"{"format": "other", "formatVersion": 1}"#),
            "SETTINGS_FILE_INVALID",
        ),
        (
            write(
                "c.pwsettings",
                r#"{"format": "projectwrite-settings", "formatVersion": 2}"#,
            ),
            "SETTINGS_FILE_NEWER",
        ),
        (
            write(
                "d.pwsettings",
                r#"{"format": "projectwrite-settings", "formatVersion": 1, "app": {"zoom": 7}}"#,
            ),
            "SETTINGS_VALUE_INVALID",
        ),
    ];
    for (path, code) in cases {
        app.picker.push(Some(path));
        let error = call(
            &app,
            "settings_import_preview",
            json!({ "title": "Importieren" }),
        )
        .unwrap_err();
        assert_error_code(&error, code);
        if code == "SETTINGS_VALUE_INVALID" {
            assert_eq!(error["details"]["key"], "app.zoom");
        }
    }
    assert!(!app.path("config/settings-backups").exists());

    // Without a library the library part is named, not applied.
    let file = write(
        "e.pwsettings",
        r#"{"format": "projectwrite-settings", "formatVersion": 1,
            "app": {"zoom": 1.1}, "library": {"trash.retentionDays": 5}}"#,
    );
    app.picker.push(Some(file));
    let preview = call(
        &app,
        "settings_import_preview",
        json!({ "title": "Importieren" }),
    )
    .unwrap();
    assert_eq!(
        preview["skipped"],
        json!([{ "key": "library.trash.retentionDays", "reason": "noLibrary" }])
    );
    app.picker.push(None);
    assert_eq!(
        call(
            &app,
            "settings_import_preview",
            json!({ "title": "Importieren" })
        )
        .unwrap(),
        Value::Null
    );
    let error = call(&app, "settings_reset", json!({ "area": "library" })).unwrap_err();
    assert_error_code(&error, "LIBRARY_NOT_OPEN");

    for (command, request, field) in [
        ("settings_export", json!({ "title": "" }), "title"),
        (
            "settings_export",
            json!({ "title": "x", "path": "/tmp/a.pwsettings" }),
            "request",
        ),
        ("settings_import_preview", json!({}), "request"),
        ("settings_import_apply", json!({ "token": "x" }), "token"),
        (
            "settings_import_apply",
            json!({ "token": preview["token"], "values": { "zoom": 2 } }),
            "request",
        ),
        ("settings_reset", json!({ "area": "everything" }), "request"),
        (
            "system_open_location",
            json!({ "location": "/etc" }),
            "request",
        ),
        ("system_open_location", json!({ "path": "/etc" }), "request"),
        ("system_locations", json!({ "x": 1 }), "request"),
    ] {
        let error = call(&app, command, request).unwrap_err();
        assert_uniform_error(&error, field);
    }
    app.shut_down();
}

#[test]
fn storage_locations_are_shown_and_opened_by_name() {
    let app = app();
    let locations = call(&app, "system_locations", json!({})).unwrap();
    assert!(locations["config"].as_str().unwrap().ends_with("config"));
    assert!(locations["logs"].as_str().unwrap().ends_with("logs"));
    assert_eq!(locations["library"], Value::Null);
    assert_eq!(
        call(
            &app,
            "system_open_location",
            json!({ "location": "config" })
        )
        .unwrap(),
        Value::Null
    );
    assert!(app.path("config").is_dir(), "created to be shown");
    let error = call(
        &app,
        "system_open_location",
        json!({ "location": "library" }),
    )
    .unwrap_err();
    assert_error_code(&error, "LIBRARY_NOT_OPEN");
    assert_eq!(
        app.links.opened(),
        [app.path("config").to_str().unwrap().to_owned()]
    );
    app.shut_down();

    let app = app_with_library();
    let library = library_folder(&app);
    let locations = call(&app, "system_locations", json!({})).unwrap();
    assert_eq!(locations["library"], json!(library.to_str().unwrap()));
    call(
        &app,
        "system_open_location",
        json!({ "location": "library" }),
    )
    .unwrap();
    call(&app, "system_open_location", json!({ "location": "logs" })).unwrap();
    assert_eq!(
        app.links.opened(),
        [
            library.to_str().unwrap().to_owned(),
            app.path("logs").to_str().unwrap().to_owned()
        ]
    );
    app.shut_down();
}

#[test]
fn media_text_commands_check_their_input_and_need_a_library() {
    let app = app();
    let id = "3f2c1d0e-9a8b-4c7d-8e6f-5a4b3c2d1e0f";
    for (command, request) in [
        ("media_text_pending", json!({ "limit": 10 })),
        ("media_text_store", json!({ "id": id, "pages": null })),
        ("media_text_pages", json!({ "id": id })),
    ] {
        let error = call(&app, command, request).unwrap_err();
        assert_error_code(&error, "LIBRARY_NOT_OPEN");
    }

    let app = app_with_library();
    let pending = call(&app, "media_text_pending", json!({ "limit": 10 })).unwrap();
    assert_eq!(pending, json!({ "ids": [], "total": 0 }));
    let error = call(&app, "media_text_pages", json!({ "id": id })).unwrap_err();
    assert_error_code(&error, "MEDIA_NOT_FOUND");
    let error = call(
        &app,
        "media_text_store",
        json!({ "id": id, "pages": ["Text"] }),
    )
    .unwrap_err();
    assert_error_code(&error, "MEDIA_NOT_FOUND");

    let too_many = vec![""; 100_001];
    let too_large = vec!["x".repeat(1024 * 1024); 9];
    for (command, request) in [
        ("media_text_pending", json!({ "limit": 0 })),
        ("media_text_pending", json!({ "limit": 101 })),
        ("media_text_pending", json!({})),
        (
            "media_text_store",
            json!({ "id": "kein-uuid", "pages": null }),
        ),
        ("media_text_store", json!({ "id": id, "pages": too_many })),
        ("media_text_store", json!({ "id": id, "pages": too_large })),
        ("media_text_store", json!({ "id": id, "pages": [7] })),
        (
            "media_text_store",
            json!({ "id": id, "pages": null, "extra": 1 }),
        ),
        ("media_text_pages", json!({ "id": "" })),
    ] {
        let error = call(&app, command, request.clone()).unwrap_err();
        assert_eq!(
            error["code"], "INVALID_INPUT",
            "{command} {request}: {error}"
        );
    }
}

/// ADR 0042: the app opens the library from the settings in the background;
/// a request that comes meanwhile waits for it instead of seeing no library.
/// The trash is cleaned up before the request gets the library, the
/// versions past the retention rules a few seconds later (decision 9).
#[test]
fn requests_wait_for_the_library_that_opens_in_the_background() {
    use project_write_lib::clock::{ManualClock, RandomIds, Timestamp};
    use project_write_lib::services::session::LibraryStatus;

    let dir = common::temp_dir("pw-ipc-");
    let first = app_at(dir.path(), None);
    let choice = default_location(&first);
    call(
        &first,
        "library_create",
        json!({ "location": choice["token"], "acceptWarning": false }),
    )
    .unwrap();
    let trashed = call(
        &first,
        "document_create",
        json!({ "title": "Alt", "format": "txt" }),
    )
    .unwrap();
    let trashed = uuid::Uuid::parse_str(trashed["id"].as_str().unwrap()).unwrap();
    call(&first, "document_delete", json!({ "id": trashed })).unwrap();
    // Four versions within a moment: 31 days later the newest stays and of
    // the other three only the newest of each week, at most two.
    let versioned = call(
        &first,
        "document_create",
        json!({ "title": "Fassungen", "format": "md" }),
    )
    .unwrap();
    let versioned = uuid::Uuid::parse_str(versioned["id"].as_str().unwrap()).unwrap();
    for text in ["Eins\n", "Zwei\n", "Drei\n", "Vier\n"] {
        call(
            &first,
            "document_save",
            json!({ "id": versioned, "text": text }),
        )
        .unwrap();
        call(&first, "document_version_close", json!({ "id": versioned })).unwrap();
    }
    first.shut_down();

    // The next start as the app does it, 31 days later: everything but the
    // library, then the opening reserved in the setup and done in its own
    // task.
    const DAY: i64 = 24 * 60 * 60 * 1000;
    let later = Timestamp::from_unix_millis(Timestamp::now().unix_millis() + 31 * DAY).unwrap();
    let picker = Arc::new(ScriptedPicker::default());
    let state = Arc::new(
        tauri::async_runtime::block_on(AppState::without_library(
            dirs(dir.path()),
            picker.clone(),
            picker,
            Arc::new(RecordingOpener::default()),
            Generators::new(Arc::new(ManualClock::new(later)), Arc::new(RandomIds)),
        ))
        .unwrap(),
    );
    let opening = tauri::async_runtime::block_on(state.session.reserve_configured_opening())
        .expect("the settings name the library")
        .with_retention_delay(std::time::Duration::from_secs(2));
    let asking = Arc::clone(&state);
    let status = tauri::async_runtime::spawn(async move { asking.session.status().await });
    std::thread::sleep(std::time::Duration::from_millis(200));
    assert!(
        !status.inner().is_finished(),
        "the request waits for the opening"
    );

    // A read that waits as well sees the trash already cleaned up.
    let reading = Arc::clone(&state);
    let found = tauri::async_runtime::spawn(async move {
        reading
            .session
            .read_documents(|documents| async move {
                Ok(documents.get(trashed).await.unwrap().is_some())
            })
            .await
            .unwrap()
    });
    tauri::async_runtime::block_on(state.session.open_reserved(opening));
    let status = tauri::async_runtime::block_on(status).unwrap();
    assert!(matches!(status, LibraryStatus::Open { .. }), "{status:?}");
    assert!(
        !tauri::async_runtime::block_on(found).unwrap(),
        "the document past the 30 days of the trash is gone"
    );

    let versions = || {
        tauri::async_runtime::block_on(state.session.read_documents(|documents| async move {
            Ok(documents.history().list(versioned).await.unwrap().len())
        }))
        .unwrap()
    };
    assert_eq!(versions(), 4, "the retention waits until after the start");
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
    while versions() == 4 {
        assert!(
            std::time::Instant::now() < deadline,
            "the retention of the versions ran a few seconds after the start"
        );
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    assert!(
        versions() >= 2,
        "the newest version stays, and one per week"
    );
    tauri::async_runtime::block_on(state.session.close());
}

/// ADR 0042: the lists of the start only read the library and run side by
/// side; a change still waits until no one reads.
#[test]
fn reads_of_the_library_run_side_by_side_and_changes_wait_for_them() {
    use std::sync::Mutex;
    use tauri::Manager;

    let app = app_with_library();
    let state = app._app.state::<AppState>();
    let session = &state.session;
    let order = Mutex::new(Vec::new());
    let (release, released) = tokio::sync::oneshot::channel::<()>();
    let outcome = tauri::async_runtime::block_on(async {
        tokio::time::timeout(std::time::Duration::from_secs(10), async {
            // A read that stays open until the second read is done.
            let held = session.read_documents(|_| async {
                order.lock().unwrap().push("first read starts");
                released.await.unwrap();
                order.lock().unwrap().push("first read ends");
                Ok(())
            });
            let second = async {
                tokio::task::yield_now().await;
                session
                    .read_structure(|_, _| async {
                        order.lock().unwrap().push("second read");
                        Ok(())
                    })
                    .await
                    .unwrap();
                release.send(()).unwrap();
            };
            let change = async {
                tokio::task::yield_now().await;
                session
                    .with_documents(|_| async {
                        order.lock().unwrap().push("change");
                        Ok(())
                    })
                    .await
            };
            let (held, (), change) = tokio::join!(held, second, change);
            held.and(change)
        })
        .await
    });
    assert!(
        matches!(outcome, Ok(Ok(()))),
        "a read waited for another read"
    );
    assert_eq!(
        order.into_inner().unwrap(),
        [
            "first read starts",
            "second read",
            "first read ends",
            "change"
        ]
    );
}

/// The AI assistant (Phase 23, ADR 0045): off by default, and while off
/// every command but those of its settings is refused.
#[test]
fn the_ai_assistant_is_off_until_allowed() {
    let app = app();
    let defaults = json!({
        "enabled": false,
        "provider": "claude",
        "models": { "claude": null, "openai": null, "gemini": null }
    });
    assert_eq!(call(&app, "ai_settings_get", json!({})).unwrap(), defaults);
    let token = json!({ "token": "0123456789abcdef0123456789abcdef" });
    let question = json!({ "history": [], "question": { "text": "Hallo?", "attachment": null } });
    for (command, request) in [
        ("ai_key_status", json!({})),
        ("ai_key_set", json!({ "provider": "claude", "key": "sk-1" })),
        ("ai_key_delete", json!({ "provider": "openai" })),
        ("ai_prepare", question.clone()),
        ("ai_prepare_models", json!({ "provider": "gemini" })),
        ("ai_send", token.clone()),
        ("ai_cancel", json!({})),
        ("ai_discard", token.clone()),
    ] {
        let error = call(&app, command, request).unwrap_err();
        assert_error_code(&error, "AI_DISABLED");
    }

    let allowed = json!({
        "enabled": true,
        "provider": "openai",
        "models": { "claude": null, "openai": "gpt-test", "gemini": null }
    });
    assert_eq!(
        call(&app, "ai_settings_set", json!({ "settings": allowed })).unwrap(),
        allowed
    );
    assert_eq!(call(&app, "ai_settings_get", json!({})).unwrap(), allowed);
    let saved: Value =
        serde_json::from_str(&std::fs::read_to_string(app.path("config/settings.json")).unwrap())
            .unwrap();
    assert_eq!(saved["ai"], allowed);
    // Nothing is waiting under an unknown token; nothing runs.
    let error = call(&app, "ai_send", token.clone()).unwrap_err();
    assert_error_code(&error, "AI_REQUEST_EXPIRED");
    assert_eq!(call(&app, "ai_discard", token).unwrap(), Value::Null);
    assert_eq!(call(&app, "ai_cancel", json!({})).unwrap(), Value::Null);

    for (command, request, field) in [
        (
            "ai_settings_set",
            json!({ "settings": { "enabled": true } }),
            "request",
        ),
        (
            "ai_settings_set",
            json!({ "settings": {
                "enabled": true, "provider": "claude",
                "models": { "claude": "two words", "openai": null, "gemini": null }
            }}),
            "models",
        ),
        (
            "ai_key_set",
            json!({ "provider": "claude", "key": "with space" }),
            "key",
        ),
        (
            "ai_key_set",
            json!({ "provider": "other", "key": "k" }),
            "request",
        ),
        ("ai_send", json!({ "token": "../settings.json" }), "token"),
        (
            "ai_prepare",
            json!({ "history": [], "question": { "text": " ", "attachment": null } }),
            "question",
        ),
        (
            "ai_prepare",
            json!({ "history": [], "question": { "text": "x", "attachment": { "kind": "selection", "text": "" } } }),
            "attachment",
        ),
        (
            "ai_prepare",
            json!({ "question": { "text": "x" } }),
            "request",
        ),
    ] {
        let error = call(&app, command, request).unwrap_err();
        assert_uniform_error(&error, field);
    }

    let off = json!({ "settings": defaults });
    assert_eq!(call(&app, "ai_settings_set", off).unwrap(), defaults);
    let error = call(&app, "ai_cancel", json!({})).unwrap_err();
    assert_error_code(&error, "AI_DISABLED");
    app.shut_down();
}

/// An app that checks German with everything of the language check on.
fn app_with_autocorrect() -> TestApp {
    let app = app_with_library();
    let mut settings = default_ui_settings();
    settings["languageCheck"]["enabled"] = json!(true);
    settings["languageCheck"]["rules"] = json!(true);
    settings["languageCheck"]["autocorrect"] = json!(true);
    settings["languageCheck"]["detect"] = json!(true);
    settings["languageCheck"]["defaultLanguage"] = json!("de-DE");
    call(&app, "ui_update_settings", json!({ "settings": settings })).unwrap();
    app
}

const ENGLISH: &str = "We stayed at home, because the weather was cold and wet all week.";

#[test]
fn the_language_check_answers_every_text_in_its_language() {
    let app = app_with_autocorrect();
    let texts = json!([
        { "text": "vielen Dank für das Fesnter." },
        // After `Liebe Anna,` and in a list no capital is missing.
        { "text": "vielen Dank für das Fesnter.", "start": "comma" },
        { "text": "klein", "start": "fragment" },
        { "text": ENGLISH },
        { "text": "The winter.", "inherit": "en-US" },
        { "text": "The winter.", "language": "en-GB" },
    ]);
    let checked = call(&app, "language_check", json!({ "texts": texts })).unwrap();
    let found: Vec<(&str, Vec<&str>)> = checked
        .as_array()
        .unwrap()
        .iter()
        .map(|text| {
            let findings = text["findings"].as_array().unwrap();
            let rules = findings.iter().map(|f| f["rule"].as_str().unwrap());
            (text["language"].as_str().unwrap(), rules.collect())
        })
        .collect();
    assert_eq!(
        found,
        [
            ("de-DE", vec!["sentenceStart", "spelling"]),
            ("de-DE", vec!["spelling"]),
            ("de-DE", vec![]),
            ("en-US", vec![]),
            ("en-US", vec![]),
            ("en-GB", vec![]),
        ]
    );
    for (text, field) in [
        (json!({ "text": "x", "start": "letter" }), "request"),
        (json!({ "text": "x", "other": 1 }), "request"),
        (json!({ "text": "x".repeat(100_001) }), "texts"),
        (json!({ "text": "x", "language": "../de" }), "language"),
        (json!({ "text": "x", "inherit": "../de" }), "inherit"),
    ] {
        let error = call(&app, "language_check", json!({ "texts": [text] })).unwrap_err();
        assert_uniform_error(&error, field);
    }
    app.shut_down();
}

#[test]
fn the_autocorrect_answers_in_the_language_of_the_text() {
    let app = app_with_autocorrect();
    let answer = |mut request: Value| {
        request["span"] = json!("text");
        request["dot"] = json!(request["dot"] == true);
        let answer = call(&app, "language_autocorrect", request).unwrap();
        answer["correction"].as_str().map(str::to_owned)
    };
    let corrected = |word: &str| Some(word.to_owned());
    assert_eq!(answer(json!({ "word": "winter" })), corrected("Winter"));
    // An English text in a German document, as the check sees it.
    assert_eq!(answer(json!({ "word": "winter", "text": ENGLISH })), None);
    assert_eq!(
        answer(json!({ "word": "weahter", "text": ENGLISH })),
        corrected("weather")
    );
    let german = "Wir blieben zu Hause, weil es die ganze Woche kalt und nass war.";
    for text in [german, "Im"] {
        let request = json!({ "word": "winter", "text": text });
        assert_eq!(answer(request), corrected("Winter"), "{text}");
    }
    // `port.` is an abbreviation (`portugiesisch`).
    assert_eq!(answer(json!({ "word": "port" })), corrected("Port"));
    assert_eq!(answer(json!({ "word": "port", "dot": true })), None);

    let rejection = json!({ "word": "winter", "correction": "Winter" });
    call(&app, "language_reject", rejection).unwrap();
    assert_eq!(answer(json!({ "word": "winter" })), None);

    for (field, value, named) in [
        ("text", json!("x".repeat(100_001)), "text"),
        ("word", json!(" "), "word"),
        ("language", json!("../de"), "language"),
        ("span", json!("other"), "request"),
        ("other", json!(1), "request"),
    ] {
        let mut request = json!({ "word": "winter", "dot": false, "span": "text" });
        request[field] = value;
        let error = call(&app, "language_autocorrect", request).unwrap_err();
        assert_uniform_error(&error, named);
    }
    app.shut_down();
}

/// Two tabs can stand for one file since "Speichern unter" leaves the
/// other tab alone, but their drafts share one name.
#[test]
fn saving_as_the_file_of_another_tab_keeps_that_tabs_draft() {
    let app = app_with_library();
    let (path, _first) = external_file_with_a_draft(&app, "Eins\n", "Eins\nungespeichert\n");
    let other = user_file(&app, "Zwei.txt", b"Zwei\n");
    let second = read_external(&app, &other);
    let target = json!({ "kind": "external", "id": second });
    call(
        &app,
        "recovery_write",
        json!({ "target": target, "text": "Zwei neu\n", "encoding": "utf8", "lineEnding": "lf" }),
    )
    .unwrap();
    app.picker.push(Some(path));
    call(
        &app,
        "external_save_as",
        json!({ "id": second, "title": "Speichern unter", "text": "Zwei neu\n", "encoding": "utf8", "lineEnding": "lf" }),
    )
    .unwrap();
    // What `saveAs` of the interface sends next.
    call(&app, "recovery_discard", json!({ "target": target })).unwrap();
    let app = after_a_crash(app);
    assert_eq!(offered_drafts(&app).len(), 1);
    app.shut_down();
}
