// Read one source (a Project or a repository) completely, or throw.
// The snapshot returned is all-or-nothing: a failure on any page throws, never a partial list.
// GitHub#808: each page's items are handed out (`onPage`) as soon as they are complete, so the caller
// can show them before the read ends; a page only adds and updates — dropping an item needs the
// whole read (what a page does not list says nothing).

import { parseStateReason } from '../shared/stateTone';
import type { Item, ItemState, Iteration, LinkedPr, ProjectMembership, ProjectMeta, SavedView, SourceConfig, SourceSnapshot, ViewField } from '../shared/types';
import { itemKey } from '../shared/sources';
import { GitHubClient, GitHubError, type LogStage } from './github';
import { t } from '../shared/i18n';
import { ISSUE_RELATIONS_BATCH_QUERY, PROJECT_ITEMS_QUERY } from './queries';
import { bodyIssueRefs } from './prNest';
import { completeRelations, fetchNodesBatch, noRelations, readRelations, RELATION_BATCH_SIZE, relationsKnown, type GqlRelationFields } from './relations';
import { readViewerTies, type GqlViewerFields } from './viewerTies';
import { readLastReply, type GqlLastReplyFields } from './lastReply';
import { loopKnown, readLoopBlocked, type LabelFor } from './loopBlocked';
import { hasLabel } from './pending';
import { markOf, newerPart, type PartMark } from './landing';

export const STATUS_FIELD_NAME = 'Status';

/**
 * GitHub#808: one page of a source's read, its items complete (relations, how the signed-in account
 * stands to them, the loop's registrations).
 */
export interface SourcePage {
  items: Item[];
  /** the order its request went out in (larger = later): the same round's two copies of one item are told apart by it */
  sent: number;
  /** a board's metadata (every page of a board's full read carries it) */
  project?: ProjectMeta;
}
export type PageSink = (page: SourcePage) => void;

let sentSeq = 0;
/** GitHub#808: the next request's place in the order the reads' requests go out in (`SourcePage.sent`) */
export function nextSent(): number {
  return ++sentSeq;
}
export const REPO_RECENT_DAYS = 14;
/**
 * GitHub#718: a repository source reads its whole history (every issue / PR, open or closed) at least
 * this often; in between, its full reads ask only for the open, recent and closed pending ones and keep
 * the older closed items of the previous snapshot. The history read is what drops an old item deleted
 * or transferred on GitHub (nothing else lists it), so such an item can linger up to this long.
 */
export const REPO_HISTORY_EVERY_MS = 60 * 60_000;
const MAX_PROJECT_PAGES = 200;

interface GqlIteration {
  id: string;
  title: string;
  startDate: string;
  duration: number;
}
interface GqlField {
  __typename: string;
  id?: string;
  name?: string;
  configuration?: { iterations: GqlIteration[]; completedIterations: GqlIteration[] };
  options?: { id: string; name: string }[];
}
export interface GqlFieldValue {
  __typename: string;
  iterationId?: string;
  title?: string;
  startDate?: string;
  duration?: number;
  optionId?: string;
  name?: string;
  field?: { id?: string; name?: string };
}
export interface GqlContent extends GqlRelationFields, GqlViewerFields, GqlLastReplyFields {
  __typename: 'Issue' | 'PullRequest' | 'DraftIssue';
  number?: number;
  title?: string;
  url?: string;
  state?: string;
  stateReason?: string | null;
  merged?: boolean;
  isDraft?: boolean | null;
  updatedAt?: string;
  repository?: { nameWithOwner: string };
  labels?: { nodes: { name: string; color: string }[] };
  assignees?: { nodes: { login: string }[] };
  milestone?: { number: number; title: string; dueOn: string | null } | null;
  author?: { __typename?: string; login: string } | null;
  subIssuesSummary?: { total: number; completed: number } | null;
  /** pull requests only: the description (GitHub#275: which issues it names) */
  body?: string | null;
  closedByPullRequestsReferences?: {
    nodes: { number: number; url: string; state: string; merged: boolean; repository: { nameWithOwner: string } }[];
  } | null;
}
type GqlViewField = { name?: string; dataType?: string } | null;
interface GqlView {
  number: number;
  name: string;
  layout: string;
  filter: string | null;
  groupByFields?: { nodes: GqlViewField[] } | null;
  verticalGroupByFields?: { nodes: GqlViewField[] } | null;
  sortByFields?: { nodes: { direction: string; field: GqlViewField }[] } | null;
  fields?: { nodes: GqlViewField[] } | null;
}
interface GqlProject {
  id: string;
  title: string;
  url: string;
  viewerCanUpdate?: boolean;
  fields: { nodes: GqlField[] };
  views?: { nodes: GqlView[] } | null;
  items: {
    totalCount: number;
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: { id: string; isArchived: boolean; updatedAt?: string; fieldValues: { nodes: GqlFieldValue[] }; content: GqlContent | null }[];
  };
}
type GqlProjectResponse = {
  organization?: { projectV2: GqlProject | null } | null;
  user?: { projectV2: GqlProject | null } | null;
};

