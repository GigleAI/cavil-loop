// GigleAI/cavil-loop#808: a source read page by page — what a read that fails half way leaves on the
// board and on disk, and the one rule every landing goes by (data/landing.ts).
// Real controller, the real Rust back end as a child process, the fake GitHub over HTTP (its lists paged
// small, a page refused / held / never answered). Every assertion is made on both the board data in
// memory and the cache on disk; every "nothing landed" has a "this did land" next to it.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { Controller } from '../../src/app/controller';
import { createController } from '../support/controller';
import { Cache } from '../support/cache';
import { FileStore } from '../support/credentials';
import { HarnessBackend } from '../support/harness';
import { startFakeGitHub, type FakeGitHub, type LoggedRequest } from '../fake-github/server';
import { FAKE_TOKEN, FIXTURE_NOW, tempDir, trustedList } from './helpers';
import { markOf, mergeCopies, newerPart } from '../../src/data/landing';
import { parseSource } from '../../src/shared/sources';
import type { Item, SourceConfig, SourceSnapshot } from '../../src/shared/types';

const PROJECT_URL = 'https://github.com/orgs/GigleAI/projects/11';
const PROJECT_KEY = 'project:org/gigleai/11';
const BOARD = 'org/gigleai/11';
const REPO = 'GigleAI/cavil-loop';
const REPO_KEY = 'repo:gigleai/cavil-loop';
const K = (n: number) => `gigleai/cavil-loop#${n}`;
const MIN = 60_000;

let fake: FakeGitHub;
let dir: string;
let caches: Cache[] = [];
let controllers: Controller[] = [];
let backends: HarnessBackend[] = [];

beforeEach(async () => {
  fake = await startFakeGitHub({ itemTimes: true });
  dir = tempDir();
});
afterEach(async () => {
  for (const c of controllers) c.stopTimer();
  await Promise.all(backends.map((b) => b.close()));
  for (const c of caches) c.close();
  caches = [];
  controllers = [];
  backends = [];
  await fake.close();
});

/** a back-end call the test answers itself (undefined = the real back end answers) */
type Intercept = (cmd: string, args: any, real: () => Promise<any>) => Promise<any> | undefined;

async function ready(opts: { sources?: string[]; readAttemptMs?: number; seed?: (cache: Cache) => void; noStart?: boolean; intercept?: { fn: Intercept | null } } = {}) {
  const cache = new Cache(join(dir, 'cache.sqlite'));
  caches.push(cache);
  cache.setSetting('trustedCredentials', trustedList(FAKE_TOKEN));
  opts.seed?.(cache);
  const credentials = new FileStore(join(dir, 'cred'));
  await credentials.set(FAKE_TOKEN);
  const clock = { t: FIXTURE_NOW };
  const endpoints = { api: fake.api, web: fake.web };
  const harness = new HarnessBackend({
    db: join(dir, 'cache.sqlite'),
    endpoints,
    credentials,
    now: () => clock.t,
    sleep: async () => {},
    ...(opts.readAttemptMs !== undefined ? { readAttemptMs: opts.readAttemptMs } : {}),
  });
  backends.push(harness);
  const backend = opts.intercept
    ? { call: (cmd: string, args?: Record<string, unknown>) => opts.intercept!.fn?.(cmd, args, () => harness.call(cmd, args)) ?? harness.call(cmd, args) }
    : harness;
  const c = await createController({ backend, endpoints, now: () => clock.t, defaultClientId: '', followUpSyncMs: 600_000, readRetryDelaysMs: [0, 0] });
  controllers.push(c);
  for (const s of opts.sources ?? [PROJECT_URL]) c.addSource(s);
  if (!opts.noStart) {
    await c.start();
    expect(c.getState().phase).toBe('ready');
  }
  return { c, cache, clock, harness };
}

/** one round, `min` minutes after the previous one; returns what it sent */
async function round(c: Controller, clock: { t: number }, min = 1) {
  clock.t += min * MIN;
  const n = fake.log.length;
  await c.syncNow();
  return fake.log.slice(n);
}

const until = async (cond: () => boolean, what: string, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};

const repoIssues = () => fake.state.repos.get('gigleai/cavil-loop')!;
const shownIn = (c: Controller, key: string) => (c as any).snapshots.get(key) as SourceSnapshot | undefined;
const onDisk = (cache: Cache, key: string) => cache.loadSnapshots().get(key);
const itemIn = (snap: SourceSnapshot | undefined, n: number) => snap?.items.find((i) => i.key === K(n)) ?? null;
const statusOf = (c: Controller, key: string) => c.getState().sync.sources.find((s) => s.sourceKey === key)!;
const pageOf = (e: LoggedRequest) => Number(new URL(`http://x${e.path}`).searchParams.get('page') ?? 1);
/** whole reads of the repository: its open list's first page (each whole read asks for it once) */
const repoFullReads = (l: LoggedRequest[]) => l.filter((e) => e.method === 'GET' && e.path.startsWith('/api/repos/GigleAI/cavil-loop/issues?') && e.path.includes('state=open') && pageOf(e) === 1).length;
const sinceLists = (l: LoggedRequest[]) => l.filter((e) => e.method === 'GET' && /\/repos\/GigleAI\/cavil-loop\/issues\?state=all&since=/.test(e.path));
const sinceOf = (e: LoggedRequest) => new URL(`http://x${e.path}`).searchParams.get('since');
const isRepoList = (e: LoggedRequest) => e.method === 'GET' && e.path.startsWith('/api/repos/GigleAI/cavil-loop/issues?');
const boardChanges = (e: LoggedRequest) => e.method === 'GET' && /\/projectsV2\/11\/items\?.*q=/.test(e.path);
const nodes = () => fake.state.projects.get(BOARD)!.flatMap((p) => p.items.nodes);
const nodeOf = (n: number) => nodes().find((x: any) => x.content?.number === n)!;
const boardStatus = (snap: SourceSnapshot | undefined, n: number) => itemIn(snap, n)?.projects[0]?.status ?? null;

