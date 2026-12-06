// GitHub#832: which options a hand-over with an empty reply box lists after 「继续」. The proposals are
// the real question format of prompts/new-issue.template.md (multi-line: question line, background,
// options with their pros / cons); the round logs are written by the real scripts/round_log.py (its
// `plan`, as the posting command uses it: a new record, then a review appended, then the top replaced
// in place); every comment goes through the real detail read (buildTimeline, GitHub-style HTML from
// the fake GitHub's renderer). What is asserted is the block the hand-over sends.

import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildTimeline } from '../../src/data/detail';
import { pickHandoffTicks } from '../../src/data/handoffTicks';
import { handOffCommentFor, TICKS_MARK } from '../../src/shared/handoff';
import { setLang } from '../../src/shared/i18n';
import { renderMarkdown } from '../fake-github/writes';

const ROOT = join(__dirname, '../../..');
const BOT = 'loop-bot';
const ME = 'maintainer';

/** one question in the template's own format, with these options */
function question(n: number, title: string, options: string[], ticked: number[]): string {
  const tpl = readFileSync(join(ROOT, 'prompts/new-issue.template.md'), 'utf8');
  const at = tpl.indexOf('  **Q1: <一句话问题>**');
  const block = tpl
    .slice(at, tpl.indexOf('  ```', at))
    .split('\n')
    .map((l) => l.replace(/^ {2}/, ''))
    .join('\n');
  // the template's two options, repeated / cut to as many as given
  const lines = block.split('\n');
  const optStart = lines.findIndex((l) => l.startsWith('- [ ] **A.'));
  const optLines = lines.slice(optStart, optStart + 3);
  const opts = options.flatMap((o, i) => optLines.map((l, j) => (j === 0 ? `- [${ticked.includes(i) ? 'x' : ' '}] **${String.fromCharCode(65 + i)}. ${o}** — <选了之后会发生什么>` : l)));
  const after = lines.slice(optStart + 6);
  return [...lines.slice(0, optStart).map((l) => l.replace('Q1: <一句话问题>', `Q${n}: ${title}`)), ...opts, ...after].join('\n');
}

const CLOSURE = (a: boolean) =>
  ['### 🔗 issue 闭环关系', '', `- [${a ? 'x' : ' '}] **A. 一个 PR 完整解决**：PR body 用 \`Closes #832\``, `- [${a ? ' ' : 'x'}] **B. 拆成 sub-issue**`].join('\n');

function proposal(q1: number[], q2: number[] = [], closureA = true, extra = ''): string {
  return [
    '## 方案：一句话',
    '',
    question(1, '中文编号要不要也算', ['只认数字', '中文编号也算'], q1),
    '',
    question(2, '旧数据怎么办', ['不管', '迁移'], q2),
    '',
    CLOSURE(closureA),
    '',
    // a plain to-do list, a box in a quote and one in a code block: none of them is an option
    '自查：',
    '',
    '- [x] 已跑测试',
    '',
    '> - [x] **A. 引用里的**',
    '',
    '```',
    '- [x] **A. 代码里的**',
    '```',
    extra,
  ].join('\n');
}

interface C {
  id: string;
  author: string;
  at: string;
  body: string;
  edited?: string | null;
  html?: string;
  /** GitHub's authorAssociation; absent = COLLABORATOR (the loop's account and the maintainers can write); null = not read */
  assoc?: string | null;
}
const url = (id: string) => `https://github.com/GigleAI/cavil-loop/issues/832#issuecomment-${id}`;
function timeline(cs: C[]) {
  return buildTimeline({
    item: { __typename: 'Issue', id: 'I_1', number: 832, title: 't', url: 'u', state: 'OPEN', createdAt: '2026-12-01T00:00:00Z', bodyHTML: '', body: '', author: { login: ME }, labels: { nodes: [] } } as any,
    comments: cs.map((c) => ({
      id: c.id,
      url: url(c.id),
      createdAt: c.at,
      ...(c.edited === undefined ? {} : { lastEditedAt: c.edited }),
      ...(c.assoc === null ? {} : { authorAssociation: c.assoc ?? 'COLLABORATOR' }),
      bodyHTML: c.html ?? renderMarkdown(c.body),
      body: c.body,
      viewerCanUpdate: true,
      author: { login: c.author },
    })),
    reviews: [],
  });
}
const pick = (cs: C[], viewer: string | null = ME) => pickHandoffTicks(timeline(cs), viewer);
/** the option lines of a block, without its first two lines (mark, heading) */
const items = (b: string | null) => (b ?? '').split('\n').filter((l) => l.startsWith('- '));

