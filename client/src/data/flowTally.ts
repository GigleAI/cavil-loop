// GitHub#404: the view bar's "运行中 / 等 agent / 等人处理" — how many issues / PRs of the ticked
// sources carry each flow label, whatever the search box says.
//
// "等人处理" counts through `isPending` (carries the label, open or closed — GitHub#462): the very rule
// the reminders and the Dock badge use, so "等人处理 5" and the pending reminders cannot disagree.
// "运行中" / "等 agent" count open items only: work in progress is open by definition.
//
// GitHub#418: a fourth number, "未处理" — open items of the ticked sources carrying no label at all. Its
// click query is the fixed `no:label`, and the count goes through that very query's filter
// (`applyFilter`) over the open items (`openOnly`, the rule the "显示已关闭" switch applies while off),
// so the number and the list a click shows are one rule, not two.
//
// A number can be clicked: the search box becomes `label:"<label>"` (the same items, through the
// ordinary filter; a label the filter cannot carry is shown but not clickable), and clicking the lit
// number again puts back what the box said before.
// GitHub#464: no click query carries `is:open` — whether closed items are listed too is the lit
// number's own "显示已关闭" switch (`showClosedKey`). It starts as the number counts: off for "运行中" /
// "等 agent" / "未处理" (open only), on for "等人处理" (closed ones count too, GitHub#462) — so the
// default list is exactly the counted items, and each number can still be switched by itself.

// GitHub#468: the numbers are a table set in Settings (shared/tallies.ts). A "跟随流程标签" row counts
// exactly as above (the "等人处理" label through isPending, the other two open + label; click through
// `flowQuery`); a "自己写条件" row counts through its own search text and the board's filter, with the
// same context the board uses (viewer, today, projects), and a click puts that same text in the box.
// With the table never changed the bar is what it was.
// GitHub#464: every number has its own "显示已关闭" switch (keyed by the row's id); a query row counts what
// its click lists with that switch off — open items only, unless its condition names the state itself.
// GitHub#514: a fifth flow label, the parked one ("稍后处理", default pending/later), counted like "运行中" /
// "等 agent" (open items only); the default table is 未处理 → 等人处理 → 等 agent → 运行中 → 稍后处理.

import type { HandBackLabels, Item, TallyColor, TallyDef, TallyFlow, TallyFold } from '../shared/types';
import type { FilterContext } from '../shared/filter';
import { hasLabel, isPending } from './pending';
import { applyFilter, openOnly, parseFilter, statesStated } from '../shared/filter';
import type { Layout, ShowClosedKey } from '../shared/types';
import { DEFAULT_TALLIES, UNLABELED_QUERY, commonParked, defaultTallies, effectiveTallies, foldsAt, tallyFold, type ParkedFold, type ParkedScope } from '../shared/tallies';
import { tKey } from '../shared/i18n';

export { UNLABELED_QUERY };

/** a row's id ('running' / 'agent' / 'human' / 'unlabeled' for the default rows) */
export type TallyKind = string;

export interface TallyEntry {
  /** the row's id — the default rows keep the names the view bar always used */
  kind: TallyKind;
  /** the name shown */
  name: string;
  color: TallyColor;
  /** which kind of row: follows a flow label, or a search condition of its own */
  source: 'flow' | 'query';
  /** a flow row: which flow label it follows; null for a query row */
  flow: TallyFlow | null;
  /** a flow row: the label as set in Settings (trimmed); '' for a query row */
  label: string;
  /** the items it picks (a flow row: open ones only, except "等人处理", which counts closed ones too — GitHub#462) */
  count: number;
  /** what the search box becomes on a click; null = this label cannot be written in the search syntax */
  query: string | null;
  /** GitHub#569: a flow row whose repositories name the label differently — each repository's own name; the
   *  list a click shows is narrowed by it (`tallyScoped`). Absent when every repository uses the same name. */
  scope?: TallyScope;
  /** GitHub#634: the row's fold rule, and whether it puts this number into the fold at the end of the bar now.
   *  Only where the number is drawn depends on it: which number is lit, its switch and the search it gives back
   *  are always worked out on the whole list. */
  fold: TallyFold;
  folded: boolean;
}

/** each repository (lower-cased owner/repo) → the name this flow label has there */
export interface TallyScope {
  /** repositories with a name of their own (from the label settings) */
  names: Record<string, string>;
  /** every other repository: the shared name */
  fallback: string;
}

/**
 * GitHub#569: is this item one the lit number means? Only a flow row with `scope` narrows anything: the item
 * must carry its own repository's name (the shared one for a repository without a name of its own). The board
 * applies it on top of the search while that number is lit, so the list is what the number counts.
 */
