//! The addresses the main window may show: the app's own and no other
//! (section 2: "Die App selbst lädt die Seite nicht"). Web links open in the
//! system browser through `link_open`, never in the window.

use tauri::Url;

/// Whether `url` is the app itself: `tauri://localhost` on Linux and macOS,
/// `http(s)://tauri.localhost` on Windows, and in development builds the
/// address of the development server.
pub fn is_own_address(url: &Url, dev_server: Option<&Url>) -> bool {
    let own = match url.scheme() {
        "tauri" => url.host_str() == Some("localhost"),
        "http" | "https" => url.host_str() == Some("tauri.localhost"),
        _ => false,
    };
    if own {
        return url.port().is_none() && url.username().is_empty() && url.password().is_none();
    }
    dev_server.is_some_and(|dev| {
        url.scheme() == dev.scheme()
            && url.host_str() == dev.host_str()
            && url.port_or_known_default() == dev.port_or_known_default()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn own(url: &str, dev_server: Option<&str>) -> bool {
        let dev_server = dev_server.map(|url| Url::parse(url).unwrap());
        is_own_address(&Url::parse(url).unwrap(), dev_server.as_ref())
    }

    #[test]
    fn the_app_itself_is_allowed_on_every_system() {
        for url in [
            "tauri://localhost",
            "tauri://localhost/index.html",
            "http://tauri.localhost/",
            "https://tauri.localhost/index.html#x",
        ] {
            assert!(own(url, None), "{url}");
        }
    }

    #[test]
    fn everything_else_is_refused() {
        for url in [
            "https://example.org/",
            "http://localhost/",
            "http://tauri.localhost:8080/",
            "https://tauri.localhost.example.org/",
            "https://tauri.localhost@example.org/",
            "tauri://example.org/",
            "file:///home/a/Brief.html",
            "pwmedia://localhost/6c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f",
            "http://pwmedia.localhost/x",
            "data:text/html,x",
            "about:blank",
            "javascript:alert(1)",
            // The development server, but not in a development build.
            "http://127.0.0.1:1420/",
        ] {
            assert!(!own(url, None), "{url}");
        }
    }

    #[test]
    fn a_development_build_also_shows_its_server() {
        let dev = Some("http://127.0.0.1:1420");
        assert!(own("http://127.0.0.1:1420/index.html", dev));
        assert!(!own("http://127.0.0.1:1421/", dev));
        assert!(!own("https://127.0.0.1:1420/", dev));
        assert!(!own("https://example.org/", dev));
    }
}
