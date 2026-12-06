// What a new issue is handed to when it is created (GitHub#245): nobody, the agent, or autopilot.
// One set of rules, used by the dialog (what it shows, what the web page gets) and by the data layer
// (what the create request carries, checked again from a fresh read): pure, no Node, no GitHub.

import type { HandBackLabels } from './types';
import { t } from './i18n';
import { roleOf, type LabelRole } from './labelSetup';

export type Handoff = 'none' | 'agent' | 'autopilot';
export const HANDOFFS: readonly Handoff[] = ['none', 'agent', 'autopilot'];

/** Whatever was saved: one of the three, anything else is "none" (never hand over by accident). */
export function normalizeHandoff(raw: unknown): Handoff {
  return HANDOFFS.includes(raw as Handoff) ? (raw as Handoff) : 'none';
}

/** The labels a hand-over adds, by the names in Settings: autopilot first, then the agent one. null = no autopilot label set. */
export function handoffLabelNames(h: Handoff, hb: HandBackLabels): string[] | null {
  if (h === 'none') return [];
  const agent = hb.agent.trim();
  if (h === 'agent') return [agent];
  const auto = hb.autopilot.trim();
  return auto ? [auto, agent] : null;
}

/** The repository's labels as far as they are known: still being read, could not be read, or read. */
export type LabelRead = { state: 'loading' } | { state: 'error'; error: string } | { state: 'ok'; names: string[] };

/**
 * Can `h` be used in this repository, and with which labels exactly (the repository's own spelling)?
 *   ok      — every label is there
 *   loading — not known yet
 *   error   — the list could not be read: unknown, never "the repository has none"
 *   missing — the list was read and these labels are not in it (sending them would make GitHub create them)
 *   unset   — autopilot with no autopilot label in Settings
 */
export type HandoffCheck =
  | { state: 'ok'; labels: string[] }
  | { state: 'loading' }
  | { state: 'error'; error: string }
  | { state: 'missing'; missing: string[] }
  | { state: 'unset' };

export function checkHandoff(h: Handoff, hb: HandBackLabels, read: LabelRead): HandoffCheck {
  const names = handoffLabelNames(h, hb);
  if (names === null) return { state: 'unset' };
  if (!names.length) return { state: 'ok', labels: [] };
  if (read.state !== 'ok') return read;
  // GitHub label names are case-insensitive: use the repository's spelling
  const byLower = new Map(read.names.map((n) => [n.toLowerCase(), n]));
  const missing = names.filter((n) => !byLower.has(n.toLowerCase()));
  if (missing.length) return { state: 'missing', missing };
  return { state: 'ok', labels: names.map((n) => byLower.get(n.toLowerCase())!) };
}

/** The hand-over labels first, then the ones picked by hand; one of each (case-insensitive). */
export function mergeLabels(handoff: string[], picked: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of [...handoff, ...picked]) {
    const k = n.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(n);
  }
  return out;
}

/** Labels sent with a new issue that GitHub's answer does not carry (case-insensitive). */
export function droppedLabels(sent: string[], got: string[]): string[] {
  const have = new Set(got.map((n) => n.toLowerCase()));
  return sent.filter((n) => !have.has(n.toLowerCase()));
}

/** The dialog's line under the choice: which labels go on, what happens next. */
export function handoffSummary(h: Handoff, labels: string[]): string {
  if (h === 'none' || !labels.length) return '';
  const list = labels.map((n) => t('「{name}」', { name: n })).join(t('和'));
  if (h === 'agent') return t('会加上标签{list}，建好后 daemon 派给 agent', { list });
  return t('会加上标签{list}：agent 从方案到合并不再等人确认，复审和检查通过后由 daemon 自动合并。要叫停，在网页上去掉「{first}」', { list, first: labels[0] });
}

/** Why `h` cannot be used now, for the line next to it; '' when it can. */
export function handoffProblem(repo: string, check: HandoffCheck): string {
  switch (check.state) {
    case 'ok':
      return '';
    case 'loading':
      return t('正在读取仓库 {repo} 的标签…', { repo });
    case 'error':
      return t('读不到仓库 {repo} 的标签，暂时不能确认标签在不在（{error}）', { repo, error: check.error });
    case 'missing':
      return t('仓库 {repo} 没有标签{names}', { repo, names: check.missing.map((n) => t('「{name}」', { name: n })).join(t('、')) });
    case 'unset':
      return t('设置里没有填托管标签');
  }
}

