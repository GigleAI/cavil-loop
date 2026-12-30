// The desktop app (Tauri, GitHub#151). Everything the app decides lives in
// the window's TypeScript (src/app) and in the back end (crates/core); this
// file only wires them together:
//   - one IPC command, `backend`, that hands a command to crates/core/src/api.rs
//   - the window: links never navigate it, GitHub links open in the browser
//   - the platform: keychain on macOS, Credential Manager on Windows (GitHub#577), where the profile lives, test mode
//   - the desktop side (desktop.rs, mac.rs, win.rs): notifications, Dock badge / taskbar number, launch at
//     login, closing the window hides it (Windows: into the notification area), the sync beat (GitHub#169)
//   - page zoom (GitHub#155): the 缩放 menu's ⌘= / ⌘- / ⌘0 (macOS); elsewhere the window takes Ctrl+= / Ctrl+- / Ctrl+0
//     itself and asks the back end's `zoom` command (GitHub#834), whose new level is set on the window here; level
//     kept by crates/core/src/zoom.rs
//   - the window's size and place kept across restarts (GitHub#333, window.rs; rules: crates/core/src/window_state.rs)
//   - updating itself (GitHub#184, updater.rs): Tauri's updater plugin; when and which release: crates/core/src/update.rs
//
//   - iOS (GitHub#778): the same app as a library (`run`, the mobile entry point); the desktop-only parts
//     (one instance, updating itself, the folder picker, launch at login, the window's size and place, the
//     menu, the title bar) are compiled for the desktop only (`cfg(desktop)`, set by tauri-build); on the
//     phone the keychain is the system's own API (crates/core/src/ioskeychain.rs), notifications and the
//     badge go through the same UserNotifications code as macOS (apple.rs), links open through the
//     opener plugin
//
// The GitHub credential exists only in crates/core. Nothing here returns it.

mod desktop;
// the app icon's number on a phone (GitHub#778); compiled everywhere so its tests run on any system
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
mod icon_badge;
#[cfg(desktop)]
mod updater;
#[cfg(desktop)]
mod window;
#[cfg(any(target_os = "macos", target_os = "ios"))]
mod apple;
// GitHub#779: the rule each background wake-up of a phone follows; compiled everywhere so its tests run on any system
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
mod bg_refresh;
#[cfg(windows)]
mod win;

use async_trait::async_trait;
use cavil_core::api::dispatch;
use cavil_core::engine::is_allowed_external;
use cavil_core::i18n::tr;
#[cfg(target_os = "ios")]
use cavil_core::ioskeychain::IosKeychainStore;
use cavil_core::platform::{select, FileStore, MacKeychainStore, MemoryStore, Opener, StoreKind, SystemClock};
#[cfg(windows)]
use cavil_core::wincred::WinCredStore;
use cavil_core::store::Store;
use cavil_core::theme::Theme;
use cavil_core::{Deps, Engine};
use serde_json::Value;
use std::collections::HashMap;
use std::io::Write;
use std::path::PathBuf;
use std::sync::Arc;
use desktop::{Desktop, TestHooks};
use serde_json::json;
use tauri::webview::NewWindowResponse;
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent};

struct AppState {
    engine: Arc<Engine>,
}

/// Opens web links in the system browser; in test mode appends them to a file instead.
struct SystemOpener {
    record: Option<PathBuf>,
    /// iOS: the opener plugin is reached through the app
    #[cfg(mobile)]
    app: tauri::AppHandle,
}

/// Test mode only: lines appended to the record of opened addresses, all in one write (a reader never
/// sees a source line without the address that goes with it).
fn record_line(record: &PathBuf, line: &str) -> Result<(), String> {
    let mut file = std::fs::OpenOptions::new().create(true).append(true).open(record).map_err(|e| e.to_string())?;
    file.write_all(format!("{line}\n").as_bytes()).map_err(|e| e.to_string())
}

/// GitHub#590, test mode only: which of the shell's two fallbacks handed an address on
/// (`shell-new-window <url>` / `shell-navigation <url>`), next to the address itself — so a test can
/// tell a link the page handed to the window from one that reached the browser through the shell.
fn record_shell(record: &Option<PathBuf>, how: &str, url: &str) {
    if let Some(f) = record {
        if let Err(err) = record_line(f, &format!("shell-{how} {url}")) {
            eprintln!("cavil: recording {how} failed: {err}");
        }
    }
}

#[async_trait]
impl Opener for SystemOpener {
    async fn open(&self, url: &str) -> Result<(), String> {
        if let Some(f) = &self.record {
            return record_line(f, url);
        }
        // GitHub#730, Windows: the shell's own "open" (the default browser), which also says when it fails
        #[cfg(windows)]
        {
            let url = url.to_string();
            return tokio::task::spawn_blocking(move || win::open_url(&url))
                .await
                .map_err(|e| tr("打不开浏览器：{e}", &[("e", &e.to_string())]))?;
        }
        // GitHub#778, iOS: an app cannot start a program there; the opener plugin shows the page in the
        // system's in-app browser (Safari's own view, over the app)
        #[cfg(mobile)]
        {
            use tauri_plugin_opener::OpenerExt;
            return self.app.opener().open_url(url, Some("inAppBrowser")).map_err(|e| tr("打不开浏览器：{e}", &[("e", &e.to_string())]));
        }
        #[cfg(not(any(windows, mobile)))]
        {
            let program = if cfg!(target_os = "macos") { "/usr/bin/open" } else { "xdg-open" };
            std::process::Command::new(program).arg(url).spawn().map(|_| ()).map_err(|e| tr("打不开浏览器：{e}", &[("e", &e.to_string())]))
        }
    }

