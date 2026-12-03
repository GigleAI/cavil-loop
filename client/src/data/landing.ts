// GitHub#808: may a copy of an item read now land over the one memory holds, and what lands? One rule for
// the three ways a read lands in a source — a page of a sync round, a source read whole, a re-read of one
// item (controller.ts `landVerdict`, `landPage`, `roundRows`, `refreshOne`):
//
//   another read      the copy memory holds landed from a read that went out later than this one
//                     (`itemReadAt` / `sourceReadAt` > this read's `issuedAt`) → this copy is older: it
//                     does not land
//   the same round    the copy memory holds landed from an earlier page of this very round (its mark's
//                     `round` is this round's `issuedAt`) → the two copies are merged part by part
//                     (`mergeCopies`), so neither a later page nor the source's whole read puts an older
//                     value back
//   anything else     the copy lands as it is
//
// The two parts of an item and the GitHub time each is judged by:
//   content   everything read with the issue / PR itself (title, labels, assignees, state, relations,
//             subscription, the loop's registrations) — the item's `updatedAt`
//   board     its card on the source's board (status, iteration) — the board item's own `itemUpdatedAt`
//             (only a board source has it; a repository source's item has no board part)
// For each part: both times known and different → the later one wins; equal, or either missing or
// unreadable → not taken for "the same" nor for "older": the copy whose request went out later wins
// (GitHub answers as things stand when the request arrives — a later request cannot see an earlier state).

import type { Item } from '../shared/types';

/** when one part of a landed copy was true: GitHub's time for it (null = not given / unreadable) and its request's place in the order */
export interface PartMark {
  at: number | null;
  sent: number;
}

/** what is known about the copy of an item that landed last in a source */
export interface LandMark {
  /** the read it came from: a sync round's or a re-read's `issuedAt` (each one unique) */
  round: number;
  content: PartMark;
  /** absent: the source has no board part for this item (a repository source) */
  board?: PartMark;
}

const ms = (iso: string | undefined | null): number | null => {
  if (typeof iso !== 'string' || !iso) return null;
  const v = Date.parse(iso);
  return Number.isFinite(v) ? v : null;
};

/** the mark of `item` read in `round` by a request whose place in the order is `sent` */
export function markOf(item: Item, round: number, sent: number): LandMark {
  const m = item.projects[0];
  return { round, content: { at: ms(item.updatedAt), sent }, ...(m ? { board: { at: ms(m.itemUpdatedAt), sent } } : {}) };
}

/** does part `b` win over part `a`? (the rule above) */
export function newerPart(a: PartMark, b: PartMark): boolean {
  if (a.at !== null && b.at !== null && a.at !== b.at) return b.at > a.at;
  return b.sent > a.sent;
}

/**
 * Two copies of one item from the same round: each part from the copy that wins it. The board part
 * (its `projects`) goes with the board's time, everything else with the content's; `seenAt` (when the
 * read began, for "is it certainly seen") is the earlier of the two copies' — never claimed later than true.
 */
export function mergeCopies(held: Item, heldMark: LandMark, next: Item, nextMark: LandMark): { item: Item; mark: LandMark } {
  const contentNext = newerPart(heldMark.content, nextMark.content);
  const boardNext = heldMark.board && nextMark.board ? newerPart(heldMark.board, nextMark.board) : contentNext;
  const base = contentNext ? next : held;
  const item: Item = { ...base, projects: (boardNext ? next : held).projects };
  const seen = [held.seenAt, next.seenAt].filter((x): x is number => typeof x === 'number');
  if (seen.length === 2) item.seenAt = Math.min(...seen);
  else delete item.seenAt;
  const board = heldMark.board && nextMark.board ? (boardNext ? nextMark.board : heldMark.board) : (nextMark.board ?? heldMark.board);
  return {
    item,
    mark: { round: nextMark.round, content: contentNext ? nextMark.content : heldMark.content, ...(board ? { board } : {}) },
  };
}