/** the open issues on GitHub get a new title (and update time) */
function retitleOpen(at: number): number[] {
  const open = repoIssues().filter((i) => i.state === 'open');
  for (const i of open) {
    i.title = `new ${i.number}`;
    i.updated_at = new Date(at).toISOString();
  }
  return open.map((i) => i.number);
}

/** a card moved on github.com: its board item's own time moves, the issue's does not */
function moveCard(n: number, status: string, at: number) {
  const node = nodeOf(n);
  const v = node.fieldValues.nodes.find((f: any) => f.__typename === 'ProjectV2ItemFieldSingleSelectValue' && f.field?.name === 'Status');
  v.name = status;
  node.updatedAt = new Date(at).toISOString();
}

// ---------------------------------------------------------------------------

describe('the rule: two copies of one item from the same read', () => {
  const base = (over: Partial<Item>, status: string | null, itemUpdatedAt?: string): Item =>
    ({
      key: K(1),
      nodeId: 'I_1',
      repo: REPO,
      number: 1,
      title: 't',
      url: '',
      kind: 'issue',
      state: 'open',
      stateReason: null,
      isDraft: null,
      updatedAt: '2026-11-01T00:00:00Z',
      labels: [],
      assignees: [],
      milestone: null,
      author: null,
      parent: null,
      subIssues: null,
      linkedPrs: [],
      projects: [{ projectKey: PROJECT_KEY, projectTitle: 'b', itemId: 'PVTI_1', iteration: null, status, ...(itemUpdatedAt ? { itemUpdatedAt } : {}) }],
      sources: [PROJECT_KEY],
      seenAt: 1,
      ...over,
    }) as Item;

  it('a part with the later GitHub time wins, whichever copy came first; the other part is judged on its own', () => {
    const oldStatus = base({ title: 'same' }, 'Todo', '2026-11-01T00:00:00Z');
    const newStatus = base({ title: 'same' }, 'Done', '2026-11-01T00:05:00Z');
    for (const [first, second] of [
      [oldStatus, newStatus],
      [newStatus, oldStatus],
    ]) {
      // in both orders of arrival (and of the requests' order)
      for (const [s1, s2] of [
        [1, 2],
        [2, 1],
      ]) {
        const m = mergeCopies(first, markOf(first, 7, s1), second, markOf(second, 7, s2));
        expect(m.item.projects[0].status).toBe('Done');
        expect(m.item.title).toBe('same');
        expect(m.mark.board!.at).toBe(Date.parse('2026-11-01T00:05:00Z'));
      }
    }
  });

  it('equal or missing times: the copy whose request went out later wins that part', () => {
    const a = base({ title: 'a' }, 'Todo'); // no board time
    const b = base({ title: 'b' }, 'Done', '2026-11-01T00:05:00Z');
    // the content times are equal, the board time is missing on one side: both parts go by the request order
    expect(mergeCopies(a, markOf(a, 7, 1), b, markOf(b, 7, 2)).item).toMatchObject({ title: 'b', projects: [{ status: 'Done' }] });
    expect(mergeCopies(b, markOf(b, 7, 2), a, markOf(a, 7, 3)).item).toMatchObject({ title: 'a', projects: [{ status: 'Todo' }] });
    expect(mergeCopies(b, markOf(b, 7, 3), a, markOf(a, 7, 1)).item).toMatchObject({ title: 'b', projects: [{ status: 'Done' }] });
    // an unreadable time is not a time either
    expect(newerPart({ at: null, sent: 1 }, { at: 5, sent: 2 })).toBe(true);
    expect(newerPart({ at: 5, sent: 2 }, { at: null, sent: 1 })).toBe(false);
    expect(newerPart({ at: 5, sent: 1 }, { at: 4, sent: 2 })).toBe(false);
  });

  it('the content and the board part may come from different copies; "seen" is never later than either copy', () => {
    const newTitleOldCard = base({ title: 'new', updatedAt: '2026-11-01T00:10:00Z', seenAt: 30 }, 'Todo', '2026-11-01T00:00:00Z');
    const oldTitleNewCard = base({ title: 'old', updatedAt: '2026-11-01T00:00:00Z', seenAt: 20 }, 'Done', '2026-11-01T00:05:00Z');
    const m = mergeCopies(newTitleOldCard, markOf(newTitleOldCard, 7, 1), oldTitleNewCard, markOf(oldTitleNewCard, 7, 2));
    expect(m.item).toMatchObject({ title: 'new', updatedAt: '2026-11-01T00:10:00Z', projects: [{ status: 'Done' }], seenAt: 20 });
  });
});

