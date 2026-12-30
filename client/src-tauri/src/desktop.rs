// The desktop side of the app (GitHub#139, rebuilt on Tauri in #169): system
// notifications, the Dock badge (Windows: the number on the taskbar button), launch at login,
// keeping the app running with its window closed, and the sync beat. macOS / iOS (apple.rs) and, since
// GitHub#577, Windows (win.rs); Linux shows none of it. The window decides *what* to show
// (src/app/controller.ts + src/data/pending.ts); this file only does it.
// Nothing here touches the GitHub credential.
//
// The sync beat lives here, not in the window: a hidden window's timers are
// slowed down by the web engine, so the shell keeps time and tells the window
// "sync now" through the same event queue a clicked notification uses.
//
// Test mode only (cavil_core::platform::select decides that; it requires a
// loopback GitHub), for test/tauri and scripts/mac-open-check.sh:
//   CAVIL_CLIENT_TEST_ALERTS_FILE    every notification / badge / beat / hide / show, one JSON line each,
//                                    instead of a real notification (the badge is still set)
//   CAVIL_CLIENT_TEST_NOTIFY_REFUSE  answer every notification with this refusal
//   CAVIL_CLIENT_TEST_TICK_MS        the sync beat (default: the app's 60 s)
//   CAVIL_CLIENT_TEST_HIDE_ON_CLOSE  "1": closing the window hides it on this OS too (normally macOS only)
//   CAVIL_CLIENT_TEST_CONTROL_FILE   lines the test appends after the app started (what is already in
//                                    the file at start is not read): "close" (closes the window the way the
//                                    close button does) or "click <notification id>" (what a click on
//                                    that notification does) or "resume" (a phone's return to the
//                                    foreground, GitHub#778) or "resize <width> <height>" (the window
//                                    takes that size, GitHub#333), "quit" (the app quits the way its
//                                    Quit menu item does) or "restart" (the restart an installed
//                                    update asks for, updater::restart_now); iOS (GitHub#954): "scene gone" /
//                                    "scene back" (the system takes the app's scene away in the background and
//                                    gives it one again, apple::scene_message)
//   CAVIL_CLIENT_TEST_SYSTEM         GitHub#577: the system `desktop_system` names (macos / windows / other)
//   CAVIL_CLIENT_TEST_BG_PROXY_MS    GitHub#779, iOS: going to the background starts one background-reminder run this
//                                    many ms later, held by UIKit's background time instead of the system's task
//                                    (a simulator cannot be made to wake the app for its refresh task; `bg_proxy`)
//   CAVIL_CLIENT_TEST_WINDOW_STILL_MS  how long the window has to be still before a resize / move is
//                                    kept (default: window.rs STILL_MS) — a test of what closing,
//                                    quitting and restarting keep sets it longer than the test

use crate::bg_refresh::{wants_next, with_open, woken, Runs};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Runtime};

/// The app's sync interval (src/shared/config.ts SYNC_INTERVAL_MS).
pub const SYNC_INTERVAL_MS: u64 = 60_000;

#[derive(Default)]
pub struct TestHooks {
    pub record: Option<PathBuf>,
    pub refuse: Option<String>,
    pub tick_ms: Option<u64>,
    pub hide_on_close: bool,
    pub control: Option<PathBuf>,
    #[cfg_attr(mobile, allow(dead_code))]
    pub window_still_ms: Option<u64>,
    /// GitHub#577: the system the window is told it runs on (`desktop_system`)
    pub system: Option<String>,
    /// GitHub#779: see CAVIL_CLIENT_TEST_BG_PROXY_MS
    #[cfg_attr(not(target_os = "ios"), allow(dead_code))]
    pub bg_proxy_ms: Option<u64>,
}

impl TestHooks {
    pub fn from_env(test_mode: bool, env: &std::collections::HashMap<String, String>) -> TestHooks {
        if !test_mode {
            return TestHooks::default();
        }
        let get = |k: &str| env.get(k).filter(|v| !v.is_empty()).cloned();
        TestHooks {
            record: get("CAVIL_CLIENT_TEST_ALERTS_FILE").map(PathBuf::from),
            refuse: get("CAVIL_CLIENT_TEST_NOTIFY_REFUSE"),
            tick_ms: get("CAVIL_CLIENT_TEST_TICK_MS").and_then(|v| v.parse().ok()).filter(|v| *v > 0),
            hide_on_close: get("CAVIL_CLIENT_TEST_HIDE_ON_CLOSE").as_deref() == Some("1"),
            control: get("CAVIL_CLIENT_TEST_CONTROL_FILE").map(PathBuf::from),
            window_still_ms: get("CAVIL_CLIENT_TEST_WINDOW_STILL_MS").and_then(|v| v.parse().ok()),
            system: get("CAVIL_CLIENT_TEST_SYSTEM").map(|v| system_name(&v).to_string()),
            bg_proxy_ms: get("CAVIL_CLIENT_TEST_BG_PROXY_MS").and_then(|v| v.parse().ok()),
        }
    }
}

pub struct Desktop {
    /// events waiting for the window, oldest first, each with a number of its own (`next` / `claim`)
    queue: Mutex<VecDeque<(u64, Value)>>,
    event_id: AtomicU64,
    wake: tokio::sync::Notify,
    seq: AtomicU64,
    /// GitHub#369: this start of the app, in every notification id. `seq` starts at 0 on every start,
    /// and a notification from an earlier start may still sit in Notification Center: without this the
    /// same item's n-th notification of two starts would get one id, and a click would take back both.
    run: String,
    pub hooks: TestHooks,
    /// GitHub#779: the window's 「后台提醒」 setting as it last said it (None until it says, GitHub#957), and when each open
    /// background run began (for the record of how long it took)
    bg_on: Mutex<Option<bool>>,
    bg_started: Mutex<std::collections::HashMap<u64, std::time::Instant>>,
}

/// A value no other start of the app gets: the process id, the time, and the standard library's
/// per-process random hash keys (no extra dependency for one id).
fn run_token() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u32(std::process::id());
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    h.write_u128(nanos);
    format!("{:016x}", h.finish())
}

