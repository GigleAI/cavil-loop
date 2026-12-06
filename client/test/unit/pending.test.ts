// "待处理" reminders (GigleAI/cavil-loop#139, rebuilt on the Tauri client in #169,
// narrowed in #251, widened again in #462): notifications and the Dock badge.
// Since #462 the label alone makes a to-do, open or closed (an autopilot item is
// closed when its pull request merges and keeps the label for a human to look);
// what a source already has on its first read is history (no notification, no
// summary, never unread), and the badge is only the unread count. Three layers:
//   - the controller against the fake GitHub over real HTTP, with the real Rust
//     back end as a child process (real sync rounds, real pagination failures,
//     real SQLite), labels changed on the fake between rounds the way a
//     maintainer changes them on GitHub;
//   - what the shell tells the window (a sync beat, a clicked notification);
//   - the tracker alone for the orderings that are awkward to stage over HTTP.
// Recorded data (test/fixtures, re-recorded by record.mjs — never hand-edited):
// the expected numbers below are derived from it, not typed in. On top of the
// recording every test puts the label on one open item that both sources carry
// (SEEDED), so there is always an open pending item and a cross-source one,
// whatever the board looked like on recording day. The recording's own labelled
// items are closed / merged: since #462 they count (silently — a first read).

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { Controller, PREFETCH_PER_ROUND } from '../../src/app/controller';
import { createController } from '../support/controller';
import type { Alert, Desktop, DesktopEvent } from '../../src/app/desktop';
import { Cache } from '../support/cache';
import { FileStore } from '../support/credentials';
import { HarnessBackend } from '../support/harness';
import { PendingTracker } from '../../src/data/pending';
import { startFakeGitHub, FakeGitHub, loadCavilProjectPages, loadCavilRepoIssues } from '../fake-github/server';
import { FAKE_TOKEN, FIXTURE_NOW, item, tempDir, trustedList } from './helpers';
import type { Capabilities, SourceSnapshot } from '../../src/shared/types';
import { waitUntil } from '../support/wait';

const PROJECT_URL = 'https://github.com/orgs/GigleAI/projects/11';
const PROJECT_KEY = 'project:org/gigleai/11';
const REPO = 'GigleAI/cavil-loop';
const REPO_KEY = 'repo:gigleai/cavil-loop';
const LABEL = 'pending/human';

let fake: FakeGitHub;
let dir: string;
let caches: Cache[] = [];
let controllers: Controller[] = [];
let backends: HarnessBackend[] = [];

interface Harness {
  c: Controller;
  backend: HarnessBackend;
  alerts: Alert[];
  badges: number[];
  cleared: number[];
  /** GitHub#522: one item's notifications taken back, by key, in order */
  itemCleared: string[];
  opened: string[];
  clock: { t: number };
  loginItem: { on: boolean | null; sets: boolean[] };
  /**
   * GitHub#779: the shell's side of background runs — the run still open (the test opens and ends it, as the system
   * does), each run the window said done (with how many notifications were shown by then), the notifications refused
   * because their run was no longer open, and each 「后台提醒」 told to the shell
   */
  bg: { open: number | null; done: { run: number; finished: boolean; alerts: number }[]; refused: Alert[]; settings: boolean[]; /** called once, at the next refusal */ onRefuse?: () => void };
  /** notifications about single items, as `repo#N` */
  items(): string[];
  /** notifications of any other kind (there must be none since GitHub#251) */
  others(): Alert[];
  badge(): number | undefined;
}

async function signedIn(
  opts: { sources?: string[]; seed?: Record<string, unknown>; clock?: { t: number }; delivery?: { refuse: string | null }; loginItem?: boolean | null; /** GitHub#778: what the shell says this device can do */ capabilities?: Capabilities } = {},
): Promise<Harness> {
  // a restart reads the files: every earlier app of this test has finished writing its settings
  await Promise.all(controllers.map((c) => c.settled()));
  const cache = new Cache(join(dir, 'cache.sqlite'));
  caches.push(cache);
  if (cache.getSetting('trustedCredentials', null) === null) cache.setSetting('trustedCredentials', trustedList(FAKE_TOKEN));
  for (const [k, v] of Object.entries(opts.seed ?? {})) cache.setSetting(k, v);
  const credentials = new FileStore(join(dir, 'cred'));
  await credentials.set(FAKE_TOKEN);
  const clock = opts.clock ?? { t: FIXTURE_NOW };
  const alerts: Alert[] = [];
  const badges: number[] = [];
  /** each take-back of the delivered notifications, as how many badges had been set by then */
  const cleared: number[] = [];
  /** GitHub#522: each take-back of one item's notifications, by its key */
  const itemCleared: string[] = [];
  const opened: string[] = [];
  const loginItem = { on: opts.loginItem === undefined ? false : opts.loginItem, sets: [] as boolean[] };
  const bg = { open: null as number | null, done: [] as { run: number; finished: boolean; alerts: number }[], refused: [] as Alert[], settings: [] as boolean[], onRefuse: undefined as (() => void) | undefined };
  const endpoints = { api: fake.api, web: fake.web };
  const backend = new HarnessBackend({ db: join(dir, 'cache.sqlite'), endpoints, credentials, now: () => clock.t, sleep: async () => {}, opened });
  backends.push(backend);
  // the shell's side, as the tests see it: what was shown, what the system answered
  const desktop: Desktop = {
    notify: async (a, run) => {
      // GitHub#779: the shell shows a background run's notification only while that run is open
      if (run !== undefined && run !== bg.open) {
        bg.refused.push(a);
        const then = bg.onRefuse;
        bg.onRefuse = undefined;
        then?.();
        return { ok: false, error: 'run over', expired: true };
      }
      alerts.push(a);
      const refuse = opts.delivery?.refuse;
      return refuse ? { ok: false, error: refuse } : { ok: true };
    },
    setBadge: async (n) => void badges.push(n),
    clearNotifications: async () => void cleared.push(badges.length),
    clearItemNotifications: async (k) => void itemCleared.push(k),
    loginItem: async () => loginItem.on,
    setLoginItem: async (on) => {
      loginItem.sets.push(on);
      loginItem.on = on;
    },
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
    ...(opts.capabilities ? { capabilities: async () => opts.capabilities! } : {}),
    backgroundDone: async (run, finished) => {
      bg.done.push({ run, finished, alerts: alerts.length });
      const open = run === bg.open;
      if (open) bg.open = null;
      return open;
    },
    setBackgroundRefresh: async (on) => void bg.settings.push(on),
  };
  const c = await createController({ backend, endpoints, now: () => clock.t, defaultClientId: '', desktop });
  controllers.push(c);
  for (const s of opts.sources ?? []) c.addSource(s);
  return {
    c,
    backend,
    alerts,
    badges,
    cleared,
    itemCleared,
    opened,
    clock,
    loginItem,
    bg,
    items: () => alerts.filter((a) => a.kind === 'item').map((a) => (a as Extract<Alert, { kind: 'item' }>).key),
    others: () => alerts.filter((a) => a.kind !== 'item'),
    badge: () => badges[badges.length - 1],
  };
}

/** what a notification's answer does lands a moment after the call */
const settle = () => new Promise((r) => setTimeout(r, 20));


/** Next round, one minute later; then whatever it asked of the shell has been answered. */
async function tick(h: Harness) {
  h.clock.t += 60_000;
  await h.c.syncNow();
  await h.c.desktopSettled();
  await h.c.desktopSettled();
  expectBadgeIsUnread(h);
}

/**
 * The badge is the unread count and nothing else (GitHub#185, #251): never more than what is
 * pending now, and no other kind of notification ever goes out. Checked after every round of
 * every test here.
 */
function expectBadgeIsUnread(h: Harness) {
  const st = h.c.getState();
  expect(st.unreadCount).toBeLessThanOrEqual(st.pendingCount);
  if (h.badges.length) expect(h.badge()).toBe(st.unreadCount);
  expect(h.others()).toEqual([]);
}

/**
 * Put / take the label on GitHub (the fake): on the Project item and on the
 * repository's issue list alike, and bump `updatedAt` like GitHub does.
 */
function setLabel(number: number, on: boolean, clock: { t: number }) {
  const when = new Date(clock.t).toISOString();
  let found = false;
  for (const pg of fake.state.projects.get('org/gigleai/11')!) {
    for (const n of pg.items.nodes) {
      const c = n.content;
      if (!c || c.number !== number || c.repository?.nameWithOwner !== REPO) continue;
      found = true;
      const rest = c.labels.nodes.filter((l: { name: string }) => l.name !== LABEL);
      c.labels = { nodes: on ? [...rest, { name: LABEL, color: 'ededed' }] : rest };
      c.updatedAt = when;
    }
  }
  for (const i of fake.state.repos.get('gigleai/cavil-loop')!) {
    if (i.number !== number) continue;
    found = true;
    const rest = i.labels.filter((l: { name: string }) => l.name !== LABEL);
    i.labels = on ? [...rest, { name: LABEL, color: 'ededed' }] : rest;
    i.updated_at = when;
  }
  if (!found) throw new Error(`fixture has no #${number}`);
}

/** Reopen / close an issue only the Project carries (the repository list does not have it). */
function setOpen(number: number, open: boolean, clock: { t: number }) {
  let found = false;
  for (const pg of fake.state.projects.get('org/gigleai/11')!) {
    for (const n of pg.items.nodes) {
      const c = n.content;
      if (!c || c.number !== number || c.repository?.nameWithOwner !== REPO) continue;
      found = true;
      c.state = open ? 'OPEN' : 'CLOSED';
      c.updatedAt = new Date(clock.t).toISOString();
    }
  }
  if (!found) throw new Error(`fixture has no #${number}`);
}

const key = (n: number) => `gigleai/cavil-loop#${n}`;
/** the board's copy of an item carries the label (the round really read it) */
const labelledOnBoard = (h: Harness, n: number) => h.c.getBoardData().items.some((i) => i.key === key(n) && i.labels.some((l) => l.name === LABEL));

// ---- what the recording holds (read straight from the JSON, independent of the client code) ----
const rawPages = loadCavilProjectPages();
const rawRepo = loadCavilRepoIssues();
const rawProject = rawPages.flatMap((pg) => pg.items.nodes).filter((n: any) => !n.isArchived && n.content?.number != null && n.content.repository);
const projHas = (n: number) => rawProject.some((x: any) => x.content.number === n && x.content.repository.nameWithOwner === REPO);
const projPending = (x: any) => x.content.labels.nodes.some((l: any) => l.name === LABEL);
const repoOpen = (n: number) => rawRepo.some((i: any) => i.number === n && i.state === 'open');
const repoPending = (i: any) => i.labels.some((l: any) => (l.name ?? l) === LABEL);
/** open issues in both sources, pending in neither: SEEDED gets the label before every test, the others are "an open item gets the label" */
const openFree = rawRepo
  .filter((i: any) => i.state === 'open' && !i.pull_request && !repoPending(i) && projHas(i.number) && !rawProject.some((x: any) => x.content.number === i.number && projPending(x)))
  .map((i: any) => i.number as number);
