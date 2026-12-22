// GitHub#434: "等前置…" — register what an item waits for, the way the cavil-loop daemon reads
// it, and put the item on the waiting label. The rules live here, pure (no GitHub, no Node):
// which items may enter, which registration counts in the current wait ("this round"), what a
// registration says, what the steps are, and — before every write — whether GitHub still holds
// what the person confirmed plus exactly what this operation already did.
//
// The daemon side is `blocked_decide` in scripts/_lib.sh. What a registration is and which one
// counts must agree with it: test/unit/blocked.test.ts runs the daemon's own jq program on the
// same comments and compares.

import { itemKey } from './sources';
import { outsideWords, t } from './i18n';

/** GitHub#434: the labels of "等前置…" (Settings → 流程标签). */
export interface BlockedLabels {
  /** the waiting label — the same setting as the graph's (GitHub#429, `handBack.blocked`); '' = no "等前置…" button */
  blocked: string;
  /** the other flow labels, comma separated; `x/*` = every label starting with `x/`; case-insensitive */
  flow: string;
}

export const DEFAULT_BLOCKED_LABELS: BlockedLabels = { blocked: 'pending/blocked', flow: 'pending/*, doing/*, Done' };

/** the hidden mark the daemon reads (scripts/_lib.sh BLOCKED_MARK) */
export const BLOCKED_MARK = '<!-- agent-blocked-by:';
const RESOLVED_MARK = '<!-- agent-blocked-resolved';
/** the hidden id of one operation of this client, so its comment can be found again when the answer was lost */
const OP_MARK = 'cavil-blocked-op:';

