// The React side of the shortcuts (GitHub#192): who handles a shortcut, and which layer is on top.
// The decision itself is `resolve` in shortcuts.ts; the single keydown listener is `useKeyboard` (App).
import { useEffect, useLayoutEffect, useRef } from 'react';
import { findEscape, findEscapeFromFrame } from './findInPage';
import { api } from './api';
import { composing, frameAllowed, resolveKey, typingOf, zoomKey, type KeyLike, type KeySpec, type Layer, type Page, type ShortcutId, type Typing } from './shortcuts';

/**
 * A handler returns false when the key did nothing it should keep from the page (it is then left
 * to the browser); anything else means "handled". Handlers are the buttons' own actions behind the
 * buttons' own enabled conditions. `spec` is the key that matched (GitHub#442: one shortcut, ⌘4…⌘9).
 */
type Handler = (spec: KeySpec) => boolean | void;

/** per shortcut id, the handlers of the mounted components; the last mounted one acts */
const handlers = new Map<ShortcutId, Handler[]>();
/** the open layers, the last opened on top */
const layers: { kind: Exclude<Layer, 'none'> }[] = [];

/**
 * Register handlers while the component is mounted (the latest closure is always used).
 * GitHub#873: in a layout effect, i.e. in the same commit that puts the component into the page, before the
 * browser paints it. A passive effect (useEffect) runs only later, after the paint, so a picker that was already
 * on screen did not have its Esc yet: a key pressed in that gap went to whatever was registered before (seen in
 * WebKit, 5 of 30 runs of the 收件箱 label-cell test: Esc left the label picker open). Same for useLayer below.
 * The order is unchanged: within one commit layout effects run in the same child-first order as passive ones.
 */
export function useShortcuts(map: Partial<Record<ShortcutId, Handler>>): void {
  const ref = useRef(map);
  ref.current = map;
  const ids = Object.keys(map).sort().join(',');
  useLayoutEffect(() => {
    const mine = new Map<ShortcutId, Handler>();
    for (const id of ids.split(',').filter(Boolean) as ShortcutId[]) {
      const h: Handler = (spec) => ref.current[id]?.(spec);
      mine.set(id, h);
      const list = handlers.get(id) ?? [];
      list.push(h);
      handlers.set(id, list);
    }
    return () => {
      for (const [id, h] of mine) handlers.set(id, (handlers.get(id) ?? []).filter((x) => x !== h));
    };
  }, [ids]);
}

/** Put a layer on top while the component is mounted: it takes every key until it closes (registered before the paint, see useShortcuts). */
export function useLayer(kind: Exclude<Layer, 'none'>): void {
  useLayoutEffect(() => {
    const me = { kind };
    layers.push(me);
    return () => {
      const i = layers.indexOf(me);
      if (i >= 0) layers.splice(i, 1);
    };
  }, [kind]);
}

export function topLayer(): Layer {
  return layers.length ? layers[layers.length - 1].kind : 'none';
}

/** whether a shortcut may act at all: set by the window's listener (App), read by forwarded keys too */
let signedInNow = false;
/** the page showing (GitHub#369): set by App together with signedInNow */
let pageNow: Page = 'board';
/** GitHub#834: the window takes the zoom keys itself (the shell's `zoomKeys`; not said = no): set by App with the two above */
let zoomKeysNow = false;

/** GitHub#834: whether the window takes the zoom keys (the shortcut list says which keys zoom) */
export function zoomKeysOn(): boolean {
  return zoomKeysNow;
}

/**
 * GitHub#834: a zoom key, where the window takes them: the step goes to the back end, which keeps the level, and the
 * shell sets it on the window. Before any shortcut and whatever is on top or focused (see ZOOM_KEYS); true = taken.
 */
function zoomPress(e: KeyLike): boolean {
  if (!zoomKeysNow) return false;
  const step = zoomKey(e);
  if (!step) return false;
  void Promise.resolve(api().zoom(step)).catch(() => undefined);
  return true;
}

/**
 * One key press, decided by `resolve` and run by the mounted handler: the id that acted, or null.
 * Both the window's own keydown listener and a key forwarded by the discussion frame go through here.
 */
