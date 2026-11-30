export declare const ASC_BASE: string;
export declare const IOS_MARKER: string;
export declare const MARKER: string;
export declare const TITLE: string;
export declare const REPORT_LABEL: string;
export interface Asc {
  get(path: string): Promise<any>;
  all(path: string): Promise<any[]>;
  post(path: string, body: unknown): Promise<any>;
  patch(path: string, body: unknown): Promise<any>;
}
export interface Target {
  channel: 'dev' | 'stable';
  tag: string;
  version: string;
  sha: string;
  notes: string;
}
export interface Problem {
  key: string;
  what: string;
  tag: string;
  short: string;
  n: number;
  state: string;
}
type Repo = { count: (sha: string) => number; hasIos: (sha: string) => boolean };
export declare function ascToken(o: { keyId: string; issuer: string; pem: string; now?: number }): string;
export declare class AscError extends Error {
  status: number | string;
}
export declare function ascClient(o: { fetch: (url: string, init: any) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>; token: () => string; base?: string }): Asc;
export declare function readOnly(asc: Asc): Asc;
export declare function buildNumber(v: unknown): number[] | null;
export declare function shortVersion(version: string): string | null;
export declare function targets(list: unknown[], o?: { internal?: boolean }): { list: Target[]; unsure: string[] };
export declare function whatsNew(body: unknown): string;
export declare function buildVerdict(builds: unknown[], n: number): { state: 'present'; build: any } | { state: 'upload' } | { state: 'superseded'; by: string } | { state: 'unknown'; why: string };
export declare function plan(o: { asc: Asc; app: string; releases: unknown[]; log: (m: string) => void; internal?: boolean } & Repo): Promise<{ channel: 'dev' | 'stable'; tag: string; version: string; sha: string; short: string; build: string } | null>;
export declare function advance(o: { asc: Asc; app: string; releases: unknown[]; log: (m: string) => void; internal?: boolean } & Repo): Promise<Problem[] & { failed?: boolean }>;
export declare function itemMark(key: string): string;
export declare function reportText(p: Problem): string;
export declare function report(o: { gh: (args: string[], input?: string) => string; repo: string; problems: Problem[]; still: (p: Problem) => Promise<boolean>; log: (m: string) => void }): Promise<{ key: string; action: 'created' | 'commented' | 'known' | 'gone'; issue?: number }[]>;
export declare const PROCESSING: Record<string, string>;
export declare const BETA: Record<string, string>;
export declare const STORE: Record<string, string>;
export declare const GROUP_NAME: string;
export declare function publicGroup(asc: Asc, app: string, log: (m: string) => void): Promise<string | null>;
export declare const INTERNAL_GROUP_NAME: string;
export declare function internalGroup(asc: Asc, app: string, log: (m: string) => void): Promise<{ id: string; all: boolean } | null>;
export declare const AUDIENCE: Record<string, string>;
export declare const SUBMISSION: Record<string, string>;
export declare function buildGate(b: unknown, r: { tag: string; short: string; n: number }, o?: { internal?: boolean }): { ok: true } | { log: string } | { problem: Problem };