export function tallyScoped(entry: Pick<TallyEntry, 'scope'> | null, it: Item): boolean {
  if (!entry?.scope) return true;
  const n = entry.scope.names[it.repo.toLowerCase()] ?? entry.scope.fallback;
  return n !== '' && hasLabel(it, n);
}

/**
 * GitHub#471: the name a number shows. A default row still carrying its default name is the client's
 * own word and follows the interface language; any other name is what the user typed in Settings and
 * is shown as written (`own` = true).
 */
export function tallyName(e: Pick<TallyEntry, 'kind' | 'name'>): { text: string; own: boolean } {
  const d = DEFAULT_TALLIES.find((x) => x.id === e.kind);
  if (!d || d.name !== e.name) return { text: e.name, own: true };
  return { text: tKey(d.name), own: false };
}

/** the default rows' names (kept for callers that name a default number) */
export const TALLY_TEXT: Record<'running' | 'agent' | 'human' | 'unlabeled', string> = Object.fromEntries(DEFAULT_TALLIES.map((d) => [d.id, d.name])) as Record<
  'running' | 'agent' | 'human' | 'unlabeled',
  string
>;

/** the flow labels a "跟随流程标签" row can follow (GitHub#514: the parked label too) */
export type TallyLabels = Pick<HandBackLabels, TallyFlow>;

/** the flow labels out of the settings, for the view bar and Settings' preview alike (one place, GitHub#514) */
export function tallyLabels(hb: HandBackLabels): TallyLabels {
  return { running: hb.running, agent: hb.agent, human: hb.human, later: hb.later };
}

const NO_CONTEXT: FilterContext = { viewer: null, today: '', projects: [] };

/**
 * The query a number's click puts in the search box: `is:open label:"<label>"` (open = true), or
 * `label:"<label>"` alone (open = false, "等人处理" — GitHub#462: closed items with the label count
 * too); null for a label the search syntax cannot carry. Decided by the real parser, not by guessing
 * which characters are safe: the query must read back as exactly ("open" plus) this one whole label,
 * nothing ignored — a double quote breaks the quoting, and a leading `<` / `>` is a comparison the
 * filter drops (PR #408 review round 1: the number said 1, the click showed every open item).
 */
export function tallyQuery(label: string, open: boolean = true): string | null {
  const l = label.trim();
  if (l === '' || l.includes('"')) return null;
  const q = `${open ? 'is:open ' : ''}label:"${l}"`;
  const { clauses, unsupported } = parseFilter(q);
  if (unsupported.length !== 0 || clauses.length !== (open ? 2 : 1)) return null;
  const isOpen = (c: (typeof clauses)[number]) =>
    c.kind === 'field' && c.field === 'is' && !c.negated && c.values.length === 1 && c.values[0].toLowerCase() === 'open';
  const isLabel = (c: (typeof clauses)[number]) => c.kind === 'field' && c.field === 'label' && !c.negated && c.values.length === 1 && c.values[0] === l;
  const ok = open ? isOpen(clauses[0]) && isLabel(clauses[1]) : isLabel(clauses[0]);
  return ok ? q : null;
}

/**
 * GitHub#569: a flow row's click query when repositories name the label differently — `label:"A","B"` (any
 * of them); null when one cannot be written in the search syntax.
 */
export function tallyQueryAny(labels: readonly string[]): string | null {
  const ls = labels.map((l) => l.trim());
  if (ls.some((l) => l === '' || l.includes('"') || l.includes(','))) return null;
  const q = `label:${ls.map((l) => `"${l}"`).join(',')}`;
  const { clauses, unsupported } = parseFilter(q);
  const c = clauses[0];
  const ok = unsupported.length === 0 && clauses.length === 1 && c.kind === 'field' && c.field === 'label' && !c.negated && c.values.length === ls.length && c.values.every((v, i) => v === ls[i]);
  return ok ? q : null;
}

/**
 * GitHub#462: does a flow row count this item? "等人处理" is the reminders' own rule (`isPending`: the
 * label, open or closed); "运行中" / "等 agent" count open items only — work in progress is open.
 */
export function flowCounts(flow: TallyFlow, it: Item, label: string): boolean {
  return flow === 'human' ? isPending(it, label) : it.state === 'open' && hasLabel(it, label);
}

/**
 * A flow row's click query. GitHub#464: never `is:open` — with the number's own "显示已关闭" switch as it
 * starts (`showClosedDefault`) the list is exactly what `flowCounts` counts.
 */
