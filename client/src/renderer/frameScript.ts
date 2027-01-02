// The one script the discussion frame runs (GitHub#193). The frame holds
// GitHub's rendered HTML, which may never run anything: both the window's
// policy (src-tauri/tauri.conf.json) and the frame's own policy allow exactly
// this script, by the SHA-256 of its text. So it is a constant — what changes
// per rendering (which rendering this is, where to scroll back to) sits in the
// frame's <body data-…> attributes and is read from there.
//
// It only reports to the window: a ticked box (which entry, which box, ticked
// or not — GitHub#358: the box turns grey at once and every box of the frame
// stops taking clicks, until the window says how they stand: GitHub#949, a `{ cavil: 'boxes' }` message
// changes the boxes and the "edit" buttons in place, nothing is loaded again), a click on an entry's "edit" button (GitHub#205: which entry),
// which entries and which folds inside them are unfolded / where the frame is scrolled, so a new drawing can
// put them back (GitHub#949), a few keys (GitHub#322: a bare R, "go to the reply box"; GitHub#433: the ⌘⇧ keys of
// 关闭 issue / 交给 agent / 托管; GitHub#442: ⌘1 … ⌘9 (GitHub#813: ⌘1/2/3 the table's lists, ⌘4 … ⌘9 a tab), and ⌘R, refresh (in a tab: this item; a digit goes by its key position, `code`) — the list is FRAME_FORWARD, built from the shortcut table into this text, replaced by the keys in effect on this machine when the window sends them (GitHub#487);
// every other key stays in the frame, PR #171), and the "wrap long lines" switch of the code
// blocks (GitHub#381: on or off — the window remembers it). The "copy" button of a code block is handled here
// and reports nothing: the block's text goes to the clipboard inside the click. Which text: everything the
// block shows, except that the last line break is left out when GitHub itself says so — its rendering of a
// discussion carries, on the element around a block, the text its own copy button copies, and when that is the
// shown text less one final line break, that is what is copied. Nothing is guessed from the block's shape (PR
// #386 review rounds 1 and 2: two different sources render to the same HTML), and GitHub's text is never taken
// when it differs from the shown text in any other way. Images (GitHub#395): an image that did not load is
// replaced by a box with its alt text, a line saying why, "reload" and a link to it; a release attachment image
// (it carries \`data-rel\`, no \`src\` — the frame never fetches those) is asked of the window, entry by entry as
// they are unfolded, and the window hands back the image as a data: address or the line to show; "reload" asks
// again, or — for any other image — asks the window to read the discussion again (a pasted attachment's address
// expires). The messages the frame listens to come from its parent, for this rendering: that answer, how the boxes
// stand (above), the keys (below) and find (GitHub#502: open or not, the query, which match is current — it only highlights, unfolds
// and scrolls, and reports the count back; while find is open a plain Esc is handed to the window); only a
// data: address of one of four bitmap kinds is ever put into an image. An image that failed before this script
// ran is loaded once more so its failure is seen. Copying goes by select + copy, the way that
// works in a frame that is not same-origin; the clipboard API after it), and when neither way works the button
// says so and the block stays selected. It has no way to change anything on GitHub by
// itself: the window decides, and the frame cannot reach the window's objects
// (no allow-same-origin) nor the network (connect-src 'none').
//
// Change the text → change FRAME_SCRIPT_HASH and the hash in tauri.conf.json
// (test/unit/taskList.test.ts checks all three agree; the same for PREVIEW_SCRIPT, GitHub#590). Changing the default keys of FRAME_IDS in the shortcut
// table changes the text too; keys changed on this machine (GitHub#487) do not — the window sends them in a
// `{ cavil: 'keys' }` message, for this rendering, from its parent, and only a list of plain entries is taken.

import { FRAME_FIND_JS } from './frameFind';
import { FRAME_FORWARD } from './shortcuts';
import { t } from '../shared/i18n';

