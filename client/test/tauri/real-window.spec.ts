// The real Tauri app (GitHub#151 review round 1): the debug build of src-tauri,
// its own system-WebKit window, Tauri's IPC, the shell's navigation and
// new-window handlers — driven over WebDriver (tauri-driver + WebKitWebDriver,
// Linux only), against the fake GitHub on loopback in test mode. Nothing here
// re-implements the shell: a link opens in "the browser" only if the app's own
// handler sends it to the back end, which records it (test mode) in a file.
//
//   npm run test:tauri          (CI: xvfb-run; needs tauri-driver and WebKitWebDriver)

import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveRecordingsAt, startFakeGitHub, type FakeGitHub } from '../fake-github/server';
import { KEY, WebDriver, until } from './webdriver';

// GitHub#572 / #590: the recordings as of today, as the UI tests' bridge serves them. The real app keeps a
// closed item only while it changed in the last 14 days, so as recorded (2026-11-05) the closed #138 every
// test here opens left the board on 11-19 and both tests stopped before their first detail.
serveRecordingsAt(Date.now());

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const APP = process.env.CAVIL_TAURI_APP ?? join(root, 'src-tauri', 'target', 'debug', 'cavil-loop-client');
const DRIVER = process.env.CAVIL_TAURI_DRIVER ?? 'tauri-driver';
const screens = join(root, 'test-results', 'screens');
mkdirSync(screens, { recursive: true });

let fake: FakeGitHub;
let driver: ChildProcess;
let wd: WebDriver;
let opened: string;
let dir: string;

const openedUrls = () => (existsSync(opened) ? readFileSync(opened, 'utf8').split('\n').filter(Boolean) : []);
/**
 * GitHub#590: one click, `click` (in the frame), and what the record of opened addresses gained by it,
 * from one snapshot taken before the click: the page handed the link to the window — the line only the
 * window's check + the back end's openLink write (`frame-link <url>` / `preview-link <url>`), then the
 * address — and nothing else: not a second opening, not one of the shell's two fallbacks
 * (`shell-new-window <url>` / `shell-navigation <url>`). The full increment is compared only after the
 * expected lines are there and a quiet spell has passed, so a late fallback would be in it too.
 */
const handedOnByPage = async (click: () => Promise<void>, url: string, via: 'frame' | 'preview', what: string) => {
  const before = openedUrls().length;
  await click();
  const added = () => openedUrls().slice(before);
  await until(() => added().includes(`${via}-link ${url}`) && added().includes(url), what);
  await new Promise((r) => setTimeout(r, 1500));
  expect(added()).toEqual([`${via}-link ${url}`, url]);
};
/**
 * GitHub#875: a click on `link` inside the iframe `frame`, made only after the point WebDriver will press
 * (the link's middle) is known to be the frame's own at the window's top: WebKitWebDriver does not refuse a
 * click on a covered element in a frame, the press just lands on whatever covers it, and the test then
 * waited 20 s for an opening that could not come. A cover found is said at once (its `data-testid`s, from
 * the innermost out); a point the check cannot place (outside the window) is left to the click and to the
 * check after it, which is what decides whether the link really went to the browser.
 */
const clickInFrame = async (frame: string, link: string) => {
  await wd.frame(frame);
  const p = await wd.exec<{ x: number; y: number } | null>(
    `const a = document.querySelector(arguments[0]);
     if (!a) return null;
     a.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
     const r = a.getBoundingClientRect();
     return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`,
    [link],
  );
  await wd.frame(null);
  if (p) {
    const cover = await wd.exec<string | null>(
      `const f = document.querySelector(arguments[0]);
       const fr = f.getBoundingClientRect();
       const hit = document.elementFromPoint(fr.left + f.clientLeft + arguments[1], fr.top + f.clientTop + arguments[2]);
       if (!hit || hit === f) return null;
       const ids = [];
       for (let e = hit; e && ids.length < 3; e = e.parentElement) {
         const id = e.getAttribute('data-testid');
         if (id) ids.push(id);
       }
       return ids.length ? ids.join(' < ') : hit.tagName.toLowerCase();`,
      [frame, p.x, p.y],
    );
    if (cover) throw new Error(`${link} in ${frame} is covered by ${cover}: the click would land there`);
  }
  await wd.frame(frame);
  await wd.click(link);
  await wd.frame(null);
};
const card = (n: number) => `[data-testid="card"][data-key="gigleai/cavil-loop#${n}"]`;
/** 「显示已关闭」 on, whatever a new install starts with: off until GitHub#887, on in the 「流程」 columns it
 * made the default — a plain click would turn it off there and hide the closed #138 (GitHub#884) */
async function showClosed(): Promise<void> {
  const on = () => wd.exec<boolean>('return document.querySelector(\'[data-testid="show-closed"]\').checked');
  if (!(await on())) await wd.click('[data-testid="show-closed"]');
  await until(on, '「显示已关闭」 is on');
}

