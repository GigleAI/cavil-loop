// GitHub#429: what an open issue (GitHub#526: or pull request — the daemon takes a registration on
// either) waits for according to the loop's own registration — the hidden
// `<!-- agent-blocked-by: #12 owner/repo#34 resume=… -->` comment the daemon goes by — so the
// dependency graph can draw it next to GitHub's own "Blocked by". Read-only: nothing is written.
//
// Which comment counts is the daemon's rule (scripts/_lib.sh `blocked_mark_pick`), with one
// documented gap: the client does not know the loop's own account, so only the author's standing in
// the repository (owner / member / collaborator) admits a registration. Both implementations run the
// same cases with the same expected answers (tests/fixtures/blocked-marks.json): the shell test and
// test/unit/loop-blocked.test.ts. Change one, change the other.
//
// Read whole or not at all, like the relations: a page that cannot be read fails the source read
// (its previous snapshot stays); nothing half-read is ever stored.

import { parseStateReason } from '../shared/stateTone';
import { itemKey } from '../shared/sources';
import type { Item, LoopBlocked, RelatedIssue } from '../shared/types';
import { GitHubClient, GitHubError } from './github';
import { t } from '../shared/i18n';
import { LOOP_BLOCKED_BATCH_QUERY, LOOP_BLOCKED_MORE_QUERY, LOOP_END_QUERY, LOOP_NOTICE_QUERY } from './queries';
import { fetchNodesBatch } from './relations';
import { countingMarks, noticeVerdict, parseMark, type LabelTurn, type MarkComment, type MarkEnd, type NoticeVerdict } from '../shared/blocked';

/** pages (100 each) of one issue's comments / label removals before giving up */
const MAX_PAGES = 50;

// GitHub#434: the rule itself is shared with "等前置…" (src/shared/blocked.ts): one implementation
export type { MarkComment, MarkEnd } from '../shared/blocked';

/**
 * The prerequisites the counting registration names, or [] when none counts.
 * `since`: when the waiting label was last removed ('' = never); a registration must be strictly later.
 * `self`: the issue's own repository, lower-cased (a registration naming it in full means "this repository").
 */
export function pickLoopMark(comments: MarkComment[], since: string, self: string): MarkEnd[] {
  const last = countingMarks(comments, since).pop();
  return last ? parseMark(last.body, self).ends : [];
}

interface GqlPage<T> {
  pageInfo: { hasPreviousPage: boolean; startCursor: string | null };
  nodes: (T | null)[];
}
interface GqlComment {
  databaseId: number;
  body: string;
  createdAt: string;
  authorAssociation: string;
}
interface GqlUnlabeled {
  __typename: string;
  createdAt?: string;
  label?: { name: string } | null;
}
interface GqlLoopNode {
  __typename?: string;
  id?: string;
  comments?: GqlPage<GqlComment> | null;
  timelineItems?: GqlPage<GqlUnlabeled> | null;
}

const whole = <T,>(p: GqlPage<T> | null | undefined, what: string): GqlPage<T> => {
  if (!p || !Array.isArray(p.nodes) || !p.pageInfo) throw new GitHubError('graphql', t('{item} 的前置登记没有读全', { item: what }));
  if (p.pageInfo.hasPreviousPage && !p.pageInfo.startCursor) throw new GitHubError('graphql', t('{item} 的前置登记分页缺少游标', { item: what }));
  return p;
};

/** One issue's registration, from the first (newest) pages the batch brought; older pages read as needed. */
async function readOne(client: GitHubClient, it: Item, node: GqlLoopNode, label: string): Promise<{ comments: MarkComment[]; since: string }> {
  // the item, as the messages below name it
  const what = `${it.repo}#${it.number}`;
  // 1. when the waiting label was last removed: newest page first, walking back until found
  let events = whole(node.timelineItems, what);
  let since: string | null = null;
  for (let page = 0; ; page++) {
    for (let i = events.nodes.length - 1; i >= 0 && since === null; i--) {
      const e = events.nodes[i];
      if (e?.__typename === 'UnlabeledEvent' && e.label?.name === label) {
        if (!e.createdAt) throw new GitHubError('graphql', t('{item} 的前置登记：摘标签记录缺少时间', { item: what }));
        since = e.createdAt;
      }
    }
    if (since !== null || !events.pageInfo.hasPreviousPage) break;
    if (page >= MAX_PAGES) throw new GitHubError('http', t('{item} 的前置登记：标签记录分页超过 {n} 页，已停止', { item: what, n: MAX_PAGES }));
    const more = await client.graphql<{ node: GqlLoopNode | null }>(LOOP_BLOCKED_MORE_QUERY, { id: it.nodeId, comments: false, commentsBefore: null, events: true, eventsBefore: events.pageInfo.startCursor });
    events = whole(more.node?.timelineItems, what);
  }
  const from = since ?? '';
  // 2. the comments: newest page first, walking back until a page reaches back to `from` (older ones cannot count)
  let page = whole(node.comments, what);
  const all: MarkComment[] = [];
  for (let n = 0; ; n++) {
    for (const c of page.nodes) {
      if (!c) throw new GitHubError('graphql', t('{item} 的前置登记：有评论没有读到', { item: what }));
      all.push({ id: c.databaseId, body: c.body ?? '', createdAt: c.createdAt ?? '', authorAssociation: c.authorAssociation ?? '' });
    }
    const oldest = page.nodes[0]?.createdAt ?? '';
    if (!page.pageInfo.hasPreviousPage || (from !== '' && oldest !== '' && oldest <= from)) break;
    if (n >= MAX_PAGES) throw new GitHubError('http', t('{item} 的前置登记：评论分页超过 {n} 页，已停止', { item: what, n: MAX_PAGES }));
    const more = await client.graphql<{ node: GqlLoopNode | null }>(LOOP_BLOCKED_MORE_QUERY, { id: it.nodeId, comments: true, commentsBefore: page.pageInfo.startCursor, events: false, eventsBefore: null });
    page = whole(more.node?.comments, what);
  }
  return { comments: all, since: from };
}

