//! The LanguageTool server ends with the app (ADR 0026, decision 5), also
//! while it still starts and after a crash. This file runs itself again as
//! "the app", with a small script in place of Java.
//!
//! Linux only: Windows has a job object of its own for it, which needs a
//! Windows program in place of Java.

#![cfg(target_os = "linux")]

mod common;

use project_write_lib::clock::Generators;

/// Runs this test file again as "the app": sets LanguageTool up with a Java of its own, waits for
/// the server process and ends the way `mode` says. Returns whether the server is still alive afterwards.
fn server_left_behind(test: &str, mode: &str) -> bool {
    use std::os::unix::fs::PermissionsExt;
    let dir = common::temp_dir("pw-lt-");
    let bin = dir.path().join("java/bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::create_dir_all(dir.path().join("lt")).unwrap();
    std::fs::create_dir_all(dir.path().join("www/v2")).unwrap();
    std::fs::write(dir.path().join("www/v2/languages"), "[]").unwrap();
    std::fs::write(dir.path().join("lt/languagetool-server.jar"), "jar").unwrap();
    // Answers `-version`; as a server it is slow to start ("starting") or answers at once.
    let server = if mode == "starting" {
        "exec sleep 60".to_owned()
    } else {
        format!(
            "exec python3 -m http.server \"$5\" --bind 127.0.0.1 --directory {}",
            dir.path().join("www").display()
        )
    };
    let script = format!(
        "#!/bin/sh\nif [ \"$1\" = \"-version\" ]; then echo 'openjdk version \"21.0.1\"' >&2; exit 0; fi\necho $$ > {pid}.part; mv {pid}.part {pid}\n{server} >/dev/null 2>&1\n",
        pid = dir.path().join("pid").display()
    );
    let java = bin.join("java");
    std::fs::write(&java, script).unwrap();
    std::fs::set_permissions(&java, std::fs::Permissions::from_mode(0o755)).unwrap();
    let status = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", test, "--nocapture"])
        .env("PW_TEST_LT_DIR", dir.path())
        .env("PW_TEST_LT_MODE", mode)
        .env("JAVA_HOME", dir.path().join("java"))
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .unwrap();
    let pid: i32 = std::fs::read_to_string(dir.path().join("pid"))
        .unwrap()
        .trim()
        .parse()
        .unwrap();
    std::thread::sleep(std::time::Duration::from_secs(1));
    let command = std::fs::read(format!("/proc/{pid}/cmdline")).unwrap_or_default();
    let alive = !command.is_empty();
    println!(
        "OUT {mode}: app ended with {status}, server {pid} alive: {alive} ({})",
        String::from_utf8_lossy(&command).replace('\0', " ")
    );
    if alive {
        // The process this test started.
        let _ = std::process::Command::new("kill")
            .arg(pid.to_string())
            .status();
    }
    alive
}

/// The part of the app: what `languagetool_choose` and `RunEvent::Exit` (lib.rs) do.
fn act_as_the_app() -> bool {
    use project_write_lib::services::language::languagetool::{LanguageTool, ToolState};
    use project_write_lib::services::settings::app::AppSettingsStore;
    use std::sync::{Arc, Mutex};
    let (Some(dir), Ok(mode)) = (
        std::env::var_os("PW_TEST_LT_DIR"),
        std::env::var("PW_TEST_LT_MODE"),
    ) else {
        return false;
    };
    let dir = std::path::PathBuf::from(dir);
    let (store, _) = AppSettingsStore::load(&dir.join("config"), Generators::system().now());
    let tool = LanguageTool::new(Arc::new(Mutex::new(store)));
    tool.configure(&dir.join("lt")).unwrap();
    tool.ensure_started();
    while !dir.join("pid").exists() {
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    match mode.as_str() {
        "starting" => {
            tool.stop();
            std::process::exit(0);
        }
        "closed" => {
            while tool.status().state != ToolState::Running {
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            tool.stop();
            std::process::exit(0);
        }
        _ => {
            while tool.status().state != ToolState::Running {
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            std::process::abort();
        }
    }
}

/// ADR 0026: the server "ends with the app".
#[test]
fn languagetool_ends_with_the_app_also_while_it_starts() {
    if act_as_the_app() {
        return;
    }
    let name = "languagetool_ends_with_the_app_also_while_it_starts";
    assert!(
        !server_left_behind(name, "closed"),
        "control: closed while running"
    );
    let starting = server_left_behind(name, "starting");
    let crashed = server_left_behind(name, "crashed");
    assert!(
        !starting && !crashed,
        "left behind: closed while starting {starting}, crashed {crashed}"
    );
}
