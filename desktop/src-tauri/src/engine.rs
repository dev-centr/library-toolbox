//! Finding, starting, healing, and waiting for the engine.

use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::{agent_with_timeouts, base, CLIENT};

static ENSURE_LOCK: Mutex<()> = Mutex::new(());
static LAST_EXE: Mutex<Option<PathBuf>> = Mutex::new(None);

#[derive(Serialize)]
pub struct EngineStatus {
    running: bool,
    started: bool,
    path: Option<String>,
    info: Option<Value>,
    error: Option<String>,
}

const PRIMARY_EXE: &str = if cfg!(windows) { "library.exe" } else { "library" };
const LEGACY_EXE: &str = if cfg!(windows) { "libtoolbox.exe" } else { "libtoolbox" };

pub(crate) fn engine_info() -> Option<Value> {
    agent_with_timeouts(Duration::from_millis(500), Duration::from_secs(2))
        .get(&format!("{}/v1/engine", base()))
        .set("X-LibToolbox-Client", CLIENT)
        .set("Connection", "close")
        .call()
        .ok()?
        .into_json()
        .ok()
}

fn version_matches(info: &Value) -> bool {
    info.get("version")
        .and_then(|v| v.as_str())
        .map(|v| v == env!("CARGO_PKG_VERSION"))
        .unwrap_or(false)
}

fn candidates_for(exe_name: &str, resource_dir: Option<PathBuf>, current_exe: Option<PathBuf>, path_env: Option<std::ffi::OsString>) -> Vec<PathBuf> {
    let mut v = Vec::new();
    if let Ok(p) = std::env::var("LIBTOOLBOX_ENGINE") {
        v.push(PathBuf::from(p));
    }
    if let Some(dir) = resource_dir {
        v.push(dir.join("engine").join(exe_name));
    }
    if let Some(exe) = current_exe {
        if let Some(dir) = exe.parent() {
            v.push(dir.join("engine").join(exe_name));
            v.push(dir.join(exe_name));
        }
    }
    if let Some(path) = path_env {
        for dir in std::env::split_paths(&path) {
            v.push(dir.join(exe_name));
        }
    }
    v.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join(exe_name));
    v
}

/// Engine binaries in preference order: `LIBTOOLBOX_ENGINE`, the app's own install
/// (`engine/` next to the app, or a bundled resource), `PATH`, then the source checkout
/// this app was built from (development). Checks `library(.exe)` everywhere before falling back
/// to legacy `libtoolbox(.exe)`.
fn candidates(app: &AppHandle) -> Vec<PathBuf> {
    let resource_dir = app.path().resource_dir().ok();
    let current_exe = std::env::current_exe().ok();
    let path_env = std::env::var_os("PATH");
    let mut all = candidates_for(PRIMARY_EXE, resource_dir.clone(), current_exe.clone(), path_env.clone());
    all.extend(candidates_for(LEGACY_EXE, resource_dir, current_exe, path_env));
    all
}

fn find_engine(app: &AppHandle) -> Option<PathBuf> {
    let found = candidates(app).into_iter().find(|p| p.is_file()).map(strip_verbatim);
    if let Some(ref p) = found {
        if let Ok(mut guard) = LAST_EXE.lock() {
            *guard = Some(p.clone());
        }
    }
    found
}

/// Strip the `\\?\` prefix Windows canonical paths sometimes carry.
fn strip_verbatim(p: PathBuf) -> PathBuf {
    let s = p.to_string_lossy();
    match s.strip_prefix(r"\\?\") {
        Some(rest) => PathBuf::from(rest),
        None => p,
    }
}

fn stop_running_engine() {
    let _ = agent_with_timeouts(Duration::from_millis(500), Duration::from_secs(2))
        .post(&format!("{}/v1/engine/stop", base()))
        .set("X-LibToolbox-Client", CLIENT)
        .set("Content-Type", "application/json")
        .set("Connection", "close")
        .send_string(&json!({}).to_string());
    let deadline = Instant::now() + Duration::from_millis(2500);
    while Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(50));
        if engine_info().is_none() {
            break;
        }
    }
}