/** The flow patterns of the setting, lower-cased, without blanks. */
export function flowPatterns(text: string): string[] {
  return text
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/** a label against one pattern of `flowPatterns` (`*` at the end = prefix), any case — also the board's 「运行中」 column (GitHub#887) */
export function matches(label: string, pattern: string): boolean {
  const l = label.toLowerCase();
  return pattern.endsWith('*') ? l.startsWith(pattern.slice(0, -1)) : l === pattern;
}

/**
 * Where an item stands for "等前置…":
 *   human   — waits for a person (the "等人处理" label), nothing else of the flow
 *   waiting — already on the waiting label
 *   paused  — both (a registration stopped half way, or paused while it is written)
 *   none    — no flow label at all
 *   other   — another flow label is on it (`label`): the daemon would not act on the wait
 */
export type EntryState = { kind: 'human' | 'waiting' | 'paused' | 'none' } | { kind: 'other'; label: string };

export function entryState(labels: readonly string[], names: { human: string; agent: string; running: string }, bl: BlockedLabels): EntryState {
  const human = names.human.trim().toLowerCase();
  const blocked = bl.blocked.trim().toLowerCase();
  const pats = [...flowPatterns(bl.flow), ...[names.agent, names.running].map((x) => x.trim().toLowerCase()).filter(Boolean)];
  let hasHuman = false;
  let hasBlocked = false;
  for (const l of labels) {
    const low = l.toLowerCase();
    if (low === human) hasHuman = true;
    else if (low === blocked) hasBlocked = true;
    else if (pats.some((p) => matches(l, p))) return { kind: 'other', label: l };
  }
  return { kind: hasHuman && hasBlocked ? 'paused' : hasHuman ? 'human' : hasBlocked ? 'waiting' : 'none' };
}

/** The labels whose changes matter to the operation: the flow ones, the "等人处理" label, the waiting label (lower-cased, sorted). */
export function flowLabelsOf(labels: readonly string[], names: { human: string; agent: string; running: string }, bl: BlockedLabels): string[] {
  const keep = new Set([names.human, bl.blocked, names.agent, names.running].map((x) => x.trim().toLowerCase()).filter(Boolean));
  const pats = flowPatterns(bl.flow);
  return [...new Set(labels.filter((l) => keep.has(l.toLowerCase()) || pats.some((p) => matches(l, p))).map((l) => l.toLowerCase()))].sort();
}

// ---- a registration ("登记"), read the way the daemon reads it ----

/** A prerequisite: `repo` is `owner/repo` lower-cased. */
export interface Ref {
  repo: string;
  number: number;
}

export function refKey(r: Ref): string {
  return itemKey(r.repo, r.number);
}

/** How a prerequisite is written in a mark: `#12` in the item's own repository, `owner/repo#12` elsewhere. */
export function refText(r: Ref, selfRepo: string): string {
  return r.repo === selfRepo.toLowerCase() ? `#${r.number}` : `${r.repo}#${r.number}`;
}

/**
 * A comment as the registration rule reads it (GitHub#429 / #434: the dependency graph and "等前置…"
 * read registrations with this one rule; data/loopBlocked.ts and data/blocked.ts fill it from
 * GraphQL and REST).
 */
export interface MarkComment {
  /** the comment's database id (the daemon's tie-break within one second) */
  id: number;
  body: string;
  createdAt: string;
  /** GitHub's author_association: OWNER / MEMBER / COLLABORATOR / … */
  authorAssociation: string;
}

/** A prerequisite as the daemon writes it: `r` '' = the item's own repository, else owner/repo lower-cased. */
export interface MarkEnd {
  r: string;
  n: number;
}

export interface RestEvent {
  id: number;
  event: string;
  created_at: string;
  label?: { name?: string } | null;
  /** GitHub's global id of the event — what a registration's `notice=` names (GitHub#904) */
  node_id?: string;
}

/** The current wait of the waiting label: the last "labeled" (its id is the wait's identity) and the last "unlabeled" time. */
export interface Round {
  /** last event of the waiting label: '' = none ever */
  last: 'labeled' | 'unlabeled' | '';
  /** id of the last "labeled" of the waiting label; null = never put on */
  id: number | null;
  /** created_at of the last "unlabeled"; '' = never taken off */
  since: string;
}

export function roundOf(events: readonly RestEvent[], blocked: string): Round {
  let last: Round['last'] = '';
  let id: number | null = null;
  let since = '';
  for (const e of events) {
    if ((e.event !== 'labeled' && e.event !== 'unlabeled') || (e.label?.name ?? '') !== blocked) continue;
    last = e.event;
    if (e.event === 'labeled') id = e.id;
    else since = e.created_at;
  }
  return { last, id, since };
}

/**
 * GitHub#868: the earliest start a registration names (`not-before=`), the daemon's `nb`:
 * `{raw, at}` read (at = Unix seconds), `{raw, bad}` not readable — nozone (a right date and time
 * without a time zone) / range (the right shape, but no such date or time, or before 1970) / format.
 */
export type NotBefore = { raw: string; at: number } | { raw: string; bad: 'nozone' | 'range' | 'format' };

/** One registration of the current wait (oldest first). */
export interface Mark {
  id: number;
  createdAt: string;
  refs: Ref[];
  resume: string;
  /** GitHub#868: null or absent = no `not-before=` */
  notBefore?: NotBefore | null;
}

const REF_RE = /(?<![A-Za-z0-9_./-])([A-Za-z0-9][A-Za-z0-9-]*\/\.?[A-Za-z0-9_-][A-Za-z0-9_.-]*)?#([0-9]+)/g;
const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

/**
 * The registrations that count, oldest first — the daemon's rule (scripts/_lib.sh `blocked_mark_pick`):
 * a comment holding the mark, written by a maintainer of the repository (OWNER / MEMBER / COLLABORATOR;
 * the daemon also accepts its own write account, which the client does not know — it has write access,
 * so in practice it is one of them), not one of the daemon's own "resolved" comments, and strictly after
 * the waiting label was last taken off (`since`, '' = never). The newest is what the daemon uses.
 */
export function countingMarks(comments: readonly MarkComment[], since: string): MarkComment[] {
  return comments
    .filter((c) => (c.body ?? '').includes(BLOCKED_MARK))
    .filter((c) => TRUSTED.has(c.authorAssociation ?? ''))
    .filter((c) => !c.body.includes(RESOLVED_MARK))
    .filter((c) => since === '' || (c.createdAt ?? '') > since)
    .sort((a, b) => ((a.createdAt ?? '') < (b.createdAt ?? '') ? -1 : (a.createdAt ?? '') > (b.createdAt ?? '') ? 1 : (a.id ?? 0) - (b.id ?? 0)));
}

/**
 * GitHub#904: the item carries the waiting label and the "等人处理" label at once — is that the agent telling
 * people something while it waits (`notice`: it goes on by itself), or a person's stop (`stop`)? `unknown`:
 * what is needed to say was not read, or was written by somebody this client cannot confirm.
 */
export type NoticeVerdict = 'notice' | 'stop' | 'unknown';

/** One "labeled" / "unlabeled" of the "等人处理" label, oldest first. */
export interface LabelTurn {
  event: 'labeled' | 'unlabeled';
  /** GitHub's global id; '' = not read */
  id: string;
}

const noticeIdOf = (c: MarkComment): string => {
  const marks = [...c.body.matchAll(/<!-- agent-blocked-by:([^>]*)-->/g)];
  return /(?:^| )notice=([^ ]+)/.exec(marks.length ? marks[marks.length - 1][1] : '')?.[1] ?? '';
};

/**
 * The daemon's rule (scripts/_lib.sh `blocked_human_verdict`; both run tests/fixtures/blocked-notices.json):
 * a notice exactly when the label's latest "labeled" is the event some counting registration of this wait
 * names. Who put it on is not asked. One documented gap: the client does not know the loop's own account, so
 * a `notice=` by an author it cannot confirm makes a would-be "stop" unknown — never a guess.
 */
export function noticeVerdict(turns: readonly LabelTurn[], comments: readonly MarkComment[], since: string): NoticeVerdict {
  const ids = countingMarks(comments, since).map(noticeIdOf).filter(Boolean);
  const unsure = comments.some((c) => !TRUSTED.has(c.authorAssociation ?? '') && !c.body.includes(RESOLVED_MARK) && (since === '' || c.createdAt > since) && noticeIdOf(c) !== '');
  const no = unsure ? 'unknown' : 'stop';
  if (!ids.length) return no;
  const last = turns[turns.length - 1];
  if (last?.event !== 'labeled' || !last.id) return 'unknown';
  return ids.includes(last.id) ? 'notice' : no;
}

const NB_RE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.[0-9]+)?)?(Z|[+-][0-9]{2}:[0-9]{2})?$/;

