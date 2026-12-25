//! Project Write – backend library.
//!
//! Layers (section 8): commands → services → database / file system →
//! SQLite. The frontend reaches Rust only through the commands registered in
//! [`commands::handler`].

#![deny(unsafe_code)]

pub mod clock;
pub mod commands;
pub mod database;
pub mod error;
pub mod filesystem;
pub mod logging;
pub mod process;
pub mod security;
pub mod services;
pub mod state;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Manager, Runtime};

use clock::Generators;
use services::dialog::{FilePicker, FolderPicker, SystemPicker};
use services::session::AppDirs;
use state::AppState;

// Test plugins exist only in debug builds (section 20).
#[cfg(all(feature = "e2e", not(debug_assertions)))]
compile_error!(
    "the `e2e` feature embeds a WebDriver server and must never be part of a release build"
);

/// Starts the application.
pub fn run() {
    // Registered first: a second start hands over to the running instance and
    // ends before anything else happens (section 9).
    let builder = tauri::Builder::default().plugin(tauri_plugin_single_instance::init(
        |app, arguments, cwd| {
            // A double-click or "Öffnen mit" while the app runs (ADR 0015).
            let paths = services::opening::paths_from_args(
                arguments.into_iter().map(std::ffi::OsString::from),
                std::path::Path::new(&cwd),
            );
            if let Some(state) = app.try_state::<AppState>()
                && state.opening.push(paths)
            {
                state.ui.send(services::ui::UiEvent::OpenRequested);
            }
            focus_main_window(app);
        },
    ));

    #[cfg(feature = "e2e")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());

    let app = builder
        .setup(|app| {
            let dirs = app_dirs(app.handle())?;
            if let Err(error) = logging::init(&dirs.logs) {
                eprintln!("log file not available: {error}");
            }
            log::info!("Project Write {} starting", env!("CARGO_PKG_VERSION"));
            let picker = folder_picker(app.handle());
            #[allow(unused_mut)]
            let mut state = tauri::async_runtime::block_on(AppState::without_library(
                dirs,
                picker,
                file_picker(app.handle()),
                link_opener(),
                Generators::system(),
            ))?;
            // The media import dialogs answer from their own list in e2e
            // builds (one path per dialog; ADR 0019).
            #[cfg(feature = "e2e")]
            if let Some(list) = std::env::var_os("PW_E2E_PICK_MEDIA") {
                let answers: Vec<Option<PathBuf>> = std::env::split_paths(&list)
                    .map(|path| (!path.as_os_str().is_empty()).then_some(path))
                    .collect();
                let scripted = Arc::new(services::dialog::ScriptedPicker::new(answers));
                state.media_files = scripted.clone();
                state.media_folders = scripted;
            }
            // So do the dialogs of export, packages and backups (ADR 0021).
            #[cfg(feature = "e2e")]
            if let Some(list) = std::env::var_os("PW_E2E_PICK_EXPORT") {
                let answers: Vec<Option<PathBuf>> = std::env::split_paths(&list)
                    .map(|path| (!path.as_os_str().is_empty()).then_some(path))
                    .collect();
                let scripted = Arc::new(services::dialog::ScriptedPicker::new(answers));
                state.export_files = scripted.clone();
                state.export_folders = scripted;
            }
            // So do the dialogs of the settings transfer (ADR 0027).
            #[cfg(feature = "e2e")]
            if let Some(list) = std::env::var_os("PW_E2E_PICK_SETTINGS") {
                let answers: Vec<Option<PathBuf>> = std::env::split_paths(&list)
                    .map(|path| (!path.as_os_str().is_empty()).then_some(path))
                    .collect();
                state.settings_files = Arc::new(services::dialog::ScriptedPicker::new(answers));
            }
            // Files passed at start (a double-click or "Öffnen mit").
            if let Ok(cwd) = std::env::current_dir() {
                state.opening.push(services::opening::paths_from_args(
                    std::env::args_os(),
                    &cwd,
                ));
            }
            // The library opens in the background (Phase 22, ADR 0042), from
            // here on, while the window is created and loads the page.
            // Reserved before the window can ask: every command that needs
            // the library waits for the opening.
            let opening =
                tauri::async_runtime::block_on(state.session.reserve_configured_opening());
            app.manage(state);
            if let Some(opening) = opening {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    handle
                        .state::<AppState>()
                        .session
                        .open_reserved(opening)
                        .await;
                });
            }
            create_main_window(app.handle())?;
            // The time of this line tells the E2E start measurement how long
            // the window took (tests/e2e/processes.ts).
            log::info!("main window created");
            let state = app.state::<AppState>();
            let menu = services::ui::menu::build(
                app.handle(),
                state.ui.locale(),
                &state.ui.menu_state(),
                state.ai.enabled(),
            )?;
            if let Some(window) = app.get_webview_window("main") {
                window.set_menu(menu.menu.clone())?;
                services::ui::window::apply_zoom(&window, state.ui.state().settings.zoom);
                services::ui::window::restore(&window, state.ui.window_state());
            }
            app.manage(services::ui::menu::MenuSlot(Mutex::new(Some(menu))));
            Ok(())
        })
        .on_menu_event(|app, event| {
            let Some(state) = app.try_state::<AppState>() else {
                return;
            };
            let id = event.id().as_ref();
            // Without a listening frontend, "Quit" still closes the window.
            if !state.ui.menu_command(id)
                && id == services::ui::menu::MenuCommand::AppQuit.id()
                && let Some(window) = app.get_webview_window("main")
            {
                let _ = window.close();
            }
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let Some(state) = window.app_handle().try_state::<AppState>() else {
                    return;
                };
                // The frontend saves what is pending first (section 9:
                // autosave "beim Schließen") and then confirms.
                match state.ui.close_requested() {
                    services::ui::CloseDecision::Wait => api.prevent_close(),
                    services::ui::CloseDecision::Close => {
                        remember_window_state(window.app_handle())
                    }
                }
            }
        })
        // The media handler (section 17): ids to files of the open library.
        .register_asynchronous_uri_scheme_protocol(
            services::media::handler::SCHEME,
            |ctx, request, responder| {
                let app = ctx.app_handle().clone();
                let method = request.method().as_str().to_owned();
                let path = request.uri().path().to_owned();
                tauri::async_runtime::spawn(async move {
                    let media = match app.try_state::<AppState>() {
                        Some(state) => state.session.media().await.ok(),
                        None => None,
                    };
                    responder
                        .respond(services::media::handler::respond(media, &method, &path).await);
                });
            },
        )
        .invoke_handler(commands::handler())
        .build(app_context())
        .expect("error while building Project Write");

    app.run(|handle, event| {
        if let tauri::RunEvent::Exit = event {
            // Close the database cleanly and release library.lock.
            if let Some(state) = handle.try_state::<AppState>() {
                state.language_tool.stop();
                tauri::async_runtime::block_on(state.session.close());
            }
            log::info!("Project Write stopped");
        }
    });
}