export function flowQuery(_flow: TallyFlow, label: string): string | null {
  return tallyQuery(label, false);
}

/**
 * The condition a flow row becomes when it is turned into "自己写条件" (GitHub#468), picking the same items
 * `flowCounts` counts under the query rows' own rule (open items only unless the condition names the
 * state, GitHub#464): `label:"<label>"` for "运行中" / "等 agent"; for "等人处理", which counts closed
 * items too (GitHub#462), the state is written out — `label:"<label>" is:open,closed`. Null when the label
 * cannot be written in the search syntax.
 */
export function flowCondition(flow: TallyFlow, label: string): string | null {
  const q = tallyQuery(label, false);
  if (q === null) return null;
  return flow === 'human' ? `${q} is:open,closed` : q;
}

/**
 * GitHub#464: how a number's "显示已关闭" switch starts, until it is switched: on for a row following
 * "等人处理" (it counts closed items too, GitHub#462), off for every other number.
 */
export function showClosedDefault(entry: Pick<TallyEntry, 'flow'> | null, key: ShowClosedKey | null = null): boolean {
  // GitHub#887: the board in 「流程」 starts on — its 「已完成」 column would hold nothing otherwise
  return key === FLOW_BOARD_CLOSED || entry?.flow === 'human';
}

/** GitHub#887: the board's own "显示已关闭" switch while it is laid out in 「流程」 (stored once switched; on until then) */
export const FLOW_BOARD_CLOSED: ShowClosedKey = 'board:flow';

/**
 * GitHub#708: the items the board leaves out while 「显示稍后处理」 is off (GitHub#741; before it, while the search box
 * was empty) — the ones carrying their own
 * repository's parked label (`LABEL_PENDING_LATER`), open or closed. The parked label is recognised exactly as the
 * "稍后处理" number recognises it (`tallyEntries`): the shared name empty = off for every repository (the number is
 * left out then too), else each item by its repository's own name, compared by `hasLabel`. Keys, so the list and
 * the data the board and table bring related items in from drop the same items (the graph keeps them as faded ends).
 */
export function parkedKeys(items: readonly Item[], shared: string, laterOf: (repo: string) => string): Set<string> {
  const out = new Set<string>();
  if (shared.trim() === '') return out;
  for (const it of items) {
    const own = laterOf(it.repo).trim();
    if (own !== '' && hasLabel(it, own)) out.add(it.key);
  }
  return out;
}

/**
 * GitHub#741: whether the search itself names the parked label, so the 「显示稍后处理」 switch steps aside (greyed out,
 * parked items listed as the search says) — as 「显示已关闭」 does for `is:open`. Named = the lit number is a flow row
 * following the parked label (its click query, narrowed per repository, is the parked label), or the search holds a
 * `label:` condition, negated or not, one of whose values is a parked name in use (`names`, from `parkedNames`;
 * compared as `hasLabel` compares, whole name, any case). Empty names name nothing.
 */
/**
 * GitHub#741: the parked names in use — each repository holding one of `items` (the ticked sources' items, the same
 * items `parkedKeys` judges) by its own name (`laterOf`, the settings' one lookup: its own, else the shared one).
 * A repository not ticked, or removed with settings left behind, holds no item here and names nothing, so its
 * parked label cannot grey the switch out over a search of the ticked ones. The shared name empty = none.
 */
export function parkedNames(items: readonly Item[], shared: string, laterOf: (repo: string) => string): string[] {
  if (shared.trim() === '') return [];
  const repos = new Map<string, string>();
  for (const it of items) if (!repos.has(it.repo.toLowerCase())) repos.set(it.repo.toLowerCase(), it.repo);
  return [...new Set([...repos.values()].map((r) => laterOf(r).trim()).filter((n) => n !== ''))];
}

export function parkedStated(parsed: ReturnType<typeof parseFilter>, names: readonly string[], lit: Pick<TallyEntry, 'flow'> | null): boolean {
  if (lit?.flow === 'later') return true;
  const own = new Set(names.map((n) => n.trim().toLowerCase()).filter((n) => n !== ''));
  if (own.size === 0) return false;
  return parsed.clauses.some((c) => c.kind === 'field' && c.field === 'label' && c.values.some((v) => own.has(v.trim().toLowerCase())));
}

/**
 * GitHub#569: the items the board lists for a search — the board's own rule, in one place. The search through
 * the real filter, then, while a number narrowed per repository is lit (`lit`, from `litTally` with the pick),
 * only the items carrying their own repository's name. With no such number lit it is exactly the search.
 */
