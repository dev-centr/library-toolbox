//! `libtoolbox://` deep links from the PackageHub Library Store (packagehub.dev).
//!
//! Form: libtoolbox://library/<ecosystem>/<id>[?version=<version>]
//! The scheme is registered at runtime on Windows and Linux (no installer change) and through the
//! bundle config on macOS. One instance runs: a second launch hands its URL to the open window.
//! The catalog host comes from settings (LIBTOOLBOX_CATALOG_URL), never from the link.

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

pub const SCHEME: &str = "libtoolbox";
pub const DEFAULT_CATALOG: &str = "https://packagehub.dev/api/catalog/v1";
pub const EVENT: &str = "deep-link";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryLink {
    pub ecosystem: String,
    pub id: String,
    pub version: Option<String>,
}

/// What the window receives: the parsed link, or why the link was refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepLinkEvent {
    pub url: String,
    pub link: Option<LibraryLink>,
    pub error: Option<String>,
}

/// The last link that arrived before the window was ready to listen.
#[derive(Default)]
pub struct Pending(pub Mutex<Option<DeepLinkEvent>>);

/// Catalog ids and ecosystem ids: lowercase letters, digits, ".", "_" and "-", 1 to 80 characters.
pub fn valid_id(s: &str) -> bool {
    let b = s.as_bytes();
    !b.is_empty()
        && b.len() <= 80
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'.' | b'_' | b'-'))
}

fn valid_version(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-' | b'+' | b'_'))
}

/// Parse a `libtoolbox://` URL. Anything but the library form is refused.
pub fn parse(url: &str) -> Result<LibraryLink, String> {
    let url = url.trim();
    let lower = url.to_ascii_lowercase();
    let prefix = format!("{SCHEME}://");
    if !lower.starts_with(&prefix) {
        return Err(format!("not a {SCHEME}:// link"));
    }
    let rest = &url[prefix.len()..];
    let rest = rest.split('#').next().unwrap_or("");
    let (path, query) = match rest.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (rest, None),
    };
    let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
    match parts.as_slice() {
        [host, ecosystem, id] if host.eq_ignore_ascii_case("library") => {
            if !valid_id(ecosystem) {
                return Err(format!("\"{ecosystem}\" is not an ecosystem id"));
            }
            if !valid_id(id) {
                return Err(format!("\"{id}\" is not a library id"));
            }
            let mut version = None;
            for pair in query.unwrap_or("").split('&').filter(|p| !p.is_empty()) {
                let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
                if k == "version" {
                    if !valid_version(v) {
                        return Err(format!("\"{v}\" is not a version"));
                    }
                    version = Some(v.to_string());
                }
            }
            Ok(LibraryLink { ecosystem: ecosystem.to_string(), id: id.to_string(), version })
        }
        _ => Err(format!("Library Toolbox opens {SCHEME}://library/<ecosystem>/<id> links only")),
    }
}

/// Turn the first `libtoolbox://` URL in a batch into an event. Other schemes are ignored.
pub fn event_for(urls: &[String]) -> Option<DeepLinkEvent> {
    let url = urls.iter().find(|u| u.to_ascii_lowercase().starts_with(&format!("{SCHEME}:")))?;
    Some(match parse(url) {
        Ok(link) => DeepLinkEvent { url: url.clone(), link: Some(link), error: None },
        Err(e) => DeepLinkEvent { url: url.clone(), link: None, error: Some(e) },
    })
}

/// Hand URLs from the OS to the window: keep the event for a window that is not listening yet,
/// emit it for one that is, and bring the window forward.
pub fn handle_urls(app: &AppHandle, urls: Vec<String>) {
    let Some(ev) = event_for(&urls) else { return };
    if let Some(p) = app.try_state::<Pending>() {
        if let Ok(mut slot) = p.0.lock() {
            *slot = Some(ev.clone());
        }
    }
    let _ = app.emit(EVENT, ev);
    focus_main(app);
}

pub fn focus_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// The deep link that arrived before the window asked, if any (taken once).
#[tauri::command]
pub fn deep_link_take(pending: tauri::State<'_, Pending>) -> Option<DeepLinkEvent> {
    pending.0.lock().ok().and_then(|mut s| s.take())
}

/// The catalog API base: LIBTOOLBOX_CATALOG_URL (https, or http on loopback for development) or packagehub.dev.
pub fn catalog_base() -> String {
    std::env::var("LIBTOOLBOX_CATALOG_URL")
        .ok()
        .map(|v| v.trim().trim_end_matches('/').to_string())
        .filter(|v| allowed_catalog(v))
        .unwrap_or_else(|| DEFAULT_CATALOG.to_string())
}

pub fn allowed_catalog(v: &str) -> bool {
    let l = v.to_ascii_lowercase();
    l.starts_with("https://") || l.starts_with("http://127.0.0.1") || l.starts_with("http://localhost")
}

fn valid_lang(s: &str) -> bool {
    !s.is_empty() && s.len() <= 32 && s.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
}

fn fetch_library(id: &str) -> Result<Value, String> {
    if !valid_id(id) {
        return Err(format!("\"{id}\" is not a library id"));
    }
    let url = format!("{}/libraries/{}", catalog_base(), id);
    match crate::agent(Duration::from_secs(20)).get(&url).set("Accept", "application/json").call() {
        Ok(r) => r.into_json::<Value>().map_err(|e| format!("PackageHub sent a bad response: {e}")),
        Err(ureq::Error::Status(404, _)) => Err(format!("PackageHub has no library with the id \"{id}\".")),
        Err(ureq::Error::Status(code, _)) => Err(format!("PackageHub answered HTTP {code}.")),
        Err(e) => Err(format!("PackageHub is not reachable ({e}).")),
    }
}

