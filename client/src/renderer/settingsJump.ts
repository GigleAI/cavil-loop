// GigleAI/cavil-loop#784: a jump the settings page makes by itself — the contents, the shortcut list's
// 「在设置里改快捷键」, a card in 「高级设置」, the Windows note's 「去接远程 daemon」 — still ends on its card when the
// page above it changes length right after.
//
// Why: the page scrolls smoothly, and cards above the target fill in after it is drawn (the 本机 daemon card reads
// its status and grows when it arrives). The target then moves down while the page is still on its way, or after
// it got there, and the page stops where the target used to be — seen on WebKit, the engine of the macOS app.
//
// Rule: for JUMP_FOLLOW_MS after the jump, every animation frame compares where the target sits in the page and how
// long the page is; when either changed, the jump is made again. It stops at once when the person takes over the
// scrolling (wheel, touch, a press, a key — a jump never overrides a hand), when the target leaves the page (the
// settings page was left), or when another jump starts. Nothing else is changed: the page looks the same, only the
// jump lands where it was asked to.

/** how long after a jump a change of the page's length still re-aims it */
export const JUMP_FOLLOW_MS = 1000;

/** what the person does that ends the following: their own scrolling, or anything that means they took over */
const TAKEOVER = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

let stopCurrent: (() => void) | null = null;

/** the page's scrolling box around `el` (Settings: `.settings-main`), else the document's */
function scroller(el: Element): Element {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === 'auto' || o === 'scroll') return p;
  }
  return document.scrollingElement ?? document.documentElement;
}

/** Brings the element with this id to the top of its scrolling box, and keeps it there while the page settles (see the header) */
export function jumpTo(id: string): void {
  stopCurrent?.();
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ block: 'start' });
  const box = scroller(el);
  const shape = () => {
    const at = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    return `${Math.round(at)} ${box.scrollHeight}`;
  };
  let last = shape();
  const until = performance.now() + JUMP_FOLLOW_MS;
  let handle = 0;
  const stop = () => {
    cancelAnimationFrame(handle);
    for (const e of TAKEOVER) window.removeEventListener(e, stop, true);
    if (stopCurrent === stop) stopCurrent = null;
  };
  const tick = () => {
    if (!el.isConnected || performance.now() > until) return stop();
    const s = shape();
    if (s !== last) {
      last = s;
      el.scrollIntoView({ block: 'start' });
    }
    handle = requestAnimationFrame(tick);
  };
  for (const e of TAKEOVER) window.addEventListener(e, stop, { capture: true, passive: true });
  stopCurrent = stop;
  handle = requestAnimationFrame(tick);
}
