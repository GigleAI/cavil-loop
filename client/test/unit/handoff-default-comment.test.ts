// GitHub#722: "交给 agent" / "托管" on an existing item with nothing in the reply box post 「继续」 first, then
// change the labels — a new operation only. One started from an earlier one (重试 / 重新托管…) never adds a
// comment of its own: it carries only what is left of that one's comment (sent, or posted as a reply from it,
// or possibly posted = nothing left). The controller against the fake GitHub over real HTTP, with the real
// back end (Rust) as a child process and a real SQLite file; what is asserted is what GitHub received.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { Controller } from '../../src/app/controller';
import { createController } from '../support/controller';
import { Cache } from '../support/cache';
import { FileStore } from '../support/credentials';
import { HarnessBackend } from '../support/harness';
import { startFakeGitHub, FakeGitHub } from '../fake-github/server';
import { FAKE_TOKEN, FIXTURE_NOW, tempDir, trustedList } from './helpers';
import { opActions, opReusableDraft, type OpRecord } from '../../src/shared/ops';
import { handOffCommentFor, TICKS_MARK } from '../../src/shared/handoff';
import { pickHandoffTicks } from '../../src/data/handoffTicks';
import { setLang } from '../../src/shared/i18n';
import { waitUntil } from '../support/wait';
import { execFileSync } from 'node:child_process';

const PROJECT_URL = 'https://github.com/orgs/GigleAI/projects/11';
const REPO = 'GigleAI/cavil-loop';
const K = (n: number) => `gigleai/cavil-loop#${n}`;
const ISSUE = 138;
const KINDS = ['handBack', 'autopilot'] as const;
type Kind = (typeof KINDS)[number];

let fake: FakeGitHub;
let dir: string;
let caches: Cache[] = [];
let controllers: Controller[] = [];
let backends: HarnessBackend[] = [];

