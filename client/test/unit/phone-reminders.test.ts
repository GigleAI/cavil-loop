// GitHub#957: a phone's reminders across a restart. iOS may end the app in the background and wake it later in a new
// process; what it reminds of must not depend on which process compares. Every "restart" here is a new controller and a
// new real back end on the same local data (SQLite, credential); the fake GitHub, the notifications handed to the
// system and Notification Center stay. The record's rules: src/data/reminders.ts.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { REMINDERS_KEY, REMINDER_NUMBERS, type Controller } from '../../src/app/controller';
import type { Alert, Delivery, Desktop, DesktopEvent, Launch } from '../../src/app/desktop';
import type { Capabilities, SourceSnapshot } from '../../src/shared/types';
import { startFakeGitHub, loadCavilProjectPages, loadCavilRepoIssues, type FakeGitHub } from '../fake-github/server';
import { Cache } from '../support/cache';
import { createController } from '../support/controller';
import { FileStore } from '../support/credentials';
import { HarnessBackend } from '../support/harness';
import { waitUntil } from '../support/wait';
import { FAKE_TOKEN, FIXTURE_NOW, tempDir, trustedList } from './helpers';

const BOARD = 'https://github.com/orgs/GigleAI/projects/11';
const BOARD_KEY = 'project:org/gigleai/11';
const REPO = 'GigleAI/cavil-loop';
const REPO_KEY = 'repo:gigleai/cavil-loop';
const LABEL = 'pending/human';
const MIN = 60_000;
const PHONE: Capabilities = { localDaemon: false, launchAtLogin: false, selfUpdate: false, backgroundRefresh: true, remoteDaemon: false, inboxBadge: true, zoomKeys: false };
const key = (n: number) => `gigleai/cavil-loop#${n}`;
type ItemAlert = Extract<Alert, { kind: 'item' }>;

// open issues the board and the repository both carry, without the label
const onBoard = new Set(loadCavilProjectPages().flatMap((p: any) => p.items.nodes).filter((n: any) => !n.isArchived && n.content?.repository?.nameWithOwner === REPO).map((n: any) => n.content.number));
const FREE = loadCavilRepoIssues()
  .filter((i: any) => i.state === 'open' && !i.pull_request && onBoard.has(i.number) && !i.labels.some((l: any) => l.name === LABEL))
  .map((i: any) => i.number as number);
const [A, B] = FREE;

let fake: FakeGitHub;
let dir: string;
let clock: { t: number };
/** what the system took, whichever start of the app handed it over */
let shown: { alert: ItemAlert; token: string }[];
/** Notification Center: the tokens in it; null = it cannot be read */
let center: string[] | null;
let runs: number;
let live: Phone[];

interface Phone {
  c: Controller;
  backend: HarnessBackend;
  done: { run: number; finished: boolean }[];
  /** every notification this start asked the system for */
  asked: { key: string; token: string | undefined }[];
  /** the system's answer from now on (default: taken, and in Notification Center) */
  answer: ((alert: ItemAlert, token: string) => Promise<Delivery>) | null;
  said: (l: Launch) => void;
}

async function open(by: 'background' | 'person' | 'nobody yet', opts: { sources?: string[]; intercept?: (cmd: string, args: any) => void; capabilities?: Promise<Capabilities> } = {}): Promise<Phone> {
  const cache = new Cache(join(dir, 'cache.sqlite'));
  if (cache.getSetting('trustedCredentials', null) === null) cache.setSetting('trustedCredentials', trustedList(FAKE_TOKEN));
  cache.close();
  const credentials = new FileStore(join(dir, 'cred'));
  await credentials.set(FAKE_TOKEN);
  const endpoints = { api: fake.api, web: fake.web };
  const backend = new HarnessBackend({ db: join(dir, 'cache.sqlite'), endpoints, credentials, now: () => clock.t, sleep: async () => {}, opened: [] });
  if (opts.intercept) {
    const call = backend.call.bind(backend);
    backend.call = async <T,>(cmd: string, args: Record<string, unknown> = {}) => {
      opts.intercept!(cmd, args);
      return call<T>(cmd, args);
    };
  }
  let said!: (l: Launch) => void;
  const launch = new Promise<Launch>((r) => (said = r));
  const p: Phone = { c: undefined as never, backend, done: [], asked: [], answer: null, said };
  const desktop: Desktop = {
    notify: async (a, _run, token) => {
      const alert = a as ItemAlert;
      p.asked.push({ key: alert.key, token });
      if (p.answer) return p.answer(alert, token!);
      shown.push({ alert, token: token! });
      center?.push(token!);
      return { ok: true };
    },
    setBadge: async () => {},
    clearNotifications: async () => {},
    clearItemNotifications: async () => {},
    loginItem: async () => null,
    setLoginItem: async () => {},
    nextEvent: () => new Promise<DesktopEvent>(() => {}),
    updateStatus: async () => null,
    checkUpdate: async () => {},
    setAutoUpdate: async () => {},
    setUpdateChannel: async () => {},
    dismissUpdate: async () => {},
    dismissInstalledUpdate: async () => {},
    restartToUpdate: async () => {},
    closeWindow: async () => {},
    windowFrame: async () => ({ overlay: false, fullscreen: false }),
    startDrag: async () => {},
    toggleZoom: async () => {},
    capabilities: async () => (await opts.capabilities) ?? PHONE,
    backgroundDone: async (run, finished) => {
      p.done.push({ run, finished });
      return true;
    },
    setBackgroundRefresh: async () => {},
    launch: () => launch,
    deliveredTokens: async () => center && [...center],
  };
  p.c = await createController({ backend, endpoints, now: () => clock.t, defaultClientId: '', desktop });
  live.push(p);
  for (const s of opts.sources ?? []) p.c.addSource(s);
  if (by === 'person') said({ by: 'person' });
  if (by === 'background') {
    const run = ++runs;
    said({ by: 'background', run });
    // the event comes as well
    p.c.onDesktopEvent({ kind: 'backgroundRefresh', run });
  }
  return p;
}