function viewFields(nodes: GqlViewField[] | undefined): ViewField[] {
  return (nodes ?? []).filter((f): f is { name: string; dataType: string } => Boolean(f?.name && f.dataType)).map((f) => ({ name: f.name, dataType: f.dataType }));
}

function toSavedView(v: GqlView): SavedView {
  return {
    number: v.number,
    name: v.name,
    layout: v.layout,
    filter: v.filter ?? '',
    groupBy: viewFields(v.groupByFields?.nodes),
    verticalGroupBy: viewFields(v.verticalGroupByFields?.nodes),
    sortBy: (v.sortByFields?.nodes ?? [])
      .filter((s) => s.field?.name && s.field.dataType)
      .map((s) => ({ field: { name: s.field!.name!, dataType: s.field!.dataType! }, direction: s.direction === 'ASC' ? 'ASC' : 'DESC' })),
    fields: viewFields(v.fields?.nodes),
  };
}

function linkedPrs(c: GqlContent): LinkedPr[] {
  return (c.closedByPullRequestsReferences?.nodes ?? []).map((pr) => {
    const state: ItemState = pr.merged ? 'merged' : pr.state === 'OPEN' ? 'open' : 'closed';
    return { key: itemKey(pr.repository.nameWithOwner, pr.number), repo: pr.repository.nameWithOwner, number: pr.number, url: pr.url, state };
  });
}

function subIssues(s: { total: number; completed: number } | null | undefined): Item['subIssues'] {
  return s && s.total > 0 ? { total: s.total, completed: s.completed } : null;
}

function contentState(c: GqlContent): Item['state'] {
  if (c.__typename === 'PullRequest' && c.merged) return 'merged';
  return c.state === 'OPEN' ? 'open' : 'closed';
}

/** One Project item's iteration / status, read with that Project's own field ids. */
export function readMembership(
  meta: ProjectMeta,
  itemId: string,
  values: GqlFieldValue[],
  /** GitHub#545: the Project item's own updatedAt, when the read asked for it */
  itemUpdatedAt?: string,
): ProjectMembership {
  let iteration: Iteration | null = null;
  let status: string | null = null;
  for (const v of values) {
    if (v.__typename === 'ProjectV2ItemFieldIterationValue' && v.field?.id === meta.iterationFieldId && v.iterationId) {
      iteration = { id: v.iterationId, title: v.title ?? '', startDate: v.startDate ?? '', duration: v.duration ?? 0 };
    } else if (v.__typename === 'ProjectV2ItemFieldSingleSelectValue' && v.field?.id === meta.statusFieldId) {
      status = v.name ?? null;
    }
  }
  return { projectKey: meta.key, projectTitle: meta.title, itemId, iteration, status, ...(typeof itemUpdatedAt === 'string' && itemUpdatedAt ? { itemUpdatedAt } : {}) };
}

