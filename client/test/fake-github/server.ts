// Local fake GitHub for the unit and UI tests: GraphQL (viewer + Project
// items), REST issue lists with Link pagination, and the OAuth device flow.
// Serves the recorded `cavil project` pages by default. Every request is
// logged so tests can assert what the client actually asked for.

import { handleBlockedRest } from './blocked';
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { AddressInfo, Socket } from 'node:net';
import { defaultWritable, digest, enrich, handleGraphql, handleRest, withRelationFields, type Store, type WritableState } from './writes';

export type { WritableState } from './writes';

const here = dirname(fileURLToPath(import.meta.url));

export interface FixtureProjectPage {
  id: string;
  title: string;
  url: string;
  fields: { nodes: unknown[] };
  views?: { nodes: any[] };
  items: { totalCount: number; pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: any[] };
}

/**
 * GitHub#572: the recordings age with the calendar. The client keeps a closed repository item only
 * while it was updated within the last 14 days (`REPO_RECENT_DAYS`), so a closed item recorded on
 * 11-05 left the repository read on 11-16 and a UI test that needed it went red. A loader asked for
 * the recordings "as of" a moment moves every item's own times (created / updated / closed / merged)
 * forward by the whole days between the recording and that moment: the recording moment then lies
 * less than a day before it, and every item keeps its distance to it and to every other item. Board
 * configuration (iteration start dates, milestone due dates) is not an item's time and is not moved.
 *
 * `null` = as recorded. That is the default for every caller (the unit tests bring their own fixed
 * "now"); the UI tests' bridge sets the moment once per process (`serveRecordingsAt`), so the fake's
 * default data and every expectation a test reads from these loaders move together (one offset).
 */
const DAY_MS = 86_400_000;
const RECORDED_TIME_KEYS = new Set(['created_at', 'updated_at', 'closed_at', 'merged_at', 'createdAt', 'updatedAt', 'closedAt', 'mergedAt']);
let recordingsAt: number | null = null;

/** GitHub#572: serve the recordings as of this moment (epoch ms) from now on; null = as recorded */
export function serveRecordingsAt(at: number | null): void {
  if (at !== null && !Number.isFinite(at)) throw new Error(`serveRecordingsAt: not a moment: ${at}`);
  recordingsAt = at;
}

/** GitHub#572: whole days from the recording to `at`, in ms (negative when `at` is before it); never past `at` */
export function recordingShiftMs(recordedAt: string, at: number): number {
  const from = Date.parse(recordedAt);
  if (!Number.isFinite(from) || !Number.isFinite(at)) throw new Error(`recordingShiftMs: cannot read ${recordedAt} / ${at}`);
  return Math.floor((at - from) / DAY_MS) * DAY_MS;
}

/** GitHub#572: a copy of `data` with every item time moved by `ms`, written the way it was (with or without milliseconds) */
export function shiftRecorded<T>(data: T, ms: number): T {
  const walk = (v: any, key: string | null): any => {
    if (Array.isArray(v)) return v.map((x) => walk(x, null));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    if (typeof v === 'string' && key !== null && RECORDED_TIME_KEYS.has(key)) {
      const t = Date.parse(v);
      if (!Number.isFinite(t)) throw new Error(`shiftRecorded: ${key} is not a time: ${v}`);
      const out = new Date(t + ms).toISOString();
      return /\.\d+Z$/.test(v) ? out : out.replace(/\.\d+Z$/, 'Z');
    }
    return v;
  };
  return walk(data, null);
}

function loadRecording(file: string, key: 'pages' | 'issues', at: number | null): any[] {
  const rec = JSON.parse(readFileSync(join(here, '../fixtures', file), 'utf8'));
  return at === null ? rec[key] : shiftRecorded(rec[key], recordingShiftMs(rec.recordedAt, at));
}

/** `at`: GitHub#572 — the moment to serve the recording as of (default: the one the bridge set, else as recorded) */
export function loadCavilProjectPages(at: number | null = recordingsAt): FixtureProjectPage[] {
  return loadRecording('cavil-project-11.pages.json', 'pages', at);
}
export function loadCavilRepoIssues(at: number | null = recordingsAt): any[] {
  return loadRecording('cavil-loop.issues.json', 'issues', at);
}

/** GitHub#349: the board issues that have relations, recorded with them (see record.mjs) */
export function loadRelationPages(at: number | null = recordingsAt): FixtureProjectPage[] {
  return loadRecording('cavil-project-11.relations.json', 'pages', at);
}
/** GitHub#349: the repository's issues with their relation counts and relations (see record.mjs) */
export function loadRelationIssues(at: number | null = recordingsAt): any[] {
  return loadRecording('cavil-loop.relations.json', 'issues', at);
}

export interface DeviceGrant {
  deviceCode: string;
  userCode: string;
  state: 'pending' | 'approved' | 'denied' | 'expired';
  slowDownOnce?: boolean;
  token: string;
  /** the app the device code was requested for; polling must use the same one */
  clientId: string;
  /** GitHub App style grant: the token expires and comes with a refresh token */
  refreshToken?: string;
  expiresIn?: number;
  refreshExpiresIn?: number;
}