/** the system takes it: on the screen, in Notification Center */
const take = (alert: ItemAlert, token: string): Delivery => {
  shown.push({ alert, token });
  center?.push(token);
  return { ok: true };
};
/** the next hand-over of this start hangs until the test lets it go */
function holdFirst(p: Phone): () => void {
  let go!: () => void;
  const held = new Promise<void>((r) => (go = r));
  const n = p.asked.length + 1;
  p.answer = async (alert, token) => {
    if (p.asked.length === n) await held;
    return take(alert, token);
  };
  return go;
}
/** opened by a person, read, put away — and still in memory */
async function inMemory(sources = [BOARD, REPO], before?: (p: Phone) => void, o: Parameters<typeof open>[1] = {}) {
  const p = await open('person', { ...o, sources });
  before?.(p);
  await p.c.start();
  await settle(p);
  p.c.onDesktopEvent({ kind: 'inactive' });
  expect(shown).toEqual([]);
  clock.t += MIN;
  return p;
}

const settle = async (p: Phone) => {
  await p.c.desktopSettled();
  await p.c.desktopSettled();
};
const ended = async (p: Phone, run = runs) => {
  await waitUntil(() => p.done.some((d) => d.run === run), `run ${run} said done`);
  return p.done.find((d) => d.run === run)!.finished;
};

/** start, and go on while it runs (the test ends the process under it) */
const starting = (p: Phone) => void p.c.start().catch(() => {});

/** the process ends here and now: nothing it still had in hand reaches the disk */
async function kill(p: Phone) {
  p.c.stopTimer();
  live = live.filter((x) => x !== p);
  await p.backend.kill();
}
/** … or here, with nothing in hand: every write done, and the detail read ahead for a new item (GitHub#328) */
async function quit(p: Phone) {
  await p.c.prefetchSettled();
  await p.c.settled();
  await kill(p);
}
/** the app was opened once by a person, read everything and was put away */
async function firstUse(sources = [BOARD, REPO], before?: (p: Phone) => void) {
  const p = await open('person', { sources });
  before?.(p);
  await p.c.start();
  await settle(p);
  await p.c.settled();
  expect(p.c.getState().sync.sources.map((s) => s.ok)).toEqual(sources.map(() => true));
  expect(shown).toEqual([]);
  await kill(p);
}
/** iOS wakes the ended app: a new process, one run, over */
async function wake(before?: (p: Phone) => void, o: Parameters<typeof open>[1] = {}): Promise<Phone & { finished: boolean }> {
  clock.t += MIN;
  const p = await open('background', o);
  before?.(p);
  await p.c.start();
  const finished = await ended(p);
  await quit(p);
  return Object.assign(p, { finished });
}
/** iOS wakes the app that is still in memory */
async function wakeLive(p: Phone) {
  const run = ++runs;
  p.c.onDesktopEvent({ kind: 'backgroundRefresh', run });
  return ended(p, run);
}

function edit(number: number, change: (names: string[]) => string[]) {
  const when = new Date(clock.t).toISOString();
  const of = (labels: any[]) => change(labels.map((l) => l.name)).map((name) => labels.find((l) => l.name === name) ?? { name, color: 'ededed' });
  for (const pg of fake.state.projects.get('org/gigleai/11')!)
    for (const n of pg.items.nodes)
      if (n.content?.number === number && n.content.repository?.nameWithOwner === REPO) {
        n.content.labels = { nodes: of(n.content.labels.nodes) };
        n.content.updatedAt = when;
      }
  for (const i of fake.state.repos.get('gigleai/cavil-loop')!)
    if (i.number === number) {
      i.labels = of(i.labels);
      i.updated_at = when;
    }
}
const label = (n: number, name = LABEL) => edit(n, (l) => [...l, name]);
const unlabel = (n: number, name = LABEL) => edit(n, (l) => l.filter((x) => x !== name));

