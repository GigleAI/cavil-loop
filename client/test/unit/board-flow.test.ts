// GitHub#887: the board's 「流程」 columns — 等人处理 / 运行中 / 未开始 / 稍后处理 / 已完成. The cases are picked so that
// the wrong rules give a different answer: a closed item still carrying the "等人处理" label (the reminders' rule keeps
// it there, a "closed first" rule would not), parked + running on one item (order of the checks), a label that only
// matches 「其他流程标签」 by prefix, a repository with its own label names, the parked label left empty, an issue whose
// open PR waits for a person (the issue moves with it) against a closed PR that does not pull it, and the same items
// in 「状态」 to show the board lists exactly the same items — only their columns differ.

import { describe, expect, it } from 'vitest';
import { buildBoard, dropPlan, flowColumnKey, flowColumnOf, isOwnColumn, type FlowNames, type FlowSetup } from '../../src/data/board';
import { FLOW_BOARD_CLOSED, showClosedDefault, showClosedKey } from '../../src/data/flowTally';
import { DEFAULT_VIEW, MODES, normalizeView } from '../../src/shared/viewSettings';
import { DEFAULT_HAND_BACK, type Item, type LinkedPr } from '../../src/shared/types';
import { DEFAULT_BLOCKED_LABELS } from '../../src/shared/blocked';
import { item, member, project } from './helpers';

const L = (...names: string[]) => names.map((name) => ({ name, color: 'ededed' }));
const A = 'o/a';
const B = 'o/b';
const TODAY = '2026-12-18';
const SHARED: FlowNames = { ...DEFAULT_HAND_BACK, flow: DEFAULT_BLOCKED_LABELS.flow };
// repository B renamed its labels (the settings' per-repository names)
const OWN_B: FlowNames = { ...SHARED, human: 'wait/me', running: 'bot/busy', later: 'someday' };
const setup = (over: Partial<FlowSetup> = {}): FlowSetup => ({ names: (repo) => (repo === B ? OWN_B : SHARED), later: true, done: true, ...over });
const link = (pr: Item): LinkedPr => ({ key: pr.key, repo: pr.repo, number: pr.number, url: pr.url, state: pr.state });

/** column → item numbers (repository-qualified when two repositories are mixed) */
function columns(items: Item[], s: FlowSetup = setup(), nest = false) {
  const b = buildBoard(items, [], 'flow', false, TODAY, undefined, nest, [], null, s);
  return Object.fromEntries(b.columns.map((c) => [c.key.slice('flow:'.length), c.cards.map((x) => `${x.item.repo === B ? 'b' : ''}${x.item.number}`)]));
}

describe('flowColumnOf: the first rule that holds', () => {
  const cases: [string, Item, string][] = [
    ['open, waiting for a person', item(A, 1, { labels: L('pending/human') }), 'human'],
    ['closed, still carrying the label (autopilot merged, kept for the maintainer)', item(A, 2, { state: 'closed', stateReason: 'completed', labels: L('pending/human', 'Done') }), 'human'],
    ['merged PR, no label', item(A, 3, { kind: 'pr', state: 'merged' }), 'done'],
    ['closed as not planned', item(A, 4, { state: 'closed', stateReason: 'not_planned' }), 'done'],
    ['closed, parked label left on', item(A, 5, { state: 'closed', stateReason: 'completed', labels: L('pending/later') }), 'done'],
    ['parked and running at once: parked wins', item(A, 6, { labels: L('pending/later', 'doing/agent') }), 'later'],
    ['running', item(A, 7, { labels: L('doing/agent') }), 'running'],
    ['handed to the agent', item(A, 8, { labels: L('Pending/Agent') }), 'running'],
    ['waiting on a prerequisite', item(A, 9, { labels: L('pending/blocked') }), 'running'],
    ['only a label matching 「其他流程标签」 by prefix', item(A, 10, { labels: L('pending/review') }), 'running'],
    ['pending/PR on an issue', item(A, 11, { labels: L('pending/PR') }), 'running'],
    ['no flow label (other labels only)', item(A, 12, { labels: L('bug', 'priority/high') }), 'todo'],
    ['no label at all', item(A, 13), 'todo'],
    ['a prefix-looking name that is not a flow label', item(A, 14, { labels: L('pendingx') }), 'todo'],
  ];
  for (const [what, x, want] of cases) it(what, () => expect(flowColumnOf(x, SHARED)).toBe(want));

  it("each repository by its own names: B's renamed labels count, the shared ones it renamed do not", () => {
    expect(flowColumnOf(item(B, 1, { labels: L('wait/me') }), OWN_B)).toBe('human');
    expect(flowColumnOf(item(B, 2, { labels: L('bot/busy') }), OWN_B)).toBe('running');
    expect(flowColumnOf(item(B, 3, { labels: L('someday') }), OWN_B)).toBe('later');
    // pending/human is not B's human label any more; it still matches 「其他流程标签」 (pending/*): the agent's side
    expect(flowColumnOf(item(B, 4, { labels: L('pending/human') }), OWN_B)).toBe('running');
    expect(flowColumnOf(item(B, 5, { labels: L('pending/human') }), { ...OWN_B, flow: '' })).toBe('todo');
  });

  it('the parked label left empty: nothing is 稍后处理', () => {
    expect(flowColumnOf(item(A, 1, { labels: L('pending/later') }), { ...SHARED, later: '' })).toBe('running');
    expect(flowColumnOf(item(A, 2, { labels: L('pending/later') }), { ...SHARED, later: '', flow: '' })).toBe('todo');
  });
});