export interface FakeState {
  viewer: string;
  validTokens: Set<string>;
  /** key: `${ownerType}/${owner}/${number}` lower-cased -> GraphQL pages */
  projects: Map<string, FixtureProjectPage[]>;
  /** key: `owner/name` lower-cased -> REST issues */
  repos: Map<string, any[]>;
  restPageSize: number;
  /** drop every connection (simulates being offline) */
  offline: boolean;
  /** drop only API connections (sign-in / refresh still answer) */
  offlineApi: boolean;
  /** fail a given Project page index (0-based) with HTTP 502 */
  failProjectPage: Map<string, number>;
  /** fail REST lists for a repo with HTTP 502 on this page (1-based) */
  failRepoPage: Map<string, number>;
  /** the fake's OAuth app (an OAuth-app-shaped ID) */
  oauthClientId: string;
  /** the fake's GitHub App (a GitHub-App-shaped ID); both are accepted */
  appClientId: string;
  /** refresh token -> Client ID it was issued to: refreshing needs that same app, as on GitHub */
  refreshClients: Map<string, string>;
  grants: DeviceGrant[];
  deviceInterval: number;
  deviceExpiresIn: number;
  nextGrant: Partial<DeviceGrant>;
  /** `scope` sent with the latest device-code request */
  lastScope: string | null;
  /** client_id of every device-code request, in order */
  deviceClientIds: string[];
  /** token -> login; tokens not listed are `viewer` */
  tokenViewers: Map<string, string>;
  /** login -> repos (`owner/name` lower-cased) that answer 404 for that account */
  deniedRepos: Map<string, Set<string>>;
  /** responses of matching paths wait for `release()` (after the response is computed) */
  holds: { match: (path: string, entry: LoggedRequest) => boolean; gate: Promise<void> }[];
  /**
   * GitHub#250: REST writes whose connection is dropped. `apply: 'now'` = carried out, then the
   * answer is lost; `apply: 'later'` = the client sees the connection drop at once, the write is
   * carried out only when `land()` of `lateWhen` is called (it arrived and lands late).
   */
  lost: { match: (entry: LoggedRequest) => boolean; apply: 'now' | 'later'; pending: (() => void)[]; caught: number; then?: () => void }[];
  /** live refresh tokens -> the access token they were issued with (GitHub rotates both on refresh) */
  refreshTokens: Map<string, string>;
  refreshSeq: number;
  /** canned answers for the token endpoint, used once each, in order: `refresh` = refresh requests, `poll` = device-flow polls */
  tokenAnswers: { kind: 'refresh' | 'poll'; status: number; body?: unknown; raw?: string }[];
  /** GitHub#270: canned answers for the identity query (CavilViewer), used once each, in order; `raw` = sent as is */
  viewerAnswers: { status: number; body?: unknown; raw?: string }[];
  /** the writable side (labels, milestones, comments, PRs, …), see writes.ts */
  w: WritableState;
  /** GitHub#261: answer matching change-check requests (board field / item lists, repo HEAD) this way; null = honestly */
  checkFault: ((e: LoggedRequest) => CheckFault | null) | null;
  /**
   * GitHub#364: break the answer of a request after it was read (and acted on): `close` = the
   * connection drops before a byte of answer; `cut` = the head and half the body go out, then
   * the connection drops. GitHub#802: `hang` = not a byte of answer, the connection stays open;
   * `stall` = the head and half the body go out, then nothing more, the connection stays open.
   * Asked once per answer; null = answer honestly.
   */
  breakAnswer: ((e: LoggedRequest) => 'close' | 'cut' | 'hang' | 'stall' | null) | null;
  /**
   * GitHub#374: answer an API request (GraphQL: operation + variables filled) this way instead of
   * honestly — a 5xx, a rate limit with its headers, …; null = honestly. Asked once per request.
   */
  answerOverride: ((e: LoggedRequest) => CannedAnswer | null) | null;
  /**
   * GitHub#395: releases with attachments, key `owner/name` lower-cased. A draft is not found by its
   * tag (as on GitHub) and only shows in the list. The attachment's API address answers with a
   * redirect to the file (`redirect`: somewhere else instead); the file is served, without any
   * credential asked, under the web base's `/release-assets/<id>`.
   */
  releases: Map<string, FakeRelease[]>;
  /**
   * GitHub#401: organisations (lower-cased) that refuse this app, as GitHub does: `oauth` = OAuth
   * App access restrictions (not approved yet), `sso` = SAML single sign-on not authorised for this
   * token. Every read of that organisation's Projects (the board read, the item count, the picker)
   * gets GitHub's refusal; `hidden` = the organisation is also left out of the viewer's list.
   */
  restrictedOrgs: Map<string, { kind: 'oauth' | 'sso'; hidden?: boolean }>;
  /**
   * GitHub#401: the picker's lists. login -> organisations the account belongs to (as spelt on
   * GitHub); absent = every organisation that owns a Project here. Projects listed are the ones in
   * `projects` (title from the first page) plus `extraProjects`, key `org/<owner>` / `user/<owner>`
   * lower-cased.
   */
  memberOrgs: Map<string, string[]>;
  extraProjects: Map<string, { number: number; title: string; closed?: boolean }[]>;
  /** GitHub#401: X-OAuth-Scopes sent with every API answer; null = not sent (a GitHub App's token) */
  oauthScopes: string | null;
  /**
   * GitHub#713: the account's notification inbox, as GitHub keeps it — threads in GitHub's own shape
   * (`id`, `unread`, `reason`, `updated_at`, `subject`, `repository`), newest first when listed; the
   * comments their `latest_comment_url` points at (key: the API path, e.g.
   * `/repos/o/r/issues/comments/7`); `refuse` = every inbox read and mark-read answers this status
   * (a GitHub App's token gets 403), `refuseMark` = only mark-read does; `pollSecs` = X-Poll-Interval.
   */
  inbox: { threads: any[]; comments: Map<string, any>; refuse: number | null; refuseMark: number | null; pollSecs: number };
  /**
   * GitHub#545: the account's two hourly quotas, as GitHub keeps them. Every API answer carries the
   * x-ratelimit-* headers of the quota it drew on (a 304 too); a REST answer other than a 304 costs 1,
   * a GraphQL answer `graphqlCost(entry)` points. `resetAt` in epoch s. (GitHub#558: the client no longer
   * reads the rate-limit endpoint; the fake does not serve it, so a call would show up as a 404 in the log.)
   */
  quota: { graphql: FakeQuota; core: FakeQuota };
  /** GitHub#545: points a GraphQL request costs (default 1) */
  graphqlCost: (e: LoggedRequest) => number;
  /** GitHub#545: the server's clock for the Date header (epoch ms); default the real one */
  serverNow: () => number;
  /** GitHub#558: answer this request without a Date header at all (GitHub's clock missing); null = always send one */
  noDate: ((e: LoggedRequest) => boolean) | null;
  /**
   * GitHub#545: the board read (and the by-id read) carry each item's own `updatedAt` (the item's
   * `updatedAt` if set, else its content's). Off by default: snapshots then lack it and every board is
   * read in full, as before #545 (the tests written before keep their requests).
   */
  itemTimes: boolean;
}

/** GitHub#545: one hourly quota of the fake account */
export interface FakeQuota {
  limit: number;
  used: number;
  /** epoch seconds */
  resetAt: number;
}

export interface FakeRelease {
  tag: string;
  draft?: boolean;
  assets: { id: number; name: string; bytes: Buffer; redirect?: string }[];
}