test.beforeEach(async () => {
  test.skip(process.platform !== 'linux', 'WebDriver for Tauri windows exists on Linux / Windows only');
  if (!existsSync(APP)) throw new Error(`no app binary at ${APP}: cargo build -p cavil-loop-client first`);
  fake = await startFakeGitHub();
  dir = mkdtempSync(join(tmpdir(), 'cavil-tauri-'));
  opened = join(dir, 'opened.txt');
  // the app inherits the driver's environment: test mode, loopback GitHub, throw-away profile
  driver = spawn(DRIVER, [], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: {
      ...process.env,
      CAVIL_CLIENT_TEST_MODE: '1',
      CAVIL_CLIENT_TEST_API: fake.api,
      CAVIL_CLIENT_TEST_WEB: fake.web,
      CAVIL_CLIENT_TEST_CREDENTIAL_FILE: join(dir, 'cred'),
      CAVIL_CLIENT_TEST_OPENED_FILE: opened,
      CAVIL_CLIENT_USER_DATA: join(dir, 'profile'),
    },
  });
  wd = new WebDriver();
  await until(async () => (await fetch('http://127.0.0.1:4444/status')).ok, 'tauri-driver up');
  await wd.start(APP);
});

test.afterEach(async ({}, info) => {
  if (wd && info.status !== 'skipped') {
    try {
      writeFileSync(join(screens, `tauri-${info.title.slice(0, 40).replace(/\W+/g, '-')}.png`), await wd.screenshot());
    } catch {
      /* window already gone */
    }
    await wd.stop();
  }
  driver?.kill();
  await fake?.close();
});