describe('a refresh by hand whose read fails half way (a full read)', () => {
  for (const how of ['refused', 'timeout'] as const) {
    it(`page 2 ${how}: page 1 is shown new, what page 2 holds stays as it was, nothing is taken away; the status says "partial"; the next whole read drops what GitHub no longer has`, async () => {
      const { c, cache, clock } = await ready({ sources: [REPO], ...(how === 'timeout' ? { readAttemptMs: 300 } : {}) });
      await round(c, clock);
      const before = onDisk(cache, REPO_KEY)!;
      const countBefore = before.items.length;
      fake.state.restPageSize = 5;
      clock.t += MIN;
      const changed = retitleOpen(clock.t - 30_000);
      // an open issue deleted on GitHub: no list has it any more
      const gone = changed[changed.length - 1];
      fake.state.repos.set('gigleai/cavil-loop', repoIssues().filter((i) => i.number !== gone));
      if (how === 'refused') fake.state.answerOverride = (e) => (isRepoList(e) && pageOf(e) === 2 ? { status: 502, body: { message: 'Server Error' } } : null);
      else fake.state.breakAnswer = (e) => (isRepoList(e) && pageOf(e) === 2 ? 'hang' : null);
      const n = fake.log.length;
      await c.reread();
      await c.settled();
      const sent = fake.log.slice(n);
      // the page did go out, and failed
      expect(sent.filter((e) => isRepoList(e) && pageOf(e) === 2).length).toBeGreaterThan(0);
      const mem = shownIn(c, REPO_KEY)!;
      const disk = onDisk(cache, REPO_KEY)!;
      const fresh = changed.filter((x) => x !== gone && itemIn(mem, x)!.title === `new ${x}`);
      const stale = changed.filter((x) => x !== gone && itemIn(mem, x)!.title !== `new ${x}`);
      // something landed, something did not
      expect(fresh.length).toBeGreaterThan(0);
      expect(stale.length).toBeGreaterThan(0);
      for (const x of fresh) expect(itemIn(disk, x)!.title).toBe(`new ${x}`);
      for (const x of stale) expect(itemIn(disk, x)).toEqual(itemIn(before, x));
      // nothing was taken away (the deleted one too: only a whole read may say it is gone)
      expect(mem.items.length).toBe(countBefore);
      expect(disk.items.length).toBe(countBefore);
      expect(itemIn(mem, gone)).not.toBeNull();
      // the source's own records did not move
      expect(disk).toMatchObject({ fetchedAt: before.fetchedAt, syncedThrough: before.syncedThrough, lastRead: before.lastRead, historyAt: before.historyAt });
      expect(mem.fetchedAt).toBe(before.fetchedAt);
      const st = statusOf(c, REPO_KEY);
      expect(st).toMatchObject({ ok: false, dataFrom: before.fetchedAt });
      expect(st.landed).toBe(mem.items.filter((i) => i.relationsAt === clock.t).length);
      expect(st.landed).toBeGreaterThanOrEqual(fresh.length);
      // the change-check record went with the failed whole read: the next round reads in full, and drops the deleted one
      fake.state.answerOverride = null;
      fake.state.breakAnswer = null;
      const next = await round(c, clock);
      expect(repoFullReads(next)).toBe(1);
      expect(itemIn(shownIn(c, REPO_KEY), gone)).toBeNull();
      expect(itemIn(onDisk(cache, REPO_KEY), gone)).toBeNull();
      for (const x of stale) expect(itemIn(onDisk(cache, REPO_KEY), x)!.title).toBe(`new ${x}`);
      expect(statusOf(c, REPO_KEY)).toMatchObject({ ok: true });
      expect(statusOf(c, REPO_KEY).landed).toBeUndefined();
    }, 60_000);
  }

  // PR #810 review round 2, problem 4: "已更新 N 条" counts only what really landed (written and shown)
  for (const how of ['the page save is slow', 'the page save is refused'] as const) {
    it(`${how}, then page 2 fails: the status never counts more than the board and the disk show`, async () => {
      const gate = { fn: null as Intercept | null };
      const { c, cache, clock } = await ready({ sources: [REPO], intercept: gate });
      await round(c, clock);
      const before = onDisk(cache, REPO_KEY)!;
      fake.state.restPageSize = 5;
      clock.t += MIN;
      const changed = retitleOpen(clock.t - 30_000);
      fake.state.answerOverride = (e) => (isRepoList(e) && pageOf(e) === 2 ? { status: 502, body: { message: 'Server Error' } } : null);
      // a page's save: this source's snapshot that keeps its old read time
      const isPageSave = (cmd: string, args: any) => cmd === 'replaceSnapshots' && (args?.snapshots ?? []).some((x: any) => x.sourceKey === REPO_KEY && x.fetchedAt === before.fetchedAt);
      let release: () => void = () => {};
      let held = 0;
      gate.fn = (cmd, args, real) => {
        if (!isPageSave(cmd, args)) return undefined;
        if (how === 'the page save is refused') return Promise.resolve({ written: false });
        if (held++ > 0) return undefined;
        return new Promise<void>((r) => (release = r)).then(real);
      };
      const newShown = () => changed.filter((x) => itemIn(shownIn(c, REPO_KEY), x)!.title === `new ${x}`).length;
      const newOnDisk = () => changed.filter((x) => itemIn(onDisk(cache, REPO_KEY), x)!.title === `new ${x}`).length;
      const counted = () => statusOf(c, REPO_KEY).landed ?? 0;
      const done = c.reread();
      if (how === 'the page save is slow') {
        await until(() => held === 1, 'the first page save is held');
        // page 2 failed meanwhile (asked for, refused): nothing landed yet, nothing counted
        await until(() => fake.log.some((e) => isRepoList(e) && pageOf(e) === 2 && e.status === 502), 'page 2 was refused');
        await new Promise((r) => setTimeout(r, 200));
        expect(newShown()).toBe(0);
        expect(newOnDisk()).toBe(0);
        expect(counted()).toBe(0);
        release();
      }
      await done;
      await c.settled();
      gate.fn = null;
      // the status, the board and the disk say the same
      expect(statusOf(c, REPO_KEY)).toMatchObject({ ok: false, dataFrom: before.fetchedAt });
      expect(counted()).toBe(newShown());
      expect(newOnDisk()).toBe(newShown());
      if (how === 'the page save is slow') expect(newShown()).toBeGreaterThan(0);
      else {
        expect(newShown()).toBe(0);
        expect(statusOf(c, REPO_KEY).landed).toBeUndefined();
      }
      // control: GitHub and the disk answer again — the whole read lands every new title
      fake.state.answerOverride = null;
      await c.reread();
      expect(newShown()).toBe(changed.length);
      expect(newOnDisk()).toBe(changed.length);
      expect(statusOf(c, REPO_KEY)).toMatchObject({ ok: true });
    }, 60_000);
  }

  it('the round is dropped (cancelled) after page 1 landed: page 1 stays; the dropped round\'s late page never lands over the newer round\'s', async () => {
    const { c, cache, clock } = await ready({ sources: [REPO] });
    await round(c, clock);
    fake.state.restPageSize = 5;
    clock.t += MIN;
    const changed = retitleOpen(clock.t - 30_000);
    // round 1: the open list's page 2 is held (its answer frozen now, with the titles as they are)
    let held = 0;
    const release1 = fake.holdWhen((e) => isRepoList(e) && e.path.includes('state=open') && pageOf(e) === 2 && ++held === 1);
    void c.reread();
    await until(() => held === 1, "round 1's page 2 is held");
    await until(() => changed.some((x) => itemIn(shownIn(c, REPO_KEY), x)?.title === `new ${x}`), 'page 1 landed');
    const landed1 = changed.filter((x) => itemIn(shownIn(c, REPO_KEY), x)!.title === `new ${x}`);
    expect(landed1.length).toBeGreaterThan(0);
    // GitHub changes again; round 2 replaces round 1 and is itself held on its first list page for a moment
    for (const i of repoIssues()) if (i.state === 'open') {
      i.title = `newer ${i.number}`;
      i.updated_at = new Date(clock.t - 10_000).toISOString();
    }
    let held2 = 0;
    const release2 = fake.holdWhen((e) => isRepoList(e) && e.path.includes('state=open') && pageOf(e) === 1 && ++held2 === 1);
    // a refresh cuts a round only while it reads, never while it saves a page: wait until page 1's save is over
    await until(() => c.getState().sync.manual?.step === 'read', 'round 1 reads (no save in flight)');
    const restarted = c.restartSync();
    await until(() => held2 === 1, "round 2's first page is held");
    // dropped: what round 1's page 1 landed is still shown and on disk
    for (const x of landed1) {
      expect(itemIn(shownIn(c, REPO_KEY), x)!.title).toBe(`new ${x}`);
      expect(itemIn(onDisk(cache, REPO_KEY), x)!.title).toBe(`new ${x}`);
    }
    release2();
    await restarted;
    await c.settled();
    for (const x of changed) expect(itemIn(shownIn(c, REPO_KEY), x)!.title).toBe(`newer ${x}`);
    // round 1's page 2 comes back now, with the older titles: it lands nowhere
    release1();
    await new Promise((r) => setTimeout(r, 300));
    await c.settled();
    for (const x of changed) {
      expect(itemIn(shownIn(c, REPO_KEY), x)!.title).toBe(`newer ${x}`);
      expect(itemIn(onDisk(cache, REPO_KEY), x)!.title).toBe(`newer ${x}`);
    }
  }, 60_000);
});

