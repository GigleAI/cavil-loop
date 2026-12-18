// The table layout: filtered items -> optional repository slices -> (with
// "all repositories" picked: one section per repository, GitHub#213) -> groups
// -> sorted rows, sub-issues indented under their parent. Pure (callers pass
// `today`), shared by the renderer and the tests.
//
// GitHub#368: with "show hierarchy" on, the search no longer cuts a matched
// issue off from its sub-issues. After each group is laid out, the sub-issues
// (and theirs) of the rows already in it are added as "pulled" rows when they
// did not match the search, walking down from those rows only: a sub-issue
// that matched, or that the picked repository leaves out, ends the walk. So a
// pulled row's parent row is always right there in the same group. Which
// parent links count (`validParents`) is one rule, used for the walk and for
// the indenting alike.

import type { ColumnMode, GroupBy, InboxGroupBy, Item, Iteration, ProjectMeta, SourceConfig, SourceTimes, TableColumn, TableSettings } from '../shared/types';
import type { GroupPreset, RepoOptions, WriteAction } from '../shared/actions';
import { isCurrentIteration } from '../shared/filter';
import { COL_NO_ITERATION, COL_NO_MILESTONE, COL_NO_STATUS, dragScope, dropPlan, iterationColumnKey, type DropPlan } from './board';
import { itemSorter } from './sort';
import { repoComparator } from '../shared/repoOrder';
import { t, tKey, zhKey } from '../shared/i18n';
import { carryIssues, listHosts, nestPrs, orderUnits, prFollow, PR_ORDER, unitUpdated } from './prNest';
import { inboxParts, SLICE_DONE, SLICE_INBOX, specialSlice, type Listed, type SpecialSlice } from './inbox';

export const GROUP_NONE_KEY = 'none';

/**
 * GitHub#889: a group's rows cut into blocks — an item with the rows nested under it (its PRs, its sub-issues
 * and theirs). A block starts at every top-level row (and at a group's first row, whatever its depth); `alt` is
 * every second block of the group (the first is not), so each group starts plain; `more` = the next row is in
 * the same block. Derived from `depth` alone — the one record of what goes under what — never kept on a row.
 * The wide table draws no line inside a block and a darker one between blocks, every second block shaded; the
 * narrow (phone) layout joins a block's rows into one card.
 */
export interface RowBlock {
  block: number;
  start: boolean;
  alt: boolean;
  more: boolean;
}
export function rowBlocks(rows: readonly { depth: number }[]): RowBlock[] {
  let block = -1;
  return rows.map((r, i) => {
    const start = i === 0 || r.depth === 0;
    if (start) block++;
    const next = rows[i + 1];
    return { block, start, alt: block % 2 === 1, more: next !== undefined && next.depth !== 0 };
  });
}

export interface Row {
  /** unique within the table: item key + group key */
  id: string;
  item: Item;
  /** 0 = top level; 1 = a sub-issue shown under its parent, or a PR under its issue; … */
  depth: number;
  /** did not match the search; shown only because an issue above it in this group did (GitHub#368) */
  pulled: boolean;
  /**
   * GitHub#622: an issue that did not match the search, shown because a matched PR goes under it. A row can be
   * both this and `pulled` (a sub-issue the hierarchy brings in that is also the PR's issue): one row, both reasons.
   */
  carried: boolean;
  /** a PR shown right under the issue it is linked to: that issue's key (GitHub#155); null otherwise */
  under: string | null;
  /** what dragging this row to another group changes: the same as the board card in that column (GitHub#294) */
  projectKeys: string[];
  projectTitles: string[];
  /** GitHub#752, 「收件箱」: a row there because of a GitHub notification — its reason; absent otherwise */
  why?: string;
  /** GitHub#841 / #850, 「收件箱」 (any grouping): the pending label its labels cell leaves out (`Listed.hideLabel`); absent otherwise */
  hideLabel?: string;
}

export interface Group {
  key: string;
  title: string;
  /** e.g. an iteration's date range; null = nothing to add */
  subtitle: string | null;
  /** the iteration `today` falls in */
  current: boolean;
  /** "no value" group (No iteration / No status / …) */
  empty: boolean;
  /** the group's value: what a new issue from its "+" carries (GitHub#214) */
  preset: GroupPreset;
  /** the board column with the same value: where a row dropped here goes (GitHub#294); null = rows cannot be dropped here (repository / no grouping) */
  column: string | null;
  /** the repository section it sits in ("all repositories"); null = no repository layer */
  section: string | null;
  rows: Row[];
  /**
   * GitHub#587, grouped by repository: a repository source with nothing to show has a group with no
   * rows. `unread`: that source was never read, so nothing is known about its items (no "+" then).
   */
  unread?: true;
  /** GitHub#768: 收件箱's GitHub 通知 group — its head shows no count (notifications are not counted) */
  countless?: true;
  /** GitHub#840: a priority label's group — the label's colour, so the head shows the label as it looks on a row */
  color?: string;
}

export interface Slice {
  value: string;
  count: number;
  /** GitHub#587: a repository source never read: its count is not known (shown as "—", not 0) */
  unread?: true;
}

/**
 * GitHub#587: a repository source shown on the board, so the table keeps a place for it even when
 * none of its items is shown. `read`: the source has a snapshot (read whole at least once); false =
 * never read, nothing is known about its items.
 */
export interface RepoSource {
  repo: string;
  read: boolean;
}

/** One repository's part of the table when "all repositories" is picked (GitHub#213) */
export interface RepoSection {
  /** `repo:<lower-cased owner/name>`; also the prefix of its groups' keys */
  key: string;
  title: string;
  /** distinct items shown in this repository's groups (pulled rows included) — an item shown in two groups counts once */
  itemCount: number;
  groups: Group[];
  /** GitHub#587: a repository source with nothing to show (no groups) that was never read */
  unread?: true;
}

export interface Table {
  /** every group, in display order; with `repos` set, the repositories' groups one after another */
  groups: Group[];
  /** per repository, then its groups; null = no repository layer (slicing off, one repository picked, or grouped by repository) */
  repos: RepoSection[] | null;
  /** per repository, over the filtered items; null when slicing is off */
  slices: Slice[] | null;
  /** the slice actually applied (a picked repository that has no items left is still applied, showing nothing) */
  slice: string | null;
  /** distinct items picked (matched and in the picked repository); pulled rows not included */
  itemCount: number;
  /** items that matched the search, before the repository slice: what the view bar's "显示 N / M 条" says (GitHub#368) */
  matchCount: number;
  /** distinct items shown as pulled rows anywhere in the table (GitHub#368) */
  pulledCount: number;
  /** GitHub#622: distinct issues shown anywhere in the table because a matched PR goes under them */
  carriedCount: number;
  /**
   * GitHub#587: the one picked repository is a repository source with nothing to show — the table
   * says so in a line of its own (with a "+" unless it was never read). Absent otherwise.
   */
  blankRepo?: { repo: string; unread?: true };
  /**
   * GitHub#752: the table is one of the two flat lists (newest update first, no sub-issue nesting); absent otherwise.
   * GitHub#773: in 收件箱 a PR goes under its issue (PRs under issues on), the issue brought along when it is not listed.
   */
  flat?: SpecialSlice;
}

