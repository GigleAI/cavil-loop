export declare const TAG_PREFIX: string;
export declare function parseDev(v: string): [number, number, number, number] | null;
export interface DevRelease {
  tag: string;
  version: string;
  parsed: [number, number, number, number];
}
export declare function devReleases(list: unknown[]): DevRelease[];
export declare function devFiles(version: string): string[];
export declare function macFiles(version: string): string[];
export declare function windowsFiles(version: string): string[];
export declare function devTitle(version: string, sha: string): string;
export declare const NOT_UPLOADED: string[];
export declare function buildState(release: unknown, files: string[]): { state: 'complete' | 'incomplete' | 'unknown'; bad: string[]; unknown: string[] };
export declare function decide(list: unknown[], version: string, files: string[]): { action: 'skip'; why: string } | { action: 'done' } | { action: 'create' } | { action: 'fill' } | { action: 'keep'; bad: string[]; was?: boolean; tagSha?: string | null } | { action: 'unknown'; files: string[]; why: string };
export declare function toPrune(list: unknown[], keep: number): DevRelease[];
export declare function staleDrafts(list: unknown[], version: string): { tag: string; parsed: [number, number, number, number] }[];
export declare function pruneCandidates(list: unknown[], keep: number, version: string): { kind: 'old' | 'draft'; id: number | undefined; tag: string }[];
export declare function readReleases(repo: string): unknown[];
export declare const NOTES_HEADING: string;
export declare function previousBuildCommit(list: unknown[], version: string): string | null;
export declare function addedNotes(base: string, head: string, root?: string): string[] | null;
export declare function composeBody(notes: string, added: string[] | null | undefined): string;
export declare const APP_PATHS: string[];
export declare function untoldCommits(base: string, head: string, root?: string): { sha: string; title: string }[] | null;
export declare function buildNotes(base: string, head: string, root?: string): { lines: string[]; notes: number; titles: number } | null;
export declare function tagState(repo: string, tag: string): { state: 'absent' } | { state: 'present'; sha: string | null } | { state: 'unknown'; why: string };
export declare function tagOn(repo: string, tag: string, sha: string): { ok: true } | { ok: false; kind: 'absent' | 'mismatch' | 'unknown'; why: string };
export declare function tagVerdict(entries: (string | { name: string; sha: string | null })[], tag: string, sha: string): 'ok' | 'absent' | 'mismatch' | 'unknown';
export declare const TAG_WORDS: { absent: string; mismatch: string; unknown: string };
/** The handed-over Windows files of a draft, when both are there and uploaded (GitHub#826). */
export declare function handedFiles(release: unknown, version: string): string[];
/** For each local file: skip (same content there), upload, or stop (cannot judge / a handed-over file missing or different). */
export declare function putPlan(
  release: unknown,
  paths: string[],
  keep: string[],
  download: (asset: { id: number; size: number }) => Uint8Array,
  local?: (path: string) => Uint8Array,
): { path: string; name: string; action: 'skip' | 'upload' | 'stop'; why?: string }[];
export declare function downloadAsset(repo: string, asset: { id: number }): Uint8Array;
export declare const UPLOAD_TRIES: number;
export declare function writableDraft(list: unknown[], tag: string, want: { id: number; sha: string }): unknown;
export declare function putFiles(repo: string, tag: string, paths: string[], keep: string[], want: { id: number; sha: string }): void;
