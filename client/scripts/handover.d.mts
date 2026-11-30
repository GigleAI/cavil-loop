export interface HandedOver {
  id: number;
  tag: string;
  version: string;
  channel: 'dev' | 'stable';
  sha: string;
  created: string | null;
}
export declare function channelOf(version: string): 'dev' | 'stable' | null;
export declare function handedOver(list: unknown[]): HandedOver[];
export declare function waiting(list: unknown[]): HandedOver | null;
export declare function stale(list: unknown[], hours: number, now?: number): HandedOver[];
/** What `create` does for development build `version` on `sha` (GitHub#776), from one read of the release list. */
export declare function createPlan(
  list: unknown[],
  version: string,
  sha: string,
): { action: 'skip' | 'unknown' | 'refuse'; why: string } | { action: 'handed' | 'published' | 'create' | 'fill' };