describe('the timed round reads only what changed, and fails half way', () => {
  it('a repository: page 1 of the change list is shown new; the sync point does not move; the next round reads the same changes again', async () => {
    const { c, cache, clock } = await ready({ sources: [REPO] });
    await round(c, clock);
    fake.state.restPageSize = 2;
    const open = repoIssues().filter((i) => i.state === 'open').slice(0, 5);
    for (const i of open) {
      i.title = `changed ${i.number}`;
      i.updated_at = new Date(clock.t + 30_000).toISOString();
    }
    const before = onDisk(cache, REPO_KEY)!;
    fake.state.answerOverride = (e) => (sinceLists([e]).length && pageOf(e) === 2 ? { status: 502, body: { message: 'Server Error' } } : null);
    const sent = await round(c, clock);
    expect(repoFullReads(sent)).toBe(0); // a read of changes, not a whole read
    const failedSince = sinceOf(sinceLists(sent)[0]);
    const fresh = open.filter((i) => itemIn(shownIn(c, REPO_KEY), i.number)!.title === `changed ${i.number}`).map((i) => i.number);
    expect(fresh).toHaveLength(2); // the change list's page 1
    for (const x of fresh) expect(itemIn(onDisk(cache, REPO_KEY), x)!.title).toBe(`changed ${x}`);
    const disk = onDisk(cache, REPO_KEY)!;
    expect(disk).toMatchObject({ fetchedAt: before.fetchedAt, syncedThrough: before.syncedThrough, lastRead: before.lastRead });
    expect(statusOf(c, REPO_KEY)).toMatchObject({ ok: false, landed: 2, dataFrom: before.fetchedAt });
    // the next round: from the same point, by changes again — every one is read, none twice, none older
    fake.state.answerOverride = null;
    const again = await round(c, clock);
    expect(repoFullReads(again)).toBe(0);
    expect(sinceOf(sinceLists(again)[0])).toBe(failedSince);
    for (const i of open) {
      expect(itemIn(shownIn(c, REPO_KEY), i.number)!.title).toBe(`changed ${i.number}`);
      expect(itemIn(onDisk(cache, REPO_KEY), i.number)!.title).toBe(`changed ${i.number}`);
    }
    const after = onDisk(cache, REPO_KEY)!;
    expect(new Set(after.items.map((i) => i.key)).size).toBe(after.items.length);
    expect(after.syncedThrough!).toBeGreaterThan(before.syncedThrough!);
    expect(statusOf(c, REPO_KEY)).toMatchObject({ ok: true });
  }, 60_000);

  it('a board: page 1 of its change list is shown with the new status; the sync point does not move; the next round reads the rest from the same point; 3 failures in a row → a whole read', async () => {
    const { c, cache, clock } = await ready();
    await round(c, clock);
    fake.state.restPageSize = 2;
    const cards = nodes()
      .filter((x: any) => !x.isArchived && x.content?.repository?.nameWithOwner === REPO)
      .slice(0, 5)
      .map((x: any) => x.content.number as number);
    for (const n of cards) moveCard(n, 'In progress', clock.t + 30_000);
    const before = onDisk(cache, PROJECT_KEY)!;
    fake.state.answerOverride = (e) => (boardChanges(e) && pageOf(e) === 2 ? { status: 502, body: { message: 'Server Error' } } : null);
    const sent = await round(c, clock);
    expect(sent.filter((e) => boardChanges(e) && pageOf(e) === 2).length).toBeGreaterThan(0);
    const moved = cards.filter((n) => boardStatus(shownIn(c, PROJECT_KEY), n) === 'In progress');
    expect(moved).toHaveLength(2);
    for (const n of moved) expect(boardStatus(onDisk(cache, PROJECT_KEY), n)).toBe('In progress');
    for (const n of cards.filter((x) => !moved.includes(x))) expect(itemIn(onDisk(cache, PROJECT_KEY), n)).toEqual(itemIn(before, n));
    expect(onDisk(cache, PROJECT_KEY)).toMatchObject({ fetchedAt: before.fetchedAt, syncedThrough: before.syncedThrough, boardItemIds: before.boardItemIds });
    expect(statusOf(c, PROJECT_KEY)).toMatchObject({ ok: false, landed: 2 });
    fake.state.answerOverride = null;
    await round(c, clock);
    for (const n of cards) {
      expect(boardStatus(shownIn(c, PROJECT_KEY), n)).toBe('In progress');
      expect(boardStatus(onDisk(cache, PROJECT_KEY), n)).toBe('In progress');
    }
    expect(onDisk(cache, PROJECT_KEY)!.syncedThrough!).toBeGreaterThan(before.syncedThrough!);
    expect(statusOf(c, PROJECT_KEY)).toMatchObject({ ok: true });
    // three failures in a row (each landing its page 1): the fourth round reads the board in full
    const fullReads = (l: LoggedRequest[]) => l.filter((e) => e.operation === 'CavilProjectItems' && (e.variables?.after ?? null) === null).length;
    fake.state.answerOverride = (e) => (boardChanges(e) && pageOf(e) === 2 ? { status: 502, body: { message: 'Server Error' } } : null);
    for (let k = 0; k < 3; k++) {
      for (const n of cards) moveCard(n, k % 2 ? 'Done' : 'Todo', clock.t + 30_000);
      const sent = await round(c, clock, k === 0 ? 1 : 10); // the failing source waits 1, 2, 4… minutes
      expect(fullReads(sent)).toBe(0);
      expect(statusOf(c, PROJECT_KEY)).toMatchObject({ ok: false, landed: 2 });
    }
    fake.state.answerOverride = null;
    expect(fullReads(await round(c, clock, 10))).toBe(1);
    expect(statusOf(c, PROJECT_KEY)).toMatchObject({ ok: true });
  }, 60_000);
});