    /// GitHub#590: in test mode a clicked frame link also says which frame (`frame-link <url>` /
    /// `preview-link <url>`), on the line before the address and in the same write — only the window,
    /// after checking the message came from that frame, can produce it.
    async fn open_link(&self, url: &str, via: &str) -> Result<(), String> {
        if let Some(f) = &self.record {
            return record_line(f, &format!("{via}-link {url}\n{url}"));
        }
        self.open(url).await
    }
}

/// GitHub#516: the theme a `setTheme` call named (already checked by the back end)
fn args_theme(args: &Value) -> Option<Theme> {
    args.get("theme").and_then(Value::as_str).and_then(Theme::parse)
}

/// The window's only way into the back end.
#[tauri::command]
async fn backend(app: tauri::AppHandle, state: tauri::State<'_, AppState>, cmd: String, args: Option<Value>) -> Result<Value, String> {
    // GitHub#516: read before the call takes the arguments; used only once the back end accepted them
    let theme = if cmd == "setTheme" { args.as_ref().and_then(args_theme) } else { None };
    // GitHub#834: a zoom step asked by the window (its Ctrl+= / Ctrl+- / Ctrl+0); reading the level ("get") changes nothing
    let zoom_step = cmd == "zoom" && args.as_ref().and_then(|a| a.get("step")).and_then(Value::as_str).is_some_and(|s| s != "get");
    let out = dispatch(&state.engine, &cmd, args.unwrap_or(Value::Null)).await?;
    // the level the back end stepped to and kept, on the window — the same as the menu's step (`zoom`)
    if zoom_step {
        if let Some(percent) = out.get("percent").and_then(Value::as_u64).and_then(|p| u32::try_from(p).ok()) {
            set_window_zoom(&app, percent);
        }
    }
    // GitHub#471: the menu is the back end's words too — built again in the language just set
    #[cfg(target_os = "macos")]
    if cmd == "setLanguage" {
        let _ = app_menu(&app).and_then(|m| app.set_menu(m)).map(|_| ());
    }
    // GitHub#516: the native window (title bar, menus, native controls) takes the window's light / dark;
    // "system" hands it back to the system. The back end has already refused any other word.
    if let Some(t) = theme {
        app.set_theme(match t {
            Theme::System => None,
            Theme::Light => Some(tauri::Theme::Light),
            Theme::Dark => Some(tauri::Theme::Dark),
        });
    }
    Ok(out)
}

/// GitHub#778: the simulator check's flow was asked for (`--smoke-test=signin:<owner/repo>`) in this run.
/// Test mode only: the flow signs in, and only a loopback fake GitHub may be signed in to by a check.
struct SmokeFlow {
    source: Option<String>,
}

/// The window is up. Under `--smoke-test` (the packaged-app check): it mounted and
/// reached the back end through IPC — report and quit; returns true so the window
/// does not start syncing meanwhile. Under `--smoke-test=signin:<owner/repo>` (GitHub#778, the
/// simulator check): `{ flow: "signin", source }` — the window starts as usual, goes through
/// src/app/smoke.ts and reports with `smoke_done`.
#[tauri::command]
fn mounted(app: tauri::AppHandle, flow: tauri::State<'_, SmokeFlow>, detail: String) -> Value {
    if !smoke() {
        return json!(false);
    }
    smoke_note(&format!("mounted: {detail}"));
    let ok = detail.starts_with("mounted");
    let target = format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH);
    // the flow was checked at start (run: test mode, both addresses loopback) — otherwise the app is not up
    if let (true, Some(source)) = (ok, &flow.source) {
        return json!({ "flow": "signin", "source": source });
    }
    smoke_result(&app, ok, &format!("{target} tauri {} {detail}", tauri::VERSION));
    json!(true)
}

/// GitHub#778: the end of the simulator check's flow (src/app/smoke.ts): report and quit. Nothing
/// happens outside that flow.
#[tauri::command]
fn smoke_done(app: tauri::AppHandle, flow: tauri::State<'_, SmokeFlow>, ok: bool, detail: String) {
    if flow.source.is_none() || !smoke() {
        return;
    }
    let target = format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH);
    smoke_result(&app, ok, &format!("{target} tauri {} signin-flow {detail}", tauri::VERSION));
}

