// GitHub#840: the table's 「收件箱」, 「最近完成」 and 「全部」 each keep a grouping of their own, and a new grouping by
// priority — the labels named `priority/…`. Run through the real `buildTable` (the one the window calls) with lists
// made by the real `inboxList` / `doneList`; the expected groups / rows are written out here.

import { describe, expect, it } from 'vitest';
import { doneList, inboxList, SLICE_DONE, SLICE_INBOX } from '../../src/data/inbox';
import { buildTable, naturalCompare, priorityLabels } from '../../src/data/table';
import { DEFAULT_LISTS, DEFAULT_TABLE, DEFAULT_VIEW, isValidView, normalizeView } from '../../src/shared/viewSettings';
import { DEFAULT_MINE_FILTER } from '../../src/shared/uiPrefs';
import type { InboxThread, Item, TableSettings } from '../../src/shared/types';
import { item } from './helpers';

const ME = 'me';
const R = 'o/r';
const S = 'o/s';
const TODAY = '2026-11-28';
const NOW = Date.parse('2026-11-28T12:00:00Z');
const at = (d: number) => `2026-11-${String(d).padStart(2, '0')}T00:00:00Z`;
const lab = (name: string, color = 'ededed') => ({ name, color });
const HUMAN = lab('pending/human');
const human = () => 'pending/human';
const th = (key: string, reason = 'mention'): InboxThread => ({ key, reason, updatedAt: NOW });
const T = (patch: Partial<TableSettings> = {}): TableSettings => ({ ...DEFAULT_TABLE, groupBy: 'iteration', hierarchy: true, sort: { field: 'number', dir: 'asc' }, ...patch });
const linked = (prs: Item[]) => prs.map((p) => ({ key: p.key, repo: p.repo, number: p.number, url: p.url, state: p.state }));

/** 收件箱 as the window builds it, grouped `inbox` */
function inbox(all: Item[], threads: InboxThread[], by: TableSettings['lists']['inbox'], nest = true) {
  const rows = inboxList(all, threads, DEFAULT_MINE_FILTER, ME, human);
  return buildTable(all, [], T({ slice: SLICE_INBOX, lists: { ...DEFAULT_LISTS, inbox: by } }), TODAY, nest, [], all, [], false, { kind: 'inbox', rows });
}
/** each group: [key, head count (rows not brought along), [number, depth, under number | null, carried, why]] */
const shape = (table: ReturnType<typeof buildTable>) =>
  table.groups.map((g) => [
    g.key,
    g.rows.filter((r) => !r.carried).length,
    g.rows.map((r) => [r.item.number, r.depth, r.under === null ? null : Number(r.under.split('#')[1]), r.carried, r.why ?? null]),
  ]);

describe('GitHub#840: which labels are a priority, and the groups they make', () => {
  it('labels named priority/… (any case) only; the same name in two repositories is one group; p2 before p10; 无优先级 right before p2 (GitHub#851); two labels = two groups', () => {
    const a = item(R, 1, { labels: [lab('priority/p10'), lab('bug')] });
    const b = item(S, 2, { labels: [lab('Priority/P2', 'b60205')] });
    const c = item(R, 3, { labels: [lab('priority/p2', 'aaaaaa')] });
    const d = item(R, 4, { labels: [lab('p0'), lab('high-priority/x'), lab('priority')] });
    const e = item(R, 5, { labels: [lab('priority/p0'), lab('priority/p2')] });
    expect(priorityLabels(d)).toEqual([]);
    expect(priorityLabels(b).map((l) => l.name)).toEqual(['Priority/P2']);
    const t = buildTable([a, b, c, d, e], [], T({ groupBy: 'priority', sliceByRepo: false }), TODAY);
    expect(t.groups.map((g) => [g.key, g.title, g.rows.map((r) => r.item.number)])).toEqual([
      ['priority:priority/p0', 'priority/p0', [5]],
      ['none', '无优先级', [4]],
      ['priority:priority/p2', 'Priority/P2', [2, 3, 5]],
      ['priority:priority/p10', 'priority/p10', [1]],
    ]);
    // the head shows the label in the colour first seen; the group without one is the client's own
    expect(t.groups[2].color).toBe('b60205');
    expect(t.groups[1].color).toBeUndefined();
    expect(t.groups[1].preset).toEqual({ by: 'none' });
    expect(t.groups[0].preset).toEqual({ by: 'priority', label: 'priority/p0' });
    // no board column (GitHub#882: a drop here writes labels instead — test/unit/priority-drop.test.ts)
    expect(t.groups.every((g) => g.column === null)).toBe(true);
  });

  it('「全部」 grouped by priority with the repository layer: each repository its own priority groups', () => {
    const a = item(R, 1, { labels: [lab('priority/p1')] });
    const b = item(S, 2, { labels: [lab('priority/p1')] });
    const t = buildTable([a, b], [], T({ groupBy: 'priority', sliceByRepo: true, slice: null }), TODAY);
    expect(t.repos?.map((r) => [r.title, r.groups.map((g) => g.key)])).toEqual([
      [R, ['repo:o/r|priority:priority/p1']],
      [S, ['repo:o/s|priority:priority/p1']],
    ]);
  });
});

