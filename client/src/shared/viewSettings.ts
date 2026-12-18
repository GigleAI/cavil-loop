// View settings: defaults, validation, and reading what an older build saved.
// Pure; shared by the controller and the renderer.

import type { ColumnMode, GroupBy, InboxGroupBy, Layout, ListGroupings, ShowClosed, ShowClosedKey, SortField, TableColumn, TableSettings, ViewSettings } from './types';
import { DEFAULT_QUERY, DEFAULT_TABLE_COLUMNS, NOT_IN_API } from './viewImport';
import { onlyDoneHiders } from './filter';

export { DEFAULT_QUERY };

/** GitHub#887: 'flow' first — the default for a view that never saved a mode; a saved valid mode is kept as it is */
export const MODES: readonly ColumnMode[] = ['flow', 'iteration', 'status', 'milestone'];
export const LAYOUTS: readonly Layout[] = ['board', 'table', 'graph'];
export const GROUP_BYS: readonly GroupBy[] = ['iteration', 'status', 'milestone', 'priority', 'repo', 'none'];
/** GitHub#840: what 「收件箱」 can be grouped by — its own two parts first (the default), then every grouping */
export const INBOX_GROUP_BYS: readonly InboxGroupBy[] = ['parts', ...GROUP_BYS];
/** GitHub#840: the flat lists' groupings as before there was a choice: 收件箱 in its two parts, 最近完成 one group */
export const DEFAULT_LISTS: ListGroupings = { inbox: 'parts', done: 'none' };

function validLists(v: unknown): v is ListGroupings {
  const x = v as ListGroupings;
  return typeof x === 'object' && x !== null && !Array.isArray(x) && INBOX_GROUP_BYS.includes(x.inbox) && GROUP_BYS.includes(x.done);
}

/** GitHub#840: each list's saved grouping when it is one this build knows; anything else (absent: saved before #840) is its default. */
function normalizeLists(v: unknown): ListGroupings {
  const r = (typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  return {
    inbox: INBOX_GROUP_BYS.includes(r.inbox as InboxGroupBy) ? (r.inbox as InboxGroupBy) : DEFAULT_LISTS.inbox,
    done: GROUP_BYS.includes(r.done as GroupBy) ? (r.done as GroupBy) : DEFAULT_LISTS.done,
  };
}
export const SORT_FIELDS: readonly SortField[] = ['manual', 'updated', 'title', 'number', 'repo', 'iteration', 'status', 'milestone'];
export const TABLE_COLUMNS: readonly TableColumn[] = [
  'title',
  'assignees',
  'labels',
  'linkedPrs',
  'subIssues',
  'updated',
  'iteration',
  'status',
  'milestone',
  'repo',
  'author',
  'lastReply',
];

export const DEFAULT_TABLE: TableSettings = {
  groupBy: 'iteration',
  sort: { field: 'updated', dir: 'desc' },
  columns: DEFAULT_TABLE_COLUMNS,
  sliceByRepo: NOT_IN_API.sliceByRepo,
  slice: null,
  hierarchy: NOT_IN_API.hierarchy,
  widths: {},
  lists: DEFAULT_LISTS,
};

/** GitHub#205: the narrowest / widest a table column can be dragged to. */
export const COLUMN_MIN_WIDTH = 60;
export const COLUMN_MAX_WIDTH = 2000;

export function validWidths(v: unknown): v is Partial<Record<TableColumn, number>> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  return Object.entries(v).every(
    ([k, w]) => TABLE_COLUMNS.includes(k as TableColumn) && typeof w === 'number' && Number.isFinite(w) && w >= COLUMN_MIN_WIDTH && w <= COLUMN_MAX_WIDTH,
  );
}

/**
 * GitHub#464: the views whose "显示已关闭" switch is always stored: the three layouts, off by default. A
 * number's switch is stored once it is switched (by the row's id); until then it starts as the number
 * counts (`showClosedDefault` in data/flowTally.ts: on for "等人处理", off for the others).
 */