impl Desktop {
    pub fn new(hooks: TestHooks) -> Desktop {
        Desktop {
            queue: Mutex::new(VecDeque::new()),
            event_id: AtomicU64::new(0),
            wake: tokio::sync::Notify::new(),
            seq: AtomicU64::new(0),
            run: run_token(),
            hooks,
            bg_on: Mutex::new(None),
            bg_started: Mutex::new(std::collections::HashMap::new()),
        }
    }

    /// Closing the window hides it (the app keeps syncing and reminding): macOS (the Dock icon stays),
    /// Windows (the icon in the notification area stays, GitHub#577), or a test that asks for it.
    pub fn hide_on_close(&self) -> bool {
        cfg!(any(target_os = "macos", windows)) || self.hooks.hide_on_close
    }

    pub fn tick_ms(&self) -> u64 {
        self.hooks.tick_ms.unwrap_or(SYNC_INTERVAL_MS)
    }

    /// One event for the window. A beat that is already waiting is not queued twice
    /// (after the machine slept, one round is enough).
    pub fn push(&self, ev: Value) {
        let mut q = self.queue.lock().unwrap();
        if ev["kind"] == "tick" && q.iter().any(|(_, e)| e["kind"] == "tick") {
            return;
        }
        // the updater's status: only the newest one matters (a download reports every piece)
        if ev["kind"] == "update" {
            q.retain(|(_, e)| e["kind"] != "update");
        }
        q.push_back((self.event_id.fetch_add(1, Ordering::SeqCst), ev));
        drop(q);
        // every request that waits: the one of a page that is gone may be among them (`next`)
        self.wake.notify_waiters();
    }

    /// The next event and its number; waits until there is one. GitHub#954: it only shows the event — the page takes it
    /// with `claim` before it acts on it. A page can go while its request waits here (iOS takes a background app's window,
    /// or the web engine's process ends and the page loads anew), and nothing says so in time: what that request is then
    /// answered with must still be there for the next page. What was claimed is never shown again, so nothing is done twice.
    pub async fn next(&self) -> (u64, Value) {
        loop {
            let woken = self.wake.notified();
            tokio::pin!(woken);
            // listening before the look: an event pushed in between wakes it
            woken.as_mut().enable();
            let first = self.queue.lock().unwrap().front().cloned();
            if let Some(e) = first {
                return e;
            }
            woken.await;
        }
    }

    /// Take event `id`. False: it is not there any more (taken, or replaced by a newer one of its kind), or it is a
    /// background run the system has ended or replaced — that one is put away here; the page does nothing with it and asks
    /// for the next. Whether the run is open is asked of `runs` itself, held until the event is out of the queue: a copy of
    /// that state kept here would be behind it for a moment, and a run could be taken in between.
    pub fn claim<T>(&self, id: u64, runs: &Mutex<Option<Runs<T>>>) -> bool {
        with_open(runs, |is_open| {
            let mut q = self.queue.lock().unwrap();
            let at = q.iter().position(|(n, _)| *n == id);
            let Some((_, ev)) = at.and_then(|i| q.remove(i)) else { return false };
            ev["kind"] != "backgroundRefresh" || ev["run"].as_u64().is_some_and(is_open)
        })
    }

    /// Test mode: one line in the record file.
    pub fn record(&self, v: Value) {
        if let Some(f) = &self.hooks.record {
            if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(f) {
                // one write per line: a reader never sees half a record
                let _ = file.write_all(format!("{v}\n").as_bytes());
            }
        }
    }

    /// The system's id for one notification: what a click on it brings back. `token` (GitHub#957): the window's own mark for
    /// it, kept on disk — the same one gives the same id in any start of the app, so Notification Center can be asked for it.
    pub fn notification_id(&self, alert: &Value, token: Option<&str>) -> String {
        if let (Some("item"), Some(t)) = (alert["kind"].as_str(), token) {
            return json!({ "key": alert["key"], "url": alert["url"], "run": t, "n": 0 }).to_string();
        }
        let n = self.seq.fetch_add(1, Ordering::SeqCst);
        match alert["kind"].as_str() {
            Some("item") => json!({ "key": alert["key"], "url": alert["url"], "run": self.run, "n": n }).to_string(),
            _ => json!({ "summary": n, "run": self.run }).to_string(),
        }
    }
}

/// What a click on a notification does, whoever reports it (the system, or a test's control file):
/// that one notification is taken back (GitHub#369: only it, by its whole id — the others stay, other
/// notifications about the same item too), the window comes forward, an item notification opens that
/// item. A notification without an item (the packaging check's) is taken back the same way.
pub fn on_click<R: Runtime>(app: &AppHandle<R>, id: &str) {
    let d = app.state::<Desktop>();
    clear_one(app, id);
    show_main(app, "click");
    if let Ok(v) = serde_json::from_str::<Value>(id) {
        if let (Some(key), Some(url)) = (v["key"].as_str(), v["url"].as_str()) {
            d.push(json!({ "kind": "open", "key": key, "url": url }));
        }
    }
}

/// Take back one delivered notification by its id (GitHub#369). macOS and Windows; test mode records it instead.
fn clear_one<R: Runtime>(app: &AppHandle<R>, id: &str) {
    let d = app.state::<Desktop>();
    d.record(json!({ "op": "clearNotification", "id": id }));
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    if d.hooks.record.is_none() {
        crate::apple::clear_delivered_one(id);
    }
    #[cfg(windows)]
    if d.hooks.record.is_none() {
        crate::win::clear_delivered_one(id);
    }
}

/// GitHub#522: of these delivered notifications (their ids), the ones about this item — an item
/// notification's id names its item (`notification_id`), whichever start of the app sent it. Ids
/// that are not this app's JSON, or name no item (the packaging check's), are never picked.
#[cfg_attr(not(any(target_os = "macos", target_os = "ios")), allow(dead_code))]
pub fn ids_for_item(ids: &[String], key: &str) -> Vec<String> {
    ids.iter()
        .filter(|id| serde_json::from_str::<Value>(id).ok().is_some_and(|v| v["key"].as_str() == Some(key)))
        .cloned()
        .collect()
}

/// GitHub#957: the tokens (`notification_id`) of these delivered notifications; ids that are not an item's are left out.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub fn tokens_of(ids: &[String]) -> Vec<String> {
    ids.iter()
        .filter_map(|id| serde_json::from_str::<Value>(id).ok())
        .filter(|v| v["key"].is_string())
        .filter_map(|v| v["run"].as_str().map(str::to_string))
        .collect()
}