/**
 * GitHub#904: notice or stop, for an item carrying both labels. Unlike the registration itself, a failure
 * here does not fail the source: the card then says it could not tell, which is the truth.
 */
async function readNotice(client: GitHubClient, it: Item, human: string, comments: MarkComment[], since: string): Promise<NoticeVerdict> {
  const what = `${it.repo}#${it.number}`;
  const turns: LabelTurn[] = [];
  try {
    let before: string | null = null;
    for (let n = 0; n < MAX_PAGES; n++) {
      const got: { node: { timelineItems?: GqlPage<GqlUnlabeled & { id?: string }> | null } | null } = await client.graphql(LOOP_NOTICE_QUERY, { id: it.nodeId, before });
      const page = whole(got.node?.timelineItems, what);
      const here = page.nodes.filter((e) => e?.label?.name === human).map((e): LabelTurn => ({ event: e!.__typename === 'LabeledEvent' ? 'labeled' : 'unlabeled', id: e!.id ?? '' }));
      turns.unshift(...here);
      // only the label's latest change matters
      if (turns.length || !page.pageInfo.hasPreviousPage) return noticeVerdict(turns, comments, since);
      before = page.pageInfo.startCursor;
    }
  } catch (e) {
    if (!(e instanceof GitHubError)) throw e;
  }
  return 'unknown';
}

interface GqlEnd {
  __typename: 'Issue' | 'PullRequest';
  number: number;
  title: string;
  url: string;
  state: string;
  stateReason?: string | null;
  merged?: boolean;
  isDraft?: boolean | null;
  repository: { nameWithOwner: string };
}

/** One prerequisite's title and state; null = GitHub says this account cannot see it (or it is gone). */
async function readEnd(client: GitHubClient, repo: string, number: number): Promise<RelatedIssue | null> {
  const [owner, name] = repo.split('/');
  let data: { repository: { issueOrPullRequest: GqlEnd | null } | null };
  try {
    data = await client.graphql(LOOP_END_QUERY, { owner, name, number });
  } catch (e) {
    // only "not there / not visible" is an answer; anything else fails the read
    if (e instanceof GitHubError && e.kind === 'graphql' && (e.meta.gqlTypes as string[] | undefined)?.length && (e.meta.gqlTypes as string[]).every((t) => t === 'NOT_FOUND')) return null;
    throw e;
  }
  const c = data.repository?.issueOrPullRequest;
  if (!c) return null;
  const r = c.repository.nameWithOwner;
  const pr = c.__typename === 'PullRequest';
  return {
    key: itemKey(r, c.number),
    repo: r,
    number: c.number,
    title: c.title ?? '',
    url: c.url ?? '',
    state: pr && c.merged ? 'merged' : c.state === 'OPEN' ? 'open' : 'closed',
    stateReason: pr ? null : parseStateReason(c.stateReason),
    ...(pr ? { kind: 'pr' as const, isDraft: typeof c.isDraft === 'boolean' ? c.isDraft : null } : {}),
  };
}

const asRelated = (x: Item): RelatedIssue => ({
  key: x.key,
  repo: x.repo,
  number: x.number,
  title: x.title,
  url: x.url,
  state: x.state,
  stateReason: x.stateReason,
  ...(x.kind === 'pr' ? { kind: 'pr' as const, isDraft: x.isDraft } : {}),
});

/**
 * GitHub#569: the waiting label setting — one name for every repository, or the name for each repository
 * (shared/repoLabels.ts `handBackFor(…).blocked`): the items of one read can come from several repositories.
 */
