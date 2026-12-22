// Types shared by the main process, the data layer and the renderer.
// Nothing in here may import Node or Electron: the renderer bundles it.

import type { TabInfo } from './tabs';
import type { MergePrefs } from './mergePrefs';
import type { BlockedLabels } from './blocked';
import type { ReadFailure } from './readFailure';
import type { LaneFolds, MineFilter, TableFolds } from './uiPrefs';
import type { Lang, LangSetting, Said } from './i18n';
import type { Theme, ThemeSetting } from './theme';
import type { OpRecord } from './ops';
import type { SendRecord } from './sends';
import type { LabelJob } from './labelSetup';
import type { RenameJob, RenameWatch } from './labelRename';
import type { RepoLabels } from './repoLabels';
import type { Handoff } from './handoff';
import type { CreatePlan, Picks } from './actions';

/**
 * The app updating itself (GitHub#184), as the shell reports it (src-tauri/crates/core/src/update.rs
 * decides; src-tauri/src/updater.rs installs). null from `updateStatus` = this build does not update itself.
 */
export interface UpdateStatus {
  supported: true;
  /** the running version */
  current: string;
  /** automatic checks (at start, then every 6 hours) */
  auto: boolean;
  /** which releases it updates to (GitHub#215): the tagged releases, or also the development builds from main */
  channel: 'stable' | 'dev';
  /** why the development channel cannot be chosen on this machine (no development builds for it); null = it can */
  devUnavailable: string | null;
  /** why this build cannot update itself at all (it never looks) */
  problem: string | null;
  phase: 'idle' | 'checking' | 'downloading' | 'installing' | 'ready';
  /** downloading / installing / ready: the new version */
  version?: string;
  /** downloading: bytes so far, and the total when known */
  got?: number;
  total?: number | null;
  /** the "ready" banner was closed for this version */
  dismissed: string | null;
  /** the last finished round: when, and what it ended with (a failure never reads as "up to date") */
  last: { at: number; ok: boolean; message: string; /** GitHub#473: the same, worded in the window's language with the outside words apart */ said?: Said | null } | null;
  /** downloading / installing / ready: what every version up to the new one changed (GitHub#348); null = nothing to list */
  notes?: UpdateNotes | null;
  /** what the update this app was started from changed, and whether its notice was closed; null = nothing kept for this version */
  installed?: (UpdateNotes & { dismissed: boolean }) | null;
}

/** What the versions from `from` (not included) up to `to` changed, newest first — read by the shell out of the release list. */
export interface UpdateNotes {
  from: string;
  to: string;
  /** false = the running version's own release page is gone from GitHub, so older versions may be missing */
  complete: boolean;
  /** versions left out (more than the list holds) */
  more: number;
  entries: {
    version: string;
    /** when it was published (ISO), when GitHub said */
    at: string | null;
    /** plain text; `more` = the description behind the title. Empty = that release page says nothing readable */
    items: { title: string; more: string | null }[];
    /** items left out */
    more: number;
  }[];
}


export type ItemKind = 'issue' | 'pr';
export type ItemState = 'open' | 'closed' | 'merged';
/** why an issue was closed, as GitHub records it (lower-cased); a PR never has one */
export type IssueStateReason = 'completed' | 'not_planned' | 'duplicate' | 'reopened';

export interface Iteration {
  id: string;
  title: string;
  /** YYYY-MM-DD */
  startDate: string;
  /** days */
  duration: number;
}

/** One item's values inside one Project. Iterations and status belong to the Project. */
export interface ProjectMembership {
  projectKey: string;
  projectTitle: string;
  /** the Project item's node id (what field updates address); '' in snapshots cached before it was read */
  itemId: string;
  iteration: Iteration | null;
  status: string | null;
  /** GitHub#545: the Project item's own updatedAt (GitHub's ISO time) as read; absent = not read with it */
  itemUpdatedAt?: string;
}

export interface Label {
  name: string;
  color: string;
}

export interface Milestone {
  title: string;
  /** ISO timestamp or null when the milestone has no due date */
  dueOn: string | null;
}

export interface LinkedPr {
  key: string;
  repo: string;
  number: number;
  url: string;
  state: ItemState;
}

/**
 * The other end of a relation (GitHub#349): what GitHub says about it while reading *this*
 * item's relations — enough to draw it even when it is in no configured source. No request
 * ever goes to its repository for it.
 */
export interface RelatedIssue {
  /** `owner/repo#N`, lower-cased owner/repo (same identity as Item.key) */
  key: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  state: ItemState;
  stateReason: IssueStateReason | null;
  /** GitHub#429: 'pr' when the other end is a pull request (only a loop registration can name one); absent = an issue */
  kind?: ItemKind;
  /** GitHub#429: a pull request's draft mark (same meaning as Item.isDraft); absent = an issue / not known */
  isDraft?: boolean | null;
}

/**
 * GitHub#429: what an issue waits for according to the loop's own registration — the hidden
 * `<!-- agent-blocked-by: … -->` comment the daemon goes by — read only while the issue is open and
 * carries the "waiting for a prerequisite" label. Same rule as the daemon's (which comment counts),
 * except that the client does not know the loop's own account: a registration counts only when its
 * author is the repository's owner / a member / a collaborator.
 */
export interface LoopBlocked {
  /** the label setting this was read with: a different setting now means "not read" */
  label: string;
  /** the prerequisites; empty = none (no registration, or the issue does not wait) */
  ends: RelatedIssue[];
  /** GitHub#904: the registration's earliest start (`not-before=`), Unix seconds; absent = none, not readable, or a cache from before */
  notBefore?: number;
  /**
   * GitHub#904: only when the item carries the "等人处理" label too — whether that is a notice or a stop, and
   * the name of that label when it was read. Absent = not on then (or a cache from before).
   */
  notice?: { human: string; verdict: 'notice' | 'stop' | 'unknown' };
}