const [SEEDED, OPEN_NEW, OPEN_NEW2] = openFree;
/** a closed issue / merged PR only the Project carries, without the label */
const pickProj = (pred: (c: any) => boolean) => rawProject.find((x: any) => pred(x.content) && !projPending(x) && !rawRepo.some((i: any) => i.number === x.content.number))!.content.number as number;
const CLOSED_ISSUE = pickProj((c) => c.__typename === 'Issue' && c.state === 'CLOSED');
const MERGED_PR = pickProj((c) => c.__typename === 'PullRequest' && c.merged);
/** labelled in the recording but closed / merged: counted since GitHub#462 (#251 had left them out) */
const HISTORY = rawProject.filter((x: any) => projPending(x) && x.content.state !== 'OPEN').length + rawRepo.filter((i: any) => repoPending(i) && i.state !== 'open').length;
/**
 * pending (labelled, open or closed — GitHub#462) in the Project / the repository source / both after
 * seeding. The repository source reads every closed item carrying the label, however old.
 */
const projKeys = new Set<string>(rawProject.filter(projPending).map((x: any) => `${x.content.repository.nameWithOwner.toLowerCase()}#${x.content.number}`));
const repoKeys = new Set<string>(rawRepo.filter(repoPending).map((i: any) => `${REPO.toLowerCase()}#${i.number}`));
const P = projKeys.size + 1;
const R = repoKeys.size + 1;
/** both sources: one entry per item */
const U = new Set([...projKeys, ...repoKeys]).size + 1;
/**
 * A label some open item carries, other than the pending one (for "another label name"), and on
 * none of the items these tests label: renaming to it must really take those out of "pending".
 */
const OTHER = (() => {
  const ours = new Set([SEEDED, OPEN_NEW, OPEN_NEW2]);
  const onOurs = new Set(rawProject.filter((x: any) => ours.has(x.content.number)).flatMap((x: any) => x.content.labels.nodes.map((l: any) => l.name)));
  const counts = new Map<string, Set<number>>();
  for (const x of rawProject)
    if (x.content.state === 'OPEN')
      for (const l of x.content.labels.nodes) if (l.name !== LABEL && !onOurs.has(l.name)) counts.set(l.name, (counts.get(l.name) ?? new Set()).add(x.content.number));
  const [name, items] = [...counts].sort((a, b) => b[1].size - a[1].size)[0];
  return { name, open: items.size };
})();

beforeEach(async () => {
  fake = await startFakeGitHub();
  dir = tempDir();
  setLabel(SEEDED, true, { t: FIXTURE_NOW - 3_600_000 });
});

it('the recording still has what these tests need', () => {
  expect([SEEDED, OPEN_NEW, OPEN_NEW2].every((n) => Number.isInteger(n) && repoOpen(n))).toBe(true);
  expect(HISTORY).toBeGreaterThan(0); // closed / merged items carrying the label: what "count everything" would show
  expect([CLOSED_ISSUE, MERGED_PR].every(Number.isInteger)).toBe(true);
  expect(OTHER.open).toBeGreaterThan(0);
});
afterEach(async () => {
  for (const c of controllers) c.stopTimer();
  // a detail still being read ahead (GitHub#328) ends before its back end goes
  await Promise.all(controllers.map((c) => c.prefetchSettled()));
  await Promise.all(backends.map((b) => b.close()));
  for (const c of caches) c.close();
  caches = [];
  controllers = [];
  backends = [];
  await fake.close();
});