describe('GitHub#840 (PR #844 review round 1): 「全部」 grouped by priority — every row by its own labels', () => {
  /** each group: [key, [number, depth, under number | null, carried]] */
  const rows = (t: ReturnType<typeof buildTable>) => t.groups.map((g) => [g.key, g.rows.map((r) => [r.item.number, r.depth, r.under === null ? null : Number(r.under.split('#')[1]), r.carried])]);

  it('problem 1: a p0 PR of an issue with no priority is under p0 (PRs under issues on), in 「全部」 with and without the repository layer and with its repository picked', () => {
    const p = item(R, 10, { kind: 'pr', labels: [lab('priority/p0')] });
    const i = item(R, 1, { linkedPrs: linked([p]) });
    const other = item(S, 2, { labels: [lab('priority/p0')] });
    const all = [i, p, other];
    // no repository layer
    expect(rows(buildTable(all, [], T({ groupBy: 'priority', sliceByRepo: false }), TODAY, true, [], all))).toEqual([
      ['priority:priority/p0', [[2, 0, null, false], [10, 0, null, false]]],
      ['none', [[1, 0, null, false]]],
    ]);
    // 「全部」 with the repository layer: same, per repository
    const layered = buildTable(all, [], T({ groupBy: 'priority', sliceByRepo: true, slice: null }), TODAY, true, [], all);
    expect(rows(layered)).toEqual([
      ['repo:o/r|priority:priority/p0', [[10, 0, null, false]]],
      ['repo:o/r|none', [[1, 0, null, false]]],
      ['repo:o/s|priority:priority/p0', [[2, 0, null, false]]],
    ]);
    // the one repository picked
    expect(rows(buildTable(all, [], T({ groupBy: 'priority', sliceByRepo: true, slice: R }), TODAY, true, [], all))).toEqual([
      ['priority:priority/p0', [[10, 0, null, false]]],
      ['none', [[1, 0, null, false]]],
    ]);
    // the same labels in one group: the PR right under its issue, as before
    const i0 = item(R, 1, { labels: [lab('priority/p0')], linkedPrs: linked([p]) });
    expect(rows(buildTable([i0, p], [], T({ groupBy: 'priority', sliceByRepo: false }), TODAY, true, [], [i0, p]))).toEqual([['priority:priority/p0', [[1, 0, null, false], [10, 1, 1, false]]]]);
    // grouped by milestone nothing changes: the PR follows its issue (GitHub#275)
    expect(rows(buildTable(all, [], T({ groupBy: 'milestone', sliceByRepo: false }), TODAY, true, [], all))).toEqual([['none', [[1, 0, null, false], [10, 1, 1, false], [2, 0, null, false]]]]);
  });

  it('problem 1: a search that matched only the PR brings its issue into the PR\'s group — two PRs in p0 and p2: into p0, the p2 PR alone', () => {
    const p0 = item(R, 10, { kind: 'pr', labels: [lab('priority/p0')], updatedAt: at(20) });
    const p2 = item(R, 11, { kind: 'pr', labels: [lab('priority/p2')], updatedAt: at(26) });
    const i = item(R, 1, { linkedPrs: linked([p0, p2]) });
    const all = [i, p0, p2];
    for (const layer of [false, true]) {
      const t = buildTable([p0, p2], [], T({ groupBy: 'priority', sliceByRepo: layer, slice: null }), TODAY, true, [], all, [], true);
      const pre = layer ? 'repo:o/r|' : '';
      expect(rows(t), String(layer)).toEqual([
        [`${pre}priority:priority/p0`, [[1, 0, null, true], [10, 1, 1, false]]],
        [`${pre}priority:priority/p2`, [[11, 0, null, false]]],
      ]);
      expect(t.carriedCount).toBe(1);
    }
  });
});

