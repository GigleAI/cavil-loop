import type { SourceConfig, SourceSnapshot, SourceStatus } from '../shared/types';
import { GitHubClient, GitHubError, RateLimitError, failureInput, isStopped } from './github';
import { t } from '../shared/i18n';
import { classifyFailure } from '../shared/readFailure';
import { fetchSource, repoHistoryDue, type SourcePage } from './fetchSources';
import { BOARD_FULL_READ_EVERY_MS, boardCounts, checkSource, FULL_READ_EVERY_MS, type CheckResult, type SourceCheck } from './changeCheck';
import { deltaReady, readBoardChanges, readRepoChanges, unstableItems } from './delta';
import { relationsKnown } from './relations';
import { labelAt, loopKnown, namesAt, type LabelFor } from './loopBlocked';

export interface SyncRound {
  /** snapshot per source key: fresh where the read completed, previous otherwise */
  snapshots: Map<string, SourceSnapshot>;
  /** sources whose snapshot was replaced this round (to be written to the cache) */
  replaced: SourceSnapshot[];
  status: SourceStatus[];
  /** GitHub could not be reached at all this round */
  offline: boolean;
  /** GitHub#270: why (the error as raised); null when not offline */
  offlineReason: string | null;
  /** the credential was rejected (401): the caller must log out */
  authFailed: boolean;
  viewer: string | null;
  /**
   * GitHub#261: the change-check records to keep for the sources whose result this round
   * produced (key = source key). Only to be kept once that result has landed: a record vouches
   * for exactly the snapshot whose fetchedAt is its `snapshotAt`.
   */
  checks: Map<string, SourceCheck>;
  /** sources the check confirmed unchanged: their previous snapshot stays as it is (not in `replaced`) */
  unchanged: string[];
  /** GitHub#374: no request of this round went out (the read gate was closed from the start) */
  held: boolean;
  /** GitHub#545: the sources whose read of changes failed: the snapshot is untouched and its record still vouches for it */
  keepRecords: string[];
  /** GitHub#545: the sources whose read of changes was tried this round, and whether it failed */
  deltaTried: Map<string, boolean>;
  /** GitHub#545: the viewer check's version tag (REST /user, a 304 costs nothing); null = none this round */
  viewerTag: ViewerTag | null;
  /** GitHub#808: `adopt` refused the viewer (session over, the cache could not be bound to it): no source was read */
  stale?: boolean;
}

/** GitHub#545: who the credential belongs to, with the version tag of GitHub's answer saying so */
export interface ViewerTag {
  login: string;
  etag: string;
}

/** who-am-I's answer: the viewer, and GitHub's clock when it answered (null = it did not say) */
interface Viewer {
  tag: ViewerTag;
  serverAt: number | null;
}

/** GitHub#545: what a round gets beyond the sources and the records */
export interface RoundExtra {
  /**
   * GitHub#545: read only what changed where a snapshot allows it. GitHub#558: GitHub's clock at the
   * round's start then comes from the round's first answer (who am I, its Date header); an answer
   * without one = no read of changes this round (every source as before: checked, read in full).
   */
  byChanges: boolean;
  /** the viewer this session confirmed last, with its tag (null = not yet) */
  viewer: ViewerTag | null;
  /** sources whose read of changes failed too often: read in full this round */
  forceFull: Set<string>;
  /**
   * GitHub#957: a phone's round in the background (about 30 s, maybe a new process): go on from the cache. A snapshot
   * that passes every check but has no record of this process is read by changes, and nothing is read in full because
   * time is up — the time of the latest full read stays, so the next round in front does it.
   */
  fromCache?: boolean;
  /** how often a board read by changes is read in full anyway (tests shorten it) */
  boardFullReadEveryMs?: number;
  /**
   * GitHub#808: who-am-I answered — bind the cache to this account before anything is read; false = it could
   * not be (session over, the database refused): the round reads no source.
   */
  adopt?: (login: string) => Promise<boolean>;
  /** GitHub#808: a page of a source's read is complete: show it now (adds and updates only) */
  onPage?: (src: SourceConfig, page: SourcePage) => void;
  /**
   * GitHub#808: how many items of this source the pages handed out so far really landed (saved and shown) —
   * waits for those pages' writes. The one count a failed source's status and log line give; absent = none landed.
   */
  landed?: (src: SourceConfig) => Promise<number>;
  /** GitHub#808: a source's read is over — read whole (land it now, without waiting for the others), confirmed unchanged or failed */
  onSource?: (src: SourceConfig, outcome: { kind: 'read'; snap: SourceSnapshot } | { kind: 'unchanged' } | { kind: 'failed' }, status: SourceStatus) => Promise<void>;
}