describe('pending reminders against the fake GitHub', () => {
  it('start: nothing is notified or summarised, the badge stays 0 (the window was never in front), closed / merged labelled items are counted silently (GitHub#462)', async () => {
    const h = await signedIn({ sources: [PROJECT_URL, REPO] });
    await h.c.start();
    await h.c.desktopSettled();
    // "did happen": both sources were read completely, and the board shows the labelled history
    expect(h.c.getState().sync.sources.every((s) => s.ok)).toBe(true);
    const history = h.c.getBoardData().items.filter((i) => i.state !== 'open' && i.labels.some((l) => l.name === LABEL));
    expect(history.length).toBe(HISTORY);
    expect(labelledOnBoard(h, SEEDED)).toBe(true);
    expect(h.alerts).toEqual([]);
    expect(h.badge()).toBe(0);
    expect(h.c.getState().pendingCount).toBe(U);
    expect(HISTORY).toBeGreaterThan(0); // the closed / merged ones are among them
    // a quiet round changes nothing
    await tick(h);
    expect(h.alerts).toEqual([]);
    expect(h.badge()).toBe(0);
  });

  it('from nothing to pending: an open issue, a closed issue and a merged PR are each notified exactly once (GitHub#462)', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    setLabel(OPEN_NEW, true, h.clock); // open issue
    setLabel(CLOSED_ISSUE, true, h.clock); // closed issue
    setLabel(MERGED_PR, true, h.clock); // merged PR
    await tick(h);
    // "did happen": this round read all three with the label
    expect([OPEN_NEW, CLOSED_ISSUE, MERGED_PR].every((n) => labelledOnBoard(h, n))).toBe(true);
    expect([...h.items()].sort()).toEqual([key(OPEN_NEW), key(CLOSED_ISSUE), key(MERGED_PR)].sort());
    const a = h.alerts.find((x) => x.kind === 'item' && x.key === key(OPEN_NEW)) as Extract<Alert, { kind: 'item' }>;
    expect(a.title).toBe(`待处理：${REPO}#${OPEN_NEW}`);
    expect(a.url).toContain(`/issues/${OPEN_NEW}`);
    expect(h.badge()).toBe(3);
    expect(h.c.getState().pendingCount).toBe(P + 3);
    // still pending next round: no second notification
    await tick(h);
    await tick(h);
    expect(h.items()).toHaveLength(3);
  });

  it('a closed issue given the label is notified once; reopened and closed again with the label on, it is the same to-do (GitHub#462)', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    setLabel(CLOSED_ISSUE, true, h.clock);
    await tick(h);
    expect(labelledOnBoard(h, CLOSED_ISSUE)).toBe(true);
    expect(h.items()).toEqual([key(CLOSED_ISSUE)]);
    expect(h.badge()).toBe(1);
    expect(h.c.getState().pendingCount).toBe(P + 1);
    setOpen(CLOSED_ISSUE, true, h.clock);
    await tick(h);
    // "did happen": the round read it open
    expect(h.c.getBoardData().items.find((i) => i.key === key(CLOSED_ISSUE))?.state).toBe('open');
    expect(h.items()).toEqual([key(CLOSED_ISSUE)]);
    expect(h.badge()).toBe(1);
    setOpen(CLOSED_ISSUE, false, h.clock);
    await tick(h);
    expect(h.c.getBoardData().items.find((i) => i.key === key(CLOSED_ISSUE))?.state).toBe('closed');
    expect(h.badge()).toBe(1);
    expect(h.c.getState().pendingCount).toBe(P + 1);
    expect(h.items()).toEqual([key(CLOSED_ISSUE)]);
    // the label coming off is what ends it
    setLabel(CLOSED_ISSUE, false, h.clock);
    await tick(h);
    expect(h.badge()).toBe(0);
    expect(h.c.getState().pendingCount).toBe(P);
  });

  it('label removed and put back → notified again; the removal itself is silent', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    setLabel(SEEDED, false, h.clock);
    await tick(h);
    expect(h.items()).toEqual([]);
    expect(h.c.getState().pendingCount).toBe(P - 1);
    setLabel(SEEDED, true, h.clock);
    await tick(h);
    expect(h.items()).toEqual([key(SEEDED)]);
    expect(h.badge()).toBe(1);
  });

  it('an item carried by two sources is notified once, counted once', async () => {
    const h = await signedIn({ sources: [PROJECT_URL, REPO] });
    await h.c.start();
    await h.c.desktopSettled();
    setLabel(OPEN_NEW, true, h.clock);
    await tick(h);
    // "did happen": both sources were read this round and both carry the item
    expect(h.c.getState().sync.sources.every((s) => s.ok)).toBe(true);
    const data = h.c.getBoardData().items.find((i) => i.key === key(OPEN_NEW))!;
    expect(data.sources.sort()).toEqual([PROJECT_KEY, REPO_KEY].sort());
    expect(h.items()).toEqual([key(OPEN_NEW)]);
    expect(h.badge()).toBe(1);
    expect(h.c.getState().pendingCount).toBe(P + 1);
  });

  it('a source that fails mid-pagination: neither new nor removed that round; the real change is notified after it recovers', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    // page 2 fails; meanwhile one label went away and one came
    fake.state.failProjectPage.set('org/gigleai/11', 1);
    setLabel(SEEDED, false, h.clock);
    setLabel(OPEN_NEW, true, h.clock);
    await tick(h);
    expect(h.c.getState().sync.sources[0]).toMatchObject({ ok: false });
    expect(h.items()).toEqual([]);
    expect(h.c.getState().pendingCount).toBe(P);
    // still failing: still nothing
    await tick(h);
    expect(h.items()).toEqual([]);
    // recovers: the real change shows — the newly labelled one is new, the removed one just drops out
    // (GitHub#374: after two failures in a row the board waits 2 minutes for its next read — one more minute)
    fake.state.failProjectPage.delete('org/gigleai/11');
    h.clock.t += 60_000;
    await tick(h);
    expect(h.items()).toEqual([key(OPEN_NEW)]);
    expect(h.badge()).toBe(1);
    expect(h.c.getState().pendingCount).toBe(P);
  });

  it('offline rounds and back: the same items are not notified again', async () => {
    const h = await signedIn({ sources: [PROJECT_URL, REPO] });
    await h.c.start();
    await h.c.desktopSettled();
    setLabel(OPEN_NEW, true, h.clock);
    await tick(h);
    expect(h.items()).toEqual([key(OPEN_NEW)]);
    fake.state.offline = true;
    await tick(h);
    await tick(h);
    expect(h.c.getState().sync.offline).toBe(true);
    expect(h.badge()).toBe(1);
    fake.state.offline = false;
    await tick(h);
    expect(h.c.getState().sync.offline).toBe(false);
    expect(h.items()).toEqual([key(OPEN_NEW)]);
    expect(h.badge()).toBe(1);
  });

  it('start offline: nothing until the first complete read, which is only a baseline; later labels are notified', async () => {
    const first = await signedIn({ sources: [PROJECT_URL] });
    await first.c.start();
    await first.c.desktopSettled();
    await first.c.settled();
    await first.backend.close();
    fake.state.offline = true;
    const h = await signedIn({ clock: first.clock });
    await h.c.start();
    await h.c.desktopSettled();
    expect(h.c.getBoardData().items.length).toBeGreaterThan(0); // the cache shows
    expect(h.c.getState().pendingCount).toBe(0);
    fake.state.offline = false;
    await tick(h);
    expect(h.c.getState().pendingCount).toBe(P); // the baseline was taken
    expect(h.alerts).toEqual([]);
    expect(h.badge()).toBe(0);
    setLabel(OPEN_NEW, true, h.clock);
    await tick(h);
    expect(h.items()).toEqual([key(OPEN_NEW)]);
  });

  it('a newly added source: what it already has is silent — no notification, no summary, not unread', async () => {
    const h = await signedIn({ sources: [REPO] });
    await h.c.start();
    await h.c.desktopSettled();
    expect(h.c.getState().pendingCount).toBe(R);
    // an open labelled issue only the Project carries
    setLabel(CLOSED_ISSUE, true, h.clock);
    setOpen(CLOSED_ISSUE, true, h.clock);
    h.c.addSource(PROJECT_URL);
    await h.c.syncNow();
    await h.c.desktopSettled();
    expect(labelledOnBoard(h, CLOSED_ISSUE)).toBe(true);
    // what the Project carries pending (its closed labelled items too, GitHub#462) joins in, silently
    expect(h.c.getState().pendingCount).toBe(U + 1);
    expect(h.alerts).toEqual([]);
    expect(h.badge()).toBe(0);
    // and from then on it is a normal source
    setLabel(OPEN_NEW, true, h.clock);
    await tick(h);
    expect(h.items()).toEqual([key(OPEN_NEW)]);
  });

  it('a new label during the round that adds a source is still a notification when another source already had a baseline', async () => {
    const h = await signedIn({ sources: [REPO] });
    await h.c.start();
    await h.c.desktopSettled();
    setLabel(OPEN_NEW, true, h.clock); // in both sources
    h.c.addSource(PROJECT_URL);
    await h.c.syncNow();
    await h.c.desktopSettled();
    expect(h.items()).toEqual([key(OPEN_NEW)]);
    expect(h.badge()).toBe(1);
    expectBadgeIsUnread(h);
  });

  it('removing a source drops what only it carried, silently', async () => {
    const h = await signedIn({ sources: [PROJECT_URL, REPO] });
    setLabel(CLOSED_ISSUE, true, h.clock);
    setOpen(CLOSED_ISSUE, true, h.clock);
    await h.c.start();
    await h.c.desktopSettled();
    expect(h.c.getState().pendingCount).toBe(U + 1);
    h.c.removeSource(PROJECT_KEY);
    await h.c.desktopSettled();
    expect(h.c.getState().pendingCount).toBe(R);
    await tick(h);
    expect(h.alerts).toEqual([]);
    expect(h.badge()).toBe(0);
  });

  it('another label name: recounted silently; label match ignores case like GitHub; one setting with "hand back to agent"', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    // the reminder label IS the "waiting for a human" label that hand-back removes
    h.c.setHandBack({ human: `  ${OTHER.name.toUpperCase()} ` });
    await h.c.desktopSettled();
    expect(h.c.getState().handBack.human).toBe(OTHER.name.toUpperCase());
    expect(h.c.getState().pendingCount).toBe(OTHER.open);
    // a settings change brings no new unread item and no notification
    expect(h.badge()).toBe(0);
    await tick(h);
    expect(h.alerts).toEqual([]);
    // changing only the other label does not touch the count
    const before = h.badges.length;
    h.c.setHandBack({ agent: 'ready/agent' });
    await h.c.desktopSettled();
    expect(h.badges.length).toBe(before);
    // empty = back to the default
    h.c.setHandBack({ human: '' });
    await h.c.desktopSettled();
    expect(h.c.getState().handBack.human).toBe(LABEL);
    expect(h.c.getState().pendingCount).toBe(P);
    expect(h.badge()).toBe(0);
  });

  it('GitHub#468: the view-bar table is saved and survives a restart; changing it never moves the reminders or the badge', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    expect(h.c.getState().tallies).toBeNull();
    expect(h.c.getState().talliesBroken).toBe(false);
    const count = h.c.getState().pendingCount;
    expect(count).toBe(P);
    const badges = h.badges.length;
    // the "等人处理" row turned into a condition of its own, then removed; a new row added
    const table = [
      { id: 'mine', name: '我的', color: 'purple' as const, source: { kind: 'query' as const, query: 'is:open author:@me' } },
      { id: 'human', name: '等人处理', color: 'orange' as const, source: { kind: 'query' as const, query: 'is:open label:bug', from: 'human' as const } },
    ];
    h.c.setTallies(table);
    await h.c.desktopSettled();
    expect(h.c.getState().tallies).toEqual(table);
    h.c.setTallies([table[0]]);
    await h.c.desktopSettled();
    expect(h.c.getState().pendingCount).toBe(count);
    expect(h.badges.length).toBe(badges);
    await tick(h);
    expect(h.alerts).toEqual([]);
    // a table that does not read back as valid is refused whole
    h.c.setTallies([table[0], table[0]]);
    await h.c.desktopSettled();
    expect(h.c.getState().tallies).toEqual([table[0]]);
    // a restart reads the saved table
    const h2 = await signedIn({ sources: [PROJECT_URL] });
    expect(h2.c.getState().tallies).toEqual([table[0]]);
    expect(h2.c.getState().talliesBroken).toBe(false);
    // back to the default: null is kept, and read back as null
    h2.c.setTallies(null);
    await h2.c.desktopSettled();
    const h3 = await signedIn({ sources: [PROJECT_URL] });
    expect(h3.c.getState().tallies).toBeNull();
  });

  it('GitHub#468: a saved table that cannot be read shows the default and says so', async () => {
    for (const bad of ['x', [{ id: 'a', name: 'a', color: 'pink', source: { kind: 'query', query: 'is:open' } }]]) {
      const h = await signedIn({ sources: [PROJECT_URL], seed: { tallies: bad } });
      expect(h.c.getState().tallies, JSON.stringify(bad)).toBeNull();
      expect(h.c.getState().talliesBroken, JSON.stringify(bad)).toBe(true);
      // saving any valid table clears the flag
      h.c.setTallies([]);
      await h.c.desktopSettled();
      expect(h.c.getState().tallies).toEqual([]);
      expect(h.c.getState().talliesBroken).toBe(false);
    }
  });

  it('a configured label name survives a restart and is the one used', async () => {
    const h = await signedIn({ sources: [PROJECT_URL], seed: { handBack: { human: OTHER.name, agent: 'pending/agent' } } });
    await h.c.start();
    await h.c.desktopSettled();
    expect(h.c.getState().handBack.human).toBe(OTHER.name);
    expect(h.c.getState().pendingCount).toBe(OTHER.open);
    expect(h.alerts).toEqual([]);
    expect(h.badge()).toBe(0);
  });

  it('sign out clears the badge and the count; signing in again takes a new baseline, silently', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    setLabel(OPEN_NEW, true, h.clock);
    await tick(h);
    expect(h.badge()).toBe(1);
    await h.c.logout();
    await h.c.desktopSettled();
    expect(h.badge()).toBe(0);
    expect(h.c.getState().pendingCount).toBe(0);
    // labelled while signed out, then the same account signs in again through the browser
    setLabel(OPEN_NEW2, true, h.clock);
    fake.state.nextGrant = { token: FAKE_TOKEN };
    h.c.setClientId(fake.state.oauthClientId);
    const login = h.c.startLogin();
    await waitUntil(() => !(h.c.getState().login.status !== 'waiting'), '不再满足：h.c.getState().login.status !== "waiting"');
    fake.resolveGrant('approved');
    await login;
    await h.c.desktopSettled();
    // "did happen": signed in and read again, both labelled items pending through that read
    expect(h.c.getState().phase).toBe('ready');
    expect(h.c.getState().pendingCount).toBe(P + 2);
    // ...but that first read is history: nothing notified since, nothing unread
    expect(h.items()).toEqual([key(OPEN_NEW)]);
    expect(h.badge()).toBe(0);
  });
});