describe('two copies of one item in one round, through the real sync (PR #810 review round 1, problem 1)', () => {
  // the repository's regular full read asks its lists in this order: open, recently updated, closed and
  // waiting for a human; an item both of the last two list has the same GitHub time in both, so the copy
  // of the list asked later wins — the rule of data/landing.ts, kept by the read itself and by the landing
  for (const [override, natural] of [
    ['recent', 'pending'],
    ['pending', 'recent'],
  ] as const) {
    for (const fails of [false, true]) {
      it(`same time in the ${override} list (given by hand) and the ${natural} list: the pending list's copy (asked later) is shown${fails ? ', also once the open list\'s page 2 fails' : ', and the whole read keeps it'}`, async () => {
        const { c, cache, clock } = await ready({ sources: [REPO] });
        await round(c, clock);
        const human = c.getState().handBack.human;
        clock.t += MIN;
        const x = repoIssues().find((i) => i.state === 'closed' && !i.pull_request)!;
        x.labels = [...x.labels.filter((l: any) => (l.name ?? l) !== human), { name: human, color: 'ededed' }];
        x.updated_at = new Date(clock.t - 10_000).toISOString();
        fake.state.restPageSize = 5;
        const titleOf = { recent: 'from the recent list', pending: 'from the pending list' };
        x.title = titleOf[natural];
        const isRecent = (e: LoggedRequest) => isRepoList(e) && e.path.includes('state=all&since=');
        const isPending = (e: LoggedRequest) => isRepoList(e) && e.path.includes('state=closed') && e.path.includes('labels=');
        fake.state.answerOverride = (e) => {
          if ((override === 'recent' ? isRecent(e) : isPending(e)) && pageOf(e) === 1) return { status: 200, body: [{ ...JSON.parse(JSON.stringify(x)), title: titleOf[override] }] };
          if (fails && isRepoList(e) && e.path.includes('state=open') && pageOf(e) === 2) return { status: 502, body: { message: 'Server Error' } };
          return null;
        };
        const n = fake.log.length;
        await c.reread();
        await c.settled();
        const sent = fake.log.slice(n);
        // both lists did give it
        expect(sent.filter((e) => isRecent(e)).length).toBeGreaterThan(0);
        expect(sent.filter((e) => isPending(e)).length).toBeGreaterThan(0);
        expect(itemIn(shownIn(c, REPO_KEY), x.number)!.title).toBe('from the pending list');
        expect(itemIn(onDisk(cache, REPO_KEY), x.number)!.title).toBe('from the pending list');
        if (fails) expect(statusOf(c, REPO_KEY)).toMatchObject({ ok: false });
        else expect(statusOf(c, REPO_KEY)).toMatchObject({ ok: true, dataFrom: clock.t });
      }, 60_000);
    }
  }

  // a board read by its changes, then in full in the same round (an item taken off the board: the counts
  // disagree): the title's time is the same in both copies, the card's differs — each part goes by its own time
  for (const [what, status, at, expected] of [
    ['the whole read has the newer card', 'Done', 'later', 'Done'],
    ['the whole read has the older card (an earlier GitHub time)', 'Todo', 'earlier', 'In progress'],
    ['the whole read has no card time at all', 'Todo', 'none', 'Todo'],
  ] as const) {
    it(`a board read by changes, then in full in the same round — ${what}: the card shows ${expected}, the title stays`, async () => {
      const { c, cache, clock } = await ready();
      await round(c, clock);
      const card = nodes().find((x: any) => !x.isArchived && x.content?.repository?.nameWithOwner === REPO)!;
      const n = card.content.number as number;
      const title = card.content.title;
      // taken off the board on github.com: only a whole read can tell, after the read of changes
      const other = fake.state.projects.get(BOARD)!.find((pg) => pg.items.nodes.some((x: any) => x !== card && !x.isArchived))!;
      const gone = other.items.nodes.find((x: any) => x !== card && !x.isArchived);
      other.items.nodes = other.items.nodes.filter((x: any) => x !== gone);
      const t1 = clock.t + 30_000;
      moveCard(n, 'In progress', t1);
      // the whole read's answer: the card as `status`, with a later / earlier / no time of its own
      let first = true;
      fake.state.answerOverride = (e) => {
        if (e.operation === 'CavilProjectItems' && first) {
          first = false;
          moveCard(n, status, at === 'later' ? t1 + 60_000 : t1 - 60_000);
          if (at === 'none') {
            delete card.updatedAt;
            delete card.content.updatedAt;
          }
        }
        return null;
      };
      const sent = await round(c, clock);
      // read by changes first (by id), then in full, in the same round
      expect(sent.filter((e) => e.operation === 'CavilProjectItemsByIds').length).toBeGreaterThan(0);
      expect(sent.filter((e) => e.operation === 'CavilProjectItems' && (e.variables?.after ?? null) === null).length).toBe(1);
      for (const snap of [shownIn(c, PROJECT_KEY), onDisk(cache, PROJECT_KEY)]) {
        expect(boardStatus(snap, n)).toBe(expected);
        expect(itemIn(snap, n)!.title).toBe(title);
      }
      expect(statusOf(c, PROJECT_KEY)).toMatchObject({ ok: true });
    }, 60_000);
  }
});

