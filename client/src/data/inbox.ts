// GitHub#752 — the table's 「收件箱」 and 「最近完成」: two flat lists at the top of its left column, newest
// update first. Pure (callers pass `now`), shared by the renderer and the tests.
//
// The rules (the design confirmed on GitHub#752):
//   - both lists hold only what concerns the account, by the conditions of the 「只看我的」 panel — the same
//     function the view bar's switch uses (`mineOnly`), whether that switch is on or not. No signed-in
//     account known: nothing is listed (unknown is not "every item", and not "nothing of mine");
//   - 收件箱 = the items carrying the pending label (each repository's own name, `isPending`, the rule the
//     reminders go by), open or closed, plus the items of GitHub's notification inbox that are unread there,
//     whose reason is one the reminders count (`REASONS`), that are in a data source and that were not opened
//     in the app since their last activity (the controller hands those threads over). One row per item;
//   - 最近完成 = issues closed as completed and merged pull requests, updated within the last N days (N set
//     on this machine, 7 by default). A closed issue whose close reason was not read is not counted as done:
//     it is only counted, so the list can say how many it leaves out;
//   - what the search box and 「显示稍后处理」 leave out stays out: callers pass the items after those.
//
// GitHub#768: 收件箱 is shown in two parts (`inboxParts`) — 待我处理 (the pending label: what the left column's
// number counts) and GitHub 通知 (there only for a notification: a dot next to the number, never counted). Both
// come from the one list, so the number, the dot and the two groups cannot disagree.
//
// GitHub#773: the table shows 收件箱's PRs under their issues, an issue not listed itself brought along as context
// (`inboxNest` in data/table.ts). That is layout only: this list, and so the number and the dot, never holds it.

import type { HandBackLabels, InboxThread, Item } from '../shared/types';
import type { MineFilter } from '../shared/uiPrefs';
import { mineOnly } from '../shared/filter';
import { DEFAULT_PENDING_LABEL, isPending } from './pending';
import { parkedKeys } from './flowTally';
import { handBackFor, type RepoLabels } from '../shared/repoLabels';
import { t } from '../shared/i18n';

/** The table's saved slice for each list. A repository's name always has a "/", these never do. */
export const SLICE_INBOX = '@inbox';
export const SLICE_DONE = '@done';

export type SpecialSlice = 'inbox' | 'done';

export function specialSlice(slice: string | null | undefined): SpecialSlice | null {
  return slice === SLICE_INBOX ? 'inbox' : slice === SLICE_DONE ? 'done' : null;
}

/** 「最近完成」's days: the default, and the range a typed number must be in. */
export const DONE_DAYS_DEFAULT = 7;
export const DONE_DAYS_MIN = 1;
export const DONE_DAYS_MAX = 365;
/** the choices offered next to 「自定义…」 */
export const DONE_DAYS_CHOICES: readonly number[] = [1, 3, 7, 14, 30];

/** A saved or sent number of days: a whole number in range, anything else is the default. */
export function normalizeDoneDays(raw: unknown): number {
  return validDoneDays(raw) ? raw : DONE_DAYS_DEFAULT;
}

export function validDoneDays(raw: unknown): raw is number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= DONE_DAYS_MIN && raw <= DONE_DAYS_MAX;
}

export type { InboxThread };

/** One row of a list: the item, and why it is in the inbox ('pending' = the label; else the notification's reason; null = 最近完成). */
export interface Listed {
  item: Item;
  why: 'pending' | string | null;
  /**
   * GitHub#841: in 收件箱 by the pending label — that label's name, as this item's repository names it. The table
   * leaves it out of the row's labels cell in every grouping of 收件箱 (GitHub#850): the row is listed because of it.
   * Absent for every other row (a notified row, an issue brought along by its PR — even one carrying the label).
   */
  hideLabel?: string;
}

/** Newest update first; the same time by key, so a list never reorders between two renders. */
export function newestFirst<T extends { item: Item }>(a: T, b: T): number {
  if (a.item.updatedAt !== b.item.updatedAt) return a.item.updatedAt > b.item.updatedAt ? -1 : 1;
  return a.item.key < b.item.key ? -1 : a.item.key > b.item.key ? 1 : 0;
}

/** The 「只看我的」 panel's conditions, applied whether the switch is on or not; no account = nothing. */
export function mineScope(items: readonly Item[], pick: MineFilter, viewer: string | null): Item[] {
  if (viewer === null || viewer === '') return [];
  return mineOnly([...items], { ...pick, on: true }, viewer);
}