describe('the badge is only the unread count (GitHub#185, #251)', () => {
  it('switching to the window clears the badge and keeps the notifications (GitHub#369); what comes while it is in front is not unread; leaving it counts anew', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    // never looked at, but what was there at start is history: not unread
    expect(h.badge()).toBe(0);
    setLabel(OPEN_NEW, true, h.clock);
    await tick(h);
    expect(h.badge()).toBe(1);
    expect(h.cleared).toEqual([]);
    // the user switches to the window: badge 0; the delivered notifications stay (GitHub#369), nothing else changes
    expect(h.c.getState().clearAllOnActivate).toBe(false);
    const badgesBefore = h.badges.length;
    h.c.onDesktopEvent({ kind: 'active' });
    await h.c.desktopSettled();
    // "did happen": the switch was taken — a new badge call went out, and it is 0
    expect(h.badges.length).toBeGreaterThan(badgesBefore);
    expect(h.badge()).toBe(0);
    expect(h.cleared).toEqual([]);
    expect(h.c.getState().unreadCount).toBe(0);
    expect(h.c.getState().pendingCount).toBe(P + 1);
    // a new label while the window is in front: notified as before, but already seen
    setLabel(OPEN_NEW2, true, h.clock);
    await tick(h);
    expect(h.items()).toEqual([key(OPEN_NEW), key(OPEN_NEW2)]);
    expect(h.badge()).toBe(0);
    // the user leaves the window: the next new item is unread again
    h.c.onDesktopEvent({ kind: 'inactive' });
    setLabel(CLOSED_ISSUE, true, h.clock);
    setOpen(CLOSED_ISSUE, true, h.clock);
    await tick(h);
    expect(h.items()).toEqual([key(OPEN_NEW), key(OPEN_NEW2), key(CLOSED_ISSUE)]);
    expect(h.badge()).toBe(1);
    // its label taken off before anyone looked: nothing to read any more
    setLabel(CLOSED_ISSUE, false, h.clock);
    await tick(h);
    expect(h.badge()).toBe(0);
    // put back while still not looked at: unread again (and notified again, as before)
    setLabel(CLOSED_ISSUE, true, h.clock);
    await tick(h);
    expect(h.badge()).toBe(1);
    // back to the window: read; the notifications still stay
    h.c.onDesktopEvent({ kind: 'active' });
    await h.c.desktopSettled();
    expect(h.badge()).toBe(0);
    expect(h.cleared).toEqual([]);
  });

  it('GitHub#369: ticked in Settings, switching to the window takes back every notification again (after the badge goes to 0); unticked, they stay again', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    h.c.onDesktopEvent({ kind: 'inactive' });
    setLabel(OPEN_NEW, true, h.clock);
    await tick(h);
    expect(h.badge()).toBe(1);
    h.c.setClearAllOnActivate(true);
    h.c.setClearAllOnActivate('yes' as any); // not a boolean: ignored
    expect(h.c.getState().clearAllOnActivate).toBe(true);
    h.c.onDesktopEvent({ kind: 'active' });
    await h.c.desktopSettled();
    expect(h.badge()).toBe(0);
    expect(h.cleared).toHaveLength(1);
    // the take-back went out after the badge set to 0 by the same switch
    expect(h.badges[h.cleared[0] - 1]).toBe(0);
    // unticked: the next switch keeps them
    h.c.setClearAllOnActivate(false);
    h.c.onDesktopEvent({ kind: 'inactive' });
    setLabel(OPEN_NEW2, true, h.clock);
    await tick(h);
    expect(h.badge()).toBe(1);
    h.c.onDesktopEvent({ kind: 'active' });
    await h.c.desktopSettled();
    expect(h.badge()).toBe(0);
    expect(h.cleared).toHaveLength(1);
  });

  it('GitHub#522: an item shown in front while the window is in front takes back its own notifications only — on every opening; shown while the window is behind, once it comes to the front', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    h.c.onDesktopEvent({ kind: 'inactive' });
    setLabel(OPEN_NEW, true, h.clock);
    setLabel(OPEN_NEW2, true, h.clock);
    await tick(h);
    expect([...h.items()].sort()).toEqual([key(OPEN_NEW), key(OPEN_NEW2)].sort());
    expect(h.badge()).toBe(2);
    // shown while the window is behind (e.g. a tab restored at start): nobody looked yet — nothing is taken back
    h.c.showingItem(key(OPEN_NEW));
    await h.c.desktopSettled();
    expect(h.itemCleared).toEqual([]);
    expect(h.badge()).toBe(2);
    // the window comes to the front with that item in front: badge 0, and that item's notifications go — only its
    h.c.onDesktopEvent({ kind: 'active' });
    await h.c.desktopSettled();
    expect(h.badge()).toBe(0);
    expect(h.itemCleared).toEqual([key(OPEN_NEW)]);
    expect(h.cleared).toEqual([]);
    // another item opened while in front: its own, and only its
    h.c.showingItem(key(OPEN_NEW2));
    await h.c.desktopSettled();
    expect(h.itemCleared).toEqual([key(OPEN_NEW), key(OPEN_NEW2)]);
    // the same item opened again: taken back again (a notification may have come since)
    h.c.showingItem(key(OPEN_NEW2));
    await h.c.desktopSettled();
    expect(h.itemCleared).toEqual([key(OPEN_NEW), key(OPEN_NEW2), key(OPEN_NEW2)]);
    // nothing in front: nothing taken back, also not when the window comes back to the front
    h.c.showingItem(null);
    h.c.showingItem('' as any);
    h.c.onDesktopEvent({ kind: 'inactive' });
    h.c.onDesktopEvent({ kind: 'active' });
    await h.c.desktopSettled();
    expect(h.itemCleared).toHaveLength(3);
    expect(h.cleared).toEqual([]);
  });

  it('GitHub#522: an unread item opened while the window is in front is read — the badge counts only the others', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    h.c.onDesktopEvent({ kind: 'inactive' });
    setLabel(OPEN_NEW, true, h.clock);
    setLabel(OPEN_NEW2, true, h.clock);
    await tick(h);
    expect(h.c.getState().unreadCount).toBe(2);
    // in front (the shell said so) without the switch having read everything: only the shown one is read
    (h.c as any).active = true;
    h.c.showingItem(key(OPEN_NEW));
    await h.c.desktopSettled();
    expect(h.c.getState().unreadCount).toBe(1);
    expect(h.badge()).toBe(1);
    expect(h.itemCleared).toEqual([key(OPEN_NEW)]);
  });

  it('a settings change brings no unread item; renaming the label and back keeps what was unread', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    setLabel(OPEN_NEW, true, h.clock);
    await tick(h);
    expect(h.badge()).toBe(1);
    h.c.setHandBack({ human: OTHER.name });
    await h.c.desktopSettled();
    // items with the other label are pending now, but nobody was told about them as new: not unread
    expect(h.c.getState().pendingCount).toBe(OTHER.open);
    expect(h.badge()).toBe(h.c.getState().unreadCount);
    expect(h.badge()).toBeLessThanOrEqual(1);
    h.c.setHandBack({ human: '' });
    await h.c.desktopSettled();
    expect(h.badge()).toBe(1);
  });

  it('sign-out forgets what was unread', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    setLabel(OPEN_NEW, true, h.clock);
    await tick(h);
    expect(h.badge()).toBe(1);
    await h.c.logout();
    await h.c.desktopSettled();
    expect(h.badge()).toBe(0);
    expect(h.c.getState().unreadCount).toBe(0);
  });
});

describe('a notification the system refuses', () => {
  it('is shown in the app (not silently lost) and cleared once one goes out again; the badge is unaffected', async () => {
    const delivery = { refuse: 'Notifications are not allowed for this application' as string | null };
    const h = await signedIn({ sources: [PROJECT_URL], delivery });
    await h.c.start();
    await h.c.desktopSettled();
    setLabel(OPEN_NEW, true, h.clock);
    await tick(h);
    await settle();
    // "did happen": the notification was sent and refused
    expect(h.items()).toEqual([key(OPEN_NEW)]);
    expect(h.c.getState().notifyProblem).toBe('Notifications are not allowed for this application');
    expect(h.badge()).toBe(1);
    // the user allows notifications; the next one goes out and the warning goes away
    delivery.refuse = null;
    setLabel(OPEN_NEW2, true, h.clock);
    await tick(h);
    await settle();
    expect(h.items()).toEqual([key(OPEN_NEW), key(OPEN_NEW2)]);
    expect(h.c.getState().notifyProblem).toBeNull();
  });
});

describe('the tracker on its own', () => {
  const snap = (sourceKey: string, ...items: ReturnType<typeof item>[]): SourceSnapshot => ({ sourceKey, fetchedAt: 0, items });
  const pend = (n: number, extra = {}) => item('o/r', n, { labels: [{ name: LABEL, color: '' }], ...extra });

  it('the label alone decides (GitHub#462): a closed issue, a merged / closed PR, a draft PR and an open issue all are; closing or reopening is not new; no label is never pending', () => {
    const t = new PendingTracker(LABEL);
    t.observe([snap('a')], ['a']);
    const ch = t.observe(
      [
        snap(
          'a',
          pend(1, { state: 'closed' }),
          pend(2, { state: 'merged', kind: 'pr' }),
          pend(3, { state: 'closed', kind: 'pr' }),
          pend(4, { kind: 'pr', isDraft: true }),
          pend(5),
          item('o/r', 6, { state: 'closed' }),
          item('o/r', 7, { state: 'closed', labels: [{ name: 'Done', color: '' }] }),
        ),
      ],
      ['a'],
    );
    expect(ch.appeared.map((i) => i.number).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(t.count()).toBe(5);
    expect(t.has('o/r#1')).toBe(true);
    expect(t.has('o/r#6')).toBe(false);
    expect(t.has('o/r#7')).toBe(false);
    // #1 reopened with its label, #5 closed with it: the same to-dos, nothing new, nothing gone
    const next = t.observe([snap('a', pend(1), pend(2, { state: 'merged', kind: 'pr' }), pend(3, { state: 'closed', kind: 'pr' }), pend(4, { kind: 'pr', isDraft: true }), pend(5, { state: 'closed' }))], ['a']);
    expect(next.appeared).toEqual([]);
    expect(t.count()).toBe(5);
    expect(t.has('o/r#5')).toBe(true);
    // the label off #1: it drops out, silently
    const off = t.observe([snap('a', item('o/r', 1), pend(2, { state: 'merged', kind: 'pr' }), pend(3, { state: 'closed', kind: 'pr' }), pend(4, { kind: 'pr', isDraft: true }), pend(5, { state: 'closed' }))], ['a']);
    expect(off.appeared).toEqual([]);
    expect(t.has('o/r#1')).toBe(false);
    expect(t.count()).toBe(4);
  });

  it('a repository read under another pending label is a baseline, like a first read (GitHub#462: it brings in old closed items)', () => {
    const t = new PendingTracker(LABEL);
    const rs = (label: string | undefined, ...items: ReturnType<typeof item>[]): SourceSnapshot => ({ ...snap('a', ...items), ...(label === undefined ? {} : { pendingLabel: label }) });
    // a snapshot from before the closed list existed, then the first read with it: the old closed one is history
    t.observe([rs(undefined, pend(1))], ['a']);
    const up = t.observe([rs(LABEL, pend(1), pend(2, { state: 'closed' }))], ['a']);
    expect(up.appeared).toEqual([]);
    expect(t.count()).toBe(2);
    // the same label next round: a new one is notified as usual
    const later = t.observe([rs(LABEL, pend(1), pend(2, { state: 'closed' }), pend(3, { state: 'closed' }))], ['a']);
    expect(later.appeared.map((i) => i.number)).toEqual([3]);
    // renamed in Settings: recounted silently, and the read under the new name is a baseline too
    const other = (n: number, extra = {}) => item('o/r', n, { labels: [{ name: 'waiting', color: '' }], ...extra });
    t.relabel('waiting', new Map([['a', rs(LABEL, pend(1), other(4))]]));
    expect(t.count()).toBe(1);
    const renamed = t.observe([rs('waiting', other(4), other(5, { state: 'closed' }))], ['a']);
    expect(renamed.appeared).toEqual([]);
    expect(t.count()).toBe(2);
    const after = t.observe([rs('waiting', other(4), other(5, { state: 'closed' }), other(6))], ['a']);
    expect(after.appeared.map((i) => i.number)).toEqual([6]);
  });

  it('a first read is only a baseline: at start, and for a source added next to one that already had its baseline', () => {
    const t = new PendingTracker(LABEL);
    expect(t.observe([snap('a', pend(1))], ['a']).appeared).toEqual([]);
    expect(t.count()).toBe(1);
    // b is read for the first time while a newly carries #3: only #3 is new
    const ch = t.observe([snap('a', pend(1), pend(3)), snap('b', pend(2), pend(3))], ['a', 'b']);
    expect(ch.appeared.map((i) => i.number)).toEqual([3]);
    expect(t.count()).toBe(3);
  });

  it('two sources that both start carrying one item in the same round: one notification', () => {
    const t = new PendingTracker(LABEL);
    t.observe([snap('a'), snap('b')], ['a', 'b']);
    const ch = t.observe([snap('a', pend(1)), snap('b', pend(1))], ['a', 'b']);
    expect(ch.appeared).toHaveLength(1);
    expect(t.count()).toBe(1);
  });

  it('an item still carried by a source that failed is not "removed" when the other source drops it', () => {
    const t = new PendingTracker(LABEL);
    t.observe([snap('a', pend(1)), snap('b', pend(1))], ['a', 'b']);
    // b failed this round (not in fresh); a no longer has it
    t.observe([snap('a')], ['a', 'b']);
    expect(t.count()).toBe(1);
    // b reads fine and still has it: nothing new
    expect(t.observe([snap('a'), snap('b', pend(1))], ['a', 'b']).appeared).toEqual([]);
  });
});

describe('what the shell tells the window (GitHub#169)', () => {
  /** a desktop whose events the test sends, one at a time */
  function feed(h: Harness) {
    const queue: DesktopEvent[] = [];
    const waiters: ((e: DesktopEvent) => void)[] = [];
    return {
      push(e: DesktopEvent) {
        const w = waiters.shift();
        if (w) w(e);
        else queue.push(e);
      },
      next: () => (queue.length ? Promise.resolve(queue.shift()!) : new Promise<DesktopEvent>((r) => waiters.push(r))),
      h,
    };
  }

  it('a sync beat from the shell runs a round: a new label is notified without any timer in the window', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    const f = feed(h);
    (h.c as any).deps.desktop.nextEvent = f.next;
    void h.c.runDesktopEvents();
    setLabel(OPEN_NEW, true, h.clock);
    h.clock.t += 60_000;
    const rounds = () => h.backend.sent.filter((m) => m.cmd === 'replaceSnapshots').length;
    const before = rounds();
    f.push({ kind: 'tick' });
    await waitUntil(() => !(!h.items().length), '不再满足：!h.items().length');
    expect(rounds()).toBeGreaterThan(before);
    expect(h.items()).toEqual([key(OPEN_NEW)]);
    h.c.stopDesktopEvents();
  });

  it('a clicked item notification opens that item in the app; one no longer on the board opens on GitHub', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    h.c.onDesktopEvent({ kind: 'open', key: key(SEEDED), url: `https://github.com/${REPO}/issues/${SEEDED}` });
    const f1 = h.c.getState().focus;
    expect(f1).toMatchObject({ key: key(SEEDED) });
    expect(h.opened).toEqual([]);
    // the same item clicked again is a new request
    h.c.onDesktopEvent({ kind: 'open', key: key(SEEDED), url: `https://github.com/${REPO}/issues/${SEEDED}` });
    expect(h.c.getState().focus!.seq).toBeGreaterThan(f1!.seq);
    // not on the board (e.g. its source was removed): the browser, through the back end's GitHub-only rule
    h.c.onDesktopEvent({ kind: 'open', key: 'someone/else#1', url: 'https://github.com/someone/else/issues/1' });
    await waitUntil(() => !(!h.opened.length), '不再满足：!h.opened.length');
    expect(h.opened).toEqual(['https://github.com/someone/else/issues/1']);
    expect(h.c.getState().focus!.key).toBe(key(SEEDED));
  });

  it('launch at login: read from the system, set through it, hidden where the platform cannot', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    await settle();
    expect(h.c.getState().launchAtLogin).toBe(false);
    await h.c.setLaunchAtLogin(true);
    expect(h.loginItem.sets).toEqual([true]);
    expect(h.c.getState().launchAtLogin).toBe(true);
    const off = await signedIn({ loginItem: null });
    await off.c.start();
    await off.c.desktopSettled();
    await settle();
    expect(off.c.getState().launchAtLogin).toBeNull();
    await off.c.setLaunchAtLogin(true);
    expect(off.loginItem.sets).toEqual([]);
  });

  it('a notification call that itself fails is shown like a refusal', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    (h.c as any).deps.desktop.notify = async () => {
      throw new Error('shell went away');
    };
    await h.c.start();
    await h.c.desktopSettled();
    setLabel(OPEN_NEW, true, h.clock);
    await tick(h);
    await settle();
    expect(h.c.getState().notifyProblem).toBe('shell went away');
    expect(h.badge()).toBe(1);
  });
});

