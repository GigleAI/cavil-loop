// GitHub#885: who replied last on an issue / pull request, and when. Read with the item by every
// reader of GraphQL content (the board read, the board's read of changes, the one-item re-read)
// and by the repository batch — through `LAST_REPLY_ISSUE_FIELDS` / `LAST_REPLY_PR_FIELDS` and
// `readLastReply`, never a second copy of either — and merged across sources by `mergedLastReply`.
//
// What counts as a reply: an issue's newest conversation comment; a pull request's newest
// conversation comment or newest submitted review (a reply to a line comment is a review too),
// whichever is later. The item's own description is not a reply; a review still being written
// (PENDING) is not one either — nobody else can see it.
//
// Three states, never folded into each other: absent = not read (a cache written before #885, a
// closed item of a repository list the batch does not read, an answer in a shape this client does
// not know); null = read, nobody has replied; an object = the last reply.
//
// Known limit: GitHub lists reviews in the order they were started, so a review started before
// another one but submitted after it is not the one `last: 1` returns. Rare, and the later of the
// two is still a real, recent reply.

import type { Item, LastReply } from '../shared/types';

const AUTHOR = 'author { __typename login }';

/** The fields an issue read carries (aliased: a query may read an item's `comments` for something else too). */
export const LAST_REPLY_ISSUE_FIELDS = `lastReplyComment: comments(last: 1) { nodes { createdAt ${AUTHOR} } }`;
/** The fields a pull request read carries: the newest comment and the newest submitted review. */
export const LAST_REPLY_PR_FIELDS = `${LAST_REPLY_ISSUE_FIELDS} lastReplyReview: reviews(last: 1, states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]) { nodes { submittedAt ${AUTHOR} } }`;

type GqlAuthor = { __typename?: string | null; login?: string | null } | null;

/** The fields LAST_REPLY_*_FIELDS ask for, as GitHub answers them. */
export interface GqlLastReplyFields {
  lastReplyComment?: { nodes?: ({ createdAt?: string | null; author?: GqlAuthor } | null)[] | null } | null;
  lastReplyReview?: { nodes?: ({ submittedAt?: string | null; author?: GqlAuthor } | null)[] | null } | null;
}

export type LastReplyRead = Required<Pick<Item, 'lastReply' | 'lastReplyAt'>>;

/** One connection's answer: null = nothing in it, a reply, or undefined = not an answer this client knows. */
function one(conn: { nodes?: unknown } | null | undefined, timeKey: 'createdAt' | 'submittedAt'): LastReply | null | undefined {
  if (!conn || typeof conn !== 'object' || !Array.isArray(conn.nodes) || conn.nodes.length > 1) return undefined;
  if (conn.nodes.length === 0) return null;
  const n = conn.nodes[0] as Record<string, unknown> | null;
  if (!n || typeof n !== 'object') return undefined;
  const at = n[timeKey];
  if (typeof at !== 'string' || !Number.isFinite(Date.parse(at))) return undefined;
  const a = n.author as GqlAuthor | undefined;
  // a deleted account: GitHub answers null (shown as such, not as "unknown")
  if (a === null) return { login: null, bot: false, at };
  if (!a || typeof a !== 'object' || typeof a.login !== 'string' || a.login === '' || typeof a.__typename !== 'string') return undefined;
  return { login: a.login, bot: a.__typename === 'Bot', at };
}

/** The later of two replies (null = none); equal times: the one whose login sorts first, so the order never decides. */
function later(a: LastReply | null, b: LastReply | null): LastReply | null {
  if (!a) return b;
  if (!b) return a;
  const x = Date.parse(a.at);
  const y = Date.parse(b.at);
  if (x !== y) return x > y ? a : b;
  return (a.login ?? '') <= (b.login ?? '') ? a : b;
}

/**
 * What one read says, or null when it says nothing this client can trust (the reader did not ask,
 * or GitHub answered in another shape): the item then has no `lastReply` — "not read", never "nobody".
 * `readAt` = when that read went out.
 */
export function readLastReply(c: GqlLastReplyFields, kind: 'issue' | 'pr', readAt: number): LastReplyRead | null {
  const comment = one(c.lastReplyComment, 'createdAt');
  if (comment === undefined) return null;
  if (kind === 'issue') return { lastReply: comment, lastReplyAt: readAt };
  const review = one(c.lastReplyReview, 'submittedAt');
  if (review === undefined) return null;
  return { lastReply: later(comment, review), lastReplyAt: readAt };
}

/** Does this copy carry a read answer? */
function has(it: Item): it is Item & LastReplyRead {
  return it.lastReplyAt !== undefined && it.lastReply !== undefined;
}

/**
 * The last reply of one item held by two sources: a copy that was read wins over one that was not;
 * both read, the later read wins (`lastReplyAt` — a comment does move `updatedAt`, but a copy's
 * `updatedAt` says nothing about when its reply was read); read at the same moment, the later
 * reply. Every rule gives the same answer whichever copy comes first.
 */
export function mergedLastReply(a: Item, b: Item): Partial<LastReplyRead> {
  const pick = (x: Item & LastReplyRead): LastReplyRead => ({ lastReply: x.lastReply, lastReplyAt: x.lastReplyAt });
  if (!has(a)) return has(b) ? pick(b) : {};
  if (!has(b)) return pick(a);
  if (a.lastReplyAt !== b.lastReplyAt) return pick(a.lastReplyAt > b.lastReplyAt ? a : b);
  return { lastReply: later(a.lastReply, b.lastReply), lastReplyAt: a.lastReplyAt };
}