describe('buildBoard in 「流程」', () => {
  const items = [
    item(A, 1, { labels: L('pending/human') }),
    item(A, 2, { state: 'closed', stateReason: 'completed', labels: L('pending/human') }),
    item(A, 3, { labels: L('doing/agent') }),
    item(A, 4),
    item(A, 5, { labels: L('pending/later') }),
    item(A, 6, { kind: 'pr', state: 'merged' }),
    item(B, 7, { labels: L('wait/me') }),
    item(B, 8, { labels: L('someday') }),
  ];

  it('five columns in the fixed order, every card in exactly one; titles are the client\'s own words', () => {
    const b = buildBoard(items, [], 'flow', false, TODAY, undefined, false, [], null, setup());
    expect(b.mode).toBe('flow');
    expect(b.columns.map((c) => c.key)).toEqual(['human', 'running', 'todo', 'later', 'done'].map((f) => flowColumnKey(f as never)));
    expect(b.columns.map((c) => c.title)).toEqual(['等人处理', '运行中', '未开始', '稍后处理', '已完成']);
    expect(b.columns.every((c) => isOwnColumn(c.key) && c.sub?.kind === 'flow')).toBe(true);
    // no sort given: repository, then newest number first (the board's own order)
    expect(columns(items)).toEqual({ human: ['2', '1', 'b7'], running: ['3'], todo: ['4'], later: ['5', 'b8'], done: ['6'] });
    // no Project involved: no 「未加入看板」 column even though no item is on one
    expect(b.notice).toBeNull();
  });

  it('empty columns stand, except 稍后处理 / 已完成 while a switch leaves their items out', () => {
    const open = [item(A, 1, { labels: L('doing/agent') })];
    expect(Object.keys(columns(open))).toEqual(['human', 'running', 'todo', 'later', 'done']);
    expect(Object.keys(columns(open, setup({ later: false, done: false })))).toEqual(['human', 'running', 'todo']);
    // a column holding cards is shown whatever the flag says (a matched card never vanishes with its column)
    expect(columns(items, setup({ later: false, done: false })).later).toEqual(['5', 'b8']);
  });

  it('the same items as 「状态」, only in other columns (one card per item there too)', () => {
    const P = project('p', 'Board', null, ['Todo', 'Done']);
    const onBoard = items.map((it, i) => ({ ...it, projects: i % 2 ? [member(P, null, 'Todo')] : [] }));
    const keys = (mode: 'flow' | 'status') =>
      [...new Set(buildBoard(onBoard, [P], mode, false, TODAY, undefined, false, [], null, setup()).columns.flatMap((c) => c.cards.map((x) => x.item.key)))].sort();
    expect(keys('flow')).toEqual(keys('status'));
    expect(keys('flow')).toHaveLength(items.length);
  });

  describe('an issue with PRs under it (PRs under issues on)', () => {
    const prHuman = item(A, 21, { kind: 'pr', labels: L('pending/human') });
    const prClosed = item(A, 31, { kind: 'pr', state: 'closed', labels: L('pending/human') });
    const prRunning = item(A, 41, { kind: 'pr', labels: L('doing/agent') });
    const issue20 = item(A, 20, { labels: L('pending/PR'), linkedPrs: [link(prHuman)] });
    const issue30 = item(A, 30, { labels: L('pending/PR'), linkedPrs: [link(prClosed)] });
    const issue40 = item(A, 40, { labels: L('pending/later'), linkedPrs: [link(prRunning)] });

    it('the issue goes to the most urgent column of itself and its open PRs, its PRs right under it', () => {
      const b = buildBoard([issue20, prHuman, issue30, prClosed, issue40, prRunning], [], 'flow', false, TODAY, undefined, true, [], null, setup());
      const at = (n: number) => b.columns.find((c) => c.cards.some((x) => x.item.number === n))!.key;
      // the PR waits for a person: the pair is in 等人处理, not hidden in 运行中
      expect(at(20)).toBe('flow:human');
      expect(at(21)).toBe('flow:human');
      expect(b.columns.find((c) => c.key === 'flow:human')!.cards.find((x) => x.item.number === 21)!.under).toBe('o/a#20');
      // a closed PR pulls nothing: the issue stays by its own label, the PR follows it there
      expect(at(30)).toBe('flow:running');
      expect(at(31)).toBe('flow:running');
      // parked issue, PR running: 运行中 is more urgent than 稍后处理
      expect(at(40)).toBe('flow:running');
      // every item still shown exactly once
      expect(b.columns.flatMap((c) => c.cards.map((x) => x.item.number)).sort((x, y) => x - y)).toEqual([20, 21, 30, 31, 40, 41]);
    });

    it('PRs under issues off: each card by its own labels', () => {
      expect(columns([issue20, prHuman, issue40, prRunning])).toMatchObject({ human: ['21'], running: ['41', '20'], later: ['40'] });
    });
  });

  it('a drop is refused in 「流程」 (it would change the flow labels the daemon acts on); other modes still decide as before', () => {
    const card = { item: item(A, 1, { labels: L('pending/human') }), projectKeys: [], projectTitles: [] };
    const plan = dropPlan(card, 'flow:human', { key: 'flow:running' }, 'flow', []);
    expect(plan.kind).toBe('refuse');
    expect(dropPlan(card, 'flow:human', { key: 'flow:human' }, 'flow', []).kind).toBe('none');
    expect(dropPlan(card, 'milestone:none', { key: 'milestone:v1' }, 'milestone', []).kind).toBe('do');
  });
});