/**
 * An issue / PR as GraphQL returns it → the board's item (memberships filled by the caller).
 * Relations (GitHub#349) are taken only when `c` carries them whole — see `readRelations`; the
 * readers below call `completeRelations` first, and a source read refuses an issue without them.
 */
export function contentToItem(c: GqlContent, projects: ProjectMembership[], sources: string[], readAt?: number): Item | null {
  if (c.__typename === 'DraftIssue' || !c.repository || c.number == null) return null;
  const repo = c.repository.nameWithOwner;
  // a pull request has no parent, sub-issues or blocking relations on GitHub: known-empty
  const relations = c.__typename === 'PullRequest' ? noRelations() : readRelations(c);
  // GitHub#373: taken only from a read that says when it went out (the time is what a merge goes by)
  const ties = readAt !== undefined ? readViewerTies(c, c.__typename === 'PullRequest' ? 'pr' : 'issue', readAt) : null;
  // GitHub#885: the same — and the same reader as the repository batch
  const reply = readAt !== undefined ? readLastReply(c, c.__typename === 'PullRequest' ? 'pr' : 'issue', readAt) : null;
  return {
    key: itemKey(repo, c.number),
    nodeId: c.id ?? '',
    repo,
    number: c.number,
    title: c.title ?? '',
    url: c.url ?? '',
    kind: c.__typename === 'PullRequest' ? 'pr' : 'issue',
    state: contentState(c),
    stateReason: c.__typename === 'Issue' ? parseStateReason(c.stateReason) : null,
    isDraft: c.__typename === 'PullRequest' && typeof c.isDraft === 'boolean' ? c.isDraft : null,
    updatedAt: c.updatedAt ?? '',
    labels: c.labels?.nodes.map((l) => ({ name: l.name, color: l.color })) ?? [],
    assignees: c.assignees?.nodes.map((a) => a.login) ?? [],
    milestone: c.milestone ? { title: c.milestone.title, dueOn: c.milestone.dueOn } : null,
    author: c.author?.login ?? null,
    ...(c.author?.__typename === 'Bot' ? { authorBot: true as const } : {}),
    parent: c.parent ? itemKey(c.parent.repository.nameWithOwner, c.parent.number) : null,
    subIssues: subIssues(c.subIssuesSummary),
    // a pull request has no "linked pull requests" of its own: known-empty, not unknown
    linkedPrs: c.__typename === 'Issue' ? linkedPrs(c) : [],
    ...(c.__typename === 'PullRequest' ? { refIssues: bodyIssueRefs(c.body, repo, c.number) } : {}),
    ...(relations ? { relations, ...(readAt !== undefined ? { relationsAt: readAt } : {}) } : {}),
    ...(ties ?? {}),
    ...(reply ?? {}),
    projects,
    sources,
  };
}

/**
 * GitHub#349: `c` with its relation lists read to the last page (no request when none is cut),
 * for every reader of GraphQL content. Throws when a later page cannot be read.
 */
export function withRelations(client: GitHubClient, c: GqlContent): Promise<GqlContent> {
  if (c.__typename !== 'Issue' || !c.repository || c.number == null) return Promise.resolve(c);
  return completeRelations(client, c, `${c.repository.nameWithOwner}#${c.number}`);
}