export const SHOW_CLOSED_KEYS: readonly ShowClosedKey[] = ['board', 'table', 'graph'];
export const DEFAULT_SHOW_CLOSED: ShowClosed = { board: false, table: false, graph: false };
/** at most this many switches are kept (layouts, numbers, and numbers since removed in Settings) */
export const SHOW_CLOSED_MAX = 64;

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function validShowClosed(v: unknown): v is ShowClosed {
  if (!isPlainObject(v)) return false;
  const entries = Object.entries(v);
  return entries.length <= SHOW_CLOSED_MAX && entries.every(([k, b]) => k !== '' && typeof b === 'boolean') && SHOW_CLOSED_KEYS.every((k) => k in v);
}

/** Each switch that was saved as true / false (the first SHOW_CLOSED_MAX); anything else is off / dropped. */
function normalizeShowClosed(v: unknown): ShowClosed {
  const out: ShowClosed = { ...DEFAULT_SHOW_CLOSED };
  if (!isPlainObject(v)) return out;
  for (const [k, b] of Object.entries(v)) {
    if (k === '' || typeof b !== 'boolean') continue;
    if (!(k in out) && Object.keys(out).length >= SHOW_CLOSED_MAX) continue;
    out[k] = b;
  }
  return out;
}

/**
 * GitHub#464: a search saved by a build from before the switch (its settings carry no `showClosed`).
 * A search made of nothing but the words that only hid finished items (GitHub#298's default
 * `-Status:done -label:Done`, a web view's `-label:Done -status:Done`, …) is emptied — the switch does
 * that now; a flow number's old click query (`is:open label:"…"` / `is:open no:label`) becomes the new
 * one, so the number stays lit. Any other search is kept as it was.
 */