/**
 * The daemon's reading of `not-before=` (scripts/_lib.sh `blocked_mark_pick`, `nb`): the first one in the
 * mark; only `YYYY-MM-DDTHH:MM[:SS[.fraction]]` with `Z` or `±HH:MM`; a fraction of a second is dropped.
 */
export function parseNotBefore(text: string): NotBefore | null {
  const m = /not-before=([^ ]*)/.exec(text);
  if (!m) return null;
  const raw = m[1];
  const c = NB_RE.exec(raw);
  if (!c) return { raw, bad: 'format' };
  if (c[7] === undefined) return { raw, bad: 'nozone' };
  const [y, mo, d, h, mi] = c.slice(1, 6).map(Number);
  const sec = Number(c[6] ?? '0');
  let off = 0;
  if (c[7] !== 'Z') {
    const zh = Number(c[7].slice(1, 3));
    const zm = Number(c[7].slice(4, 6));
    if (zh > 23 || zm > 59) return { raw, bad: 'range' };
    off = (c[7][0] === '-' ? -1 : 1) * (zh * 3600 + zm * 60);
  }
  if (y < 1970 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || sec > 59) return { raw, bad: 'range' };
  const u = Date.UTC(y, mo - 1, d, h, mi, sec) / 1000;
  const back = new Date(u * 1000);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return { raw, bad: 'range' };
  return { raw, at: u - off };
}

/** What one registration says: the last mark of the comment, its prerequisites (daemon's `r`/`n`), resume label and earliest start. */
export function parseMark(body: string, self: string): { ends: MarkEnd[]; resume: string; notBefore: NotBefore | null } {
  const marks = [...body.matchAll(/<!-- agent-blocked-by:([^>]*)-->/g)];
  const text = marks.length ? marks[marks.length - 1][1] : '';
  const seen = new Map<string, MarkEnd>();
  for (const x of text.matchAll(REF_RE)) {
    let r = (x[1] ?? '').toLowerCase();
    if (r === self.toLowerCase()) r = '';
    const n = Number(x[2]);
    seen.set(`${r}#${n}`, { r, n });
  }
  const ends = [...seen.values()].sort((a, b) => (a.r < b.r ? -1 : a.r > b.r ? 1 : a.n - b.n));
  return { ends, resume: /resume=([^ ]+)/.exec(text)?.[1] ?? '', notBefore: parseNotBefore(text) };
}