/** GitHub#374: one answer as sent: status, JSON body, extra headers */
export interface CannedAnswer {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/**
 * GitHub#261: how the fake answers one change-check request instead of honestly: an HTTP error,
 * a 200 without a version tag, or 304 whatever changed (a GitHub that lags behind its own data).
 */
export type CheckFault = { status: number } | 'no-etag' | 'not-modified';

export interface LoggedRequest {
  method: string;
  path: string;
  operation?: string;
  variables?: Record<string, unknown>;
  auth: string | null;
  status: number;
  /** parsed JSON body of a REST request that has one */
  body?: unknown;
  /** GitHub#364: how `breakAnswer` broke this request's answer */
  broken?: 'close' | 'cut' | 'hang' | 'stall';
  /** GitHub#802: which connection it came on (1 = the first the fake accepted) */
  conn?: number;
}

export interface FakeGitHub {
  url: string;
  api: string;
  web: string;
  state: FakeState;
  log: LoggedRequest[];
  /** mark the pending grant for this user code (or the latest) approved/denied/expired */
  resolveGrant(state: DeviceGrant['state'], userCode?: string): DeviceGrant;
  /** hold responses of paths containing `fragment` until the returned function is called */
  hold(fragment: string): () => void;
  /** hold responses of requests matching `pred` (GraphQL: operation + variables are filled) until released */
  holdWhen(pred: (entry: LoggedRequest) => boolean): () => void;
  /** GitHub#250: matching REST writes are carried out, then their connection is dropped (the answer is lost) */
  dropAnswerWhen(pred: (entry: LoggedRequest) => boolean, then?: () => void): { caught: () => number; stop: () => void };
  /** GitHub#250: matching REST writes see the connection drop at once and are carried out only on `land()` */
  lateWhen(pred: (entry: LoggedRequest) => boolean): { caught: () => number; land: () => void; stop: () => void };
  /**
   * GitHub#359: a REST write by another account carried out at once, without a request (so it can be
   * done from inside `dropAnswerWhen`'s `then`, in the same moment as the write it follows).
   */
  actAs(login: string, method: string, path: string, body?: unknown): void;
  /** everything writable, serialised: equal before / after = GitHub changed nothing */
  digest(): string;
  /** requests that ask GitHub to change something (REST non-GET except the markdown renderer, GraphQL mutations) */
  writes(): LoggedRequest[];
  close(): Promise<void>;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => resolve(b));
  });
}

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

/** GitHub#261: a version tag over exactly what the answer carries (GitHub's are a hash of the body too). */
export function etagOf(body: unknown): string {
  return `"${createHash('sha256').update(JSON.stringify(body)).digest('hex')}"`;
}

/**
 * GitHub#261: a REST list answer the way GitHub sends it to a conditional request — the tag
 * matches If-None-Match: 304, no body, no Link header (GitHub sends none with a 304, measured);
 * otherwise 200 with ETag (and the body unless HEAD).
 */
function conditional(req: IncomingMessage, res: ServerResponse, entry: LoggedRequest, body: unknown, headers: Record<string, string> = {}, fault: CheckFault | null = null) {
  const tag = etagOf(body);
  if (fault && typeof fault === 'object') {
    entry.status = fault.status;
    res.writeHead(fault.status, { 'Content-Type': 'application/json' });
    return res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ message: 'fault' }));
  }
  if (fault === 'no-etag') {
    entry.status = 200;
    res.writeHead(200, { 'Content-Type': 'application/json', ...headers });
    return res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body));
  }
  if (fault === 'not-modified' || req.headers['if-none-match'] === tag) {
    entry.status = 304;
    res.writeHead(304, { ETag: tag });
    return res.end();
  }
  entry.status = 200;
  res.writeHead(200, { 'Content-Type': 'application/json', ETag: tag, ...headers });
  res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body));
}

