// Notifications, the Dock badge, launch at login and the sync beat, as the app
// logic sees them (GitHub#139 / #169). The shell implements them per OS
// (src-tauri/src/desktop.rs); the controller only decides *what* to show.
// None of this touches the GitHub credential.

import type { Capabilities, UpdateStatus } from '../shared/types';
import type { WindowFrame } from '../shared/ipc';

export type { UpdateStatus };

/**
 * What a notification is about; a click on an item notification opens that item. The app sends
 * only `item` since GitHub#251 (no start-up summary); `summary` stays for the packaging check's
 * test notification (`--notify-check`, src-tauri/src/lib.rs).
 */
export type Alert =
  | { kind: 'item'; key: string; url: string; title: string; body: string }
  | { kind: 'summary'; title: string; body: string };

/**
 * What the system did with one notification. `expired` (GitHub#779): handed over for a background run the system had
 * already ended — the shell did not show it, so it is sent again with the next round.
 */
export type Delivery = { ok: true } | { ok: false; error: string; expired?: true; /** GitHub#957: the system did not answer: shown or not is not known */ unknown?: true };

/** GitHub#957: who started the app: the system, for background run `run`, or a person (it is in front) */
export type Launch = { by: 'background'; run: number } | { by: 'person' };

/** Something the shell tells the window: time for a sync round, a notification was clicked, or the updater changed. */
export type DesktopEvent =
  /** `everyMs` (GitHub#324): the beat's own interval, when its keeper says it — timed rounds keep that gap */
  | { kind: 'tick'; everyMs?: number }
  | { kind: 'open'; key: string; url: string }
  | { kind: 'update'; status: UpdateStatus }
  /** the window came to the front / left it (GitHub#185: switching to the app reads the unread items) */
  | { kind: 'active' }
  | { kind: 'inactive' }
  /** GitHub#778: a phone's app came back to the foreground (it was in the background): a sync round now */
  | { kind: 'resumed' }
  /** GitHub#397: the shell's "close" key (macOS: the menu's ⌘W): the tab in front closes, or — none in front — the window */
  | { kind: 'closeTab' }
  /** GitHub#779: a phone's system woke the app in the background (run `run`): one round, then `backgroundDone` */
  | { kind: 'backgroundRefresh'; run: number };

export interface Desktop {
  /**
   * resolves with what the system did (macOS may refuse: not allowed in System Settings). `run` (GitHub#779): sent by
   * background run `run` — the shell shows it only while that run is still open, otherwise answers `expired`.
   * `token` (GitHub#957): what tells this notification from every other in the system's id — kept by the window, so a
   * later start of the app can ask whether it was shown (`deliveredTokens`)
   */
  notify(a: Alert, run?: number, token?: string): Promise<Delivery>;
  /** 0 clears the badge */
  setBadge(count: number): Promise<void>;
  /** take back this app's notifications still in Notification Center (GitHub#185) */
  clearNotifications(): Promise<void>;
  /**
   * GitHub#522: take back every notification about this item (`owner/repo#N`) still in Notification
   * Center, of this start of the app or an earlier one; notifications about other items stay
   */
  clearItemNotifications(key: string): Promise<void>;
  /** launch at login: on / off; null = this platform cannot */
  loginItem(): Promise<boolean | null>;
  setLoginItem(on: boolean): Promise<void>;
  /** the next event from the shell (waits until there is one; never rejects for "nothing yet") */
  nextEvent(): Promise<DesktopEvent>;
  /** the updater now; null = this build does not update itself */
  updateStatus(): Promise<UpdateStatus | null>;
  /** start a round now (returns at once; progress comes as `update` events) */
  checkUpdate(): Promise<void>;
  setAutoUpdate(on: boolean): Promise<void>;
  /** choose the update channel (kept); a check on it starts at once */
  setUpdateChannel(channel: 'stable' | 'dev'): Promise<void>;
  /** close the "ready" banner for `version` (kept) */
  dismissUpdate(version: string): Promise<void>;
  /** the "updated to `version`" notice was closed (kept) */
  dismissInstalledUpdate(version: string): Promise<void>;
  /** quit and start the new version (only once it is in place) */
  restartToUpdate(): Promise<void>;
  /** GitHub#397: close the window the way its close button does (macOS: it hides, the app keeps running) */
  closeWindow(): Promise<void>;
  /** GitHub#467: how the window's top row sits (macOS: it is the title bar — room for the window buttons, and the page moves the window) */
  windowFrame(): Promise<WindowFrame>;
  /** GitHub#467: a press on an empty part of the top row (macOS): the window follows the pointer */
  startDrag(): Promise<void>;
  /** GitHub#467: a double click on an empty part of the top row (macOS): zoom the window, or put it back */
  toggleZoom(): Promise<void>;
  /** GitHub#577: which system the app runs on (absent: an older shell or a test stand-in — treated as not Windows) */
  system?(): Promise<DesktopSystem>;
  /** GitHub#777: what this device can do (absent, or anything not exactly that shape: not said — every part shown as before) */
  capabilities?(): Promise<Capabilities>;
  /**
   * GitHub#779: background run `run` is done (`finished`: its round read through); the shell ends the system's task and
   * asks for the next wake-up. False: that run was not open any more (the system ended it first).
   */
  backgroundDone?(run: number, finished: boolean): Promise<boolean>;
  /** GitHub#779: the 「后台提醒」 setting, said at start and on every change (only where the device has it) */
  setBackgroundRefresh?(on: boolean): Promise<void>;
  /** GitHub#957: who started the app; answers once the shell knows (absent: a person, as on every desktop) */
  launch?(): Promise<Launch>;
  /** GitHub#957: the tokens of this app's notifications in Notification Center now; null = could not be read */
  deliveredTokens?(): Promise<string[] | null>;
}

/** GitHub#577: the systems the window words some things differently for */
export type DesktopSystem = 'macos' | 'windows' | 'other';

