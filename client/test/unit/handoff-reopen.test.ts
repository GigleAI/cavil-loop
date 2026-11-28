// GitHub#760: 「交给 agent」 / 「托管」 on a closed issue reopen it — after the hand-over's comment, before any
// label: the daemon only picks up open items, so a closed issue carrying the agent label is handed to nobody.
// The controller against the fake GitHub over real HTTP, with the real back end (Rust) as a child process and
// a real SQLite file; what is asserted is what GitHub received, in order. Every "nothing more went out" has a
// "this did go out" next to it (the comment / the reopen request reached GitHub).

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { Controller } from '../../src/app/controller';
import { createController } from '../support/controller';
import { Cache } from '../support/cache';
import { FileStore } from '../support/credentials';
import { HarnessBackend } from '../support/harness';
import { startFakeGitHub, FakeGitHub } from '../fake-github/server';
import { FAKE_TOKEN, FIXTURE_NOW, tempDir, trustedList } from './helpers';
import { opActions, opPhase, opRedoAction, opText, type OpRecord } from '../../src/shared/ops';
import type { Item } from '../../src/shared/types';

const PROJECT_URL = 'https://github.com/orgs/GigleAI/projects/11';
const REPO = 'GigleAI/cavil-loop';
const K = (n: number) => `gigleai/cavil-loop#${n}`;
const ISSUE = 138;
const KINDS = ['handBack', 'autopilot'] as const;
type Kind = (typeof KINDS)[number];
const LABELS: Record<Kind, string[]> = { handBack: ['add pending/agent', 'remove pending/human'], autopilot: ['add autopilot', 'add pending/agent', 'remove pending/human'] };
const NAME: Record<Kind, string> = { handBack: '交给 agent', autopilot: '托管' };

let fake: FakeGitHub;
let dir: string;
let caches: Cache[] = [];
let controllers: Controller[] = [];
let backends: HarnessBackend[] = [];

async function ready(opts: { intercept?: (cmd: string, args: any) => unknown } = {}) {
  const cache = new Cache(join(dir, 'cache.sqlite'));
  caches.push(cache);
  cache.setSetting('trustedCredentials', trustedList(FAKE_TOKEN));
  const credentials = new FileStore(join(dir, 'cred'));
  await credentials.set(FAKE_TOKEN);
  const endpoints = { api: fake.api, web: fake.web };
  const harness = new HarnessBackend({ db: join(dir, 'cache.sqlite'), endpoints, credentials, now: () => FIXTURE_NOW, sleep: async () => {} });
  backends.push(harness);
  const backend = opts.intercept ? { call: async (cmd: string, args?: any) => ((await opts.intercept!(cmd, args)) as any) ?? harness.call(cmd, args) } : harness;
  const c = await createController({ backend: backend as any, endpoints, now: () => FIXTURE_NOW, defaultClientId: '', observeMs: 60_000, observeFirstMs: 60_000, opStuckMs: 600_000, opCheckDelaysMs: [] });
  controllers.push(c);
  if (!c.getState().sources.length) {
    c.addSource(PROJECT_URL);
    c.addSource(REPO);
  }
  await c.start();
  await c.syncNow();
  expect(c.getState().phase).toBe('ready');
  return c;
}

const opOf = (c: Controller, id: string): OpRecord => {
  const r = c.getState().ops.find((x) => x.id === id);
  if (!r) throw new Error(`no op ${id}`);
  return r;
};
const itemOf = (c: Controller, n: number): Item => {
  const it = c.getBoardData().items.find((i) => i.key === K(n));
  if (!it) throw new Error(`#${n} not on the board`);
  return it;
};
const idle = async (c: Controller) => {
  for (const j of [...((c as any).opJobs as Map<string, Promise<void>>).values()]) await j;
  await c.settled();
};
/** every write on #n in the order GitHub got them */
const writesOn = (n = ISSUE) =>
  fake
    .writes()
    .filter((w) => w.path === `/api/repos/${REPO}/issues/${n}` || w.path.startsWith(`/api/repos/${REPO}/issues/${n}/`))
    .map((w) =>
      w.path.endsWith('/comments')
        ? `comment ${(w.body as any)?.body}`
        : w.method === 'PATCH'
          ? `state ${(w.body as any)?.state}`
          : w.method === 'POST'
            ? `add ${((w.body as any)?.labels ?? []).join(',')}`
            : `remove ${decodeURIComponent(w.path.split('/labels/')[1] ?? '')}`,
    );
