//! Update check from the desktop product essentials (check only; apply is planned, see the spec).
//!
//! Stable feed: the `latest.json` asset on GitHub Releases
//! (`.../releases/latest/download/latest.json`). Winget and per-machine installs are never
//! replaced in place; the message says which command updates them.

use std::time::Duration;

use serde::{Deserialize, Serialize};

const FEED_URL: &str = "https://github.com/dev-centr/library-toolbox/releases/latest/download/latest.json";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    current_version: String,
    latest_version: Option<String>,
    update_available: bool,
    notes_url: Option<String>,
    install_channel: String,
    message: String,
}

#[derive(Debug, Deserialize)]
struct Feed {
    version: String,
    #[serde(default)]
    notes: Option<String>,
}

fn updates_disabled() -> bool {
    std::env::var("LIBTOOLBOX_UPDATE_POLICY")
        .map(|v| v.eq_ignore_ascii_case("disabled"))
        .unwrap_or(false)
}

fn install_channel() -> &'static str {
    let exe = std::env::current_exe().unwrap_or_default();
    let norm = exe.to_string_lossy().replace('/', "\\").to_ascii_lowercase();
    if norm.contains("\\src-tauri\\target\\") {
        "dev"
    } else if norm.contains("\\winget\\") {
        "winget"
    } else if norm.contains("\\program files\\") || norm.contains("\\program files (x86)\\") {
        "machine"
    } else {
        "direct"
    }
}

fn parse_version(raw: &str) -> Option<(u64, u64, u64)> {
    let trimmed = raw.trim().trim_start_matches('v');
    let mut parts = trimmed.split('.');
    let major = parts.next()?.split(['-', '+']).next()?.parse().ok()?;
    let minor = parts.next()?.split(['-', '+']).next()?.parse().ok()?;
    let patch = parts.next()?.split(['-', '+']).next()?.parse().ok()?;
    Some((major, minor, patch))
}

fn is_newer(latest: &str, current: &str) -> bool {
    match (parse_version(latest), parse_version(current)) {
        (Some(l), Some(c)) => l > c,
        _ => false,
    }
}

fn status(feed: Option<Feed>, error: Option<String>) -> UpdateStatus {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let channel = install_channel().to_string();
    let Some(feed) = feed else {
        return UpdateStatus {
            current_version: current,
            latest_version: None,
            update_available: false,
            notes_url: None,
            install_channel: channel,
            message: error.unwrap_or_else(|| "Updates are disabled by policy.".into()),
        };
    };
    let newer = is_newer(&feed.version, &current);
    let message = if !newer {
        format!("Up to date ({current}).")
    } else {
        match channel.as_str() {
            "winget" | "machine" => format!(
                "Update {} is available. Run winget upgrade DevCentr.LibraryToolbox to install it.",
                feed.version
            ),
            "dev" => format!("Update {} is available. This is a development build, so it will not replace itself.", feed.version),
            _ => format!("Update {} is available.", feed.version),
        }
    };
    UpdateStatus {
        current_version: current,
        latest_version: Some(feed.version),
        update_available: newer,
        notes_url: feed.notes,
        install_channel: channel,
        message,
    }
}

fn check_blocking() -> UpdateStatus {
    if updates_disabled() {
        return status(None, None);
    }
    let fetched = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(30))
        .build()
        .get(FEED_URL)
        .set("Accept", "application/json")
        .set("User-Agent", &format!("library-toolbox-desktop/{}", env!("CARGO_PKG_VERSION")))
        .call()
        .map_err(|e| format!("Could not reach the update feed ({e})."))
        .and_then(|r| r.into_json::<Feed>().map_err(|e| format!("The update feed was not valid ({e}).")));
    match fetched {
        Ok(feed) => status(Some(feed), None),
        Err(e) => status(None, Some(e)),
    }
}

#[tauri::command]
pub async fn update_check() -> Result<UpdateStatus, String> {
    tauri::async_runtime::spawn_blocking(check_blocking)
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare() {
        assert!(is_newer("0.2.0", "0.1.9"));
        assert!(is_newer("v1.0.0", "0.9.9"));
        assert!(!is_newer("0.1.0", "0.1.0"));
        assert!(!is_newer("garbage", "0.1.0"));
    }

    #[test]
    fn no_feed_reports_the_reason() {
        let s = status(None, Some("offline".into()));
        assert!(!s.update_available);
        assert_eq!(s.message, "offline");
    }
}