describe('one rule for every landing: the controller\'s own landing paths, driven directly', () => {
  /** a round's landing context as runRound makes it (the controller's own landing paths are what is tested) */
  function ctxOf(c: Controller) {
    const cc = c as any;
    const issuedAt = cc.stamp();
    return {
      run: { signal: new AbortController().signal, reading: true, hand: null, drop() {} },
      session: cc.session,
      issuedAt,
      login: c.getState().viewer,
      startedAt: issuedAt,
      live: () => true,
      current: () => true,
      writes: [] as Promise<unknown>[],
      storing: 0,
      inRead: true,
      writeFailed: null,
      committed: new Map(),
      sourceWrites: new Map(),
    };
  }
  const page = async (c: Controller, ctx: ReturnType<typeof ctxOf>, key: string, items: Item[], sent: number) => {
    const src = c.getState().sources.find((s) => s.key === key) as SourceConfig;
    (c as any).landPage(ctx, src, { items, sent });
    await Promise.all(ctx.writes);
  };
  const whole = async (c: Controller, ctx: ReturnType<typeof ctxOf>, snap: SourceSnapshot) => {
    const cc = c as any;
    const r = await cc.landSnapshots(ctx.session, () => cc.roundRows([snap], ctx.issuedAt), () => true, ctx.login);
    expect(r.kind).toBe('landed');
  };

  it('an older read never lands over a newer one: another round that landed later, a re-read of the item, a round dropped meanwhile', async () => {
    const { c, cache } = await ready({ sources: [REPO] });
    await c.settled();
    const cc = c as any;
    const it0 = shownIn(c, REPO_KEY)!.items.find((i) => i.state === 'open')!;
    const titleNow = () => [shownIn(c, REPO_KEY), onDisk(cache, REPO_KEY)].map((s) => s!.items.find((i) => i.key === it0.key)!.title);
    // two rounds: the older one's page comes back after the newer one's landed
    const oldRound = ctxOf(c);
    const newRound = ctxOf(c);
    await page(c, newRound, REPO_KEY, [{ ...it0, title: 'from the newer round' }], 2);
    expect(titleNow()).toEqual(['from the newer round', 'from the newer round']);
    await page(c, oldRound, REPO_KEY, [{ ...it0, title: 'from the older round', updatedAt: '2030-01-01T00:00:00Z' }], 1);
    expect(titleNow()).toEqual(['from the newer round', 'from the newer round']);
    // a round started, then the item was re-read (GitHub's title now): the round's later page does not put its copy back
    const round3 = ctxOf(c);
    const issue = repoIssues().find((i) => i.number === it0.number)!;
    issue.title = 'from the re-read';
    issue.updated_at = new Date(FIXTURE_NOW).toISOString();
    // the re-read's GraphQL answer comes from the board's copy when the board has the item
    for (const x of nodes()) if (x.content?.number === it0.number && x.content?.repository?.nameWithOwner === REPO) x.content.title = 'from the re-read';
    const r = await cc.refreshOne(cc.client(cc.session), cc.session, REPO, it0.number);
    expect(r.kind).toBe('done');
    expect(titleNow()).toEqual(['from the re-read', 'from the re-read']);
    await page(c, round3, REPO_KEY, [{ ...it0, title: 'from the round', updatedAt: '2030-01-01T00:00:00Z' }], 3);
    expect(titleNow()).toEqual(['from the re-read', 'from the re-read']);
    // nor does its whole read
    await whole(c, round3, { ...shownIn(c, REPO_KEY)!, items: shownIn(c, REPO_KEY)!.items.map((i) => (i.key === it0.key ? { ...i, title: 'from the round' } : i)) });
    expect(titleNow()).toEqual(['from the re-read', 'from the re-read']);
    // a dropped round lands nothing; a live one does (the same page)
    const dropped = { ...ctxOf(c), live: () => false };
    await page(c, dropped, REPO_KEY, [{ ...it0, title: 'dropped' }], 4);
    expect(titleNow()).toEqual(['from the re-read', 'from the re-read']);
    await page(c, ctxOf(c), REPO_KEY, [{ ...it0, title: 'live' }], 5);
    expect(titleNow()).toEqual(['live', 'live']);
  });
});