describe('settings: new default, saved modes kept', () => {
  it('a view that never saved a mode opens in 「流程」; it is the first choice of the picker', () => {
    expect(DEFAULT_VIEW.mode).toBe('flow');
    expect(MODES[0]).toBe('flow');
    expect(normalizeView({}).mode).toBe('flow');
    expect(normalizeView({ layout: 'board' }).mode).toBe('flow');
  });

  it('every mode saved before stays as it was (no migration)', () => {
    for (const mode of ['iteration', 'status', 'milestone', 'flow'] as const) expect(normalizeView({ ...DEFAULT_VIEW, mode }).mode).toBe(mode);
    expect(normalizeView({ ...DEFAULT_VIEW, mode: 'swimlane' }).mode).toBe('flow');
  });
});

describe('「显示已关闭」 in 「流程」: a switch of its own, on until switched', () => {
  it('the board in 「流程」 has its own key; other modes, layouts and a lit number keep theirs', () => {
    expect(showClosedKey('board', null, true)).toBe(FLOW_BOARD_CLOSED);
    expect(showClosedKey('board', null, false)).toBe('board');
    expect(showClosedKey('table', null, true)).toBe('table');
    expect(showClosedKey('board', 'human', true)).toBe('human');
    // a hand-edited number id equal to the flow key never takes the board's switch
    expect(showClosedKey('board', FLOW_BOARD_CLOSED, true)).toBe(`tally:${FLOW_BOARD_CLOSED}`);
  });

  it('defaults: on for 「流程」, off for the board in other modes, as before for the numbers', () => {
    expect(showClosedDefault(null, FLOW_BOARD_CLOSED)).toBe(true);
    expect(showClosedDefault(null, 'board')).toBe(false);
    expect(showClosedDefault(null)).toBe(false);
    expect(showClosedDefault({ flow: 'human' }, 'human')).toBe(true);
    // a stored switch is never overwritten by normalizing: off stays off
    expect(normalizeView({ ...DEFAULT_VIEW, showClosed: { ...DEFAULT_VIEW.showClosed, [FLOW_BOARD_CLOSED]: false } }).showClosed[FLOW_BOARD_CLOSED]).toBe(false);
    expect(FLOW_BOARD_CLOSED in normalizeView({}).showClosed).toBe(false);
  });
});
