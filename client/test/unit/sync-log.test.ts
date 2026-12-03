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
//   8. Nothing private: no credential, no cursor, no address with its query, no answer's text.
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
const FIELDS = new Set(['t', 'round', 'hand', 'source', 'stage', 'page', 'item', 'try', 'queued', 'ms', 'result', 'status', 'gql', 'phase', 'outcome', 'pages', 'error']);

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

async function boot(opts: { board?: boolean; readAttemptMs?: number; before?: () => void; retryDelaysMs?: number[] } = {}) {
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
    fullReadEveryMs: 0,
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
      expect(requests(1).find((l) => l.stage === 'repo-open' && l.page === 1)).toMatchObject({ result: 'ok' });
      expect(endOf(REPO_KEY, 1)).toMatchObject({ outcome: 'failed', error: 'timeout' });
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