/** GitHub#545: who the credential belongs to — REST /user with the last version tag (a 304 is not counted against the quota) */
async function whoAmI(client: GitHubClient, known: ViewerTag | null): Promise<Viewer> {
  const a = await client.tagged({ stage: 'viewer' }).conditional('GET', '/user', known?.etag ?? null);
  if (a.status === 304) {
    if (!known) throw new GitHubError('http', t('登录账号检查回了 304，但没有上一次的记录'));
    return { tag: { login: known.login, etag: a.etag }, serverAt: a.serverAt };
  }
  const login = (a.body as { login?: unknown } | null)?.login;
  if (typeof login !== 'string' || !login) throw new GitHubError('http', t('GitHub 没有说明当前登录的账号'));
  return { tag: { login, etag: a.etag }, serverAt: a.serverAt };
}

/** GitHub#462: does this snapshot carry the closed items with this pending label? (a board reads every item) */
export function pendingKnown(src: SourceConfig, snap: SourceSnapshot, label: string): boolean {
  return src.kind !== 'repo' || (snap.pendingLabel ?? '') === label.trim();
}

/**
 * One sync round. Each source's snapshot is replaced only by a complete read: a source whose read
 * failed anywhere (any page) keeps its previous snapshot, so a failure never looks like "items
 * disappeared". GitHub#808: the pages it did read are handed out as they come (`extra.onPage`: added
 * and updated, never dropped), and a source read whole is handed out at once (`extra.onSource`); its
 * failed status counts the items its pages showed (`landed`).
 *
 * GitHub#261: before reading a source, the change check asks GitHub whether it
 * changed since the snapshot in `previous` (changeCheck.ts). Confirmed unchanged =
 * that snapshot stays, untouched, and the status says it was confirmed this round;
 * anything else = the full read, as before.
 */