/**
 * One issue's relations as GitHub records them (GitHub#349): every list read to its last page.
 * A pull request has none (GitHub keeps these for issues only): all empty.
 */
export interface ItemRelations {
  /** the parent issue with its title and state; null = none */
  parent: RelatedIssue | null;
  /** the sub-issues, in GitHub's order */
  subIssues: RelatedIssue[];
  /** issues this one waits for ("Blocked by") */
  blockedBy: RelatedIssue[];
  /** issues waiting for this one ("Blocking") */
  blocking: RelatedIssue[];
}

/** GitHub#373: the review requests of one pull request, read whole. */
export interface ReviewRequested {
  /** logins of the people asked, lower-cased, sorted */
  users: string[];
  /** somebody else is asked too: a team, or a reviewer that is not a person */
  others: boolean;
}

/** GitHub#373: which pending items remind — every one, or only the ones that concern the signed-in account. */
export type NotifyScope = 'all' | 'mine';

/** GitHub#885: one reply — who (null: a deleted account), a GitHub App or not, and when (GitHub's time) */
export interface LastReply {
  login: string | null;
  bot: boolean;
  at: string;
}

export interface Item {
  /** `owner/repo#N`, lower-cased owner/repo: the identity used for de-duplication. */
  key: string;
  /** GitHub node id of the issue / PR (adding it to a Project needs it) */
  nodeId: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  kind: ItemKind;
  state: ItemState;
  /** issues only: GitHub's close reason; null = none recorded / a PR / not read (a cache written before #172 lacks it) */
  stateReason: IssueStateReason | null;
  /** PRs only: GitHub's draft mark; null = an issue / not read (a cache written before #172 lacks it) */
  isDraft: boolean | null;
  updatedAt: string;
  labels: Label[];
  assignees: string[];
  milestone: Milestone | null;
  /** login of whoever opened it (null: unknown / deleted account) */
  author: string | null;
  /** GitHub#903: it is a GitHub App, named without `[bot]` (GraphQL); absent = not one, or not read (a REST login says it itself) */
  authorBot?: true;
  /** key (`owner/repo#N`) of the parent issue; null = none */
  parent: string | null;
  /** sub-issue progress; null = no sub-issues */
  subIssues: { total: number; completed: number } | null;
  /** pull requests linked to an issue (GitHub's "Linked pull requests"); null = not known for this source (repository lists do not carry them) */
  linkedPrs: LinkedPr[] | null;
  /**
   * PRs only (GitHub#275): keys of the issues the PR's description names with
   * Closes / Fixes / Resolves / Refs #N. GitHub lists only the closing ones as
   * linked, and an autopilot PR writes only `Refs #N`. Absent = none (or a cache
   * written before #275). Used to place a PR under its issue, never to decide
   * which issues a merge closes.
   */
  refIssues?: string[];
  /**
   * GitHub#349: parent, sub-issues, blocked-by and blocking, read whole with the item. Absent =
   * unknown — a cache written before #349 — and never "no relations" (that is four empty fields).
   */
  relations?: ItemRelations;
  /**
   * GitHub#349: epoch ms of the read that brought `relations` — the full read of the source, or
   * the one-item re-read (which leaves the snapshot's own time alone). The other end of a relation
   * changes without this item's `updatedAt` moving (a blocker is closed), so when two sources hold
   * the item, this — never `updatedAt` — says whose relations are newer.
   */
  relationsAt?: number;
  /**
   * GitHub#545: GitHub's own clock (epoch ms) at the start of the sync round whose read produced this
   * copy — a lower bound of when it was read. "Changed since" compares GitHub's times with it only,
   * never this machine's clock. Absent = not known (a copy cached before #545, or a one-item re-read).
   */
  seenAt?: number;
  /**
   * GitHub#429: the loop's registered prerequisites (see LoopBlocked). Absent = not read (the setting
   * is empty, or a cache written before #429) — never "none".
   */
  loopBlocked?: LoopBlocked;
  /**
   * GitHub#373: does the signed-in account subscribe to this item (GitHub's `viewerSubscription`)?
   * null = read, but GitHub's answer is not one this client knows; absent = not read (a cache
   * written before #373, or a closed item of a repository list). Unknown is never "no".
   */
  viewerSubscribed?: boolean | null;
  /**
   * GitHub#373: who is asked to review (pull requests; an issue has nobody: known-empty).
   * null = read, but not whole (more requests than the read returned); absent = not read.
   */
  reviewRequested?: ReviewRequested | null;
  /**
   * GitHub#373: pull requests — keys (`owner/repo#N`, sorted) of the issues GitHub lists as linked
   * to it ("Development" in the sidebar, or a closing keyword): whose reminder a pull request
   * nobody answers for is. An issue has none: known-empty. null = read, but not whole; absent =
   * not read. Only reminders read it — which issue a PR is shown under goes by `linkedPrs` /
   * `refIssues`, as before.
   */
  closingIssues?: string[] | null;
  /**
   * GitHub#373: epoch ms of the read that brought the three fields above — the full read of the
   * source, or the one-item re-read. Subscribing changes neither field's item `updatedAt`, so when
   * two sources hold the item, this — never `updatedAt` — says whose answer is newer.
   */
  viewerAt?: number;
  /**
   * GitHub#885: the last reply (see data/lastReply.ts for what counts). null = read, nobody has
   * replied; absent = not read (a cache written before #885, a closed repository item the batch does not read,
   * an answer in a shape this client does not know). Not read is never "nobody".
   */
  lastReply?: LastReply | null;
  /** GitHub#885: epoch ms of the read that brought `lastReply` — when two sources hold the item, this says whose is newer */
  lastReplyAt?: number;
  projects: ProjectMembership[];
  /** keys of the sources this item came from (filled when sources are merged) */
  sources: string[];
  /** GitHub#229: changes of this item not yet confirmed by GitHub (only on board data, never in the cache) */
  edits?: EditMark[];
}