describe('GitHub#840 (PR #844 review round 2): which issue a PR goes under, and where a brought-along issue shows', () => {
  const rows = (t: ReturnType<typeof buildTable>) => t.groups.map((g) => [g.key, g.rows.map((r) => [r.item.number, r.depth, r.under === null ? null : Number(r.under.split('#')[1]), r.carried])]);

  it('problem 6: a p0 PR linked to a p2 issue (its issue, by the table\'s one reading) and a p0 issue stays alone in p0 — never moved under the p0 issue; hierarchy on and off', () => {
    const p = item(R, 10, { kind: 'pr', labels: [lab('priority/p0')] });
    const i1 = item(R, 1, { labels: [lab('priority/p2')], linkedPrs: linked([p]) });
    const i2 = item(R, 2, { labels: [lab('priority/p0')], linkedPrs: linked([p]) });
    const all = [i1, i2, p];
    for (const hierarchy of [true, false]) {
      // the one reading: by milestone (the PR follows its issue) it goes under #1
      expect(rows(buildTable(all, [], T({ groupBy: 'milestone', sliceByRepo: false, hierarchy }), TODAY, true, [], all)), String(hierarchy)).toEqual([['none', [[1, 0, null, false], [10, 1, 1, false], [2, 0, null, false]]]]);
      expect(rows(buildTable(all, [], T({ groupBy: 'priority', sliceByRepo: false, hierarchy }), TODAY, true, [], all)), String(hierarchy)).toEqual([
        ['priority:priority/p0', [[2, 0, null, false], [10, 0, null, false]]],
        ['priority:priority/p2', [[1, 0, null, false]]],
      ]);
    }
  });

  it('problem 7: a brought-along issue shows once, at the first section and group shown holding one of its PRs — whatever the rows\' own order', () => {
    const A = 'o/a';
    const B = 'o/b';
    const C = 'o/c';
    const p10 = item(A, 10, { kind: 'pr', labels: [lab('priority/p0')] });
    const p2 = item(B, 2, { kind: 'pr', labels: [lab('priority/p2')] });
    const i = item(C, 1, { linkedPrs: linked([p10, p2]) });
    const all = [i, p10, p2];
    const build = (layer: boolean, repoOrder: string[] = []) => buildTable([p10, p2], [], T({ groupBy: 'priority', sliceByRepo: layer, slice: null }), TODAY, true, repoOrder, all, [], true);
    // repositories alphabetical: o/a first — the issue goes into o/a's p0 group, though PR #2 comes first by number
    expect(rows(build(true))).toEqual([
      ['repo:o/a|priority:priority/p0', [[1, 0, null, true], [10, 1, 1, false]]],
      ['repo:o/b|priority:priority/p2', [[2, 0, null, false]]],
    ]);
    // the saved repository order puts o/b first: then there
    expect(rows(build(true, [B, A, C]))).toEqual([
      ['repo:o/b|priority:priority/p2', [[1, 0, null, true], [2, 1, 1, false]]],
      ['repo:o/a|priority:priority/p0', [[10, 0, null, false]]],
    ]);
    // no repository layer: the first group, p0
    expect(rows(build(false))).toEqual([
      ['priority:priority/p0', [[1, 0, null, true], [10, 1, 1, false]]],
      ['priority:priority/p2', [[2, 0, null, false]]],
    ]);
    for (const t of [build(true), build(true, [B, A, C]), build(false)]) expect(t.groups.flatMap((g) => g.rows).filter((r) => r.item.key === i.key)).toHaveLength(1);
  });

  it('the same input through 「全部」 and 收件箱: the brought-along issue lands in the same group, the PRs alike', () => {
    const p0 = item(R, 10, { kind: 'pr', author: ME, labels: [lab('priority/p0'), HUMAN], updatedAt: at(20) });
    const p2 = item(R, 11, { kind: 'pr', author: ME, labels: [lab('priority/p2'), HUMAN], updatedAt: at(26) });
    const i = item(R, 1, { author: 'x', linkedPrs: linked([p0, p2]) });
    const all = [i, p0, p2];
    const where = (t: ReturnType<typeof buildTable>) => t.groups.map((g) => [g.key.replace(/^flat:inbox:/, ''), g.rows.map((r) => [r.item.number, r.under === null ? null : Number(r.under.split('#')[1]), r.carried])]);
    const table = buildTable([p0, p2], [], T({ groupBy: 'priority', sliceByRepo: false, sort: { field: 'updated', dir: 'desc' } }), TODAY, true, [], all, [], true);
    expect(where(table)).toEqual(where(inbox(all, [], 'priority')));
    expect(where(table)).toEqual([
      ['priority:priority/p0', [[1, null, true], [10, 1, false]]],
      ['priority:priority/p2', [[11, null, false]]],
    ]);
  });
});