/// GitHub#778, iOS: an app's standard output does not reach `simctl launch --console-pty` reliably, so
/// the checks' lines also go to `cavil-smoke.log` in the app's own temporary folder, which the simulator
/// check reads from the app's data container (test/device/first-use.test.ts). Elsewhere: nothing.
fn smoke_note(line: &str) {
    #[cfg(mobile)]
    {
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(std::env::temp_dir().join("cavil-smoke.log")) {
            let _ = f.write_all(format!("{line}\n").as_bytes());
        }
    }
    #[cfg(not(mobile))]
    let _ = line;
}

fn smoke_result(app: &tauri::AppHandle, ok: bool, detail: &str) {
    let line = if ok { format!("CAVIL_SMOKE_OK {detail}") } else { format!("CAVIL_SMOKE_FAIL {detail}") };
    println!("{line}");
    smoke_note(&line);
    if let Some(out) = smoke_out() {
        let _ = std::fs::write(out, format!("{line}\n"));
    }
    app.exit(if ok { 0 } else { 1 });
}

fn smoke() -> bool {
    std::env::args().any(|a| a == "--smoke-test" || a.starts_with("--smoke-test="))
}

/// GitHub#778: `--smoke-test=signin:<owner/repo>` names the source the simulator check's flow adds
fn smoke_source() -> Option<String> {
    std::env::args().find_map(|a| a.strip_prefix("--smoke-test=signin:").map(str::to_string))
}

/// Started at login (launch at login passes it): no window until the user asks for one.
fn hidden_start() -> bool {
    std::env::args().any(|a| a == "--hidden")
}

/// The packaged-app check (scripts/mac-open-check.sh): send one real notification through the
/// same code as a reminder, report what the system answered, quit. Never fails the check by itself.
fn notify_check() -> bool {
    std::env::args().any(|a| a == "--notify-check")
}

fn smoke_out() -> Option<String> {
    std::env::args().find_map(|a| a.strip_prefix("--smoke-out=").map(str::to_string))
}

/// Pages the window itself may show: the app's own files only.
fn is_app_url(url: &url::Url) -> bool {
    matches!(url.scheme(), "tauri" | "about" | "data")
        || (matches!(url.scheme(), "http" | "https") && url.host_str() == Some("tauri.localhost"))
        || (cfg!(debug_assertions) && url.scheme() == "http" && url.host_str() == Some("localhost"))
}

// The menu is the macOS app's; it is built on every desktop system so that the other ones compile it
// too. A phone has no menu bar (GitHub#778).
#[cfg(desktop)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const ZOOM_ITEMS: [(&str, fn() -> String, &str); 3] = [
    ("zoom-in", || tr("放大", &[]), "CmdOrCtrl+="),
    ("zoom-out", || tr("缩小", &[]), "CmdOrCtrl+-"),
    ("zoom-reset", || tr("实际大小", &[]), "CmdOrCtrl+0"),
];

/// The id of the menu's own "close" item (GitHub#397).
#[cfg(desktop)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const CLOSE_TAB_ID: &str = "close-tab";

/// The standard macOS menu plus 缩放 (zoom in / out / actual size).
///
/// GitHub#397: the same items as Tauri's default menu (`Menu::default`), except that ⌘W is not the
/// system's "Close Window" any more: it is the app's own item, which closes the detail tab in front
/// and — with no tab in front — closes the window as before (`desktop::close_key`).
#[cfg(desktop)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn app_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
    let pkg = app.package_info();
    let config = app.config();
    let about = AboutMetadata {
        name: Some(pkg.name.clone()),
        version: Some(pkg.version.to_string()),
        copyright: config.bundle.copyright.clone(),
        authors: config.bundle.publisher.clone().map(|p| vec![p]),
        ..Default::default()
    };
    let close = MenuItem::with_id(app, CLOSE_TAB_ID, tr("关闭标签页", &[]), true, Some("CmdOrCtrl+W"))?;
    let menu = Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                pkg.name.clone(),
                true,
                &[
                    &PredefinedMenuItem::about(app, None, Some(about))?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::services(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::hide(app, None)?,
                    &PredefinedMenuItem::hide_others(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::quit(app, None)?,
                ],
            )?,
            &Submenu::with_items(app, "File", true, &[&close])?,
            &Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    &PredefinedMenuItem::undo(app, None)?,
                    &PredefinedMenuItem::redo(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::cut(app, None)?,
                    &PredefinedMenuItem::copy(app, None)?,
                    &PredefinedMenuItem::paste(app, None)?,
                    &PredefinedMenuItem::select_all(app, None)?,
                ],
            )?,
            &Submenu::with_items(app, "View", true, &[&PredefinedMenuItem::fullscreen(app, None)?])?,
            &Submenu::with_id_and_items(
                app,
                tauri::menu::WINDOW_SUBMENU_ID,
                "Window",
                true,
                &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::maximize(app, None)?],
            )?,
            &Submenu::with_id_and_items(app, tauri::menu::HELP_SUBMENU_ID, "Help", true, &[])?,
        ],
    )?;
    let items = ZOOM_ITEMS
        .iter()
        .map(|(id, text, key)| MenuItem::with_id(app, *id, text(), true, Some(*key)))
        .collect::<tauri::Result<Vec<_>>>()?;
    let refs: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = items.iter().map(|i| i as &dyn tauri::menu::IsMenuItem<tauri::Wry>).collect();
    menu.append(&Submenu::with_items(app, tr("缩放", &[]), true, &refs)?)?;
    Ok(menu)
}

