//! Library Toolbox desktop: a thin client of the engine (long-session-engines).
//!
//! The app never owns the catalog or the saved list. It makes sure the engine runs (starting the
//! `library engine run` that ships next to it, detached, when nothing answers) and relays the
//! engine's loopback HTTP API to the webview with the `X-LibToolbox-Client` header.
//! Closing the window stops nothing.

mod deeplink;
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

pub(crate) fn agent_with_timeouts(connect_timeout: Duration, read_timeout: Duration) -> ureq::Agent {
    ureq::AgentBuilder::new()
        .max_idle_connections(0)
        .max_idle_connections_per_host(0)
        .timeout_connect(connect_timeout)
        .timeout_read(read_timeout)
        .timeout_write(Duration::from_secs(5))
        .build()
}

pub(crate) fn agent(read_timeout: Duration) -> ureq::Agent {
    agent_with_timeouts(Duration::from_millis(800), read_timeout)
}

fn send_once(method: &str, path: &str, body: &Option<Value>, timeout: Duration) -> Result<ureq::Response, ureq::Error> {
    let url = format!("{}{}", base(), path);
    let req = agent(timeout)
        .request(method, &url)
        .set("X-LibToolbox-Client", CLIENT)
        .set("Connection", "close");
    match method {
        "POST" => req
            .set("Content-Type", "application/json")
            .send_string(&body.clone().unwrap_or_else(|| json!({})).to_string()),
        "GET" => req.call(),
        _ => unreachable!(),
    }
}

fn api_blocking(method: &str, path: &str, body: Option<Value>) -> Result<Value, String> {
    if !path.starts_with("/v1/") {
        return Err("API paths start with /v1/".into());
    }
    if method != "GET" && method != "POST" {
        return Err(format!("unsupported method {method}"));
    }
    let timeout = if path.starts_with("/v1/sync") || path.contains("/demo-views/") {
        Duration::from_secs(60)
    } else {
        Duration::from_secs(15)
    };
    let mut res = send_once(method, path, &body, timeout);
    if let Err(ureq::Error::Transport(_)) = res {
        if method == "GET" && engine::heal_from_last_exe() {
            res = send_once(method, path, &body, timeout);
        }
    }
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
    let mut builder = tauri::Builder::default();
    // The single-instance plugin must come first. With its deep-link feature, a second launch's URL
    // reaches the deep-link plugin's on_open_url below; here we only bring the window forward.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            deeplink::focus_main(app);
        }));
    }
    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .manage(deeplink::Pending::default())
        .setup(|app| {
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                // Windows and Linux: register libtoolbox:// for this user at runtime, so the installer
                // needs no change. macOS registers it from the bundle (plugins.deep-link in tauri.conf.json).
                #[cfg(any(windows, target_os = "linux"))]
                {
                    if let Err(e) = app.deep_link().register_all() {
                        eprintln!("could not register the libtoolbox:// scheme: {e}");
                    }
                }
                let handle = app.handle().clone();
                app.deep_link().on_open_url(move |event| {
                    deeplink::handle_urls(&handle, event.urls().iter().map(|u| u.to_string()).collect());
                });
                if let Ok(Some(urls)) = app.deep_link().get_current() {
                    deeplink::handle_urls(app.handle(), urls.iter().map(|u| u.to_string()).collect());
                }
            }
            app_essentials::tauri_commands::setup_app_essentials(
                app.handle(),
                app_essentials::AppEssentialsConfig {
                    app_id: "library-toolbox".to_string(),
                    app_name: "Library Toolbox".to_string(),
                    version: env!("CARGO_PKG_VERSION").to_string(),
                    build_id: option_env!("LIBTOOLBOX_BUILD_ID").map(str::to_string),
                    commit_sha: option_env!("LIBTOOLBOX_COMMIT_SHA").map(str::to_string),
                    repo_slug: "dev-centr/library-toolbox".to_string(),
                    feed_url: None,
                    toolkit: "Tauri v2 / SolidJS".to_string(),
                    winget_id: Some("DevCentr.LibraryToolbox".to_string()),
                    ms_store_url: None,
                    homebrew_cask: None,
                    logs_dir: None,
                    config_dir: None,
                    data_dir: None,
                    executable_path: None,
                    daemon_status_provider: Some(std::sync::Arc::new(|| {
                        let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port()));
                        if std::net::TcpStream::connect_timeout(&addr, Duration::from_millis(150)).is_ok() {
                            format!("listening on 127.0.0.1:{}", port())
                        } else {
                            "stopped".to_string()
                        }
                    })),
                    extra_fields_provider: None,
                    on_before_apply_update: None,
                    on_request_quit: None,
                    quiet_installer_args: vec![],
                    relaunch_after_install: true,
                    ..Default::default()
                },
            );
            engine::prewarm(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            api,
            open_url,
            app_info,
            deeplink::deep_link_take,
            deeplink::catalog_library,
            deeplink::catalog_snapshot,
            deeplink::catalog_readme,
            engine::engine_ensure,
            update::update_check,
            app_essentials::tauri_commands::app_essentials_get_snapshot,
            app_essentials::tauri_commands::app_essentials_check_for_updates,
            app_essentials::tauri_commands::app_essentials_install_update,
            app_essentials::tauri_commands::app_essentials_set_auto_check,
            app_essentials::tauri_commands::app_essentials_set_verbose_logging,
            app_essentials::tauri_commands::app_essentials_copy_debug_info,
            app_essentials::tauri_commands::app_essentials_export_debug_dump,
            app_essentials::tauri_commands::app_essentials_open_log_file,
            app_essentials::tauri_commands::app_essentials_open_logs_folder,
            app_essentials::tauri_commands::app_essentials_read_log_tail,
            app_essentials::tauri_commands::app_essentials_log_client_event
        ])
        .run(tauri::generate_context!())
        .expect("error while running Library Toolbox");
}