const keys = () => shown.map((s) => s.alert.key);
const row = <T,>(f: (c: Cache) => T): T => {
  const c = new Cache(join(dir, 'cache.sqlite'));
  try {
    return f(c);
  } finally {
    c.close();
  }
};
const record = () => row((c) => (c.loadSnapshots().get(REMINDERS_KEY) as any)?.reminders);
let seq = 100;
function thread(n: number, at = clock.t) {
  const url = `${fake.api}/repos/${REPO}/issues/${n}`;
  fake.state.inbox.threads.push({ id: String(seq++), unread: true, reason: 'mention', updated_at: new Date(at).toISOString(), subject: { title: `issue ${n}`, url, latest_comment_url: url, type: 'Issue' }, repository: { full_name: REPO } });
}

beforeEach(async () => {
  fake = await startFakeGitHub();
  fake.state.inbox.threads = [];
  // the board gives each item's own time, as GitHub does (the recording is older than that field)
  fake.state.itemTimes = true;
  dir = tempDir();
  clock = { t: FIXTURE_NOW };
  shown = [];
  center = [];
  runs = 0;
  live = [];
});
afterEach(async () => {
  for (const p of live) await kill(p);
  await fake.close();
});

describe('woken after the system ended the app', () => {
  it('an item labelled meanwhile is notified once, from the first round, by reading only what changed', async () => {
    await firstUse();
    label(A);
    const from = fake.log.length;
    const p = await wake();
    expect(keys()).toEqual([key(A)]);
    expect(p.finished).toBe(true);
    // one round (one who-am-I), and it read: no full read of either source
    expect(fake.log.slice(from).filter((l) => l.path.endsWith('/user')).length).toBe(1);
    const snaps = row((c) => c.loadSnapshots());
    expect([snaps.get(REPO_KEY)!.lastRead!.kind, snaps.get(BOARD_KEY)!.lastRead!.kind]).toEqual(['delta', 'delta']);
    await wake();
    expect(keys()).toEqual([key(A)]);
  });

  it.each(['without GitHub\'s time', 'only partly read'])('a cache %s: read in full, notified once', async (how) => {
    await firstUse();
    row((c) => {
      const s = c.loadSnapshots().get(REPO_KEY)! as SourceSnapshot;
      if (how === 'only partly read') s.partial = true;
      else delete s.syncedThrough;
      c.replaceSnapshots([s]);
      // the board out of the way: the repository alone has to find it
      c.setSetting('sources', c.getSetting<any[]>('sources', []).filter((x) => x.key === REPO_KEY));
    });
    label(A);
    await wake();
    expect(row((c) => c.loadSnapshots().get(REPO_KEY)!.lastRead!.kind)).toBe('full');
    expect(keys()).toEqual([key(A)]);
  });

  it('the waiting label was changed and nothing read since: what carries the new one all along is no news, the next one is', async () => {
    label(A, 'other/label');
    await firstUse([REPO], (p) => void p);
    // changed offline: no read under the new label before the app ended
    const p = await open('person');
    await p.c.start();
    await settle(p);
    fake.state.offline = true;
    p.c.setHandBack({ human: 'other/label' });
    await p.c.syncNow();
    await quit(p);
    fake.state.offline = false;
    await wake();
    expect(row((c) => c.loadSnapshots().get(REPO_KEY)!.pendingLabel)).toBe('other/label');
    expect(keys()).toEqual([]);
    label(B, 'other/label');
    await wake();
    expect(keys()).toEqual([key(B)]);
  });

  it('nobody says who started the app: nothing is notified nor recorded until the answer, then as the answer says', async () => {
    await firstUse();
    label(A);
    clock.t += MIN;
    const was = JSON.stringify(record());
    for (const by of ['person', 'background'] as const) {
      const files = row((c) => [c.loadSnapshots().get(REMINDERS_KEY)!, c.loadSnapshots().get(REPO_KEY)!, c.loadSnapshots().get(BOARD_KEY)!]);
      const p = await open('nobody yet');
      const from = fake.log.length;
      await p.c.start();
      await settle(p);
      // it did read, and the item is on the board
      expect(fake.log.length).toBeGreaterThan(from);
      expect(p.c.getBoardData().items.find((i) => i.key === key(A))!.labels.map((l) => l.name)).toContain(LABEL);
      expect(p.asked).toEqual([]);
      expect(JSON.stringify(record())).toBe(was);
      if (by === 'person') p.c.onDesktopEvent({ kind: 'active' });
      else p.said({ by, run: ++runs });
      if (by === 'background') await ended(p);
      await p.c.syncNow();
      await settle(p);
      expect(keys()).toEqual(by === 'person' ? [] : [key(A)]);
      // seen by a person: known from now on
      expect(record().known[REPO_KEY].keys).toContain(key(A));
      await kill(p);
      // the other answer, from the same point
      if (by === 'person') row((c) => c.replaceSnapshots(files));
    }
  });

  it.each(['what the device can do', 'who started the app'])('%s is told only after the first read: that read counts, once', async (late) => {
    await firstUse();
    label(A);
    clock.t += MIN;
    const from = fake.log.length;
    let able!: () => void;
    const capabilities = late === 'what the device can do' ? new Promise<Capabilities>((r) => (able = () => r(PHONE))) : undefined;
    const p = await open('nobody yet', { capabilities });
    await p.c.start();
    await settle(p);
    expect(p.asked).toEqual([]);
    const run = ++runs;
    if (able) able();
    else p.said({ by: 'background', run });
    p.c.onDesktopEvent({ kind: 'backgroundRefresh', run });
    expect(await ended(p, run)).toBe(true);
    expect(keys()).toEqual([key(A)]);
    expect(fake.log.slice(from).filter((l) => l.path.endsWith('/user')).length).toBe(1);
  });

  it('a person opens the app: silent, and nothing is made up for later; what was still to be sent is dropped', async () => {
    await firstUse();
    label(A);
    // read and saved, then the system ended the app before it was handed over
    const cut = await open('background');
    clock.t += MIN;
    cut.answer = () => new Promise(() => {});
    starting(cut);
    await waitUntil(() => cut.asked.length === 1, 'handed over');
    await kill(cut);
    expect(record().due.length).toBe(1);
    label(B);
    clock.t += MIN;
    const p = await open('person');
    await p.c.start();
    await settle(p);
    await p.c.settled();
    expect(record().due).toEqual([]);
    await quit(p);
    await wake();
    expect(keys()).toEqual([]);
    unlabel(A);
    await wake();
    label(A);
    await wake();
    expect(keys()).toEqual([key(A)]);
  });
});

