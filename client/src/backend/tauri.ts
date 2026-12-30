// The app's transport to the back end: Tauri's IPC, one command (`backend`,
// src-tauri/src/lib.rs). Only loaded inside the Tauri window.
//
// The desktop side (notifications, Dock badge, launch at login, sync beat) is
// the shell's, not the back end's: separate commands (src-tauri/src/desktop.rs),
// none of which touches the credential.

import { invoke } from '@tauri-apps/api/core';
import type { Backend } from './backend';
import type { Desktop, DesktopEvent } from '../app/desktop';

export const tauriBackend: Backend = {
  call: (cmd, args = {}) => invoke('backend', { cmd, args }),
};

export const tauriDesktop: Desktop = {
  notify: (alert, run, token) => invoke('desktop_notify', { alert, run: run ?? null, token: token ?? null }),
  setBadge: (count) => invoke('desktop_badge', { count }),
  clearNotifications: () => invoke('desktop_clear_notifications'),
  clearItemNotifications: (key) => invoke('desktop_clear_item_notifications', { key }),
  loginItem: () => invoke('desktop_login_item'),
  setLoginItem: (on) => invoke('desktop_set_login_item', { on }),
  // GitHub#954: the shell shows an event, this page takes it, and only then acts on it: one shown to a page that is gone
  // stays for the next page, one taken is never shown again (src-tauri/src/desktop.rs `next`)
  nextEvent: async () => {
    for (;;) {
      const [id, ev] = await invoke<[number, DesktopEvent]>('desktop_next_event');
      if (await invoke<boolean>('desktop_claim_event', { id })) return ev;
    }
  },
  updateStatus: () => invoke('desktop_update_status'),
  checkUpdate: () => invoke('desktop_update_check'),
  setAutoUpdate: (on) => invoke('desktop_update_set_auto', { on }),
  setUpdateChannel: (channel) => invoke('desktop_update_set_channel', { channel }),
  dismissUpdate: (version) => invoke('desktop_update_dismiss', { version }),
  dismissInstalledUpdate: (version) => invoke('desktop_update_dismiss_installed', { version }),
  restartToUpdate: () => invoke('desktop_update_restart'),
  closeWindow: () => invoke('desktop_close_window'),
  windowFrame: () => invoke('desktop_window_frame'),
  startDrag: () => invoke('desktop_start_drag'),
  toggleZoom: () => invoke('desktop_toggle_zoom'),
  system: () => invoke('desktop_system'),
  capabilities: () => invoke('desktop_capabilities'),
  backgroundDone: (run, finished) => invoke('desktop_background_done', { run, finished }),
  setBackgroundRefresh: (on) => invoke('desktop_set_background_refresh', { on }),
  launch: () => invoke('desktop_launch'),
  deliveredTokens: () => invoke('desktop_delivered_tokens'),
};

/**
 * Tell the shell the window is up. true = this is the packaged-app smoke test: it reports and quits.
 * GitHub#778: `{ flow: 'signin', source }` = the simulator check (src/app/smoke.ts): start as usual,
 * go through the flow, report with `smokeDone`.
 */
export function mounted(detail: string): Promise<boolean | { flow: 'signin'; source: string }> {
  return invoke('mounted', { detail });
}

/** GitHub#778: the simulator check's flow ended (the shell reports and quits) */
export function smokeDone(ok: boolean, detail: string): Promise<void> {
  return invoke('smoke_done', { ok, detail });
}
