// GitHub#777: the window's two layouts, decided in this one place by the window's width alone — never
// by the system or the device (a narrowed desktop window, an iPhone and an iPad in split view all get the
// same narrow layout; a desktop window and a full-screen iPad the same wide one). The renderer's
// `useNarrow` (src/renderer/narrow.ts) asks `isNarrow` and marks the app root `data-layout`; the
// stylesheet's narrow rules hang off that mark, so there is no second breakpoint in CSS.
//
// The desktop window's minimum width (`MIN_W` in src-tauri/crates/core/src/window_state.rs) is below
// `NARROW_BELOW`, so a desktop window can be made narrow; test/unit/layout.test.ts checks the two.
//
// Whether input is a finger or a mouse is a third, separate question, answered by the CSS media
// queries `(pointer: coarse)` / `(hover: none)` where the stylesheet needs it (bigger hit areas,
// buttons shown without hovering) and by the same query for the few words that name a key (`fingerInput` in
// src/renderer/narrow.ts) — also never by the device.

/** CSS px: a window narrower than this shows the narrow (phone) layout */
export const NARROW_BELOW = 640;

export function isNarrow(width: number): boolean {
  return Number.isFinite(width) && width < NARROW_BELOW;
}

/** the narrow layout's bottom bar: where each entry goes */
export type NarrowPlace = 'inbox' | 'board' | 'table' | 'settings';