/// One of the menu's own items was chosen (by the mouse or by its key).
#[cfg(desktop)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn menu_event(app: &tauri::AppHandle, id: &str) {
    let step = match id {
        "zoom-in" => cavil_core::zoom::Step::In,
        "zoom-out" => cavil_core::zoom::Step::Out,
        "zoom-reset" => cavil_core::zoom::Step::Reset,
        CLOSE_TAB_ID => return desktop::close_key(app),
        _ => return,
    };
    zoom(app, Some(step));
}

/// Step the zoom (or just apply the kept level: `None`) and set it on the window.
fn zoom(app: &tauri::AppHandle, step: Option<cavil_core::zoom::Step>) {
    let Some(state) = app.try_state::<AppState>() else { return };
    let store = state.engine.store();
    let percent = match step {
        Some(st) => {
            let (percent, kept) = cavil_core::zoom::apply(store, st);
            if let Err(e) = kept {
                eprintln!("cavil: keeping the zoom level failed: {e}");
            }
            percent
        }
        None => cavil_core::zoom::saved(store),
    };
    set_window_zoom(app, percent);
}

/// Set a level on the window: the one place that does it, for the menu, the start and the window's own keys (GitHub#834).
fn set_window_zoom(app: &tauri::AppHandle, percent: u32) {
    if let Some(w) = app.get_webview_window("main") {
        if let Err(e) = w.set_zoom(f64::from(percent) / 100.0) {
            eprintln!("cavil: zoom failed: {e}");
        }
    }
    // test mode: what the window was set to (the real-app tests read it next to the page's own size)
    if let Some(desk) = app.try_state::<Desktop>() {
        desk.record(json!({ "op": "zoom", "percent": percent }));
    }
}

/// What the main window's links go by: the addresses that may leave the app, and test mode's record of them.
struct LinkRules {
    endpoints: cavil_core::http::Endpoints,
    record: Option<PathBuf>,
}

/// The main window's page and the rules it lives by, on every system — the one place they are set: at start, and on iOS
/// again each time the window has to be opened anew (GitHub#954, `reopen_main`).
fn main_window(app: &tauri::AppHandle) -> WebviewWindowBuilder<'_, tauri::Wry, tauri::AppHandle> {
    let rules = app.state::<LinkRules>();
    let open_ep = rules.endpoints.clone();
    let nav_record = rules.record.clone();
    let new_window_record = rules.record.clone();
    let engine = app.state::<AppState>().engine.clone();
    let open_engine = engine.clone();
    WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        // The window does the syncing; hidden (closed, or started at login) it must keep
        // running. By default macOS's WebKit suspends a page that is not on screen — at once
        // when it was never shown, after about 5 minutes otherwise (GitHub#169, found on the
        // CI Macs). WebKit honours this from macOS 14 on, which is why the app requires
        // macOS 14 (maintainer's choice on PR #173): on 11–13 nothing keeps a hidden page running.
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        // The board drags cards with the page's own HTML5 drag and drop (BoardView.tsx).
        // Tauri's native drag-drop handler (on by default, it turns dropped files into
        // window events) answers "handled" for every drag; on macOS that keeps WebKit from
        // ever giving the page dragover / drop, so cards lifted but never landed
        // (GitHub#295; tauri-runtime-wry 2.12 / wry 0.57, wkwebview/drag_drop.rs). Nothing
        // in the app uses dropped files, so it is off on every platform (Windows needs the
        // same for HTML5 drag and drop; Linux never blocked it). A dropped file still
        // cannot navigate the window: on_navigation below refuses non-app URLs.
        .disable_drag_drop_handler()
        // Links never navigate the app window; when something asks it to (a dropped link), only a
        // GitHub address goes on to the system browser.
        .on_navigation(move |url| {
            if is_app_url(url) {
                return true;
            }
            if is_allowed_external(url.as_str(), &open_ep) {
                record_shell(&nav_record, "navigation", url.as_str());
                let e = open_engine.clone();
                let u = url.to_string();
                tauri::async_runtime::spawn(async move {
                    if let Err(err) = e.open_external(&u).await {
                        eprintln!("cavil: opening {u} in the browser failed: {err}");
                    }
                });
            }
            false
        })
        // `<a target="_blank">` (the detail view's GitHub HTML): never a new window; any web address
        // (http / https, whatever the site — GitHub#539) goes to the system browser, the back end's
        // `open_external` refuses every other kind
        .on_new_window(move |url, _features| {
            record_shell(&new_window_record, "new-window", url.as_str());
            let e = engine.clone();
            let u = url.to_string();
            tauri::async_runtime::spawn(async move {
                if let Err(err) = e.open_external(&u).await {
                    eprintln!("cavil: opening {u} in the browser failed: {err}");
                }
            });
            NewWindowResponse::Deny
        })
}