/// Why the system did not take a notification; `unknown` (GitHub#957): it did not answer, so it may have been shown.
pub struct NotTaken {
    pub why: String,
    pub unknown: bool,
}

impl From<String> for NotTaken {
    fn from(why: String) -> NotTaken {
        NotTaken { why, unknown: false }
    }
}

/// The window came to the front (focused) or left it (lost focus, hidden) — GitHub#185: the
/// window clears the unread badge when the user switches to it (and, only when ticked in Settings,
/// the delivered notifications too — GitHub#369).
pub fn set_active<R: Runtime>(app: &AppHandle<R>, active: bool) {
    let d = app.state::<Desktop>();
    d.record(json!({ "op": if active { "active" } else { "inactive" } }));
    d.push(json!({ "kind": if active { "active" } else { "inactive" } }));
}

/// GitHub#778: a phone's app came back to the foreground — the window syncs now (also what a test's control file
/// line `resume` does, on any system).
pub fn resumed<R: Runtime>(app: &AppHandle<R>) {
    let d = app.state::<Desktop>();
    d.record(json!({ "op": "resumed" }));
    d.push(json!({ "kind": "resumed" }));
}

/// GitHub#779: iOS woke the app in the background (run `run`, crate::bg_refresh): the window runs one round and says
/// when it is done (`desktop_background_done`).
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub fn background_wake<R: Runtime>(app: &AppHandle<R>, run: u64, how: &str) {
    let d = app.state::<Desktop>();
    {
        // one run is open at a time: an older one still listed was just completed as not finished (bg_refresh.rs)
        let mut started = d.bg_started.lock().unwrap();
        started.clear();
        started.insert(run, std::time::Instant::now());
    }
    d.record(json!({ "op": "bgWake", "run": run, "how": how }));
    let setting = *d.bg_on.lock().unwrap();
    // GitHub#957: the next one first: the system may end this process at any moment
    woken(setting, |on| background_ask(app, on), || d.push(json!({ "kind": "backgroundRefresh", "run": run })));
}

/// GitHub#779: the system ended run `run` before the window was done: nothing of it is completed as finished; the next
/// wake-up is asked for again.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub fn background_expired<R: Runtime>(app: &AppHandle<R>, run: u64) {
    let d = app.state::<Desktop>();
    let ms = d.bg_started.lock().unwrap().remove(&run).map(|t| t.elapsed().as_millis() as u64);
    d.record(json!({ "op": "bgExpired", "run": run, "ms": ms }));
    background_schedule(app);
}

/// GitHub#779: ask iOS for the next wake-up, or take it back when the window said the setting is off (crate::bg_refresh
/// `wants_next`). Also what going to the background does (GitHub#957).
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub fn background_schedule<R: Runtime>(app: &AppHandle<R>) {
    let setting = *app.state::<Desktop>().bg_on.lock().unwrap();
    background_ask(app, wants_next(setting));
}

/// `on`: ask iOS for the next wake-up; otherwise take the asked one back. Elsewhere: nothing.
#[allow(unused_variables)]
fn background_ask<R: Runtime>(app: &AppHandle<R>, on: bool) {
    #[cfg(target_os = "ios")]
    {
        let r = crate::apple::bg_schedule(on, crate::bg_refresh::EVERY_SECS);
        app.state::<Desktop>().record(json!({ "op": "bgSchedule", "on": on, "error": r.as_ref().err() }));
        if let Err(e) = r {
            eprintln!("cavil: background refresh {}: {e}", if on { "request" } else { "cancel" });
        }
    }
}

/// GitHub#779, test mode only: the app went to the background — `CAVIL_CLIENT_TEST_BG_PROXY_MS` later one background
/// run starts, held by UIKit's background time (begun now, so the app is not suspended meanwhile). The window's side of
/// the run is exactly that of a system wake-up.
#[cfg(target_os = "ios")]
pub fn bg_proxy<R: Runtime>(app: &AppHandle<R>) {
    let Some(ms) = app.state::<Desktop>().hooks.bg_proxy_ms else { return };
    let h = app.clone();
    let Some(bg) = crate::apple::bg_proxy_begin(move |run| background_expired(&h, run)) else {
        app.state::<Desktop>().record(json!({ "op": "bgProxy", "error": "UIKit gave no background time" }));
        return;
    };
    let h = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
        let h2 = h.clone();
        crate::apple::bg_proxy_wake(bg, move |run| background_wake(&h2, run, "proxy"));
    });
}

pub fn show_main<R: Runtime>(app: &AppHandle<R>, why: &str) {
    if let Some(w) = app.get_webview_window("main") {
        #[cfg(desktop)]
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
    app.state::<Desktop>().record(json!({ "op": "shown", "why": why }));
}

fn main_visible<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.get_webview_window("main").and_then(|w| w.is_visible().ok()).unwrap_or(false)
}