/**
 * One change shown before GitHub confirmed it (GitHub#229), as the views see it.
 * saving / verifying / observing: the item already shows the new value;
 * unconfirmed / failed: the item shows GitHub's value, the view shows this one beside it.
 */
export interface EditMark {
  id: string;
  field: 'label' | 'assignee' | 'milestone' | 'status' | 'iteration';
  label?: string;
  /** GitHub#711: the account of an assignee change */
  login?: string;
  color?: string;
  projectKey?: string;
  status: 'saving' | 'verifying' | 'observing' | 'unconfirmed' | 'failed';
  /** what the user wants, in words ("加上「x」", a milestone title, "（无状态）", …) */
  targetText: string;
  /** GitHub's value as last read (words + when), or why it could not be read; null = not read since */
  github: { text: string; at: number } | { unreadable: string; at: number } | null;
  /** GitHub's value (as last read) differs from the value before the first click */
  changedByOthers: boolean;
  /** why it is not saved: GitHub's refusal, or "read a value an earlier unanswered change wrote" */
  failure: string | null;
  /** a resend held back (GitHub changed meanwhile / could not be read): what the button asks to confirm */
  hold: { kind: 'changed' | 'unreadable'; text: string } | null;
}

/**
 * A new issue being created, or what came of it (GitHub#229): the dialog closes
 * at once, the result shows above the board. Only `failed` (nothing was created
 * for sure) gives the draft back with a create button.
 */
/** One board a created issue is not finished on (GitHub#229). */
export interface CreateBoard {
  projectKey: string;
  title: string;
  state: 'missing' | 'fieldsFailed';
  /** GitHub's words for what went wrong last time */
  reason: string;
  /** what the board was meant to carry */
  iterationId: string | null;
  status: string | null;
  /**
   * GitHub#357: a "再试加入看板" worked on this board and left it unfinished (still not joined, or
   * joined with its field refused). It stays with the board until a later retry works on this very
   * board again — another board's success never clears it. Absent: left by the create itself,
   * nobody tried again yet.
   */
  retryFailed?: boolean;
  /** GitHub#899, `fieldsFailed`: not refused, only not known (a read or a write without a clear answer) — a retry goes on with it */
  open?: boolean;
}

/**
 * GitHub#258: a board not ticked in the dialog that may take the new issue in by itself
 * (its auto-add workflow), and what came of it so far.
 *   looking    — not seen there yet; looked at again on a schedule
 *   written    — the empty field was set; checked again shortly
 *   human      — the field holds another value (`seen`): never overwritten automatically, the notice offers a button
 *   failed     — the write was refused (`reason`)
 *   unverified — written, but the check could not read it back
 *   unread     — every look failed: whether it is there is unknown
 * A board that never took the issue in, or one done, is dropped from the list.
 */
export interface CreateWatch {
  projectKey: string;
  title: string;
  iterationId: string | null;
  status: string | null;
  /** the group's value, as the notice names it */
  label: string;
  state: 'looking' | 'written' | 'human' | 'failed' | 'unverified' | 'unread';
  /** human: the value the board holds, as last read (what the button overwrites) */
  seen?: string | null;
  reason?: string;
  /** automatic writes made so far (at most one) */
  writes: number;
  /** a button click is being carried out */
  busy?: boolean;
  /**
   * GitHub#357: why the last click of this board's "改成…" did not do it. Cleared when the next
   * click on this board starts; nothing done on another board touches it.
   */
  clickError?: string | null;
  /** which addition of that board's source this watch belongs to (removed / added again → over) */
  epoch: number;
}

export interface CreateJob {
  id: number;
  repo: string;
  title: string;
  /** `watching` (GitHub#258): created, nothing to say; boards not ticked are still being watched — no notice */
  status: 'running' | 'partial' | 'unknown' | 'failed' | 'watching';
  message: string | null;
  /** partial: the new issue */
  createdKey?: string;
  number?: number;
  /**
   * partial: every board still unfinished (code review round 3: kept across retries — a retry
   * only changes the boards it worked on). `missing` = not on the board yet (a retry adds it,
   * then sets its fields); `fieldsFailed` = on the board, a field it was meant to carry not set
   * (set it in the detail; a retry does not touch it). The notice goes when the list is empty.
   */
  boards?: CreateBoard[];
  /** partial: the new issue's node id from GitHub's create answer (what a retry adds to a board) */
  createdNodeId?: string;
  /** partial (GitHub#245): labels GitHub dropped from the new issue — stays in the notice until dismissed; a board retry never clears it */
  labelsNote?: string;
  /** GitHub#258: boards not ticked that are watched for taking the issue in by themselves */
  watch?: CreateWatch[];
  /** unknown: same-title issues this account opened in this repository lately (links only) */
  candidates?: { number: number; url: string; createdAt: string }[];
  /** what was typed, for "copy" (unknown) and "reopen the draft" (failed) */
  draft: { repo: string; title: string; body: string; labels: string[]; projects: string[]; handoff?: Handoff; handoffPicked?: boolean; picks?: Picks; plan?: CreatePlan };
  /** GitHub#490, unknown: the moment the look for same-title issues starts from (a minute before the request) */
  sentAt?: string;
  /** GitHub#357: "再试加入看板" is being carried out (set before its first wait, cleared on every way out) */
  retrying?: boolean;
  /**
   * GitHub#357: why the last "再试加入看板" could not start at all (offline, not signed in) — no
   * board was worked on. Cleared when the next retry starts. What a retry or a click left
   * unfinished on one board is kept on that board (`CreateBoard.retryFailed`,
   * `CreateWatch.clickError`): the notice's colour is taken from every part still there, never
   * from the last attempt alone. All of it lives on the job, not in the bar that was clicked.
   */
  retryError?: string | null;
  /** GitHub#357: unknown — the look for same-title issues is running */
  looking?: boolean;
  /** GitHub#357: unknown — why that look could not be done */
  lookError?: string | null;
}

