// GigleAI/cavil-loop#429: the graph also draws the loop's own prerequisite registrations (the hidden
// `<!-- agent-blocked-by: … -->` comment the daemon waits by). Which comment counts runs the same cases
// as the daemon's own function (tests/fixtures/blocked-marks.json, tests/blocked-mark-parse.test.sh);
// the rest runs the real readers against the fake GitHub, in the shape of the case that started it
// (luosky/arkknights-tool: #56 waits for #55, #57 for #56, #58 for #57 — only in comments).

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { GitHubClient } from '../../src/data/github';
import { fetchRepo, fetchSource } from '../../src/data/fetchSources';
import { applyFreshItem, fetchItem } from '../../src/data/itemRefresh';
import { syncRound } from '../../src/data/sync';
import { pickLoopMark, loopKnown } from '../../src/data/loopBlocked';
import { countingMarks, parseMark } from '../../src/shared/blocked';
import { buildGraph, nodeBadge, nodeTone } from '../../src/data/graph';
import { badgeText, stateTone } from '../../src/shared/stateTone';
import { parseSource } from '../../src/shared/sources';
import type { SourceConfig, SourceSnapshot } from '../../src/shared/types';
import { loadRelationPages, startFakeGitHub, type FakeGitHub } from '../fake-github/server';
import { FAKE_TOKEN } from './helpers';

const here = dirname(fileURLToPath(import.meta.url));
const FIX = JSON.parse(readFileSync(join(here, '../../../tests/fixtures/blocked-marks.json'), 'utf8'));

describe('which registration counts: the same cases and answers as the daemon', () => {
  it('has the shared cases (not an empty file agreeing with an empty file)', () => {
    expect(FIX.cases.length).toBeGreaterThanOrEqual(10);
    expect(FIX.cases.filter((c: any) => c.want.length > 0).length).toBeGreaterThanOrEqual(5);
  });
  for (const c of FIX.cases) {
    it(c.name, () => {
      const comments = c.comments.map((x: any) => ({ id: x.id, body: x.body, createdAt: x.created_at, authorAssociation: x.author_association }));
      const want = (c.clientWant ?? c.want).map((e: any) => ({ r: e.r, n: e.n }));
      const sort = (l: { r: string; n: number }[]) => [...l].sort((a, b) => (a.r < b.r ? -1 : a.r > b.r ? 1 : a.n - b.n));
      expect(sort(pickLoopMark(comments, c.since, FIX.self))).toEqual(sort(want));
      // GitHub#868: the earliest start of the counting registration, read the daemon's way (null = none written)
      const last = countingMarks(comments, c.since).pop();
      expect(last ? parseMark(last.body, FIX.self).notBefore : null).toEqual(c.wantNb ?? null);
    });
  }
});

// ---- the readers ----

const REPO = 'luosky/arkknights-tool';
const OTHER = 'luosky/arkknights-data';
const KEY = REPO.toLowerCase();
const K = (n: number, repo = KEY) => `${repo}#${n}`;
const NOW = Date.parse('2026-11-12T12:00:00Z');
const BLOCKED = 'pending/blocked';
const MARK = (ends: string) => `## 等前置\n\n<!-- agent-blocked-by: ${ends} resume=pending/agent -->`;

