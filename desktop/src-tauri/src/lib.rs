//! Library Toolbox desktop: a thin client of the engine (long-session-engines).
//!
//! The app never owns the catalog or the saved list. It makes sure the engine runs (starting the
//! `libtoolbox engine run` that ships next to it, detached, when nothing answers) and relays the
//! engine's loopback HTTP API to the webview with the `X-LibToolbox-Client` header.
//! Closing the window stops nothing.

mod engine;
mod update;

use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tauri_plugin_opener::OpenerExt;

pub(crate) const CLIENT: &str = "library-toolbox-desktop";

pub(crate) fn port() -> u16 {
    std::env::var("LIBTOOLBOX_HTTP_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .filter(|p| *p != 0)
        .unwrap_or(17380)
}

pub(crate) fn base() -> String {
    format!("http://127.0.0.1:{}", port())
}

pub(crate) fn agent(read_timeout: Duration) -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_millis(1500))
        .timeout_read(read_timeout)
        .build()
}

fn api_blocking(method: &str, path: &str, body: Option<Value>) -> Result<Value, String> {
    if !path.starts_with("/v1/") {
        return Err("API paths start with /v1/".into());
    }
    let url = format!("{}{}", base(), path);
    let req = agent(Duration::from_secs(60))
        .request(method, &url)
        .set("X-LibToolbox-Client", CLIENT);
    let res = match method {
        "POST" => req
            .set("Content-Type", "application/json")
            .send_string(&body.unwrap_or_else(|| json!({})).to_string()),
        "GET" => req.call(),
        _ => return Err(format!("unsupported method {method}")),
    };
    match res {
        Ok(r) => r.into_json::<Value>().map_err(|e| format!("bad engine response: {e}")),
        Err(ureq::Error::Status(code, r)) => {
            let v: Value = r.into_json().unwrap_or(Value::Null);
            Err(v
                .pointer("/error/message")
                .and_then(|m| m.as_str())
                .map(String::from)
                .unwrap_or_else(|| format!("engine answered HTTP {code}")))
        }
        Err(e) => Err(format!("The Library Toolbox engine is not reachable ({e}).")),
    }
}

/// Relay one v1 API call to the engine.
#[tauri::command]
async fn api(method: String, path: String, body: Option<Value>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || api_blocking(&method, &path, body))
        .await
        .map_err(|e| e.to_string())?
}

fn is_web_url(u: &str) -> bool {
    let l = u.to_ascii_lowercase();
    l.starts_with("http://") || l.starts_with("https://")
}

/// Open a library's http(s) link in the default browser. Anything else is refused.
#[tauri::command]
fn open_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    if !is_web_url(&url) {
        return Err(format!("not a web address: {url}"));
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: String,
    build_id: String,
}

/// Version and build id: the same truth the engine and `--version` report (stamped at release time).
#[tauri::command]
fn app_info() -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        build_id: option_env!("LIBTOOLBOX_BUILD_ID").unwrap_or("dev").to_string(),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            api,
            open_url,
            app_info,
            engine::engine_ensure,
            update::update_check
        ])
        .run(tauri::generate_context!())
        .expect("error while running Library Toolbox");
}