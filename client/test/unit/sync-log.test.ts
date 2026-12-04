// GigleAI/cavil-loop#807: the sync log. Every read the window sends to GitHub is one line of
// `sync.log` — round, refresh by hand or not, source, stage, page, try, time, how it ended (and where
// a request that got no answer broke) — and every source ends its round with one more line. Real
// controller, the real Rust back end as a child process writing the real file, the fake GitHub over
// HTTP; each failure is made on purpose and read back from the file.
//   1. A normal round: the stages, pages numbered from 1, each source's end line counting its answers.
//   2. No answer / a body that stops: timed out waiting for the head / in the body, on the right page.
//   3. A dropped connection: tried again by the back end, logged once with where it broke.
//   4. A 502 then an answer: two tries of the same page. A 429: the limit, then the reads it held back.
//   5. A GraphQL error: its type, never GitHub's words.
//   6. A refresh by hand stopped by its time limit: the stopped read and the source's end, as by hand.
//   7. The detail panel's read, and GitHub unreachable (nothing listening: the connection never comes up).
//   7b. The change check (PR #809 review round 1): the board's field list, each item page by its
//      number, each repository probe; a page that fails — refused, or answered without a version tag — is
//      logged on that page and never as a success.
//   8. Nothing private: no credential, no cursor, no address with its query, no answer's text.
// Every entry (conditional read, REST list, GraphQL) logs how the read finally ended, its answer's
// checks and parsing included (PR #809 review round 1), checked side by side without the back end.
// The front end's mapping of each place a request can break (connect / head / body / the whole budget,
// timed out or not) is checked without the back end at the end; the back end's own side of it in
// src-tauri/crates/core/src/http.rs and synclog.rs.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { Controller } from '../../src/app/controller';
import { createController } from '../support/controller';
import { HoldingBackend, manualClock } from '../support/held';
import { REREAD_READ_LIMIT_MS } from '../../src/shared/config';
import { Cache } from '../support/cache';
import { FileStore } from '../support/credentials';
import { HarnessBackend } from '../support/harness';
import { startFakeGitHub, type FakeGitHub, type LoggedRequest } from '../fake-github/server';
import { FAKE_TOKEN, FIXTURE_NOW, tempDir, trustedList } from './helpers';
import { waitUntil } from '../support/wait';
import { GitHubClient, type SyncLogLine } from '../../src/data/github';
import { proxyFetch, type Backend } from '../../src/backend/backend';

const REPO = 'GigleAI/cavil-loop';
const REPO_KEY = 'repo:gigleai/cavil-loop';
const BOARD = 'https://github.com/orgs/GigleAI/projects/11';
const LIMIT_S = REREAD_READ_LIMIT_MS / 1000;
/** the only fields a line may have (the back end refuses any other) */
const FIELDS = new Set(['t', 'round', 'hand', 'source', 'stage', 'page', 'item', 'try', 'queued', 'ms', 'result', 'status', 'gql', 'phase', 'outcome', 'pages', 'error', 'landed', 'via', 'bytes', 'sends']);

let fake: FakeGitHub;
let fakeOpen = true;
let dir: string;
let caches: Cache[] = [];
let controllers: Controller[] = [];
let backends: HarnessBackend[] = [];
let holds: HoldingBackend[] = [];

beforeEach(async () => {
  fake = await startFakeGitHub();
  fakeOpen = true;
  // the repository's lists come in pages of 5
  fake.state.restPageSize = 5;
  fake.state.inbox.threads = [];
  fake.state.inbox.comments.clear();
  dir = tempDir();
});
afterEach(async () => {
  for (const c of controllers) c.stopTimer();
  for (const h of holds) h.releaseAll();
  holds = [];
  await Promise.all(backends.map((b) => b.close()));
  for (const c of caches) c.close();
  caches = [];
  controllers = [];
  backends = [];
  if (fakeOpen) await fake.close();
});

const logDir = () => join(dir, 'logs');