export async function fetchProject(
  client: GitHubClient,
  src: Extract<SourceConfig, { kind: 'project' }>,
  now: number,
  /** GitHub#429: the "waiting for a prerequisite" label setting; '' = the loop's registrations are not read */
  loopLabel: LabelFor = '',
  /** GitHub#545: GitHub's clock at the start of this round (null = not known: no read of changes can start from this snapshot) */
  serverAt: number | null = null,
  /** GitHub#808: each page's items, once complete */
  onPage?: PageSink,
): Promise<SourceSnapshot> {
  let after: string | null = null;
  const boardItemIds: string[] = [];
  let meta: ProjectMeta | null = null;
  const items = new Map<string, Item>();
  for (let page = 0; ; page++) {
    if (page >= MAX_PROJECT_PAGES) throw new GitHubError('http', t('Project 分页超过 {max} 页，已停止', { max: MAX_PROJECT_PAGES }));
    // GitHub#807: the board's page, for the log (an item's relation pages tag their own)
    const pageClient = client.tagged({ stage: 'board-items', page: page + 1 });
    const sent = nextSent();
    const data: GqlProjectResponse = await pageClient.graphql<GqlProjectResponse>(PROJECT_ITEMS_QUERY, {
      owner: src.owner,
      number: src.number,
      after,
      isOrg: src.ownerType === 'org',
    });
    const p = (src.ownerType === 'org' ? data.organization : data.user)?.projectV2;
    if (!p) {
      const missing = new GitHubError('graphql', t('找不到 Project：{url}（不存在，或当前账号没有权限）', { url: src.url }));
      missing.meta.gqlTypes = ['NOT_FOUND'];
      throw missing;
    }
    if (!meta) {
      const iterField = p.fields.nodes.find((f) => f.__typename === 'ProjectV2IterationField');
      const statusField = p.fields.nodes.find(
        (f) => f.__typename === 'ProjectV2SingleSelectField' && f.name === STATUS_FIELD_NAME,
      );
      const iterations: Iteration[] = iterField?.configuration
        ? [...iterField.configuration.completedIterations, ...iterField.configuration.iterations].map((i) => ({
            id: i.id,
            title: i.title,
            startDate: i.startDate,
            duration: i.duration,
          }))
        : [];
      meta = {
        key: src.key,
        title: p.title,
        url: p.url,
        projectId: p.id,
        // not answered = not known to be writable: the write entries stay grey
        viewerCanUpdate: p.viewerCanUpdate === true,
        iterationFieldId: iterField?.id ?? null,
        statusFieldId: statusField?.id ?? null,
        statusOptionIds: statusField?.options?.map((o) => ({ id: o.id, name: o.name })) ?? [],
        hasIterationField: Boolean(iterField),
        iterations,
        statusOptions: statusField?.options?.map((o) => o.name) ?? [],
        views: (p.views?.nodes ?? []).map(toSavedView),
      };
    }
    const pageItems: Item[] = [];
    for (const node of p.items.nodes) {
      boardItemIds.push(node.id);
      if (node.isArchived || !node.content) continue;
      // GitHub#349: the relations belong to the same snapshot — a list that cannot be read to
      // its end fails this source's read (the previous snapshot stays), it is never stored short
      const c = await withRelations(pageClient, node.content);
      const it = contentToItem(c, [readMembership(meta, node.id, node.fieldValues.nodes, node.updatedAt)], [src.key], now);
      if (it && !it.relations) throw new GitHubError('graphql', t('{item} 的关系没有读全', { item: `${it.repo}#${it.number}` }));
      if (!it) continue;
      const kept = serverAt !== null ? { ...it, seenAt: serverAt } : it;
      items.set(kept.key, kept);
      pageItems.push(kept);
    }
    // GitHub#429: part of the same read — a failure fails the source (its previous snapshot stays).
    // GitHub#808: per page, so the page can be shown whole; a prerequisite on an earlier page is not read again
    await readLoopBlocked(client, pageItems, loopLabel, [...items.values()]);
    onPage?.({ items: pageItems, sent, project: meta });
    if (!p.items.pageInfo.hasNextPage) break;
    if (!p.items.pageInfo.endCursor) throw new GitHubError('graphql', t('Project 分页缺少游标'));
    after = p.items.pageInfo.endCursor;
  }
  return {
    sourceKey: src.key,
    fetchedAt: now,
    items: [...items.values()],
    project: meta!,
    boardItemIds,
    ...(serverAt !== null ? { syncedThrough: serverAt } : {}),
    lastRead: { kind: 'full', at: now },
    fullReadAt: now,
  };
}