async function ready() {
  const cache = new Cache(join(dir, 'cache.sqlite'));
  caches.push(cache);
  cache.setSetting('trustedCredentials', trustedList(FAKE_TOKEN));
  const credentials = new FileStore(join(dir, 'cred'));
  await credentials.set(FAKE_TOKEN);
  const endpoints = { api: fake.api, web: fake.web };
  const harness = new HarnessBackend({ db: join(dir, 'cache.sqlite'), endpoints, credentials, now: () => FIXTURE_NOW, sleep: async () => {} });
  backends.push(harness);
  const c = await createController({ backend: harness as any, endpoints, now: () => FIXTURE_NOW, defaultClientId: '', observeMs: 60_000, observeFirstMs: 60_000, opStuckMs: 600_000, opCheckDelaysMs: [] });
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
const idle = async (c: Controller) => {
  for (const j of [...((c as any).opJobs as Map<string, Promise<void>>).values()]) await j;
  await c.settled();
};
/** the hand-over's writes on #ISSUE in the order GitHub got them */
const handOverWrites = () =>
  fake
    .writes()
    .filter((w) => w.path.startsWith(`/api/repos/${REPO}/issues/${ISSUE}/`))
    .map((w) => (w.path.endsWith('/comments') ? `comment ${(w.body as any)?.body}` : w.method === 'POST' ? `add ${((w.body as any)?.labels ?? []).join(',')}` : `remove ${decodeURIComponent(w.path.split('/labels/')[1] ?? '')}`));
const commentWrites = () => handOverWrites().filter((x) => x.startsWith('comment '));
const labelWrites = () => handOverWrites().filter((x) => !x.startsWith('comment '));
const commentsOnGitHub = () => (fake.state.w.comments.get(`gigleai/cavil-loop#${ISSUE}`) ?? []).map((x) => x.body);
/** what a whole hand-over of `kind` writes after its comment */
const LABELS: Record<Kind, string[]> = { handBack: ['add pending/agent', 'remove pending/human'], autopilot: ['add autopilot', 'add pending/agent', 'remove pending/human'] };

/** #ISSUE waits for a person and has no autopilot label yet (the fixture has one): every label step really goes out */
function waitingForHuman() {
  for (const p of fake.state.projects.get('org/gigleai/11')!)
    for (const node of p.items.nodes)
      if (node.content?.number === ISSUE) {
        Object.assign(node.content, { state: 'OPEN', stateReason: null });
        node.content.labels.nodes = node.content.labels.nodes.filter((l: any) => l.name !== 'autopilot');
        if (!node.content.labels.nodes.some((l: any) => l.name === 'pending/human')) node.content.labels.nodes.push({ name: 'pending/human', color: 'ededed' });
      }
  for (const r of fake.state.repos.get('gigleai/cavil-loop')!)
    if (r.number === ISSUE) {
      Object.assign(r, { state: 'open', state_reason: null });
      r.labels = r.labels.filter((l: any) => l.name !== 'autopilot');
      if (!r.labels.some((l: any) => l.name === 'pending/human')) r.labels.push({ name: 'pending/human', color: 'ededed' });
    }
}

/** a hand-over whose comment GitHub refused for sure: nothing else went out; its 「继续」 is kept */
async function refusedFirst(c: Controller, kind: Kind): Promise<string> {
  fake.state.w.failComment = true;
  const s = c.startOp({ kind, key: K(ISSUE) });
  expect(s.ok).toBe(true);
  await idle(c);
  fake.state.w.failComment = false;
  // the comment did reach GitHub — 「继续」, the default — and nothing after it
  expect(handOverWrites()).toEqual(['comment 继续']);
  expect(opReusableDraft(opOf(c, s.id!))).toEqual({ comment: '继续' });
  return s.id!;
}

beforeEach(async () => {
  fake = await startFakeGitHub();
  dir = tempDir();
  waitingForHuman();
});
afterEach(async () => {
  setLang('zh');
  for (const c of controllers) c.stopTimer();
  await Promise.all(backends.map((b) => b.close()));
  for (const c of caches) c.close();
  caches = [];
  controllers = [];
  backends = [];
  await fake.close();
});

describe('the rule (shared by the controller and the detail panel)', () => {
  it('text given = that text; none = 「继续」 for a new operation, nothing for one started from an earlier one', () => {
    expect(handOffCommentFor('先看这句', false)).toBe('先看这句');
    expect(handOffCommentFor('先看这句', true)).toBe('先看这句');
    expect(handOffCommentFor('', false)).toBe('继续');
    expect(handOffCommentFor('  \n ', false)).toBe('继续');
    expect(handOffCommentFor('', true)).toBe('');
    setLang('en');
    expect(handOffCommentFor('', false)).toBe('Continue');
  });
});

describe('a new hand-over with nothing in the reply box', () => {
  for (const kind of KINDS) {
    it(`${kind}: 「继续」 goes out first, then the labels; GitHub holds the comment`, async () => {
      const c = await ready();
      const s = c.startOp({ kind, key: K(ISSUE) });
      expect(s.ok).toBe(true);
      await idle(c);
      expect(handOverWrites()).toEqual(['comment 继续', ...LABELS[kind]]);
      expect(commentsOnGitHub()).toEqual(['继续']);
      const r = opOf(c, s.id!);
      expect(r.steps.map((x) => x.state)).toEqual(r.steps.map(() => 'ok'));
      expect(r.steps[0].name).toBe('comment');
    });

    it(`${kind}: only blanks count as nothing — 「继续」 too`, async () => {
      const c = await ready();
      await idle(c);
      c.startOp({ kind, key: K(ISSUE), comment: '  \n ' });
      await idle(c);
      expect(handOverWrites()).toEqual(['comment 继续', ...LABELS[kind]]);
    });

    it(`${kind}: text in the reply box is sent instead, never 「继续」`, async () => {
      const c = await ready();
      c.startOp({ kind, key: K(ISSUE), comment: '补充：只改客户端' });
      await idle(c);
      expect(handOverWrites()).toEqual(['comment 补充：只改客户端', ...LABELS[kind]]);
      expect(commentsOnGitHub()).toEqual(['补充：只改客户端']);
    });

    it(`${kind}: the comment refused — no label request at all`, async () => {
      const c = await ready();
      const id = await refusedFirst(c, kind);
      expect(labelWrites()).toEqual([]);
      expect(opOf(c, id).steps.map((x) => x.state).slice(1)).toEqual(LABELS[kind].map(() => 'unsent'));
    });

    it(`${kind}: through act (the remote / table entry) the same`, async () => {
      const c = await ready();
      expect((await c.act({ kind, key: K(ISSUE) })).ok).toBe(true);
      await idle(c);
      expect(handOverWrites()).toEqual(['comment 继续', ...LABELS[kind]]);
    });
  }

  it('in English: "Continue"', async () => {
    const c = await ready();
    c.setUiLanguage('en');
    c.startOp({ kind: 'handBack', key: K(ISSUE) });
    await idle(c);
    expect(handOverWrites()).toEqual(['comment Continue', ...LABELS.handBack]);
  });
});

// GitHub#832: a proposal of the agent on #ISSUE, in the template's question format, the closure A ticked by default
const PROPOSAL = [
  '## 方案',
  '',
  '**Q1: 中文编号要不要也算**（默认 A —— 稳）',
  '',
  '背景：决定中文编号算不算。',
  '',
  '- [ ] **A. 只认数字** — 照旧',
  '  - 好处：简单',
  '  - 代价：漏认',
  '- [ ] **B. 中文编号也算** — 多认一种',
  '  - 好处：全',
  '  - 代价：复杂',
  '',
  '不勾会怎样：按 A 走',
  '',
  '### 🔗 issue 闭环关系',
  '',
  '- [x] **A. 一个 PR 完整解决**',
  '- [ ] **B. 拆成 sub-issue**',
].join('\n');
const PROPOSAL_ID = 'IC_proposal';
/** a round log written by the real scripts/round_log.py, its top = the given full version (section at 2026-11-01T02:00:00Z) */
const ROUND_LOG_PY = `
import json, sys
sys.path.insert(0, ${JSON.stringify(join(__dirname, '../../../scripts'))})
import round_log as r
a = json.loads(sys.stdin.read())
print(json.dumps({"body": r.plan({"comments": [], "trusted_login": "loop-bot", "role": "worker", "body": "✅ 方案", "full": a["full"], "sec": "aaaaaa000001", "at": "2026-11-01T02:00:00Z"})["new_body"]}))`;
const PROPOSAL_URL = `https://github.com/${REPO}/issues/${ISSUE}#issuecomment-900`;
function seedProposal() {
  fake.state.w.comments.set(`gigleai/cavil-loop#${ISSUE}`, [
    { id: PROPOSAL_ID, url: PROPOSAL_URL, createdAt: '2026-11-01T01:00:00Z', bodyHTML: '', author: { login: 'loop-bot' }, body: PROPOSAL, lastEditedAt: null },
  ]);
  // the loop's account can write to the repository (GitHub's permission read, not its organisation standing)
  fake.state.w.permissions.set('loop-bot', 'write');
}
/** what the hand-over sends after the person ticked Q1 = B in the client */
const TICKED = `继续\n\n${TICKS_MARK}\n勾选的选项（出自 ${PROPOSAL_URL}）：\n- Q1: 中文编号要不要也算 → B. 中文编号也算\n- 🔗 issue 闭环关系 → A. 一个 PR 完整解决`;
/** the person ticks Q1 = B from the detail panel's way (a send record), and it goes through */
async function tickB(c: Controller): Promise<string> {
  const d = await c.loadDetail(K(ISSUE));
  expect(d.ok).toBe(true);
  const s = c.startSend({ kind: 'toggleTask', key: K(ISSUE), entryId: PROPOSAL_ID, index: 1, checked: true, seenSource: PROPOSAL });
  expect(s.ok).toBe(true);
  return s.id!;
}
const tickDone = (c: Controller, id: string) => waitUntil(() => c.getState().sends.every((x) => x.id !== id || x.state !== 'sending'), 'the tick answered');

describe('the options ticked in the current proposal follow 「继续」 (GitHub#832)', () => {
  for (const kind of KINDS) {
    it(`${kind}: a tick made in the client, then the hand-over: the list goes out first, then the labels — what the panel previews`, async () => {
      const c = await ready();
      seedProposal();
      const tick = await tickB(c);
      await tickDone(c, tick);
      // GitHub holds the tick now
      expect((fake.state.w.comments.get(`gigleai/cavil-loop#${ISSUE}`) ?? [])[0].body).toContain('- [x] **B. 中文编号也算**');
      const s = await c.beginOp({ kind, key: K(ISSUE) });
      expect(s.ok).toBe(true);
      await idle(c);
      expect(handOverWrites()).toEqual([`comment ${TICKED}`, ...LABELS[kind]]);
      // the panel's preview is the same rule on the same detail: the very text that went out
      const detail = c.cachedDetail(K(ISSUE))!;
      expect(handOffCommentFor('', false, pickHandoffTicks(detail.timeline, c.getState().viewer))).toBe(TICKED);
    });

    it(`${kind}: text in the reply box: that text only, no list`, async () => {
      const c = await ready();
      seedProposal();
      await tickDone(c, await tickB(c));
      expect((await c.beginOp({ kind, key: K(ISSUE), comment: '我选 B' })).ok).toBe(true);
      await idle(c);
      expect(handOverWrites()).toEqual(['comment 我选 B', ...LABELS[kind]]);
    });
  }

  it('a tick still on its way: refused, nothing sent; once it is through, the hand-over carries it', async () => {
    const c = await ready();
    seedProposal();
    const hold = fake.holdWhen((e) => e.operation === 'CavilUpdateComment');
    const tick = await tickB(c);
    await waitUntil(() => c.getState().sends.some((x) => x.id === tick && x.state === 'sending'), 'the tick on its way');
    const early = await c.beginOp({ kind: 'handBack', key: K(ISSUE) });
    expect(early.ok).toBe(false);
    expect(early.error).toContain('有勾选还在发往 GitHub');
    // the same gate when started directly
    expect(c.startOp({ kind: 'handBack', key: K(ISSUE) }).ok).toBe(false);
    hold();
    await tickDone(c, tick);
    expect(handOverWrites()).toEqual([]);
    expect((await c.beginOp({ kind: 'handBack', key: K(ISSUE) })).ok).toBe(true);
    await idle(c);
    expect(handOverWrites()).toEqual([`comment ${TICKED}`, ...LABELS.handBack]);
  });

  it('no detail held: it is read first; a read that fails starts nothing, the next one goes out', async () => {
    const c = await ready();
    seedProposal();
    const comments = fake.state.w.comments.get(`gigleai/cavil-loop#${ISSUE}`)!;
    comments[0].body = PROPOSAL.replace('- [ ] **B. 中文编号也算**', '- [x] **B. 中文编号也算**');
    expect(c.cachedDetail(K(ISSUE))).toBeNull();
    fake.state.w.failDetail.add(`gigleai/cavil-loop#${ISSUE}`);
    const failed = await c.beginOp({ kind: 'autopilot', key: K(ISSUE) });
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain('没读到这一条的评论');
    expect(handOverWrites()).toEqual([]);
    expect(c.getState().ops).toEqual([]);
    fake.state.w.failDetail.clear();
    expect((await c.beginOp({ kind: 'autopilot', key: K(ISSUE) })).ok).toBe(true);
    await idle(c);
    expect(handOverWrites()).toEqual([`comment ${TICKED}`, ...LABELS.autopilot]);
  });

  it('through act (the remote / table entry): read first, the list too', async () => {
    const c = await ready();
    seedProposal();
    fake.state.w.comments.get(`gigleai/cavil-loop#${ISSUE}`)![0].body = PROPOSAL.replace('- [ ] **B. 中文编号也算**', '- [x] **B. 中文编号也算**');
    expect((await c.act({ kind: 'handBack', key: K(ISSUE) })).ok).toBe(true);
    await idle(c);
    expect(handOverWrites()).toEqual([`comment ${TICKED}`, ...LABELS.handBack]);
  });

  // (code review rounds 1–2) a newer comment ticked A by an organisation member: whether it can stand in for the
  // proposal (ticked B) depends on the member's real permission on the repository, read through GitHub
  const MEMBER_A = () => ({
    id: 'IC_member',
    url: `https://github.com/${REPO}/issues/${ISSUE}#issuecomment-901`,
    createdAt: '2026-11-02T01:00:00Z',
    bodyHTML: '',
    author: { login: 'org-member' },
    body: PROPOSAL.replace('- [ ] **A. 只认数字**', '- [x] **A. 只认数字**'),
    // what GitHub says of an organisation member — it says nothing about writing
    authorAssociation: 'MEMBER',
  });
  const PICKED_A = `继续\n\n${TICKS_MARK}\n勾选的选项（出自 https://github.com/${REPO}/issues/${ISSUE}#issuecomment-901）：\n- Q1: 中文编号要不要也算 → A. 只认数字\n- 🔗 issue 闭环关系 → A. 一个 PR 完整解决`;
  const UNSURE = `继续\n\n${TICKS_MARK}\n无法确认当前方案勾了哪些选项，勾选以 https://github.com/${REPO}/issues/${ISSUE}#issuecomment-901 上的为准`;
  const permissionCases: [string, string | number, string][] = [
    ['read', 'read', TICKED],
    ['triage', 'triage', TICKED],
    ['none', 'none', TICKED],
    ['not a user (404)', 404, TICKED],
    ['write', 'write', PICKED_A],
    ['admin', 'admin', PICKED_A],
    ['a word not known', 'superuser', UNSURE],
    ['the read failed (502)', 502, UNSURE],
  ];
  for (const [what, permission, sent] of permissionCases) {
    it(`(code review) a newer member comment ticked A, the member's permission ${what}: GitHub gets ${sent === TICKED ? "the proposal's B" : sent === PICKED_A ? "the member's A" : 'links only'}`, async () => {
      const c = await ready();
      seedProposal();
      await tickDone(c, await tickB(c));
      fake.state.w.comments.get(`gigleai/cavil-loop#${ISSUE}`)!.push(MEMBER_A());
      fake.state.w.permissions.set('org-member', permission);
      expect((await c.beginOp({ kind: 'handBack', key: K(ISSUE) })).ok).toBe(true);
      await idle(c);
      expect(handOverWrites()).toEqual([`comment ${sent}`, ...LABELS.handBack]);
      // the permission was really read from GitHub, for both authors
      const asked = fake.log.filter((l) => l.method === 'GET' && /\/collaborators\/[^/]+\/permission$/.test(l.path)).map((l) => decodeURIComponent(l.path.split('/collaborators/')[1].split('/')[0]));
      expect(new Set(asked)).toEqual(new Set(['loop-bot', 'org-member']));
    });
  }

  it('(code review) the proposal in a round log, a newer read-only member ticked A: B; the same member able to write: A', async () => {
    const rl = JSON.parse(
      execFileSync('python3', ['-I', '-c', ROUND_LOG_PY], { input: JSON.stringify({ full: PROPOSAL.replace('- [ ] **B. 中文编号也算**', '- [x] **B. 中文编号也算**') }), encoding: 'utf8', env: { PATH: process.env.PATH ?? '' } }),
    ) as { body: string };
    for (const [permission, sent] of [['read', 'B. 中文编号也算'], ['write', 'A. 只认数字']] as const) {
      const c = await ready();
      fake.state.w.comments.set(`gigleai/cavil-loop#${ISSUE}`, [
        { id: 'IC_log', url: `https://github.com/${REPO}/issues/${ISSUE}#issuecomment-905`, createdAt: '2026-11-01T01:00:00Z', bodyHTML: '', author: { login: 'loop-bot' }, body: rl.body, lastEditedAt: '2026-11-01T01:00:00Z' },
        { ...MEMBER_A(), createdAt: '2026-11-03T01:00:00Z' },
      ]);
      fake.state.w.permissions.set('loop-bot', 'write');
      fake.state.w.permissions.set('org-member', permission);
      expect((await c.beginOp({ kind: 'handBack', key: K(ISSUE) })).ok).toBe(true);
      await idle(c);
      const body = commentWrites().at(-1)!;
      expect(body).toContain(`- Q1: 中文编号要不要也算 → ${sent}`);
      expect(body).not.toContain(`- Q1: 中文编号要不要也算 → ${sent === 'A. 只认数字' ? 'B. 中文编号也算' : 'A. 只认数字'}`);
      waitingForHuman();
    }
  });

  it('started from an earlier one (重试): never a list of its own', async () => {
    const c = await ready();
    seedProposal();
    await tickDone(c, await tickB(c));
    fake.state.w.failLabel = 'pending/agent';
    const s = await c.beginOp({ kind: 'handBack', key: K(ISSUE) });
    await idle(c);
    fake.state.w.failLabel = null;
    expect(commentWrites()).toEqual([`comment ${TICKED}`]);
    expect((await c.opFinish(s.id!)).ok).toBe(true);
    await idle(c);
    expect(commentWrites()).toEqual([`comment ${TICKED}`]);
  });
});

describe('started from an earlier hand-over: never a second 「继续」', () => {
  for (const kind of KINDS) {
    it(`${kind}: the earlier 「继续」 went out and a label was refused — finishing sends the labels only`, async () => {
      const c = await ready();
      fake.state.w.failLabel = 'pending/agent';
      const s = c.startOp({ kind, key: K(ISSUE) });
      await idle(c);
      fake.state.w.failLabel = null;
      expect(commentsOnGitHub()).toEqual(['继续']);
      const r = opOf(c, s.id!);
      expect(opReusableDraft(r)).toBeNull();
      expect(opActions(r).retry).toBe('finish');
      expect((await c.opFinish(s.id!)).ok).toBe(true);
      await idle(c);
      expect(commentWrites()).toEqual(['comment 继续']);
      expect(labelsOn()).toEqual(expect.arrayContaining(['pending/agent']));
      expect(labelsOn()).not.toContain('pending/human');
      // and the window's own "start again from it" (重新托管… / its retry) carries nothing either
      const again = c.startOp({ kind, key: K(ISSUE) }, { from: s.id! });
      if (again.ok) await idle(c);
      expect(commentWrites()).toEqual(['comment 继续']);
    });

    it(`${kind}: the earlier 「继续」 was refused for sure — 「重试」 sends it again, once, then the labels`, async () => {
      const c = await ready();
      const id = await refusedFirst(c, kind);
      expect(opActions(opOf(c, id)).retry).toBe('redo');
      const again = c.opRedo(id);
      expect(again.ok).toBe(true);
      await idle(c);
      expect(handOverWrites()).toEqual(['comment 继续', 'comment 继续', ...LABELS[kind]]);
      expect(commentsOnGitHub()).toEqual(['继续']);
    });

    it(`${kind}: the earlier 「继续」 was posted from the reply box afterwards — 「重试」 sends the labels only`, async () => {
      const c = await ready();
      const id = await refusedFirst(c, kind);
      expect((await c.act({ kind: 'comment', key: K(ISSUE), body: '继续', draftOf: id })).ok).toBe(true);
      expect(commentsOnGitHub()).toEqual(['继续']);
      expect(opReusableDraft(opOf(c, id))).toBeNull();
      const again = c.opRedo(id);
      expect(again.ok).toBe(true);
      await idle(c);
      expect(handOverWrites()).toEqual(['comment 继续', 'comment 继续', ...LABELS[kind]]);
      expect(commentsOnGitHub()).toEqual(['继续']);
    });

    it(`${kind}: that reply is still on its way — starting again is refused; once it went out, starting again sends no comment`, async () => {
      const c = await ready();
      const id = await refusedFirst(c, kind);
      const hold = fake.holdWhen((e) => e.method === 'POST' && e.path.endsWith(`/issues/${ISSUE}/comments`));
      const reply = c.act({ kind: 'comment', key: K(ISSUE), body: '继续', draftOf: id });
      await waitUntil(() => opOf(c, id).replyState === 'sending', 'the reply on its way');
      expect(opReusableDraft(opOf(c, id))).toBeNull();
      // the window's "重新托管…" / retry of that record, and a new click with an empty box alike
      const fromIt = c.startOp({ kind, key: K(ISSUE) }, { from: id });
      const fresh = c.startOp({ kind, key: K(ISSUE) });
      expect(fromIt.ok).toBe(false);
      expect(fresh.ok).toBe(false);
      hold();
      expect((await reply).ok).toBe(true);
      await idle(c);
      // the refused first one and the reply: never a third
      expect(commentsOnGitHub()).toEqual(['继续']);
      expect(commentWrites()).toEqual(['comment 继续', 'comment 继续']);
      expect(labelWrites()).toEqual([]);
      // once it went out, starting again from it changes the labels and posts no comment
      const again = c.startOp({ kind, key: K(ISSUE) }, { from: id });
      expect(again.ok).toBe(true);
      await idle(c);
      expect(commentWrites()).toEqual(['comment 继续', 'comment 继续']);
      expect(labelWrites()).toEqual(LABELS[kind]);
    });

    it(`${kind}: that reply's answer never came — starting again from it sends no comment`, async () => {
      const c = await ready();
      const id = await refusedFirst(c, kind);
      const lost = fake.dropAnswerWhen((e) => e.method === 'POST' && e.path.endsWith(`/issues/${ISSUE}/comments`));
      expect((await c.act({ kind: 'comment', key: K(ISSUE), body: '继续', draftOf: id })).ok).toBe(false);
      expect(lost.caught()).toBe(1);
      lost.stop();
      expect(opOf(c, id).replyState).toBe('unknown');
      expect(opReusableDraft(opOf(c, id))).toBeNull();
      // the item stays locked while that reply is not sure: nothing goes out
      const locked = c.startOp({ kind, key: K(ISSUE) }, { from: id });
      expect(locked.ok).toBe(false);
      expect(locked.error).toContain('上一次操作还没结清');
      // checked by a person and unlocked: starting again from it changes the labels and posts no comment
      c.opUnlock(id);
      const again = c.startOp({ kind, key: K(ISSUE) }, { from: id });
      expect(again.ok).toBe(true);
      await idle(c);
      expect(commentWrites()).toEqual(['comment 继续', 'comment 继续']);
      expect(labelWrites()).toEqual(LABELS[kind]);
    });

    it(`${kind}: the earlier record is gone — no comment of its own, the labels go out`, async () => {
      const c = await ready();
      const s = c.startOp({ kind, key: K(ISSUE) }, { from: 'op-not-here' });
      expect(s.ok).toBe(true);
      await idle(c);
      expect(handOverWrites()).toEqual(LABELS[kind]);
    });
  }
});

describe('「继续」 just sent from the reply box and still without a result', () => {
  for (const kind of KINDS) {
    it(`${kind}: refused, nothing sent; once that reply is through, the hand-over goes out with its own 「继续」`, async () => {
      const c = await ready();
      const hold = fake.holdWhen((e) => e.method === 'POST' && e.path.endsWith(`/issues/${ISSUE}/comments`));
      const reply = c.startSend({ kind: 'comment', key: K(ISSUE), body: '继续' });
      expect(reply.ok).toBe(true);
      await waitUntil(() => c.getState().sends.some((x) => x.id === reply.id && x.state === 'sending'), 'the reply on its way');
      const s = c.startOp({ kind, key: K(ISSUE) });
      expect(s.ok).toBe(false);
      expect(s.error).toContain('同样的一段评论刚从回复框发过');
      hold();
      await waitUntil(() => c.getState().sends.every((x) => x.id !== reply.id || x.state !== 'sending'), 'the reply answered');
      await idle(c);
      expect(handOverWrites()).toEqual(['comment 继续']);
      const after = c.startOp({ kind, key: K(ISSUE) });
      expect(after.ok).toBe(true);
      await idle(c);
      expect(handOverWrites()).toEqual(['comment 继续', 'comment 继续', ...LABELS[kind]]);
    });
  }
});

function labelsOn(): string[] {
  return (fake.state.repos.get('gigleai/cavil-loop')!.find((r: any) => r.number === ISSUE)?.labels ?? []).map((l: any) => l.name);
}