/// The sync beat, and (test mode) the control file. Runs for the life of the app.
pub fn spawn_background<R: Runtime>(app: AppHandle<R>) {
    let beat = app.clone();
    tauri::async_runtime::spawn(async move {
        let ms = beat.state::<Desktop>().tick_ms();
        let mut every = tokio::time::interval(std::time::Duration::from_millis(ms));
        every.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        every.tick().await; // the first one fires at once; the window does its own first round at start
        loop {
            every.tick().await;
            let d = beat.state::<Desktop>();
            d.record(json!({ "op": "tick", "visible": main_visible(&beat) }));
            // GitHub#324: the beat says its own interval — the window keeps that gap between timed rounds
            d.push(json!({ "kind": "tick", "everyMs": ms }));
        }
    });
    let control = app.state::<Desktop>().hooks.control.clone();
    if let Some(path) = control {
        tauri::async_runtime::spawn(async move {
            // only lines appended after this start: a file left by an earlier start (the same test's
            // previous run of the app, or the app before it restarted itself) is not replayed
            let mut offset = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            let mut rest = String::new();
            loop {
                tokio::time::sleep(std::time::Duration::from_millis(200)).await;
                let Ok(mut f) = std::fs::File::open(&path) else { continue };
                if f.seek(SeekFrom::Start(offset)).is_err() {
                    continue;
                }
                let mut buf = String::new();
                let Ok(n) = f.read_to_string(&mut buf) else { continue };
                offset += n as u64;
                rest.push_str(&buf);
                while let Some(i) = rest.find('\n') {
                    let line: String = rest.drain(..=i).collect();
                    let line = line.trim();
                    if line == "close" {
                        // the same request the window's close button sends (WindowEvent::CloseRequested)
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.close();
                        }
                    } else if let Some(id) = line.strip_prefix("click ") {
                        on_click(&app, id);
                    } else if let Some(size) = line.strip_prefix("resize ") {
                        // the window resized the way the system does it for a user dragging its edge
                        let n: Vec<f64> = size.split(' ').filter_map(|v| v.parse().ok()).collect();
                        if let (Some(w), [width, height]) = (app.get_webview_window("main"), n.as_slice()) {
                            let _ = w.set_size(tauri::LogicalSize::new(*width, *height));
                        }
                    } else if line == "close-key" {
                        // the same handler the menu's ⌘W runs (GitHub#397)
                        close_key(&app);
                    } else if line == "quit" {
                        app.exit(0);
                    } else if line == "restart" {
                        #[cfg(desktop)]
                        crate::updater::restart_now(&app);
                    } else if line == "resume" {
                        // GitHub#778: what a phone's return to the foreground does (lib.rs, `WindowEvent::Resumed`)
                        set_active(&app, true);
                        resumed(&app);
                    } else if line == "scene gone" || line == "scene back" {
                        #[cfg(target_os = "ios")]
                        {
                            let (h, back) = (app.clone(), line == "scene back");
                            let _ = app.run_on_main_thread(move || {
                                let found = crate::apple::scene_message(back);
                                h.state::<Desktop>().record(json!({ "op": if back { "sceneBack" } else { "sceneGone" }, "found": found }));
                            });
                        }
                    } else if line == "activate" {
                        // the same handler the window's focus runs (a headless test display may never focus it)
                        set_active(&app, true);
                    }
                }
            }
        });
    }
}

// ---- commands the window calls (src/backend/tauri.ts, tauriDesktop) -------------------

/// GitHub#779: one notification of background run `run`. None: the run was over when it would have been handed to the
/// system (checked after the permission question, in one step with the hand-over: crate::bg_refresh::deliver), so it
/// was not. Only a phone has background runs: elsewhere always None.
#[allow(unused_variables)]
async fn send_in_run(d: &Desktop, run: u64, id: &str, title: &str, body: &str) -> Option<Result<(), NotTaken>> {
    #[cfg(target_os = "ios")]
    {
        if d.hooks.record.is_some() || d.hooks.refuse.is_some() {
            return crate::apple::record_in_run(run).await.then(|| d.hooks.refuse.clone().map_or(Ok(()), |m| Err(m.into())));
        }
        crate::apple::notify_in_run(run, id, title, body).await
    }
    #[cfg(not(target_os = "ios"))]
    {
        None
    }
}

/// `run` (GitHub#779): sent at the end of background run `run` — shown only while the system has not ended that run;
/// otherwise answered `expired` and not shown (the window sends it again with its next round). `token` (GitHub#957): the
/// window's own mark for this notification (`notification_id`); `unknown` in the answer = the system did not answer.
#[tauri::command]
pub async fn desktop_notify<R: Runtime>(app: AppHandle<R>, alert: Value, run: Option<u64>, token: Option<String>) -> Result<Value, String> {
    let d = app.state::<Desktop>();
    let id = d.notification_id(&alert, token.as_deref());
    let title = alert["title"].as_str().unwrap_or("").to_string();
    let body = alert["body"].as_str().unwrap_or("").to_string();
    let result: Result<(), NotTaken> = if let Some(r) = run {
        match send_in_run(&d, r, &id, &title, &body).await {
            Some(res) => res,
            None => {
                d.record(json!({ "op": "notifyExpired", "run": r, "alert": alert }));
                return Ok(json!({ "ok": false, "error": cavil_core::i18n::tr("系统已结束这次后台运行，这条提醒留到下次", &[]), "expired": true }));
            }
        }
    } else if d.hooks.record.is_some() || d.hooks.refuse.is_some() {
        match &d.hooks.refuse {
            Some(r) => Err(r.clone().into()),
            None => Ok(()),
        }
    } else {
        send(&app, &id, &title, &body).await
    };
    let answer = match &result {
        Ok(()) => json!({ "ok": true }),
        Err(e) if e.unknown => json!({ "ok": false, "error": e.why, "unknown": true }),
        Err(e) => json!({ "ok": false, "error": e.why }),
    };
    d.record(json!({ "op": "notify", "id": id, "alert": alert, "result": answer }));
    Ok(answer)
}

/// A real notification: macOS, iOS (GitHub#778: the same UserNotifications code), Windows (GitHub#577);
/// elsewhere nothing is shown (and nothing is refused).
#[allow(unused_variables)]
async fn send<R: Runtime>(app: &AppHandle<R>, id: &str, title: &str, body: &str) -> Result<(), NotTaken> {
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    {
        crate::apple::notify(id, title, body).await
    }
    #[cfg(windows)]
    {
        // a click on it does what a click on a macOS notification does (`on_click`)
        let h = app.clone();
        crate::win::notify(id, title, body, move |id| on_click(&h, &id)).map_err(NotTaken::from)
    }
    #[cfg(not(any(target_os = "macos", target_os = "ios", windows)))]
    {
        Ok(())
    }
}

// async: runs on the async runtime, not queued behind the main thread
#[tauri::command]
pub async fn desktop_badge<R: Runtime>(app: AppHandle<R>, count: i64) -> Result<(), String> {
    let d = app.state::<Desktop>();
    d.record(json!({ "op": "badge", "count": count }));
    #[cfg(target_os = "macos")]
    if let Some(w) = app.get_webview_window("main") {
        w.set_badge_count(if count > 0 { Some(count) } else { None }).map_err(|e| e.to_string())?;
    }
    // GitHub#778: the number on the app's icon on the home screen (the window has no badge of its own there). It needs
    // the person's permission (asked the first time); test mode also records how it ended and the number the system
    // holds afterwards, so a check compares that with what was asked — not this call's own wish.
    #[cfg(target_os = "ios")]
    {
        let (asked, result) = crate::apple::set_badge(count.max(0)).await;
        if d.hooks.record.is_some() {
            let (tx, rx) = tokio::sync::oneshot::channel();
            let shown = match app.run_on_main_thread(move || {
                let _ = tx.send(crate::apple::shown_badge());
            }) {
                Ok(()) => rx.await.unwrap_or(-1),
                Err(_) => -1,
            };
            d.record(json!({ "op": "badgeSet", "count": count, "asked": asked, "result": result.kind(), "shown": shown }));
        }
        if let Some(m) = result.message() {
            return Err(m);
        }
    }
    // Windows has no badge number: a picture of it over the taskbar icon (GitHub#577)
    #[cfg(windows)]
    crate::win::set_badge(&app, count)?;
    Ok(())
}