describe('calls to the shell that wait while things change (PR #173 review round 1)', () => {
  /** The first notification is held by "the system" until `release`; later ones answer at once. */
  function holdFirst(h: Harness) {
    const calls: Alert[] = [];
    let release: (d: { ok: boolean; error?: string }) => void = () => {};
    (h.c as any).deps.desktop.notify = (a: Alert) => {
      calls.push(a);
      if (calls.length === 1) return new Promise((r) => (release = r));
      return Promise.resolve({ ok: false, error: 'old account refusal' });
    };
    return { calls, release: (d: { ok: boolean; error?: string }) => release(d) };
  }

  it('signed out while a notification waits for the system: nothing more of that account goes out, its answer is ignored, the badge clears at once', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    const held = holdFirst(h);
    setLabel(OPEN_NEW, true, h.clock);
    setLabel(OPEN_NEW2, true, h.clock);
    h.clock.t += 60_000;
    await h.c.syncNow();
    await settle();
    // "did happen": the round produced two notifications, the first is with the system
    expect(held.calls).toHaveLength(1);
    await h.c.logout();
    await h.c.desktopSettled();
    // the cleared badge does not wait for the system's answer
    expect(h.badge()).toBe(0);
    held.release({ ok: false, error: 'old account refusal' });
    await settle();
    await h.c.desktopSettled();
    expect(held.calls).toHaveLength(1);
    expect(h.c.getState().notifyProblem).toBeNull();
    expect(h.c.getState().phase).toBe('login');
  });

  it('a source removed while a notification waits: the queued notification for its item is not sent', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    const held = holdFirst(h);
    setLabel(OPEN_NEW, true, h.clock);
    setLabel(OPEN_NEW2, true, h.clock);
    h.clock.t += 60_000;
    await h.c.syncNow();
    await settle();
    expect(held.calls).toHaveLength(1);
    h.c.removeSource(PROJECT_KEY);
    held.release({ ok: true });
    await settle();
    await h.c.desktopSettled();
    // only the one already with the system; the other one's source is gone
    expect(held.calls).toHaveLength(1);
    expect(h.badge()).toBe(0);
  });

  it('the label renamed while a notification waits: the queued one, no longer pending, is not sent', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    const held = holdFirst(h);
    setLabel(OPEN_NEW, true, h.clock);
    setLabel(OPEN_NEW2, true, h.clock);
    h.clock.t += 60_000;
    await h.c.syncNow();
    await settle();
    expect(held.calls).toHaveLength(1);
    h.c.setHandBack({ human: 'some-other-label' });
    held.release({ ok: true });
    await settle();
    await h.c.desktopSettled();
    expect(held.calls).toHaveLength(1);
    expect(h.badge()).toBe(0);
  });
});

describe('one rule for every queued notification, across context changes (PR #173 review round 2)', () => {
  /** Hold the first notification with "the system"; the rest answer at once. */
  function holdFirst(h: Harness) {
    const calls: Alert[] = [];
    let release: () => void = () => {};
    (h.c as any).deps.desktop.notify = (a: Alert) => {
      calls.push(a);
      if (calls.length === 1) return new Promise((r) => (release = () => r({ ok: true })));
      return Promise.resolve({ ok: true });
    };
    return { calls, release: () => release() };
  }
  const keysOf = (calls: Alert[]) => calls.filter((a) => a.kind === 'item').map((a) => (a as { key: string }).key);
  async function release(h: Harness, held: { release: () => void }) {
    held.release();
    await settle();
    await h.c.desktopSettled();
  }

  it('a source removed and added back while an item notification is queued: the old one is not sent, the new addition sends nothing', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    const held = holdFirst(h);
    setLabel(OPEN_NEW, true, h.clock);
    setLabel(OPEN_NEW2, true, h.clock);
    h.clock.t += 60_000;
    await h.c.syncNow();
    await settle();
    expect(held.calls).toHaveLength(1);
    h.c.removeSource(PROJECT_KEY);
    h.c.addSource(PROJECT_URL);
    await h.c.syncNow();
    await release(h, held);
    // the held one was already with the system; the second old one never goes out; the re-added source is only a baseline
    expect(held.calls).toHaveLength(1);
    // "did happen": the re-added source was read again, both items pending through it
    expect(h.c.getState().pendingCount).toBe(P + 2);
    // both were unread before and nobody has looked since: still unread (only switching to the window reads them)
    expect(h.badge()).toBe(2);
  });

  it('one of two sources carrying an item is removed while its notification is queued: still sent (one item, one notification across sources); an item only that source carried is not', async () => {
    const h = await signedIn({ sources: [PROJECT_URL, REPO] });
    await h.c.start();
    await h.c.desktopSettled();
    const held = holdFirst(h);
    setLabel(OPEN_NEW, true, h.clock); // both sources
    setLabel(CLOSED_ISSUE, true, h.clock); // the board only, reopened
    setOpen(CLOSED_ISSUE, true, h.clock);
    h.clock.t += 60_000;
    await h.c.syncNow();
    await settle();
    expect(held.calls).toHaveLength(1);
    const first = keysOf(held.calls)[0];
    h.c.removeSource(PROJECT_KEY);
    await release(h, held);
    // whichever went first is already out; of the queued one: the repository still carries OPEN_NEW, nothing carries CLOSED_ISSUE
    const expected = first === key(OPEN_NEW) ? [key(OPEN_NEW)] : [key(CLOSED_ISSUE), key(OPEN_NEW)];
    expect(keysOf(held.calls)).toEqual(expected);
  });

  it('the label renamed and renamed back while a notification is queued: a settings change is silent, the queued one is not sent', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    const held = holdFirst(h);
    setLabel(OPEN_NEW, true, h.clock);
    setLabel(OPEN_NEW2, true, h.clock);
    h.clock.t += 60_000;
    await h.c.syncNow();
    await settle();
    expect(held.calls).toHaveLength(1);
    h.c.setHandBack({ human: 'some-other-label' });
    h.c.setHandBack({ human: LABEL });
    await release(h, held);
    expect(held.calls).toHaveLength(1);
    expect(h.badge()).toBe(2);
  });

  it('nothing changes while one waits: every queued notification goes out (the rule does not drop valid ones)', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.desktopSettled();
    const held = holdFirst(h);
    setLabel(OPEN_NEW, true, h.clock);
    setLabel(OPEN_NEW2, true, h.clock);
    h.clock.t += 60_000;
    await h.c.syncNow();
    await release(h, held);
    expect(keysOf(held.calls).sort()).toEqual([key(OPEN_NEW), key(OPEN_NEW2)].sort());
  });
});