function press(e: KeyLike, typing: Typing, only?: (id: ShortcutId, spec: KeySpec) => boolean): ShortcutId | null {
  const hit = resolveKey(e, { signedIn: signedInNow, layer: topLayer(), typing, page: pageNow });
  if (!hit || (only && !only(hit.id, hit.spec))) return null;
  const list = handlers.get(hit.id);
  const h = list?.[list.length - 1];
  if (!h) return null;
  return h(hit.spec) !== false ? hit.id : null;
}

/**
 * A key the isolated discussion frame reported (GitHub#322 / #433): one single key with whether
 * ⌘/Ctrl and Shift were held. It is judged exactly like a key pressed outside any text field, and only
 * the shortcuts of FRAME_IDS (go to the reply box, 关闭 issue / 交给 agent / 托管) may act — every
 * other key stays inside the frame (PR #171: the maintainer chose to keep it isolated).
 */
export function frameKey(key: unknown, mod: unknown = false, shift: unknown = false, code: unknown = '', meta?: unknown, ctrl?: unknown, alt: unknown = false): boolean {
  // the key as the frame's browser reported it: a character, or a named key (Ctrl+Numpad1 reports "End" — code review round 3)
  if (typeof key !== 'string' || key.length < 1 || key.length > 32 || typeof mod !== 'boolean' || typeof shift !== 'boolean' || typeof alt !== 'boolean') return false;
  // GitHub#442: the frame reports the physical key as it got it ('' = none reported). It is judged by the very rule
  // a key pressed in the window is (`matches`): a digit goes by its key position, never by the character it typed
  if (typeof code !== 'string' || !/^[A-Za-z0-9]{0,32}$/.test(code)) return false;
  const ev = frameEvent(key, mod, shift, code, meta, ctrl, alt);
  // GitHub#834: a zoom key from the discussion zooms the whole window, as it does anywhere else
  if (zoomPress(ev)) return true;
  // GitHub#487: only what the frame may forward — the same rule that built its list (`frameAllowed`)
  return press(ev, 'none', frameAllowed) !== null;
}

/**
 * GitHub#653: the words selected in the discussion that came with a key the frame forwarded. Set right
 * before that key is judged and cleared right after (frameKey runs the shortcut at once); the "reply" key
 * takes them — whichever detail panel's handler runs — and quotes them instead of only going to the box.
 */
let frameQuote: string | null = null;
export function setFrameQuote(q: unknown): void {
  frameQuote = typeof q === 'string' && q.length <= 1_000_000 ? q : null;
}
export function takeFrameQuote(): string | null {
  const q = frameQuote;
  frameQuote = null;
  return q;
}

/** GitHub#502: a plain Esc the discussion frame handed over because find is open: it only ever closes find */
export function frameFindEscape(): void {
  if (signedInNow) findEscapeFromFrame(topLayer() !== 'none');
}

/**
 * A key the discussion frame reported, as the window's event it stands for. GitHub#492: the frame also reports ⌘ and ⌃
 * one by one (⌃⌘1 is not ⌘1 on macOS); they are taken only when both are booleans and agree with `mod` — otherwise the
 * key stands for ⌘ alone, as before. GitHub#487: ⌥ / Alt too.
 */
export function frameEvent(key: string, mod: boolean, shift: boolean, code: string, meta?: unknown, ctrl?: unknown, alt: boolean = false): KeyLike {
  const held = typeof meta === 'boolean' && typeof ctrl === 'boolean' && (meta || ctrl) === mod;
  return { key, code, metaKey: held ? (meta as boolean) : mod, ctrlKey: held ? (ctrl as boolean) : false, altKey: alt, shiftKey: shift };
}

/**
 * The one keydown listener of the window. `signedIn` decides whether any shortcut acts at all;
 * `page` which page's own keys act (GitHub#369: the settings page's Esc); `zoomKeys` whether the window takes the
 * zoom keys itself (GitHub#834) — those act whatever `signedIn` and `page` say.
 */
export function useKeyboard(signedIn: boolean, page: Page = 'board', zoomKeys = false): void {
  signedInNow = signedIn;
  pageNow = page;
  zoomKeysNow = zoomKeys;
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (zoomPress(e)) return void e.preventDefault();
      // GitHub#502: while the find bar is open, a plain Esc closes it first (before 回到首页 / 离开回复框 / 回到看板);
      // a dialog, picker or the shortcut list on top keeps its own Esc
      if (signedInNow && !composing(e) && findEscape(e, topLayer() !== 'none')) return void e.preventDefault();
      if (press(e, typingOf(document.activeElement))) e.preventDefault();
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);
}