export function migrateQuery(query: string): string {
  if (onlyDoneHiders(query)) return '';
  const m = query.trim().match(/^is:open (label:"[^"]+"|no:label)$/);
  return m ? m[1] : query;
}

export const DEFAULT_VIEW: ViewSettings = {
  mode: 'flow',
  swimlanes: false,
  selected: null,
  layout: 'board',
  query: DEFAULT_QUERY,
  table: DEFAULT_TABLE,
  imported: null,
  prsUnderIssues: true,
  detailWidth: 560,
  panelWidth: null,
  detailFields: true,
  codeWrap: false,
  showClosed: DEFAULT_SHOW_CLOSED,
  showParked: true,
};

/** The floating detail panel: narrowest it can be dragged to, and the widest any saved value may be. */
export const DETAIL_MIN_WIDTH = 360;
export const DETAIL_MAX_WIDTH = 4000;

function validWidth(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= DETAIL_MIN_WIDTH && v <= DETAIL_MAX_WIDTH;
}

/** The width builds before GitHub#582 saved whether or not anybody dragged: read as "follow the window". */
export const LEGACY_DEFAULT_WIDTH = 560;

/**
 * GitHub#582: the floating panel's width from what was saved. A saved `panelWidth` is the only answer once there is one (a
 * dragged 560 stays 560); without it (saved by an older build) the old `detailWidth` is read once: its default 560 cannot be
 * told from a dragged 560 and follows the window, any other valid width is kept as dragged.
 */
export function panelWidthOf(r: Record<string, unknown>): number | null {
  if ('panelWidth' in r) return validWidth(r.panelWidth) ? r.panelWidth : null;
  return validWidth(r.detailWidth) && r.detailWidth !== LEGACY_DEFAULT_WIDTH ? r.detailWidth : null;
}

/** A change from the UI: any top-level setting, and any part of the table settings. */
export type ViewPatch = Partial<Omit<ViewSettings, 'table' | 'showClosed'>> & { table?: Partial<TableSettings>; showClosed?: Partial<ShowClosed> };

function validTable(t: unknown): t is TableSettings {
  const x = t as TableSettings;
  return (
    typeof x === 'object' &&
    x !== null &&
    GROUP_BYS.includes(x.groupBy) &&
    typeof x.sort === 'object' &&
    x.sort !== null &&
    SORT_FIELDS.includes(x.sort.field) &&
    (x.sort.dir === 'asc' || x.sort.dir === 'desc') &&
    Array.isArray(x.columns) &&
    x.columns.length > 0 &&
    x.columns.every((c) => TABLE_COLUMNS.includes(c)) &&
    new Set(x.columns).size === x.columns.length &&
    typeof x.sliceByRepo === 'boolean' &&
    (x.slice === null || typeof x.slice === 'string') &&
    typeof x.hierarchy === 'boolean' &&
    validWidths(x.widths) &&
    validLists(x.lists)
  );
}

export function isValidView(v: unknown): v is ViewSettings {
  const x = v as ViewSettings;
  return (
    typeof x === 'object' &&
    x !== null &&
    MODES.includes(x.mode) &&
    typeof x.swimlanes === 'boolean' &&
    (x.selected === null || (Array.isArray(x.selected) && x.selected.every((k) => typeof k === 'string'))) &&
    LAYOUTS.includes(x.layout) &&
    typeof x.query === 'string' &&
    validTable(x.table) &&
    (x.imported === null || (typeof x.imported === 'object' && Array.isArray(x.imported.notes))) &&
    typeof x.prsUnderIssues === 'boolean' &&
    validWidth(x.detailWidth) &&
    (x.panelWidth === null || validWidth(x.panelWidth)) &&
    typeof x.detailFields === 'boolean' &&
    typeof x.codeWrap === 'boolean' &&
    validShowClosed(x.showClosed) &&
    typeof x.showParked === 'boolean'
  );
}

/** Whatever was saved (an older build saved only mode / swimlanes / selected): keep each valid part, default the rest. */
export function normalizeView(raw: unknown): ViewSettings {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, any>;
  const pick = <K extends keyof ViewSettings>(k: K, ok: (v: any) => boolean): ViewSettings[K] => (ok(r[k]) ? r[k] : DEFAULT_VIEW[k]);
  const t = (typeof r.table === 'object' && r.table !== null ? r.table : {}) as Record<string, any>;
  const tpick = <K extends keyof TableSettings>(k: K, ok: (v: any) => boolean): TableSettings[K] => (ok(t[k]) ? t[k] : DEFAULT_TABLE[k]);
  const table: TableSettings = {
    groupBy: tpick('groupBy', (v) => GROUP_BYS.includes(v)),
    sort: tpick('sort', (v) => v && SORT_FIELDS.includes(v.field) && (v.dir === 'asc' || v.dir === 'desc')),
    columns: tpick('columns', (v) => Array.isArray(v) && v.length > 0 && v.every((c: any) => TABLE_COLUMNS.includes(c)) && new Set(v).size === v.length),
    sliceByRepo: tpick('sliceByRepo', (v) => typeof v === 'boolean'),
    slice: tpick('slice', (v) => v === null || typeof v === 'string'),
    hierarchy: tpick('hierarchy', (v) => typeof v === 'boolean'),
    widths: tpick('widths', validWidths),
    lists: normalizeLists(t.lists),
  };
  // GitHub#464: settings saved before the switch existed have no `showClosed`: their search is migrated once
  const query = pick('query', (v) => typeof v === 'string');
  return {
    mode: pick('mode', (v) => MODES.includes(v)),
    swimlanes: pick('swimlanes', (v) => typeof v === 'boolean'),
    selected: pick('selected', (v) => v === null || (Array.isArray(v) && v.every((k: any) => typeof k === 'string'))),
    layout: pick('layout', (v) => LAYOUTS.includes(v)),
    query: 'showClosed' in r ? query : migrateQuery(query),
    table,
    imported: pick('imported', (v) => v === null || (typeof v === 'object' && Array.isArray(v.notes))),
    prsUnderIssues: pick('prsUnderIssues', (v) => typeof v === 'boolean'),
    detailWidth: pick('detailWidth', validWidth),
    panelWidth: panelWidthOf(r),
    detailFields: pick('detailFields', (v) => typeof v === 'boolean'),
    codeWrap: pick('codeWrap', (v) => typeof v === 'boolean'),
    showClosed: normalizeShowClosed(r.showClosed),
    // GitHub#741: a view saved before the switch (or holding anything but a boolean) shows parked items
    showParked: pick('showParked', (v) => typeof v === 'boolean'),
  };
}