/// Take back this app's notifications still in Notification Center (GitHub#185). macOS and Windows.
#[tauri::command]
pub async fn desktop_clear_notifications<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let d = app.state::<Desktop>();
    d.record(json!({ "op": "clearNotifications" }));
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    if d.hooks.record.is_none() {
        crate::apple::clear_delivered();
    }
    #[cfg(windows)]
    if d.hooks.record.is_none() {
        crate::win::clear_delivered();
    }
    Ok(())
}

/// GitHub#522: the window shows this item: take back every notification about it still in
/// Notification Center (of any start of the app); the others stay. macOS and Windows; test mode records it instead.
#[tauri::command]
pub async fn desktop_clear_item_notifications<R: Runtime>(app: AppHandle<R>, key: String) -> Result<(), String> {
    let d = app.state::<Desktop>();
    d.record(json!({ "op": "clearItemNotifications", "key": key }));
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    if d.hooks.record.is_none() {
        crate::apple::clear_delivered_for(&key);
    }
    #[cfg(windows)]
    if d.hooks.record.is_none() {
        crate::win::clear_delivered_for(&key);
    }
    Ok(())
}

/// Launch at login: on / off; null where this platform cannot (macOS, and Windows since GitHub#577).
#[tauri::command]
#[allow(unused_variables)]
pub fn desktop_login_item<R: Runtime>(app: AppHandle<R>) -> Option<bool> {
    #[cfg(any(target_os = "macos", windows))]
    {
        use tauri_plugin_autostart::ManagerExt;
        app.autolaunch().is_enabled().ok()
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        None
    }
}

#[tauri::command]
#[allow(unused_variables)]
pub fn desktop_set_login_item<R: Runtime>(app: AppHandle<R>, on: bool) -> Result<(), String> {
    #[cfg(any(target_os = "macos", windows))]
    {
        use tauri_plugin_autostart::ManagerExt;
        let l = app.autolaunch();
        return if on { l.enable() } else { l.disable() }.map_err(|e| e.to_string());
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        Err(cavil_core::i18n::tr("这个系统还不支持开机自动启动", &[]))
    }
}

/// GitHub#397: the "close" key (macOS: the menu's ⌘W). The window decides what it closes: the
/// detail tab in front, or — none in front — itself, through `desktop_close_window`. A window that
/// is not showing has no tab in front to close: nothing is sent.
pub fn close_key<R: Runtime>(app: &AppHandle<R>) {
    let d = app.state::<Desktop>();
    d.record(json!({ "op": "closeKey" }));
    if main_visible(app) {
        d.push(json!({ "kind": "closeTab" }));
    }
}

