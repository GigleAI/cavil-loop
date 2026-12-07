// GitHub#834: which key presses are the window's zoom keys (Ctrl+= / Ctrl++ / Ctrl+- / Ctrl+0), where the window
// takes them itself (every desktop but macOS). One rule, `zoomKey` in src/renderer/shortcuts.ts, decides for the
// window's own listener and for a key the discussion frame forwards (`frameKey`, through `frameEvent`); what the
// frame forwards is built from the same list (ZOOM_FRAME_KEYS). Whether the step then reaches the back end is
// test/unit/capabilities-controller.test.ts; the real window, test/e2e/zoom-keys.spec.ts and test/tauri/zoom.spec.ts.

import { describe, expect, it } from 'vitest';
import { ZOOM_FRAME_KEYS, ZOOM_KEYS, keyProblem, zoomKey, zoomKeysText, type KeyLike } from '../../src/renderer/shortcuts';
import { frameEvent } from '../../src/renderer/keyboard';

const press = (key: string, code: string, held: Partial<KeyLike> = {}): KeyLike => ({ key, code, metaKey: false, ctrlKey: true, altKey: false, shiftKey: false, ...held });

describe('the zoom keys (GitHub#834)', () => {
  it('Ctrl with =, + (Shift+= on a US keyboard, its own key on others, the keypad\'s), - (and the keypad\'s), 0 (by its position, the keypad\'s too)', () => {
    expect(zoomKey(press('=', 'Equal'))).toBe('in');
    expect(zoomKey(press('+', 'Equal', { shiftKey: true }))).toBe('in');
    expect(zoomKey(press('+', 'BracketRight'))).toBe('in');
    expect(zoomKey(press('+', 'NumpadAdd'))).toBe('in');
    expect(zoomKey(press('-', 'Minus'))).toBe('out');
    expect(zoomKey(press('-', 'NumpadSubtract'))).toBe('out');
    expect(zoomKey(press('0', 'Digit0'))).toBe('reset');
    expect(zoomKey(press('0', 'Numpad0'))).toBe('reset');
    // the 0 key's position decides, not the character a layout types there (French: à)
    expect(zoomKey(press('à', 'Digit0'))).toBe('reset');
    // ⌘ counts as Ctrl, as for every shortcut (a Mac keyboard on Windows / Linux)
    expect(zoomKey(press('=', 'Equal', { ctrlKey: false, metaKey: true }))).toBe('in');
  });

  it('not without Ctrl, not with Alt, not Shift with - or 0, not another key, never while an input method is composing', () => {
    expect(zoomKey(press('=', 'Equal', { ctrlKey: false }))).toBeNull();
    expect(zoomKey(press('-', 'Minus', { ctrlKey: false }))).toBeNull();
    expect(zoomKey(press('=', 'Equal', { altKey: true }))).toBeNull();
    expect(zoomKey(press('_', 'Minus', { shiftKey: true }))).toBeNull();
    expect(zoomKey(press(')', 'Digit0', { shiftKey: true }))).toBeNull();
    expect(zoomKey(press('9', 'Digit9'))).toBeNull();
    expect(zoomKey(press('w', 'KeyW'))).toBeNull();
    expect(zoomKey(press('=', 'Equal', { isComposing: true }))).toBeNull();
    expect(zoomKey(press('=', 'Equal', { keyCode: 229 }))).toBeNull();
  });

  it('a key forwarded by the discussion frame is judged by the same rule, from what the frame reports', () => {
    expect(zoomKey(frameEvent('=', true, false, 'Equal', false, true))).toBe('in');
    expect(zoomKey(frameEvent('+', true, true, 'Equal', false, true))).toBe('in');
    expect(zoomKey(frameEvent('-', true, false, 'NumpadSubtract', false, true))).toBe('out');
    expect(zoomKey(frameEvent('0', true, false, 'Numpad0', false, true))).toBe('reset');
    expect(zoomKey(frameEvent('-', false, false, 'Minus', false, false))).toBeNull();
  });

  it('what the frame forwards is the same list, each entry one the rule takes', () => {
    expect(ZOOM_FRAME_KEYS).toEqual(ZOOM_KEYS.map((z) => ({ key: z.key, mod: true, shift: z.shift, alt: false })));
    for (const f of ZOOM_FRAME_KEYS) {
      const code = f.key === '0' ? 'Digit0' : '';
      expect(zoomKey(frameEvent(f.key, f.mod, f.shift, code, false, true)), JSON.stringify(f)).not.toBeNull();
    }
  });

  it('shown as Ctrl+= / Ctrl+- / Ctrl+0, or ⌘= / ⌘- / ⌘0 on a Mac; no shortcut may be changed to one of them', () => {
    expect(zoomKeysText(false)).toBe('Ctrl+= / Ctrl+- / Ctrl+0');
    expect(zoomKeysText(true)).toBe('⌘= / ⌘- / ⌘0');
    for (const key of ['=', '-', '+', '0']) expect(keyProblem('search', { key, mod: true }, false)).toBe(`Ctrl+${key} 是缩放键，换一个`);
  });
});
