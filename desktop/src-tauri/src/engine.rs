//! Finding, starting, and waiting for the engine.

use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::{agent, base, CLIENT};

#[derive(Serialize)]
pub struct EngineStatus {
    running: bool,
    started: bool,
    path: Option<String>,
    info: Option<Value>,
    error: Option<String>,
}

fn engine_info() -> Option<Value> {
    agent(Duration::from_secs(3))
        .get(&format!("{}/v1/engine", base()))
        .set("X-LibToolbox-Client", CLIENT)
        .call()
        .ok()?
        .into_json()
        .ok()
}

const EXE: &str = if cfg!(windows) { "libtoolbox.exe" } else { "libtoolbox" };

/// Engine binaries in preference order: `LIBTOOLBOX_ENGINE`, the app's own install
/// (`engine/` next to the app, or a bundled resource), `PATH`, then the source checkout
/// this app was built from (development).
fn candidates(app: &AppHandle) -> Vec<PathBuf> {
    let mut v = Vec::new();
    if let Ok(p) = std::env::var("LIBTOOLBOX_ENGINE") {
        v.push(PathBuf::from(p));
    }
    if let Ok(dir) = app.path().resource_dir() {
        v.push(dir.join("engine").join(EXE));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            v.push(dir.join("engine").join(EXE));
            v.push(dir.join(EXE));
        }
    }
    if let Some(path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path) {
            v.push(dir.join(EXE));
        }
    }
    v.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join(EXE));
    v
}

fn find_engine(app: &AppHandle) -> Option<PathBuf> {
    candidates(app).into_iter().find(|p| p.is_file()).map(strip_verbatim)
}

/// Strip the `\\?\` prefix Windows canonical paths sometimes carry.
fn strip_verbatim(p: PathBuf) -> PathBuf {
    let s = p.to_string_lossy();
    match s.strip_prefix(r"\\?\") {
        Some(rest) => PathBuf::from(rest),
        None => p,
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

fn ensure_blocking(app: &AppHandle) -> EngineStatus {
    if let Some(info) = engine_info() {
        return EngineStatus { running: true, started: false, path: None, info: Some(info), error: None };
    }
    let Some(exe) = find_engine(app) else {
        return EngineStatus {
            running: false,
            started: false,
            path: None,
            info: None,
            error: Some(
                "Could not find libtoolbox (looked in the app folder, PATH, and the source checkout)."
                    .into(),
            ),
        };
    };
    let path = Some(exe.to_string_lossy().into_owned());
    if let Err(e) = spawn_detached(&exe) {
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
        std::thread::sleep(Duration::from_millis(200));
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

/// Make sure the engine is up, starting it detached when nothing answers.
#[tauri::command]
pub async fn engine_ensure(app: AppHandle) -> Result<EngineStatus, String> {
    tauri::async_runtime::spawn_blocking(move || ensure_blocking(&app))
        .await
        .map_err(|e| e.to_string())
}