async function boot(opts: { board?: boolean; readAttemptMs?: number; before?: () => void; retryDelaysMs?: number[]; fullReadEveryMs?: number } = {}) {
  const cache = new Cache(join(dir, 'cache.sqlite'));
  caches.push(cache);
  cache.setSetting('trustedCredentials', trustedList(FAKE_TOKEN));
  const credentials = new FileStore(join(dir, 'cred'));
  await credentials.set(FAKE_TOKEN);
  const clock = manualClock(FIXTURE_NOW);
  const endpoints = { api: fake.api, web: fake.web };
  const harness = new HarnessBackend({
    db: join(dir, 'cache.sqlite'),
    endpoints,
    credentials,
    now: clock.now,
    sleep: async () => {},
    logDir: logDir(),
    ...(opts.readAttemptMs !== undefined ? { readAttemptMs: opts.readAttemptMs } : {}),
  });
  backends.push(harness);
  const backend = new HoldingBackend(harness);
  holds.push(backend);
  const c = await createController({
    backend,
    endpoints,
    now: clock.now,
    timers: clock.timers,
    defaultClientId: '',
    followUpSyncMs: 600_000,
    readRetryDelaysMs: opts.retryDelaysMs ?? [0, 0],
    // 0 = no change check (every round reads in full); the change-check cases set it
    fullReadEveryMs: opts.fullReadEveryMs ?? 0,
  });
  controllers.push(c);
  c.addSource(REPO);
  if (opts.board) c.addSource(BOARD);
  opts.before?.();
  await c.start();
  expect(c.getState().phase).toBe('ready');
  return { c, clock, backend };
}

type Line = SyncLogLine & { t: string };

function lines(): Line[] {
  const f = join(logDir(), 'sync.log');
  if (!existsSync(f)) return [];
  return readFileSync(f, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Line);
}
const logText = () => (existsSync(join(logDir(), 'sync.log')) ? readFileSync(join(logDir(), 'sync.log'), 'utf8') : '');
const requests = (round?: number) => lines().filter((l) => l.try !== undefined && (round === undefined || l.round === round));
const endOf = (source: string, round: number) => lines().find((l) => l.outcome !== undefined && l.source === source && l.round === round);
/** the log lines are sent without waiting: wait for the end line of each source of `round` */
const ended = (round: number, ...sources: string[]) => waitUntil(() => sources.every((s) => endOf(s, round)), `round ${round} logged`, () => lines().slice(-5));

const isOpenList = (e: LoggedRequest) => e.method === 'GET' && e.path.startsWith(`/api/repos/${REPO}/issues?`) && e.path.includes('state=open');
const pageOf = (e: LoggedRequest) => Number(new URL(`http://x${e.path}`).searchParams.get('page') ?? 1);

describe('a normal round', () => {
  it('one line per request: the stage, the page from 1, try 1, ok 200; each source ends with how many of its requests were answered', async () => {
    await boot({ board: true });
    await ended(1, REPO_KEY, BOARD_KEY());
    for (const l of lines()) {
      for (const k of Object.keys(l)) expect(FIELDS.has(k), k).toBe(true);
      expect(l.t).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    }
    const r1 = requests(1);
    const viewer = r1.find((l) => l.stage === 'viewer')!;
    expect(viewer).toMatchObject({ round: 1, hand: false, try: 1, result: 'ok', status: 200 });
    expect(viewer.source).toBeUndefined();
    expect(viewer.page).toBeUndefined();
    // the repository's open list: as many pages as GitHub was asked for, numbered 1, 2, …
    const open = r1.filter((l) => l.source === REPO_KEY && l.stage === 'repo-open');
    const asked = fake.log.filter(isOpenList);
    expect(asked.length).toBeGreaterThanOrEqual(2);
    expect(open.map((l) => l.page)).toEqual(asked.map((_, i) => i + 1));
    expect(open.every((l) => l.result === 'ok' && l.status === 200 && l.try === 1 && typeof l.ms === 'number')).toBe(true);
    // GitHub#824: how each went over the line — the fake GitHub is on this machine, so straight; one try; its body's bytes
    for (const l of r1) expect(l, JSON.stringify(l)).toMatchObject({ via: 'direct', sends: 1, bytes: expect.any(Number) });
    expect(open.every((l) => l.bytes! > 0)).toBe(true);
    expect(r1.some((l) => l.source === REPO_KEY && l.stage === 'repo-recent' && l.page === 1)).toBe(true);
    expect(r1.some((l) => l.source === REPO_KEY && l.stage === 'repo-closed' && l.page === 1)).toBe(true);
    expect(r1.some((l) => l.source === REPO_KEY && l.stage === 'relations' && l.page === 1)).toBe(true);
    // the board: its items page by page
    const items = r1.filter((l) => l.source === BOARD_KEY() && l.stage === 'board-items');
    expect(items.map((l) => l.page)).toEqual(items.map((_, i) => i + 1));
    expect(items.length).toBe(fake.log.filter((e) => e.operation === 'CavilProjectItems').length);
    // each source's end: read, with the count of its answered requests
    for (const key of [REPO_KEY, BOARD_KEY()]) {
      const end = endOf(key, 1)!;
      expect(end).toMatchObject({ outcome: 'read', hand: false });
      expect(end.pages).toBe(r1.filter((l) => l.source === key && l.result === 'ok').length);
      expect(end.pages).toBeGreaterThan(0);
    }
  });
});

