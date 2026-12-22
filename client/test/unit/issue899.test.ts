// GitHub#899: the repository a new issue starts on, the repository icon, and carrying a new issue on to
// GitHub's own page. First the pure rules, then the controller against the fake GitHub over real HTTP
// with the real back end and a real SQLite file — "submitting the page" is an issue put straight into the
// fake's store with the body the opened address carried, so it is never mistaken for a write of the client.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { Controller } from '../../src/app/controller';
import { createController } from '../support/controller';
import { Cache } from '../support/cache';
import { FileStore } from '../support/credentials';
import { HarnessBackend } from '../support/harness';
import { startFakeGitHub, FakeGitHub } from '../fake-github/server';
import { handleGraphql, type Store } from '../fake-github/writes';
import { FAKE_TOKEN, FIXTURE_NOW, tempDir, trustedList } from './helpers';
import { waitUntil } from '../support/wait';
import { defaultRepo } from '../../src/data/groupPreset';
import { REPO_ICON_COLORS, repoColor, repoLetters } from '../../src/shared/repoIcon';
import { WEB_DRAFT_MAX, WEB_DRAFT_MS, WEB_URL_MAX, issueOfToken, markerOf, newIssueOnWeb, normalizeRepoName, normalizeWebDrafts, projectParam, webDraftOver, type WebDraft } from '../../src/shared/webIssue';
import { createActions } from '../../src/shared/noticeTone';
import type { Item } from '../../src/shared/types';
import type { WebIssueRequest } from '../../src/shared/actions';

const T1 = '1'.repeat(32);
const T2 = '2'.repeat(32);

describe('the repository a new issue starts on', () => {
  const repos = ['a/one', 'b/Two', 'c/three'];
  const item = (repo: string, n: number) => ({ key: `${repo}#${n}`, repo, number: n }) as Item;
  it('group of a repository > its section > the last one > most items > the first', () => {
    const items = [item('c/three', 1)];
    expect(defaultRepo({ by: 'repo', repo: 'a/one' }, items, repos, { section: 'c/three', last: 'b/two' })).toBe('a/one');
    expect(defaultRepo({ by: 'none' }, items, repos, { section: 'A/One', last: 'b/two' })).toBe('a/one');
    expect(defaultRepo({ by: 'none' }, items, repos, { last: 'B/TWO' })).toBe('b/Two');
    expect(defaultRepo({ by: 'none' }, items, repos)).toBe('c/three');
    expect(defaultRepo({ by: 'none' }, [], repos)).toBe('a/one');
  });
  it('a last one no longer offered is passed over', () => {
    expect(defaultRepo({ by: 'none' }, [item('c/three', 1)], repos, { last: 'gone/repo' })).toBe('c/three');
    expect(defaultRepo({ by: 'none' }, [], [], { last: 'b/two' })).toBe('');
  });
  it('what was saved is read back only as owner/name', () => {
    expect(normalizeRepoName('o/r')).toBe('o/r');
    for (const bad of [null, 1, '', 'x', 'a/b/c', 'a b/c', {}]) expect(normalizeRepoName(bad)).toBeNull();
  });
});