describe('GitHub#840 (PR #844 review round 1, problems 2 and 3): one order of the groups', () => {
  it('numbers compare by size however long; the same order in 「全部」, 收件箱 and 最近完成', () => {
    expect(naturalCompare('priority/p999999999999', 'priority/p1000000000000')).toBeLessThan(0);
    expect(naturalCompare('priority/p2', 'priority/p10')).toBeLessThan(0);
    expect(naturalCompare('priority/p10', 'priority/p2')).toBeGreaterThan(0);
    expect(naturalCompare('priority/a', 'priority/b')).toBeLessThan(0);
    expect(naturalCompare('priority/p2', 'priority/p2')).toBe(0);
    const names = ['priority/p1000000000000', 'priority/p10', 'priority/p999999999999', 'priority/high', 'priority/p2', 'priority/P02x'];
    const its = names.map((n, k) => item(R, k + 1, { author: ME, labels: [lab(n), HUMAN], state: 'closed', stateReason: 'completed', updatedAt: at(22 + k) }));
    const none = item(R, 99, { author: ME, labels: [HUMAN], state: 'closed', stateReason: 'completed', updatedAt: at(27) });
    const all = [...its, none];
    // text by text (h before p), the numbers by size, 无优先级 right before priority/p2 (GitHub#851)
    const want = ['priority/high', '无优先级', 'priority/p2', 'priority/P02x', 'priority/p10', 'priority/p999999999999', 'priority/p1000000000000'];
    const titles = (t: ReturnType<typeof buildTable>) => t.groups.map((g) => g.title);
    expect(titles(buildTable(all, [], T({ groupBy: 'priority', sliceByRepo: false }), TODAY, true, [], all))).toEqual(want);
    expect(titles(inbox(all, [], 'priority'))).toEqual(want);
    const done = doneList(all, 7, NOW, DEFAULT_MINE_FILTER, ME);
    expect(done.rows).toHaveLength(all.length);
    expect(titles(buildTable(all, [], T({ slice: SLICE_DONE, lists: { ...DEFAULT_LISTS, done: 'priority' } }), TODAY, true, [], all, [], false, { kind: 'done', rows: done.rows }))).toEqual(want);
  });
});