/** the board's source key, as the client made it */
function BOARD_KEY(): string {
  return controllers[controllers.length - 1].getState().sources.find((s) => s.kind === 'project')!.key;
}

describe('where a request without an answer broke', () => {
  for (const [how, phase] of [
    ['hang', 'head'],
    ['stall', 'body'],
  ] as const) {
    it(`${how} on the open list's page 2: timed out ${phase === 'head' ? 'waiting for the head' : 'in the body'}, logged on that page; the source fails "timeout"`, async () => {
      await boot({ readAttemptMs: 300, before: () => (fake.state.breakAnswer = (e) => (isOpenList(e) && pageOf(e) === 2 ? how : null)) });
      await ended(1, REPO_KEY);
      const p2 = requests(1).filter((l) => l.stage === 'repo-open' && l.page === 2);
      expect(fake.log.filter((e) => isOpenList(e) && pageOf(e) === 2).every((e) => e.broken === how)).toBe(true);
      // the back end tried it 5 times on new connections: still one try of the window's
      expect(p2).toEqual([expect.objectContaining({ source: REPO_KEY, try: 1, result: 'timeout', phase })]);
      // GitHub#824: every try the back end made is counted, and so are the half bodies of a stall (none of a hang)
      const tries = fake.log.filter((e) => isOpenList(e) && pageOf(e) === 2).length;
      expect(p2[0]).toMatchObject({ via: 'direct', sends: tries });
      expect(tries).toBeGreaterThan(1);
      if (how === 'hang') expect(p2[0].bytes).toBe(0);
      else expect(p2[0].bytes).toBeGreaterThan(0);
      expect(requests(1).find((l) => l.stage === 'repo-open' && l.page === 1)).toMatchObject({ result: 'ok' });
      // GitHub#808: page 1 was shown before page 2 broke: the source ends as a partial refresh
      expect(endOf(REPO_KEY, 1)).toMatchObject({ outcome: 'partial', error: 'timeout' });
      expect(endOf(REPO_KEY, 1)!.landed).toBeGreaterThan(0);
    }, 60_000);
  }

  it('a connection dropped every time: a network failure before the head (not a time-out)', async () => {
    await boot({ before: () => (fake.state.breakAnswer = (e) => (isOpenList(e) ? 'close' : null)) });
    await ended(1, REPO_KEY);
    expect(requests(1).filter((l) => l.stage === 'repo-open')).toEqual([expect.objectContaining({ page: 1, try: 1, result: 'network', phase: 'head' })]);
    expect(endOf(REPO_KEY, 1)).toMatchObject({ outcome: 'failed', error: 'network' });
  }, 60_000);
});