// GitHub#328: the detail of an item just notified is read ahead, so a click on the notification
// shows it at once. Same layers as above: real sync rounds against the fake GitHub, the detail
// requests counted in the fake's own log.
describe('details read ahead of the click (GitHub#328)', () => {
  const detailReads = () => fake.log.filter((e) => e.operation === 'CavilItemDetail');
  const readNumbers = () => detailReads().map((e) => e.variables?.number as number);
  /** issues on the board without the label (the test opens the closed ones first): enough of them for "more than one round reads ahead" */
  const MANY = rawProject
    .filter((x: any) => x.content.__typename === 'Issue' && !projPending(x) && x.content.repository.nameWithOwner === REPO && x.content.number !== SEEDED)
    .map((x: any) => x.content.number as number)
    .filter((n, i, a) => a.indexOf(n) === i)
    .slice(0, PREFETCH_PER_ROUND + 2);
  const until = (cond: () => boolean, what: string) => waitUntil(cond, what);
  /** A round one minute later; its notifications are out and every read ahead has ended. */
  async function round(h: Harness) {
    h.clock.t += 60_000;
    await h.c.syncNow();
    await h.c.prefetchSettled();
  }

  it('a newly pending item: its detail is in the cache without anyone opening it; what a first read finds is not read ahead', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.prefetchSettled();
    // the first read is history: no detail request, though the round did read the board (the seeded item is pending)
    expect(h.c.getState().pendingCount).toBeGreaterThan(0);
    expect(labelledOnBoard(h, SEEDED)).toBe(true);
    expect(detailReads()).toEqual([]);
    expect(h.c.cachedDetail(key(SEEDED))).toBeNull();

    setLabel(OPEN_NEW, true, h.clock);
    await round(h);
    expect(h.items()).toEqual([key(OPEN_NEW)]);
    expect(readNumbers()).toEqual([OPEN_NEW]);
    expect(detailReads()[0].status).toBe(200);
    const kept = h.c.cachedDetail(key(OPEN_NEW));
    expect(kept?.number).toBe(OPEN_NEW);
    expect(kept?.fetchedAt).toBe(h.clock.t);
    // a round with nothing new reads nothing ahead
    await round(h);
    expect(readNumbers()).toEqual([OPEN_NEW]);
  });

  it(`more new items than ${PREFETCH_PER_ROUND} in one round: only the first ${PREFETCH_PER_ROUND} notified are read, one request at a time`, async () => {
    expect(MANY).toHaveLength(PREFETCH_PER_ROUND + 2);
    for (const n of MANY) setOpen(n, true, { t: FIXTURE_NOW - 3_600_000 });
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.prefetchSettled();
    for (const n of MANY) setLabel(n, true, h.clock);
    let most = 0;
    h.clock.t += 60_000;
    await h.c.syncNow();
    await h.c.desktopSettled();
    // watch the log while the queue drains: requests sent minus requests answered
    const watch = setInterval(() => (most = Math.max(most, detailReads().filter((e) => e.status === 0).length)), 1);
    await h.c.prefetchSettled();
    clearInterval(watch);
    expect(h.items()).toHaveLength(MANY.length);
    expect(readNumbers()).toHaveLength(PREFETCH_PER_ROUND);
    expect(readNumbers().map(key)).toEqual(h.items().slice(0, PREFETCH_PER_ROUND));
    expect(most).toBeLessThanOrEqual(1);
  });

  it('one request at a time: while the first answer is held, no second detail request is sent', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.prefetchSettled();
    setLabel(OPEN_NEW, true, h.clock);
    setLabel(OPEN_NEW2, true, h.clock);
    const release = fake.holdWhen((e) => e.operation === 'CavilItemDetail');
    h.clock.t += 60_000;
    await h.c.syncNow();
    await until(() => detailReads().length === 1, 'the first read ahead');
    await settle();
    await settle();
    expect(detailReads()).toHaveLength(1);
    release();
    await h.c.prefetchSettled();
    expect(readNumbers().sort()).toEqual([OPEN_NEW, OPEN_NEW2].sort());
  });

  it('the reads start only after the notifications and the badge were handed to the shell', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.prefetchSettled();
    const d = (h.c as any).deps.desktop as Desktop;
    const order: string[] = [];
    let releaseNote: () => void = () => {};
    d.notify = async (a) => {
      order.push(`notify, ${detailReads().length} detail reads so far`);
      h.alerts.push(a);
      await new Promise<void>((r) => (releaseNote = r));
      return { ok: true };
    };
    const badge = d.setBadge;
    d.setBadge = async (n) => {
      order.push(`badge ${n}, ${detailReads().length} detail reads so far`);
      await badge(n);
    };
    setLabel(OPEN_NEW, true, h.clock);
    h.clock.t += 60_000;
    await h.c.syncNow();
    await settle();
    // the system has not answered the notification yet: nothing is read ahead meanwhile
    expect(order).toEqual(['notify, 0 detail reads so far']);
    expect(detailReads()).toEqual([]);
    releaseNote();
    await h.c.prefetchSettled();
    expect(order).toEqual(['notify, 0 detail reads so far', 'badge 1, 0 detail reads so far']);
    expect(readNumbers()).toEqual([OPEN_NEW]);
  });

  it('a later round while an earlier read is on its way: its items still wait for their own notification and badge (PR #331 review round 1)', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.prefetchSettled();
    const releaseDetail = fake.holdWhen((e) => e.operation === 'CavilItemDetail' && e.variables?.number === OPEN_NEW);
    let releaseNote: () => void = () => {};
    try {
      // round one: its read ahead is on its way, held by GitHub
      setLabel(OPEN_NEW, true, h.clock);
      h.clock.t += 60_000;
      await h.c.syncNow();
      await h.c.desktopSettled();
      await until(() => detailReads().length === 1, 'the first read ahead');
      expect(readNumbers()).toEqual([OPEN_NEW]);
      // round two: its notification is with the system, unanswered; its badge waits behind it
      const d = (h.c as any).deps.desktop as Desktop;
      d.notify = async (a) => {
        h.alerts.push(a);
        await new Promise<void>((r) => (releaseNote = r));
        return { ok: true };
      };
      setLabel(OPEN_NEW2, true, h.clock);
      h.clock.t += 60_000;
      await h.c.syncNow();
      await settle();
      expect(h.items()).toEqual([key(OPEN_NEW), key(OPEN_NEW2)]);
      const badgesBefore = h.badges.length;
      // round one's read ends: round two's is not sent, its badge is still not out
      releaseDetail();
      await until(() => detailReads()[0].status === 200, 'the first answer');
      for (let i = 0; i < 10; i++) await settle();
      expect(h.c.cachedDetail(key(OPEN_NEW))?.number).toBe(OPEN_NEW);
      expect(readNumbers()).toEqual([OPEN_NEW]);
      expect(h.badges).toHaveLength(badgesBefore);
      // the system answers: the badge goes out, and only then round two's read — which did happen
      const setBadge = d.setBadge;
      const readsAtBadge: number[] = [];
      d.setBadge = async (n) => {
        readsAtBadge.push(detailReads().length);
        await setBadge(n);
      };
      releaseNote();
      await h.c.prefetchSettled();
      expect(readsAtBadge).toEqual([1]);
      expect(h.badges).toHaveLength(badgesBefore + 1);
      expect(readNumbers()).toEqual([OPEN_NEW, OPEN_NEW2]);
      expect(h.c.cachedDetail(key(OPEN_NEW2))?.number).toBe(OPEN_NEW2);
    } finally {
      releaseDetail();
      releaseNote();
      await h.c.prefetchSettled();
    }
  });

  it('signed out while a queued read waits for a notification the system never answers: the next account still reads ahead', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.prefetchSettled();
    const d = (h.c as any).deps.desktop as Desktop;
    const notify = d.notify;
    d.notify = () => new Promise(() => {});
    setLabel(OPEN_NEW, true, h.clock);
    h.clock.t += 60_000;
    await h.c.syncNow();
    await settle();
    expect(detailReads()).toEqual([]);
    await h.c.logout();
    d.notify = notify;
    fake.state.nextGrant = { token: FAKE_TOKEN };
    h.c.setClientId(fake.state.oauthClientId);
    const login = h.c.startLogin();
    await waitUntil(() => !(h.c.getState().login.status !== 'waiting'), '不再满足：h.c.getState().login.status !== "waiting"');
    fake.resolveGrant('approved');
    await login;
    await h.c.prefetchSettled();
    // the first read of the new sign-in is history: still nothing read ahead
    expect(detailReads()).toEqual([]);
    setLabel(OPEN_NEW2, true, h.clock);
    await round(h);
    expect(h.c.getState().phase).toBe('ready');
    expect(readNumbers()).toEqual([OPEN_NEW2]);
    expect(h.c.cachedDetail(key(OPEN_NEW2))?.number).toBe(OPEN_NEW2);
  });

  it('a read ahead that fails shows nothing and breaks nothing; opening the item reads as before', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.prefetchSettled();
    fake.state.w.failDetail.add(key(OPEN_NEW));
    setLabel(OPEN_NEW, true, h.clock);
    setLabel(OPEN_NEW2, true, h.clock);
    await round(h);
    // "did happen": the request went out and failed; the one after it was still read
    expect(detailReads().some((e) => e.variables?.number === OPEN_NEW && e.status === 502)).toBe(true);
    expect(h.c.cachedDetail(key(OPEN_NEW))).toBeNull();
    expect(h.c.cachedDetail(key(OPEN_NEW2))?.number).toBe(OPEN_NEW2);
    expect(h.items().sort()).toEqual([key(OPEN_NEW), key(OPEN_NEW2)].sort());
    const st = h.c.getState();
    expect(st.sync.problem).toBeNull();
    expect(st.notifyProblem).toBeNull();
    expect(st.sync.offline).toBe(false);
    // the next round is an ordinary one, and nothing is tried again
    const before = detailReads().length;
    await round(h);
    expect(detailReads()).toHaveLength(before);
    expect(h.c.getState().sync.problem).toBeNull();
    fake.state.w.failDetail.clear();
    const r = await h.c.loadDetail(key(OPEN_NEW));
    expect(r.ok).toBe(true);
    expect(h.c.cachedDetail(key(OPEN_NEW))?.number).toBe(OPEN_NEW);
  });

  it('offline when the read ahead goes out: no detail, no message; the notification was sent', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.prefetchSettled();
    const d = (h.c as any).deps.desktop as Desktop;
    const notify = d.notify;
    // the connection goes right after the round, before the read ahead
    d.notify = async (a) => {
      fake.state.offline = true;
      return notify(a);
    };
    setLabel(OPEN_NEW, true, h.clock);
    const problem = h.c.getState().sync.problem;
    await round(h);
    expect(h.items()).toEqual([key(OPEN_NEW)]);
    expect(h.c.cachedDetail(key(OPEN_NEW))).toBeNull();
    expect(h.c.getState().sync.problem).toBe(problem);
    expect(h.c.getState().notifyProblem).toBeNull();
    fake.state.offline = false;
    expect((await h.c.loadDetail(key(OPEN_NEW))).ok).toBe(true);
  });

  it('signed out while a read ahead is on its way: its answer is not kept, the queued one is never sent', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.prefetchSettled();
    setLabel(OPEN_NEW, true, h.clock);
    setLabel(OPEN_NEW2, true, h.clock);
    const release = fake.holdWhen((e) => e.operation === 'CavilItemDetail');
    h.clock.t += 60_000;
    await h.c.syncNow();
    await until(() => detailReads().length === 1, 'the first read ahead');
    const first = readNumbers()[0];
    await h.c.logout();
    release();
    await until(() => detailReads()[0].status === 200, 'the held answer');
    await h.c.prefetchSettled();
    await settle();
    expect(detailReads()).toHaveLength(1);
    expect(h.c.cachedDetail(key(first))).toBeNull();
    expect(h.c.cachedDetail(key(OPEN_NEW))).toBeNull();
    expect(h.c.cachedDetail(key(OPEN_NEW2))).toBeNull();
    expect(h.c.getState().phase).toBe('login');
  });

  it('the item opened and read while its read ahead is on its way: the later read stays in the cache', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    await h.c.start();
    await h.c.prefetchSettled();
    setLabel(OPEN_NEW, true, h.clock);
    let first: unknown = null;
    const release = fake.holdWhen((e) => e.operation === 'CavilItemDetail' && (first ??= e) === e);
    h.clock.t += 60_000;
    await h.c.syncNow();
    await until(() => detailReads().length === 1, 'the read ahead');
    const queuedAt = h.clock.t;
    h.clock.t += 5_000;
    const mine = await h.c.loadDetail(key(OPEN_NEW));
    expect(mine.ok).toBe(true);
    expect(h.c.cachedDetail(key(OPEN_NEW))?.fetchedAt).toBe(queuedAt + 5_000);
    // the read ahead answers last, with a later clock: by start order it is still the older read
    h.clock.t += 5_000;
    release();
    await h.c.prefetchSettled();
    expect(detailReads()).toHaveLength(2);
    expect(detailReads().every((e) => e.status === 200)).toBe(true);
    expect(h.c.cachedDetail(key(OPEN_NEW))?.fetchedAt).toBe(queuedAt + 5_000);
  });

  for (const change of ['label', 'source'] as const) {
    it(`no longer pending when its turn comes (${change === 'label' ? 'label renamed' : 'source removed'} meanwhile): not read`, async () => {
      const from = 0;
      const h = await signedIn({ sources: [PROJECT_URL] });
      await h.c.start();
      await h.c.prefetchSettled();
      setLabel(OPEN_NEW, true, h.clock);
      setLabel(OPEN_NEW2, true, h.clock);
      const release = fake.holdWhen((e) => e.operation === 'CavilItemDetail');
      h.clock.t += 60_000;
      await h.c.syncNow();
      // "did happen": two were queued, the first is on its way
      await until(() => detailReads().length === from + 1, 'the first read ahead');
      expect(h.items()).toHaveLength(2);
      if (change === 'label') h.c.setHandBack({ human: 'some-other-label' });
      else h.c.removeSource(PROJECT_KEY);
      release();
      await h.c.prefetchSettled();
      await settle();
      expect(detailReads()).toHaveLength(from + 1);
    });
  }

  it('without a shell nothing is notified, so nothing is read ahead', async () => {
    const h = await signedIn({ sources: [PROJECT_URL] });
    (h.c as any).deps.desktop = undefined;
    await h.c.start();
    setLabel(OPEN_NEW, true, h.clock);
    await round(h);
    expect(labelledOnBoard(h, OPEN_NEW)).toBe(true);
    expect(detailReads()).toEqual([]);
  });
});

