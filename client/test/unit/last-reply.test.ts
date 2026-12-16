// GigleAI/cavil-loop#885 — the table's 「最后回复」 column: who replied last on an issue / PR, and when.
//
// Three layers, each on the path the app really takes:
//   - the reader (`readLastReply`) row by row: what counts as a reply, and every answer this client
//     does not know is "not read" — never "nobody replied";
//   - the merge of two sources' copies (`mergeSnapshots`), every row in both source orders;
//   - the readers against the fake GitHub over HTTP (the board read, the repository list's batch,
//     the one-item re-read): one GitHub state, the same `lastReply` through each. The fake computes
//     the answer from the comments / reviews it holds, the way it answers subscriptions; the reads
//     of changes are in read-changes.test.ts (they need its controller and clock).
// The table cell's three states are in the UI test (e2e/last-reply.spec.ts).

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitHubClient } from '../../src/data/github';
import { fetchProject, fetchRepo } from '../../src/data/fetchSources';
import { applyFreshItem, fetchItem } from '../../src/data/itemRefresh';
import { readLastReply, type GqlLastReplyFields } from '../../src/data/lastReply';
import { mergeSnapshots } from '../../src/data/merge';
import { parseSource } from '../../src/shared/sources';
import type { Item, LastReply, SourceConfig, SourceSnapshot } from '../../src/shared/types';
import { startFakeGitHub, loadCavilRepoIssues, type FakeGitHub } from '../fake-github/server';
import type { FakeComment, FakeReview } from '../fake-github/writes';
import { FAKE_TOKEN, item } from './helpers';

const T1 = '2026-11-01T10:00:00Z';
const T2 = '2026-11-02T10:00:00Z';
const T3 = '2026-11-03T10:00:00Z';
const who = (login: string, __typename = 'User') => ({ __typename, login });
const conn = (time: 'createdAt' | 'submittedAt', ...nodes: [string, ReturnType<typeof who> | null][]) => ({ nodes: nodes.map(([at, author]) => ({ [time]: at, author })) });
const comments = (...n: [string, ReturnType<typeof who> | null][]) => conn('createdAt', ...n);
const reviews = (...n: [string, ReturnType<typeof who> | null][]) => conn('submittedAt', ...n);

// =====================================================================================
// 1. the reader
// =====================================================================================