const stateOnGitHub = (n = ISSUE): string => fake.state.repos.get('gigleai/cavil-loop')!.find((r: any) => r.number === n)?.state;
const labelsOnGitHub = (n = ISSUE): string[] => (fake.state.repos.get('gigleai/cavil-loop')!.find((r: any) => r.number === n)?.labels ?? []).map((l: any) => l.name);
const reply = (status: number, message: string) => ({ status, headers: [['content-type', 'application/json']], body: JSON.stringify({ message }) });
const isPatch = (args: any, n = ISSUE) => args?.method === 'PATCH' && new RegExp(`/issues/${n}$`).test(String(args?.url));

/** #n on GitHub (every copy): closed as completed or open, waiting for a person, without the autopilot label */
function setIssue(n: number, closed: boolean) {
  for (const p of fake.state.projects.get('org/gigleai/11')!)
    for (const node of p.items.nodes)
      if (node.content?.number === n) {
        Object.assign(node.content, closed ? { state: 'CLOSED', stateReason: 'COMPLETED' } : { state: 'OPEN', stateReason: null });
        node.content.labels.nodes = node.content.labels.nodes.filter((l: any) => l.name !== 'autopilot');
        if (!node.content.labels.nodes.some((l: any) => l.name === 'pending/human')) node.content.labels.nodes.push({ name: 'pending/human', color: 'ededed' });
      }
  for (const r of fake.state.repos.get('gigleai/cavil-loop')!)
    if (r.number === n) {
      Object.assign(r, closed ? { state: 'closed', state_reason: 'completed' } : { state: 'open', state_reason: null });
      r.labels = r.labels.filter((l: any) => l.name !== 'autopilot');
      if (!r.labels.some((l: any) => l.name === 'pending/human')) r.labels.push({ name: 'pending/human', color: 'ededed' });
    }
}