test('real app: sign in, sync, change a label, detail links and navigation go to the browser through the shell', async () => {
  fake.state.w.comments.set('gigleai/cavil-loop#138', [
    { id: 'C-new', url: 'https://github.com/GigleAI/cavil-loop/issues/138#c2', createdAt: '2026-11-02T01:00:00Z', bodyHTML: '<p>newer comment <a href="https://github.com/GigleAI/cavil-loop">link</a> <a href="https://example.com/docs?a=1">elsewhere</a></p>', author: { login: 'user-3' } },
  ]);

  // the window really is the app's: Tauri's IPC is there, the page is the app's own
  await wd.find('[data-testid="app-root"]');
  expect(await wd.exec<boolean>('return typeof window.__TAURI_INTERNALS__ === "object"')).toBe(true);
  const appUrl = await wd.url();
  expect(appUrl).toMatch(/^(tauri:\/\/localhost|http:\/\/tauri\.localhost)(\/|$)/);

  // sign in (device flow through the back end); "open the GitHub page" goes through IPC → back end → browser
  await wd.click('[data-testid="oauth-settings-toggle"]');
  await wd.type('[data-testid="client-id"]', fake.state.oauthClientId);
  await wd.click('[data-testid="save-client-id"]');
  await wd.click('[data-testid="start-login"]');
  await wd.find('[data-testid="user-code"]');
  await wd.click('[data-testid="open-browser"]');
  await until(() => openedUrls().includes(`${fake.web}/login/device`), 'verification page opened');
  fake.resolveGrant('approved');
  await wd.find('[data-testid="board"]');
  expect(readFileSync(join(dir, 'cred'), 'utf8')).toMatch(/^gho_/);

  // a source, a sync round signed by the back end
  await wd.click('[data-testid="open-settings"]');
  await wd.type('[data-testid="source-input"]', 'GigleAI/cavil-loop');
  await wd.click('[data-testid="source-add"]');
  await wd.click('[data-testid="back"]');
  // #138 is closed and carries Done: it shows only while 「显示已关闭」 is on
  await wd.find('[data-testid="card"]', 30_000);
  await wd.type('[data-testid="search"]', '138');
  await showClosed();
  await wd.find(card(138), 30_000);
  expect(fake.log.some((l) => l.path.startsWith('/api/') && l.auth?.startsWith('Bearer gho_'))).toBe(true);

  // a change: one label added on GitHub, the card re-read
  await wd.click(card(138));
  await wd.find('[data-testid="detail"][data-key="gigleai/cavil-loop#138"]');
  // GitHub#793: the discussion as drawn before the change (its script ran: it reported in)
  await wd.find('[data-testid="timeline-frame"][data-ready="yes"]', 30_000);
  const drawn = await wd.exec<string>('return document.querySelector(\'[data-testid="timeline-frame"]\').dataset.render');
  // "+ 加标签" opens the picker (GitHub#192); take the first label the item does not carry yet
  await wd.click('[data-testid="label-add"]:not([disabled])');
  await wd.find('[data-testid="label-picker"] [data-testid="picker-item"][data-checked="no"]');
  const label = await wd.exec<string>(
    `const li = document.querySelector('[data-testid="label-picker"] [data-testid="picker-item"][data-checked="no"]');
     li.click();
     return li.getAttribute('data-name');`,
  );
  expect(label).toBeTruthy();
  await until(() => fake.log.some((l) => l.method === 'POST' && l.path.endsWith('/issues/138/labels')), 'label POST reached GitHub');
  await until(async () => (await wd.text(card(138))).includes(label), 'card shows the new label');
  // GitHub#793: the card shows the label before the detail's re-read after it has answered; that read
  // gives a new detail whose discussion reads the same, and the frame stays as it is — it used to be
  // loaded again, and a link found in it a moment before was gone by the click ("stale element reference")
  const posted = fake.log.findIndex((l) => l.method === 'POST' && l.path.endsWith('/issues/138/labels'));
  await until(() => fake.log.slice(posted).some((l) => l.operation === 'CavilItemDetail' && l.variables?.number === 138 && l.status >= 200), 'the detail read again after the change');
  await wd.find('[data-testid="detail-refresh"][data-loading="no"]');
  expect(await wd.exec<string>('return document.querySelector(\'[data-testid="timeline-frame"]\').dataset.render')).toBe(drawn);
  // GitHub#875: the picker stays open after a pick (GitHub#192) and, in the detail's head since GitHub#874,
  // lies over the discussion's first comment; put it away as a person does (Esc), the detail staying open
  await wd.chord(KEY.escape);
  await until(async () => (await wd.count('[data-testid="label-picker"]')) === 0, 'the label picker put away by Esc');
  expect(await wd.count('[data-testid="detail"][data-key="gigleai/cavil-loop#138"]')).toBe(1);

  // GitHub's HTML in the sandboxed frame: a link there is handed to the window by the frame's own script
  // (GitHub#590 — not through the webview's new-window request), the window itself stays where it is
  await handedOnByPage(
    () => clickInFrame('[data-testid="timeline-frame"]', 'a[href="https://github.com/GigleAI/cavil-loop"]'),
    'https://github.com/GigleAI/cavil-loop',
    'frame',
    'frame link opened in the browser',
  );
  expect(await wd.url()).toBe(appUrl);
  // GitHub#539: a link to another site in the discussion goes to the browser the same way
  await handedOnByPage(
    () => clickInFrame('[data-testid="timeline-frame"]', 'a[href="https://example.com/docs?a=1"]'),
    'https://example.com/docs?a=1',
    'frame',
    'frame link to another site opened in the browser',
  );
  expect(await wd.url()).toBe(appUrl);
  // GitHub#590: a link in the reply preview, the same way
  await wd.type('[data-testid="reply-input"]', 'see the preview');
  fake.state.w.markdownHtml = '<p>see <a href="https://example.com/preview">the preview</a></p>';
  await wd.click('[data-testid="reply-preview-toggle"]');
  await wd.find('[data-testid="reply-preview"]');
  await handedOnByPage(
    () => clickInFrame('[data-testid="reply-preview"]', 'a[href="https://example.com/preview"]'),
    'https://example.com/preview',
    'preview',
    'preview link opened in the browser',
  );
  expect(await wd.url()).toBe(appUrl);

  // the window is asked to navigate away: the shell refuses, a GitHub address goes to the browser — and
  // says so (`shell-navigation`), which is what makes "no shell line" above mean something
  const navBefore = openedUrls().length;
  await wd.exec(`window.location.href = 'https://github.com/GigleAI/cavil-loop/issues/1'`);
  await until(() => openedUrls().slice(navBefore).includes('https://github.com/GigleAI/cavil-loop/issues/1'), 'navigation handed to the browser');
  await new Promise((r) => setTimeout(r, 1500));
  expect(openedUrls().slice(navBefore)).toEqual(['shell-navigation https://github.com/GigleAI/cavil-loop/issues/1', 'https://github.com/GigleAI/cavil-loop/issues/1']);
  await new Promise((r) => setTimeout(r, 500));
  expect(await wd.url()).toBe(appUrl);
  await wd.find('[data-testid="board"]');

  // "open on the web" goes through IPC → back end → browser; the window asked to navigate to another
  // site: nothing is handed on (only a link the person clicks opens another site, GitHub#539)
  await wd.click('[data-testid="detail-open-web"]');
  await until(() => openedUrls().some((u) => u.startsWith('https://github.com/GigleAI/cavil-loop/issues/138')), 'detail opened on the web');
  await wd.exec(`window.location.href = 'https://example.com/'`);
  await new Promise((r) => setTimeout(r, 500));
  expect(openedUrls()).not.toContain('https://example.com/');
  expect(await wd.url()).toBe(appUrl);
});