function issue(n: number, labels: string[], extra: Record<string, unknown> = {}) {
  return {
    number: n,
    node_id: `I_tool_${n}`,
    title: `issue ${n}`,
    state: 'open',
    html_url: `https://github.com/${REPO}/issues/${n}`,
    updated_at: '2026-11-12T05:35:00Z',
    labels: labels.map((name) => ({ name, color: 'ededed' })),
    assignees: [],
    milestone: null,
    user: { login: 'luosky' },
    parent_issue_url: null,
    sub_issues_summary: { total: 0, completed: 0, percent_completed: 0 },
    issue_dependencies_summary: { blocked_by: 0, total_blocked_by: 0, blocking: 0, total_blocking: 0 },
    ...extra,
  };
}
function pr(n: number, state: 'open' | 'closed', merged: boolean) {
  // a closed one last touched long ago: outside the repository source (open + the last 14 days)
  return { ...issue(n, []), node_id: `PR_tool_${n}`, state, ...(state === 'closed' ? { updated_at: '2026-01-01T00:00:00Z' } : {}), pull_request: { merged_at: merged ? '2026-11-11T00:00:00Z' : null }, draft: false };
}
let seq = 0;
function comment(fake: FakeGitHub, n: number, body: string, createdAt: string, authorAssociation = 'MEMBER', repo = KEY) {
  const key = `${repo}#${n}`;
  const list = fake.state.w.comments.get(key) ?? [];
  list.push({ id: `IC_${++seq}`, url: `https://github.com/${repo}/issues/${n}#c${seq}`, createdAt, bodyHTML: body, body, author: { login: 'luosky-bot-pusher' }, authorAssociation });
  fake.state.w.comments.set(key, list);
}
function unlabeled(fake: FakeGitHub, n: number, at: string, label = BLOCKED) {
  const key = `${KEY}#${n}`;
  const list = fake.state.w.labelEvents.get(key) ?? [];
  list.push({ id: list.length + 1, event: 'unlabeled', label: { name: label }, actor: { login: 'luosky-bot-pusher' }, created_at: at });
  fake.state.w.labelEvents.set(key, list);
}

let fake: FakeGitHub;
afterEach(async () => {
  await fake?.close();
});
async function start(issues: any[], others: any[] = []) {
  fake = await startFakeGitHub({ repos: new Map([[KEY, issues], ...(others.length ? [[OTHER.toLowerCase(), others] as [string, any[]]] : [])]) });
  return fake;
}
const client = () => new GitHubClient({ api: fake.api, web: fake.web }, FAKE_TOKEN);
const src = () => parseSource(REPO) as Extract<SourceConfig, { kind: 'repo' }>;
const read = (label = BLOCKED) => fetchRepo(client(), src(), NOW, undefined, label);
const ops = () => fake.log.map((e) => e.operation).filter(Boolean);

/** the arkknights-tool shape: #55 open (no label), #56–#58 wait in a chain, registered only in comments */
async function chain() {
  await start([issue(55, ['pending/PR']), issue(56, [BLOCKED]), issue(57, [BLOCKED]), issue(58, [BLOCKED])]);
  comment(fake, 56, MARK('#55'), '2026-11-12T05:34:59Z');
  comment(fake, 57, MARK('#56'), '2026-11-12T05:35:01Z');
  comment(fake, 58, MARK('#57'), '2026-11-12T05:35:04Z');
}

