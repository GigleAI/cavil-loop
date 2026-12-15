// GitHub#882: grouped by priority, a table row dragged to another group changes the item's priority labels — in
// 收件箱 (the case the issue names), 最近完成, 「全部」 and the repositories alike. The tables are built by the real
// `buildTable` (inbox rows by the real `inboxList`), the plans by the real `tableDropPlan` the window calls on a
// drop; what each plan writes is written out here.

import { describe, expect, it } from 'vitest';
import { doneList, inboxList, SLICE_DONE, SLICE_INBOX } from '../../src/data/inbox';
import { buildTable, canDragRows, REFUSE_OTHER_REPO, tableDropPlan, takesDrop, type Group, type Table } from '../../src/data/table';
import { DEFAULT_LISTS, DEFAULT_TABLE } from '../../src/shared/viewSettings';
import { DEFAULT_MINE_FILTER } from '../../src/shared/uiPrefs';
import type { RepoOptions } from '../../src/shared/actions';
import type { Item, TableSettings } from '../../src/shared/types';
import { item } from './helpers';

const ME = 'me';
const R = 'o/r';
const S = 'o/s';
const TODAY = '2026-11-28';
const lab = (name: string, color = 'ededed') => ({ name, color });
const HUMAN = lab('pending/human');
const T = (patch: Partial<TableSettings> = {}): TableSettings => ({ ...DEFAULT_TABLE, groupBy: 'priority', hierarchy: false, sliceByRepo: false, ...patch });
const opts = (...names: string[]): RepoOptions => ({ labels: names.map((n) => lab(n, 'b60205')), milestones: [], error: null });

function inbox(all: Item[]): Table {
  const rows = inboxList(all, [], DEFAULT_MINE_FILTER, ME, () => 'pending/human');
  return buildTable(all, [], T({ groupBy: 'iteration', slice: SLICE_INBOX, lists: { ...DEFAULT_LISTS, inbox: 'priority' } }), TODAY, false, [], all, [], false, { kind: 'inbox', rows });
}
const group = (t: Table, key: string): Group => {
  const g = t.groups.find((x) => x.key === key);
  expect(g, key).toBeDefined();
  return g!;
};
/** the plan for item `n` (its row in group `from`) dropped on group `to`, with the repository's labels `labels` */
function drop(t: Table, n: number, from: string, to: string, labels: RepoOptions | null = null) {
  const f = group(t, from);
  const row = f.rows.find((r) => r.item.number === n);
  expect(row, `#${n} in ${from}`).toBeDefined();
  return tableDropPlan(row!, f, group(t, to), 'priority', [], labels);
}

const mine = (n: number, labels: { name: string; color: string }[], repo = R) => item(repo, n, { author: ME, labels: [HUMAN, ...labels] });

describe('GitHub#882: 收件箱 grouped by priority — what a drop writes', () => {
  const a = mine(1, []);
  const b = mine(2, [lab('priority/p2')]);
  const c = mine(3, [lab('priority/p0'), lab('priority/p2')]);
  const d = mine(4, [lab('Priority/P1')], S);
  const t = inbox([a, b, c, d]);

  it('the groups the drops below go between are the real ones of 收件箱', () => {
    expect(t.flat).toBe('inbox');
    expect(t.groups.map((g) => g.key)).toEqual(['flat:inbox:priority:priority/p0', 'flat:inbox:priority:priority/p1', 'flat:inbox:none', 'flat:inbox:priority:priority/p2']);
    // rows can be dragged here and every group takes them; the default two parts and the other groupings of the list do not
    expect(canDragRows('priority', true)).toBe(true);
    expect(t.groups.every((g) => takesDrop(g, 'priority'))).toBe(true);
    expect(canDragRows('iteration', true)).toBe(false);
    expect(canDragRows('none', true)).toBe(false);
    expect(canDragRows('iteration', false)).toBe(true);
    expect(canDragRows('repo', false)).toBe(false);
  });

  it('无优先级 → p0: asks for the repository labels first, then adds the label as the repository spells it', () => {
    expect(drop(t, 1, 'flat:inbox:none', 'flat:inbox:priority:priority/p0')).toEqual({ kind: 'readLabels', repo: R });
    expect(drop(t, 1, 'flat:inbox:none', 'flat:inbox:priority:priority/p0', opts('bug', 'Priority/P0'))).toEqual({
      kind: 'do',
      actions: [{ kind: 'addLabel', key: a.key, label: 'Priority/P0', color: 'b60205' }],
      summary: '把 o/r#1 的优先级改成 priority/p0',
    });
  });

  it('p2 → p1: adds p1 first (as o/r spells it), then removes p2; the summary names the group as shown', () => {
    expect(drop(t, 2, 'flat:inbox:priority:priority/p2', 'flat:inbox:priority:priority/p1', opts('priority/p1', 'priority/p2'))).toEqual({
      kind: 'do',
      actions: [
        { kind: 'addLabel', key: b.key, label: 'priority/p1', color: 'b60205' },
        { kind: 'removeLabel', key: b.key, label: 'priority/p2' },
      ],
      summary: '把 o/r#2 的优先级改成 Priority/P1',
    });
  });

  it('an item in two groups: p2 → p0 (it has p0) only removes p2, without reading labels; p0 → p1 keeps p2', () => {
    expect(drop(t, 3, 'flat:inbox:priority:priority/p2', 'flat:inbox:priority:priority/p0')).toEqual({
      kind: 'do',
      actions: [{ kind: 'removeLabel', key: c.key, label: 'priority/p2' }],
      summary: '把 o/r#3 的优先级改成 priority/p0',
    });
    expect(drop(t, 3, 'flat:inbox:priority:priority/p0', 'flat:inbox:priority:priority/p1', opts('priority/p1'))).toEqual({
      kind: 'do',
      actions: [
        { kind: 'addLabel', key: c.key, label: 'priority/p1', color: 'b60205' },
        { kind: 'removeLabel', key: c.key, label: 'priority/p0' },
      ],
      summary: '把 o/r#3 的优先级改成 Priority/P1',
    });
  });

  it('→ 无优先级: removes every priority label the item carries, as it spells them', () => {
    expect(drop(t, 3, 'flat:inbox:priority:priority/p0', 'flat:inbox:none')).toEqual({
      kind: 'do',
      actions: [
        { kind: 'removeLabel', key: c.key, label: 'priority/p0' },
        { kind: 'removeLabel', key: c.key, label: 'priority/p2' },
      ],
      summary: '去掉 o/r#3 的优先级',
    });
    expect(drop(t, 4, 'flat:inbox:priority:priority/p1', 'flat:inbox:none')).toEqual({
      kind: 'do',
      actions: [{ kind: 'removeLabel', key: d.key, label: 'Priority/P1' }],
      summary: '去掉 o/s#4 的优先级',
    });
  });

  it('the repository without the label: refused, nothing written; labels that could not be read: refused with the read failure', () => {
    expect(drop(t, 4, 'flat:inbox:priority:priority/p1', 'flat:inbox:priority:priority/p0', opts('priority/p1', 'priority/p2'))).toEqual({
      kind: 'refuse',
      reason: 'o/s 没有标签 priority/p0（客户端不替仓库新建标签）',
    });
    const failed: RepoOptions = { labels: [], milestones: [], error: '读取 o/s 的标签 / 里程碑失败：网络断开' };
    expect(drop(t, 4, 'flat:inbox:priority:priority/p1', 'flat:inbox:priority:priority/p0', failed)).toEqual({ kind: 'refuse', reason: failed.error });
    // a failed read is never "the label is there" either: no label list is guessed from the other items
  });

  it('dropped on its own group: nothing', () => {
    expect(drop(t, 2, 'flat:inbox:priority:priority/p2', 'flat:inbox:priority:priority/p2', opts('priority/p2'))).toEqual({ kind: 'none' });
  });
});