export function searchList(items: Item[], parsed: ReturnType<typeof parseFilter>, ctx: FilterContext, lit: Pick<TallyEntry, 'scope'> | null): Item[] {
  return applyFilter(items, parsed, ctx).filter((it) => tallyScoped(lit, it));
}

/** GitHub#634: a row's fold rule and, with this count, whether the number is in the fold */
function folding(d: TallyDef, count: number, parked?: ParkedFold): { fold: TallyFold; folded: boolean } {
  const fold = tallyFold(d, parked);
  return { fold, folded: foldsAt(fold, count) };
}

/**
 * GitHub#468: the numbers of a table, in its order. A row is left out when its name is empty, when it
 * follows a flow label that is empty ("运行中的标签" left empty = not shown, GitHub#404), or when its own
 * condition is empty (that would be "every item", not a number).
 */
export function tallyEntries(
  items: Item[],
  defs: readonly TallyDef[],
  labels: TallyLabels,
  ctx: FilterContext = NO_CONTEXT,
  byRepo?: (repo: string) => TallyLabels,
  repos: readonly string[] = [],
  /** GitHub#643: the parked label as the default fold rule sees it (`viewBarParked`); absent = by row id only */
  parked?: ParkedFold,
): TallyEntry[] {
  const out: TallyEntry[] = [];
  for (const d of defs) {
    const name = d.name.trim();
    if (name === '') continue;
    if (d.source.kind === 'flow') {
      const flow = d.source.flow;
      const label = labels[flow].trim();
      if (label === '') continue;
      // GitHub#569: each item counted under its own repository's name. The names and the narrowing come from the
      // label settings alone — the shared name plus each repository that has its own (`repos`) — never from the
      // items in hand: a sync, a source ticked off or a repository's last item leaving must not change the click
      // text, or the lit number goes dark and the search saved before the click is dropped (PR #571 code review
      // rounds 3 and 4). Only a change to the label settings themselves changes it, as the shared label always did.
      const own = (it: Item) => (byRepo ? byRepo(it.repo)[flow].trim() : label);
      const names = [label];
      const map: Record<string, string> = {};
      if (byRepo) {
        for (const r of repos) {
          const n = byRepo(r)[flow].trim();
          map[r.toLowerCase()] = n;
          if (n !== '' && !names.some((x) => x.toLowerCase() === n.toLowerCase())) names.push(n);
        }
      }
      const counted = items.filter((it) => own(it) !== '' && flowCounts(flow, it, own(it)));
      const query = names.length === 1 ? flowQuery(flow, label) : tallyQueryAny(names);
      // The search box has no "this name in that repository": `label:"A","B"` takes either name in every
      // repository, so while such a number is lit the board narrows the list by each repository's own name
      // (`tallyScoped`): the list is what the number counts.
      const scope: TallyScope | null = names.length > 1 ? { names: map, fallback: label } : null;
      out.push({ kind: d.id, name, color: d.color, source: 'flow', flow, label, count: counted.length, query, ...(scope ? { scope } : {}), ...folding(d, counted.length, parked) });
    } else {
      const q = d.source.query.trim();
      if (q === '') continue;
      // GitHub#464: what a click lists while that number's "显示已关闭" switch is off (the default): open items
      // only, unless the condition itself says open / closed / merged — the same rule BoardView applies
      const parsed = parseFilter(q);
      const pool = statesStated(parsed) ? items : openOnly(items);
      const count = applyFilter(pool, parsed, ctx).length;
      out.push({ kind: d.id, name, color: d.color, source: 'query', flow: null, label: '', count, query: q, ...folding(d, count, parked) });
    }
  }
  return out;
}

/**
 * GitHub#514: the numbers the view bar shows — the table in effect (saved, or the default), the flow labels of
 * the settings and the board's filter context. The view bar and Settings' live preview both take theirs from
 * here, so the two cannot show different numbers.
 */
export function viewBarTallies(
  items: Item[],
  saved: TallyDef[] | null,
  handBack: HandBackLabels,
  ctx: FilterContext = NO_CONTEXT,
  handBackFor?: (repo: string) => HandBackLabels,
  /** GitHub#569: the repositories that have label names of their own (the keys of the label settings) */
  repos: readonly string[] = [],
  /** GitHub#643: which repositories the ticked sources can hold (`parkedScope`); absent = folding by row id only */
  scope?: ParkedScope,
): TallyEntry[] {
  const parked = scope ? viewBarParked(handBack, handBackFor, repos, scope) : undefined;
  return tallyEntries(items, effectiveTallies(saved), tallyLabels(handBack), ctx, handBackFor ? (repo) => tallyLabels(handBackFor(repo)) : undefined, repos, parked);
}