/**
 * 收件箱. `items`: what the search and the parked switch leave (open and closed); `threads`: the unread
 * notification threads still to be looked at; `pendingLabel`: the pending label of an item's repository.
 */
export function inboxList(
  items: readonly Item[],
  threads: readonly InboxThread[],
  pick: MineFilter,
  viewer: string | null,
  pendingLabel: (repo: string) => string,
): Listed[] {
  const why = new Map<string, string>();
  for (const th of threads) if (!why.has(th.key)) why.set(th.key, th.reason);
  const out: Listed[] = [];
  for (const it of mineScope(items, pick, viewer)) {
    const label = pendingLabel(it.repo);
    if (isPending(it, label)) out.push({ item: it, why: 'pending', hideLabel: label });
    else {
      const r = why.get(it.key);
      if (r) out.push({ item: it, why: r });
    }
  }
  return out.sort(newestFirst);
}

/**
 * GitHub#778: 收件箱's 待我处理 over everything the board holds — the number a phone's app icon shows (the shell's
 * list says so, `inboxBadge`). The table's 收件箱 number with the same rules (`inboxList`, `inboxParts`, the parked
 * switch through `parkedKeys`), only without a search: the icon cannot know what the window searched for.
 */
export function waitingOnMe(
  items: readonly Item[],
  s: { mineFilter: MineFilter; viewer: string | null; handBack: HandBackLabels; repoLabels: RepoLabels; showParked: boolean },
): number {
  const labels = { handBack: s.handBack, repoLabels: s.repoLabels };
  const parked = s.showParked ? new Set<string>() : parkedKeys(items, s.handBack.later, (repo) => handBackFor(labels, repo).later);
  const shown = parked.size ? items.filter((it) => !parked.has(it.key)) : items;
  return inboxParts(inboxList(shown, [], s.mineFilter, s.viewer, (repo) => handBackFor(labels, repo).human.trim() || DEFAULT_PENDING_LABEL)).pending.length;
}

/** GitHub#768: 收件箱 split by why a row is there, each part in the list's order. */
export function inboxParts(list: readonly Listed[]): { pending: Listed[]; notified: Listed[] } {
  const pending: Listed[] = [];
  const notified: Listed[] = [];
  for (const l of list) (l.why === 'pending' ? pending : notified).push(l);
  return { pending, notified };
}

/**
 * GitHub#768: what the line above 收件箱 says about GitHub's notifications. `note` = they are not in it at all, and
 * why (the setting off, a GitHub App's sign-in, never read whole yet); `stale` = GitHub refused the latest read
 * (its words) after one succeeded — what that read found stays listed (a failed read changes nothing, the
 * controller's rule), so the line says the notifications are the last read's. A read that failed otherwise
 * (network, GitHub's error) says nothing: the next round reads again, about a minute later.
 */
export function inboxNotes(s: { githubActivity: boolean; githubApp: boolean; inboxRead: boolean; problem: string | null }): { note: string | null; stale: string | null } {
  if (!s.githubActivity) return { note: t('设置里关掉了「也提醒 GitHub 上和我有关的新动态」'), stale: null };
  if (s.githubApp) return { note: t('用 GitHub App 方式登录时读不了 GitHub 通知'), stale: null };
  if (!s.inboxRead) return { note: s.problem ? t('GitHub 拒绝读取通知（{why}）', { why: s.problem }) : t('还没读到 GitHub 通知'), stale: null };
  return { note: null, stale: s.problem };
}

/** 最近完成, and how many closed issues in the same range were left out because their close reason is not known. */
export function doneList(items: readonly Item[], days: number, now: number, pick: MineFilter, viewer: string | null): { rows: Listed[]; unknown: number } {
  const since = now - normalizeDoneDays(days) * 86_400_000;
  const rows: Listed[] = [];
  let unknown = 0;
  for (const it of mineScope(items, pick, viewer)) {
    // an unreadable time is not "recent"
    if (!(Date.parse(it.updatedAt) >= since)) continue;
    if (it.kind === 'pr') {
      if (it.state === 'merged') rows.push({ item: it, why: null });
    } else if (it.state !== 'open') {
      if (it.stateReason === 'completed') rows.push({ item: it, why: null });
      else if (it.stateReason === null) unknown++;
    }
  }
  return { rows: rows.sort(newestFirst), unknown };
}
