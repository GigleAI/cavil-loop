// The window's only way to the back end (Rust, src-tauri/crates/core). The
// back end holds the GitHub credential; nothing that crosses this interface
// carries it — the window names a session and the back end signs the request.
//
// Two transports, one command set (src-tauri/crates/core/src/api.rs):
//   tauri.ts            the app: Tauri's IPC
//   test/support/...    the suites: the same Rust code as a child process

import type { SourceSnapshot } from '../shared/types';
import { withNet, type Endpoints, type FetchLike } from '../data/github';

export interface Backend {
  call<T = any>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}

export interface BackendInit {
  /** every setting except the ones that describe the credential */
  settings: Record<string, unknown>;
  snapshots: SourceSnapshot[];
  /** the credential survives a restart (keychain) */
  persistent: boolean;
  /** the GitHub the back end talks to (production: api.github.com / github.com; test mode: a loopback fake) */
  endpoints: Endpoints;
}

export type FreshResult = 'ok' | 'unreachable' | 'ended' | 'failed' | 'changed';

export interface FreshOut {
  result: FreshResult;
  /** absent: leave the shown problem; null: clear it */
  problem?: string | null;
  /** GitHub#473: `problem` with its outside parts marked */
  problemSaid?: unknown;
  /** `reasonSaid`: the reason with its outside parts marked (GitHub#471) */
  signedOut?: { session: number; reason: string; reasonSaid?: unknown };
  /** GitHub#270: with 'unreachable' only — why GitHub could not be used for the refresh */
  reason?: string;
}

export interface GrantInfo {
  signedIn: boolean;
  session: number;
  gen: number;
  canRefresh?: boolean;
  /** the access token is past its deadline */
  expired?: boolean;
  /** GitHub#395: this sign-in went through a GitHub App (its permissions are that App's own) */
  githubApp?: boolean;
}

interface Proxied {
  status?: number;
  headers?: [string, string][];
  body?: string;
  error?: 'stale' | 'refused' | 'network';
  message?: string;
  /** GitHub#807: with 'network' — where the request broke (connect / head / body / whole) and whether it ran out of time */
  phase?: string;
  timeout?: boolean;
  /** GitHub#824: how it went over the line — via (direct / which kind of proxy), bytes, sends */
  net?: unknown;
}

/**
 * A fetch for GitHubClient that goes through the back end: it adds the
 * credential of `session` and refuses anything but the configured GitHub API.
 */
export function proxyFetch(backend: Backend, session: number): FetchLike {
  return async (url, init) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    const r = await backend.call<Proxied>('request', {
      session,
      method: init?.method ?? 'GET',
      url,
      headers,
      ...(typeof init?.body === 'string' ? { body: init.body } : {}),
    });
    // GitHub#807: the back end's words for where it broke go along (GitHubClient puts them in the sync log)
    if (r.error) throw withNet(Object.assign(new Error(r.message ?? r.error), { phase: r.phase, timedOut: r.timeout === true }), r.net);
    const status = r.status ?? 0;
    const body = status === 204 || status === 205 || status === 304 ? null : (r.body ?? '');
    return withNet(new Response(body, { status, headers: r.headers ?? [] }), r.net);
  };
}