/**
 * GitHub#643: the parked label as the default fold rule sees it, from the label settings and the ticked sources.
 * The view bar (through `viewBarTallies`) and Settings' fold picker both take it from here, with the same inputs.
 */
export function viewBarParked(
  handBack: HandBackLabels,
  handBackFor: ((repo: string) => HandBackLabels) | undefined,
  repos: readonly string[],
  scope: ParkedScope,
): ParkedFold {
  const laterOf = (repo: string) => (handBackFor ? handBackFor(repo) : handBack).later;
  return { shared: handBack.later, common: commonParked(handBack.later, laterOf, scope, repos) };
}

/**
 * The default table's numbers. "运行中" / "稍后处理" are left out when their label is empty (Settings: empty = not
 * shown); the other two always have a label — saving them empty puts the default back.
 */
export function flowTally(items: Item[], labels: TallyLabels): TallyEntry[] {
  return tallyEntries(items, defaultTallies(), labels);
}

/**
 * GitHub#418: "未处理" — the default table's "no label" row (first since GitHub#514). Counted through the real filter with its own click query
 * (no context is needed: `is` and `no:label` read nothing but the item), so a click lists exactly the
 * counted items. Items come merged by key (`mergeSnapshots`), so one carried by two sources counts once.
 */
export function unlabeledTally(items: Item[]): TallyEntry {
  return tallyEntries(items, defaultTallies().filter((d) => d.id === 'unlabeled'), { running: '', agent: '', human: '', later: '' })[0];
}

/**
 * Which number the search box is showing right now (its text is exactly that number's query), if any.
 * GitHub#464: two numbers can have the same click text (no click query carries `is:open` any more, so
 * "运行中" and "等人处理" set to one label read the same) — then `pick`, the number last clicked (kept by
 * the window), says which one is lit; without it (after a restart, or the text typed by hand) the first
 * one in the bar's order is. Each of them keeps its own "显示已关闭" switch either way.
 */
export function litTally(query: string, entries: TallyEntry[], pick: TallyKind | null = null): TallyKind | null {
  const q = query.trim();
  // GitHub#569: a number narrowed by each repository's own name (`scope`) is lit only when it was clicked (`pick`).
  // The same text typed or pasted by hand is an ordinary search and keeps its ordinary meaning — every item
  // carrying either name — so it lights no such number and nothing narrows it (PR #571 code review round 5).
  const same = entries.filter((e) => e.query !== null && e.query === q && (!e.scope || e.kind === pick));
  if (same.length === 0) return null;
  return same.find((e) => e.kind === pick)?.kind ?? same[0].kind;
}

/**
 * A click on one number. `saved` is the search text from before the first number was clicked
 * (null = none); `pick` the number last clicked (see `litTally`). Rules:
 *  - the clicked number is lit → back to `saved` (empty when there is none), and `saved` is used up;
 *  - another number is lit → switch to the clicked one, `saved` stays as it was (also when the two
 *    share one click text: the box stays, the lit number and its switch change);
 *  - none is lit → remember the box as it is, then switch.
 * The answer's `pick` is the number lit afterwards (null = none).
 */
export function tallyClick(
  current: string,
  saved: string | null,
  target: TallyEntry,
  entries: TallyEntry[],
  pick: TallyKind | null = null,
): { query: string; saved: string | null; pick: TallyKind | null } {
  const lit = litTally(current, entries, pick);
  if (target.query === null) return { query: current, saved, pick: lit };
  if (lit === target.kind) return { query: saved ?? '', saved: null, pick: null };
  if (lit !== null) return { query: target.query, saved, pick: target.kind };
  return { query: target.query, saved: current, pick: target.kind };
}

/** The box was changed some other way: once it no longer shows a number's query, the remembered text is void. */
export function tallyForget(saved: string | null, current: string, entries: TallyEntry[], pick: TallyKind | null = null): string | null {
  return litTally(current, entries, pick) === null ? null : saved;
}

/**
 * GitHub#464: which "显示已关闭" switch is in effect — the lit number's own while one is lit (whatever
 * the layout), else the layout's. The view bar's switch and the list both ask this, nothing else.
 */
export function showClosedKey(layout: Layout, lit: TallyKind | null, flowBoard = false): ShowClosedKey {
  if (lit === null) return flowBoard && layout === 'board' ? FLOW_BOARD_CLOSED : layout;
  // a number's id never takes a layout's switch (ids made in Settings are `t-…`; this only guards a hand-edited one)
  return (['board', 'table', 'graph', FLOW_BOARD_CLOSED] as string[]).includes(lit) ? `tally:${lit}` : lit;
}