export interface FieldOption {
  id: string;
  name: string;
}

export interface ProjectMeta {
  key: string;
  title: string;
  url: string;
  /** GitHub node id of the Project */
  projectId: string;
  /** may the signed-in account change this Project's fields / items? (GitHub's viewerCanUpdate) */
  viewerCanUpdate: boolean;
  iterationFieldId: string | null;
  statusFieldId: string | null;
  /** the "Status" options with their ids, in field order (statusOptions is the same list by name) */
  statusOptionIds: FieldOption[];
  hasIterationField: boolean;
  /** every iteration the field knows, active and completed */
  iterations: Iteration[];
  /** options of the "Status" single-select field, in field order */
  statusOptions: string[];
  /** the Project's saved web views, in tab order (imported when the Project is added) */
  views: SavedView[];
}

/** One field as a saved view refers to it: GitHub's name and data type (TITLE, ITERATION, SINGLE_SELECT, …). */
export interface ViewField {
  name: string;
  dataType: string;
}

/** A view saved on the GitHub Project page, as the API returns it. */
export interface SavedView {
  number: number;
  name: string;
  /** BOARD_LAYOUT / TABLE_LAYOUT / ROADMAP_LAYOUT */
  layout: string;
  filter: string;
  groupBy: ViewField[];
  verticalGroupBy: ViewField[];
  sortBy: { field: ViewField; direction: 'ASC' | 'DESC' }[];
  fields: ViewField[];
}

export type SourceConfig =
  | {
      kind: 'project';
      key: string;
      ownerType: 'org' | 'user';
      owner: string;
      number: number;
      url: string;
      /** `/views/N` in the pasted address: the saved view to import (none = the first view) */
      view?: number;
    }
  | { kind: 'repo'; key: string; owner: string; name: string };

export interface SourceSnapshot {
  sourceKey: string;
  /** epoch ms of the sync that produced this snapshot */
  fetchedAt: number;
  items: Item[];
  project?: ProjectMeta;
  /**
   * GitHub#462, repository sources: the pending label the "closed items carrying it" list was read
   * for ('' = not read; absent = a snapshot from before that list existed). A board reads every item.
   */
  pendingLabel?: string;
  /**
   * GitHub#545: GitHub's clock (epoch ms) at the start of the round that produced this snapshot (full
   * read or read of changes): a change after it is found by the next read of changes. Absent = reads
   * of changes cannot start from this snapshot (it is read in full).
   */
  syncedThrough?: number;
  /** GitHub#545, boards: every item node id on the board (drafts and archived ones too), to compare with GitHub's item count */
  boardItemIds?: string[];
  /** GitHub#545: how the snapshot was produced last ('full' / 'delta'), and how many items a read of changes re-read */
  lastRead?: { kind: 'full' | 'delta'; at: number; count?: number };
  /** GitHub#545: epoch ms of the latest full read this snapshot goes back to (kept through reads of changes) */
  fullReadAt?: number;
  /**
   * GitHub#718, repository sources: epoch ms (this machine's clock) of the read of the whole history
   * (every issue / PR, open or closed) whose older closed items this snapshot keeps. Absent = never
   * read: the next read is one.
   */
  historyAt?: number;
  /**
   * GitHub#808: the source has never been read whole — these items are only the pages of a read that
   * failed. Nothing about the source as a whole may be taken from it (no read time is shown for it).
   */
  partial?: true;
}

export interface SourceTimes {
  sourceKey: string;
  /** epoch ms of the full read whose data is shown */
  readAt: number | null;
  /** epoch ms of the latest full read or "nothing changed" answer; never before `readAt` */
  checkedAt: number | null;
  /** GitHub#545: the latest read was a read of changes: when, and how many items it re-read (absent = a full read) */
  delta?: { at: number; count: number };
  /** GitHub#545: epoch ms of the latest full read when the data shown came from a read of changes since */
  fullAt?: number;
}

/** GitHub#733: the step a sync round is at (what the header's hover names when it stops moving) */
export type SyncStep = 'renew' | 'saveCredential' | 'grant' | 'read' | 'adopt' | 'store' | 'activity' | 'catchUp';

/**
 * GitHub#733: a round that made no progress for a while. 'restarted': it was at the one step that may
 * be given up on (reading GitHub) and was dropped, a new round started; 'waiting': it is at a step that
 * is never cut, the client waits for it. Kept until a round's check succeeds.
 */
export interface SyncStall {
  kind: 'restarted' | 'waiting';
  step: SyncStep;
  /** epoch ms the stalled round started */
  roundStartedAt: number;
}

/** GitHub#733: the round running now, as the watch last saw it */
export interface SyncRoundAt {
  startedAt: number;
  /** epoch ms of its last progress (any answer from the back end) */
  lastProgressAt: number;
}

/**
 * GitHub#755: a refresh by hand, as the window says it while it runs. `claimed` = the round doing it
 * is running (from its read of GitHub on); false = it waits for its round — the steps before reading
 * of the round that will do it, or a round already past reading that is never cut. `step` = the step
 * of the round running now (null: none runs this moment).
 */
export interface SyncManual {
  claimed: boolean;
  step: SyncStep | null;
}

export interface SyncProgress {
  startedAt: number;
  /** sources this round is through with (read, confirmed unchanged or failed) */
  done: number;
  total: number;
}

