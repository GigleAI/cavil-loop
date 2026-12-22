// GigleAI/cavil-loop#904: an item on the waiting label that carries the "等人处理" label too — a notice (it goes
// on by itself) or a stop. The rule runs the same cases as the daemon's (tests/fixtures/blocked-notices.json,
// tests/blocked-notice.test.sh); the reader runs against the fake GitHub; the card's words come from waitCard.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_BLOCKED_LABELS, noticeVerdict, type MarkComment } from '../../src/shared/blocked';
import { fetchItem } from '../../src/data/itemRefresh';
import { GitHubClient } from '../../src/data/github';
import { fetchRepo } from '../../src/data/fetchSources';
import { loopKnown, type LoopNames } from '../../src/data/loopBlocked';
import { readBlocked } from '../../src/data/blocked';
import { waitCard } from '../../src/data/waitCard';
import { parseSource } from '../../src/shared/sources';
import type { Item, RelatedIssue, SourceConfig } from '../../src/shared/types';
import { startFakeGitHub, type FakeGitHub } from '../fake-github/server';
import { FAKE_TOKEN } from './helpers';

const here = dirname(fileURLToPath(import.meta.url));
const FIX = JSON.parse(readFileSync(join(here, '../../../tests/fixtures/blocked-notices.json'), 'utf8'));
const at = (n: number) => new Date(1767225600_000 + n * 1000).toISOString().replace('.000', '');

describe('notice or stop: the same cases as the daemon', () => {
  const cases = FIX.cases.filter((c: any) => c.on);
  it('has cases of all three answers', () => {
    expect([...new Set(cases.map((c: any) => c.client ?? c.want))].sort()).toEqual(['notice', 'stop', 'unknown']);
  });
  for (const c of cases) {
    it(c.name, () => {
      const since = c.events.filter((e: any) => e[1] === 'unlabeled' && e[2] === FIX.blocked).pop();
      const turns = c.events.filter((e: any) => e[2] === FIX.human).map((e: any) => ({ event: e[1], id: `LE_${e[0]}` }));
      const comments: MarkComment[] = c.comments.map((x: any) => ({ id: x[0], body: x[1], createdAt: at(x[0]), authorAssociation: x[3] }));
      expect(noticeVerdict(turns, comments, since ? at(since[0]) : '')).toBe(c.client ?? c.want);
    });
  }
});

// ---- the reader ----

const REPO = 'acme/demo';
const K = (n: number) => `${REPO}#${n}`;
const NAMES: LoopNames = { blocked: 'pending/blocked', human: 'pending/human' };
const issue = (n: number, labels: string[]) => ({
  number: n, node_id: `I_${n}`, title: `issue ${n}`, state: 'open', html_url: `https://github.com/${REPO}/issues/${n}`, updated_at: '2026-01-01T00:00:00Z',
  labels: labels.map((name) => ({ name, color: 'ededed' })), assignees: [], milestone: null, user: { login: 'user-1' }, parent_issue_url: null,
  sub_issues_summary: { total: 0, completed: 0, percent_completed: 0 }, issue_dependencies_summary: { blocked_by: 0, total_blocked_by: 0, blocking: 0, total_blocking: 0 },
});
let fake: FakeGitHub;
afterEach(async () => {
  await fake?.close();
});
async function setup() {
  fake = await startFakeGitHub({ projects: new Map(), repos: new Map([[REPO, [issue(1, []), issue(2, ['pending/blocked', 'pending/human']), issue(3, ['pending/blocked'])]]]) });
  const ev = (id: number, name: string) => ({ id, event: 'labeled' as const, label: { name }, actor: { login: 'loop' }, created_at: at(id) });
  for (const n of [2, 3]) {
    fake.state.w.labelEvents.set(K(n), [ev(1, 'pending/blocked'), ...(n === 2 ? [ev(2, 'pending/human')] : [])]);
    fake.state.w.comments.set(K(n), [{ id: `IC_${n}`, url: '', createdAt: at(10), bodyHTML: '', author: { login: 'loop' }, body: `<!-- agent-blocked-by: #1 not-before=2030-01-02T03:04Z notice=LE_${K(2)}_2 -->`, authorAssociation: 'MEMBER' } as any]);
  }
  return new GitHubClient({ api: fake.api, web: fake.web }, FAKE_TOKEN);
}
const read = async (c: GitHubClient, names: LoopNames | string = NAMES) => (await fetchRepo(c, parseSource(REPO) as SourceConfig & { kind: 'repo' }, Date.now(), 20, names)).items;
const asked = () => fake.log.filter((e) => e.operation === 'CavilLoopNotice').length;