fn fetch_snapshot() -> Result<Value, String> {
    let url = format!("{}/snapshot", catalog_base());
    match crate::agent(Duration::from_secs(25)).get(&url).set("Accept", "application/json").call() {
        Ok(r) => r.into_json::<Value>().map_err(|e| format!("PackageHub sent a bad response: {e}")),
        Err(ureq::Error::Status(code, _)) => Err(format!("PackageHub answered HTTP {code}.")),
        Err(e) => Err(format!("PackageHub is not reachable ({e}).")),
    }
}

fn fetch_readme(id: &str, lang: Option<&str>) -> Result<Value, String> {
    if !valid_id(id) {
        return Err(format!("\"{id}\" is not a library id"));
    }
    let mut url = format!("{}/libraries/{}/readme", catalog_base(), id);
    if let Some(l) = lang.map(str::trim).filter(|s| !s.is_empty()) {
        if !valid_lang(l) {
            return Err(format!("\"{l}\" is not a valid language tag"));
        }
        url.push_str(&format!("?lang={l}"));
    }
    match crate::agent(Duration::from_secs(20)).get(&url).set("Accept", "application/json").call() {
        Ok(r) => r.into_json::<Value>().map_err(|e| format!("PackageHub sent a bad response: {e}")),
        Err(ureq::Error::Status(404, _)) => Err(format!("No README available for \"{id}\".")),
        Err(ureq::Error::Status(code, _)) => Err(format!("PackageHub answered HTTP {code}.")),
        Err(e) => Err(format!("PackageHub is not reachable ({e}).")),
    }
}

/// Read one library from the PackageHub catalog API (the Library Store's data).
#[tauri::command]
pub async fn catalog_library(id: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || fetch_library(&id))
        .await
        .map_err(|e| e.to_string())?
}

/// Read the full PackageHub catalog snapshot (rich cards, ratings, publishers, previews, screenshots).
#[tauri::command]
pub async fn catalog_snapshot() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(fetch_snapshot)
        .await
        .map_err(|e| e.to_string())?
}

/// Read one library's README from the PackageHub catalog API.
#[tauri::command]
pub async fn catalog_readme(id: String, lang: Option<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || fetch_readme(&id, lang.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn link(e: &str, i: &str, v: Option<&str>) -> LibraryLink {
        LibraryLink { ecosystem: e.into(), id: i.into(), version: v.map(String::from) }
    }

    #[test]
    fn parses_library_links() {
        assert_eq!(parse("libtoolbox://library/d/dew"), Ok(link("d", "dew", None)));
        assert_eq!(parse("libtoolbox://library/web/lcars-47/"), Ok(link("web", "lcars-47", None)));
        assert_eq!(parse("LIBTOOLBOX://Library/flutter/shadcn-ui-flutter"), Ok(link("flutter", "shadcn-ui-flutter", None)));
        assert_eq!(parse("libtoolbox://library/d/dew?version=0.1.10"), Ok(link("d", "dew", Some("0.1.10"))));
        assert_eq!(parse("libtoolbox://library/d/dew?x=1&version=0.1.9#top"), Ok(link("d", "dew", Some("0.1.9"))));
        assert_eq!(parse("  libtoolbox://library/qt/kirigami  "), Ok(link("qt", "kirigami", None)));
    }

    #[test]
    fn refuses_everything_else() {
        assert!(parse("https://packagehub.dev/libraries/dew").is_err());
        assert!(parse("packagehub://library/d/dew").is_err());
        assert!(parse("libtoolbox://library/d").is_err());
        assert!(parse("libtoolbox://library/d/dew/extra").is_err());
        assert!(parse("libtoolbox://run/d/dew").is_err());
        assert!(parse("libtoolbox://library/d/Dew").is_err());
        assert!(parse("libtoolbox://library/d/..%2F..%2Fetc").is_err());
        assert!(parse("libtoolbox://library/d/dew;calc.exe").is_err());
        assert!(parse("libtoolbox://library/d/dew?version=1.0%20&&calc").is_err());
        assert!(parse(&format!("libtoolbox://library/d/{}", "a".repeat(81))).is_err());
    }

    #[test]
    fn picks_the_libtoolbox_url_from_a_batch() {
        let urls = vec!["C:\\Program Files\\Library Toolbox\\LibraryToolbox.exe".to_string(), "libtoolbox://library/d/dui".to_string()];
        let ev = event_for(&urls).unwrap();
        assert_eq!(ev.link, Some(link("d", "dui", None)));
        assert_eq!(ev.error, None);
        let bad = event_for(&["libtoolbox://nope".to_string()]).unwrap();
        assert!(bad.link.is_none() && bad.error.is_some());
        assert!(event_for(&["https://example.com".to_string()]).is_none());
    }

    /// Network check against the live catalog: cargo test -- --ignored
    #[test]
    #[ignore]
    fn reads_a_library_from_packagehub() {
        let lib = fetch_library("dew").expect("dew is in the PackageHub catalog");
        assert_eq!(lib["id"], "dew");
        assert_eq!(lib["deepLinks"]["libtoolbox"], "libtoolbox://library/d/dew");
        assert!(fetch_library("no-such-library-here").unwrap_err().contains("no library"));
    }

    #[test]
    fn catalog_host_comes_from_settings_only() {
        assert!(allowed_catalog("https://packagehub.dev/api/catalog/v1"));
        assert!(allowed_catalog("http://127.0.0.1:8788/api/catalog/v1"));
        assert!(!allowed_catalog("http://evil.example/api"));
        assert!(!allowed_catalog("file:///C:/x"));
    }
}