describe('GitHub#840: 收件箱 grouped by priority — every row by its own value, PRs under issues within one group', () => {
  it('① a p0 PR with a notification whose issue has no priority and is not listed: the issue comes along into p0 above it, uncounted; nothing in 无优先级', () => {
    const p = item(R, 10, { kind: 'pr', author: ME, labels: [lab('priority/p0')], updatedAt: at(25) });
    const i = item(R, 1, { author: 'x', linkedPrs: linked([p]), updatedAt: at(2) });
    const t = inbox([i, p], [th(p.key)], 'priority');
    expect(shape(t)).toEqual([['flat:inbox:priority:priority/p0', 1, [[1, 0, null, true, null], [10, 1, 1, false, 'mention']]]]);
    expect(t.carriedCount).toBe(1);
    expect(t.itemCount).toBe(1);
  });

  it('② a brought-along issue with a p0 and a p2 PR: brought once, into p0 (the earlier group); the p2 PR stands alone in p2', () => {
    const p0 = item(R, 10, { kind: 'pr', author: ME, labels: [lab('priority/p0'), HUMAN], updatedAt: at(20) });
    const p2 = item(R, 11, { kind: 'pr', author: ME, labels: [lab('priority/p2'), HUMAN], updatedAt: at(26) });
    const i = item(R, 1, { author: 'x', linkedPrs: linked([p0, p2]) });
    const t = inbox([i, p0, p2], [], 'priority');
    expect(shape(t)).toEqual([
      ['flat:inbox:priority:priority/p0', 1, [[1, 0, null, true, null], [10, 1, 1, false, null]]],
      ['flat:inbox:priority:priority/p2', 1, [[11, 0, null, false, null]]],
    ]);
    // the issue shows once in the whole 收件箱
    expect(t.groups.flatMap((g) => g.rows).filter((r) => r.item.key === i.key)).toHaveLength(1);
  });

  it('③ a listed p1 issue and its listed p0 PR: each in its own group, the PR alone (the issue is not brought into p0)', () => {
    const p = item(R, 10, { kind: 'pr', author: ME, labels: [lab('priority/p0'), HUMAN], updatedAt: at(20) });
    const i = item(R, 1, { author: ME, labels: [lab('priority/p1'), HUMAN], linkedPrs: linked([p]), updatedAt: at(21) });
    const t = inbox([i, p], [], 'priority');
    expect(shape(t)).toEqual([
      ['flat:inbox:priority:priority/p0', 1, [[10, 0, null, false, null]]],
      ['flat:inbox:priority:priority/p1', 1, [[1, 0, null, false, null]]],
    ]);
    expect(t.carriedCount).toBe(0);
  });

  it('④ one group: a notified issue and its pending PR nest (PR right under the issue), the block among the 待我处理 blocks, ahead of a newer notification', () => {
    const p = item(R, 10, { kind: 'pr', author: ME, labels: [lab('priority/p1'), HUMAN], updatedAt: at(10) });
    const i = item(R, 1, { author: ME, labels: [lab('priority/p1')], linkedPrs: linked([p]), updatedAt: at(12) });
    const newer = item(R, 2, { author: ME, labels: [lab('priority/p1')], updatedAt: at(27) });
    const pend = item(R, 3, { author: ME, labels: [lab('priority/p1'), HUMAN], updatedAt: at(5) });
    const t = inbox([i, p, newer, pend], [th(i.key, 'comment'), th(newer.key, 'mention')], 'priority');
    expect(shape(t)).toEqual([
      [
        'flat:inbox:priority:priority/p1',
        4,
        [
          // blocks with a 待我处理 row first: #1 + #10 (latest listed row the 12th), then #3 (the 5th)
          [1, 0, null, false, 'comment'],
          [10, 1, 1, false, null],
          [3, 0, null, false, null],
          // then the notification-only block, though it is the newest
          [2, 0, null, false, 'mention'],
        ],
      ],
    ]);
  });

  it('with the default two parts nothing changes: the same issue and PR stay apart (notification / 待我处理)', () => {
    const p = item(R, 10, { kind: 'pr', author: ME, labels: [lab('priority/p1'), HUMAN], updatedAt: at(10) });
    const i = item(R, 1, { author: ME, labels: [lab('priority/p1')], linkedPrs: linked([p]), updatedAt: at(12) });
    const t = inbox([i, p], [th(i.key, 'comment')], 'parts');
    expect(shape(t)).toEqual([
      ['flat:inbox:pending', 1, [[10, 0, null, false, null]]],
      ['flat:inbox:notified', 1, [[1, 0, null, false, 'comment']]],
    ]);
    expect(t.groups[1].countless).toBe(true);
  });

  it('收件箱 not grouped: one group, 待我处理 blocks first; PRs under issues off: every row alone, still by its own value', () => {
    const p = item(R, 10, { kind: 'pr', author: ME, labels: [lab('priority/p0'), HUMAN], updatedAt: at(20) });
    const i = item(R, 1, { author: 'x', linkedPrs: linked([p]) });
    const n = item(R, 2, { author: ME, updatedAt: at(27) });
    expect(shape(inbox([i, p, n], [th(n.key)], 'none'))).toEqual([['flat:inbox:all', 2, [[1, 0, null, true, null], [10, 1, 1, false, null], [2, 0, null, false, 'mention']]]]);
    expect(shape(inbox([i, p, n], [th(n.key)], 'priority', false))).toEqual([
      ['flat:inbox:priority:priority/p0', 1, [[10, 0, null, false, null]]],
      ['flat:inbox:none', 1, [[2, 0, null, false, 'mention']]],
    ]);
  });

  it('grouped by iteration / repository: the table\'s own groups and order', () => {
    const a = item(S, 1, { author: ME, labels: [HUMAN], updatedAt: at(20) });
    const b = item(R, 2, { author: ME, labels: [HUMAN], updatedAt: at(21) });
    const t = inbox([a, b], [], 'repo');
    expect(t.groups.map((g) => [g.key, g.title, g.rows.map((r) => r.item.number)])).toEqual([
      ['flat:inbox:repo:o/r', R, [2]],
      ['flat:inbox:repo:o/s', S, [1]],
    ]);
    expect(inbox([a, b], [], 'iteration').groups.map((g) => [g.key, g.title, g.rows.length])).toEqual([['flat:inbox:none', '无迭代', 2]]);
  });
});