// GitHub#778: on a phone the app icon's number is 收件箱's 待我处理, and coming back to the foreground reads GitHub at
// once. The same controller, real back end and fake GitHub as above; only the shell's list of what the device can do
// differs (the iOS answer, crates/core/src/capabilities.rs `for_os("ios")`). A desktop keeps the unread badge.
// 收件箱 holds what concerns the signed-in account (the 「只看我的」 conditions apply whatever its switch: written by
// it or assigned to it), so the number expected here is counted from the board by that rule, independently of the
// client's own code; the items these tests label get the account as assignee on the fake, as on GitHub.
const PHONE: Capabilities = { localDaemon: false, launchAtLogin: false, selfUpdate: false, backgroundRefresh: true, remoteDaemon: false, inboxBadge: true, zoomKeys: false };
const MAC: Capabilities = { localDaemon: true, launchAtLogin: true, selfUpdate: true, backgroundRefresh: false, remoteDaemon: true, inboxBadge: false, zoomKeys: false };

describe('a phone: the icon counts what waits, a return to the foreground reads at once (GitHub#778)', () => {
  /** the shell's answers have landed (the badge follows a change one moment later) */
  const landed = async (h: Harness) => {
    await settle();
    await h.c.desktopSettled();
  };
  /** the API requests the fake has answered so far */
  const apiReads = () => fake.log.filter((l) => l.path.startsWith('/api/')).length;
  const same = (a: string | null, b: string | null) => a !== null && b !== null && a.toLowerCase() === b.toLowerCase();
  /** labelled items on the board written by or assigned to the signed-in account */
  const waiting = (h: Harness) => {
    const me = h.c.getState().viewer;
    return h.c.getBoardData().items.filter((i) => i.labels.some((l) => l.name === LABEL) && (same(i.author, me) || i.assignees.some((a) => same(a, me)))).length;
  };
  /** assign the item to `login` on GitHub (the fake): the Project item and the repository's issue */
  function assign(number: number, login: string, clock: { t: number }) {
    const when = new Date(clock.t).toISOString();
    for (const pg of fake.state.projects.get('org/gigleai/11')!)
      for (const n of pg.items.nodes)
        if (n.content?.number === number && n.content.repository?.nameWithOwner === REPO) {
          n.content.assignees = { nodes: [{ login }] };
          n.content.updatedAt = when;
        }
    for (const i of fake.state.repos.get('gigleai/cavil-loop')!)
      if (i.number === number) {
        i.assignees = [{ login }];
        i.assignee = { login };
        i.updated_at = when;
      }
  }
  /** a start on the phone, signed in as the fake's account, with OPEN_NEW assigned to it but not labelled yet */
  async function phone(): Promise<Harness> {
    assign(OPEN_NEW, fake.state.viewer, { t: FIXTURE_NOW - 3_600_000 });
    const h = await signedIn({ sources: [PROJECT_URL, REPO], capabilities: PHONE });
    await h.c.start();
    await landed(h);
    return h;
  }

  it('the icon shows 收件箱\'s 待我处理 from the first read on, keeps it when the app is looked at, follows labels put on and taken off, and goes to 0 on sign-out', async () => {
    const h = await phone();
    expect(h.c.getState().capabilities).toEqual(PHONE);
    const n = waiting(h);
    // "did happen": the recording has items that wait on the account, and fewer than all the pending ones
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(h.c.getState().pendingCount);
    expect(h.badge()).toBe(n);
    // looked at (the app in front): the to-dos are still there, so is the number
    h.c.onDesktopEvent({ kind: 'active' });
    await landed(h);
    expect(h.badge()).toBe(n);
    // a label put on an item assigned to the account, then a read: one more
    setLabel(OPEN_NEW, true, h.clock);
    h.clock.t += 60_000;
    await h.c.syncNow();
    await landed(h);
    expect(labelledOnBoard(h, OPEN_NEW)).toBe(true);
    expect(waiting(h)).toBe(n + 1);
    expect(h.badge()).toBe(n + 1);
    // a label put on an item that is somebody else's: the number does not move (it is pending, not waiting on me)
    setLabel(OPEN_NEW2, true, h.clock);
    h.clock.t += 60_000;
    await h.c.syncNow();
    await landed(h);
    expect(labelledOnBoard(h, OPEN_NEW2)).toBe(true);
    expect(h.badge()).toBe(n + 1);
    // handled (the label taken off), then a read: one fewer
    setLabel(OPEN_NEW, false, h.clock);
    h.clock.t += 60_000;
    await h.c.syncNow();
    await landed(h);
    expect(labelledOnBoard(h, OPEN_NEW)).toBe(false);
    expect(h.badge()).toBe(n);
    // signed out: nothing waits on anybody here any more
    await h.c.logout();
    await landed(h);
    expect(h.badge()).toBe(0);
  });

  it('a start on a profile that already read shows the number again without waiting for a change', async () => {
    const first = await phone();
    const n = waiting(first);
    expect(first.badge()).toBe(n);
    first.c.stopTimer();
    const again = await signedIn({ capabilities: PHONE });
    await again.c.start();
    await landed(again);
    expect(again.c.getState().sources.length).toBe(2);
    expect(again.badge()).toBe(n);
  });

  it('back in the foreground: a round at once, without a beat — the item labelled meanwhile is on the board and in the number', async () => {
    const h = await phone();
    const n = waiting(h);
    // to the background; meanwhile someone labels an item assigned to the account on GitHub
    h.c.onDesktopEvent({ kind: 'inactive' });
    setLabel(OPEN_NEW, true, h.clock);
    h.clock.t += 5_000;
    const before = apiReads();
    // back: no beat comes, the shell only says the app is in front again
    h.c.onDesktopEvent({ kind: 'active' });
    h.c.onDesktopEvent({ kind: 'resumed' });
    await waitUntil(() => labelledOnBoard(h, OPEN_NEW), 'the labelled item read after the return');
    await landed(h);
    expect(apiReads()).toBeGreaterThan(before);
    expect(h.badge()).toBe(n + 1);
  });

  it('a return before sign-in reads nothing', async () => {
    const h = await signedIn({ capabilities: PHONE });
    const before = apiReads();
    h.c.onDesktopEvent({ kind: 'resumed' });
    await landed(h);
    expect(apiReads()).toBe(before);
  });

  it('a desktop keeps the unread badge: the same first read leaves it at 0, and looking at the app clears it', async () => {
    const h = await signedIn({ sources: [PROJECT_URL, REPO], capabilities: MAC });
    await h.c.start();
    await landed(h);
    expect(h.c.getState().pendingCount).toBe(U);
    expect(h.badge()).toBe(0);
    setLabel(OPEN_NEW, true, h.clock);
    await tick(h);
    expect(h.badge()).toBe(1);
    h.c.onDesktopEvent({ kind: 'active' });
    await landed(h);
    expect(h.badge()).toBe(0);
  });
});