describe('the chain that started #429', () => {
  it('draws the three arrows and the badges, from comments alone (GitHub "Blocked by" empty)', async () => {
    await chain();
    const snap = await read();
    const g = buildGraph(snap.items, snap.items, BLOCKED);
    expect(g.edges).toEqual([
      { from: K(55), to: K(56), open: true },
      { from: K(56), to: K(57), open: true },
      { from: K(57), to: K(58), open: true },
    ]);
    expect(g.nodes.get(K(55))!.blockingAhead).toBe(3);
    for (const n of [56, 57, 58]) expect(g.nodes.get(K(n))!.blockedByOpen).toBe(1);
    expect(g.unknown).toBe(0);
    // #55 has no relation of its own, but it is drawn: shown, not "hidden, no relations"
    expect(g.entries).toBe(4);
    expect(g.noRelation).toBe(0);
    // the ends in the source were taken from the read itself: no request per prerequisite
    expect(ops().filter((o) => o === 'CavilLoopEnd')).toHaveLength(0);
    expect(ops().filter((o) => o === 'CavilLoopBlocked')).toHaveLength(1);
  });

  it('the same items with the setting off: GitHub relations only — no arrows, no extra request', async () => {
    await chain();
    const snap = await read('');
    expect(ops()).not.toContain('CavilLoopBlocked');
    expect(snap.items.every((i) => i.loopBlocked === undefined)).toBe(true);
    const g = buildGraph(snap.items, snap.items, '');
    expect(g.edges).toHaveLength(0);
  });

  it('read under one label, drawn under another: unknown (never "waits for nothing"), and the next sync reads again', async () => {
    await chain();
    const snap = await read();
    const g = buildGraph(snap.items, snap.items, 'waiting');
    expect(g.edges).toHaveLength(0);
    expect(g.unknown).toBe(0); // nothing carries "waiting": nothing to read under it
    const old = snap.items.map((i) => (i.loopBlocked ? { ...i, loopBlocked: { ...i.loopBlocked, label: 'old' } } : i));
    const other = buildGraph(old, old, BLOCKED);
    expect(other.edges).toHaveLength(0);
    expect(other.unknown).toBe(3);
    expect(loopKnown(snap.items, BLOCKED)).toBe(true);
    expect(loopKnown(snap.items, 'waiting')).toBe(false);
    // a cached snapshot from before #429 (no loopBlocked at all): the open waiting issues are unknown
    const pre = snap.items.map(({ loopBlocked: _l, ...rest }) => rest);
    expect(buildGraph(pre as any, pre as any, BLOCKED).unknown).toBe(3);
  });

  it('a sync round under a new label reads in full even when the change check says "unchanged"', async () => {
    await chain();
    const first = await syncRound(client(), [src()], new Map(), NOW, new Map(), 3_600_000, () => {}, BLOCKED);
    const prev = new Map<string, SourceSnapshot>(first.snapshots);
    // same label: the check may keep the snapshot
    fake.log.length = 0;
    const again = await syncRound(client(), [src()], prev, NOW + 1000, first.checks, 3_600_000, () => {}, BLOCKED);
    expect(again.unchanged).toEqual([src().key]);
    // another label: the kept snapshot was read under the old one — a full read, under the new one
    fake.log.length = 0;
    const relabelled = await syncRound(client(), [src()], prev, NOW + 2000, first.checks, 3_600_000, () => {}, 'waiting');
    expect(relabelled.unchanged).toEqual([]);
    expect(relabelled.replaced[0].items.find((i) => i.number === 56)!.loopBlocked).toEqual({ label: 'waiting', ends: [] });
  });
});

