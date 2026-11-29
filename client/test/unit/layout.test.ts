// GitHub#777: the window's wide / narrow rule (src/shared/layout.ts), the desktop window's minimum width that has
// to stay below it, and what the narrow layout's bottom bar shows and does (src/renderer/NarrowNav.tsx).

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NARROW_BELOW, isNarrow } from '../../src/shared/layout';
import { narrowPlace, narrowView } from '../../src/renderer/NarrowNav';
import { SLICE_DONE, SLICE_INBOX } from '../../src/data/inbox';
import type { ViewSettings } from '../../src/shared/types';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('the narrow layout', () => {
  it('is decided by the width alone: below the edge narrow, at and above it wide; nothing measurable is wide', () => {
    expect(NARROW_BELOW).toBe(640);
    for (const w of [320, 360, 390, 400, 639, 639.5]) expect(isNarrow(w), String(w)).toBe(true);
    // an iPad in full screen, in either way round, is at least 744 wide; a desktop window as before
    for (const w of [640, 744, 820, 1024, 1180, 1280]) expect(isNarrow(w), String(w)).toBe(false);
    for (const w of [Number.NaN, Number.POSITIVE_INFINITY]) expect(isNarrow(w)).toBe(false);
  });

  it('a desktop window can be made narrower than the edge: the back end\'s minimum width (window_state.rs MIN_W) is below it', () => {
    const src = readFileSync(join(root, 'src-tauri/crates/core/src/window_state.rs'), 'utf8');
    const m = /pub const MIN_W: f64 = ([\d.]+);/.exec(src);
    expect(m, 'MIN_W in window_state.rs').not.toBeNull();
    const min = Number(m![1]);
    expect(min).toBe(360);
    expect(isNarrow(min)).toBe(true);
  });

  const view = (layout: ViewSettings['layout'], slice: string | null) => ({ layout, table: { slice } }) as Pick<ViewSettings, 'layout' | 'table'>;

  it('the bottom bar lights the settings page, else 收件箱 / 表格 / 看板 by the view (the dependency graph counts as 看板)', () => {
    expect(narrowPlace(view('board', null), true)).toBe('settings');
    expect(narrowPlace(view('table', SLICE_INBOX), false)).toBe('inbox');
    expect(narrowPlace(view('table', SLICE_DONE), false)).toBe('table');
    expect(narrowPlace(view('table', 'gigleai/cavil-loop'), false)).toBe('table');
    expect(narrowPlace(view('table', null), false)).toBe('table');
    expect(narrowPlace(view('board', SLICE_INBOX), false)).toBe('board');
    expect(narrowPlace(view('graph', null), false)).toBe('board');
  });

  it('an entry changes the view the wide layout uses too: 收件箱 is the table\'s inbox slice; 表格 leaves it (any other slice stays); 设置 is no view', () => {
    expect(narrowView('inbox', view('board', null))).toEqual({ layout: 'table', table: { slice: SLICE_INBOX } });
    expect(narrowView('table', view('table', SLICE_INBOX))).toEqual({ layout: 'table', table: { slice: null } });
    expect(narrowView('table', view('board', 'gigleai/cavil-loop'))).toEqual({ layout: 'table', table: { slice: 'gigleai/cavil-loop' } });
    expect(narrowView('table', view('board', SLICE_DONE))).toEqual({ layout: 'table', table: { slice: SLICE_DONE } });
    expect(narrowView('board', view('table', SLICE_INBOX))).toEqual({ layout: 'board' });
    expect(narrowView('settings', view('table', null))).toBeNull();
    // round trip: what an entry sets is what lights it
    for (const to of ['inbox', 'table', 'board'] as const) {
      const p = narrowView(to, view('board', null))!;
      expect(narrowPlace({ layout: p.layout!, table: { slice: p.table?.slice ?? null } } as Pick<ViewSettings, 'layout' | 'table'>, false)).toBe(to);
    }
  });
});