it('still in memory, longer than the full-read times: the background reads what changed, the front reads in full', async () => {
  const p = await open('person', { sources: [BOARD, REPO] });
  await p.c.start();
  await settle(p);
  p.c.onDesktopEvent({ kind: 'inactive' });
  const kinds = () => row((c) => [REPO_KEY, BOARD_KEY].map((k) => c.loadSnapshots().get(k)!.lastRead!.kind));
  clock.t += 61 * MIN;
  label(A);
  clock.t += MIN;
  expect(await wakeLive(p)).toBe(true);
  expect(kinds()).toEqual(['delta', 'delta']);
  expect(keys()).toEqual([key(A)]);
  p.c.onDesktopEvent({ kind: 'active' });
  p.c.onDesktopEvent({ kind: 'resumed' });
  await p.c.syncNow();
  expect(kinds()).toEqual(['full', 'full']);
});

it.each([
  ['nothing', true],
  ['which items remind, and back', false],
])('still in memory, %s changed during a background read: that read is good for a reminder: %s; the next one is in any case', async (what, good) => {
  const p = await inMemory();
  label(A);
  const release = fake.holdWhen((e) => e.path.includes('/issues?'));
  const from = fake.log.length;
  const over = wakeLive(p);
  await waitUntil(() => fake.log.slice(from).some((l) => l.path.includes('/issues?')), 'reading the repository');
  if (what !== 'nothing') {
    p.c.setNotifyScope('mine');
    p.c.setNotifyScope('all');
  }
  release();
  expect(await over).toBe(good);
  expect(keys()).toEqual(good ? [key(A)] : []);
  // new work is not lost by it
  await wakeLive(p);
  expect(keys()).toEqual([key(A)]);
});

describe('GitHub cannot be reached: what is still due waits until it can be checked', () => {
  it.each([['taken off', 0], ['still on', 1]])('a to-do whose run was over, its label %s meanwhile: %i sent once it can', async (how, times) => {
    const p = await inMemory();
    label(A);
    p.answer = async () => ({ ok: false, error: '', expired: true });
    expect(await wakeLive(p)).toBe(false);
    expect(p.asked.length).toBe(1);
    p.answer = null;
    if (how === 'taken off') unlabel(A);
    fake.state.offline = true;
    clock.t += MIN;
    expect(await wakeLive(p)).toBe(false);
    expect(p.asked.length).toBe(1);
    expect(record().due.length).toBe(1);
    fake.state.offline = false;
    clock.t += 15 * MIN;
    expect(await wakeLive(p)).toBe(true);
    expect(keys()).toEqual(Array(times).fill(key(A)));
    expect(record().due).toEqual([]);
  });

  // the inbox answers: that says nothing about whether the board still holds the item
  it.each([['read', false, 1], ['read', true, 0], ['not read', true, 0]])('activity handed over with no answer, the board alone %s, the item taken off it: %s: %i sent again', async (board, off, times) => {
    await firstUse([BOARD], (x) => x.c.setGithubActivity(true));
    clock.t += MIN;
    thread(B);
    const p = await open('background');
    p.answer = () => new Promise(() => {});
    starting(p);
    await waitUntil(() => p.asked.length === 1, 'handed over');
    await kill(p);
    // the board is read whole: what is gone from it is seen
    row((c) => {
      const s = c.loadSnapshots().get(BOARD_KEY)! as SourceSnapshot;
      delete s.syncedThrough;
      c.replaceSnapshots([s]);
    });
    if (off) for (const pg of fake.state.projects.get('org/gigleai/11')!) pg.items.nodes = pg.items.nodes.filter((n: any) => n.content?.number !== B);
    if (board === 'not read') fake.state.failProjectPage.set('org/gigleai/11', 0);
    const from = fake.log.length;
    const next = await wake();
    expect(fake.log.slice(from).some((l) => l.path.includes('/notifications') && l.status === 200)).toBe(true);
    expect(next.asked).toEqual(Array(times).fill(p.asked[0]));
    expect(next.finished).toBe(board === 'read');
    // cannot tell: kept
    expect(record().due.length).toBe(board === 'read' ? 0 : 1);
    if (board === 'read') return;
    fake.state.failProjectPage.clear();
    clock.t += 15 * MIN;
    expect((await wake()).asked).toEqual([]);
    expect(record().due).toEqual([]);
  });

  it('activity handed over with no answer, then a restart', async () => {
    await firstUse([BOARD, REPO], (x) => x.c.setGithubActivity(true));
    clock.t += MIN;
    thread(B);
    const p = await open('background');
    p.answer = () => new Promise(() => {});
    starting(p);
    await waitUntil(() => p.asked.length === 1, 'handed over');
    await kill(p);
    fake.state.offline = true;
    expect((await wake()).asked).toEqual([]);
    expect(record().due.length).toBe(1);
    fake.state.offline = false;
    clock.t += 15 * MIN;
    expect((await wake()).asked).toEqual(p.asked);
  });
});