export interface SourceStatus {
  sourceKey: string;
  /** did the latest attempt read the whole source? */
  ok: boolean;
  error: string | null;
  /** epoch ms of the snapshot currently shown for this source (null: never synced) */
  dataFrom: number | null;
  /** GitHub#374: the failure was GitHub's rate limit (or the read gate it closed) */
  rateLimited?: boolean;
  /** GitHub#401: what kind of failure (shared/readFailure.ts); absent on a status saved before = shown as a plain failure */
  failure?: ReadFailure;
  /** GitHub#374: a failed source's failures in a row and when it is read again (set by the controller) */
  retry?: SourceRetry;
  /** GitHub#755: the read was stopped by the time limit of a refresh by hand (REREAD_READ_LIMIT_MS), not refused */
  stopped?: boolean;
  /**
   * GitHub#808, a failed read: how many items its pages had shown before it ended (absent = none). The
   * rest of the source is as it was (`dataFrom`): a partial refresh.
   */
  landed?: number;
}

/** GitHub#374: what the ⚠ says about a source that keeps failing */
export interface SourceRetry {
  /** failures in a row (rate limits not counted: they say nothing about the source) */
  count: number;
  /** epoch ms of the first of them */
  since: number;
  /** epoch ms of the next automatic read; null = the next round */
  nextAt: number | null;
  /** rate limited: no read before this (epoch ms); null = not rate limited */
  limitedUntil: number | null;
  /** GitHub#558, rate limited: `limitedUntil` is a time GitHub gave; false / absent = the client's own wait */
  limitedSaid?: boolean;
}

/** GitHub#887: 'flow' = by the loop's flow labels (等人处理 / 运行中 / 未开始 / 稍后处理 / 已完成), the default */
export type ColumnMode = 'flow' | 'iteration' | 'status' | 'milestone';
/** GitHub#350: 'graph' = the dependency graph */
export type Layout = 'board' | 'table' | 'graph';
/** GitHub#840: 'priority' = the item's labels named `priority/…` (one group per such label) */
export type GroupBy = 'iteration' | 'status' | 'milestone' | 'priority' | 'repo' | 'none';
/** GitHub#840: how 「收件箱」 is grouped — 'parts' = 待我处理 / GitHub 通知 (GitHub#768, the default), else a grouping */
export type InboxGroupBy = GroupBy | 'parts';
/** GitHub#840: the grouping of each of the two flat lists, kept apart from `groupBy` (「全部」 and the repositories) */
export interface ListGroupings {
  inbox: InboxGroupBy;
  done: GroupBy;
}
export type SortField = 'manual' | 'updated' | 'title' | 'number' | 'repo' | 'iteration' | 'status' | 'milestone';
export type TableColumn =
  | 'title'
  | 'assignees'
  | 'labels'
  | 'linkedPrs'
  | 'subIssues'
  | 'updated'
  | 'iteration'
  | 'status'
  | 'milestone'
  | 'repo'
  | 'author'
  | 'lastReply';

export interface TableSettings {
  groupBy: GroupBy;
  sort: { field: SortField; dir: 'asc' | 'desc' };
  columns: TableColumn[];
  /** the left-hand slice list by repository */
  sliceByRepo: boolean;
  /** the repository picked in that list; null = all */
  slice: string | null;
  /** sub-issues indented under their parent */
  hierarchy: boolean;
  /** GitHub#205: column widths dragged by hand, CSS px; a column not in here has its default width */
  widths: Partial<Record<TableColumn, number>>;
  /** GitHub#840: how 「收件箱」 / 「最近完成」 are grouped (`groupBy` is 「全部」's and the repositories') */
  lists: ListGroupings;
}

/** What the last import of a saved web view brought in, and what it could not. */
export interface ImportInfo {
  sourceKey: string;
  viewNumber: number;
  viewName: string;
  /** settings of that view this client cannot reproduce (shown to the user) */
  notes: string[];
}

/** The labels the "hand to the agent" buttons and the view bar's flow numbers use (follows the daemon's label names; editable in Settings). */
export interface HandBackLabels {
  /** removed: the item waits for a human */
  human: string;
  /** added: the daemon picks it up again */
  agent: string;
  /** added by "autopilot (merge automatically)" before handing over (GitHub#205); '' = no such button */
  autopilot: string;
  /** GitHub#404: the item is being worked on by an agent — counted as "运行中" in the view bar; '' = that number is not shown */
  running: string;
  /** GitHub#429: the daemon's "waiting for a prerequisite" label — the graph reads the loop's registration on open issues carrying it; '' = not read */
  blocked: string;
  /** GitHub#513 / #514: the daemon's parked label (`LABEL_PENDING_LATER`) — label pickers list it right after `human`, and the view bar counts it as "稍后处理"; '' = neither */
  later: string;
}

export const DEFAULT_HAND_BACK: HandBackLabels = { human: 'pending/human', agent: 'pending/agent', autopilot: 'autopilot', running: 'doing/agent', blocked: 'pending/blocked', later: 'pending/later' };

/** GitHub#468: which flow label a "跟随流程标签" row of the view-bar numbers follows (GitHub#514: and the parked label) */
export type TallyFlow = 'running' | 'agent' | 'human' | 'later';
/** GitHub#468: the colours a view-bar number's dot can take ('ring' = the hollow circle) */
export type TallyColor = 'green' | 'blue' | 'orange' | 'red' | 'purple' | 'gray' | 'ring';
/**
 * GitHub#468: what a view-bar number counts.
 *  - flow: open items carrying that flow label (whole name, any case) — the reminders' own rule; the label
 *    is read from `handBack` every time, so the row follows the label setting
 *  - query: the items a search condition picks (the search box's own filter); a click puts that text in
 *    the box. `from` = the flow label the row was turned from, so it can be turned back
 */
