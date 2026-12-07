// GitHub#832: the options a person ticked in the current proposal, said in the comment a hand-over
// ("交给 agent" / "托管") sends when the reply box is empty — ticking a box only edits the agent's
// comment, so without this the 「继续」 says nothing about what was chosen.
//
// Two steps, both pure:
//   - `entryChoices` (when a detail is read): what one comment holds — its version time, GitHub's
//     last edit time, its option boxes and whether each is ticked, and an earlier tick list it carries;
//   - `pickHandoffTicks` (when a hand-over is composed, by the controller and by the panel's preview
//     from the same detail): which comment is the current proposal, and the block to send.
//
// The current proposal is the comment, not written by the signed-in account and by an author who can
// write to the repository, with option boxes whose version is the newest. Anybody can comment on a public
// repository, so another account's boxes are never sent as the person's choice: write access is read for
// each author (`readWriters` in data/detail.ts, the same endpoint and the same reading as the daemon's repo_maintainer_check
// in scripts/_outsider.sh — admin / write yes, read / triage / none no, anything else not known); being a
// member of the organisation or a collaborator says nothing about it (a member may only read). A comment's version time is when it was posted — ticking a box later does
// not make an old proposal new — except for a round log (one comment the agents rewrite in place),
// whose version is the time of the section its top full version came from. Nothing is guessed: a
// round log that cannot be read, or a comment whose author's standing cannot be read, is let go only
// when it provably cannot hold a newer version than the one picked (a plain comment: posted before it;
// a round log: GitHub's last edit of it strictly before it); otherwise, and when the picked comment's
// boxes cannot be read, the block names links only and never an option.
//
// An option box is a task-list item whose text starts with a capital letter and `.` `、` `)` (bold or
// not) — the `- [ ] **A. …**` the proposal template writes; a plain to-do list is not one, nor a box
// inside a quote. Its question is the nearest heading or `**Q<n>: …**` line above it.
//
// tests: client/test/unit/handoff-ticks.test.ts (real proposal shapes, round logs written by the real
// scripts/round_log.py), client/test/unit/handoff-default-comment.test.ts (controller, real requests).

import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmTaskListItem } from 'micromark-extension-gfm-task-list-item';
import { gfmTaskListItemFromMarkdown } from 'mdast-util-gfm-task-list-item';
import type { TimelineEntry } from '../shared/actions';
import { isRoundLog, roundLogTop } from '../shared/agentMetrics';
import { TICKS_MARK, ticksBlock, type EntryChoices, type HandoffTicks } from '../shared/handoff';
import { planTasks, renderedTaskBoxes } from './taskList';
import { outsideWords } from '../shared/i18n';

interface Node {
  type: string;
  checked?: boolean | null;
  value?: string;
  depth?: number;
  position?: { start: { offset?: number } };
  children?: Node[];
}

const MAX = 80;
// the proposal template's own punctuation (the daemon's language, never the window's)
const OPTION = new RegExp(outsideWords('^[A-Z][.、)．）]'));
const QUESTION = new RegExp(outsideWords('^Q\\d+[:：.、\\s]'));

function textOf(n: Node): string {
  if (n.type === 'text' || n.type === 'inlineCode') return n.value ?? '';
  if (n.type === 'break') return '\n';
  return (n.children ?? []).map(textOf).join('');
}

/** the bold opening of a paragraph, or its first line; one line, cut at MAX characters */
function label(p: Node): string {
  const first = p.children?.[0];
  const raw = first && first.type === 'strong' ? textOf(first) : textOf(p).split('\n')[0];
  const one = raw.replace(/\s+/g, ' ').trim();
  return one.length > MAX ? `${one.slice(0, MAX - 1)}…` : one;
}

/** the comment's tick list from its hidden mark to the end; undefined when it has none */
function sentBlock(source: string): string | undefined {
  const text = source.replace(/\r\n/g, '\n');
  const at = text.split('\n').findIndex((l) => l.trim() === TICKS_MARK);
  if (at < 0) return undefined;
  return text.split('\n').slice(at).join('\n').trimEnd();
}

const knownTime = (s: unknown): s is string => typeof s === 'string' && Number.isFinite(Date.parse(s));

/**
 * What one comment holds for a hand-over. `source` = its markdown, `html` = GitHub's rendering,
 * `editedAt` = GitHub's lastEditedAt as read (null = never edited, anything else unreadable = not known),
 * `writer` = may its author write to the repository (readWriters; null = not known).
 * Undefined when the comment has no boxes and no earlier tick list.
 */