/** The registrations of the current wait, oldest first (countingMarks), with their prerequisites as `Ref`s. */
export function roundMarks(comments: readonly MarkComment[], round: Round, selfRepo: string): Mark[] {
  const self = selfRepo.toLowerCase();
  return countingMarks(comments, round.since).map((c) => {
    const { ends, resume, notBefore } = parseMark(c.body, self);
    return { id: c.id, createdAt: c.createdAt, refs: ends.map((e) => ({ repo: e.r || self, number: e.n })), resume, notBefore };
  });
}

/**
 * The comment a registration of this client is: a sentence for people, the daemon's mark, this operation's id.
 * `notBefore` (GitHub#868): the newest registration's `not-before=` as written, null = it has none — carried
 * over unchanged, because the daemon counts only the newest registration and would otherwise lose it. An
 * empty value ('') is a field written without a time and is carried too: the daemon hands that to a person,
 * and a new registration must not quietly turn it into "no time" (PR #869 code review round 1).
 */
export function markComment(refs: readonly Ref[], selfRepo: string, resume: string, opId: string, notBefore: string | null = null): string {
  const list = refs.map((r) => refText(r, selfRepo));
  return [
    // written to GitHub for the daemon and the people there, in the daemon's language (not the window's)
    notBefore !== null
      ? outsideWords('在等 {list} 完成，全部完成且到了 {time} 之后 daemon 自动翻回 {resume} 接着干（由 Cavil Loop 客户端登记）。').replace('{list}', () => list.join(outsideWords('、'))).replace('{time}', () => notBefore).replace('{resume}', () => resume)
      : outsideWords('在等 {list} 完成，全部完成后 daemon 自动翻回 {resume} 接着干（由 Cavil Loop 客户端登记）。').replace('{list}', () => list.join(outsideWords('、'))).replace('{resume}', () => resume),
    '',
    `${BLOCKED_MARK} ${list.join(' ')} resume=${resume}${notBefore !== null ? ` not-before=${notBefore}` : ''} -->`,
    `<!-- ${OP_MARK}${opId} -->`,
  ].join('\n');
}

/** Whether this comment is the one written by operation `opId`. */
export function isOpComment(body: string | null, opId: string): boolean {
  return (body ?? '').includes(`<!-- ${OP_MARK}${opId} -->`);
}

// ---- what GitHub holds now, and what the operation expects ----

/** One full read of the item for "等前置…" (data/blocked.ts reads it; every list to its last page). */
export interface BlockedRead {
  state: 'open' | 'closed' | 'merged';
  isPr: boolean;
  labels: string[];
  round: Round;
  marks: Mark[];
  /** the native "Blocked by" list */
  native: Ref[];
  /** GitHub#904: what the "等人处理" label means here; null = not on, or not asked */
  notice?: NoticeVerdict | null;
}

/** What the steps compare: the facts of a read that matter. */
export interface Facts {
  state: string;
  /** flowLabelsOf */
  flow: string[];
  round: { last: string; id: number | null | '*' ; since: string };
  /**
   * the registrations of the current wait, each as `id:prerequisites|resume` (markKey) — the content
   * too, not only the id: a registration edited in place keeps its id (PR #441 code review round 1)
   */
  marks: string[];
  /** native "Blocked by", refKey, sorted */
  native: string[];
}

export function factsOf(read: BlockedRead, names: { human: string; agent: string; running: string }, bl: BlockedLabels): Facts {
  return {
    state: read.state,
    flow: flowLabelsOf(read.labels, names, bl),
    round: { ...read.round },
    marks: read.marks.map((m) => markKey(m.id, m.refs, m.resume, m.notBefore?.raw ?? null)),
    native: read.native.map(refKey).sort(),
  };
}

/** One registration as the steps compare it: its id, its prerequisites (sorted), its resume label and (GitHub#868) its earliest start as written (null = none; '' = written empty, a different registration). */
export function markKey(id: number, refs: readonly Ref[], resume: string, notBefore: string | null = null): string {
  return `${id}:${refs.map(refKey).sort().join(',')}|${resume}${notBefore !== null ? `|not-before=${notBefore}` : ''}`;
}

