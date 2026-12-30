// App logic between the window and GitHub: login state, settings, sync
// rounds, cache. It runs in the window and never holds the GitHub credential:
// signing in, refreshing, signing out and every request that needs the
// credential go through the back end (src-tauri/crates/core, Rust), which
// signs requests for a session it names. No Electron / Tauri / Node imports —
// the unit tests drive it against the fake GitHub with the real Rust back end
// as a child process.

import { APP_KINDS, CAPABILITY_KEYS, DEFAULT_HAND_BACK, type AppKind, type Capabilities, type AppState, type BoardData, type CreateBoard, type CreateJob, type CreateWatch, type HandBackLabels, type Item, type ShortcutKeyResult, type ShortcutKeySpec, type ProjectChoices, type ProjectMeta, type SourceConfig, type SourceSnapshot, type SourceStatus, type SourceTimes, type SyncManual, type SyncStall, type SyncStep, type TallyDef, type ViewSettings } from '../shared/types';
import { normalizeTallies, TALLIES_SETTING } from '../shared/tallies';
import { ISSUE_CLOSE_REASONS, type DetailResult, type ItemDetail, type RepoAssignees, type RepoOptions, type WebIssueRequest, type WebIssueResult, type WriteAction, type WriteResult } from '../shared/actions';
import { isValidView, normalizeView, type ViewPatch } from '../shared/viewSettings';
import { normalizeMergePrefs, rememberMergeMethod } from '../shared/mergePrefs';
import { DEFAULT_THEME_SETTING, THEME_SETTING, normalizeThemeSetting, resolveTheme, windowScheme, type SystemScheme, type ThemeSetting } from '../shared/theme';
import { nestSaid, noteBackendLang, readSaid, saidText, t, tKey, zhKey, DEFAULT_LANG_SETTING, LANG_SETTING, normalizeLangSetting, preferredLanguages, resolveLang, setLang, type Lang, type Said } from '../shared/i18n';
import { normalizeAutopilotConfirm, normalizeBackgroundRefresh, normalizeClearAllOnActivate, normalizeGithubActivity, normalizeGithubActivityMarkRead, normalizeLaneFolds, normalizeMineFilter, normalizeNotifyScope, normalizeTableFolds, setFold, setLaneFold, setMineFilter } from '../shared/uiPrefs';
import { normalizeRepoOrder, reorderRepos } from '../shared/repoOrder';
import { changeKey, repairKeys, type CustomKeys } from '../renderer/shortcuts';
import { handOffCommentFor, normalizeHandoff, type Handoff } from '../shared/handoff';
import { pickHandoffTicks } from '../data/handoffTicks';
import { LABEL_EXISTS_CODE, labelJobOutcome, labelSpecs, permissionOf, pressBlocked, type LabelAttempt, type LabelJob, type LabelPermission, type LabelRole } from '../shared/labelSetup';
import { importView, pickView } from '../shared/viewImport';
import { WEB_DRAFT_MAX, WEB_DRAFT_SKEW_MS, issueOfToken, newIssueOnWeb, normalizeRepoName, normalizeWebDrafts, projectParam, webDraftOver, type ListedIssue, type WebDraft, type WebDraftBoard } from '../shared/webIssue';
import { itemKey, parseSource, sourceLabel } from '../shared/sources';
import { listedNow, moveTab, newestCopy, normalizeTabs, summarize, tabCheckDue, type StoredTab, type TabInfo, type TabSummary } from '../shared/tabs';
import { countRepos, type BoardRepoCount } from '../data/newIssueBoards';
import { clientIdKindProblem } from '../shared/appKind';
import { DEFAULT_GITHUB_APP_CLIENT_ID, DEFAULT_OAUTH_CLIENT_ID, FOLLOW_UP_SYNC_MS, REREAD_READ_LIMIT_MS, SYNC_INTERVAL_MS, WATCH_EVERY_MS, WATCH_FALLBACK_MS, WATCH_GAP_MS, WATCH_QUIET_TICKS } from '../shared/config';
import { Endpoints, GitHubClient, READ_RETRY_DELAYS_MS, ReadGate, backoffStep, sayFailure, type SyncLogLine } from '../data/github';
import { mergeSnapshots } from '../data/merge';
import { syncRound, type ViewerTag } from '../data/sync';
import { SendQueue } from '../data/sendQueue';
import { FULL_READ_EVERY_MS, type SourceCheck } from '../data/changeCheck';
import { writesEnabled } from '../data/board';
import { ActionRefused, CreateUnanswered, addLabel, closeStep, reopenStep, commentStep, createBoard, explainError, joinCreatedIssue, listAssignees, listRepoOptions, mergeStep, performAction, prepareSend, readItemRecords, readItemSnapshot, readSendEvidence, refusedForSure, relatedIssues, removeLabel, setCreatedField, createRepoLabel, readRepoInfo } from '../data/actions';
import { WATCH_LOOKS_MS, WATCH_VERIFY_MS, WATCH_VERIFY_TRIES, autoAddSurelyOff, judgeWatch, readCreatedBoards, watchActive, watchedValue, watchProblem, type BoardSighting } from '../data/autoJoin';
import {
  OP_AUTO_MS,
  OP_CHECK_DELAYS_MS,
  STUCK_MS,
  finishSteps,
  isOpKind,
  isOpRecord,
  needsRecords,
  opAfterRestart,
  opApplyRead,
  opCheckSteps,
  opActions,
  opDisposable,
  opDraftLeft,
  opLockOf,
  opNextAuto,
  opPermit,
  opPhase,
  opProveFromRecords,
  opProveFromSnapshot,
  opRedoAction,
  opResendStep,
  opText,
  opWithoutStale,
  type OpKind,
  type OpRecord,
  type OpSnapshot,
  type OpStep,
} from '../shared/ops';
import { fetchRawDetail, toDetail } from '../data/detail';
import { isSameTextMark, sameTextUnclear, type SameTextMark, isSendRecord, sendAfterRestart, sendDisposable, sendHolds, sendProve, sendQuiet, sendSlot, type SendAction, type SendRecord } from '../shared/sends';
import { addBlockedBy, postComment, readBlocked, readCandidate, readComments, readOpenCandidates, searchCandidates, type Candidate } from '../data/blocked';
import {
  DEFAULT_BLOCKED_LABELS,
  applyDone,
  confirmBlock,
  entryState,
  factsDiffer,
  factsOf,
  fingerprint,
  isOpComment,
  layerRows,
  latestRefs,
  latestNotBefore,
  lostRefs,
  markComment,
  parseRefQuery,
  planBlocked,
  rankByNumber,
  refKey,
  repauseAllowed,
  settledOf,
  type BlockedLabels,
  type BlockedRead,
  type Facts,
  type NumberSettled,
  type Pick as BlockedPick,
  type Ref,
} from '../shared/blocked';
import type { BlockedStart, BlockedStartResult, BlockedView, BlockedRefInfo, LabelRenameRequest } from '../shared/ipc';
import { applyClientRename, blockedLabelsFor, dropOverride, handBackFor, normalizeRepoLabels, REPO_LABELS_SETTING, type HandBackSlot, type RepoLabels } from '../shared/repoLabels';
import { FIELD_SLOT } from '../shared/repoLabels';
import { NAME_RE, pendingOf, renameActions, renameLockOf, renameLockText, renameSettled, undoableOf, type PendingRecord, type RenameAnswer, type RenameArgs, type RenameCmd, type RenameJob, type RenameState, type RenameWatch } from '../shared/labelRename';
import type { ConfigRead, DaemonStatus } from '../shared/daemon';
import { applyFreshItem, fetchItem, freshKey, freshViews, newerThan, type FreshItem } from '../data/itemRefresh';
import { contentToItem, nextSent, type SourcePage } from '../data/fetchSources';
import { markOf, mergeCopies, type LandMark } from '../data/landing';
import {
  MAX_EDITS,
  OBSERVE_FIRST_MS,
  OBSERVE_MS,
  afterRestart,
  applyAnswer,
  applyRead,
  applyReadFailure,
  editStatus,
  fieldId,
  fieldValue,
  isEditRecord,
  latestStamp,
  markSent,
  overlayItem,
  startEdit,
  type EditField,
  type EditRecord,
  type EditValue,
} from '../data/edits';
import { GitHubError } from '../data/github';
import { fetchReleaseImage } from '../data/releaseImage';
import { readProjectChoices } from '../data/projectChoices';
import { parseReleaseImage, type ImageResult } from '../shared/images';
import { proxyFetch, type Backend, type BackendInit, type FreshOut, type FreshResult, type GrantInfo } from '../backend/backend';
import { PendingTracker, itemAlertText } from '../data/pending';
import { normalizeDoneDays, validDoneDays, waitingOnMe, type InboxThread } from '../data/inbox';
import { ActivityTracker, COMMENT_READS_PER_ROUND, activityText, parseComment, parseThreads, threadWebUrl, type ActivityState, type CommentFacts, type Covering, type Thread } from '../data/notifications';
import { addDue, dueText, emptyReminders, prune as pruneRecord, readNumbers, readReminders, type Due, type Known, type Numbers, type Part, type Reminders } from '../data/reminders';
import type { Alert, Delivery, Desktop, DesktopEvent, Launch, UpdateStatus } from './desktop';
import type { WindowFrame } from '../shared/ipc';

/** sign-out reasons (keys: shown through tKey in the window's language) */
export const REASON_REVOKED = zhKey('GitHub 凭据已失效（可能被撤销或已过期），请重新登录');
export const REASON_REFRESH_ENDED = zhKey('登录已到期，GitHub 不再接受续期，请重新登录');
/** the back end refreshes this long before the access token expires (src-tauri/crates/core/src/engine.rs) */
/**
 * GitHub#270: the one way the offline flag is written. The flag and its reason travel together,
 * and "not offline" never keeps a reason — whichever way the round left offline (GitHub answered
 * with an error, the refresh failed for another reason, everything worked).
 */
export function offlineFields(offline: boolean, reason: string | null): { offline: boolean; offlineReason: string | null } {
  return { offline, offlineReason: offline ? reason || null : null };
}

export const REFRESH_MARGIN_MS = 5 * 60_000;
/** GitHub#374: a source waiting to be read again is read by a round that starts at most this much before its time */
export const RETRY_SLACK_MS = 10_000;

/** GitHub#713: one activity reminder of a round (`session`: the sign-in it belongs to). */
interface ActivityAlert {
  key: string;
  session: number;
  /** GitHub#957: the activity number its read began under (a phone's; a desktop's never moves) */
  n: number;
  /** … and of 「后台提醒」 when its round began (`RoundReads.front` says whether it counts) */
  bg: number;
  /** the sources it reminds through, each as the addition it was (re-checked right before it goes out) */
  ctx: NoticeContext;
  url: string;
  title: string;
  body: string;
}

/** GitHub#957: one round's reads as a phone compares them. */
interface RoundReads {
  /** the sources read whole or confirmed unchanged */
  read: string[];
  /** … by the latest round alone (`read` may hold those of several while nobody said who started the app) */
  confirmed: string[];
  /** the pending rule's number when the reading began */
  n: number;
  /** … and 「后台提醒」's */
  bg: number;
  /**
   * whose reading it is, fixed when it began: a person's in front (true), a background run's (false); null = nobody had
   * said who started the app, which their answer decides. Opening the app meanwhile does not make a run's reading the front's.
   */
  front: boolean | null;
  viewer: string | null;
  activity: Map<string, ActivityAlert>;
  at: number;
}

/** What a queued notification was decided on (see Controller.noticeContext). */
interface NoticeContext {
  label: number;
  sources: (readonly [string, number])[];
}

/** GitHub#324: what the sync beat and its alarm need of a clock */
export interface SyncTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

const REAL_TIMERS: SyncTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
};

export interface ControllerDeps {
  backend: Backend;
  endpoints: Endpoints;
  now?: () => number;
  syncIntervalMs?: number;
  /**
   * GitHub#324: after a stretch of syncing that ran over a beat, a timed round starts no sooner
   * than this long after it ended. Default: the beat's own interval (what the shell says with its beat, else `syncIntervalMs`).
   */
  syncGapMs?: number;
  /** GitHub#324: the timers behind the window's beat and the alarm of a timed round (tests: a clock moved by hand) */
  timers?: SyncTimers;
  /** how long after the last successful change one more sync round runs (tests shorten / lengthen it) */
  followUpSyncMs?: number;
  /**
   * GitHub#261: each source is read in full at least this often; in between, a round whose change
   * check finds nothing changed keeps the previous snapshot. 0 = no change check (every round reads
   * every source in full). Default FULL_READ_EVERY_MS.
   */
  fullReadEveryMs?: number;
  /** GitHub#545: a board read by changes is read in full at least this often (default BOARD_FULL_READ_EVERY_MS); tests shorten it */
  boardFullReadEveryMs?: number;
  /**
   * GitHub#374: the sync asks a read that failed for a temporary reason again after each of these
   * waits (default READ_RETRY_DELAYS_MS); [] = never. Tests shorten them.
   */
  readRetryDelaysMs?: number[];
  /** tests only: how the sync waits before asking a failed read again (default: a real timer) — GitHub#584 */
  readRetrySleep?: (ms: number) => Promise<void>;
  /** tests only: a round's read is in and its change-check records were dealt with (`dropped`: the round had been given up on) */
  afterRoundRead?: (dropped: boolean) => void;
  /** built-in OAuth Client ID (tests inject their own; production uses the constant) */
  defaultClientId?: string;
  /** built-in GitHub App Client ID ('' = none, which is production today) */
  defaultGithubAppClientId?: string;
  /** notifications, Dock badge, launch at login, sync beat (none: nothing is shown, the counting still runs) */
  desktop?: Desktop;
  /** GitHub#471: the system's preferred languages, for "跟随系统" (tests simulate a system; default: the window's) */
  languages?: () => readonly string[];
  /** GitHub#516: the system's light / dark, for "跟随系统" (tests simulate a system; default: the window's media query) */
  scheme?: SystemScheme;
  /** GitHub#229: how long an older unanswered change is watched for, and the first re-read of it (tests shorten them) */
  observeMs?: number;
  observeFirstMs?: number;
  /** GitHub#250: how long a succeeded operation waits for its re-read before the manual unlock is offered (tests shorten it) */
  opStuckMs?: number;
  /** GitHub#359: the automatic checks of a step whose answer never came, after the one made at once (tests shorten them; [] = that one only) */
  opCheckDelaysMs?: readonly number[];
  /** GitHub#359: how long after its start an operation may still send its remaining steps by itself (tests shorten it) */
  opAutoMs?: number;
  /** GitHub#258: when the boards not ticked are looked at after a create (ms after it), and the check after a write (tests shorten them) */
  watchLooksMs?: number[];
  watchVerifyMs?: number;
}

/** GitHub#229: the row of the snapshot table that holds the changes not yet confirmed (not a source). */
export const EDITS_KEY = '__edits__';
/** GitHub#250: the row of the snapshot table that holds the close / merge / autopilot / hand-back operations (not a source). */
export const OPS_KEY = '__ops__';
/** GitHub#489: the row of the snapshot table that holds the replies / edits / ticked boxes (shared/sends.ts; not a source). */
export const SENDS_KEY = '__sends__';
/** GitHub#250: the operations started from the window: one action of one of the five kinds */
export type OpAction = Extract<WriteAction, { kind: OpKind }>;
/** GitHub#229: how many item details are kept for a fast re-open (this run only, never on disk). */
export const DETAIL_CACHE_SIZE = 50;
/** GitHub#395: release attachment images fetched at once, and how much of them is kept (characters of data: addresses, ~36 MB of files) */
export const IMAGE_FETCHES = 4;
export const IMAGE_CACHE_CHARS = 48 * 1024 * 1024;
/** GitHub#328: how many of one round's newly pending items have their detail read ahead (the rest is read when opened). */
export const PREFETCH_PER_ROUND = 10;

/**
 * GitHub#229: what the notice of a created issue says, from every board it is still not
 * finished on (code review rounds 2–3: one list kept across retries; a joined board never
 * hides a field that failed on it, a later retry of another board never drops it). null =
 * nothing left: the notice goes.
 */
export function createNotice(number: number, boards: CreateBoard[], labelsNote = '', watch: CreateWatch[] = []): string | null {
  const missing = boards.filter((b) => b.state === 'missing');
  const fields = boards.filter((b) => b.state === 'fieldsFailed');
  const parts: string[] = [];
  // GitHub#245: labels GitHub dropped come first — the issue may not be handed to the agent at all
  if (labelsNote) parts.push(labelsNote);
  const named = (list: CreateBoard[]) => list.map((b) => t('「{board}」（{why}）', { board: b.title, why: b.reason })).join(t('、'));
  if (missing.length) parts.push(t('没能加入看板 {boards}', { boards: named(missing) }));
  if (fields.length) parts.push(t('已加入看板但字段没设上 {boards}，请在详情里手动设置', { boards: named(fields) }));
  // GitHub#258: boards not ticked that took it in by themselves and were not (surely) set
  for (const w of watch) {
    const t = watchProblem(w);
    if (t) parts.push(t);
  }
  return parts.length ? t('issue #{number} 已建好，但{problems}', { number, problems: joinSemi(parts) }) : null;
}

/** pieces said one after the other (Chinese: joined by '；') */
function joinSemi(parts: string[]): string {
  return parts.length ? parts.reduce((a, b) => t('{a}；{b}', { a, b })) : '';
}

/**
 * After a retry of the missing boards: each board the retry worked on takes its new state
 * (joined and set → gone; joined, field refused → fieldsFailed; still refused → missing with
 * the new reason); every other board keeps what it had.
 */
export function mergeRetry(boards: CreateBoard[], results: Map<string, CreateBoard | null>): CreateBoard[] {
  return boards.flatMap((b) => (results.has(b.projectKey) ? (results.get(b.projectKey) ? [results.get(b.projectKey)!] : []) : [b]));
}

/** GitHub#899: what a created issue is to carry on one board (null = nothing to set) */
type BoardWant = { iterationId: string | null; status: string | null };
/**
 * What came of finishing it there. `gone`: its claim ended (another account, the source removed); `unsure`: no
 * clear answer — `on` says whether it is known to be on the board, `want` what is still open.
 */
type FillResult =
  | { state: 'done' }
  | { state: 'gone' }
  | { state: 'missing'; why: string }
  | { state: 'fieldsFailed'; why: string; want: BoardWant }
  | { state: 'unsure'; on: boolean; why: string; want: BoardWant };

/** The four kinds of change shown before GitHub confirms them (GitHub#229). */
type FieldAction = Extract<WriteAction, { kind: 'addLabel' | 'removeLabel' | 'addAssignee' | 'removeAssignee' | 'setMilestone' | 'setStatus' | 'setIteration' }>;
function isFieldAction(a: WriteAction): a is FieldAction {
  return a.kind === 'addLabel' || a.kind === 'removeLabel' || a.kind === 'addAssignee' || a.kind === 'removeAssignee' || a.kind === 'setMilestone' || a.kind === 'setStatus' || a.kind === 'setIteration';
}

/** where each kind's Client ID override is saved ('oauthClientId' predates the choice and keeps its name) */
const CLIENT_ID_SETTING: Record<AppKind, string> = { oauth: 'oauthClientId', 'github-app': 'githubAppClientId' };

/**
 * A Project added and not yet imported: its saved web view is applied after
 * its first complete read. `touched` = settings the user changed meanwhile;
 * those keep the user's value (top-level keys, `table.<key>` for the table).
 */
interface PendingImport {
  sourceKey: string;
  view?: number;
  touched: string[];
}
const PENDING_IMPORTS = 'pendingImports';
/** its own key, not part of the view settings: importing a Project's web view must not touch it */
const MERGE_PREFS = 'mergePrefs';
/** GitHub#231: their own keys too, for the same reason */
const TABLE_FOLDS = 'tableFolds';
/** GitHub#297: folded board swimlanes, its own key for the same reason */
const LANE_FOLDS = 'laneFolds';
/** GitHub#689: 「只看我的」, its own key for the same reason (one for the whole window, not per view) */
const MINE_FILTER = 'mineFilter';
const AUTOPILOT_CONFIRM = 'autopilotConfirm';
/** GitHub#487: the shortcut keys changed on this machine, its own key (an imported view never touches it) */
const SHORTCUT_KEYS = 'shortcutKeys';
/** GitHub#434: the two settings of "等前置…" */
const BLOCKED_LABELS = 'blockedLabels';

/** GitHub#752: what was saved under INBOX_OPENED: item key -> a finite time; anything else is dropped */
function normalizeInboxOpened(raw: unknown): Record<string, number> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter(([k, v]) => k.includes('#') && typeof v === 'number' && Number.isFinite(v)));
}

/** the waiting label is the one setting of GitHub#429 (handBack.blocked); this setting keeps the other flow labels */
function normalizeBlockedLabels(raw: unknown, blocked: string): BlockedLabels {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<BlockedLabels>;
  return { blocked, flow: typeof r.flow === 'string' && r.flow.trim() ? r.flow.trim() : DEFAULT_BLOCKED_LABELS.flow };
}
const CLEAR_ALL_ON_ACTIVATE = 'clearAllOnActivate';
/** GitHub#779: a phone's 「后台提醒」, kept on this device */
const BACKGROUND_REFRESH = 'backgroundRefresh';
/** GitHub#957: a phone's reminder record (data/reminders.ts): a row of the snapshot table, like EDITS_KEY … */
export const REMINDERS_KEY = '__reminders__';
/** … and the numbers it is judged by: a setting, saved before the change they stand for */
export const REMINDER_NUMBERS = 'reminderNumbers';
/** GitHub#957: a phone's first read waits this long to learn who started the app; then it goes on from the cache and reminds of nothing yet */
const LAUNCH_WAIT_MS = 2000;
/** GitHub#957: a run told late takes over what the start read only this long after: the system gives a run about 30 s */
const LAUNCH_READ_MS = 60_000;
/** GitHub#545: reads of changes failing this many rounds in a row: the source is read in full */
const DELTA_FAILS_MAX = 3;
/** GitHub#373: which pending items remind ('all' / 'mine'), kept on this machine */
const NOTIFY_SCOPE = 'notifyScope';
/** GitHub#713: also remind of GitHub's own "和我有关" activity (the notification inbox); off unless switched on (GitHub#767) */
const GITHUB_ACTIVITY = 'githubActivity';
/** GitHub#713: opening an item in the app marks its GitHub notification read; off unless switched on */
const GITHUB_ACTIVITY_MARK_READ = 'githubActivityMarkRead';
/** GitHub#713: the inbox address read each round (participating = mentioned, author, commented, asked, assigned) */
const ACTIVITY_PATH = '/notifications?participating=true&per_page=50';
/** GitHub#713: the gap between two inbox reads when GitHub does not say (it says 60 s, measured 2026-11-26) */
const ACTIVITY_POLL_SECS = 60;
/** GitHub#752: 「最近完成」's days, kept on this machine */
const DONE_DAYS = 'doneDays';
/**
 * GitHub#752: the items opened in the app while a GitHub notification of theirs was unread (key -> GitHub's time of
 * the opening): such a thread leaves 「收件箱」 until it has newer activity. Kept on this machine; an entry goes once
 * the item has no unread thread left, so the record never grows past the inbox.
 */
const INBOX_OPENED = 'inboxOpened';
const REPO_ORDER = 'repoOrder';
const NEW_ISSUE_HANDOFF = 'newIssueHandoff';
/** GitHub#899: the repository of the last issue made from here */
const LAST_ISSUE_REPO = 'lastIssueRepo';
/** GitHub#899: new-issue pages opened on GitHub and not settled yet (shared/webIssue.ts) */
const WEB_DRAFTS = 'webIssueDrafts';
/** GitHub#899: pages of a repository's newest issues one look goes through at most (100 each) */
const WEB_DRAFT_PAGES = 10;
/** GitHub#397: the open detail tabs (order, what each last showed) */
const TABS = 'tabs';
/** how many re-read items no source carries are kept for opening in a tab */
const LOOSE_ITEMS = 20;

/** a value as JSON with every object's keys sorted (the back end may keep them in another order) */
function canon(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));
}

/**
 * The settings, as the window sees them: read once at start, every change
 * applied here at once and written through to the back end in call order.
 */
class Settings {
  private values: Map<string, unknown>;
  private writes: Promise<unknown> = Promise.resolve();
  constructor(
    private readonly backend: Backend,
    init: Record<string, unknown>,
  ) {
    this.values = new Map(Object.entries(init));
  }
  getSetting<T>(k: string, fallback: T): T {
    return this.values.has(k) ? (this.values.get(k) as T) : fallback;
  }
  setSetting(k: string, v: unknown): void {
    this.values.set(k, v);
    this.enqueue(() => this.backend.call('setSetting', { key: k, value: v }));
  }
  /** GitHub#569: like setSetting, and say whether the back end took it (false: refused, or no answer) */
  setChecked(k: string, v: unknown): Promise<boolean> {
    this.values.set(k, v);
    return this.enqueue(() => this.backend.call('setSetting', { key: k, value: v })).then(
      () => true,
      () => false,
    );
  }
  /** GitHub#957: several at once — the back end writes all of them or none. False: refused, or no answer */
  setTogether(values: Record<string, unknown>): Promise<boolean> {
    for (const [k, v] of Object.entries(values)) this.values.set(k, v);
    return this.enqueue(() => this.backend.call('setSettings', { values })).then(
      () => true,
      () => false,
    );
  }
  /** the back end already wrote it (sign-in / sign-out): mirror only */
  mirror(k: string, v: unknown): void {
    this.values.set(k, v);
  }
  deleteSnapshot(key: string): void {
    this.enqueue(() => this.backend.call('deleteSnapshot', { key }));
  }
  enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.writes.then(fn);
    this.writes = p.catch(() => undefined);
    return p;
  }
  /** resolves once every write queued so far has been answered */
  flushed(): Promise<void> {
    return this.writes.then(() => undefined);
  }
}

/** One sync round as `restartSync` sees it (GitHub#217). */
interface SyncRun {
  /** aborts when the round is dropped: no further request goes out */
  signal: AbortSignal;
  /** true only while the round reads GitHub, the one stretch a restart may cut */
  reading: boolean;
  drop(): void;
  /** GitHub#755: the refresh by hand this round does (taken when it starts reading GitHub); null = none */
  hand: Hand | null;
}

/**
 * GitHub#808: what a round's landings — each page, each source read whole — go by: the session and the
 * account the cache was bound to at the round's start, and whether the round still owns the state.
 */
interface LandCtx {
  run: SyncRun;
  session: number;
  /** the round's stamp: every read of it went out after it (also its mark's `round`) */
  issuedAt: number;
  /** the account the cache was bound to before anything was read: the back end writes only while it still is */
  login: string;
  /** when the round started (the read time of a source's first, partial snapshot) */
  startedAt: number;
  /** the round was not dropped, and the session is the round's */
  live: () => boolean;
  /** the source is still the very addition the round started with */
  current: (key: string) => boolean;
  /** the page writes started (the round's end waits for them) */
  writes: Promise<unknown>[];
  /** writes in flight: the round is saving, not reading (the watch never cuts a save) */
  storing: number;
  /** the round is still reading its sources (after the last write it is again, until then) */
  inRead: boolean;
  /** the first page write that failed (the round's end reports it, as it reports a source's) */
  writeFailed: { reason: string; error?: unknown } | null;
  /** per source: the items its pages really landed (written and shown) — the one count "已更新 N 条" says */
  committed: Map<string, Set<string>>;
  /** per source: its page writes started (a failed source's count waits for them) */
  sourceWrites: Map<string, Promise<unknown>[]>;
}

/**
 * GitHub#755: the read time of one refresh by hand. It runs only while its round reads GitHub
 * (`resume` … `pause`): the steps in between — confirming the account, saving what was read — are
 * never cut and never counted, and a read that starts again goes on with what is left (an auth
 * retry of the round included), never with a fresh limit. Used up = `signal` aborts.
 */
class ReadBudget {
  private readonly abort = new AbortController();
  readonly signal = this.abort.signal;
  private left: number;
  private since: number | null = null;
  private timer: unknown = null;
  private closed = false;
  constructor(
    limitMs: number,
    private readonly timers: SyncTimers,
    private readonly now: () => number,
  ) {
    this.left = limitMs;
  }
  resume(): void {
    if (this.closed || this.signal.aborted || this.since !== null) return;
    this.since = this.now();
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      this.since = null;
      this.left = 0;
      this.abort.abort();
    }, Math.max(0, this.left));
  }
  pause(): void {
    if (this.since === null) return;
    this.left = Math.max(0, this.left - (this.now() - this.since));
    this.since = null;
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = null;
  }
  /** its refresh is answered: it never runs again */
  close(): void {
    this.pause();
    this.closed = true;
  }
}

/** GitHub#755: one refresh by hand — its read time, and the answer `restartSync` waits for */
interface Hand {
  budget: ReadBudget;
  done: Promise<void>;
  /** the refresh is answered (its round's result is in, or it will never be): idempotent */
  settle(): void;
  settled: boolean;
  /** asked for while a round ran: it queued one more round (taken back when the round running takes it over) */
  queued: boolean;
}

/** GitHub#448: how long the picker reuses a repository's complete list of open items */
const OPEN_CACHE_MS = 60_000;

export class Controller {
  private state: AppState;
  private snapshots = new Map<string, SourceSnapshot>();
  /**
   * GitHub#261: the change check's records, per source, valid for one sign-in session and one
   * addition of the source (`epoch`); each vouches only for the snapshot whose fetchedAt is its
   * `snapshotAt`. Memory only: a restart, sign-out or another account starts with full reads.
   */
  private checks = new Map<string, { epoch: number; check: SourceCheck }>();
  private checksSession: number | null = null;
  /**
   * GitHub#374: the sync's reads go through this gate — rate limited = no read until GitHub's
   * reset time, across rounds. Of one session: another account starts with it open.
   */
  private readGate: ReadGate;
  /** GitHub#516: the system's light / dark (followed for as long as the window lives) */
  private scheme: SystemScheme;
  /** GitHub#374: per source (as the addition `epoch`), its failures in a row and when it is read again automatically */
  private failures = new Map<string, { count: number; since: number; nextAt: number | null; epoch: number }>();
  /** the session the gate and the failures belong to */
  private readsSession: number | null = null;
  /** GitHub#545 / #558: every request of the sync goes through this queue — one at a time */
  private sendQueue = new SendQueue();
  /** GitHub#545: who the credential belongs to, with the version tag of the answer (REST /user; a 304 costs nothing); of `readsSession` */
  private viewerTag: ViewerTag | null = null;
  /** GitHub#545: per source (as the addition `epoch`), reads of changes that failed in a row; 3 = read in full next */
  private deltaFails = new Map<string, { epoch: number; count: number }>();
  /** GitHub#261: refresh by hand asked for a full read: the next round to start ignores the records */
  private fullReadNext = false;
  /** signed in, as the back end last said (it holds the credential, this side never does) */
  private signedIn = false;
  private listeners = new Set<(s: AppState) => void>();
  private syncing: Promise<void> | null = null;
  private resync = false;
  /** GitHub#755: a call other than a refresh by hand asked for that one more round (a refresh taken over by the round running gives up only its own) */
  private resyncOthers = false;
  /** the round in flight (GitHub#217): a restart may drop it, but only while it is reading GitHub */
  private round: SyncRun | null = null;
  private loginRun = 0;
  /**
   * Cancels sent to the back end, in order. A new sign-in waits for them: commands to the back
   * end run side by side, so a cancel that arrived after the next `loginBegin` would end that
   * new attempt instead of the old one.
   */
  private loginCancels: Promise<unknown> = Promise.resolve();
  /** the back end's number for the sign-in attempt in progress (a cancel names it) */
  private pendingRun: number | null = null;
  private timer: unknown = null;
  // ---- GitHub#324: timed rounds keep a gap ----
  // Three things are remembered, and only `timedSync`, `syncNow` and `resetTimed` touch them:
  /** a beat came while syncing ran: that stretch outlasted the beat, so a gap follows it */
  private timedSwallowed = false;
  /** the earliest moment a timed round may start: when such a stretch went idle + the gap; null = at once */
  private timedDueAt: number | null = null;
  /** at most one: set for `timedDueAt`, in the session it was set in */
  private alarm: { handle: unknown; at: number; session: number } | null = null;
  /** the gap, as last told (a beat of the shell carries its interval) */
  private timedGapMs: number;
  private readonly timers: SyncTimers;
  // ---- GitHub#733: the window's watch over syncing (see watchTick) ----
  private watchTimer: unknown = null;
  /** when the watch last woke (null: not yet since it started) */
  private lastWatchAt: number | null = null;
  /** wakes in a row that saw syncing and no progress */
  private watchQuiet = 0;
  /** an answer from the back end came while syncing, since the watch last woke */
  private progressSeen = false;
  /** the round running now (null: none) and its last progress */
  private roundStartedAt: number | null = null;
  private lastProgressAt: number | null = null;
  /** the step the round running now is at */
  private step: SyncStep = 'renew';
  /** GitHub#755: a refresh by hand no round has taken yet (the next round to read GitHub takes it) */
  private handNext: Hand | null = null;
  /** when a timed round was last asked for (the shell's beat, the window's timer, or the watch itself) */
  private lastTimedAskAt: number | null = null;
  /**
   * GitHub#324: per source, the latest round that read it in full or was told by GitHub's change
   * check that nothing changed. Never before the snapshot's own time; a failed round leaves it.
   * Not stored: after a restart it is the snapshot's time again (older, never newer, than the truth).
   */
  private checkedAt = new Map<string, number>();
  /** the one sync round queued after the last successful change (GigleAI/cavil-loop#177) */
  private followUp: unknown = null;
  /** bodies / comments with a box being ticked right now: one read-change-write each at a time (GitHub#193) */
  private tasksInFlight = new Set<string>();
  /**
   * GitHub#832: ticked boxes of an item on their way through `act` (by item), and the detail-read number a
   * cached detail must pass to show the last tick that got its answer (a read started before that answer
   * may hold the box as it was) — the tick list a hand-over sends is taken only from a detail that does.
   */
  private ticksInFlight = new Map<string, number>();
  private tickFloor = new Map<string, number>();
  /** the back end's session: bumps on every login / logout, a round started in another session is dropped */
  private session = 0;
  /** the last sign-out applied here (a refresh ending the sign-in can be reported by several callers) */
  private signedOutAt = -1;
  /** per source key, bumps on every add / remove: a round only writes a source added before it started */
  private epochs = new Map<string, number>();
  private epochSeq = 0;
  private readonly cache: Settings;
  private readonly backend: Backend;
  private readonly now: () => number;

  private readonly defaultClientIds: Record<AppKind, string>;
  /** items carrying the pending label: notifications, badge and summary all come from here (GitHub#139) */
  private readonly pending: PendingTracker;
  private focusSeq = 0;

  // ---- GitHub#397: detail tabs ----
  /** the open tabs in order, with what each last showed (kept on this machine under TABS) */
  private tabList: StoredTab[] = [];
  /** items no complete read carries, as their own check last read them (this run only) */
  private tabOwn = new Map<string, Item>();
  /** when such an item's own check last answered (this run only; a failed check leaves it) */
  private tabChecked = new Map<string, number>();
  /** the next round's end checks every such item, also an ended one checked a moment ago (refresh by hand) */
  private tabsForce = false;
  private tabsChecking: Promise<void> | null = null;
  /** items this run re-read that no source carries, newest last (so that such an item can be opened in a tab) */
  private looseItems = new Map<string, Item>();
  private closeTabSeq = 0;
  private eventsRunning = false;

  // ---- GitHub#229 ----
  /** changes shown before GitHub confirmed them, one per field (see data/edits.ts); stored in the snapshot table under EDITS_KEY */
  private edits = new Map<string, EditRecord>();
  /** the EDITS_KEY row exists on disk (an empty set deletes it instead of writing it) */
  private editsStored = false;
  private editSeq = 0;
  /** the last stamp handed out: stamps only ever grow, so "sent after" never ties */
  private stampAt = 0;
  /** one chain per item: its changes go out one after the other, in the order they were made */
  private itemQueues = new Map<string, Promise<unknown>>();
  /** the watch re-reads of a record (cleared when it ends) */
  private editTimers = new Map<string, ReturnType<typeof setTimeout>[]>();
  /** GitHub#258: the waits of the watched boards of new issues */
  private watchTimers = new Set<ReturnType<typeof setTimeout>>();
  /** GitHub#899: see WEB_DRAFTS */
  private webDrafts: WebDraft[] = [];
  private webDraftsBusy = false;
  /** details read in this run, newest last (re-opening shows the last one while the new read is on its way) */
  private detailCache = new Map<string, { detail: ItemDetail; read: number }>();
  /** every detail read takes the next number when it starts: a read that lands after a later-started one of its item is not kept */
  private detailReads = 0;
  /**
   * GitHub#726: the board catch-up a detail read started, per session and item (one at a time per
   * item), with the newest version a detail read of it has seen meanwhile (`want`)
   */
  private detailCatchUps = new Map<string, { run: Promise<void>; want: string }>();
  /** GitHub#395: release attachment images fetched with the sign-in, `session \n address` → data: address */
  private images = new Map<string, string>();
  private imageChars = 0;
  private imageFlights = new Map<string, Promise<ImageResult>>();
  private imageLimit: { session: number; until: number } | null = null;
  private imageRunning = 0;
  private imageWaiters: (() => void)[] = [];
  /**
   * GitHub#328: newly pending items whose detail is read ahead, so a clicked notification shows
   * it at once. Each with what its notification was decided on, the session it was queued in, and
   * `after`: the calls to the shell of its own round (its notification, that round's badge) —
   * its read never goes out before they were answered.
   */
  private prefetchQueue: { key: string; ctx: NoticeContext; session: number; after: Promise<unknown> }[] = [];
  private prefetching = false;
  /** bumps on sign-out / another account: the loop of the earlier account ends at its next step, a new one may start */
  private prefetchGen = 0;
  /** labels / milestones per repository, only reads that worked */
  private optionsCache = new Map<string, RepoOptions>();
  private assigneesCache = new Map<string, RepoAssignees>();
  private createSeq = 0;
  /**
   * The newest read that landed, per source (a whole sync round) and per source + item (one
   * item's re-read): a read issued before it is older than what is shown and does not land.
   */
  private sourceReadAt = new Map<string, number>();
  private itemReadAt = new Map<string, number>();
  /** GitHub#808: per source and item (`source\nkey`), what the copy shown last came from — for merging two copies of one round (data/landing.ts) */
  private landMarks = new Map<string, LandMark>();
  /** GitHub#808: the request order of each copy a page of a round handed out (the source's whole read reuses those very objects) */
  private pageSent = new WeakMap<Item, number>();
  /** GitHub#808: pages of a source waiting for the write queue — those that come while one is being written go in one write */
  private pagesDue = new Map<string, { ctx: LandCtx; pages: SourcePage[] }>();

  // ---- GitHub#250 ----
  /** close / merge / autopilot / hand-back operations (shared/ops.ts), stored under OPS_KEY */
  private ops = new Map<string, OpRecord>();
  /** GitHub#489: replies / edits / ticked boxes sent for the window (shared/sends.ts), stored under SENDS_KEY */
  private sends = new Map<string, SendRecord>();
  private sendsStored = false;
  private sendSeq = 0;
  /** GitHub#489: a send's job (its request, or a check) is running in this run of the app */
  private sendJobs = new Map<string, Promise<void>>();
  /** PR #510 review round 2: same-text marks of unknown replies / attached comments a person unlocked (shared/sends.ts) */
  private sameText: SameTextMark[] = [];
  /** the box's latest text is written to disk a moment after the typing stops */
  private sendDraftTimer: ReturnType<typeof setTimeout> | null = null;
  private opsStored = false;
  private opSeq = 0;
  /** an operation's requests and re-reads, while they run */
  private opJobs = new Map<string, Promise<void>>();
  /** GitHub#279: records being re-read after a round (one at a time per record) */
  private catchingUp = new Set<string>();
  /** items a "finish the remaining steps" is preparing for (it re-reads first): the send gate counts them */
  private opPreparing = new Set<string>();
  /** the wait of a succeeded operation for its re-read: offers the manual unlock when it runs out */
  private opTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** GitHub#359: the waits between the automatic checks (ended early, as "do not go on", when the session ends) */
  private opWaits = new Map<ReturnType<typeof setTimeout>, (go: boolean) => void>();

  /** Read what the back end has (settings, cached snapshots), then build the controller. */
  static async create(deps: ControllerDeps): Promise<Controller> {
    const init = await deps.backend.call<BackendInit>('init');
    return new Controller(deps, init);
  }

  constructor(
    private readonly deps: ControllerDeps,
    init: BackendInit,
  ) {
    this.backend = deps.backend;
    this.cache = new Settings(deps.backend, init.settings);
    this.defaultClientIds = {
      oauth: deps.defaultClientId ?? DEFAULT_OAUTH_CLIENT_ID,
      'github-app': deps.defaultGithubAppClientId ?? DEFAULT_GITHUB_APP_CLIENT_ID,
    };
    this.now = deps.now ?? Date.now;
    this.timers = deps.timers ?? REAL_TIMERS;
    this.timedGapMs = deps.syncGapMs ?? deps.syncIntervalMs ?? SYNC_INTERVAL_MS;
    this.readGate = new ReadGate(this.now);
    const appKind = this.loadAppKind();
    const handBack: HandBackLabels = { ...DEFAULT_HAND_BACK, ...this.cache.getSetting<Partial<HandBackLabels>>('handBack', {}) };
    // GitHub#404: saved before the running label existed (or not a string) → the default; an empty one stays empty
    if (typeof handBack.running !== 'string') handBack.running = DEFAULT_HAND_BACK.running;
    // GitHub#429: saved before the waiting label existed (or not a string) → the default; an empty one stays empty
    if (typeof handBack.blocked !== 'string') handBack.blocked = DEFAULT_HAND_BACK.blocked;
    // GitHub#513 / #514: saved before the parked label existed (or not a string) → the default; an empty one stays empty
    if (typeof handBack.later !== 'string') handBack.later = DEFAULT_HAND_BACK.later;
    // One "waiting for a human" label for everything: reminders count it, "hand back to the agent" removes it.
    const notifyScope = normalizeNotifyScope(this.cache.getSetting<unknown>(NOTIFY_SCOPE, 'all'));
    // GitHub#471: the language is decided before anything is drawn; nothing set (or a value this
    // version does not know) is Chinese, as before. The back end starts in Chinese: it is told only
    // when the window shows something else.
    const uiLanguage = normalizeLangSetting(this.cache.getSetting<unknown>(LANG_SETTING, DEFAULT_LANG_SETTING));
    const lang = resolveLang(uiLanguage, this.systemLanguages());
    setLang(lang);
    if (lang !== 'zh') this.tellBackendLanguage(lang);
    // GitHub#516: light / dark, likewise decided before anything is drawn; nothing set (or a value
    // this version does not know) follows the system, as before. The native window follows the
    // system by itself: it is told only when the choice is light or dark.
    this.scheme = deps.scheme ?? windowScheme();
    const uiTheme = normalizeThemeSetting(this.cache.getSetting<unknown>(THEME_SETTING, DEFAULT_THEME_SETTING));
    const theme = resolveTheme(uiTheme, this.systemDark());
    if (uiTheme !== 'system') this.tellBackendTheme(uiTheme);
    // GitHub#569: each item under its repository's own name (the closure reads the state as it is then)
    this.pending = new PendingTracker((repo: string) => this.humanFor(repo), { scope: notifyScope, viewer: this.cache.getSetting<string | null>('viewer', null) });
    this.state = {
      phase: 'loading',
      loginReason: null,
      login: { status: 'idle', userCode: null, verificationUri: null, message: null },
      appKind,
      ...this.clientIdFor(appKind),
      viewer: this.cache.getSetting<string | null>('viewer', null),
      signedInAppKind: null,
      githubWeb: deps.endpoints.web,
      sources: this.cache.getSetting<SourceConfig[]>('sources', []),
      view: normalizeView(this.cache.getSetting<unknown>('view', {})),
      sync: { syncing: false, ...offlineFields(false, null), lastOnlineAt: null, dataFrom: null, checkedFrom: null, times: [], progress: null, sources: [], problem: null },
      credentialsPersistent: init.persistent,
      handBack,
      ...this.loadTallies(),
      blockedLabels: normalizeBlockedLabels(this.cache.getSetting<unknown>(BLOCKED_LABELS, null), handBack.blocked),
      mergePrefs: normalizeMergePrefs(this.cache.getSetting<unknown>(MERGE_PREFS, null)),
      tableFolds: normalizeTableFolds(this.cache.getSetting<unknown>(TABLE_FOLDS, null)),
      laneFolds: normalizeLaneFolds(this.cache.getSetting<unknown>(LANE_FOLDS, null)),
      mineFilter: normalizeMineFilter(this.cache.getSetting<unknown>(MINE_FILTER, null)),
      autopilotConfirm: normalizeAutopilotConfirm(this.cache.getSetting<unknown>(AUTOPILOT_CONFIRM, true)),
      // GitHub#487: what was saved, made usable; reading never writes it back (the next change writes the repaired keys)
      ...((r) => ({ shortcutKeys: r.keys as Record<string, ShortcutKeySpec>, shortcutDropped: r.dropped }))(repairKeys(this.cache.getSetting<unknown>(SHORTCUT_KEYS, null))),
      clearAllOnActivate: normalizeClearAllOnActivate(this.cache.getSetting<unknown>(CLEAR_ALL_ON_ACTIVATE, false)),
      backgroundRefresh: normalizeBackgroundRefresh(this.cache.getSetting<unknown>(BACKGROUND_REFRESH, true)),
      notifyScope,
      githubActivity: normalizeGithubActivity(this.cache.getSetting<unknown>(GITHUB_ACTIVITY, false)),
      githubActivityMarkRead: normalizeGithubActivityMarkRead(this.cache.getSetting<unknown>(GITHUB_ACTIVITY_MARK_READ, false)),
      githubActivityProblem: null,
      githubMarkReadProblem: null,
      inboxThreads: [],
      inboxRead: false,
      doneDays: normalizeDoneDays(this.cache.getSetting<unknown>(DONE_DAYS, null)),
      uiLanguage,
      lang,
      uiTheme,
      theme,
      repoOrder: normalizeRepoOrder(this.cache.getSetting<unknown>(REPO_ORDER, null)),
      lastIssueRepo: normalizeRepoName(this.cache.getSetting<unknown>(LAST_ISSUE_REPO, null)),
      newIssueHandoff: normalizeHandoff(this.cache.getSetting<unknown>(NEW_ISSUE_HANDOFF, 'none')),
      pendingCount: 0,
      unreadCount: 0,
      launchAtLogin: null,
      desktopSystem: null,
      capabilities: null,
      notifyProblem: null,
      focus: null,
      tabs: [],
      closeTabReq: 0,
      update: null,
      editsNeedingAction: 0,
      editsResending: [],
      creates: [],
      ops: [],
      sends: [],
      labelJobs: [],
      repoLabels: normalizeRepoLabels(this.cache.getSetting<unknown>(REPO_LABELS_SETTING, null)),
      renameJobs: [],
      renameWatches: [],
    };
    this.numbers = readNumbers(this.cache.getSetting<unknown>(REMINDER_NUMBERS, null), this.now());
    this.rec = emptyReminders(this.numbers);
    this.inboxOpened = normalizeInboxOpened(this.cache.getSetting<unknown>(INBOX_OPENED, null));
    this.webDrafts = normalizeWebDrafts(this.cache.getSetting<unknown>(WEB_DRAFTS, null));
    for (const s of init.snapshots) {
      if (s.sourceKey === EDITS_KEY) this.loadEdits(s);
      else if (s.sourceKey === OPS_KEY) this.loadOps(s);
      else if (s.sourceKey === SENDS_KEY) this.loadSends(s);
      else if (s.sourceKey === REMINDERS_KEY) this.loadReminders(s);
      else this.snapshots.set(s.sourceKey, s);
    }
    this.tabList = normalizeTabs(this.cache.getSetting<unknown>(TABS, null));
    this.refreshDerived();
    // GitHub#516: "跟随系统" follows the system while the window is open
    try {
      this.scheme.watch(() => this.systemSchemeChanged());
    } catch {
      // cannot follow: the window keeps what it showed at the start
    }
  }

  getState(): AppState {
    return this.state;
  }

  getBoardData(): BoardData {
    const configured = this.state.sources.map((s) => s.key);
    const snaps = [...this.snapshots.values()].filter((s) => configured.includes(s.sourceKey));
    const selected = this.state.view.selected?.filter((k) => configured.includes(k)) ?? null;
    const merged0 = mergeSnapshots(snaps, selected);
    // GitHub#397: an open tab's item, when the view does not hold it or holds an older copy than the tab knows
    const tabItems = this.tabItemsFresh(merged0.items);
    const merged = tabItems.length ? { ...merged0, tabItems } : merged0;
    if (!this.edits.size) return { ...merged, allProjects: this.allProjects(), boardRepos: this.boardRepos() };
    // GitHub#229: the changes on their way show on the item itself, the others beside it
    const byKey = new Map<string, EditRecord[]>();
    for (const r of this.edits.values()) byKey.set(r.key, [...(byKey.get(r.key) ?? []), r]);
    const all = this.allProjects();
    // GitHub#397: a tab's own copy shows the same changes on their way as the board's copy (one item, one answer)
    const overlay = (xs: Item[]) => xs.map((it) => (byKey.has(it.key) ? overlayItem(it, byKey.get(it.key)!, all) : it));
    const out: BoardData = { ...merged, items: overlay(merged.items), allProjects: all, boardRepos: this.boardRepos() };
    if (merged.tabItems) out.tabItems = overlay(merged.tabItems);
    return out;
  }

  /**
   * GitHub#231: every configured Project with its items counted per repository, from its own
   * snapshot — not the filtered view — so a new issue's default board does not depend on what the
   * top filter shows. No snapshot yet = never read completely = unknown (null).
   */
  private boardRepos(): BoardRepoCount[] {
    const out: BoardRepoCount[] = [];
    for (const s of this.state.sources) {
      if (s.kind !== 'project') continue;
      const snap = this.snapshots.get(s.key);
      out.push({ key: s.key, title: snap?.project?.title ?? sourceLabel(s), repos: snap?.project ? countRepos(snap.items) : null });
    }
    return out;
  }

  /** Every configured Project, in the order the sources were added (GitHub#205: what a new issue may join). */
  private allProjects() {
    return this.state.sources.map((s) => this.snapshots.get(s.key)?.project).filter((p): p is NonNullable<typeof p> => Boolean(p));
  }

  onChange(cb: (s: AppState) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Every setting written so far has reached the back end (tests read the file afterwards). */
  settled(): Promise<void> {
    return this.cache.flushed();
  }

  private set(patch: Partial<AppState>) {
    this.state = { ...this.state, ...patch };
    this.refreshDerived();
    for (const l of this.listeners) l(this.state);
    this.badgeFollow();
  }

  /**
   * GitHub#324: the two times of every source and the two board-wide ones come from here alone
   * (the header, the offline bar and the hover all read this one result): the oldest full read and
   * the oldest check among the sources that have data. A source never read has neither.
   */
  private refreshDerived() {
    const cur = this.state.sync;
    const times: SourceTimes[] = this.state.sources.map((s) => {
      const snap = this.snapshots.get(s.key);
      // GitHub#808: a source never read whole (only pages of a failed read) has no read time
      const readAt = snap && !snap.partial ? snap.fetchedAt : null;
      const base: SourceTimes = { sourceKey: s.key, readAt, checkedAt: readAt === null ? null : Math.max(readAt, this.checkedAt.get(s.key) ?? readAt) };
      // GitHub#545: the data shown came from a read of changes: when, how many items, and the full read it goes back to
      if (snap?.lastRead?.kind === 'delta') {
        base.delta = { at: snap.lastRead.at, count: snap.lastRead.count ?? 0 };
        if (typeof snap.fullReadAt === 'number') base.fullAt = snap.fullReadAt;
      }
      return base;
    });
    const oldest = (xs: (number | null)[]) => {
      const have = xs.filter((t): t is number => t !== null);
      return have.length ? Math.min(...have) : null;
    };
    const dataFrom = oldest(times.map((t) => t.readAt));
    const checkedFrom = oldest(times.map((t) => t.checkedAt));
    const sameTimes = times.length === cur.times.length && times.every((t, i) => JSON.stringify(t) === JSON.stringify(cur.times[i]));
    // the progress of a round ends with the round, whichever way it ended
    const progress = cur.syncing ? cur.progress : null;
    if (dataFrom !== cur.dataFrom || checkedFrom !== cur.checkedFrom || !sameTimes || progress !== cur.progress) {
      this.state = { ...this.state, sync: { ...cur, dataFrom, checkedFrom, times: sameTimes ? cur.times : times, progress } };
    }
    this.refreshTabs();
  }

  /** GitHub#779: `start` is over (signed in and read once, or asking for a sign-in): a background run waits for it */
  private startedDone!: () => void;
  private started: Promise<void> = new Promise((r) => (this.startedDone = r));

  async start(): Promise<void> {
    try {
      await this.startInner();
    } finally {
      this.startOver = true;
      this.startedDone();
    }
  }

  private async startInner(): Promise<void> {
    void this.readSystem();
    const able = this.readCapabilities();
    const launched = this.learnLaunch(able);
    void this.readLoginItem();
    void this.readUpdate();
    const r = await this.backend.call<{ phase: 'login' | 'ready'; reason?: string | null; reasonSaid?: unknown; session?: number; wiped: boolean }>('start');
    if (r.wiped) this.dropMirror();
    if (r.phase === 'login') {
      this.set({ phase: 'login', loginReason: r.reason ?? null, loginReasonSaid: readSaid(r.reasonSaid) });
      return;
    }
    this.session = r.session!;
    this.resetTimed();
    this.signedIn = true;
    this.set({ phase: 'ready' });
    // GitHub#957: a phone first learns who started it (a desktop: at once)
    await launched;
    await this.syncNow();
  }

  startTimer(): void {
    if (this.timer !== null) this.timers.clearInterval(this.timer);
    this.cancelFollowUp();
    this.timer = this.timers.setInterval(() => {
      this.lastTimedAskAt = this.now();
      this.timedSync();
    }, this.deps.syncIntervalMs ?? SYNC_INTERVAL_MS);
  }

  /**
   * GitHub#733: the window's watch over syncing (the desktop app starts it, main.tsx; tests by hand).
   * It runs on the window's own timer, which is not slowed down while the window is hidden (main.rs).
   */
  startWatch(): void {
    if (this.watchTimer !== null) this.timers.clearInterval(this.watchTimer);
    this.lastWatchAt = null;
    this.watchQuiet = 0;
    this.lastTimedAskAt = this.now();
    this.watchTimer = this.timers.setInterval(() => this.watchTick(), WATCH_EVERY_MS);
  }

  /**
   * GitHub#733: an answer the round `run` got. Only the round running now moves the watch: another
   * operation's answers, and a dropped round's late ones, are not this round's progress.
   */
  private noteProgress(run: SyncRun): void {
    if (this.round !== run || run.signal.aborted) return;
    this.progressSeen = true;
    this.lastProgressAt = this.now();
  }

  /** GitHub#733: `p`, counted as progress of `run` when it settles (either way) */
  private tracked<T>(run: SyncRun, p: Promise<T>): Promise<T> {
    const done = () => this.noteProgress(run);
    p.then(done, done);
    return p;
  }

  /** GitHub#733: the back end as the round `run` uses it — each answer is that round's progress */
  private roundBackend(run: SyncRun): Backend {
    return { call: <T = any>(cmd: string, args?: Record<string, unknown>) => this.tracked(run, this.backend.call<T>(cmd, args)) };
  }

  /**
   * GitHub#733: one wake of the watch.
   *   wakes further apart than WATCH_GAP_MS   the timer did not run in between (the machine slept): the
   *                                           count of quiet wakes starts again from this one
   *   no round runs                           nothing to watch; when no timed round was asked for
   *                                           WATCH_FALLBACK_MS (the shell's beat did not come), ask here
   *   a round runs, no progress since the     one more quiet wake; at WATCH_QUIET_TICKS the round has
   *   last wake                               stopped moving:
   *     reading GitHub                        dropped the way a refresh by hand drops it (its late answers
   *                                           land nowhere), and a new round starts — no full read forced
   *     any other step                        never cut (a half-done renewal can lose the sign-in, a
   *                                           half-done save can damage the cache): only said, and waited for
   * What it found stays in the header until a round's check succeeds (runRound clears it).
   */
  private watchTick(): void {
    const now = this.now();
    if (this.lastWatchAt !== null && now - this.lastWatchAt > WATCH_GAP_MS) this.watchQuiet = 0;
    this.lastWatchAt = now;
    const cur = this.state.sync;
    if (this.syncing === null) {
      this.watchQuiet = 0;
      this.progressSeen = false;
      if (cur.roundAt) this.set({ sync: { ...this.state.sync, roundAt: null } });
      if (this.signedIn && now - (this.lastTimedAskAt ?? now) >= WATCH_FALLBACK_MS) {
        this.lastTimedAskAt = now;
        this.timedSync();
      }
      return;
    }
    this.watchQuiet = this.progressSeen ? 0 : this.watchQuiet + 1;
    this.progressSeen = false;
    const startedAt = this.roundStartedAt;
    let stall: SyncStall | null = cur.stall ?? null;
    if (startedAt !== null && this.watchQuiet >= WATCH_QUIET_TICKS) {
      if (this.round?.reading) {
        stall = { kind: 'restarted', step: 'read', roundStartedAt: startedAt };
        this.watchQuiet = 0;
        // the same drop a refresh by hand makes (restartSync): the queued round starts at once
        this.round.drop();
      } else if (!stall || stall.roundStartedAt !== startedAt || stall.step !== this.step) {
        stall = { kind: 'waiting', step: this.step, roundStartedAt: startedAt };
      }
    }
    const roundAt = startedAt === null ? null : { startedAt, lastProgressAt: this.lastProgressAt ?? startedAt };
    if (stall !== (cur.stall ?? null) || JSON.stringify(roundAt) !== JSON.stringify(cur.roundAt ?? null)) {
      this.set({ sync: { ...this.state.sync, stall, roundAt } });
    }
  }

  stopTimer(): void {
    if (this.timer !== null) this.timers.clearInterval(this.timer);
    this.timer = null;
    if (this.watchTimer !== null) this.timers.clearInterval(this.watchTimer);
    this.watchTimer = null;
    this.resetTimed();
    this.cancelFollowUp();
    // GitHub#258: and the watches of new issues (they only end here or with the session)
    for (const t of this.watchTimers) clearTimeout(t);
    this.watchTimers.clear();
    this.endOpWaits();
  }

  /**
   * One more sync round a few seconds after the last successful change: GitHub's
   * own automations (closed / merged → Done, …) happen on GitHub's side after
   * the immediate re-read. Several changes in a row push it back: one round, after
   * the last. Dropped when the session it was queued in is over.
   */
  private scheduleFollowUp(session: number): void {
    this.cancelFollowUp();
    // GitHub#649: through the same replaceable timers as the timed rounds (the real ones unless a test hands its own)
    this.followUp = this.timers.setTimeout(() => {
      this.followUp = null;
      if (session === this.session && this.signedIn) void this.syncNow();
    }, this.deps.followUpSyncMs ?? FOLLOW_UP_SYNC_MS);
  }

  private cancelFollowUp(): void {
    if (this.followUp !== null) this.timers.clearTimeout(this.followUp);
    this.followUp = null;
  }

  // ---- login -------------------------------------------------------------

  async startLogin(): Promise<void> {
    const clientId = this.state.clientId.trim();
    const run = ++this.loginRun;
    const problem = !clientId
      ? this.state.appKind === 'github-app'
        ? t('用 GitHub App 登录要先填它的 Client ID（这一版还没有内置的 GitHub App），或改回默认的 OAuth 应用')
        : t('还没有配置 OAuth 应用的 Client ID，请先在下方填写')
      : // never sign in through a different kind of app than the page describes
        clientIdKindProblem(this.state.appKind, clientId);
    if (problem) {
      // a new attempt ends any older one, even when this one cannot start
      this.sendCancel();
      this.set({ login: { status: 'error', userCode: null, verificationUri: null, message: problem } });
      return;
    }
    this.set({ login: { status: 'requesting', userCode: null, verificationUri: null, message: null } });
    const fail = (status: string, message: string, said?: unknown) =>
      this.set({
        login: { status: status === 'denied' ? 'denied' : status === 'expired' ? 'expired' : 'error', userCode: null, verificationUri: null, message, said: readSaid(said) },
      });
    try {
      await this.loginCancels;
      if (run !== this.loginRun) return;
      const begun = await this.backend.call<{ status: string; run?: number; userCode?: string; verificationUri?: string; message?: string; said?: unknown }>('loginBegin', { clientId });
      if (run !== this.loginRun || begun.status === 'stale') return;
      if (begun.status !== 'waiting') return fail(begun.status, begun.message ?? '', begun.said);
      this.pendingRun = begun.run ?? null;
      this.set({ login: { status: 'waiting', userCode: begun.userCode!, verificationUri: begun.verificationUri!, message: null } });
      // The back end polls GitHub, asks who this is, and stores + trusts the
      // credential as one step of its credential queue: a cancel / sign-out /
      // newer login meanwhile makes this login stale there, whatever happens here.
      const done = await this.backend.call<{ status: string; session?: number; viewer?: string | null; wiped?: boolean; message?: string; said?: unknown; loginReason?: string | null; loginReasonSaid?: unknown }>(
        'loginFinish',
        { run: begun.run },
      );
      if (done.status === 'stale') {
        if (done.loginReason) this.set({ loginReason: done.loginReason, loginReasonSaid: readSaid(done.loginReasonSaid) });
        return;
      }
      if (done.status !== 'ok') {
        if (run === this.loginRun) fail(done.status, done.message ?? '', done.said);
        return;
      }
      if (run !== this.loginRun) {
        // cancelled here after the back end had already committed: the back end signs that
        // login out when the cancel (which names this attempt) reaches it — see sendCancel
        return;
      }
      this.pendingRun = null;
      this.session = done.session!;
      this.resetTimed();
      this.signedIn = true;
      if (done.wiped) this.dropMirror();
      // GitHub#957: another sign-in: no reminder kept before it counts
      this.bumpNumber('login');
      void this.saveRule();
      this.rec = emptyReminders(this.numbers);
      this.cache.mirror('viewer', done.viewer ?? null);
      this.state = { ...this.state, viewer: done.viewer ?? null };
      this.set({
        phase: 'ready',
        loginReason: null,
        loginReasonSaid: null,
        login: { status: 'idle', userCode: null, verificationUri: null, message: null },
      });
      await this.syncNow();
    } catch (e) {
      if (run === this.loginRun) fail('error', (e as Error).message);
    }
  }

  private sendCancel(): void {
    const run = this.pendingRun;
    this.pendingRun = null;
    const sent = this.backend
      .call<{ signedOut?: { session: number; message?: string | null; said?: unknown } }>('loginCancel', run !== null ? { run } : {})
      .then(async (r) => {
        // the attempt had already committed: the back end signed it out
        if (r?.signedOut) await this.applySignedOut(r.signedOut.session, r.signedOut.message ?? null, readSaid(r.signedOut.said));
      })
      .catch(() => {});
    this.loginCancels = this.loginCancels.then(() => sent);
  }

  cancelLogin(): void {
    this.loginRun++;
    this.sendCancel();
    this.set({ login: { status: 'idle', userCode: null, verificationUri: null, message: null } });
  }

  async openVerification(): Promise<void> {
    if (this.state.login.verificationUri) await this.backend.call('openVerification');
  }

  async logout(reason: string | null = null): Promise<void> {
    this.loginRun++;
    this.signedIn = false;
    // The back end first makes it durable that the stored credential may never
    // sign us in again, and drops the cache, in one transaction; only then does
    // the page switch. The keychain delete runs after that (see logoutResult).
    // `message`: the sign-out could not be made fully durable — never shown as a clean sign-out
    // the reason is the client's own words: in the window's language, for the back end to word around
    const shown = reason === null ? null : tKey(reason);
    const { session, message, said } = await this.backend.call<{ session: number; message?: string | null; said?: unknown }>('logout', { reason: shown });
    await this.applySignedOut(session, message ?? shown, message ? readSaid(said) : null);
  }

  /** The back end signed out (asked to here, or because a refresh ended the sign-in): switch the page, then report a failed delete. */
  private async applySignedOut(session: number, reason: string | null, reasonSaid: Said | null = null): Promise<void> {
    if (session <= this.signedOutAt) return;
    this.signedOutAt = session;
    this.session = session;
    this.signedIn = false;
    this.resetTimed();
    this.cancelFollowUp();
    this.dropMirror();
    this.cache.mirror('viewer', null);
    // GitHub#397: the tabs belong to the account that opened them
    this.dropTabs();
    this.set({
      phase: 'login',
      loginReason: reason,
      loginReasonSaid: reasonSaid,
      viewer: null,
      signedInAppKind: null,
      sync: { ...this.state.sync, problem: null, problemSaid: null },
      login: { status: 'idle', userCode: null, verificationUri: null, message: null },
    });
    const r = await this.backend.call<{ message: string | null; said?: unknown; current: boolean }>('logoutResult', { session });
    // only while nothing newer happened (a new login commits after this delete, in the same queue)
    if (r.message && r.current && session === this.session) this.set({ loginReason: r.message, loginReasonSaid: readSaid(r.said) });
  }

  /** The back end refreshes when due (single flight); this side shows what came of it. */
  private async fresh(force = false, gen?: number): Promise<FreshResult> {
    return (await this.freshOut(force, gen)).result;
  }

  /** `fresh`, with why GitHub could not be used when the answer is 'unreachable' (GitHub#270) */
  private async freshOut(force = false, gen?: number): Promise<{ result: FreshResult; reason: string | null }> {
    let r: FreshOut;
    try {
      r = await this.backend.call<FreshOut>('ensureFresh', { session: this.session, force, clientId: this.state.clientId, ...(gen !== undefined ? { gen } : {}) });
    } catch (e) {
      // GitHub#473: the client's own words in the window's language; the back end's / the system's words apart
      const said: Said = { template: t('登录续期出错（{e}），会在下一轮自动重试'), parts: [{ name: 'e', text: (e as Error).message, from: 'system' }] };
      this.setProblem(saidText(said), said);
      return { result: 'failed', reason: null };
    }
    if (r.signedOut) await this.applySignedOut(r.signedOut.session, r.signedOut.reason, readSaid(r.signedOut.reasonSaid));
    if (r.problem !== undefined && this.signedIn) this.setProblem(r.problem, readSaid(r.problemSaid));
    return { result: r.result, reason: typeof r.reason === 'string' ? r.reason : null };
  }

  /** A refreshed grant that could not be stored: the back end tries again. */
  private async saveUnsaved(): Promise<void> {
    const r = await this.backend.call<{ problem?: string | null; problemSaid?: unknown }>('saveUnsaved');
    if (r.problem !== undefined) this.setProblem(r.problem, readSaid(r.problemSaid));
  }

  /** `said`: the same message with the outside words apart (GitHub#473); null = show `problem` as it is */
  private setProblem(problem: string | null, said: Said | null = null): void {
    const s = problem === null ? null : said;
    if (this.state.sync.problem !== problem || JSON.stringify(this.state.sync.problemSaid ?? null) !== JSON.stringify(s)) this.set({ sync: { ...this.state.sync, problem, problemSaid: s } });
  }

  /** The back end dropped every snapshot (sign-out / another account): forget them here too, and what was pending with them. */
  private dropMirror(): void {
    this.snapshots.clear();
    this.checks.clear();
    this.checkedAt.clear();
    // GitHub#229: the changes, cached details and candidates belonged to that account too (the back end dropped the stored changes in the same step)
    for (const t of this.editTimers.values()) t.forEach(clearTimeout);
    this.editTimers.clear();
    this.edits.clear();
    this.editsStored = false;
    this.itemQueues.clear();
    this.detailCache.clear();
    this.images.clear();
    this.imageChars = 0;
    this.imageLimit = null;
    this.prefetchQueue = [];
    this.prefetchGen++;
    this.prefetching = false;
    this.optionsCache.clear();
    this.assigneesCache.clear();
    this.sourceReadAt.clear();
    this.itemReadAt.clear();
    this.landMarks.clear();
    this.pagesDue.clear();
    for (const t of this.opTimers.values()) clearTimeout(t);
    this.opTimers.clear();
    this.endOpWaits();
    this.ops.clear();
    this.opsStored = false;
    this.opPreparing.clear();
    // GitHub#258: the watches of that account's new issues end with it
    for (const t of this.watchTimers) clearTimeout(t);
    this.watchTimers.clear();
    this.resending.clear();
    this.resendQueue.clear();
    // GitHub#489: and its replies / edits (their row went with the cache)
    this.sends.clear();
    this.sameText = [];
    if (this.sendDraftTimer) clearTimeout(this.sendDraftTimer);
    this.sendDraftTimer = null;
    this.sendsStored = false;
    this.state = { ...this.state, editsNeedingAction: 0, editsResending: [], creates: [], ops: [], sends: [], labelJobs: [] };
    this.pending.reset();
    this.forgetActivity();
    // GitHub#752: what was opened belongs to that account
    if (Object.keys(this.inboxOpened).length) {
      this.inboxOpened = {};
      this.cache.setSetting(INBOX_OPENED, {});
    }
    // GitHub#899: pages opened as that account are not looked for as another
    if (this.webDrafts.length) this.storeWebDrafts([]);
    this.unread.clear();
    this.state = { ...this.state, pendingCount: 0, unreadCount: 0, inboxThreads: [], inboxRead: false, sync: { ...this.state.sync, sources: [], dataFrom: null } };
    // what was queued for the shell belonged to that account: none of it goes out any more, and the
    // cleared badge does not wait behind a notification the system is still answering
    this.desktopEra++;
    this.desktopCalls = Promise.resolve();
    // GitHub#779 / #957: what was known and still to be sent belonged to that account too (its row went with the cache)
    this.rec = emptyReminders(this.numbers);
    this.recQueued = null;
    this.reminding = Promise.resolve();
    this.compared.clear();
    this.activityCompared = false;
    this.activityUndo = null;
    this.deferred = null;
    this.unconfirm();
    this.badge();
  }

  // ---- pending: notifications, Dock badge, start-up summary (GitHub#139) ----

  /**
   * Calls to the shell go one at a time, in order. A window the user closed is
   * hidden, and its web engine may hold back a second request sent while the
   * first is in flight until the page wakes again — a badge then lagged a whole
   * sync beat behind its notification (found by test/tauri/background.spec.ts).
   */
  private desktopCalls: Promise<unknown> = Promise.resolve();
  /**
   * Bumps on sign-out / another account (dropMirror). A call queued in an earlier era is
   * dropped before it reaches the shell, and the answer to one already handed over is ignored.
   */
  private desktopEra = 0;
  /** items not yet seen (GitHub#185): the Dock badge */
  private unread = new Set<string>();
  /** GitHub#713: GitHub's notification inbox, as last read whole, and which of its threads reminded */
  private activity = new ActivityTracker();
  /** GitHub#713: the inbox's version tag (a 304 = unchanged), the earliest next read, the login it belongs to */
  private activityEtag: string | null = null;
  private activityNextAt = 0;
  private activityViewer: string | null = null;
  /** GitHub#752: GitHub's clock minus this machine's, as of the latest inbox read (an opening is recorded on GitHub's clock) */
  private activitySkew = 0;
  /** GitHub#752: see INBOX_OPENED */
  private inboxOpened: Record<string, number> = {};
  /** GitHub#713: threads being marked read now (one request each at a time) */
  private markingRead = new Map<string, Promise<void>>();
  /**
   * GitHub#713: when each source was added in this run (this machine's clock; absent = configured at
   * start, covered by the inbox's own baseline). Activity before it is history for that source.
   */
  private sourceAddedAt = new Map<string, number>();
  /** the window is in front (the shell says so); while it is, new items are seen as they come */
  private active = false;
  /** GitHub#522: the item whose detail is in front of the window now (floating panel or a detail tab), null = none */
  private shownItem: string | null = null;
  /** bumps when the "waiting for a human" label is renamed: a recount is silent, nothing queued before it goes out */
  private labelVersion = 0;

  /** Queue one call to the shell; `run` decides right before it goes out (null = dropped). */
  private toDesktop<T>(run: (d: Desktop) => Promise<T> | null): Promise<{ answer: T; current: () => boolean } | null> | null {
    const d = this.deps.desktop;
    if (!d) return null;
    const era = this.desktopEra;
    const current = () => era === this.desktopEra;
    const p = this.desktopCalls.then(async () => {
      if (!current()) return null;
      const call = run(d);
      return call ? { answer: await call, current } : null;
    });
    this.desktopCalls = p.catch(() => undefined);
    return p;
  }

  /** Every call to the shell queued so far has been answered (the tests wait on this). */
  desktopSettled(): Promise<void> {
    return this.desktopCalls
      .then(() => this.reminding)
      .then(() => this.desktopCalls)
      .then(() => undefined);
  }

  /** The count and the unread part of it, from the tracker's one de-duplicated set at the same moment. */
  private pendingNow(): Pick<AppState, 'pendingCount' | 'unreadCount'> {
    return { pendingCount: this.pending.count(), unreadCount: this.unreadNow() };
  }

  /**
   * The unread items (GitHub#185, the Dock badge): what became pending while the window was not
   * in front, until the user switches to it. Only items still pending count — one whose label
   * went away or that was closed meanwhile needs nobody. Nothing is forgotten here: only switching
   * to the window reads them (a label renamed and renamed back has not been seen). What a first
   * read finds is history and never unread (GitHub#251).
   */
  private unreadNow(): number {
    let n = 0;
    for (const k of this.unread) if (this.pending.has(k)) n++;
    return n;
  }

  /**
   * The user switched to the window: everything is read — the badge goes. The delivered
   * notifications stay in Notification Center (GitHub#369: a click takes back only the one clicked,
   * in the shell), unless the user ticked "切到 App 时收起全部系统通知" in Settings.
   */
  private markRead(): void {
    this.unread.clear();
    this.set({ unreadCount: 0 });
    this.badge();
    if (this.state.clearAllOnActivate) this.toDesktop((d) => d.clearNotifications())?.catch(() => {});
  }

  /**
   * GitHub#522: the window shows this item's detail in front (the floating panel opened it, or its
   * tab came to the front) — null: none. Shown while the window is in front = seen: the item is no
   * longer unread, and its own notifications still in Notification Center are taken back (every one
   * about it, of this start of the app or an earlier one); notifications about other items stay.
   * A window not in front sees nothing yet: that happens when it comes to the front.
   * Called on every opening, also of the item shown already: what came since is taken back too.
   */
  showingItem(key: unknown): void {
    this.shownItem = typeof key === 'string' && key !== '' ? key : null;
    if (this.shownItem && this.active) this.itemSeen(this.shownItem);
  }

  private itemSeen(key: string): void {
    this.inboxOpen(key);
    this.markActivityRead(key);
    if (this.unread.delete(key)) {
      this.set({ unreadCount: this.unreadNow() });
      this.badge();
    }
    this.toDesktop((d) => d.clearItemNotifications(key))?.catch(() => {});
  }

  private badge(): void {
    // the count as it is when the call goes out; a badge that cannot be set must not break a sync round
    const n = this.badgeNumber();
    this.badgeSent = n;
    this.toDesktop((d) => d.setBadge(n))?.catch(() => {});
  }

  /** the number last handed to the shell for the app icon (null: none yet) */
  private badgeSent: number | null = null;
  private badgeQueued = false;

  /**
   * GitHub#778: the app icon's number. Where the shell's list says so (`inboxBadge`: a phone's home-screen icon), it is
   * 收件箱's 待我处理 (`waitingOnMe`, the table's own rules) and follows every change — a read, a label put on or taken
   * off, the 「只看我的」 conditions, signing out. Elsewhere it stays the unread items (GitHub#185), which only the
   * calls of `badge` move.
   */
  private badgeNumber(): number {
    if (!this.state.capabilities?.inboxBadge) return this.unreadNow();
    if (!this.signedIn) return 0;
    const s = this.state;
    return waitingOnMe(this.getBoardData().items, { mineFilter: s.mineFilter, viewer: s.viewer, handBack: s.handBack, repoLabels: s.repoLabels, showParked: s.view.showParked });
  }

  /** GitHub#778: after a change of state, the 待我处理 number goes out when it moved — once for the changes of one moment */
  private badgeFollow(): void {
    if (!this.state.capabilities?.inboxBadge || this.badgeQueued) return;
    this.badgeQueued = true;
    queueMicrotask(() => {
      this.badgeQueued = false;
      if (this.state.capabilities?.inboxBadge && this.badgeNumber() !== this.badgeSent) this.badge();
    });
  }

  /**
   * What a notification was decided on: the label and the sources (each as the
   * addition it was) that it came from. Checked again right before it goes out — the one rule for
   * every queued notification (PR #173 review rounds 1–2: sign-out, a source removed, removed and
   * added back, the label renamed and renamed back all happened while one waited).
   */
  private noticeContext(sources: string[]): NoticeContext {
    return { label: this.labelVersion, sources: sources.map((k) => [k, this.epochs.get(k) ?? 0] as const) };
  }

  /** The recorded sources still configured as the same addition. */
  private liveSources(ctx: NoticeContext): string[] {
    return ctx.sources
      .filter(([k, e]) => this.state.sources.some((s) => s.key === k) && (this.epochs.get(k) ?? 0) === e)
      .map(([k]) => k);
  }

  /** (the session is checked once, by the queue: a call from an earlier era never runs) */
  private sameContext(ctx: NoticeContext): boolean {
    return ctx.label === this.labelVersion;
  }

  /**
   * An item notification still holds when the item is pending now through at least one of the
   * sources it came from, still the same addition (another source carrying it does not revive it,
   * one of its own still carrying it keeps it — one item is one notification across sources).
   */
  private itemStillHolds(ctx: NoticeContext, key: string): boolean {
    if (!this.sameContext(ctx)) return false;
    const carriers = this.pending.carriers(key);
    return this.liveSources(ctx).some((k) => carriers.includes(k));
  }

  /**
   * GitHub#779: the background run going on now (null: none). While it is set, nothing is sent: what its round decides
   * waits in the record (`rec.due`) and goes out only at its end, marked with the run: the shell shows it only while the
   * system has not ended that run. Whatever it refused (`expired`) stays due and goes out with the next round, whoever
   * runs it; each is checked again right before it goes.
   */
  private bgRun: number | null = null;

  /** A desktop's reminder: sent at once (a phone's go through its record, `sendReminders`). */
  private notify(make: () => Alert | null): void {
    const era = this.desktopEra;
    this.toDesktop((d) => {
      const a = make();
      return a ? d.notify(a) : null;
    })?.then(
      (r) => {
        if (!r || !r.current()) return;
        this.reportNotification(r.answer);
      },
      (e) => {
        if (era === this.desktopEra) this.reportNotification({ ok: false, error: (e as Error).message ?? String(e) });
      },
    );
  }

  /**
   * Feed the snapshots read completely this round; notify what became pending. A source's first
   * read is only its baseline: no notification, no summary, nothing unread (GitHub#251).
   */
  private observePending(fresh: SourceSnapshot[], viewer: string | null, activity: Map<string, ActivityAlert> = new Map()): void {
    // GitHub#373: whose reminders — the login as this round read it (a change is recomputed silently)
    this.pending.setAudience({ scope: this.state.notifyScope, viewer });
    const change = this.pending.observe(fresh, this.state.sources.map((s) => s.key));
    // unread (the badge): what arrived while the user was not looking at the window
    if (!this.active) for (const it of change.appeared) this.unread.add(it.key);
    const left = new Map(activity);
    for (const it of change.appeared) {
      const ctx = this.noticeContext(this.pending.carriers(it.key));
      const text = itemAlertText(it);
      // GitHub#713: the same item with new activity this round is one notification, the pending one, saying both
      const also = left.get(it.key);
      left.delete(it.key);
      const alert: Alert = { kind: 'item', key: it.key, url: it.url, title: text.title, body: also ? `${text.body}\n${also.title}` : text.body };
      this.notify(() => (this.itemStillHolds(ctx, it.key) ? alert : null));
    }
    // GitHub#713: the activity reminders; not counted in the badge (an item outside the board could never be cleared there)
    for (const a of left.values()) this.notify(() => (this.activityStillHolds(a) ? { kind: 'item', key: a.key, url: a.url, title: a.title, body: a.body } : null));
    this.badge();
    this.prefetchAppeared(change.appeared);
    this.state = { ...this.state, ...this.pendingNow(), ...this.inboxNow() };
  }

  // ---- GitHub#957: a phone's reminders, kept between two starts of the app (rules: data/reminders.ts) ----

  /** this device wakes the app in the background: said by the shell's list, a record found on disk, or a wake-up */
  private phone = false;
  private numbers: Numbers;
  private rec: Reminders;
  /** the record as last handed to the back end, and what became of that write */
  private recQueued: string | null = null;
  private recWrite: Promise<boolean> = Promise.resolve(true);
  /** what was still to be sent when the app started: dropped when it turns out a person opened it */
  private dueKept = false;
  /** the hand-overs, one after the other */
  private reminding: Promise<void> = Promise.resolve();
  private tokenSeq = 0;
  /** who started the app; 'unknown': a phone's shell has not said yet, so nothing is compared, sent or recorded */
  private launch: 'person' | 'background' | 'unknown' = 'person';
  private startOver = false;
  /** the background run the app was started for (its first round is that run's), and the latest run taken on */
  private startRun: number | null = null;
  private lastRun: number | null = null;
  /** what was read while `launch` was unknown */
  private deferred: RoundReads | null = null;
  /** what the latest round made sure of: only that says a reminder kept from before still holds */
  private confirmed = new Set<string>();
  /** the latest round's decisions were not kept (not saved, or a rule changed while it read): the run is not finished */
  private undecided = false;
  /** rules changed (each with its number) and not on disk yet; the write under way, if any */
  private unsavedRules: Record<string, unknown> = {};
  private rulesWrite: Promise<boolean> | null = null;
  /** compared since the app started: the first time, in front of a person, is silent */
  private compared = new Set<string>();
  private activityCompared = false;
  private activityReadNow = false;
  /** the inbox's memory before reads whose decisions are not saved yet */
  private activityUndo: { state: ActivityState | null } | null = null;

  private isPhone(): boolean {
    return this.phone;
  }

  /** a person has the app in front, or opened it and no background run goes on */
  private inFront(): boolean {
    return this.active || (this.launch === 'person' && this.bgRun === null);
  }

  private loadReminders(row: SourceSnapshot): void {
    this.phone = true;
    this.rec = readReminders((row as unknown as { reminders?: unknown }).reminders, this.numbers);
    this.dueKept = this.rec.due.length > 0;
    if (this.rec.inbox) {
      this.activity.restore(this.rec.inbox.state);
      this.activityViewer = this.rec.inbox.viewer;
    }
    for (const [k, a] of Object.entries(this.numbers.sources)) if (a.at !== null) this.sourceAddedAt.set(k, a.at);
  }

  /**
   * A setting reminders go by, written together with the numbers given for it (`bumpNumber` / `numberSource` before):
   * both reach the disk or neither does. Not saved: kept, and tried again before the record is saved the next time —
   * until then nothing is sent. A desktop has no numbers: written as any other setting.
   */
  private saveRule(k?: string, v?: unknown): Promise<boolean> {
    if (!this.isPhone()) return k === undefined ? Promise.resolve(true) : this.cache.setChecked(k, v);
    if (k !== undefined) this.unsavedRules[k] = v;
    this.unsavedRules[REMINDER_NUMBERS] = structuredClone(this.numbers);
    const values = { ...this.unsavedRules };
    const write = this.cache.setTogether(values);
    this.rulesWrite = write;
    return write.then((ok) => {
      // a later write holds all of this one: what is saved is decided by that one
      if (this.rulesWrite === write) {
        this.rulesWrite = null;
        if (ok) this.unsavedRules = {};
      }
      return ok;
    });
  }

  private rulesSaved(): Promise<boolean> {
    if (!Object.keys(this.unsavedRules).length) return Promise.resolve(true);
    return this.rulesWrite ?? this.saveRule();
  }

  /** A rule changes: its next number (the caller saves both with `saveRule`). */
  private bumpNumber(slot: 'login' | 'pending' | 'activity' | 'background'): void {
    if (this.isPhone()) this.numbers[slot] = ++this.numbers.seq;
  }

  /** A source is added (`at`: when; null: before numbers existed) or removed (undefined); saved like `bumpNumber`. */
  private numberSource(key: string, at: number | null | undefined): void {
    if (!this.isPhone()) return;
    if (at === undefined) delete this.numbers.sources[key];
    else this.numbers.sources[key] = { n: ++this.numbers.seq, at };
  }

  /** Every source configured now has its number (one from before numbers existed gets one: its next read is a baseline). */
  private prepareReminders(): void {
    const seq = this.numbers.seq;
    let gone = false;
    for (const { key } of this.state.sources) {
      if (this.numbers.sources[key]) continue;
      const at = this.sourceAddedAt.get(key) ?? (this.rec.inbox ? this.now() : null);
      if (at !== null) this.sourceAddedAt.set(key, at);
      this.numberSource(key, at);
    }
    for (const key of Object.keys(this.numbers.sources)) if (!this.state.sources.some((s) => s.key === key)) {
      gone = true;
      this.numberSource(key, undefined);
    }
    if (gone || this.numbers.seq !== seq) void this.saveRule();
  }

  /**
   * After a change of a number (its setting written): what it made void goes. `known` = what was known before a change of
   * which items remind: counted again from the data held, silently; a source not read since the start is a baseline next.
   */
  private pruneReminders(known: Record<string, Known> = {}): void {
    if (!this.isPhone()) return;
    this.rec = pruneRecord(this.rec, this.numbers);
    for (const [k, v] of Object.entries(known)) {
      if (this.numbers.sources[k]?.n === v.n && this.pending.wasRead(k)) this.rec.known[k] = { ...v, keys: this.pending.remindedBy(k) };
    }
    void this.saveReminders();
  }

  /** The record on disk, whole, in this session only (the back end refuses it after a sign-out). False: not saved. */
  private saveReminders(): Promise<boolean> {
    const json = JSON.stringify(this.rec);
    // (a rule not saved yet is tried again even when the record itself is as it was)
    if (json === this.recQueued && !Object.keys(this.unsavedRules).length) return this.recWrite;
    this.recQueued = json;
    const row = { sourceKey: REMINDERS_KEY, fetchedAt: this.now(), items: [], reminders: JSON.parse(json) as Reminders } as unknown as SourceSnapshot;
    const session = this.session;
    // it goes by the rules: they are on disk first
    const rules = this.rulesSaved();
    const write = this.cache
      .enqueue(async () => {
        if (!(await rules) || session !== this.session) return false;
        const r = await this.backend.call<{ written: boolean }>('replaceSnapshots', { session, snapshots: [row] });
        return r.written && session === this.session;
      })
      .catch(() => false);
    this.recWrite = write;
    void write.then((ok) => {
      if (!ok && this.recWrite === write) this.recQueued = null;
    });
    return write;
  }

  /** At the start: wait until the shell says who started the app (LAUNCH_WAIT_MS at most). Only where the app is woken in the background. */
  private async learnLaunch(able: Promise<void>): Promise<void> {
    const d = this.deps.desktop;
    if (!d?.launch) return;
    // not known from the first moment on: what the device can do may be told late too
    if (!this.launchSaid) this.launch = 'unknown';
    const said = (async () => {
      // a record on disk says it is a phone
      if (!this.isPhone()) await able;
      if (this.launchSaid) return;
      if (!this.isPhone()) return void (this.launch = 'person');
      const asked = d.launch!().then((l) => this.settleLaunch(l), () => {});
      await Promise.race([asked, this.launchHeard]);
    })();
    let timer: unknown;
    await Promise.race([said, new Promise<void>((r) => (timer = this.timers.setTimeout(r, LAUNCH_WAIT_MS)))]);
    this.timers.clearTimeout(timer as never);
  }

  private launchSaid = false;
  private launchKnown!: () => void;
  private launchHeard: Promise<void> = new Promise((r) => (this.launchKnown = r));

  /** The shell's answer, or an event that says the same: a wake-up, the app in front. The first one counts. */
  private settleLaunch(l: Launch): void {
    if (this.launchSaid || !this.deps.desktop?.launch) return;
    this.launchSaid = true;
    this.launch = l.by;
    if (l.by === 'background') {
      // told late: what the start read and nobody decided on yet is this run's round
      if (!this.startOver || (this.deferred && Math.abs(this.now() - this.deferred.at) < LAUNCH_READ_MS)) this.startRun = l.run;
      void this.backgroundRound(l.run);
    }
    this.launchKnown();
    const d = this.deferred;
    this.deferred = null;
    if (!d) return;
    this.reminding = this.reminding.then(() => this.compareReminders(d)).catch(() => undefined);
    // read from the cache only: in front, what is due to be read in full is read now
    if (l.by === 'person' && this.signedIn) void this.syncNow();
  }

  /** a round that came to nothing made sure of nothing */
  private unconfirm(): void {
    this.confirmed.clear();
    this.undecided = true;
  }

  private undoActivity(): void {
    if (this.activityUndo) this.activity.restore(this.activityUndo.state);
    this.activityUndo = null;
    this.activityReadNow = false;
  }

  /**
   * One round's reads (`read`: the sources read whole or confirmed unchanged) against the record: what is new is known and
   * due in one write; not saved = nothing is sent, and the next round finds it again. Nothing is reminded of what a source
   * the record does not hold for carries, nor of what a person sees by opening the app.
   */
  private async compareReminders(round: RoundReads): Promise<void> {
    if (this.launch === 'unknown') {
      const d = this.deferred;
      this.deferred = !d ? round : { ...round, read: [...new Set([...(d.n === round.n ? d.read : []), ...round.read])], activity: new Map([...d.activity, ...round.activity]) };
      return;
    }
    const { read, viewer, activity } = round;
    const owned = round.front ?? this.launch === 'person';
    this.confirmed = new Set(round.confirmed);
    // which items remind was changed while it read: it says nothing about them; the next round does
    const stale = round.n !== this.numbers.pending;
    this.prepareReminders();
    const session = this.session;
    const front = this.inFront();
    this.rec = pruneRecord(this.rec, this.numbers);
    if (this.dueKept && front) this.rec.due = [];
    this.dueKept = false;
    this.pending.setAudience({ scope: this.state.notifyScope, viewer });
    const configured = this.state.sources.map((s) => s.key);
    const labelOf = (k: string) => this.snapshots.get(k)?.pendingLabel ?? '';
    const now = read.filter((k) => configured.includes(k) && this.snapshots.has(k));
    const first = new Set(
      configured.filter((k) => {
        const was = this.rec.known[k];
        return !was || (now.includes(k) && was.label !== labelOf(k)) || (front && !this.compared.has(k));
      }),
    );
    const told = new Set(configured.flatMap((k) => (first.has(k) ? [] : this.rec.known[k].keys)));
    for (const k of configured) if (!now.includes(k) && this.snapshots.has(k)) this.pending.setContext(this.snapshots.get(k)!);
    const { appeared: found } = this.pending.observe(now.map((k) => this.snapshots.get(k)!), configured, { told, first });
    const appeared = stale ? [] : found;
    if (!this.active) for (const it of appeared) this.unread.add(it.key);

    const before = this.rec;
    const next: Reminders = { ...before, known: { ...before.known }, due: before.due, fails: {} };
    for (const k of stale ? [] : now) {
      this.compared.add(k);
      next.known[k] = { n: this.numbers.sources[k].n, label: labelOf(k), keys: this.pending.remindedBy(k) };
    }
    for (const [k, f] of this.deltaFails) if (f.count > 0 && configured.includes(k)) next.fails[k] = f.count;
    // what a background run read goes out only under the 「后台提醒」 it began under, whoever is in front by now
    const under = (bg: number) => (owned ? null : bg);
    const add = (d: Omit<Due, 'token'>) => {
      if (owned || this.state.backgroundRefresh) next.due = addDue(next.due, d);
    };
    const through = (keys: string[]) => keys.map((k): [string, number] => [k, this.numbers.sources[k].n]);
    const left = this.activityReadNow && front && !this.activityCompared ? new Map<string, ActivityAlert>() : new Map(activity);
    for (const it of appeared) {
      const carriers = this.pending.carriers(it.key);
      // a source not read this time keeps what it knew, and this
      for (const k of carriers) if (!now.includes(k) && next.known[k] && !next.known[k].keys.includes(it.key)) next.known[k] = { ...next.known[k], keys: [...next.known[k].keys, it.key] };
      const a = left.get(it.key);
      left.delete(it.key);
      const said: Part = { n: round.n, bg: under(round.bg), sources: through(carriers), ...itemAlertText(it) };
      add({ key: it.key, url: it.url, pending: said, activity: a ? this.activityPart(a, under(a.bg)) : null });
    }
    for (const a of left.values()) {
      const part = this.activityPart(a, under(a.bg));
      if (part) add({ key: a.key, url: a.url, pending: null, activity: part });
    }
    if (this.activityReadNow) {
      const state = this.activity.save();
      next.inbox = state && { n: this.numbers.activity, viewer: this.activityViewer, state };
    }
    this.rec = next;
    this.badge();
    this.set({ ...this.pendingNow(), ...this.inboxNow() });
    const undo = this.activityUndo;
    const saved = await this.saveReminders();
    if (session !== this.session) return;
    this.undecided = stale || !saved;
    if (!saved) {
      // back to what is on disk — but only what this round put there: a setting may have changed meanwhile
      for (const k of Object.keys(next.known)) {
        if (this.rec.known[k] !== next.known[k] || before.known[k] === next.known[k]) continue;
        if (before.known[k]) this.rec.known[k] = before.known[k];
        else delete this.rec.known[k];
      }
      const added = next.due.filter((d) => !before.due.includes(d));
      const joined = (d: Due) => before.due.find((b) => b.key === d.key && b.token === null && !next.due.includes(b));
      this.rec = pruneRecord({ ...this.rec, inbox: before.inbox, due: this.rec.due.flatMap((d) => (added.includes(d) ? (joined(d) ?? []) : [d])) }, this.numbers);
      if (undo && this.activityUndo === undo) this.undoActivity();
      return;
    }
    if (this.activityReadNow) this.activityCompared = true;
    this.activityReadNow = false;
    if (this.activityUndo === undo) this.activityUndo = null;
    if (this.bgRun === null) void this.flushReminders();
    this.prefetchAppeared(appeared, this.reminding);
  }

  /** a reminder of GitHub's activity as the record keeps it; null = a rule changed since its reading began, or none of its sources is the same addition any more */
  private activityPart(a: ActivityAlert, bg: number | null): Part | null {
    if (a.n !== this.numbers.activity || (bg !== null && bg !== this.numbers.background) || !this.activityStillHolds(a)) return null;
    const live = this.liveSources(a.ctx);
    return { n: a.n, bg, sources: live.map((k): [string, number] => [k, this.numbers.sources[k].n]), title: a.title, body: a.body };
  }

  /**
   * What of an entry may still be said now; null = nothing; 'wait' = cannot tell: no source the latest round made sure of
   * carries it, and one it came through was not made sure of. That the inbox was read says nothing about the sources.
   */
  private stillDue(d: Due): Due | 'wait' | null {
    const cur = pruneRecord({ ...this.rec, due: [d] }, this.numbers).due[0];
    if (!cur) return null;
    let { pending, activity } = cur;
    if (pending) {
      const live = pending.sources.map(([k]) => k);
      const carriers = this.pending.carriers(d.key);
      if (!live.some((k) => this.confirmed.has(k) && carriers.includes(k))) {
        if (live.some((k) => !this.confirmed.has(k))) return 'wait';
        pending = null;
      }
    }
    if (activity) {
      const holding = this.activitySourcesOf()(d.key).map((c) => c.key);
      const live = activity.sources.map(([k]) => k);
      if (!this.activityOn()) activity = null;
      else if (!live.some((k) => this.confirmed.has(k) && holding.includes(k))) {
        if (live.some((k) => !this.confirmed.has(k))) return 'wait';
        activity = null;
      }
    }
    if (!pending && !activity) return null;
    return pending === d.pending && activity === d.activity ? d : { ...d, pending, activity };
  }

  private flushReminders(run?: number): Promise<void> {
    const p = this.reminding.then(() => this.sendReminders(run)).catch(() => undefined);
    this.reminding = p;
    return p;
  }

  /**
   * Hand over what is due, one after the other, each step saved before the next: what may still be said (checked again
   * right before the call) → its token saved → handed over → gone once the system took it. Refused by the system: gone too,
   * said in Settings. The run was over: due again. No answer: it stays with its token, and next time Notification Center
   * is asked for that — there: gone; cannot be read: left for later; not there: sent again under the same token (the
   * maintainer's choice on #957: rather once too often than not at all).
   */
  private async sendReminders(run?: number): Promise<void> {
    const era = this.desktopEra;
    const over = () => era !== this.desktopEra;
    // 「后台提醒」 switched off: a run sends nothing more (what was found in front goes out in front)
    const off = () => run !== undefined && !this.state.backgroundRefresh;
    const d = this.deps.desktop;
    if (!d) return;
    let center: string[] | null | undefined;
    const todo = [...this.rec.due];
    for (let due = todo.shift(); due; due = todo.shift()) {
      let cur: Due = due;
      /** replace the entry (null: drop it) while it is still the one this hand-over is about */
      const put = (next: Due | null): boolean => {
        const i = this.rec.due.indexOf(cur);
        if (over() || i < 0) return false;
        this.rec.due = this.rec.due.flatMap((x, j) => (j === i ? (next ?? []) : [x]));
        if (next) cur = next;
        return true;
      };
      // a background run began meanwhile: what is left goes out at its end
      if (over() || (run === undefined && this.bgRun !== null)) return;
      if (off()) {
        await this.saveReminders();
        return;
      }
      if (!this.rec.due.includes(cur)) continue;
      if (cur.token !== null) {
        if (center === undefined) center = (await d.deliveredTokens?.().catch(() => null)) ?? null;
        if (center === null || !this.rec.due.includes(cur)) continue;
        if (center.includes(cur.token)) {
          put(null);
          await this.saveReminders();
          continue;
        }
      }
      const was = cur;
      const say = this.stillDue(cur);
      if (say === 'wait') {
        // (a token put back above is put back on disk)
        await this.saveReminders();
        continue;
      }
      if (say === null) {
        put(null);
        await this.saveReminders();
        continue;
      }
      const token = cur.token ?? `${this.now().toString(36)}-${++this.tokenSeq}-${Math.random().toString(36).slice(2, 10)}`;
      put({ ...say, token });
      if (!(await this.saveReminders())) {
        put(was);
        return;
      }
      let asked = false;
      const answer = await (this.toDesktop((shell) => {
        if (off() || !this.rec.due.includes(cur) || this.stillDue(cur) !== cur) return null;
        asked = true;
        return shell.notify({ kind: 'item', key: cur.key, url: cur.url, ...dueText(cur) }, run, token);
      }) ?? Promise.resolve(null)).then(
        (x): Delivery | null => x?.answer ?? null,
        (e): Delivery => ({ ok: false, error: (e as Error).message ?? String(e), unknown: true }),
      );
      if (over()) return;
      if (!asked) {
        // changed while its token was saved: looked at once more
        if (put({ ...cur, token: was.token })) todo.unshift(cur);
        continue;
      }
      if (!answer) return;
      if (!answer.ok && answer.expired) {
        put({ ...cur, token: null });
        await this.saveReminders();
        return;
      }
      if (answer.ok || !answer.unknown) put(null);
      this.reportNotification(answer);
      await this.saveReminders();
    }
  }

  // ---- GitHub#752: the notification part of the table's 「收件箱」 ----

  /**
   * The unread threads of the inbox as last read whole whose item is in a data source and was not opened in the
   * app since the thread's latest activity, one per item (its latest). Nothing while the inbox is not read (the
   * setting off, a GitHub App's sign-in, no complete read yet): `inboxRead` false says so. A read that failed
   * changes nothing here — the last complete read stands.
   */
  private inboxNow(): Pick<AppState, 'inboxThreads' | 'inboxRead'> {
    if (!this.activityOn() || !this.activity.started()) return { inboxThreads: [], inboxRead: false };
    const holds = this.activitySourcesOf();
    const by = new Map<string, InboxThread>();
    for (const th of this.activity.threads()) {
      if (!th.unread || holds(th.key).length === 0) continue;
      const opened = this.inboxOpened[th.key];
      if (opened !== undefined && th.updatedAt <= opened) continue;
      const cur = by.get(th.key);
      if (!cur || th.updatedAt > cur.updatedAt) by.set(th.key, { key: th.key, reason: th.reason, updatedAt: th.updatedAt });
    }
    return { inboxThreads: [...by.values()].sort((a, b) => b.updatedAt - a.updatedAt || (a.key < b.key ? -1 : 1)), inboxRead: true };
  }

  /** Hand the list over again when it changed. */
  private refreshInbox(): void {
    const next = this.inboxNow();
    if (next.inboxRead === this.state.inboxRead && JSON.stringify(next.inboxThreads) === JSON.stringify(this.state.inboxThreads)) return;
    this.set(next);
  }

  /** The item is looked at in the app: an unread thread of it leaves 「收件箱」 until it has newer activity. */
  private inboxOpen(key: string): void {
    if (!this.activityOn() || this.activity.unreadOf(key).length === 0) return;
    this.inboxOpened = { ...this.inboxOpened, [key]: this.now() + this.activitySkew };
    this.cache.setSetting(INBOX_OPENED, this.inboxOpened);
    this.refreshInbox();
  }

  /** After a complete inbox read: an item with no unread thread left needs no record. */
  private inboxPrune(): void {
    const keep = Object.entries(this.inboxOpened).filter(([k]) => this.activity.unreadOf(k).length > 0);
    if (keep.length === Object.keys(this.inboxOpened).length) return;
    this.inboxOpened = Object.fromEntries(keep);
    this.cache.setSetting(INBOX_OPENED, this.inboxOpened);
  }

  /** GitHub#752: 「最近完成」's days. Anything but a whole number from 1 to 365 is refused (nothing changes). */
  setDoneDays(days: unknown): void {
    if (!validDoneDays(days) || days === this.state.doneDays) return;
    this.cache.setSetting(DONE_DAYS, days);
    this.set({ doneDays: days });
  }

  // ---- GitHub#713: GitHub's own activity concerning the account (the notification inbox) ----

  /** The inbox is read, and reminds: the setting is on and the sign-in can read it (a GitHub App's cannot). */
  private activityOn(): boolean {
    return this.state.githubActivity && this.state.signedInAppKind !== 'github-app';
  }

  /**
   * An activity reminder still holds right before it goes out: the same sign-in, the setting on, and
   * at least one source it came through still configured as the same addition and still holding the
   * item (the rule pending reminders go by, itemStillHolds — without its pending-label check, which
   * says nothing about this activity).
   */
  private activityStillHolds(a: ActivityAlert): boolean {
    if (a.session !== this.session || !this.activityOn()) return false;
    const now = new Set(this.activitySourcesOf()(a.key).map((c) => c.key));
    return this.liveSources(a.ctx).some((k) => now.has(k));
  }

  /**
   * Which sources hold an item now, each with the time it was added in this run (repository sources:
   * every item of the repository). `skew` = GitHub's clock minus this machine's: the addition times are
   * put on GitHub's clock, the one the inbox's times are on.
   */
  private activitySourcesOf(skew = 0): (key: string) => Covering[] {
    const since = (k: string) => (this.sourceAddedAt.get(k) ?? -Infinity) + skew;
    const repos = new Map<string, string>();
    const boards: [string, Set<string>][] = [];
    for (const src of this.state.sources) {
      if (src.kind === 'repo') repos.set(`${src.owner}/${src.name}`.toLowerCase(), src.key);
      else boards.push([src.key, new Set((this.snapshots.get(src.key)?.items ?? []).map((i) => i.key))]);
    }
    return (key: string) => {
      const found: Covering[] = [];
      const repo = repos.get(key.slice(0, key.lastIndexOf('#')));
      if (repo) found.push({ key: repo, since: since(repo) });
      for (const [k, items] of boards) if (items.has(key)) found.push({ key: k, since: since(k) });
      return found;
    };
  }

  /** Forget the inbox: sign-out, another account, the setting switched off. */
  private forgetActivity(): void {
    this.activity.reset();
    this.activityEtag = null;
    this.activityNextAt = 0;
    this.activityViewer = null;
    this.activityUndo = null;
    this.activityReadNow = false;
    this.markingRead.clear();
  }

  /**
   * One round's part: read the inbox (when due), decide what reminds, read up to
   * COMMENT_READS_PER_ROUND latest comments for the words. A read that failed changes nothing (no
   * reminder, nothing remembered); GitHub refusing it (403 / 404) is said under the setting.
   * Without a shell nothing is notified, so nothing is read.
   */
  private async activityRound(client: GitHubClient, session: number, signal: AbortSignal, viewer: string | null, bg: number): Promise<Map<string, ActivityAlert>> {
    const out = new Map<string, ActivityAlert>();
    // GitHub's interval in full: no early start (the slack of the source retries does not apply here)
    if (!this.deps.desktop || !this.activityOn() || this.now() < this.activityNextAt) return out;
    // GitHub#957: a round that ended before it could decide on what it read (never the case while an answer is waited for)
    if (this.activityUndo && !this.deferred) this.undoActivity();
    if (viewer !== this.activityViewer) {
      this.forgetActivity();
      this.activityViewer = viewer;
    }
    const n = this.numbers.activity;
    let read: { threads: Thread[] | null; etag: string; readAt: number; skew: number; pollSecs: number | null };
    try {
      read = await this.readInbox(client);
    } catch (e) {
      if (signal.aborted || session !== this.session) return out;
      const refused = e instanceof GitHubError && (e.status === 403 || e.status === 404);
      if (refused) this.set({ githubActivityProblem: e.message });
      return out;
    }
    if (signal.aborted || session !== this.session || !this.activityOn() || n !== this.numbers.activity) return out;
    this.activityEtag = read.etag;
    this.activityNextAt = this.now() + (read.pollSecs ?? ACTIVITY_POLL_SECS) * 1000;
    if (this.state.githubActivityProblem) this.set({ githubActivityProblem: null });
    this.activitySkew = read.skew;
    // GitHub#957: a phone takes this back when what it decides cannot be saved
    if (this.isPhone()) this.activityUndo ??= { state: this.activity.save() };
    this.activityReadNow = true;
    const candidates = this.activity.observe(read.threads, this.activitySourcesOf(read.skew), read.readAt);
    this.inboxPrune();
    // which source additions each reminder stands on, fixed now — before any wait below: a source
    // removed and added back while a comment is read is another addition, and must not carry it
    const ctxs = candidates.map((c) => this.noticeContext(c.sources));
    // GitHub#957: a person opened the app: what came meanwhile is not reminded of, so no words are read for it
    if (this.isPhone() && !this.activityCompared && this.inFront()) return out;
    let reads = 0;
    for (const [i, c] of candidates.entries()) {
      let comment: CommentFacts | null = null;
      if (c.readComment && reads < COMMENT_READS_PER_ROUND) {
        reads++;
        comment = await this.readComment(client, c.thread.commentUrl!);
        if (signal.aborted || session !== this.session || n !== this.numbers.activity) return new Map();
      }
      const text = activityText(c, comment, viewer);
      const item = this.findItem(c.thread.key);
      out.set(c.thread.key, { key: c.thread.key, session, n, bg, ctx: ctxs[i], url: item?.url ?? threadWebUrl(c.thread, this.deps.endpoints, comment), ...text });
    }
    return out;
  }

  /** The whole inbox (every page); null threads = GitHub says it is unchanged since `activityEtag`. Throws when any page fails. */
  private async readInbox(client: GitHubClient): Promise<{ threads: Thread[] | null; etag: string; readAt: number; skew: number; pollSecs: number | null }> {
    // GitHub#807: the log's stage (each page under its number)
    client = client.tagged({ stage: 'notifications' });
    const first = await client.tagged({ page: 1 }).conditional('GET', ACTIVITY_PATH, this.activityEtag);
    const local = this.now();
    // GitHub's clock minus this machine's (the Date header, whole seconds): a source's addition,
    // taken on this machine's clock, is compared with GitHub's times only after this correction.
    // No usable Date = the skew is unknown, not zero: the read counts as failed (nothing is judged
    // or remembered, the version tag and the next read time stay), and the next round reads again
    if (first.serverAt === null) throw new GitHubError('http', t('GitHub 通知列表的回应没有可用的时间'));
    const readAt = first.serverAt;
    const skew = readAt - local;
    if (first.status === 304) return { threads: null, etag: first.etag, readAt, skew, pollSecs: first.pollSecs };
    const raw: unknown[] = [];
    let page = first;
    for (let n = 2; ; n++) {
      if (!Array.isArray(page.body)) throw new GitHubError('http', t('GitHub 通知列表的回应不是数组'));
      raw.push(...page.body);
      if (!page.next) break;
      page = await client.tagged({ page: n }).conditional('GET', page.next, null);
    }
    return { threads: parseThreads(raw), etag: first.etag, readAt, skew, pollSecs: first.pollSecs };
  }

  /** One latest comment, for the words of a reminder; null = not read (the reminder says "有新动态"). */
  private async readComment(client: GitHubClient, url: string): Promise<CommentFacts | null> {
    const api = this.deps.endpoints.api;
    if (!url.startsWith(`${api}/`)) return null;
    try {
      return parseComment(await client.tagged({ stage: 'notifications', page: undefined }).rest('GET', url.slice(api.length)));
    } catch {
      return null;
    }
  }

  /**
   * GitHub#713: the item is looked at in the app — with the setting on, its unread GitHub
   * notifications are marked read, one request each. Decided right before each goes out (still
   * the same account, both settings still on, the thread still unread here). GitHub refusing it
   * (403 / 404) is said under the setting; no answer changes nothing (the next opening tries again).
   */
  private markActivityRead(key: string): void {
    if (!this.activityOn() || !this.state.githubActivityMarkRead) return;
    const session = this.session;
    for (const th of this.activity.unreadOf(key)) {
      if (this.markingRead.has(th.id)) continue;
      const job = (async () => {
        if (session !== this.session || !this.activityOn() || !this.state.githubActivityMarkRead || !this.activity.unreadOf(key).some((x) => x.id === th.id)) return;
        try {
          await this.client(session).rest('PATCH', `/notifications/threads/${encodeURIComponent(th.id)}`);
          if (session !== this.session) return;
          this.activity.markedRead(th.id);
          if (this.state.githubMarkReadProblem) this.set({ githubMarkReadProblem: null });
          this.refreshInbox();
        } catch (e) {
          if (session === this.session && e instanceof GitHubError && (e.status === 403 || e.status === 404)) this.set({ githubMarkReadProblem: e.message });
        }
      })().finally(() => {
        if (this.markingRead.get(th.id) === job) this.markingRead.delete(th.id);
      });
      this.markingRead.set(th.id, job);
    }
  }

  /** GitHub#713: every "mark read" request on its way has its answer (for the tests). */
  async activitySettled(): Promise<void> {
    while (this.markingRead.size) await Promise.all([...this.markingRead.values()]);
  }

  /**
   * GitHub#328: read the details of the items just notified ahead of the click, at most
   * PREFETCH_PER_ROUND a round. An item's read goes out only once the notifications and the badge
   * of its own round have been handed to the shell and answered (a hidden window may hold back a
   * request sent next to another one — see desktopCalls): every queued item carries that wait
   * itself, so a loop still busy with an earlier round cannot send it early (PR #331 review
   * round 1). Without a shell nothing is notified, so nothing is read ahead.
   */
  private prefetchAppeared(appeared: Item[], after: Promise<unknown> = this.desktopCalls): void {
    if (!this.deps.desktop || !appeared.length) return;
    const session = this.session;
    // `after`: everything this round queued for the shell so far — observePending calls this last, a phone's round after
    // its hand-overs were queued
    for (const it of appeared.slice(0, PREFETCH_PER_ROUND)) {
      if (this.prefetchQueue.some((q) => q.key === it.key)) continue;
      this.prefetchQueue.push({ key: it.key, ctx: this.noticeContext(this.pending.carriers(it.key)), session, after });
    }
    void this.runPrefetch();
  }

  /**
   * The one loop that sends the reads, one at a time, in the order queued. Each waits for its
   * round's calls to the shell, and is then decided right before it goes out by the rule its
   * notification goes out by (still pending through a source it came from, same account). A
   * failed read is nobody's problem: nothing is shown or retried, the panel reads when the item
   * is opened.
   */
  private async runPrefetch(): Promise<void> {
    if (this.prefetching) return;
    this.prefetching = true;
    const gen = this.prefetchGen;
    for (;;) {
      const q = this.prefetchQueue.shift();
      if (!q) break;
      await q.after;
      // signed out meanwhile: the queue and the flag belong to whoever came after
      if (gen !== this.prefetchGen) return;
      if (q.session !== this.session || !this.itemStillHolds(q.ctx, q.key)) continue;
      await this.readDetail(q.key).catch(() => undefined);
      if (gen !== this.prefetchGen) return;
    }
    this.prefetching = false;
  }

  /** Every detail read ahead so far has ended (the tests wait on this). */
  async prefetchSettled(): Promise<void> {
    await this.desktopSettled();
    while (this.prefetching || this.prefetchQueue.length) await new Promise((r) => setTimeout(r, 5));
  }

  /**
   * What the system did with a notification: a refusal is shown on the board
   * and in Settings instead of failing silently; the next one that goes out clears it.
   */
  private reportNotification(result: Delivery): void {
    const problem = result.ok ? null : result.error;
    if (problem !== this.state.notifyProblem) this.set({ notifyProblem: problem });
  }

  /** GitHub#577: the shell's system, once; anything else than its three words is "not known" */
  private async readSystem(): Promise<void> {
    let v: AppState['desktopSystem'] = null;
    try {
      const s = await this.deps.desktop?.system?.();
      v = s === 'macos' || s === 'windows' || s === 'other' ? s : null;
    } catch {
      v = null;
    }
    if (v !== this.state.desktopSystem) this.set({ desktopSystem: v });
  }

  /** GitHub#777: the shell's list of what this device can do, once; anything not exactly that shape is "not said" */
  private async readCapabilities(): Promise<void> {
    let v: Capabilities | null = null;
    try {
      const c: unknown = await this.deps.desktop?.capabilities?.();
      if (c && typeof c === 'object' && Object.keys(c).length === CAPABILITY_KEYS.length && CAPABILITY_KEYS.every((k) => typeof (c as Record<string, unknown>)[k] === 'boolean')) v = c as Capabilities;
    } catch {
      v = null;
    }
    if (v?.backgroundRefresh) this.phone = true;
    this.set({ capabilities: v });
    if (this.phone) this.prepareReminders();
    // GitHub#779: the shell asks the system for background wake-ups only once told the setting
    if (v?.backgroundRefresh) this.toDesktop((d) => d.setBackgroundRefresh?.(this.state.backgroundRefresh) ?? null)?.catch(() => {});
  }

  private async readLoginItem(): Promise<void> {
    let v: boolean | null = null;
    try {
      v = (await this.deps.desktop?.loginItem()) ?? null;
    } catch {
      v = null;
    }
    if (v !== this.state.launchAtLogin) this.set({ launchAtLogin: v });
  }

  async setLaunchAtLogin(on: boolean): Promise<void> {
    if (!this.deps.desktop || this.state.launchAtLogin === null) return;
    try {
      await this.deps.desktop.setLoginItem(Boolean(on));
    } catch {
      /* read back below shows what the system actually has */
    }
    await this.readLoginItem();
  }

  // ---- the app updating itself (GitHub#184): the shell decides and reports; this only shows and asks ----

  /** bumps on every status the shell sends: a read that started before one is older than it */
  private updateSeq = 0;

  private async readUpdate(): Promise<void> {
    const d = this.deps.desktop;
    if (!d) return;
    const seq = this.updateSeq;
    let v: UpdateStatus | null = null;
    try {
      v = (await d.updateStatus()) ?? null;
    } catch {
      v = null;
    }
    if (seq === this.updateSeq) this.set({ update: v });
  }

  private onUpdate(status: UpdateStatus): void {
    this.updateSeq++;
    this.set({ update: status });
  }

  async checkUpdate(): Promise<void> {
    await this.deps.desktop?.checkUpdate().catch(() => {});
  }

  async setAutoUpdate(on: boolean): Promise<void> {
    await this.deps.desktop?.setAutoUpdate(Boolean(on)).catch(() => {});
  }

  async setUpdateChannel(channel: 'stable' | 'dev'): Promise<void> {
    await this.deps.desktop?.setUpdateChannel(channel === 'dev' ? 'dev' : 'stable').catch(() => {});
  }

  async dismissUpdate(version: string): Promise<void> {
    await this.deps.desktop?.dismissUpdate(String(version)).catch(() => {});
  }

  async dismissInstalledUpdate(version: string): Promise<void> {
    await this.deps.desktop?.dismissInstalledUpdate(String(version)).catch(() => {});
  }

  async restartToUpdate(): Promise<void> {
    await this.deps.desktop?.restartToUpdate().catch(() => {});
  }

  /**
   * Events from the shell, one at a time: a sync beat (the shell keeps time,
   * so a hidden window keeps syncing) or a clicked notification.
   */
  async runDesktopEvents(): Promise<void> {
    const d = this.deps.desktop;
    if (!d || this.eventsRunning) return;
    this.eventsRunning = true;
    while (this.eventsRunning) {
      let ev: DesktopEvent;
      try {
        ev = await d.nextEvent();
      } catch {
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      if (!this.eventsRunning) break;
      this.onDesktopEvent(ev);
    }
  }

  /**
   * GitHub#779: the phone's system woke the app in the background for a short while (about 30 s): one ordinary round —
   * the same reads, the same "what became pending", the same icon number as in front — then the notifications it
   * decided are handed to the shell marked with the run, and the shell is told the run is done. Who owns what, at every
   * step (one rule: the newest wake-up owns the round and what is due; an older one only ends itself):
   *   wake-up              `bgRun` = this run at once — from then on every notification decided waits in the record
   *   start under way      waited for; the system launched the app for this run (GitHub#957): the start's round is its round,
   *                        also when this is told a little late (`LAUNCH_READ_MS`)
   *   not signed in / off  done, not finished; `bgRun` let go if still this run's
   *   the round            the one sync round (`syncNow`): a newer wake-up during it shares it and queues one more read
   *   after the round      a newer wake-up came meanwhile (`bgRun` is not this run): done, not finished, nothing touched —
   *                        the newer one hands over what is due
   *   hand-over            the shell's earlier answers are waited for first (a notification refused for an earlier run
   *                        is due again by then), then everything due goes out marked with this run (`sendReminders`); the
   *                        shell hands it to the system only while the run is open (src-tauri/src/bg_refresh.rs
   *                        `deliver`, after the permission question too) — refused ones stay due
   *   done                 finished only when the round read every source, what it decided is saved, and nothing is left due
   *   sign-out             what is due is dropped with the account (`dropMirror`)
   * Whatever stays due goes out with the next round, background or in front, or after a restart; checked again first.
   */
  private async backgroundRound(run: number): Promise<void> {
    // GitHub#957: told twice when the app was started for it (the shell's answer, and the event)
    if (this.lastRun === run) return;
    this.lastRun = run;
    let finished = false;
    this.bgRun = run;
    const mine = () => this.bgRun === run;
    try {
      await this.started;
      if (mine() && this.signedIn && this.state.backgroundRefresh) {
        // GitHub#957: the app was started for this run: its first round was this run's check
        if (this.startRun !== run) await this.syncNow();
        if (mine()) {
          await this.reminding;
          if (mine()) {
            this.bgRun = null;
            await this.flushReminders(run);
            const s = this.state.sync;
            finished = this.signedIn && !s.offline && !s.problem && s.sources.every((st) => st.ok) && this.rec.due.length === 0 && !this.undecided && (await this.saveReminders()) && !Object.keys(this.unsavedRules).length;
          }
        }
      }
    } catch {
      finished = false;
    } finally {
      if (mine()) this.bgRun = null;
    }
    await this.deps.desktop?.backgroundDone?.(run, finished).catch(() => false);
  }

  stopDesktopEvents(): void {
    this.eventsRunning = false;
  }

  /** One event from the shell (also what the tests feed). */
  onDesktopEvent(ev: DesktopEvent): void {
    if (ev.kind === 'active' || ev.kind === 'inactive') {
      this.active = ev.kind === 'active';
      if (this.active) {
        this.settleLaunch({ by: 'person' });
        this.markRead();
        // GitHub#522: the detail in front is looked at again now that the window is
        if (this.shownItem) this.itemSeen(this.shownItem);
        // GitHub#899: back from the browser: the issue may have been submitted there just now
        void this.webDraftTick();
      }
      return;
    }
    if (ev.kind === 'resumed') {
      // GitHub#778: a phone's app came back to the foreground — what it shows may be old: a round now, not at the next
      // beat (`syncNow`: a round already running takes it over, as for every other ask)
      this.settleLaunch({ by: 'person' });
      if (this.signedIn) void this.syncNow();
      return;
    }
    if (ev.kind === 'backgroundRefresh') {
      this.phone = true;
      this.settleLaunch({ by: 'background', run: ev.run });
      void this.backgroundRound(ev.run);
      return;
    }
    if (ev.kind === 'tick') {
      // GitHub#733: the hover says when the shell's beat last came; the watch asks for a round when it does not
      this.lastTimedAskAt = this.now();
      this.set({ sync: { ...this.state.sync, beatAt: this.lastTimedAskAt } });
      this.timedSync(ev.everyMs);
      return;
    }
    if (ev.kind === 'update') {
      this.onUpdate(ev.status);
      return;
    }
    if (ev.kind === 'closeTab') {
      // GitHub#397: the shell's "close" key (macOS: the menu's ⌘W) — the window closes the tab in front, or asks for the window to close
      this.set({ closeTabReq: ++this.closeTabSeq });
      return;
    }
    // a click: the item's detail in the app; an item no longer on the board opens on GitHub instead
    if (this.state.phase === 'ready' && this.findItem(ev.key)) {
      this.set({ focus: { key: ev.key, seq: ++this.focusSeq } });
    } else if (ev.url) {
      void this.backend.call('openExternal', { url: ev.url }).catch(() => {});
    }
  }

  /** Write snapshots read in `session`; false when that session is over (nothing lands, here or on disk). */
  private async writeSnapshots(session: number, snaps: SourceSnapshot[]): Promise<boolean> {
    if (!snaps.length) return session === this.session;
    const r = await this.cache.enqueue(() => this.backend.call<{ written: boolean }>('replaceSnapshots', { session, snapshots: snaps }));
    return r.written && session === this.session;
  }

  /**
   * GitHub#229: land snapshots one after the other. `build` runs in the write queue, against
   * memory as every earlier landing left it, so a later landing never builds on a copy an
   * earlier one has since replaced. It returns the rows to write and `commit`, which records
   * which reads these rows hold. Only after the disk took the rows, in this session, does
   * memory take them (the ones `keep` still accepts then) and `commit` run, in the same step:
   * a read whose rows did not reach the disk leaves no trace — no row, no read time — so it
   * is never taken for evidence (PR #240 plan review round 2).
   * `ended`: the session is over; `failed`: the write threw or was refused (nothing landed).
   */
  private landSnapshots(
    session: number,
    build: () => { rows: SourceSnapshot[]; commit: (keep: (sourceKey: string) => boolean) => void },
    keep: (sourceKey: string) => boolean,
    /** GitHub#808: the account the rows were read as — the back end writes them only while the cache is still that account's */
    login?: string,
  ): Promise<{ kind: 'landed'; rows: SourceSnapshot[] } | { kind: 'ended' } | { kind: 'failed'; reason: string; error?: unknown }> {
    return this.cache.enqueue(async () => {
      if (session !== this.session) return { kind: 'ended' as const };
      const plan = build();
      if (plan.rows.length) {
        let r: { written: boolean };
        try {
          r = await this.backend.call<{ written: boolean }>('replaceSnapshots', { session, snapshots: plan.rows, ...(login !== undefined ? { login } : {}) });
        } catch (e) {
          return { kind: 'failed' as const, reason: t('没能存到本机：{why}', { why: (e as Error).message }), error: e };
        }
        if (session !== this.session) return { kind: 'ended' as const };
        if (!r.written) return { kind: 'failed' as const, reason: t('没能存到本机') };
      }
      const rows = plan.rows.filter((snap) => keep(snap.sourceKey));
      for (const snap of rows) this.snapshots.set(snap.sourceKey, snap);
      plan.commit(keep);
      return { kind: 'landed' as const, rows };
    });
  }

  /** the newest read of this item that landed in this source (recorded only once its rows were on disk) */
  private readAt(sourceKey: string, key: string): number {
    return Math.max(this.sourceReadAt.get(sourceKey) ?? 0, this.itemReadAt.get(`${sourceKey}\n${key}`) ?? 0);
  }

  /**
   * GitHub#808: may a copy of `key` read by `issuedAt` land in this source? The one rule of the three ways a
   * read lands — a round's page, a source read whole, a re-read of one item (data/landing.ts):
   *   older       a read that went out later already landed it here: this copy does not land
   *   same-round  the copy shown came from an earlier page of this very read: merge the two part by part
   *   take        this copy lands as it is
   */
  private landVerdict(sourceKey: string, key: string, issuedAt: number): 'older' | 'same-round' | 'take' {
    if (this.readAt(sourceKey, key) > issuedAt) return 'older';
    return this.landMarks.get(`${sourceKey}\n${key}`)?.round === issuedAt ? 'same-round' : 'take';
  }

  /**
   * GitHub#808: a page of a round's read of `src` is complete: put it on the board now — its items added
   * or updated (never one taken away: only the source read whole does that), the source's own records
   * (read time, change-check point) untouched. Pages that come while the source's previous write is
   * waiting or running go in one write. Nothing lands once the round is dropped, the session ended, the
   * source was removed, or the cache is no longer bound to the round's account (the back end refuses).
   */
  private landPage(ctx: LandCtx, src: SourceConfig, page: SourcePage): void {
    for (const it of page.items) this.pageSent.set(it, page.sent);
    if (!ctx.live() || !ctx.current(src.key)) return;
    const due = this.pagesDue.get(src.key);
    if (due && due.ctx === ctx) {
      due.pages.push(page);
      return;
    }
    this.pagesDue.set(src.key, { ctx, pages: [page] });
    const build = () => {
      const mine = this.pagesDue.get(src.key);
      if (!mine || mine.ctx !== ctx) return { rows: [], commit: () => {} };
      this.pagesDue.delete(src.key);
      if (!ctx.live() || !ctx.current(src.key)) return { rows: [], commit: () => {} };
      const base = this.snapshots.get(src.key);
      // a source with nothing shown yet: these pages are all it has (`partial`: no read time of its own)
      const snap: SourceSnapshot = base ? { ...base } : { sourceKey: src.key, fetchedAt: ctx.startedAt, items: [], partial: true };
      const items = [...snap.items];
      const at = new Map(items.map((it, i) => [it.key, i]));
      const ids = snap.boardItemIds ? [...snap.boardItemIds] : null;
      const marks = new Map<string, LandMark>();
      for (const p of mine.pages) {
        if (!snap.project && p.project) snap.project = p.project;
        for (const it of p.items) {
          const verdict = this.landVerdict(src.key, it.key, ctx.issuedAt);
          if (verdict === 'older') continue;
          let next = it;
          let mark = markOf(it, ctx.issuedAt, p.sent);
          const i = at.get(it.key);
          const held = marks.get(it.key) ?? (verdict === 'same-round' ? this.landMarks.get(`${src.key}\n${it.key}`) : undefined);
          if (held && i !== undefined) ({ item: next, mark } = mergeCopies(items[i], held, it, mark));
          if (i !== undefined) items[i] = next;
          else {
            at.set(it.key, items.length);
            items.push(next);
            const id = next.projects[0]?.itemId;
            if (ids && id && !ids.includes(id)) ids.push(id);
          }
          marks.set(it.key, mark);
        }
      }
      if (!marks.size) return { rows: [], commit: () => {} };
      return {
        rows: [{ ...snap, items, ...(ids ? { boardItemIds: ids } : {}) }],
        commit: (keep: (sourceKey: string) => boolean) => {
          if (!keep(src.key)) return;
          const landedKeys = ctx.committed.get(src.key) ?? new Set<string>();
          ctx.committed.set(src.key, landedKeys);
          for (const k of marks.keys()) landedKeys.add(k);
          for (const [k, m] of marks) {
            this.landMarks.set(`${src.key}\n${k}`, m);
            const rk = `${src.key}\n${k}`;
            this.itemReadAt.set(rk, Math.max(this.itemReadAt.get(rk) ?? 0, ctx.issuedAt));
          }
        },
      };
    };
    const write = this.storeFor(ctx, this.landSnapshots(ctx.session, build, ctx.current, ctx.login)).then((r) => {
      if (r.kind === 'failed') ctx.writeFailed ??= r;
      if (r.kind !== 'landed' || !r.rows.length) return;
      this.feedSnapshots(r.rows, ctx.issuedAt);
      this.set({});
    });
    const settled = write.catch(() => {});
    ctx.writes.push(settled);
    ctx.sourceWrites.set(src.key, [...(ctx.sourceWrites.get(src.key) ?? []), settled]);
  }

  /**
   * GitHub#808: a source's status as soon as that source is over — read whole (once saved), confirmed unchanged
   * or failed — without waiting for the round's other sources. A failure keeps the retry it showed: the count
   * of failures in a row moves once, at the round's end (`noteResult`), which then sets every status again.
   */
  private showSourceStatus(st: SourceStatus): void {
    const prev = this.state.sync.sources.find((x) => x.sourceKey === st.sourceKey);
    let shown = st;
    if (!st.ok) {
      // a source never read whole has no read time to show
      const snap = this.snapshots.get(st.sourceKey);
      shown = { ...st, dataFrom: snap && !snap.partial ? snap.fetchedAt : null, ...(prev?.retry ? { retry: prev.retry } : {}) };
    } else if (st.dataFrom !== null) this.checkedAt.set(st.sourceKey, Math.max(st.dataFrom, this.checkedAt.get(st.sourceKey) ?? 0));
    const sources = prev ? this.state.sync.sources.map((x) => (x === prev ? shown : x)) : [...this.state.sync.sources, shown];
    this.set({ sync: { ...this.state.sync, sources } });
  }

  /** GitHub#808: a write of a round while it reads: the round is saving meanwhile (the watch never cuts a save) */
  private storeFor<T>(ctx: LandCtx, p: Promise<T>): Promise<T> {
    const run = ctx.run;
    const step = (s: SyncStep) => {
      if (this.round !== run) return;
      this.step = s;
      this.publishManual();
    };
    ctx.storing++;
    run.reading = false;
    step('store');
    const done = () => {
      ctx.storing--;
      if (ctx.storing === 0 && ctx.inRead && ctx.live()) {
        run.reading = true;
        step('read');
      }
    };
    return this.tracked(run, p).finally(done);
  }

  /**
   * GitHub#229 (PR #240 plan revision 1): what GitHub holds in this field, from reads issued
   * at `since` or later that landed — the one place every decision taken on GitHub's value
   * reads it (the checks of a change, the end of a watch, the check before a resend).
   * Only the board data counts, never a read's own answer: an answer that came back after a
   * newer one, or whose rows never reached the disk, is no evidence. Among the sources that
   * qualify the newest read wins. A Project field is only read in that Project's source;
   * an item a qualifying Project source no longer has is `absent` there.
   * `own`: the read's own copy, passed only when no source carries the item at all (then
   * nothing newer can have landed) — labels and milestone only, a Project field never.
   * null: no evidence that new.
   */
  private evidence(key: string, field: EditField, since: number, own: Item | null = null): { value: EditValue } | 'absent' | null {
    let best: { value: EditValue; at: number } | null = null;
    let absent = false;
    for (const snap of this.snapshots.values()) {
      const at = this.readAt(snap.sourceKey, key);
      if (at < since) continue;
      if ((field.kind === 'status' || field.kind === 'iteration') && snap.project?.key !== field.projectKey) continue;
      const item = snap.items.find((i) => i.key === key);
      const value = item ? fieldValue(item, field) : undefined;
      if (value === undefined) {
        if (field.kind === 'status' || field.kind === 'iteration') absent = true;
        continue;
      }
      if (!best || at > best.at) best = { value, at };
    }
    if (best) return { value: best.value };
    if (own && field.kind !== 'status' && field.kind !== 'iteration') {
      const value = fieldValue(own, field);
      if (value !== undefined) return { value };
    }
    return absent ? 'absent' : null;
  }

  private bumpEpoch(key: string): void {
    this.epochs.set(key, ++this.epochSeq);
  }

  /**
   * GitHub#899: what is to be written on a new issue's boards belongs to the sources as they are when it is asked for.
   * Taken there, before the first wait and for all the boards at once; the answer is asked before every write: false
   * once the session is another one or that source was removed — added again it is another source.
   */
  private boardClaims(keys: string[]): (key: string) => boolean {
    const session = this.session;
    const is = (k: string) => (this.state.sources.some((s) => s.key === k) ? (this.epochs.get(k) ?? 0) : null);
    const at = new Map(keys.map((k) => [k, is(k)]));
    return (k) => session === this.session && typeof at.get(k) === 'number' && at.get(k) === is(k);
  }

  /**
   * Which kind of GitHub application the next sign-in uses. It never touches
   * the current sign-in: a token is refreshed with the app it came from.
   */
  setAppKind(kind: string): void {
    if (!APP_KINDS.includes(kind as AppKind)) return;
    const k = kind as AppKind;
    this.cache.setSetting('appKind', k);
    this.set({ appKind: k, ...this.clientIdFor(k) });
  }

  /** Saves the Client ID override of the kind currently chosen; '' = back to the built-in one. */
  setClientId(id: string): void {
    const v = id.trim();
    this.cache.setSetting(CLIENT_ID_SETTING[this.state.appKind], v);
    this.set(this.clientIdFor(this.state.appKind));
  }

  private clientIdFor(kind: AppKind): { clientId: string; clientIdIsDefault: boolean } {
    const override = this.cache.getSetting<string>(CLIENT_ID_SETTING[kind], '');
    return { clientId: override || this.defaultClientIds[kind], clientIdIsDefault: !override };
  }

  /**
   * The saved choice; OAuth app when none was saved. A preview build had only
   * one Client ID box: a GitHub App's ID saved there (they start with "Iv",
   * an OAuth app's with "Ov" or a hex string) means that user had chosen a
   * GitHub App, so it moves to the GitHub App's box and that kind is kept.
   */
  private loadAppKind(): AppKind {
    const saved = this.cache.getSetting<string | null>('appKind', null);
    if (APP_KINDS.includes(saved as AppKind)) return saved as AppKind;
    const old = this.cache.getSetting<string>(CLIENT_ID_SETTING.oauth, '');
    const kind: AppKind = /^Iv/.test(old) ? 'github-app' : 'oauth';
    if (kind === 'github-app') {
      this.cache.setSetting(CLIENT_ID_SETTING['github-app'], old);
      this.cache.setSetting(CLIENT_ID_SETTING.oauth, '');
    }
    this.cache.setSetting('appKind', kind);
    return kind;
  }

  // ---- sources & view ------------------------------------------------------

  addSource(input: string): { ok: boolean; error?: string } {
    const src = parseSource(input);
    if (!src) return { ok: false, error: t('认不出这个地址：Project 请贴网址（https://github.com/orgs/<组织>/projects/<编号>），仓库写「组织/仓库名」') };
    if (this.state.sources.some((s) => s.key === src.key)) return { ok: false, error: t('这个来源已经加过了') };
    const sources = [...this.state.sources, src];
    this.bumpEpoch(src.key);
    this.sourceAddedAt.set(src.key, this.now());
    this.numberSource(src.key, this.now());
    void this.saveRule('sources', sources);
    const view = this.state.view.selected ? { ...this.state.view, selected: [...this.state.view.selected, src.key] } : this.state.view;
    this.cache.setSetting('view', view);
    // a Project brings its saved web view along (again when it is removed and added back)
    if (src.kind === 'project') {
      const pending = this.pendingImports().filter((p) => p.sourceKey !== src.key);
      this.cache.setSetting(PENDING_IMPORTS, [...pending, { sourceKey: src.key, ...(src.view !== undefined ? { view: src.view } : {}), touched: [] }]);
    }
    this.set({ sources, view });
    void this.syncNow();
    return { ok: true };
  }

  removeSource(key: string): void {
    const sources = this.state.sources.filter((s) => s.key !== key);
    // GitHub#397: an open tab's item this source carried stays known — as the tab's own copy, off any board
    for (const t of this.tabList) {
      const it = this.snapshots.get(key)?.items.find((i) => i.key === t.key);
      if (it && !this.tabOwn.has(t.key)) this.tabOwn.set(t.key, { ...it, projects: [], sources: [] });
    }
    this.bumpEpoch(key);
    // GitHub#258: its watches and their buttons end with it (adding it again does not bring them back)
    for (const j of this.state.creates) if (j.watch?.some((w) => w.projectKey === key)) this.patchWatch(j.id, key, () => null);
    // GitHub#899: and so does everything still to be done there for a new issue — what a notice would retry, …
    for (const j of this.state.creates) if (j.boards?.some((b) => b.projectKey === key)) this.settleCreate({ ...j, boards: j.boards.filter((b) => b.projectKey !== key) });
    // … and what is still to be filled in for a page opened on GitHub. Work already on its way holds a claim (`boardClaims`)
    if (this.webDrafts.some((d) => d.boards.some((b) => b.projectKey === key))) this.storeWebDrafts(this.webDrafts.map((d) => ({ ...d, boards: d.boards.filter((b) => b.projectKey !== key) })));
    this.numberSource(key, undefined);
    void this.saveRule('sources', sources);
    this.cache.deleteSnapshot(key);
    this.snapshots.delete(key);
    this.checks.delete(key);
    this.checkedAt.delete(key);
    // GitHub#229: the read times of that addition go with it
    this.sourceReadAt.delete(key);
    for (const k of [...this.itemReadAt.keys()]) if (k.startsWith(`${key}\n`)) this.itemReadAt.delete(k);
    for (const k of [...this.landMarks.keys()]) if (k.startsWith(`${key}\n`)) this.landMarks.delete(k);
    this.pagesDue.delete(key);
    // its own items stop counting, silently
    this.pending.prune(sources.map((s) => s.key));
    this.pruneReminders();
    this.badge();
    this.state = { ...this.state, ...this.pendingNow() };
    const view = this.state.view.selected ? { ...this.state.view, selected: this.state.view.selected.filter((k) => k !== key) } : this.state.view;
    this.cache.setSetting('view', view);
    this.cache.setSetting(PENDING_IMPORTS, this.pendingImports().filter((p) => p.sourceKey !== key));
    this.set({ sources, view, sync: { ...this.state.sync, sources: this.state.sync.sources.filter((s) => s.sourceKey !== key) } });
    // GitHub#397: and those items are checked by themselves from now on — the first time right away
    if (this.tabList.length && this.signedIn) void this.checkTabs();
  }

  /** A change made by the user. Invalid values are ignored as a whole. */
  setView(patch: ViewPatch): void {
    const merged = {
      ...this.state.view,
      ...patch,
      table: { ...this.state.view.table, ...(patch.table ?? {}) },
      showClosed: { ...this.state.view.showClosed, ...(patch.showClosed ?? {}) },
    };
    if (!isValidView(merged)) return;
    const view: ViewSettings = merged;
    const touched = Object.keys(patch).flatMap((k) => (k === 'table' ? Object.keys(patch.table ?? {}).map((t) => `table.${t}`) : [k]));
    const pending = this.pendingImports();
    if (pending.length && touched.length) {
      this.cache.setSetting(
        PENDING_IMPORTS,
        pending.map((p) => ({ ...p, touched: [...new Set([...p.touched, ...touched])] })),
      );
    }
    this.cache.setSetting('view', view);
    this.set({ view });
  }

  private pendingImports(): PendingImport[] {
    const raw = this.cache.getSetting<unknown>(PENDING_IMPORTS, []);
    return Array.isArray(raw) ? raw.filter((p): p is PendingImport => typeof p?.sourceKey === 'string' && Array.isArray(p.touched)) : [];
  }

  /** Apply the saved web view of Projects read completely for the first time since they were added. */
  private applyImports(accepted: SourceSnapshot[]): void {
    let pending = this.pendingImports();
    if (!pending.length) return;
    let view = this.state.view;
    for (const snap of accepted) {
      const p = pending.find((x) => x.sourceKey === snap.sourceKey);
      if (!p || !snap.project) continue;
      pending = pending.filter((x) => x !== p);
      const { view: saved, note } = pickView(snap.project, p.view);
      if (!saved) {
        view = { ...view, imported: { sourceKey: snap.sourceKey, viewNumber: 0, viewName: '', notes: [note!] } };
        continue;
      }
      const patch = importView(saved, snap.project, view, note);
      const next: ViewSettings = { ...view, table: { ...view.table } };
      for (const k of ['layout', 'query', 'mode', 'swimlanes'] as const) {
        if (!p.touched.includes(k)) (next as any)[k] = patch[k];
      }
      for (const k of Object.keys(patch.table) as (keyof ViewSettings['table'])[]) {
        if (!p.touched.includes('table') && !p.touched.includes(`table.${k}`)) (next.table as any)[k] = patch.table[k];
      }
      next.imported = patch.imported;
      view = normalizeView(next);
    }
    this.cache.setSetting(PENDING_IMPORTS, pending);
    if (view !== this.state.view) {
      this.cache.setSetting('view', view);
      this.state = { ...this.state, view };
    }
  }

  // ---- sync ----------------------------------------------------------------

  /** Run one round; a call during a round queues exactly one more round. */
  syncNow(): Promise<void> {
    return this.queueSync(false);
  }

  /** `byHand`: the call of a refresh by hand — the round it queues is taken back if the round running takes the refresh over */
  private queueSync(byHand: boolean): Promise<void> {
    if (this.syncing) {
      this.resync = true;
      if (!byHand) this.resyncOthers = true;
      return this.syncing;
    }
    // GitHub#324: this round is the sync a waiting timed round was for — no alarm outlives its start
    this.cancelAlarm();
    this.syncing = (async () => {
      try {
        do {
          this.resync = false;
          this.resyncOthers = false;
          try {
            await this.runOne();
          } catch (e) {
            // a round must never reject: the 60 s timer and the window would see an unhandled rejection
            this.set({ sync: { ...this.state.sync, syncing: false, problem: t('同步出错：{why}', { why: (e as Error).message }) } });
          }
          // GitHub#397: with every round — however it ended, also one that had no source left to read (they
          // all wait after failing) — the open tabs no complete read carries are checked one by one. Not while
          // GitHub cannot be reached, nor while it says "rate limited": then nothing more is asked of it.
          if (this.signedIn && this.state.phase === 'ready' && !this.state.sync.offline && !this.state.sync.sources.some((st) => st.rateLimited)) void this.checkTabs();
        } while (this.resync && this.signedIn);
      } finally {
        this.syncing = null;
        this.roundStartedAt = null;
        // GitHub#324: the one place the earliest timed round is written — syncing went idle,
        // however it ended. (A round dropped by a refresh by hand ends outside this loop.)
        // Only a stretch that ran over a beat is followed by the gap: one that fits between two
        // beats keeps the beat's own pace, with no alarm to depend on (a hidden window's timers
        // are slowed down, the shell's beat is not — GitHub#169, and the 2 minutes of GitHub#139).
        this.timedDueAt = this.timedSwallowed ? this.now() + this.timedGapMs : null;
        this.timedSwallowed = false;
        // no round runs any more: a dropped round set "syncing" and the next one may have ended early
        if (this.state.sync.syncing) this.set({ sync: { ...this.state.sync, syncing: false } });
      }
    })();
    return this.syncing;
  }

  /**
   * GitHub#324: a timed round is due — the window's timer, the shell's beat and the alarm all end
   * here, and nowhere else decides it. Operations and the refresh by hand call `syncNow` /
   * `restartSync` as before and are never held back.
   *   syncing            no round is queued behind it; only "a beat came meanwhile" is noted, which
   *                      makes the gap follow this stretch (the beat never stops, so the next one
   *                      arrives within its interval after syncing goes idle — it sets the alarm)
   *   idle, too early    the one alarm is set for the earliest moment (kept if it is already that)
   *   idle, due          a round starts (`syncNow` clears the alarm)
   *   not signed in      no round; the alarm goes
   * `everyMs`: the beat's own interval, when its keeper says it — the gap from then on.
   */
  private timedSync(everyMs?: unknown): void {
    if (typeof everyMs === 'number' && Number.isFinite(everyMs) && everyMs >= 0) this.timedGapMs = everyMs;
    if (!this.signedIn) return this.cancelAlarm();
    if (this.syncing) {
      this.timedSwallowed = true;
      return;
    }
    const wait = this.timedWait();
    if (wait <= 0) {
      void this.syncNow();
      return;
    }
    const at = this.timedDueAt!;
    const session = this.session;
    if (this.alarm && this.alarm.at === at && this.alarm.session === session) return;
    this.cancelAlarm();
    const handle = this.timers.setTimeout(() => {
      // replaced or cancelled meanwhile: not this one's turn any more
      if (this.alarm?.handle !== handle) return;
      this.alarm = null;
      // set in a session that is over: it starts nothing in the next one
      if (session !== this.session) return;
      this.timedSync();
    }, wait);
    this.alarm = { handle, at, session };
  }

  /** ms until a timed round may start (<= 0: now). A clock that went back never makes it wait longer than the gap. */
  private timedWait(): number {
    if (this.timedDueAt === null) return 0;
    const wait = this.timedDueAt - this.now();
    return wait > this.timedGapMs ? 0 : wait;
  }

  private cancelAlarm(): void {
    if (!this.alarm) return;
    this.timers.clearTimeout(this.alarm.handle);
    this.alarm = null;
  }

  /** The beat stopped, or the session changed: no alarm, and the next timed round is not held back. */
  private resetTimed(): void {
    this.cancelAlarm();
    this.timedDueAt = null;
    this.timedSwallowed = false;
    // GitHub#733: what the watch reported belongs to the session it was in
    if (this.state.sync.stall || this.state.sync.roundAt) this.set({ sync: { ...this.state.sync, stall: null, roundAt: null } });
  }

  /**
   * Refresh asked for by hand — the button or its key (GitHub#217): start over now.
   * A round that is reading GitHub is dropped: nothing it read lands anywhere, it
   * sends no further request (one already sent runs out, its answer is thrown away),
   * and a new round starts at once. A round renewing the sign-in or saving what it
   * read is not cut there (a half-done renewal can lose the sign-in, a half-done save
   * would race the new round's): it finishes, then the new round starts right after.
   * The timer and every other automatic caller keep queueing (`syncNow`): automatic
   * rounds never cut each other short. GitHub#261: the round started by hand reads every
   * source in full (the change check's "nothing changed" is not taken for it).
   * GitHub#755: the round started by hand reads GitHub for at most REREAD_READ_LIMIT_MS (only while
   * reading: the steps that are never cut do not count); what it has not read by then fails this time.
   * Resolves when syncing goes idle, as before; `reread` answers sooner.
   */
  restartSync(): Promise<void> {
    return this.startByHand().loop;
  }

  /**
   * GitHub#755: the same refresh by hand, answered once its round's result is in (`sync.sources`) —
   * not after the re-reads that follow it, nor after rounds queued behind it — or once it is clear it
   * will never be (dropped by a newer refresh, signed out, syncing over). What "重新读取" / "重新同步" wait for.
   */
  reread(): Promise<void> {
    return this.startByHand().hand.done;
  }

  private startByHand(): { hand: Hand; loop: Promise<void> } {
    // GitHub#261: by hand = read every source in full now, whatever the change check would say
    this.fullReadNext = true;
    // GitHub#374: and now — not after a rate limit's reset time (if GitHub still says no, the new gate closes again).
    // A new gate, not the old one opened: a dropped round's late answer can only reach the gate it was sent through.
    this.readGate = new ReadGate(this.now);
    // GitHub#397: and every open tab no source lists, also an ended one checked a moment ago
    this.tabsForce = true;
    // GitHub#755: this refresh replaces one no round has taken yet (that one is answered now: a newer one took its place)
    const hand = this.newHand(this.syncing !== null);
    const replaced = this.handNext;
    this.handNext = hand;
    replaced?.settle();
    if (this.round?.reading) this.round.drop();
    this.publishManual();
    const loop = this.queueSync(true);
    // syncing went idle without any round taking it (not signed in, or the round ended before reading): answered too
    loop.then(hand.settle, hand.settle);
    return { hand, loop };
  }

  /** GitHub#755: a refresh by hand not taken yet */
  private newHand(queued: boolean): Hand {
    let resolve!: () => void;
    const done = new Promise<void>((r) => (resolve = r));
    const budget = new ReadBudget(REREAD_READ_LIMIT_MS, this.timers, this.now);
    const hand: Hand = {
      budget,
      done,
      settled: false,
      queued,
      settle: () => {
        if (hand.settled) return;
        hand.settled = true;
        budget.close();
        if (this.handNext === hand) this.handNext = null;
        resolve();
        this.publishManual();
      },
    };
    return hand;
  }

  /**
   * GitHub#755: what the window says about a refresh by hand not yet answered — taken by the round
   * running now, or waiting for a round to take it — and the step of the round running now.
   */
  private publishManual(): void {
    const running = this.round;
    // a refresh already answered is not said any more (its round goes on with re-reads, or was dropped)
    const claimed = running?.hand && !running.hand.settled ? running.hand : null;
    const manual: SyncManual | null = claimed ? { claimed: true, step: this.step } : this.handNext ? { claimed: false, step: running ? this.step : null } : null;
    const cur = this.state.sync.manual ?? null;
    if (cur === manual || (cur && manual && cur.claimed === manual.claimed && cur.step === manual.step)) return;
    this.set({ sync: { ...this.state.sync, manual } });
  }

  /** One round, given up on (without waiting for it) when it is dropped. */
  private runOne(): Promise<void> {
    // GitHub#733: a new round for the watch: nothing counted against it yet
    this.roundStartedAt = this.now();
    this.lastProgressAt = this.roundStartedAt;
    this.progressSeen = false;
    this.watchQuiet = 0;
    this.step = 'renew';
    const abort = new AbortController();
    let dropped!: () => void;
    const gone = new Promise<void>((r) => (dropped = r));
    const run: SyncRun = {
      signal: abort.signal,
      reading: false,
      hand: null,
      drop: () => {
        abort.abort();
        this.resync = true;
        // GitHub#755: the refresh by hand it was doing is answered (a newer click goes on; the watch never gets here
        // with one — the read limit is shorter than its quiet wakes)
        run.hand?.settle();
        dropped();
      },
    };
    this.round = run;
    this.publishManual();
    // the dropped round goes on alone until its next check; whatever it ends in is nobody's business
    const done = this.runRound(run).catch((e) => {
      if (abort.signal.aborted) return;
      this.unconfirm();
      throw e;
    });
    return Promise.race([done, gone]).finally(() => {
      if (this.round === run) this.round = null;
      // GitHub#755: the round is over (or given up on): its refresh by hand is answered, whatever it came to
      run.hand?.settle();
      this.publishManual();
    });
  }

  private async runRound(run: SyncRun, retried = false): Promise<void> {
    // GitHub#733: the step this round is at, for the watch (a dropped round no longer moves it)
    const at = (step: SyncStep) => {
      if (this.round !== run) return;
      this.step = step;
      // GitHub#755: a refresh by hand says where it is
      this.publishManual();
    };
    if (!this.signedIn) return;
    at('renew');
    const { result: fresh, reason: freshReason } = await this.tracked(run, this.freshOut());
    if (fresh === 'ended' || !this.signedIn) return;
    at('saveCredential');
    await this.tracked(run, this.saveUnsaved());
    at('grant');
    const info = await this.tracked(run, this.backend.call<GrantInfo>('grantInfo'));
    if (!info.signedIn || info.session !== this.session) return;
    // GitHub#401: the failure explanations speak of the app this sign-in used
    const kind = info.githubApp ? 'github-app' : 'oauth';
    if (this.state.signedInAppKind !== kind) this.set({ signedInAppKind: kind });
    if (fresh !== 'ok' && info.expired) {
      // expired and no new token (GitHub unreachable, or the refresh failed for a reason
      // that does not prove the credential dead): keep everything, the cache stays
      this.set({ sync: { ...this.state.sync, syncing: false, ...offlineFields(fresh === 'unreachable', freshReason) } });
      return;
    }
    const session = this.session;
    // GitHub#374: the gate and the failures in a row are of one session
    if (this.readsSession !== session) {
      this.readGate = new ReadGate(this.now);
      this.failures.clear();
      this.deltaFails.clear();
      this.viewerTag = null;
      this.readsSession = session;
      // GitHub#957: … except what a phone counted before the system ended the app
      for (const [k, count] of Object.entries(this.rec.fails)) this.deltaFails.set(k, { epoch: this.epochs.get(k) ?? 0, count });
    }
    const configured = this.state.sources;
    const epochAtStart = new Map(configured.map((src) => [src.key, this.epochs.get(src.key) ?? 0]));
    this.set({ sync: { ...this.state.sync, syncing: true } });
    // the one stretch a restart may cut: reading GitHub (GitHub#217)
    run.reading = true;
    at('read');
    // GitHub#229: every read of this round went out after this stamp (a lower bound is what the check of a change needs)
    const issuedAt = this.stamp();
    // GitHub#957: the rules the reading goes by, and whose it is
    const rules = { ...this.numbers };
    const inFront = this.launch === 'unknown' ? null : this.bgRun === null && this.inFront();
    // GitHub#261: only records of this session and of the very addition of each source
    if (this.checksSession !== session) {
      this.checks.clear();
      this.checksSession = session;
    }
    // the very record objects this round starts from: at its end it may only drop those (PR #272 review round 2)
    const held = new Map(this.checks);
    const recorded = new Map<string, SourceCheck>();
    // refresh by hand: no record is offered, so every source is read in full (and new tags are taken)
    const byHand = this.fullReadNext;
    this.fullReadNext = false;
    // GitHub#755: the refresh by hand waiting for a round is this one's (an auth retry keeps the one it took)
    if (!run.hand && this.handNext) {
      run.hand = this.handNext;
      this.handNext = null;
      // this round does the refresh it queued one more round for: that round is not needed any more —
      // unless another caller asked for one meanwhile (and a round dropped to start this one has already gone)
      if (run.hand.queued && !this.resyncOthers) this.resync = false;
      this.publishManual();
    }
    const budget = run.hand?.budget ?? null;
    // GitHub#374: a source that keeps failing waits its turn (1, 2, 4, 8, 10 min); by hand, nobody waits.
    // The ones left out keep their status (failure and next try) as it is.
    const startedAt = this.now();
    const sources = byHand ? configured : configured.filter((src) => !this.waiting(src.key, epochAtStart.get(src.key) ?? 0, startedAt));
    if (!byHand) for (const [key, c] of this.checks) if (c.epoch === epochAtStart.get(key)) recorded.set(key, c.check);
    // GitHub#324: how far the round is, for the hover of the header (a dropped round reports nothing more)
    const total = sources.length;
    let done = 0;
    const progress = () => {
      if (this.round !== run || run.signal.aborted || !this.state.sync.syncing) return;
      this.set({ sync: { ...this.state.sync, progress: { startedAt, done, total } } });
    };
    progress();
    const gate = this.readGate;
    const reads = {
      gate,
      retryDelaysMs: this.deps.readRetryDelaysMs ?? READ_RETRY_DELAYS_MS,
      queue: this.sendQueue,
      ...(this.deps.readRetrySleep ? { sleep: this.deps.readRetrySleep } : {}),
      ...(budget ? { deadline: budget.signal } : {}),
    };
    // GitHub#733: every answer this client gets (sources, notifications, comments) is this round's progress
    const client = this.client(session, run.signal, reads, this.roundBackend(run)).tagged({ round: ++this.logRounds, hand: run.hand !== null });
    const forceFull = new Set(
      [...this.deltaFails].filter(([key, f]) => f.epoch === (epochAtStart.get(key) ?? 0) && f.count >= DELTA_FAILS_MAX).map(([key]) => key),
    );
    // Only sources still configured *as the same addition* the round started with.
    // A source removed (or removed and re-added) meanwhile is skipped everywhere:
    // database, memory and status all take this one filtered result.
    const current = (key: string) =>
      this.state.sources.some((s) => s.key === key) && (this.epochs.get(key) ?? 0) === epochAtStart.get(key);
    // GitHub#808: what the round's landings go by — each page and each source read whole lands as it comes
    const ctx: LandCtx = {
      run,
      session,
      issuedAt,
      login: '',
      startedAt,
      live: () => !run.signal.aborted && session === this.session,
      current,
      writes: [],
      storing: 0,
      inRead: true,
      writeFailed: null,
      committed: new Map(),
      sourceWrites: new Map(),
    };
    // GitHub#808: the sources read whole, as they landed (in the order they ended)
    const landings: Awaited<ReturnType<Controller['landSnapshots']>>[] = [];
    // GitHub#808: GitHub said who this token belongs to — the cache is bound to that account (anybody
    // else's data goes first) before anything of this round is read, let alone landed
    const adopt = async (login: string): Promise<boolean> => {
      if (!ctx.live()) return false;
      run.reading = false;
      at('adopt');
      budget?.pause();
      const a = await this.roundBackend(run).call<{ wiped?: boolean; stale?: boolean; problem?: string; problemSaid?: unknown }>('adoptViewer', { session, login });
      if (a.problem) this.setProblem(a.problem, readSaid(a.problemSaid));
      if (a.stale || !ctx.live()) return false;
      if (a.wiped) this.dropMirror();
      ctx.login = login;
      budget?.resume();
      run.reading = true;
      at('read');
      return true;
    };
    // GitHub#808: the sources still reading GitHub. The read time of a refresh by hand counts only while one is:
    // once every source's read is over, what is left is saving, which is never counted (see ReadBudget)
    let reading = sources.length;
    const readOver = new Set<string>();
    const readEnds = (key: string) => {
      if (readOver.has(key)) return;
      readOver.add(key);
      if (--reading === 0) budget?.pause();
    };
    // GitHub#808: a failed source's count: its read is over; wait for its own page writes (only its own: the
    // others go on), then count what they really landed — a page not saved, or refused, adds nothing
    const landedOf = async (src: SourceConfig): Promise<number> => {
      readEnds(src.key);
      for (let n = -1; n !== (ctx.sourceWrites.get(src.key)?.length ?? 0); ) {
        n = ctx.sourceWrites.get(src.key)?.length ?? 0;
        await Promise.all(ctx.sourceWrites.get(src.key) ?? []);
      }
      return ctx.committed.get(src.key)?.size ?? 0;
    };
    const landSource = async (src: SourceConfig, o: { kind: 'read'; snap: SourceSnapshot } | { kind: 'unchanged' } | { kind: 'failed' }, st: SourceStatus): Promise<void> => {
      readEnds(src.key);
      if (!ctx.live() || !current(src.key)) return;
      if (o.kind === 'read') {
        // GitHub#229: an item re-read after this round started keeps that newer copy
        const landing = await this.storeFor(ctx, this.landSnapshots(session, () => this.roundRows([o.snap], issuedAt), current, ctx.login));
        landings.push(landing);
        // a read whose rows did not reach the disk is not said to have worked (the round's end reports the failure)
        if (landing.kind !== 'landed' || !ctx.live() || !current(src.key)) return;
      }
      this.showSourceStatus(st);
    };
    // GitHub#755: the read time of a refresh by hand runs while the sources are read
    budget?.resume();
    const round = await syncRound(
      client,
      sources,
      this.snapshots,
      startedAt,
      recorded,
      this.deps.fullReadEveryMs ?? FULL_READ_EVERY_MS,
      () => {
        done++;
        progress();
      },
      // GitHub#569: each repository under its own names
      (repo: string) => ({ blocked: this.hb(repo).blocked, human: this.hb(repo).human }),
      // GitHub#462: a repository's closed items carrying the pending label are read too
      (repo: string) => this.hb(repo).human,
      {
        byChanges: true,
        fromCache: this.isPhone() && !this.active && (this.bgRun !== null || this.launch === 'unknown'),
        viewer: this.viewerTag,
        forceFull,
        ...(this.deps.boardFullReadEveryMs !== undefined ? { boardFullReadEveryMs: this.deps.boardFullReadEveryMs } : {}),
        adopt,
        onPage: (src, page) => this.landPage(ctx, src, page),
        landed: landedOf,
        onSource: landSource,
      },
    );
    ctx.inRead = false;
    run.reading = false;
    budget?.pause();
    // Every source this round did not confirm unchanged needed a full read (it changed, the check could
    // not tell, 10 minutes were up, or the refresh was by hand). Its old record goes now, before anything
    // can fail: until a new one lands with the read, the next round reads it in full again — a read that
    // never landed (dropped round, failed or refused save, another account) is retried, never skipped
    // (PR #272 review round 1). Only a record that is still the one this round started from: a round
    // dropped by a refresh by hand finishes in the background, possibly after the newer round saved its
    // own record — that one is not this round's to drop (review round 2).
    // GitHub#545: a source whose read of changes failed keeps its record too
    this.dropChecks(sources.filter((src) => !round.unchanged.includes(src.key) && !round.keepRecords.includes(src.key)), held);
    this.deps.afterRoundRead?.(run.signal.aborted);
    // dropped meanwhile: a newer round owns the state now, nothing of this one may land
    if (run.signal.aborted) return;
    const over = () => {
      // logged out / another account logged in meanwhile: nothing of this round may land
      if (!run.signal.aborted) this.unconfirm();
      this.set({ sync: { ...this.state.sync, syncing: false } });
    };
    if (session !== this.session) return over();
    // GitHub#808: the account could not be bound (session over, the database refused): nothing was read
    if (round.stale) return over();
    // GitHub#808: the pages' writes still on their way are part of this round
    if (ctx.writes.length) {
      at('store');
      await Promise.all(ctx.writes);
    }
    if (run.signal.aborted) return;
    if (session !== this.session) return over();
    const failed = landings.find((l) => l.kind !== 'landed');
    if (failed?.kind === 'failed' && failed.error !== undefined) throw failed.error;
    // a source removed while the write was on its way: not shown either
    if (failed) return over();
    // GitHub#808: a page that could not be saved was not shown either — said the way a source's failed save is
    if (ctx.writeFailed?.error !== undefined) throw ctx.writeFailed.error;
    const accepted = landings.flatMap((l) => (l.kind === 'landed' ? l.rows : []));
    this.keepChecks(session, round.checks, sources.filter((src) => !round.keepRecords.includes(src.key)), epochAtStart);
    if (session === this.session && round.viewerTag) this.viewerTag = round.viewerTag;
    // GitHub#545: reads of changes failing in a row (a full read, or one that worked, ends the run)
    for (const src of sources) {
      const tried = round.deltaTried.get(src.key);
      const epoch = epochAtStart.get(src.key) ?? 0;
      const st = round.status.find((x) => x.sourceKey === src.key);
      if (tried === true) {
        const f = this.deltaFails.get(src.key);
        this.deltaFails.set(src.key, { epoch, count: (f && f.epoch === epoch ? f.count : 0) + 1 });
      } else if (st?.ok) this.deltaFails.delete(src.key);
    }
    this.feedSnapshots(accepted, issuedAt);
    for (const key of new Set([...this.ops.values()].map((r) => r.key))) if (accepted.some((snap) => snap.items.some((i) => i.key === key))) this.feedOps(key, issuedAt);
    this.applyImports(accepted);
    // GitHub#713: GitHub's own inbox, judged against the sources as they stand now
    at('activity');
    // GitHub#755: and while the notifications are read (with what is left of it; used up = no read, nothing changes)
    budget?.resume();
    const activity = await this.activityRound(client, session, run.signal, round.viewer ?? this.state.viewer, rules.background);
    budget?.pause();
    if (run.signal.aborted || session !== this.session) return over();
    // Only what was read completely this round (and still belongs here) is compared.
    if (this.isPhone()) {
      // GitHub#957: a phone goes by its record, and saves it before anything is sent
      at('store');
      const read = round.status.filter((st) => st.ok && current(st.sourceKey)).map((st) => st.sourceKey);
      await this.tracked(run, this.compareReminders({ read, confirmed: read, n: rules.pending, bg: rules.background, front: inFront, viewer: round.viewer ?? this.state.viewer, activity, at: this.now() }));
      if (run.signal.aborted || session !== this.session) return over();
    } else this.observePending(accepted, round.viewer ?? this.state.viewer, activity);
    // GitHub#266: the back end wrote it when it adopted the viewer, under the session check;
    // a write from here could land after a sign-out and put the old name back
    if (round.viewer) this.cache.mirror('viewer', round.viewer);
    const status = round.status
      .filter((st) => current(st.sourceKey))
      .map((st) => {
        if (st.ok) return st;
        // GitHub#808: a source never read whole has no read time to show
        const snap = this.snapshots.get(st.sourceKey);
        return { ...st, dataFrom: snap && !snap.partial ? snap.fetchedAt : null };
      })
      // GitHub#374: a round that could not use GitHub at all, or whose credential was refused, says
      // nothing about any source: no count moves
      .map((st) => (round.offline || round.authFailed ? st : this.noteResult(st, startedAt, epochAtStart.get(st.sourceKey) ?? 0, gate)));
    // GitHub#374: a round that reached GitHub and heard no limit anywhere ends a run of limits
    if (!round.offline && !round.held && !round.status.some((st) => st.rateLimited)) gate.roundClean();
    const untouched = this.state.sync.sources.filter((st) => !status.some((x) => x.sourceKey === st.sourceKey) && this.state.sources.some((x) => x.key === st.sourceKey));
    // GitHub#324: read in full or confirmed unchanged this round — and only then: a source that
    // failed keeps the time it had
    for (const st of status) if (st.ok && st.dataFrom !== null) this.checkedAt.set(st.sourceKey, Math.max(st.dataFrom, this.checkedAt.get(st.sourceKey) ?? 0));
    // GitHub#733: a check succeeded: a stall the watch reported is over
    const checked = status.some((st) => st.ok && st.dataFrom !== null);
    this.set({
      viewer: round.viewer ?? this.state.viewer,
      sync: {
        ...this.state.sync,
        syncing: false,
        stall: checked ? null : (this.state.sync.stall ?? null),
        ...offlineFields(round.offline, round.offlineReason),
        // GitHub#374: a round the closed gate kept at home did not reach GitHub either
        lastOnlineAt: round.offline || round.held ? this.state.sync.lastOnlineAt : this.now(),
        sources: [...status, ...untouched],
      },
    });
    // GitHub#755: the result of a refresh by hand is in — it does not wait for the re-reads below
    // (an auth failure is answered by the retry below, or when the round ends)
    if (!round.authFailed) run.hand?.settle();
    // GitHub#279: the round reached GitHub (read, or confirmed unchanged): re-read what an earlier re-read missed
    if (!round.offline && !round.authFailed && status.some((st) => st.ok)) {
      at('catchUp');
      // GitHub#733: every answer the re-reads get is this round's progress (the round's own back end)
      await this.catchUpReads(session, this.roundBackend(run));
      // GitHub#359: and check again what an operation's answer that never came left open
      this.catchUpChecks(session);
      // GitHub#489: and what a reply's / an edit's
      this.catchUpSends(session);
      // GitHub#899: and look for issues submitted on GitHub's own page
      void this.webDraftTick();
    }
    if (round.authFailed) {
      // A GitHub App token can be refreshed once before the credential is declared dead —
      // the token this round used, not one that changed meanwhile.
      if (!retried && session === this.session && info.canRefresh) {
        at('renew');
        const { result: r, reason } = await this.tracked(run, this.freshOut(true, info.gen));
        if (r === 'ok') return this.runRound(run, true);
        if (r === 'unreachable') this.set({ sync: { ...this.state.sync, ...offlineFields(true, reason) } });
        if (r !== 'changed') return; // 'failed': kept signed in with the problem shown; 'ended': already signed out
      }
      if (session === this.session && this.signedIn) await this.logout(REASON_REVOKED);
    }
  }

  /**
   * GitHub#261: after a round landed, keep each source's new change-check record only if the
   * snapshot in memory is the one it vouches for (same fetchedAt), the source is still the same
   * addition and the session is the round's. Every other source of the round loses its record:
   * its next round is a full read.
   */
  private keepChecks(session: number, fresh: Map<string, SourceCheck>, sources: SourceConfig[], epochAtStart: Map<string, number>): void {
    for (const src of sources) {
      const c = fresh.get(src.key);
      const epoch = epochAtStart.get(src.key) ?? 0;
      const holds =
        c &&
        session === this.session &&
        this.checksSession === session &&
        (this.epochs.get(src.key) ?? 0) === epoch &&
        this.state.sources.some((s) => s.key === src.key) &&
        this.snapshots.get(src.key)?.fetchedAt === c.snapshotAt;
      if (holds) this.checks.set(src.key, { epoch, check: c });
      else this.checks.delete(src.key);
    }
  }

  /**
   * GitHub#261: forget the records of `sources` — each only while it is still the record object the
   * round started from (`held`). A record written since (a newer round's, another session's after a
   * clear) is someone else's; one cleared meanwhile stays cleared.
   */
  private dropChecks(sources: SourceConfig[], held: Map<string, { epoch: number; check: SourceCheck }>): void {
    for (const src of sources) {
      const c = this.checks.get(src.key);
      if (c && c === held.get(src.key)) this.checks.delete(src.key);
    }
  }

  /** A GitHub client whose requests the back end signs for `session`; `reads`: the sync's own (GitHub#374). */
  private client(session: number, signal?: AbortSignal, reads?: ConstructorParameters<typeof GitHubClient>[4], via: Backend = this.backend): GitHubClient {
    return new GitHubClient(this.deps.endpoints, null, proxyFetch(via, session), signal, reads).tagged({}, this.syncLog);
  }

  /**
   * GitHub#807: every read's line goes to the back end, which checks and writes it (sync.log). Never
   * waited for, never a failure of anything: straight to the back end, not through a round's
   * progress-tracking one (a log write is not GitHub answering).
   */
  private readonly syncLog = (line: SyncLogLine): void => {
    void this.backend.call('syncLog', { line }).catch(() => {});
  };
  /** GitHub#807: the sync rounds' count, for the log */
  private logRounds = 0;

  /**
   * GitHub#374: is this source (as the addition `epoch`) still waiting for its next automatic read?
   * A little early counts as due: the beat that should read it starts just before the time set.
   */
  private waiting(key: string, epoch: number, now: number): boolean {
    const f = this.failures.get(key);
    return !!f && f.epoch === epoch && f.nextAt !== null && now < f.nextAt - RETRY_SLACK_MS;
  }

  /**
   * GitHub#374: one source's result of a round into its failures in a row — the one place they
   * change. Read = forgotten. Failed = one more, the next automatic read 1, 2, 4, 8, 10 min after
   * this round started. Rate limited = not counted (it says nothing about the source); the next
   * read is when the gate opens.
   */
  private noteResult(st: SourceStatus, at: number, epoch: number, gate: ReadGate): SourceStatus {
    if (st.ok) {
      this.failures.delete(st.sourceKey);
      return st;
    }
    const prev = this.failures.get(st.sourceKey);
    const old = prev && prev.epoch === epoch ? prev : null;
    if (st.rateLimited) {
      const until = gate.until;
      const f = { count: old?.count ?? 0, since: old?.since ?? at, nextAt: null, epoch };
      this.failures.set(st.sourceKey, f);
      return { ...st, retry: { count: f.count, since: f.since, nextAt: until, limitedUntil: until, ...(until !== null ? { limitedSaid: gate.said } : {}) } };
    }
    const count = (old?.count ?? 0) + 1;
    const f = { count, since: old?.since ?? at, nextAt: at + backoffStep(count), epoch };
    this.failures.set(st.sourceKey, f);
    return { ...st, retry: { count, since: f.since, nextAt: f.nextAt, limitedUntil: null } };
  }

  // ---- view & change one item ---------------------------------------------

  /** Labels "hand back to the agent" swaps; empty names fall back to the defaults. */
  /** The user picked a merge method for a PR in `repo` (GitHub#175). An unknown method is ignored. */
  setMergeMethod(repo: string, method: unknown): void {
    const next = rememberMergeMethod(this.state.mergePrefs, repo, method);
    if (next === this.state.mergePrefs) return;
    this.cache.setSetting(MERGE_PREFS, next);
    this.set({ mergePrefs: next });
  }

  /** GitHub#231: a table group folded or unfolded. Unknown input is ignored. */
  setTableFold(groupBy: unknown, key: unknown, folded: unknown): void {
    const next = setFold(this.state.tableFolds, groupBy, key, folded);
    if (next === this.state.tableFolds) return;
    this.cache.setSetting(TABLE_FOLDS, next);
    this.set({ tableFolds: next });
  }

  /** GitHub#297: a board swimlane (repository) folded or unfolded. Unknown input is ignored. */
  setLaneFold(lane: unknown, folded: unknown): void {
    const next = setLaneFold(this.state.laneFolds, lane, folded);
    if (next === this.state.laneFolds) return;
    this.cache.setSetting(LANE_FOLDS, next);
    this.set({ laneFolds: next });
  }

  /** GitHub#689: 「只看我的」 changed. Fields of the wrong type are ignored; leaving no condition is refused (GitHub#746: the account lists count). */
  setMineFilter(patch: unknown): void {
    const next = setMineFilter(this.state.mineFilter, patch);
    if (next === this.state.mineFilter) return;
    this.cache.setSetting(MINE_FILTER, next);
    this.set({ mineFilter: next });
  }

  /** GitHub#369: switching to the window takes back every delivered notification (true) or none (false, the default). Anything but a boolean is ignored. */
  /** GitHub#779: a phone's 「后台提醒」: off, the shell takes back every wake-up it asked for. Anything but a boolean is ignored. */
  setBackgroundRefresh(on: unknown): void {
    if (typeof on !== 'boolean' || on === this.state.backgroundRefresh) return;
    // GitHub#957: what was known and due before does not count after; the next read is a baseline
    this.bumpNumber('pending');
    // … and what a background run found is not sent, whatever it is
    this.bumpNumber('background');
    void this.saveRule(BACKGROUND_REFRESH, on);
    this.set({ backgroundRefresh: on });
    this.pruneReminders();
    if (this.state.capabilities?.backgroundRefresh) this.toDesktop((d) => d.setBackgroundRefresh?.(on) ?? null)?.catch(() => {});
  }

  setClearAllOnActivate(on: unknown): void {
    if (typeof on !== 'boolean' || on === this.state.clearAllOnActivate) return;
    this.cache.setSetting(CLEAR_ALL_ON_ACTIVATE, on);
    this.set({ clearAllOnActivate: on });
  }

  /**
   * GitHub#713: also remind of GitHub's own activity concerning the account (off by default since GitHub#767). Switched
   * off: nothing more is read, what was remembered goes (switched on again, the first read is a
   * baseline). Anything but a boolean is ignored.
   */
  setGithubActivity(on: unknown): void {
    if (typeof on !== 'boolean' || on === this.state.githubActivity) return;
    this.bumpNumber('activity');
    void this.saveRule(GITHUB_ACTIVITY, on);
    if (!on) this.forgetActivity();
    this.pruneReminders();
    this.set({ githubActivity: on, githubActivityProblem: null, githubMarkReadProblem: null, ...this.inboxNow() });
  }

  /** GitHub#713: opening an item in the app marks its GitHub notification read (off by default). Anything but a boolean is ignored. */
  setGithubActivityMarkRead(on: unknown): void {
    if (typeof on !== 'boolean' || on === this.state.githubActivityMarkRead) return;
    this.cache.setSetting(GITHUB_ACTIVITY_MARK_READ, on);
    this.set({ githubActivityMarkRead: on, githubMarkReadProblem: null });
  }

  /**
   * GitHub#373: which pending items remind — every one ('all') or only the ones that concern the
   * signed-in account ('mine'). Recounted silently, like another label name: a settings change is
   * not new work arriving, so nothing is notified and nothing becomes unread; a notification
   * queued before it does not go out. Anything but the two words is ignored.
   */
  setNotifyScope(scope: unknown): void {
    if ((scope !== 'all' && scope !== 'mine') || scope === this.state.notifyScope) return;
    this.bumpNumber('pending');
    void this.saveRule(NOTIFY_SCOPE, scope);
    this.labelVersion++;
    const known = this.rec.known;
    this.pending.setAudience({ scope, viewer: this.state.viewer });
    this.pruneReminders(known);
    // what was unread and no longer reminds is not counted; what reminds only now was never unread
    for (const k of [...this.unread]) if (!this.pending.has(k)) this.unread.delete(k);
    this.badge();
    this.state = { ...this.state, ...this.pendingNow() };
    this.set({ notifyScope: scope });
  }

  /** the system's preferred languages ("跟随系统"); unreadable = none, which is Chinese */
  private systemLanguages(): readonly string[] {
    try {
      return (this.deps.languages ?? preferredLanguages)();
    } catch {
      return [];
    }
  }

  /** the back end's words (menu, its messages) follow the window's; a refusal changes nothing on this side */
  private tellBackendLanguage(lang: Lang): void {
    // GitHub#473: the updater words its line when asked: read it again once the back end has the new language
    void this.cache
      .enqueue(() => this.backend.call('setLanguage', { lang }))
      .then(() => {
        noteBackendLang();
        return this.readUpdate();
      })
      .catch(() => undefined);
  }

  /**
   * GitHub#471: the interface language — 'zh' (default), 'en', or 'auto' (the system's). Takes
   * effect at once: the whole window re-renders from the new state, the back end is told, and the
   * choice is kept on this machine. Anything but the three words is ignored.
   */
  setUiLanguage(setting: unknown): void {
    if (setting !== 'zh' && setting !== 'en' && setting !== 'auto') return;
    const lang = resolveLang(setting, this.systemLanguages());
    if (setting !== this.state.uiLanguage) this.cache.setSetting(LANG_SETTING, setting);
    const changed = lang !== this.state.lang;
    setLang(lang);
    if (changed) this.tellBackendLanguage(lang);
    if (setting !== this.state.uiLanguage || changed) this.set({ uiLanguage: setting, lang });
  }

  /** the system's light / dark ("跟随系统"); unreadable = cannot tell, which is light */
  private systemDark(): boolean | null {
    try {
      return this.scheme.dark();
    } catch {
      return null;
    }
  }

  /** the native window (title bar, menus) follows the window's choice; a refusal changes nothing on this side */
  private tellBackendTheme(setting: ThemeSetting): void {
    void this.cache.enqueue(() => this.backend.call('setTheme', { theme: setting })).catch(() => undefined);
  }

  /** the system switched light / dark: only "跟随系统" follows it */
  private systemSchemeChanged(): void {
    if (this.state.uiTheme !== 'system') return;
    const theme = resolveTheme('system', this.systemDark());
    if (theme !== this.state.theme) this.set({ theme });
  }

  /**
   * GitHub#516: light / dark — 'system' (default), 'light' or 'dark'. Takes effect at once: the
   * whole window re-renders from the new state, the back end is told (the native title bar and
   * menus), and the choice is kept on this machine. Anything but the three words is ignored.
   */
  setUiTheme(setting: unknown): void {
    if (setting !== 'system' && setting !== 'light' && setting !== 'dark') return;
    const theme = resolveTheme(setting, this.systemDark());
    if (setting === this.state.uiTheme && theme === this.state.theme) return;
    if (setting !== this.state.uiTheme) {
      this.cache.setSetting(THEME_SETTING, setting);
      this.tellBackendTheme(setting);
    }
    this.set({ uiTheme: setting, theme });
  }

  /**
   * GitHub#487: change one shortcut's key, or put it back to its defaults (`spec` null). The whole table in effect
   * is checked (`changeKey`); refused = nothing written, nothing changed, the reason handed back.
   */
  setShortcutKey(id: unknown, spec: unknown): ShortcutKeyResult {
    const r = changeKey(this.state.shortcutKeys as CustomKeys, id, spec);
    if (!r.ok) return { ok: false, why: r.why };
    this.cache.setSetting(SHORTCUT_KEYS, r.keys);
    this.set({ shortcutKeys: r.keys as Record<string, ShortcutKeySpec>, shortcutDropped: this.state.shortcutDropped.filter((d) => d.id !== id) });
    return { ok: true };
  }

  /** GitHub#487: every shortcut back to its default keys (the defaults have no conflict, so this always works) */
  resetShortcutKeys(): void {
    this.cache.setSetting(SHORTCUT_KEYS, {});
    this.set({ shortcutKeys: {}, shortcutDropped: [] });
  }

  /** GitHub#231: "托管" asks first (true) or not ("不再提示", false). Anything but a boolean is ignored. */
  setAutopilotConfirm(on: unknown): void {
    if (typeof on !== 'boolean' || on === this.state.autopilotConfirm) return;
    this.cache.setSetting(AUTOPILOT_CONFIRM, on);
    this.set({ autopilotConfirm: on });
  }

  /**
   * GitHub#304: a repository dragged. `shown` = the list on screen before the drag (the search may hide
   * others), `next` = the same repositories in the new order; merged into the order saved now, so the
   * hidden ones keep their places. Anything else (not two lists of the same repositories) is ignored.
   */
  reorderRepos(shown: unknown, next: unknown): void {
    if (!Array.isArray(shown) || !Array.isArray(next)) return;
    const out = reorderRepos(this.state.repoOrder, shown, next);
    if (!out) return;
    this.cache.setSetting(REPO_ORDER, out);
    this.set({ repoOrder: out });
  }

  /** GitHub#304: "按名称排序" — back to alphabetical. */
  resetRepoOrder(): void {
    if (this.state.repoOrder.length === 0) return;
    this.cache.setSetting(REPO_ORDER, []);
    this.set({ repoOrder: [] });
  }

  /** GitHub#245: who the next new issue is handed to by default (the dialog calls this after a create it was chosen for). Unknown values are ignored. */
  setNewIssueHandoff(h: unknown): void {
    if (typeof h !== 'string' || normalizeHandoff(h) !== h || h === this.state.newIssueHandoff) return;
    this.cache.setSetting(NEW_ISSUE_HANDOFF, h);
    this.set({ newIssueHandoff: h as Handoff });
  }

  // ---- GitHub#397: detail tabs ---------------------------------------------

  /** Every copy the configured sources hold of one item, as one: the newest, with every source that carries it. */
  private cachedCopy(key: string): Item | null {
    let best: Item | null = null;
    const sources: string[] = [];
    for (const src of this.state.sources) {
      const it = this.snapshots.get(src.key)?.items.find((i) => i.key === key);
      if (!it) continue;
      for (const k of it.sources) if (!sources.includes(k)) sources.push(k);
      if (!best || it.updatedAt > best.updatedAt) best = it;
    }
    return best ? { ...best, sources } : null;
  }

  /**
   * What the tabs show, from what is held now. An item a complete read of this run carries follows
   * the board; any other shows the newest copy known (its own check, a cached source, what the tab
   * showed last). The one place `state.tabs` is written.
   */
  private refreshTabs(): void {
    if (!this.tabList.length && !this.state.tabs.length) return;
    let stored = false;
    const tabs: TabInfo[] = this.tabList.map((t) => {
      const cached = this.cachedCopy(t.key);
      const listed = listedNow(cached, this.state.sync.sources);
      let item: TabSummary;
      if (listed) {
        this.tabOwn.delete(t.key);
        this.tabChecked.delete(t.key);
        item = summarize(cached!);
      } else {
        const own = this.tabOwn.get(t.key);
        item = newestCopy([own ? summarize(own) : null, cached ? summarize(cached) : null, t.item])!;
      }
      if (JSON.stringify(item) !== JSON.stringify(t.item)) {
        t.item = item;
        stored = true;
      }
      return { key: t.key, item: t.item, seen: t.seen, listed, checkedAt: listed ? null : (this.tabChecked.get(t.key) ?? null) };
    });
    if (stored) this.storeTabs();
    if (JSON.stringify(tabs) !== JSON.stringify(this.state.tabs)) this.state = { ...this.state, tabs };
  }

  private storeTabs(): void {
    this.cache.setSetting(
      TABS,
      this.tabList.map((t) => ({ key: t.key, item: t.item, seen: t.seen })),
    );
  }

  private dropTabs(): void {
    this.looseItems.clear();
    if (!this.tabList.length) return;
    this.tabList = [];
    this.tabOwn.clear();
    this.tabChecked.clear();
    this.looseItems.clear();
    this.storeTabs();
  }

  /**
   * The open tabs' items whole (the detail needs more than the summary), wherever the view's copy is
   * missing or older than what the tab knows: an item no complete read carries, whose own check read a
   * newer copy than the source that failed kept (plan review: the detail's badge showed the cached
   * "open" while its tab said "closed"). The detail, its buttons and every change made from it take
   * this copy first — one item, one answer. Memberships stay the cached copy's (a check reads no board).
   */
  private tabItemsFresh(shown: Item[]): Item[] {
    if (!this.tabList.length) return [];
    const out: Item[] = [];
    let all: Item[] | null = null;
    for (const t of this.tabList) {
      all ??= this.cachedItems();
      const cached = all.find((i) => i.key === t.key) ?? null;
      const inView = shown.find((i) => i.key === t.key) ?? null;
      if (listedNow(cached, this.state.sync.sources)) {
        if (!inView && cached) out.push(cached);
        continue;
      }
      const own = this.tabOwn.get(t.key) ?? null;
      const pick = newestCopy([own, cached]);
      if (!pick) continue;
      const it = pick === own && cached ? { ...own!, projects: cached.projects, sources: cached.sources } : pick;
      if (inView && it === cached) continue;
      out.push(it);
    }
    return out;
  }

  /** Open `key` in a tab (false: no such item is known). An item already open keeps its tab. */
  openTab(key: unknown): boolean {
    if (typeof key !== 'string' || this.state.phase !== 'ready') return false;
    if (this.tabList.some((t) => t.key === key)) return true;
    // what the view shows, else any configured source's copy (its source may be unticked), else an item
    // this run read by itself and no source carries (a new issue no source lists yet)
    const loose = this.looseItems.get(key);
    const item = this.findItem(key) ?? this.cachedItems().find((i) => i.key === key) ?? loose ?? null;
    if (!item) return false;
    if (item === loose) this.tabOwn.set(key, loose);
    this.tabList = [...this.tabList, { key, item: summarize(item), seen: null }];
    this.storeTabs();
    this.set({});
    return true;
  }

  closeTab(key: unknown): void {
    if (!this.tabList.some((t) => t.key === key)) return;
    this.tabList = this.tabList.filter((t) => t.key !== key);
    this.tabOwn.delete(key as string);
    this.tabChecked.delete(key as string);
    this.storeTabs();
    this.set({});
  }

  /** A tab dragged to position `to`. */
  moveTab(key: unknown, to: unknown): void {
    const next = moveTab(this.tabList, key, to);
    if (next === this.tabList) return;
    this.tabList = next;
    this.storeTabs();
    this.set({});
  }

  /** The tab is in front and shows the item as of `updatedAt`: nothing newer than that is news. */
  seenTab(key: unknown, updatedAt: unknown): void {
    const t = this.tabList.find((x) => x.key === key);
    if (!t || typeof updatedAt !== 'string' || t.seen === updatedAt) return;
    t.seen = updatedAt;
    this.storeTabs();
    this.set({});
  }

  /**
   * Check the open tabs' items no complete read carries, one request each. An open one with every
   * round; an ended one every ENDED_CHECK_MS — never "ended, so never again" (it is reopened, it is
   * commented on). A check that fails changes nothing and is due again with the next round.
   * `only`: just that tab, now (it came to the front, or its refresh button).
   */
  checkTabs(only?: string): Promise<void> {
    const force = this.tabsForce || only !== undefined;
    if (only === undefined) this.tabsForce = false;
    const run = async () => {
      const session = this.session;
      for (const t of [...this.tabList]) {
        if (only !== undefined && t.key !== only) continue;
        if (!this.tabList.some((x) => x.key === t.key)) continue;
        if (listedNow(this.cachedCopy(t.key), this.state.sync.sources)) continue;
        if (!tabCheckDue(t.item.state, this.tabChecked.get(t.key) ?? null, this.now(), force)) continue;
        const c = await this.clientForCall(false);
        if ('error' in c || c.session !== session) return;
        try {
          const fresh = await fetchItem(c.client, t.item.repo, t.item.number, this.now());
          if (session !== this.session) return;
          const item = contentToItem(fresh.content, [], []);
          // closed meanwhile: nothing of it is kept
          if (!item || !this.tabList.some((x) => x.key === t.key)) continue;
          this.tabOwn.set(t.key, item);
          this.markChecked(t.key);
          this.set({});
        } catch (e) {
          // could not read: what the tab shows stays, and it is due again with the next round
          this.noteAuthFailure(e);
        }
      }
    };
    const p = (this.tabsChecking ?? Promise.resolve()).then(run, run);
    this.tabsChecking = p;
    void p.finally(() => {
      if (this.tabsChecking === p) this.tabsChecking = null;
    });
    return p;
  }

  /**
   * An own check of `key` answered: when (for "is it due again"), and — strictly later than the last
   * answer — the news the open detail reads as "a fresh read landed" (two answers within one clock tick
   * must still be two).
   */
  private markChecked(key: string): void {
    const prev = this.tabChecked.get(key) ?? 0;
    this.tabChecked.set(key, Math.max(this.now(), prev + 1));
  }

  /** Every check of the tabs started so far has ended (tests wait for it). */
  async checkTabsSettled(): Promise<void> {
    while (this.tabsChecking) await this.tabsChecking;
  }

  /** The shell's "close" key found no tab in front: close the window the way its close button does. */
  async closeWindow(): Promise<void> {
    await this.deps.desktop?.closeWindow().catch(() => undefined);
  }

  /**
   * GitHub#467: how the window's top row sits. Anything unreadable (no shell, a failed or malformed
   * answer) is the system's own title bar: the page then leaves no room and moves nothing itself,
   * which is never worse than before this row existed.
   */
  async windowFrame(): Promise<WindowFrame> {
    const f = await this.deps.desktop?.windowFrame().catch(() => null);
    return { overlay: f?.overlay === true, fullscreen: f?.overlay === true && f.fullscreen === true };
  }

  async startDrag(): Promise<void> {
    await this.deps.desktop?.startDrag().catch(() => undefined);
  }

  async toggleZoom(): Promise<void> {
    await this.deps.desktop?.toggleZoom().catch(() => undefined);
  }

  /**
   * GitHub#834: a zoom key the window took (Ctrl+= / Ctrl+- / Ctrl+0). Only where the shell says the window takes them
   * — on macOS the 缩放 menu already stepped, and a second step here would skip a level. One step at a time, in the
   * order pressed (the back end reads the kept level and writes the next; two at once would read the same one).
   */
  async zoom(step: unknown): Promise<void> {
    if (!this.state.capabilities?.zoomKeys || (step !== 'in' && step !== 'out' && step !== 'reset')) return;
    await this.cache.enqueue(() => this.backend.call('zoom', { step })).catch(() => undefined);
  }

  /** GitHub#434: the other flow labels (empty = the default). The waiting label is `handBack.blocked` (setHandBack). */
  setBlockedLabels(patch: Partial<BlockedLabels>): void {
    const flow = typeof patch.flow === 'string' ? patch.flow.trim() || DEFAULT_BLOCKED_LABELS.flow : this.state.blockedLabels.flow;
    this.cache.setSetting(BLOCKED_LABELS, { flow });
    this.set({ blockedLabels: { blocked: this.state.handBack.blocked, flow } });
  }

  /** GitHub#468: the view-bar numbers as saved; a value that is not a whole valid table shows the default and says so */
  private loadTallies(): { tallies: TallyDef[] | null; talliesBroken: boolean } {
    const { tallies, broken } = normalizeTallies(this.cache.getSetting<unknown>(TALLIES_SETTING, null));
    return { tallies, talliesBroken: broken };
  }

  /**
   * GitHub#468: save the view-bar numbers. `null` = back to the default table. A table that does not read
   * back as valid (from a window of another version, say) is refused whole: nothing is saved.
   */
  setTallies(next: TallyDef[] | null): void {
    const { tallies, broken } = normalizeTallies(next);
    if (broken) return;
    this.cache.setSetting(TALLIES_SETTING, tallies);
    this.set({ tallies, talliesBroken: false });
  }

  setHandBack(patch: Partial<HandBackLabels>): void {
    const next: HandBackLabels = {
      human: (patch.human ?? this.state.handBack.human).trim() || DEFAULT_HAND_BACK.human,
      agent: (patch.agent ?? this.state.handBack.agent).trim() || DEFAULT_HAND_BACK.agent,
      // empty is a choice here: no autopilot button (a project without autopilot)
      autopilot: typeof patch.autopilot === 'string' ? patch.autopilot.trim() : this.state.handBack.autopilot,
      // GitHub#404: empty is a choice too — the view bar leaves out "运行中"
      running: typeof patch.running === 'string' ? patch.running.trim() : this.state.handBack.running,
      // GitHub#429: empty is a choice — the graph then draws GitHub's own relations only
      blocked: typeof patch.blocked === 'string' ? patch.blocked.trim() : this.state.handBack.blocked,
      // GitHub#513 / #514: empty is a choice — label pickers pin no parked label, the view bar leaves out "稍后处理"
      later: typeof patch.later === 'string' ? patch.later.trim() : this.state.handBack.later,
    };
    const known = this.rec.known;
    if (next.human !== this.state.handBack.human) this.bumpNumber('pending');
    void this.saveRule('handBack', next);
    // The same label is what reminders count: another name is recounted silently
    // (a settings change is not new work arriving).
    // GitHub#462: a repository's closed items carrying the new pending label are not held yet — read them now
    const reread = next.blocked !== this.state.handBack.blocked || next.human !== this.state.handBack.human;
    if (next.human !== this.state.handBack.human) {
      this.labelVersion++;
      this.state = { ...this.state, handBack: next };
      this.pending.relabel((repo: string) => this.humanFor(repo), this.snapshots);
      this.pruneReminders(known);
      this.badge();
      this.state = { ...this.state, ...this.pendingNow() };
    }
    // GitHub#434: "等前置…" uses the same waiting label
    this.set({ handBack: next, blockedLabels: { ...this.state.blockedLabels, blocked: next.blocked } });
    // GitHub#429: the registrations held were read under the old label — the graph shows them as
    // unknown until a read under the new one, which starts now
    if (reread && this.signedIn && this.state.phase === 'ready') void this.syncNow();
  }

  /** A client for one call, or why there is none (signed out / offline / credential ended). */
  private async clientForCall(write: boolean): Promise<{ client: GitHubClient; session: number } | { error: string }> {
    if (!this.signedIn || this.state.phase !== 'ready') return { error: t('还没有登录') };
    if (write && !writesEnabled(this.state.sync)) return { error: t('离线时不能修改：GitHub 上什么都没改') };
    const fresh = await this.fresh();
    if (fresh === 'ended' || !this.signedIn) return { error: t('登录已结束，请重新登录') };
    return { client: this.client(this.session), session: this.session };
  }

  /** Every item the cache holds for the configured sources, whatever the view shows. */
  private cachedItems() {
    const configured = this.state.sources.map((s) => s.key);
    return mergeSnapshots([...this.snapshots.values()].filter((s) => configured.includes(s.sourceKey)), null).items;
  }

  private findItem(key: string) {
    const data = this.getBoardData();
    // GitHub#397: an open tab's item is still an item when the view (or every source) no longer lists it
    return data.tabItems?.find((i) => i.key === key) ?? data.items.find((i) => i.key === key) ?? null;
  }

  /** The whole detail of one item, read from GitHub now (not cached). */
  loadDetail(key: string): Promise<DetailResult> {
    return this.readDetail(key);
  }

  /**
   * The one detail read: the panel's (loadDetail) and the read ahead of a notification's click
   * (GitHub#328) both go through here, so what may enter the cache is decided once — only a read
   * of this session, and never over one of the same item that started later.
   */
  private async readDetail(key: string): Promise<DetailResult> {
    const item = this.findItem(key);
    if (!item) return { ok: false, error: t('看板上找不到这一条，请刷新后再试') };
    const c = await this.clientForCall(false);
    if ('error' in c) return { ok: false, error: c.error };
    const read = ++this.detailReads;
    try {
      const raw = await fetchRawDetail(c.client, item.repo, item.number);
      if (c.session !== this.session) return { ok: false, error: t('账号已切换') };
      const detail = toDetail(item.repo, raw, this.now());
      if ((this.detailCache.get(key)?.read ?? 0) < read) {
        this.detailCache.delete(key);
        this.detailCache.set(key, { detail, read });
        while (this.detailCache.size > DETAIL_CACHE_SIZE) this.detailCache.delete(this.detailCache.keys().next().value!);
      }
      this.catchUpBoard(key, detail, c);
      return { ok: true, detail };
    } catch (e) {
      this.noteAuthFailure(e);
      const msg = e instanceof GitHubError && e.kind === 'network' ? t('连不上 GitHub，读不到详情（{why}）', { why: e.message }) : t('读取详情失败：{why}', { why: (e as Error).message });
      return { ok: false, error: msg };
    }
  }

  /**
   * GitHub#726: the detail just read says GitHub changed the item after the board's copy was read
   * (title, state, labels…): read the item again the way a change made here is read again, so the
   * list / board — and the parts of the panel taken from the board's copy — follow at once instead
   * of at the next round. Only when the detail is provably newer (either time unknown: nothing); a
   * quiet re-read (a failure keeps what the board holds, no extra round — the next one reads it
   * anyway); one per item at a time, a newer version seen meanwhile read once that one is done.
   * The board's copy is never built from the detail.
   */
  private catchUpBoard(key: string, detail: ItemDetail, c: { client: GitHubClient; session: number }): void {
    if (c.session !== this.session || !detail.updatedAt) return;
    const slot = `${c.session}\n${key}`;
    const going = this.detailCatchUps.get(slot);
    // a re-read is on its way (its answer may be older than this detail): remember the newer version,
    // it is looked at again when that re-read is done (PR #727 code review round 1)
    if (going) {
      if (newerThan(detail.updatedAt, going.want)) going.want = detail.updatedAt;
      return;
    }
    const item = this.findItem(key);
    if (!item || !newerThan(detail.updatedAt, item.updatedAt)) return;
    const entry = { want: detail.updatedAt, run: Promise.resolve() };
    entry.run = (async () => {
      try {
        for (;;) {
          const aimed = entry.want;
          // a re-read that could not finish changes nothing: the next round reads the item anyway
          await this.refreshOne(c.client, c.session, item.repo, item.number, { quiet: true }).catch(() => {});
          if (c.session !== this.session) return;
          // again only for a newer version seen while it ran, and only while the board is still behind it
          // (the same version again would be the same failed or overtaken read: never a loop)
          const now = this.findItem(key);
          if (entry.want === aimed || !now || !newerThan(entry.want, now.updatedAt)) return;
        }
      } finally {
        this.detailCatchUps.delete(slot);
      }
    })();
    this.detailCatchUps.set(slot, entry);
  }

  /** GitHub#726: the board catch-ups detail reads started, finished (tests wait on it). */
  async detailCaughtUp(): Promise<void> {
    while (this.detailCatchUps.size) await Promise.all([...this.detailCatchUps.values()].map((e) => e.run));
  }

  // ---- release attachment images of the discussion (GitHub#395) ----

  /**
   * One release attachment image, fetched with the sign-in. Kept in memory only, for this account
   * only (the key carries the session; sign-out and another account drop them all). While GitHub's
   * rate limit holds, nothing is asked: the answer is "limited until …" at once. At most
   * IMAGE_FETCHES run at a time; two calls for one address share one fetch.
   */
  loadImage(src: string): Promise<ImageResult> {
    if (!parseReleaseImage(src, this.deps.endpoints.web)) return Promise.resolve({ ok: false, kind: 'denied' });
    const key = `${this.session}\n${src}`;
    const kept = this.images.get(key);
    if (kept !== undefined) {
      this.images.delete(key);
      this.images.set(key, kept);
      return Promise.resolve({ ok: true, dataUrl: kept });
    }
    const held = this.imageHeld();
    if (held) return Promise.resolve(held);
    let flight = this.imageFlights.get(key);
    if (!flight) {
      flight = this.fetchImage(src, key).finally(() => this.imageFlights.delete(key));
      this.imageFlights.set(key, flight);
    }
    return flight;
  }

  /** the rate limit an image fetch of this session heard still holds */
  private imageHeld(): ImageResult | null {
    const l = this.imageLimit;
    return l && l.session === this.session && this.now() < l.until ? { ok: false, kind: 'limited', until: l.until } : null;
  }

  private async fetchImage(src: string, key: string): Promise<ImageResult> {
    if (this.imageRunning >= IMAGE_FETCHES) await new Promise<void>((go) => this.imageWaiters.push(go));
    this.imageRunning++;
    try {
      // a limit heard while this one waited its turn
      const held = this.imageHeld();
      if (held) return held;
      const c = await this.clientForCall(false);
      if ('error' in c) return { ok: false, kind: 'auth' };
      const r = await fetchReleaseImage(c.client, this.backend, c.session, this.deps.endpoints, src, this.now);
      // the account changed on the way: this answer belongs to nobody
      if (c.session !== this.session) return { ok: false, kind: 'auth' };
      if (r.ok) {
        this.images.set(key, r.dataUrl);
        this.imageChars += r.dataUrl.length;
        while (this.imageChars > IMAGE_CACHE_CHARS && this.images.size > 1) {
          const [oldest, data] = this.images.entries().next().value!;
          this.images.delete(oldest);
          this.imageChars -= data.length;
        }
      } else if (r.kind === 'limited') {
        this.imageLimit = { session: c.session, until: r.until };
      } else if (r.kind === 'denied') {
        // only a refusal is told which kind of sign-in it met: a GitHub App's permissions are its own
        const info = await this.backend.call<GrantInfo>('grantInfo').catch(() => null);
        if (info?.signedIn && info.session === c.session && info.githubApp) return { ok: false, kind: 'denied', app: true };
      }
      return r;
    } finally {
      this.imageRunning--;
      this.imageWaiters.shift()?.();
    }
  }

  /** GitHub#229: the detail read last in this run (shown at once on re-opening, while it is read again); null = none. */
  cachedDetail(key: string): ItemDetail | null {
    return this.detailCache.get(key)?.detail ?? null;
  }

  /**
   * Labels and milestones of one repository (the candidates the window offers).
   * GitHub#229: a read that worked is kept for this run and answers the next call
   * at once; `fresh` reads again (the detail's refresh button). A lost connection
   * is tried once more before the failure is reported; a failure is never kept.
   */
  async repoOptions(repo: string, fresh = false): Promise<RepoOptions> {
    const kept = this.optionsCache.get(repo);
    if (kept && !fresh) return kept;
    const c = await this.clientForCall(false);
    if ('error' in c) return { labels: [], milestones: [], error: c.error };
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await listRepoOptions(c.client, repo);
        if (c.session === this.session) this.optionsCache.set(repo, r);
        return r;
      } catch (e) {
        if (attempt === 0 && e instanceof GitHubError && e.kind === 'network') continue;
        this.noteAuthFailure(e);
        // GitHub#474 (PR #537 review round 1): worded once, with the repository and the failure's own outside words as holes; the plain message is that sentence flattened
        const errorSaid = sayFailure(zhKey('读取 {repo} 的标签 / 里程碑失败：{why}'), 'why', e, { repo: { text: repo, from: 'github' } });
        const failed: RepoOptions = { labels: [], milestones: [], error: saidText(errorSaid), errorSaid };
        return failed;
      }
    }
  }

  /**
   * GitHub#711: who may be assigned in one repository (the assignee picker's candidates). Kept and
   * re-read exactly like repoOptions (one kept answer per repository, `fresh` reads again, one more
   * try after a lost connection, a failure never kept) — but apart from it: a failure here must not
   * take the label / milestone candidates with it.
   */
  async repoAssignees(repo: string, fresh = false): Promise<RepoAssignees> {
    const kept = this.assigneesCache.get(repo);
    if (kept && !fresh) return kept;
    const c = await this.clientForCall(false);
    if ('error' in c) return { logins: [], error: c.error };
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await listAssignees(c.client, repo);
        if (c.session === this.session) this.assigneesCache.set(repo, r);
        return r;
      } catch (e) {
        if (attempt === 0 && e instanceof GitHubError && e.kind === 'network') continue;
        this.noteAuthFailure(e);
        const errorSaid = sayFailure(zhKey('读取 {repo} 可指派的账号失败：{why}'), 'why', e, { repo: { text: repo, from: 'github' } });
        return { logins: [], error: saidText(errorSaid), errorSaid };
      }
    }
  }

  /**
   * GitHub#559: may the signed-in account create labels in `repo`? Read now, every time (a permission
   * granted a minute ago must show); anything that cannot be read is 'unknown', never 'no'.
   */
  async labelPermission(repo: string): Promise<LabelPermission> {
    const c = await this.clientForCall(false);
    if ('error' in c) return 'unknown';
    try {
      return permissionOf(await readRepoInfo(c.client, repo));
    } catch (e) {
      this.noteAuthFailure(e);
      return 'unknown';
    }
  }

  private labelSeq = 0;

  private patchLabelJob(id: number, patch: Partial<LabelJob>): LabelJob | null {
    let out: LabelJob | null = null;
    this.set({ labelJobs: this.state.labelJobs.map((j) => (j.id === id ? (out = { ...j, ...patch }) : j)) });
    return out;
  }

  /**
   * GitHub#559: "建标签" — create these labels in `repo` (the repository the dialog showed when it was
   * pressed). Everything after this — each request, the read afterwards, the notice — goes by the
   * job's own `repo`. One running press per repository: a second one is refused before anything is sent.
   */
  async startLabelCreate(repo: string, wants: { name: string; role: LabelRole }[]): Promise<{ ok: boolean; error: string | null; id?: number }> {
    const labels = labelSpecs(wants);
    if (!repo || !labels.length) return { ok: false, error: t('没有要建的标签') };
    const blocked = pressBlocked(this.state.labelJobs, repo);
    if (blocked === 'running') return { ok: false, error: t('这个仓库的标签正在建') };
    // GitHub#559 (PR #564 review round 1): the last press got no answer — read first, never race it with a second
    if (blocked === 'unknown') return { ok: false, error: t('上一次建标签没收到回答：先「再查一次」，确认标签还没有再建') };
    const id = ++this.labelSeq;
    const job: LabelJob = { id, repo, labels, status: 'running', error: null, startedAt: this.now() };
    // a press for this repository settles every earlier one: only the newest is said
    this.set({ labelJobs: [...this.state.labelJobs.map((j) => (j.repo.toLowerCase() === repo.toLowerCase() ? { ...j, dismissed: true } : j)), job] });
    void this.runLabelJob(id);
    return { ok: true, error: null, id };
  }

  private async runLabelJob(id: number): Promise<void> {
    const job = this.state.labelJobs.find((j) => j.id === id);
    if (!job) return;
    const c = await this.clientForCall(true);
    if ('error' in c) {
      this.patchLabelJob(id, { status: 'refused', error: c.error });
      return;
    }
    const attempts: LabelAttempt[] = [];
    let refusedApp = false;
    for (const l of job.labels) {
      try {
        await createRepoLabel(c.client, job.repo, l);
        attempts.push({ name: l.name, outcome: 'made' });
      } catch (e) {
        this.noteAuthFailure(e);
        const why = (e as Error)?.message ?? String(e);
        // GitHub#559 (PR #564 review round 1): 422 `already_exists` = the label is there (someone made it meanwhile),
        // never a refusal — whether or not the read afterwards works
        if (e instanceof GitHubError && e.status === 422 && e.meta.codes?.includes(LABEL_EXISTS_CODE)) attempts.push({ name: l.name, outcome: 'exists' });
        else if (refusedForSure(e)) {
          attempts.push({ name: l.name, outcome: 'refused', error: why });
          if (e instanceof GitHubError && (e.status === 403 || e.status === 404)) refusedApp = true;
        } else attempts.push({ name: l.name, outcome: 'noAnswer', error: why });
      }
      if (c.session !== this.session) return;
    }
    // the repository's labels now: what settles a 422 "already there" and a request whose answer was lost
    const after = await this.readLabelsAfter(job.repo);
    if (c.session !== this.session) return;
    const out = labelJobOutcome(attempts, after);
    let app = false;
    if (out.status === 'refused' && refusedApp) {
      const info = await this.backend.call<GrantInfo>('grantInfo').catch(() => null);
      app = Boolean(info?.signedIn && info.session === c.session && info.githubApp);
    }
    this.patchLabelJob(id, { status: out.status, error: out.error, ...(app ? { app: true } : {}) });
  }

  /** the repository's label names read now (the options cache takes it too); null = could not be read */
  private async readLabelsAfter(repo: string): Promise<string[] | null> {
    const o = await this.repoOptions(repo, true);
    return o.error ? null : o.labels.map((l) => l.name);
  }

  /** GitHub#559, 「重试」 of a refused press: the same labels, in the same repository, sent again. */
  async labelJobRetry(id: number): Promise<{ ok: boolean; error: string | null }> {
    const job = this.state.labelJobs.find((j) => j.id === id);
    if (!job || job.status !== 'refused') return { ok: false, error: t('这条已经不能重试') };
    const r = await this.startLabelCreate(job.repo, job.labels);
    return { ok: r.ok, error: r.error };
  }

  /** GitHub#559, 「再查一次」 of a press with no answer: reads the repository's labels only, never sends again. */
  async labelJobRecheck(id: number): Promise<{ ok: boolean; error: string | null }> {
    const job = this.state.labelJobs.find((j) => j.id === id);
    if (!job || job.status !== 'unknown' || job.checking) return { ok: false, error: t('这条已经不用再查') };
    this.patchLabelJob(id, { checking: true });
    const after = await this.readLabelsAfter(job.repo);
    const now = this.state.labelJobs.find((j) => j.id === id);
    if (!now || now.status !== 'unknown') return { ok: true, error: null };
    if (after === null) {
      this.patchLabelJob(id, { checking: false });
      return { ok: false, error: t('读不到 {repo} 的标签', { repo: job.repo }) };
    }
    const have = new Set(after.map((n) => n.toLowerCase()));
    const all = job.labels.every((l) => have.has(l.name.toLowerCase()));
    this.patchLabelJob(id, { checking: false, status: all ? 'done' : 'missing', error: null });
    return { ok: true, error: null };
  }

  /** GitHub#559: × of a notice (and the success notice going away by itself). */
  labelJobDismiss(id: number): void {
    const job = this.state.labelJobs.find((j) => j.id === id);
    if (!job || job.status === 'running') return;
    this.patchLabelJob(id, { dismissed: true });
  }

  // ---- GitHub#569: renaming a flow label ------------------------------------------------
  //
  // The rename on GitHub and in the config is the daemon's own label-rename.sh (the back end runs it); this
  // part runs its commands one at a time per project, saves the client's own names for that repository
  // when the script says so (awaiting_client), reads them back, and only then lets the daemon go on
  // (`finish --client-saved`). What a result means for the notice is shared/labelRename.ts.

  private renameSeq = 0;
  /** the project keys a command is running for now: one at a time per project */
  private renameBusy = new Set<string>();
  private renameScanning: Promise<void> | null = null;

  private humanFor(repo: string): string {
    return this.hb(repo).human.trim() || DEFAULT_HAND_BACK.human;
  }

  private patchRename(id: number, patch: Partial<RenameJob>): RenameJob | null {
    let out: RenameJob | null = null;
    this.set({ renameJobs: this.state.renameJobs.map((j) => (j.id === id ? (out = { ...j, ...patch }) : j)) });
    return out;
  }

  private renameJob(id: number): RenameJob | null {
    return this.state.renameJobs.find((j) => j.id === id) ?? null;
  }

  /** one run of label-rename.sh; an answer that never came is "unconfirmed", never a result */
  private async renameCall(key: string, cmd: RenameCmd, args: RenameArgs = {}): Promise<RenameAnswer> {
    try {
      return await this.backend.call<RenameAnswer>('daemonLabelRename', { key, cmd, ...args });
    } catch (e) {
      return { result: 'unconfirmed', output: (e as Error)?.message ?? String(e) };
    }
  }

  /** The rename dialog's 「改名（三处一起改）」 / the follow dialog's 「跟进」: refused at once, or started in the background. */
  startLabelRename(req: LabelRenameRequest): { ok: boolean; error: string | null; id?: number } {
    const refuse = (error: string) => ({ ok: false, error });
    const key = String(req?.key ?? '');
    const repo = String(req?.repo ?? '');
    const mode = req?.mode === 'follow' ? 'follow' : 'rename';
    const field = String(req?.field ?? '');
    const from = String(req?.from ?? '');
    const to = String(req?.to ?? '');
    const labelId = String(req?.labelId ?? '');
    if (!/^[A-Za-z0-9_.-]+$/.test(key) || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return refuse(t('项目或仓库名不合规'));
    if (!NAME_RE.test(from) || !NAME_RE.test(to) || from === to) return refuse(t('新名字只能用字母、数字和 . _ : / @ + -，1–50 个字符，并且和旧名字不同'));
    if (mode === 'follow' && !/^\d{1,20}$/.test(labelId)) return refuse(t('改名凭据里没有标签编号'));
    if (mode === 'rename' && req.othersStopped !== true) return refuse(t('要先确认没有别的机器在轮询本仓库（或已经停掉）'));
    const open = this.state.renameJobs.find((j) => j.key === key && !renameSettled(j));
    if (open || this.renameBusy.has(key)) return refuse(t('这个项目还有一次改名没做完：先在提示里把它处理完'));
    const slot = FIELD_SLOT[field];
    if (slot === undefined) return refuse(t('这个设置不是能在这里改名的流程标签'));
    const id = ++this.renameSeq;
    const job: RenameJob = {
      id,
      key,
      repo,
      mode,
      field,
      from,
      to,
      labelId,
      status: 'running',
      doing: mode,
      github: mode === 'follow' ? 'new' : 'old',
      config: 'old',
      client: slot ? 'old' : 'none',
      polling: 'running',
      ...(Array.isArray(req.stopped) && req.stopped.length ? { stopped: req.stopped.map((m) => ({ where: m.where === 'remote' ? 'remote' : 'local', name: String(m.name), key: String(m.key), ...(m.id ? { id: String(m.id) } : {}) })) } : {}),
      startedAt: this.now(),
    };
    // a new one for this project settles every earlier notice of it: only the newest is said
    this.set({ renameJobs: [...this.state.renameJobs.map((j) => (j.key === key ? { ...j, dismissed: true } : j)), job] });
    const args: RenameArgs = { field, from, to, rev: String(req.rev ?? ''), ...(mode === 'follow' ? { labelId } : { othersStopped: true }) };
    void this.renameRun(id, mode, args);
    return { ok: true, error: null, id };
  }

  /** run one command for a job and settle what it answered (more commands follow by themselves: save, finish) */
  private async renameRun(id: number, cmd: RenameCmd, args: RenameArgs = {}): Promise<void> {
    const job = this.renameJob(id);
    if (!job || this.renameBusy.has(job.key)) return;
    this.renameBusy.add(job.key);
    try {
      let next: RenameCmd | null = cmd;
      let a: RenameArgs = args;
      while (next) {
        this.patchRename(id, { doing: next, status: 'running', problem: undefined });
        const answer = await this.renameCall(job.key, next, a);
        next = await this.renameSettle(id, next, answer);
        a = {};
      }
    } finally {
      this.renameBusy.delete(job.key);
    }
  }

  /** What one answer means for the job; returns the command that follows by itself (finish), or null. */
  private async renameSettle(id: number, cmd: RenameCmd, a: RenameAnswer): Promise<RenameCmd | null> {
    const job = this.renameJob(id);
    if (!job) return null;
    const words = { message: a.output || a.message || undefined, messageSaid: a.output ? a.outputSaid : undefined };
    const prev = job.prevStatus ?? (cmd === 'rename' || cmd === 'follow' ? 'refused' : 'unknown');
    // the back end ran nothing (or the project's lock was taken): the job stays where it was
    if (a.ran === false || a.result === 'busy') {
      this.patchRename(id, { status: prev, doing: undefined, problem: a.output || a.result, ...(cmd === 'rename' || cmd === 'follow' ? words : {}) });
      return null;
    }
    const polling: RenameJob['polling'] = a.paused === true ? 'paused' : a.paused === false ? 'running' : 'unknown';
    const github = a.github ?? 'unknown';
    const config = a.config ?? 'unknown';
    const base: Partial<RenameJob> = { doing: undefined, prevStatus: undefined, github, config, polling, undoable: undoableOf(a.record, config), ...words };
    if (a.labelId && !job.labelId) base.labelId = a.labelId;
    switch (a.result) {
      case 'awaiting_client': {
        this.patchRename(id, { ...base, status: 'running', doing: 'save' });
        const saved = await this.renameSaveClient(id);
        return saved ? 'finish' : null;
      }
      case 'done': {
        if (cmd === 'undo') {
          this.patchRename(id, { ...base, status: 'undone', github: job.mode === 'follow' ? 'new' : 'old', config: 'old' });
          return null;
        }
        if (cmd === 'abandon') {
          this.patchRename(id, { ...base, status: 'abandoned' });
          return null;
        }
        this.patchRename(id, { ...base, status: 'done', github: 'new', config: 'new', watch: a.watch === true });
        if (a.watch === true) this.upsertWatch({ key: job.key, repo: job.repo, field: job.field, name: job.to, labelId: a.labelId || job.labelId });
        return null;
      }
      case 'no_answer':
        this.patchRename(id, { ...base, status: 'no_answer', github: 'unknown' });
        return null;
      case 'partial':
        this.patchRename(id, { ...base, status: 'partial' });
        return null;
      case 'refused':
        // the first command refused: nothing changed. A later one refused (finish before the client, undo too late): where it was
        if (cmd === 'rename' || cmd === 'follow') this.patchRename(id, { ...base, status: 'refused' });
        else this.patchRename(id, { status: prev, doing: undefined, prevStatus: undefined, problem: a.output || a.message || a.result, polling });
        return null;
      default:
        // unknown / unconfirmed / a word this client does not know: could not tell
        this.patchRename(id, { ...base, status: 'unknown' });
        return null;
    }
  }

  /** The client's names for the job's repository (only that one), written and read back. */
  private async renameSaveClient(id: number): Promise<boolean> {
    const job = this.renameJob(id);
    if (!job) return false;
    const r = applyClientRename(this.state, job.repo, job.field, job.from, job.to);
    const known = this.rec.known;
    this.bumpNumber('pending');
    this.applyRepoLabels(r.repoLabels);
    const fail = (why: string) => {
      this.patchRename(id, { status: 'client', client: 'old', doing: undefined, problem: why });
      return false;
    };
    const written = this.saveRule(REPO_LABELS_SETTING, r.repoLabels);
    // GitHub#957: the record is saved after the setting it goes by
    this.pruneReminders(known);
    if (!(await written)) return fail(t('客户端的标签名没能存到本机'));
    let back: unknown;
    try {
      back = (await this.backend.call<{ settings?: Record<string, unknown> }>('init')).settings?.[REPO_LABELS_SETTING];
    } catch {
      return fail(t('读不回刚存的标签名'));
    }
    if (canon(normalizeRepoLabels(back)) !== canon(r.repoLabels)) return fail(t('读回来的标签名和刚存的不一样'));
    this.patchRename(id, {
      client: r.slot ? 'new' : 'none',
      ...(r.slotOutcome === 'kept' && r.slot ? { slotKept: { slot: r.slot, name: r.slotWas ?? '' } } : {}),
    });
    return true;
  }

  /** New per-repository names in effect: reminders recounted silently, the waiting registrations read again. */
  private applyRepoLabels(next: RepoLabels): void {
    this.labelVersion++;
    this.state = { ...this.state, repoLabels: next };
    this.pending.relabel((repo: string) => this.humanFor(repo), this.snapshots);
    this.badge();
    this.set({ repoLabels: next, ...this.pendingNow() });
    if (this.signedIn && this.state.phase === 'ready') void this.syncNow();
  }

  /** Settings → 「改回共用」 */
  dropRepoLabel(repo: string, slot: HandBackSlot | 'flow'): void {
    const next = dropOverride(this.state.repoLabels, repo, slot);
    if (next === this.state.repoLabels) return;
    const known = this.rec.known;
    this.bumpNumber('pending');
    void this.saveRule(REPO_LABELS_SETTING, next);
    this.applyRepoLabels(next);
    this.pruneReminders(known);
  }

  /** A button of the notice: 'continue' (「重试」 / 「再查一次」), 'resend', 'undo', 'abandon'. */
  async labelRenameStep(id: number, cmd: 'continue' | 'resend' | 'undo' | 'abandon'): Promise<{ ok: boolean; error: string | null }> {
    const job = this.renameJob(id);
    if (!job) return { ok: false, error: t('这条已经不在了') };
    if (job.status === 'running' || this.renameBusy.has(job.key)) return { ok: false, error: t('这个项目的改名正在进行，等它有了结果再试') };
    const acts = renameActions(job);
    const allowed = cmd === 'continue' ? acts.retry !== null : cmd === 'resend' ? acts.resend : acts.out === cmd;
    if (!allowed) return { ok: false, error: t('这一步现在不能做') };
    this.patchRename(id, { prevStatus: job.status, problem: undefined });
    await this.renameRun(id, cmd);
    const after = this.renameJob(id);
    return after?.problem ? { ok: false, error: after.problem } : { ok: true, error: null };
  }

  /** ×, and a done notice going away by itself */
  labelRenameDismiss(id: number): void {
    const job = this.renameJob(id);
    if (!job || !renameActions(job).close) return;
    this.patchRename(id, { dismissed: true });
  }

  private upsertWatch(w: RenameWatch): void {
    this.set({ renameWatches: [...this.state.renameWatches.filter((x) => x.key !== w.key), w] });
  }

  /** 「结束核对」 */
  async labelRenameWatchEnd(key: string): Promise<{ ok: boolean; error: string | null }> {
    const w = this.state.renameWatches.find((x) => x.key === key);
    if (!w) return { ok: true, error: null };
    if (this.renameBusy.has(key)) return { ok: false, error: t('这个项目的改名正在进行，等它有了结果再试') };
    this.renameBusy.add(key);
    this.upsertWatch({ ...w, working: true, problem: undefined });
    try {
      const a = await this.renameCall(key, 'watch-end');
      if (a.result === 'done' && a.watch === false) {
        this.set({ renameWatches: this.state.renameWatches.filter((x) => x.key !== key) });
        return { ok: true, error: null };
      }
      const why = a.output || a.message || a.result;
      this.upsertWatch({ ...w, working: false, problem: why });
      return { ok: false, error: why };
    } finally {
      this.renameBusy.delete(key);
    }
  }

  /**
   * Read every project of this computer for a rename left unfinished (the app was closed half way, the
   * save of the client's names failed) and for a label check still on: each becomes a notice that
   * stays until it is settled. A project that cannot be read is left as it was.
   */
  labelRenameScan(status?: DaemonStatus): Promise<void> {
    if (!this.renameScanning) this.renameScanning = this.renameScanNow(status).finally(() => (this.renameScanning = null));
    return this.renameScanning;
  }

  private async renameScanNow(given?: DaemonStatus): Promise<void> {
    let st: DaemonStatus;
    try {
      st = given && typeof given === 'object' && 'state' in given ? given : await this.backend.call<DaemonStatus>('daemonStatus');
    } catch {
      return;
    }
    if (st?.state !== 'ok') return;
    for (const p of st.status.projects) {
      if (!p.repo || this.renameBusy.has(p.key)) continue;
      let r: ConfigRead;
      try {
        r = await this.backend.call<ConfigRead>('daemonConfigGet', { key: p.key });
      } catch {
        continue;
      }
      if (r.result !== 'ok' || !r.config?.label_rename || r.config.label_rename.state !== 'ok') continue;
      this.renameFound(p.key, p.repo, r.config.label_rename);
    }
  }

  private renameFound(key: string, repo: string, lr: RenameState): void {
    if (this.renameBusy.has(key)) return;
    const pending = pendingOf(lr);
    const open = this.state.renameJobs.find((j) => j.key === key && !renameSettled(j));
    if (pending && !open) {
      const rec: Partial<PendingRecord> = pending === 'unreadable' ? {} : pending;
      const step = rec.step;
      const github = step === 'config' || step === 'client' ? 'new' : rec.sent || rec.unanswered ? 'unknown' : 'old';
      const config = step === 'client' ? 'new' : 'old';
      const job: RenameJob = {
        id: ++this.renameSeq,
        key,
        repo,
        mode: rec.mode === 'follow' ? 'follow' : 'rename',
        field: rec.field ?? '',
        from: rec.from ?? '',
        to: rec.to ?? '',
        labelId: rec.label_id === undefined ? '' : String(rec.label_id),
        status: pending === 'unreadable' ? 'unknown' : 'pending',
        github: pending === 'unreadable' ? 'unknown' : github,
        config: pending === 'unreadable' ? 'unknown' : config,
        client: rec.field && FIELD_SLOT[rec.field] === null ? 'none' : 'unknown',
        polling: 'paused',
        undoable: pending !== 'unreadable' && undoableOf(rec, config),
        ...(pending === 'unreadable' ? { message: t('这个项目的改名记录读不了') } : {}),
        startedAt: this.now(),
      };
      this.set({ renameJobs: [...this.state.renameJobs, job] });
    } else if (!pending) {
      // no record any more: a notice that only said "found waiting" goes; the others keep what they said
      const gone = this.state.renameJobs.filter((j) => j.key === key && j.status === 'pending');
      if (gone.length) this.set({ renameJobs: this.state.renameJobs.map((j) => (gone.includes(j) ? { ...j, status: 'abandoned', polling: 'running', dismissed: true } : j)) });
    }
    const w = lr.watch;
    if (w && typeof w === 'object') this.upsertWatch({ key, repo, field: w.field, name: w.name, labelId: String(w.label_id) });
    else if (w === 'unreadable') this.upsertWatch({ key, repo, field: '', name: '', labelId: '', problem: t('标签核对记录读不了') });
    else if (this.state.renameWatches.some((x) => x.key === key)) this.set({ renameWatches: this.state.renameWatches.filter((x) => x.key !== key) });
  }

  /**
   * GitHub#401: the Projects "从 GitHub 选" offers — the account's own and each organisation's, read
   * now (never cached: an organisation approved a minute ago must show at the next look).
   */
  async projectChoices(): Promise<ProjectChoices> {
    const c = await this.clientForCall(false);
    if ('error' in c) return { ok: false, failure: { kind: 'other', raw: c.error }, groups: [] };
    // PR #414 review rounds 1–2: GitHub said wait. Every way into this list — its own button, a
    // failure's button, closing and opening it, a read already running — is held in one place:
    //  - the list's reads go through their own read gate: the moment any request (the account's
    //    Projects, the organisations, any organisation, any page) hears a rate limit, every later
    //    request of the list fails here without being sent, while the rest of that read is still
    //    under way;
    //  - a read asked for while one runs gets that same read (never a second one, never an older
    //    answer landing after a newer one);
    //  - asked for while the gate is closed, the last answer is given again, without a request.
    if (!this.choices || this.choices.session !== c.session) this.choices = { session: c.session, gate: new ReadGate(this.now), running: null, last: null };
    const ch = this.choices;
    if (ch.running) return ch.running;
    if (ch.last && ch.gate.until !== null && this.now() < ch.gate.until) return ch.last;
    const client = this.client(c.session, undefined, { gate: ch.gate, retryDelaysMs: [] });
    const run = readProjectChoices(client).then((r) => {
      if (this.choices === ch) ch.last = r;
      return r;
    });
    ch.running = run;
    let r: ProjectChoices;
    try {
      r = await run;
    } finally {
      if (ch.running === run) ch.running = null;
    }
    if (!r.ok && r.failure?.kind === 'auth') this.noteAuthFailure(new GitHubError('auth', r.failure.raw, 401));
    return r;
  }
  /** GitHub#401: the "从 GitHub 选" list of one sign-in session — its read gate, the read under way, the last answer */
  private choices: { session: number; gate: ReadGate; running: Promise<ProjectChoices> | null; last: ProjectChoices | null } | null = null;

  /** GitHub renders the reply preview (same renderer as the web page). */
  async previewMarkdown(repo: string, text: string): Promise<{ ok: boolean; html?: string; error?: string }> {
    const c = await this.clientForCall(false);
    if ('error' in c) return { ok: false, error: c.error };
    try {
      return { ok: true, html: await c.client.restText('/markdown', { text, mode: 'gfm', context: repo }) };
    } catch (e) {
      return { ok: false, error: t('预览失败：{why}', { why: (e as Error).message }) };
    }
  }

  /**
   * Make one change on GitHub. Refused before sending when offline, signed
   * out, or the app can already tell it cannot work. On success the touched
   * item is read again from GitHub at once and the cache takes that copy.
   */
  async act(action: WriteAction): Promise<WriteResult> {
    if (isFieldAction(action)) return this.actEdit(action);
    // GitHub#250: the five operations go through the one send gate; this waits for them (the window does not)
    if (isOpKind(action.kind)) return this.actOp(action as OpAction);
    if (action.kind === 'comment' && action.draftOf) return this.actReplyFromDraft(action as Extract<WriteAction, { kind: 'comment' }> & { draftOf: string });
    if (action.kind !== 'toggleTask' && action.kind !== 'editEntry' && action.kind !== 'editTitle') return this.actNow(action);
    // two clicks on one comment would be two read-change-writes racing each other: the second waits its turn as a refusal
    // (GitHub#299: a title the same way, by its item)
    const slot = sendSlot(action)!;
    if (this.tasksInFlight.has(slot) || this.sendHolding(slot)) return { ok: false, error: t('这一条上一次修改还没完成，等它完成再试'), warning: null };
    this.tasksInFlight.add(slot);
    const tick = action.kind === 'toggleTask' ? action.key : null;
    if (tick) this.ticksInFlight.set(tick, (this.ticksInFlight.get(tick) ?? 0) + 1);
    try {
      return await this.actNow(action);
    } finally {
      this.tasksInFlight.delete(slot);
      if (tick) {
        const n = (this.ticksInFlight.get(tick) ?? 1) - 1;
        if (n > 0) this.ticksInFlight.set(tick, n);
        else this.ticksInFlight.delete(tick);
        // GitHub#832: its answer is in: a detail read before now may not show it
        this.tickFloor.set(tick, this.detailReads);
      }
    }
  }

  private async actNow(action: WriteAction, onOutcome?: (o: { boards?: CreateBoard[]; createdNodeId?: string; labelsNote?: string }) => void, onError?: (e: unknown) => void, boardLive?: (key: string) => boolean): Promise<WriteResult> {
    const c = await this.clientForCall(true);
    if ('error' in c) return { ok: false, error: c.error, warning: null };
    const data = this.getBoardData();
    // (GitHub#397: an open tab's item the view does not hold is still an item)
    const item = 'key' in action ? (data.tabItems?.find((i) => i.key === action.key) ?? data.items.find((i) => i.key === action.key) ?? null) : null;
    // GitHub#205: a new issue joins exactly the Projects ticked in the dialog; one the app does not know is refused before sending
    const known = this.allProjects();
    const wanted = action.kind === 'createIssue' ? (Array.isArray(action.projects) ? action.projects : null) : [];
    if (wanted === null) return { ok: false, error: t('不知道要加入哪些看板，没有新建'), warning: null };
    const createInProjects = wanted.map((k) => known.find((p) => p.key === k));
    if (createInProjects.some((p) => !p)) return { ok: false, error: t('勾选的看板不在当前来源里（可能刚被删掉），没有新建；请重新打开对话框'), warning: null };
    let outcome;
    try {
      outcome = await performAction(c.client, action, { item, projects: data.projects, handBack: this.hb(item?.repo ?? (action.kind === 'createIssue' ? action.repo : null)), createInProjects: createInProjects as ProjectMeta[], ...(boardLive ? { boardLive } : {}), cached: this.cachedItems() });
    } catch (e) {
      if (!(e instanceof ActionRefused)) this.noteAuthFailure(e);
      onError?.(e);
      return { ok: false, error: e instanceof CreateUnanswered ? t('不确定有没有建好：{why}', { why: e.reason }) : explainError(e, action.kind), warning: null };
    }
    onOutcome?.(outcome);
    let warning = outcome.warning;
    if (c.session === this.session) {
      for (const [repo, number] of outcome.touched) {
        const { problem } = await this.refreshOne(c.client, c.session, repo, number);
        if (problem) warning = joinSemi([warning, problem].filter((x): x is string => Boolean(x)));
      }
      // GitHub changed something (also when a follow-up step warned): one more round soon
      if (c.session === this.session) this.scheduleFollowUp(c.session);
    }
    return { ok: true, error: null, warning, ...(outcome.createdKey ? { createdKey: outcome.createdKey } : {}) };
  }

  /**
   * Read one item again and put it into every cached source that carries it.
   * Same guards as a sync round: nothing lands after a sign-out / account
   * switch, nor into a source removed (or re-added) meanwhile. A round already
   * in flight may have read the item before the change: one more round is queued.
   */
  /**
   * Read one item again and land it in every source that carries it. GitHub#229: the answer
   * itself is never handed out (PR #240 plan revision 1) — whoever decides on GitHub's value
   * reads it from the board data through `evidence`, with this read's `issuedAt`:
   *   done   — the read landed, or in a source was overtaken by a newer read that had landed;
   *            either way the board data holds a read issued at `issuedAt` or later
   *   failed — GitHub could not be read, or the rows did not reach the disk (`problem` says which)
   *   ended  — the session is over
   * `own`: the item's own copy, only when no source carries it (see `evidence`).
   */
  private async refreshOne(
    client: GitHubClient,
    session: number,
    repo: string,
    number: number,
    opts: { final?: boolean; quiet?: boolean } = {},
  ): Promise<{ kind: 'done' | 'failed' | 'ended'; problem: string | null; issuedAt: number; own: Item | null; reason?: string }> {
    const sources = this.state.sources;
    const epochAtStart = new Map(sources.map((src) => [src.key, this.epochs.get(src.key) ?? 0]));
    const issuedAt = this.stamp();
    const key = itemKey(repo, number);
    const failed = (reason: string) => {
      if (session === this.session) this.feedReadFailure(key, reason, issuedAt);
      // GitHub#279: a quiet re-read (the catch-up at the end of a round) never asks for another round
      if (!opts.quiet) void this.syncNow();
      return { kind: 'failed' as const, problem: t('修改已生效，但重读这一条失败（{why}），下一轮同步会更新', { why: reason }), issuedAt, own: null, reason };
    };
    let fresh;
    try {
      fresh = await fetchItem(client, repo, number, this.now(), { blocked: this.hb(repo).blocked, human: this.hb(repo).human });
    } catch (e) {
      return failed((e as Error).message);
    }
    if (session !== this.session) return { kind: 'ended', problem: null, issuedAt, own: null };
    const current = (k: string) => this.state.sources.some((s) => s.key === k) && (this.epochs.get(k) ?? 0) === epochAtStart.get(k);
    const freshK = freshKey(fresh);
    let own: Item | null = null;
    // only into sources where nothing newer of this item landed meanwhile (a read that comes back
    // after a later one would put the older value back); its read time is recorded only once the
    // rows are on disk
    const landing = await this.landSnapshots(
      session,
      () => {
        if (!freshK) return { rows: [], commit: () => {} };
        const views = freshViews(
          [...this.snapshots.values()].filter((s) => current(s.sourceKey)),
          fresh,
        );
        if (views.every((v) => !v.item)) own = contentToItem(fresh.content, [], []);
        // GitHub#808: the one rule every landing goes by (a re-read is never the same round as anything)
        const fresher = views.filter((v) => this.landVerdict(v.snap.sourceKey, freshK, issuedAt) !== 'older');
        const sent = nextSent();
        return {
          rows: applyFreshItem(
            fresher.map((v) => v.snap),
            fresh,
          ),
          commit: (keep) => {
            for (const v of fresher) {
              if (!keep(v.snap.sourceKey)) continue;
              const rk = `${v.snap.sourceKey}\n${freshK}`;
              this.itemReadAt.set(rk, issuedAt);
              if (v.item) this.landMarks.set(rk, markOf(v.item, issuedAt, sent));
              else this.landMarks.delete(rk);
            }
          },
        };
      },
      current,
    );
    if (landing.kind === 'ended') return { kind: 'ended', problem: null, issuedAt, own: null };
    if (landing.kind === 'failed') return failed(landing.reason);
    // GitHub#397: no source carries it. A tab that shows it takes this read; with no tab yet it is
    // kept for a while, so that it can be opened (a new issue no source lists yet).
    if (own) {
      const it = own as Item;
      this.looseItems.delete(it.key);
      this.looseItems.set(it.key, it);
      while (this.looseItems.size > LOOSE_ITEMS) this.looseItems.delete(this.looseItems.keys().next().value!);
      if (this.tabList.some((t) => t.key === it.key)) {
        this.tabOwn.set(it.key, it);
        this.markChecked(it.key);
        this.set({});
      }
    }
    if (landing.rows.length) this.set({});
    // the checks of the changes read what the board data holds now (this read, or a newer one)
    this.feedEvidence(freshK ?? key, issuedAt, own, opts.final);
    this.feedOps(freshK ?? key, issuedAt, own);
    if (this.syncing && !opts.quiet) void this.syncNow();
    return { kind: 'done', problem: null, issuedAt, own };
  }

  /** A 401 on a call outside the sync round: let the next round do the refresh / sign-out logic. */
  private noteAuthFailure(e: unknown): void {
    if (e instanceof GitHubError && e.kind === 'auth') void this.syncNow();
  }

  // ---- GitHub#229: changes shown before GitHub confirms them ----------------

  /** A stamp later than every one handed out before (also across a restart: see loadEdits). */
  private stamp(): number {
    this.stampAt = Math.max(this.now(), this.stampAt + 1);
    return this.stampAt;
  }

  /** The stored records, as the last run left them: every request still waiting has no answer now, and nothing is sent again. */
  private loadEdits(row: SourceSnapshot): void {
    const raw = (row as unknown as { edits?: unknown }).edits;
    const list = Array.isArray(raw) ? raw.filter(isEditRecord) : [];
    for (const r of list) this.edits.set(r.id, afterRestart(r));
    this.editsStored = true;
    this.stampAt = Math.max(this.stampAt, latestStamp(list));
    this.editSeq = Math.max(0, ...list.flatMap((r) => r.reqs.map((q) => q.id)));
    this.state = { ...this.state, editsNeedingAction: this.needingAction() };
    // a watch that was running goes on: the first sync round reads every source anyway, the end is re-read when due
    for (const r of this.edits.values()) this.scheduleWatch(r);
  }

  private needingAction(): number {
    let n = 0;
    for (const r of this.edits.values()) {
      const st = editStatus(r);
      if (st === 'failed' || st === 'unconfirmed') n++;
    }
    return n;
  }

  /** Records changed in memory: views see them now (the caller stores them). */
  private editsChanged(): void {
    this.set({ editsNeedingAction: this.needingAction() });
  }

  /**
   * Store every record (one row of the snapshot table, written in this session
   * only: the back end refuses it after a sign-out, and drops it with the cache).
   * false = not stored: the change it was for must not go out.
   */
  private async storeEdits(): Promise<boolean> {
    const session = this.session;
    const list = [...this.edits.values()];
    try {
      if (!list.length) {
        if (this.editsStored) {
          this.editsStored = false;
          this.cache.deleteSnapshot(EDITS_KEY);
        }
        return session === this.session;
      }
      const row = { sourceKey: EDITS_KEY, fetchedAt: this.now(), items: [], edits: list } as unknown as SourceSnapshot;
      const ok = await this.writeSnapshots(session, [row]);
      if (ok) this.editsStored = true;
      return ok;
    } catch {
      return false;
    }
  }

  private setEdit(id: string, next: EditRecord | null): void {
    const before = this.edits.get(id);
    if (next) this.edits.set(id, next);
    else this.edits.delete(id);
    if (!next) {
      this.editTimers.get(id)?.forEach(clearTimeout);
      this.editTimers.delete(id);
    } else if (next.observeUntil !== null && next.observeUntil !== before?.observeUntil) {
      this.scheduleWatch(next);
    }
  }

  /** A change was made by the user: shown at once, stored, then sent behind the item's earlier changes. */
  private async actEdit(action: FieldAction): Promise<WriteResult> {
    if (!this.signedIn || this.state.phase !== 'ready') return { ok: false, error: t('还没有登录'), warning: null };
    if (!writesEnabled(this.state.sync)) return { ok: false, error: t('离线时不能修改：GitHub 上什么都没改'), warning: null };
    const item = this.findItem(action.key);
    if (!item) return { ok: false, error: t('看板上找不到这一条（可能刚被同步掉了），请刷新后再试'), warning: null };
    const field = this.fieldOf(action, item);
    const id = fieldId(item.key, field);
    const prev = this.edits.get(id) ?? null;
    if (!prev && this.edits.size >= MAX_EDITS) return { ok: false, error: t('还有 {n} 处修改没确认，请先处理掉一些（重新发送或放弃）再改', { n: MAX_EDITS }), warning: null };
    const value = this.valueOf(action);
    const shown = fieldValue(item, field);
    const reqId = ++this.editSeq;
    this.setEdit(id, startEdit(prev, { id, key: item.key, repo: item.repo, number: item.number, field, base: shown ?? null }, value, reqId));
    this.editsChanged();
    // GitHub#488: from here on the record holds the outcome (the notice area says a failure, the field a success)
    return { ...(await this.sendEdit(id, reqId, action)), held: true };
  }

  private fieldOf(action: FieldAction, item: Item): EditField {
    switch (action.kind) {
      case 'addLabel':
      case 'removeLabel': {
        const color = (action.kind === 'addLabel' ? action.color : undefined) ?? item.labels.find((l) => l.name === action.label)?.color ?? this.optionsCache.get(item.repo)?.labels.find((l) => l.name === action.label)?.color ?? '';
        return { kind: 'label', label: action.label, color };
      }
      case 'addAssignee':
      case 'removeAssignee':
        return { kind: 'assignee', login: action.login };
      case 'setMilestone':
        return { kind: 'milestone' };
      case 'setStatus':
        return { kind: 'status', projectKey: action.projectKey };
      case 'setIteration':
        return { kind: 'iteration', projectKey: action.projectKey };
    }
  }

  private valueOf(action: FieldAction): EditValue {
    switch (action.kind) {
      case 'addLabel':
      case 'addAssignee':
        return true;
      case 'removeLabel':
      case 'removeAssignee':
        return false;
      case 'setMilestone':
        return action.title;
      case 'setStatus':
        return action.status;
      case 'setIteration':
        return action.iterationId;
    }
  }

  /** The request that writes a record's target (for a resend). */
  private actionOf(r: EditRecord): FieldAction {
    const f = r.field;
    switch (f.kind) {
      case 'label':
        return r.target ? { kind: 'addLabel', key: r.key, label: f.label, color: f.color } : { kind: 'removeLabel', key: r.key, label: f.label };
      case 'assignee':
        return { kind: r.target ? 'addAssignee' : 'removeAssignee', key: r.key, login: f.login };
      case 'milestone':
        return { kind: 'setMilestone', key: r.key, title: typeof r.target === 'string' ? r.target : null };
      case 'status':
        return { kind: 'setStatus', key: r.key, projectKey: f.projectKey, status: typeof r.target === 'string' ? r.target : null };
      case 'iteration':
        return { kind: 'setIteration', key: r.key, projectKey: f.projectKey, iterationId: typeof r.target === 'string' ? r.target : null };
    }
  }

  /** Behind the item's earlier changes. */
  private enqueueItem<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.itemQueues.get(key) ?? Promise.resolve();
    const p = prev.then(fn, fn);
    const tail = p.catch(() => undefined);
    this.itemQueues.set(key, tail);
    void tail.then(() => {
      if (this.itemQueues.get(key) === tail) this.itemQueues.delete(key);
    });
    return p;
  }

  /**
   * Store the record, then send its request behind the item's earlier ones. The
   * record is stored as "sent" before the request goes out (a crash in between
   * then reads as "no answer", never as "never sent"); not stored = not sent.
   */
  private async sendEdit(id: string, reqId: number, action: FieldAction): Promise<WriteResult> {
    const session = this.session;
    if (!(await this.storeEdits())) {
      const r = this.edits.get(id);
      if (r && session === this.session) {
        this.setEdit(id, applyAnswer(r, reqId, 'rejected', this.stamp(), t('没能存到本机，这次修改没发出')));
        this.editsChanged();
      }
      return { ok: false, error: t('没能存到本机，这次修改没发出'), warning: null };
    }
    // Only the write and its answer hold the item's queue (GitHub#229 review round 1): the re-read
    // after an accepted change runs once the next change of the item may go out.
    const slot = await this.enqueueItem(action.key, () => this.sendInQueue(id, reqId, action, session));
    return slot.after ? slot.after() : slot.result;
  }

  /**
   * One request of the item's queue. Every await may let the record change (a newer change of the
   * same field, abandon, sign-out): after each one the record is read again and the request must
   * still be in it — the copy from before the await is never written back.
   */
  private async sendInQueue(id: string, reqId: number, action: FieldAction, session: number): Promise<{ result: WriteResult; after?: () => Promise<WriteResult> }> {
    const notSent = { result: { ok: false, error: t('这次修改在发出前被放弃或被后一次修改取代，没有发出'), warning: null } };
    const holds = () => session === this.session && Boolean(this.edits.get(id)?.reqs.some((q) => q.id === reqId));
    if (!holds()) return notSent;
    const c = await this.clientForCall(true);
    if (!holds()) return notSent;
    if ('error' in c) return { result: await this.answerEdit(id, reqId, session, 'rejected', c.error) };
    this.setEdit(id, markSent(this.edits.get(id)!, reqId, this.stamp()));
    if (!(await this.storeEdits())) return { result: await this.answerEdit(id, reqId, session, 'rejected', t('没能存到本机，这次修改没发出')) };
    if (!holds()) return notSent;
    const data = this.getBoardData();
    const item = data.tabItems?.find((i) => i.key === action.key) ?? data.items.find((i) => i.key === action.key) ?? null;
    let outcome;
    try {
      outcome = await performAction(c.client, action, { item, projects: data.projects, handBack: this.hb(item?.repo), createInProjects: [], cached: this.cachedItems() });
    } catch (e) {
      if (!(e instanceof ActionRefused)) this.noteAuthFailure(e);
      const error = explainError(e, action.kind);
      if (refusedForSure(e)) return { result: await this.answerEdit(id, reqId, session, 'rejected', error) };
      // not explainError's words: they say "nothing was changed", which is exactly what is not known here
      return { result: await this.answerEdit(id, reqId, session, 'unknown', t('没收到 GitHub 的明确答复（{why}），不确定改没改上', { why: (e as Error)?.message ?? String(e) })) };
    }
    await this.answerEdit(id, reqId, session, 'accepted', '');
    const touched = outcome.touched;
    const first = outcome.warning;
    return {
      result: { ok: true, error: null, warning: first },
      after: async () => {
        let warning = first;
        if (session === this.session) {
          for (const [repo, number] of touched) {
            const { problem } = await this.refreshOne(c.client, session, repo, number);
            if (problem) warning = joinSemi([warning, problem].filter((x): x is string => Boolean(x)));
          }
          if (session === this.session) this.scheduleFollowUp(session);
        }
        return { ok: true, error: null, warning };
      },
    };
  }

  private async answerEdit(id: string, reqId: number, session: number, outcome: 'accepted' | 'rejected' | 'unknown', reason: string): Promise<WriteResult> {
    if (session === this.session) {
      const r = this.edits.get(id);
      if (r) {
        this.setEdit(id, applyAnswer(r, reqId, outcome, this.stamp(), reason));
        this.editsChanged();
        await this.storeEdits();
      }
    }
    return outcome === 'accepted' ? { ok: true, error: null, warning: null } : { ok: false, error: reason, warning: null };
  }

  /** A sync round's snapshots landed: each record whose item is in one of them reads its field from the board data. */
  private feedSnapshots(snaps: SourceSnapshot[], issuedAt: number): void {
    if (!this.edits.size || !snaps.length) return;
    const keys = new Set([...this.edits.values()].map((r) => r.key));
    for (const key of keys) {
      if (snaps.some((snap) => snap.items.some((i) => i.key === key))) this.feedEvidence(key, issuedAt);
    }
  }

  /**
   * A round's rows as they may land: a source a newer round already landed is left out; an
   * item re-read after this round started keeps the copy memory has (or stays absent when that
   * re-read took it out of the source). The read times move only in `commit`, after the write.
   */
  private roundRows(rows: SourceSnapshot[], issuedAt: number): { rows: SourceSnapshot[]; commit: (keep: (sourceKey: string) => boolean) => void } {
    const out: SourceSnapshot[] = [];
    for (const snap of rows) {
      if ((this.sourceReadAt.get(snap.sourceKey) ?? 0) > issuedAt) continue;
      const prefix = `${snap.sourceKey}\n`;
      const kept = [...this.itemReadAt].filter(([k, at]) => k.startsWith(prefix) && at > issuedAt).map(([k]) => k.slice(prefix.length));
      let items = this.sameRound(snap, issuedAt);
      if (kept.length) {
        const shown = this.snapshots.get(snap.sourceKey)?.items ?? [];
        const keptSet = new Set(kept);
        items = snap.items.flatMap((i) => {
          if (!keptSet.has(i.key)) return [i];
          const s = shown.find((x) => x.key === i.key);
          return s ? [s] : [];
        });
        for (const k of kept) {
          const s = shown.find((x) => x.key === k);
          if (s && !items.some((x) => x.key === k)) items.push(s);
        }
      }
      out.push(items === snap.items ? snap : { ...snap, items });
    }
    const commit = (keep: (sourceKey: string) => boolean) => {
      for (const snap of out) {
        if (!keep(snap.sourceKey)) continue;
        // what this round read is now the floor of the source; older per-item stamps are covered by it
        const prefix = `${snap.sourceKey}\n`;
        this.sourceReadAt.set(snap.sourceKey, issuedAt);
        for (const [k, at] of [...this.itemReadAt]) if (k.startsWith(prefix) && at <= issuedAt) this.itemReadAt.delete(k);
        // GitHub#808: the source is read whole: its pages' marks are done with (a newer re-read's stays)
        for (const [k, m] of [...this.landMarks]) if (k.startsWith(prefix) && m.round <= issuedAt) this.landMarks.delete(k);
      }
    };
    return { rows: out, commit };
  }

  /**
   * GitHub#808: a source read whole by the round `issuedAt`, against the copies its own pages already put
   * on the board: each item whose shown copy came from a page of this round is merged part by part with
   * the whole read's (data/landing.ts) — the later part wins, so the whole read never puts back an older
   * value one of its pages had already replaced. A copy the round did not read (kept from before) gives way.
   */
  private sameRound(snap: SourceSnapshot, issuedAt: number): Item[] {
    const shown = this.snapshots.get(snap.sourceKey)?.items;
    if (!shown) return snap.items;
    const byKey = new Map(shown.map((it) => [it.key, it]));
    let changed = false;
    const items = snap.items.map((it) => {
      if (this.landVerdict(snap.sourceKey, it.key, issuedAt) !== 'same-round') return it;
      const held = byKey.get(it.key);
      const heldMark = this.landMarks.get(`${snap.sourceKey}\n${it.key}`)!;
      if (!held) return it;
      const sent = this.pageSent.get(it);
      changed = true;
      if (sent === undefined) return held;
      return mergeCopies(held, heldMark, it, markOf(it, issuedAt, sent)).item;
    });
    return changed ? items : snap.items;
  }

  /**
   * Every record of this item reads its field through `evidence` (reads issued at `since` or
   * later that landed); `since` is the read's issue time, a lower bound for whatever newer read
   * may have given the value — it only ever makes a read count less.
   */
  private feedEvidence(key: string, since: number, own: Item | null = null, final = false): void {
    let changed = false;
    for (const r of [...this.edits.values()]) {
      if (r.key !== key) continue;
      const ev = this.evidence(key, r.field, since, own);
      if (!ev || ev === 'absent') continue;
      const receivedAt = this.stamp();
      this.setEdit(r.id, applyRead(r, { issuedAt: since, receivedAt, value: ev.value }, this.deps.observeMs ?? OBSERVE_MS, final));
      changed = true;
    }
    if (changed) {
      this.editsChanged();
      void this.storeEdits();
    }
  }

  /** A read of this item issued at `issuedAt` failed: "GitHub unreadable" only where nothing issued later has landed. */
  private feedReadFailure(key: string, reason: string, issuedAt: number): void {
    let changed = false;
    for (const r of [...this.edits.values()]) {
      if (r.key !== key) continue;
      if (this.evidence(key, r.field, issuedAt) !== null) continue;
      this.setEdit(r.id, applyReadFailure(r, reason, this.stamp()));
      changed = true;
    }
    if (changed) this.editsChanged();
  }

  /** A watched record is re-read soon after it was checked, and once more when the watch runs out. */
  private scheduleWatch(r: EditRecord): void {
    if (r.observeUntil === null) return;
    this.editTimers.get(r.id)?.forEach(clearTimeout);
    const now = this.now();
    const first = this.deps.observeFirstMs ?? OBSERVE_FIRST_MS;
    const id = r.id;
    const end = Math.max(0, r.observeUntil - now);
    const timers = [setTimeout(() => void this.rereadForEdit(id, false), Math.min(first, end)), setTimeout(() => void this.rereadForEdit(id, true), end + 10)];
    this.editTimers.set(id, timers);
  }

  private async rereadForEdit(id: string, final: boolean): Promise<void> {
    const r = this.edits.get(id);
    if (!r || r.observeUntil === null) return;
    const c = await this.clientForCall(false);
    if ('error' in c) return;
    // the same re-read as after a change: it lands in the board data, then reads the field
    const read = await this.refreshOne(c.client, c.session, r.repo, r.number, { final });
    // the watch must not end on a failed read (GitHub unreadable, or not stored): try the end again a little later
    if (read.kind === 'failed' && final && c.session === this.session && this.edits.get(id)) {
      this.editTimers.set(id, [setTimeout(() => void this.rereadForEdit(id, true), this.deps.observeFirstMs ?? OBSERVE_FIRST_MS)]);
    }
  }

  /**
   * Send a change again (one not saved or not confirmed). Q1 = A: GitHub is read
   * first; only when it still holds the value from before the first click (or
   * already the wanted one) does it go out. Changed by somebody, or unreadable:
   * held back until `force` (the user's "overwrite anyway" / "send anyway").
   */
  async resendEdit(id: string, force = false): Promise<WriteResult> {
    // GitHub#357: its notice reads as running from before the first wait to the end of the request
    const session = this.session;
    this.markResending([id], true);
    try {
      return await this.resendEditNow(id, force);
    } finally {
      if (session === this.session && !this.resendQueue.has(id)) this.markResending([id], false);
    }
  }

  /** GitHub#357: the changes a "重新发送" a person asked for is working on (`resendQueue`: the ones of a "全部重新发送" still running). */
  private resending = new Set<string>();
  private resendQueue = new Set<string>();
  private markResending(ids: string[], on: boolean): void {
    for (const id of ids) on ? this.resending.add(id) : this.resending.delete(id);
    this.set({ editsResending: [...this.resending] });
  }

  private async resendEditNow(id: string, force: boolean): Promise<WriteResult> {
    const r = this.edits.get(id);
    if (!r) return { ok: false, error: t('这处修改已经不在了'), warning: null };
    const st = editStatus(r);
    if (st !== 'failed' && st !== 'unconfirmed') return { ok: false, error: t('这处修改还在保存或核对中，不用重新发送'), warning: null };
    if (!writesEnabled(this.state.sync)) return { ok: false, error: t('离线时不能修改：GitHub 上什么都没改'), warning: null };
    if (!force) {
      const c = await this.clientForCall(false);
      if ('error' in c) return { ok: false, error: c.error, warning: null };
      // the same re-read as after a change (it lands in the board data and feeds the checks);
      // the comparison reads GitHub's value from the board data, from reads issued at this
      // check or later that landed — never this read's own answer (PR #240 plan revision 1)
      const read = await this.refreshOne(c.client, c.session, r.repo, r.number);
      if (c.session !== this.session) return { ok: false, error: t('账号已切换'), warning: null };
      const cur = this.edits.get(id);
      // the read itself showed the change is on GitHub: nothing to send
      if (!cur) return { ok: true, error: null, warning: null };
      const ev = read.kind === 'done' || read.kind === 'failed' ? this.evidence(cur.key, cur.field, read.issuedAt, read.own) : null;
      if (ev === null) {
        const why = read.reason ?? t('读取失败');
        this.setEdit(id, { ...cur, hold: { kind: 'unreadable', reason: why } });
        this.editsChanged();
        void this.storeEdits();
        return { ok: false, error: t('读不到 GitHub 现在的值，没有重新发送；确认要发就点「仍然发送」'), warning: null };
      }
      if (ev === 'absent') {
        this.setEdit(id, { ...cur, hold: { kind: 'unreadable', reason: t('这一条已不在那个看板上') } });
        this.editsChanged();
        return { ok: false, error: t('这一条已不在那个看板上，没有重新发送'), warning: null };
      }
      if (ev.value !== cur.base && ev.value !== cur.target) {
        this.setEdit(id, { ...cur, hold: { kind: 'changed', value: ev.value } });
        this.editsChanged();
        void this.storeEdits();
        return { ok: false, error: t('你改之后有人改过这一项，没有重新发送；确认要覆盖就点「仍然覆盖」'), warning: null };
      }
    }
    const cur = this.edits.get(id);
    if (!cur) return { ok: true, error: null, warning: null };
    const reqId = ++this.editSeq;
    this.setEdit(id, startEdit(cur, cur, cur.target, reqId));
    this.editsChanged();
    return this.sendEdit(id, reqId, this.actionOf(cur));
  }

  /** Give a change up: GitHub's value shows again. A request still on its way may land later; the next read shows what GitHub holds. */
  async abandonEdit(id: string): Promise<void> {
    if (!this.edits.has(id)) return;
    this.setEdit(id, null);
    this.editsChanged();
    await this.storeEdits();
  }

  /** Every change that needs the user, one after the other (each with its own check). */
  async resendAllEdits(): Promise<WriteResult> {
    const ids = [...this.edits.values()].filter((r) => ['failed', 'unconfirmed'].includes(editStatus(r))).map((r) => r.id);
    const held: string[] = [];
    // GitHub#357: the whole batch reads as running until its last one is through
    const session = this.session;
    for (const id of ids) this.resendQueue.add(id);
    this.markResending(ids, true);
    try {
      for (const id of ids) {
        const r = await this.resendEdit(id);
        if (!r.ok && r.error) held.push(r.error);
      }
    } finally {
      for (const id of ids) this.resendQueue.delete(id);
      if (session === this.session) this.markResending(ids, false);
    }
    return held.length ? { ok: false, error: t('{n} 处没有重新发送：{why}', { n: held.length, why: held[0] }), warning: null } : { ok: true, error: null, warning: null };
  }

  async abandonAllEdits(): Promise<void> {
    for (const r of [...this.edits.values()]) if (['failed', 'unconfirmed'].includes(editStatus(r))) this.setEdit(r.id, null);
    this.editsChanged();
    await this.storeEdits();
  }

  // ---- GitHub#229: a new issue does not hold the dialog --------------------

  /**
   * Create an issue in the background: refused at once (the dialog stays) when it
   * cannot go out at all; otherwise the dialog closes and the outcome shows above
   * the board. Only an outcome that is known to have created nothing gives the
   * draft back with a create button; no answer = "not sure", never "try again".
   */
  async startCreate(action: Extract<WriteAction, { kind: 'createIssue' }>): Promise<{ ok: boolean; error: string | null; job?: number }> {
    if (!this.signedIn || this.state.phase !== 'ready') return { ok: false, error: t('还没有登录') };
    if (!writesEnabled(this.state.sync)) return { ok: false, error: t('离线时不能修改：GitHub 上什么都没改') };
    if (!action.title.trim()) return { ok: false, error: t('标题不能为空') };
    const id = ++this.createSeq;
    const draft = { repo: action.repo, title: action.title, body: action.body, labels: action.labels, projects: Array.isArray(action.projects) ? action.projects : [], handoff: action.handoff, handoffPicked: action.handoffPicked === true, ...(action.picks ? { picks: action.picks } : {}), ...(action.plan ? { plan: action.plan } : {}) };
    this.setCreate({ id, repo: action.repo, title: action.title, status: 'running', message: null, draft });
    void this.runCreate(id, action);
    return { ok: true, error: null, job: id };
  }

  private setCreate(job: CreateJob | null, drop?: number): void {
    const others = this.state.creates.filter((j) => j.id !== (job?.id ?? drop));
    this.set({ creates: job ? [...others, job].sort((a, b) => a.id - b.id) : others });
  }

  private async runCreate(id: number, action: Extract<WriteAction, { kind: 'createIssue' }>): Promise<void> {
    const session = this.session;
    // GitHub#258 (code review round 2): which addition of each source the watches belong to, taken
    // before anything is sent — a source removed / added again while the create is on its way is another one
    const epochs = new Map((action.plan?.watch ?? []).map((w) => [w.projectKey, this.epochs.get(w.projectKey) ?? 0]));
    const claimed = this.boardClaims(Array.isArray(action.projects) ? action.projects : []);
    const job = () => this.state.creates.find((j) => j.id === id);
    const sentAt = new Date(this.now() - 60_000).toISOString();
    let r: WriteResult;
    let unanswered: string | null = null;
    let boards: CreateBoard[] = [];
    let nodeId = '';
    let labelsNote = '';
    try {
      r = await this.actNow(
        action,
        (o) => {
          boards = o.boards ?? [];
          nodeId = o.createdNodeId ?? '';
          labelsNote = o.labelsNote ?? '';
        },
        (e) => (unanswered = e instanceof CreateUnanswered ? e.reason : null),
        claimed,
      );
    } catch (e) {
      r = { ok: false, error: (e as Error).message, warning: null };
    }
    if (session !== this.session || !job()) return;
    const cur = job()!;
    if (r.ok && r.createdKey) {
      // GitHub#245: a hand-over picked by hand in the dialog is remembered once the issue exists — never a fallback, never a failed create
      if (action.handoffPicked === true && action.handoff) this.setNewIssueHandoff(action.handoff);
      this.rememberIssueRepo(action.repo);
      const number = Number(r.createdKey.split('#')[1]);
      // GitHub#258: boards left unticked that may take it in by themselves
      const watch = nodeId ? this.watchEntries(action, epochs) : [];
      // GitHub#899: a source removed since: nothing left to do there, nor to say
      const kept = boards.filter((b) => claimed(b.projectKey));
      const done: CreateJob = { ...cur, createdKey: r.createdKey, number, boards: kept, createdNodeId: nodeId, ...(labelsNote ? { labelsNote } : {}), ...(watch.length ? { watch } : {}) };
      // the boards' state words it when there is any; another warning (the re-read failed) is said as it came
      this.settleCreate(done, kept.length === boards.length ? r.warning : null);
      this.set({ focus: { key: r.createdKey, seq: ++this.focusSeq } });
      if (watch.length) void this.runWatch(id, session, nodeId).catch(() => {});
      return;
    }
    if (unanswered === null) {
      this.setCreate({ ...cur, status: 'failed', message: r.error });
      return;
    }
    // GitHub#357: the look below is this notice's own request — it reads as running until it ends, and a look that failed is said
    this.setCreate({ ...cur, status: 'unknown', message: t('请求发出后没收到 GitHub 的明确答复（{why}），不确定有没有建好', { why: unanswered }), looking: true, sentAt });
    await this.lookCreate(id, session);
  }

  /**
   * Same-title issues this account opened in this repository lately: links to look at, nothing is claimed or
   * changed — the job stays "not sure" whatever is found (one, several, none, or the read failed).
   */
  private async lookCreate(id: number, session: number): Promise<void> {
    const job = () => this.state.creates.find((j) => j.id === id);
    const start = job();
    if (!start || start.status !== 'unknown') return;
    const sentAt = start.sentAt ?? new Date(start.id).toISOString();
    const lookOver = (lookError: string | null) => {
      const now = job();
      if (now && now.status === 'unknown' && session === this.session) this.setCreate({ ...now, looking: false, lookError });
    };
    const c = await this.clientForCall(false);
    // not signed in / offline: no look was made (not a failed one)
    if ('error' in c || c.session !== session) return lookOver(null);
    try {
      const [owner, name] = start.repo.split('/');
      const list = await c.client.restList<{ number: number; html_url: string; title: string; created_at: string; user?: { login?: string }; pull_request?: unknown }>(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues?state=all&sort=created&direction=desc&since=${encodeURIComponent(sentAt)}&per_page=50`,
      );
      const since = Date.parse(sentAt) - 9 * 60_000;
      const candidates = list
        .filter((x) => !x.pull_request && x.title === start.draft.title && (!this.state.viewer || x.user?.login === this.state.viewer) && Date.parse(x.created_at) >= since)
        .map((x) => ({ number: x.number, url: x.html_url, createdAt: x.created_at }));
      const now = job();
      if (now && now.status === 'unknown' && session === this.session) this.setCreate({ ...now, candidates, looking: false, lookError: null });
      else lookOver(null);
    } catch (e) {
      // no list: the notice still says "not sure", with the web link
      lookOver((e as Error)?.message ?? String(e));
    }
  }

  /** GitHub#490, 「再查一次」 of a new issue not known to be created: the look again (reads only; never creates). */
  async createLook(id: number): Promise<WriteResult> {
    const job = this.state.creates.find((j) => j.id === id);
    if (!job || job.status !== 'unknown') return { ok: false, error: t('这条新建记录已经不在了'), warning: null };
    if (job.looking) return { ok: false, error: t('正在查，稍等'), warning: null };
    this.setCreate({ ...job, looking: true, lookError: null });
    await this.lookCreate(id, this.session);
    const end = this.state.creates.find((j) => j.id === id);
    return end?.lookError ? { ok: false, error: end.lookError, warning: null } : { ok: true, error: null, warning: null };
  }

  /** GitHub#490, 「重试」 of a new issue that surely was not created: the same draft again (the old notice goes). */
  async createRetry(id: number): Promise<{ ok: boolean; error: string | null; job?: number }> {
    const job = this.state.creates.find((j) => j.id === id);
    if (!job || job.status !== 'failed') return { ok: false, error: t('这条新建记录现在不能重试') };
    const d = job.draft;
    const r = await this.startCreate({
      kind: 'createIssue',
      repo: d.repo,
      title: d.title,
      body: d.body,
      labels: d.labels,
      projects: d.projects,
      ...(d.plan ? { plan: d.plan } : {}),
      ...(d.handoff ? { handoff: d.handoff } : {}),
      ...(d.handoffPicked ? { handoffPicked: true } : {}),
      ...(d.picks ? { picks: d.picks } : {}),
    });
    if (r.ok) this.setCreate(null, id);
    return r;
  }

  dismissCreate(id: number): void {
    // GitHub#258: boards still being watched keep being watched (without a notice); what was shown is gone
    const job = this.state.creates.find((j) => j.id === id);
    const active = (job?.watch ?? []).filter(watchActive);
    if (job && active.length && job.createdKey) this.setCreate({ ...job, status: 'watching', message: null, boards: [], labelsNote: undefined, watch: active });
    else this.setCreate(null, id);
  }

  /**
   * A created job's notice from all it still holds: something to say → `partial`; only boards
   * still watched → `watching` (no notice); nothing → gone. `extra`: a warning said only when
   * nothing else is (the re-read right after creating failed).
   */
  private settleCreate(job: CreateJob, extra: string | null = null): void {
    const watch = job.watch ?? [];
    const message = createNotice(job.number ?? 0, job.boards ?? [], job.labelsNote, watch) ?? extra;
    if (message) this.setCreate({ ...job, status: 'partial', message });
    else if (watch.some(watchActive)) this.setCreate({ ...job, status: 'watching', message: null });
    else this.setCreate(null, job.id);
  }

  // ---- GitHub#258: boards not ticked that take a new issue in by themselves --------
  //
  // data/autoJoin.ts holds the rules (what is written, what is left to a person, what is
  // unknown). This part schedules the looks and the checks, and feeds their results into
  // the job: one entry per board, patched in place on the job as it is at that moment.

  /** The plan's watched boards that are still sources, not ticked, and known to the app. */
  private watchEntries(action: Extract<WriteAction, { kind: 'createIssue' }>, epochs: Map<string, number>): CreateWatch[] {
    const ticked = new Set(Array.isArray(action.projects) ? action.projects : []);
    const known = this.allProjects();
    const out: CreateWatch[] = [];
    for (const w of action.plan?.watch ?? []) {
      const p = known.find((x) => x.key === w.projectKey);
      if (!p || ticked.has(w.projectKey) || out.some((x) => x.projectKey === w.projectKey)) continue;
      if ((w.iterationId === null) === (w.status === null)) continue;
      // removed (or removed and added again) while the create was on its way: not watched
      if (!epochs.has(w.projectKey) || (this.epochs.get(w.projectKey) ?? 0) !== epochs.get(w.projectKey)) continue;
      out.push({ projectKey: w.projectKey, title: p.title, iterationId: w.iterationId, status: w.status, label: String(w.label ?? w.status ?? ''), state: 'looking', writes: 0, epoch: epochs.get(w.projectKey) ?? -1 });
    }
    return out;
  }

  /** One entry of a job, changed by `f` (null = dropped), then the job settled again. */
  private patchWatch(id: number, key: string, f: (w: CreateWatch) => CreateWatch | null): void {
    const job = this.state.creates.find((j) => j.id === id);
    if (!job?.watch?.some((w) => w.projectKey === key)) return;
    const watch = job.watch.flatMap((w) => {
      if (w.projectKey !== key) return [w];
      const n = f(w);
      return n ? [n] : [];
    });
    this.settleCreate({ ...job, watch });
  }

  private watchSleep(ms: number): Promise<void> {
    return new Promise((r) => {
      const t = setTimeout(() => {
        this.watchTimers.delete(t);
        r();
      }, Math.max(0, ms));
      this.watchTimers.add(t);
    });
  }

  /**
   * The job's entry for `key`, while the session and that board's source are still the very
   * ones the entry was made for (`w.epoch`, recorded at creation — never re-read at a later
   * call: a source removed and added again is another addition, its old watch and button are over).
   */
  private watchEntry(id: number, key: string, session: number): CreateWatch | null {
    if (session !== this.session) return null;
    const job = this.state.creates.find((j) => j.id === id);
    const w = job?.watch?.find((x) => x.projectKey === key) ?? null;
    if (!w) return null;
    if (!this.state.sources.some((s) => s.key === key) || (this.epochs.get(key) ?? 0) !== w.epoch) {
      // the source was removed (or removed and added again): this watch is over
      this.patchWatch(id, key, () => null);
      return null;
    }
    return w;
  }

  private async runWatch(id: number, session: number, nodeId: string): Promise<void> {
    let why = t('留意中断');
    try {
      why = await this.runLooks(id, session, nodeId);
    } finally {
      // every way out of the looks settles what is still being looked for: nothing stays
      // "looking" without a timer (code review round 1) — unknown is said, never dropped
      if (session === this.session)
        for (const w of this.state.creates.find((j) => j.id === id)?.watch ?? [])
          if (w.state === 'looking') this.patchWatch(id, w.projectKey, (x) => ({ ...x, state: 'unread', reason: why }));
    }
  }

  /** The scheduled looks. Returns why the last one could not tell (for whatever is left looking). */
  private async runLooks(id: number, session: number, nodeId: string): Promise<string> {
    const looks = this.deps.watchLooksMs ?? WATCH_LOOKS_MS;
    const start = this.state.creates.find((j) => j.id === id)?.watch ?? [];
    // a board whose auto-add is surely off never takes it in: not watched (no client now: all watched)
    const c0 = await this.clientForCall(false);
    if (!('error' in c0) && c0.session === session)
      for (const w of start) {
        const p = this.allProjects().find((x) => x.key === w.projectKey);
        if (p && (await autoAddSurelyOff(c0.client, p))) this.patchWatch(id, w.projectKey, () => null);
      }
    let why = t('读不到');
    let at = 0;
    for (let i = 0; i < looks.length; i++) {
      await this.watchSleep(looks[i] - at);
      at = looks[i];
      const last = i === looks.length - 1;
      if (session !== this.session) return why;
      const keys = (this.state.creates.find((j) => j.id === id)?.watch ?? []).filter((w) => w.state === 'looking').map((w) => w.projectKey);
      const live = keys.filter((k) => this.watchEntry(id, k, session));
      if (!live.length) continue;
      const seen = await this.readWatched(id, session, nodeId, live);
      if (seen === 'ended') return why;
      for (const k of live) {
        const w = this.watchEntry(id, k, session);
        if (!w || w.state !== 'looking') continue;
        const s = typeof seen === 'string' ? null : seen.get(k);
        if (!s || s.state === 'unknown') {
          // the latest look decides: an earlier "not there" says nothing about now
          why = typeof seen === 'string' ? seen : t('GitHub 的回应没有列全这条所在的看板');
          if (last) this.patchWatch(id, k, (x) => ({ ...x, state: 'unread', reason: why }));
          continue;
        }
        if (s.state === 'absent') {
          if (last) this.patchWatch(id, k, () => null);
          continue;
        }
        await this.actOnSighting(id, k, session, s, true);
      }
    }
    return why;
  }

  /** One read for the watched boards `keys`: the sightings, or why it failed ('ended': the session is over). */
  private async readWatched(id: number, session: number, nodeId: string, keys: string[]): Promise<Map<string, BoardSighting> | string | 'ended'> {
    const c = await this.clientForCall(false);
    if (session !== this.session) return 'ended';
    if ('error' in c) return c.error;
    if (c.session !== session) return 'ended';
    const metas = this.allProjects().filter((p) => keys.includes(p.key));
    try {
      return await readCreatedBoards(c.client, nodeId, metas);
    } catch (e) {
      this.noteAuthFailure(e);
      return (e as Error)?.message ?? String(e);
    }
  }

  /** A board holds the issue: write (empty, only automatically once), finish, or leave it to a person. */
  private async actOnSighting(id: number, key: string, session: number, s: Extract<BoardSighting, { state: 'on' }>, auto: boolean): Promise<void> {
    const w = this.watchEntry(id, key, session);
    if (!w) return;
    const verdict = judgeWatch(w, s.membership);
    if (verdict === 'done') return this.patchWatch(id, key, () => null);
    if (verdict === 'human' || (auto && w.writes >= 1)) return this.patchWatch(id, key, (x) => ({ ...x, state: 'human', seen: watchedValue(x, s.membership).text, busy: false }));
    await this.writeWatched(id, key, session, s.itemId, auto);
  }

  /**
   * Write the group's value on that board. Returns why it was not written (null = written, now
   * being checked). Automatic: a refusal is said in the notice. By the button: the board stays as
   * the person saw it (button still there), the reason goes back to the click.
   */
  private async writeWatched(id: number, key: string, session: number, itemId: string, auto: boolean): Promise<string | null> {
    const c = await this.clientForCall(true);
    const w = this.watchEntry(id, key, session);
    if (!w) return t('这个看板已不在来源里，没有修改');
    const p = this.allProjects().find((x) => x.key === key);
    const refused = (reason: string) => {
      this.patchWatch(id, key, (x) => (auto ? { ...x, state: 'failed', reason, busy: false } : { ...x, busy: false }));
      return reason;
    };
    if ('error' in c) return refused(c.error);
    if (c.session !== session || !p) return refused(t('账号已切换'));
    if (auto) this.patchWatch(id, key, (x) => ({ ...x, writes: x.writes + 1 }));
    try {
      await setCreatedField(c.client, p, itemId, w.iterationId, w.status);
    } catch (e) {
      if (!(e instanceof ActionRefused)) this.noteAuthFailure(e);
      return refused(explainError(e, w.iterationId !== null ? 'setIteration' : 'setStatus'));
    }
    if (!this.watchEntry(id, key, session)) return null;
    this.patchWatch(id, key, (x) => ({ ...x, state: 'written', busy: false }));
    void this.verifyWatched(id, key, session).catch(() => {});
    return null;
  }

  /** After a write: read it back (a few tries); only seeing the value there counts as done. */
  private async verifyWatched(id: number, key: string, session: number): Promise<void> {
    try {
      await this.verifyLoop(id, key, session);
    } finally {
      const w = session === this.session ? this.state.creates.find((j) => j.id === id)?.watch?.find((x) => x.projectKey === key) : undefined;
      if (w?.state === 'written') this.patchWatch(id, key, (x) => ({ ...x, state: 'unverified', reason: x.reason ?? t('核对中断') }));
    }
  }

  private async verifyLoop(id: number, key: string, session: number): Promise<void> {
    const job = this.state.creates.find((j) => j.id === id);
    const nodeId = job?.createdNodeId ?? '';
    const ms = this.deps.watchVerifyMs ?? WATCH_VERIFY_MS;
    let reason = '';
    for (let i = 0; i < WATCH_VERIFY_TRIES; i++) {
      await this.watchSleep(ms);
      const w = this.watchEntry(id, key, session);
      if (!w || w.state !== 'written') return;
      const seen = await this.readWatched(id, session, nodeId, [key]);
      if (seen === 'ended') return;
      const s = typeof seen === 'string' ? null : seen.get(key);
      if (!s || s.state === 'unknown') {
        reason = typeof seen === 'string' ? seen : t('GitHub 的回应没有列全这条所在的看板');
        continue;
      }
      // taken off the board meanwhile: nothing left to do there
      if (s.state === 'absent') return this.patchWatch(id, key, () => null);
      const verdict = judgeWatch(w, s.membership);
      if (verdict === 'done') {
        this.patchWatch(id, key, () => null);
        // the board shows it in that group now
        const c = await this.clientForCall(false);
        const cur = this.state.creates.find((j) => j.id === id) ?? job;
        if (!('error' in c) && c.session === session && cur?.createdKey) {
          const [repo, n] = [cur.repo, Number(cur.createdKey.split('#')[1])];
          await this.refreshOne(c.client, session, repo, n);
        }
        return;
      }
      // changed (or emptied) after the write: never written again automatically
      return this.patchWatch(id, key, (x) => ({ ...x, state: 'human', seen: watchedValue(x, s.membership).text }));
    }
    this.patchWatch(id, key, (x) => ({ ...x, state: 'unverified', reason }));
  }

  /**
   * GitHub#258: the notice's "change it to …" for a board that holds another value. Read again
   * first: written only while the board still holds exactly the value the notice showed (what the
   * person decided on); otherwise the notice shows the new value and nothing is written.
   */
  async applyCreateWatch(id: number, key: string): Promise<WriteResult> {
    const job = this.state.creates.find((j) => j.id === id);
    const w = job?.watch?.find((x) => x.projectKey === key);
    if (!job || !w || w.state !== 'human' || !job.createdNodeId) return { ok: false, error: t('没有要改的看板'), warning: null };
    if (w.busy) return { ok: false, error: t('上一次修改还没完成'), warning: null };
    // taken before the first wait (code review round 2): a second click meanwhile is refused above.
    // GitHub#357: the failure of this board's click before goes at the same moment (only this board's)
    this.patchWatch(id, key, (x) => ({ ...x, busy: true, clickError: null }));
    const start = this.session;
    try {
      const out = await this.applyCreateWatchNow(id, key, job);
      // why it did not do it stays on the notice (the account changed: that notice is gone)
      if (!out.ok && start === this.session) this.patchWatch(id, key, (x) => ({ ...x, clickError: out.error }));
      return out;
    } finally {
      // no way out leaves the board marked as being worked on
      if (start === this.session) this.patchWatch(id, key, (x) => (x.busy ? { ...x, busy: false } : x));
    }
  }

  private async applyCreateWatchNow(id: number, key: string, job: CreateJob): Promise<WriteResult> {
    const unbusy = (error: string): WriteResult => {
      this.patchWatch(id, key, (x) => ({ ...x, busy: false }));
      return { ok: false, error, warning: null };
    };
    const c = await this.clientForCall(true);
    if ('error' in c) return unbusy(c.error);
    const session = c.session;
    const seen = await this.readWatched(id, session, job.createdNodeId ?? '', [key]);
    if (seen === 'ended') return { ok: false, error: t('账号已切换'), warning: null };
    const s = typeof seen === 'string' ? null : seen.get(key);
    if (!s || s.state === 'unknown') return unbusy(t('读不到这条在看板上的当前值（{why}），没有修改', { why: typeof seen === 'string' ? seen : t('回应不完整') }));
    if (s.state === 'absent') {
      this.patchWatch(id, key, () => null);
      return { ok: false, error: t('这条已经不在这个看板上，没有修改'), warning: null };
    }
    const cur = this.watchEntry(id, key, session);
    if (!cur) return { ok: false, error: t('这个看板已不在来源里，没有修改'), warning: null };
    if (judgeWatch(cur, s.membership) === 'done') {
      this.patchWatch(id, key, () => null);
      return { ok: true, error: null, warning: null };
    }
    const now = watchedValue(cur, s.membership).text;
    if (now !== (cur.seen ?? null)) {
      this.patchWatch(id, key, (x) => ({ ...x, seen: now, busy: false }));
      return { ok: false, error: t('看板上现在是「{value}」，和提示里的不一样，没有修改；看过后再决定', { value: now ?? t('空') }), warning: null };
    }
    const error = await this.writeWatched(id, key, session, s.itemId, false);
    return error === null ? { ok: true, error: null, warning: null } : { ok: false, error, warning: null };
  }

  /**
   * A created issue that missed some Projects: add exactly those to it (never a new issue).
   * Addressed by the node id GitHub returned when it was created — the issue need not be on
   * any source (with only Project sources it is not, since joining that board is what failed).
   */
  async retryCreateProjects(id: number): Promise<WriteResult> {
    const cur = this.state.creates.find((j) => j.id === id);
    if (!cur || cur.status !== 'partial' || !cur.createdKey) return { ok: false, error: t('没有要补的看板'), warning: null };
    const created = cur.createdKey;
    if (cur.retrying) return { ok: false, error: t('上一次再试还没完成'), warning: null };
    // GitHub#357: running from before the first wait, the failure of the attempt before gone
    const session = this.session;
    this.patchCreate(id, { retrying: true, retryError: null });
    try {
      return await this.retryCreateProjectsNow(id, { ...cur, createdKey: created });
    } finally {
      // a way out that wrote no result (the notice was closed meanwhile, the account changed: nothing is left to mark)
      if (session === this.session && this.state.creates.find((j) => j.id === id)?.retrying) this.patchCreate(id, { retrying: false });
    }
  }

  /** GitHub#357: fields of a job's notice changed in place; a job that is gone (closed, another account) stays gone. */
  private patchCreate(id: number, patch: Partial<CreateJob>): void {
    const job = this.state.creates.find((j) => j.id === id);
    if (job) this.setCreate({ ...job, ...patch });
  }

  private async retryCreateProjectsNow(id: number, cur: CreateJob & { createdKey: string }): Promise<WriteResult> {
    const fail = (error: string): WriteResult => {
      this.patchCreate(id, { retrying: false, retryError: error });
      return { ok: false, error, warning: null };
    };
    const claimed = this.boardClaims((cur.boards ?? []).map((b) => b.projectKey));
    const c = await this.clientForCall(true);
    if ('error' in c) return fail(c.error);
    const results = new Map<string, CreateBoard | null>();
    for (const b of cur.boards ?? []) {
      if (b.state !== 'missing' && !b.open) continue;
      const r = await this.fillCreatedBoard(() => claimed(b.projectKey), b.projectKey, cur.createdNodeId ?? '', b);
      // the source removed meanwhile took the board off the notice (removeSource)
      if (r.state === 'gone') continue;
      const left = (joined: boolean, reason: string, more: Partial<CreateBoard> = {}): CreateBoard => {
        const { open: _, ...rest } = b;
        return { ...rest, ...more, state: joined ? 'fieldsFailed' : 'missing', reason, retryFailed: true };
      };
      results.set(
        b.projectKey,
        r.state === 'done' ? null
        : r.state === 'missing' ? left(false, r.why)
        : r.state === 'fieldsFailed' ? left(true, r.why, r.want)
        : left(r.on, r.why, { ...r.want, ...(r.on ? { open: true } : {}) }),
      );
    }
    if (c.session !== this.session) return { ok: false, error: t('账号已切换'), warning: null };
    const number = Number(cur.createdKey.split('#')[1]);
    const after = [...results.values()];
    if (after.some((x) => x === null || x.state === 'fieldsFailed')) {
      // the boards it joined carry it now: read it once so it shows there
      await this.refreshOne(c.client, c.session, cur.repo, number);
      this.scheduleFollowUp(c.session);
    }
    // merged into the job as it is now (it may have changed meanwhile): only the boards this retry worked on change
    const now = this.state.creates.find((j) => j.id === id);
    const stillMissing = after.filter((x): x is CreateBoard => x !== null && x.state === 'missing');
    const fieldsNow = after.filter((x): x is CreateBoard => x !== null && x.state === 'fieldsFailed');
    const named = (list: CreateBoard[]) => list.map((x) => t('「{board}」（{why}）', { board: x.title, why: x.reason })).join(t('、'));
    const error = stillMissing.length ? named(stillMissing) : null;
    const warning = fieldsNow.length ? t('已加入看板，但字段没设上 {boards}', { boards: named(fieldsNow) }) : null;
    if (now) {
      const boards = mergeRetry(now.boards ?? [], results);
      // the notice goes only when nothing is left on any board, and no dropped label is left unsaid (GitHub#245);
      // boards still watched keep the job (GitHub#258)
      // GitHub#357: what this retry left unfinished is marked on those boards (above); the boards it did not work on keep theirs
      this.settleCreate({ ...now, number: now.number ?? number, boards, retrying: false, retryError: null });
    }
    return stillMissing.length ? { ok: false, error, warning } : { ok: true, error: null, warning };
  }

  /**
   * GitHub#899: finish a created issue (`nodeId`) on one board — the one way, for the retry in the notice and for an
   * issue submitted on GitHub's page: put it there when it is not, then set what is still empty of `want`. One write
   * per read: before every write `live` (the claim taken when this was asked for, see `boardClaims`) and the board's
   * values are looked at anew, so a value somebody chose meanwhile stays.
   * `added`: this client put it there before, so it is not added again; `onAdded` is told when it does so now.
   */
  private async fillCreatedBoard(live: () => boolean, key: string, nodeId: string, want: BoardWant, opts: { added?: boolean; onAdded?: () => void } = {}): Promise<FillResult> {
    const only = (field: 'iterationId' | 'status'): BoardWant => ({ iterationId: null, status: null, [field]: want[field] });
    let left = (['iterationId', 'status'] as const).filter((f) => want[f] !== null);
    const failed: { field: 'iterationId' | 'status'; why: string }[] = [];
    const wantOf = (fields: readonly ('iterationId' | 'status')[]): BoardWant => ({ iterationId: fields.includes('iterationId') ? want.iterationId : null, status: fields.includes('status') ? want.status : null });
    let added = opts.added === true;
    // GitHub may list a board a moment after the join: looked at again this often
    let again = 0;
    let on = false;
    // not known: nothing more is written; what was refused before is part of what is left
    const unsure = (why: string): FillResult => ({ state: 'unsure', on, why, want: wantOf([...failed.map((f) => f.field), ...left]) });
    for (;;) {
      if (!live()) return { state: 'gone' };
      if (on && !left.length) return failed.length ? { state: 'fieldsFailed', why: [...new Set(failed.map((f) => f.why))].join(t('；')), want: wantOf(failed.map((f) => f.field)) } : { state: 'done' };
      const c = await this.clientForCall(true);
      if (!live()) return { state: 'gone' };
      if ('error' in c) return unsure(c.error);
      const before = this.allProjects().find((x) => x.key === key);
      if (!before) return unsure(t('这个看板还没有读到'));
      let seen: BoardSighting | undefined;
      try {
        // without these there is nothing to read by: joining says which one is missing
        seen = nodeId && before.projectId ? (await readCreatedBoards(c.client, nodeId, [before])).get(key) : { state: 'absent' };
      } catch (e) {
        this.noteAuthFailure(e);
        return unsure(explainError(e, 'addToProject'));
      }
      if (!live()) return { state: 'gone' };
      // no wait from here to the write
      const p = this.allProjects().find((x) => x.key === key);
      if (!p || p.projectId !== before.projectId || !seen || seen.state === 'unknown') return unsure(t('GitHub 的回应没有列全这条所在的看板'));
      if (seen.state === 'absent') {
        // put there by this client and gone again (or not listed yet): never added twice
        if (added) {
          if (again-- <= 0) return unsure(t('GitHub 的回应没有列全这条所在的看板'));
          await this.watchSleep(this.deps.watchVerifyMs ?? WATCH_VERIFY_MS);
          continue;
        }
        try {
          await joinCreatedIssue(c.client, p, nodeId, null, null);
        } catch (e) {
          if (!(e instanceof ActionRefused)) this.noteAuthFailure(e);
          const why = explainError(e, 'addToProject');
          return refusedForSure(e) ? { state: 'missing', why } : unsure(why);
        }
        added = on = true;
        again = 2;
        if (live()) opts.onAdded?.();
        continue;
      }
      on = true;
      const { itemId, membership } = seen;
      left = left.filter((f) => judgeWatch(only(f), membership) === 'write');
      const field = left[0];
      if (!field) continue;
      try {
        await setCreatedField(c.client, p, itemId, only(field).iterationId, only(field).status);
      } catch (e) {
        if (!(e instanceof ActionRefused)) this.noteAuthFailure(e);
        const why = explainError(e, field === 'iterationId' ? 'setIteration' : 'setStatus');
        if (!refusedForSure(e)) return unsure(why);
        failed.push({ field, why });
      }
      left = left.slice(1);
    }
  }

  // ---- GitHub#899: a new issue carried on to GitHub's own page --------------------
  //
  // shared/webIssue.ts holds the rules (the address, the hidden token, which issue is the one). Nothing is
  // created here: this part opens the page, keeps a record of it, looks for the token in the repository's
  // new issues, and then fills in what the ticked boards still leave empty (data/autoJoin.ts judges a value).

  private rememberIssueRepo(repo: string): void {
    if (repo === this.state.lastIssueRepo || !normalizeRepoName(repo)) return;
    this.cache.setSetting(LAST_ISSUE_REPO, repo);
    this.set({ lastIssueRepo: repo });
  }

  private storeWebDrafts(list: WebDraft[]): void {
    this.webDrafts = list;
    this.cache.setSetting(WEB_DRAFTS, list);
  }

  /** The record as it is now, changed by `f` (null = settled). One dropped meanwhile stays dropped. */
  private patchWebDraft(token: string, f: (d: WebDraft) => WebDraft | null): void {
    if (!this.webDrafts.some((d) => d.token === token)) return;
    this.storeWebDrafts(this.webDrafts.flatMap((d) => (d.token === token ? (f(d) ?? []) : [d])));
  }

  async issueOnWeb(req: WebIssueRequest): Promise<WebIssueResult> {
    if (!this.signedIn || this.state.phase !== 'ready') return { ok: false, error: t('还没有登录') };
    if (!normalizeRepoName(req.repo)) return { ok: false, error: t('请选择仓库') };
    const session = this.session;
    const known = this.allProjects();
    const boards: WebDraftBoard[] = [];
    const params: string[] = [];
    for (const want of req.projects) {
      const p = known.find((x) => x.key === want.projectKey);
      // a board this account may not change: GitHub answers the whole page with 404
      if (!p?.viewerCanUpdate) continue;
      boards.push({ projectKey: p.key, iterationId: want.iterationId, status: want.status });
      const param = projectParam(p.url);
      if (param) params.push(param);
    }
    // not randomUUID: the oldest WebKit the app runs on has none
    const token = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const page = newIssueOnWeb('https://github.com', { repo: req.repo, title: req.title, body: req.body, labels: req.labels, milestone: req.milestone, projects: params }, token);
    if (!page) return { ok: false, error: t('标题或标签太长，GitHub 的网页地址装不下') };
    // kept before the page opens: a client closed right after still knows it
    this.storeWebDrafts([...this.webDrafts, { token, repo: req.repo, openedAt: this.now(), account: this.state.viewer ?? '', boards }].slice(-WEB_DRAFT_MAX));
    await this.cache.flushed();
    try {
      await this.backend.call('openExternal', { url: page.url });
    } catch (e) {
      if (session === this.session) this.patchWebDraft(token, () => null);
      return { ok: false, error: (e as Error)?.message ?? String(e) };
    }
    return { ok: true, long: page.long };
  }

  /** One look for every page still open: after a sync round, and when the window comes to the front. */
  private async webDraftTick(): Promise<void> {
    if (this.webDraftsBusy || !this.webDrafts.length) return;
    this.webDraftsBusy = true;
    try {
      await this.webDraftLook(this.session);
    } catch (e) {
      // not known: every record stays for the next look
      this.noteAuthFailure(e);
    } finally {
      this.webDraftsBusy = false;
    }
  }

  private async webDraftLook(session: number): Promise<void> {
    for (const d of this.webDrafts) {
      const other = d.account !== '' && this.state.viewer !== null && d.account.toLowerCase() !== this.state.viewer.toLowerCase();
      if (!other && !webDraftOver(d, this.now())) continue;
      // found, but a board could not be settled in all that time: said, not dropped silently
      if (!other && d.found) this.webDraftProblems(d, d.boards.map((b) => ({ b, state: 'fieldsFailed' as const, open: true, why: t('一直没能读到或写上它在这个看板上的值') })));
      this.patchWebDraft(d.token, () => null);
    }
    if (!this.webDrafts.length) return;
    const c = await this.clientForCall(false);
    if ('error' in c || c.session !== session || session !== this.session) return;
    const repos = new Map<string, WebDraft[]>();
    for (const d of this.webDrafts) if (!d.found) repos.set(d.repo.toLowerCase(), [...(repos.get(d.repo.toLowerCase()) ?? []), d]);
    for (const drafts of repos.values()) {
      const since = Math.min(...drafts.map((d) => d.openedAt)) - WEB_DRAFT_SKEW_MS;
      const [owner, name] = drafts[0].repo.split('/');
      let list: ListedIssue[];
      try {
        // newest first, page by page until one older than the page's opening
        list = await c.client.restList<ListedIssue>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues?state=all&sort=created&direction=desc&per_page=100`, async (page, n) =>
          n >= WEB_DRAFT_PAGES || page.some((i) => Date.parse(i.created_at) < since) ? 'stop' : undefined,
        );
      } catch (e) {
        // this repository could not be read: not "nothing submitted" — looked at again next time
        this.noteAuthFailure(e);
        continue;
      }
      if (session !== this.session) return;
      for (const d of drafts) {
        const hit = issueOfToken(list, d.token);
        if (!hit) continue;
        this.patchWebDraft(d.token, (x) => ({ ...x, found: { number: hit.number, nodeId: hit.node_id, title: hit.title } }));
        this.rememberIssueRepo(d.repo);
      }
    }
    for (const d of this.webDrafts.filter((x) => x.found)) {
      if (session !== this.session) return;
      await this.webDraftFill(d.token, session);
    }
  }

  /**
   * The issue is there: finish it on every ticked board (`fillCreatedBoard`). What cannot be told yet (a read that
   * failed or was cut short, a write without an answer, offline) keeps its board in the record for the next look.
   */
  private async webDraftFill(token: string, session: number): Promise<void> {
    const now = () => (session === this.session ? this.webDrafts.find((d) => d.token === token) : undefined);
    const boardNow = (key: string) => now()?.boards.find((b) => b.projectKey === key);
    const setBoard = (key: string, f: (b: WebDraftBoard) => WebDraftBoard | null) =>
      this.patchWebDraft(token, (d) => ({ ...d, boards: d.boards.flatMap((b) => (b.projectKey === key ? (f(b) ?? []) : [b])) }));
    const keys = (now()?.boards ?? []).map((b) => b.projectKey);
    const claimed = this.boardClaims(keys);
    for (const key of keys) {
      const d = now();
      const b = boardNow(key);
      if (!d?.found || !b) continue;
      const r = await this.fillCreatedBoard(() => claimed(key), key, d.found.nodeId, b, {
        added: b.added === true,
        onAdded: () => setBoard(key, (x) => ({ ...x, added: true })),
      });
      if (!now()) return;
      // removed meanwhile: gone from the record too, and nothing is said of it
      if (r.state === 'unsure' || !boardNow(key)) continue;
      if (r.state === 'missing') this.webDraftProblems(d, [{ b, state: 'missing', why: r.why }]);
      if (r.state === 'fieldsFailed') this.webDraftProblems(d, [{ b: { ...b, ...r.want }, state: 'fieldsFailed', why: r.why }]);
      setBoard(key, () => null);
    }
    const end = now();
    if (!end?.found || end.boards.length) return;
    this.patchWebDraft(token, () => null);
    // the boards carry it now: read it once so it shows there
    const c = await this.clientForCall(false);
    if (!('error' in c) && c.session === session) await this.refreshOne(c.client, session, end.repo, end.found.number);
  }

  /** What could not be done on a board, in the same notice (and with the same retry) as an issue created here. */
  private webDraftProblems(d: WebDraft, list: { b: WebDraftBoard; state: CreateBoard['state']; why: string; open?: boolean }[]): void {
    const boards = list.flatMap(({ b, state, why, open }) => {
      const p = this.allProjects().find((x) => x.key === b.projectKey);
      return p ? [{ ...createBoard(p, state, why, b), ...(open ? { open } : {}) }] : [];
    });
    if (!d.found || !boards.length) return;
    const { number, nodeId, title } = d.found;
    this.settleCreate({
      id: ++this.createSeq,
      repo: d.repo,
      title,
      status: 'partial',
      message: null,
      createdKey: itemKey(d.repo, number),
      number,
      createdNodeId: nodeId,
      boards,
      draft: { repo: d.repo, title, body: '', labels: [], projects: d.boards.map((b) => b.projectKey) },
    });
  }

  // ---- GitHub#250: close / merge / autopilot / hand-back do not hold a dialog ------
  //
  // Each one is a record (shared/ops.ts) stored before its first request goes out and
  // updated after every answer. shared/ops.ts alone decides what a record means — whether
  // it locks its item, its notice, its buttons, its draft; this part only runs requests,
  // re-reads and evidence reads, and feeds their results in. `startOp` is the one send
  // gate: the panel, the board and `act` all go through it.

  /** GitHub#832: a new hand-over with nothing of its own to say — the one that adds the ticked options */
  private ticksWanted(action: OpAction, opts: { from?: string }): boolean {
    if (action.kind !== 'autopilot' && action.kind !== 'handBack') return false;
    return opts.from === undefined && !(typeof action.comment === 'string' && action.comment.trim());
  }

  /** GitHub#832: a ticked box of this item is on its way, or not sure */
  private tickHolding(key: string): boolean {
    return (this.ticksInFlight.get(key) ?? 0) > 0 || [...this.sends.values()].some((r) => r.key === key && r.action.kind === 'toggleTask' && sendHolds(r));
  }

  /** GitHub#832: the cached detail of an item, only when it was read after the last ticked box of it got its answer */
  private currentDetail(key: string): ItemDetail | null {
    const kept = this.detailCache.get(key);
    return kept && kept.read > (this.tickFloor.get(key) ?? 0) ? kept.detail : null;
  }

  /**
   * GitHub#832: the window's (and `act`'s) way into `startOp`. A new hand-over with nothing of its own lists the
   * options ticked in the current proposal, so the item's discussion must be known as it is now: read first when
   * no such copy is held. A read that fails starts nothing — not knowing is never "nothing ticked".
   */
  async beginOp(action: OpAction, opts: { from?: string } = {}): Promise<{ ok: boolean; error: string | null; id?: string }> {
    if (action && this.ticksWanted(action, opts) && typeof action.key === 'string' && this.findItem(action.key)) {
      if (this.tickHolding(action.key)) return { ok: false, error: t('这一条有勾选还在发往 GitHub（或还不确定有没有勾上），等它有了结果再交') };
      if (!this.currentDetail(action.key)) {
        const r = await this.readDetail(action.key);
        if (!r.ok) return { ok: false, error: t('没读到这一条的评论（不知道勾了哪些选项），没有交出：{why}', { why: r.error ?? '' }) };
        if (!this.currentDetail(action.key)) return { ok: false, error: t('读的时候这一条的勾选又有了变化，没有交出；请再点一次') };
      }
    }
    return this.startOp(action, opts);
  }

  /** The window's entry: refused at once (nothing sent) or started in the background. */
  startOp(action: OpAction, opts: { from?: string } = {}): { ok: boolean; error: string | null; id?: string } {
    const refuse = (error: string) => ({ ok: false, error });
    if (!this.signedIn || this.state.phase !== 'ready') return refuse(t('还没有登录'));
    if (!writesEnabled(this.state.sync)) return refuse(t('离线时不能修改：GitHub 上什么都没改'));
    if (!action || !isOpKind(action.kind)) return refuse(t('未知的操作'));
    const item = this.findItem(action.key);
    if (!item) return refuse(t('看板上找不到这一条（可能刚被同步掉了），请刷新后再试'));
    const blocked = this.opBlocked(item.key);
    if (blocked) return refuse(blocked);
    // GitHub#569: no flow label of a repository whose labels are being renamed
    const renaming = action.kind === 'autopilot' || action.kind === 'handBack' ? renameLockOf(this.state.renameJobs, item.repo) : null;
    if (renaming) return refuse(renameLockText(renaming));
    // GitHub#722: a hand-over with no comment of its own sends 「继续」 (a new one only) — decided here, before the check
    // below, so a 「继续」 just sent from the reply box and still without a result is not sent a second time
    if (action.kind === 'autopilot' || action.kind === 'handBack') {
      // GitHub#832: with nothing of its own, a new one adds the options ticked in the current proposal — never
      // while a ticked box of the item is still on its way, and only from a detail that shows the last one
      const ticksWanted = this.ticksWanted(action, opts);
      if (ticksWanted && this.tickHolding(item.key)) return refuse(t('这一条有勾选还在发往 GitHub（或还不确定有没有勾上），等它有了结果再交'));
      const current = ticksWanted ? this.currentDetail(item.key) : null;
      const comment = handOffCommentFor(typeof action.comment === 'string' ? action.comment : '', opts.from !== undefined, current ? pickHandoffTicks(current.timeline, this.state.viewer) : null);
      const reopen = action.reopen === true ? { reopen: true } : {};
      action = comment ? { ...action, comment } : { kind: action.kind, key: action.key, ...reopen };
    }
    // PR #510 review round 1: the same text sent from the reply box is still without a result (the two could not be told apart)
    const opComment = (action as { comment?: unknown }).comment;
    if (typeof opComment === 'string' && opComment.trim() && this.sendCommentPending(item.key, opComment)) return refuse(t('同样的一段评论刚从回复框发过，还没有结果（或还不确定有没有发出），等它有了结果再操作'));
    const step = (name: OpStep['name'], label?: string, role?: OpStep['role']): OpStep => ({ name, ...(label !== undefined ? { label } : {}), state: 'unsent', reason: null, sentAt: null, answeredAt: null, ...(role ? { role } : {}) });
    let steps: OpStep[];
    let draft: OpRecord['draft'] = {};
    switch (action.kind) {
      case 'closeIssue': {
        if (item.kind !== 'issue') return refuse(t('这一条不是 issue'));
        if (!ISSUE_CLOSE_REASONS.includes(action.reason)) return refuse(t('未知的关闭原因'));
        const comment = typeof action.comment === 'string' ? action.comment : '';
        draft = { reason: action.reason, ...(comment.trim() ? { comment } : {}) };
        steps = comment.trim() ? [step('close'), step('comment')] : [step('close')];
        break;
      }
      case 'reopenIssue': {
        // GitHub#753: the comment first, the reopen only once it went out (the steps stop at the first not done)
        if (item.kind !== 'issue') return refuse(t('这一条不是 issue'));
        const comment = typeof action.comment === 'string' ? action.comment : '';
        draft = comment.trim() ? { comment } : {};
        steps = comment.trim() ? [step('comment'), step('reopen')] : [step('reopen')];
        break;
      }
      case 'closePr': {
        if (item.kind !== 'pr') return refuse(t('这一条不是 PR'));
        const comment = typeof action.comment === 'string' ? action.comment : '';
        draft = comment.trim() ? { comment } : {};
        steps = comment.trim() ? [step('close'), step('comment')] : [step('close')];
        break;
      }
      case 'merge': {
        if (item.kind !== 'pr') return refuse(t('这一条不是 PR'));
        if (!/^[0-9a-f]{40}$/.test(action.headOid)) return refuse(t('不知道你看到的是哪个提交，请刷新详情后再合并'));
        if (!['merge', 'squash', 'rebase'].includes(action.method)) return refuse(t('未知的合并方式'));
        draft = { method: action.method, headOid: action.headOid };
        steps = [step('merge')];
        break;
      }
      case 'autopilot':
      case 'handBack': {
        const { human, agent, autopilot } = this.hb(item.repo);
        if (!human.trim() || !agent.trim()) return refuse(t('设置里「流程标签」的「等人处理」「交给 agent」两个标签名不能为空'));
        if (action.kind === 'autopilot' && !autopilot.trim()) return refuse(t('设置里没有填托管标签，没有修改'));
        // GitHub#760: only an issue is reopened here (the client never reopens a PR)
        const reopen = action.reopen === true;
        if (reopen && item.kind !== 'issue') return refuse(t('这一条不是 issue'));
        // GitHub#451: the comment first — the steps stop at the first that is not done, so a comment that did
        // not go out (or whose answer never came) leaves every label alone: never handed over without it
        const comment = typeof action.comment === 'string' ? action.comment : '';
        if (comment.trim()) draft = { comment };
        // the autopilot label first (the daemon must see it when it picks the item up); add before remove.
        // GitHub#760: a closed issue is reopened after the comment (the daemon may pick an open issue up at
        // once) and before the labels (a reopen that did not happen leaves every label alone)
        steps = [
          ...(comment.trim() ? [step('comment')] : []),
          ...(reopen ? [step('reopen')] : []),
          ...(action.kind === 'autopilot' ? [step('addLabel', autopilot, 'autopilot')] : []),
          step('addLabel', agent, 'agent'),
          step('removeLabel', human, 'human'),
        ];
        break;
      }
    }
    // GitHub#451: the reply box carried an earlier operation's kept comment — it moves into this one (that
    // record no longer offers it), never while a reply made from it may still be on its way or unproven
    const draftOf = (action.kind === 'autopilot' || action.kind === 'handBack') && draft.comment !== undefined && typeof action.draftOf === 'string' ? this.ops.get(action.draftOf) : undefined;
    if (draftOf && draftOf.key === item.key) {
      if (draftOf.replyState) return refuse(t('这条附带评论已经用来发过回复（结果还没确定），没有发送'));
      if (opPhase(draftOf) === 'waiting' || opPhase(draftOf) === 'unknown') return refuse(t('上一次操作还没结清，附带评论先不发：{why}', { why: opText(draftOf) }));
    }
    const id = `op-${++this.opSeq}`;
    const rec: OpRecord = {
      id,
      key: item.key,
      repo: item.repo,
      number: item.number,
      kind: action.kind,
      startedAt: this.stamp(),
      steps,
      draft,
      readAt: null,
      targetSeen: false,
      unlocked: false,
      draftDropped: false,
      dismissed: false,
      stuck: false,
      checkProblem: null,
      running: true,
    };
    // a draft taken from an earlier record (its "重新关闭 / 合并 / 托管") now lives here
    const from = opts.from ? this.ops.get(opts.from) : undefined;
    if (from) this.setOp({ ...from, draftDropped: true, dismissed: true });
    if (draftOf && draftOf.key === item.key && draftOf.id !== from?.id && this.ops.has(draftOf.id)) this.setOp({ ...this.ops.get(draftOf.id)!, commentUsed: true });
    this.setOp(rec);
    this.pruneOps();
    this.opsChanged();
    this.launchOp(id, item);
    return { ok: true, error: null, id };
  }

  // ---- GitHub#434: "等前置…" ------------------------------------------------------------
  //
  // The rules are shared/blocked.ts; this part reads, sends and records. A record of kind 'blocked'
  // locks its item like every operation. Before every write the item is read again in full and must
  // hold what the person confirmed plus exactly what the steps done so far changed (factsDiffer);
  // otherwise the record stops there and says why. It is never continued by itself.

  private blockedNames(repo: string): { human: string; agent: string; running: string } {
    const { human, agent, running } = this.hb(repo);
    return { human, agent, running };
  }

  /** GitHub#569: the "交给 agent" names for an item of `repo` — its repository's own where it has them */
  private hb(repo: string | null | undefined): HandBackLabels {
    return handBackFor(this.state, repo);
  }

  /** GitHub#569: the labels of "等前置…" for an item of `repo` */
  private bl(repo: string | null | undefined): BlockedLabels {
    return blockedLabelsFor(this.state, repo);
  }

  private async blockedRefInfo(client: GitHubClient, r: Ref): Promise<BlockedRefInfo> {
    const known = this.cachedItems().find((i) => i.key === refKey(r));
    try {
      const c = await readCandidate(client, r.repo, r.number);
      return { repo: c.repo, number: c.number, kind: c.kind, title: c.title, state: c.state, url: c.url };
    } catch {
      return { repo: r.repo, number: r.number, kind: known ? known.kind : null, title: known?.title ?? '', state: 'unknown', url: known?.url ?? '' };
    }
  }

  /** GitHub#434: the dialog's read. */
  async blockedRead(key: string): Promise<BlockedView> {
    if (!this.signedIn || this.state.phase !== 'ready') return { ok: false, error: t('还没有登录') };
    const item = this.findItem(key);
    if (!item) return { ok: false, error: t('看板上找不到这一条（可能刚被同步掉了），请刷新后再试') };
    const bl = this.bl(item.repo);
    if (!bl.blocked) return { ok: false, error: t('设置里没有填等前置的标签') };
    const c = await this.clientForCall(false);
    if ('error' in c) return { ok: false, error: c.error };
    let read: BlockedRead;
    try {
      read = await readBlocked(c.client, item.repo, item.number, bl.blocked, this.blockedNames(item.repo).human);
    } catch (e) {
      return { ok: false, error: t('没能完整读到这一条现在的状态，不能登记（{why}）', { why: (e as Error)?.message ?? String(e) }) };
    }
    return this.blockedViewOf(c.client, item, read);
  }

  private async blockedViewOf(client: GitHubClient, item: Item, read: BlockedRead): Promise<BlockedView> {
    const bl = this.bl(item.repo);
    const names = this.blockedNames(item.repo);
    const facts = factsOf(read, names, bl);
    const latest = read.marks.length ? read.marks[read.marks.length - 1].refs : [];
    const seen = new Map<string, Ref>();
    for (const r of [...read.native, ...latest]) seen.set(refKey(r), r);
    const current = await Promise.all([...seen.values()].map((r) => this.blockedRefInfo(client, r)));
    const lost = (await Promise.all(lostRefs(read).map((r) => this.blockedRefInfo(client, r)))).filter((x) => x.state === 'open' || x.state === 'unknown');
    const entry = entryState(read.labels, names, bl);
    // GitHub#474: the label names in these sentences are the person's (Settings) or GitHub's: holes
    // shown as written, never baked into the client's own words
    let refuse: Said | null = null;
    let missingLabels: { name: string; role: LabelRole }[] | null = null;
    if (read.state !== 'open') refuse = { template: t('这一条已经关闭'), parts: [] };
    else if (entry.kind === 'other')
      refuse = {
        template: t('挂着「{label}」：这一条还在别的流程里，daemon 这时不会处理等前置。等它回到「{human}」后再登记', { label: '{label}', human: '{human}' }),
        parts: [
          { name: 'label', text: entry.label, from: 'github' },
          { name: 'human', text: names.human, from: 'user' },
        ],
      };
    else {
      const opts = await this.repoOptions(item.repo);
      if (opts.error) {
        // the failure's own outside words (repository, GitHub's / the network's message) stay holes
        // too — never filled into the template, where a "{human}" inside them would be read as a
        // hole (PR #537 review round 1); a failure the client worded itself is all its own words
        const why: Said = opts.errorSaid ?? { template: opts.error, parts: [] };
        refuse = nestSaid(t('读不到这个仓库的标签（{why}），不能确认「{blocked}」「{human}」两个标签都在', { why: '{why}', blocked: '{blocked}', human: '{human}' }), 'why', why, [
          { name: 'blocked', text: bl.blocked, from: 'user' },
          { name: 'human', text: names.human, from: 'user' },
        ]);
      }
      else {
        const have = new Set(opts.labels.map((l) => l.name.toLowerCase()));
        const wants = [
          { name: bl.blocked, role: 'blocked' as const },
          { name: names.human, role: 'human' as const },
        ].filter((w) => !have.has(w.name.toLowerCase()));
        const missing = wants.map((w) => w.name);
        if (missing.length) {
          refuse = {
            template: t('这个仓库没有标签 {labels}', { labels: missing.map((_, i) => t('「{name}」', { name: `{l${i}}` })).join(t('、')) }),
            parts: missing.map((m, i) => ({ name: `l${i}`, text: m, from: 'user' as const })),
          };
          // GitHub#559: the dialog offers to create them (or says how)
          missingLabels = wants;
        }
      }
    }
    return { ok: true, key: item.key, repo: item.repo, number: item.number, isPr: read.isPr, entry, notice: read.notice === 'notice', current, lost, latest: latestRefs(read), native: read.native, notBefore: latestNotBefore(read), fingerprint: fingerprint(facts), refuse, ...(missingLabels ? { missingLabels } : {}) };
  }

  /**
   * GitHub#434 / #448: the picker's search (the item's own repository; `owner/repo#N` or an address
   * another one). A number reads the item itself and every open item of the repository (to its last
   * page), ranked by `rankByNumber`; an address reads that one item; text goes to GitHub's search.
   * `error` with `ok: true`: part of the answer could not be read — `items` holds what could, never
   * passed off as the whole.
   */
  async blockedSearch(key: string, text: string): Promise<{ ok: true; items: (BlockedRefInfo & BlockedPick)[]; error?: string; settled?: NumberSettled } | { ok: false; error: string }> {
    const item = this.findItem(key);
    if (!item) return { ok: false, error: t('看板上找不到这一条') };
    const c = await this.clientForCall(false);
    if ('error' in c) return { ok: false, error: c.error };
    const q = text.trim();
    const parsed = parseRefQuery(q, this.deps.endpoints.web);
    const self = { repo: item.repo.toLowerCase(), number: item.number };
    const fail = (e: unknown) => t('搜索失败：{why}', { why: (e as Error)?.message ?? String(e) });
    const one = async (repo: string, n: number): Promise<Candidate | null> => {
      try {
        return await readCandidate(c.client, repo, n);
      } catch (e) {
        if (e instanceof GitHubError && e.status === 404) return null;
        throw e;
      }
    };
    if (parsed.kind === 'number') {
      const repo = parsed.repo ?? self.repo;
      const exactNo = /^0/.test(parsed.digits) ? null : Number(parsed.digits);
      const [exact, list] = await Promise.allSettled([exactNo === null ? Promise.resolve(null) : one(repo, exactNo), this.openCandidates(c.client, repo)]);
      // freshest first: the exact read settles its number over the list (read now or kept a minute) — a
      // 404 or a closed answer hides that number's row in the list too (PR #452 review round 2)
      const layers = [
        { rows: exact.status === 'fulfilled' && exact.value ? [exact.value] : [], settled: { decided: exactNo !== null && exact.status === 'fulfilled' ? [refKey({ repo, number: exactNo })] : [], whole: null } },
        { rows: list.status === 'fulfilled' ? list.value : [], settled: { decided: [], whole: list.status === 'fulfilled' ? repo : null } },
      ];
      const items = rankByNumber(layerRows(layers), repo, parsed.digits, self).map((x) => ({ ...x }));
      // what was read, so the window puts its board copies of it under GitHub's answer
      const settled: NumberSettled = settledOf(layers);
      const errs: string[] = [];
      if (exact.status === 'rejected') errs.push(fail(exact.reason));
      if (list.status === 'rejected') errs.push(t('搜索失败：开着的条目没读全（{why}）', { why: (list.reason as Error)?.message ?? String(list.reason) }));
      return errs.length ? { ok: true, items, error: joinSemi(errs), settled } : { ok: true, items, settled };
    }
    try {
      let found: Candidate[];
      if (parsed.kind === 'url') found = [await one(parsed.repo, parsed.number)].filter((x): x is Candidate => x !== null);
      else if (q.length < 2) return { ok: true, items: [] };
      else found = await searchCandidates(c.client, item.repo, q);
      const items = found.filter((x) => x.state === 'open' && !(x.repo === self.repo && x.number === self.number));
      return { ok: true, items: items.map((x) => ({ ...x })) };
    } catch (e) {
      return { ok: false, error: fail(e) };
    }
  }

  /** GitHub#448: a repository's open items read whole, kept a minute per sign-in session (a failed read is not kept). */
  private openCache = new Map<string, { at: number; items: Candidate[] }>();
  private async openCandidates(client: GitHubClient, repo: string): Promise<Candidate[]> {
    const k = `${this.session}\n${repo.toLowerCase()}`;
    const hit = this.openCache.get(k);
    const now = this.now();
    if (hit && now - hit.at >= 0 && now - hit.at < OPEN_CACHE_MS) return hit.items;
    const session = this.session;
    const items = await readOpenCandidates(client, repo);
    for (const [key, v] of this.openCache) if (!key.startsWith(`${this.session}\n`) || now - v.at >= OPEN_CACHE_MS) this.openCache.delete(key);
    if (session === this.session) this.openCache.set(k, { at: now, items });
    return items;
  }

  /** GitHub#434: confirm in the dialog. Refused (nothing written) when GitHub no longer holds what was shown. */
  async blockedStart(req: BlockedStart): Promise<BlockedStartResult> {
    const refuse = (error: string): BlockedStartResult => ({ ok: false, error });
    if (!this.signedIn || this.state.phase !== 'ready') return refuse(t('还没有登录'));
    if (!writesEnabled(this.state.sync)) return refuse(t('离线时不能修改：GitHub 上什么都没改'));
    const item = this.findItem(String(req?.key ?? ''));
    if (!item) return refuse(t('看板上找不到这一条（可能刚被同步掉了），请刷新后再试'));
    const blockedOp = this.opBlocked(item.key);
    if (blockedOp) return refuse(blockedOp);
    const renaming = renameLockOf(this.state.renameJobs, item.repo);
    if (renaming) return refuse(renameLockText(renaming));
    const bl = this.bl(item.repo);
    const names = this.blockedNames(item.repo);
    if (!bl.blocked || !names.human.trim()) return refuse(t('设置里等前置的标签或「等人处理」的标签是空的，没有修改'));
    const picks = Array.isArray(req.picks) ? req.picks : [];
    const restore = Array.isArray(req.restore) ? req.restore : [];
    const c = await this.clientForCall(true);
    if ('error' in c) return refuse(c.error);
    // step ② of the plan: read again, the same as shown or nothing is written
    let read: BlockedRead;
    try {
      read = await readBlocked(c.client, item.repo, item.number, bl.blocked);
    } catch (e) {
      return refuse(t('没能完整读到这一条现在的状态，什么都没写（{why}）', { why: (e as Error)?.message ?? String(e) }));
    }
    const view = await this.blockedViewOf(c.client, item, read);
    if (!view.ok) return refuse(view.error);
    if (view.fingerprint !== req.fingerprint) return { ok: false, error: t('点「登记前置」后重新读到：这期间这一条有了变化。什么都没写，下面已按最新内容刷新，核对后再点一次'), view };
    if (view.refuse) return { ok: false, error: saidText(view.refuse), view };
    // every prerequisite picked is read again: open, the kind and id it was picked with
    const fresh: BlockedPick[] = [];
    for (const p of picks) {
      let cand: Candidate;
      try {
        cand = await readCandidate(c.client, p.repo, p.number);
      } catch (e) {
        return refuse(t('读不到前置 {item}（{why}），什么都没写', { item: `${p.repo}#${p.number}`, why: (e as Error)?.message ?? String(e) }));
      }
      if (cand.state !== 'open') return { ok: false, error: t('前置 {item} 已经关闭或合并，什么都没写', { item: `${p.repo}#${p.number}` }), view };
      if (cand.repo === item.repo.toLowerCase() && cand.number === item.number) return refuse(t('不能把这一条自己设成前置'));
      fresh.push({ repo: cand.repo, number: cand.number, kind: cand.kind, id: cand.id, title: cand.title });
    }
    const plan = planBlocked({ itemIsPr: read.isPr, selfRepo: item.repo, entry: view.entry, latest: latestRefs(read), native: read.native, picks: fresh, restore, notBefore: latestNotBefore(read) });
    // the dialog asks the same rule (confirmBlock): a registration stopped half way may be finished with nothing new picked
    const why = confirmBlock({ picks: fresh.length, restore: restore.length, current: view.current.length, plan });
    if (why) return { ok: false, error: t('{why}，GitHub 上什么都没改', { why }), view };
    const step = (name: OpStep['name'], b: OpStep['blocked'], extra: Partial<OpStep> = {}): OpStep => ({ name, state: 'unsent', reason: null, sentAt: null, answeredAt: null, blocked: b, ...extra });
    const steps: OpStep[] = plan.steps.map((s) => {
      switch (s.name) {
        case 'pause':
          return step('addLabel', 'pause', { label: names.human, role: 'human' });
        case 'unpause':
          return step('removeLabel', 'unpause', { label: names.human, role: 'human' });
        case 'addBlocked':
          return step('addLabel', 'addBlocked', { label: bl.blocked });
        case 'relation':
          return step('relation', 'relation', { target: s.target });
        case 'comment':
          return step('comment', 'comment');
        default:
          return step('check', 'check');
      }
    });
    const id = `op-${++this.opSeq}`;
    const rec: OpRecord = {
      id,
      key: item.key,
      repo: item.repo,
      number: item.number,
      kind: 'blocked',
      startedAt: this.stamp(),
      steps,
      draft: {},
      readAt: null,
      targetSeen: false,
      unlocked: false,
      draftDropped: false,
      dismissed: false,
      stuck: false,
      checkProblem: null,
      running: true,
      blocked: {
        opId: `${id}-${this.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        basis: factsOf(read, names, bl),
        labels: { blocked: bl.blocked, human: names.human },
        picks: fresh.filter((p) => plan.steps.some((s) => s.target === itemKey(p.repo, p.number))),
        markRefs: plan.markRefs,
        ...(plan.notBefore !== null ? { notBefore: plan.notBefore } : {}),
        resume: names.agent,
        commentId: null,
        stop: null,
      },
    };
    this.setOp(rec);
    this.pruneOps();
    this.opsChanged();
    const session = this.session;
    const job = this.runBlocked(id, item, c)
      .catch(() => undefined)
      .then(() => {
        const r = this.ops.get(id);
        if (!r || session !== this.session) return;
        if (r.running) this.setOp({ ...r, running: false });
        this.opsChanged();
        void this.storeOps();
      });
    this.opJobs.set(id, job);
    void job.then(() => {
      if (this.opJobs.get(id) === job) this.opJobs.delete(id);
    });
    return { ok: true, id };
  }

  /** What GitHub must hold now: what was confirmed plus the changes of the steps done. */
  private blockedExpected(r: OpRecord): Facts {
    const b = r.blocked!;
    let f = b.basis;
    for (const s of r.steps) if (s.state === 'ok' && s.blocked) f = applyDone(f, { name: s.blocked, target: s.target }, { human: b.labels.human, blocked: b.labels.blocked, commentId: b.commentId, mark: { refs: b.markRefs, resume: b.resume ?? this.hb(r.repo).agent, notBefore: b.notBefore ?? null } });
    return f;
  }

  private blockedPatch(id: string, patch: (r: OpRecord) => OpRecord): OpRecord | null {
    const r = this.ops.get(id);
    if (!r) return null;
    const next = patch(r);
    this.setOp(next);
    this.opsChanged();
    return next;
  }

  /** The steps of a "等前置…" record, one after the other, each behind a full read and the permit. */
  private async runBlocked(id: string, item: Item, c: { client: GitHubClient; session: number }): Promise<void> {
    const session = this.session;
    if (!(await this.storeOps())) {
      this.blockedPatch(id, (r) => ({ ...r, steps: r.steps.map((s, j) => (j === 0 ? { ...s, reason: t('没能存到本机，没有发送') } : s)) }));
      return;
    }
    const names = this.blockedNames(item.repo);
    const bl = this.bl(item.repo);
    let lastRead: BlockedRead | null = null;
    for (let i = 0; ; i++) {
      const r = this.ops.get(id);
      if (!r || session !== this.session || c.session !== this.session || i >= r.steps.length) break;
      const s = r.steps[i];
      if (s.state !== 'unsent') continue;
      const b = r.blocked!;
      // the read right before this step, and the permit
      let read: BlockedRead;
      try {
        read = await readBlocked(c.client, r.repo, r.number, b.labels.blocked);
      } catch (e) {
        await this.blockedStop(id, c, t('没能完整读到这一条现在的状态（{why}）', { why: (e as Error)?.message ?? String(e) }), null);
        break;
      }
      lastRead = read;
      if (session !== this.session) return;
      const now = factsOf(read, names, bl);
      const diff = factsDiffer(this.blockedExpected(r), now, b.basis.round.id as number | null);
      if (diff) {
        await this.blockedStop(id, c, diff, read);
        break;
      }
      if (s.blocked === 'check') {
        // the registration just posted is the newest of this wait, and nothing else new (the permit above)
        const last = read.marks[read.marks.length - 1];
        if (!last || last.id !== b.commentId) {
          await this.blockedStop(id, c, t('本轮最新的登记不是刚发的这一条'), read);
          break;
        }
        this.blockedPatch(id, (x) => ({ ...x, steps: x.steps.map((y, j) => (j === i ? { ...y, state: 'ok' as const, reason: t('本轮最新登记就是这一条'), answeredAt: this.stamp() } : y)) }));
        await this.storeOps();
        continue;
      }
      let pick: BlockedPick | undefined;
      if (s.blocked === 'relation') {
        pick = b.picks.find((p) => itemKey(p.repo, p.number) === s.target);
        let cand: Candidate | null = null;
        try {
          cand = pick ? await readCandidate(c.client, pick.repo, pick.number) : null;
        } catch {
          cand = null;
        }
        if (!pick || !cand || cand.state !== 'open') {
          await this.blockedStop(id, c, cand ? t('前置 {item} 已经关闭或合并', { item: s.target ?? '' }) : t('前置 {item} 读不到', { item: s.target ?? '' }), read);
          break;
        }
      }
      this.blockedPatch(id, (x) => ({ ...x, steps: x.steps.map((y, j) => (j === i ? { ...y, state: 'pending' as const, reason: null, sentAt: this.stamp() } : y)) }));
      if (!(await this.storeOps())) {
        this.blockedPatch(id, (x) => ({ ...x, steps: x.steps.map((y, j) => (j === i ? { ...y, state: 'unsent' as const, reason: t('没能存到本机，没有发送'), sentAt: null } : y)) }));
        break;
      }
      let state: 'ok' | 'refused' | 'unknown';
      let reason: string | null = null;
      let commentId: number | null = null;
      try {
        if (s.name === 'addLabel') await addLabel(c.client, r.repo, r.number, s.label ?? '');
        else if (s.name === 'removeLabel') await removeLabel(c.client, r.repo, r.number, s.label ?? '');
        else if (s.name === 'relation') await addBlockedBy(c.client, r.repo, r.number, pick!.id);
        else if (s.name === 'comment') commentId = await postComment(c.client, r.repo, r.number, markComment(b.markRefs, r.repo, b.resume ?? names.agent, b.opId, b.notBefore ?? null));
        state = 'ok';
      } catch (e) {
        if (s.name === 'removeLabel' && e instanceof GitHubError && e.status === 404) {
          state = 'ok';
          reason = t('这个标签本来就不在');
        } else if (refusedForSure(e)) {
          state = 'refused';
          reason = explainError(e, s.name === 'comment' ? 'comment' : 'addLabel');
        } else {
          state = 'unknown';
          reason = (e as Error)?.message ?? String(e);
        }
        if (!(e instanceof ActionRefused)) this.noteAuthFailure(e);
      }
      if (session !== this.session) return;
      if (state === 'ok' && s.name === 'comment' && commentId === null) {
        // GitHub said yes without the comment's id: find it by this operation's hidden id
        commentId = await this.blockedFindComment(c.client, r.repo, r.number, b.opId);
      }
      if (state === 'unknown') {
        // one read for evidence (never a second send)
        const proven = await this.blockedEvidence(c.client, r, s, b.opId);
        if (proven) {
          state = 'ok';
          reason = proven.reason;
          if (proven.commentId !== undefined) commentId = proven.commentId;
        }
      }
      this.blockedPatch(id, (x) => ({
        ...x,
        ...(commentId !== null ? { blocked: { ...x.blocked!, commentId } } : {}),
        steps: x.steps.map((y, j) => (j === i ? { ...y, state, reason, answeredAt: this.stamp() } : y)),
      }));
      await this.storeOps();
      if (state !== 'ok') {
        const after = this.ops.get(id);
        if (after) this.blockedPatch(id, (x) => ({ ...x, blocked: { ...x.blocked!, stop: { text: state === 'refused' ? t('GitHub 拒绝了这一步') : t('这一步的结果不明'), paused: this.blockedPaused(x, lastRead) } } }));
        break;
      }
      if (s.name === 'comment' && commentId === null) {
        await this.blockedStop(id, c, t('登记评论发出后找不到它'), null);
        break;
      }
    }
    if (session !== this.session) return;
    await this.storeOps();
    await this.opReread(id, item, c);
  }

  /** whether the last full read showed the item paused (open, "等人处理" on) — only when a registration is involved */
  private blockedPaused(r: OpRecord, read: BlockedRead | null): 'yes' | 'unconfirmed' | 'none' {
    const commentStep = r.steps.find((s) => s.blocked === 'comment');
    const wrote = r.steps.some((s) => s.state === 'ok' || s.state === 'unknown');
    if (!commentStep || !wrote) return 'none';
    if (!read) return 'unconfirmed';
    const h = r.blocked!.labels.human.toLowerCase();
    return read.state === 'open' && read.labels.some((l) => l.toLowerCase() === h) ? 'yes' : 'unconfirmed';
  }

  /**
   * Stop before a step: record why, and (plan v4, step 9) put the "等人处理" label back only when the one
   * change seen is other people's registrations / relations — behind `repauseAllowed` on the read just made.
   */
  private async blockedStop(id: string, c: { client: GitHubClient; session: number }, text: string, read: BlockedRead | null): Promise<void> {
    const r = this.ops.get(id);
    if (!r) return;
    const b = r.blocked!;
    let paused = this.blockedPaused(r, read);
    let why = text;
    const wroteMark = r.steps.some((s) => s.blocked === 'comment' && (s.state === 'ok' || s.state === 'unknown'));
    if (read && wroteMark && paused === 'unconfirmed') {
      const now = factsOf(read, this.blockedNames(r.repo), this.bl(r.repo));
      const may = repauseAllowed(this.blockedExpected(r), now, b.basis.round.id as number | null, b.labels.human);
      if (may.ok) {
        const repause: OpStep = { name: 'addLabel', label: b.labels.human, role: 'human', blocked: 'repause', state: 'pending', reason: null, sentAt: this.stamp(), answeredAt: null };
        this.blockedPatch(id, (x) => ({ ...x, steps: [...x.steps, repause] }));
        await this.storeOps();
        let state: 'ok' | 'refused' | 'unknown' = 'ok';
        let reason: string | null = t('交错登记后补挂');
        try {
          await addLabel(c.client, r.repo, r.number, b.labels.human);
        } catch (e) {
          state = refusedForSure(e) ? 'refused' : 'unknown';
          reason = (e as Error)?.message ?? String(e);
        }
        const n = this.ops.get(id);
        if (n) {
          const steps = n.steps.map((s, j) => (j === n.steps.length - 1 ? { ...s, state, reason, answeredAt: this.stamp() } : s));
          this.setOp({ ...n, steps });
        }
        paused = 'unconfirmed';
        if (state === 'ok') {
          try {
            const back = await readBlocked(c.client, r.repo, r.number, b.labels.blocked);
            const h = b.labels.human.toLowerCase();
            if (back.state === 'open' && back.labels.some((l) => l.toLowerCase() === h)) paused = 'yes';
          } catch {
            // not read back: not confirmed
          }
        }
        why =
          state === 'ok'
            ? t('{text}（另一份登记和本次交错：已补挂「{label}」）', { text, label: b.labels.human })
            : t('{text}（另一份登记和本次交错：补挂「{label}」没有成功：{why}）', { text, label: b.labels.human, why: reason ?? '' });
      } else why = t('{text}（没有补挂「{label}」：{why}）', { text, label: b.labels.human, why: may.why });
    }
    this.blockedPatch(id, (x) => ({ ...x, blocked: { ...x.blocked!, stop: { text: why, paused } } }));
    await this.storeOps();
  }

  private async blockedFindComment(client: GitHubClient, repo: string, number: number, opId: string): Promise<number | null> {
    try {
      const list = await readComments(client, repo, number);
      return list.find((x) => isOpComment(x.body, opId))?.id ?? null;
    } catch {
      return null;
    }
  }

  /** one read after a lost answer: did the step happen? (labels, the native list, the comment by its hidden id) */
  private async blockedEvidence(client: GitHubClient, r: OpRecord, s: OpStep, opId: string): Promise<{ reason: string; commentId?: number } | null> {
    try {
      if (s.name === 'comment') {
        const cid = await this.blockedFindComment(client, r.repo, r.number, opId);
        return cid !== null ? { reason: t('重读时找到了这条登记评论'), commentId: cid } : null;
      }
      const read = await readBlocked(client, r.repo, r.number, r.blocked!.labels.blocked);
      const has = (l: string) => read.labels.some((x) => x.toLowerCase() === l.toLowerCase());
      if (s.name === 'addLabel' && has(s.label ?? '')) return { reason: t('重读时这个标签已在') };
      if (s.name === 'removeLabel' && !has(s.label ?? '')) return { reason: t('重读时这个标签已不在') };
      if (s.name === 'relation' && read.native.some((x) => refKey(x) === s.target)) return { reason: t('重读时这条「Blocked by」已在') };
    } catch {
      // not read: stays unknown
    }
    return null;
  }

  /** Why nothing conflicting may be sent for this item now; null = it may. */
  private opBlocked(key: string): string | null {
    const lock = opLockOf([...this.ops.values()], key);
    if (lock) return t('上一次操作还没结清，没有发送：{why}', { why: opText(lock) });
    // GitHub#359: a record that is going on by itself right now (reading before its next step) is not finished
    // or started over from elsewhere in between
    if ([...this.ops.values()].some((r) => r.key === key && this.opJobs.has(r.id) && opNextAuto(r) >= 0)) return t('上一次操作还在自动处理剩下的步骤，没有发送');
    if (this.opPreparing.has(key)) return t('正在准备补做上一次操作剩下的步骤，没有发送');
    return null;
  }

  private launchOp(id: string, item: Item, client?: { client: GitHubClient; session: number }): void {
    const session = this.session;
    const job = this.runOp(id, item, client)
      .catch(() => undefined)
      .then(() => {
        // whatever happened, it no longer runs: the record says what came of it
        const r = this.ops.get(id);
        if (!r || !r.running || session !== this.session) return;
        this.setOp({ ...r, running: false });
        this.opsChanged();
        void this.storeOps();
      });
    this.opJobs.set(id, job);
    void job.then(() => {
      if (this.opJobs.get(id) === job) this.opJobs.delete(id);
    });
  }

  /** The requests of a record, one after the other; then the re-reads, then (if an answer never came) the evidence. */
  private async runOp(id: string, item: Item, given?: { client: GitHubClient; session: number }): Promise<void> {
    const session = this.session;
    const fail = (reason: string) => {
      const r = this.ops.get(id);
      if (!r || session !== this.session) return;
      // nothing went out: the first step that was going to carries why
      const i = r.steps.findIndex((s) => s.state === 'unsent');
      if (i < 0) return;
      this.setOp({ ...r, steps: r.steps.map((s, j) => (j === i ? { ...s, reason } : s)) });
      this.opsChanged();
      void this.storeOps();
    };
    // stored before anything goes out: not stored = not sent
    if (!(await this.storeOps())) return fail(t('没能存到本机，没有发送'));
    const c = given ?? (await this.clientForCall(true));
    if ('error' in c) return fail(c.error);
    if (c.session !== session || session !== this.session) return;
    // what the item already has (code review round 1): evidence for a step whose answer never comes must be newer
    const first = this.ops.get(id);
    if (first && first.before === undefined && first.steps.some(needsRecords)) {
      let before: OpRecord['before'] = null;
      try {
        // GitHub#359: the labels too — the label records made later must add up to the labels read then
        const rec = await readItemSnapshot(c.client, item.repo, item.number, null);
        before = { comments: rec.comments.map((x) => x.id), events: rec.labelEvents.map((x) => x.id), labels: rec.labels, state: rec.state };
      } catch {
        // sent anyway; a step of it whose answer never comes can then only be checked by a person
      }
      if (session !== this.session) return;
      const now = this.ops.get(id);
      if (!now) return;
      this.setOp({ ...now, before });
    }
    const sent = await this.sendSteps(id, item, c, {});
    if (!sent || session !== this.session) return;
    // GitHub#357: an answer that never came is looked into right away (the re-read, then the evidence):
    // the notice reads as checking from here, not as a problem nobody is working on. GitHub#359: to the
    // end of the app's own checks (the one made at once and the few after it) — settleOp ends it.
    const lost = this.ops.get(id);
    if (lost && opPhase(lost) === 'unknown') {
      this.setOp({ ...lost, checking: true, checkProblem: null });
      this.opsChanged();
    }
    try {
      await this.opReread(id, item, c);
      await this.settleOp(id, item, c, { first: true });
    } finally {
      const left = session === this.session ? this.ops.get(id) : undefined;
      if (left?.checking) {
        this.setOp({ ...left, checking: false });
        this.opsChanged();
      }
    }
  }

  /**
   * GitHub#359: resolved when a record's own run has nothing more to do right away — its requests, re-reads
   * and the check made at once are through and only the later checks (seconds apart) are left. `act` waits
   * for this, not for those.
   */
  private opFirst = new Map<string, () => void>();

  /**
   * The requests of a record, one after the other, stopping at the first that is not done. GitHub#359:
   * `gated` — these sends were not asked for by a click at this moment (the steps left after an unknown
   * one was proven; a step a person sends again, `resend`): each goes out only after opPermit allowed it
   * on a read made right before it. Returns whether a request went out.
   */
  private async sendSteps(id: string, item: Item, c: { client: GitHubClient; session: number }, opts: { gated?: boolean; resend?: number; decided?: OpSnapshot | null }): Promise<boolean> {
    const session = this.session;
    let sent = false;
    let decided = opts.decided;
    const start = this.ops.get(id);
    if (start && !start.running) {
      this.setOp({ ...start, running: true });
      this.opsChanged();
    }
    for (let i = 0; ; i++) {
      let r = this.ops.get(id);
      if (!r || session !== this.session || i >= r.steps.length) break;
      const again = opts.resend === i && r.steps[i].state === 'unknown';
      if (r.steps[i].state !== 'unsent' && !again) continue;
      if (i > 0 && r.steps[i - 1].state !== 'ok') break;
      // GitHub#451: the first label after a hand-over's comment is judged on a fresh read like a send nobody
      // clicked — the item may have been closed, or its labels changed, while the comment was on its way
      // (code review round 2: every label after it, not only the first — a maintainer may stop it while any of them is on its way)
      const follow = !opts.gated && !again && i > 0 && r.steps.slice(0, i).some((x) => x.name === 'comment') && (r.kind === 'autopilot' || r.kind === 'handBack');
      const rightAfter = follow && r.steps[i - 1].name === 'comment';
      if (opts.gated || follow) {
        const mode = again ? ('resend' as const) : follow ? ('follow' as const) : ('auto' as const);
        // judged twice: on the read the decision was made on (when there is one), and on one made right now
        const snaps: (OpSnapshot | null)[] = decided !== undefined ? [decided] : [];
        decided = undefined;
        snaps.push(await this.readOpSnapshot(c.client, r));
        if (session !== this.session) return sent;
        const now = this.ops.get(id);
        if (!now) return sent;
        r = now;
        const verdicts = snaps.map((snap) => opPermit(now, i, snap, { mode, now: this.stamp(), autoMs: this.deps.opAutoMs ?? OP_AUTO_MS }));
        const no = verdicts.find((v) => !v.ok);
        if (no && !no.ok) {
          const last = verdicts[verdicts.length - 1];
          if (!last.ok && last.why === 'satisfied' && verdicts.every((v) => v.ok || v.why === 'satisfied')) {
            // the wanted state is already there: done without a send
            this.setOp({ ...now, steps: now.steps.map((x, j) => (j === i ? { ...x, state: 'ok' as const, reason: last.text, answeredAt: this.stamp() } : x)) });
            this.opsChanged();
            await this.storeOps();
            continue;
          }
          // could not be read: nothing is sent now, the next check / round judges again. Anything else ends "by
          // itself" for the steps left; a step a person wanted sent again just stays "not sure" (its verdict says why)
          const halt =
            follow
              ? {
                  halt: {
                    text:
                      no.why === 'unread'
                        ? rightAfter
                          ? t('评论发出后没能完整读到这一条现在的状态，没敢接着改标签')
                          : t('改标签途中没能完整读到这一条现在的状态，没敢接着改')
                        : rightAfter
                          ? t('评论发出期间{what}', { what: no.text.startsWith(t('这期间')) ? no.text.slice(t('这期间').length) : no.text })
                          : no.text,
                    redo: no.redo === true,
                  },
                  auto: false,
                }
              : no.why === 'unread'
                ? again
                  ? { checkProblem: no.text }
                  : {}
                : again
                  ? {}
                  : { halt: { text: no.text, redo: no.redo === true }, auto: false };
          this.setOp(opCheckSteps({ ...now, ...halt }, snaps[snaps.length - 1]));
          this.opsChanged();
          await this.storeOps();
          break;
        }
      }
      this.setOp(
        (r = {
          ...r,
          ...(again ? { halt: null, auto: true, autoSince: this.stamp() } : {}),
          steps: r.steps.map((s, j) => (j === i ? { ...(({ check: _c, ...rest }) => rest)(s), state: 'pending' as const, reason: null, sentAt: this.stamp(), ...(again ? { resent: (s.resent ?? 0) + 1 } : {}) } : s)),
        }),
      );
      this.opsChanged();
      if (!(await this.storeOps())) {
        const now = this.ops.get(id);
        if (now && session === this.session) {
          // not stored = not sent: a step sent again goes back to "not sure" (its first request stands)
          this.setOp({ ...now, steps: now.steps.map((s, j) => (j === i ? (again ? { ...s, state: 'unknown' as const, reason: t('没能存到本机，没有重发') } : { ...s, state: 'unsent' as const, reason: t('没能存到本机，没有发送'), sentAt: null }) : s)) });
          this.opsChanged();
        }
        break;
      }
      sent = true;
      let state: 'ok' | 'refused' | 'unknown';
      let reason: string | null = null;
      try {
        await this.sendStep(c.client, item, r, i);
        state = 'ok';
      } catch (e) {
        if (r.steps[i].name === 'removeLabel' && e instanceof GitHubError && e.status === 404) {
          // the label is not on it (any more): that is the state wanted
          state = 'ok';
          reason = t('这个标签本来就不在');
        } else if (refusedForSure(e)) {
          state = 'refused';
          reason = explainError(e, this.stepKind(r, i));
        } else {
          state = 'unknown';
          reason = unknownReason(e);
        }
        if (!(e instanceof ActionRefused)) this.noteAuthFailure(e);
      }
      if (session !== this.session) return sent;
      const now = this.ops.get(id);
      if (!now) return sent;
      // GitHub#359: the sending stops at a label step whose answer never came — once that step is proven
      // (by a check, or by any read) what is left may go out by itself, in this run of the app
      const goOn = state === 'unknown' && (now.kind === 'autopilot' || now.kind === 'handBack') && !now.auto ? { auto: true, autoSince: now.autoSince ?? now.startedAt } : {};
      this.setOp({ ...now, ...goOn, steps: now.steps.map((s, j) => (j === i ? { ...s, state, reason, answeredAt: this.stamp() } : s)) });
      this.opsChanged();
      await this.storeOps();
      if (state !== 'ok') break;
    }
    // every request has its result: from here the steps lock by themselves (unknown / waiting for the re-read)
    const done = this.ops.get(id);
    if (done?.running && session === this.session) {
      this.setOp({ ...done, running: false });
      this.opsChanged();
    }
    return sent;
  }

  /** GitHub#359: the item as one snapshot (state, labels, label records back to what the record saw before it started); null = not read. */
  private async readOpSnapshot(client: GitHubClient, r: OpRecord): Promise<OpSnapshot | null> {
    try {
      const snap = await readItemSnapshot(client, r.repo, r.number, r.before?.events ?? null);
      return { complete: snap.complete, labelsComplete: snap.labelsComplete, state: snap.state, labels: snap.labels, events: snap.labelEvents };
    } catch {
      return null;
    }
  }

  /**
   * GitHub#359: what a record does by itself after its requests: while a step's answer never came it is
   * checked (at once when `first`, then after each of the waits — reads only); once nothing is unknown the
   * steps not sent yet go out (sendSteps, gated), and if one of those is not answered either the checks
   * start again. Ends when nothing is left to do by itself: a person takes over from the notice.
   */
  private async settleOp(
    id: string,
    item: Item,
    c: { client: GitHubClient; session: number },
    opts: {
      /** check at once (the record's own run, a sync round's check) before any wait */
      first: boolean;
      /** the waits before the later checks; default: the app's own burst */
      waits?: readonly number[];
      /** the snapshot of a check the caller made just now */
      checked?: OpSnapshot | null;
      /** a sync round's check: a background loop — the notice does not read as checking for it (GitHub#357) */
      background?: boolean;
    },
  ): Promise<void> {
    const { first, checked } = opts;
    const waits = opts.waits ?? this.deps.opCheckDelaysMs ?? OP_CHECK_DELAYS_MS;
    const show = !opts.background;
    const session = c.session;
    const mine = () => session === this.session && this.ops.get(id) !== undefined;
    for (let pass = 0; pass < 8; pass++) {
      // the snapshot of the check that proved the step in this pass (never an older one: it would judge a state long gone)
      let decided: OpSnapshot | null | undefined = pass === 0 ? checked : undefined;
      const r = this.ops.get(id);
      if (!r || !mine()) return;
      if (opPhase(r) === 'unknown') {
        const delays = [...(first || pass > 0 ? [0] : []), ...waits];
        if (!delays.length) return;
        if (show && !r.checking) {
          this.setOp({ ...r, checking: true, checkProblem: null });
          this.opsChanged();
        }
        try {
          for (const ms of delays) {
            if (ms > 0) this.opFirst.get(id)?.();
            if (ms > 0 && !(await this.opWait(ms))) return;
            const cur = this.ops.get(id);
            if (!cur || !mine()) return;
            if (opPhase(cur) !== 'unknown') break;
            const cc = ms > 0 ? await this.clientForCall(false) : c;
            if ('error' in cc) {
              this.patchOp(id, { checkProblem: cc.error });
              continue;
            }
            if (cc.session !== session) return;
            decided = await this.recheckWith(id, cc, true, false);
            if (!mine()) return;
          }
        } finally {
          const end = this.ops.get(id);
          if (end?.checking && session === this.session) {
            this.setOp({ ...end, checking: false });
            this.opsChanged();
            void this.storeOps();
          }
        }
      }
      const now = this.ops.get(id);
      if (!now || !mine() || opNextAuto(now) < 0) return;
      const cw = await this.clientForCall(true);
      if ('error' in cw || cw.session !== session) return;
      // the first of the two judgements: the read of the check that proved the step, or (proven by another read) one made now
      if (decided === undefined) decided = await this.readOpSnapshot(cw.client, now);
      if (!mine()) return;
      const sent = await this.sendSteps(id, item, cw, { gated: true, decided });
      if (!sent || !mine()) return;
      await this.opReread(id, item, cw);
    }
  }

  /** a wait between two automatic checks; false = the session ended meanwhile (do not go on) */
  private opWait(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        this.opWaits.delete(t);
        resolve(true);
      }, ms);
      this.opWaits.set(t, resolve);
    });
  }

  private endOpWaits(): void {
    for (const [t, resolve] of this.opWaits) {
      clearTimeout(t);
      resolve(false);
    }
    this.opWaits.clear();
  }

  /**
   * GitHub#359: after a sync round that reached GitHub, every record with a step still unknown is checked
   * once more (reads only), and a record whose unknown step a read proved meanwhile goes on with the steps
   * it has left — both only when nothing of that record runs already.
   */
  private catchUpChecks(session: number): void {
    for (const r of [...this.ops.values()]) {
      if (session !== this.session || !this.signedIn) return;
      if (r.running || r.checking || this.opJobs.has(r.id) || this.opPreparing.has(r.key)) continue;
      // GitHub#434: a "等前置…" record is never checked or continued in the background (each write needs its whole permit; a person reopens the dialog)
      if (r.kind === 'blocked') continue;
      const unknown = opPhase(r) === 'unknown';
      if (!unknown && opNextAuto(r) < 0) continue;
      const item = this.findItem(r.key);
      if (!item) continue;
      this.launchJob(r.id, this.settleOp(r.id, item, { client: this.client(session), session }, { first: unknown, waits: [], background: true }));
    }
  }

  /** A job of a record that is not its first run: kept in opJobs so nothing else of it starts meanwhile. */
  private launchJob(id: string, run: Promise<void>): void {
    const job = run.catch(() => undefined).then(() => {
      const r = this.ops.get(id);
      if (r?.running) {
        this.setOp({ ...r, running: false });
        this.opsChanged();
      }
      void this.storeOps();
    });
    this.opJobs.set(id, job);
    void job.then(() => {
      if (this.opJobs.get(id) === job) this.opJobs.delete(id);
    });
  }

  /**
   * Check a record with a step whose answer never came now (reads only), as every sync round does
   * (GitHub#359: the window no longer has a button for it); a step this proves lets the record go on.
   */
  async opRecheck(id: string): Promise<WriteResult> {
    const r = this.ops.get(id);
    if (!r || opPhase(r) !== 'unknown') return { ok: false, error: t('这次操作没有需要查证的步骤'), warning: null };
    if (r.checking || this.opJobs.has(id)) return { ok: false, error: t('正在查证，稍等'), warning: null };
    const c = await this.clientForCall(false);
    if ('error' in c) {
      this.patchOp(id, { checkProblem: c.error });
      return { ok: false, error: c.error, warning: null };
    }
    const item = this.findItem(r.key);
    const run = this.recheckWith(id, c).then((snap) => (item ? this.settleOp(id, item, c, { first: false, waits: [], checked: snap }) : undefined));
    this.launchJob(id, run);
    await this.opJobs.get(id);
    const after = this.ops.get(id);
    return after && opPhase(after) === 'unknown' ? { ok: false, error: after.checkProblem ?? t('还是查不到这一步的结果'), warning: null } : { ok: true, error: null, warning: null };
  }

  /**
   * GitHub#359, "仍要重发…": a person, told what it can cause, sends a label step again whose answer never
   * came and that a full read did not find. Checked once more first (a step proven by that check is not
   * sent: the record just goes on); the send itself is judged again on a read made right before it.
   */
  async opResend(id: string): Promise<WriteResult> {
    const refuse = (error: string): WriteResult => ({ ok: false, error, warning: null });
    const r = this.ops.get(id);
    if (!r) return refuse(t('这次操作已经不在了'));
    const i = opResendStep(r);
    if (i < 0 || this.opJobs.has(id)) return refuse(t('这一步现在不能重发'));
    if (!writesEnabled(this.state.sync)) return refuse(t('离线时不能修改：GitHub 上什么都没改'));
    if (this.opPreparing.has(r.key)) return refuse(t('这一条正在准备别的操作，没有发送'));
    const item = this.findItem(r.key);
    if (!item) return refuse(t('看板上找不到这一条，请刷新后再试'));
    this.opPreparing.add(r.key);
    try {
      const c = await this.clientForCall(true);
      if ('error' in c) return refuse(c.error);
      const decided = await this.recheckWith(id, c);
      if (c.session !== this.session) return refuse(t('账号已切换'));
      const now = this.ops.get(id);
      if (!now) return refuse(t('这次操作已经不在了'));
      if (now.steps[i].state !== 'unknown') {
        // the check found it done after all: nothing is sent again; the person is here, so what is left goes on
        this.setOp({ ...now, auto: now.kind === 'autopilot' || now.kind === 'handBack', autoSince: this.stamp(), halt: null });
        this.opsChanged();
        this.launchJob(id, this.settleOp(id, item, c, { first: false, waits: [], checked: decided }));
        return { ok: true, error: null, warning: t('核对时发现上一次请求已经生效，没有重发') };
      }
      if (opResendStep(now) !== i) return refuse(t('没有重发：{why}', { why: opText(now) }));
      const permit = opPermit(now, i, decided ?? null, { mode: 'resend', now: this.stamp() });
      if (!permit.ok) return refuse(t('没有重发：{why}', { why: permit.text }));
      this.launchJob(
        id,
        (async () => {
          const sent = await this.sendSteps(id, item, c, { gated: true, resend: i, decided: decided ?? null });
          if (!sent || c.session !== this.session) return;
          await this.opReread(id, item, c);
          await this.settleOp(id, item, c, { first: true });
        })(),
      );
      return { ok: true, error: null, warning: null };
    } finally {
      this.opPreparing.delete(r.key);
    }
  }

  private stepKind(r: OpRecord, i: number): WriteAction['kind'] {
    const n = r.steps[i].name;
    if (n === 'merge') return 'merge';
    if (n === 'close') return r.kind === 'closePr' ? 'closePr' : 'closeIssue';
    if (n === 'reopen') return 'reopenIssue';
    if (n === 'comment') return 'comment';
    return n === 'addLabel' ? 'addLabel' : 'removeLabel';
  }

  private async sendStep(client: GitHubClient, item: Item, r: OpRecord, i: number): Promise<void> {
    const s = r.steps[i];
    switch (s.name) {
      case 'close':
        return closeStep(client, item, r.draft.reason);
      case 'reopen':
        return reopenStep(client, item);
      case 'comment':
        return commentStep(client, item, r.draft.comment ?? '');
      case 'merge':
        return mergeStep(client, item, r.draft.method ?? 'merge', r.draft.headOid ?? '');
      case 'addLabel':
        return addLabel(client, item.repo, item.number, s.label ?? '');
      case 'removeLabel':
        return removeLabel(client, item.repo, item.number, s.label ?? '');
    }
  }

  /**
   * The item, and what a merge / close of a PR also changed, read again; their landing feeds the records.
   * GitHub#279: `quiet` (the catch-up after a sync round) asks for no sync round at all — not when a
   * read fails, not when one lands while a round runs, not a follow-up one.
   */
  private async opReread(id: string, item: Item, c: { client: GitHubClient; session: number }, quiet = false): Promise<void> {
    const r = this.ops.get(id);
    if (!r) return;
    const touched: [string, number][] = [[r.repo, r.number]];
    const problems: string[] = [];
    const closedPr = (r.kind === 'merge' || r.kind === 'closePr') && r.steps[0].state !== 'refused' && r.steps[0].state !== 'unsent';
    if (closedPr) {
      try {
        const rel = await relatedIssues(c.client, item, this.cachedItems());
        touched.push(...rel.items);
        if (rel.problem) problems.push(rel.problem);
      } catch (e) {
        // the follow-up round reads them
        problems.push(t('没读到这个 PR 关联的 issue（{why}），下一轮同步会更新', { why: (e as Error)?.message ?? String(e) }));
      }
    }
    for (const [repo, number] of touched) {
      if (c.session !== this.session) return;
      const read = await this.refreshOne(c.client, c.session, repo, number, { quiet });
      if (read.problem) problems.push(read.problem);
    }
    if (c.session !== this.session) return;
    if (!quiet) this.scheduleFollowUp(c.session);
    const now = this.ops.get(id);
    if (now && (problems.length || now.readProblem)) this.patchOp(id, { readProblem: problems.length ? joinSemi(problems) : null });
  }

  /**
   * GitHub#279: after a sync round that reached GitHub, every record whose re-read did not work in full
   * ("修改已生效，但重读这一条失败…，下一轮同步会更新") is re-read once more with the same re-read, quietly
   * (no further round is asked for, so an unreachable item never loops). Only a re-read that works clears
   * the problem; one that fails puts its own reason there. A round that found nothing changed does not
   * prove the item was read, so it is never taken for that. Skipped: a record put away, one whose own
   * requests / re-reads still run, one already being caught up.
   */
  private async catchUpReads(session: number, via: Backend = this.backend): Promise<void> {
    const due = [...this.ops.values()].filter((r) => r.readProblem && !r.dismissed && !r.running && !this.opJobs.has(r.id) && !this.catchingUp.has(r.id) && opPhase(r) !== 'waiting');
    for (const r of due) {
      if (session !== this.session || !this.signedIn) return;
      this.catchingUp.add(r.id);
      try {
        // the merged / closed PR itself is what its linked issues are asked for (the cache may no longer carry it)
        const item = this.cachedItems().find((i) => i.key === r.key) ?? ({ key: r.key, repo: r.repo, number: r.number, kind: 'pr' } as Item);
        await this.opReread(r.id, item, { client: this.client(session, undefined, undefined, via), session }, true);
      } catch {
        // a re-read never throws on GitHub's account; anything else: the next round tries again
      } finally {
        this.catchingUp.delete(r.id);
      }
    }
  }

  /**
   * A read of this item landed (issued at `since`): every record of it reads the item from
   * the board data — the newest read issued at `since` or later that landed (the same rule
   * as the field changes' evidence). `own`: the read's own copy, when no source carries the item.
   */
  private feedOps(key: string, since: number, own: Item | null = null): void {
    let changed = false;
    for (const r of [...this.ops.values()]) {
      if (r.key !== key) continue;
      const seen = this.itemEvidence(key, since, own);
      if (!seen) continue;
      const next = opApplyRead(r, { issuedAt: since, ...seen });
      if (next !== r) {
        this.setOp(next);
        changed = true;
      }
    }
    if (changed) {
      this.opsChanged();
      void this.storeOps();
      this.goOnAfterRead(key);
    }
  }

  /** GitHub#359: a read proved an unknown step outside the record's own job: the steps it has left go on (gated). */
  private goOnAfterRead(key: string): void {
    for (const r of [...this.ops.values()]) {
      if (r.key !== key || opNextAuto(r) < 0 || this.opJobs.has(r.id) || this.opPreparing.has(r.key)) continue;
      const item = this.findItem(r.key);
      if (!item || !this.signedIn) continue;
      this.launchJob(r.id, this.settleOp(r.id, item, { client: this.client(this.session), session: this.session }, { first: false, waits: [], background: true }));
    }
  }

  /** The item's state and labels from landed reads issued at `since` or later (the newest wins); null = none that new. */
  private itemEvidence(key: string, since: number, own: Item | null): { state: 'open' | 'closed' | 'merged'; labels: string[] } | null {
    let best: { item: Item; at: number } | null = null;
    for (const snap of this.snapshots.values()) {
      if (!this.state.sources.some((s) => s.key === snap.sourceKey)) continue;
      const at = this.readAt(snap.sourceKey, key);
      if (at < since) continue; // only reads issued at `since` or later that landed
      const it = snap.items.find((i) => i.key === key);
      if (it && (!best || at > best.at)) best = { item: it, at };
    }
    const it = best?.item ?? own;
    return it ? { state: it.state, labels: it.labels.map((l) => l.name) } : null;
  }

  /**
   * One check of a record with a step whose answer never came (reads only): the item again (an unknown
   * close / merge read back closed / merged, a label read back on / off), then one snapshot — the comments
   * and label records as positive evidence, and (GitHub#359) for every label step still unknown what this
   * read found: not read / read in full and not there / touched by somebody. Never "it did not happen".
   * GitHub#357: the one place an evidence read runs — with `show` the notice reads as checking from here to
   * its end (unless a burst of checks already says so and ends it itself); the check of a sync round is a
   * background loop and does not (`show: false`).
   */
  private async recheckWith(id: string, c: { client: GitHubClient; session: number }, quiet = false, show = true): Promise<OpSnapshot | null | undefined> {
    const start = this.ops.get(id);
    if (!start) return undefined;
    const own = show && !start.checking;
    if (own) {
      this.setOp({ ...start, checking: true, checkProblem: null });
      this.opsChanged();
    }
    try {
      return await this.recheckRead(id, c, quiet);
    } finally {
      // every way out (the account changed: its records are gone with it)
      const left = c.session === this.session ? this.ops.get(id) : undefined;
      if (own && left?.checking) {
        this.setOp({ ...left, checking: false });
        this.opsChanged();
      }
    }
  }

  private async recheckRead(id: string, c: { client: GitHubClient; session: number }, quiet: boolean): Promise<OpSnapshot | null | undefined> {
    const start = this.ops.get(id);
    if (!start) return undefined;
    /** the snapshot this check read (null = it could not be read); undefined = this check needed none */
    let seen: OpSnapshot | null | undefined;
    const problems: string[] = [];
    const read = await this.refreshOne(c.client, c.session, start.repo, start.number, { quiet });
    if (read.kind === 'failed' && read.problem) problems.push(t('重读这一条失败（{why}）', { why: read.problem }));
    if (c.session !== this.session) return undefined;
    const login = this.state.viewer;
    const mid = this.ops.get(id);
    if (!mid) return undefined;
    if (mid.replyState === 'unknown' || mid.steps.some((s) => s.state === 'unknown' && needsRecords(s))) {
      let snap: Awaited<ReturnType<typeof readItemSnapshot>> | null = null;
      try {
        snap = await readItemSnapshot(c.client, mid.repo, mid.number, mid.before?.events ?? null);
      } catch (e) {
        problems.push(t('读评论和标签记录失败（{why}）', { why: (e as Error)?.message ?? String(e) }));
      }
      if (c.session !== this.session) return undefined;
      const view: OpSnapshot | null = snap ? { complete: snap.complete, labelsComplete: snap.labelsComplete, state: snap.state, labels: snap.labels, events: snap.labelEvents } : null;
      let now = this.ops.get(id);
      if (now) {
        if (snap) {
          if (!login) problems.push(t('不知道当前账号是谁，查不了评论和标签记录'));
          else {
            // PR #510 review rounds 1–3: the same rule as a reply's proof — a comment another send owns proves nothing,
            // and a text another request may still land with (on its way / not sure / unlocked with a mark) is not proven
            const owned = new Set([...this.sends.values()].map((x) => x.commentId).filter((x): x is string => !!x));
            const blind = new Set<string>();
            for (const body of [now.draft.comment, now.reply?.body]) {
              if (!body) continue;
              const unclear = sameTextUnclear(now.key, body, now.id, [...this.sends.values()], [...this.ops.values()], this.liveMarks());
              if (unclear) {
                blind.add(body);
                problems.push(unclear);
              }
            }
            const out = opProveFromRecords(now, { ...snap, comments: snap.comments.filter((x) => !owned.has(x.id) && !blind.has(x.body)) }, login);
            now = out.record;
            problems.push(...out.missing.filter((m) => !NOT_LISTED().includes(m) || !blind.size));
          }
          now = opProveFromSnapshot(now, view);
        }
        now = opCheckSteps(now, view);
        if (snap && !problems.length && now.steps.some((s) => s.state === 'unknown' && s.check === 'unread')) problems.push(t('没能完整读到这一条的标签记录'));
        this.setOp(now);
        seen = view;
      }
    }
    if (c.session !== this.session) return undefined;
    const end = this.ops.get(id);
    if (!end) return undefined;
    this.setOp({ ...end, checks: (end.checks ?? 0) + 1, checkProblem: problems.length ? joinSemi(problems) : null });
    this.opsChanged();
    await this.storeOps();
    return seen;
  }

  /** "补做剩下的步骤": the item is read first; only the label steps still missing on GitHub go out, as a new record. */
  async opFinish(id: string): Promise<{ ok: boolean; error: string | null; id?: string }> {
    const r = this.ops.get(id);
    if (!r) return { ok: false, error: t('这次操作已经不在了') };
    if (r.finishing) return { ok: false, error: t('正在补做，稍等') };
    if (!finishSteps(r).length) return { ok: false, error: t('没有需要补做的步骤') };
    // GitHub#357: running from before the first wait, the failure of the attempt before gone; every
    // way out below either says why this one did nothing (red) or hands over to the new record
    const session = this.session;
    const fail = (error: string) => {
      if (session === this.session) this.patchOp(id, { finishing: false, finishProblem: error });
      return { ok: false, error };
    };
    this.setOp({ ...r, finishing: true, finishProblem: null });
    this.opsChanged();
    if (!writesEnabled(this.state.sync)) return fail(t('离线时不能修改：GitHub 上什么都没改'));
    const blocked = this.opBlocked(r.key);
    if (blocked) return fail(blocked);
    this.opPreparing.add(r.key);
    try {
      const c = await this.clientForCall(true);
      if (session !== this.session) return { ok: false, error: t('账号已切换') };
      if ('error' in c) return fail(c.error);
      const read = await this.refreshOne(c.client, c.session, r.repo, r.number);
      if (c.session !== this.session) return { ok: false, error: t('账号已切换') };
      const seen = read.kind === 'done' ? this.itemEvidence(r.key, read.issuedAt, read.own) : null;
      if (!seen) return fail(read.problem ? t('重读这一条失败，什么都没发（{why}）', { why: read.problem }) : t('重读这一条失败，什么都没发'));
      const now = this.ops.get(id);
      if (!now) return { ok: false, error: t('这次操作已经不在了') };
      const steps = finishSteps(now, seen.labels, seen.state);
      const item = this.findItem(r.key);
      if (!item) return fail(t('看板上找不到这一条，请刷新后再试'));
      this.opPreparing.delete(r.key);
      const lock = this.opBlocked(r.key);
      if (lock) return fail(lock);
      if (!steps.length) {
        this.setOp({ ...now, dismissed: true, finishing: false });
        this.pruneOps();
        this.opsChanged();
        void this.storeOps();
        return { ok: true, error: null };
      }
      const nid = `op-${++this.opSeq}`;
      const rec: OpRecord = {
        id: nid,
        key: r.key,
        repo: r.repo,
        number: r.number,
        kind: r.kind,
        startedAt: this.stamp(),
        steps,
        draft: {},
        readAt: null,
        targetSeen: false,
        unlocked: false,
        draftDropped: false,
        dismissed: false,
        stuck: false,
        checkProblem: null,
        finishOf: id,
        running: true,
      };
      this.setOp({ ...now, dismissed: true, finishing: false });
      this.setOp(rec);
      this.pruneOps();
      this.opsChanged();
      this.launchOp(nid, item, c);
      return { ok: true, error: null, id: nid };
    } finally {
      this.opPreparing.delete(r.key);
      const left = session === this.session ? this.ops.get(id) : undefined;
      if (left?.finishing) this.patchOp(id, { finishing: false });
    }
  }

  /** "已核对，解除锁定": local only, nothing is sent. */
  opUnlock(id: string): void {
    const r = this.ops.get(id);
    if (!r || r.unlocked) return;
    const p = opPhase(r);
    if (p !== 'unknown' && !(p === 'settling' && r.stuck)) return;
    // PR #510 review round 2: an attached comment / a reply from it whose answer never came may still land: no reply of
    // the same text here may take that comment as its own evidence for a while
    const pending = [
      ...(r.steps.some((s) => s.name === 'comment' && s.state === 'unknown') && r.draft.comment ? [r.draft.comment] : []),
      ...(r.replyState === 'unknown' && r.reply?.body ? [r.reply.body] : []),
    ];
    for (const body of pending) this.addSameTextMark(r.key, body);
    this.patchOp(id, { unlocked: true, dismissed: false });
    if (pending.length) void this.storeSends();
  }

  /** Put a notice away (a record still locking cannot be), or show it again. */
  opDismiss(id: string, dismissed = true): void {
    const r = this.ops.get(id);
    if (!r) return;
    if (dismissed && ['waiting', 'unknown', 'settling'].includes(opPhase(r))) return;
    this.patchOp(id, { dismissed });
  }

  /** "丢掉草稿": the only way besides the step being done. */
  opDropDraft(id: string): void {
    const r = this.ops.get(id);
    if (!r || opPhase(r) === 'waiting') return;
    this.patchOp(id, { draftDropped: true });
  }

  /**
   * GitHub#490, 「重试」 of an operation refused for sure (or never sent): started again at once with the same
   * choices, no dialog (shared/ops.ts: opRedoAction). It goes through everything a new one does — the send gate,
   * the read before sending — and the old record hands its draft over to it.
   */
  opRedo(id: string): { ok: boolean; error: string | null; id?: string } {
    const r = this.ops.get(id);
    if (!r) return { ok: false, error: t('这次操作已经不在了') };
    const action = opRedoAction(r);
    if (typeof action === 'string') return { ok: false, error: action };
    return this.startOp(action, { from: id });
  }

  /**
   * GitHub#490: the main step worked, the attached comment surely did not go out — 「再发评论」 sends it as a reply
   * (a send of the controller, said in the notice area); the operation no longer keeps it.
   */
  opSendComment(id: string): { ok: boolean; error: string | null; id?: string } {
    const r = this.ops.get(id);
    if (!r) return { ok: false, error: t('这次操作已经不在了') };
    const comment = opDraftLeft(r)?.comment;
    if (opActions(r).retry !== 'sendComment' || comment === undefined) return { ok: false, error: t('这条附带评论现在不能再发') };
    const res = this.startSend({ kind: 'comment', key: r.key, body: comment });
    if (res.ok) this.patchOp(id, { draftDropped: true, dismissed: true });
    return res;
  }

  /** GitHub#490: the first step of 「到 GitHub 上核对」 opened the page — nothing is unlocked by it. */
  opWebOpened(id: string): void {
    const r = this.ops.get(id);
    if (!r || r.webOpened || opActions(r).fallback !== 'checkWeb') return;
    this.patchOp(id, { webOpened: true });
  }

  /**
   * GitHub#490, × of an operation's notice: put away with what it kept. A comment that surely did not go out goes
   * back into the item's reply box (a refused send record the panel showing the item takes, like a refused reply);
   * anything else it kept goes with the notice. Never while it locks.
   */
  opClose(id: string): void {
    const r = this.ops.get(id);
    if (!r) return;
    const a = opActions(r);
    if (!a.close) return;
    const comment = opDraftLeft(r)?.comment;
    if (a.toBox && comment !== undefined) this.returnToBox(r, comment);
    this.patchOp(id, { dismissed: true, draftDropped: true });
  }

  /** a text that surely was not sent goes back into the item's reply box, through the rule a refused reply follows */
  private returnToBox(r: OpRecord, body: string): void {
    const id = `send-${++this.sendSeq}`;
    this.sends.set(id, {
      id,
      key: r.key,
      repo: r.repo,
      number: r.number,
      action: { kind: 'comment', key: r.key, body },
      startedAt: this.stamp(),
      state: 'refused',
      sentAt: null,
      answeredAt: null,
      reason: t('附带的评论没有发出'),
      warning: null,
      proof: null,
      returned: false,
      unlocked: false,
      dismissed: true,
    });
    this.pruneSends();
    this.sendsChanged();
    void this.storeSends();
  }

  private patchOp(id: string, patch: Partial<OpRecord>): void {
    const r = this.ops.get(id);
    if (!r) return;
    this.setOp({ ...r, ...patch });
    this.pruneOps();
    this.opsChanged();
    void this.storeOps();
  }

  /**
   * A reply carrying an operation's kept comment (code review round 1): the outcome lands on that
   * record here, not in whichever panel sent it — sent = the draft is done; refused for sure (or
   * never sent) = offered again; no clear answer = "not sure", the comment is no longer offered
   * for the reply box. One such reply at a time per record.
   */
  private async actReplyFromDraft(action: Extract<WriteAction, { kind: 'comment' }> & { draftOf: string }): Promise<WriteResult> {
    const id = action.draftOf;
    const rec = this.ops.get(id);
    const { draftOf: _drop, ...plain } = action;
    if (!rec) return this.actNow(plain);
    const refuse = (error: string): WriteResult => ({ ok: false, error, warning: null });
    if (rec.replyState) return refuse(t('这条附带评论已经用来发过回复（结果还没确定），没有再发'));
    // PR #510 review round 1: the same text sent from the reply box is still without a result
    if (this.sendCommentPending(rec.key, action.body)) return refuse(t('同样的一段评论刚发过，还没有结果（或还不确定有没有发出），等它有了结果再发'));
    if (opPhase(rec) === 'waiting' || opPhase(rec) === 'unknown') return refuse(t('这次操作还没结清，附带评论先不发：{why}', { why: opText(rec) }));
    if (!this.signedIn || this.state.phase !== 'ready') return refuse(t('还没有登录'));
    if (!writesEnabled(this.state.sync)) return refuse(t('离线时不能修改：GitHub 上什么都没改'));
    const item = this.findItem(plain.key);
    if (!item || item.key !== rec.key) return refuse(t('看板上找不到这一条，回复没有发送'));
    if (!plain.body.trim()) return refuse(t('评论是空的，没有发送'));
    // code review round 3: everything below belongs to the session it started in. One client, bound
    // to that session (the back end refuses a request signed for a session that ended), is used for
    // every read and the write; after every wait the session and the record are checked again, and a
    // save that did not go through stops it. A sign-out / another account in between = nothing sent.
    const session = this.session;
    const mine = () => session === this.session && this.ops.get(id) !== undefined;
    const ended = () => refuse(t('账号已切换或这次操作已不在，回复没有发送'));
    this.setOp({ ...rec, replyState: 'sending', reply: { body: plain.body, before: null } });
    this.opsChanged();
    const undo = (error: string): WriteResult => {
      const now = this.ops.get(id);
      if (now && session === this.session) {
        this.setOp({ ...now, replyState: null, reply: null });
        this.opsChanged();
        void this.storeOps();
      }
      return refuse(error);
    };
    // 1. "sending" on disk before anything goes out
    if (!(await this.storeOps())) return mine() ? undo(t('没能存到本机，回复没有发送')) : ended();
    if (!mine()) return ended();
    // 2. the credential of this session (refreshed if due) — never of a later one
    const c = await this.clientForCall(true);
    if ('error' in c) return mine() ? undo(c.error) : ended();
    if (c.session !== session || !mine()) return ended();
    // 3. the comments already there (a comment proves this reply only when it is not one of them)
    let before: string[] | null = null;
    try {
      before = (await readItemRecords(c.client, rec.repo, rec.number)).comments.map((x) => x.id);
    } catch {
      // sent anyway; if its answer never comes it can only be checked by a person
    }
    if (!mine()) return ended();
    // 4. that list on disk too (not stored = not sent: the record must say what proves it)
    this.setOp({ ...this.ops.get(id)!, reply: { body: plain.body, before } });
    if (!(await this.storeOps())) return mine() ? undo(t('没能存到本机，回复没有发送')) : ended();
    if (!mine()) return ended();
    // 5. the write, with the same client
    let outcome: 'ok' | 'refused' | 'unknown';
    let error: string | null = null;
    try {
      await commentStep(c.client, item, plain.body);
      outcome = 'ok';
    } catch (e) {
      outcome = refusedForSure(e) ? 'refused' : 'unknown';
      error = outcome === 'refused' ? explainError(e, 'comment') : t('不确定有没有发出：{why}', { why: unknownReason(e) });
      if (!(e instanceof ActionRefused)) this.noteAuthFailure(e);
    }
    if (!mine()) return outcome === 'ok' ? { ok: true, error: null, warning: t('账号已切换，这条回复的结果没有记下') } : refuse(error ?? t('账号已切换'));
    if (outcome === 'ok') this.patchOp(id, { replyState: null, reply: null, commentUsed: true });
    else if (outcome === 'refused') this.patchOp(id, { replyState: null, reply: null });
    else this.patchOp(id, { replyState: 'unknown' });
    if (outcome !== 'ok') return refuse(error ?? t('没有发出'));
    // the item read again with the same client, like any change
    const read = await this.refreshOne(c.client, c.session, item.repo, item.number);
    if (c.session === this.session) this.scheduleFollowUp(c.session);
    return { ok: true, error: null, warning: read.problem };
  }

  /** `act` for the five operations: started like the window does, then waited for (requests and re-reads). */
  private async actOp(action: OpAction): Promise<WriteResult> {
    const s = await this.beginOp(action);
    if (!s.ok || !s.id) return { ok: false, error: s.error, warning: null };
    // the requests, the re-reads and the check made at once — not the later checks of a step whose answer never came
    const id = s.id;
    await Promise.race([this.opJobs.get(id), new Promise<void>((resolve) => this.opFirst.set(id, resolve))]);
    this.opFirst.delete(id);
    const r = this.ops.get(s.id);
    if (!r) return { ok: false, error: t('这次操作已经不在了'), warning: null };
    // GitHub#753: a reopen's comment goes first — whether it was reopened is its reopen step
    const m = r.kind === 'reopenIssue' ? (r.steps.find((x) => x.name === 'reopen') ?? r.steps[0]) : r.steps[0];
    if (m.state !== 'ok') return { ok: false, error: opText(r), warning: null };
    return { ok: true, error: null, warning: r.steps.every((x) => x.state === 'ok') && !r.readProblem ? null : opText(r) };
  }

  private setOp(rec: OpRecord): void {
    // GitHub#296: the one way into this.ops — a check problem / "stuck" that no longer stands goes here
    const r = opWithoutStale(rec);
    this.ops.set(r.id, r);
    // a succeeded record waiting for its re-read: the manual unlock is offered when the wait runs out
    const settling = opPhase(r) === 'settling' && !r.stuck;
    const t = this.opTimers.get(r.id);
    if (!settling) {
      if (t) clearTimeout(t);
      this.opTimers.delete(r.id);
    } else if (!t) {
      const session = this.session;
      this.opTimers.set(
        r.id,
        setTimeout(() => {
          this.opTimers.delete(r.id);
          const now = this.ops.get(r.id);
          if (!now || session !== this.session || opPhase(now) !== 'settling') return;
          this.setOp({ ...now, stuck: true });
          this.opsChanged();
          void this.storeOps();
        }, this.deps.opStuckMs ?? STUCK_MS),
      );
    }
  }

  /** Records settled, put away and with no draft left are forgotten. */
  private pruneOps(): void {
    for (const r of [...this.ops.values()]) {
      if (!opDisposable(r)) continue;
      this.ops.delete(r.id);
      const t = this.opTimers.get(r.id);
      if (t) clearTimeout(t);
      this.opTimers.delete(r.id);
    }
  }

  private opsChanged(): void {
    this.set({ ops: [...this.ops.values()] });
  }

  /** One row of the snapshot table, this session only (the back end drops it with the cache on sign-out). false = not stored. */
  private async storeOps(): Promise<boolean> {
    const session = this.session;
    const list = [...this.ops.values()];
    try {
      if (!list.length) {
        if (this.opsStored) {
          this.opsStored = false;
          this.cache.deleteSnapshot(OPS_KEY);
        }
        return session === this.session;
      }
      const row = { sourceKey: OPS_KEY, fetchedAt: this.now(), items: [], ops: list } as unknown as SourceSnapshot;
      const ok = await this.writeSnapshots(session, [row]);
      if (ok) this.opsStored = true;
      return ok;
    } catch {
      return false;
    }
  }

  /** The stored records as the last run left them: a request still waiting has no answer now, and nothing is sent again. */
  private loadOps(row: SourceSnapshot): void {
    const raw = (row as unknown as { ops?: unknown }).ops;
    const list = Array.isArray(raw) ? raw.filter(isOpRecord).map(opAfterRestart) : [];
    for (const r of list) {
      this.setOp({ ...r, stuck: false });
      this.stampAt = Math.max(this.stampAt, r.startedAt, ...r.steps.map((s) => Math.max(s.sentAt ?? 0, s.answeredAt ?? 0)), r.readAt ?? 0);
      const n = Number(/^op-(\d+)$/.exec(r.id)?.[1] ?? 0);
      if (n > this.opSeq) this.opSeq = n;
    }
    this.opsStored = true;
    this.state = { ...this.state, ops: [...this.ops.values()] };
  }

  // ---- GitHub#489: replies, edited bodies / comments / titles, ticked boxes ------------------------------

  /** a send (or an earlier write through `act`) still keeps this entry / title from another change */
  private sendHolding(slot: string): boolean {
    return [...this.sends.values()].some((r) => sendHolds(r) && sendSlot(r.action) === slot);
  }

  /**
   * A reply / an edit / a ticked box, sent for the window: it returns at once with the record's id (the
   * panel empties its box, closes its editor, and is free to go); the request, the answer, the re-read and
   * the checks are the controller's. Refused at once, nothing kept, when it cannot go out at all.
   */
  startSend(action: SendAction): { ok: boolean; error: string | null; id?: string } {
    const refuse = (error: string) => ({ ok: false, error });
    if (!action || typeof action !== 'object' || !['comment', 'editEntry', 'editTitle', 'toggleTask'].includes(action.kind)) return refuse(t('不认识的修改'));
    if ((action as { draftOf?: unknown }).draftOf !== undefined) return refuse(t('带操作草稿的回复不走这里'));
    if (!this.signedIn || this.state.phase !== 'ready') return refuse(t('还没有登录'));
    if (!writesEnabled(this.state.sync)) return refuse(t('离线时不能修改：GitHub 上什么都没改'));
    const item = this.findItem(action.key);
    if (!item) return refuse(t('看板上找不到这一条（可能刚被同步掉了），请刷新后再试'));
    if (action.kind === 'comment' && !action.body.trim()) return refuse(t('评论是空的，没有发送'));
    const slot = sendSlot(action);
    if (this.tasksInFlight.has(slot) || this.sendHolding(slot))
      return refuse(action.kind === 'comment' ? t('同样的一段评论刚发过，还没有结果（或还不确定有没有发出），等它有了结果再发') : t('这一条上一次修改还没完成（或还不确定有没有生效），等它有了结果再改'));
    // PR #510 review round 1: the same text as an operation's reply / attached comment that is on its way or not sure
    if (action.kind === 'comment' && this.opCommentPending(item.key, action.body)) return refuse(t('同样的一段评论正由关闭 / 交给 agent 等操作发出，还没有结果，等它有了结果再发'));
    const id = `send-${++this.sendSeq}`;
    const rec: SendRecord = {
      id,
      key: item.key,
      repo: item.repo,
      number: item.number,
      action,
      startedAt: this.stamp(),
      state: 'sending',
      sentAt: null,
      answeredAt: null,
      reason: null,
      warning: null,
      proof: null,
      returned: false,
      unlocked: false,
      dismissed: false,
    };
    // a newer send carrying an older refusal's text (the same entry / title, or a reply that holds the old one)
    // takes it over: the old record puts itself away with its text
    for (const r of [...this.sends.values()]) {
      if (r.key !== rec.key || r.state !== 'refused' || r.dropped || r.action.kind !== action.kind) continue;
      // a reply: the reply box goes out whole, so a refusal whose text went back into it (and may have been changed
      // there since, PR #510 review round 2) is carried by any reply of the item; one still waiting in its notice only
      // when its text is in the new one
      const carries =
        r.action.kind === 'comment' && action.kind === 'comment' ? (r.returned ? true : action.body.includes(r.action.body)) : sendSlot(r.action) === slot;
      if (carries) this.sends.set(r.id, { ...r, dismissed: true, dropped: true });
    }
    this.sends.set(id, rec);
    this.pruneSends();
    this.sendsChanged();
    void this.launchSend(id, this.runSend(id));
    return { ok: true, error: null, id };
  }

  /** A send's job: kept in sendJobs until it is through (stored included), so nothing else of it starts meanwhile. */
  private launchSend(id: string, run: Promise<void>): Promise<void> {
    const job: Promise<void> = run
      .catch(() => undefined)
      .then(() => this.storeSends())
      .then(() => {
        if (this.sendJobs.get(id) === job) this.sendJobs.delete(id);
      });
    this.sendJobs.set(id, job);
    return job;
  }

  private patchSend(id: string, patch: Partial<SendRecord>): SendRecord | null {
    const r = this.sends.get(id);
    if (!r) return null;
    const next = { ...r, ...patch };
    // GitHub#832: a ticked box got an answer (or a new state): a detail read before now may not show it
    if (next.action.kind === 'toggleTask') this.tickFloor.set(next.key, this.detailReads);
    this.sends.set(id, next);
    this.pruneSends();
    this.sendsChanged();
    return next;
  }

  /** The send itself: on disk first, every check that can refuse it, the request, its answer, the re-read. */
  private async runSend(id: string): Promise<void> {
    const start = this.sends.get(id);
    if (!start) return;
    const session = this.session;
    const mine = () => session === this.session && this.sends.get(id) !== undefined;
    const notSent = (reason: string) => {
      if (mine()) this.patchSend(id, { state: 'refused', reason, answeredAt: this.stamp() });
    };
    // 1. "sending" on disk before anything goes out (a restart then finds it, and knows it was not sent)
    if (!(await this.storeSends())) return notSent(t('没能存到本机，没有发出'));
    if (!mine()) return;
    const c = await this.clientForCall(true);
    if ('error' in c) return notSent(c.error);
    if (c.session !== session || !mine()) return;
    const item = this.findItem(start.key);
    if (!item) return notSent(t('看板上找不到这一条（可能刚被同步掉了），没有发出'));
    // 2. every check before the write (each read that fails: nothing was sent)
    let prepared: Awaited<ReturnType<typeof prepareSend>>;
    try {
      prepared = await prepareSend(c.client, start.action, item, { proofs: true });
    } catch (e) {
      if (!(e instanceof ActionRefused)) this.noteAuthFailure(e);
      return notSent(explainError(e, start.action.kind));
    }
    if (!mine()) return;
    if (!prepared.write) {
      this.patchSend(id, { state: 'ok', reason: t('GitHub 上已经是这样，没有再发'), answeredAt: this.stamp(), proof: prepared.proof, dismissed: sendQuiet(start.action) });
      return;
    }
    // 3. what proves it, and the moment it goes out, on disk too (not stored = not sent)
    this.patchSend(id, { proof: prepared.proof, sentAt: this.stamp() });
    if (!(await this.storeSends())) {
      if (mine()) this.patchSend(id, { sentAt: null });
      return notSent(t('没能存到本机，没有发出'));
    }
    if (!mine()) return;
    // 4. the write
    let warning: string | null = null;
    let commentId: string | null = null;
    try {
      const w = await prepared.write();
      warning = w.warning;
      commentId = w.commentId ?? null;
    } catch (e) {
      if (!(e instanceof ActionRefused)) this.noteAuthFailure(e);
      if (!mine()) return;
      if (refusedForSure(e)) this.patchSend(id, { state: 'refused', reason: explainError(e, start.action.kind), answeredAt: this.stamp() });
      else {
        this.patchSend(id, { state: 'unknown', reason: unknownReason(e), answeredAt: this.stamp() });
        await this.storeSends();
        // checked once at once; then with every sync round
        await this.checkSend(id, c);
      }
      return;
    }
    if (!mine()) return;
    // a quiet one (a ticked box, a title) that simply went through has nothing left to say: forgotten at once
    this.patchSend(id, { state: 'ok', answeredAt: this.stamp(), warning, dismissed: !warning && sendQuiet(start.action), ...(start.action.kind === 'comment' ? { commentId } : {}) });
    await this.storeSends();
    // the item read again, like any change
    const read = await this.refreshOne(c.client, c.session, item.repo, item.number);
    if (c.session === this.session) this.scheduleFollowUp(c.session);
    if (read.problem && mine()) this.patchSend(id, { warning: joinSemi([warning, read.problem].filter((x): x is string => Boolean(x))) });
  }

  /** Read what proves an unknown send (reads only, nothing is sent). */
  private async checkSend(id: string, c: { client: GitHubClient; session: number }): Promise<void> {
    const r = this.sends.get(id);
    // PR #510 review round 2: a person unlocked it after checking GitHub — the app no longer checks it
    if (!r || r.state !== 'unknown' || r.unlocked) return;
    this.patchSend(id, { checking: true, checkProblem: null });
    let problem: string | null = null;
    let found = false;
    try {
      const ev = await readSendEvidence(c.client, r.action, r.repo, r.number);
      if (c.session !== this.session) return;
      const now = this.sends.get(id);
      if (!now || now.state !== 'unknown') return;
      const out = sendProve(now, { login: this.state.viewer, ...ev }, [...this.sends.values()], this.liveMarks(), [...this.ops.values()]);
      problem = out.missing;
      found = out.record.state === 'ok';
      this.sends.set(id, out.record);
    } catch (e) {
      if (!(e instanceof ActionRefused)) this.noteAuthFailure(e);
      problem = t('读不到 GitHub 上现在的内容（{why}）', { why: (e as Error)?.message ?? String(e) });
    }
    if (c.session !== this.session) return;
    const end = this.sends.get(id);
    if (!end) return;
    this.patchSend(id, { checking: false, checks: (end.checks ?? 0) + 1, checkProblem: found ? null : problem });
    await this.storeSends();
    if (found) {
      await this.refreshOne(c.client, c.session, end.repo, end.number);
      if (c.session === this.session) this.scheduleFollowUp(c.session);
    }
  }

  /** 「再查一次」: check an unknown send now (reads only). */
  async sendRecheck(id: string): Promise<WriteResult> {
    const r = this.sends.get(id);
    if (!r) return { ok: false, error: t('这条记录已经不在了'), warning: null };
    if (r.state !== 'unknown') return { ok: true, error: null, warning: null };
    if (r.unlocked) return { ok: false, error: t('已由人核对后解除锁定，不再自动核对'), warning: null };
    if (this.sendJobs.has(id) || r.checking) return { ok: false, error: t('正在查证，稍等'), warning: null };
    const c = await this.clientForCall(false);
    if ('error' in c) return { ok: false, error: c.error, warning: null };
    await this.launchSend(id, this.checkSend(id, c));
    const end = this.sends.get(id);
    return end?.state === 'ok' ? { ok: true, error: null, warning: null } : { ok: false, error: end?.checkProblem ?? t('还没查到（原来那次请求仍可能稍后生效）'), warning: null };
  }

  /** 「再发一次」: a send refused for sure whose text no panel took back goes out again (all its checks again). */
  async sendResend(id: string): Promise<WriteResult> {
    const r = this.sends.get(id);
    if (!r) return { ok: false, error: t('这条记录已经不在了'), warning: null };
    if (r.state !== 'refused' || r.returned || r.dropped) return { ok: false, error: t('这一条不能再发（原文已放回编辑框，或结果还不确定）'), warning: null };
    if (this.sendJobs.has(id)) return { ok: false, error: t('正在发送，稍等'), warning: null };
    const slot = sendSlot(r.action);
    if (this.tasksInFlight.has(slot) || [...this.sends.values()].some((x) => x.id !== id && sendHolds(x) && sendSlot(x.action) === slot) || (r.action.kind === 'comment' && this.opCommentPending(r.key, r.action.body)))
      return { ok: false, error: t('这一条上一次修改还没完成（或还不确定有没有生效），等它有了结果再试'), warning: null };
    if (!writesEnabled(this.state.sync)) return { ok: false, error: t('离线时不能修改：GitHub 上什么都没改'), warning: null };
    this.patchSend(id, { state: 'sending', reason: null, sentAt: null, answeredAt: null, warning: null, proof: null, dismissed: false, checks: 0, checkProblem: null });
    await this.launchSend(id, this.runSend(id));
    const end = this.sends.get(id);
    return end?.state === 'ok' ? { ok: true, error: null, warning: end.warning } : { ok: false, error: end?.reason ?? t('没有发出'), warning: null };
  }

  /** The panel that shows the item put a refused send's text back into its edit box. */
  sendReturned(id: string): void {
    const r = this.sends.get(id);
    if (!r || r.state !== 'refused' || r.returned) return;
    this.patchSend(id, { returned: true });
    void this.storeSends();
  }

  /**
   * PR #510 review round 1: the text a panel took back left its box without being sent from there (the box
   * was emptied, the editor cancelled): the record no longer keeps it, and a restart does not bring it back.
   */
  sendDropped(id: string): void {
    const r = this.sends.get(id);
    if (!r || r.state !== 'refused' || r.dropped) return;
    this.patchSend(id, { dropped: true });
    void this.storeSends();
  }

  /** an operation of this item is sending exactly this text as a reply or its attached comment, or does not know whether it went out */
  private opCommentPending(key: string, body: string): boolean {
    return [...this.ops.values()].some(
      (o) =>
        o.key === key &&
        // unlocked by a person after checking GitHub: no longer holds the text (its same-text mark guards the evidence)
        !o.unlocked &&
        (((o.replyState === 'sending' || o.replyState === 'unknown') && o.reply?.body === body) ||
          (o.draft.comment === body && o.steps.some((s) => s.name === 'comment' && (s.state === 'pending' || s.state === 'unknown' || (s.state === 'unsent' && o.running))))),
    );
  }

  /** a reply of the controller with this text on this item is on its way or not sure */
  private sendCommentPending(key: string, body: string): boolean {
    return this.sendHolding(sendSlot({ kind: 'comment', key, body }));
  }

  /** "已核对，解除锁定" on an unknown send: local only; the text stays in the notice until it is put away. */
  sendUnlock(id: string): void {
    const r = this.sends.get(id);
    if (!r || r.state !== 'unknown') return;
    // PR #510 review round 2: its request may still land: no other reply of the same text here may take that comment as its own
    if (r.action.kind === 'comment') this.addSameTextMark(r.key, r.action.body);
    this.patchSend(id, { unlocked: true });
    void this.storeSends();
  }

  /** the same-text marks still in force */
  /** every same-text mark of this account: they never expire (shared/sends.ts, review round 4) */
  private liveMarks(): SameTextMark[] {
    return this.sameText;
  }

  private addSameTextMark(key: string, body: string): void {
    if (this.sameText.some((m) => m.key === key && m.body === body)) return;
    this.sameText = [...this.sameText, { key, body, at: this.now() }];
  }

  /**
   * PR #510 review round 2: a taken-back text as its edit box holds it now (the person changed it there): kept on
   * disk with the record, so a restart gives back the latest text. Written a moment after the typing stops.
   */
  sendDraft(id: string, text: string): void {
    const r = this.sends.get(id);
    if (!r || r.state !== 'refused' || r.dropped || typeof text !== 'string' || r.draft === text) return;
    this.sends.set(id, { ...r, draft: text });
    this.sendsChanged();
    if (this.sendDraftTimer) clearTimeout(this.sendDraftTimer);
    this.sendDraftTimer = setTimeout(() => {
      this.sendDraftTimer = null;
      void this.storeSends();
    }, 300);
  }

  /** GitHub#490: the first step of 「到 GitHub 上核对」 opened the page (unknown only) — the lock stays. */
  sendWebOpened(id: string): void {
    const r = this.sends.get(id);
    if (!r || r.state !== 'unknown' || r.unlocked || r.webOpened) return;
    this.patchSend(id, { webOpened: true });
    void this.storeSends();
  }

  /** ×: only when the notice may be put away (never on its way, never unknown and still locked) */
  sendDismiss(id: string): void {
    const r = this.sends.get(id);
    if (!r || r.state === 'sending' || (r.state === 'unknown' && !r.unlocked)) return;
    // a refused text no panel took back yet: putting it away is not losing it — it goes back to the box when the item is opened
    this.patchSend(id, { dismissed: true });
    void this.storeSends();
  }

  /** every sync round that reached GitHub: the unknown sends are checked again (reads only) */
  private catchUpSends(session: number): void {
    for (const r of [...this.sends.values()]) {
      if (session !== this.session || !this.signedIn) return;
      if (r.state !== 'unknown' || r.unlocked || r.checking || this.sendJobs.has(r.id)) continue;
      void this.launchSend(r.id, this.checkSend(r.id, { client: this.client(session), session }));
    }
  }

  /** Records put away with nothing left to hold are forgotten. */
  private pruneSends(): void {
    for (const r of [...this.sends.values()]) if (sendDisposable(r)) this.sends.delete(r.id);
  }

  private sendsChanged(): void {
    this.set({ sends: [...this.sends.values()] });
  }

  /** One row of the snapshot table, this session only. false = not stored. */
  private async storeSends(): Promise<boolean> {
    const session = this.session;
    // what is running in this run of the app is not kept
    const list = [...this.sends.values()].map(({ checking: _c, ...r }) => r);
    const marks = this.liveMarks();
    try {
      if (!list.length && !marks.length) {
        if (this.sendsStored) {
          this.sendsStored = false;
          this.cache.deleteSnapshot(SENDS_KEY);
        }
        return session === this.session;
      }
      const row = { sourceKey: SENDS_KEY, fetchedAt: this.now(), items: [], sends: list, marks } as unknown as SourceSnapshot;
      const ok = await this.writeSnapshots(session, [row]);
      if (ok) this.sendsStored = true;
      return ok;
    } catch {
      return false;
    }
  }

  /** The stored records as the last run left them: one on its way then has no answer now, and nothing is sent again. */
  private loadSends(row: SourceSnapshot): void {
    const raw = (row as unknown as { sends?: unknown }).sends;
    const list = Array.isArray(raw) ? raw.filter(isSendRecord).map(sendAfterRestart) : [];
    for (const r of list) {
      this.sends.set(r.id, r);
      this.stampAt = Math.max(this.stampAt, r.startedAt, r.sentAt ?? 0, r.answeredAt ?? 0);
      const n = Number(/^send-(\d+)$/.exec(r.id)?.[1] ?? 0);
      if (n > this.sendSeq) this.sendSeq = n;
    }
    const marks = (row as unknown as { marks?: unknown }).marks;
    this.sameText = Array.isArray(marks) ? marks.filter(isSameTextMark).map((m) => ({ key: m.key, body: m.body, at: typeof m.at === 'number' ? m.at : 0 })) : [];
    this.sendsStored = true;
    this.state = { ...this.state, sends: [...this.sends.values()] };
  }
}

/** Why an answer never came (GitHub#250): the request may have been carried out. */
function unknownReason(e: unknown): string {
  if (e instanceof GitHubError) {
    if (e.kind === 'network') return t('连接中断，没有收到 GitHub 的应答（{why}）', { why: e.message });
    if (e.status) return t('GitHub 返回 HTTP {status}，不确定有没有生效', { status: e.status });
  }
  return t('没有收到明确的应答（{why}）', { why: (e as Error)?.message ?? String(e) });
}

/** what shared/ops says when a comment is not in the list (yet): left out while a same-text check could not tell */
function NOT_LISTED(): string[] {
  return [t('评论列表里没有用附的评论原文发的那条回复（可能还没出现）'), t('评论列表里没有这次发出的评论（可能还没出现）')];
}
