export interface HandedOver {
  id: number;
  tag: string;
  version: string;
  channel: 'dev' | 'stable';
  sha: string;
  at: string | null;
}
/** When draft `r` of `version` was handed to the Mac, by its files' upload times (GitHub#908); null = cannot be told. */
export declare function handedAt(r: unknown, version: string): string | null;
export declare function channelOf(version: string): 'dev' | 'stable' | null;
export declare function handedOver(list: unknown[]): HandedOver[];
export declare function waiting(list: unknown[]): HandedOver | null;
/** A never-public client draft waiting too long; `handed` = still a complete hand-over (GitHub#826). */
export interface StaleDraft {
  tag: string;
  version: string;
  sha: string;
  at: string | null;
  handed: boolean;
}
export declare function stale(list: unknown[], hours: number, now?: number): StaleDraft[];
/** The nightly check's lines (`::error::…`): the line of builds as a whole, the Mac's status, each stale draft (GitHub#826). */
export declare function staleReport(list: unknown[], hours: number, now?: number): string[];
/** What `create` does for development build `version` on `sha` (GitHub#776), from one read of the release list. */
export declare function createPlan(
  list: unknown[],
  version: string,
  sha: string,
): { action: 'skip' | 'unknown' | 'refuse'; why: string } | { action: 'handed' | 'published' | 'create' | 'fill' };