describe('the account the cache belongs to', () => {
  it('nobody known at start (an ownerless cache with another account\'s rows): the round binds the cache first; page 1 lands, page 2 fails — page 1 kept in memory and on disk, nothing of the other account', async () => {
    const { c, cache } = await ready({
      sources: [REPO],
      noStart: true,
      seed: (cache) => {
        // rows nobody owns (written by another account, its binding gone): never shown, dropped
        cache.replaceSnapshots([{ sourceKey: REPO_KEY, fetchedAt: FIXTURE_NOW - 3_600_000, items: [{ key: 'someone/else#1', repo: 'someone/else', number: 1, title: 'not yours' } as unknown as Item] }]);
      },
    });
    fake.state.restPageSize = 5;
    fake.state.answerOverride = (e) => (isRepoList(e) && pageOf(e) === 2 ? { status: 502, body: { message: 'Server Error' } } : null);
    await c.start();
    await c.settled();
    const mem = shownIn(c, REPO_KEY)!;
    const disk = onDisk(cache, REPO_KEY)!;
    expect(mem.items.length).toBeGreaterThan(0);
    expect(mem.partial).toBe(true);
    expect(disk.partial).toBe(true);
    expect(disk.items.map((i) => i.key).sort()).toEqual(mem.items.map((i) => i.key).sort());
    expect(disk.items.some((i) => i.repo !== REPO)).toBe(false);
    expect(mem.items.some((i) => i.repo !== REPO)).toBe(false);
    const st = statusOf(c, REPO_KEY);
    expect(st).toMatchObject({ ok: false, dataFrom: null, landed: mem.items.length });
    // no read time is claimed for a source never read whole
    expect(c.getState().sync.times.find((x) => x.sourceKey === REPO_KEY)!.readAt).toBeNull();
    // the next whole read makes it a normal snapshot (by hand: a failed source would wait its turn)
    fake.state.answerOverride = null;
    await c.reread();
    await c.settled();
    expect(shownIn(c, REPO_KEY)!.partial).toBeUndefined();
    expect(onDisk(cache, REPO_KEY)!.partial).toBeUndefined();
  }, 60_000);

  it('the cache is bound to another account while a round reads: none of the round\'s later pages reaches the disk', async () => {
    const { c, cache, clock, harness } = await ready({ sources: [REPO] });
    await round(c, clock);
    fake.state.restPageSize = 5;
    clock.t += MIN;
    const changed = retitleOpen(clock.t - 30_000);
    let held = 0;
    const release = fake.holdWhen((e) => isRepoList(e) && e.path.includes('state=open') && pageOf(e) === 2 && ++held === 1);
    const done = c.reread();
    await until(() => held === 1, 'page 2 is held');
    await until(() => changed.some((x) => itemIn(onDisk(cache, REPO_KEY), x)?.title === `new ${x}`), 'page 1 landed');
    // the back end binds the cache to somebody else (it drops every row with it)
    const session = (c as any).session;
    expect(await harness.call('adoptViewer', { session, login: 'someone-else' })).toEqual({ wiped: true });
    expect(onDisk(cache, REPO_KEY)).toBeUndefined();
    release();
    await done.catch(() => {});
    await c.settled();
    // nothing of the round's account was written after that
    expect(onDisk(cache, REPO_KEY)).toBeUndefined();
    // the back end's own rule: a write naming an account the cache is not bound to is refused, the right one is taken
    const row = { sourceKey: 'repo:x/y', fetchedAt: 1, items: [] };
    expect(await harness.call('replaceSnapshots', { session, snapshots: [row], login: c.getState().viewer })).toEqual({ written: false });
    expect(await harness.call('replaceSnapshots', { session, snapshots: [row], login: 'someone-else' })).toEqual({ written: true });
  }, 60_000);
});