/** round logs written by the real round_log.py: v1 (sec 1, T1), a review (sec 2, T2), v2 replacing the top (sec 3, at3) */
function roundLogs(v1: string, v2: string, at3: string): { first: string; second: string } {
  const py = `
import json, sys
sys.path.insert(0, ${JSON.stringify(join(ROOT, 'scripts'))})
import round_log as r
a = json.loads(sys.stdin.read())
def c(body): return [{"id": 1, "author": "loop-bot", "at": "2026-12-01T01:00:00Z", "body": body}]
b1 = r.plan({"comments": [], "trusted_login": "loop-bot", "role": "worker", "body": "✅ 第 1 版", "full": a["v1"], "sec": "aaaaaa000001", "at": "2026-12-01T01:00:00Z"})["new_body"]
b2 = r.plan({"comments": c(b1), "trusted_login": "loop-bot", "role": "review", "body": "<!-- codex-review-round:1 -->\\n## ❌ 不通过", "of": "aaaaaa000001", "sec": "aaaaaa000002", "at": "2026-12-01T02:00:00Z"})["append_body"]
b3 = r.plan({"comments": c(b2), "trusted_login": "loop-bot", "role": "worker", "body": "✅ 第 2 版", "full": a["v2"], "sec": "aaaaaa000003", "at": a["at3"]})["append_body"]
print(json.dumps({"first": b1, "second": b3}))`;
  return JSON.parse(execFileSync('python3', ['-I', '-c', py], { input: JSON.stringify({ v1, v2, at3 }), encoding: 'utf8', env: { PATH: process.env.PATH ?? '' } }));
}

describe('which options of a proposal count (GitHub#832)', () => {
  it('the template format: question → option for each ticked box; to-dos, quoted and code boxes are not options', () => {
    const b = pick([{ id: '1', author: BOT, at: '2026-12-01T01:00:00Z', body: proposal([1]) }]);
    expect(b!.split('\n').slice(0, 2)).toEqual([TICKS_MARK, `勾选的选项（出自 ${url('1')}）：`]);
    expect(items(b)).toEqual(['- Q1: 中文编号要不要也算 → B. 中文编号也算', '- 🔗 issue 闭环关系 → A. 一个 PR 完整解决']);
  });
  it('two ticks under one question are both listed (the agent reads that as "discuss again")', () => {
    expect(items(pick([{ id: '1', author: BOT, at: '2026-12-01T01:00:00Z', body: proposal([0, 1], [1], false) }]))).toEqual([
      '- Q1: 中文编号要不要也算 → A. 只认数字',
      '- Q1: 中文编号要不要也算 → B. 中文编号也算',
      '- Q2: 旧数据怎么办 → B. 迁移',
      '- 🔗 issue 闭环关系 → B. 拆成 sub-issue',
    ]);
  });
  it('nothing ticked: nothing added (「继续」 alone); no option boxes at all: nothing either', () => {
    const none = proposal([]).replace('- [x] **A. 一个 PR 完整解决**', '- [ ] **A. 一个 PR 完整解决**');
    expect(pick([{ id: '1', author: BOT, at: '2026-12-01T01:00:00Z', body: none }])).toBeNull();
    expect(pick([{ id: '1', author: BOT, at: '2026-12-01T01:00:00Z', body: '- [x] 已跑测试\n- [x] 已推送' }])).toBeNull();
    // and the positive side of the same comment: a tick makes it count
    expect(items(pick([{ id: '1', author: BOT, at: '2026-12-01T01:00:00Z', body: none.replace('- [ ] **A. 只认数字**', '- [x] **A. 只认数字**') }]))).toEqual(['- Q1: 中文编号要不要也算 → A. 只认数字']);
  });
  it('a source that does not agree with GitHub\'s rendering: its link only, no option', () => {
    const body = proposal([1]);
    const html = renderMarkdown(body.replace('- [x] **B. 中文编号也算**', '- [ ] **B. 中文编号也算**'));
    const b = pick([{ id: '1', author: BOT, at: '2026-12-01T01:00:00Z', body, html }]);
    expect(b).toBe(`${TICKS_MARK}\n无法确认当前方案勾了哪些选项，勾选以 ${url('1')} 上的为准`);
  });
  it('the English interface says it in English', () => {
    setLang('en');
    try {
      const b = pick([{ id: '1', author: BOT, at: '2026-12-01T01:00:00Z', body: proposal([1]) }]);
      expect(handOffCommentFor('', false, b).split('\n').slice(0, 4)).toEqual(['Continue', '', TICKS_MARK, `Ticked options (from ${url('1')}):`]);
    } finally {
      setLang('zh');
    }
  });
});