describe('a hand-over cut short', () => {
  const two = async () => {
    await firstUse();
    label(A);
    label(B);
  };
  /** wake twice more; what was handed over in all */
  const twiceMore = async () => {
    const a = await wake();
    const b = await wake();
    return [...a.asked, ...b.asked];
  };

  it('ended once both were saved: both go out next time, once each', async () => {
    await two();
    // the row that holds what is due is written; nothing after it is
    let saves = 0;
    const p = await open('background', {
      intercept: (cmd, args) => {
        if (cmd === 'replaceSnapshots' && args.snapshots[0].sourceKey === REMINDERS_KEY && ++saves > 1) throw new Error('the process is gone');
      },
    });
    clock.t += MIN;
    await p.c.start();
    await ended(p);
    expect(p.asked).toEqual([]);
    await kill(p);
    expect(record().due.map((d: any) => d.token)).toEqual([null, null]);
    const rest = await twiceMore();
    expect(rest.map((x) => x.key).sort()).toEqual([key(A), key(B)].sort());
    expect(new Set(shown.map((s) => s.token)).size).toBe(2);
    expect(record().due).toEqual([]);
  });

  it('ended after the system took the first, before that was noted: only the second goes out next time', async () => {
    await two();
    const p = await open('background');
    clock.t += MIN;
    p.answer = (alert, token) => {
      shown.push({ alert, token });
      center!.push(token);
      return new Promise(() => {});
    };
    starting(p);
    await waitUntil(() => shown.length === 1, 'the first one taken');
    const first = shown[0].alert.key;
    await kill(p);
    const rest = await twiceMore();
    expect(rest.map((x) => x.key)).toEqual([key(A), key(B)].filter((k) => k !== first));
    expect(keys().sort()).toEqual([key(A), key(B)].sort());
  });

  it('ended after the first was noted: only the second goes out next time', async () => {
    await two();
    const p = await open('background');
    clock.t += MIN;
    p.answer = async (alert, token) => {
      if (shown.length) return new Promise(() => {});
      shown.push({ alert, token });
      center!.push(token);
      return { ok: true };
    };
    starting(p);
    await waitUntil(() => p.asked.length === 2, 'the second one asked for');
    await kill(p);
    const rest = await twiceMore();
    // the second was handed over under its token and never shown: the same token again
    expect(rest).toEqual([p.asked[1]]);
    expect(keys().sort()).toEqual([key(A), key(B)].sort());
  });

  it.each([
    ['is in Notification Center', 0],
    ['is not there', 1],
    ['cannot be looked for', 0],
  ])('no answer from the system, and it %s: sent again %i times', async (how, times) => {
    await firstUse();
    label(A);
    const p = await wake((x) => {
      x.answer = async (_a, token) => {
        if (how === 'is in Notification Center') center!.push(token);
        return { ok: false, error: 'no answer', unknown: true };
      };
    });
    expect(p.asked.length).toBe(1);
    expect(p.finished).toBe(false);
    if (how === 'cannot be looked for') center = null;
    const next = await wake();
    expect(next.asked).toEqual(Array(times).fill(p.asked[0]));
    if (how !== 'cannot be looked for') return expect(record().due).toEqual([]);
    // left for later, not forgotten: once it can be read, and is not there, it goes out
    center = [];
    expect((await wake()).asked).toEqual([p.asked[0]]);
  });

  it('refused by the system: said, and not tried again', async () => {
    await firstUse();
    label(A);
    const p = await open('background');
    clock.t += MIN;
    p.answer = async () => ({ ok: false, error: 'not allowed' });
    await p.c.start();
    await ended(p);
    expect(p.c.getState().notifyProblem).toBe('not allowed');
    await quit(p);
    expect((await wake()).asked).toEqual([]);
    expect(p.asked.length).toBe(1);
  });
});