/// Creates the main window of `tauri.conf.json` (`"create": false` there),
/// with access to the clipboard: "Einfügen" in the context menu of the
/// writing surface reads it (ADR 0032). WebView2 then allows reading it
/// without a prompt of its own, WebKitGTK lets the page read it; macOS
/// allows it anyway. Only the app's own scripts run in the window (CSP,
/// section 20).
///
/// The window shows the app and nothing else: every other address is
/// refused, wherever it comes from (a dropped link, a link a click handler
/// missed), and so is every further window. Otherwise the page would take
/// the place of the app and of the text not saved yet.
fn create_main_window<R: Runtime>(app: &AppHandle<R>) -> Result<(), Box<dyn std::error::Error>> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .cloned()
        .ok_or("tauri.conf.json has no main window")?;
    // The page of a development build comes from the Vite server.
    let dev_server = tauri::is_dev()
        .then(|| app.config().build.dev_url.clone())
        .flatten();
    tauri::WebviewWindowBuilder::from_config(app, &config)?
        .enable_clipboard_access()
        .on_navigation(move |url| {
            let own = security::navigation::is_own_address(url, dev_server.as_ref());
            if !own {
                // Without the address: it can say what the user reads.
                log::warn!("the window did not leave the app (scheme {})", url.scheme());
            }
            own
        })
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .build()?;
    Ok(())
}

/// Saves size, position and maximized state of the main window.
fn remember_window_state<R: Runtime>(app: &AppHandle<R>) {
    let (Some(window), Some(state)) = (app.get_webview_window("main"), app.try_state::<AppState>())
    else {
        return;
    };
    if let Some(current) = services::ui::window::capture(&window, state.ui.window_state()) {
        state.ui.save_window_state(current);
    }
}