describe("GitHub's refusals", () => {
  it('a 502 then an answer: try 1 says 502, try 2 ok, the same page', async () => {
    let n = 0;
    await boot({ before: () => (fake.state.answerOverride = (e) => (isOpenList(e) && pageOf(e) === 1 && n++ === 0 ? { status: 502, body: { message: 'Server Error' } } : null)) });
    await ended(1, REPO_KEY);
    expect(requests(1).filter((l) => l.stage === 'repo-open' && l.page === 1)).toEqual([
      expect.objectContaining({ try: 1, result: 'http', status: 502 }),
      expect.objectContaining({ try: 2, result: 'ok', status: 200 }),
    ]);
    expect(endOf(REPO_KEY, 1)).toMatchObject({ outcome: 'read' });
  });

  it('a 429: "rate-limited" with its status; the reads after it are held back without being sent ("held")', async () => {
    await boot({
      board: true,
      before: () =>
        (fake.state.answerOverride = (e) =>
          isOpenList(e) ? { status: 429, body: { message: 'secondary rate limit LIMIT-WORDS-807' }, headers: { 'retry-after': '60' } } : null),
    });
    await ended(1, REPO_KEY, BOARD_KEY());
    const limited = requests(1).filter((l) => l.result === 'rate-limited');
    expect(limited).toEqual([expect.objectContaining({ source: REPO_KEY, stage: 'repo-open', page: 1, status: 429 })]);
    expect(endOf(REPO_KEY, 1)).toMatchObject({ outcome: 'failed', error: 'rate-limited' });
    // a read refused by the gate after the limit, without going out
    const after = lines().indexOf(limited[0] as Line);
    expect(lines().slice(after + 1).some((l) => l.result === 'held')).toBe(true);
    expect(logText()).not.toContain('LIMIT-WORDS-807');
  });

  it("a GraphQL error: its type, never GitHub's words", async () => {
    await boot({
      board: true,
      before: () =>
        (fake.state.answerOverride = (e) =>
          e.operation === 'CavilProjectItems' ? { status: 200, body: { data: null, errors: [{ type: 'NOT_FOUND', message: 'Could not resolve ERROR-WORDS-807' }] } } : null),
    });
    await ended(1, REPO_KEY, BOARD_KEY());
    expect(requests(1).filter((l) => l.stage === 'board-items')).toEqual([expect.objectContaining({ source: BOARD_KEY(), page: 1, result: 'graphql', gql: ['NOT_FOUND'] })]);
    expect(endOf(BOARD_KEY(), 1)).toMatchObject({ outcome: 'failed', error: 'graphql' });
    expect(endOf(REPO_KEY, 1)).toMatchObject({ outcome: 'read' });
    expect(logText()).not.toContain('ERROR-WORDS-807');
  });
});

describe('a refresh by hand stopped by its time limit', () => {
  it('the read it stopped says "stopped", under a round marked by hand; the source ends failed "stopped"', async () => {
    const { c, clock, backend } = await boot();
    await ended(1, REPO_KEY);
    backend.hold((cmd, args) => cmd === 'request' && isOpenList({ method: String(args?.method), path: String(args?.url ?? '').replace(fake.api, '/api') } as LoggedRequest));
    let answered = false;
    void c.reread().then(() => (answered = true));
    await waitUntil(() => backend.held() === 1, 'the read is held');
    clock.by(LIMIT_S);
    await waitUntil(() => answered, 'answered at the limit');
    await ended(2, REPO_KEY);
    expect(requests(2).every((l) => l.hand === true)).toBe(true);
    expect(requests(2).filter((l) => l.stage === 'repo-open')).toEqual([expect.objectContaining({ page: 1, try: 1, result: 'stopped' })]);
    expect(endOf(REPO_KEY, 2)).toMatchObject({ outcome: 'failed', error: 'stopped', hand: true });
  });
});

describe('outside a round', () => {
  it("the detail panel's read: stage detail, the item, page 1 — no round, no source", async () => {
    const { c } = await boot();
    await ended(1, REPO_KEY);
    const item = c.getBoardData().items[0];
    const r = await c.loadDetail(item.key);
    expect(r.ok).toBe(true);
    await waitUntil(() => lines().some((l) => l.stage === 'detail'), 'the detail read is logged');
    const d = lines().filter((l) => l.stage === 'detail');
    expect(d[0]).toMatchObject({ item: `${item.repo}#${item.number}`, page: 1, try: 1, result: 'ok' });
    expect(d[0].round).toBeUndefined();
    expect(d[0].source).toBeUndefined();
  });

  it('GitHub unreachable (nothing listening): the account check fails before a connection, and every source ends failed "network"', async () => {
    const { c } = await boot({ board: true });
    await ended(1, REPO_KEY, BOARD_KEY());
    await fake.close();
    fakeOpen = false;
    await c.syncNow();
    await ended(2, REPO_KEY, BOARD_KEY());
    expect(requests(2)).toEqual([expect.objectContaining({ stage: 'viewer', try: 1, result: 'network', phase: 'connect' })]);
    expect(endOf(REPO_KEY, 2)).toMatchObject({ outcome: 'failed', error: 'network', pages: 0 });
    expect(endOf(BOARD_KEY(), 2)).toMatchObject({ outcome: 'failed', error: 'network', pages: 0 });
  }, 60_000);
});