describe('GitHub#850: the pending label left out of its row\'s labels cell in every grouping of 收件箱 (GitHub#841 was only 待我处理)', () => {
  // 「只看我的」 on (author or assignee me), so someone else's issue is only brought along for its PR
  const MINE = { ...DEFAULT_MINE_FILTER, on: true };
  const inboxMine = (all: Item[], threads: InboxThread[], by: TableSettings['lists']['inbox'], name: (repo: string) => string = human) =>
    buildTable(all, [], T({ slice: SLICE_INBOX, lists: { ...DEFAULT_LISTS, inbox: by } }), TODAY, true, [], all, [], false, { kind: 'inbox', rows: inboxList(all, threads, MINE, ME, name) });
  /** each group: [key, [number, depth, under number | null, carried, why, hideLabel]] */
  const hidden = (t: ReturnType<typeof buildTable>) =>
    t.groups.map((g) => [g.key, g.rows.map((r) => [r.item.number, r.depth, r.under === null ? null : Number(r.under.split('#')[1]), r.carried, r.why ?? null, r.hideLabel ?? null])]);

  // all in priority/p0:
  //   #1  mine, pending                                   → listed for the label
  //   #3  mine, notified; #10 my pending PR linked to it  → a pending PR under a notified issue
  //   #4  alice's issue carrying the pending label, not assigned to me; #11 my notified PR linked to it → #4 only brought along
  //   #2  mine, notified
  const P0 = lab('priority/p0');
  const one = item(R, 1, { author: ME, labels: [P0, HUMAN], updatedAt: at(10) });
  const pr10 = item(R, 10, { kind: 'pr', author: ME, labels: [P0, HUMAN], updatedAt: at(12) });
  const three = item(R, 3, { author: ME, labels: [P0], linkedPrs: linked([pr10]), updatedAt: at(11) });
  const pr11 = item(R, 11, { kind: 'pr', author: ME, labels: [P0], updatedAt: at(21) });
  const four = item(R, 4, { author: 'alice', labels: [P0, HUMAN], linkedPrs: linked([pr11]), updatedAt: at(27) });
  const two = item(R, 2, { author: ME, labels: [P0], updatedAt: at(20) });
  const all = [one, pr10, three, pr11, four, two];
  const threads = [th(three.key, 'mention'), th(pr11.key, 'review_requested'), th(two.key, 'mention')];

  it('grouped by priority: the pending rows (an issue, a PR under a notified issue) leave it out; the notified rows and the brought-along issue carrying it keep it, with their reason / tag; pending blocks first', () => {
    expect(hidden(inboxMine(all, threads, 'priority'))).toEqual([
      [
        'flat:inbox:priority:priority/p0',
        [
          // blocks holding a pending row first, newest first: #3's (its PR #10, 12th) then #1 (10th)
          [3, 0, null, false, 'mention', null],
          [10, 1, 3, false, null, 'pending/human'],
          [1, 0, null, false, null, 'pending/human'],
          // then the notified-only blocks: #4 brought along for #11 (21st; #4's own 27th does not count), then #2 (20th)
          [4, 0, null, true, null, null],
          [11, 1, 4, false, 'review_requested', null],
          [2, 0, null, false, 'mention', null],
        ],
      ],
    ]);
    // the brought-along issue does carry the label, and is not listed itself (not mine)
    expect(four.labels.map((l) => l.name)).toContain('pending/human');
  });

  it('every grouping of 收件箱 marks exactly the rows listed for the label: #1 and #10, nothing else', () => {
    for (const by of ['parts', 'none', 'priority', 'repo', 'iteration', 'status', 'milestone'] as const) {
      const t = inboxMine(all, threads, by);
      const marked = t.groups.flatMap((g) => g.rows.filter((r) => r.hideLabel !== undefined).map((r) => [r.item.number, r.hideLabel]));
      expect(marked.sort((x, y) => Number(x[0]) - Number(y[0])), by).toEqual([
        [1, 'pending/human'],
        [10, 'pending/human'],
      ]);
      // and the brought-along #4 is there, unmarked, wherever #11 sits under it
      expect(t.groups.flatMap((g) => g.rows).filter((r) => r.item.number === 4).map((r) => [r.carried, r.hideLabel ?? null]), by).toEqual([[true, null]]);
    }
  });

  it('a renamed pending label: the label as the item carries it is left out, grouped by priority too', () => {
    const x = item(S, 5, { author: ME, labels: [lab('priority/p1'), lab('Needs-Me')], updatedAt: at(20) });
    const t = inboxMine([x], [], 'priority', (repo) => (repo === S ? 'needs-me ' : 'pending/human'));
    expect(hidden(t)).toEqual([['flat:inbox:priority:priority/p1', [[5, 0, null, false, null, 'needs-me ']]]]);
  });

  it('最近完成, grouped any way, marks nothing', () => {
    const d = item(R, 9, { author: ME, kind: 'pr', state: 'merged', labels: [P0, HUMAN], updatedAt: '2026-11-27T00:00:00Z' });
    for (const by of ['none', 'priority'] as const) {
      const t = buildTable([d], [], T({ slice: SLICE_DONE, lists: { ...DEFAULT_LISTS, done: by } }), TODAY, true, [], [d], [], false, { kind: 'done', rows: doneList([d], 7, NOW, MINE, ME).rows });
      expect(t.groups.flatMap((g) => g.rows.map((r) => [r.item.number, r.hideLabel ?? null])), by).toEqual([[9, null]]);
    }
  });
});