interface RestIssue {
  number: number;
  node_id?: string;
  title: string;
  state: string;
  state_reason?: string | null;
  /** pull requests only */
  draft?: boolean;
  html_url: string;
  updated_at: string;
  labels: ({ name: string; color: string } | string)[];
  assignees?: { login: string }[] | null;
  milestone: { title: string; due_on: string | null } | null;
  pull_request?: { merged_at: string | null };
  user?: { login: string } | null;
  parent_issue_url?: string | null;
  sub_issues_summary?: { total: number; completed: number } | null;
  /** how many issues block this one / it blocks (open ones and all of them) */
  issue_dependencies_summary?: { total_blocked_by?: number; total_blocking?: number } | null;
  body?: string | null;
}

/**
 * GitHub#349: does this issue of the list have any relation to read? The list itself carries
 * the counts and the parent's address. An issue without the blocking counts in its answer is
 * read too: a count that is not there is not a zero.
 */
function hasRelations(r: RestIssue): boolean {
  if (r.pull_request) return false;
  const d = r.issue_dependencies_summary;
  if (!d || typeof d.total_blocked_by !== 'number' || typeof d.total_blocking !== 'number') return true;
  return d.total_blocked_by > 0 || d.total_blocking > 0 || (r.sub_issues_summary?.total ?? 0) > 0 || Boolean(r.parent_issue_url);
}

/** `https://api.github.com/repos/<o>/<r>/issues/<n>` -> item key */
function parentKey(url: string | null | undefined): string | null {
  const m = url?.match(/\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)$/);
  return m ? itemKey(`${m[1]}/${m[2]}`, Number(m[3])) : null;
}

function restToItem(repo: string, r: RestIssue, srcKey: string): Item {
  const key = itemKey(repo, r.number);
  return {
    key,
    nodeId: r.node_id ?? '',
    repo,
    number: r.number,
    title: r.title,
    url: r.html_url,
    kind: r.pull_request ? 'pr' : 'issue',
    state: r.pull_request?.merged_at ? 'merged' : r.state === 'open' ? 'open' : 'closed',
    stateReason: r.pull_request ? null : parseStateReason(r.state_reason),
    isDraft: r.pull_request && typeof r.draft === 'boolean' ? r.draft : null,
    updatedAt: r.updated_at,
    labels: r.labels.map((l) => (typeof l === 'string' ? { name: l, color: '' } : { name: l.name, color: l.color })),
    assignees: (r.assignees ?? []).map((a) => a.login),
    milestone: r.milestone ? { title: r.milestone.title, dueOn: r.milestone.due_on } : null,
    author: r.user?.login ?? null,
    parent: parentKey(r.parent_issue_url),
    subIssues: subIssues(r.sub_issues_summary),
    // the REST issue list does not say which pull requests are linked
    linkedPrs: r.pull_request ? [] : null,
    ...(r.pull_request ? { refIssues: bodyIssueRefs(r.body, repo, r.number) } : {}),
    projects: [],
    sources: [srcKey],
  };
}

/**
 * GitHub#462: the closed items carrying `label`, as one REST list. A name GitHub's `labels` parameter
 * can carry whole is asked for directly; one with a comma (the parameter's separator) cannot, so every
 * closed item is read and the caller keeps the ones carrying the whole name.
 */
export function closedPendingPath(base: string, label: string): string {
  return label.includes(',') ? `${base}?state=closed&per_page=100` : `${base}?state=closed&labels=${encodeURIComponent(label)}&per_page=100`;
}

/**
 * GitHub#718: must this repository source's next read be a history read? Yes when the snapshot has none
 * (a source just added, or one cached before #718) or its history read is REPO_HISTORY_EVERY_MS old.
 * A history time that cannot be judged (in the future: the clock went back) means yes.
 */
export function repoHistoryDue(prev: SourceSnapshot | undefined, now: number): boolean {
  if (!prev || typeof prev.historyAt !== 'number') return true;
  const age = now - prev.historyAt;
  return !(age >= 0 && age < REPO_HISTORY_EVERY_MS);
}