export async function startFakeGitHub(init: Partial<FakeState> = {}): Promise<FakeGitHub> {
  const state: FakeState = {
    viewer: 'user-1',
    validTokens: new Set(['gho_faketoken000000000000000000000001']),
    projects: new Map([['org/gigleai/11', loadCavilProjectPages()]]),
    repos: new Map([['gigleai/cavil-loop', loadCavilRepoIssues()]]),
    restPageSize: 100,
    offline: false,
    offlineApi: false,
    failProjectPage: new Map(),
    failRepoPage: new Map(),
    oauthClientId: 'Ov23lifakeoauthapp00',
    appClientId: 'Iv1.fakeappclientid',
    refreshClients: new Map(),
    grants: [],
    deviceInterval: 1,
    deviceExpiresIn: 900,
    nextGrant: {},
    lastScope: null,
    deviceClientIds: [],
    tokenViewers: new Map(),
    deniedRepos: new Map(),
    holds: [],
    lost: [],
    refreshTokens: new Map(),
    refreshSeq: 0,
    tokenAnswers: [],
    viewerAnswers: [],
    w: defaultWritable(),
    checkFault: null,
    breakAnswer: null,
    answerOverride: null,
    releases: new Map(),
    restrictedOrgs: new Map(),
    memberOrgs: new Map(),
    extraProjects: new Map(),
    oauthScopes: null,
    quota: { graphql: { limit: 1_000_000, used: 0, resetAt: 4102444800 }, core: { limit: 1_000_000, used: 0, resetAt: 4102444800 } },
    graphqlCost: () => 1,
    serverNow: () => Date.now(),
    noDate: null,
    itemTimes: false,
    inbox: { threads: [], comments: new Map(), refuse: null, refuseMark: null, pollSecs: 60 },
    ...init,
  };
  const store: Store = { projects: state.projects, repos: state.repos, w: state.w };
  enrich(store);
  const log: LoggedRequest[] = [];
  const sockets = new Set<Socket>();
  // GitHub#802: each accepted connection's number, for `LoggedRequest.conn`
  const connNo = new WeakMap<Socket, number>();
  let conns = 0;
  let grantSeq = 0;

  const server: Server = createServer(async (req, res) => {
    if (state.offline || (state.offlineApi && (req.url ?? '').startsWith('/api/'))) {
      req.socket.destroy();
      return;
    }
    if (state.w.dropWrites && req.method !== 'GET' && req.method !== 'HEAD' && (req.url ?? '').startsWith('/api/') && req.url !== '/api/graphql') {
      req.socket.destroy();
      return;
    }
    const url = new URL(req.url ?? '/', 'http://x');
    const auth = (req.headers.authorization as string | undefined) ?? null;
    const entry: LoggedRequest = { method: req.method ?? 'GET', path: url.pathname + url.search, auth, status: 0, conn: connNo.get(req.socket) };
    log.push(entry);
    if (url.pathname === '/api/user') entry.operation = 'user';
    // GitHub#545: GitHub's clock, and the quota every API answer draws on, in its headers
    const writeHead = res.writeHead.bind(res) as (...a: unknown[]) => ServerResponse;
    res.writeHead = ((status: number, ...rest: unknown[]) => {
      // a test's own clock when its harness sends one (x-fake-now), else the fake's
      const told = Number(req.headers['x-fake-now']);
      if (state.noDate?.(entry)) {
        res.sendDate = false;
        res.removeHeader('Date');
      } else res.setHeader('Date', new Date(Number.isFinite(told) && told > 0 ? told : state.serverNow()).toUTCString());
      if (url.pathname.startsWith('/api/')) {
        const gql = url.pathname === '/api/graphql';
        const q = gql ? state.quota.graphql : state.quota.core;
        if (gql ? status !== 401 : status >= 200 && status < 300) q.used += gql ? state.graphqlCost(entry) : 1;
        res.setHeader('X-RateLimit-Resource', gql ? 'graphql' : 'core');
        res.setHeader('X-RateLimit-Limit', String(q.limit));
        res.setHeader('X-RateLimit-Used', String(q.used));
        res.setHeader('X-RateLimit-Remaining', String(Math.max(0, q.limit - q.used)));
        res.setHeader('X-RateLimit-Reset', String(q.resetAt));
      }
      return writeHead(status, ...rest);
    }) as typeof res.writeHead;
    // GitHub#364: every answer leaves through res.end — that is where it is broken on purpose
    const end = res.end.bind(res) as (...a: unknown[]) => ServerResponse;
    res.end = ((...a: unknown[]) => {
      if (!entry.status) entry.status = res.statusCode;
      const how = state.breakAnswer?.(entry) ?? null;
      const chunk = typeof a[0] === 'string' || Buffer.isBuffer(a[0]) ? Buffer.from(a[0] as string) : null;
      if (how === 'close' || (how === 'cut' && (!chunk || chunk.length < 2))) {
        entry.broken = 'close';
        req.socket.destroy();
        return res;
      }
      if (how === 'hang' || (how === 'stall' && (!chunk || chunk.length < 2))) {
        entry.broken = 'hang';
        return res;
      }
      if (how === 'stall' && chunk) {
        entry.broken = 'stall';
        if (!res.headersSent) res.setHeader('Content-Length', String(chunk.length));
        res.write(chunk.subarray(0, Math.floor(chunk.length / 2)));
        return res;
      }
      if (how === 'cut' && chunk) {
        entry.broken = 'cut';
        if (!res.headersSent) res.setHeader('Content-Length', String(chunk.length));
        res.write(chunk.subarray(0, Math.floor(chunk.length / 2)), () => req.socket.destroy());
        return res;
      }
      return end(...a);
    }) as typeof res.end;
    const send = (status: number, body: unknown, headers?: Record<string, string>) => {
      entry.status = status;
      // GitHub#401: an OAuth app's token is told its scopes on every API answer
      const scoped: Record<string, string> = state.oauthScopes !== null && url.pathname.startsWith('/api/') ? { 'X-OAuth-Scopes': state.oauthScopes } : {};
      json(res, status, body, { ...scoped, ...headers });
    };
    /** GitHub#401: GitHub's refusal of a restricted organisation's data, as GraphQL errors + headers; null = not restricted */
    const orgRefusal = (org: string): { error: { type: string; message: string }; headers: Record<string, string> } | null => {
      const r = state.restrictedOrgs.get(org.toLowerCase());
      if (!r) return null;
      if (r.kind === 'oauth')
        return {
          error: {
            type: 'FORBIDDEN',
            message: `Although you appear to have the correct authorization credentials, the \`${org}\` organization has enabled OAuth App access restrictions, meaning that data access to third-parties is limited. For more information on these restrictions, including how to enable this app, visit https://docs.github.com/articles/restricting-access-to-your-organization-s-data/`,
          },
          headers: {},
        };
      return {
        error: { type: 'FORBIDDEN', message: 'Resource protected by organization SAML enforcement. You must grant your OAuth token access to this organization.' },
        headers: { 'X-GitHub-SSO': `required; url=https://github.com/orgs/${org}/sso?authorization_request=fake` },
      };
    };
    const token = auth?.replace(/^Bearer\s+/i, '') ?? '';
    const login = () => state.tokenViewers.get(token) ?? state.viewer;
    const authed = () => {
      if (state.validTokens.has(token)) return true;
      send(401, { message: 'Bad credentials' });
      return false;
    };
    const held = async () => {
      for (const h of state.holds) if (h.match(entry.path, entry)) await h.gate;
    };

    // ---- OAuth device flow (web base) ----
    if (req.method === 'POST' && url.pathname === '/web/login/device/code') {
      const form = new URLSearchParams(await readBody(req));
      state.lastScope = form.get('scope');
      state.deviceClientIds.push(form.get('client_id') ?? '');
      const clientId = form.get('client_id') ?? '';
      if (clientId !== state.oauthClientId && clientId !== state.appClientId) return send(200, { error: 'incorrect_client_credentials', error_description: 'The client_id is not valid.' });
      grantSeq++;
      const g: DeviceGrant = {
        deviceCode: `dc-${grantSeq}`,
        userCode: `ABCD-${String(1000 + grantSeq)}`,
        state: 'pending',
        token: `gho_faketoken${String(grantSeq).padStart(24, '0')}`,
        clientId,
        ...state.nextGrant,
      };
      state.nextGrant = {};
      state.grants.push(g);
      return send(200, {
        device_code: g.deviceCode,
        user_code: g.userCode,
        verification_uri: `${fake.web}/login/device`,
        expires_in: state.deviceExpiresIn,
        interval: state.deviceInterval,
      });
    }
    if (req.method === 'POST' && url.pathname === '/web/login/oauth/access_token') {
      const form = new URLSearchParams(await readBody(req));
      const kind = form.get('grant_type') === 'refresh_token' ? 'refresh' : 'poll';
      if (kind === 'refresh') entry.operation = 'refresh';
      const canned = state.tokenAnswers.findIndex((a) => a.kind === kind);
      if (canned >= 0) {
        const [a] = state.tokenAnswers.splice(canned, 1);
        await held();
        entry.status = a.status;
        res.writeHead(a.status, { 'Content-Type': 'application/json' });
        return res.end(a.raw ?? JSON.stringify(a.body ?? {}));
      }
      if (kind === 'refresh') {
        await held();
        const old = form.get('refresh_token') ?? '';
        const oldAccess = state.refreshTokens.get(old);
        if (!oldAccess || form.get('client_id') !== state.refreshClients.get(old)) {
          return send(200, { error: 'bad_refresh_token', error_description: 'The refresh token passed is incorrect or expired.' });
        }
        state.refreshSeq++;
        const access = `ghu_fakerefreshed${String(state.refreshSeq).padStart(20, '0')}`;
        const refresh = `ghr_fakerefresh${String(state.refreshSeq).padStart(22, '0')}`;
        state.refreshTokens.delete(old); // rotated: the old refresh token is spent
        state.refreshTokens.set(refresh, access);
        state.refreshClients.set(refresh, state.refreshClients.get(old)!);
        state.validTokens.add(access);
        const who = state.tokenViewers.get(oldAccess);
        if (who) state.tokenViewers.set(access, who);
        return send(200, { access_token: access, token_type: 'bearer', scope: '', expires_in: 28800, refresh_token: refresh, refresh_token_expires_in: 15897600 });
      }
      const g = state.grants.find((x) => x.deviceCode === form.get('device_code'));
      if (!g || form.get('client_id') !== g.clientId) return send(200, { error: 'incorrect_device_code' });
      if (g.slowDownOnce) {
        g.slowDownOnce = false;
        return send(200, { error: 'slow_down', interval: state.deviceInterval + 1 });
      }
      if (g.state === 'pending') return send(200, { error: 'authorization_pending' });
      if (g.state === 'denied') return send(200, { error: 'access_denied' });
      if (g.state === 'expired') return send(200, { error: 'expired_token' });
      state.validTokens.add(g.token);
      if (g.refreshToken) {
        state.refreshTokens.set(g.refreshToken, g.token);
        state.refreshClients.set(g.refreshToken, g.clientId);
        return send(200, {
          access_token: g.token,
          token_type: 'bearer',
          scope: '',
          expires_in: g.expiresIn ?? 28800,
          refresh_token: g.refreshToken,
          refresh_token_expires_in: g.refreshExpiresIn ?? 15897600,
        });
      }
      return send(200, { access_token: g.token, token_type: 'bearer', scope: 'project,read:org,repo' });
    }
    if (req.method === 'GET' && url.pathname === '/web/login/device') {
      entry.status = 200;
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<h1>fake device page</h1>');
    }

    // ---- GraphQL ----
    if (req.method === 'POST' && url.pathname === '/api/graphql') {
      const body = JSON.parse(await readBody(req)) as { query: string; variables: Record<string, any> };
      const opm = body.query.match(/(query|mutation)\s+(\w+)/);
      const op = opm?.[2];
      entry.operation = op;
      entry.variables = body.variables;
      if (opm?.[1] === 'mutation' && state.w.dropWrites) {
        req.socket.destroy();
        return;
      }
      if (!authed()) return;
      const canned = state.answerOverride?.(entry) ?? null;
      if (canned) {
        await held();
        return send(canned.status, canned.body ?? {}, canned.headers);
      }
      let live: ReturnType<typeof handleGraphql>;
      try {
        live = handleGraphql(store, op, body.variables ?? {}, body.query);
      } catch (e) {
        // variables the fake cannot work with: answered as GitHub would, with an error (not left hanging)
        return send(200, { errors: [{ message: `fake: ${(e as Error).message}` }] });
      }
      if (live) {
        // frozen now (GitHub#229): a held answer carries the data of the moment it arrived
        const answered = JSON.parse(JSON.stringify(live));
        await held();
        if (answered.httpStatus) return send(answered.httpStatus, { message: 'Server Error' });
        return send(200, answered);
      }
      if (op === 'CavilViewer') {
        const canned = state.viewerAnswers.shift();
        if (canned?.raw !== undefined) {
          entry.status = canned.status;
          res.writeHead(canned.status, { 'Content-Type': 'application/json' });
          return res.end(canned.raw);
        }
        if (canned) return send(canned.status, canned.body ?? {});
        return send(200, { data: { viewer: { login: login() } } });
      }
      if (op === 'CavilProjectCounts') {
        // GitHub#261: p<i>: organization|user(login: $o<i>) { projectV2(number: $n<i>) { items { totalCount } } }
        const v = body.variables ?? {};
        const data: Record<string, unknown> = {};
        const errors: { type: string; message: string }[] = [];
        for (const m of body.query.matchAll(/p(\d+): (organization|user)\(login: \$o\d+\)/g)) {
          const i = m[1];
          const key = `${m[2] === 'organization' ? 'org' : 'user'}/${String(v[`o${i}`]).toLowerCase()}/${v[`n${i}`]}`;
          const pages = state.projects.get(key);
          const refused = m[2] === 'organization' ? orgRefusal(String(v[`o${i}`])) : null;
          if (refused) {
            data[`p${i}`] = null;
            errors.push(refused.error);
          } else if (!pages) {
            data[`p${i}`] = { projectV2: null };
            errors.push({ type: 'NOT_FOUND', message: `Could not resolve to a ProjectV2 with the number ${v[`n${i}`]}.` });
          } else data[`p${i}`] = { projectV2: { items: { totalCount: pages.reduce((n, p) => n + p.items.nodes.length, 0) } } };
        }
        const frozen = JSON.parse(JSON.stringify(errors.length ? { data, errors } : { data }));
        await held();
        return send(200, frozen);
      }
      if (op === 'CavilProjectItemsByIds') {
        // GitHub#545: board items by node id, the same fields as the board read; null = no such item
        const ids: string[] = body.variables?.ids ?? [];
        const nodes = ids.map((id) => {
          for (const pages of state.projects.values()) {
            for (const p of pages) {
              const n = p.items.nodes.find((x: any) => x.id === id);
              if (n) return { __typename: 'ProjectV2Item', ...n, updatedAt: n.updatedAt ?? n.content?.updatedAt, project: { id: (pages[0] as any).id }, content: withRelationFields(store, n.content, body.query) };
            }
          }
          return null;
        });
        const frozen = JSON.parse(JSON.stringify({ data: { nodes } }));
        await held();
        return send(200, frozen);
      }
      if (op === 'CavilProjectItems') {
        const v = body.variables;
        const key = `${v.isOrg ? 'org' : 'user'}/${String(v.owner).toLowerCase()}/${v.number}`;
        const pages = state.projects.get(key);
        const holder = v.isOrg ? 'organization' : 'user';
        const refused = v.isOrg ? orgRefusal(String(v.owner)) : null;
        if (refused) {
          await held();
          return send(200, { data: { [holder]: null }, errors: [refused.error] }, refused.headers);
        }
        if (!pages) return send(200, { data: { [holder]: { projectV2: null } }, errors: [{ type: 'NOT_FOUND', message: `Could not resolve to a ProjectV2 with the number ${v.number}.` }] });
        const idx = v.after ? pages.findIndex((p) => p.items.pageInfo.endCursor === v.after) + 1 : 0;
        if (idx <= 0 && v.after) return send(200, { errors: [{ message: 'bad cursor' }] });
        if (state.failProjectPage.get(key) === idx) return send(502, { message: 'Server Error' });
        // frozen now, then held like every other read (GitHub#229)
        // GitHub#349: each issue with its relations as they are now (first page of each list)
        const page = {
          ...pages[idx],
          items: {
            ...pages[idx].items,
            nodes: pages[idx].items.nodes.map((n: any) => {
              const { updatedAt: own, ...rest } = n;
              // GitHub#545: the item's own updatedAt only when the fake is told to carry it
              return { ...rest, ...(state.itemTimes ? { updatedAt: own ?? n.content?.updatedAt } : {}), content: withRelationFields(store, n.content, body.query) };
            }),
          },
        };
        const frozen = JSON.parse(JSON.stringify({ data: { [holder]: { projectV2: { ...page, viewerCanUpdate: !state.w.readOnlyProjects.has(key) } } } }));
        await held();
        return send(200, frozen);
      }
      // GitHub#401: the Project picker's three reads
      if (op === 'CavilChoicesViewer' || op === 'CavilChoicesOrgs' || op === 'CavilChoicesOrg') {
        const v = body.variables ?? {};
        const me = login();
        const listOf = (owner: string, kind: 'org' | 'user') => {
          const out: { number: number; title: string; closed: boolean; url: string }[] = [];
          for (const [key, pages] of state.projects) {
            const [k, o, n] = key.split('/');
            if (k === kind && o === owner.toLowerCase()) out.push({ number: Number(n), title: pages[0]?.title ?? `#${n}`, closed: false, url: `https://github.com/${kind === 'org' ? 'orgs' : 'users'}/${owner}/projects/${n}` });
          }
          for (const p of state.extraProjects.get(`${kind}/${owner.toLowerCase()}`) ?? [])
            out.push({ number: p.number, title: p.title, closed: Boolean(p.closed), url: `https://github.com/${kind === 'org' ? 'orgs' : 'users'}/${owner}/projects/${p.number}` });
          return out.sort((a, b) => a.number - b.number);
        };
        // pages of 2, so a test sees the cursor followed
        const page = <T,>(all: T[]) => {
          const start = v.after ? Number(String(v.after).replace('c', '')) : 0;
          const end = start + 2;
          return { nodes: all.slice(start, end), pageInfo: { hasNextPage: end < all.length, endCursor: end < all.length ? `c${end}` : null } };
        };
        await held();
        if (op === 'CavilChoicesViewer') return send(200, { data: { viewer: { login: me, projectsV2: page(listOf(me, 'user')) } } });
        if (op === 'CavilChoicesOrgs') {
          const derived = [...new Set([...state.projects.keys()].filter((k) => k.startsWith('org/')).map((k) => k.split('/')[1]))];
          const orgs = (state.memberOrgs.get(me) ?? derived).filter((o) => !state.restrictedOrgs.get(o.toLowerCase())?.hidden);
          return send(200, { data: { viewer: { organizations: page(orgs.map((o) => ({ login: o }))) } } });
        }
        const refused = orgRefusal(String(v.login));
        if (refused) return send(200, { data: { organization: null }, errors: [refused.error] }, refused.headers);
        return send(200, { data: { organization: { projectsV2: page(listOf(String(v.login), 'org')) } } });
      }
      return send(200, { errors: [{ message: `fake: unknown operation ${op}` }] });
    }

    if (url.pathname.startsWith('/api/')) {
      const canned = state.answerOverride?.(entry) ?? null;
      if (canned) {
        if (!authed()) return;
        await held();
        return send(canned.status, canned.body ?? {}, canned.headers);
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/user') {
      entry.operation = 'user';
      if (!authed()) return;
      const canned = state.viewerAnswers.shift();
      // GitHub sends a version tag with every successful answer of this endpoint
      if (canned?.raw !== undefined) {
        entry.status = canned.status;
        res.writeHead(canned.status, { 'Content-Type': 'application/json', ...(canned.status === 200 ? { ETag: etagOf(canned.raw) } : {}) });
        return res.end(canned.raw);
      }
      if (canned) return send(canned.status, canned.body ?? {}, canned.status === 200 ? { ETag: etagOf(canned.body ?? {}) } : {});
      const body = { login: login() };
      await held();
      return conditional(req, res, entry, body);
    }

    // ---- GitHub#713: the notification inbox, one thread marked read, one comment ----
    if (req.method === 'GET' && url.pathname === '/api/notifications') {
      entry.operation = 'notifications';
      if (!authed()) return;
      if (state.inbox.refuse) return send(state.inbox.refuse, { message: 'Resource not accessible by integration' });
      // default: unread only (all=true lists read ones too); `participating` is GitHub's own filter, the fixture holds only such threads
      const all = url.searchParams.get('all') === 'true';
      const list = state.inbox.threads.filter((th) => all || th.unread).sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
      const per = Math.min(Number(url.searchParams.get('per_page') ?? 50), state.restPageSize);
      const page = Number(url.searchParams.get('page') ?? 1);
      const headers: Record<string, string> = { 'X-Poll-Interval': String(state.inbox.pollSecs) };
      if (page * per < list.length) {
        const next = new URL(`${fake.api}${url.pathname.replace(/^\/api/, '')}`);
        url.searchParams.forEach((val, k) => next.searchParams.set(k, val));
        next.searchParams.set('page', String(page + 1));
        headers.Link = `<${next.toString()}>; rel="next"`;
      }
      const frozen = JSON.parse(JSON.stringify(list.slice((page - 1) * per, page * per)));
      await held();
      return conditional(req, res, entry, frozen, headers);
    }
    const markThread = req.method === 'PATCH' ? url.pathname.match(/^\/api\/notifications\/threads\/([^/]+)$/) : null;
    if (markThread) {
      entry.operation = 'markThreadRead';
      if (!authed()) return;
      const refuse = state.inbox.refuseMark ?? state.inbox.refuse;
      if (refuse) return send(refuse, { message: 'Resource not accessible by integration' });
      const th = state.inbox.threads.find((x) => String(x.id) === decodeURIComponent(markThread[1]));
      if (!th) return send(404, { message: 'Not Found' });
      th.unread = false;
      await held();
      entry.status = 205;
      res.writeHead(205);
      return res.end();
    }
    if (req.method === 'GET' && /^\/api\/repos\/[^/]+\/[^/]+\/(issues|pulls)\/comments\/\d+$/.test(url.pathname)) {
      entry.operation = 'comment';
      if (!authed()) return;
      const c = state.inbox.comments.get(url.pathname.replace(/^\/api/, ''));
      if (!c) return send(404, { message: 'Not Found' });
      await held();
      return send(200, c);
    }

    // ---- GitHub#395: releases, their attachments, and the files themselves ----
    const file = req.method === 'GET' ? url.pathname.match(/^\/web\/release-assets\/(\d+)$/) : null;
    if (file) {
      await held();
      for (const list of state.releases.values())
        for (const r of list)
          for (const a of r.assets)
            if (a.id === Number(file[1])) {
              entry.status = 200;
              res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(a.bytes.length) });
              res.end(a.bytes);
              return;
            }
      return send(404, { message: 'Not Found' });
    }
    const rel = req.method === 'GET' ? url.pathname.match(/^\/api\/repos\/([^/]+)\/([^/]+)\/releases(?:\/(tags)\/(.+)|\/(assets)\/(\d+))?$/) : null;
    if (rel) {
      if (!authed()) return;
      await held();
      const key = `${rel[1]}/${rel[2]}`.toLowerCase();
      if (state.deniedRepos.get(login())?.has(key)) return send(404, { message: 'Not Found' });
      const list = state.releases.get(key) ?? [];
      const shape = (r: FakeRelease) => ({
        tag_name: r.tag,
        draft: Boolean(r.draft),
        assets: r.assets.map((a) => ({
          id: a.id,
          name: a.name,
          url: `${fake.api}/repos/${rel[1]}/${rel[2]}/releases/assets/${a.id}`,
          browser_download_url: `${fake.web}/${rel[1]}/${rel[2]}/releases/download/${r.tag.split('/').map(encodeURIComponent).join('/')}/${encodeURIComponent(a.name)}`,
        })),
      });
      if (rel[3]) {
        const found = list.find((r) => !r.draft && r.tag === decodeURIComponent(rel[4]));
        return found ? send(200, shape(found)) : send(404, { message: 'Not Found' });
      }
      if (rel[5]) {
        const a = list.flatMap((r) => r.assets).find((x) => x.id === Number(rel[6]));
        if (!a) return send(404, { message: 'Not Found' });
        entry.status = 302;
        res.writeHead(302, { Location: a.redirect ?? `${fake.web}/release-assets/${a.id}` });
        res.end();
        return;
      }
      return send(200, list.map(shape));
    }

    // ---- GitHub#261: a board's REST field list and item list (what the change check reads) ----
    const pm = url.pathname.match(/^\/api\/(orgs|users)\/([^/]+)\/projectsV2\/(\d+)\/(fields|items)$/);
    if ((req.method === 'GET' || req.method === 'HEAD') && pm) {
      if (!authed()) return;
      const key = `${pm[1] === 'orgs' ? 'org' : 'user'}/${decodeURIComponent(pm[2]).toLowerCase()}/${pm[3]}`;
      const pages = state.projects.get(key);
      if (!pages) return send(404, { message: 'Not Found' });
      if (state.failProjectPage.has(key)) return send(502, { message: 'Server Error' });
      // the fields as REST lists them: numeric ids (1, 2, …), each with everything the board read shows of it
      const fields = (pages[0]?.fields.nodes ?? []).map((f: any, i: number) => ({ id: i + 1, ...f }));
      const fault = state.checkFault?.(entry) ?? null;
      if (pm[4] === 'fields') {
        const frozen = JSON.parse(JSON.stringify(fields));
        await held();
        return conditional(req, res, entry, frozen, {}, fault);
      }
      // GitHub#545: `q=updated:>=YYYY-MM-DD` — the items updated on or after that day (UTC), in GitHub's
      // REST shape (node_id, updated_at, content.updated_at / repository_url / number), as measured
      const qp = url.searchParams.get('q');
      if (pm[4] === 'items' && qp !== null) {
        const day = /^updated:>=(\d{4}-\d{2}-\d{2})$/.exec(qp)?.[1];
        if (!day) return send(422, { message: 'fake: unsupported q' });
        const from = Date.parse(`${day}T00:00:00Z`);
        const all = pages.flatMap((p) => p.items.nodes).filter((n: any) => Date.parse(n.updatedAt ?? n.content?.updatedAt ?? '1970-01-01T00:00:00Z') >= from);
        // GitHub#808: pages as small as the test sets (100 by default, GitHub's largest)
        const per = Math.min(Number(url.searchParams.get('per_page') ?? 30), state.restPageSize);
        const pg = Number(url.searchParams.get('page') ?? 1);
        const slice = all.slice((pg - 1) * per, pg * per);
        const headers: Record<string, string> = {};
        if (pg * per < all.length) {
          const next = new URL(`${fake.api}${url.pathname.replace(/^\/api/, '')}`);
          url.searchParams.forEach((val, k) => next.searchParams.set(k, val));
          next.searchParams.set('page', String(pg + 1));
          headers.Link = `<${next.toString()}>; rel="next"`;
        }
        const shaped = slice.map((n: any) => ({
          id: Number(String(n.id).replace(/\D/g, '').slice(0, 9) || 0),
          node_id: n.id,
          updated_at: n.updatedAt ?? n.content?.updatedAt,
          content_type: n.content?.__typename ?? 'DraftIssue',
          content: n.content && n.content.repository ? { number: n.content.number, updated_at: n.content.updatedAt, repository_url: `${fake.api}/repos/${n.content.repository.nameWithOwner}` } : null,
        }));
        const frozen = JSON.parse(JSON.stringify(shaped));
        await held();
        return send(200, frozen, headers);
      }
      // items: every node of every page, 100 a page, cursor = offset; the body carries each item
      // whole (content + field values) and the field ids asked for, as GitHub's does
      const per = Math.min(Number(url.searchParams.get('per_page') ?? 30), 100);
      const at = Number(url.searchParams.get('after') ?? 0);
      const all = pages.flatMap((p) => p.items.nodes);
      const slice = all.slice(at, at + per);
      const headers: Record<string, string> = {};
      if (at + per < all.length) {
        const next = new URL(`${fake.api}${url.pathname.replace(/^\/api/, '')}`);
        url.searchParams.forEach((val, k) => next.searchParams.set(k, val));
        next.searchParams.set('after', String(at + per));
        headers.Link = `<${next.toString()}>; rel="next"`;
      }
      const frozen = JSON.parse(JSON.stringify({ fields: url.searchParams.get('fields') ?? '', items: slice }));
      await held();
      return conditional(req, res, entry, frozen, headers, fault);
    }

    // ---- REST writes of #138, labels / milestones lists, markdown; GitHub#832: an account's permission ----
    // GitHub#434: one issue, its native "Blocked by", the issue search (test/fake-github/blocked.ts)
    if (url.pathname.startsWith('/api/') && ((req.method !== 'GET' && req.method !== 'HEAD') || /\/(labels|milestones|assignees)$/.test(url.pathname) || /\/collaborators\/[^/]+\/permission$/.test(url.pathname) || /\/issues\/\d+\/(comments|events)$/.test(url.pathname) || /\/repos\/[^/]+\/[^/]+\/issues\/\d+(\/dependencies\/blocked_by)?$/.test(url.pathname) || /^\/api\/repos\/[^/]+\/[^/]+$/.test(url.pathname) || url.pathname === '/api/search/issues')) {
      const raw = req.method === 'GET' ? '' : await readBody(req);
      let parsed: any = undefined;
      try {
        parsed = raw ? JSON.parse(raw) : undefined;
      } catch {
        return send(400, { message: 'Problems parsing JSON' });
      }
      entry.body = parsed;
      if (!authed()) return;
      if (state.offlineApi) {
        req.socket.destroy();
        return;
      }
      // GitHub#250: a write whose answer is lost (carried out now or later)
      const lost = req.method !== 'GET' ? state.lost.find((l) => l.match(entry)) : undefined;
      if (lost) {
        lost.caught++;
        const run = () =>
          handleBlockedRest(store, req.method ?? 'GET', url.pathname + url.search, parsed, () => {}) ||
          handleRest(
            store,
            req.method ?? 'GET',
            url.pathname + url.search,
            parsed,
            () => {},
            () => {},
            login(),
          );
        if (lost.apply === 'now') {
          run();
          // what happens on GitHub right after it, before any read of the client can arrive
          lost.then?.();
        } else lost.pending.push(run);
        entry.status = -1;
        req.socket.destroy();
        return;
      }
      // the answer is computed (and a write applied) first, then held: a held
      // request carries the data of the moment it arrived, like a slow network
      const out: (() => void)[] = [];
      const freeze = (st: number, b: unknown) => {
        const frozen = b === undefined ? undefined : JSON.parse(JSON.stringify(b));
        out.push(() => send(st, frozen));
      };
      const handled = handleBlockedRest(store, req.method ?? 'GET', url.pathname + url.search, parsed, freeze) || handleRest(
        store,
        req.method ?? 'GET',
        url.pathname + url.search,
        parsed,
        // frozen now (GitHub#229): a held answer must not pick up a write that arrived after it
        (st, b, headers) => {
          const frozen = b === undefined ? undefined : JSON.parse(JSON.stringify(b));
          out.push(() => send(st, frozen, headers));
        },
        (t) =>
          out.push(() => {
            entry.status = 200;
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end(t);
          }),
        login(),
      );
      if (handled) {
        await held();
        for (const f of out) f();
        return;
      }
    }

    // ---- REST issue list ----
    const m = url.pathname.match(/^\/api\/repos\/([^/]+)\/([^/]+)\/issues$/);
    if ((req.method === 'GET' || req.method === 'HEAD') && m) {
      if (!authed()) return;
      const key = `${m[1]}/${m[2]}`.toLowerCase();
      const issues = state.repos.get(key);
      if (!issues || state.deniedRepos.get(login())?.has(key)) return send(404, { message: 'Not Found' });
      const st = url.searchParams.get('state') ?? 'open';
      const since = url.searchParams.get('since');
      // GitHub#462: `labels` is a comma-separated list; an item must carry every one of them (any case), as on GitHub
      const wantLabels = (url.searchParams.get('labels') ?? '').split(',').map((l) => l.trim().toLowerCase()).filter(Boolean);
      const per = Math.min(Number(url.searchParams.get('per_page') ?? 30), state.restPageSize);
      const page = Number(url.searchParams.get('page') ?? 1);
      if (state.failRepoPage.get(key) === page) return send(502, { message: 'Server Error' });
      // GitHub#261: a repository set to fail fails its change check too (the round then reads it in full, and fails there)
      if (req.method === 'HEAD' && state.failRepoPage.has(key)) return send(502, { message: 'Server Error' });
      const all = issues
        .filter((i) => st === 'all' || i.state === st)
        .filter((i) => !since || i.updated_at >= since)
        .filter((i) => wantLabels.every((w) => i.labels.some((l: { name: string } | string) => (typeof l === 'string' ? l : l.name).toLowerCase() === w)))
        // GitHub#899: `sort=created`, as GitHub does it (the default order here: last updated)
        .sort(url.searchParams.get('sort') === 'created' ? (a, b) => (a.created_at === b.created_at ? b.number - a.number : a.created_at < b.created_at ? 1 : -1) : (a, b) => (a.updated_at < b.updated_at ? 1 : -1));
      const slice = all.slice((page - 1) * per, page * per);
      const headers: Record<string, string> = {};
      if (page * per < all.length) {
        const next = new URL(`${fake.api}${url.pathname.replace(/^\/api/, '')}`);
        url.searchParams.forEach((val, k) => next.searchParams.set(k, val));
        next.searchParams.set('page', String(page + 1));
        headers.Link = `<${next.toString()}>; rel="next"`;
      }
      // frozen now (GitHub#229): a held answer carries the data of the moment it arrived
      const frozen = JSON.parse(JSON.stringify(slice));
      await held();
      // GitHub#261: with a version tag, answered 304 when it still matches
      return conditional(req, res, entry, frozen, headers, req.method === 'HEAD' ? (state.checkFault?.(entry) ?? null) : null);
    }
    send(404, { message: 'Not Found' });
  });
  server.on('connection', (s) => {
    connNo.set(s, ++conns);
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const fake: FakeGitHub = {
    url: base,
    api: `${base}/api`,
    web: `${base}/web`,
    state,
    log,
    resolveGrant(to, userCode) {
      const g = userCode ? state.grants.find((x) => x.userCode === userCode) : state.grants[state.grants.length - 1];
      if (!g) throw new Error('fake: no grant to resolve');
      g.state = to;
      return g;
    },
    hold(fragment) {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const h = { match: (p: string) => p.includes(fragment), gate };
      state.holds.push(h);
      return () => {
        state.holds = state.holds.filter((x) => x !== h);
        release();
      };
    },
    holdWhen(pred) {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const h = { match: (_p: string, e: LoggedRequest) => pred(e), gate };
      state.holds.push(h);
      return () => {
        state.holds = state.holds.filter((x) => x !== h);
        release();
      };
    },
    actAs(login, method, path, body) {
      handleRest(store, method, `/api${path}`, body, () => {}, () => {}, login);
    },
    dropAnswerWhen(pred, then) {
      const l = { match: pred, apply: 'now' as const, pending: [], caught: 0, ...(then ? { then } : {}) };
      state.lost.push(l);
      return { caught: () => l.caught, stop: () => void (state.lost = state.lost.filter((x) => x !== l)) };
    },
    lateWhen(pred) {
      const l = { match: pred, apply: 'later' as const, pending: [] as (() => void)[], caught: 0 };
      state.lost.push(l);
      return {
        caught: () => l.caught,
        land: () => {
          for (const f of l.pending.splice(0)) f();
        },
        stop: () => void (state.lost = state.lost.filter((x) => x !== l)),
      };
    },
    digest: () => digest(store),
    writes: () =>
      log.filter(
        (l) =>
          (l.path.startsWith('/api/') && l.path !== '/api/graphql' && l.path !== '/api/markdown' && l.method !== 'GET' && l.method !== 'HEAD') ||
          (l.path === '/api/graphql' && /^Cavil(AddProjectItem|SetIteration|SetStatus|ClearField|UpdateComment|UpdateIssueBody|UpdatePrBody)$/.test(l.operation ?? '')),
      ),
    close: () =>
      new Promise<void>((r) => {
        for (const s of sockets) s.destroy();
        server.close(() => r());
      }),
  };
  return fake;
}