// GitHub#193: ticking a choice runs a script inside the discussion frame. That only works
// if both policies — the window's as Tauri really sends it, and the frame's own — let the
// frame's script run; and it is only safe if nothing GitHub's HTML carries runs, and the
// frame still cannot reach the app's IPC or the network. All of it in the real app.
test('real app (GitHub#193): a ticked box reaches GitHub as one changed character; injected HTML never runs; the frame has no IPC and no network', async () => {
  const QUESTION = '**Q1: 选哪个？**（默认 A）\n\n- [ ] **A.** 一\n- [ ] **B.** 二\n';
  fake.state.w.comments.set('gigleai/cavil-loop#138', [
    {
      id: 'C_INJ',
      url: 'https://github.com/GigleAI/cavil-loop/issues/138#c1',
      createdAt: '2026-11-01T01:00:00Z',
      bodyHTML:
        '<p>INJECTED</p><script>parent.postMessage({cavil:"pwned-script"},"*")</script>' +
        '<img alt="i" src="data:image/png;base64,xx" onerror="parent.postMessage({cavil:\'pwned-onerror\'},\'*\')">',
      author: { login: 'user-2' },
    },
    { id: 'C_Q', url: 'https://github.com/GigleAI/cavil-loop/issues/138#c2', createdAt: '2026-11-02T01:00:00Z', bodyHTML: '', author: { login: 'user-3' }, body: QUESTION },
  ]);
  await wd.find('[data-testid="app-root"]');
  // every message the window receives, by kind
  await wd.exec(`window.__msgs = []; window.addEventListener('message', (e) => window.__msgs.push(e.data && e.data.cavil)); return true;`);
  await wd.click('[data-testid="oauth-settings-toggle"]');
  await wd.type('[data-testid="client-id"]', fake.state.oauthClientId);
  await wd.click('[data-testid="save-client-id"]');
  await wd.click('[data-testid="start-login"]');
  await wd.find('[data-testid="user-code"]');
  fake.resolveGrant('approved');
  await wd.find('[data-testid="board"]');
  await wd.click('[data-testid="open-settings"]');
  await wd.type('[data-testid="source-input"]', 'GigleAI/cavil-loop');
  await wd.click('[data-testid="source-add"]');
  await wd.click('[data-testid="back"]');
  // #138 is closed and carries Done: it shows only while 「显示已关闭」 is on
  await wd.find('[data-testid="card"]', 30_000);
  await wd.type('[data-testid="search"]', '138');
  await showClosed();
  await wd.find(card(138), 30_000);
  await wd.click(card(138));
  // the frame's own script ran under the shipped policies (it reports "ready")
  await wd.find('[data-testid="timeline-frame"]', 30_000);
  try {
    await wd.find('[data-testid="timeline-frame"][data-ready="yes"]', 30_000);
  } catch (e) {
    console.log('DIAG', await wd.exec<string>('const f=document.querySelector("[data-testid=timeline-frame]");return [f.getAttribute("sandbox"), f.dataset.ready, f.dataset.render, JSON.stringify(window.__msgs)].join(" | ")'));
    throw e;
  }

  // inside the frame: no Tauri, no IPC, no network
  await wd.frame('[data-testid="timeline-frame"]');
  expect(await wd.exec<string>('return typeof window.__TAURI_INTERNALS__ + "/" + typeof window.__TAURI__')).toBe('undefined/undefined');
  const userReadsBefore = fake.log.filter((l) => l.path === '/api/user').length;
  const reach = await wd.exec<string>(
    `return Promise.all([
       fetch('ipc://localhost/backend', { method: 'POST', body: '{}' }).then(() => 'ipc reached', () => 'ipc blocked'),
       fetch('http://ipc.localhost/backend', { method: 'POST', body: '{}' }).then(() => 'ipc2 reached', () => 'ipc2 blocked'),
       fetch(${JSON.stringify(fake.api)} + '/user').then(() => 'net reached', () => 'net blocked'),
     ]).then((r) => r.join(','));`,
  );
  expect(reach).toBe('ipc blocked,ipc2 blocked,net blocked');
  expect(fake.log.filter((l) => l.path === '/api/user').length).toBe(userReadsBefore);
  // the opened question: tick A
  await wd.click('details.entry[data-entry="C_Q"] input[data-task="0"]');
  await wd.frame(null);
  await until(() => fake.writes().length > 0, 'the change reached GitHub', 30_000);
  expect(fake.writes().map((w) => [w.operation, w.variables])).toEqual([['CavilUpdateComment', { id: 'C_Q', body: QUESTION.replace('- [ ] **A.**', '- [x] **A.**') }]]);
  // nothing injected ran; the frame's fetch above never reached the fake
  const msgs = await wd.exec<string[]>('return window.__msgs');
  expect(msgs).toContain('ready');
  expect(msgs).toContain('task');
  expect(msgs.filter((m) => /^pwned/.test(String(m)))).toEqual([]);
});