describe('GitHub#882: 「全部」 and 最近完成 grouped by priority go by the same rule', () => {
  it('「全部」 with the repository layer: within a repository the same plan; to another repository refused', () => {
    const x = item(R, 7, { labels: [lab('priority/p1')] });
    const y = item(S, 8, { labels: [lab('priority/p0')] });
    const t = buildTable([x, y], [], T({ sliceByRepo: true, slice: null }), TODAY);
    expect(t.repos?.map((r) => r.groups.map((g) => g.key))).toEqual([['repo:o/r|priority:priority/p1'], ['repo:o/s|priority:priority/p0']]);
    const [gx] = t.repos![0].groups;
    const [gy] = t.repos![1].groups;
    expect(tableDropPlan(gx.rows[0], gx, gy, 'priority', [], opts('priority/p0'))).toEqual({ kind: 'refuse', reason: REFUSE_OTHER_REPO });
    const flatAll = buildTable([x, y], [], T(), TODAY);
    const p0 = flatAll.groups.find((g) => g.key === 'priority:priority/p0')!;
    const p1 = flatAll.groups.find((g) => g.key === 'priority:priority/p1')!;
    expect(tableDropPlan(p1.rows[0], p1, p0, 'priority', [], opts('priority/p0'))).toEqual({
      kind: 'do',
      actions: [
        { kind: 'addLabel', key: x.key, label: 'priority/p0', color: 'b60205' },
        { kind: 'removeLabel', key: x.key, label: 'priority/p1' },
      ],
      summary: '把 o/r#7 的优先级改成 priority/p0',
    });
  });

  it('最近完成: a done issue moves to 无优先级', () => {
    const z = item(R, 9, { author: ME, state: 'closed', stateReason: 'completed', updatedAt: '2026-11-27T00:00:00Z', labels: [lab('priority/p0')] });
    const { rows } = doneList([z], 7, Date.parse('2026-11-28T12:00:00Z'), DEFAULT_MINE_FILTER, ME);
    expect(rows.length).toBe(1);
    const t = buildTable([z], [], T({ groupBy: 'iteration', slice: SLICE_DONE, lists: { ...DEFAULT_LISTS, done: 'priority' } }), TODAY, false, [], [z], [], false, { kind: 'done', rows });
    expect(t.groups.map((g) => g.key)).toEqual(['flat:done:priority:priority/p0']);
    const none: Group = { ...t.groups[0], key: 'flat:done:none', preset: { by: 'none' }, rows: [] };
    expect(tableDropPlan(t.groups[0].rows[0], t.groups[0], none, 'priority', [])).toEqual({
      kind: 'do',
      actions: [{ kind: 'removeLabel', key: z.key, label: 'priority/p0' }],
      summary: '去掉 o/r#9 的优先级',
    });
  });

  it('other groupings keep the board rule: grouped by repository nothing is dropped', () => {
    const x = item(R, 7);
    const t = buildTable([x, item(S, 8)], [], T({ groupBy: 'repo' }), TODAY);
    expect(t.groups.every((g) => !takesDrop(g, 'repo'))).toBe(true);
    expect(tableDropPlan(t.groups[0].rows[0], t.groups[0], t.groups[1], 'repo', [])).toEqual({ kind: 'none' });
  });
});