it('the record cannot be saved: nothing is sent; the next time it can, once', async () => {
  await firstUse();
  label(A);
  let refused = 0;
  const p = await wake(undefined, {
    intercept: (cmd, args) => {
      if (cmd === 'replaceSnapshots' && args.snapshots[0].sourceKey === REMINDERS_KEY) {
        refused++;
        throw new Error('disk full');
      }
    },
  });
  expect(refused).toBeGreaterThan(0);
  expect(p.asked).toEqual([]);
  // and the system is not told the check was done
  expect(p.finished).toBe(false);
  // the item itself was read and saved
  expect(row((c) => c.loadSnapshots().get(REPO_KEY)!.items.find((i) => i.key === key(A))!.labels.map((l) => l.name))).toContain(LABEL);
  await wake();
  await wake();
  expect(keys()).toEqual([key(A)]);
});

describe('GitHub activity', () => {
  const withActivity = () => firstUse([BOARD, REPO], (p) => p.c.setGithubActivity(true));

  it('an item with a to-do and activity is one notification; when one of the two is over, only the other is said', async () => {
    await withActivity();
    clock.t += MIN;
    label(A);
    thread(A);
    await wake();
    expect(shown.length).toBe(1);
    expect(shown[0].alert.title).toContain(`#${A}`);
    expect(shown[0].alert.body.split('\n').length).toBe(2);
    // the same again, but the app ends before the hand-over, and the label comes off
    shown = [];
    clock.t += MIN;
    label(B);
    thread(B);
    const p = await open('background', {
      intercept: (cmd, args) => {
        if (cmd === 'replaceSnapshots' && args.snapshots[0].reminders?.due.some((d: any) => d.token)) throw new Error('the process is gone');
      },
    });
    await p.c.start();
    await ended(p);
    await kill(p);
    expect(record().due.length).toBe(1);
    unlabel(B);
    await wake();
    expect(shown.length).toBe(1);
    expect(shown[0].alert.key).toBe(key(B));
    expect(shown[0].alert.body).not.toContain('\n');
    expect(shown[0].alert.title).not.toMatch(/^待处理/);
  });

  it('which items remind is changed and changed back while one is handed over: the to-do behind it is not sent, activity is', async () => {
    await withActivity();
    clock.t += MIN;
    label(A);
    thread(B);
    const p = await open('background');
    let let1!: () => void;
    p.answer = async (alert, token) => {
      if (p.asked.length === 1) await new Promise<void>((r) => (let1 = r));
      shown.push({ alert, token });
      center!.push(token);
      return { ok: true };
    };
    starting(p);
    await waitUntil(() => p.asked.length === 1, 'the first one on its way');
    p.c.setNotifyScope('mine');
    p.c.setNotifyScope('all');
    let1();
    await ended(p);
    expect(keys()).toEqual([key(A), key(B)]);
  });
});