// GitHub#779: a phone's background reminder. The system wakes the app in the background for about 30 s; the window
// runs one ordinary round — the same reads, the same notifications and icon number as in front — and only then, once
// every call that round handed to the shell is answered, says the run is done. Same controller, real back end, fake
// GitHub as above; the shell is the test's (the wake-up itself is src-tauri/src/bg_refresh.rs, tested there).
describe('a phone woken in the background: one round, then done (GitHub#779)', () => {
  const landed = async (h: Harness) => {
    await settle();
    await h.c.desktopSettled();
  };
  const apiReads = () => fake.log.filter((l) => l.path.startsWith('/api/')).length;
  /** the system wakes the app: the run is open in the shell, the window is told */
  const wake = (h: Harness, run: number) => {
    h.bg.open = run;
    h.c.onDesktopEvent({ kind: 'backgroundRefresh', run });
  };
  const doneOf = async (h: Harness, run: number) => {
    await waitUntil(() => h.bg.done.some((d) => d.run === run), `run ${run} said done`);
    return h.bg.done.find((d) => d.run === run)!;
  };

  it('an item labelled while in the background is read, notified, and the run is done after the notification was handed over', async () => {
    const h = await signedIn({ sources: [PROJECT_URL, REPO], capabilities: PHONE });
    await h.c.start();
    await landed(h);
    // the shell was told the setting (on by default) once it said the device has the reminder
    expect(h.bg.settings).toEqual([true]);
    h.c.onDesktopEvent({ kind: 'inactive' });
    setLabel(OPEN_NEW, true, h.clock);
    h.clock.t += 60_000;
    const before = apiReads();
    wake(h, 7);
    const d = await doneOf(h, 7);
    expect(apiReads()).toBeGreaterThan(before);
    expect(h.items()).toEqual([key(OPEN_NEW)]);
    // the notification went out before the run was said done (the system may freeze the app right after)
    expect(d).toEqual({ run: 7, finished: true, alerts: 1 });
    expect(labelledOnBoard(h, OPEN_NEW)).toBe(true);
    // the icon followed in the same run
    await landed(h);
    expect(h.badges.length).toBeGreaterThan(0);
  });

  it('nothing new: the run reads, sends nothing and is done as finished', async () => {
    const h = await signedIn({ sources: [PROJECT_URL, REPO], capabilities: PHONE });
    await h.c.start();
    await landed(h);
    const before = apiReads();
    wake(h, 1);
    expect(await doneOf(h, 1)).toEqual({ run: 1, finished: true, alerts: 0 });
    expect(apiReads()).toBeGreaterThan(before);
    expect(h.items()).toEqual([]);
  });

  it('GitHub cannot be reached: done as not finished, nothing notified; the label is notified by the next run that reads', async () => {
    const h = await signedIn({ sources: [PROJECT_URL, REPO], capabilities: PHONE });
    await h.c.start();
    await landed(h);
    setLabel(OPEN_NEW, true, h.clock);
    h.clock.t += 60_000;
    fake.state.offline = true;
    wake(h, 1);
    expect(await doneOf(h, 1)).toEqual({ run: 1, finished: false, alerts: 0 });
    // "not finished" was not taken for "nothing new"
    fake.state.offline = false;
    h.clock.t += 60_000;
    wake(h, 2);
    expect(await doneOf(h, 2)).toEqual({ run: 2, finished: true, alerts: 1 });
    expect(h.items()).toEqual([key(OPEN_NEW)]);
  });

  it('a wake-up during the start waits for it: the system may have launched the app for this run', async () => {
    const h = await signedIn({ sources: [PROJECT_URL, REPO], capabilities: PHONE });
    wake(h, 3);
    await settle();
    expect(h.bg.done).toEqual([]);
    await h.c.start();
    expect((await doneOf(h, 3)).finished).toBe(true);
    expect(h.c.getState().phase).toBe('ready');
  });

  it('the system ends the run while a read hangs: nothing of that round is shown, the next run shows it', async () => {
    const h = await signedIn({ sources: [PROJECT_URL, REPO], capabilities: PHONE });
    await h.c.start();
    await landed(h);
    h.c.onDesktopEvent({ kind: 'inactive' });
    setLabel(OPEN_NEW, true, h.clock);
    h.clock.t += 60_000;
    // every read hangs until let go
    const before = fake.log.length;
    const release = fake.hold('/api/');
    wake(h, 1);
    await waitUntil(() => h.c.getState().sync.syncing, 'the round started');
    // time is up: the system ends the run (the shell no longer has it open)
    h.bg.open = null;
    release();
    const d = await doneOf(h, 1);
    // "did happen": the round did read GitHub and decided the notification — the shell refused it
    expect(fake.log.length).toBeGreaterThan(before);
    expect(h.bg.refused.map((a) => (a as Extract<Alert, { kind: 'item' }>).key)).toEqual([key(OPEN_NEW)]);
    expect(d).toEqual({ run: 1, finished: false, alerts: 0 });
    expect(h.items()).toEqual([]);
    // the next wake-up: shown now, once
    h.clock.t += 60_000;
    wake(h, 2);
    expect(await doneOf(h, 2)).toEqual({ run: 2, finished: true, alerts: 1 });
    expect(h.items()).toEqual([key(OPEN_NEW)]);
    // and not again after that
    h.clock.t += 60_000;
    wake(h, 3);
    expect(await doneOf(h, 3)).toEqual({ run: 3, finished: true, alerts: 1 });
  });

  it('what a cut-short run could not show goes out with the next round in front too', async () => {
    const h = await signedIn({ sources: [PROJECT_URL, REPO], capabilities: PHONE });
    await h.c.start();
    await landed(h);
    setLabel(OPEN_NEW, true, h.clock);
    h.clock.t += 60_000;
    const release = fake.hold('/api/');
    wake(h, 1);
    await waitUntil(() => h.c.getState().sync.syncing, 'the round started');
    h.bg.open = null;
    release();
    await doneOf(h, 1);
    expect(h.items()).toEqual([]);
    // the person opens the app: an ordinary round shows it
    h.clock.t += 60_000;
    await h.c.syncNow();
    await landed(h);
    expect(h.items()).toEqual([key(OPEN_NEW)]);
  });

  it('a held item whose label came off meanwhile is not shown later', async () => {
    const h = await signedIn({ sources: [PROJECT_URL, REPO], capabilities: PHONE });
    await h.c.start();
    await landed(h);
    setLabel(OPEN_NEW, true, h.clock);
    h.clock.t += 60_000;
    const release = fake.hold('/api/');
    wake(h, 1);
    await waitUntil(() => h.c.getState().sync.syncing, 'the round started');
    h.bg.open = null;
    release();
    await doneOf(h, 1);
    expect(h.bg.refused.length).toBe(1);
    setLabel(OPEN_NEW, false, h.clock);
    h.clock.t += 60_000;
    wake(h, 2);
    expect(await doneOf(h, 2)).toEqual({ run: 2, finished: true, alerts: 0 });
    expect(h.items()).toEqual([]);
  });

  it('a newer wake-up while the older one still reads: the newer shows the item once, the older ends unfinished (review round 2)', async () => {
    const h = await signedIn({ sources: [PROJECT_URL, REPO], capabilities: PHONE });
    await h.c.start();
    await landed(h);
    setLabel(OPEN_NEW, true, h.clock);
    h.clock.t += 60_000;
    const release = fake.hold('/api/');
    wake(h, 1);
    await waitUntil(() => h.c.getState().sync.syncing, 'the first round reading');
    // the system ended the older run and opened a newer one
    wake(h, 2);
    await settle();
    release();
    const second = await doneOf(h, 2);
    const first = await doneOf(h, 1);
    expect(first).toMatchObject({ run: 1, finished: false });
    expect(second).toEqual({ run: 2, finished: true, alerts: 1 });
    expect(h.items()).toEqual([key(OPEN_NEW)]);
    // nothing was handed over under the older run
    expect(h.bg.refused).toEqual([]);
    // and not again later
    h.clock.t += 60_000;
    wake(h, 3);
    expect(await doneOf(h, 3)).toEqual({ run: 3, finished: true, alerts: 1 });
  });

  it('a newer wake-up that begins as the older run\'s notification is refused: the newer shows it once', async () => {
    const h = await signedIn({ sources: [PROJECT_URL, REPO], capabilities: PHONE });
    await h.c.start();
    await landed(h);
    setLabel(OPEN_NEW, true, h.clock);
    h.clock.t += 60_000;
    const release = fake.hold('/api/');
    wake(h, 1);
    await waitUntil(() => h.c.getState().sync.syncing, 'the round reading');
    // the system ends run 1 while it reads; the moment the shell refuses its notification, run 2 begins
    h.bg.open = null;
    h.bg.onRefuse = () => wake(h, 2);
    release();
    expect(await doneOf(h, 1)).toMatchObject({ run: 1, finished: false, alerts: 0 });
    expect(h.bg.refused.length).toBe(1);
    expect(await doneOf(h, 2)).toEqual({ run: 2, finished: true, alerts: 1 });
    expect(h.items()).toEqual([key(OPEN_NEW)]);
  });

  it('「后台提醒」 off: the shell is told, a wake-up reads nothing and is done as not finished; the setting is kept', async () => {
    const h = await signedIn({ sources: [PROJECT_URL, REPO], capabilities: PHONE });
    await h.c.start();
    await landed(h);
    h.c.setBackgroundRefresh(false);
    await landed(h);
    expect(h.bg.settings).toEqual([true, false]);
    const before = apiReads();
    wake(h, 4);
    expect(await doneOf(h, 4)).toEqual({ run: 4, finished: false, alerts: 0 });
    expect(apiReads()).toBe(before);
    // kept on this device: the next start says off from the beginning
    const again = await signedIn({ capabilities: PHONE });
    await again.c.start();
    await landed(again);
    expect(again.c.getState().backgroundRefresh).toBe(false);
    expect(again.bg.settings).toEqual([false]);
  });

  it('not signed in: done at once, nothing read', async () => {
    const h = await signedIn({ capabilities: PHONE });
    await h.c.start();
    await h.c.logout();
    await landed(h);
    const before = apiReads();
    wake(h, 5);
    expect(await doneOf(h, 5)).toEqual({ run: 5, finished: false, alerts: 0 });
    expect(apiReads()).toBe(before);
  });

  it('a device without the reminder (a desktop) is never told the setting', async () => {
    const h = await signedIn({ sources: [REPO], capabilities: MAC });
    await h.c.start();
    await landed(h);
    h.c.setBackgroundRefresh(false);
    await landed(h);
    expect(h.bg.settings).toEqual([]);
  });
});