/** The fingerprint of a read: what the dialog showed. Two reads with the same one hold the same for this operation. */
export function fingerprint(f: Facts): string {
  return JSON.stringify([f.state, f.flow, f.round, f.marks, f.native]);
}

// ---- the plan ----

export type BlockedStepName = 'pause' | 'relation' | 'comment' | 'check' | 'addBlocked' | 'unpause' | 'repause';

export interface BlockedStepPlan {
  name: BlockedStepName;
  /** relation: the prerequisite's key */
  target?: string;
}

/** A prerequisite picked in the dialog. `id` is GitHub's numeric id of an issue (a native relation needs it). */
export interface Pick {
  repo: string;
  number: number;
  kind: 'issue' | 'pr';
  id: number;
  title: string;
}

export interface Plan {
  steps: BlockedStepPlan[];
  /** the prerequisites the registration comment lists ([] = no comment) */
  markRefs: Ref[];
  /** GitHub#868: the newest registration's `not-before=` the comment carries over, as written (null = none, or no comment; '' = written empty) */
  notBefore: string | null;
}

/**
 * The steps, in order (approved plan of GitHub#434):
 *   pause      — add the "等人处理" label, only when a comment is written and it is not on
 *   relation   — one native "Blocked by" per issue picked (the item is an issue; GitHub takes issues only)
 *   comment    — the registration: the current one's prerequisites + the restored ones + the new ones that need it
 *   check      — read: the newest registration of the wait is ours, nothing else new
 *   addBlocked — the waiting label, when it is not on
 *   unpause    — take the "等人处理" label off, when it is on (or was added by `pause`)
 * `restore`: prerequisites of earlier registrations of this wait the newest one lost (ticked in the dialog).
 */
export function planBlocked(o: { itemIsPr: boolean; selfRepo: string; entry: EntryState; latest: readonly Ref[]; native: readonly Ref[]; picks: readonly Pick[]; restore: readonly Ref[]; notBefore?: string | null }): Plan {
  const native = new Set(o.native.map(refKey));
  const latest = o.latest;
  const viaComment = o.picks.filter((p) => o.itemIsPr || p.kind === 'pr').map((p) => ({ repo: p.repo.toLowerCase(), number: p.number }));
  const viaNative = o.itemIsPr ? [] : o.picks.filter((p) => p.kind === 'issue' && !native.has(itemKey(p.repo, p.number)));
  const needComment = viaComment.length > 0 || o.restore.length > 0;
  const markRefs = needComment ? dedupe([...latest, ...o.restore, ...viaComment]) : [];
  const hadHuman = o.entry.kind === 'human' || o.entry.kind === 'paused';
  const hadBlocked = o.entry.kind === 'waiting' || o.entry.kind === 'paused';
  const steps: BlockedStepPlan[] = [];
  if (needComment && !hadHuman) steps.push({ name: 'pause' });
  for (const p of viaNative) steps.push({ name: 'relation', target: itemKey(p.repo, p.number) });
  if (needComment) steps.push({ name: 'comment' }, { name: 'check' });
  if (!hadBlocked) steps.push({ name: 'addBlocked' });
  if (hadHuman || needComment) steps.push({ name: 'unpause' });
  return { steps, markRefs, notBefore: needComment ? (o.notBefore ?? null) : null };
}

function dedupe(refs: readonly Ref[]): Ref[] {
  const m = new Map<string, Ref>();
  for (const r of refs) m.set(refKey(r), { repo: r.repo.toLowerCase(), number: r.number });
  return [...m.values()];
}

/**
 * Prerequisites of earlier registrations of this wait that the newest one does not have (and that are
 * not native relations either): what a registration overwritten by another one lost.
 */
export function lostRefs(read: BlockedRead): Ref[] {
  if (read.marks.length < 2) return [];
  const keep = new Set([...read.marks[read.marks.length - 1].refs.map(refKey), ...read.native.map(refKey)]);
  return dedupe(read.marks.slice(0, -1).flatMap((m) => m.refs)).filter((r) => !keep.has(refKey(r)));
}

// ---- the permit, before every write ----

