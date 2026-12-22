// GitHub#904: what a board card says about an item on the waiting label — what it still waits for, and, when
// the "等人处理" label is on as well, whether that is a notice (it goes on by itself) or a stop. Pure: the facts
// come from `loopBlocked` (data/loopBlocked.ts) and the sidebar's "Blocked by"; nothing is read here.

import { entryState, refText, type BlockedLabels, type NoticeVerdict } from '../shared/blocked';
import type { Item, RelatedIssue } from '../shared/types';
import { loopCandidate } from './loopBlocked';

/** how many prerequisites a card names before it only counts them */
export const WAIT_REFS = 3;

export interface WaitCard {
  /** the first unfinished prerequisites, as written in the item's repository (`#12`, `owner/repo#12`) */
  refs: string[];
  /** all unfinished ones */
  total: number;
  /** the earliest start still ahead, epoch ms; null = none */
  notBefore: number | null;
  /** null = the "等人处理" label is not on, or another flow label is (the daemon does not act on the wait then) */
  notice: NoticeVerdict | null;
}

/** Finished as the daemon counts it: an issue closed as completed, a pull request merged. */
const finished = (e: RelatedIssue): boolean => e.state === 'merged' || (e.kind !== 'pr' && e.state === 'closed' && e.stateReason === 'completed');

export function waitCard(it: Item, names: { human: string; agent: string; running: string }, bl: BlockedLabels, now: number): WaitCard | null {
  if (!loopCandidate(it, bl.blocked)) return null;
  const loop = it.loopBlocked?.label === bl.blocked ? it.loopBlocked : undefined;
  const open = new Map<string, RelatedIssue>();
  for (const e of [...(loop?.ends ?? []), ...(it.relations?.blockedBy ?? [])]) if (!finished(e)) open.set(e.key, e);
  const at = loop?.notBefore !== undefined ? loop.notBefore * 1000 : null;
  return {
    refs: [...open.values()].slice(0, WAIT_REFS).map((e) => refText({ repo: e.repo.toLowerCase(), number: e.number }, it.repo)),
    total: open.size,
    notBefore: at !== null && at > now ? at : null,
    // read under another name of the label, or not read yet: not known, never a guess
    notice: entryState(it.labels.map((l) => l.name), names, bl).kind !== 'paused' ? null : loop?.notice?.human === names.human ? loop.notice.verdict : 'unknown',
  };
}