/**
 * The frame's own words, in the window's language: FRAME_SCRIPT is fixed (its hash is in two
 * policies), so it reads them from the root element's `data-words` (frameWords(), put there by
 * timelineDocument) instead of carrying them.
 */
export function frameWords(): Record<string, string> {
  return {
    rereading: t('正在重新读取…'),
    copied: t('已复制 ✓'),
    copyFailed: t('复制失败'),
    copy: t('复制'),
    image: t('图片'),
    reload: t('重新加载'),
    onWeb: t('在网页上看'),
    offlineReload: t('离线时不能重新加载'),
    fetching: t('正在用登录信息取图…'),
    notLoaded: t('图片没加载出来'),
    notGot: t('没取到'),
    editOff: t('离线或有修改在途时不能编辑'),
    diagram: t('流程图'),
    drawSyntax: t('这张流程图没画出来（写法有误），下面是原文'),
    drawTooBig: t('这张流程图太长，没有画，下面是原文'),
    drawFailed: t('这张流程图没画出来，下面是原文'),
    onGitHub: t('在 GitHub 打开'),
  };
}

/**
 * GitHub#590: a click on a web link (left button, with or without ⌘ / Ctrl, or the middle button) is
 * handed to the window, which opens it in the system browser — the frame never asks for a new window
 * itself, which on macOS never reached the shell (its navigation check refused every non-GitHub
 * address first). Only a link written as an absolute http / https address with a host is taken (a
 * relative one resolves against the app's own page). A link to a place on the page (a footnote's `#…`)
 * scrolls there instead of asking for a new window, which would have been the app's own page; any
 * other link (`mailto:` …) keeps its old behaviour. One text, in both frames: FRAME_SCRIPT carries
 * it and PREVIEW_SCRIPT is it; each defines its own `send`. The back end still decides what may open.
 */
const LINK_JS = `  function linkOf(e) {
    if (e.defaultPrevented) return null;
    if (e.type === 'click' ? e.button !== 0 : e.button !== 1) return null;
    return e.target && e.target.closest ? e.target.closest('a[href]') : null;
  }
  function onLink(e) {
    var a = linkOf(e);
    if (!a) return;
    var raw = a.getAttribute('href') || '';
    // a place on this page (a footnote's \`#…\`): go there — as a new window it would be the app's own page
    if (raw.charAt(0) === '#') {
      e.preventDefault();
      var id = raw.slice(1), to = null;
      try { id = decodeURIComponent(id); } catch (x) { /* keep it as written */ }
      if (id) to = document.getElementById(id) || document.getElementsByName(id)[0] || null;
      if (to && to.scrollIntoView) to.scrollIntoView();
      return;
    }
    // the address as written: anything relative resolves against the app's own page
    if (!/^\\s*https?:\\/\\/[^\\/?#\\s]/i.test(raw)) return;
    var u = String(a.href || '');
    if (!/^https?:\\/\\/[^\\/?#\\s]/i.test(u)) return;
    e.preventDefault();
    send({ cavil: 'link', url: u });
  }
  document.addEventListener('click', onLink);
  document.addEventListener('auxclick', onLink);`;