export async function syncRound(
  client: GitHubClient,
  sources: SourceConfig[],
  previous: Map<string, SourceSnapshot>,
  now: number,
  /** GitHub#261: the change-check records kept from earlier rounds (empty: every source is read in full) */
  recorded: Map<string, SourceCheck> = new Map(),
  /** GitHub#261: a source is read in full at least this often; 0 = no change check at all (every round reads every source in full, as before) */
  fullReadEveryMs: number = FULL_READ_EVERY_MS,
  /** GitHub#324: one source is over — read, confirmed unchanged or failed (the round's progress) */
  onSourceDone: () => void = () => {},
  /** GitHub#429: the "waiting for a prerequisite" label setting; '' = the loop's registrations are not read */
  loopFor: LabelFor = '',
  /** GitHub#462: the pending ("等人处理") label setting; '' = a repository's closed items carrying it are not read
   *  (GitHub#569: per repository when a function — a repository source is read under its own name) */
  pendingFor: LabelFor = '',
  /** GitHub#545: read by changes or not, the confirmed viewer, the sources to read in full */
  extra: RoundExtra = { byChanges: false, viewer: null, forceFull: new Set() },
): Promise<SyncRound> {
  const keep = () => new Map([...previous].filter(([k]) => sources.some((s) => s.key === k)));
  // GitHub#401: the source's organisation, for a failure GitHub's words do not name one in
  const orgOf = (s: SourceConfig) => (s.kind === 'project' ? (s.ownerType === 'org' ? s.owner : undefined) : s.owner);
  // GitHub#755: the one way a failed source is said — after who-am-I failed (every source) or its own read failed
  const failedStatus = (s: SourceConfig, e: unknown, landed = 0): SourceStatus => {
    const prev = previous.get(s.key);
    return {
      sourceKey: s.key,
      ok: false,
      error: (e as Error).message,
      dataFrom: prev && !prev.partial ? prev.fetchedAt : null,
      rateLimited: e instanceof RateLimitError,
      failure: classifyFailure(failureInput(e), orgOf(s), s.kind === 'project'),
      ...(isStopped(e) ? { stopped: true } : {}),
      ...(landed > 0 ? { landed } : {}),
    };
  };

  let viewer: string | null = null;
  let viewerTag: ViewerTag | null = null;
  // GitHub#558: GitHub's clock at the round's start, from the who-am-I answer; null = no read of changes
  let serverAt: number | null = null;
  try {
    const who = await whoAmI(client, extra.viewer);
    viewerTag = who.tag;
    viewer = who.tag.login;
    if (extra.byChanges) serverAt = who.serverAt;
  } catch (e) {
    const err = e as GitHubError;
    // GitHub#807: every source ends here, unread
    for (const s of sources) client.tagged({ source: s.key }).noteSource('failed', 0, err);
    const authFailed = err instanceof GitHubError && err.kind === 'auth';
    const offline = !(err instanceof GitHubError) || err.kind === 'network';
    const limited = err instanceof RateLimitError;
    return {
      snapshots: keep(),
      replaced: [],
      status: sources.map((s) => failedStatus(s, err)),
      offline,
      offlineReason: offline ? err.message || null : null,
      authFailed,
      viewer: null,
      checks: new Map(),
      unchanged: [],
      held: limited && !err.sent,
      keepRecords: [],
      deltaTried: new Map(),
      viewerTag: null,
    };
  }

  // GitHub#808: the cache belongs to this account before any page of this round may land in it
  if (extra.adopt && !(await extra.adopt(viewer))) {
    return {
      snapshots: keep(),
      replaced: [],
      status: [],
      offline: false,
      offlineReason: null,
      authFailed: false,
      viewer,
      checks: new Map(),
      unchanged: [],
      held: false,
      keepRecords: [],
      deltaTried: new Map(),
      viewerTag,
      stale: true,
    };
  }
  const snapshots = keep();
  const replaced: SourceSnapshot[] = [];
  const status: SourceStatus[] = [];
  let authFailed = false;
  const checks = new Map<string, SourceCheck>();
  const unchanged: string[] = [];
  const keepRecords: string[] = [];
  const deltaTried = new Map<string, boolean>();
  // GitHub#261: one count query for every board, then each source checks before it reads
  const checking = fullReadEveryMs > 0;
  // GitHub#558: the round was to read by changes, but who-am-I's answer carried no clock
  const clockMissing = extra.byChanges && serverAt === null;
  // GitHub#374: a rate limit here closed the read gate — every source below then fails at its first read, sending nothing
  const counts = checking
    ? await boardCounts(client.tagged({ stage: 'board-count' }), sources).catch((e) => {
        if (e instanceof RateLimitError) return new Map<string, number>();
        throw e;
      })
    : new Map<string, number>();
  type Outcome = { kind: 'read'; snap: SourceSnapshot } | { kind: 'unchanged' };
  const pageSink = (src: SourceConfig) => (page: SourcePage) => extra.onPage?.(src, page);
  // GitHub#807: `client` here is tagged with the source, so every request it makes is logged under it
  const readOne = async (src: SourceConfig, client: GitHubClient): Promise<Outcome> => {
    const prev = previous.get(src.key);
    // GitHub#569: a repository is read under its own names; a board's items under each one's repository's
    const pendingLabel = src.kind === 'repo' ? labelAt(pendingFor, `${src.owner}/${src.name}`) : '';
    const loopLabel: LabelFor = src.kind === 'repo' ? namesAt(loopFor, `${src.owner}/${src.name}`) : loopFor;
    const old = recorded.get(src.key);
    // a record vouches only for the very snapshot it was taken for — and never for one whose
    // relations are unknown (GitHub#349: cached before they were read): "nothing changed" must
    // not keep that snapshot, only a full read can fill them in
    // GitHub#429: nor for one whose loop registrations were read under another label setting (or not at all)
    // GitHub#462: nor for a repository snapshot whose closed pending items were read for another label (or not at all)
    const sound = prev !== undefined && relationsKnown(prev.items) && loopKnown(prev.items, loopLabel) && pendingKnown(src, prev, pendingLabel);
    const usable = sound && old && old.snapshotAt === prev.fetchedAt ? old : null;
    // GitHub#957: the cache alone is enough to start from in the background
    const cached = extra.fromCache === true && sound && !prev.partial && deltaReady(prev, src);
    // GitHub#545: a board read item by item is read in full only hourly; one that cannot be (or a repository) every 10 minutes
    const byChanges = (usable !== null || cached) && serverAt !== null && !extra.forceFull.has(src.key) && deltaReady(prev, src);
    const fullEvery = byChanges && src.kind === 'project' ? Math.max(fullReadEveryMs, extra.boardFullReadEveryMs ?? BOARD_FULL_READ_EVERY_MS) : fullReadEveryMs;
    let checked: CheckResult | null = null;
    if (checking) {
      try {
        // GitHub#545: a board read by changes also asks each of its repositories (an issue's own change
        // does not always move its board item); one read in full keeps the check it had before
        const repos = src.kind === 'project' && byChanges && prev ? prev.items.map((it) => it.repo) : [];
        checked = await checkSource(client, src, usable, counts, repos);
      } catch (e) {
        // GitHub#374: rate limited — no full read now (it would be refused, or spend what is left)
        if (e instanceof RateLimitError) throw e;
        checked = null; // could not tell: read in full, keep no record
      }
    }
    // GitHub#558: a round meant to read by changes that got no GitHub clock reads every source in full —
    // not even "the check says unchanged" keeps a snapshot then (what the round promises when the clock is missing)
    // GitHub#718: a repository whose whole history is due (never read: just added, or cached before #718) is read in full now
    const timeUp = !extra.fromCache && ((usable !== null && now - usable.fullAt >= fullEvery) || (src.kind === 'repo' && repoHistoryDue(prev, now)));
    const fullDue = (!usable && !cached) || clockMissing || timeUp;
    const fullAt = usable?.fullAt ?? prev?.fullReadAt ?? 0;
    // GitHub#545: items read too close to their last change are confirmed every round, whatever the check says
    const unsure = byChanges && prev ? unstableItems(prev, src).length > 0 : false;
    if (checked?.unchanged && usable && !fullDue && !unsure) {
      // the previous snapshot stays exactly as it is: not re-stamped, not written again, and
      // never fed as a new read (a read's time is evidence for edits in flight — GitHub#229)
      checks.set(src.key, { ...checked.record, snapshotAt: usable.snapshotAt, fullAt: usable.fullAt });
      return { kind: 'unchanged' };
    }
    // GitHub#545: read only what changed, when the snapshot allows it and a full read is not due
    if (byChanges && !fullDue && checked && prev) {
      deltaTried.set(src.key, false);
      try {
        const d =
          src.kind === 'project'
            ? await readBoardChanges(client, src, prev, serverAt!, counts.get(src.key) ?? null, now, loopLabel, pageSink(src))
            : await readRepoChanges(client, src, prev, serverAt!, now, loopLabel, pendingLabel, undefined, pageSink(src));
        if (d.kind === 'read') {
          checks.set(src.key, { ...checked.record, snapshotAt: d.snap.fetchedAt, fullAt });
          return { kind: 'read', snap: d.snap };
        }
        // anything a read of changes cannot handle: the full read below
      } catch (e) {
        // GitHub#755: nor one the time limit of a refresh by hand stopped (it says nothing about reading by changes)
        if (!(e instanceof RateLimitError) && !isStopped(e)) deltaTried.set(src.key, true);
        // the snapshot is untouched and its record still vouches for it: the next round finds the same
        // changes from the same point (a read of changes again — not a full read), until it fails too often
        keepRecords.push(src.key);
        throw e;
      }
    }
    const snap = await fetchSource(client, src, now, loopLabel, pendingLabel, serverAt, prev, pageSink(src));
    // the tags were taken before this read began: a change in between is seen again next round
    if (checked) checks.set(src.key, { ...checked.record, snapshotAt: snap.fetchedAt, fullAt: now });
    return { kind: 'read', snap };
  };
  // the sources go on side by side, as before; their requests still leave one at a time (GitHub#545: the send queue)
  // GitHub#807: each source's requests are logged under it, and its end with one more line
  // GitHub#808: and its result is handed out as soon as it is over (a failure of the caller's landing is the caller's)
  // GitHub#808: each source's status is decided once, when it ends — handed out with its result and returned as is
  const statusOf = new Map<string, SourceStatus>();
  const over = async (src: SourceConfig, o: Outcome | { kind: 'failed' }, st: SourceStatus) => {
    statusOf.set(src.key, st);
    try {
      await extra.onSource?.(src, o, st);
    } catch {
      /* the caller says so itself */
    }
  };
  const logged = async (src: SourceConfig): Promise<Outcome> => {
    const own = client.tagged({ source: src.key });
    const began = Date.now();
    let o: Outcome;
    try {
      o = await readOne(src, own);
    } catch (e) {
      // GitHub#808: what its pages really landed (their writes done), not what they handed out
      const n = extra.landed ? await extra.landed(src).catch(() => 0) : 0;
      own.noteSource('failed', Date.now() - began, e, n);
      await over(src, { kind: 'failed' }, failedStatus(src, e, n));
      throw e;
    }
    own.noteSource(o.kind, Date.now() - began);
    // confirmed current as of this round: `dataFrom` says so (the open detail follows it)
    await over(src, o, { sourceKey: src.key, ok: true, error: null, dataFrom: o.kind === 'read' ? o.snap.fetchedAt : now });
    return o;
  };
  const results = await Promise.allSettled(sources.map((src) => logged(src).finally(onSourceDone)));
  results.forEach((r, i) => {
    const src = sources[i];
    const st = statusOf.get(src.key)!;
    if (r.status === 'fulfilled' && r.value.kind === 'unchanged') {
      unchanged.push(src.key);
    } else if (r.status === 'fulfilled' && r.value.kind === 'read') {
      const snap = r.value.snap;
      snapshots.set(src.key, snap);
      replaced.push(snap);
    } else if (r.status === 'rejected') {
      checks.delete(src.key);
      const err = r.reason as Error;
      if (err instanceof GitHubError && err.kind === 'auth') authFailed = true;
    }
    status.push(st);
  });
  return { snapshots, replaced, status, offline: false, offlineReason: null, authFailed, viewer, checks, unchanged, held: false, keepRecords, deltaTried, viewerTag };
}
