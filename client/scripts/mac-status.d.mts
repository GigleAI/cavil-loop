// Types for scripts/mac-status.mjs (GitHub#826).
export declare const STATUS_TAG: string;
export declare const STATES: string[];
export declare const FRESH_HOURS: number;
export declare const LONG_HOURS: number;
export interface MacStatus {
  state: 'running' | 'done' | 'nothing' | 'skipped' | 'failed';
  at: string;
  step?: string;
  version?: string;
  sha?: string;
  started?: string;
  ended?: string;
  seen?: string;
  exit?: number;
  note?: string;
}
export declare function formatStatus(s: MacStatus, tail?: string): string;
export declare function parseStatus(body: unknown): { ok: true; status: MacStatus } | { ok: false; why: string };
export declare function findStatus(list: unknown[]): { release: { id: number; body?: string } } | { none: true } | { bad: string };
export declare function statusReport(list: unknown[], now?: number): string;
export declare function cleanTail(text: string, hide?: { work?: string; home?: string; host?: string; user?: string }, n?: number): string;
export declare function writeStatus(repo: string, s: MacStatus, tail?: string): void;