describe('GitHub#840: 最近完成 grouped', () => {
  it('rows by their own value in the list\'s order (newest first); not grouped = the one group as before', () => {
    const a = item(R, 1, { author: ME, state: 'closed', stateReason: 'completed', labels: [lab('priority/p1')], updatedAt: '2026-11-27T00:00:00Z' });
    const b = item(R, 2, { author: ME, state: 'closed', stateReason: 'completed', updatedAt: '2026-11-26T00:00:00Z' });
    const c = item(R, 3, { author: ME, state: 'closed', stateReason: 'completed', labels: [lab('priority/p1')], updatedAt: '2026-11-25T00:00:00Z' });
    const all = [c, b, a];
    const done = doneList(all, 7, NOW, DEFAULT_MINE_FILTER, ME);
    const build = (by: TableSettings['lists']['done']) => buildTable(all, [], T({ slice: SLICE_DONE, lists: { ...DEFAULT_LISTS, done: by } }), TODAY, true, [], all, [], false, { kind: 'done', rows: done.rows });
    expect(build('priority').groups.map((g) => [g.key, g.rows.map((r) => r.item.number)])).toEqual([
      ['flat:done:priority:priority/p1', [1, 3]],
      ['flat:done:none', [2]],
    ]);
    expect(build('none').groups.map((g) => [g.key, g.rows.map((r) => r.item.number)])).toEqual([['flat:done', [1, 2, 3]]]);
  });
});

describe('GitHub#840: the saved groupings', () => {
  it('a view saved before #840 (no lists) reads as today: 收件箱 in two parts, 最近完成 one group, 「全部」 as saved', () => {
    const old = normalizeView({ ...DEFAULT_VIEW, table: { ...DEFAULT_TABLE, groupBy: 'milestone', lists: undefined } });
    expect(old.table.lists).toEqual({ inbox: 'parts', done: 'none' });
    expect(old.table.groupBy).toBe('milestone');
    expect(isValidView(old)).toBe(true);
  });

  it('each list keeps its own value; one this build does not know falls back alone, the others stay', () => {
    const v = normalizeView({ ...DEFAULT_VIEW, table: { ...DEFAULT_TABLE, groupBy: 'iteration', lists: { inbox: 'priority', done: 'size' } } });
    expect(v.table.lists).toEqual({ inbox: 'priority', done: 'none' });
    expect(v.table.groupBy).toBe('iteration');
    // 最近完成 has no two parts
    expect(normalizeView({ ...DEFAULT_VIEW, table: { ...DEFAULT_TABLE, lists: { inbox: 'repo', done: 'parts' } } }).table.lists).toEqual({ inbox: 'repo', done: 'none' });
    expect(isValidView({ ...DEFAULT_VIEW, table: { ...DEFAULT_TABLE, lists: { inbox: 'parts', done: 'parts' } } })).toBe(false);
    expect(isValidView({ ...DEFAULT_VIEW, table: { ...DEFAULT_TABLE, lists: { inbox: 'priority', done: 'priority' } } })).toBe(true);
  });
});