export type TallySource = { kind: 'flow'; flow: TallyFlow } | { kind: 'query'; query: string; from?: TallyFlow };
/**
 * GitHub#634: whether a view-bar number goes into the fold at the end of the bar ("⋯ 折叠 N"):
 * never / only while it counts 0 / always. Absent on a row = the row's default (`tallyFold`).
 */
export type TallyFold = 'never' | 'zero' | 'always';
/** GitHub#468: one number of the view bar, as set in Settings */
export interface TallyDef {
  id: string;
  name: string;
  color: TallyColor;
  source: TallySource;
  /** GitHub#634: absent = the default for this row's id (a table saved before folding existed has none) */
  fold?: TallyFold;
}
/**
 * GitHub#464: the "显示已关闭" switch, one per view — the three layouts (`board` / `table` / `graph`), and each
 * number of the view bar while it is lit, by its row's id (the default rows: `running` / `agent` / `human` /
 * `unlabeled`; a number made in Settings has its own, GitHub#468). false = only open items are listed; a number
 * not switched yet has no entry and starts as it counts (on for "等人处理", which counts closed items too).
 */
export type ShowClosedKey = string;
export type ShowClosed = Record<ShowClosedKey, boolean>;

export interface ViewSettings {
  mode: ColumnMode;
  swimlanes: boolean;
  /** source keys ticked at the top of the view; null = all */
  selected: string[] | null;
  layout: Layout;
  /** the search box (GitHub filter syntax) */
  query: string;
  table: TableSettings;
  imported: ImportInfo | null;
  /** PRs shown right under the issue they are linked to, on the board and in the table (GitHub#155) */
  prsUnderIssues: boolean;
  /** the floating detail panel's width as builds before GitHub#582 saved it (their default 560 included). Only read once, when
   *  `panelWidth` is not saved yet; never written by the window, kept so that an older build reading the view still finds it */
  detailWidth: number;
  /** GitHub#582: the floating detail panel's width, CSS px, as dragged by its edge; null = follow the window (leave the list
   *  behind it about 15 characters of title, see panelWidth.ts) */
  panelWidth: number | null;
  /** labels / milestone / board fields shown in the detail panel; false = folded away (GitHub#260) */
  detailFields: boolean;
  /** long lines of code blocks in the discussion fold onto the next line; false = scroll sideways (GitHub#381) */
  codeWrap: boolean;
  /** GitHub#464: per view, whether closed / merged items are listed too (all false by default) */
  showClosed: ShowClosed;
  /** GitHub#741: the 「显示稍后处理」 switch, one for every layout — false = items carrying their repository's parked
   *  label are left out (unless the search names that label itself). true by default; a view saved before it had none. */
  showParked: boolean;
}

/**
 * GitHub#777: the device-bound parts of the window this device has. Said once, by the shell (the table is
 * `for_os` in src-tauri/crates/core/src/capabilities.rs); the window never works it out from a system or
 * device name of its own.
 */
export interface Capabilities {
  /** the local daemon section, 「接上 daemon」, project settings (Windows, phones: no) */
  localDaemon: boolean;
  launchAtLogin: boolean;
  /** the app updating itself (phones: through their store instead) */
  selfUpdate: boolean;
  /** the phone's system-woken background reminder (desktops keep syncing with the window closed instead) */
  backgroundRefresh: boolean;
  /** the remote daemon section */
  remoteDaemon: boolean;
  /** GitHub#778: the app icon's number counts 收件箱's 待我处理 (phones); otherwise the unread ones (GitHub#185) */
  inboxBadge: boolean;
  /** GitHub#834: the window takes Ctrl+= / Ctrl+- / Ctrl+0 itself (macOS: no — its 缩放 menu does; phones: no zoom) */
  zoomKeys: boolean;
}

export const CAPABILITY_KEYS = ['localDaemon', 'launchAtLogin', 'selfUpdate', 'backgroundRefresh', 'remoteDaemon', 'inboxBadge', 'zoomKeys'] as const;

export type LoginStatus = 'idle' | 'requesting' | 'waiting' | 'denied' | 'expired' | 'error';

export interface LoginState {
  status: LoginStatus;
  userCode: string | null;
  verificationUri: string | null;
  /** why it did not work: the client's own explanation (in the window's language) */
  message: string | null;
  /** GitHub#471: the same message as the back end worded it, its outside parts (GitHub's / the system's words) marked; absent = `message` is all the client's own */
  said?: Said | null;
}

export interface SyncState {
  syncing: boolean;
  /** the latest round could not use GitHub at all (see `offlineFields` for every way in and out) */
  offline: boolean;
  /** GitHub#270: why, as GitHub / the connection said it; null whenever `offline` is false, or when no reason is known */
  offlineReason: string | null;
  /** epoch ms of the latest round that reached GitHub */
  lastOnlineAt: number | null;
  /** epoch ms of the oldest full read among the sources that have data ("整份读取") */
  dataFrom: number | null;
  /**
   * GitHub#324: epoch ms of the oldest check among the sources that have data ("上次检查"). A check =
   * the source was read in full, or GitHub's change check found nothing changed — which does not see
   * everything (changeCheck.ts), so this is never shown as "the data is current as of".
   */
  checkedFrom: number | null;
  /** GitHub#324: the two times of every configured source, in their order (both null: never read) */
  times: SourceTimes[];
  /** GitHub#324: the round reading GitHub right now; null whenever none is */
  progress: SyncProgress | null;
  /** GitHub#733: a round stopped moving (absent / null = none since the last successful check) */
  stall?: SyncStall | null;
  /** GitHub#755: a refresh by hand not yet answered (absent / null = none) */
  manual?: SyncManual | null;
  /** GitHub#733: the round running now, as the watch last saw it (absent / null = none, or no watch) */
  roundAt?: SyncRoundAt | null;
  /** GitHub#733: epoch ms of the shell's latest sync beat (absent / null = none yet, or no shell) */
  beatAt?: number | null;
  sources: SourceStatus[];
  /** something the user should know that is not "offline" (e.g. a refresh that failed, a credential not saved); null = none */
  problem: string | null;
  /** GitHub#473: the same message with its own words and the outside words apart (the back end's, or the window's own); absent / null = show `problem` as it is */
  problemSaid?: Said | null;
}

