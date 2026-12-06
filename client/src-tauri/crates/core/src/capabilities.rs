// What this device can do (GitHub#777): the one list the window shows or hides its device-bound
// parts by — the local daemon section, launch at login, the app updating itself, the background
// reminder switch, the remote daemon section. The window never decides this from a system or device
// name of its own; it asks the shell (`desktop_capabilities`), which answers with `for_os`.
//
// `os` is a system name as Rust spells it (`std::env::consts::OS`: "macos", "windows", "linux",
// "ios", "android", …). The desktop answers are exactly what the app does today:
//   - local daemon: every desktop system except Windows (the daemon needs bash, tmux and a scheduler)
//   - launch at login: macOS and Windows (the autostart plugin, src-tauri/src/desktop.rs)
//   - updating itself: the systems the app is released for, macOS and Windows (src-tauri/src/lib.rs
//     reads `self_update` from here for that)
//   - remote daemon: every desktop system
//   - background reminder (the phone's system-woken refresh, GitHub#779): none of them — a desktop keeps
//     syncing with its window closed instead; iOS has it (src-tauri/src/bg_refresh.rs), Android not yet
//   - the icon's number counts 收件箱's 待我处理 (GitHub#778): a phone's home-screen icon is where a person
//     sees what waits on them; a desktop's Dock / taskbar number stays the unread count (GitHub#185)
//   - the zoom keys (Ctrl+= / Ctrl+- / Ctrl+0, GitHub#834) taken by the window itself: every desktop system
//     except macOS, whose 缩放 menu already takes ⌘= / ⌘- / ⌘0 (src-tauri/src/lib.rs `app_menu`, built on
//     macOS only) — the window taking them too would step twice. A phone does not zoom (GitHub#800)
// A phone or tablet (iOS, Android) runs no daemon, has no login items and is updated by its store:
// everything is off there until the sub-items that bring each part turn it on (the background reminder: on
// iOS since GitHub#779; the remote daemon: not yet).

use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    pub local_daemon: bool,
    pub launch_at_login: bool,
    pub self_update: bool,
    pub background_refresh: bool,
    pub remote_daemon: bool,
    pub inbox_badge: bool,
    pub zoom_keys: bool,
}

pub fn for_os(os: &str) -> Capabilities {
    match os {
        "macos" => Capabilities { local_daemon: true, launch_at_login: true, self_update: true, background_refresh: false, remote_daemon: true, inbox_badge: false, zoom_keys: false },
        "windows" => Capabilities { local_daemon: false, launch_at_login: true, self_update: true, background_refresh: false, remote_daemon: true, inbox_badge: false, zoom_keys: true },
        "ios" => Capabilities { local_daemon: false, launch_at_login: false, self_update: false, background_refresh: true, remote_daemon: false, inbox_badge: true, zoom_keys: false },
        "android" => Capabilities { local_daemon: false, launch_at_login: false, self_update: false, background_refresh: false, remote_daemon: false, inbox_badge: true, zoom_keys: false },
        // Linux and every other desktop system
        _ => Capabilities { local_daemon: true, launch_at_login: false, self_update: false, background_refresh: false, remote_daemon: true, inbox_badge: false, zoom_keys: true },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn every_system_says_what_it_does_today() {
        let row = |os: &str| serde_json::to_value(for_os(os)).unwrap();
        assert_eq!(row("macos"), json!({ "localDaemon": true, "launchAtLogin": true, "selfUpdate": true, "backgroundRefresh": false, "remoteDaemon": true, "inboxBadge": false, "zoomKeys": false }));
        assert_eq!(row("windows"), json!({ "localDaemon": false, "launchAtLogin": true, "selfUpdate": true, "backgroundRefresh": false, "remoteDaemon": true, "inboxBadge": false, "zoomKeys": true }));
        assert_eq!(row("linux"), json!({ "localDaemon": true, "launchAtLogin": false, "selfUpdate": false, "backgroundRefresh": false, "remoteDaemon": true, "inboxBadge": false, "zoomKeys": true }));
        assert_eq!(row("freebsd"), row("linux"));
        assert_eq!(row("ios"), json!({ "localDaemon": false, "launchAtLogin": false, "selfUpdate": false, "backgroundRefresh": true, "remoteDaemon": false, "inboxBadge": true, "zoomKeys": false }));
        assert_eq!(row("android"), json!({ "localDaemon": false, "launchAtLogin": false, "selfUpdate": false, "backgroundRefresh": false, "remoteDaemon": false, "inboxBadge": true, "zoomKeys": false }));
    }
}