export function entryChoices(source: unknown, html: string, createdAt: string, editedAt: unknown, writer: boolean | null): EntryChoices | undefined {
  const edited = editedAt === null ? { editedAt: null } : knownTime(editedAt) ? { editedAt } : {};
  const sent = typeof source === 'string' ? sentBlock(source) : undefined;
  const base = { trusted: writer, ...edited, ...(sent !== undefined ? { sent } : {}) };
  if (!renderedTaskBoxes(html).length) return sent === undefined ? undefined : { versionAt: createdAt, ...base, options: [] };
  if (typeof source !== 'string') return { versionAt: createdAt, ...base, options: null };
  let range: { from: number; to: number } | null = null;
  let versionAt = createdAt;
  if (isRoundLog(source)) {
    const top = roundLogTop(source);
    if (!top) return { versionAt: null, ...base, options: null };
    range = top;
    versionAt = top.at;
  }
  const plan = planTasks(source, html);
  if (!plan.ok) return { versionAt, ...base, options: null };
  const tree = fromMarkdown(source, { extensions: [gfmTaskListItem()], mdastExtensions: [gfmTaskListItemFromMarkdown()] }) as Node;
  const options: NonNullable<EntryChoices['options']> = [];
  let idx = 0;
  let question: string | null = null;
  const inRange = (n: Node) => {
    const at = n.position?.start.offset;
    return range === null || (at !== undefined && at >= range.from && at < range.to);
  };
  const walk = (n: Node, quoted: boolean) => {
    if (n.type === 'heading' && inRange(n)) question = label(n);
    else if (n.type === 'paragraph' && inRange(n) && QUESTION.test(textOf(n))) question = label(n);
    if (n.type === 'listItem' && typeof n.checked === 'boolean') {
      const box = plan.boxes[idx++];
      const p = n.children?.find((c) => c.type === 'paragraph');
      if (box && p && !quoted && inRange(n) && OPTION.test(textOf(p).trim())) options.push({ question, option: label(p), checked: box.checked });
    }
    for (const c of n.children ?? []) walk(c, quoted || n.type === 'blockquote');
  };
  walk(tree, false);
  return { versionAt, ...base, options };
}

const time = (s: string) => Date.parse(s);

/**
 * The block a new hand-over with an empty reply box adds after 「继续」; null = nothing to add (no
 * option boxes, none ticked, or the same list the signed-in account sent last). `viewer` = the
 * signed-in login; null = not known (no comment is left out as the person's own, nothing counts as sent).
 */
export function pickHandoffTicks(timeline: readonly TimelineEntry[], viewer: string | null): string | null {
  const mine = (e: TimelineEntry) => viewer !== null && e.author !== null && e.author.toLowerCase() === viewer.toLowerCase();
  const comments = timeline.filter((e) => e.kind === 'comment' && e.choices);
  // a comment with option boxes in its current version, or one whose version / boxes cannot be read; never one
  // whose author is known not to be trusted
  const candidates = comments.filter((e) => !mine(e) && e.choices!.trusted !== false && (e.choices!.options === null || e.choices!.options.length > 0));
  const known = candidates.filter((e) => e.choices!.trusted === true && e.choices!.versionAt !== null && knownTime(e.choices!.versionAt));
  // the timeline is newest first: on equal version times the newer comment stays picked
  let picked: TimelineEntry | null = null;
  for (const e of known) if (!picked || time(e.choices!.versionAt!) > time(picked.choices!.versionAt!)) picked = e;
  // a version or an author not known is let go only when it provably cannot be newer than the one picked
  const unsure = candidates.filter((e) => {
    if (known.includes(e)) return false;
    const c = e.choices!;
    // a version read is the time of what it holds now; one not read is no later than the comment's last edit
    const last = c.versionAt !== null ? c.versionAt : c.editedAt === null ? e.at : c.editedAt;
    return !(picked && knownTime(last) && time(last) < time(picked.choices!.versionAt!));
  });
  let ticks: HandoffTicks;
  if (unsure.length) ticks = { kind: 'unsure', urls: unsure.map((e) => e.url) };
  else if (!picked) ticks = { kind: 'none' };
  else if (picked.choices!.options === null) ticks = { kind: 'unsure', urls: [picked.url] };
  else {
    const items = picked.choices!.options.filter((o) => o.checked).map(({ question, option }) => ({ question, option }));
    ticks = items.length ? { kind: 'list', url: picked.url, items } : { kind: 'none' };
  }
  const block = ticksBlock(ticks);
  if (!block) return null;
  // the same list the person sent last: 「继续」 alone (a changed tick, another version: sent again)
  const lastSent = viewer === null ? undefined : comments.filter(mine).sort((a, b) => time(b.at) - time(a.at)).find((e) => e.choices!.sent !== undefined);
  return lastSent?.choices!.sent === block ? null : block;
}