/** 'oauth' = an OAuth app (the default); 'github-app' = a GitHub App the user chose */
export type AppKind = 'oauth' | 'github-app';
export const APP_KINDS: readonly AppKind[] = ['oauth', 'github-app'];

/** GitHub#487: one changed shortcut key: the key, and which of ⌘ / Ctrl, Shift, ⌥ / Alt are held with it */
export type ShortcutKeySpec = { key: string; mod?: boolean; shift?: boolean; alt?: boolean };
/** GitHub#487: a saved key left out when the settings were read: which shortcut, its name, why */
export type ShortcutKeyDropped = { id: string; name: string; why: string };
/** GitHub#487: a key change: saved, or refused with the reason (nothing changed) */
export type ShortcutKeyResult = { ok: true } | { ok: false; why: string };

/** GitHub#752: one unread thread of GitHub's notification inbox, as the table's 「收件箱」 gets it (one per item: the latest) */
export interface InboxThread {
  /** `owner/repo#N`, lower-cased like every item key */
  key: string;
  /** GitHub's reason, one of the reasons that remind (data/notifications.ts REASONS) */
  reason: string;
  /** ms, GitHub's clock */
  updatedAt: number;
}

export interface AppState {
  phase: 'loading' | 'login' | 'ready';
  /** why the user is on the login page (e.g. credential revoked) */
  loginReason: string | null;
  /** GitHub#471: `loginReason` as the back end worded it, outside parts marked (absent: all the client's own words) */
  loginReasonSaid?: Said | null;
  login: LoginState;
  /** which kind of GitHub application the next sign-in goes through (OAuth app by default) */
  appKind: AppKind;
  /** the Client ID the next sign-in uses for that kind; '' = none configured */
  clientId: string;
  /** true when clientId is the built-in one (no override saved for this kind) */
  clientIdIsDefault: boolean;
  viewer: string | null;
  /**
   * GitHub#401: the kind of application the *current* sign-in went through (the back end tells it
   * by the Client ID the sign-in was made with); null = not known yet. `appKind` above is what the
   * next sign-in will use — the two differ once Settings changes it without signing in again.
   */
  signedInAppKind: AppKind | null;
  /** GitHub#395: the web base of the GitHub this client talks to (https://github.com in the app); release attachment images are recognised by it */
  githubWeb: string;
  sources: SourceConfig[];
  view: ViewSettings;
  sync: SyncState;
  /** whether the platform layer can persist credentials (false on unsupported platforms) */
  credentialsPersistent: boolean;
  handBack: HandBackLabels;
  /** GitHub#468: the view-bar numbers as set in Settings; null = the default table */
  tallies: TallyDef[] | null;
  /** GitHub#468: a saved table could not be read (not a list, a row it does not know) — the default is shown */
  talliesBroken: boolean;
  /** GitHub#434: the waiting label of "等前置…" and the other flow labels (kept on this machine) */
  blockedLabels: BlockedLabels;
  /** the merge method last chosen, per repository and overall (GitHub#175) */
  mergePrefs: MergePrefs;
  /** which table groups are folded, per "group by" (GitHub#231; kept on this machine) */
  tableFolds: TableFolds;
  /** folded board swimlanes (repositories), kept on this machine (GitHub#297) */
  laneFolds: LaneFolds;
  /** GitHub#689: 「只看我的」 — one switch for every layout and the view-bar numbers, kept on this machine */
  mineFilter: MineFilter;
  /** "托管" asks before writing; false = the user ticked "不再提示" (GitHub#231) */
  autopilotConfirm: boolean;
  /** GitHub#487: the shortcut keys changed on this machine (by shortcut id; one key each), already repaired — the table in effect never has a conflict */
  shortcutKeys: Record<string, ShortcutKeySpec>;
  /** GitHub#487: saved keys that could not be used when the settings were read, and why (shown until that shortcut is changed or restored) */
  shortcutDropped: ShortcutKeyDropped[];
  /** GitHub#369: switching to the window takes back every delivered notification; false (default) = they stay, a click takes back only that one */
  clearAllOnActivate: boolean;
  /** GitHub#779: a phone's 「后台提醒」 (only shown where `capabilities.backgroundRefresh`); on by default */
  backgroundRefresh: boolean;
  /** GitHub#373: which pending items remind (notification + badge); 'all' (default) = every one, as before */
  notifyScope: NotifyScope;
  /** GitHub#713: also remind of GitHub's own activity concerning the account (@, replies, review requests, assignments); off by default (GitHub#767) */
  githubActivity: boolean;
  /** GitHub#713: opening an item in the app marks its GitHub notification read; off by default */
  githubActivityMarkRead: boolean;
  /** GitHub#713: GitHub refused reading the notification inbox (its words); null = no refusal heard */
  githubActivityProblem: string | null;
  /** GitHub#713: GitHub refused marking a notification read (its words); null = no refusal heard */
  githubMarkReadProblem: string | null;
  /**
   * GitHub#752: the notification part of the table's 「收件箱」 — the unread threads of GitHub's notification inbox
   * (as last read whole) whose item is in a data source and was not opened in the app since, one per item.
   */
  inboxThreads: InboxThread[];
  /** GitHub#752: the inbox has been read whole (and is being read): false = `inboxThreads` says nothing */
  inboxRead: boolean;
  /** GitHub#752: 「最近完成」 lists the last this many days (1–365, kept on this machine; 7 by default) */
  doneDays: number;
  /** GitHub#471: the interface language as chosen in Settings (kept on this machine); 'zh' when nothing is set */
  uiLanguage: LangSetting;
  /** the language the window shows now ('auto' resolved against the system's preferred languages) */
  lang: Lang;
  /** GitHub#516: light / dark as chosen in Settings (kept on this machine); 'system' when nothing is set */
  uiTheme: ThemeSetting;
  /** what the window shows now ('system' resolved against the system's light / dark) */
  theme: Theme;
  /** the repository order set by dragging (GitHub#304; lower-cased `owner/name`, kept on this machine); empty = alphabetical */
  repoOrder: string[];
  /** GitHub#899: the repository of the last issue made from here (`owner/name`, kept on this machine); null = none yet */
  lastIssueRepo: string | null;
  /** who a new issue is handed to, as last chosen in the new-issue dialog (GitHub#245; kept on this machine) */
  newIssueHandoff: Handoff;
  /** open items carrying the "waiting for a human" label (`handBack.human`) in every source read completely so far (not shown since GitHub#251) */
  pendingCount: number;
  /** of those, the ones not yet seen: became pending while the window was not in front (= the Dock badge, GitHub#185) */
  unreadCount: number;
  /** launch at login: on / off, null = this platform cannot */
  launchAtLogin: boolean | null;
  /** GitHub#577: the system the app runs on, as the shell says it; null = not known (yet) — shown as on a Mac */
  desktopSystem: 'macos' | 'windows' | 'other' | null;
  /** GitHub#777: what this device can do, as the shell says it (crates/core/src/capabilities.rs); null = not said (an older
   *  shell, a test stand-in) — every part shown as before the list existed */
  capabilities: Capabilities | null;
  /** the system refused the latest notification (e.g. not allowed in System Settings); null = the latest one went out */
  notifyProblem: string | null;
  /** a notification was clicked: open this item's detail (`seq` changes on every click) */
  focus: { key: string; seq: number } | null;
  /** GitHub#397: the open detail tabs, in order (the board is the fixed home tab, not in this list) */
  tabs: TabInfo[];
  /** GitHub#397: the shell's "close" key was pressed (macOS: the menu's ⌘W); changes on every press, 0 = never */
  closeTabReq: number;
  /** the app updating itself (GitHub#184); null = this build does not */
  update: UpdateStatus | null;
  /** GitHub#229: changes not saved (refused) or not confirmed (no answer): the ones that need the user */
  editsNeedingAction: number;
  /** GitHub#357: ids of the changes a "重新发送" a person asked for is working on right now (their notices read as running) */
  editsResending: string[];
  /** GitHub#229: new issues being created, and their outcome until dismissed */
  creates: CreateJob[];
  /** GitHub#250: close / merge / autopilot / hand-back operations, oldest first (see shared/ops.ts) */
  ops: OpRecord[];
  /** GitHub#489: replies / edits / ticked boxes sent for the window, oldest first (see shared/sends.ts) */
  sends: SendRecord[];
  /** GitHub#559: presses of "建标签" (labels a button needs, created in a repository), oldest first (see shared/labelSetup.ts) */
  labelJobs: LabelJob[];
  /** GitHub#569: flow label names of one repository that differ from the shared ones (kept on this machine, shared/repoLabels.ts) */
  repoLabels: RepoLabels;
  /** GitHub#569: renames of a flow label (project settings → 「改名…」), oldest first (see shared/labelRename.ts) */
  renameJobs: RenameJob[];
  /** GitHub#569: projects whose daemon still checks a renamed label every round */
  renameWatches: RenameWatch[];
}