describe('nothing private in the log', () => {
  it('no credential, no cursor, no address or query, no title or body text of an answer', async () => {
    const { c } = await boot({ board: true });
    await ended(1, REPO_KEY, BOARD_KEY());
    const item = c.getBoardData().items[0];
    await c.loadDetail(item.key);
    await waitUntil(() => lines().some((l) => l.stage === 'detail'), 'the detail read is logged');
    const text = logText();
    expect(text.length).toBeGreaterThan(0);
    expect(text).not.toContain(FAKE_TOKEN);
    expect(text).not.toMatch(/bearer|authorization|token/i);
    // a URL, its query (a REST page link), or a GraphQL variable (a board cursor)
    expect(text).not.toContain('?');
    expect(text).not.toContain('http');
    const cursors = fake.log.map((e) => e.variables?.after).filter((x): x is string => typeof x === 'string' && x.length > 0);
    expect(cursors.length).toBeGreaterThan(0);
    for (const cur of cursors) expect(text).not.toContain(`"${cur}"`);
    // what GitHub answered: titles of the items read
    for (const it of c.getBoardData().items) expect(text).not.toContain(it.title);
  });
});

describe('the window maps where the back end says a request broke (no back end)', () => {
  /** a back end that answers every request as broken there */
  const answering = (answer: unknown): Backend => ({ call: (async () => answer) as Backend['call'] });
  const broke = (phase: string, timeout: boolean): Backend => answering({ error: 'network', message: 'timeout: global SYSTEM-WORDS-807', phase, timeout });
  for (const [phase, timeout, result] of [
    ['connect', true, 'timeout'],
    ['connect', false, 'network'],
    ['head', true, 'timeout'],
    ['body', true, 'timeout'],
    ['whole', true, 'timeout'],
  ] as const) {
    it(`${phase}${timeout ? ', timed out' : ''} → ${result} / ${phase}`, async () => {
      const got: SyncLogLine[] = [];
      const client = new GitHubClient({ api: 'https://api.github.com', web: 'https://github.com' }, null, proxyFetch(broke(phase, timeout), 1)).tagged(
        { stage: 'detail', item: 'o/n#1' },
        (l) => got.push(l),
      );
      await expect(client.graphql('query CavilItemDetail { x }', { after: 'CURSOR-807' })).rejects.toThrow();
      expect(got).toEqual([expect.objectContaining({ stage: 'detail', item: 'o/n#1', try: 1, result, phase })]);
      expect(JSON.stringify(got)).not.toMatch(/SYSTEM-WORDS-807|CURSOR-807/);
    });
  }

  // GitHub#824: the back end's `net` goes into the line as it said it — on a success and on a failure
  it('how the request went over the line: via, bytes, sends — on an answer and on a time-out', async () => {
    const got: SyncLogLine[] = [];
    const ep = { api: 'https://api.github.com', web: 'https://github.com' };
    const ok = answering({ status: 200, headers: [], body: '{"data":{"x":1}}', net: { via: 'system', bytes: 50000, sends: 1 } });
    await new GitHubClient(ep, null, proxyFetch(ok, 1)).tagged({ stage: 'detail' }, (l) => got.push(l)).graphql('query CavilY { x }', {});
    const late = answering({ error: 'network', message: 'timeout', phase: 'whole', timeout: true, net: { via: 'system-socks', bytes: 50000, sends: 2 } });
    await expect(new GitHubClient(ep, null, proxyFetch(late, 1)).tagged({ stage: 'detail' }, (l) => got.push(l)).graphql('query CavilY { x }', {})).rejects.toThrow();
    expect(got).toEqual([
      expect.objectContaining({ result: 'ok', status: 200, via: 'system', bytes: 50000, sends: 1 }),
      expect.objectContaining({ result: 'timeout', phase: 'whole', via: 'system-socks', bytes: 50000, sends: 2 }),
    ]);
  });

  it('a `net` out of shape leaves nothing of it in the line (never a proxy address)', async () => {
    const got: SyncLogLine[] = [];
    const ep = { api: 'https://api.github.com', web: 'https://github.com' };
    const odd = answering({ status: 200, headers: [], body: '{"data":{"x":1}}', net: { via: '127.0.0.1:7897', bytes: '50000', sends: -1 } });
    await new GitHubClient(ep, null, proxyFetch(odd, 1)).tagged({ stage: 'detail' }, (l) => got.push(l)).graphql('query CavilY { x }', {});
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ result: 'ok' });
    for (const k of ['via', 'bytes', 'sends']) expect(got[0]).not.toHaveProperty(k);
  });

  it('a write is not logged; a client without a sink logs nothing', async () => {
    const got: SyncLogLine[] = [];
    const ok = answering({ status: 200, headers: [], body: '{"data":{"x":1}}' });
    const ep = { api: 'https://api.github.com', web: 'https://github.com' };
    const client = new GitHubClient(ep, null, proxyFetch(ok, 1)).tagged({}, (l) => got.push(l));
    await client.graphql('mutation CavilX { x }', {});
    await client.rest('PATCH', '/x', {});
    expect(got).toEqual([]);
    await client.graphql('query CavilY { x }', {});
    expect(got).toEqual([expect.objectContaining({ try: 1, result: 'ok', status: 200 })]);
    await new GitHubClient(ep, null, proxyFetch(ok, 1)).graphql('query CavilY { x }', {});
    expect(got).toHaveLength(1);
  });
});