export type LabelFor = string | LoopNames | ((repo: string) => string | LoopNames);
/** GitHub#904: the waiting label together with the "等人处理" one; a bare name = the second is not asked about */
export interface LoopNames {
  blocked: string;
  human: string;
}
export const namesAt = (l: LabelFor, repo: string): LoopNames => {
  const x = typeof l === 'function' ? l(repo) : l;
  return typeof x === 'string' ? { blocked: x, human: '' } : x;
};
export const labelAt = (l: LabelFor, repo: string): string => namesAt(l, repo).blocked;

/** GitHub#904: does `it` wait and carry the "等人处理" label too? (what its notice is read for) */
const noticeCandidate = (it: Item, n: LoopNames): boolean => n.human !== '' && loopCandidate(it, n.blocked) && it.labels.some((l) => l.name === n.human);

/** Does `it` get its registration read under this setting? (open issue or pull request carrying the label; GitHub#526: PRs too) */
export function loopCandidate(it: Item, label: string): boolean {
  return label !== '' && it.state === 'open' && it.labels.some((l) => l.name === label);
}

/** The GraphQL type a node read for `it` must have. */
const nodeType = (it: Item) => (it.kind === 'pr' ? 'PullRequest' : 'Issue');

/**
 * Fill `loopBlocked` on every item of `items` (one source's read, or one re-read item) under the
 * label setting `label`. '' = off: nothing is read, nothing is set. Requests go out only for open
 * issues and pull requests carrying the label; every other item is known to wait for nothing. Throws when any page
 * cannot be read — the caller then has nothing to store.
 */
export async function readLoopBlocked(
  client: GitHubClient,
  items: Item[],
  label: LabelFor,
  /** GitHub#808: items of the same read already in hand (a page read before this one): a prerequisite among them is not read again */
  context: Item[] = [],
): Promise<void> {
  if (label === '') return;
  // GitHub#807: the log's stage (the batches are its pages)
  client = client.tagged({ stage: 'loop-blocked', page: undefined, item: undefined });
  const wanted = items.filter((it) => loopCandidate(it, labelAt(label, it.repo)));
  const missingId = wanted.find((it) => !it.nodeId);
  if (missingId) throw new GitHubError('http', t('{item} 缺少读前置登记要用的 id', { item: `${missingId.repo}#${missingId.number}` }));
  const nodes = wanted.length ? await fetchNodesBatch<GqlLoopNode>(client, LOOP_BLOCKED_BATCH_QUERY, wanted.map((it) => it.nodeId)) : [];
  const known = new Map([...context, ...items].map((it) => [it.key, it]));
  const ends = new Map<string, RelatedIssue | null>();
  const result = new Map<string, Omit<LoopBlocked, 'label'>>();
  for (let i = 0; i < wanted.length; i++) {
    const it = wanted[i];
    const node = nodes[i];
    if (!node || node.__typename !== nodeType(it)) throw new GitHubError('graphql', t('{item} 的前置登记没有读到', { item: `${it.repo}#${it.number}` }));
    const names = namesAt(label, it.repo);
    const { comments, since } = await readOne(client, it, node, names.blocked);
    const marks = pickLoopMark(comments, since, it.repo.toLowerCase());
    const newest = countingMarks(comments, since).pop();
    const nb = newest ? parseMark(newest.body, it.repo).notBefore : null;
    const out: RelatedIssue[] = [];
    for (const m of marks) {
      const repo = m.r === '' ? it.repo : m.r;
      const key = itemKey(repo, m.n);
      if (key === it.key) continue;
      if (!ends.has(key)) {
        const local = known.get(key);
        ends.set(key, local ? asRelated(local) : await readEnd(client, repo, m.n));
      }
      const end = ends.get(key);
      if (end) out.push(end);
    }
    result.set(it.key, {
      ends: out,
      ...(nb && 'at' in nb ? { notBefore: nb.at } : {}),
      ...(noticeCandidate(it, names) ? { notice: { human: names.human, verdict: await readNotice(client, it, names.human, comments, since) } } : {}),
    });
  }
  // only once everything is in: nothing half-read lands on the items
  for (const it of items) {
    const l = labelAt(label, it.repo);
    if (l !== '') it.loopBlocked = { label: l, ...(result.get(it.key) ?? { ends: [] }) };
  }
}

/**
 * Is every item's registration known under this setting? (false: read under another setting, or
 * before #429 — or, for a pull request, before #526: such a snapshot is read in full once)
 */
export function loopKnown(items: Item[], label: LabelFor): boolean {
  return items.every((it) => {
    const n = namesAt(label, it.repo);
    // GitHub#904: one with both labels needs its notice read too (a cache from before has none: read in full once)
    return !n.blocked || (it.loopBlocked?.label === n.blocked && (!noticeCandidate(it, n) || it.loopBlocked.notice?.human === n.human));
  });
}