describe('a source read whole is shown at once', () => {
  it('the board is read and shown while the repository is still being read', async () => {
    const { c, cache, clock } = await ready({ sources: [PROJECT_URL, REPO] });
    await round(c, clock);
    const n = nodes().find((x: any) => !x.isArchived && x.content?.repository?.nameWithOwner === REPO)!.content.number as number;
    moveCard(n, 'In progress', clock.t + 30_000);
    const repoBefore = onDisk(cache, REPO_KEY)!.fetchedAt;
    // the repository's lists in many small pages; one of them is held once the board is shown (the
    // requests leave one at a time: held earlier, it would hold the board's too)
    fake.state.restPageSize = 2;
    let held = 0;
    clock.t += MIN;
    const readAt = clock.t;
    // the board read whole has landed (its pages before that keep its old read time)
    const release = fake.holdWhen((e) => isRepoList(e) && held === 0 && shownIn(c, PROJECT_KEY)?.fetchedAt === readAt && ++held === 1);
    const done = c.reread();
    await until(() => held === 1, "the board is shown, then the repository's list is held");
    expect(boardStatus(onDisk(cache, PROJECT_KEY), n)).toBe('In progress');
    expect(onDisk(cache, PROJECT_KEY)!.fetchedAt).toBe(clock.t);
    // the repository is still being read: its snapshot is the previous one
    expect(onDisk(cache, REPO_KEY)!.fetchedAt).toBe(repoBefore);
    expect(c.getState().sync.syncing).toBe(true);
    release();
    await done;
    expect(onDisk(cache, REPO_KEY)!.fetchedAt).toBe(clock.t);
  }, 60_000);
  // PR #810 review round 1, problem 2: a source's status is said when it ends, not when the round does
  for (const how of ['recovered', 'by changes or unchanged', 'partly refreshed'] as const) {
    it(`the board's status is said at once while the repository is still being read — ${how}`, async () => {
      const { c, clock } = await ready({ sources: [PROJECT_URL, REPO] });
      await round(c, clock);
      if (how === 'recovered') {
        fake.state.failProjectPage.set(BOARD, 0);
        clock.t += MIN;
        await c.reread();
        expect(statusOf(c, PROJECT_KEY)).toMatchObject({ ok: false });
        fake.state.failProjectPage.delete(BOARD);
      }
      if (how === 'partly refreshed') fake.state.failProjectPage.set(BOARD, 1);
      // the repository changed (many small pages to read); nothing on the board did
      fake.state.restPageSize = 2;
      clock.t += MIN;
      // new closed issues with nothing to read beyond the list (no relations; closed, not waiting for anyone)
      const plain = repoIssues().find(
        (i) => i.state === 'closed' && !i.pull_request && !i.parent_issue_url && !(i.sub_issues_summary?.total ?? 0) && i.issue_dependencies_summary && !i.issue_dependencies_summary.total_blocked_by && !i.issue_dependencies_summary.total_blocking,
      )!;
      expect(plain).toBeTruthy();
      for (let k = 1; k <= 8; k++) {
        const number = 90_000 + k;
        repoIssues().push({ ...JSON.parse(JSON.stringify(plain)), number, node_id: `I_page_landing_${k}`, title: `added ${k}`, labels: [], html_url: `https://github.com/${REPO}/issues/${number}`, updated_at: new Date(clock.t - 30_000).toISOString() });
      }
      const at = clock.t;
      // by changes both sources read the repository's change list: whichever ends first is the one said early
      const early = (key: string) => {
        const st = statusOf(c, key);
        return how === 'partly refreshed' ? st.ok === false && (st.landed ?? 0) > 0 : st.ok === true && st.dataFrom === at;
      };
      const keys = how === 'by changes or unchanged' ? [PROJECT_KEY, REPO_KEY] : [PROJECT_KEY];
      const first = () => keys.find(early) ?? null;
      expect(first()).toBeNull();
      let held = 0;
      let saidFirst: string | null = null;
      const release = fake.holdWhen((e) => {
        if (held !== 0 || !e.path.startsWith('/api/') || (how !== 'by changes or unchanged' && !isRepoList(e))) return false;
        saidFirst = first();
        return saidFirst !== null && ++held === 1;
      });
      const done = how === 'by changes or unchanged' ? c.syncNow() : c.reread();
      await until(() => held === 1, "one source's status is said, then the other's next request is held");
      // the round is not over, the other source not said yet
      expect(c.getState().sync.syncing).toBe(true);
      const other = saidFirst === PROJECT_KEY ? REPO_KEY : PROJECT_KEY;
      expect(statusOf(c, other).dataFrom).not.toBe(at);
      if (how !== 'partly refreshed') expect(statusOf(c, saidFirst!)).toMatchObject({ ok: true, error: null, dataFrom: at });
      else expect(statusOf(c, PROJECT_KEY).error).toContain('502');
      release();
      await done;
      fake.state.failProjectPage.delete(BOARD);
      expect(early(saidFirst!)).toBe(true);
      expect(statusOf(c, REPO_KEY)).toMatchObject({ ok: true, dataFrom: at });
    }, 60_000);
  }
});