describe('merging with GitHub relations, and what a registration may name', () => {
  it('a registration and a GitHub "Blocked by" naming the same pair: one arrow', async () => {
    await start([issue(55, []), issue(56, [BLOCKED], { issue_dependencies_summary: { blocked_by: 1, total_blocked_by: 1, blocking: 0, total_blocking: 0 } })]);
    fake.state.w.relations.set(`${KEY}#56`, {
      parent: null,
      subIssues: [],
      blockedBy: [{ number: 55, title: 'issue 55', url: `https://github.com/${REPO}/issues/55`, state: 'OPEN', stateReason: null, repository: { nameWithOwner: REPO } }],
      blocking: [],
    } as any);
    comment(fake, 56, MARK('#55'), '2026-11-12T05:34:59Z');
    const snap = await read();
    const it56 = snap.items.find((i) => i.number === 56)!;
    expect(it56.relations!.blockedBy.map((b) => b.key)).toEqual([K(55)]);
    expect(it56.loopBlocked!.ends.map((b) => b.key)).toEqual([K(55)]);
    const g = buildGraph(snap.items, snap.items, BLOCKED);
    expect(g.edges).toEqual([{ from: K(55), to: K(56), open: true }]);
  });

  it('a pull request, another repository, an end outside the sources, and one this account cannot see', async () => {
    await start([issue(56, [BLOCKED]), pr(60, 'closed', true), pr(61, 'open', false), pr(62, 'open', false)], [{ ...issue(45, []), node_id: 'I_data_45', html_url: `https://github.com/${OTHER}/issues/45` }]);
    fake.state.w.hiddenEnds.add(`${KEY}#99`);
    comment(fake, 56, MARK(`#60 #61 ${OTHER}#45 #99 #56`), '2026-11-12T05:34:59Z');
    // GitHub#718: the repository source reads its whole history: #60 (merged long ago) and #61 are both in it
    const snap = await read();
    const ends = snap.items.find((i) => i.number === 56)!.loopBlocked!.ends;
    expect(ends.map((e) => [e.key, e.state, e.kind ?? 'issue'])).toEqual([
      [K(60), 'merged', 'pr'],
      [K(61), 'open', 'pr'],
      [K(45, OTHER.toLowerCase()), 'open', 'issue'],
    ]);
    // #45 / #99 (outside the source) were asked for one by one; #56 naming itself is ignored. #60 / #61 are in the
    // source: taken from the read when their list page was already complete, asked for one by one otherwise
    // (GitHub#808: each page's registrations are read with the page, before the other lists are done)
    const asked = ops().filter((o) => o === 'CavilLoopEnd').length;
    expect(asked).toBeGreaterThanOrEqual(2);
    expect(asked).toBeLessThanOrEqual(4);
    const g = buildGraph(snap.items, snap.items, BLOCKED);
    expect(g.nodes.get(K(60))!.kind).toBe('pr');
    expect(g.nodes.get(K(60))!.item).not.toBeNull(); // in the source (GitHub#718: its whole history)
    expect(g.nodes.get(K(45, OTHER.toLowerCase()))!.item).toBeNull(); // not in the sources: dashed
    expect(g.nodes.get(K(61))!.item).not.toBeNull(); // in the source: a PR node drawn only because a registration names it
    expect(g.edges).toEqual([
      { from: K(45, OTHER.toLowerCase()), to: K(56), open: true },
      { from: K(60), to: K(56), open: false },
      { from: K(61), to: K(56), open: true },
    ]);
    expect(g.nodes.get(K(56))!.blockedByOpen).toBe(2);
    // a PR goes in only as the end a registration names: #56, #60 and #61 are shown, nothing hidden
    expect(g.entries).toBe(3);
    // #62, a PR nobody names, is still never drawn
    expect(g.nodes.has(K(62))).toBe(false);
    expect(g.noRelation).toBe(1);
  });

  it('only the registration after the waiting label was last removed counts; an older one does not', async () => {
    await start([issue(55, []), issue(56, [BLOCKED]), issue(70, [])]);
    comment(fake, 56, MARK('#70'), '2026-11-10T00:00:00Z');
    unlabeled(fake, 56, '2026-11-11T00:00:00Z');
    unlabeled(fake, 56, '2026-11-11T00:00:00Z', 'other-label');
    let snap = await read();
    expect(snap.items.find((i) => i.number === 56)!.loopBlocked!.ends).toEqual([]);
    comment(fake, 56, MARK('#55'), '2026-11-12T00:00:00Z');
    snap = await read();
    expect(snap.items.find((i) => i.number === 56)!.loopBlocked!.ends.map((e) => e.key)).toEqual([K(55)]);
  });

  it('walks back older pages until it reaches the last removal of the label (and no further)', async () => {
    await start([issue(55, []), issue(56, [BLOCKED]), issue(70, [])]);
    fake.state.w.loopPage = 2;
    unlabeled(fake, 56, '2026-11-01T00:00:00Z');
    for (let i = 0; i < 3; i++) unlabeled(fake, 56, `2026-11-02T0${i}:00:00Z`, 'noise');
    comment(fake, 56, MARK('#70'), '2026-10-30T00:00:00Z'); // before the removal: does not count
    comment(fake, 56, MARK('#55'), '2026-11-03T00:00:00Z'); // the one that counts, on an older page
    for (let i = 0; i < 4; i++) comment(fake, 56, `chatter ${i}`, `2026-11-04T0${i}:00:00Z`);
    const snap = await read();
    expect(snap.items.find((i) => i.number === 56)!.loopBlocked!.ends.map((e) => e.key)).toEqual([K(55)]);
    const more = fake.log.filter((e) => e.operation === 'CavilLoopBlockedMore');
    expect(more.length).toBeGreaterThan(1); // it did walk back
    // it stopped once a page reached back to the removal: the oldest comment's page was never asked for
    expect(more.filter((e) => e.variables?.comments && e.variables?.commentsBefore === 'lc:0')).toHaveLength(0);
  });
});