describe('the change check (PR #809 review round 1)', () => {
  const BOARD_STORE = 'org/gigleai/11';
  /** the board grown to 200 items: its REST item list (what the change check reads) has two pages */
  function twoPageBoard() {
    const pages = fake.state.projects.get(BOARD_STORE)!;
    const all = pages.flatMap((p) => p.items.nodes);
    const extra = Array.from({ length: 200 - all.length }, (_, i) => {
      const copy = JSON.parse(JSON.stringify(all[0]));
      copy.id = `PVTI_log_${i}`;
      copy.content.number = 70_000 + i;
      copy.content.id = `I_log_${i}`;
      return copy;
    });
    const nodes = [...all, ...extra];
    const page = (from: number, to: number, cursor: string, more: boolean) => ({ ...pages[0], items: { totalCount: 0, pageInfo: { hasNextPage: more, endCursor: cursor }, nodes: nodes.slice(from, to) } });
    fake.state.projects.set(BOARD_STORE, [page(0, 100, 'cursor-1', true), page(100, 200, 'cursor-2', false)]);
  }
  const itemPages = (e: LoggedRequest) => e.method === 'HEAD' && /\/projectsV2\/11\/items/.test(e.path);
  const secondPage = (e: LoggedRequest) => itemPages(e) && /[?&]after=100(&|$)/.test(e.path);

  it("each request under its own stage: the board's field list, its item list's pages 1 and 2; the repository's probe", async () => {
    const { c } = await boot({ board: true, fullReadEveryMs: 600_000, before: twoPageBoard });
    await ended(1, REPO_KEY, BOARD_KEY());
    expect(c.getBoardData().items.length).toBeGreaterThanOrEqual(200);
    const from = fake.log.length;
    await c.syncNow();
    await ended(2, REPO_KEY, BOARD_KEY());
    const board = requests(2).filter((l) => l.source === BOARD_KEY());
    expect(board.filter((l) => l.stage === 'change-check-fields')).toEqual([expect.objectContaining({ page: 1, try: 1, result: 'ok' })]);
    // one line per item page GitHub was asked for, numbered as asked
    const asked = fake.log.slice(from).filter(itemPages);
    expect(asked).toHaveLength(2);
    expect(board.filter((l) => l.stage === 'change-check').map((l) => [l.page, l.result])).toEqual([
      [1, 'ok'],
      [2, 'ok'],
    ]);
    const repo = requests(2).filter((l) => l.source === REPO_KEY && l.stage === 'change-check-repo');
    expect(repo).toEqual([expect.objectContaining({ page: 1, item: REPO, result: 'ok' })]);
  });

  for (const [what, fault, want] of [
    ['answered without a version tag', 'no-etag', [{ try: 1, result: 'http', status: 200 }]],
    [
      'refused with a 502 (asked three times)',
      { status: 502 },
      [
        { try: 1, result: 'http', status: 502 },
        { try: 2, result: 'http', status: 502 },
        { try: 3, result: 'http', status: 502 },
      ],
    ],
  ] as const) {
    it(`page 2 ${what}: logged on page 2, never as a success; page 1 ok`, async () => {
      const { c } = await boot({ board: true, fullReadEveryMs: 600_000, before: twoPageBoard });
      await ended(1, REPO_KEY, BOARD_KEY());
      fake.state.checkFault = (e) => (secondPage(e) ? (fault as never) : null);
      const from = fake.log.length;
      await c.syncNow();
      await ended(2, REPO_KEY, BOARD_KEY());
      expect(fake.log.slice(from).filter(secondPage).length).toBe(want.length);
      const check = requests(2).filter((l) => l.source === BOARD_KEY() && l.stage === 'change-check');
      expect(check.filter((l) => l.page === 1)).toEqual([expect.objectContaining({ try: 1, result: 'ok' })]);
      expect(check.filter((l) => l.page === 2)).toEqual(want.map((w) => expect.objectContaining(w)));
      // a check that could not tell sends the board to a full read, which succeeds
      expect(requests(2).some((l) => l.source === BOARD_KEY() && l.stage === 'board-items' && l.result === 'ok')).toBe(true);
      expect(endOf(BOARD_KEY(), 2)).toMatchObject({ outcome: 'read' });
    });
  }
});