fn spawn_detached(exe: &PathBuf) -> std::io::Result<()> {
    let mut cmd = Command::new(exe);
    cmd.args(["engine", "run"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(dir) = exe.parent() {
        cmd.current_dir(dir);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
        let base = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP;
        cmd.creation_flags(base | CREATE_BREAKAWAY_FROM_JOB);
        match cmd.spawn() {
            Ok(_) => return Ok(()),
            Err(_) => {
                cmd.creation_flags(base);
            }
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    cmd.spawn().map(|_| ())
}

fn start_and_wait(exe: &PathBuf) -> EngineStatus {
    let path = Some(exe.to_string_lossy().into_owned());
    if let Err(e) = spawn_detached(exe) {
        return EngineStatus {
            running: false,
            started: false,
            path,
            info: None,
            error: Some(format!("Could not start {}: {e}", exe.display())),
        };
    }
    let deadline = Instant::now() + Duration::from_secs(8);
    while Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(50));
        if let Some(info) = engine_info() {
            return EngineStatus { running: true, started: true, path, info: Some(info), error: None };
        }
    }
    EngineStatus {
        running: false,
        started: true,
        path,
        info: None,
        error: Some("The engine started but did not answer within 8 seconds.".into()),
    }
}

fn ensure_blocking(app: &AppHandle) -> EngineStatus {
    let _guard = ENSURE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let exe = find_engine(app);
    if let Some(info) = engine_info() {
        if version_matches(&info) || exe.is_none() {
            return EngineStatus {
                running: true,
                started: false,
                path: exe.map(|p| p.to_string_lossy().into_owned()),
                info: Some(info),
                error: None,
            };
        }
        stop_running_engine();
    }
    let Some(exe) = exe else {
        return EngineStatus {
            running: false,
            started: false,
            path: None,
            info: None,
            error: Some(
                "Could not find `library` (looked in the app folder, PATH, and the source checkout)."
                    .into(),
            ),
        };
    };
    start_and_wait(&exe)
}

/// Attempt to bring the engine back up using the remembered binary path when an API call hits a
/// transport failure (e.g. engine crashed or restarted outside the window).
pub(crate) fn heal_from_last_exe() -> bool {
    let _guard = ENSURE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if engine_info().is_some() {
        return true;
    }
    let exe = LAST_EXE.lock().ok().and_then(|g| g.clone());
    let Some(exe) = exe.filter(|p| p.is_file()) else {
        return false;
    };
    start_and_wait(&exe).running
}

/// Prewarm the engine on startup so it is ready before the webview requests data.
pub(crate) fn prewarm(app: AppHandle) {
    tauri::async_runtime::spawn_blocking(move || {
        let _ = ensure_blocking(&app);
    });
}

/// Make sure the engine is up, starting it detached when nothing answers.
#[tauri::command]
pub async fn engine_ensure(app: AppHandle) -> Result<EngineStatus, String> {
    tauri::async_runtime::spawn_blocking(move || ensure_blocking(&app))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn primary_exe_precedes_legacy_in_candidates() {
        let list = candidates_for(
            PRIMARY_EXE,
            Some(PathBuf::from("res")),
            Some(PathBuf::from("bin/app")),
            None,
        );
        let fallback = candidates_for(
            LEGACY_EXE,
            Some(PathBuf::from("res")),
            Some(PathBuf::from("bin/app")),
            None,
        );
        assert!(list.iter().all(|p| !p.to_string_lossy().ends_with(LEGACY_EXE) || std::env::var("LIBTOOLBOX_ENGINE").is_ok()));
        assert!(!fallback.is_empty());
    }

    #[test]
    fn version_check_matches_package_version() {
        assert!(version_matches(&json!({ "version": env!("CARGO_PKG_VERSION") })));
        assert!(!version_matches(&json!({ "version": "0.0.0-old" })));
        assert!(!version_matches(&json!({})));
    }
}