/**
 * GitHub#718: may a full read keep `prev`'s older closed items as they are? Only when they were read
 * under the settings this read uses (the pending label, the loop's waiting label) and with their
 * relations — otherwise only reading them again can fill that in, and the read is a history read.
 */
function historyKept(prev: SourceSnapshot | undefined, now: number, loopLabel: LabelFor, pending: string): prev is SourceSnapshot {
  return !repoHistoryDue(prev, now) && (prev!.pendingLabel ?? '') === pending && relationsKnown(prev!.items) && loopKnown(prev!.items, loopLabel);
}

/**
 * A repository's issues / PRs: all of them (GitHub#718). Two kinds of full read:
 *   regular  every open one, plus everything updated in the last 14 days, plus (GitHub#462) every
 *            closed one carrying the pending label (`pendingLabel`, '' = not read); every other item
 *            of `prev` is a closed one that has not changed in 14 days (any change moves its updated
 *            time into the second list) and is kept as it was read
 *   history  the first two lists plus every closed item (`state=closed`, no time filter: it holds the
 *            closed pending ones too) — the first read of a source, then at least every
 *            REPO_HISTORY_EVERY_MS (`repoHistoryDue`), and whenever `prev`'s older items were read under
 *            other settings
 * The snapshot says which label the pending list was read for (`pendingLabel`) and when the history
 * was read (`historyAt`).
 */