/** One configured Project, as the new-issue dialog weighs it for its default board (GitHub#231). */
export interface BoardRepoCount {
  /** the source key (= ProjectMeta.key once synced) */
  key: string;
  /** what the dialog calls it */
  title: string;
  /**
   * items on the board per lower-cased `owner/repo`, from its last complete read;
   * null = never read completely yet (unknown — not "none of this repository's items")
   */
  repos: Record<string, number> | null;
}

export interface BoardData {
  items: Item[];
  /** the Projects of the sources ticked in the view */
  projects: ProjectMeta[];
  /** GitHub#205: every configured Project, ticked or not (what a new issue may join) */
  allProjects?: ProjectMeta[];
  /** GitHub#231: every configured Project's items per repository (null = never read completely), whatever the view shows */
  boardRepos?: BoardRepoCount[];
  /**
   * GitHub#349: keys of the ticked sources whose relations are unknown (their snapshot was cached
   * before relations were read, and no full read succeeded since). Not "these have no relations".
   */
  relationsUnknown?: string[];
  /** GitHub#397: open tabs' items that `items` does not hold, or holds in an older copy than the tab's own check read (these win for the detail) */
  tabItems?: Item[];
}

/** GitHub#401: one Project the "从 GitHub 选" list offers */
export interface ProjectChoice {
  number: number;
  title: string;
  /** the Project's address, as "add source" takes it */
  url: string;
}

/** GitHub#401: the Projects of one owner (the account itself, or one organisation) */
export interface ChoiceGroup {
  owner: string;
  ownerType: 'org' | 'user';
  /** read whole (every page); false = `failure` says why, and `projects` is empty */
  ok: boolean;
  projects: ProjectChoice[];
  failure?: ReadFailure;
  /** more pages than are read: only the first ones are listed */
  truncated: boolean;
}

/** GitHub#401: what "从 GitHub 选" lists */
export interface ProjectChoices {
  /** false = nothing could be read (not even who is signed in): `failure` says why */
  ok: boolean;
  failure?: ReadFailure;
  viewer?: string;
  /** the account's own first, then each organisation */
  groups: ChoiceGroup[];
  /** the list of organisations could not be read: only the account's own Projects are there */
  orgsFailure?: ReadFailure;
  orgsTruncated?: boolean;
}