describe('「后台提醒」 switched off', () => {
  const act = (x: Phone) => x.c.setGithubActivity(true);

  it.each([['nothing switched', 2], ['switched off', 1]])('while a to-do is handed over and activity waits behind it, %s: %i handed over, also after switching it on again', async (what, times) => {
    const p = await inMemory([BOARD, REPO], act);
    label(A);
    thread(B);
    const go = holdFirst(p);
    const over = wakeLive(p);
    await waitUntil(() => p.asked.length === 1, 'the to-do on its way');
    if (what === 'switched off') p.c.setBackgroundRefresh(false);
    go();
    await over;
    p.c.setBackgroundRefresh(true);
    clock.t += MIN;
    await wakeLive(p);
    await settle(p);
    expect(p.asked.map((x) => x.key)).toEqual([key(A), key(B)].slice(0, times));
  });

  const offOn = (c: Controller): void => { c.setBackgroundRefresh(false); c.setBackgroundRefresh(true); };
  it.each([
    ['nothing', 'stays away', 1, (_c: Controller): void => {}],
    ['off and on', 'stays away', 0, offOn],
    ['which items remind, and back', 'stays away', 1, (c: Controller): void => { c.setNotifyScope('mine'); c.setNotifyScope('all'); }],
    // the settings are changed by a person, in the app: the reading stays the run's
    ['nothing', 'opens the app', 1, (_c: Controller): void => {}],
    ['off and on', 'opens the app', 0, offOn],
    ['off', 'opens the app', 0, (c: Controller): void => c.setBackgroundRefresh(false)],
  ] as const)('%s while a run reads activity, the person %s: %i sent, and no more later', async (_what, person, times, change) => {
    const p = await inMemory([REPO], act);
    thread(B);
    const release = fake.holdWhen((e) => e.path.includes('/notifications'));
    const from = fake.log.length;
    const over = wakeLive(p);
    await waitUntil(() => fake.log.slice(from).some((l) => l.path.includes('/notifications')), 'reading the inbox');
    const front = person === 'opens the app';
    if (front) {
      p.c.onDesktopEvent({ kind: 'active' });
      p.c.onDesktopEvent({ kind: 'resumed' });
    }
    change(p.c);
    release();
    await over;
    // a reading of its own: the person's in front, or another run's
    const again = async () => {
      clock.t += MIN;
      await (front ? p.c.syncNow() : wakeLive(p));
      await settle(p);
    };
    await again();
    expect(keys()).toEqual(Array(times).fill(key(B)));
    // what comes after it does remind
    thread(A, clock.t + 1000);
    await again();
    expect(keys().slice(times)).toEqual([key(A)]);
    // nor does the old one come back after a restart
    await quit(p);
    p.c.stopTimer();
    await wake();
    expect(shown.length).toBe(times + 1);
  });

  // switching it also starts the to-dos over (a baseline), so neither half of the joined one is left
  it.each([
    ['nothing switched', [B, A], (_c: Controller): void => {}],
    ['off and on', [B], offOn],
  ] as const)('a run\'s activity joined by a to-do found in front, waiting behind another one, %s: %j sent', async (_what, sent, change) => {
    const p = await inMemory([REPO], act);
    label(B);
    thread(A);
    // the run is over before anything is handed over: both stay due
    p.answer = async () => ({ ok: false, error: '', expired: true });
    await wakeLive(p);
    p.c.onDesktopEvent({ kind: 'active' });
    clock.t += MIN;
    label(A);
    const before = p.asked.length;
    const go = holdFirst(p);
    await p.c.syncNow();
    await waitUntil(() => p.asked.length > before, 'B on its way');
    const joined = record().due.find((d: any) => d.key === key(A));
    expect([joined.pending !== null, joined.activity !== null, joined.token]).toEqual([true, true, null]);
    change(p.c);
    go();
    await settle(p);
    clock.t += MIN;
    await p.c.syncNow();
    await settle(p);
    expect(keys()).toEqual(sent.map(key));
    // one notification, both said
    if (sent.length === 2) expect(shown[1].alert.body.split('\n').length).toBe(2);
  });

  it('a run that comes all the same leaves nothing to be sent; in front, activity goes on', async () => {
    await firstUse([BOARD, REPO], (x) => (act(x), x.c.setBackgroundRefresh(false)));
    clock.t += MIN;
    thread(B);
    const p = await wake();
    expect([p.asked, p.finished, record().due]).toEqual([[], false, []]);
    const f = await open('person');
    await f.c.start();
    f.c.onDesktopEvent({ kind: 'active' });
    clock.t += MIN;
    thread(A);
    await f.c.syncNow();
    await settle(f);
    expect(keys()).toEqual([key(A)]);
  });
});