describe('read whole or not at all', () => {
  it('a registration read that fails fails the source read (nothing half-read is stored)', async () => {
    await chain();
    fake.state.w.failLoop.add(`${KEY}#57`);
    await expect(read()).rejects.toThrow();
  });
  it('an older page that fails fails the read too', async () => {
    await chain();
    fake.state.w.loopPage = 1;
    comment(fake, 56, 'chatter', '2026-11-12T06:00:00Z');
    fake.state.w.failLoopPages = true;
    await expect(read()).rejects.toThrow();
  });
  it('a prerequisite read that fails for another reason than "not there" fails the read', async () => {
    await start([issue(56, [BLOCKED])]);
    comment(fake, 56, MARK('#77'), '2026-11-12T05:34:59Z');
    fake.state.answerOverride = (e) => (e.operation === 'CavilLoopEnd' ? { status: 502, body: { message: 'Server Error' } } : null);
    await expect(read()).rejects.toThrow();
  });
  it('the sync round keeps the previous snapshot when the registration read fails', async () => {
    await chain();
    const first = await syncRound(client(), [src()], new Map(), NOW, new Map(), 0, () => {}, BLOCKED);
    fake.state.w.failLoop.add(`${KEY}#56`);
    const second = await syncRound(client(), [src()], first.snapshots, NOW + 1, new Map(), 0, () => {}, BLOCKED);
    expect(second.status[0].ok).toBe(false);
    expect(second.snapshots.get(src().key)).toBe(first.snapshots.get(src().key));
  });
});

describe('the one-item re-read goes through the same reader', () => {
  it('a re-read item carries its registration into the cached snapshot', async () => {
    await chain();
    const snap = await read();
    comment(fake, 56, MARK('#57'), '2026-11-12T07:00:00Z');
    const fresh = await fetchItem(client(), REPO, 56, NOW + 1, BLOCKED);
    expect(fresh.loopBlocked!.ends.map((e) => e.key)).toEqual([K(57)]);
    const [changed] = applyFreshItem([snap], fresh);
    expect(changed.items.find((i) => i.number === 56)!.loopBlocked).toEqual(fresh.loopBlocked);
    // the setting off: no registration read, and none put on the item
    const off = await fetchItem(client(), REPO, 56, NOW + 2, '');
    expect(off.loopBlocked).toBeUndefined();
  });
  it('fetchSource passes the setting on to a repository source', async () => {
    await chain();
    const snap = await fetchSource(client(), src(), NOW, BLOCKED);
    expect(snap.items.find((i) => i.number === 58)!.loopBlocked!.ends.map((e) => e.key)).toEqual([K(57)]);
  });
});

// PR #437 code review round 1: the Project read path, on the recorded board (#350 carries the waiting
// label; GitHub records #349 blocks #350; #181 is closed and blocks nobody)
describe('a Project source reads the registrations too', () => {
  const BOARD = 'org/gigleai/11';
  const PROJECT = parseSource('https://github.com/orgs/GigleAI/projects/11') as Extract<SourceConfig, { kind: 'project' }>;
  const CK = (n: number) => `gigleai/cavil-loop#${n}`;
  async function board() {
    fake = await startFakeGitHub({ projects: new Map([[BOARD, loadRelationPages()]]) });
    // the registration names #349 (also GitHub's "Blocked by": one arrow) and #181 (registration only)
    comment(fake, 350, MARK('#349 #181'), '2026-11-10T08:00:00Z', 'MEMBER', 'gigleai/cavil-loop');
  }
  it('an issue on the board with only a registration gets its arrow, read through the Project read itself', async () => {
    await board();
    const snap = await fetchSource(client(), PROJECT, NOW, BLOCKED);
    expect(fake.log.filter((e) => e.operation === 'CavilLoopBlocked')).toHaveLength(1);
    // the batch asked only for the open issues carrying the label
    const asked = fake.log.find((e) => e.operation === 'CavilLoopBlocked')!.variables!.ids as string[];
    const it350 = snap.items.find((i) => i.key === CK(350))!;
    expect(asked).toEqual(snap.items.filter((i) => i.kind === 'issue' && i.state === 'open' && i.labels.some((l) => l.name === BLOCKED)).map((i) => i.nodeId));
    expect(asked).toContain(it350.nodeId);
    expect(it350.loopBlocked!.ends.map((e) => e.key)).toEqual([CK(181), CK(349)]);
    const g = buildGraph(snap.items, snap.items, BLOCKED);
    expect(g.edges.filter((e) => e.to === CK(350))).toEqual([
      { from: CK(181), to: CK(350), open: false },
      { from: CK(349), to: CK(350), open: true },
    ]);
    // the setting off: the same board read sends no registration request and draws GitHub's arrow only
    fake.log.length = 0;
    const off = await fetchSource(client(), PROJECT, NOW, '');
    expect(fake.log.some((e) => e.operation === 'CavilLoopBlocked')).toBe(false);
    expect(buildGraph(off.items, off.items, '').edges.filter((e) => e.to === CK(350))).toEqual([{ from: CK(349), to: CK(350), open: true }]);
  });
  it('a registration read that fails fails the Project read, and the sync round keeps the previous snapshot', async () => {
    await board();
    const first = await syncRound(client(), [PROJECT], new Map(), NOW, new Map(), 0, () => {}, BLOCKED);
    expect(first.status[0].ok).toBe(true);
    fake.state.w.failLoop.add(CK(350));
    await expect(fetchSource(client(), PROJECT, NOW + 1, BLOCKED)).rejects.toThrow();
    const second = await syncRound(client(), [PROJECT], first.snapshots, NOW + 2, new Map(), 0, () => {}, BLOCKED);
    expect(second.status[0].ok).toBe(false);
    expect(second.snapshots.get(PROJECT.key)).toBe(first.snapshots.get(PROJECT.key));
  });
});