export async function fetchRepo(
  client: GitHubClient,
  src: Extract<SourceConfig, { kind: 'repo' }>,
  now: number,
  /** tests: a smaller batch, to cross the batch boundary with the recorded items */
  batchSize: number = RELATION_BATCH_SIZE,
  /** GitHub#429: the "waiting for a prerequisite" label setting; '' = the loop's registrations are not read */
  loopLabel: LabelFor = '',
  /** GitHub#462: the pending ("等人处理") label setting; '' = closed items carrying it are not read */
  pendingLabel: string = '',
  /** GitHub#545: GitHub's clock at the start of this round (null = not known) */
  serverAt: number | null = null,
  /** GitHub#718: the source's previous snapshot (absent = none: the read is a history read) */
  prev?: SourceSnapshot,
  /** GitHub#808: each list page's items, once complete */
  onPage?: PageSink,
): Promise<SourceSnapshot> {
  const repo = `${src.owner}/${src.name}`;
  const base = `/repos/${encodeURIComponent(src.owner)}/${encodeURIComponent(src.name)}/issues`;
  const pending = pendingLabel.trim();
  const keep = historyKept(prev, now, loopLabel, pending) ? prev : null;
  const since = new Date(now - REPO_RECENT_DAYS * 86_400_000).toISOString();
  const carries = (r: RestIssue) => r.labels.some((l) => (typeof l === 'string' ? l : l.name).toLowerCase() === pending.toLowerCase());
  // GitHub#808: every page is completed (relations, subscription, registrations) and handed out before the
  // list goes on. An item two lists both give is completed again only for the copy that wins by the one
  // landing rule (data/landing.ts `newerPart`: the later GitHub time, or — equal, missing — the later
  // request); `claimed` is set before the first await, so two lists' pages in flight never both take it.
  // A list entry identical to the one already taken is that same copy: nothing to read again (an item both
  // the open and the recent list give, the usual case, is completed once).
  const items = new Map<string, Item>();
  const marks = new Map<string, PartMark>();
  const claimed = new Map<string, PartMark & { raw: string }>();
  const take = async (page: RestIssue[], sent: number): Promise<void> => {
    const picked: Item[] = [];
    const related = new Map<string, boolean>();
    for (const r of page) {
      const it = restToItem(repo, r, src.key);
      const mark = markOf(it, 0, sent).content;
      const raw = JSON.stringify(r);
      const had = claimed.get(it.key);
      if (had !== undefined && (had.raw === raw || !newerPart(had, mark))) continue;
      claimed.set(it.key, { ...mark, raw });
      picked.push(it);
      related.set(it.key, hasRelations(r));
    }
    if (!picked.length) return;
    await completeRepoItems(client, repo, picked, related, now, batchSize, loopLabel, pending, [...items.values()]);
    const done: Item[] = [];
    for (const it of picked) {
      const mark = markOf(it, 0, sent).content;
      const cur = marks.get(it.key);
      // a copy that wins over this one completed first: this one is not shown over it
      if (cur && !newerPart(cur, mark)) continue;
      if (serverAt !== null) it.seenAt = serverAt;
      marks.set(it.key, mark);
      items.set(it.key, it);
      done.push(it);
    }
    // a list that failed ends the read: nothing of the other lists is handed out after it
    if (done.length && !broken) onPage?.({ items: done, sent });
  };
  // a page's number is taken just before its request goes out (the first at the start, each next one once the page before is done)
  // the snapshot lists them in the lists' order (open, recent, closed pending, closed), whichever page finished first
  const order: string[][] = [[], [], [], []];
  // GitHub#808: one list failing fails the read; the others stop at their next page (the read returns, or
  // throws, only once none of them can hand out anything more)
  let broken = false;
  const list = async (at: number, stage: LogStage, path: string, keepOnly?: (r: RestIssue) => boolean): Promise<void> => {
    let sent = nextSent();
    try {
      await client.tagged({ stage }).restList<RestIssue>(path, async (raw) => {
        if (broken) return 'stop';
        const page = keepOnly ? raw.filter(keepOnly) : raw;
        for (const r of page) order[at].push(itemKey(repo, r.number));
        await take(page, sent);
        sent = nextSent();
        return broken ? 'stop' : undefined;
      });
    } catch (e) {
      broken = true;
      throw e;
    }
  };
  const lists = await Promise.allSettled([
    // GitHub#807: each list under its own stage in the log
    list(0, 'repo-open', `${base}?state=open&per_page=100`),
    list(1, 'repo-recent', `${base}?state=all&since=${encodeURIComponent(since)}&per_page=100`),
    // GitHub's `labels` takes a comma-separated list (items carrying all of them): a name with a comma
    // in it cannot be asked for whole — GitHub would answer for its parts and never return an item
    // carrying the whole name (PR #481 review round 1). Such a name reads every closed item instead;
    // either answer is filtered here to the items really carrying the whole name.
    pending && keep ? list(2, 'repo-closed-pending', closedPendingPath(base, pending), carries) : Promise.resolve(),
    // GitHub#718: the history read — every closed item, however old (it holds the closed pending ones too)
    keep ? Promise.resolve() : list(3, 'repo-closed', `${base}?state=closed&per_page=100`),
  ]);
  const failed = lists.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed) throw failed.reason;
  const fresh = [...new Set(order.flat())].map((k) => items.get(k)!);
  // GitHub#718: what `prev` holds beyond these lists is kept as it was read, except
  //   - an open item: it was closed (then it is in the recent list), deleted or transferred
  //   - a closed one carrying the pending label: the pending list holds every closed item carrying it,
  //     so the label was taken off — its copy would still count as waiting for a human. Left out until
  //     the next history read brings it back as it is now (on GitHub a label change moves the update
  //     time, so the recent list normally has it already)
  const kept = keep ? keep.items.filter((it) => !items.has(it.key) && it.state !== 'open' && !(pending !== '' && hasLabel(it, pending))) : [];
  return {
    sourceKey: src.key,
    fetchedAt: now,
    items: [...fresh, ...kept],
    pendingLabel: pending,
    historyAt: keep ? keep.historyAt : now,
    ...(serverAt !== null ? { syncedThrough: serverAt } : {}),
    lastRead: { kind: 'full', at: now },
    fullReadAt: now,
  };
}

/**
 * GitHub#349 / #373 / #429 / #462: what a repository item needs beyond its REST list entry — its
 * relations (when the list says it has any), how the signed-in account stands to it (open items and
 * closed pending ones), the loop's registrations; GitHub#885: the last reply of every item the batch
 * reads (a closed item it does not read has none: not read). Shared by the full read and the read of changes
 * (GitHub#545). `list` is completed in place; a failure throws (the source's read fails whole).
 */