/// GitHub#954, iOS: open the main window again if it is gone. To save memory iOS takes a background app's scene away, and
/// the window with it; the app lives on (`RunEvent::ExitRequested` below). It gets a window again when the system gives it
/// a scene, or before a background run (the window does the reading; with no scene yet, the next one adopts it). A window
/// that is there is left alone. On the main thread.
#[cfg(target_os = "ios")]
fn reopen_main(app: &tauri::AppHandle) {
    if app.get_webview_window("main").is_some() {
        return;
    }
    if let Err(e) = main_window(app).build() {
        eprintln!("cavil: the window could not be opened again: {e}");
        return;
    }
    // the kept zoom level, as at start
    zoom(app, None);
}

/// The app: the desktop program's `main` calls it, iOS starts it through the mobile entry point.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let env: HashMap<String, String> = std::env::vars().collect();
    let os = if cfg!(target_os = "macos") { "macos" } else { std::env::consts::OS };
    let selection = match select(os, &env) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(2);
        }
    };
    let smoke = smoke();
    // GitHub#778: the sign-in check signs in and reads by itself — against a loopback fake GitHub only, checked
    // before any profile is opened
    if smoke && smoke_source().is_some() {
        if let Err(e) = cavil_core::platform::smoke_signin_allowed(&selection) {
            let line = format!("CAVIL_SMOKE_FAIL {e}");
            eprintln!("{line}");
            smoke_note(&line);
            if let Some(out) = smoke_out() {
                let _ = std::fs::write(out, format!("{line}\n"));
            }
            std::process::exit(2);
        }
    }
    let notify_check = notify_check();
    let hidden = hidden_start();
    // the smoke test's / notification check's throw-away profile: removed again when the app exits
    // (GitHub#541: left behind, CI's temp-dir check failed the next step)
    // GitHub#778: not for the sign-in check — the profile's trust list is what lets the next start use the
    // credential kept in the keychain, so that check runs on the app's real profile (on iOS a fresh
    // install's; elsewhere test mode points it into a temporary folder)
    let throwaway = ((smoke && smoke_source().is_none()) || notify_check).then(|| std::env::temp_dir().join(format!("cavil-smoke-{}", std::process::id())));
    let throwaway_at_exit = throwaway.clone();
    let hooks = TestHooks::from_env(selection.test_mode, &env);
    // test mode: files the daemon section asked the system to open (GitHub#314)
    let daemon_opened = if selection.test_mode { env.get("CAVIL_CLIENT_TEST_DAEMON_OPENED_FILE").map(PathBuf::from) } else { None };

    let flow = SmokeFlow { source: smoke_source() };
    if smoke {
        smoke_note(&format!("start: flow={:?} test_mode={}", flow.source, selection.test_mode));
    }
    // the sign-in check (GitHub#778) waits for a person's steps against the fake: longer than the start-up check
    let smoke_ms = if flow.source.is_some() { 180_000 } else { 30_000 };
    let mut builder = tauri::Builder::default().manage(Desktop::new(hooks)).manage(flow);
    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_updater::Builder::new().build())
            // the folder picker of "接上 daemon" (GitHub#315); used from the back end only (DialogPicker)
            .plugin(tauri_plugin_dialog::init());
    }
    // GitHub#778: links open through it (SystemOpener)
    #[cfg(mobile)]
    {
        builder = builder.plugin(tauri_plugin_opener::init());
    }
    // one app instance per profile: a second launch brings the first window forward
    // (not in the smoke test or test mode: each run has its own throw-away profile, and
    // the plugin needs a desktop session bus a CI machine may not have). A phone starts one by itself.
    #[cfg(desktop)]
    if !smoke && !selection.test_mode {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }));
    }
    #[cfg(target_os = "macos")]
    {
        builder = builder.menu(app_menu).on_menu_event(|app, event| menu_event(app, event.id().as_ref()));
    }
    #[cfg(target_os = "macos")]
    {
        builder = builder.plugin(
            tauri_plugin_autostart::Builder::new()
                .macos_launcher(tauri_plugin_autostart::MacosLauncher::LaunchAgent)
                .arg("--hidden")
                .build(),
        );
    }
    // Windows (GitHub#577): the user's Run entry in the registry, started the same hidden way
    #[cfg(windows)]
    {
        builder = builder.plugin(tauri_plugin_autostart::Builder::new().arg("--hidden").build());
    }
    let builder = builder
        .setup(move |app| {
            // Same profile folder as the Electron build ("Cavil Loop"), so an upgrade keeps
            // the sign-in and the cache. The smoke test gets a throw-away one; the test
            // suite may point it elsewhere (test mode only).
            let profile = if let Some(d) = throwaway.clone() {
                d
            } else if let (true, Some(d)) = (selection.test_mode, env.get("CAVIL_CLIENT_USER_DATA")) {
                PathBuf::from(d)
            } else {
                app.path().data_dir()?.join("Cavil Loop")
            };
            // GitHub#807: the sync log — the system's log folder for the app (macOS ~/Library/Logs/<identifier>);
            // a throw-away or test profile keeps it inside that profile. Not having one only means no log.
            let logs = if throwaway.is_some() || (selection.test_mode && env.contains_key("CAVIL_CLIENT_USER_DATA")) { Ok(profile.join("logs")) } else { app.path().app_log_dir() };
            match logs {
                Ok(d) => {
                    if let Err(e) = cavil_core::synclog::install(d) {
                        eprintln!("cavil: sync log: {e}");
                    }
                }
                Err(e) => eprintln!("cavil: no log folder: {e}"),
            }
            let store = Arc::new(Store::open(&profile.join("cache.sqlite")).map_err(|e| -> Box<dyn std::error::Error> { e.into() })?);
            #[cfg(desktop)]
            let update_store = store.clone();
            // the size and place the window was left at (GitHub#333); a phone's window is its screen
            #[cfg(desktop)]
            let (place, place_kept) = window::placement(app.handle(), &store);
            #[cfg(desktop)]
            app.manage(window::Keeper::new(store.clone()));
            let credentials: Arc<dyn cavil_core::platform::CredentialStore> = match &selection.store {
                StoreKind::Keychain => Arc::new(MacKeychainStore::default()),
                // GitHub#778: the system keychain's own API (an iOS app cannot run /usr/bin/security)
                #[cfg(target_os = "ios")]
                StoreKind::IosKeychain => Arc::new(IosKeychainStore::system()),
                // only ever chosen on iOS
                #[cfg(not(target_os = "ios"))]
                StoreKind::IosKeychain => Arc::new(MemoryStore::default()),
                #[cfg(windows)]
                StoreKind::WindowsCredential => Arc::new(WinCredStore::system()),
                // only ever chosen on Windows
                #[cfg(not(windows))]
                StoreKind::WindowsCredential => Arc::new(MemoryStore::default()),
                StoreKind::File(p) => Arc::new(FileStore(p.clone())),
                StoreKind::Memory => Arc::new(MemoryStore::default()),
            };
            let endpoints = selection.endpoints.clone();
            let daemon = cavil_core::daemon::Daemon::new(
                cavil_core::daemon::Config::from_env(selection.test_mode, &env),
                Arc::new(cavil_core::daemon::SystemFileOpener { record: daemon_opened.clone() }),
            );
            // the folder picker is the desktop's; a phone has no local daemon to connect a folder to
            #[cfg(desktop)]
            let daemon = daemon.with_picker(Arc::new(DialogPicker(app.handle().clone())));
            let remote = Arc::new(cavil_core::remote::Remote::from_env(selection.test_mode, os, &env, store.clone()));
            let engine = Engine::new(Deps {
                remote,
                store,
                credentials,
                clock: Arc::new(SystemClock),
                opener: Arc::new(SystemOpener {
                    record: selection.opened_file.clone(),
                    #[cfg(mobile)]
                    app: app.handle().clone(),
                }),
                endpoints: endpoints.clone(),
                daemon: Arc::new(daemon),
            });
            app.manage(AppState { engine: engine.clone() });

            let handle = app.handle().clone();
            app.manage(LinkRules { endpoints: endpoints.clone(), record: selection.opened_file.clone() });
            let win = main_window(&handle);
            #[cfg(desktop)]
            let win = win
                .title("Cavil Loop")
                .inner_size(place.w, place.h)
                .min_inner_size(cavil_core::window_state::MIN_W, cavil_core::window_state::MIN_H)
                .maximized(place.maximized)
                .visible(!smoke && !notify_check && !hidden);
            // GitHub#467: on macOS the page's top row is the title bar — the page is drawn under it, the
            // title text is hidden and the three window buttons sit in that 52 px row, centred
            // (src/renderer/TopBar.tsx leaves them room and moves the window). Elsewhere: the system's title bar.
            #[cfg(target_os = "macos")]
            let win = win
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                .traffic_light_position(tauri::LogicalPosition::new(18.0, 19.0));
            // where it was; a kept place that is no longer on any screen: centred; nothing kept: the system's choice, as before
            #[cfg(desktop)]
            let win = match place.pos {
                Some((x, y)) => win.position(x, y),
                None if place_kept => win.center(),
                None => win,
            };
            win.build()?;
            // test mode: "start" is each run's first record (the real-app tests find a run by it), so it goes
            // before anything else this run records — the kept zoom level below records "zoom" (GitHub#836)
            let desk = app.state::<Desktop>();
            desk.record(json!({ "op": "start", "hidden": hidden, "pid": std::process::id() }));
            // the zoom level kept from the last run
            zoom(&handle, None);
            #[cfg(desktop)]
            window::record_start(&handle, &place, place_kept);
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            {
                let h = handle.clone();
                apple::setup(move |id| desktop::on_click(&h, &id));
            }
            // GitHub#778: a "yes" that came after the asking call stopped waiting writes the icon too; test mode records how
            #[cfg(target_os = "ios")]
            {
                let h = handle.clone();
                apple::on_late_badge(move |r| h.state::<Desktop>().record(json!({ "op": "badgeLate", "result": r.kind() })));
            }
            // GitHub#779: the background reminder's wake-ups — registered here, while the app is still launching (iOS
            // refuses a handler registered later); whether any are asked for is the window's setting
            #[cfg(target_os = "ios")]
            {
                let (w, e) = (handle.clone(), handle.clone());
                let r = apple::bg_register(
                    move |run| {
                        let h = w.clone();
                        let _ = w.run_on_main_thread(move || reopen_main(&h));
                        desktop::background_wake(&w, run, "system");
                    },
                    move |run| desktop::background_expired(&e, run),
                );
                desk.record(json!({ "op": "bgRegister", "error": r.as_ref().err() }));
                if let Err(err) = r {
                    eprintln!("cavil: background refresh not registered: {err}");
                }
            }
            // the icon in the notification area: where the app is while its window is closed (GitHub#577).
            // Not for the packaged-app checks, which quit at once.
            #[cfg(windows)]
            if !smoke && !notify_check {
                win::tray(&handle)?;
            }
            desktop::spawn_background(handle.clone());
            // the app updating itself: at start, then every 6 hours (when this build does at all). A
            // phone is updated by its store (GitHub#778).
            #[cfg(desktop)]
            {
            let mode = updater::mode(&updater::Facts {
                released_os: cavil_core::capabilities::for_os(std::env::consts::OS).self_update,
                debug: cfg!(debug_assertions),
                test_feature: cfg!(feature = "update-test"),
                test_mode: selection.test_mode,
                test_wants_it: env.get("CAVIL_CLIENT_TEST_UPDATE").map(String::as_str) == Some("1"),
                check_run: smoke || notify_check,
            });
            let up = updater::build(&handle, update_store, endpoints.clone(), mode, &env);
            if let Some(u) = &up {
                tauri::async_runtime::spawn(u.clone().run());
            }
            app.manage(updater::UpdateSlot(up));
            }
            if notify_check {
                let h = handle.clone();
                tauri::async_runtime::spawn(async move {
                    let alert = json!({ "kind": "summary", "title": tr("Cavil Loop 通知检查", &[]), "body": tr("打包检查发出的一条测试通知", &[]) });
                    let line = match desktop::desktop_notify(h.clone(), alert, None, None).await {
                        // accepted = the system took the request without an error; whether it was on screen is not known here
                        Ok(v) if v["ok"] == true => "CAVIL_NOTIFY_OK accepted by the system (on screen or not: not known)".to_string(),
                        Ok(v) => format!("CAVIL_NOTIFY_REFUSED {}", v["error"].as_str().unwrap_or("")),
                        Err(e) => format!("CAVIL_NOTIFY_REFUSED {e}"),
                    };
                    println!("{line}");
                    if let Some(out) = smoke_out() {
                        let _ = std::fs::write(out, format!("{line}\n"));
                    }
                    h.exit(0);
                });
            }
            if smoke {
                let h = handle.clone();
                tauri::async_runtime::spawn(async move {
                    tokio_sleep(smoke_ms).await;
                    smoke_result(&h, false, "timeout");
                });
            }
            Ok(())
        })
        // closing the window hides it where the app keeps running (macOS, Windows; tests may ask for it elsewhere)
        .on_window_event(|w, ev| {
            // the window's size and place, kept for the next start (GitHub#333)
            #[cfg(desktop)]
            if w.label() == "main" {
                match ev {
                    WindowEvent::Resized(_) | WindowEvent::Moved(_) => window::changed(w.app_handle()),
                    // before it is hidden or destroyed
                    WindowEvent::CloseRequested { .. } => window::look(w.app_handle()),
                    _ => {}
                }
            }
            if let WindowEvent::CloseRequested { api, .. } = ev {
                let d = w.state::<Desktop>();
                if w.label() == "main" && d.hide_on_close() {
                    api.prevent_close();
                    let _ = w.hide();
                    d.record(json!({ "op": "hidden" }));
                    // hidden is "not in front", whether or not the system also reports the focus loss
                    desktop::set_active(w.app_handle(), false);
                }
            }
            // GitHub#778, a phone: the app went to the background / came back to the foreground. Back in front is
            // "looked at" as a window switched to is, and the window syncs at once (what it shows may be old).
            #[cfg(mobile)]
            match ev {
                WindowEvent::Resumed if w.label() == "main" => {
                    desktop::set_active(w.app_handle(), true);
                    desktop::resumed(w.app_handle());
                }
                // GitHub#954: the system took the scene the window was in
                WindowEvent::Destroyed if w.label() == "main" => w.state::<Desktop>().record(json!({ "op": "windowGone" })),
                WindowEvent::Suspended if w.label() == "main" => {
                    desktop::set_active(w.app_handle(), false);
                    // GitHub#957: the next wake-up is asked for now too, not only after a run
                    desktop::background_schedule(w.app_handle());
                    // GitHub#779, test mode only: a background run without the system's task (desktop.rs `bg_proxy`)
                    #[cfg(target_os = "ios")]
                    desktop::bg_proxy(w.app_handle());
                }
                _ => {}
            }
            // the user switched to the window, or away from it (GitHub#185: the unread badge)
            if let WindowEvent::Focused(focused) = ev {
                if w.label() == "main" {
                    desktop::set_active(w.app_handle(), *focused);
                }
            }
        })
        ;
    // the window's commands (src/backend/tauri.ts); a phone has no updater (GitHub#778): there the
    // window's update calls are refused, which it reads as "no update status" (controller.ts readUpdate)
    #[cfg(desktop)]
    let builder = builder.invoke_handler(tauri::generate_handler![
            backend,
            mounted,
            smoke_done,
            desktop::desktop_notify,
            desktop::desktop_badge,
            desktop::desktop_clear_notifications,
            desktop::desktop_clear_item_notifications,
            desktop::desktop_login_item,
            desktop::desktop_set_login_item,
            desktop::desktop_next_event,
            desktop::desktop_claim_event,
            desktop::desktop_close_window,
            desktop::desktop_window_frame,
            desktop::desktop_start_drag,
            desktop::desktop_toggle_zoom,
            desktop::desktop_system,
            desktop::desktop_capabilities,
            desktop::desktop_background_done,
            desktop::desktop_set_background_refresh,
            desktop::desktop_launch,
            desktop::desktop_delivered_tokens,
            updater::desktop_update_status,
            updater::desktop_update_check,
            updater::desktop_update_set_auto,
            updater::desktop_update_set_channel,
            updater::desktop_update_dismiss,
            updater::desktop_update_dismiss_installed,
            updater::desktop_update_restart
        ]);
    #[cfg(mobile)]
    let builder = builder.invoke_handler(tauri::generate_handler![
        backend,
        mounted,
        smoke_done,
        desktop::desktop_notify,
        desktop::desktop_badge,
        desktop::desktop_clear_notifications,
        desktop::desktop_clear_item_notifications,
        desktop::desktop_login_item,
        desktop::desktop_set_login_item,
        desktop::desktop_next_event,
        desktop::desktop_claim_event,
        desktop::desktop_close_window,
        desktop::desktop_window_frame,
        desktop::desktop_start_drag,
        desktop::desktop_toggle_zoom,
        desktop::desktop_system,
        desktop::desktop_capabilities,
        desktop::desktop_background_done,
        desktop::desktop_set_background_refresh,
        desktop::desktop_launch,
        desktop::desktop_delivered_tokens
    ]);
    let app = builder.build(tauri::generate_context!()).expect("error while building the app");
    app.run(move |_app, _ev: RunEvent| {
        // quitting: the last resize / move may still be waiting for the window to be still
        #[cfg(desktop)]
        if matches!(_ev, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
            window::look(_app);
        }
        // last: the window's place was just written into that profile
        if let (RunEvent::Exit, Some(d)) = (&_ev, &throwaway_at_exit) {
            let _ = std::fs::remove_dir_all(d);
        }
        // GitHub#954: the system took the scene of the app in the background, and the last window with it. Exiting is what
        // tauri does then by default; on iOS that aborts the app (tao 0.37 loses its event loop's state on an exit it
        // means to ignore). Needed even once that is fixed: only an app that stays can open its window again.
        #[cfg(target_os = "ios")]
        match &_ev {
            RunEvent::ExitRequested { code: None, api, .. } => api.prevent_exit(),
            RunEvent::SceneRequested { .. } => reopen_main(_app),
            _ => {}
        }
        // the Dock icon clicked while the window is hidden: it comes back
        #[cfg(target_os = "macos")]
        if let RunEvent::Reopen { .. } = _ev {
            desktop::show_main(_app, "reopen");
        }
    });
}