interface Seed {
  key: string;
  title: string;
  subtitle: string | null;
  current: boolean;
  empty: boolean;
  /** smaller first */
  order: string;
  preset: GroupPreset;
  /** GitHub#840: a priority label's colour (the first one seen) */
  color?: string;
  items: Item[];
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "Nov 3 – Nov 9" style range in the user's terms: 11/03 – 11/09 */
export function iterationRange(it: Iteration): string {
  const end = addDays(it.startDate, it.duration - 1);
  return `${it.startDate.slice(5).replace('-', '/')} – ${end.slice(5).replace('-', '/')}`;
}

const NONE_TITLE: Record<Exclude<GroupBy, 'none'>, string> = {
  iteration: zhKey('无迭代'),
  status: zhKey('无状态'),
  milestone: zhKey('无里程碑'),
  priority: zhKey('无优先级'),
  repo: zhKey('无仓库'),
};

/**
 * GitHub#840: what counts as an item's priority — its labels whose name starts with `priority/` (any case), the way
 * this repository and its neighbours label them (`priority/p0` …). Each such label is a group of its own, the same name
 * in any repository (any case) being one group; an item with two of them is in both groups.
 */
export const PRIORITY_PREFIX = 'priority/';

export function priorityLabels(item: Item): Item['labels'] {
  return item.labels.filter((l) => l.name.toLowerCase().startsWith(PRIORITY_PREFIX));
}

/**
 * Two names in "natural" order: runs of digits compare by their number (any length: `p2` < `p10`,
 * `p999999999999` < `p1000000000000`), the rest as text (lower-cased); equal so far, the plain text decides.
 */
export function naturalCompare(a: string, b: string): number {
  const pa = a.toLowerCase().split(/(\d+)/);
  const pb = b.toLowerCase().split(/(\d+)/);
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const x = pa[i];
    const y = pb[i];
    if (x === y) continue;
    // split() puts the digit runs at the odd places
    if (i % 2 === 1) {
      const nx = x.replace(/^0+/, '');
      const ny = y.replace(/^0+/, '');
      if (nx.length !== ny.length) return nx.length - ny.length;
      if (nx !== ny) return nx < ny ? -1 : 1;
      continue;
    }
    return x < y ? -1 : 1;
  }
  if (pa.length !== pb.length) return pa.length - pb.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * GitHub#840: the one order of a grouping's groups, for 「全部」 and the two flat lists alike — grouped by repository,
 * the saved repository order (GitHub#304); grouped by priority, `priorityOrder`; otherwise each group's own `order`,
 * then the key.
 */
function seedOrder(by: GroupBy, compareRepo: (a: string, b: string) => number): (a: Seed, b: Seed) => number {
  if (by === 'repo') return (a, b) => compareRepo(a.title, b.title);
  if (by === 'priority') return priorityOrder;
  return (a, b) => {
    if (a.order !== b.order) return a.order < b.order ? -1 : 1;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  };
}

/**
 * GitHub#851: where 无优先级 goes among the priority groups — right before `priority/p2`, the default tier (this
 * repository's labels: p1 "before the unlabelled", p2 "= no label"), so p0, p1, 无优先级, p2, p10 …
 */
const NONE_AT = 'priority/p2';

/**
 * GitHub#840 / #851: the order of the priority groups. Each group sorts by a name in natural order (`naturalCompare`):
 * a label's lower-cased (the groups already merge any case, the title keeping the first spelling seen, so
 * `Priority/P2` sorts as `priority/p2`), 无优先级 by `NONE_AT`. On a tie 无优先级 comes first; two labels the same
 * lower-cased go by their own spelling, then the key. One name per group, so this is a total order.
 */
function priorityOrder(a: Seed, b: Seed): number {
  const name = (s: Seed) => (s.preset.by === 'priority' ? s.title.toLowerCase() : NONE_AT);
  const n = naturalCompare(name(a), name(b));
  if (n !== 0) return n;
  const label = (s: Seed) => (s.preset.by === 'priority' ? 1 : 0);
  if (label(a) !== label(b)) return label(a) - label(b);
  return naturalCompare(a.title, b.title) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

/** Sorts after every value's order (they all start with '1' or '2'). */
const NONE_LAST = '9';

/** Which groups one item lands in. Iteration / status belong to each Project: two Projects that disagree give two rows. */
function groupsOf(item: Item, by: GroupBy, projects: Map<string, ProjectMeta>, today: string, seeds: Map<string, Seed>): string[] {
  const seed = (s: Omit<Seed, 'items'>) => {
    if (!seeds.has(s.key)) seeds.set(s.key, { ...s, items: [] });
    return s.key;
  };
  // the group without a value goes after every group with one, as on the web Project's table (GitHub#231) — except
  // by priority, where it sits before priority/p2 (`priorityOrder`, GitHub#851)
  const none = () =>
    seed({
      key: GROUP_NONE_KEY,
      title: NONE_TITLE[by as Exclude<GroupBy, 'none'>],
      subtitle: null,
      current: false,
      empty: true,
      order: NONE_LAST,
      preset: by === 'iteration' || by === 'status' || by === 'milestone' ? { by: 'none', field: by } : { by: 'none' },
    });
  if (by === 'priority') {
    const labels = priorityLabels(item);
    if (!labels.length) return [none()];
    return [...new Set(labels.map((l) => seed({ key: `priority:${l.name.toLowerCase()}`, title: l.name, subtitle: null, current: false, empty: false, order: '1', preset: { by: 'priority', label: l.name }, color: l.color })))];
  }
  if (by === 'repo')
    return [seed({ key: `repo:${item.repo.toLowerCase()}`, title: item.repo, subtitle: null, current: false, empty: false, order: `1${item.repo.toLowerCase()}`, preset: { by: 'repo', repo: item.repo } })];
  if (by === 'milestone') {
    if (!item.milestone) return [none()];
    const due = item.milestone.dueOn ?? '';
    const key = `milestone:${item.milestone.title}`;
    const order = due ? `1${due}` : '2';
    const cur = seeds.get(key);
    if (cur && order < cur.order) cur.order = order;
    return [seed({ key, title: item.milestone.title, subtitle: due ? t('截止 {date}', { date: due.slice(0, 10) }) : null, current: false, empty: false, order, preset: { by: 'milestone', title: item.milestone.title } })];
  }
  const members = item.projects.filter((m) => projects.has(m.projectKey));
  const keys = new Set<string>();
  if (by === 'iteration') {
    for (const m of members) {
      if (!m.iteration) keys.add(none());
      else
        keys.add(
          seed({
            key: iterationColumnKey(m.iteration),
            title: m.iteration.title,
            subtitle: iterationRange(m.iteration),
            current: isCurrentIteration(m.iteration, today),
            empty: false,
            order: `1${m.iteration.startDate}`,
            preset: { by: 'iteration', title: m.iteration.title, startDate: m.iteration.startDate },
          }),
        );
    }
  } else {
    for (const m of members) {
      if (!m.status) {
        keys.add(none());
        continue;
      }
      // option order of the first Project that has it; unknown options after
      let idx = -1;
      for (const p of projects.values()) {
        const i = p.statusOptions.indexOf(m.status);
        if (i >= 0) {
          idx = i;
          break;
        }
      }
      keys.add(seed({ key: `status:${m.status}`, title: m.status, subtitle: null, current: false, empty: false, order: `1${String(idx < 0 ? 9999 : idx).padStart(4, '0')}${m.status}`, preset: { by: 'status', status: m.status } }));
    }
  }
  if (keys.size === 0) keys.add(none());
  return [...keys];
}


/**
 * Order rows of one group. With `hierarchy`, a sub-issue whose parent is in
 * the same group goes right under it; with `prs`, a PR goes right under the
 * issue it is linked to (GitHub#155, the same rule as the board's columns),
 * before that issue's sub-issues.
 */
function arrange(
  items: Item[],
  groupKey: string,
  sortSetting: TableSettings['sort'],
  sort: (a: Item, b: Item) => number,
  hierarchy: boolean,
  prs: boolean,
  follow: Map<string, string> | undefined,
  parents: Map<string, string>,
  pulled: ReadonlySet<string>,
  carried: ReadonlySet<string>,
  /** GitHub#840: rows grouped by their own value — a PR only under the issue `follow` names (`listHosts`' strict) */
  strict = false,
): Row[] {
  const sorted = [...items].sort(sort);
  const row = (item: Item, depth: number, under: string | null): Row => ({ id: `${item.key}@${groupKey}`, item, depth, under, pulled: pulled.has(item.key), carried: carried.has(item.key), projectKeys: [], projectTitles: [] });
  if (!hierarchy) {
    if (!prs) return sorted.map((item) => row(item, 0, null));
    return nestPrs(sorted, (it) => it, sortSetting, follow, strict).map(({ entry, under }) => row(entry, under ? 1 : 0, under));
  }
  const here = new Map(sorted.map((it) => [it.key, it]));
  const hosts = prs ? listHosts(sorted, follow, strict) : new Map<string, string>();
  // a parent link that counts (`validParents`: never a cycle), whose parent is in this group
  const parentOf = (it: Item): string | null => {
    const p = parents.get(it.key);
    return p !== undefined && here.has(p) ? p : null;
  };
  const children = new Map<string, Item[]>();
  const guests = new Map<string, Item[]>();
  const top: Item[] = [];
  for (const it of sorted) {
    const h = hosts.get(it.key);
    const p = parentOf(it);
    if (h) guests.set(h, [...(guests.get(h) ?? []), it]);
    else if (p) children.set(p, [...(children.get(p) ?? []), it]);
    else top.push(it);
  }
  for (const g of guests.values()) g.sort(PR_ORDER);
  // under "updated", an issue moves with its PRs (the latest of them decides)
  const place = (list: Item[]) => orderUnits(list, (it) => unitUpdated(it, guests.get(it.key) ?? []), sortSetting);
  const out: Row[] = [];
  const walk = (it: Item, depth: number) => {
    out.push(row(it, depth, null));
    for (const pr of guests.get(it.key) ?? []) out.push(row(pr, depth + 1, it.key));
    for (const c of place(children.get(it.key) ?? [])) walk(c, depth + 1);
  };
  for (const it of place(top)) walk(it, 0);
  return out;
}

/**
 * GitHub#368: the parent link of each item that counts, as `child key -> parent key`. A link
 * counts when the parent is not the item itself, is among `universe` (the items the sources
 * hold), and walking up from it never comes back to the item (a link on a cycle — which GitHub
 * itself does not allow, only a damaged cache could hold one — counts for nobody on the cycle).
 * The one rule for both the indenting and the pulling of sub-issues.
 */
export function validParents(universe: readonly Item[]): Map<string, string> {
  const raw = new Map(universe.map((it) => [it.key, it.parent]));
  const out = new Map<string, string>();
  for (const it of universe) {
    const p = it.parent;
    if (!p || p === it.key || !raw.has(p)) continue;
    let onCycle = false;
    let cur: string | null | undefined = p;
    for (let n = 0; cur && n <= raw.size; n++) {
      if (cur === it.key) {
        onCycle = true;
        break;
      }
      cur = raw.get(cur);
    }
    if (!onCycle) out.set(it.key, p);
  }
  return out;
}

/** What laying out one group needs to add pulled rows (GitHub#368); null = no pulled rows. */
interface Pull {
  /** parent key -> its sub-issues in the sources, by the links that count */
  children: Map<string, Item[]>;
  /** keys of the items that matched the search */
  matched: ReadonlySet<string>;
  /** the picked repository (lower-cased); null = every repository */
  slice: string | null;
  /** GitHub#622: issues shown only because a matched PR goes under them — nothing is walked down from them */
  stop: ReadonlySet<string>;
}

/**
 * A group's items plus the pulled ones: walking down from the items already in it, stopping at a matched or
 * sliced-away sub-issue. `from`: each pulled item -> the item of `list` its walk started at (GitHub#622: the
 * matched issue a carried issue is anchored to is read off this very walk, run over every picked item).
 */
function withPulled(list: Item[], pull: Pull | null): { items: Item[]; pulled: Set<string>; from: Map<string, string> } {
  const pulled = new Set<string>();
  const from = new Map<string, string>();
  if (!pull) return { items: list, pulled, from };
  const inGroup = new Set(list.map((it) => it.key));
  const out = [...list];
  for (let i = 0; i < out.length; i++) {
    if (pull.stop.has(out[i].key)) continue;
    const root = from.get(out[i].key) ?? out[i].key;
    for (const c of pull.children.get(out[i].key) ?? []) {
      if (inGroup.has(c.key) || pull.matched.has(c.key)) continue;
      if (pull.slice !== null && c.repo.toLowerCase() !== pull.slice) continue;
      inGroup.add(c.key);
      pulled.add(c.key);
      from.set(c.key, root);
      out.push(c);
    }
  }
  return { items: out, pulled, from };
}

/**
 * GitHub#587: the repository sources the board shows (`selected`: the ticked source keys, null = all),
 * each read or not: read = it has a snapshot (`times`' full-read time, the same one the header shows).
 */
export function repoSources(
  sources: readonly SourceConfig[],
  selected: readonly string[] | null,
  times: readonly Pick<SourceTimes, 'sourceKey' | 'readAt'>[],
): RepoSource[] {
  const shown = selected === null ? null : new Set(selected);
  return sources
    .filter((s): s is Extract<SourceConfig, { kind: 'repo' }> => s.kind === 'repo' && (shown === null || shown.has(s.key)))
    .map((s) => ({ repo: `${s.owner}/${s.name}`, read: (times.find((x) => x.sourceKey === s.key)?.readAt ?? null) !== null }));
}

export function buildTable(
  items: Item[],
  projects: ProjectMeta[],
  settings: TableSettings,
  today: string,
  /** PRs right under the issue they are linked to (GitHub#155) */
  prsUnderIssues = false,
  /** the saved repository order (GitHub#304): slices, sections and "group by repository" go by it; empty = alphabetical */
  repoOrder: readonly string[] = [],
  /**
   * every item the sources hold, `items` being the ones the search matched (GitHub#368): with
   * "show hierarchy" on, sub-issues that did not match are pulled in under the rows above them.
   * Left out (older callers), `items` is all there is and nothing is pulled.
   */
  all: readonly Item[] = items,
  /** GitHub#587: the repository sources shown on the board; each keeps its place when it has nothing to show */
  sources: readonly RepoSource[] = [],
  /**
   * GitHub#622: a matched PR whose issue did not match brings that issue (from `all`) along (`carryIssues`,
   * with PRs under issues on); false = nothing is brought along (no search).
   */
  carry = false,
  /**
   * GitHub#752: 「收件箱」 / 「最近完成」 picked — the list, already filtered and in order (data/inbox.ts). The table is
   * then that list alone, flat; the repository slices are still counted (the left column keeps them).
   */
  special: { kind: SpecialSlice; rows: readonly Listed[] } | null = null,
): Table {
  const compareRepo = repoComparator(repoOrder);
  // GitHub#587: the repository sources by their lower-cased name, the one key every repository list uses
  const sourceOf = new Map<string, RepoSource>();
  for (const s of sources) if (!sourceOf.has(s.repo.toLowerCase())) sourceOf.set(s.repo.toLowerCase(), s);
  /**
   * Sources that `shown` (lower-cased repository names) does not hold: what gets an empty place of its own.
   * `shown` is always the items' OWN repositories, never where they are placed. For the sections, the
   * groups and the one picked repository it is every row the table really draws (`rowRepos`): a PR placed
   * under its issue in another repository (PR #594 review round 1) and a sub-issue pulled in under a
   * parent that matched the search (round 2) are rows, so their repository is not "nothing to show".
   * Rows are the only way an item reaches the table, so judging by them covers every way in. The slice
   * list counts search matches (`items`) as before: a repository there with 0 is one whose pick shows
   * nothing of its own.
   */
  const blanks = (shown: ReadonlySet<string>) => [...sourceOf.entries()].filter(([k]) => !shown.has(k)).map(([, s]) => s);
  const ownRepos = (list: readonly Item[]) => new Set(list.map((it) => it.repo.toLowerCase()));
  const rowRepos = (gs: readonly Group[]) => new Set(gs.flatMap((g) => g.rows.map((r) => r.item.repo.toLowerCase())));
  let slices: Slice[] | null = null;
  let slice: string | null = null;
  let picked = items;
  if (settings.sliceByRepo) {
    // one entry per repository whatever the case of its name; the name GitHub gives (on an item) is shown
    const counts = new Map<string, Slice>();
    for (const it of items) {
      const k = it.repo.toLowerCase();
      const cur = counts.get(k);
      if (cur) cur.count++;
      else counts.set(k, { value: it.repo, count: 1 });
    }
    for (const s of blanks(ownRepos(items))) counts.set(s.repo.toLowerCase(), s.read ? { value: s.repo, count: 0 } : { value: s.repo, count: 0, unread: true });
    slices = [...counts.values()].sort((a, b) => compareRepo(a.value, b.value));
    if (settings.slice && !specialSlice(settings.slice)) {
      slice = settings.slice;
      picked = items.filter((it) => it.repo.toLowerCase() === settings.slice!.toLowerCase());
    }
  }

  if (special)
    return flatTable(special.kind, special.rows, slices, items.length, prsUnderIssues ? all : null, special.kind === 'inbox' ? settings.lists.inbox : settings.lists.done, new Map(projects.map((p) => [p.key, p])), today, compareRepo);
  const sort = itemSorter(settings.sort, projects, [...all]);
  const parents = validParents(all);
  let pull: Pull | null = null;
  if (settings.hierarchy && all !== items) {
    const byKey = new Map(all.map((it) => [it.key, it]));
    const children = new Map<string, Item[]>();
    for (const [child, parent] of parents) {
      const c = byKey.get(child);
      if (c && c.kind === 'issue') children.set(parent, [...(children.get(parent) ?? []), c]);
    }
    pull = { children, matched: new Set(items.map((it) => it.key)), slice: slice === null ? null : slice.toLowerCase(), stop: new Set() };
  }
  const byKey = new Map(projects.map((p) => [p.key, p]));
  // GitHub#275: a PR goes to the group(s) of the issue it is shown under, never by its own value then.
  // An issue on none of the selected Projects (iteration / status grouping) does not pull its PRs into "no value".
  const boardGrouping = settings.groupBy === 'iteration' || settings.groupBy === 'status';
  const canHost = (it: Item) => !boardGrouping || it.projects.some((m) => byKey.has(m.projectKey));
  const follow = prsUnderIssues ? prFollow([...picked].sort(sort), canHost) : new Map<string, string>();
  // GitHub#622: a picked PR with no picked issue to go under brings its issue along. One the hierarchy already
  // brings in under a matched issue (`anchor`) is not placed by itself: it shows up wherever that issue does,
  // and the PR follows the matched issue there. Any other is placed by its own value and walked down from never.
  // which matched issue the hierarchy brings an issue in under: the groups' own walk, run once over every picked
  // item (a group's walk starts from its items, and an issue is pulled into every group its matched root is in)
  const reach = carry && prsUnderIssues ? withPulled(picked, pull).from : new Map<string, string>();
  const carried = prsUnderIssues && carry
    ? carryIssues({ shown: picked, matched: new Set(items.map((it) => it.key)), all, order: sort, canHost, anchorOf: (k) => reach.get(k), repo: slice === null ? null : slice.toLowerCase() })
    : null;
  const allByKey = new Map(all.map((it) => [it.key, it]));
  const ownCarried = carried ? [...new Set(carried.hosts.values())].filter((k) => !carried.anchor.has(k)).map((k) => allByKey.get(k)!) : [];
  for (const [pr, host] of carried?.hosts ?? []) follow.set(pr, host);
  if (pull && ownCarried.length) pull.stop = new Set(ownCarried.map((it) => it.key));
  const carriedKeys: ReadonlySet<string> = new Set(carried ? carried.hosts.values() : []);
  /** what is laid out: the picked items plus the carried issues placed by their own value */
  const placed = ownCarried.length ? [...picked, ...ownCarried] : picked;
  const pickedByKey = new Map(placed.map((it) => [it.key, it]));
  // GitHub#840: grouped by priority every row goes by its own labels — a PR is under the issue `follow` names (the
  // one reading for the whole table, never re-matched inside a group) only when both land in the same group, as in
  // 收件箱; so a priority/p0 PR is found under p0 whatever its issue carries. An issue brought along only for its PRs
  // shows once, at the first place shown holding one of them: the first repository section (the sections' own order)
  // holding one of its PRs, and there the first group holding one (`groupItems`)
  const ownValue = settings.groupBy === 'priority';
  const firstFollower = new Map<string, Item>();
  if (ownValue) {
    const own = new Set(ownCarried.map((it) => it.key));
    for (const it of picked) {
      const h = follow.get(it.key);
      if (h === undefined || !own.has(h)) continue;
      const cur = firstFollower.get(h);
      if (!cur || compareRepo(it.repo, cur.repo) < 0) firstFollower.set(h, it);
    }
  }
  /** whose value decides where an item goes: its own, or the issue it follows (that issue's matched anchor, GitHub#622) */
  const placedBy = ownValue
    ? (it: Item) => firstFollower.get(it.key) ?? it
    : (it: Item) => {
        const host = follow.get(it.key);
        return pickedByKey.get(host === undefined ? '' : (carried?.anchor.get(host) ?? host)) ?? it;
      };
  const group = (list: Item[], prefix: string, section: string | null) => groupItems(list, prefix, section, settings, byKey, today, sort, prsUnderIssues, follow, placedBy, compareRepo, parents, pull, carriedKeys);
  /** distinct items shown as pulled rows in these groups */
  const pulledIn = (gs: Group[]) => new Set(gs.flatMap((g) => g.rows.filter((r) => r.pulled).map((r) => r.item.key))).size;
  /** distinct items shown as carried rows in these groups (GitHub#622) */
  const carriedIn = (gs: Group[]) => new Set(gs.flatMap((g) => g.rows.filter((r) => r.carried).map((r) => r.item.key))).size;

  // "all repositories" picked in the slice list: repository first, then the chosen grouping inside it (GitHub#213)
  if (settings.sliceByRepo && !settings.slice && settings.groupBy !== 'repo') {
    const byRepo = new Map<string, { title: string; items: Item[] }>();
    for (const it of placed) {
      // a PR from another repository follows its issue into the issue's repository (as on the board's swimlanes)
      const home = placedBy(it).repo;
      const k = repoKey(home);
      const cur = byRepo.get(k);
      if (cur) cur.items.push(it);
      else byRepo.set(k, { title: home, items: [it] });
    }
    const repos = [...byRepo].map(([key, r]): RepoSection => {
      const groups = group(r.items, `${key}|`, key);
      // distinct items in this section: what was placed here, plus the pulled rows (a carried issue placed by its
      // own value is among the placed; one the hierarchy brings in is a pulled row) — each counted once
      return { key, title: r.title, itemCount: r.items.length + pulledIn(groups), groups };
    });
    // GitHub#587: a repository source with nothing to show keeps a section of its own, with no groups
    for (const s of blanks(rowRepos(repos.flatMap((r) => r.groups))))
      repos.push(s.read ? { key: repoKey(s.repo), title: s.repo, itemCount: 0, groups: [] } : { key: repoKey(s.repo), title: s.repo, itemCount: 0, groups: [], unread: true });
    repos.sort((a, b) => compareRepo(a.title, b.title));
    const groups = repos.flatMap((r) => r.groups);
    return { groups, repos, slices, slice, itemCount: picked.length, matchCount: items.length, pulledCount: pulledIn(groups), carriedCount: carriedIn(groups) };
  }
  const groups = group(placed, '', null);
  const out: Table = { groups, repos: null, slices, slice, itemCount: picked.length, matchCount: items.length, pulledCount: pulledIn(groups), carriedCount: carriedIn(groups) };
  if (slice !== null) {
    // GitHub#587: the picked repository is a source with nothing to show
    const s = rowRepos(groups).has(slice.toLowerCase()) ? undefined : sourceOf.get(slice.toLowerCase());
    if (s) out.blankRepo = s.read ? { repo: s.repo } : { repo: s.repo, unread: true };
  } else if (settings.groupBy === 'repo') {
    // GitHub#587: grouped by repository, a repository source with nothing to show keeps an empty group
    const extra = blanks(rowRepos(groups));
    if (extra.length) {
      for (const s of extra) {
        const g: Group = { key: repoKey(s.repo), title: s.repo, subtitle: null, current: false, empty: false, preset: { by: 'repo', repo: s.repo }, column: null, section: null, rows: [] };
        if (!s.read) g.unread = true;
        groups.push(g);
      }
      groups.sort((a, b) => compareRepo(a.title, b.title));
    }
  }
  return out;
}

const repoKey = (repo: string) => `repo:${repo.toLowerCase()}`;

/**
 * GitHub#752: one of the two flat lists as a table, the list's order kept. 最近完成 is one group, every row at the
 * top level; 收件箱 is two titled groups (GitHub#768): 待我处理, then GitHub 通知 (no count on its head), an empty
 * one left out. GitHub#773: with `all` given (PRs under issues on), 收件箱's PRs go under their issues (`inboxNest`).
 *
 * GitHub#840: each list has a grouping of its own (`by`). 'parts' (收件箱) / 'none' (最近完成) are the above; 'none'
 * for 收件箱 is one group. Any other grouping puts every listed row in the group(s) of its OWN value — the table's
 * `groupsOf`, the groups in the table's order — and 收件箱 then nests exactly as with its two parts, the groups taking
 * the parts' place (`nestParts`): a PR goes under its issue only within one group, an issue brought along for its PRs
 * goes once, to the first group holding one of them, and is never placed by its own value.
 */
function flatTable(
  kind: SpecialSlice,
  list: readonly Listed[],
  slices: Slice[] | null,
  matchCount: number,
  all: readonly Item[] | null,
  by: InboxGroupBy,
  projects: Map<string, ProjectMeta>,
  today: string,
  compareRepo: (a: string, b: string) => number,
): Table {
  const group = (key: string, title: string, rows: readonly FlatRow[], preset: GroupPreset = { by: 'none' }): Group => ({
    key,
    title,
    subtitle: null,
    current: false,
    empty: false,
    preset,
    column: null,
    section: null,
    rows: rows.map((f) => {
      const r: Row = { id: `${f.item.key}@${key}`, item: f.item, depth: f.under === null ? 0 : 1, pulled: false, carried: f.carried, under: f.under, projectKeys: [], projectTitles: [] };
      if (f.why !== null && f.why !== 'pending') r.why = f.why;
      // GitHub#841 / #850: a row listed for the pending label leaves that label out of its cell in every grouping of
      // 收件箱 — the row is there because of it, and a notified row has its reason, a brought-along issue its tag
      if (f.hideLabel !== undefined) r.hideLabel = f.hideLabel;
      return r;
    }),
  });
  const plain = (ls: readonly Listed[]): FlatRow[] => ls.map((l) => ({ ...l, carried: false, under: null }));
  let groups: Group[];
  if (kind === 'inbox' && by === 'parts') {
    const parts = inboxNest(inboxParts(list), all);
    groups = [];
    if (parts.pending.length) groups.push(group('flat:inbox:pending', zhKey('待我处理'), parts.pending));
    if (parts.notified.length) groups.push({ ...group('flat:inbox:notified', zhKey('GitHub 通知'), parts.notified), countless: true });
  } else if (by === 'none' || by === 'parts') {
    groups = kind === 'inbox' ? [group('flat:inbox:all', zhKey('收件箱'), nestParts([list], all)[0])] : [group('flat:done', zhKey('最近完成'), plain(list))];
  } else {
    const seeds = new Map<string, Seed>();
    const where = list.map((l) => groupsOf(l.item, by, projects, today, seeds));
    const ordered = [...seeds.values()].sort(seedOrder(by, compareRepo));
    const at = new Map(ordered.map((sd, i) => [sd.key, i]));
    const parts: Listed[][] = ordered.map(() => []);
    list.forEach((l, i) => where[i].forEach((k) => parts[at.get(k)!].push(l)));
    const laid = kind === 'inbox' ? nestParts(parts, all) : parts.map(plain);
    groups = ordered.map((sd, i) => {
      const g = { ...group(`flat:${kind}:${sd.key}`, sd.title, laid[i], sd.preset), subtitle: sd.subtitle, current: sd.current, empty: sd.empty };
      return sd.color === undefined ? g : { ...g, color: sd.color };
    });
  }
  const carriedCount = new Set(groups.flatMap((g) => g.rows.filter((r) => r.carried).map((r) => r.item.key))).size;
  return { groups, repos: null, slices, slice: kind === 'inbox' ? SLICE_INBOX : SLICE_DONE, itemCount: list.length, matchCount, pulledCount: 0, carriedCount, flat: kind };
}

/** One row of a flat list: a listed item (`why` as in the list) or, GitHub#773, an issue brought along (`carried`, why null). */
export interface FlatRow {
  item: Item;
  why: Listed['why'];
  /** as in the list (GitHub#841); a brought-along issue never has it */
  hideLabel?: string;
  carried: boolean;
  /** the issue this PR is shown under; null = top level */
  under: string | null;
}

/**
 * GitHub#773: 收件箱's two parts with every PR under its issue. The issue is the one the rest of the app links it
 * to (`prFollow` / `carryIssues`, GitHub#155 / #275 / #622 — no second reading of the links), read once for the
 * whole 收件箱; the parts only lay that one reading out (PR #775 review round 1: nesting each part on its own picked
 * a second issue for a PR linked to two). The rules:
 *   - one reading for the whole 收件箱: `carryIssues` runs once over both parts (待我处理 first), so an issue is
 *     brought along at most once; it goes to the part of its first PR in that order — 待我处理 when any of its PRs
 *     is there. Its PRs in the other part stay on their own there (every item once, the PR in its own part);
 *   - an issue listed itself is never brought along: a PR of its part goes under it, one in the other part stays
 *     on its own; so does a PR whose issue (by that one reading) is in the other part, even when it is also
 *     linked to an issue shown in its own part;
 *   - a brought-along issue is context only: not a listed row (the counts and the numbers leave it out), and its
 *     own update time does not place its block — the latest of the listed rows in it does (newest first);
 *   - recomputed from the list each time: nothing is kept, so a PR leaving the list moves or drops its issue.
 * `all` null (PRs under issues off): the parts as they are, every row at the top level.
 */
export function inboxNest(parts: { pending: readonly Listed[]; notified: readonly Listed[] }, all: readonly Item[] | null): { pending: FlatRow[]; notified: FlatRow[] } {
  const [pending, notified] = nestParts([parts.pending, parts.notified], all);
  return { pending, notified };
}

/**
 * GitHub#773 / #840: 收件箱's rows laid out in `parts` (in order: its two parts, or the groups of a grouping) with every
 * PR under its issue, by the rules above with "part" for "the other part". A listed item may be in more than one part
 * (an item in two groups); it heads a row in each. Within a part the blocks go: those holding a 待我处理 row first
 * (with the two parts every block of a part is alike, so this changes nothing there), then by the latest update of
 * their listed rows, newest first; in a block the issue comes first, its PRs under it. `all` null: no nesting.
 */
export function nestParts(parts: readonly (readonly Listed[])[], all: readonly Item[] | null): FlatRow[][] {
  const plain = (ls: readonly Listed[]): FlatRow[] => ls.map((l) => ({ ...l, carried: false, under: null }));
  const listed: Listed[] = [];
  const seen = new Set<string>();
  for (const ls of parts) for (const l of ls) if (!seen.has(l.item.key)) (seen.add(l.item.key), listed.push(l));
  const rank = new Map(listed.map((l, i) => [l.item.key, i]));
  const tier = (u: readonly FlatRow[]) => (u.some((r) => !r.carried && r.why === 'pending') ? 0 : 1);
  const time = (u: readonly FlatRow[]) => u.filter((r) => !r.carried).reduce((m, r) => (r.item.updatedAt > m ? r.item.updatedAt : m), '');
  const first = (u: readonly FlatRow[]) => Math.min(...u.filter((r) => !r.carried).map((r) => rank.get(r.item.key)!));
  const arrangeUnits = (units: FlatRow[][]): FlatRow[] =>
    units
      .map((u) => ({ u, p: tier(u), t: time(u), f: first(u) }))
      .sort((a, b) => (a.p !== b.p ? a.p - b.p : a.t !== b.t ? (a.t > b.t ? -1 : 1) : a.f - b.f))
      .flatMap((x) => x.u);
  if (all === null) return parts.map((ls) => arrangeUnits(plain(ls).map((r) => [r])));
  // the listed items in 收件箱's order; anything else (an issue that may be brought along) after them, newest first
  const order = (a: Item, b: Item) => {
    const ra = rank.get(a.key) ?? Infinity;
    const rb = rank.get(b.key) ?? Infinity;
    if (ra !== rb) return ra - rb;
    return a.updatedAt !== b.updatedAt ? (a.updatedAt > b.updatedAt ? -1 : 1) : a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  };
  const items = listed.map((l) => l.item);
  const carry = carryIssues({ shown: items, matched: new Set(items.map((it) => it.key)), all, order, canHost: () => true, repo: null });
  // the one reading of 收件箱: every listed PR -> the issue it is shown with — a listed issue (the app's own rule,
  // `prFollow`, over the whole list in its order) or, failing that, the issue brought along (`carryIssues`). Each
  // part nests strictly by this map: a PR whose issue sits in another part stays on its own, never re-hosted
  const host = new Map(prFollow([...items].sort(order), () => true));
  for (const [pr, issue] of carry.hosts) host.set(pr, issue);
  const byKey = new Map(all.map((it) => [it.key, it]));
  /** carried issue -> the part it goes to: the first part (in order) holding one of its PRs */
  const home = new Map<string, number>();
  parts.forEach((ls, i) => {
    for (const l of ls) {
      const h = carry.hosts.get(l.item.key);
      if (h !== undefined && !home.has(h)) home.set(h, i);
    }
  });
  return parts.map((ls, i) => {
    const here = new Set(ls.map((l) => l.item.key));
    const brought = [...home].filter(([, p]) => p === i).map(([k]) => byKey.get(k)).filter((it): it is Item => it !== undefined);
    const heads = new Set([...here, ...brought.map((it) => it.key)]);
    /** this part's PR -> its issue, when that issue heads a row in this very part */
    const under = new Map<string, string>();
    for (const l of ls) {
      const h = host.get(l.item.key);
      if (h !== undefined && heads.has(h)) under.set(l.item.key, h);
    }
    const guests = new Map<string, Listed[]>();
    for (const l of ls) {
      const h = under.get(l.item.key);
      if (h !== undefined) guests.set(h, [...(guests.get(h) ?? []), l]);
    }
    const unit = (head: FlatRow): FlatRow[] => [
      head,
      ...[...(guests.get(head.item.key) ?? [])].sort((a, b) => PR_ORDER(a.item, b.item)).map((l) => ({ ...l, carried: false, under: head.item.key })),
    ];
    return arrangeUnits([
      ...ls.filter((l) => !under.has(l.item.key)).map((l) => unit({ ...l, carried: false, under: null })),
      ...brought.map((it) => unit({ item: it, why: null, carried: true, under: null })),
    ]);
  });
}

/** Group `items` by the table's grouping and arrange each group; `prefix` keeps group keys apart across repositories. */
function groupItems(
  items: Item[],
  prefix: string,
  section: string | null,
  settings: TableSettings,
  byKey: Map<string, ProjectMeta>,
  today: string,
  sort: (a: Item, b: Item) => number,
  prs: boolean,
  follow: Map<string, string>,
  placedBy: (it: Item) => Item,
  compareRepo: (a: string, b: string) => number,
  parents: Map<string, string>,
  pull: Pull | null,
  carried: ReadonlySet<string>,
): Group[] {
  const lay = (list: Item[], key: string) => {
    const w = withPulled(list, pull);
    return arrange(w.items, key, settings.sort, sort, settings.hierarchy, prs, follow, parents, w.pulled, carried, settings.groupBy === 'priority');
  };
  if (settings.groupBy === 'none') {
    const key = `${prefix}all`;
    return [{ key, title: zhKey('全部'), subtitle: null, current: false, empty: false, preset: { by: 'none' }, column: null, section, rows: lay(items, key) }];
  }
  const mode = boardMode(settings.groupBy);
  // GitHub#294: each row carries what a drag changes, by the board's own rule for that column
  const scoped = (rows: Row[], column: string | null): Row[] =>
    !mode || !column ? rows : rows.map((r) => ({ ...r, ...dragScope(r.item, column, mode, byKey, placedBy(r.item) !== r.item) }));
  const seeds = new Map<string, Seed>();
  if (settings.groupBy === 'priority') {
    // GitHub#840: every row by its own value; an issue brought along only for its PRs (`carried` and placed here)
    // into the first group holding one of them, by its own value only when none of them is in this list
    const at = new Map<string, string[]>();
    const brought: Item[] = [];
    for (const it of items) {
      if (carried.has(it.key)) brought.push(it);
      else at.set(it.key, groupsOf(it, settings.groupBy, byKey, today, seeds));
    }
    const order = seedOrder(settings.groupBy, compareRepo);
    for (const c of brought) {
      const theirs = [...new Set(items.filter((it) => follow.get(it.key) === c.key).flatMap((it) => at.get(it.key) ?? []))].map((k) => seeds.get(k)!);
      at.set(c.key, theirs.length ? [theirs.sort(order)[0].key] : groupsOf(c, settings.groupBy, byKey, today, seeds));
    }
    for (const it of items) for (const g of at.get(it.key)!) seeds.get(g)!.items.push(it);
  } else for (const it of items) for (const g of groupsOf(placedBy(it), settings.groupBy, byKey, today, seeds)) seeds.get(g)!.items.push(it);
  return [...seeds.values()]
    .filter((s) => s.items.length > 0)
    .sort(seedOrder(settings.groupBy, compareRepo))
    .map((s) => {
      const key = `${prefix}${s.key}`;
      const column = groupColumn(settings.groupBy, s.key);
      const g: Group = { key, title: s.title, subtitle: s.subtitle, current: s.current, empty: s.empty, preset: s.preset, column, section, rows: scoped(lay(s.items, key), column) };
      return s.color === undefined ? g : { ...g, color: s.color };
    });
}

/** The board's column mode a grouping stands for; null = rows cannot be dragged between its groups (GitHub#294). */
export function boardMode(by: GroupBy): ColumnMode | null {
  return by === 'iteration' || by === 'status' || by === 'milestone' ? by : null;
}

/** A group's board column: the same key for a value, the board's "no value" column for the group without one. */
function groupColumn(by: GroupBy, seedKey: string): string | null {
  if (!boardMode(by)) return null;
  if (seedKey !== GROUP_NONE_KEY) return seedKey;
  return by === 'iteration' ? COL_NO_ITERATION : by === 'status' ? COL_NO_STATUS : COL_NO_MILESTONE;
}

export const REFUSE_OTHER_REPO = zhKey('只能拖到同一个仓库下的分组');

/** a group the client names itself ("全部", the group without a value): its title is a zhKey; every other title is GitHub's */
export function isOwnGroup(g: Pick<Group, 'preset'>): boolean {
  return g.preset.by === 'none';
}

/**
 * Dropping a table row on a group (GitHub#294): the board's drop rule, with
 * the row standing for the card and the groups for their columns. Nothing
 * when the grouping has no board column; refused across repository sections
 * (the row would not show up in the other repository's section). Grouped by
 * priority (GitHub#882): `priorityDropPlan`, given the item's repository's
 * labels once it asks for them.
 */
export function tableDropPlan(row: Row, from: Group, to: Group, by: GroupBy, projects: ProjectMeta[], labels: RepoOptions | null = null): TableDrop {
  if (by === 'priority') {
    if (from.key === to.key) return { kind: 'none' };
    if (from.section !== to.section) return { kind: 'refuse', reason: tKey(REFUSE_OTHER_REPO) };
    return priorityDropPlan(row.item, from, to, labels);
  }
  const mode = boardMode(by);
  if (!mode || !from.column || !to.column || from.key === to.key) return { kind: 'none' };
  if (from.section !== to.section) return { kind: 'refuse', reason: tKey(REFUSE_OTHER_REPO) };
  return dropPlan(row, from.column, { key: to.column }, mode, projects);
}

/**
 * GitHub#882: what a drop decided, or that it needs the item's repository's labels first (`readLabels`): the caller
 * reads them (`repoOptions`, kept per repository) and asks again with them. Only a drop that adds a label asks.
 */
export type TableDrop = DropPlan | { kind: 'readLabels'; repo: string };

/**
 * GitHub#882: rows may be dragged between groups — grouped by iteration / status / milestone in 「全部」 and the
 * repositories (the board's columns, GitHub#294), and grouped by priority anywhere in the table, 收件箱 and
 * 最近完成 included (a drop there writes the item's own labels, no board involved).
 */
export function canDragRows(by: GroupBy, flat: boolean): boolean {
  return by === 'priority' || (!flat && boardMode(by) !== null);
}

/** GitHub#882: a group a dragged row can be dropped on, in a table grouped `by` */
export function takesDrop(g: Pick<Group, 'column'>, by: GroupBy): boolean {
  return by === 'priority' || g.column !== null;
}

/** a priority group's label (any case); null = 无优先级 */
function priorityOf(g: Pick<Group, 'preset'>): string | null {
  return g.preset.by === 'priority' ? g.preset.label : null;
}

/**
 * GitHub#882: a row dropped from priority group `from` on priority group `to` (无优先级 = no label). The item gets
 * `to`'s label, then loses `from`'s: added first, so a write that fails halfway leaves one priority too many, never
 * none. Its other priority labels (it is in their groups too) stay. Dropped on 无优先级 it loses every priority label
 * (it would not show there otherwise). The label added is the repository's own spelling of `to`'s name (groups merge
 * the same name of every repository, any case); a repository without it is refused — GitHub creates a label it is
 * asked to add and does not have, and the client never makes labels for a repository. Labels not read (`labels`
 * null) = ask for them; read and failed = refused, never taken for "no such label". A label removed is spelt as the
 * item carries it.
 */
export function priorityDropPlan(item: Item, from: Pick<Group, 'preset'>, to: Pick<Group, 'preset'>, labels: RepoOptions | null): TableDrop {
  const fromName = priorityOf(from);
  const toName = priorityOf(to);
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  if (fromName === toName || (fromName !== null && toName !== null && same(fromName, toName))) return { kind: 'none' };
  const current = priorityLabels(item);
  const ref = { repo: item.repo, number: item.number };
  if (toName === null) {
    if (!current.length) return { kind: 'none' };
    return { kind: 'do', actions: current.map((l) => ({ kind: 'removeLabel', key: item.key, label: l.name })), summary: t('去掉 {repo}#{number} 的优先级', ref) };
  }
  const actions: WriteAction[] = [];
  if (!current.some((l) => same(l.name, toName))) {
    if (!labels) return { kind: 'readLabels', repo: item.repo };
    if (labels.error !== null) return { kind: 'refuse', reason: labels.error };
    const own = labels.labels.find((l) => same(l.name, toName));
    if (!own) return { kind: 'refuse', reason: t('{repo} 没有标签 {label}（客户端不替仓库新建标签）', { repo: item.repo, label: toName }) };
    actions.push({ kind: 'addLabel', key: item.key, label: own.name, color: own.color });
  }
  if (fromName !== null) for (const l of current) if (same(l.name, fromName)) actions.push({ kind: 'removeLabel', key: item.key, label: l.name });
  if (!actions.length) return { kind: 'none' };
  return { kind: 'do', actions, summary: t('把 {repo}#{number} 的优先级改成 {label}', { ...ref, label: toName }) };
}

/** One block of a list of groups as drawn (GitHub#275): a group, or two or more folded groups next to each other shown as one line. */
export type GroupRun = { kind: 'group'; group: Group } | { kind: 'folded'; groups: Group[]; key: string };

/**
 * Consecutive folded groups (in display order) as one run (GitHub#275). An
 * unfolded group breaks a run; a single folded group stays a group. Callers
 * pass one repository's groups at a time, so a run never crosses repositories,
 * and only groups that are shown: one emptied by a filter is not in the list
 * and does not break a run. Display only — what is folded is not changed.
 */
export function foldRuns(groups: Group[], folded: ReadonlySet<string>): GroupRun[] {
  const out: GroupRun[] = [];
  let run: Group[] = [];
  const flush = () => {
    if (run.length === 1) out.push({ kind: 'group', group: run[0] });
    else if (run.length > 1) out.push({ kind: 'folded', groups: run, key: `folded:${run[0].key}` });
    run = [];
  };
  for (const g of groups) {
    if (folded.has(g.key)) run.push(g);
    else {
      flush();
      out.push({ kind: 'group', group: g });
    }
  }
  flush();
  return out;
}

/**
 * GitHub#587 (PR #594 review round 1): what a folded run of groups holds — the rows of the groups whose
 * count is known, and how many groups belong to a repository never read (their count is unknown,
 * never added in as 0).
 */
export function foldTally(groups: readonly Pick<Group, 'rows' | 'unread'>[]): { rows: number; unknown: number } {
  let rows = 0;
  let unknown = 0;
  for (const g of groups) {
    if (g.unread) unknown++;
    else rows += g.rows.length;
  }
  return { rows, unknown };
}

/**
 * GitHub#747: a table column dragged by its heading. `mids` are the horizontal middles of the
 * columns after the title, left to right, as drawn; the slot is where the dragged one goes in
 * that list: 0 = right after the title (nothing ever goes before the title), mids.length = last.
 */
export function columnSlot(mids: readonly number[], x: number): number {
  return mids.filter((m) => m < x).length;
}

/**
 * The saved column list after moving `col` to `slot` (counted as `columnSlot` does, the dragged
 * column itself included). Only the order of the columns after the title changes: the title keeps
 * its place in the saved list, so the view settings' ticks stay as they are. null = nothing moved.
 */
export function moveColumn(saved: readonly TableColumn[], col: TableColumn, slot: number): TableColumn[] | null {
  const rest: TableColumn[] = saved.filter((c) => c !== 'title');
  const from = rest.indexOf(col);
  if (from < 0) return null;
  const to = Math.max(0, Math.min(rest.length - 1, slot > from ? slot - 1 : slot));
  if (to === from) return null;
  const moved: TableColumn[] = rest.filter((c) => c !== col);
  moved.splice(to, 0, col);
  let i = 0;
  return saved.map((c) => (c === 'title' ? c : moved[i++]));
}