describe('what one read says (readLastReply)', () => {
  const rows: [string, 'issue' | 'pr', GqlLastReplyFields, LastReply | null | 'not read'][] = [
    ['issue: its newest comment', 'issue', { lastReplyComment: comments([T2, who('alice')]) }, { login: 'alice', bot: false, at: T2 }],
    ['issue: no comment at all — read, nobody replied', 'issue', { lastReplyComment: comments() }, null],
    ['issue: a GitHub App replied', 'issue', { lastReplyComment: comments([T2, who('loop[bot]', 'Bot')]) }, { login: 'loop[bot]', bot: true, at: T2 }],
    ['issue: the account was deleted (GitHub answers a null author)', 'issue', { lastReplyComment: comments([T2, null]) }, { login: null, bot: false, at: T2 }],
    ['issue: a review field an issue never has is not looked at', 'issue', { lastReplyComment: comments([T1, who('alice')]), lastReplyReview: { nodes: 'junk' } as any }, { login: 'alice', bot: false, at: T1 }],
    ['PR: the comment is later than the review', 'pr', { lastReplyComment: comments([T3, who('alice')]), lastReplyReview: reviews([T2, who('bob')]) }, { login: 'alice', bot: false, at: T3 }],
    ['PR: the review is later than the comment', 'pr', { lastReplyComment: comments([T1, who('alice')]), lastReplyReview: reviews([T2, who('bob')]) }, { login: 'bob', bot: false, at: T2 }],
    ['PR: only a review', 'pr', { lastReplyComment: comments(), lastReplyReview: reviews([T2, who('bob')]) }, { login: 'bob', bot: false, at: T2 }],
    ['PR: only a comment', 'pr', { lastReplyComment: comments([T1, who('alice')]), lastReplyReview: reviews() }, { login: 'alice', bot: false, at: T1 }],
    ['PR: neither', 'pr', { lastReplyComment: comments(), lastReplyReview: reviews() }, null],
    ['PR: same second — the login sorting first, whichever is which', 'pr', { lastReplyComment: comments([T2, who('zed')]), lastReplyReview: reviews([T2, who('amy')]) }, { login: 'amy', bot: false, at: T2 }],
    // not read: the reader did not ask, or the answer has a shape this client does not know
    ['the reader did not ask', 'issue', {}, 'not read'],
    ['comment list null', 'issue', { lastReplyComment: null }, 'not read'],
    ['nodes not a list', 'issue', { lastReplyComment: { nodes: null } }, 'not read'],
    ['two nodes where one was asked for', 'issue', { lastReplyComment: comments([T1, who('a')], [T2, who('b')]) }, 'not read'],
    ['a node that is null', 'issue', { lastReplyComment: { nodes: [null] } }, 'not read'],
    ['a time that is not a time', 'issue', { lastReplyComment: comments(['yesterday', who('alice')]) }, 'not read'],
    ['no time', 'issue', { lastReplyComment: { nodes: [{ author: who('alice') }] } }, 'not read'],
    ['an author without login', 'issue', { lastReplyComment: { nodes: [{ createdAt: T1, author: { __typename: 'User' } }] } }, 'not read'],
    ['an author without type', 'issue', { lastReplyComment: { nodes: [{ createdAt: T1, author: { login: 'alice' } }] } }, 'not read'],
    ['the author missing altogether (not null)', 'issue', { lastReplyComment: { nodes: [{ createdAt: T1 }] } }, 'not read'],
    ['PR: the review list missing', 'pr', { lastReplyComment: comments([T1, who('alice')]) }, 'not read'],
    ['PR: the review list unreadable', 'pr', { lastReplyComment: comments([T1, who('alice')]), lastReplyReview: { nodes: [{ submittedAt: null, author: who('bob') }] } }, 'not read'],
    ['PR: a review time under the comment key is not a review time', 'pr', { lastReplyComment: comments(), lastReplyReview: comments([T2, who('bob')]) as any }, 'not read'],
  ];
  for (const [name, kind, fields, want] of rows)
    it(name, () => {
      const got = readLastReply(fields, kind, 42);
      if (want === 'not read') expect(got).toBeNull();
      else expect(got).toEqual({ lastReply: want, lastReplyAt: 42 });
    });
});

// =====================================================================================
// 2. two sources hold the item
// =====================================================================================

describe('two sources hold the same item (mergeSnapshots)', () => {
  const ALICE: LastReply = { login: 'alice', bot: false, at: T1 };
  const BOB: LastReply = { login: 'bob', bot: false, at: T2 };
  const snap = (key: string, it: Item): SourceSnapshot => ({ sourceKey: key, fetchedAt: 1, items: [{ ...it, sources: [key] }] });
  const copy = (extra: Partial<Item>) => item('o/r', 1, extra);
  const rows: [string, Partial<Item>, Partial<Item>, Partial<Item>][] = [
    ['one read, one never read: the read one, whichever is newer by updatedAt', { lastReply: ALICE, lastReplyAt: 5, updatedAt: T1 }, { updatedAt: T3 }, { lastReply: ALICE, lastReplyAt: 5 }],
    ['one read "nobody", one never read: nobody (read), not unknown', { lastReply: null, lastReplyAt: 5 }, {}, { lastReply: null, lastReplyAt: 5 }],
    ['both read at different times: the later read', { lastReply: BOB, lastReplyAt: 5 }, { lastReply: ALICE, lastReplyAt: 9 }, { lastReply: ALICE, lastReplyAt: 9 }],
    ['the later read says nobody (a comment deleted): nobody', { lastReply: BOB, lastReplyAt: 5 }, { lastReply: null, lastReplyAt: 9 }, { lastReply: null, lastReplyAt: 9 }],
    ['both read in one round: the later reply', { lastReply: ALICE, lastReplyAt: 5 }, { lastReply: BOB, lastReplyAt: 5 }, { lastReply: BOB, lastReplyAt: 5 }],
    ['both read in one round, one says nobody: the reply', { lastReply: null, lastReplyAt: 5 }, { lastReply: ALICE, lastReplyAt: 5 }, { lastReply: ALICE, lastReplyAt: 5 }],
    ['a reply time without a read time is not read', { lastReply: ALICE }, { lastReply: BOB, lastReplyAt: 3 }, { lastReply: BOB, lastReplyAt: 3 }],
  ];
  for (const [name, a, b, want] of rows)
    for (const order of ['a first', 'b first'] as const)
      it(`${name} (${order})`, () => {
        const sa = snap('repo:o/r', copy(a));
        const sb = snap('project:org/o/1', copy(b));
        const merged = mergeSnapshots(order === 'a first' ? [sa, sb] : [sb, sa], null).items;
        expect(merged).toHaveLength(1);
        expect({ lastReply: merged[0].lastReply, lastReplyAt: merged[0].lastReplyAt }).toEqual(want);
      });
  it('neither read: the merged item has no last reply at all (shown as not read)', () => {
    const merged = mergeSnapshots([snap('repo:o/r', copy({})), snap('project:org/o/1', copy({}))], null).items[0];
    expect('lastReply' in merged).toBe(false);
    expect('lastReplyAt' in merged).toBe(false);
  });
});

