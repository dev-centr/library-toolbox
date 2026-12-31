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
        let _ = w.set_skip_taskbar(false);
        let _ = w.show();
        if w.is_minimized().unwrap_or(false) {
            let _ = w.unminimize();
        }
        let _ = w.set_focus();
        #[cfg(windows)]
        if let Ok(hwnd) = w.hwnd() {
            bring_to_foreground_and_pulse(hwnd.0 as isize, 0x2FC6D1);
        }
    }
}

#[cfg(windows)]
fn bring_to_foreground_and_pulse(hwnd: isize, accent_rgb: u32) {
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::time::{Duration, Instant};

    const SW_SHOW: i32 = 5;
    const SW_RESTORE: i32 = 9;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_SHOWWINDOW: u32 = 0x0040;
    const HWND_TOP: isize = 0;
    const HWND_TOPMOST: isize = -1;
    const HWND_NOTOPMOST: isize = -2;
    const MONITOR_DEFAULTTONULL: u32 = 0;
    const SPI_GETWORKAREA: u32 = 0x0030;
    const SPI_GETCLIENTAREAANIMATION: u32 = 0x1042;
    const DWMWA_EXTENDED_FRAME_BOUNDS: u32 = 9;
    const DWMWA_BORDER_COLOR: u32 = 34;
    const DWMWA_COLOR_DEFAULT: u32 = 0xFFFF_FFFF;
    const WS_EX_LAYERED: u32 = 0x0008_0000;
    const WS_EX_TRANSPARENT: u32 = 0x0000_0020;
    const WS_EX_TOOLWINDOW: u32 = 0x0000_0080;
    const WS_EX_NOACTIVATE: u32 = 0x0800_0000;
    const WS_POPUP: u32 = 0x8000_0000;
    const ULW_ALPHA: u32 = 0x0000_0002;

    static PULSE_GEN: AtomicU64 = AtomicU64::new(0);
    static HALO_REG: AtomicBool = AtomicBool::new(false);

    #[repr(C)] #[derive(Clone, Copy, Default)] struct Rect { left: i32, top: i32, right: i32, bottom: i32 }
    #[repr(C)] struct Point { x: i32, y: i32 }
    #[repr(C)] struct Size { cx: i32, cy: i32 }
    #[repr(C)] struct BlendFn { op: u8, flags: u8, alpha: u8, fmt: u8 }
    #[repr(C)] struct BmiH { s: u32, w: i32, h: i32, p: u16, b: u16, c: u32, i: u32, x: i32, y: i32, u: u32, m: u32 }
    #[repr(C)] struct Bmi { h: BmiH, col: [u32; 1] }
    #[repr(C)] struct Wc { cb: u32, st: u32, wp: Option<unsafe extern "system" fn(isize, u32, usize, isize) -> isize>, ce: i32, we: i32, hi: isize, ic: isize, cu: isize, br: isize, mn: *const u16, cn: *const u16, sm: isize }

    #[link(name = "user32")]
    extern "system" {
        fn AttachThreadInput(a: u32, b: u32, f: i32) -> i32;
        fn BringWindowToTop(h: isize) -> i32;
        fn CreateWindowExW(ex: u32, c: *const u16, t: *const u16, s: u32, x: i32, y: i32, w: i32, h: i32, p: isize, m: isize, i: isize, lp: *mut c_void) -> isize;
        fn DefWindowProcW(h: isize, m: u32, w: usize, l: isize) -> isize;
        fn DestroyWindow(h: isize) -> i32;
        fn GetDpiForWindow(h: isize) -> u32;
        fn GetForegroundWindow() -> isize;
        fn GetWindowRect(h: isize, r: *mut Rect) -> i32;
        fn GetWindowThreadProcessId(h: isize, p: *mut u32) -> u32;
        fn IsIconic(h: isize) -> i32;
        fn IsWindow(h: isize) -> i32;
        fn IsWindowVisible(h: isize) -> i32;
        fn IsZoomed(h: isize) -> i32;
        fn MonitorFromWindow(h: isize, f: u32) -> isize;
        fn RegisterClassExW(wc: *const Wc) -> u16;
        fn SetActiveWindow(h: isize) -> isize;
        fn SetForegroundWindow(h: isize) -> i32;
        fn SetWindowPos(h: isize, a: isize, x: i32, y: i32, cx: i32, cy: i32, f: u32) -> i32;
        fn ShowWindow(h: isize, c: i32) -> i32;
        fn SystemParametersInfoW(a: u32, p: u32, pv: *mut c_void, ini: u32) -> i32;
        fn UpdateLayeredWindow(h: isize, hd: isize, pd: *const Point, ps: *const Size, hs: isize, pss: *const Point, cr: u32, pb: *const BlendFn, fl: u32) -> i32;
    }
    #[link(name = "kernel32")] extern "system" { fn GetCurrentThreadId() -> u32; fn GetModuleHandleW(n: *const u16) -> isize; }
    #[link(name = "gdi32")] extern "system" { fn CreateCompatibleDC(h: isize) -> isize; fn CreateDIBSection(h: isize, b: *const Bmi, u: u32, p: *mut *mut c_void, s: isize, o: u32) -> isize; fn DeleteDC(h: isize) -> i32; fn DeleteObject(o: isize) -> i32; fn SelectObject(h: isize, o: isize) -> isize; }
    #[link(name = "dwmapi")] extern "system" { fn DwmGetWindowAttribute(h: isize, a: u32, pv: *mut c_void, cb: u32) -> i32; fn DwmSetWindowAttribute(h: isize, a: u32, pv: *const c_void, cb: u32) -> i32; }

    fn lerp(a: u32, b: u32, t: f32) -> u32 {
        let u = t.clamp(0.0, 1.0); let v = 1.0 - u;
        let r = (((a >> 16) & 0xFF) as f32 * v + ((b >> 16) & 0xFF) as f32 * u + 0.5) as u32;
        let g = (((a >> 8) & 0xFF) as f32 * v + ((b >> 8) & 0xFF) as f32 * u + 0.5) as u32;
        let bl = ((a & 0xFF) as f32 * v + (b & 0xFF) as f32 * u + 0.5) as u32;
        (r << 16) | (g << 8) | bl
    }
    fn bgr(rgb: u32) -> u32 { ((rgb >> 16) & 0xFF) | (rgb & 0x00FF00) | ((rgb & 0xFF) << 16) }
    fn env(t: f32) -> f32 {
        if !(t > 0.0) || !(t < 1.0) { 0.0 }
        else { ((std::f32::consts::PI * t).sin() * (0.85 - 0.15 * (2.0 * std::f32::consts::PI * t).cos())).clamp(0.0, 1.0) }
    }
    fn vrect(h: isize) -> Rect {
        let mut r = Rect::default();
        if unsafe { DwmGetWindowAttribute(h, DWMWA_EXTENDED_FRAME_BOUNDS, &mut r as *mut _ as *mut c_void, 16) } != 0 {
            unsafe { GetWindowRect(h, &mut r); }
        }
        r
    }

    if hwnd == 0 || unsafe { IsWindow(hwnd) == 0 } { return; }
    unsafe {
        if IsIconic(hwnd) != 0 { ShowWindow(hwnd, SW_RESTORE); }
        else if IsWindowVisible(hwnd) == 0 { ShowWindow(hwnd, SW_SHOW); }
        if MonitorFromWindow(hwnd, MONITOR_DEFAULTTONULL) == 0 {
            let mut wa = Rect::default();
            if SystemParametersInfoW(SPI_GETWORKAREA, 0, &mut wa as *mut _ as *mut c_void, 0) != 0 {
                SetWindowPos(hwnd, 0, wa.left + 40, wa.top + 40, 0, 0, SWP_NOSIZE | SWP_NOZORDER);
            }
        }
        BringWindowToTop(hwnd); SetForegroundWindow(hwnd);
        if GetForegroundWindow() != hwnd {
            let fg = GetForegroundWindow();
            let fg_tid = if fg != 0 { GetWindowThreadProcessId(fg, core::ptr::null_mut()) } else { 0 };
            let my_tid = GetCurrentThreadId();
            let attached = fg_tid != 0 && fg_tid != my_tid && AttachThreadInput(my_tid, fg_tid, 1) != 0;
            SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
            SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
            BringWindowToTop(hwnd); SetForegroundWindow(hwnd); SetActiveWindow(hwnd);
            if attached { AttachThreadInput(my_tid, fg_tid, 0); }
        }
    }
    let gen = PULSE_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    let mut anim: i32 = 1;
    unsafe { SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, &mut anim as *mut _ as *mut c_void, 0); }
    let reduced = anim == 0;
    let eff_ms = if reduced { 380u32 } else { 750u32 };
    let bright = lerp(accent_rgb, 0xFFFFFF, 0.25);

    std::thread::spawn(move || unsafe {
        if IsWindow(hwnd) == 0 || IsWindowVisible(hwnd) == 0 { return; }
        let maxd = IsZoomed(hwnd) != 0;
        let vis = vrect(hwnd);
        let dscale = GetDpiForWindow(hwnd).max(96) as f32 / 96.0;
        let pad = (14.0 * dscale + 0.5).max(8.0) as i32;
        let cr = if maxd { 0.0 } else { (8.0 * dscale).max(4.0) };
        let (wx, wy) = if maxd { (vis.left, vis.top) } else { (vis.left - pad, vis.top - pad) };
        let (ww, wh) = if maxd { ((vis.right - vis.left).max(1), (vis.bottom - vis.top).max(1)) } else { ((vis.right - vis.left + pad * 2).max(1), (vis.bottom - vis.top + pad * 2).max(1)) };
        let cls: Vec<u16> = "LibToolboxPulseHaloWnd\0".encode_utf16().collect();
        if !HALO_REG.swap(true, Ordering::SeqCst) {
            let wc = Wc { cb: std::mem::size_of::<Wc>() as u32, st: 0, wp: Some(DefWindowProcW), ce: 0, we: 0, hi: GetModuleHandleW(core::ptr::null()), ic: 0, cu: 0, br: 0, mn: core::ptr::null(), cn: cls.as_ptr(), sm: 0 };
            RegisterClassExW(&wc);
        }
        let empty = [0u16];
        let halo = CreateWindowExW(WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, cls.as_ptr(), empty.as_ptr(), WS_POPUP, wx, wy, ww, wh, 0, 0, GetModuleHandleW(core::ptr::null()), core::ptr::null_mut());
        let (dc, dib, old, bits) = if halo != 0 {
            let dc = CreateCompatibleDC(0);
            let bmi = Bmi { h: BmiH { s: 40, w: ww, h: -wh, p: 1, b: 32, c: 0, i: 0, x: 0, y: 0, u: 0, m: 0 }, col: [0] };
            let mut p: *mut c_void = core::ptr::null_mut();
            let dib = CreateDIBSection(dc, &bmi, 0, &mut p, 0, 0);
            let old = if dib != 0 { SelectObject(dc, dib) } else { 0 };
            SetWindowPos(halo, HWND_TOP, wx, wy, ww, wh, SWP_NOACTIVATE | SWP_SHOWWINDOW);
            (dc, dib, old, p as *mut u32)
        } else { (0, 0, 0, core::ptr::null_mut()) };
        let start = Instant::now();
        while PULSE_GEN.load(Ordering::SeqCst) == gen {
            if IsWindow(hwnd) == 0 || IsWindowVisible(hwnd) == 0 { break; }
            let prog = start.elapsed().as_secs_f32() * 1000.0 / eff_ms as f32;
            if prog >= 1.0 { break; }
            let inten = if reduced { 0.72 } else { env(prog) };
            let bval = bgr(lerp(accent_rgb, bright, inten));
            DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, &bval as *const _ as *const c_void, 4);
            if halo != 0 && !bits.is_null() {
                let cur = vrect(hwnd); let cm = IsZoomed(hwnd) != 0;
                let (cx, cy) = (ww as f32 * 0.5, wh as f32 * 0.5);
                let (hw, hh) = if cm { (cx, cy) } else { ((cx - pad as f32).max(1.0), (cy - pad as f32).max(1.0)) };
                let rim = (pad as f32 * 0.14).max(1.25); let fall = (pad as f32).max(4.0);
                let (gr, gg, gb) = (((bright >> 16) & 0xFF) as f32 / 255.0, ((bright >> 8) & 0xFF) as f32 / 255.0, (bright & 0xFF) as f32 / 255.0);
                for y in 0..wh {
                    let row = bits.add((y as usize) * (ww as usize)); let py = y as f32 + 0.5;
                    for x in 0..ww {
                        let dx = (x as f32 + 0.5 - cx).abs() - (hw - cr); let dy = (py - cy).abs() - (hh - cr);
                        let sd = (dx.max(0.0).powi(2) + dy.max(0.0).powi(2)).sqrt() + dx.max(dy).min(0.0) - cr;
                        let a = if !cm {
                            if sd >= -rim && sd <= fall {
                                if sd < 0.0 { let e = 1.0 - (-sd / rim); 0.72 * e * e }
                                else if sd <= rim { 0.88 }
                                else { let u = (1.0 - (sd - rim) / (fall - rim)).clamp(0.0, 1.0); 0.68 * u * u * u }
                            } else { 0.0 }
                        } else if sd <= 0.0 && sd >= -fall {
                            let d = -sd; if d <= rim * 1.4 { 0.88 } else { let u = (1.0 - (d - rim * 1.4) / (fall - rim * 1.4)).clamp(0.0, 1.0); 0.62 * u * u * u }
                        } else { 0.0 };
                        let ab = ((a * inten).clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
                        *row.add(x as usize) = if ab == 0 { 0 } else { ((ab as u32) << 24) | (((gr * ab as f32 + 0.5) as u32) << 16) | (((gg * ab as f32 + 0.5) as u32) << 8) | ((gb * ab as f32 + 0.5) as u32) };
                    }
                }
                let bf = BlendFn { op: 0, flags: 0, alpha: 255, fmt: 1 };
                UpdateLayeredWindow(halo, 0, &Point { x: if cm { cur.left } else { cur.left - pad }, y: if cm { cur.top } else { cur.top - pad } }, &Size { cx: ww, cy: wh }, dc, &Point { x: 0, y: 0 }, 0, &bf, ULW_ALPHA);
                SetWindowPos(halo, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
            }
            std::thread::sleep(Duration::from_millis(16));
        }
        if PULSE_GEN.load(Ordering::SeqCst) == gen {
            let def = DWMWA_COLOR_DEFAULT;
            DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, &def as *const _ as *const c_void, 4);
        }
        if halo != 0 { DestroyWindow(halo); }
        if dib != 0 { SelectObject(dc, old); DeleteObject(dib); }
        if dc != 0 { DeleteDC(dc); }
    });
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