export async function completeRepoItems(
  client: GitHubClient,
  repo: string,
  list: Item[],
  related: Map<string, boolean>,
  now: number,
  batchSize: number,
  loopLabel: LabelFor,
  pending: string,
  /** GitHub#808: items of the same read already complete (a prerequisite among them is not read again) */
  context: Item[] = [],
): Promise<void> {
  const items = new Map(list.map((it) => [it.key, it]));
  // GitHub#349: the list says only how many relations an issue has; the ones that have any are
  // read by node id. GitHub#373: nor does it say how the signed-in account stands to an item —
  // every open issue / PR is read for that too, and (GitHub#462) every closed one carrying the
  // pending label (a to-do too). One batch for all, 100 ids a request. Part of the same read: a
  // failure here fails the source.
  const todo = (it: Item) => it.state === 'open' || (pending !== '' && hasLabel(it, pending));
  const wanted = [...items.values()].filter((it) => related.get(it.key) || todo(it));
  const missingId = wanted.find((it) => !it.nodeId);
  if (missingId) throw new GitHubError('http', t('{item} 缺少读关系要用的 id', { item: `${repo}#${missingId.number}` }));
  // GitHub#807: one batch reads the relations and how the account stands to the item (subscription) alike
  const nodes = await fetchNodesBatch<GqlRelationFields & GqlViewerFields & GqlLastReplyFields>(client.tagged({ stage: 'relations' }), ISSUE_RELATIONS_BATCH_QUERY, wanted.map((it) => it.nodeId), batchSize);
  for (let i = 0; i < wanted.length; i++) {
    const it = wanted[i];
    const node = nodes[i];
    const what = `${repo}#${it.number}`;
    if (!node || node.__typename !== (it.kind === 'pr' ? 'PullRequest' : 'Issue')) throw new GitHubError('graphql', t('{item} 的关系没有读到', { item: what }));
    if (related.get(it.key)) {
      const rel = readRelations(await completeRelations(client, node, what));
      if (!rel) throw new GitHubError('graphql', t('{item} 的关系没有读全', { item: what }));
      it.relations = rel;
    }
    // GitHub#885: every item this batch reads carries its last reply (an answer in another shape: not read)
    Object.assign(it, readLastReply(node, it.kind, now) ?? {});
    if (todo(it)) {
      const ties = readViewerTies(node, it.kind, now);
      if (!ties) throw new GitHubError('graphql', t('{item} 的订阅状态没有读到', { item: what }));
      Object.assign(it, ties);
    }
  }
  for (const it of items.values()) {
    it.relations ??= noRelations();
    it.relationsAt = now;
  }
  // GitHub#429: part of the same read — a failure fails the source (its previous snapshot stays)
  await readLoopBlocked(client, [...items.values()], loopLabel, context);
}

/** GitHub#545: a REST issue / PR of a repository list → the source's item (relations etc. filled in by completeRepoItems) */
export function repoListItem(repo: string, r: unknown, srcKey: string): { item: Item; related: boolean } {
  const x = r as RestIssue;
  return { item: restToItem(repo, x, srcKey), related: hasRelations(x) };
}

export function fetchSource(
  client: GitHubClient,
  src: SourceConfig,
  now: number,
  loopLabel: LabelFor = '',
  pendingLabel: string = '',
  serverAt: number | null = null,
  /** GitHub#718: the source's previous snapshot (a repository keeps its older closed items from it) */
  prev?: SourceSnapshot,
  /** GitHub#808: each page's items, once complete */
  onPage?: PageSink,
): Promise<SourceSnapshot> {
  return src.kind === 'project'
    ? fetchProject(client, src, now, loopLabel, serverAt, onPage)
    : fetchRepo(client, src, now, RELATION_BATCH_SIZE, loopLabel, pendingLabel, serverAt, prev, onPage);
}