export const FRAME_SCRIPT = `(function () {
  var b = document.body, render = b.getAttribute('data-render');
  var words = {};
  try { words = JSON.parse(document.documentElement.getAttribute('data-words') || '{}') || {}; } catch (e) { words = {}; }
  function w(k) { return typeof words[k] === 'string' ? words[k] : k; }
  function view() {
    var open = [], d = document.querySelectorAll('details.entry[open]');
    for (var i = 0; i < d.length; i++) open.push(d[i].getAttribute('data-entry'));
    // GitHub#949: the folds inside each entry, and the entry at the top of the view (none at the very top)
    var folds = {}, at = null, y = window.scrollY || 0, all = document.querySelectorAll('details.entry');
    for (var j = 0; j < all.length; j++) {
      var id = all[j].getAttribute('data-entry'), f = foldsOf(all[j]), s = '';
      for (var k = 0; k < f.length; k++) s += f[k].open ? '1' : '0';
      if (s) folds[id] = s;
      if (!at && y > 0) {
        var r = all[j].getBoundingClientRect();
        if (r.bottom > 0) at = { entry: id, top: r.top };
      }
    }
    return { open: open, scroll: y, folds: folds, at: at };
  }
  function foldsOf(entry) { return entry.querySelectorAll('details'); }
  function entryOf(id) {
    var all = document.querySelectorAll('details.entry');
    for (var i = 0; i < all.length; i++) if (all[i].getAttribute('data-entry') === id) return all[i];
    return null;
  }
  function send(m) {
    m.render = render;
    m.view = view();
    parent.postMessage(m, '*');
  }
  // put back what the drawing before this one reported: the folds first, they decide how tall everything is
  var back = null;
  try { back = JSON.parse(b.getAttribute('data-back') || 'null'); } catch (e) { back = null; }
  for (var fid in (back && back.folds) || {}) {
    var fe = entryOf(fid), fs = fe ? foldsOf(fe) : [], bits = String(back.folds[fid]);
    if (fs.length === bits.length) for (var fi = 0; fi < fs.length; fi++) fs[fi].open = bits.charAt(fi) === '1';
  }
  var y = Number(b.getAttribute('data-scroll')) || 0, top = back && back.at ? entryOf(back.at.entry) : null;
  if (top) y = (window.scrollY || 0) + top.getBoundingClientRect().top - Number(back.at.top);
  // to the nearest pixel: WebKit drops a scroll's fraction, which left the text up to a pixel off
  if (y > 0) window.scrollTo(0, Math.round(y));
  // GitHub#949: how every box stands, and whether "edit" can be clicked: changed in place. An entry whose
  // boxes are not the ones the window counted is left alone
  function setBoxes(m) {
    if (!Array.isArray(m.entries)) return;
    for (var i = 0; i < m.entries.length; i++) {
      var s = m.entries[i], el = s ? entryOf(s.id) : null, list = el ? el.querySelectorAll('input[data-task]') : [];
      if (!el || !Array.isArray(s.boxes) || s.boxes.length !== list.length) continue;
      for (var j = 0; j < list.length; j++) {
        var x = list[j], to = s.boxes[j];
        x.checked = to.checked === true;
        x.disabled = to.disabled !== false;
        if (to.pending === true) x.setAttribute('data-pending', ''); else x.removeAttribute('data-pending');
        if (typeof to.label === 'string' && to.label) x.setAttribute('aria-label', to.label);
      }
    }
    var ed = document.querySelectorAll('button[data-edit]');
    for (var k = 0; k < ed.length; k++) {
      ed[k].disabled = m.canTick !== true;
      if (ed[k].disabled) ed[k].title = w('editOff'); else ed[k].removeAttribute('title');
    }
  }
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (!t || !t.hasAttribute || !t.hasAttribute('data-task')) return;
    var entry = t.closest('details.entry');
    if (!entry) return;
    t.setAttribute('data-pending', '');
    var all = document.querySelectorAll('input[data-task]');
    for (var i = 0; i < all.length; i++) all[i].disabled = true;
    send({ cavil: 'task', entry: entry.getAttribute('data-entry'), index: Number(t.getAttribute('data-task')), checked: t.checked });
  });
  // GitHub#653: words selected inside one text block of the discussion (an entry's text or one line comment's),
  // inside \`within\` when given; anything else (nothing selected, a selection across blocks) is null
  function picked(within) {
    var s = window.getSelection ? window.getSelection() : null;
    if (!s || s.isCollapsed || !s.rangeCount) return null;
    var r = s.getRangeAt(0);
    function md(n) { while (n && n.nodeType !== 1) n = n.parentNode; return n && n.closest ? n.closest('.md') : null; }
    var a = md(r.startContainer), z = md(r.endContainer);
    if (!a || a !== z || (within && !within.contains(a))) return null;
    var text = s.toString();
    return /\\S/.test(text) ? text : null;
  }
  // a press on the quote button may take the selection away before the click: the selection is read at the press
  var quotePress = null;
  document.addEventListener('mousedown', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('button[data-quote]') : null;
    quotePress = t ? { btn: t, text: picked(t.closest('details.entry')) } : null;
  }, true);
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('button[data-quote]') : null;
    if (t) {
      var en = t.closest('details.entry');
      var q = quotePress && quotePress.btn === t ? quotePress.text : picked(en);
      quotePress = null;
      if (en && !t.disabled) send({ cavil: 'quote', entry: en.getAttribute('data-entry'), text: q });
      return;
    }
    t = e.target && e.target.closest ? e.target.closest('button[data-edit]') : null;
    if (t) {
      var entry = t.closest('details.entry');
      if (entry) send({ cavil: 'edit', entry: entry.getAttribute('data-entry') });
      return;
    }
    t = e.target && e.target.closest ? e.target.closest('button[data-img-reload]') : null;
    if (t) {
      e.preventDefault();
      var img = imgs[t.getAttribute('data-img-reload')];
      if (!img || t.disabled) return;
      if (img.hasAttribute('data-rel')) ask(img);
      else {
        box(img, 'loading', w('rereading'));
        send({ cavil: 'reread' });
      }
      return;
    }
    t = e.target && e.target.closest ? e.target.closest('button[data-code-wrap],button[data-code-copy]') : null;
    var block = t ? t.closest('.cb') : null, pre = block ? block.querySelector('pre') : null;
    if (!pre) return;
    if (t.hasAttribute('data-code-wrap')) {
      var on = !b.hasAttribute('data-wrap');
      if (on) b.setAttribute('data-wrap', ''); else b.removeAttribute('data-wrap');
      var all = document.querySelectorAll('button[data-code-wrap]');
      for (var i = 0; i < all.length; i++) all[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      send({ cavil: 'wrap', on: on });
      return;
    }
    copy(pre, t, block);
  });
  var copying = null;
  document.addEventListener('copy', function (e) {
    if (copying === null || !e.clipboardData) return;
    e.clipboardData.setData('text/plain', copying);
    e.preventDefault();
  });
  function copied(btn, ok) {
    btn.setAttribute('data-state', ok ? 'ok' : 'fail');
    btn.textContent = ok ? w('copied') : w('copyFailed');
    clearTimeout(btn.cavilTimer);
    btn.cavilTimer = setTimeout(function () {
      btn.removeAttribute('data-state');
      btn.textContent = w('copy');
    }, 2000);
  }
  function copy(pre, btn, block) {
    var text = pre.textContent, own = block.parentElement ? block.parentElement.getAttribute('data-snippet-clipboard-copy-content') : null;
    if (own !== null && own + '\\n' === text) text = own;
    var s = window.getSelection(), g = document.createRange(), ok = false;
    g.selectNodeContents(pre);
    s.removeAllRanges();
    s.addRange(g);
    copying = text;
    try { ok = document.execCommand('copy'); } catch (x) { ok = false; }
    copying = null;
    if (ok) {
      s.removeAllRanges();
      return copied(btn, true);
    }
    var done = function (v) { return function () { if (v) s.removeAllRanges(); copied(btn, v); }; };
    try { navigator.clipboard.writeText(text).then(done(true), done(false)); } catch (x) { copied(btn, false); }
  }
  var imgs = {}, nimg = 0, offline = b.hasAttribute('data-offline');
  function add(p, tag, cls, text) {
    var x = document.createElement(tag);
    if (cls) x.className = cls;
    x.textContent = text;
    p.appendChild(x);
    return x;
  }
  function place(img) {
    var a = img.parentNode;
    return a && a.tagName === 'A' && a.children.length === 1 && !a.textContent.replace(/\\s/g, '') ? a : img;
  }
  function box(img, state, why, until) {
    var id = img.getAttribute('data-img'), x = img.cavilBox;
    if (!id) {
      id = String(++nimg);
      img.setAttribute('data-img', id);
      imgs[id] = img;
    }
    if (!x) {
      var at = place(img);
      x = document.createElement('span');
      x.className = 'imgbox';
      x.setAttribute('data-img-box', id);
      at.parentNode.insertBefore(x, at);
      at.setAttribute('data-img-hidden', '');
      img.cavilBox = x;
    }
    clearTimeout(x.cavilTimer);
    x.setAttribute('data-state', state);
    x.textContent = '';
    add(x, 'span', 'alt', img.getAttribute('alt') || w('image'));
    add(x, 'span', 'why', why);
    if (state === 'loading') return;
    var acts = add(x, 'span', 'acts', ''), btn = add(acts, 'button', '', w('reload'));
    btn.type = 'button';
    btn.setAttribute('data-img-reload', id);
    var src = img.getAttribute('data-rel') || img.getAttribute('src') || '';
    if (/^https?:/.test(src)) {
      var a = add(acts, 'a', '', w('onWeb'));
      a.href = src;
      a.target = '_blank';
    }
    if (offline) {
      btn.disabled = true;
      btn.title = w('offlineReload');
    } else if (state === 'limited') {
      var wait = Number(until) - Date.now();
      if (wait > 0) {
        btn.disabled = true;
        x.cavilTimer = setTimeout(function () { btn.disabled = false; }, Math.min(wait, 2147483647));
      }
    }
  }
  function show(img, data) {
    var x = img.cavilBox;
    if (x) {
      clearTimeout(x.cavilTimer);
      x.parentNode.removeChild(x);
      img.cavilBox = null;
    }
    place(img).removeAttribute('data-img-hidden');
    img.setAttribute('data-shown', '');
    img.src = data;
  }
  function ask(img) {
    box(img, 'loading', w('fetching'));
    send({ cavil: 'image', id: img.getAttribute('data-img'), src: img.getAttribute('data-rel') });
  }
  // GitHub#680: a mermaid diagram (the client's block, .mmd) is asked of the window once its entry is
  // unfolded; the answer is the picture as a data: SVG address, or why it was not drawn
  var mmds = {}, nmmd = 0;
  function askDiagram(el) {
    var id = String(++nmmd), pre = el.querySelector('pre');
    el.setAttribute('data-mmd-id', id);
    mmds[id] = el;
    send({ cavil: 'diagram', id: id, src: pre ? pre.textContent : '' });
  }
  function drawn(m) {
    var el = mmds[m.id], box = el && el.querySelector('.mmdbox');
    if (!box) return;
    if (m.ok === true && typeof m.data === 'string' && /^data:image\\/svg\\+xml;base64,[A-Za-z0-9+\\/=]+$/.test(m.data)) {
      var img = document.createElement('img');
      img.className = 'mmdimg';
      img.alt = w('diagram');
      img.src = m.data;
      box.parentNode.replaceChild(img, box);
      return;
    }
    box.setAttribute('data-state', 'failed');
    box.textContent = w(m.why === 'syntax' ? 'drawSyntax' : m.why === 'tooBig' ? 'drawTooBig' : 'drawFailed');
    var web = el.getAttribute('data-web');
    if (web && /^https?:\\/\\//i.test(web)) {
      box.appendChild(document.createTextNode(' · '));
      var a = add(box, 'a', 'mmdweb', w('onGitHub'));
      a.href = web;
      a.target = '_blank';
    }
    var src = el.querySelector('details.mmdsrc');
    if (src) src.open = true;
  }
  function want() {
    var l = document.querySelectorAll('details.entry[open] img[data-rel]:not([data-img])');
    for (var i = 0; i < l.length; i++) ask(l[i]);
    var d = document.querySelectorAll('details.entry[open] .mmd:not([data-mmd-id])');
    for (var j = 0; j < d.length; j++) askDiagram(d[j]);
  }
  document.addEventListener('error', function (e) {
    var t = e.target;
    if (!t || t.tagName !== 'IMG' || !t.closest('.md')) return;
    if (t.hasAttribute('data-rel') ? t.hasAttribute('data-shown') : !!t.getAttribute('src')) box(t, 'failed', w('notLoaded'));
  }, true);
  var fwd = ${JSON.stringify(FRAME_FORWARD)};
  // GitHub#502: find on the page. The window says whether find is open, the query and which of this frame's
  // matches is the current one; the frame finds (the same rule as the window, frameFind.ts), highlights,
  // unfolds and scrolls to the current one, and answers how many it found
  ${FRAME_FIND_JS}
  var findOn = false, ownSel = null;
  // without highlight support the current match is the selection; find takes away only the selection it made
  // itself (still exactly that one), when find closes or the current match is no longer in this frame
  function dropOwn() {
    var mine = ownSel, sel = window.getSelection();
    ownSel = null;
    if (!mine || !sel || sel.rangeCount !== 1) return;
    var r = sel.getRangeAt(0);
    if (r.startContainer === mine[0] && r.startOffset === mine[1] && r.endContainer === mine[2] && r.endOffset === mine[3]) sel.removeAllRanges();
  }
  function findSet(m) {
    findOn = m.open === true;
    var hl = window.CSS && CSS.highlights && typeof Highlight === 'function' ? CSS.highlights : null;
    if (hl) { hl.delete('cavil-find'); hl.delete('cavil-find-cur'); }
    if (!findOn) { dropOwn(); return; }
    var q = typeof m.q === 'string' && m.q.length <= 1000 ? m.q : '';
    var list = cavilFind(document.body, q), all = hl ? new Highlight() : null, cur = null;
    for (var i = 0; i < list.length; i++) {
      var r = document.createRange();
      r.setStart(list[i][0], list[i][1]);
      r.setEnd(list[i][2], list[i][3]);
      if (i === m.cur) cur = r;
      else if (all) all.add(r);
    }
    if (hl) hl.set('cavil-find', all);
    if (cur) {
      if (hl) { var one = new Highlight(); one.add(cur); hl.set('cavil-find-cur', one); }
      var el = cur.startContainer.parentElement;
      for (var d = el && el.closest('details:not([open])'); d; d = d.parentElement ? d.parentElement.closest('details:not([open])') : null) d.open = true;
      if (m.scroll === true) {
        if (!hl) {
          var sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(cur);
          ownSel = [cur.startContainer, cur.startOffset, cur.endContainer, cur.endOffset];
        }
        if (el) el.scrollIntoView({ block: 'center', inline: 'nearest' });
      }
    } else if (!hl) dropOwn();
    send({ cavil: 'found', q: q, n: list.length });
  }
  window.addEventListener('message', function (e) {
    var m = e.data;
    if (e.source !== parent || !m || m.render !== render) return;
    if (m.cavil === 'find') { findSet(m); return; }
    if (m.cavil === 'boxes') { setBoxes(m); return; }
    if (m.cavil === 'keys') {
      // the keys in effect on this machine (GitHub#487): only a list of plain entries replaces the defaults
      var list = m.fwd, ok = Array.isArray(list) && list.length <= 64;
      for (var n = 0; ok && n < list.length; n++) {
        var x = list[n];
        ok = !!x && typeof x.key === 'string' && x.key.length >= 1 && x.key.length <= 16 && typeof x.mod === 'boolean' && typeof x.shift === 'boolean' && typeof x.alt === 'boolean';
      }
      if (ok) fwd = list.map(function (x) { return { key: x.key.toLowerCase(), mod: x.mod, shift: x.shift, alt: x.alt }; });
      return;
    }
    if (m.cavil === 'diagram') { drawn(m); return; }
    if (m.cavil !== 'image') return;
    var img = imgs[m.id];
    if (!img || !img.hasAttribute('data-rel')) return;
    if (m.ok === true && typeof m.data === 'string' && /^data:image\\/(png|jpeg|gif|webp);base64,/.test(m.data)) show(img, m.data);
    else box(img, m.state === 'limited' ? 'limited' : 'failed', String(m.why || w('notGot')), m.until);
  });
  document.addEventListener('keydown', function (e) {
    if (e.isComposing || e.keyCode === 229 || typeof e.key !== 'string') return;
    // GitHub#502: while find is open a plain Esc closes it — handed to the window, which only closes find with it
    if (findOn && e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      send({ cavil: 'findEsc' });
      return;
    }
    // only a candidate is picked here (the same modifiers, and the key position — for a digit, or a letter with ⌥ — or
    // the character of a forwarded shortcut); the event goes on as it came, and the window decides it with its own rule
    var mod = e.metaKey || e.ctrlKey, sh = e.shiftKey, alt = e.altKey, k = e.key.toLowerCase();
    var code = typeof e.code === 'string' ? e.code : '';
    var dg = /^(Digit|Numpad)[0-9]$/.test(code) ? code.slice(-1) : '';
    var lt = /^Key[A-Z]$/.test(code) ? code.slice(-1).toLowerCase() : '';
    for (var i = 0; i < fwd.length; i++) {
      var f = fwd[i];
      if (f.mod !== mod || f.shift !== sh || f.alt !== alt) continue;
      // with Shift held a bracket reports its brace ("}" for "]"), as the window's own rule says
      var kk = sh && (k === '}' || k === '{') ? (k === '}' ? ']' : '[') : k;
      if (/^[0-9]$/.test(f.key) ? (code ? dg !== f.key : k !== f.key) : alt && lt && /^[a-z]$/.test(f.key) ? lt !== f.key : kk !== f.key) continue;
      e.preventDefault();
      // GitHub#492: ⌘ and ⌃ as they were held, so the window tells ⌃⌘1 from ⌘1 by its own rule; GitHub#487: ⌥ too
      // GitHub#653: the words selected in one text block go with the key — the window quotes them for its "reply" key
      var m = { cavil: 'key', key: e.key, mod: mod, shift: sh, alt: alt, code: code, meta: !!e.metaKey, ctrl: !!e.ctrlKey };
      var q = picked(null);
      if (q !== null) m.quote = q;
      send(m);
      return;
    }
  });
  document.addEventListener('toggle', function () { send({ cavil: 'view' }); want(); }, true);
  var timer = 0;
  window.addEventListener('scroll', function () {
    clearTimeout(timer);
    timer = setTimeout(function () { send({ cavil: 'view' }); }, 150);
  });
${LINK_JS}
  send({ cavil: 'ready' });
  want();
  var late = document.querySelectorAll('.md img[src]');
  for (var k = 0; k < late.length; k++) if (late[k].complete && !late[k].naturalWidth) late[k].src = late[k].getAttribute('src');
})();`;

/** CSP source for FRAME_SCRIPT: the same string sits in tauri.conf.json's script-src. */
export const FRAME_SCRIPT_HASH = "'sha256-05qyDaHvQjBULiAC2vFURuDG8Eo5O6wrib2A7RoTtbg='";

/**
 * The one script the reply preview runs (GitHub#590): web links go to the window, nothing else. Its
 * own frame policy allows this hash alone; the window's policy (tauri.conf.json) allows it next to
 * FRAME_SCRIPT_HASH. Change the text → change PREVIEW_SCRIPT_HASH and the hash in tauri.conf.json.
 */
export const PREVIEW_SCRIPT = `(function () {
  function send(m) { parent.postMessage(m, '*'); }
${LINK_JS}
})();`;

/** CSP source for PREVIEW_SCRIPT: the same string sits in tauri.conf.json's script-src. */
export const PREVIEW_SCRIPT_HASH = "'sha256-PMvx9aGZjlIh6r4I4zPdp5Xl1Ap5y/0dqUWYg13lqsk='";