// PR #437 code review round 1: a draft PR named by a registration — the graph says what the board and the table say
describe('a pull request a registration waits for keeps its draft mark', () => {
  const draftPr = (n: number, draft: boolean, updated = '2026-11-12T05:35:00Z') => ({ ...pr(n, 'open', false), draft, updated_at: updated });
  const boardSays = (draft: boolean | null) => ({ tone: stateTone('pr', 'open', null, draft), text: badgeText('pr', 'open', null, draft) });
  it('in the source: grey "草稿", the same words and colour as the board card', async () => {
    await start([issue(56, [BLOCKED]), draftPr(61, true)]);
    comment(fake, 56, MARK('#61'), '2026-11-12T05:34:59Z');
    const snap = await read();
    expect(snap.items.find((i) => i.number === 61)!.isDraft).toBe(true);
    const n = buildGraph(snap.items, snap.items, BLOCKED).nodes.get(K(61))!;
    expect(n.isDraft).toBe(true);
    expect({ tone: nodeTone(n), text: nodeBadge(n) }).toEqual(boardSays(true));
    expect(boardSays(true)).toEqual({ tone: 'neutral', text: '草稿' });
  });
  it('outside the source: the draft mark comes from the prerequisite read', async () => {
    // a draft PR in another repository, which is not a source here
    await start([issue(56, [BLOCKED])], [{ ...draftPr(63, true), node_id: 'PR_data_63' }]);
    comment(fake, 56, MARK(`${OTHER}#63`), '2026-11-12T05:34:59Z');
    const snap = await read();
    const OK = K(63, OTHER.toLowerCase());
    const end = snap.items.find((i) => i.number === 56)!.loopBlocked!.ends[0];
    expect(end).toMatchObject({ key: OK, kind: 'pr', isDraft: true });
    expect(fake.log.filter((e) => e.operation === 'CavilLoopEnd')).toHaveLength(1);
    const n = buildGraph(snap.items, snap.items, BLOCKED).nodes.get(OK)!;
    expect(n.item).toBeNull();
    expect({ tone: nodeTone(n), text: nodeBadge(n) }).toEqual(boardSays(true));
  });
  it('marked ready for review: the node turns green "开" and is redrawn (its look changed)', async () => {
    await start([issue(56, [BLOCKED]), draftPr(61, true)]);
    comment(fake, 56, MARK('#61'), '2026-11-12T05:34:59Z');
    const before = buildGraph((await read()).items, (await read()).items, BLOCKED).nodes.get(K(61))!;
    fake.state.repos.get(KEY)!.find((r: any) => r.number === 61).draft = false;
    const snap = await read();
    const after = buildGraph(snap.items, snap.items, BLOCKED).nodes.get(K(61))!;
    expect({ tone: nodeTone(after), text: nodeBadge(after) }).toEqual(boardSays(false));
    expect(boardSays(false)).toEqual({ tone: 'open', text: '开' });
    expect(after.look).not.toBe(before.look);
  });
  it('merged and closed still win over a draft mark (the one rule)', async () => {
    await start([issue(56, [BLOCKED]), { ...draftPr(64, true), state: 'closed', pull_request: { merged_at: '2026-11-11T00:00:00Z' } }]);
    comment(fake, 56, MARK('#64'), '2026-11-12T05:34:59Z');
    const snap = await read();
    const n = buildGraph(snap.items, snap.items, BLOCKED).nodes.get(K(64))!;
    expect({ tone: nodeTone(n), text: nodeBadge(n) }).toEqual({ tone: stateTone('pr', 'merged', null, true), text: badgeText('pr', 'merged', null, true) });
    expect(nodeTone(n)).toBe('done');
  });
});