/** What one step that is done changes in the facts (the waiting label going on starts a new wait: its id is not known in advance). */
export function applyDone(f: Facts, step: { name: BlockedStepName; target?: string }, ctx: { human: string; blocked: string; commentId?: number | null; mark?: { refs: readonly Ref[]; resume: string; notBefore?: string | null } }): Facts {
  const h = ctx.human.toLowerCase();
  const b = ctx.blocked.toLowerCase();
  const withLabel = (x: string) => [...new Set([...f.flow, x])].sort();
  switch (step.name) {
    case 'pause':
    case 'repause':
      return { ...f, flow: withLabel(h) };
    case 'unpause':
      return { ...f, flow: f.flow.filter((x) => x !== h) };
    case 'addBlocked':
      return { ...f, flow: withLabel(b), round: f.round.last === 'labeled' && f.flow.includes(b) ? f.round : { ...f.round, last: 'labeled', id: '*' } };
    case 'relation':
      return { ...f, native: [...new Set([...f.native, step.target ?? ''])].sort() };
    case 'comment':
      return { ...f, marks: ctx.commentId != null && ctx.mark ? [...f.marks, markKey(ctx.commentId, ctx.mark.refs, ctx.mark.resume, ctx.mark.notBefore ?? null)] : f.marks };
    case 'check':
      return f;
  }
}

/**
 * The difference between what is expected and what was read, in words; null = none. A `*` wait id
 * (the operation put the waiting label on) matches any id other than the one the dialog saw.
 */
export function factsDiffer(expected: Facts, now: Facts, basisRoundId: number | null): string | null {
  if (now.state !== expected.state) return now.state === 'open' ? t('这一条的状态变了') : t('这一条已经关闭');
  const er = expected.round;
  const roundSame = er.id === '*' ? now.round.last === 'labeled' && now.round.id !== null && now.round.id !== basisRoundId && now.round.since === er.since : now.round.last === er.last && now.round.id === er.id && now.round.since === er.since;
  if (!roundSame) return t('等前置标签这期间被摘掉或重新挂过（换了一轮等待）');
  if (JSON.stringify(now.flow) !== JSON.stringify(expected.flow)) {
    const added = now.flow.filter((x) => !expected.flow.includes(x));
    const gone = expected.flow.filter((x) => !now.flow.includes(x));
    return t('流程标签变了（{changes}）', { changes: [...added.map((x) => t('多了「{name}」', { name: x })), ...gone.map((x) => t('少了「{name}」', { name: x }))].join(t('、')) });
  }
  if (JSON.stringify(now.marks) !== JSON.stringify(expected.marks)) return t('这期间前置登记评论有新增或被改动');
  if (JSON.stringify(now.native) !== JSON.stringify(expected.native)) return t('这期间侧栏「Blocked by」变了');
  return null;
}

/**
 * GitHub#434 (plan v4, step 9): may the "等人处理" label be put back after a stop? Only when the one
 * thing that changed is other people's registrations (comments) or native relations — the item still
 * open, the same wait, no other flow label — and the label is missing. Anything else: no write.
 */
export function repauseAllowed(expected: Facts, now: Facts, basisRoundId: number | null, human: string): { ok: true } | { ok: false; why: string } {
  const h = human.toLowerCase();
  if (now.state !== 'open') return { ok: false, why: t('这一条已经关闭') };
  const er = expected.round;
  const roundSame = er.id === '*' ? now.round.last === 'labeled' && now.round.id !== null && now.round.id !== basisRoundId && now.round.since === er.since : now.round.last === er.last && now.round.id === er.id && now.round.since === er.since;
  if (!roundSame) return { ok: false, why: t('等前置标签这期间被摘掉或重新挂过') };
  const a = now.flow.filter((x) => x !== h);
  const b = expected.flow.filter((x) => x !== h);
  if (JSON.stringify(a) !== JSON.stringify(b)) return { ok: false, why: t('这一条的流程标签变了，可能已被转去别的流程') };
  if (now.flow.includes(h)) return { ok: false, why: t('「等人处理」标签仍在，不用补') };
  if (!expected.marks.every((x) => now.marks.includes(x)) || !expected.native.every((x) => now.native.includes(x))) return { ok: false, why: t('登记或侧栏关系少了，不是单纯的交错登记') };
  if (now.marks.length === expected.marks.length && now.native.length === expected.native.length) return { ok: false, why: t('没有看到别人的新登记') };
  return { ok: true };
}