beforeEach(async () => {
  fake = await startFakeGitHub();
  dir = tempDir();
  setIssue(ISSUE, true);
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

describe('a closed issue handed over: comment, reopen, then the labels', () => {
  for (const kind of KINDS) {
    it(`${kind}: GitHub gets 「继续」, the reopen and the labels in that order; the issue is open with the agent label; the notice says it reopened`, async () => {
      const c = await ready();
      expect(itemOf(c, ISSUE).state).toBe('closed');
      const s = c.startOp({ kind, key: K(ISSUE), reopen: true });
      expect(s.ok).toBe(true);
      await idle(c);
      expect(writesOn()).toEqual(['comment 继续', 'state open', ...LABELS[kind]]);
      expect(stateOnGitHub()).toBe('open');
      expect(labelsOnGitHub()).toContain('pending/agent');
      expect(labelsOnGitHub()).not.toContain('pending/human');
      const r = opOf(c, s.id!);
      expect(r.steps.map((x) => [x.name, x.state])).toEqual([['comment', 'ok'], ['reopen', 'ok'], ...LABELS[kind].map((l) => [l.startsWith('add') ? 'addLabel' : 'removeLabel', 'ok'])]);
      // the re-read showing it open settles it (as a reopen does), and the board follows
      expect(r.targetSeen).toBe(true);
      expect(opPhase(r)).toBe('settled');
      expect(itemOf(c, ISSUE).state).toBe('open');
      expect(opText(r)).toBe(`已评论、重新打开并${NAME[kind]}：已发出评论、已重新打开、${LABELS[kind].map((l) => (l.startsWith('add') ? `已加上「${l.slice(4)}」` : `已摘掉「${l.slice(7)}」`)).join('、')}`);
    });

    it(`${kind}: text from the reply box goes first the same way`, async () => {
      const c = await ready();
      c.startOp({ kind, key: K(ISSUE), comment: '还差一点', reopen: true });
      await idle(c);
      expect(writesOn()).toEqual(['comment 还差一点', 'state open', ...LABELS[kind]]);
    });

    it(`${kind}: without the reopen (an open issue) nothing changes — no request to open`, async () => {
      setIssue(ISSUE, false);
      const c = await ready();
      c.startOp({ kind, key: K(ISSUE) });
      await idle(c);
      expect(writesOn()).toEqual(['comment 继续', ...LABELS[kind]]);
    });

    it(`${kind}: the reopen refused — the comment went out, no label request at all; 「补做剩下的步骤」 reopens and changes the labels`, async () => {
      let refuse = true;
      let patches = 0;
      const c = await ready({
        intercept: (cmd, args) => {
          if (cmd !== 'request' || !isPatch(args)) return undefined;
          patches++;
          return refuse ? reply(403, 'Resource not accessible by integration') : undefined;
        },
      });
      const s = c.startOp({ kind, key: K(ISSUE), reopen: true });
      await idle(c);
      // the reopen request did reach the GitHub side (answered 403); after it nothing
      expect(patches).toBe(1);
      expect(writesOn()).toEqual(['comment 继续']);
      expect(stateOnGitHub()).toBe('closed');
      const r = opOf(c, s.id!);
      expect(r.steps.map((x) => x.state)).toEqual(['ok', 'refused', ...LABELS[kind].map(() => 'unsent')]);
      expect(opText(r)).toContain('重新打开没有成功');
      expect(opActions(r).retry).toBe('finish');
      refuse = false;
      const f = await c.opFinish(s.id!);
      expect(f.ok).toBe(true);
      await idle(c);
      expect(patches).toBe(2);
      // the comment is never sent a second time
      expect(writesOn()).toEqual(['comment 继续', 'state open', ...LABELS[kind]]);
      expect(opOf(c, f.id!).steps.map((x) => [x.name, x.state])[0]).toEqual(['reopen', 'ok']);
    });

    it(`${kind}: reopened, the agent label refused, then closed again on the web — 「补做剩下的步骤」 reopens it again before the labels (PR #761 review round 1, problem 1)`, async () => {
      let refuse = true;
      let labelPosts = 0;
      const c = await ready({
        intercept: (cmd, args) => {
          if (cmd !== 'request' || args?.method !== 'POST' || !new RegExp(`/issues/${ISSUE}/labels$`).test(String(args?.url))) return undefined;
          labelPosts++;
          return refuse ? reply(403, 'Resource not accessible by integration') : undefined;
        },
      });
      const s = c.startOp({ kind, key: K(ISSUE), reopen: true });
      await idle(c);
      // the comment and the reopen went out; the first label request reached the GitHub side and was refused
      expect(writesOn()).toEqual(['comment 继续', 'state open']);
      expect(labelPosts).toBe(1);
      expect(stateOnGitHub()).toBe('open');
      expect(opActions(opOf(c, s.id!)).retry).toBe('finish');
      fake.actAs('someone', 'PATCH', `/repos/${REPO}/issues/${ISSUE}`, { state: 'closed' });
      expect(stateOnGitHub()).toBe('closed');
      refuse = false;
      const f = await c.opFinish(s.id!);
      expect(f.ok).toBe(true);
      await idle(c);
      // reopened again, then every label; the comment never a second time
      expect(writesOn()).toEqual(['comment 继续', 'state open', 'state open', ...LABELS[kind]]);
      expect(stateOnGitHub()).toBe('open');
      expect(labelsOnGitHub()).toContain('pending/agent');
      expect(labelsOnGitHub()).not.toContain('pending/human');
      expect(opOf(c, f.id!).steps.map((x) => [x.name, x.state])).toEqual([['reopen', 'ok'], ...LABELS[kind].map((l) => [l.startsWith('add') ? 'addLabel' : 'removeLabel', 'ok'])]);
    });

    it(`${kind}: reopened, the agent label refused, still open — 「补做剩下的步骤」 sends no reopen`, async () => {
      let refuse = true;
      const c = await ready({
        intercept: (cmd, args) => (cmd === 'request' && args?.method === 'POST' && new RegExp(`/issues/${ISSUE}/labels$`).test(String(args?.url)) && refuse ? reply(403, 'Resource not accessible by integration') : undefined),
      });
      const s = c.startOp({ kind, key: K(ISSUE), reopen: true });
      await idle(c);
      expect(writesOn()).toEqual(['comment 继续', 'state open']);
      refuse = false;
      const f = await c.opFinish(s.id!);
      expect(f.ok).toBe(true);
      await idle(c);
      expect(writesOn()).toEqual(['comment 继续', 'state open', ...LABELS[kind]]);
      expect(opOf(c, f.id!).steps.some((x) => x.name === 'reopen')).toBe(false);
    });

    it(`${kind}: the comment refused — nothing else went out; 「重试」 carries the reopen`, async () => {
      fake.state.w.failComment = true;
      const c = await ready();
      const s = c.startOp({ kind, key: K(ISSUE), reopen: true });
      await idle(c);
      fake.state.w.failComment = false;
      expect(writesOn()).toEqual(['comment 继续']);
      const r = opOf(c, s.id!);
      expect(r.steps.map((x) => x.state)).toEqual(['refused', 'unsent', ...LABELS[kind].map(() => 'unsent')]);
      expect(opRedoAction(r)).toEqual({ kind, key: K(ISSUE), comment: '继续', reopen: true });
      const again = c.opRedo(s.id!);
      expect(again.ok).toBe(true);
      await idle(c);
      expect(writesOn()).toEqual(['comment 继续', 'comment 继续', 'state open', ...LABELS[kind]]);
      expect(stateOnGitHub()).toBe('open');
    });
  }

  it('reopened on the web while the comment was on its way: no request to open, the labels still go out', async () => {
    const c = await ready({
      intercept: (cmd, args) => {
        if (cmd === 'request' && args?.method === 'POST' && /\/issues\/138\/comments$/.test(String(args?.url))) fake.actAs('someone', 'PATCH', `/repos/${REPO}/issues/${ISSUE}`, { state: 'open' });
        return undefined;
      },
    });
    const s = c.startOp({ kind: 'handBack', key: K(ISSUE), reopen: true });
    await idle(c);
    expect(writesOn()).toEqual(['comment 继续', ...LABELS.handBack]);
    const r = opOf(c, s.id!);
    expect(r.steps.map((x) => [x.name, x.state])).toEqual([['comment', 'ok'], ['reopen', 'ok'], ['addLabel', 'ok'], ['removeLabel', 'ok']]);
    expect(r.steps[1].reason).toBe('已经是打开状态');
    expect(opPhase(r)).toBe('settled');
  });

  it('the reopen answer never came: not sure, no label sent; once GitHub shows it open the labels go out by themselves', async () => {
    const c = await ready();
    const late = fake.lateWhen((e) => e.method === 'PATCH' && e.path === `/api/repos/${REPO}/issues/${ISSUE}`);
    const s = c.startOp({ kind: 'handBack', key: K(ISSUE), reopen: true });
    await idle(c);
    expect(late.caught()).toBe(1);
    let r = opOf(c, s.id!);
    expect(r.steps.map((x) => x.state)).toEqual(['ok', 'unknown', 'unsent', 'unsent']);
    expect(opText(r)).toContain('不确定有没有重新打开');
    // the reopen request reached GitHub (held there, not carried out yet); no label request after it
    expect(writesOn()).toEqual(['comment 继续', 'state open']);
    expect(stateOnGitHub()).toBe('closed');
    // a second hand-over is refused while it is not sure
    expect(c.startOp({ kind: 'handBack', key: K(ISSUE), reopen: true }).ok).toBe(false);
    late.land();
    expect(stateOnGitHub()).toBe('open');
    expect((await c.opRecheck(s.id!)).ok).toBe(true);
    await idle(c);
    r = opOf(c, s.id!);
    expect(r.steps.map((x) => x.state)).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect(writesOn()).toEqual(['comment 继续', 'state open', ...LABELS.handBack]);
  });

  it('a PR is never reopened from here: refused, nothing sent', async () => {
    const c = await ready();
    const pr = c.getBoardData().items.find((i) => i.kind === 'pr')!;
    const s = c.startOp({ kind: 'handBack', key: pr.key, reopen: true });
    expect(s).toMatchObject({ ok: false, error: '这一条不是 issue' });
    expect(fake.writes()).toEqual([]);
  });
});