// GigleAI/cavil-loop#526: the daemon takes a registration on a pull request too. The case that
// started it: PR #521 (Closes #473; #473 is a sub-issue of #466) carries the waiting label and a
// registration naming #523 — and the graph showed neither #521 nor #523.
describe('a registration on a pull request (GitHub#526)', () => {
  const rel = (n: number) => ({ number: n, title: `issue ${n}`, url: `https://github.com/${REPO}/issues/${n}`, state: 'OPEN', stateReason: null, repository: { nameWithOwner: REPO } });
  const openPr = (n: number, labels: string[], body: string, extra: Record<string, unknown> = {}) => ({ ...pr(n, 'open', false), labels: labels.map((name) => ({ name, color: 'ededed' })), body, ...extra });
  /** #466 holds #473; PR #521 closes #473 and waits for #523 (registered on the PR only) */
  async function prCase(opts: { boxed?: boolean; prLabels?: string[]; prState?: 'open' | 'closed' } = {}) {
    const boxed = opts.boxed ?? true;
    const prItem = openPr(521, opts.prLabels ?? [BLOCKED, 'autopilot'], 'feat: 中英文切换（3/4）\n\nCloses #473');
    if (opts.prState === 'closed') Object.assign(prItem, { state: 'closed', pull_request: { merged_at: null } });
    await start([
      issue(466, ['pending/PR'], boxed ? { sub_issues_summary: { total: 1, completed: 0, percent_completed: 0 } } : {}),
      issue(473, ['pending/PR'], boxed ? { parent_issue_url: `https://api.github.com/repos/${REPO}/issues/466` } : {}),
      issue(523, ['doing/agent']),
      prItem,
    ]);
    if (boxed) {
      fake.state.w.relations.set(K(466), { parent: null, subIssues: [rel(473)], blockedBy: [], blocking: [] } as any);
      fake.state.w.relations.set(K(473), { parent: rel(466), subIssues: [], blockedBy: [], blocking: [] } as any);
    }
    comment(fake, 521, MARK('#523'), '2026-11-13T21:57:22Z');
  }

  it('the PR goes in with its prerequisite: an open arrow #523 → #521, in the box #473 sits in', async () => {
    await prCase();
    const snap = await read();
    const it521 = snap.items.find((i) => i.number === 521)!;
    expect(it521.kind).toBe('pr');
    expect(it521.loopBlocked!.ends.map((e) => e.key)).toEqual([K(523)]);
    // the one batch asked for the PR as well; #523 came from the read itself
    const asked = fake.log.find((e) => e.operation === 'CavilLoopBlocked')!.variables!.ids as string[];
    expect(asked).toEqual([it521.nodeId]);
    expect(ops().filter((o) => o === 'CavilLoopEnd')).toHaveLength(0);
    const g = buildGraph(snap.items, snap.items, BLOCKED);
    expect(g.edges).toEqual([{ from: K(523), to: K(521), open: true }]);
    const n521 = g.nodes.get(K(521))!;
    expect(n521.kind).toBe('pr');
    expect(n521.item).not.toBeNull();
    expect(n521.blockedByOpen).toBe(1);
    expect(n521.parent).toBe(K(466));
    expect(g.nodes.get(K(473))!.parent).toBe(K(466));
    expect(g.nodes.get(K(466))!.children).toEqual([K(473), K(521)]);
    expect(g.nodes.get(K(523))!.parent).toBeNull();
    // GitHub#636: PR #521 closes #473 — a dashed link, and #523 counts #473 behind the PR it holds
    expect(g.links).toEqual([{ from: K(521), to: K(473), open: true }]);
    expect(g.nodes.get(K(523))!.blockingAhead).toBe(2);
    expect(g.nodes.get(K(473))!.prBlocked).toEqual([K(521)]);
    expect(g.nodes.get(K(473))!.blockedByOpen).toBe(0);
    // drawn: #466, #473, #521 and #523 (an end); nothing picked is left out or unknown
    expect(g.entries).toBe(4);
    expect(g.noRelation).toBe(0);
    expect(g.unknown).toBe(0);
  });

  it('its linked issue drawn at the top level (or not drawn): the PR sits at the top level', async () => {
    await prCase({ boxed: false });
    const snap = await read();
    const g = buildGraph(snap.items, snap.items, BLOCKED);
    expect(g.edges).toEqual([{ from: K(523), to: K(521), open: true }]);
    expect(g.nodes.get(K(521))!.parent).toBeNull();
    // #473 has no relation of its own here: not drawn, and the PR does not pull it in
    expect(g.nodes.has(K(473))).toBe(false);
    expect(g.noRelation).toBe(2); // #466, #473
  });

  it('a PR without the label, or a closed one, is not read and not drawn (a stale marker is not a wait)', async () => {
    for (const opts of [{ prLabels: ['pending/review'] }, { prState: 'closed' as const }]) {
      await prCase(opts);
      const snap = await read();
      expect(fake.log.some((e) => e.operation === 'CavilLoopBlocked')).toBe(false);
      const pr521 = snap.items.find((i) => i.number === 521);
      if (pr521) expect(pr521.loopBlocked).toEqual({ label: BLOCKED, ends: [] });
      const g = buildGraph(snap.items, snap.items, BLOCKED);
      expect(g.nodes.has(K(521))).toBe(false);
      expect(g.nodes.has(K(523))).toBe(false);
      await fake.close();
    }
  });

  it('a snapshot from before #526 (the PR carries no registration): unknown, never "waits for nothing" — and the next sync reads in full', async () => {
    await prCase();
    const first = await syncRound(client(), [src()], new Map(), NOW, new Map(), 3_600_000, () => {}, BLOCKED);
    const snap = first.snapshots.get(src().key)!;
    const pre = { ...snap, items: snap.items.map((i) => (i.kind === 'pr' ? (({ loopBlocked: _l, ...rest }) => rest)(i) : i)) } as SourceSnapshot;
    expect(loopKnown(snap.items, BLOCKED)).toBe(true);
    expect(loopKnown(pre.items, BLOCKED)).toBe(false);
    const g = buildGraph(pre.items, pre.items, BLOCKED);
    expect(g.unknown).toBe(1);
    expect(g.nodes.has(K(521))).toBe(false);
    // the same snapshot as it was read: the change check may keep it
    fake.log.length = 0;
    const kept = await syncRound(client(), [src()], first.snapshots, NOW + 1000, first.checks, 3_600_000, () => {}, BLOCKED);
    expect(kept.unchanged).toEqual([src().key]);
    // the pre-#526 one: a full read that brings the PR's registration
    fake.log.length = 0;
    const again = await syncRound(client(), [src()], new Map([[src().key, pre]]), NOW + 2000, first.checks, 3_600_000, () => {}, BLOCKED);
    expect(again.unchanged).toEqual([]);
    expect(again.replaced[0].items.find((i) => i.number === 521)!.loopBlocked!.ends.map((e) => e.key)).toEqual([K(523)]);
  });

  it('read whole or not at all: a PR whose registration cannot be read fails the source read', async () => {
    await prCase();
    fake.state.w.failLoop.add(K(521));
    await expect(read()).rejects.toThrow();
  });

  it('the one-item re-read of the PR carries its registration too', async () => {
    await prCase();
    const fresh = await fetchItem(client(), REPO, 521, NOW + 1, BLOCKED);
    expect(fresh.loopBlocked!.ends.map((e) => e.key)).toEqual([K(523)]);
    expect((await fetchItem(client(), REPO, 521, NOW + 2, '')).loopBlocked).toBeUndefined();
  });
});