/// The folder picker of "接上 daemon" (GitHub#315): Tauri's dialog plugin, called from here — the
/// window has no access to the plugin itself, it only asks the back end.
#[cfg(desktop)]
struct DialogPicker(tauri::AppHandle);

#[cfg(desktop)]
#[async_trait::async_trait]
impl cavil_core::daemon::FolderPicker for DialogPicker {
    async fn pick_folder(&self, start: Option<String>) -> Result<Option<String>, String> {
        use tauri_plugin_dialog::DialogExt;
        let (tx, rx) = tokio::sync::oneshot::channel();
        let mut d = self.0.dialog().file().set_title(tr("选本地目录", &[]));
        if let Some(s) = start {
            d = d.set_directory(s);
        }
        d.pick_folder(move |p| {
            let _ = tx.send(p);
        });
        match rx.await {
            Ok(Some(p)) => p.into_path().map(|p| Some(p.to_string_lossy().to_string())).map_err(|e| tr("选中的位置读不出路径：{e}", &[("e", &e.to_string())])),
            Ok(None) => Ok(None),
            Err(_) => Err(tr("选择框没有给出结果", &[])),
        }
    }
}

async fn tokio_sleep(ms: u64) {
    use cavil_core::platform::Clock;
    SystemClock.sleep(ms as i64).await;
}