/// The window asks to be closed the way its close button does it (macOS: it hides, see
/// `WindowEvent::CloseRequested` in lib.rs).
#[tauri::command]
pub async fn desktop_close_window<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let d = app.state::<Desktop>();
    d.record(json!({ "op": "closeWindow" }));
    if let Some(w) = app.get_webview_window("main") {
        w.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// GitHub#467: the top row of the window is the title bar on macOS (the page is drawn under it, the
/// system's title text is hidden, the three window buttons sit in the row — lib.rs). `overlay`:
/// the page has to leave room for those buttons and do the dragging itself; `fullscreen`: the
/// buttons are hidden, so is their room. Elsewhere the system's title bar stays: both false.
#[tauri::command]
pub async fn desktop_window_frame<R: Runtime>(app: AppHandle<R>) -> Value {
    let overlay = cfg!(target_os = "macos");
    let fullscreen = overlay && app.get_webview_window("main").and_then(|w| w.is_fullscreen().ok()).unwrap_or(false);
    json!({ "overlay": overlay, "fullscreen": fullscreen })
}

/// GitHub#467: a press on an empty part of the top row moves the window (macOS, where that row is the
/// title bar). Only this one window operation is offered to the page.
#[tauri::command]
#[allow(unused_variables)]
pub async fn desktop_start_drag<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    // a phone's window cannot be moved (GitHub#778); the page never asks there (no overlay title bar)
    #[cfg(desktop)]
    if let Some(w) = app.get_webview_window("main") {
        w.start_dragging().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// GitHub#467: a double click on an empty part of the top row zooms the window or puts it back, as a
/// double click on a macOS title bar does.
#[tauri::command]
pub async fn desktop_toggle_zoom<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let d = app.state::<Desktop>();
    d.record(json!({ "op": "toggleZoom" }));
    #[cfg(desktop)]
    if let Some(w) = app.get_webview_window("main") {
        let r = if w.is_maximized().map_err(|e| e.to_string())? { w.unmaximize() } else { w.maximize() };
        r.map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// GitHub#577: which system the app runs on, for the few places the window words or shows differently
/// ("macos" / "windows" / "other"). Test mode may name another one (CAVIL_CLIENT_TEST_SYSTEM), so the
/// suites can look at the Windows window on any machine.
#[tauri::command]
pub async fn desktop_system<R: Runtime>(app: AppHandle<R>) -> String {
    if let Some(s) = &app.state::<Desktop>().hooks.system {
        return s.clone();
    }
    system_name(std::env::consts::OS).to_string()
}

/// GitHub#777: what this device can do (crates/core/src/capabilities.rs), the list the window shows or
/// hides its device-bound parts by. Follows the system a test named (`desktop_system`), so the suites see
/// the Windows list on any machine.
#[tauri::command]
pub async fn desktop_capabilities<R: Runtime>(app: AppHandle<R>) -> cavil_core::capabilities::Capabilities {
    let os = match app.state::<Desktop>().hooks.system.as_deref() {
        Some("macos") => "macos",
        Some("windows") => "windows",
        Some(_) => "linux",
        None => std::env::consts::OS,
    };
    cavil_core::capabilities::for_os(os)
}

pub fn system_name(os: &str) -> &'static str {
    match os {
        "macos" => "macos",
        "windows" => "windows",
        _ => "other",
    }
}

/// GitHub#779: the window is done with background run `run` (`finished`: its round read through). The system's task is
/// completed (once: a run the system already ended, or an older one, completes nothing) and the next wake-up asked for.
#[tauri::command]
pub async fn desktop_background_done<R: Runtime>(app: AppHandle<R>, run: u64, finished: bool) -> bool {
    let d = app.state::<Desktop>();
    let ms = d.bg_started.lock().unwrap().remove(&run).map(|t| t.elapsed().as_millis() as u64);
    #[cfg(target_os = "ios")]
    let open = crate::apple::bg_done(run, finished);
    #[cfg(not(target_os = "ios"))]
    let open = false;
    d.record(json!({ "op": "bgDone", "run": run, "finished": finished, "open": open, "ms": ms }));
    if open {
        background_schedule(&app);
    }
    open
}

/// GitHub#779: the window's 「后台提醒」 setting (said at start and on every change): on asks iOS for wake-ups, off
/// takes them back. Where the device has no background reminder (`capabilities`), the window never says it.
#[tauri::command]
pub async fn desktop_set_background_refresh<R: Runtime>(app: AppHandle<R>, on: bool) {
    let d = app.state::<Desktop>();
    *d.bg_on.lock().unwrap() = Some(on);
    d.record(json!({ "op": "bgSetting", "on": on }));
    background_schedule(&app);
}

/// GitHub#957: who started the app — answers once that is known (crate::bg_refresh `launched_by`), however long it takes: the
/// window waits for it only so long. A phone's app only; anywhere else a person did.
#[tauri::command]
#[allow(unused_variables)]
pub async fn desktop_launch<R: Runtime>(app: AppHandle<R>) -> Value {
    #[cfg(target_os = "ios")]
    loop {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let front = match app.run_on_main_thread(move || {
            let _ = tx.send(crate::apple::in_front());
        }) {
            Ok(()) => rx.await.unwrap_or(false),
            Err(_) => false,
        };
        let open = crate::apple::RUNS.lock().unwrap().as_ref().and_then(|r| r.open_run());
        if let Some(v) = crate::bg_refresh::launched_by(front, open) {
            app.state::<Desktop>().record(json!({ "op": "launch", "said": v }));
            return v;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    #[cfg(not(target_os = "ios"))]
    json!({ "by": "person" })
}

/// GitHub#957: the tokens of this app's notifications in Notification Center; null = could not be read (then nothing whose
/// outcome is unknown is sent again). Only a phone's window asks.
#[tauri::command]
pub async fn desktop_delivered_tokens() -> Option<Vec<String>> {
    #[cfg(target_os = "ios")]
    {
        crate::apple::delivered_ids().await.map(|ids| tokens_of(&ids))
    }
    #[cfg(not(target_os = "ios"))]
    {
        None
    }
}

#[tauri::command]
pub async fn desktop_next_event<R: Runtime>(app: AppHandle<R>) -> (u64, Value) {
    let d = app.state::<Desktop>();
    d.next().await
}

/// GitHub#954: the page takes the event it was shown, before acting on it (`Desktop::next`).
#[tauri::command]
pub async fn desktop_claim_event<R: Runtime>(app: AppHandle<R>, id: u64) -> bool {
    // only a phone has background runs
    #[cfg(target_os = "ios")]
    let runs = &crate::apple::RUNS;
    #[cfg(not(target_os = "ios"))]
    let runs = &Mutex::new(None::<Runs<()>>);
    app.state::<Desktop>().claim(id, runs)
}

#[cfg(test)]
mod tests {
    use super::*;

    type Open = Mutex<Option<Runs<()>>>;

    /// background run 1, open, as the system's first wake-up leaves it
    fn one_run() -> std::sync::Arc<Open> {
        let runs = std::sync::Arc::new(Mutex::new(Some(Runs::default())));
        assert_eq!(runs.lock().unwrap().as_mut().unwrap().start(()).0, 1);
        runs
    }

    /// what the window's page does (src/backend/tauri.ts `nextEvent`): look at the next event, take it, then act on it
    async fn take_with(d: &Desktop, runs: &Open) -> Value {
        loop {
            let next = tokio::time::timeout(std::time::Duration::from_secs(2), d.next()).await;
            let (id, ev) = next.expect("an event within 2 s");
            if d.claim(id, runs) {
                return ev;
            }
        }
    }

    /// `take_with` where no background run plays a part
    async fn take(d: &Desktop) -> Value {
        take_with(d, &Mutex::new(None)).await
    }

    /// nothing is waiting: a page that asks is still waiting after a while
    async fn nothing_waits(d: &Desktop) -> bool {
        tokio::time::timeout(std::time::Duration::from_millis(50), d.next()).await.is_err()
    }

    /// a page's request that is waiting in the shell; the page itself is gone, so nobody will claim what it is answered
    async fn request_of_a_page_that_is_gone(d: &std::sync::Arc<Desktop>) -> tokio::task::JoinHandle<(u64, Value)> {
        let d2 = d.clone();
        let old = tokio::spawn(async move { d2.next().await });
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        assert!(!old.is_finished());
        old
    }

    fn wake(run: u64) -> Value {
        json!({ "kind": "backgroundRefresh", "run": run })
    }

    fn click() -> Value {
        json!({ "kind": "open", "key": "a#1", "url": "u1" })
    }

    #[tokio::test]
    async fn an_event_answered_to_a_page_that_is_gone_still_reaches_the_next_page_once() {
        for ev in [wake(1), click()] {
            let (d, runs) = (std::sync::Arc::new(Desktop::new(TestHooks::default())), one_run());
            let old = request_of_a_page_that_is_gone(&d).await;
            d.push(ev.clone());
            // the old request is answered first …
            assert_eq!(old.await.unwrap().1, ev);
            // … and only then does the new page ask
            assert_eq!(take_with(&d, &runs).await, ev);
            assert!(nothing_waits(&d).await);
        }
    }

    #[tokio::test]
    async fn a_new_page_waiting_next_to_the_old_ones_request_is_woken_too() {
        for ev in [wake(1), click()] {
            let (d, runs) = (std::sync::Arc::new(Desktop::new(TestHooks::default())), one_run());
            let old = request_of_a_page_that_is_gone(&d).await;
            let d2 = d.clone();
            let new = tokio::spawn(async move { take_with(&d2, &runs).await });
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            d.push(ev.clone());
            assert_eq!(new.await.unwrap(), ev);
            assert!(nothing_waits(&d).await);
            old.abort();
        }
    }

    #[tokio::test]
    async fn a_click_a_page_took_before_it_went_is_not_done_again_by_the_next_page() {
        let (d, runs) = (Desktop::new(TestHooks::default()), one_run());
        d.push(click());
        assert_eq!(take_with(&d, &runs).await, click());
        // that page never asks again; the next one gets what came after, nothing else
        d.push(wake(1));
        assert_eq!(take_with(&d, &runs).await, wake(1));
        assert!(nothing_waits(&d).await);
    }

    /// The two moments a run is over while its event still waits: the state changes first (apple.rs `expire` / `wake`),
    /// the shell hears of it only afterwards. A page taking the event right then must be refused.
    #[tokio::test]
    async fn a_background_run_that_is_over_cannot_be_taken_from_the_very_moment_it_ends() {
        for replaced in [false, true] {
            let (d, runs) = (std::sync::Arc::new(Desktop::new(TestHooks::default())), one_run());
            d.push(wake(1));
            let (shown, ev) = d.next().await;
            assert_eq!(ev, wake(1));
            d.push(click());
            // the system is ending the run (it holds the runs) as the page takes the event: the page has to wait for the outcome
            let mut held = runs.lock().unwrap();
            let (d2, runs2) = (d.clone(), runs.clone());
            let page = std::thread::spawn(move || d2.claim(shown, &runs2));
            std::thread::sleep(std::time::Duration::from_millis(50));
            assert!(!page.is_finished());
            if replaced {
                assert_eq!(held.as_mut().unwrap().start(()), (2, Some(())));
            } else {
                assert_eq!(held.as_mut().unwrap().expire(), Some((1, ())));
            }
            drop(held);
            // over, and nothing has told the shell yet: no newer event, no call of any kind
            assert!(!page.join().unwrap());
            // the click behind it is next; the run that is open can be taken
            assert_eq!(take_with(&d, &runs).await, click());
            if !replaced {
                assert_eq!(runs.lock().unwrap().as_mut().unwrap().start(()).0, 2);
            }
            d.push(wake(2));
            assert_eq!(take_with(&d, &runs).await, wake(2));
            assert!(nothing_waits(&d).await);
        }
    }

    #[tokio::test]
    async fn a_waiting_beat_is_not_queued_twice_and_clicks_keep_their_order() {
        let d = Desktop::new(TestHooks::default());
        d.push(json!({ "kind": "tick" }));
        d.push(json!({ "kind": "open", "key": "a#1", "url": "u1" }));
        d.push(json!({ "kind": "tick" }));
        d.push(json!({ "kind": "open", "key": "a#2", "url": "u2" }));
        assert_eq!(take(&d).await["kind"], "tick");
        assert_eq!(take(&d).await["key"], "a#1");
        assert_eq!(take(&d).await["key"], "a#2");
        // after the waiting beat was taken, a new one queues again
        d.push(json!({ "kind": "tick" }));
        assert_eq!(take(&d).await["kind"], "tick");
    }

    #[tokio::test]
    async fn only_the_newest_update_status_waits() {
        let d = Desktop::new(TestHooks::default());
        d.push(json!({ "kind": "update", "status": { "got": 1 } }));
        d.push(json!({ "kind": "tick" }));
        d.push(json!({ "kind": "update", "status": { "got": 2 } }));
        assert_eq!(take(&d).await["kind"], "tick");
        assert_eq!(take(&d).await["status"]["got"], 2);
        d.push(json!({ "kind": "update", "status": { "got": 3 } }));
        assert_eq!(take(&d).await["status"]["got"], 3);
    }

    #[tokio::test]
    async fn next_waits_for_a_later_push() {
        let d = std::sync::Arc::new(Desktop::new(TestHooks::default()));
        let d2 = d.clone();
        let waiter = tokio::spawn(async move { take(&d2).await });
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        d.push(json!({ "kind": "tick" }));
        let got = tokio::time::timeout(std::time::Duration::from_secs(2), waiter).await.expect("woken").unwrap();
        assert_eq!(got["kind"], "tick");
    }

    #[test]
    fn notification_ids_bring_the_item_back_and_never_repeat() {
        let d = Desktop::new(TestHooks::default());
        let a = d.notification_id(&json!({ "kind": "item", "key": "o/r#1", "url": "https://github.com/o/r/issues/1" }), None);
        let b = d.notification_id(&json!({ "kind": "item", "key": "o/r#1", "url": "https://github.com/o/r/issues/1" }), None);
        assert_ne!(a, b);
        let v: Value = serde_json::from_str(&a).unwrap();
        assert_eq!(v["key"], "o/r#1");
        assert_eq!(v["url"], "https://github.com/o/r/issues/1");
        let s: Value = serde_json::from_str(&d.notification_id(&json!({ "kind": "summary" }), None)).unwrap();
        assert!(s.get("key").is_none());
    }

    /// GitHub#522: an item's notifications are picked by the item their id names — every one about it,
    /// of this start and an earlier one — and nothing else: other items, the packaging check's, ids not ours
    #[test]
    fn ids_for_item_picks_every_notification_about_that_item_only() {
        let first = Desktop::new(TestHooks::default());
        let second = Desktop::new(TestHooks::default());
        let item = |k: &str| json!({ "kind": "item", "key": k, "url": "https://github.com/o/r/issues/1" });
        let a1 = first.notification_id(&item("o/r#1"), None);
        let b = first.notification_id(&item("o/r#2"), None);
        let a2 = first.notification_id(&item("o/r#1"), None);
        let a_earlier = second.notification_id(&item("o/r#1"), None);
        let other_repo = first.notification_id(&item("o/r2#1"), None);
        let summary = first.notification_id(&json!({ "kind": "summary" }), None);
        let ids = vec![a1.clone(), b.clone(), "not json".to_string(), a2.clone(), summary, "{\"key\":1}".to_string(), a_earlier.clone(), other_repo];
        assert_eq!(ids_for_item(&ids, "o/r#1"), vec![a1, a2, a_earlier]);
        assert_eq!(ids_for_item(&ids, "o/r#2"), vec![b]);
        assert!(ids_for_item(&ids, "o/r#3").is_empty());
        assert!(ids_for_item(&ids, "o/r#").is_empty());
    }

    /// GitHub#957: an id made from a kept token is the same in every start of the app, still brings its own item back, and is
    /// told from every other by the token
    #[test]
    fn an_id_from_a_kept_token_survives_a_restart_and_two_are_never_mixed_up() {
        let one = json!({ "kind": "item", "key": "o/r#1", "url": "https://github.com/o/r/issues/1" });
        let two = json!({ "kind": "item", "key": "o/r2#22", "url": "https://github.com/o/r2/pull/22" });
        let before = Desktop::new(TestHooks::default());
        let after = Desktop::new(TestHooks::default());
        let (a, b) = (before.notification_id(&one, Some("t1")), before.notification_id(&two, Some("t2")));
        assert_eq!(after.notification_id(&one, Some("t1")), a);
        assert_eq!(after.notification_id(&two, Some("t2")), b);
        // the same item reminded of twice: two notifications
        assert_ne!(before.notification_id(&one, Some("t3")), a);
        for (id, alert) in [(&a, &one), (&b, &two)] {
            let v: Value = serde_json::from_str(id).unwrap();
            assert_eq!((&v["key"], &v["url"]), (&alert["key"], &alert["url"]));
        }
        let center = vec![b.clone(), "not json".to_string(), before.notification_id(&json!({ "kind": "summary" }), None), a.clone()];
        assert_eq!(tokens_of(&center), vec!["t2", "t1"]);
        assert_eq!(ids_for_item(&center, "o/r#1"), vec![a]);
        assert_eq!(ids_for_item(&center, "o/r2#22"), vec![b]);
    }

    /// GitHub#369: a restart counts from 0 again, while a notification of the earlier start may still
    /// be in Notification Center — the same item's first notification of two starts must not share an id
    /// (a click takes back exactly the id it brings, so a shared one would take back both).
    #[test]
    fn notification_ids_differ_across_starts_of_the_app() {
        let item = json!({ "kind": "item", "key": "o/r#1", "url": "https://github.com/o/r/issues/1" });
        let first = Desktop::new(TestHooks::default());
        let second = Desktop::new(TestHooks::default());
        let a = first.notification_id(&item, None);
        let b = second.notification_id(&item, None);
        let (va, vb): (Value, Value) = (serde_json::from_str(&a).unwrap(), serde_json::from_str(&b).unwrap());
        // "did happen": both are the first notification of their start, about the same item
        assert_eq!(va["n"], 0);
        assert_eq!(vb["n"], 0);
        assert_eq!(va["key"], vb["key"]);
        assert_ne!(va["run"], vb["run"]);
        assert_ne!(a, b);
        // within one start the run stays the same; the packaging check's notification carries it too
        let c: Value = serde_json::from_str(&first.notification_id(&item, None)).unwrap();
        assert_eq!(c["run"], va["run"]);
        let s: Value = serde_json::from_str(&second.notification_id(&json!({ "kind": "summary" }), None)).unwrap();
        assert_eq!(s["run"], vb["run"]);
        assert_ne!(first.notification_id(&json!({ "kind": "summary" }), None), second.notification_id(&json!({ "kind": "summary" }), None));
    }

    /// GitHub#777: the list this build answers says what this build really does — the cfgs launch at
    /// login is compiled by (`desktop_login_item`) and the daemon note of Settings (Windows) agree with it
    #[test]
    fn the_capabilities_of_this_build_match_what_it_does() {
        let c = cavil_core::capabilities::for_os(std::env::consts::OS);
        assert_eq!(c.launch_at_login, cfg!(any(target_os = "macos", windows)));
        assert_eq!(c.self_update, cfg!(any(target_os = "macos", windows)));
        assert_eq!(c.local_daemon, !cfg!(windows));
        assert!(c.remote_daemon);
        assert!(!c.background_refresh);
        // GitHub#834: the window takes the zoom keys exactly where no 缩放 menu takes them (`app_menu`: macOS only)
        assert_eq!(c.zoom_keys, !cfg!(target_os = "macos"));
    }

    /// GitHub#577: the window is told one of three words; a test may name the system, only in test mode
    #[test]
    fn the_system_is_one_of_three_words_and_only_a_test_may_name_another() {
        assert_eq!(system_name("macos"), "macos");
        assert_eq!(system_name("windows"), "windows");
        assert_eq!(system_name("linux"), "other");
        assert_eq!(system_name(""), "other");
        let mut env = std::collections::HashMap::new();
        env.insert("CAVIL_CLIENT_TEST_SYSTEM".to_string(), "windows".to_string());
        assert_eq!(TestHooks::from_env(false, &env).system, None);
        assert_eq!(TestHooks::from_env(true, &env).system.as_deref(), Some("windows"));
        env.insert("CAVIL_CLIENT_TEST_SYSTEM".to_string(), "beos".to_string());
        assert_eq!(TestHooks::from_env(true, &env).system.as_deref(), Some("other"));
    }

    #[test]
    fn test_hooks_only_in_test_mode() {
        let mut env = std::collections::HashMap::new();
        env.insert("CAVIL_CLIENT_TEST_HIDE_ON_CLOSE".to_string(), "1".to_string());
        env.insert("CAVIL_CLIENT_TEST_NOTIFY_REFUSE".to_string(), "no".to_string());
        env.insert("CAVIL_CLIENT_TEST_TICK_MS".to_string(), "500".to_string());
        let off = TestHooks::from_env(false, &env);
        assert!(!off.hide_on_close && off.refuse.is_none() && off.tick_ms.is_none());
        let on = TestHooks::from_env(true, &env);
        assert!(on.hide_on_close);
        assert_eq!(on.refuse.as_deref(), Some("no"));
        assert_eq!(on.tick_ms, Some(500));
    }
}