describe('which comment is the current proposal (GitHub#832)', () => {
  it('1. a question asked after the proposal, answered, then a tick on the proposal: the tick is listed', () => {
    const cs: C[] = [
      { id: '1', author: BOT, at: '2026-12-01T01:00:00Z', body: proposal([1]), edited: '2026-12-01T04:00:00Z' },
      { id: '2', author: ME, at: '2026-12-01T02:00:00Z', body: '为什么不用 X？' },
      { id: '3', author: BOT, at: '2026-12-01T03:00:00Z', body: '因为 Y。' },
    ];
    expect(items(pick(cs))).toContain('- Q1: 中文编号要不要也算 → B. 中文编号也算');
  });

  it('2. a round log whose top is replaced in place after a person\'s comment: the new version\'s ticks, never the old one\'s', () => {
    const rl = roundLogs(proposal([0]), proposal([], [1]), '2026-12-01T05:00:00Z');
    const cs: C[] = [
      { id: '1', author: BOT, at: '2026-12-01T01:00:00Z', body: rl.second, edited: '2026-12-01T06:00:00Z' },
      { id: '2', author: ME, at: '2026-12-01T03:00:00Z', body: '先把 X 改成 Y' },
    ];
    const got = items(pick(cs));
    expect(got).toContain('- Q2: 旧数据怎么办 → B. 迁移');
    expect(got).not.toContain('- Q1: 中文编号要不要也算 → A. 只认数字');
    // the first version, as it was before the replacement, did list its own tick (the path is the same)
    expect(items(pick([{ ...cs[0], body: rl.first }]))).toContain('- Q1: 中文编号要不要也算 → A. 只认数字');
    // the section bodies below the top hold no boxes of the proposal: only the top counts
    expect(rl.second).toContain('<!-- cavil-round-log:top sec=aaaaaa000003 -->');
  });

  it('3. a plain proposal and a round log: the newer version wins, both ways', () => {
    const rl = roundLogs(proposal([0]), proposal([], [1]), '2026-12-01T05:00:00Z');
    const log: C = { id: '1', author: BOT, at: '2026-12-01T01:00:00Z', body: rl.second, edited: '2026-12-01T05:00:00Z' };
    // the plain one posted before the log's version (T5): the log's
    expect(items(pick([log, { id: '2', author: BOT, at: '2026-12-01T04:00:00Z', body: proposal([0], [0]) }]))).toEqual(['- Q2: 旧数据怎么办 → B. 迁移', '- 🔗 issue 闭环关系 → A. 一个 PR 完整解决']);
    // posted after it: the plain one's, although the log comment itself is older or newer
    expect(items(pick([log, { id: '2', author: BOT, at: '2026-12-01T06:00:00Z', body: proposal([0], [0]) }]))).toEqual([
      '- Q1: 中文编号要不要也算 → A. 只认数字',
      '- Q2: 旧数据怎么办 → A. 不管',
      '- 🔗 issue 闭环关系 → A. 一个 PR 完整解决',
    ]);
  });

  it('4. a revision posted as a new comment: ticking the old one later does not make it current', () => {
    const cs: C[] = [
      { id: '1', author: BOT, at: '2026-12-01T01:00:00Z', body: proposal([0]), edited: '2026-12-01T09:00:00Z' },
      { id: '2', author: BOT, at: '2026-12-01T03:00:00Z', body: proposal([1]) },
    ];
    const b = pick(cs);
    expect(b).toContain(url('2'));
    expect(items(b)).toContain('- Q1: 中文编号要不要也算 → B. 中文编号也算');
    expect(items(b)).not.toContain('- Q1: 中文编号要不要也算 → A. 只认数字');
  });

  it('5. the same list sent last time: not again; a changed tick: sent; a plain comment in between changes neither', () => {
    const p: C = { id: '1', author: BOT, at: '2026-12-01T01:00:00Z', body: proposal([1]) };
    const first = pick([p])!;
    const sent: C = { id: '2', author: ME, at: '2026-12-01T02:00:00Z', body: handOffCommentFor('', false, first) };
    const chat: C = { id: '3', author: ME, at: '2026-12-01T03:00:00Z', body: '顺便问一句' };
    expect(pick([p, sent])).toBeNull();
    expect(pick([p, sent, chat])).toBeNull();
    const changed = { ...p, body: proposal([0]) };
    expect(items(pick([changed, sent, chat]))).toContain('- Q1: 中文编号要不要也算 → A. 只认数字');
    // somebody else's comment carrying the same list is not the person's: listed again
    expect(pick([p, { ...sent, author: 'someone-else' }])).toBe(first);
  });

  it('6. an unreadable round log alone: links only; the signed-in login unknown: nobody\'s proposal is left out', () => {
    const rl = roundLogs(proposal([0]), proposal([1]), '2026-12-01T05:00:00Z');
    const broken = rl.second.replace('top sec=aaaaaa000003', 'top sec=ffffff000009');
    expect(pick([{ id: '1', author: BOT, at: '2026-12-01T01:00:00Z', body: broken, edited: '2026-12-01T05:00:00Z' }])).toBe(
      `${TICKS_MARK}\n无法确认当前方案勾了哪些选项，勾选以 ${url('1')} 上的为准`,
    );
    const mine: C = { id: '1', author: ME, at: '2026-12-01T01:00:00Z', body: proposal([1]) };
    expect(pick([mine])).toBeNull();
    expect(items(pick([mine], null))).toContain('- Q1: 中文编号要不要也算 → B. 中文编号也算');
  });

  it('7. an older plain proposal ticked A and a newer round log ticked B', () => {
    const rl = roundLogs(proposal([]), proposal([1]), '2026-12-01T05:00:00Z');
    const old: C = { id: '1', author: BOT, at: '2026-12-01T03:00:00Z', body: proposal([0]) };
    const log: C = { id: '2', author: BOT, at: '2026-12-01T01:00:00Z', body: rl.second, edited: '2026-12-01T05:00:00Z' };
    // readable: B, not A
    const good = items(pick([old, log]));
    expect(good).toContain('- Q1: 中文编号要不要也算 → B. 中文编号也算');
    expect(good).not.toContain('- Q1: 中文编号要不要也算 → A. 只认数字');
    // unreadable (another kind of damage too: a stray marker): neither A nor B, the log's link only
    for (const body of [rl.second.replace('top sec=aaaaaa000003', 'top sec=ffffff000009'), rl.second.replace('✅ 第 2 版', '✅ 第 2 版\n<!-- cavil-round-log:sec-end -->')]) {
      const b = pick([old, { ...log, body }]);
      expect(b).toBe(`${TICKS_MARK}\n无法确认当前方案勾了哪些选项，勾选以 ${url('2')} 上的为准`);
      // last edited strictly before the plain proposal was posted: it cannot hold a newer version — A
      expect(items(pick([old, { ...log, body, edited: '2026-12-01T02:59:59Z' }]))).toContain('- Q1: 中文编号要不要也算 → A. 只认数字');
      // never edited, posted before: A too
      expect(items(pick([old, { ...log, body, edited: null }]))).toContain('- Q1: 中文编号要不要也算 → A. 只认数字');
      // edited at the same moment, or the edit time not known: links only
      expect(pick([old, { ...log, body, edited: '2026-12-01T03:00:00Z' }])).toContain('无法确认');
      expect(pick([old, { ...log, body, edited: undefined }])).toContain('无法确认');
    }
  });
  it('8. (code review round 1) a newer comment by an account that may not be trusted never stands in for the proposal; one whose standing is not known gives links only', () => {
    const outsiderA = (at: string, assoc: string | null): C => ({ id: '9', author: 'outside-contributor', at, body: proposal([0]), assoc });
    // a plain proposal ticked B, a newer outsider's comment ticked A
    const plain: C = { id: '1', author: BOT, at: '2026-12-01T01:00:00Z', body: proposal([1]) };
    for (const assoc of ['NONE', 'CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR', 'FIRST_TIMER', 'MANNEQUIN']) {
      const got = items(pick([outsiderA('2026-12-01T02:00:00Z', assoc), plain]));
      expect(got).toContain('- Q1: 中文编号要不要也算 → B. 中文编号也算');
      expect(got).not.toContain('- Q1: 中文编号要不要也算 → A. 只认数字');
    }
    // the positive side: the same comment by a trusted account is the newer proposal
    for (const assoc of ['OWNER', 'MEMBER', 'COLLABORATOR']) expect(items(pick([outsiderA('2026-12-01T02:00:00Z', assoc), plain]))).toContain('- Q1: 中文编号要不要也算 → A. 只认数字');
    // standing not read, or a value not known: posted after the proposal — links only; posted before it — let go
    for (const assoc of [null, 'SOMETHING_NEW']) {
      expect(pick([outsiderA('2026-12-01T02:00:00Z', assoc), plain])).toBe(`${TICKS_MARK}\n无法确认当前方案勾了哪些选项，勾选以 ${url('9')} 上的为准`);
      expect(items(pick([plain, outsiderA('2026-12-01T00:30:00Z', assoc)]))).toContain('- Q1: 中文编号要不要也算 → B. 中文编号也算');
    }
    // the same with the proposal in a round log (its top version ticked B at T5)
    const rl = roundLogs(proposal([]), proposal([1]), '2026-12-01T05:00:00Z');
    const log: C = { id: '1', author: BOT, at: '2026-12-01T01:00:00Z', body: rl.second, edited: '2026-12-01T05:00:00Z' };
    const withOutsider = items(pick([outsiderA('2026-12-01T06:00:00Z', 'NONE'), log]));
    expect(withOutsider).toContain('- Q1: 中文编号要不要也算 → B. 中文编号也算');
    expect(withOutsider).not.toContain('- Q1: 中文编号要不要也算 → A. 只认数字');
    // and a round log whose author may not be trusted is never the proposal either
    expect(items(pick([{ ...log, assoc: 'NONE' }, { ...plain, body: proposal([0]) }]))).toContain('- Q1: 中文编号要不要也算 → A. 只认数字');
  });
});