// GitHub#851: grouped by priority, 无优先级 sits between priority/p1 and priority/p2 (p2 being the tier of no label),
// any case; the same order in 「全部」 (with and without the repository layer), 收件箱 and 最近完成.
describe('GitHub#851: 无优先级 between priority/p1 and priority/p2', () => {
  const names = ['priority/p10', 'Priority/P2', 'priority/zz', 'priority/p1', 'priority/p0', 'priority/high'];
  const its = names.map((n, k) => item(R, k + 1, { author: ME, labels: [lab(n), HUMAN], state: 'closed', stateReason: 'completed', updatedAt: at(22 + k) }));
  const none = item(R, 99, { author: ME, labels: [HUMAN], state: 'closed', stateReason: 'completed', updatedAt: at(27) });
  const all = [...its, none];
  // names before priority/p2 (any case) first, then 无优先级, then priority/p2 (its first spelling here is upper case) and after
  const want = ['priority/high', 'priority/p0', 'priority/p1', '无优先级', 'Priority/P2', 'priority/p10', 'priority/zz'];
  const titles = (t: ReturnType<typeof buildTable>) => t.groups.map((g) => g.title);

  it('「全部」, 收件箱 and 最近完成 give one order; an upper-case P2 still after 无优先级', () => {
    expect(titles(buildTable(all, [], T({ groupBy: 'priority', sliceByRepo: false }), TODAY, true, [], all))).toEqual(want);
    expect(titles(inbox(all, [], 'priority'))).toEqual(want);
    const done = doneList(all, 7, NOW, DEFAULT_MINE_FILTER, ME);
    expect(done.rows).toHaveLength(all.length);
    expect(titles(buildTable(all, [], T({ slice: SLICE_DONE, lists: { ...DEFAULT_LISTS, done: 'priority' } }), TODAY, true, [], all, [], false, { kind: 'done', rows: done.rows }))).toEqual(want);
  });

  it('with the repository layer: the same order inside each repository section', () => {
    const s = [item(S, 1, { labels: [lab('priority/P2')] }), item(S, 2, {}), item(S, 3, { labels: [lab('PRIORITY/P1')] })];
    const t = buildTable([...all, ...s], [], T({ groupBy: 'priority', sliceByRepo: true, slice: null }), TODAY);
    expect(t.repos?.map((r) => [r.title, r.groups.map((g) => g.title)])).toEqual([
      [R, want],
      [S, ['PRIORITY/P1', '无优先级', 'priority/P2']],
    ]);
  });

  it('no label at priority/p2 or after it: 无优先级 last, as before', () => {
    const t = buildTable([its[3], its[4], its[5], none], [], T({ groupBy: 'priority', sliceByRepo: false }), TODAY);
    expect(titles(t)).toEqual(['priority/high', 'priority/p0', 'priority/p1', '无优先级']);
    // and only 无优先级 when nothing has a priority
    expect(titles(buildTable([none], [], T({ groupBy: 'priority', sliceByRepo: false }), TODAY))).toEqual(['无优先级']);
  });

  it('an issue brought along for its PRs goes into the first group in the new order: 无优先级 before p2', () => {
    const pNone = item(R, 10, { kind: 'pr', author: ME, labels: [HUMAN], updatedAt: at(20) });
    const pP2 = item(R, 11, { kind: 'pr', author: ME, labels: [lab('priority/p2'), HUMAN], updatedAt: at(26) });
    const i = item(R, 1, { author: 'x', linkedPrs: linked([pNone, pP2]) });
    const every = [i, pNone, pP2];
    const where = (t: ReturnType<typeof buildTable>) => t.groups.map((g) => [g.key.replace(/^flat:inbox:/, ''), g.rows.map((r) => [r.item.number, r.under === null ? null : Number(r.under.split('#')[1]), r.carried])]);
    const table = buildTable([pNone, pP2], [], T({ groupBy: 'priority', sliceByRepo: false, sort: { field: 'updated', dir: 'desc' } }), TODAY, true, [], every, [], true);
    expect(where(table)).toEqual(where(inbox(every, [], 'priority')));
    expect(where(table)).toEqual([
      ['none', [[1, null, true], [10, 1, false]]],
      ['priority:priority/p2', [[11, null, false]]],
    ]);
  });
});