describe('every entry logs how the read finally ended, its checks and parsing included (no back end)', () => {
  const EP = { api: 'https://api.github.com', web: 'https://github.com' };
  /** a client whose every request gets `answer`, logging into `got` */
  function over(answer: () => Response) {
    const got: SyncLogLine[] = [];
    const client = new GitHubClient(EP, null, async () => answer()).tagged({ stage: 'notifications' }, (l) => got.push(l));
    return { client, got };
  }
  const entries = {
    conditional: (c: GitHubClient) => c.conditional('GET', '/notifications', null),
    restList: (c: GitHubClient) => c.restList('/notifications'),
    graphql: (c: GitHubClient) => c.graphql('query CavilY { x }', {}),
  };

  it('a 200 whose body is not JSON: every entry throws and logs one failed line ("network"), none says ok', async () => {
    for (const [name, call] of Object.entries(entries)) {
      const { client, got } = over(() => new Response('not-json', { status: 200, headers: { etag: 'v1' } }));
      await expect(call(client), name).rejects.toThrow();
      expect(got, name).toEqual([expect.objectContaining({ try: 1, result: 'network' })]);
    }
  });

  it('a 200 missing what the entry needs (a version tag / an array / data): one failed line, none says ok', async () => {
    const cases: [keyof typeof entries, () => Response, string][] = [
      ['conditional', () => new Response('[]', { status: 200 }), 'http'],
      ['restList', () => new Response('{}', { status: 200 }), 'http'],
      ['graphql', () => new Response('{}', { status: 200 }), 'graphql'],
    ];
    for (const [name, answer, result] of cases) {
      const { client, got } = over(answer);
      await expect(entries[name](client), name).rejects.toThrow();
      expect(got, name).toEqual([expect.objectContaining({ try: 1, result })]);
    }
  });

  it('a well-formed answer: one ok line each; a 304 with its version tag is ok too', async () => {
    const answers: Record<keyof typeof entries, () => Response> = {
      conditional: () => new Response('[]', { status: 200, headers: { etag: 'v1' } }),
      restList: () => new Response('[]', { status: 200 }),
      graphql: () => new Response('{"data":{"x":1}}', { status: 200 }),
    };
    for (const [name, call] of Object.entries(entries) as [keyof typeof entries, (c: GitHubClient) => Promise<unknown>][]) {
      const { client, got } = over(answers[name]);
      await call(client);
      expect(got, name).toEqual([expect.objectContaining({ try: 1, result: 'ok', status: 200 })]);
    }
    const { client, got } = over(() => new Response(null, { status: 304, headers: { etag: 'v1' } }));
    expect((await client.conditional('GET', '/notifications', 'v1')).status).toBe(304);
    expect(got).toEqual([expect.objectContaining({ try: 1, result: 'ok', status: 304 })]);
  });
});