/// Brings the window to the front (second start of the app).
fn focus_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// The DevTools port of the WebView2 in end-to-end tests on Windows: the
/// tests ask it for the JavaScript stack of a page that hangs (F-78). It
/// listens on 127.0.0.1 only; release builds never have the `e2e` feature.
/// WebView2 also writes its log into the test's user data folder, where the
/// tests look for crashes.
#[cfg(feature = "e2e")]
pub const E2E_DEVTOOLS_PORT: u16 = 9229;

/// The configuration of tauri.conf.json, with the DevTools port in
/// end-to-end builds on Windows.
fn app_context() -> tauri::Context {
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    #[cfg(feature = "e2e")]
    if cfg!(windows) {
        for window in &mut context.config_mut().app.windows {
            let args = window.additional_browser_args.take().unwrap_or_default();
            window.additional_browser_args = Some(
                format!(
                    "{args} --remote-debugging-port={E2E_DEVTOOLS_PORT} --enable-logging --v=0"
                )
                .trim()
                .to_owned(),
            );
        }
    }
    context
}

/// Configuration, log and documents folders of the system.
///
/// Debug builds with the `e2e` feature use `PW_E2E_APP_DIRS` instead, so
/// end-to-end tests never touch the folders of the machine they run on.
fn app_dirs<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<AppDirs> {
    #[cfg(feature = "e2e")]
    if let Some(base) = std::env::var_os("PW_E2E_APP_DIRS") {
        let base = PathBuf::from(base);
        return Ok(AppDirs {
            config: base.join("config"),
            logs: base.join("logs"),
            documents: Some(base.join("documents")),
            dictionaries: dictionaries_dir(app),
        });
    }
    let path = app.path();
    Ok(AppDirs {
        dictionaries: dictionaries_dir(app),
        config: path.app_config_dir()?,
        logs: path.app_log_dir()?,
        documents: path.document_dir().ok().or_else(|| {
            path.home_dir()
                .ok()
                .map(|home| home.join(documents_folder_name()))
        }),
    })
}

/// The shipped dictionaries next to the program (Tauri resources).
fn dictionaries_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    let folder = app.path().resource_dir().ok()?.join("dictionaries");
    if folder.is_dir() {
        Some(folder)
    } else {
        log::warn!("no dictionaries in the resource folder");
        None
    }
}

fn documents_folder_name() -> PathBuf {
    PathBuf::from("Documents")
}

/// The system browser; in `e2e` builds with `PW_E2E_OPENED_LINKS` a recorder
/// that appends each address to that file.
fn link_opener() -> Arc<dyn services::links::LinkOpener> {
    #[cfg(feature = "e2e")]
    if let Some(file) = std::env::var_os("PW_E2E_OPENED_LINKS") {
        return Arc::new(services::links::RecordingOpener::with_file(PathBuf::from(
            file,
        )));
    }
    Arc::new(services::links::SystemOpener)
}

/// The native folder dialog; in `e2e` builds the answers listed in
/// `PW_E2E_PICK_FOLDERS` (an empty entry means "cancelled").
fn folder_picker<R: Runtime>(app: &AppHandle<R>) -> Arc<dyn FolderPicker> {
    #[cfg(feature = "e2e")]
    if let Some(list) = std::env::var_os("PW_E2E_PICK_FOLDERS") {
        let answers: Vec<Option<PathBuf>> = std::env::split_paths(&list)
            .map(|path| (!path.as_os_str().is_empty()).then_some(path))
            .collect();
        return Arc::new(services::dialog::ScriptedPicker::new(answers));
    }
    Arc::new(SystemPicker::new(app.clone()))
}

/// The native open and save dialogs; in `e2e` builds the answers listed in
/// `PW_E2E_PICK_FILES` (an empty entry means "cancelled").
fn file_picker<R: Runtime>(app: &AppHandle<R>) -> Arc<dyn FilePicker> {
    #[cfg(feature = "e2e")]
    if let Some(list) = std::env::var_os("PW_E2E_PICK_FILES") {
        let answers: Vec<Option<PathBuf>> = std::env::split_paths(&list)
            .map(|path| (!path.as_os_str().is_empty()).then_some(path))
            .collect();
        return Arc::new(services::dialog::ScriptedPicker::new(answers));
    }
    Arc::new(SystemPicker::new(app.clone()))
}