describe('the repository icon', () => {
  it('letters', () => {
    expect(repoLetters('GigleAI/cavil-loop')).toBe('CL');
    expect(repoLetters('GigleAI/GigleTutor-Web')).toBe('GT');
    expect(repoLetters('o/web')).toBe('WE');
    expect(repoLetters('o/.github')).toBe('GI');
    expect(repoLetters('o/a_b.c')).toBe('AB');
    expect(repoLetters('o/x')).toBe('X');
  });
  it('one colour per repository whatever the case, white letters readable on every colour', () => {
    expect(repoColor('GigleAI/Cavil-Loop')).toBe(repoColor('gigleai/cavil-loop'));
    expect(new Set(['a/a', 'a/b', 'a/c', 'a/d'].map(repoColor)).size).toBe(4);
    for (const c of REPO_ICON_COLORS) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
      expect(1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05), c).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("the address of GitHub's new-issue page", () => {
  const base = { repo: 'o/r', title: '标题 & x', body: '正文\n第二行', labels: ['bug', 'a b'], milestone: 'v1, 二期', projects: ['Org/3', 'me/4'] };
  const params = (u: string) => new URL(u).searchParams;
  it('everything typed and picked, the hidden line last', () => {
    const r = newIssueOnWeb('https://github.com', base, T1)!;
    expect(r.long).toBe(false);
    expect(r.url.startsWith('https://github.com/o/r/issues/new?')).toBe(true);
    const q = params(r.url);
    expect([...q.keys()]).toEqual(['title', 'body', 'labels', 'milestone', 'projects']);
    expect(q.get('title')).toBe('标题 & x');
    expect(q.get('body')).toBe(`正文\n第二行\n\n${markerOf(T1)}`);
    expect(q.get('labels')).toBe('bug,a b');
    expect(q.get('milestone')).toBe('v1, 二期');
    expect(q.get('projects')).toBe('Org/3,me/4');
  });
  it('nothing picked: only the hidden line', () => {
    const r = newIssueOnWeb('https://github.com', { repo: 'o/r', title: '', body: '', labels: [], milestone: null, projects: [] }, T1)!;
    expect([...params(r.url).entries()]).toEqual([['body', markerOf(T1)]]);
  });
  it('the body goes along up to the very limit; one byte more and only the hidden line does', () => {
    const at = (n: number) => newIssueOnWeb('https://github.com', { ...base, body: 'x'.repeat(n) }, T1)!;
    const room = WEB_URL_MAX - at(1).url.length + 1;
    expect(at(room).url.length).toBe(WEB_URL_MAX);
    expect(at(room).long).toBe(false);
    const over = at(room + 1);
    expect(over.long).toBe(true);
    expect(params(over.url).get('body')).toBe(markerOf(T1));
    expect(params(over.url).get('milestone')).toBe('v1, 二期');
    expect(newIssueOnWeb('https://github.com', { ...base, title: 'x'.repeat(WEB_URL_MAX) }, T1)).toBeNull();
  });
  it('a Project by its page', () => {
    expect(projectParam('https://github.com/orgs/GigleAI/projects/11')).toBe('GigleAI/11');
    expect(projectParam('https://github.com/users/me/projects/2/views/1')).toBe('me/2');
    expect(projectParam('https://github.com/o/r')).toBeNull();
  });
});

describe('the records of opened pages', () => {
  const d: WebDraft = { token: T1, repo: 'o/r', openedAt: 1000, account: 'me', boards: [{ projectKey: 'p', iterationId: 'i', status: null }] };
  it('read back whole or dropped', () => {
    expect(normalizeWebDrafts([d, { ...d, token: T2, found: { number: 3, nodeId: 'N', title: 't' }, boards: [{ projectKey: 'p', iterationId: null, status: 's', added: true }] }])).toHaveLength(2);
    for (const bad of [null, 'x', { ...d, token: 'x' }, { ...d, repo: 'x' }, { ...d, openedAt: '1' }, { ...d, account: null }, { ...d, boards: [{ projectKey: 'p' }] }, { ...d, boards: null }, { ...d, found: { number: 1 } }, { ...d, found: null }])
      expect(normalizeWebDrafts([bad, { ...d, token: T2 }]).map((x) => x.token), JSON.stringify(bad)).toEqual([T2]);
    expect(normalizeWebDrafts('x')).toEqual([]);
  });
  it('waited for 24 hours, a clock set back included', () => {
    expect(webDraftOver(d, 1000 + WEB_DRAFT_MS - 1)).toBe(false);
    expect(webDraftOver(d, 1000 + WEB_DRAFT_MS)).toBe(true);
    expect(webDraftOver(d, 1000 - WEB_DRAFT_MS - 1)).toBe(true);
  });
  it('the issue is the one holding the token — the earliest of several, never a PR, never by title', () => {
    const i = (number: number, body: string | null, extra = {}) => ({ number, node_id: `N${number}`, title: 'same', body, created_at: '2026-01-01T00:00:00Z', ...extra });
    expect(issueOfToken([i(1, 'same'), i(2, null), i(3, markerOf(T2))], T1)).toBeNull();
    expect(issueOfToken([i(9, `a ${markerOf(T1)}`), i(7, `edited\n${markerOf(T1)}\nmore`), i(5, markerOf(T1), { pull_request: {} })], T1)?.number).toBe(7);
  });
});

// ---- the controller ----------------------------------------------------------------

const PROJECT_URL = 'https://github.com/orgs/GigleAI/projects/11';
const PROJECT_KEY = 'project:org/gigleai/11';
const PROJECT_NODE = 'PVT_fixture_435fd6e043de';
const REPO = 'GigleAI/cavil-loop';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 30_000 });

let fake: FakeGitHub;
let dir: string;
let caches: Cache[] = [];
let controllers: Controller[] = [];
let backends: HarnessBackend[] = [];
const clock = { t: FIXTURE_NOW };
let openFails = false;

async function open(first = true): Promise<Controller> {
  const cache = new Cache(join(dir, 'cache.sqlite'));
  caches.push(cache);
  if (first) cache.setSetting('trustedCredentials', trustedList(FAKE_TOKEN));
  const credentials = new FileStore(join(dir, 'cred'));
  if (first) await credentials.set(FAKE_TOKEN);
  const endpoints = { api: fake.api, web: fake.web };
  const harness = new HarnessBackend({ db: join(dir, 'cache.sqlite'), endpoints, credentials, now: () => clock.t, sleep: async () => {} });
  backends.push(harness);
  const call = harness.call.bind(harness);
  harness.call = (async (m: string, a?: Record<string, unknown>) => {
    if (m !== 'openExternal') return call(m, a);
    if (openFails) throw new Error('no browser');
    opened.push(String(a?.url));
    return null;
  }) as typeof harness.call;
  const c = await createController({ backend: harness, endpoints, now: () => clock.t, defaultClientId: '', followUpSyncMs: 60_000 });
  controllers.push(c);
  if (first) {
    c.addSource(PROJECT_URL);
    c.addSource(REPO);
  }
  await c.start();
  await c.syncNow();
  expect(c.getState().phase).toBe('ready');
  return c;
}
async function restart(): Promise<Controller> {
  for (const c of controllers) c.stopTimer();
  await Promise.all(backends.map((b) => b.close()));
  for (const c of caches) c.close();
  [controllers, backends, caches] = [[], [], []];
  return open(false);
}
let opened: string[] = [];

const store = (): Store => ({ projects: fake.state.projects, repos: fake.state.repos, w: fake.state.w });
const field = (name: string) => fake.state.projects.get('org/gigleai/11')![0].fields.nodes.find((f: any) => f.name === name) as any;
const boardNode = (n: number) =>
  fake.state.projects
    .get('org/gigleai/11')!
    .flatMap((p) => p.items.nodes)
    .find((x: any) => x.content?.repository?.nameWithOwner?.toLowerCase() === 'gigleai/cavil-loop' && x.content.number === n) as any;
const iterationOn = (n: number): string | null => boardNode(n)?.fieldValues.nodes.find((v: any) => v.field?.id === field('Iteration').id)?.iterationId ?? null;
const statusOn = (n: number): string | null => boardNode(n)?.fieldValues.nodes.find((v: any) => v.field?.id === field('Status').id)?.name ?? null;
const iterations = (): { id: string }[] => field('Iteration').configuration.iterations;
const looks = () => fake.log.filter((e) => e.method === 'GET' && e.path.includes('sort=created') && e.path.includes('per_page=100')).length;
const writes = (op: string) => fake.writes().filter((w) => w.operation === op).length;
const created = () => fake.writes().filter((w) => w.method === 'POST' && /\/issues$/.test(w.path)).length;

/** A person submitted a page on GitHub: a new issue there, outside the client. `join`: GitHub's page put it on the board. */
function submit(body: string, opts: { title?: string; join?: boolean; iteration?: string } = {}): number {
  const list = fake.state.repos.get('gigleai/cavil-loop')!;
  const number = Math.max(...list.map((r: any) => r.number), 900) + 1;
  const at = new Date(clock.t).toISOString();
  list.push({ number, node_id: `I_web_${number}`, title: opts.title ?? '带图', body, state: 'open', html_url: `https://github.com/${REPO}/issues/${number}`, updated_at: at, created_at: at, user: { login: 'user-3' }, labels: [], assignees: [], milestone: null } as any);
  if (opts.join) expect((handleGraphql(store(), 'CavilAddProjectItem', { projectId: PROJECT_NODE, contentId: `I_web_${number}` }) as any).errors).toBeUndefined();
  if (opts.iteration) expect((handleGraphql(store(), 'CavilSetIteration', { projectId: PROJECT_NODE, itemId: boardNode(number).id, fieldId: field('Iteration').id, iterationId: opts.iteration }) as any).errors).toBeUndefined();
  return number;
}
/** Somebody else sets a value on the board: straight into the fake's store, never counted as a write of the client. */
const person = (op: string, v: Record<string, unknown>) => expect((handleGraphql(store(), op, { projectId: PROJECT_NODE, ...v }) as any).errors).toBeUndefined();
const setStatus = (n: number, name: string) => person('CavilSetStatus', { itemId: boardNode(n).id, fieldId: field('Status').id, optionId: field('Status').options.find((o: any) => o.name === name).id });
const put = (n: number, iterationId: string) => {
  person('CavilAddProjectItem', { contentId: `I_web_${n}` });
  person('CavilSetIteration', { itemId: boardNode(n).id, fieldId: field('Iteration').id, iterationId });
};
const bodyOf = (url: string) => new URL(url).searchParams.get('body')!;
const request = (over: Partial<WebIssueRequest> = {}): WebIssueRequest => ({ repo: REPO, title: '带图', body: '看图', labels: ['bug'], milestone: null, projects: [{ projectKey: PROJECT_KEY, iterationId: iterations()[0].id, status: null }], ...over });
/** the window comes to the front, and that look is over (a second round shows nothing more is on its way) */
async function look(c: Controller) {
  const before = looks();
  c.onDesktopEvent({ kind: 'active' });
  await waitUntil(() => looks() > before && !(c as any).webDraftsBusy, 'looked');
  await (c as any).cache.flushed();
}
const saved = () => new Cache(join(dir, 'cache.sqlite'));
const pending = (): WebDraft[] => {
  const s = saved();
  try {
    return normalizeWebDrafts(s.getSetting('webIssueDrafts', []));
  } finally {
    s.close();
  }
};

beforeEach(async () => {
  fake = await startFakeGitHub();
  dir = tempDir();
  clock.t = FIXTURE_NOW;
  opened = [];
  openFails = false;
});
afterEach(async () => {
  for (const c of controllers) c.stopTimer();
  await Promise.all(backends.map((b) => b.close()));
  for (const c of caches) c.close();
  [controllers, backends, caches] = [[], [], []];
  await fake.close();
});

describe('the last repository', () => {
  it('kept once GitHub made the issue — not by a refused or an unanswered one — and across a restart', async () => {
    const c = await open();
    expect(c.getState().lastIssueRepo).toBeNull();
    const make = async (repo: string, title: string) => {
      expect((await c.startCreate({ kind: 'createIssue', repo, title, body: '', labels: [], projects: [] })).ok).toBe(true);
    };
    await make('nobody/none', 'refused');
    await waitUntil(() => c.getState().creates.some((j) => j.status === 'failed' || j.status === 'unknown'), 'refused');
    expect(c.getState().lastIssueRepo).toBeNull();
    await make(REPO, 'made');
    await waitUntil(() => c.getState().focus !== null, 'created');
    expect(c.getState().lastIssueRepo).toBe(REPO);
    expect((await restart()).getState().lastIssueRepo).toBe(REPO);
  });
});

describe("carried on to GitHub's page", () => {
  it('opens the page and creates nothing; once submitted, joins the board and sets the iteration, once', async () => {
    const c = await open();
    expect(await c.issueOnWeb(request())).toEqual({ ok: true, long: false });
    expect(opened).toHaveLength(1);
    const q = new URL(opened[0]).searchParams;
    expect(q.get('projects')).toBe('GigleAI/11');
    expect(q.get('labels')).toBe('bug');
    expect(created()).toBe(0);
    await look(c); // not submitted yet
    expect(pending()).toHaveLength(1);
    const twin = submit('看图', { join: true }); // same title, no hidden line
    const n = submit(bodyOf(opened[0]));
    await look(c);
    expect(iterationOn(n)).toBe(iterations()[0].id);
    expect(iterationOn(twin)).toBeNull();
    expect([writes('CavilAddProjectItem'), writes('CavilSetIteration'), created()]).toEqual([1, 1, 0]);
    expect(pending()).toEqual([]);
    expect(c.getState().creates).toEqual([]);
    expect(c.getState().lastIssueRepo).toBe(REPO);
    // settled: nothing is looked for any more, and what a person clears stays cleared
    const after = looks();
    c.onDesktopEvent({ kind: 'active' });
    await c.syncNow();
    expect(looks()).toBe(after);
    expect(writes('CavilSetIteration')).toBe(1);
  });

  it('GitHub put it on the board already: only the empty fields are set; an iteration picked there stays', async () => {
    const c = await open();
    const [mine, other] = iterations();
    await c.issueOnWeb(request({ projects: [{ projectKey: PROJECT_KEY, iterationId: mine.id, status: 'In progress' }] }));
    const n = submit(bodyOf(opened[0]), { join: true, iteration: other.id });
    await look(c);
    expect(iterationOn(n)).toBe(other.id);
    expect(statusOn(n)).toBe('In progress');
    expect([writes('CavilAddProjectItem'), writes('CavilSetIteration'), writes('CavilSetStatus')]).toEqual([0, 0, 1]);
    expect(pending()).toEqual([]);
  });

  it('the list cannot be read: not "nothing submitted" — filled in by the next look, after a restart too', async () => {
    let c = await open();
    await c.issueOnWeb(request());
    const n = submit(bodyOf(opened[0]));
    fake.state.failRepoPage.set('gigleai/cavil-loop', 1);
    await look(c);
    expect(iterationOn(n)).toBeNull();
    expect(pending()).toHaveLength(1);
    fake.state.failRepoPage.clear();
    c = await restart();
    await waitUntil(() => iterationOn(n) !== null, 'filled after the restart');
    expect(iterationOn(n)).toBe(iterations()[0].id);
    expect(writes('CavilSetIteration')).toBe(1);
  });

  it('where it is on the board cannot be read: nothing is written blind; the next look goes on from there', async () => {
    const c = await open();
    await c.issueOnWeb(request());
    const n = submit(bodyOf(opened[0]), { join: true });
    fake.state.w.failCreatedBoards = 1;
    await look(c);
    expect(pending()[0].found?.number).toBe(n);
    expect([writes('CavilAddProjectItem'), writes('CavilSetIteration')]).toEqual([0, 0]);
    // the hidden line taken out of the body meanwhile: the issue is known by now
    fake.state.repos.get('gigleai/cavil-loop')!.find((r: any) => r.number === n)!.body = 'edited';
    c.onDesktopEvent({ kind: 'active' });
    await waitUntil(() => pending().length === 0, 'settled');
    expect(iterationOn(n)).toBe(iterations()[0].id);
  });

  it('GitHub refuses the board: the "created, but" notice with its retry — and the retry finishes it', async () => {
    const c = await open();
    await c.issueOnWeb(request());
    const n = submit(bodyOf(opened[0]));
    fake.state.w.readOnlyProjects.add('org/gigleai/11');
    await look(c);
    const job = c.getState().creates[0];
    expect(job).toMatchObject({ status: 'partial', number: n, boards: [{ projectKey: PROJECT_KEY, state: 'missing', iterationId: iterations()[0].id }] });
    expect(pending()).toEqual([]);
    expect(boardNode(n)).toBeUndefined();
    fake.state.w.readOnlyProjects.clear();
    expect((await c.retryCreateProjects(job.id)).ok).toBe(true);
    expect(iterationOn(n)).toBe(iterations()[0].id);
    expect(c.getState().creates).toEqual([]);
  });

  it('a board no longer among the sources is left alone', async () => {
    const c = await open();
    await c.issueOnWeb(request());
    c.removeSource(PROJECT_KEY);
    const n = submit(bodyOf(opened[0]), { join: true });
    await look(c);
    expect(iterationOn(n)).toBeNull();
    expect(pending()).toEqual([]);
    expect(c.getState().lastIssueRepo).toBe(REPO); // it was found
  });

  // code review round 1: what a person does while the first write is on its way decides about the second
  const both = () => request({ projects: [{ projectKey: PROJECT_KEY, iterationId: iterations()[0].id, status: 'In progress' }] });
  async function duringIteration(act: (c: Controller, n: number) => void): Promise<{ c: Controller; n: number }> {
    const c = await open();
    await c.issueOnWeb(both());
    const n = submit(bodyOf(opened[0]), { join: true });
    const release = fake.holdWhen((e) => e.operation === 'CavilSetIteration');
    c.onDesktopEvent({ kind: 'active' });
    await waitUntil(() => writes('CavilSetIteration') === 1, 'the first write went out');
    act(c, n);
    release();
    await waitUntil(() => !(c as any).webDraftsBusy, 'over');
    await (c as any).cache.flushed();
    expect(iterationOn(n)).toBe(iterations()[0].id); // the first one did land
    return { c, n };
  }

  it('nothing changes during the first write: the second goes out too', async () => {
    const { n } = await duringIteration(() => {});
    expect(statusOn(n)).toBe('In progress');
    expect(writes('CavilSetStatus')).toBe(1);
    expect(pending()).toEqual([]);
  });

  it('a status picked during the first write stays', async () => {
    const { n } = await duringIteration((_c, n) => setStatus(n, 'Done'));
    expect(statusOn(n)).toBe('Done');
    expect(writes('CavilSetStatus')).toBe(0);
    expect(pending()).toEqual([]);
  });

  it('the source removed during the first write: no second write', async () => {
    const { c, n } = await duringIteration((c) => c.removeSource(PROJECT_KEY));
    expect([statusOn(n), writes('CavilSetStatus'), pending().length, c.getState().creates.length]).toEqual([null, 0, 0, 0]);
  });
  it('the source removed and added again during the first write: another addition, no second write', async () => {
    const { n } = await duringIteration((c) => {
      c.removeSource(PROJECT_KEY);
      c.addSource(PROJECT_URL);
    });
    expect([statusOn(n), writes('CavilSetStatus'), pending().length]).toEqual([null, 0, 0]);
  });

  it('the board cannot be read before the second write: it is not sent; the next look goes on, and a value picked meanwhile stays', async () => {
    const { c, n } = await duringIteration(() => void (fake.state.w.failCreatedBoards = 1));
    expect([statusOn(n), writes('CavilSetStatus'), pending().length]).toEqual([null, 0, 1]);
    setStatus(n, 'Done');
    c.onDesktopEvent({ kind: 'active' });
    await waitUntil(() => pending().length === 0, 'settled');
    expect([statusOn(n), writes('CavilSetStatus'), pending().length]).toEqual(['Done', 0, 0]);
  });

  async function refused(): Promise<{ c: Controller; n: number; id: number }> {
    const c = await open();
    await c.issueOnWeb(both());
    const n = submit(bodyOf(opened[0]));
    fake.state.w.readOnlyProjects.add('org/gigleai/11');
    await look(c);
    fake.state.w.readOnlyProjects.clear();
    const job = c.getState().creates[0];
    expect(job.boards).toMatchObject([{ state: 'missing', status: 'In progress' }]);
    return { c, n, id: job.id };
  }

  it('the retry keeps an iteration picked after the refused join, and sets only what is empty', async () => {
    const { c, n, id } = await refused();
    const joins = writes('CavilAddProjectItem');
    put(n, iterations()[1].id);
    expect((await c.retryCreateProjects(id)).ok).toBe(true);
    expect([iterationOn(n), statusOn(n)]).toEqual([iterations()[1].id, 'In progress']);
    expect([writes('CavilAddProjectItem') - joins, writes('CavilSetIteration'), writes('CavilSetStatus')]).toEqual([0, 0, 1]);
    expect(c.getState().creates).toEqual([]);
  });

  it('the retry cannot read the board: nothing is written, and the next retry goes on', async () => {
    const { c, n, id } = await refused();
    put(n, iterations()[1].id);
    const before = fake.writes().length;
    fake.state.w.failCreatedBoards = 1;
    expect((await c.retryCreateProjects(id)).ok).toBe(false);
    expect(fake.writes().length).toBe(before);
    expect((await c.retryCreateProjects(id)).ok).toBe(true);
    expect([iterationOn(n), statusOn(n)]).toEqual([iterations()[1].id, 'In progress']);
    expect(c.getState().creates).toEqual([]);
  });

  it('the retry joins the board and then cannot read it: said as joined, the retry stays and finishes it', async () => {
    const { c, n, id } = await refused();
    const release = fake.holdWhen((e) => e.operation === 'CavilAddProjectItem');
    const joins = writes('CavilAddProjectItem');
    const p = c.retryCreateProjects(id);
    await waitUntil(() => writes('CavilAddProjectItem') > joins, 'the join went out');
    fake.state.w.failCreatedBoards = 1;
    release();
    await p;
    const job = c.getState().creates[0];
    expect(job.boards).toMatchObject([{ state: 'fieldsFailed', open: true, retryFailed: true }]);
    expect(createActions(job).retry).toBe('projects');
    expect([iterationOn(n), statusOn(n)]).toEqual([null, null]);
    expect((await c.retryCreateProjects(id)).ok).toBe(true);
    expect([iterationOn(n), statusOn(n)]).toEqual([iterations()[0].id, 'In progress']);
    expect(writes('CavilAddProjectItem') - joins).toBe(1);
    expect(c.getState().creates).toEqual([]);
  });

  // code review round 2: several boards, one after the other — a board still waiting its turn belongs to its source as
  // it was when the whole thing was asked for. Every way a new issue's boards are written × what happens to the
  // second board's source while the first board's write is on its way.
  const B = 'project:org/gigleai/12';
  const B_URL = 'https://github.com/orgs/GigleAI/projects/12';
  const B_NODE = 'PVT_fixture_second';
  const writesOn = (node: string) => fake.writes().filter((w) => (w.variables as any)?.projectId === node).map((w) => w.operation);
  async function openTwo(): Promise<Controller> {
    const pages = JSON.parse(JSON.stringify(fake.state.projects.get('org/gigleai/11')));
    for (const p of pages) Object.assign(p, { id: B_NODE, title: 'second board', url: B_URL });
    fake.state.projects.set('org/gigleai/12', pages);
    const c = await open();
    c.addSource(B_URL);
    await c.syncNow();
    return c;
  }
  const plan = () => [PROJECT_KEY, B].map((projectKey) => ({ projectKey, iterationId: iterations()[0].id, status: 'In progress' }));
  const create = async (c: Controller) => {
    expect((await c.startCreate({ kind: 'createIssue', repo: REPO, title: 'two boards', body: '', labels: [], projects: [PROJECT_KEY, B], plan: { milestone: null, projects: plan() } })).ok).toBe(true);
  };
  const deny = (on: boolean) => {
    for (const k of ['org/gigleai/11', 'org/gigleai/12']) fake.state.w.readOnlyProjects[on ? 'add' : 'delete'](k);
  };
  /** Starts one of the three ways; the answer resolves when it is over. */
  const ways: Record<string, (c: Controller) => Promise<() => Promise<unknown>>> = {
    'the create itself': async (c) => async () => {
      await create(c);
      return () => waitUntil(() => c.getState().focus !== null, 'created');
    },
    'the retry in the notice': async (c) => {
      deny(true);
      await create(c);
      await waitUntil(() => c.getState().creates[0]?.status === 'partial', 'both refused');
      expect(c.getState().creates[0].boards?.map((b) => b.state)).toEqual(['missing', 'missing']);
      deny(false);
      return async () => {
        const p = c.retryCreateProjects(c.getState().creates[0].id);
        return () => p;
      };
    },
    'a page submitted on GitHub': async (c) => {
      await c.issueOnWeb(request({ projects: plan() }));
      submit(bodyOf(opened[0]));
      return async () => {
        c.onDesktopEvent({ kind: 'active' });
        return () => waitUntil(() => !(c as any).webDraftsBusy, 'over');
      };
    },
  };
  const all = ['CavilAddProjectItem', 'CavilSetIteration', 'CavilSetStatus'];
  for (const [way, prepare] of Object.entries(ways))
    for (const what of ['left alone', 'removed', 'removed and added again'] as const)
      it(`two boards, ${way}: the waiting board's source ${what}`, async () => {
        const c = await openTwo();
        const start = await prepare(c);
        const [a0, b0] = [writesOn(PROJECT_NODE).length, writesOn(B_NODE).length];
        const release = fake.holdWhen((e) => e.operation === 'CavilSetIteration' && (e.variables as any)?.projectId === PROJECT_NODE);
        const over = (await start()) as () => Promise<unknown>;
        await waitUntil(() => writesOn(PROJECT_NODE).includes('CavilSetIteration'), 'the first board is being written');
        if (what !== 'left alone') c.removeSource(B);
        if (what === 'removed and added again') {
          c.addSource(B_URL);
          await waitUntil(() => c.getState().sync.sources.some((s) => s.sourceKey === B && s.ok), 'read again');
        }
        release();
        await over();
        await (c as any).cache.flushed();
        // the first board got everything, the second only when nothing happened to its source
        expect(writesOn(PROJECT_NODE).slice(a0)).toEqual(all);
        expect(writesOn(B_NODE).slice(b0)).toEqual(what === 'left alone' ? all : []);
        expect(c.getState().creates).toEqual([]);
        expect(pending()).toEqual([]);
      });

  it('a notice about a board goes with its source: added again, there is no old plan left to retry', async () => {
    const c = await openTwo();
    await ways['the retry in the notice'](c);
    const id = c.getState().creates[0].id;
    c.removeSource(B);
    expect(c.getState().creates[0].boards?.map((b) => b.projectKey)).toEqual([PROJECT_KEY]);
    expect(c.getState().creates[0].message).not.toContain('second board');
    c.addSource(B_URL);
    await c.syncNow();
    const [a0, b0] = [writesOn(PROJECT_NODE).length, writesOn(B_NODE).length];
    expect((await c.retryCreateProjects(id)).ok).toBe(true);
    expect([writesOn(PROJECT_NODE).slice(a0), writesOn(B_NODE).slice(b0)]).toEqual([all, []]);
    expect(c.getState().creates).toEqual([]);
  });

  it('the source removed while its board is being refused: no notice brings the old plan back', async () => {
    const c = await openTwo();
    await c.issueOnWeb(request({ projects: plan() }));
    submit(bodyOf(opened[0]));
    fake.state.w.readOnlyProjects.add('org/gigleai/12');
    const release = fake.holdWhen((e) => e.operation === 'CavilAddProjectItem' && (e.variables as any)?.projectId === B_NODE);
    c.onDesktopEvent({ kind: 'active' });
    await waitUntil(() => writesOn(B_NODE).length === 1, 'the refused join went out');
    c.removeSource(B);
    c.addSource(B_URL);
    await waitUntil(() => c.getState().sync.sources.some((x) => x.sourceKey === B && x.ok), 'read again');
    release();
    await waitUntil(() => !(c as any).webDraftsBusy, 'over');
    expect(writesOn(PROJECT_NODE)).toEqual(all);
    expect(c.getState().creates).toEqual([]);
  });

  it('removed and added again before the page is submitted, the client restarted: only the other board is filled in', async () => {
    let c = await openTwo();
    await c.issueOnWeb(request({ projects: plan() }));
    c.removeSource(B);
    c.addSource(B_URL);
    await c.syncNow();
    submit(bodyOf(opened[0]));
    await (c as any).cache.flushed();
    c = await restart();
    await waitUntil(() => pending().length === 0, 'settled');
    expect([writesOn(PROJECT_NODE), writesOn(B_NODE)]).toEqual([all, []]);
  });

  it('24 hours without a submit: no longer looked for', async () => {
    const c = await open();
    await c.issueOnWeb(request());
    clock.t += WEB_DRAFT_MS - 60_000;
    await look(c); // still looked for
    clock.t += 60_000;
    const n = submit(bodyOf(opened[0]));
    const before = looks();
    c.onDesktopEvent({ kind: 'active' });
    await waitUntil(() => pending().length === 0, 'given up');
    expect(looks()).toBe(before);
    expect(iterationOn(n)).toBeNull();
  });

  it('the browser did not open: said, and nothing is waited for', async () => {
    const c = await open();
    openFails = true;
    expect(await c.issueOnWeb(request())).toEqual({ ok: false, error: 'no browser' });
    await waitUntil(() => pending().length === 0, 'the record is gone');
    openFails = false;
    expect((await c.issueOnWeb(request())).ok).toBe(true);
    expect(pending()).toHaveLength(1);
  });

  it('a board this account may not change is not in the address; signing out forgets the pages', async () => {
    fake.state.w.readOnlyProjects.add('org/gigleai/11');
    const c = await open();
    await c.issueOnWeb(request());
    expect(new URL(opened[0]).searchParams.has('projects')).toBe(false);
    expect(pending()).toMatchObject([{ boards: [] }]);
    await c.logout();
    await waitUntil(() => pending().length === 0, 'forgotten');
  });

  it(`at most ${WEB_DRAFT_MAX} pages are waited for: the oldest goes`, async () => {
    const c = await open();
    for (let i = 0; i <= WEB_DRAFT_MAX; i++) await c.issueOnWeb(request({ title: `t${i}` }));
    await waitUntil(() => pending().length === WEB_DRAFT_MAX, 'stored');
    const tokens = pending().map((d) => markerOf(d.token));
    expect(tokens).not.toContain(bodyOf(opened[0]).split('\n').at(-1));
    expect(tokens).toContain(bodyOf(opened[WEB_DRAFT_MAX]).split('\n').at(-1));
  });
});