// =====================================================================================
// 3. the readers against the fake GitHub
// =====================================================================================

const PROJECT_URL = 'https://github.com/orgs/GigleAI/projects/11';
const REPO = 'GigleAI/cavil-loop';
const key = (n: number) => `gigleai/cavil-loop#${n}`;
const raw = loadCavilRepoIssues();
const openIssues = raw.filter((i: any) => i.state === 'open' && !i.pull_request).map((i: any) => i.number as number);
const openPrs = raw.filter((i: any) => i.state === 'open' && i.pull_request).map((i: any) => i.number as number);
const closedIssues = raw.filter((i: any) => i.state === 'closed' && !i.pull_request).map((i: any) => i.number as number);

let fake: FakeGitHub;
afterEach(async () => {
  await fake?.close();
});

describe('the readers bring the same last reply (the board, the repository list, the one-item re-read)', () => {
  beforeEach(async () => {
    fake = await startFakeGitHub();
  });
  const client = () => new GitHubClient({ api: fake.api, web: fake.web }, FAKE_TOKEN);
  const of = (snap: SourceSnapshot, n: number) => snap.items.find((i) => i.key === key(n));
  const comment = (at: string, author: FakeComment['author']): FakeComment => ({ id: `IC_${at}`, url: '', createdAt: at, bodyHTML: '', author });
  const review = (state: string, at: string, author: FakeReview['author']): FakeReview => ({ id: `R_${at}`, url: '', state, submittedAt: state === 'PENDING' ? null : at, createdAt: at, bodyHTML: '', author, comments: { totalCount: 0, nodes: [] } });

  it('the recording still has what this test needs', () => {
    expect(openIssues.length).toBeGreaterThanOrEqual(3);
    expect(openPrs.length).toBeGreaterThanOrEqual(3);
  });

  it('one GitHub state, the same answer through each reader, stamped with that read\'s time', async () => {
    const [I_COMMENTED, I_BOT, I_NONE] = openIssues;
    const [P_REVIEW_LATER, P_COMMENT_LATER, P_PENDING_ONLY] = openPrs;
    const w = fake.state.w;
    w.comments.set(key(I_COMMENTED), [comment(T1, { login: 'first' }), comment(T2, { login: 'alice' })]);
    w.comments.set(key(I_BOT), [comment(T3, { login: 'loop[bot]', __typename: 'Bot' })]);
    w.comments.set(key(P_REVIEW_LATER), [comment(T1, { login: 'alice' })]);
    w.reviews.set(key(P_REVIEW_LATER), [review('APPROVED', T2, { login: 'bob' })]);
    w.comments.set(key(P_COMMENT_LATER), [comment(T3, null)]);
    w.reviews.set(key(P_COMMENT_LATER), [review('CHANGES_REQUESTED', T2, { login: 'bob' })]);
    // a review still being written is nobody's reply yet
    w.reviews.set(key(P_PENDING_ONLY), [review('PENDING', T3, { login: 'bob' })]);
    const want: [number, LastReply | null][] = [
      [I_COMMENTED, { login: 'alice', bot: false, at: T2 }],
      [I_BOT, { login: 'loop[bot]', bot: true, at: T3 }],
      [I_NONE, null],
      [P_REVIEW_LATER, { login: 'bob', bot: false, at: T2 }],
      [P_COMMENT_LATER, { login: null, bot: false, at: T3 }],
      [P_PENDING_ONLY, null],
    ];
    const board = await fetchProject(client(), parseSource(PROJECT_URL) as Extract<SourceConfig, { kind: 'project' }>, 111);
    const repo = await fetchRepo(client(), parseSource(REPO) as Extract<SourceConfig, { kind: 'repo' }>, 222);
    let onBoard = 0;
    for (const [n, reply] of want) {
      const fresh = await fetchItem(client(), REPO, n, 333);
      const again = of(applyFreshItem([repo], fresh)[0], n)!;
      // the repository list and the re-read carry every one of them
      expect({ lastReply: of(repo, n)!.lastReply, lastReplyAt: of(repo, n)!.lastReplyAt }, `repository #${n}`).toEqual({ lastReply: reply, lastReplyAt: 222 });
      expect({ lastReply: again.lastReply, lastReplyAt: again.lastReplyAt }, `re-read #${n}`).toEqual({ lastReply: reply, lastReplyAt: 333 });
      // the board carries those on it
      const b = of(board, n);
      if (b) {
        onBoard++;
        expect({ lastReply: b.lastReply, lastReplyAt: b.lastReplyAt }, `board #${n}`).toEqual({ lastReply: reply, lastReplyAt: 111 });
      }
    }
    // the board part really compared something
    expect(onBoard).toBeGreaterThan(0);
    // the board and the repository together: the later read (the repository's) wins
    const merged = mergeSnapshots([board, repo], null).items.find((i) => i.key === key(I_COMMENTED))!;
    expect(merged.lastReplyAt).toBe(222);
  });

  it('a closed repository item the batch does not read has no last reply (not read), one it reads has one', async () => {
    const repo = await fetchRepo(client(), parseSource(REPO) as Extract<SourceConfig, { kind: 'repo' }>, 222);
    const closed = repo.items.filter((it) => it.kind === 'issue' && it.state !== 'open' && closedIssues.includes(it.number));
    const opened = repo.items.filter((it) => it.state === 'open');
    expect(opened.length).toBeGreaterThan(0);
    for (const it of opened) expect(it.lastReplyAt, `open #${it.number}`).toBe(222);
    // closed ones without relations or the pending label are never in the batch: absent, never null
    const unread = closed.filter((it) => it.lastReplyAt === undefined);
    expect(unread.length).toBeGreaterThan(0);
    for (const it of unread) expect('lastReply' in it).toBe(false);
  });

  it('a closed repository item that still waits on a person (the pending label) is read, and shows its last reply', async () => {
    // PR #886 review round 1 problem 1: "closed" alone does not mean "not read"
    const LABEL = 'pending/human';
    const target = fake.state.repos.get('gigleai/cavil-loop')!.find((i: any) => i.state === 'closed' && !i.pull_request)!;
    expect(target).toBeTruthy();
    target.labels = [...target.labels.filter((l: any) => (l.name ?? l) !== LABEL), { name: LABEL, color: 'ededed' }];
    fake.state.w.comments.set(key(target.number), [comment(T2, { login: 'alice' })]);
    const repo = await fetchRepo(client(), parseSource(REPO) as Extract<SourceConfig, { kind: 'repo' }>, 222, 100, '', LABEL);
    const it = of(repo, target.number)!;
    expect(it.state).not.toBe('open');
    expect({ lastReply: it.lastReply, lastReplyAt: it.lastReplyAt }).toEqual({ lastReply: { login: 'alice', bot: false, at: T2 }, lastReplyAt: 222 });
  });

  it('a GitHub answer in a shape this client does not know leaves the item not read — never "nobody"', async () => {
    const [n] = openIssues;
    // the fake's live answer, with the last-reply list broken afterwards
    const fresh = await fetchItem(client(), REPO, n, 333);
    (fresh.content as any).lastReplyComment = { nodes: [{ createdAt: 'not a time', author: { __typename: 'User', login: 'x' } }] };
    const repo = await fetchRepo(client(), parseSource(REPO) as Extract<SourceConfig, { kind: 'repo' }>, 222);
    const again = of(applyFreshItem([repo], fresh)[0], n)!;
    expect(again.lastReply).toBeUndefined();
    expect(again.lastReplyAt).toBeUndefined();
    // the same item from the healthy repository read did carry one
    expect(of(repo, n)!.lastReplyAt).toBe(222);
  });
});
