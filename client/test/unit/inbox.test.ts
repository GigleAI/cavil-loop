// GitHub#752 — the table's 「收件箱」 and 「最近完成」 (data/inbox.ts) and the flat table they make
// (data/table.ts). The rules alone, each case with an input that tells a right implementation from a
// plausible wrong one: an item the view bar's switch would leave in but the panel's conditions leave out,
// a closed issue whose close reason is unknown next to a completed one, two items updated in the
// opposite order of their numbers, the same item pending and notified. The controller's side (which
// notification threads reach the window) is in test/unit/inbox-controller.test.ts.

import { describe, expect, it } from 'vitest';
import { doneList, inboxList, inboxNotes, inboxParts, mineScope, normalizeDoneDays, specialSlice, SLICE_DONE, SLICE_INBOX } from '../../src/data/inbox';
import { buildTable } from '../../src/data/table';
import { mineOnly } from '../../src/shared/filter';
import { DEFAULT_TABLE } from '../../src/shared/viewSettings';
import { DEFAULT_MINE_FILTER, type MineFilter } from '../../src/shared/uiPrefs';
import type { InboxThread, Item } from '../../src/shared/types';
import { item } from './helpers';

const ME = 'me';
const R = 'o/r';
const S = 'o/s';
const label = (name: string) => ({ name, color: 'ededed' });
const pending = (n: number, extra: Partial<Item> = {}, repo = R) => item(repo, n, { labels: [label('pending/human')], ...extra });
const human = () => 'pending/human';
const keys = (rows: { item: Item }[]) => rows.map((r) => r.item.key);
const pick = (p: Partial<MineFilter> = {}): MineFilter => ({ ...DEFAULT_MINE_FILTER, ...p });
const NOW = Date.parse('2026-11-28T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
const th = (key: string, reason = 'mention', at = NOW): InboxThread => ({ key, reason, updatedAt: at });

describe('the scope: the 「只看我的」 panel\'s conditions, whatever its switch', () => {
  const mine = pending(1, { author: ME });
  const assigned = pending(2, { author: 'x', assignees: ['Me'] });
  const others = pending(3, { author: 'x', assignees: ['y'] });
  const byAlice = pending(4, { author: 'alice' });
  const all = [mine, assigned, others, byAlice];

  it('the switch off makes no difference: the same items as the view bar with the switch on', () => {
    for (const p of [pick({ on: false }), pick({ on: true }), pick({ on: false, assignee: false }), pick({ on: false, author: false, authors: ['alice'] })]) {
      const want = mineOnly(all, { ...p, on: true }, ME).map((i) => i.key);
      expect(mineScope(all, p, ME).map((i) => i.key), JSON.stringify(p)).toEqual(want);
    }
    // did narrow: the switch's own "off" would have kept everything
    expect(mineScope(all, pick({ on: false }), ME).map((i) => i.number)).toEqual([1, 2]);
    expect(mineOnly(all, pick({ on: false }), ME)).toHaveLength(4);
  });

  it('only 我提出的 ticked: an item assigned to the account but opened by someone else is out; ticking 指派给我 brings it in; a picked author brings theirs', () => {
    expect(keys(inboxList(all, [], pick({ assignee: false }), ME, human))).toEqual([mine.key]);
    expect(keys(inboxList(all, [], pick(), ME, human)).sort()).toEqual([mine.key, assigned.key].sort());
    expect(keys(inboxList(all, [], pick({ authors: ['ALICE'] }), ME, human))).toContain(byAlice.key);
  });

  it('no signed-in account: both lists are empty (the switch\'s rule would have let everything through)', () => {
    expect(mineOnly(all, pick({ on: true }), null)).toHaveLength(4);
    expect(inboxList(all, [], pick(), null, human)).toEqual([]);
    expect(inboxList(all, [], pick(), '', human)).toEqual([]);
    const done = [item(R, 9, { author: ME, state: 'closed', stateReason: 'completed', updatedAt: daysAgo(1) })];
    expect(doneList(done, 7, NOW, pick(), ME).rows).toHaveLength(1);
    expect(doneList(done, 7, NOW, pick(), null)).toEqual({ rows: [], unknown: 0 });
  });
});

describe('收件箱', () => {
  it('pending items open and closed, each repository under its own label name; one without the label is out', () => {
    const open = pending(1, { author: ME });
    const closed = pending(2, { author: ME, state: 'closed', stateReason: 'completed' });
    const merged = pending(3, { author: ME, kind: 'pr', state: 'merged' });
    const renamed = item(S, 4, { author: ME, labels: [label('Needs-Me')] });
    const plain = item(R, 5, { author: ME });
    const got = inboxList([open, closed, merged, renamed, plain], [], pick(), ME, (repo) => (repo === S ? 'needs-me' : 'pending/human'));
    expect(keys(got).sort()).toEqual([open.key, closed.key, merged.key, renamed.key].sort());
    expect(got.every((r) => r.why === 'pending')).toBe(true);
  });

  it('a notification brings in an item without the label, with its reason; an item both pending and notified is one row, as pending', () => {
    const a = item(R, 1, { author: ME });
    const b = pending(2, { author: ME });
    const c = item(R, 3, { author: ME });
    const got = inboxList([a, b, c], [th(a.key, 'review_requested'), th(b.key, 'mention')], pick(), ME, human);
    expect(got.map((r) => [r.item.number, r.why]).sort()).toEqual([
      [1, 'review_requested'],
      [2, 'pending'],
    ]);
  });

  it('a notification for an item outside the scope stays out — and it was really there to bring in', () => {
    const othersIssue = item(R, 7, { author: 'alice' });
    const t = [th(othersIssue.key, 'mention')];
    expect(inboxList([othersIssue], t, pick(), ME, human)).toEqual([]);
    expect(keys(inboxList([othersIssue], t, pick({ authors: ['alice'] }), ME, human))).toEqual([othersIssue.key]);
  });

  it('a notification for an item the search left out (not in the list handed in) does not come back', () => {
    const a = item(R, 1, { author: ME });
    expect(inboxList([], [th(a.key)], pick(), ME, human)).toEqual([]);
    expect(inboxList([a], [th(a.key)], pick(), ME, human)).toHaveLength(1);
  });

  it('newest update first, whatever the numbers; the same time by key', () => {
    const older = pending(1, { author: ME, updatedAt: '2026-11-20T00:00:00Z' });
    const newer = pending(2, { author: ME, updatedAt: '2026-11-27T00:00:00Z' });
    const tieA = pending(3, { author: ME, updatedAt: '2026-11-25T00:00:00Z' });
    const tieB = pending(4, { author: ME, updatedAt: '2026-11-25T00:00:00Z' });
    expect(inboxList([older, tieB, newer, tieA], [], pick(), ME, human).map((r) => r.item.number)).toEqual([2, 3, 4, 1]);
  });
});

describe('最近完成', () => {
  const mk = (n: number, extra: Partial<Item>) => item(R, n, { author: ME, updatedAt: daysAgo(1), ...extra });

  it('only issues closed as completed and merged pull requests; not planned, duplicate, a PR closed unmerged, open items are out', () => {
    const list = [
      mk(1, { state: 'closed', stateReason: 'completed' }),
      mk(2, { kind: 'pr', state: 'merged' }),
      mk(3, { state: 'closed', stateReason: 'not_planned' }),
      mk(4, { state: 'closed', stateReason: 'duplicate' }),
      mk(5, { kind: 'pr', state: 'closed' }),
      mk(6, { state: 'open' }),
      mk(7, { kind: 'pr', state: 'open' }),
    ];
    const got = doneList(list, 7, NOW, pick(), ME);
    expect(got.rows.map((r) => r.item.number).sort()).toEqual([1, 2]);
    expect(got.unknown).toBe(0);
  });

  it('a closed issue whose close reason is not known is not done: it is only counted (in range and in scope only)', () => {
    const list = [
      mk(1, { state: 'closed', stateReason: 'completed' }),
      mk(2, { state: 'closed', stateReason: null }),
      mk(3, { state: 'closed', stateReason: null, updatedAt: daysAgo(30) }),
      mk(4, { state: 'closed', stateReason: null, author: 'x' }),
    ];
    const got = doneList(list, 7, NOW, pick(), ME);
    expect(got.rows.map((r) => r.item.number)).toEqual([1]);
    expect(got.unknown).toBe(1);
    // read again with its reason: it moves in, or stays out and is no longer counted
    expect(doneList([list[0], { ...list[1], stateReason: 'completed' }], 7, NOW, pick(), ME)).toMatchObject({ unknown: 0 });
    expect(doneList([list[0], { ...list[1], stateReason: 'completed' }], 7, NOW, pick(), ME).rows).toHaveLength(2);
    expect(doneList([list[0], { ...list[1], stateReason: 'not_planned' }], 7, NOW, pick(), ME)).toMatchObject({ unknown: 0, rows: [{ item: list[0] }] });
  });

  it('the days decide by the update time: 7 keeps a 6-day-old one and drops an 8-day-old one; 30 keeps both; an unreadable time is never recent', () => {
    const six = mk(1, { kind: 'pr', state: 'merged', updatedAt: daysAgo(6) });
    const eight = mk(2, { kind: 'pr', state: 'merged', updatedAt: daysAgo(8) });
    const broken = mk(3, { kind: 'pr', state: 'merged', updatedAt: 'not a time' });
    expect(doneList([six, eight, broken], 7, NOW, pick(), ME).rows.map((r) => r.item.number)).toEqual([1]);
    expect(doneList([six, eight, broken], 30, NOW, pick(), ME).rows.map((r) => r.item.number)).toEqual([1, 2]);
    // a value out of range is the default (7)
    expect(doneList([six, eight], 0, NOW, pick(), ME).rows).toHaveLength(1);
  });

  it('newest update first', () => {
    const a = mk(1, { kind: 'pr', state: 'merged', updatedAt: daysAgo(3) });
    const b = mk(2, { kind: 'pr', state: 'merged', updatedAt: daysAgo(1) });
    expect(doneList([a, b], 7, NOW, pick(), ME).rows.map((r) => r.item.number)).toEqual([2, 1]);
  });
});

describe('the days as saved or typed', () => {
  it('a whole number from 1 to 365; anything else is 7', () => {
    for (const v of [1, 7, 30, 365]) expect(normalizeDoneDays(v)).toBe(v);
    for (const v of [0, 366, -1, 2.5, '7', null, undefined, NaN, {}]) expect(normalizeDoneDays(v), String(v)).toBe(7);
  });
});

describe('the flat table', () => {
  const settings = { ...DEFAULT_TABLE, groupBy: 'iteration' as const, hierarchy: true, sort: { field: 'number' as const, dir: 'asc' as const } };

  it('the picked list alone, in its order, no sub-issue under its parent; GitHub#773: a PR under its issue of the same group (PRs under issues on), every row at the top level with it off', () => {
    const parent = pending(1, { author: ME, updatedAt: '2026-11-20T00:00:00Z' });
    const child = pending(2, { author: ME, parent: parent.key, updatedAt: '2026-11-27T00:00:00Z' });
    const pr = pending(3, { author: ME, kind: 'pr', refIssues: [parent.key], updatedAt: '2026-11-25T00:00:00Z' });
    const other = item(S, 4, { author: ME });
    const all = [parent, child, pr, other];
    const rows = inboxList(all, [th(other.key, 'assign', 1)], pick(), ME, human);
    const table = buildTable(all, [], { ...settings, slice: SLICE_INBOX }, '2026-11-28', true, [], all, [], true, { kind: 'inbox', rows });
    expect(table.flat).toBe('inbox');
    expect(table.slice).toBe(SLICE_INBOX);
    // GitHub#768: two groups, 待我处理 then GitHub 通知
    expect(table.groups.map((g) => g.key)).toEqual(['flat:inbox:pending', 'flat:inbox:notified']);
    // the block of #1 and its PR #3 is placed by its newest row (#3, the 25th), after #2 (the 27th)
    expect(table.groups[0].rows.map((r) => [r.item.number, r.depth, r.under, r.carried])).toEqual([
      [2, 0, null, false],
      [1, 0, null, false],
      [3, 1, parent.key, false],
    ]);
    // PRs under issues off: the list as it is, every row at the top level
    const off = buildTable(all, [], { ...settings, slice: SLICE_INBOX }, '2026-11-28', false, [], all, [], true, { kind: 'inbox', rows });
    expect(off.groups[0].rows.map((r) => [r.item.number, r.depth, r.under])).toEqual([
      [2, 0, null],
      [3, 0, null],
      [1, 0, null],
    ]);
    expect(table.groups[1].rows.map((r) => [r.item.number, r.depth, r.under, r.why])).toEqual([[4, 0, null, 'assign']]);
    expect(table.groups[0].rows.every((r) => r.why === undefined)).toBe(true);
    expect(table.itemCount).toBe(4);
    // the repository list on the left is still counted from every item
    expect(table.slices?.map((s) => [s.value, s.count])).toEqual([
      [R, 3],
      [S, 1],
    ]);
    // did differ: the same items laid out normally nest the sub-issue and the PR
    const normal = buildTable(all, [], { ...settings, slice: null }, '2026-11-28', true, [], all, [], false);
    expect(normal.groups.flatMap((g) => g.rows).some((r) => r.depth > 0)).toBe(true);
  });

  it('GitHub#768: 收件箱 in two parts — 2 pending, 2 only notified, 1 both: the number is 3, the dot is on, the item with both is in 待我处理 only', () => {
    const p1 = pending(1, { author: ME, updatedAt: '2026-11-21T00:00:00Z' });
    const p2 = pending(2, { author: ME, updatedAt: '2026-11-26T00:00:00Z' });
    const both = pending(3, { author: ME, updatedAt: '2026-11-23T00:00:00Z' });
    const n1 = item(R, 4, { author: ME, updatedAt: '2026-11-27T00:00:00Z' });
    const n2 = item(S, 5, { author: ME, updatedAt: '2026-11-22T00:00:00Z' });
    const all = [p1, p2, both, n1, n2];
    const rows = inboxList(all, [th(n1.key, 'mention'), th(n2.key, 'review_requested'), th(both.key, 'mention')], pick(), ME, human);
    const parts = inboxParts(rows);
    expect(parts.pending.map((r) => r.item.number)).toEqual([2, 3, 1]);
    expect(parts.notified.map((r) => [r.item.number, r.why])).toEqual([
      [4, 'mention'],
      [5, 'review_requested'],
    ]);
    const table = buildTable(all, [], { ...settings, slice: SLICE_INBOX }, '2026-11-28', true, [], all, [], true, { kind: 'inbox', rows });
    expect(table.groups.map((g) => [g.key, g.title, g.rows.map((r) => r.item.number), g.countless ?? false])).toEqual([
      ['flat:inbox:pending', '待我处理', [2, 3, 1], false],
      ['flat:inbox:notified', 'GitHub 通知', [4, 5], true],
    ]);
    // every row once: the item with both is not repeated under the notifications
    expect(table.groups.flatMap((g) => g.rows.map((r) => r.item.number)).sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it('GitHub#841: a 待我处理 row carries the pending label to leave out, as its own repository names it; a notified row, an issue brought along by its PR and a 最近完成 row carry none', () => {
    // o/s calls it "Needs-Me" (configured as "needs-me ", other case and a space): the label on the item, not the configured spelling
    const name = (repo: string) => (repo === S ? 'needs-me ' : 'pending/human');
    const r1 = pending(1, { author: ME, updatedAt: '2026-11-20T00:00:00Z' });
    const s2 = item(S, 2, { author: ME, labels: [label('Needs-Me'), label('bug')], updatedAt: '2026-11-21T00:00:00Z' });
    // someone else's issue carrying the label: out of 「只看我的」, brought along under my pending PR
    const theirs = pending(3, { author: 'alice', updatedAt: '2026-11-19T00:00:00Z' });
    const pr = pending(4, { author: ME, kind: 'pr', refIssues: [theirs.key], updatedAt: '2026-11-22T00:00:00Z' });
    // notified, and carrying o/s's label under R's spelling — still not a pending row of R
    const n5 = item(R, 5, { author: ME, labels: [label('Needs-Me')], updatedAt: '2026-11-23T00:00:00Z' });
    const all = [r1, s2, theirs, pr, n5];
    const rows = inboxList(all, [th(n5.key, 'mention')], pick(), ME, name);
    expect(rows.map((r) => [r.item.number, r.why, r.hideLabel])).toEqual([
      [5, 'mention', undefined],
      [4, 'pending', 'pending/human'],
      [2, 'pending', 'needs-me '],
      [1, 'pending', 'pending/human'],
    ]);
    const table = buildTable(all, [], { ...settings, slice: SLICE_INBOX }, '2026-11-28', true, [], all, [], true, { kind: 'inbox', rows });
    expect(table.groups.map((g) => [g.key, g.rows.map((r) => [r.item.number, r.carried, r.hideLabel])])).toEqual([
      [
        'flat:inbox:pending',
        [
          [3, true, undefined],
          [4, false, 'pending/human'],
          [2, false, 'needs-me '],
          [1, false, 'pending/human'],
        ],
      ],
      ['flat:inbox:notified', [[5, false, undefined]]],
    ]);
    // the brought-along issue did carry the label: it is shown, not left out
    expect(theirs.labels.map((l) => l.name)).toEqual(['pending/human']);
    // PRs under issues off: the same labels to leave out, row by row
    const off = buildTable(all, [], { ...settings, slice: SLICE_INBOX }, '2026-11-28', false, [], all, [], true, { kind: 'inbox', rows });
    expect(off.groups[0].rows.map((r) => [r.item.number, r.hideLabel])).toEqual([
      [4, 'pending/human'],
      [2, 'needs-me '],
      [1, 'pending/human'],
    ]);
    const d = pending(9, { author: ME, kind: 'pr', state: 'merged', updatedAt: daysAgo(1) });
    const done = buildTable([d], [], { ...settings, slice: SLICE_DONE }, '2026-11-28', true, [], [d], [], true, { kind: 'done', rows: doneList([d], 7, NOW, pick(), ME).rows });
    expect(done.groups[0].rows.map((r) => [r.item.number, r.hideLabel])).toEqual([[9, undefined]]);
  });

  it('GitHub#768: only notifications — the number is 0 and only the GitHub 通知 group shows; nothing — no group at all; 最近完成 stays one group', () => {
    const n1 = item(R, 4, { author: ME });
    const rows = inboxList([n1], [th(n1.key)], pick(), ME, human);
    expect(inboxParts(rows).pending).toHaveLength(0);
    expect(inboxParts(rows).notified).toHaveLength(1);
    const only = buildTable([n1], [], { ...settings, slice: SLICE_INBOX }, '2026-11-28', true, [], [n1], [], true, { kind: 'inbox', rows });
    expect(only.groups.map((g) => g.key)).toEqual(['flat:inbox:notified']);
    const none = buildTable([n1], [], { ...settings, slice: SLICE_INBOX }, '2026-11-28', true, [], [n1], [], true, { kind: 'inbox', rows: [] });
    expect(none.groups).toEqual([]);
    expect(none.itemCount).toBe(0);
    const d = item(R, 9, { author: ME, kind: 'pr', state: 'merged' });
    const done = buildTable([d], [], { ...settings, slice: SLICE_DONE }, '2026-11-28', true, [], [d], [], true, { kind: 'done', rows: [{ item: d, why: null }] });
    expect(done.groups.map((g) => [g.key, g.countless ?? false])).toEqual([['flat:done', false]]);
  });

  it('a saved special slice without its list (an older caller) is "all repositories", never a repository named @inbox', () => {
    const all = [pending(1), item(S, 2)];
    const table = buildTable(all, [], { ...settings, groupBy: 'none', slice: SLICE_DONE }, '2026-11-28', false, [], all);
    expect(table.flat).toBeUndefined();
    expect(table.itemCount).toBe(2);
  });

  it('the two saved values; a repository name is never one of them', () => {
    expect(specialSlice(SLICE_INBOX)).toBe('inbox');
    expect(specialSlice(SLICE_DONE)).toBe('done');
    expect(specialSlice('o/r')).toBeNull();
    expect(specialSlice(null)).toBeNull();
  });
});

describe('GitHub#768: what the line above 收件箱 says about the notifications', () => {
  const base = { githubActivity: true, githubApp: false, inboxRead: true, problem: null as string | null };
  it('not read at all: the setting off, a GitHub App sign-in, never read whole (refused or not) — a note, nothing stale', () => {
    expect(inboxNotes({ ...base, githubActivity: false, problem: 'x' })).toEqual({ note: '设置里关掉了「也提醒 GitHub 上和我有关的新动态」', stale: null });
    expect(inboxNotes({ ...base, githubApp: true })).toEqual({ note: '用 GitHub App 方式登录时读不了 GitHub 通知', stale: null });
    expect(inboxNotes({ ...base, inboxRead: false })).toEqual({ note: '还没读到 GitHub 通知', stale: null });
    expect(inboxNotes({ ...base, inboxRead: false, problem: 'Forbidden' })).toEqual({ note: 'GitHub 拒绝读取通知（Forbidden）', stale: null });
  });
  it('read before, refused now: no "not included" note — the reason, as stale; read and no refusal: nothing', () => {
    expect(inboxNotes({ ...base, problem: 'Forbidden' })).toEqual({ note: null, stale: 'Forbidden' });
    expect(inboxNotes(base)).toEqual({ note: null, stale: null });
  });
});

// GitHub#773: in 收件箱 a PR goes under its issue; an issue that is not listed itself is brought along (faded,
// not counted, not numbered), once for the whole 收件箱 — in 待我处理 when any of its PRs is there.
describe('GitHub#773: 收件箱 brings a listed PR\'s issue along', () => {
  const settings = { ...DEFAULT_TABLE, groupBy: 'iteration' as const, hierarchy: true, sort: { field: 'number' as const, dir: 'asc' as const } };
  const at = (d: number) => `2026-11-${String(d).padStart(2, '0')}T00:00:00Z`;
  /** an issue not of mine (so never listed itself) that GitHub links to these PRs */
  const issueOf = (n: number, prs: Item[], extra: Partial<Item> = {}) =>
    item(R, n, { author: 'x', linkedPrs: prs.map((p) => ({ key: p.key, repo: p.repo, number: p.number, url: p.url, state: p.state })), ...extra });
  const pr = (n: number, d: number, extra: Partial<Item> = {}) => item(R, n, { kind: 'pr', author: ME, updatedAt: at(d), ...extra });
  const inbox = (all: Item[], threads: InboxThread[] = [], nest = true, from: Item[] = all) => {
    const rows = inboxList(from, threads, pick(), ME, human);
    const table = buildTable(from, [], { ...settings, slice: SLICE_INBOX }, '2026-11-28', nest, [], all, [], false, { kind: 'inbox', rows });
    return { rows, table, parts: inboxParts(rows) };
  };
  /** each group: [key, [number, depth, under number | null, carried, why]] */
  const shape = (table: ReturnType<typeof buildTable>) =>
    table.groups.map((g) => [g.key, g.rows.map((r) => [r.item.number, r.depth, r.under === null ? null : Number(r.under.split('#')[1]), r.carried, r.why ?? null])]);
  const P = 'flat:inbox:pending';
  const N = 'flat:inbox:notified';

  it('a pending PR whose issue is not listed: the issue above it, carried, the PR under it; the number counts the PR only', () => {
    const p = pr(10, 25, { labels: [label('pending/human')] });
    const i = issueOf(1, [p], { updatedAt: at(2) });
    const { table, parts } = inbox([i, p]);
    expect(shape(table)).toEqual([[P, [[1, 0, null, true, null], [10, 1, 1, false, null]]]]);
    expect(parts.pending).toHaveLength(1);
    expect(table.carriedCount).toBe(1);
    expect(table.itemCount).toBe(1);
  });

  it('the link read only from the PR\'s description (Refs #N) brings the issue along the same way', () => {
    const i = item(R, 1, { author: 'x', linkedPrs: [] });
    const p = pr(10, 25, { labels: [label('pending/human')], refIssues: [i.key] });
    expect(shape(inbox([i, p]).table)).toEqual([[P, [[1, 0, null, true, null], [10, 1, 1, false, null]]]]);
  });

  it('PRs under issues off: the PR alone, as before', () => {
    const p = pr(10, 25, { labels: [label('pending/human')] });
    const i = issueOf(1, [p]);
    const { table } = inbox([i, p], [], false);
    expect(shape(table)).toEqual([[P, [[10, 0, null, false, null]]]]);
    expect(table.carriedCount).toBe(0);
  });

  it('the issue is in no source (or left out, e.g. parked and hidden): the PR alone', () => {
    const p = pr(10, 25, { labels: [label('pending/human')] });
    const i = issueOf(1, [p]);
    // the PR's description names an issue no source holds; GitHub's link is on an issue left out of `all`
    const q = pr(11, 24, { labels: [label('pending/human')], refIssues: [`${R.toLowerCase()}#99`] });
    expect(shape(inbox([p, q], [], true, [i, p, q]).table)).toEqual([[P, [[10, 0, null, false, null], [11, 0, null, false, null]]]]);
  });

  it('two PRs of one issue in 待我处理: the issue once, both PRs under it newest first', () => {
    const a = pr(10, 22, { labels: [label('pending/human')] });
    const b = pr(11, 26, { labels: [label('pending/human')] });
    const i = issueOf(1, [a, b]);
    expect(shape(inbox([i, a, b]).table)).toEqual([[P, [[1, 0, null, true, null], [11, 1, 1, false, null], [10, 1, 1, false, null]]]]);
  });

  it('the block is placed by its listed rows: an issue brought along that was updated last does not move it up', () => {
    const q = pending(5, { author: ME, updatedAt: at(26) });
    const p = pr(10, 25, { labels: [label('pending/human')] });
    const i = issueOf(1, [p], { updatedAt: at(28) });
    // by every row of the block it would come first (the 28th); by its listed row (the 25th) it comes after #5
    expect(shape(inbox([q, i, p]).table)).toEqual([[P, [[5, 0, null, false, null], [1, 0, null, true, null], [10, 1, 1, false, null]]]]);
  });

  it('the issue listed in the other group: not brought along again, the PR stays on its own in its group', () => {
    const p = pr(10, 25);
    const i = pending(1, { author: ME, updatedAt: at(20), linkedPrs: [{ key: p.key, repo: p.repo, number: p.number, url: p.url, state: p.state }] });
    const { table } = inbox([i, p], [th(p.key, 'review_requested')]);
    expect(shape(table)).toEqual([
      [P, [[1, 0, null, false, null]]],
      [N, [[10, 0, null, false, 'review_requested']]],
    ]);
    expect(table.carriedCount).toBe(0);
  });

  it('two PRs of one issue split between the groups: the issue once, in 待我处理; the notified PR on its own; the counts unchanged', () => {
    const a = pr(10, 24, { labels: [label('pending/human')] });
    const b = pr(11, 27);
    const i = issueOf(1, [a, b]);
    const { table, parts } = inbox([i, a, b], [th(b.key, 'review_requested')]);
    // brought along group by group, the issue would also head the notified group
    expect(shape(table)).toEqual([
      [P, [[1, 0, null, true, null], [10, 1, 1, false, null]]],
      [N, [[11, 0, null, false, 'review_requested']]],
    ]);
    expect(table.groups.flatMap((g) => g.rows).filter((r) => r.item.key === i.key)).toHaveLength(1);
    expect([parts.pending.length, parts.notified.length]).toEqual([1, 1]);
    expect(table.carriedCount).toBe(1);

    // the pending PR leaves 收件箱 (its label taken off): the issue moves to the notified group, over that PR
    const a2 = { ...a, labels: [] };
    expect(shape(inbox([i, a2, b], [th(b.key, 'review_requested')]).table)).toEqual([[N, [[1, 0, null, true, null], [11, 1, 1, false, 'review_requested']]]]);
    // both leave: the issue is gone too
    expect(inbox([i, a2, b]).table.groups).toEqual([]);
  });

  it('PR #775 review round 1: a PR linked to two issues keeps the one 收件箱 read for it — on its own when that issue is in the other group, even after another PR brings its second issue into its group', () => {
    const p = pr(10, 26, { labels: [label('pending/human')] });
    const q = pr(11, 25);
    const r = pr(12, 24);
    const link = (x: Item) => ({ key: x.key, repo: x.repo, number: x.number, url: x.url, state: x.state });
    // A is newer than B, so R's issue is A; P brings A into 待我处理
    const a = item(R, 1, { author: 'x', updatedAt: at(28), linkedPrs: [link(p), link(r)] });
    const b = item(R, 2, { author: 'x', updatedAt: at(27), linkedPrs: [link(q), link(r)] });
    const mention = (...xs: Item[]) => xs.map((x) => th(x.key, 'mention'));
    // Q not in 收件箱 yet: R alone under the notifications
    expect(shape(inbox([a, b, p, q, r], mention(r)).table)).toEqual([
      [P, [[1, 0, null, true, null], [10, 1, 1, false, null]]],
      [N, [[12, 0, null, false, 'mention']]],
    ]);
    // Q comes in and brings B along: R still on its own (nesting group by group put it under B)
    expect(shape(inbox([a, b, p, q, r], mention(q, r)).table)).toEqual([
      [P, [[1, 0, null, true, null], [10, 1, 1, false, null]]],
      [N, [[2, 0, null, true, null], [11, 1, 2, false, 'mention'], [12, 0, null, false, 'mention']]],
    ]);
    // P leaves: A now goes to the notifications with R under it; Q stays under B
    const p2 = { ...p, labels: [] };
    expect(shape(inbox([a, b, p2, q, r], mention(q, r)).table)).toEqual([
      [N, [[2, 0, null, true, null], [11, 1, 2, false, 'mention'], [1, 0, null, true, null], [12, 1, 1, false, 'mention']]],
    ]);
  });

  it('only a notified PR: the issue is brought into GitHub 通知', () => {
    const p = pr(10, 25);
    const i = issueOf(1, [p]);
    expect(shape(inbox([i, p], [th(p.key, 'mention')]).table)).toEqual([[N, [[1, 0, null, true, null], [10, 1, 1, false, 'mention']]]]);
  });

  it('最近完成 is unchanged: a merged PR stays on its own, its issue not brought along', () => {
    const p = pr(10, 27, { state: 'merged' });
    const i = issueOf(1, [p]);
    const done = doneList([i, p], 7, NOW, pick(), ME);
    const table = buildTable([i, p], [], { ...settings, slice: SLICE_DONE }, '2026-11-28', true, [], [i, p], [], false, { kind: 'done', rows: done.rows });
    expect(shape(table)).toEqual([['flat:done', [[10, 0, null, false, null]]]]);
  });
});