/**
 * GitHub#559: the labels the hand-over buttons need that the repository was read without (`missing`
 * checks only — never "could not read"), each once (any case), with the part it plays.
 */
export function missingHandoffLabels(checks: HandoffCheck[], hb: HandBackLabels): { name: string; role: LabelRole }[] {
  const out: { name: string; role: LabelRole }[] = [];
  const seen = new Set<string>();
  for (const c of checks) {
    if (c.state !== 'missing') continue;
    for (const name of c.missing) {
      const role = roleOf(name, hb);
      const k = name.toLowerCase();
      if (!role || seen.has(k)) continue;
      seen.add(k);
      out.push({ name, role });
    }
  }
  return out;
}

/**
 * GitHub#722: the comment "交给 agent" / "托管" on an existing item sends first — the one rule, used by the
 * controller (what goes out) and by the detail panel (what its button and dialog say). Text given = that
 * text. None given: a new operation sends 「继续」 (the workers read it as "go on"), so the hand-over is never
 * a bare label change; an operation started from an earlier one (重试 / 重新托管…) never adds one — it only
 * carries what is left of that one's own comment (`opReusableDraft`: a comment that went out, or that a reply
 * made from it may have posted, is not there any more), even when that record is gone.
 */
export function handOffCommentFor(given: string, fromEarlier: boolean, ticks: string | null = null): string {
  if (given.trim()) return given;
  if (fromEarlier) return '';
  // GitHub#832: the options the person ticked in the current proposal follow 「继续」 (handOffTicks)
  return ticks ? `${t('继续')}\n\n${ticks}` : t('继续');
}

/** GitHub#832: a hand-over's comment as the window shows it before sending (the hidden mark left out) */
export function shownHandOffComment(text: string): string {
  return text
    .split('\n')
    .filter((l) => l.trim() !== TICKS_MARK)
    .join('\n');
}

/** GitHub#832: the hidden first line of the tick list a hand-over sends — how the next one knows the person already sent it */
export const TICKS_MARK = '<!-- cavil-handoff-ticks -->';

/** GitHub#832: what one comment holds for a hand-over's tick list (made by data/handoffTicks.ts when a detail is read) */
export interface EntryChoices {
  /** this version's time: the comment's posting time, or a round log's top section time; null = a round log that cannot be read */
  versionAt: string | null;
  /** GitHub#832 review round 1: may its author be acted on (shared/blocked.ts trustedAssociation); null = not known */
  trusted: boolean | null;
  /** GitHub's last edit of the comment: null = never edited; absent = not known */
  editedAt?: string | null;
  /** the option boxes of the current version, in order; null = they cannot be read */
  options: { question: string | null; option: string; checked: boolean }[] | null;
  /** the tick list an earlier hand-over sent in this comment (from its hidden mark on) */
  sent?: string;
}

/** GitHub#832: what the current proposal's ticked options are, as far as they can be told (data/handoffTicks.ts decides) */
export type HandoffTicks =
  | { kind: 'none' }
  | { kind: 'list'; url: string; items: { question: string | null; option: string }[] }
  /** the current proposal cannot be told, or its boxes cannot be read: links only, never an option */
  | { kind: 'unsure'; urls: string[] };

/** GitHub#832: the block that follows 「继续」, its hidden mark first; null = nothing to add */
export function ticksBlock(ticks: HandoffTicks): string | null {
  if (ticks.kind === 'none') return null;
  if (ticks.kind === 'unsure') {
    const links = ticks.urls.join(t('、'));
    return `${TICKS_MARK}\n${t('无法确认当前方案勾了哪些选项，勾选以 {links} 上的为准', { links })}`;
  }
  const lines = ticks.items.map((i) => (i.question ? `- ${i.question} → ${i.option}` : `- ${i.option}`));
  return `${TICKS_MARK}\n${t('勾选的选项（出自 {url}）：', { url: ticks.url })}\n${lines.join('\n')}`;
}