describe('reading it from GitHub', () => {
  it('the label record is asked for only where both labels are on', async () => {
    const items = await read(await setup());
    const by = new Map(items.map((i) => [i.number, i]));
    expect(by.get(2)!.loopBlocked).toMatchObject({ notBefore: Date.parse('2030-01-02T03:04Z') / 1000, notice: { human: 'pending/human', verdict: 'notice' } });
    expect(by.get(2)!.loopBlocked!.ends.map((e) => e.number)).toEqual([1]);
    expect(by.get(3)!.loopBlocked!.notice).toBeUndefined();
    expect(asked()).toBe(1);
  });
  it('walks back page by page to the label it needs', async () => {
    const c = await setup();
    const w = fake.state.w;
    w.labelEvents.get(K(2))!.push(...[3, 4, 5].map((id) => ({ id, event: 'labeled' as const, label: { name: 'x' }, actor: { login: 'u' }, created_at: at(id) })));
    w.loopPage = 2;
    expect((await read(c)).find((i) => i.number === 2)!.loopBlocked!.notice!.verdict).toBe('notice');
    expect(asked()).toBe(2);
  });
  it('a label record that cannot be read: "could not tell", and the board is still read', async () => {
    const c = await setup();
    fake.state.w.failNotice.add(K(2));
    const it2 = (await read(c)).find((i) => i.number === 2)!;
    expect(it2.loopBlocked!.notice!.verdict).toBe('unknown');
    expect(it2.loopBlocked!.ends.map((e) => e.number)).toEqual([1]);
    expect(asked()).toBeGreaterThan(0);
  });
  it('a cache from before, or read for another label name, is read again; the one-item re-read carries it too', async () => {
    const c = await setup();
    const old = await read(c, 'pending/blocked');
    expect(loopKnown(old, 'pending/blocked')).toBe(true);
    expect(loopKnown(old, NAMES)).toBe(false);
    const now = await read(c);
    expect(loopKnown(now, NAMES)).toBe(true);
    expect(loopKnown(now, { ...NAMES, human: 'pending/人' })).toBe(true); // nobody carries that label
    expect((await fetchItem(c, REPO, 2, Date.now(), NAMES)).loopBlocked?.notice?.verdict).toBe('notice');
  });
  it('"等前置…" sees the same: a notice is not a pause; put on again it is', async () => {
    const c = await setup();
    expect((await readBlocked(c, REPO, 2, NAMES.blocked, NAMES.human)).notice).toBe('notice');
    expect((await readBlocked(c, REPO, 3, NAMES.blocked, NAMES.human)).notice).toBeNull();
    fake.state.w.labelEvents.get(K(2))!.push({ id: 9, event: 'labeled', label: { name: 'pending/human' }, actor: { login: 'loop' }, created_at: at(20) });
    expect((await readBlocked(c, REPO, 2, NAMES.blocked, NAMES.human)).notice).toBe('stop');
  });
});

// ---- the card ----

const hand = { human: 'pending/human', agent: 'pending/agent', running: 'doing/agent' };
const NOW = Date.parse('2026-12-22T00:00:00Z');
const end = (n: number, o: Partial<RelatedIssue> = {}): RelatedIssue => ({ key: K(n), repo: REPO, number: n, title: '', url: '', state: 'open', stateReason: null, ...o });
const item = (labels: string[], loop: Partial<NonNullable<Item['loopBlocked']>> = {}, blockedBy: RelatedIssue[] = []): Item =>
  ({ key: K(2), repo: REPO, number: 2, kind: 'issue', state: 'open', labels: labels.map((name) => ({ name, color: '' })), relations: { parent: null, subIssues: [], blockedBy, blocking: [] }, loopBlocked: { label: NAMES.blocked, ends: [], ...loop } }) as unknown as Item;
const card = (it: Item) => waitCard(it, hand, DEFAULT_BLOCKED_LABELS, NOW);

describe('what the card says', () => {
  it('only what is unfinished, both sources together, each once', () => {
    const c = card(item([NAMES.blocked], { ends: [end(1), end(3, { state: 'closed', stateReason: 'completed' }), end(4, { kind: 'pr', state: 'merged' }), end(5, { state: 'closed', stateReason: 'not_planned' })] }, [end(1), end(6, { key: 'other/x#6', repo: 'other/x' })]))!;
    expect(c).toEqual({ refs: ['#1', '#5', 'other/x#6'], total: 3, notBefore: null, notice: null });
  });
  it('many: the first three, and how many in all', () => {
    const c = card(item([NAMES.blocked], { ends: [1, 3, 4, 5, 6].map((n) => end(n)) }))!;
    expect([c.refs, c.total]).toEqual([['#1', '#3', '#4'], 5]);
  });
  it('an earliest start still ahead is given; one that has passed is not', () => {
    expect(card(item([NAMES.blocked], { notBefore: NOW / 1000 + 60 }))!.notBefore).toBe(NOW + 60_000);
    expect(card(item([NAMES.blocked], { notBefore: NOW / 1000 - 60 }))!.notBefore).toBeNull();
  });
  it('the verdict only with both labels and no other flow label; not read (or for another name) = unknown', () => {
    const both = [NAMES.blocked, NAMES.human];
    for (const verdict of ['notice', 'stop', 'unknown'] as const) expect(card(item(both, { notice: { human: NAMES.human, verdict } }))!.notice).toBe(verdict);
    expect(card(item(both))!.notice).toBe('unknown');
    expect(card(item(both, { notice: { human: 'old/name', verdict: 'notice' } }))!.notice).toBe('unknown');
    expect(card(item([...both, 'pending/PR'], { notice: { human: NAMES.human, verdict: 'notice' } }))!.notice).toBeNull();
    expect(card(item([NAMES.blocked], { notice: { human: NAMES.human, verdict: 'notice' } }))!.notice).toBeNull();
  });
  it('nothing without the waiting label, or once closed', () => {
    expect(card(item([NAMES.human]))).toBeNull();
    expect(card({ ...item([NAMES.blocked]), state: 'closed' })).toBeNull();
  });
});