/** The newest registration's prerequisites ([] = none in this wait). */
export function latestRefs(read: BlockedRead): Ref[] {
  return read.marks.length ? read.marks[read.marks.length - 1].refs : [];
}

/** GitHub#868: the newest registration's `not-before=` as written (null = it has none; '' = written empty), whether or not the daemon can read it. */
export function latestNotBefore(read: BlockedRead): string | null {
  return read.marks.length ? (read.marks[read.marks.length - 1].notBefore?.raw ?? null) : null;
}

/** GitHub#434: what the dialog says the confirm will do, one line per step. */
export function planLines(plan: Plan, selfRepo: string, names: { human: string; blocked: string }): string[] {
  const out: string[] = [];
  for (const s of plan.steps) {
    switch (s.name) {
      case 'pause':
        out.push(t('加上「{label}」暂停等待（daemon 看到它就不按任何一份登记接着干）', { label: names.human }));
        break;
      case 'relation':
        out.push(t('在 GitHub 上把 {ref} 设成本条的「Blocked by」（侧栏 Relationships 里看得到）', { ref: s.target ? refText(parseKey(s.target), selfRepo) : '' }));
        break;
      case 'comment':
        out.push(
          plan.notBefore !== null
            ? t('发一条登记评论，列出 {refs}，原样保留最早开工时间 {field}（daemon 只认最新一条登记，已有的会一起写进去）', { refs: plan.markRefs.map((r) => refText(r, selfRepo)).join(t('、')), field: `not-before=${plan.notBefore}` })
            : t('发一条登记评论，列出 {refs}（daemon 只认最新一条登记，已有的会一起写进去）', { refs: plan.markRefs.map((r) => refText(r, selfRepo)).join(t('、')) }),
        );
        break;
      case 'check':
        out.push(t('再读一遍：本轮最新登记就是这一条、期间没有别人的新登记'));
        break;
      case 'addBlocked':
        out.push(t('加上标签「{label}」', { label: names.blocked }));
        break;
      case 'unpause':
        out.push(t('去掉「{label}」，开始 / 恢复等前置', { label: names.human }));
        break;
      default:
        break;
    }
  }
  return out;
}

function parseKey(key: string): Ref {
  const i = key.lastIndexOf('#');
  return { repo: key.slice(0, i), number: Number(key.slice(i + 1)) };
}

/** The steps of a plan that write something ('check' only reads). */
export function planWrites(plan: Plan): BlockedStepPlan[] {
  return plan.steps.filter((s) => s.name !== 'check');
}

/**
 * GitHub#434 (PR #441 code review round 1): may "登记前置" be confirmed? One rule for the dialog and the
 * controller. Something new picked or restored; or nothing picked but the item already has prerequisites
 * the daemon counts (`current`) and the plan still has writes left — a registration stopped half way is
 * finished without inventing a new prerequisite. Never an item put on the waiting label with nothing to
 * wait for (the daemon would hand it straight to a person). null = may; else why not.
 */
export function confirmBlock(o: { picks: number; restore: number; current: number; plan: Plan }): string | null {
  if (!planWrites(o.plan).length) return o.picks || o.restore ? t('选的前置都已经登记过了，没有修改') : t('没有要补做的，也没有选新的前置');
  if (!o.picks && !o.restore && !o.current) return t('还没有选前置');
  return null;
}

// ---- the picker's search text (GitHub#448) ----

/**
 * What the "等前置…" search box holds, read one way for both its users — the window (candidates from
 * the board's copy, at once) and the back end (GitHub, after a pause in typing):
 *   - `number`: `4`, `#4`, `owner/repo#4` — the item with that number first, then every open item of
 *     that repository whose number starts with those digits (`repo` null = the item's own repository)
 *   - `url`: an issue / pull request address on GitHub (`…/issues/444`, `…/pull/445`, with or without
 *     the scheme, a trailing `/files`, `?…` or `#…`) — that one item, no prefix matching
 *   - `text`: anything else, searched by title
 */
export type RefQuery = { kind: 'number'; repo: string | null; digits: string } | { kind: 'url'; repo: string; number: number } | { kind: 'text' };