describe('something changes while it waits', () => {
  it.each([
    ['nothing', 1, (_c: Controller): void => {}],
    ['the source removed and added back', 0, (c: Controller): void => { c.removeSource(REPO_KEY); c.addSource(REPO); }],
    ['「后台提醒」 off and on', 0, (c: Controller): void => { c.setBackgroundRefresh(false); c.setBackgroundRefresh(true); }],
    ['signed out', 0, (c: Controller): Promise<void> => c.logout()],
  ] as const)('%s during the read: %i notified, nothing old is written back', async (_what, times, act) => {
    await firstUse([REPO]);
    label(A);
    clock.t += MIN;
    const p = await open('background');
    const release = fake.holdWhen((e) => e.path.includes('/issues?'));
    const from = fake.log.length;
    const started = p.c.start();
    await waitUntil(() => fake.log.slice(from).some((l) => l.path.includes('/issues?')), 'reading the repository');
    const acted = act(p.c);
    release();
    await acted;
    await started;
    await ended(p);
    await settle(p);
    await p.c.settled();
    expect(keys()).toEqual(Array(times).fill(key(A)));
    if (_what === 'signed out') expect(record()).toBeUndefined();
    await kill(p);
    if (_what !== 'signed out') await wake();
    expect(keys()).toEqual(Array(times).fill(key(A)));
  });

  it.each([
    ['nothing', 2, (_c: Controller): void => {}],
    ['which items remind, and back', 1, (c: Controller): void => { c.setNotifyScope('mine'); c.setNotifyScope('all'); }],
    ['the waiting label, and back', 1, (c: Controller): void => { c.setHandBack({ human: 'x' }); c.setHandBack({ human: LABEL }); }],
  ] as const)('%s changed while the first of two is handed over: %i sent, also after a restart', async (_what, times, act) => {
    await firstUse();
    label(A);
    label(B);
    clock.t += MIN;
    const p = await open('background');
    let go!: () => void;
    p.answer = async (alert, token) => {
      if (p.asked.length === 1) await new Promise<void>((r) => (go = r));
      shown.push({ alert, token });
      center!.push(token);
      return { ok: true };
    };
    starting(p);
    await waitUntil(() => p.asked.length === 1, 'the first one on its way');
    act(p.c);
    go();
    await ended(p);
    await p.c.syncNow();
    await settle(p);
    await quit(p);
    await wake();
    await wake();
    expect(shown.length).toBe(times);
  });

  it.each([
    ['saved, and the process ends before the record is cleaned', true],
    ['not saved', false],
  ])('a change with a reminder on its way, %s: number and setting are on disk together or not at all', async (_how, saved) => {
    await firstUse();
    label(A);
    label(B);
    clock.t += MIN;
    const p = await open('background');
    p.answer = () => new Promise(() => {});
    starting(p);
    await waitUntil(() => p.asked.length === 1, 'the first one on its way');
    await p.c.settled();
    const disk = () => row((c) => [c.getSetting<any>(REMINDER_NUMBERS, null).pending as number, c.getSetting('notifyScope', 'all')] as const);
    const [n] = disk();
    const call = p.backend.call.bind(p.backend);
    let tries = 0;
    p.backend.call = (async (cmd: string, args: any = {}) => {
      const rule = JSON.stringify(args).includes(REMINDER_NUMBERS);
      if (rule) tries++;
      if (!(rule && saved)) throw new Error('disk full');
      return call(cmd, args);
    }) as typeof p.backend.call;
    p.c.setNotifyScope('mine');
    await p.c.settled();
    expect(tries).toBeGreaterThan(0);
    expect(disk()).toEqual(saved ? [expect.any(Number), 'mine'] : [n, 'all']);
    expect(disk()[0] > n).toBe(saved);
    p.c.setNotifyScope('all');
    await p.c.settled();
    // nothing cleaned the record
    expect(record().due.length).toBe(2);
    await kill(p);
    await wake();
    // not saved = as if never changed: what was due is what the settings on disk ask for
    expect(keys().sort()).toEqual(saved ? [] : [key(A), key(B)].sort());
  });

  it('a change that could not be saved: nothing is sent and the check is not done, until it is saved with its number', async () => {
    let full = false;
    const p = await inMemory([REPO], undefined, {
      intercept: (_cmd, args) => {
        if (full && JSON.stringify(args).includes(REMINDER_NUMBERS)) throw new Error('disk full');
      },
    });
    full = true;
    p.c.setNotifyScope('mine');
    p.c.setNotifyScope('all');
    label(A);
    expect(await wakeLive(p)).toBe(false);
    expect(p.asked).toEqual([]);
    full = false;
    clock.t += MIN;
    expect(await wakeLive(p)).toBe(true);
    expect(keys()).toEqual([key(A)]);
  });
});

it.each([['on', true], ['on and off again', false]])('activity switched %s, not saved, and nothing else new: the check is done only once it is saved', async (_how, on) => {
  let full = false;
  let tries = 0;
  const p = await inMemory([REPO], undefined, {
    intercept: (_cmd, args) => {
      if (!JSON.stringify(args).includes(REMINDER_NUMBERS) || !full) return;
      tries++;
      throw new Error('disk full');
    },
  });
  // GitHub refuses the inbox: the record stays as it is
  fake.state.inbox.refuse = 403;
  const n = row((c) => c.getSetting<any>(REMINDER_NUMBERS, null).activity);
  const disk = () => row((c) => [c.getSetting('githubActivity', false), c.getSetting<any>(REMINDER_NUMBERS, null).activity > n]);
  full = true;
  p.c.setGithubActivity(true);
  if (!on) p.c.setGithubActivity(false);
  await p.c.settled();
  const before = tries;
  expect(await wakeLive(p)).toBe(false);
  expect(tries).toBeGreaterThan(before);
  expect(disk()).toEqual([false, false]);
  full = false;
  clock.t += MIN;
  expect(await wakeLive(p)).toBe(true);
  expect(disk()).toEqual([on, true]);
});

it('a record with a field missing or of another kind counts for nothing: a baseline, then as usual', async () => {
  await firstUse([REPO]);
  const good = row((c) => c.loadSnapshots().get(REMINDERS_KEY)! as any);
  const wrong: ((r: any) => void)[] = [(r) => delete r.known[REPO_KEY].label, (r) => (r.known[REPO_KEY].keys = [1]), (r) => delete r.due, (r) => (r.login = 'x'), (r) => (r.due = [{ key: 'a' }]), (r) => (r.due = [{ key: 'a', url: 'b', pending: null, activity: { n: 1, sources: [], title: '', body: '' }, token: null }]), (r) => (r.inbox = {})];
  label(A);
  for (const spoil of wrong) {
    const bad = structuredClone(good);
    spoil(bad.reminders);
    row((c) => c.replaceSnapshots([bad]));
    await wake();
    expect(keys()).toEqual([]);
  }
  // the same record unspoilt does count
  row((c) => c.replaceSnapshots([good]));
  await wake();
  expect(keys()).toEqual([key(A)]);
});
