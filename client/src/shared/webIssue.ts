// GitHub#899: carrying a new issue on to GitHub's own "new issue" page (to paste an image there), and
// recognising the issue once a person has submitted that page.
//
// The page's address can prefill title, body, labels, milestone and Projects — not an iteration, nor any
// other field of a board. So nothing is created here: the prefilled body ends in a hidden line holding a
// random token, a record of the page is kept on this machine, and the controller looks for that token in
// the repository's new issues (`webDraftTick`), then fills in what the board still leaves empty.
//
// Pure rules only: the address, the token, the stored records, which issue is the one.

/** One ticked board and what the new issue is to carry there (null = nothing to set). */
export interface WebDraftBoard {
  projectKey: string;
  iterationId: string | null;
  status: string | null;
  /** this client put the issue on the board (it was not there): never added a second time */
  added?: true;
}

/** A page opened and not settled yet. */
export interface WebDraft {
  token: string;
  repo: string;
  /** this machine's clock when the page was opened (ms) */
  openedAt: number;
  /** the account signed in then ('' = GitHub had not said yet) */
  account: string;
  boards: WebDraftBoard[];
  /** the issue holding the token, once seen */
  found?: { number: number; nodeId: string; title: string };
}

/** How long a page is waited for, and how many at once (the oldest goes first). */
export const WEB_DRAFT_MS = 24 * 3_600_000;
export const WEB_DRAFT_MAX = 20;
/** This machine's clock may be ahead of GitHub's by this much and the issue is still looked at. */
export const WEB_DRAFT_SKEW_MS = 10 * 60_000;
/** GitHub answers 414 to an address much longer than this (its own command line tool stops at 8192). */
export const WEB_URL_MAX = 8000;

export const markerOf = (token: string): string => `<!-- cavil-loop-web-issue:${token} -->`;

const TOKEN = /^[0-9a-f]{32}$/;
const REPO = /^[^/\s]+\/[^/\s]+$/;

/** `owner/name` as saved, or null for anything else (GitHub#899: the repository of the last new issue). */
export function normalizeRepoName(raw: unknown): string | null {
  return typeof raw === 'string' && REPO.test(raw) ? raw : null;
}

const strOrNull = (v: unknown): v is string | null => v === null || (typeof v === 'string' && v !== '');

function readBoard(raw: unknown): WebDraftBoard | null {
  const b = raw as Partial<WebDraftBoard> | null;
  if (!b || typeof b !== 'object' || typeof b.projectKey !== 'string' || !b.projectKey) return null;
  if (!strOrNull(b.iterationId) || !strOrNull(b.status)) return null;
  return { projectKey: b.projectKey, iterationId: b.iterationId, status: b.status, ...(b.added === true ? { added: true as const } : {}) };
}

/** The saved records; one that cannot be read whole is dropped, never guessed at. */
export function normalizeWebDrafts(raw: unknown): WebDraft[] {
  if (!Array.isArray(raw)) return [];
  const out: WebDraft[] = [];
  for (const v of raw) {
    const d = v as Partial<WebDraft> | null;
    if (!d || typeof d !== 'object') continue;
    if (typeof d.token !== 'string' || !TOKEN.test(d.token) || out.some((x) => x.token === d.token)) continue;
    const repo = normalizeRepoName(d.repo);
    if (!repo || typeof d.openedAt !== 'number' || !Number.isFinite(d.openedAt) || typeof d.account !== 'string' || !Array.isArray(d.boards)) continue;
    const boards = d.boards.map(readBoard);
    if (boards.some((b) => b === null)) continue;
    const f = d.found;
    if (f !== undefined && (!f || typeof f !== 'object' || !Number.isInteger(f.number) || typeof f.nodeId !== 'string' || !f.nodeId || typeof f.title !== 'string')) continue;
    out.push({ token: d.token, repo, openedAt: d.openedAt, account: d.account, boards: boards as WebDraftBoard[], ...(f ? { found: { number: f.number, nodeId: f.nodeId, title: f.title } } : {}) });
  }
  return out.slice(-WEB_DRAFT_MAX);
}

/** Waited for no longer (a clock set back does not keep one for ever either). */
export function webDraftOver(d: WebDraft, now: number): boolean {
  return now - d.openedAt >= WEB_DRAFT_MS || d.openedAt - now > WEB_DRAFT_MS;
}

/** What GitHub's issue list says of one issue, as far as this looks. */
export interface ListedIssue {
  number: number;
  node_id: string;
  title: string;
  body?: string | null;
  created_at: string;
  pull_request?: unknown;
}

/**
 * The issue submitted from that page: the one whose body holds the token — never judged by title or time.
 * Several (somebody copied the body): the earliest.
 */
export function issueOfToken(list: ListedIssue[], token: string): ListedIssue | null {
  const marker = markerOf(token);
  const hits = list.filter((i) => !i.pull_request && typeof i.body === 'string' && i.body.includes(marker) && Boolean(i.node_id));
  return hits.reduce<ListedIssue | null>((a, b) => (a === null || b.number < a.number ? b : a), null);
}

/** A Project's page → the `owner/number` the new-issue page takes; null = not a Project's address. */
export function projectParam(url: string): string | null {
  const m = url.match(/\/(?:orgs|users)\/([^/]+)\/projects\/(\d+)/);
  return m ? `${m[1]}/${m[2]}` : null;
}

export interface WebPageInput {
  repo: string;
  title: string;
  body: string;
  labels: string[];
  /** a milestone known to be in the repository; null = none, or not known */
  milestone: string | null;
  /** `owner/number` of the Projects this account may change (any other makes GitHub answer 404) */
  projects: string[];
}

/**
 * The address of GitHub's new-issue page. `long`: the body does not fit — only the hidden line is
 * prefilled, the person copies the body over. null = it does not fit even so.
 */
export function newIssueOnWeb(web: string, p: WebPageInput, token: string): { url: string; long: boolean } | null {
  const address = (body: string) => {
    const q = new URLSearchParams();
    if (p.title) q.set('title', p.title);
    q.set('body', body);
    if (p.labels.length) q.set('labels', p.labels.join(','));
    if (p.milestone) q.set('milestone', p.milestone);
    if (p.projects.length) q.set('projects', p.projects.join(','));
    return `${web}/${p.repo}/issues/new?${q.toString()}`;
  };
  const marker = markerOf(token);
  const whole = address(p.body ? `${p.body}\n\n${marker}` : marker);
  // percent-encoded: one character is one byte
  if (whole.length <= WEB_URL_MAX) return { url: whole, long: false };
  const bare = address(marker);
  return bare.length <= WEB_URL_MAX && p.body ? { url: bare, long: true } : null;
}