const OWNER_REPO = '([A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_.-]+)';
const NUMBER_RE = new RegExp(`^(?:${OWNER_REPO}#|#)?([0-9]+)$`);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `https://github.com` and the configured web address (another host in tests), without the scheme */
function webHosts(web: string): string[] {
  const out = new Set(['github.com', 'www.github.com']);
  const w = web.trim().replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, '');
  if (w) out.add(w.toLowerCase());
  return [...out];
}

export function parseRefQuery(text: string, web: string): RefQuery {
  const q = text.trim();
  const n = NUMBER_RE.exec(q);
  if (n) return { kind: 'number', repo: n[1] ? n[1].toLowerCase() : null, digits: n[2] };
  const bare = q.replace(/^[a-z]+:\/\//i, '');
  for (const host of webHosts(web)) {
    const m = new RegExp(`^${escapeRe(host)}/${OWNER_REPO}/(?:issues|pull)/([0-9]+)(?:[/?#].*)?$`, 'i').exec(bare);
    if (m) return { kind: 'url', repo: m[1].toLowerCase(), number: Number(m[2]) };
  }
  return { kind: 'text' };
}

/** how many rows the picker lists for a number */
export const NUMBER_PICK_LIMIT = 20;

/**
 * The rows a number search shows (GitHub#448), one rule for the window's board copy and the back end's
 * GitHub answer: open items of `repo` (lower-cased) whose number starts with `digits`, not the item
 * itself; the item with exactly that number first, the rest by number, largest first; at most
 * NUMBER_PICK_LIMIT. Within `pool` the first copy of an item wins (callers put GitHub's before the board's).
 */
export function rankByNumber<T extends { repo: string; number: number; state: string }>(pool: readonly T[], repo: string, digits: string, self: Ref): T[] {
  const r = repo.toLowerCase();
  const exact = /^0/.test(digits) ? -1 : Number(digits);
  const seen = new Set<string>();
  const hits: T[] = [];
  for (const x of pool) {
    const k = refKey({ repo: x.repo.toLowerCase(), number: x.number });
    if (seen.has(k)) continue;
    seen.add(k);
    if (x.repo.toLowerCase() !== r || x.state !== 'open') continue;
    if (r === self.repo.toLowerCase() && x.number === self.number) continue;
    if (!String(x.number).startsWith(digits)) continue;
    hits.push(x);
  }
  hits.sort((a, b) => (a.number === exact ? -1 : b.number === exact ? 1 : b.number - a.number));
  return hits.slice(0, NUMBER_PICK_LIMIT);
}

/**
 * What a source of a number search settled (GitHub#448, PR #452 review rounds 1–2): `decided` — items
 * read one by one (the exact number; a closed or missing one is in no row), `whole` — a repository
 * whose open items were read to the last page. A read that failed settles nothing.
 */
export interface NumberSettled {
  decided: string[];
  whole: string | null;
}

/** one source of rows, with what it settled */
export interface NumberLayer<T> {
  rows: readonly T[];
  settled: NumberSettled;
}

const settles = (s: NumberSettled, x: Ref) =>
  x.repo.toLowerCase() === (s.whole?.toLowerCase() ?? null) || s.decided.includes(refKey({ repo: x.repo.toLowerCase(), number: x.number }));

/**
 * The one rule for which source an item's row comes from (PR #452 review rounds 1–2): `layers` freshest
 * first — the exact number read now, then the repository's open list (read now or kept a minute), then
 * the board's copy. A row is dropped when a fresher layer settled that item, whether that layer has a
 * row for it (open) or not (closed, missing): the freshest word on an item wins. Used by the back end
 * (exact read + list) and the window (GitHub's answer + the board), then ranked by `rankByNumber`.
 */
export function layerRows<T extends Ref>(layers: readonly NumberLayer<T>[]): T[] {
  const out: T[] = [];
  layers.forEach((layer, i) => {
    for (const x of layer.rows) if (!layers.slice(0, i).some((f) => settles(f.settled, x))) out.push(x);
  });
  return out;
}

/** Everything the layers settled together (the back end hands this to the window, which puts the board's copies under it). */
export function settledOf(layers: readonly { settled: NumberSettled }[]): NumberSettled {
  return {
    decided: [...new Set(layers.flatMap((l) => l.settled.decided))],
    whole: layers.map((l) => l.settled.whole).find((w) => w !== null) ?? null,
  };
}

export const SETTLES_NOTHING: NumberSettled = { decided: [], whole: null };
