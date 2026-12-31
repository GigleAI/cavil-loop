// GigleAI/cavil-loop#397: detail tabs (GitHub#442: a plain click opens the floating panel, ⌘ / Ctrl + click a tab). The board is the fixed home tab; every opened issue / PR is
// a tab with a status icon that follows the sync rounds. The real window (built with --test-bridge),
// the real back end behind the loopback bridge, the local fake GitHub.

import { test, expect, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeGitHub } from '../fake-github/server';
import { findCopies, pullOf } from '../fake-github/writes';
import { launchApp, closeEngine, type AppEnv, type RunningApp } from './bridge';
import { unfoldSettings } from './unfold';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const screens = join(root, 'test-results', 'screens');
mkdirSync(screens, { recursive: true });
const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(screens, `${name}.png`) });
};

const PROJECT_URL = 'https://github.com/orgs/GigleAI/projects/11';
const REPO = 'GigleAI/cavil-loop';
const K = (n: number) => `gigleai/cavil-loop#${n}`;
/** three recorded open issues */
const A = 139;
const B = 142;
const C = 144;

let env: AppEnv;
test.beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cavil-e2e-'));
  env = { fake: await startFakeGitHub(), userData: join(dir, 'userData'), cred: join(dir, 'cred'), opened: join(dir, 'opened.txt'), requests: join(dir, 'requests.txt') };
  for (const n of [A, B, C]) change(n, { state: 'open', labels: [] });
});
test.afterEach(async () => {
  await env.fake.close();
});
test.afterAll(closeEngine);

/** change an item on GitHub (the fake: every copy it holds); its update time moves like GitHub's */
let tick = 0;
function change(n: number, p: { state?: 'open' | 'closed'; labels?: string[]; title?: string }) {
  const c = findCopies(env.fake.state, REPO, n)!;
  const when = new Date(Date.now() + ++tick * 1000).toISOString();
  for (const r of c.rest) {
    if (p.state) {
      r.state = p.state;
      r.state_reason = p.state === 'closed' ? 'completed' : null;
    }
    if (p.labels) r.labels = p.labels.map((name) => ({ name, color: 'ededed' }));
    if (p.title) r.title = p.title;
    r.updated_at = when;
  }
  for (const g of c.gql) {
    if (p.state) {
      g.state = p.state === 'open' ? 'OPEN' : 'CLOSED';
      g.stateReason = p.state === 'closed' ? 'COMPLETED' : null;
    }
    if (p.labels) g.labels = { nodes: p.labels.map((name) => ({ name, color: 'ededed' })) };
    if (p.title) g.title = p.title;
    g.updatedAt = when;
  }
}

async function signIn(page: Page, sources: string[] = [PROJECT_URL, REPO]) {
  await page.getByTestId('oauth-settings-toggle').click();
  await page.getByTestId('client-id').fill(env.fake.state.oauthClientId);
  await page.getByTestId('save-client-id').click();
  await page.getByTestId('start-login').click();
  await expect(page.getByTestId('user-code')).toBeVisible();
  env.fake.resolveGrant('approved');
  await expect(page.getByTestId('board')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('open-settings').click();
  await unfoldSettings(page);
  for (const s of sources) {
    await page.getByTestId('source-input').fill(s);
    await page.getByTestId('source-add').click();
  }
  await page.getByTestId('back').click();
  // one layout for every test: the table, every item of the repository a row
  await page.keyboard.press('Control+Shift+2');
  await expect(row(page, A)).toBeVisible({ timeout: 20_000 });
}

const row = (page: Page, n: number) => page.locator(`[data-testid="row"][data-key="${K(n)}"] [data-testid="title-cell"]`).first();
const tab = (page: Page, n: number) => page.locator(`[data-testid="tab"][data-key="${K(n)}"]`);
const tabs = (page: Page) => page.getByTestId('tab');
const home = (page: Page) => page.getByTestId('tab-home');
const detail = (page: Page) => page.getByTestId('detail');
const order = (page: Page) => page.$$eval('[data-testid="tab"]', (els) => els.map((e) => Number(e.getAttribute('data-key')!.split('#')[1])));
/** the detail reads of one item that reached the fake */
const detailReads = (n: number) => env.fake.log.filter((l) => l.operation === 'CavilItemDetail' && l.variables?.number === n).length;
const itemReads = (n: number) => env.fake.log.filter((l) => l.operation === 'CavilItemRefresh' && l.variables?.number === n).length;
/** the addresses the window asked the system to open */
const readOpened = () => (existsSync(env.opened) ? readFileSync(env.opened, 'utf8') : '');
/** one sync round, the way the shell's beat starts it */
const beat = (app: RunningApp) => app.desktop.push({ kind: 'tick' });
/**
 * PR #484 review round 4 / 6: a beat that arrives while a round is still running is swallowed by design (GitHub#324:
 * the next beat starts the next round, 60 s later in the app). Right after sign-in the first rounds can still be running
 * on a busy machine, so a test that sends one beat after a change first waits until no round runs — then that beat is
 * the one that starts a round, and the round reads the change.
 */
async function beatWhenIdle(app: RunningApp, page: Page, o: { repoRead?: boolean } = {}) {
  await expect(page.getByTestId('refresh')).toHaveAttribute('data-syncing', 'no', { timeout: 30_000 });
  const before = env.fake.log.length;
  beat(app);
  // and that beat really started a round: the repository's item list was asked for again (PR #484 review: show it, not
  // only the state it should lead to). `repoRead: false`: the repository waits after a failed read, so a round does not
  // ask for it — the caller shows the round by what that round does read (an item checked by itself)
  if (o.repoRead === false) return;
  await expect
    .poll(() => env.fake.log.slice(before).some((l) => /^\/api\/repos\/[^/]+\/[^/]+\/issues(\?|$)/.test(l.path)), { timeout: 15_000 })
    .toBe(true);
}

test('GitHub#442: a click opens the floating panel, ⌘ / Ctrl + click or the right-click menu a tab; the tab bar shows only once a tab is open; ⌘1 … ⌘9 pick a tab; tabs close by ×, the key and the shell', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);
  // GitHub#582: written for the panel's old default width (560); the default now follows the window (its own test)
  await page.evaluate(() => (window as any).cavil.setView({ panelWidth: 560 }));
  const bar = page.getByTestId('tabs');
  const menu = page.getByTestId('open-menu');

  // no tab open: no tab bar at all
  await expect(bar).toHaveCount(0);
  await expect(page.getByTestId('board')).toBeVisible();
  await shot(page, '442-01-no-tabs-no-bar');

  // a plain click: the floating panel over the board, still no tab bar
  await row(page, A).click();
  await expect(detail(page)).toHaveAttribute('data-key', K(A));
  await expect(detail(page)).toHaveAttribute('data-mode', 'float');
  await expect(page.getByTestId('board')).toBeVisible();
  await expect(bar).toHaveCount(0);
  const fbox = (await detail(page).boundingBox())!;
  expect(fbox.width).toBeLessThan(page.viewportSize()!.width - 100);
  await shot(page, '442-02-float');
  // another row switches the panel to that item
  await row(page, B).click();
  await expect(detail(page)).toHaveAttribute('data-key', K(B));
  await expect(detail(page)).toHaveAttribute('data-mode', 'float');
  // Esc puts it away
  await detail(page).click({ position: { x: 20, y: 5 } });
  await page.keyboard.press('Escape');
  await expect(detail(page)).toHaveCount(0);

  // ⌘ / Ctrl + click: the item's tab, in front — the bar appears, the detail fills the window
  await row(page, A).click({ modifiers: ['Control'] });
  await expect(bar).toBeVisible();
  await expect(tab(page, A)).toHaveAttribute('data-front', 'yes');
  await expect(detail(page)).toHaveAttribute('data-key', K(A));
  await expect(detail(page)).toHaveAttribute('data-mode', 'tab');
  await expect(page.getByTestId('board')).not.toBeVisible();
  await expect(home(page)).toHaveAttribute('data-front', 'no');
  await expect(home(page).getByTestId('tab-close')).toHaveCount(0);
  const box = (await detail(page).boundingBox())!;
  expect(box.width).toBeGreaterThan(page.viewportSize()!.width - 2);
  // GitHub#962: and so does what is in it — title, discussion, reply box — not a centred column
  for (const part of ['.detail-title-row', '.timeline iframe', '.reply']) {
    const b = (await detail(page).locator(part).first().boundingBox())!;
    expect([Math.round(b.x), Math.round(page.viewportSize()!.width - b.x - b.width)], part).toEqual([16, 16]);
  }
  await shot(page, '442-03-detail-tab');

  // back home: the tab stays; a plain click on an item that has a tab goes to that tab (no panel)
  await home(page).click();
  await expect(page.getByTestId('board')).toBeVisible();
  await expect(detail(page)).toHaveCount(0);
  await row(page, A).click();
  await expect(tabs(page)).toHaveCount(1);
  await expect(tab(page, A)).toHaveAttribute('data-front', 'yes');
  await expect(detail(page)).toHaveAttribute('data-mode', 'tab');

  // the middle button: a tab behind; the right-click menu: in the background too — home stays in front
  await home(page).click();
  await row(page, B).click({ button: 'middle' });
  await expect(tab(page, B)).toHaveAttribute('data-front', 'no');
  await row(page, C).click({ button: 'right' });
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute('data-key', K(C));
  await shot(page, '442-04-menu');
  await menu.getByTestId('open-menu-back').click();
  await expect(menu).toHaveCount(0);
  await expect(tab(page, C)).toHaveAttribute('data-front', 'no');
  await expect(home(page)).toHaveAttribute('data-front', 'yes');
  expect(await order(page)).toEqual([A, B, C]);
  // the menu's other entries: the panel, and GitHub
  await row(page, C).click({ button: 'right' });
  await menu.getByTestId('open-menu-web').click();
  await expect.poll(() => readOpened()).toContain(`https://github.com/${REPO}/issues/${C}`);
  await row(page, B).click({ button: 'right' });
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  // the running icon (GitHub#449): a bright stretch of edge goes round a square — really moving, one lap in 2 s;
  // the icon itself does not spin (GitHub#442: a spinner read as "still loading")
  change(A, { labels: ['doing/agent'] });
  await beatWhenIdle(app, page);
  await expect(tab(page, A)).toHaveAttribute('data-status', 'running', { timeout: 15_000 });
  const icon = tab(page, A).locator('.tab-icon.running');
  await expect(icon).toHaveAttribute('data-icon', 'frame-run');
  expect(await icon.evaluate((e) => getComputedStyle(e).animationName)).toBe('none');
  const seg = icon.locator('.seg');
  const segAt = () => seg.evaluate((e) => {
    const c = getComputedStyle(e);
    return { name: c.animationName, secs: c.animationDuration, offset: parseFloat(c.strokeDashoffset) || 0 };
  });
  const first = await segAt();
  expect(first).toMatchObject({ name: 'tab-running', secs: '2s' });
  await expect.poll(async () => (await segAt()).offset, { timeout: 3_000 }).not.toBe(first.offset);
  // the other icons do not move
  for (const other of [B, C])
    expect(await tab(page, other).locator('.tab-icon, .tab-icon *').evaluateAll((es) => es.map((e) => getComputedStyle(e).animationName).filter((n) => n !== 'none'))).toEqual([]);
  // "reduce motion": the stretch stands still at the top-left, the icon is whole
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(async () => (await segAt()).name).toBe('none');
  expect((await segAt()).offset).toBe(0);
  await expect(icon.locator('.track')).toHaveCount(1);
  await expect(icon.locator('.core')).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(async () => (await segAt()).name).toBe('tab-running');
  await shot(page, '442-05-home-with-tabs');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, '449-01-running-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // ⌘4 … ⌘9: ⌘N the tab at place N, 首页 being the first, ⌘9 the last one; past the last tab nothing moves.
  // GitHub#813: ⌘1 / ⌘2 / ⌘3 go to the table's 收件箱 / 最近完成 / 全部 — the home tab comes forward with it
  await page.keyboard.press('Control+4');
  await expect(tab(page, C)).toHaveAttribute('data-front', 'yes');
  await page.keyboard.press('Control+1');
  await expect(home(page)).toHaveAttribute('data-front', 'yes');
  await page.keyboard.press('Control+9');
  await expect(tab(page, C)).toHaveAttribute('data-front', 'yes');
  await page.keyboard.press('Control+2');
  await expect(home(page)).toHaveAttribute('data-front', 'yes');
  await tab(page, A).click();
  await page.keyboard.press('Control+6');
  await page.waitForTimeout(200);
  await expect(tab(page, A)).toHaveAttribute('data-front', 'yes');
  await page.keyboard.press('Control+3');
  await expect(home(page)).toHaveAttribute('data-front', 'yes');
  await expect(page.getByTestId('table')).toBeVisible();

  // a click on a tab brings it to the front; the keys go round, home included
  await tab(page, B).click();
  await expect(detail(page)).toHaveAttribute('data-key', K(B));
  await page.keyboard.press('Control+Shift+BracketRight');
  await expect(tab(page, C)).toHaveAttribute('data-front', 'yes');
  await page.keyboard.press('Control+Shift+BracketRight');
  await expect(home(page)).toHaveAttribute('data-front', 'yes');
  await page.keyboard.press('Control+Shift+BracketLeft');
  await expect(tab(page, C)).toHaveAttribute('data-front', 'yes');
  await page.keyboard.press('Control+Shift+BracketLeft');
  await expect(tab(page, B)).toHaveAttribute('data-front', 'yes');

  // a tab dragged onto another's place takes it
  const dt = await page.evaluateHandle(() => new DataTransfer());
  await tab(page, C).dispatchEvent('dragstart', { dataTransfer: dt });
  await tab(page, A).dispatchEvent('dragover', { dataTransfer: dt });
  await tab(page, A).dispatchEvent('drop', { dataTransfer: dt });
  await expect.poll(() => order(page)).toEqual([C, A, B]);

  // the key closes the tab in front; its neighbour comes forward
  await page.keyboard.press('Control+w');
  await expect(tab(page, B)).toHaveCount(0);
  await expect(tab(page, A)).toHaveAttribute('data-front', 'yes');
  // the × of a tab that is not in front closes that one; the one in front stays
  await tab(page, C).getByTestId('tab-close').click();
  await expect(tab(page, C)).toHaveCount(0);
  await expect(tab(page, A)).toHaveAttribute('data-front', 'yes');
  await expect(detail(page)).toHaveAttribute('data-key', K(A));

  // Esc in a tab: back home, the tab stays
  await detail(page).click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Escape');
  await expect(home(page)).toHaveAttribute('data-front', 'yes');
  await expect(tabs(page)).toHaveCount(1);
  // on the home tab with no panel the key closes nothing
  await page.keyboard.press('Control+w');
  await expect(tabs(page)).toHaveCount(1);
  // with the panel open over the board, the key puts the panel away (the tab stays)
  await row(page, B).click();
  await expect(detail(page)).toHaveAttribute('data-mode', 'float');
  await page.keyboard.press('Control+w');
  await expect(detail(page)).toHaveCount(0);
  await expect(tabs(page)).toHaveCount(1);
  expect(app.desktop.records.filter((r) => r.op === 'closeWindow')).toHaveLength(0);

  // the shell's close key (macOS: the menu's ⌘W): the tab in front — the last one gone, the bar goes;
  // then the panel; then, nothing in front, the window as before
  await tab(page, A).click();
  app.desktop.push({ kind: 'closeTab' });
  await expect(tabs(page)).toHaveCount(0);
  await expect(bar).toHaveCount(0);
  await expect(page.getByTestId('board')).toBeVisible();
  await row(page, B).click();
  await expect(detail(page)).toHaveAttribute('data-mode', 'float');
  app.desktop.push({ kind: 'closeTab' });
  await expect(detail(page)).toHaveCount(0);
  expect(app.desktop.records.filter((r) => r.op === 'closeWindow')).toHaveLength(0);
  app.desktop.push({ kind: 'closeTab' });
  await expect.poll(() => app.desktop.records.filter((r) => r.op === 'closeWindow').length).toBe(1);

  // a clicked notification opens that item the way a click does: the panel, no tab
  app.desktop.push({ kind: 'open', key: K(B), url: `https://github.com/${REPO}/issues/${B}` });
  await expect(detail(page)).toHaveAttribute('data-key', K(B));
  await expect(detail(page)).toHaveAttribute('data-mode', 'float');
  await expect(bar).toHaveCount(0);

  // the board's cards: a click, the panel; the middle button, a tab in the background
  await page.keyboard.press('Control+Shift+1');
  await expect(page.locator('[data-testid="column"]').first()).toBeVisible({ timeout: 15_000 });
  if ((await page.locator('[data-testid="card"]').count()) === 0) await page.getByTestId('ended-group').click();
  const card = page.locator('[data-testid="card"]').first();
  const cardKey = (await card.getAttribute('data-key'))!;
  await card.click({ position: { x: 6, y: 6 } });
  await expect(detail(page)).toHaveAttribute('data-key', cardKey);
  await expect(detail(page)).toHaveAttribute('data-mode', 'float');
  await card.click({ button: 'middle', position: { x: 6, y: 6 } });
  await expect(page.locator(`[data-testid="tab"][data-key="${cardKey}"]`)).toHaveCount(1);
  await expect(home(page)).toHaveAttribute('data-front', 'yes');
  // the panel showed that item: it moved into the tab
  await expect(detail(page)).toHaveCount(0);
  await app.close();
});

test('GitHub#442: the floating panel belongs to the home tab — a tab and back finds it with its text; ⌘ + click moves it into a tab with its text; a click outside puts it away, never with text typed', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);
  // GitHub#582: written for the panel's old default width (560); the default now follows the window (its own test)
  await page.evaluate(() => (window as any).cavil.setView({ panelWidth: 560 }));
  await row(page, B).click({ button: 'middle' });
  await expect(tabs(page)).toHaveCount(1);
  await row(page, A).click();
  await expect(detail(page)).toHaveAttribute('data-mode', 'float');
  await detail(page).getByTestId('reply-input').fill('浮窗里的半句话');

  // a click outside (on the board) leaves a panel holding text
  await page.mouse.click(30, page.viewportSize()!.height - 20);
  await expect(detail(page)).toHaveAttribute('data-key', K(A));
  // Esc neither: it says why
  await detail(page).click({ position: { x: 20, y: 5 } });
  await page.keyboard.press('Escape');
  await expect(detail(page).getByTestId('draft-esc-hint')).toBeVisible();
  await expect(detail(page)).toHaveAttribute('data-key', K(A));

  // to a tab and back: the panel is there again, with its text
  await tab(page, B).click();
  await expect(detail(page)).toHaveAttribute('data-key', K(B));
  await expect(detail(page)).toHaveAttribute('data-mode', 'tab');
  await home(page).click();
  await expect(detail(page)).toHaveAttribute('data-key', K(A));
  await expect(detail(page)).toHaveAttribute('data-mode', 'float');
  // GitHub#541: the panel put back with the home tab must also read as visible (WebKit kept the hidden tab's value)
  await expect(detail(page)).toBeVisible();
  await expect(detail(page).getByTestId('reply-input')).toHaveValue('浮窗里的半句话');

  // ⌘W asks before dropping the text; cancelled, the panel stays
  await detail(page).click({ position: { x: 20, y: 5 } });
  await page.keyboard.press('Control+w');
  await expect(page.getByTestId('tab-close-question')).toBeVisible();
  await page.getByTestId('confirm-dialog').getByRole('button', { name: '取消' }).click();
  await expect(detail(page)).toHaveAttribute('data-key', K(A));

  // ⌘ + click on the item the panel shows: the panel goes, the tab has the text
  await row(page, A).click({ modifiers: ['Control'] });
  await expect(tab(page, A)).toHaveAttribute('data-front', 'yes');
  await expect(detail(page)).toHaveAttribute('data-mode', 'tab');
  await expect(detail(page).getByTestId('reply-input')).toHaveValue('浮窗里的半句话');
  await home(page).click();
  await expect(detail(page)).toHaveCount(0);

  // with no text, a click outside the panel puts it away; a click on the tab bar does not
  await row(page, C).click();
  await expect(detail(page)).toHaveAttribute('data-key', K(C));
  await home(page).click();
  await expect(detail(page)).toHaveAttribute('data-key', K(C));
  await page.mouse.click(30, page.viewportSize()!.height - 20);
  await expect(detail(page)).toHaveCount(0);
  await app.close();
});

test('GitHub#457: the floating panel\'s 在标签页打开 makes the item a tab in front, with the panel\'s unsent text; the GitHub button still opens the page; a detail tab has no such button', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);
  // one tab behind already: the button adds the item's own tab, it does not take that one
  await row(page, B).click({ button: 'middle' });
  await expect(tabs(page)).toHaveCount(1);
  await row(page, A).click();
  await expect(detail(page)).toHaveAttribute('data-mode', 'float');
  const toTab = detail(page).getByTestId('detail-open-tab');
  await expect(toTab).toBeVisible();
  await expect(toTab).toHaveText('在标签页打开');
  // the two ways out sit next to each other and are told apart by their tooltips
  await expect(toTab).toHaveAttribute('title', /新标签页/);
  await expect(detail(page).getByTestId('detail-open-web')).toHaveAttribute('title', '在浏览器里打开 GitHub 网页');
  await detail(page).getByTestId('detail-open-web').click();
  await expect.poll(() => readOpened()).toContain(`https://github.com/${REPO}/issues/${A}`);
  await expect(detail(page)).toHaveAttribute('data-mode', 'float');

  await detail(page).getByTestId('reply-input').fill('浮窗里没发出的话');
  await toTab.click();
  await expect(tabs(page)).toHaveCount(2);
  await expect(tab(page, A)).toHaveAttribute('data-front', 'yes');
  await expect(tab(page, B)).toHaveAttribute('data-front', 'no');
  await expect(detail(page)).toHaveCount(1);
  await expect(detail(page)).toHaveAttribute('data-key', K(A));
  await expect(detail(page)).toHaveAttribute('data-mode', 'tab');
  await expect(detail(page).getByTestId('reply-input')).toHaveValue('浮窗里没发出的话');
  // in a tab: no 在标签页打开, the old link to the page stays as it was
  await expect(detail(page).getByTestId('detail-open-tab')).toHaveCount(0);
  await expect(detail(page).getByTestId('detail-open-web')).toHaveAttribute('title', '在网页打开');
  // the panel went into the tab: home shows no panel any more
  await home(page).click();
  await expect(detail(page)).toHaveCount(0);
  // the item has a tab now: a plain click goes to that tab, never a second one
  await row(page, A).click();
  await expect(tabs(page)).toHaveCount(2);
  await expect(tab(page, A)).toHaveAttribute('data-front', 'yes');
  await expect(detail(page).getByTestId('reply-input')).toHaveValue('浮窗里没发出的话');
  await app.close();
});

test('GitHub#442: ⌘R in a detail tab reads that item again — from the detail, the reply box and the discussion; a digit in the discussion goes by its key position, as in the window', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);
  // GitHub#813: a third tab after A, so ⌘4 (the tab at place 4 — 首页, B, A, C) has somewhere to go
  for (const n of [B, A, C]) await row(page, n).click({ button: 'middle' });
  expect(await order(page)).toEqual([B, A, C]);
  await tab(page, A).click();
  await expect(detail(page)).toHaveAttribute('data-key', K(A));
  const frameEl = page.getByTestId('timeline-frame');
  await expect(frameEl).toHaveAttribute('data-ready', 'yes', { timeout: 15_000 });
  const frame = page.frameLocator('[data-testid="timeline-frame"]');
  // nothing changed on GitHub: a sync round alone would not read the detail again (its update time did not move)
  const settle = async () => {
    await expect(detail(page).getByTestId('detail-refresh')).toHaveAttribute('data-loading', 'no');
    await page.waitForTimeout(300);
  };
  await settle();

  // the detail's own blank space
  let before = detailReads(A);
  await detail(page).click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+r');
  await expect.poll(() => detailReads(A)).toBeGreaterThan(before);
  await settle();
  // the reply box (a ⌘ key is never typing)
  before = detailReads(A);
  await detail(page).getByTestId('reply-input').click();
  await page.keyboard.press('Control+r');
  await expect.poll(() => detailReads(A)).toBeGreaterThan(before);
  await settle();
  // the isolated discussion: its script passes ⌘R on
  before = detailReads(A);
  await frame.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+r');
  await expect.poll(() => detailReads(A)).toBeGreaterThan(before);
  await settle();
  expect(await tabs(page).count()).toBe(3);

  // the home tab keeps "sync now": no detail is mounted, no detail is read
  await home(page).click();
  before = detailReads(A);
  await page.keyboard.press('Control+r');
  await page.waitForTimeout(800);
  expect(detailReads(A)).toBe(before);

  // ⌘1 … ⌘9: one event shape, sent once to the window and once inside the isolated discussion — the two must
  // agree on every shape (code review rounds 1 and 2: the discussion went by the character, then dropped a key
  // position that was not a digit and fell back to the character)
  // (code review round 3: also what a real key press reports — Ctrl+number pad 1 is "End" on the Numpad1 key — and
  // which tab ends up in front, not only "home or not")
  type Shape = { what: string; ev?: Record<string, unknown>; press?: string; front: string };
  const HOME_KEY = 'home';
  const shapes: Shape[] = [
    { what: 'US ⌘1', ev: { key: '1', code: 'Digit1', ctrlKey: true }, front: HOME_KEY },
    { what: 'French ⌘1 ("&", the Digit1 key)', ev: { key: '&', code: 'Digit1', ctrlKey: true }, front: HOME_KEY },
    { what: 'number pad ⌘1 with NumLock on ("1")', ev: { key: '1', code: 'Numpad1', ctrlKey: true }, front: HOME_KEY },
    { what: 'number pad ⌘1 with NumLock off ("End")', ev: { key: 'End', code: 'Numpad1', ctrlKey: true }, front: HOME_KEY },
    { what: 'a key that is no digit typing "1"', ev: { key: '1', code: 'KeyQ', ctrlKey: true }, front: K(A) },
    { what: '"1" with no key position reported', ev: { key: '1', code: '', ctrlKey: true }, front: HOME_KEY },
    { what: 'Digit4 typing "1" (the key position decides)', ev: { key: '1', code: 'Digit4', ctrlKey: true }, front: K(C) },
    { what: 'a named key on no digit position ("End", the End key)', ev: { key: 'End', code: 'End', ctrlKey: true }, front: K(A) },
    { what: '⌘⌥1 (Mac-only key, this is Linux)', ev: { key: '1', code: 'Digit1', ctrlKey: true, altKey: true }, front: K(A) },
    { what: '⌘⇧1 is the layout key, never a tab key from the discussion', ev: { key: '!', code: 'Digit1', ctrlKey: true, shiftKey: true }, front: 'layout' },
    { what: 'a bare 1', ev: { key: '1', code: 'Digit1' }, front: K(A) },
    { what: 'composing (an input method)', ev: { key: '1', code: 'Digit1', ctrlKey: true, isComposing: true }, front: K(A) },
    { what: 'real press: Ctrl+1', press: 'Control+1', front: HOME_KEY },
    { what: 'real press: Ctrl+number pad 1', press: 'Control+Numpad1', front: HOME_KEY },
    { what: 'real press: Ctrl+number pad 4', press: 'Control+Numpad4', front: K(C) },
    // GitHub#813: ⌘2 is 最近完成 — the home tab, from the discussion too
    { what: 'real press: Ctrl+2', press: 'Control+2', front: HOME_KEY },
    { what: 'real press: Ctrl+9 (the last tab)', press: 'Control+9', front: K(C) },
  ];
  const frontNow = async () => ((await home(page).getAttribute('data-front')) === 'yes' ? HOME_KEY : (await page.locator('[data-testid="tab"][data-front="yes"]').getAttribute('data-key'))!);
  const outcome = async (where: 'window' | 'discussion', s: Shape) => {
    await tab(page, A).click();
    await expect(frameEl).toHaveAttribute('data-ready', 'yes', { timeout: 15_000 });
    if (s.press) {
      if (where === 'window') await detail(page).click({ position: { x: 5, y: 5 } });
      else await frame.locator('body').click({ position: { x: 5, y: 5 } });
      await page.keyboard.press(s.press);
    } else {
      const init = { bubbles: true, cancelable: true, ...s.ev };
      if (where === 'window') await page.evaluate((e) => window.dispatchEvent(new KeyboardEvent('keydown', e)), init);
      else await frame.locator('body').evaluate((b, e) => b.ownerDocument.dispatchEvent(new KeyboardEvent('keydown', e)), init);
    }
    await page.waitForTimeout(300);
    return frontNow();
  };
  for (const s of shapes) {
    const inWindow = await outcome('window', s);
    const inDiscussion = await outcome('discussion', s);
    if (s.front === 'layout') {
      // ⌘⇧1 in the window is "switch to the board layout" (it brings the home tab forward); the discussion forwards
      // only ⌘1 … ⌘9 (GitHub#813: the table's lists and the tabs), ⌘R and its own keys — so the tab stays. Two different shortcuts, judged by the one rule.
      expect({ what: s.what, inWindow, inDiscussion }).toEqual({ what: s.what, inWindow: HOME_KEY, inDiscussion: K(A) });
    } else expect({ what: s.what, inWindow, inDiscussion }).toEqual({ what: s.what, inWindow: s.front, inDiscussion: s.front });
  }
  await app.close();
});

test('GitHub#492: on a Mac ⌃⌘1/2/3 switch the layout — in the window; in the discussion they are no tab key, ⌘N / ⌃N / ⌘R still act there', async () => {
  const app = await launchApp(env);
  const page = app.page;
  // the window as on a Mac: its rule is the macOS one (the discussion's script asks no platform)
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' }));
  await page.reload();
  await signIn(page);
  await row(page, B).click({ button: 'middle' });
  await row(page, A).click({ modifiers: ['Meta'] });
  await expect(detail(page)).toHaveAttribute('data-key', K(A));
  const frameEl = page.getByTestId('timeline-frame');
  await expect(frameEl).toHaveAttribute('data-ready', 'yes', { timeout: 15_000 });
  const frame = page.frameLocator('[data-testid="timeline-frame"]');
  const HOME_KEY = 'home';
  const layoutNow = () => page.locator('[data-testid="layout"] button.on').getAttribute('data-value');
  const frontNow = async () => ((await home(page).getAttribute('data-front')) === 'yes' ? HOME_KEY : (await page.locator('[data-testid="tab"][data-front="yes"]').getAttribute('data-key'))!);
  const send = async (where: 'window' | 'discussion', ev: Record<string, unknown>) => {
    await tab(page, A).click();
    await expect(frameEl).toHaveAttribute('data-ready', 'yes', { timeout: 15_000 });
    const init = { bubbles: true, cancelable: true, ...ev };
    if (where === 'window') await page.evaluate((e) => window.dispatchEvent(new KeyboardEvent('keydown', e)), init);
    else await frame.locator('body').evaluate((b, e) => b.ownerDocument.dispatchEvent(new KeyboardEvent('keydown', e)), init);
    await page.waitForTimeout(300);
    return frontNow();
  };
  // the button says the new key
  await home(page).click();
  await expect(page.locator('[data-testid="layout"] button[data-value="graph"]')).toHaveAttribute('title', '依赖图（⌃⌘3）');
  await expect(page.locator('[data-testid="layout"] button[data-value="table"]')).toHaveAttribute('title', '表格（⌃⌘2）');

  // the window: ⌃⌘2 / ⌃⌘3 / ⌃⌘1 switch the layout and bring the home tab forward
  for (const [d, layout] of [['2', 'table'], ['3', 'graph'], ['1', 'board']] as const) {
    expect(await send('window', { key: d, code: `Digit${d}`, metaKey: true, ctrlKey: true }), `window ⌃⌘${d}`).toBe(HOME_KEY);
    expect(await layoutNow(), `window ⌃⌘${d}`).toBe(layout);
  }
  // the old keys still act, unnamed
  expect(await send('window', { key: '™', code: 'Digit2', metaKey: true, altKey: true })).toBe(HOME_KEY);
  expect(await layoutNow()).toBe('table');
  expect(await send('window', { key: '!', code: 'Digit1', metaKey: true, shiftKey: true })).toBe(HOME_KEY);
  expect(await layoutNow()).toBe('board');

  // one shape, sent to the window and inside the discussion
  type Shape = { what: string; ev: Record<string, unknown>; window: string; discussion: string };
  const shapes: Shape[] = [
    // before GitHub#492 the discussion reported "⌘ or ⌃" only and the window read it back as ⌘2: tab B came forward
    { what: '⌃⌘2', ev: { key: '2', code: 'Digit2', metaKey: true, ctrlKey: true }, window: HOME_KEY, discussion: K(A) },
    { what: '⌃⌘1', ev: { key: '1', code: 'Digit1', metaKey: true, ctrlKey: true }, window: HOME_KEY, discussion: K(A) },
    // GitHub#813: ⌘2 is 最近完成 (the home tab comes forward), ⌘9 still the last tab
    { what: '⌘2', ev: { key: '2', code: 'Digit2', metaKey: true }, window: HOME_KEY, discussion: HOME_KEY },
    { what: '⌘1', ev: { key: '1', code: 'Digit1', metaKey: true }, window: HOME_KEY, discussion: HOME_KEY },
    { what: '⌃2 (a lone ⌃ is the ⌘ key, as before)', ev: { key: '2', code: 'Digit2', ctrlKey: true }, window: HOME_KEY, discussion: HOME_KEY },
    { what: '⌘4 (no fourth tab: nothing)', ev: { key: '4', code: 'Digit4', metaKey: true }, window: K(A), discussion: K(A) },
    { what: '⌃⌘9 (no ⌃⌘ key of its own: nothing)', ev: { key: '9', code: 'Digit9', metaKey: true, ctrlKey: true }, window: K(A), discussion: K(A) },
  ];
  for (const s of shapes) {
    const inWindow = await send('window', s.ev);
    const inDiscussion = await send('discussion', s.ev);
    expect({ what: s.what, inWindow, inDiscussion }).toEqual({ what: s.what, inWindow: s.window, inDiscussion: s.discussion });
  }

  // ⌘R in the discussion reads the item again; ⌃⌘R is nobody's
  const settle = async () => {
    await expect(detail(page).getByTestId('detail-refresh')).toHaveAttribute('data-loading', 'no');
    await page.waitForTimeout(300);
  };
  await tab(page, A).click();
  await settle();
  let before = detailReads(A);
  await send('discussion', { key: 'r', code: 'KeyR', metaKey: true });
  await expect.poll(() => detailReads(A)).toBeGreaterThan(before);
  await settle();
  before = detailReads(A);
  await send('discussion', { key: 'r', code: 'KeyR', metaKey: true, ctrlKey: true });
  await page.waitForTimeout(800);
  expect(detailReads(A)).toBe(before);
  await app.close();
});

test('more tabs than fit: the strip scrolls sideways, the home tab stays put, and the tab in front is brought into view', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);
  for (const n of [A, B, C]) await row(page, n).click({ button: 'middle' });
  await expect(tabs(page)).toHaveCount(3);
  // GitHub#467: the narrowest the window gets (src-tauri: MIN_W); the tabs share the one top row with the tools
  await page.setViewportSize({ width: 720, height: 700 });
  const strip = page.getByTestId('tab-strip');
  expect(await strip.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
  // the row itself stays as wide as the window: only the strip inside it scrolls, and every tool is still on screen
  expect(await page.getByTestId('topbar').evaluate((e) => e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().right <= window.innerWidth + 0.5)).toBe(true);
  expect(await page.getByTestId('tabs').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  for (const id of ['search', 'refresh', 'write-entry', 'open-settings']) {
    const b = (await page.getByTestId(id).boundingBox())!;
    expect(b.x + b.width <= 720 + 0.5, id).toBe(true);
  }
  // nothing out of sight on the left yet: only the right edge has an arrow (GitHub#467)
  await expect(page.getByTestId('tab-arrow-left')).toHaveCount(0);
  await expect(page.getByTestId('tab-arrow-right')).toBeVisible();
  const inStrip = async (n: number) => {
    const s = (await strip.boundingBox())!;
    const t = (await tab(page, n).boundingBox())!;
    return t.x >= s.x - 0.5 && t.x + t.width <= s.x + s.width + 0.5;
  };
  expect(await inStrip(C)).toBe(false);
  // the keys go to the last tab: it is scrolled into view; home has not moved
  const homeBox = await home(page).boundingBox();
  await page.keyboard.press('Control+Shift+BracketLeft');
  await expect(tab(page, C)).toHaveAttribute('data-front', 'yes');
  await expect.poll(() => inStrip(C)).toBe(true);
  expect(await home(page).boundingBox()).toEqual(homeBox);
  await page.keyboard.press('Control+Shift+BracketRight');
  await expect(home(page)).toHaveAttribute('data-front', 'yes');
  await page.keyboard.press('Control+Shift+BracketRight');
  await expect(tab(page, A)).toHaveAttribute('data-front', 'yes');
  await expect.poll(() => inStrip(A)).toBe(true);
  await shot(page, '397-08-many-tabs-narrow');
  // GitHub#467: the right arrow scrolls the strip towards the last tab; then the left one shows and brings it back
  await expect(page.getByTestId('tab-arrow-right')).toBeVisible();
  await page.getByTestId('tab-arrow-right').click();
  await expect.poll(() => strip.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0);
  await expect(page.getByTestId('tab-arrow-left')).toBeVisible();
  await expect(tab(page, A)).toHaveAttribute('data-front', 'yes');
  await page.getByTestId('tab-arrow-left').click();
  await expect.poll(() => strip.evaluate((e) => e.scrollLeft)).toBe(0);
  await expect(page.getByTestId('tab-arrow-left')).toHaveCount(0);
  // the mouse wheel moves it sideways too
  await strip.hover();
  await page.mouse.wheel(0, 400);
  await expect.poll(() => strip.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0);
  await app.close();
});

test('text that was not sent stays with its tab; closing such a tab asks first', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);
  await row(page, A).click({ modifiers: ['Control'] });
  await detail(page).getByTestId('reply-input').fill('half a reply');
  await home(page).click();
  await row(page, B).click({ modifiers: ['Control'] });
  await expect(detail(page)).toHaveAttribute('data-key', K(B));
  await expect(detail(page).getByTestId('reply-input')).toHaveValue('');
  await tab(page, A).click();
  await expect(detail(page).getByTestId('reply-input')).toHaveValue('half a reply');

  // the × (from another tab, too) asks; "cancel" keeps tab and text
  await tab(page, B).click();
  await tab(page, A).getByTestId('tab-close').click();
  await expect(page.getByTestId('tab-close-question')).toBeVisible();
  await expect(tab(page, A)).toHaveAttribute('data-front', 'yes');
  await page.getByTestId('confirm-cancel').click();
  await expect(tab(page, A)).toHaveCount(1);
  await expect(detail(page).getByTestId('reply-input')).toHaveValue('half a reply');
  // the key asks as well; confirming closes
  await detail(page).getByTestId('reply-input').blur();
  await page.keyboard.press('Control+w');
  await expect(page.getByTestId('tab-close-question')).toBeVisible();
  await page.getByTestId('confirm-ok').click();
  await expect(tab(page, A)).toHaveCount(0);
  // opened again: a fresh tab, the dropped text does not come back
  await home(page).click();
  await row(page, A).click({ modifiers: ['Control'] });
  await expect(detail(page).getByTestId('reply-input')).toHaveValue('');
  // a tab with nothing typed closes at once
  await tab(page, B).getByTestId('tab-close').click();
  await expect(tab(page, B)).toHaveCount(0);
  await expect(page.getByTestId('tab-close-question')).toHaveCount(0);
  await app.close();
});

test('the status icon follows the sync rounds; a tab behind shows a dot when its item changed, and reads its detail only when it comes forward', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);
  await row(page, A).click({ modifiers: ['Control'] });
  await expect(detail(page).getByTestId('reply-input')).toBeVisible();
  await home(page).click();
  await row(page, B).click({ modifiers: ['Control'] });
  await expect(detail(page)).toHaveAttribute('data-key', K(B));
  // A was looked at and is behind now; B is in front
  await expect(tab(page, A)).toHaveAttribute('data-status', 'open');
  await expect(tab(page, A)).toHaveAttribute('data-unread', 'no');
  const readsA = detailReads(A);
  expect(readsA).toBeGreaterThan(0);

  change(A, { labels: ['doing/agent'] });
  await beatWhenIdle(app, page);
  await expect(tab(page, A)).toHaveAttribute('data-status', 'running', { timeout: 15_000 });
  await expect(tab(page, A)).toHaveAttribute('data-unread', 'yes');
  await expect(tab(page, A).getByTestId('tab-dot')).toBeVisible();
  await shot(page, '397-04-running-and-dot');
  // the round changed the icon, and the detail of a tab that is behind was not read
  await page.waitForTimeout(400);
  expect(detailReads(A)).toBe(readsA);
  change(A, { labels: ['pending/human'] });
  await beatWhenIdle(app, page);
  await expect(tab(page, A)).toHaveAttribute('data-status', 'waiting', { timeout: 15_000 });
  await shot(page, '397-05-waiting');
  // (a new "waiting for a human" is a notification, and the app reads that item's detail ahead of the click — GitHub#328;
  // that read is the reminder's, counted apart)
  await page.waitForTimeout(400);
  const readsA2 = detailReads(A);
  change(A, { state: 'closed', title: 'closed while its tab was behind' });
  await beatWhenIdle(app, page);
  await expect(tab(page, A)).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
  await expect(tab(page, A).getByTestId('tab-title')).toHaveText('closed while its tab was behind');
  await shot(page, '397-06-closed');
  await page.waitForTimeout(400);
  expect(detailReads(A)).toBe(readsA2);
  // the rounds brought the icon: the item's own check was never needed
  expect(itemReads(A)).toBe(0);
  // the tab in front never shows the dot, whatever changes
  change(B, { labels: ['doing/agent'] });
  await beatWhenIdle(app, page);
  await expect(tab(page, B)).toHaveAttribute('data-status', 'running', { timeout: 15_000 });
  await expect(tab(page, B)).toHaveAttribute('data-unread', 'no');

  // forward: the detail is read now, and the dot goes
  await tab(page, A).click();
  await expect(tab(page, A)).toHaveAttribute('data-unread', 'no');
  await expect.poll(() => detailReads(A)).toBeGreaterThan(readsA2);
  await expect(detail(page).getByTestId('detail-title')).toContainText('closed while its tab was behind');
  await app.close();
});

test('an item no source lists any more: its tab still follows GitHub (closed, reopened), and its detail still opens', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page, [REPO]);
  await row(page, A).click({ modifiers: ['Control'] });
  await expect(detail(page).getByTestId('reply-input')).toBeVisible();
  await home(page).click();
  await expect(tab(page, A)).toHaveAttribute('data-listed', 'yes');

  // the repository's list cannot be read any more: the board keeps its copy, which is no news of the item
  env.fake.state.failRepoPage.set('gigleai/cavil-loop', 1);
  change(A, { state: 'closed' });
  await beatWhenIdle(app, page);
  await expect(tab(page, A)).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
  await expect(tab(page, A)).toHaveAttribute('data-listed', 'no');
  expect(itemReads(A)).toBeGreaterThan(0);
  // the board's own copy is still the open one: only the tab knows
  await expect(page.locator(`[data-testid="row"][data-key="${K(A)}"] [data-testid="row-state"]`).first()).toHaveAttribute('data-tone', 'open');

  // its detail agrees with its tab, not with the board's cached copy (code review round 1): badge, close button, labels
  await tab(page, A).click();
  await expect(detail(page)).toHaveAttribute('data-key', K(A));
  await expect(detail(page).getByTestId('detail-kind')).toHaveAttribute('data-tone', 'done', { timeout: 15_000 });
  await expect(detail(page).getByTestId('close-issue')).toHaveCount(0);
  await home(page).click();

  // reopened and handed to an agent on GitHub: coming forward checks it at once (no ten minutes to wait);
  // the detail's labels and badge follow that check too
  change(A, { state: 'open', labels: ['doing/agent'] });
  await tab(page, A).click();
  await expect(tab(page, A)).toHaveAttribute('data-status', 'running', { timeout: 15_000 });
  await expect(detail(page)).toHaveAttribute('data-key', K(A));
  await expect(detail(page).getByTestId('detail-kind')).toHaveAttribute('data-tone', 'open', { timeout: 15_000 });
  await expect(detail(page).locator('[data-testid="detail-label"][data-label="doing/agent"]')).toBeVisible();
  await expect(detail(page).getByTestId('reply-input')).toBeVisible();

  // the list reads again: board, tab and detail say the same, from the board's copy
  env.fake.state.failRepoPage.clear();
  change(A, { state: 'closed', labels: [] });
  // "sync now" (past the failed source's wait): the home tab's ⌘R — in a detail tab ⌘R reads only that item (GitHub#442)
  await home(page).click();
  await page.keyboard.press('Control+r');
  await tab(page, A).click();
  await expect(tab(page, A)).toHaveAttribute('data-listed', 'yes', { timeout: 15_000 });
  await expect(tab(page, A)).toHaveAttribute('data-status', 'done');
  await expect(detail(page).getByTestId('detail-kind')).toHaveAttribute('data-tone', 'done', { timeout: 15_000 });
  await expect(detail(page).locator('[data-testid="detail-label"][data-label="doing/agent"]')).toHaveCount(0);
  await home(page).click();
  await expect(page.locator(`[data-testid="row"][data-key="${K(A)}"] [data-testid="row-state"]`).first()).toHaveAttribute('data-tone', 'done');
  await app.close();
});

test('an unlisted PR whose checks are still running: each own check is a round for its detail — read again until they finish, even though the PR\'s update time never moves', async () => {
  const PR = 146;
  const store = { projects: env.fake.state.projects, repos: env.fake.state.repos, w: env.fake.state.w };
  const c = findCopies(store, REPO, PR)!;
  for (const g of c.gql) Object.assign(g, { state: 'OPEN', merged: false });
  for (const r of c.rest) Object.assign(r, { state: 'open', pull_request: { ...(r.pull_request ?? {}), merged_at: null } });
  const pull = pullOf(store, c);
  pull.checks = 'PENDING';
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page, [REPO]);
  await row(page, PR).click({ modifiers: ['Control'] });
  const d = detail(page);
  await expect(d).toHaveAttribute('data-key', K(PR));
  await expect(d.getByTestId('pr-status')).toContainText('检查：进行中', { timeout: 15_000 });
  // the repository's list cannot be read: the PR is checked by itself from now on
  env.fake.state.failRepoPage.set('gigleai/cavil-loop', 1);
  // a sync round (GitHub#442: ⌘R in a detail tab reads only that item now)
  await beatWhenIdle(app, page);
  await expect(tab(page, PR)).toHaveAttribute('data-listed', 'no', { timeout: 15_000 });
  await expect.poll(() => itemReads(PR), { timeout: 15_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  // still running, nothing on GitHub moved: each check reads the detail again (the GitHub#226 rule)
  const d0 = detailReads(PR);
  const i0 = itemReads(PR);
  // a sync round (GitHub#442: ⌘R in a detail tab reads only that item now)
  await beatWhenIdle(app, page, { repoRead: false });
  await expect.poll(() => itemReads(PR), { timeout: 15_000 }).toBeGreaterThan(i0);
  await expect.poll(() => detailReads(PR), { timeout: 15_000 }).toBeGreaterThan(d0);
  // the checks finish — the PR's update time stays the same — and the next check shows it, nothing clicked
  pull.checks = 'SUCCESS';
  const i1 = itemReads(PR);
  // a sync round (GitHub#442: ⌘R in a detail tab reads only that item now)
  await beatWhenIdle(app, page, { repoRead: false });
  await expect.poll(() => itemReads(PR), { timeout: 15_000 }).toBeGreaterThan(i1);
  await expect(d.getByTestId('pr-status')).toContainText('检查：全部通过', { timeout: 15_000 });
  // finished: checks no longer read the detail while nothing changes
  await page.waitForTimeout(500);
  const d2 = detailReads(PR);
  const i2 = itemReads(PR);
  // a sync round (GitHub#442: ⌘R in a detail tab reads only that item now)
  await beatWhenIdle(app, page, { repoRead: false });
  await expect.poll(() => itemReads(PR), { timeout: 15_000 }).toBeGreaterThan(i2);
  await page.waitForTimeout(800);
  expect(detailReads(PR)).toBe(d2);
  // behind another tab, a check never reads the detail
  await home(page).click();
  pull.checks = 'PENDING';
  const i3 = itemReads(PR);
  // a sync round (GitHub#442: ⌘R in a detail tab reads only that item now)
  await beatWhenIdle(app, page, { repoRead: false });
  await expect.poll(() => itemReads(PR), { timeout: 15_000 }).toBeGreaterThan(i3);
  await page.waitForTimeout(800);
  expect(detailReads(PR)).toBe(d2);
  await app.close();
});

test('settings: the "running" label (GitHub#404) is the one a tab\'s status reads — changed or emptied there, the tabs follow', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);
  change(A, { labels: ['wip'] });
  change(B, { labels: ['doing/agent'] });
  await row(page, A).click({ button: 'middle' });
  await row(page, B).click({ button: 'middle' });
  await beatWhenIdle(app, page);
  await expect(tab(page, B)).toHaveAttribute('data-status', 'running', { timeout: 15_000 });
  await expect(tab(page, A)).toHaveAttribute('data-status', 'open');

  await page.getByTestId('open-settings').click();

  await unfoldSettings(page);
  // the tab bar stays above the settings page
  await expect(tabs(page)).toHaveCount(2);
  const field = page.getByTestId('hand-back-running');
  await expect(field).toHaveValue('doing/agent');
  await field.scrollIntoViewIfNeeded();
  await shot(page, '397-07-settings-running-label');
  await field.fill('wip');
  await field.blur();
  await expect(tab(page, A)).toHaveAttribute('data-status', 'running');
  await expect(tab(page, B)).toHaveAttribute('data-status', 'open');
  await field.fill('');
  await field.blur();
  await expect(tab(page, A)).toHaveAttribute('data-status', 'open');
  await expect(tab(page, B)).toHaveAttribute('data-status', 'open');
  await app.close();
});

test('an item waiting for a prerequisite (GitHub#443): its tab shows a pause, follows the rounds, and the waiting label is the one Settings holds', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);
  change(A, { labels: ['doing/agent'] });
  change(B, { labels: ['pending/human'] });
  change(C, { labels: ['pending/blocked'] });
  // in the background (GitHub#442: ⌘ / Ctrl + click brings the tab forward; the middle button keeps home in front)
  for (const n of [A, B, C]) await row(page, n).click({ button: 'middle' });
  await beatWhenIdle(app, page);
  await expect(tab(page, C)).toHaveAttribute('data-status', 'blocked', { timeout: 15_000 });
  await expect(tab(page, A)).toHaveAttribute('data-status', 'running');
  await expect(tab(page, B)).toHaveAttribute('data-status', 'waiting');
  // the pause is drawn, and its words are what a pointer and a screen reader get
  await expect(tab(page, C).locator('svg.tab-icon.blocked')).toHaveCount(1);
  await expect(tab(page, C).getByTestId('tab-status')).toHaveAttribute('aria-label', '等前置完成');
  expect(await tab(page, C).getAttribute('title')).toContain('等前置完成');
  await shot(page, '443-01-blocked-pause');

  // the prerequisite is done: the daemon swaps the waiting label for the dispatch label, the next round shows it
  change(C, { labels: ['pending/agent'] });
  await beatWhenIdle(app, page);
  await expect(tab(page, C)).toHaveAttribute('data-status', 'open', { timeout: 15_000 });
  await expect(tab(page, C).locator('svg.tab-icon.blocked')).toHaveCount(0);

  // another waiting label in Settings: the tabs follow it; emptied, there is no pause at all
  change(C, { labels: ['on-hold'] });
  await beatWhenIdle(app, page);
  await page.getByTestId('open-settings').click();
  await unfoldSettings(page);
  const field = page.getByTestId('hand-back-blocked');
  await expect(field).toHaveValue('pending/blocked');
  await field.fill('on-hold');
  await field.blur();
  await expect(tab(page, C)).toHaveAttribute('data-status', 'blocked', { timeout: 15_000 });
  await field.fill('');
  await field.blur();
  await expect(tab(page, C)).toHaveAttribute('data-status', 'open');
  await app.close();
});

test('unsent text belongs to the account it was typed under: signing out and in again — the same account or another — never brings it back; within one account it stays', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);
  const reply = () => detail(page).getByTestId('reply-input');
  const signOutAndIn = async (viewer: string) => {
    await page.keyboard.press('Control+,');
    await page.getByTestId('logout').click();
    await expect(page.getByTestId('start-login')).toBeVisible({ timeout: 15_000 });
    env.fake.state.viewer = viewer;
    await page.getByTestId('start-login').click();
    await expect(page.getByTestId('user-code')).toBeVisible();
    env.fake.resolveGrant('approved');
    await expect(page.getByTestId('viewer')).toHaveText(viewer, { timeout: 15_000 });
    await page.getByTestId('back').click();
    await page.keyboard.press('Control+Shift+2');
    await expect(row(page, A)).toBeVisible({ timeout: 20_000 });
  };
  // within one account: kept across tabs
  await row(page, A).click({ modifiers: ['Control'] });
  await reply().fill('typed as user-1');
  await home(page).click();
  await tab(page, A).click();
  await expect(reply()).toHaveValue('typed as user-1');

  // the same account again: gone (and no tab is left in front)
  await signOutAndIn('user-1');
  await expect(page.getByTestId('tabs')).toHaveCount(0);
  await row(page, A).click({ modifiers: ['Control'] });
  await expect(reply()).toHaveValue('');

  // A → B → A: B never sees A's text, and A's does not come back either
  await reply().fill('typed as user-1 again');
  await signOutAndIn('user-2');
  await row(page, A).click({ modifiers: ['Control'] });
  await expect(reply()).toHaveValue('');
  await reply().fill('typed as user-2');
  await signOutAndIn('user-1');
  await row(page, A).click({ modifiers: ['Control'] });
  await expect(reply()).toHaveValue('');
  await app.close();
});

test('the tabs are kept on this machine: a restart brings them back behind the home tab; signing out drops them', async () => {
  let app = await launchApp(env);
  let page = app.page;
  await signIn(page);
  await row(page, B).click({ button: 'middle' });
  await row(page, A).click({ modifiers: ['Control'] });
  await expect(tab(page, A)).toHaveAttribute('data-front', 'yes');
  expect(await order(page)).toEqual([B, A]);
  // (the list is written to the back end right after the click; the test's "quit" kills the back end outright, so
  // wait until every write has gone out — PR #484 review round 4: a fixed 500 ms lost one on a busy machine)
  await page.evaluate(() => (window as any).cavil.settled());
  await app.close();

  app = await launchApp(env);
  page = app.page;
  await expect(page.getByTestId('board')).toBeVisible({ timeout: 15_000 });
  await expect(tabs(page)).toHaveCount(2);
  expect(await order(page)).toEqual([B, A]);
  // it starts on the home tab; a tab reads its detail when it is clicked
  await expect(home(page)).toHaveAttribute('data-front', 'yes');
  await expect(detail(page)).toHaveCount(0);
  const before = detailReads(B);
  await tab(page, B).click();
  await expect(detail(page)).toHaveAttribute('data-key', K(B));
  await expect.poll(() => detailReads(B)).toBeGreaterThan(before);

  // signing out: the tabs were that account's
  await page.keyboard.press('Control+,');
  await page.getByTestId('logout').click();
  await expect(page.getByTestId('start-login')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('tabs')).toHaveCount(0);
  await page.getByTestId('start-login').click();
  await expect(page.getByTestId('user-code')).toBeVisible();
  env.fake.resolveGrant('approved');
  // signed in again (the window is still on the settings page it was signed out from)
  await page.getByTestId('back').click();
  await expect(page.getByTestId('board')).toBeVisible({ timeout: 15_000 });
  // no tab left: no tab bar either (GitHub#442)
  await expect(tabs(page)).toHaveCount(0);
  await expect(page.getByTestId('tabs')).toHaveCount(0);
  await app.close();
});

// ---- GitHub#447: closing an issue / PR in a tab or the floating panel puts it away --------------

/** close the issue the detail in front shows (the detail read must have finished: the button depends on it) */
async function closeIssueHere(page: Page, comment = '') {
  const d = detail(page);
  await expect(d.getByTestId('close-issue')).toBeEnabled({ timeout: 15_000 });
  await d.getByTestId('close-issue').click();
  if (comment) await page.getByTestId('close-comment').fill(comment);
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0);
}
/** the close requests (PATCH) of one item that reached the fake, with what it answered */
const closes = (kind: 'issues' | 'pulls', n: number) => env.fake.log.filter((l) => l.method === 'PATCH' && l.path.endsWith(`/repos/${REPO}/${kind}/${n}`)).map((l) => l.status);
const holdClose = (kind: 'issues' | 'pulls', n: number) => env.fake.holdWhen((l) => l.method === 'PATCH' && l.path.endsWith(`/repos/${REPO}/${kind}/${n}`));
const strip = (page: Page) => page.getByTestId('notice-area');
/** an item's operation notice in the strip above every page / above the board */
const inStrip = (page: Page, n: number) => page.locator(`[data-testid="notice-area"] [data-testid="op-notice"][data-key="${K(n)}"]`);
const aboveBoard = (page: Page, n: number) => page.locator(`[data-testid="board-bars"] [data-testid="op-notice"][data-key="${K(n)}"]`);
const held = (page: Page) => detail(page).getByTestId('auto-close-held');

test('GitHub#447: a close in a tab puts the tab away once GitHub took it — the next tab or home comes forward, a tab behind goes without moving the front one; the result shows above every page; refused or with unsent text, the tab stays', async () => {
  const PR = 146;
  const store = { projects: env.fake.state.projects, repos: env.fake.state.repos, w: env.fake.state.w };
  const c = findCopies(store, REPO, PR)!;
  for (const g of c.gql) Object.assign(g, { state: 'OPEN', merged: false });
  for (const r of c.rest) Object.assign(r, { state: 'open', pull_request: { ...(r.pull_request ?? {}), merged_at: null } });
  const D = 137;
  change(D, { state: 'open', labels: [] });
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);

  // ---- 1. the tab in front, another one next to it: that one comes forward; the result shows over its detail ----
  await row(page, A).click({ modifiers: ['Control'] });
  await home(page).click();
  await row(page, B).click({ modifiers: ['Control'] });
  await tab(page, A).click();
  await expect(detail(page)).toHaveAttribute('data-key', K(A));
  await closeIssueHere(page);
  await expect(tab(page, A)).toHaveCount(0);
  await expect(detail(page)).toHaveAttribute('data-key', K(B));
  await expect(detail(page)).toHaveAttribute('data-mode', 'tab');
  await expect(tab(page, B)).toHaveAttribute('data-front', 'yes');
  await expect(inStrip(page, A)).toBeVisible();
  await expect(inStrip(page, A).getByTestId('op-notice-text')).toHaveText(`issue #${A} 已关闭（已完成）`);
  // said once: not also above the (hidden) board
  await expect(aboveBoard(page, A)).toHaveCount(0);
  expect(closes('issues', A)).toEqual([200]);
  await shot(page, '447-01-tab-closed-next-in-front');
  // fully done: it goes by itself (5 s, the GitHub#256 rule)
  await expect(strip(page)).toHaveCount(0, { timeout: 15_000 });

  // ---- 2. a tab behind, its answer late: it goes when the answer comes; the tab in front stays in front ----
  await home(page).click();
  await row(page, C).click({ modifiers: ['Control'] });
  const release = holdClose('issues', C);
  await closeIssueHere(page);
  await tab(page, B).click();
  await expect(detail(page)).toHaveAttribute('data-key', K(B));
  await expect(tab(page, C)).toHaveCount(1);
  release();
  await expect(tab(page, C)).toHaveCount(0, { timeout: 15_000 });
  await expect(detail(page)).toHaveAttribute('data-key', K(B));
  await expect(tab(page, B)).toHaveAttribute('data-front', 'yes');
  await expect(inStrip(page, C)).toBeVisible();
  expect(closes('issues', C)).toEqual([200]);

  // ---- 3. GitHub refuses the close: the tab stays; GitHub#488: the refusal is said in the notice area (it used to be in the tab) ----
  store.w.readOnlyRepos.add('gigleai/cavil-loop');
  await closeIssueHere(page);
  await expect.poll(() => closes('issues', B), { timeout: 15_000 }).toEqual([403]);
  await page.waitForTimeout(500);
  await expect(tab(page, B)).toHaveCount(1);
  await expect(detail(page)).toHaveAttribute('data-key', K(B));
  await expect(inStrip(page, B)).toHaveAttribute('data-kind', 'error');
  await expect(detail(page).getByTestId('op-notice')).toHaveCount(0);
  store.w.readOnlyRepos.delete('gigleai/cavil-loop');
  await inStrip(page, B).getByTestId('op-dismiss').click();
  await expect(inStrip(page, B)).toHaveCount(0);

  // ---- 4. text not sent yet in the tab: closed on GitHub, the tab stays and says why (× puts the line away) ----
  await detail(page).getByTestId('reply-input').fill('half a reply');
  await closeIssueHere(page);
  await expect(held(page)).toBeVisible({ timeout: 15_000 });
  await expect(held(page)).toHaveAttribute('data-mode', 'tab');
  expect(closes('issues', B)).toEqual([403, 200]);
  await expect(tab(page, B)).toHaveCount(1);
  await expect(detail(page).getByTestId('reply-input')).toHaveValue('half a reply');
  // GitHub#488: the close's result is in the notice area like every other (it used to be in the tab)
  await expect(inStrip(page, B).getByTestId('op-notice-text')).toHaveText(`issue #${B} 已关闭（已完成）`);
  await expect(detail(page).getByTestId('op-notice')).toHaveCount(0);
  await shot(page, '447-02-tab-kept-unsent-text');
  await held(page).getByTestId('auto-close-held-dismiss').click();
  await expect(held(page)).toHaveCount(0);
  await expect(tab(page, B)).toHaveCount(1);
  // put away by hand (it asks: the text is still there)
  await tab(page, B).getByTestId('tab-close').click();
  await page.getByTestId('confirm-ok').click();
  await expect(tab(page, B)).toHaveCount(0);

  // ---- 5. the last tab, a PR: the tab bar goes, home comes forward, the result at the top of the window ----
  await page.mouse.move(600, 600);
  await expect(strip(page)).toHaveCount(0, { timeout: 15_000 });
  await row(page, PR).click({ modifiers: ['Control'] });
  await expect(page.getByTestId('tabs')).toHaveCount(1);
  const d = detail(page);
  await expect(d.getByTestId('close-pr')).toBeEnabled({ timeout: 15_000 });
  await d.getByTestId('close-pr').click();
  await page.getByTestId('confirm-ok').click();
  await expect(tab(page, PR)).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId('tabs')).toHaveCount(0);
  await expect(page.getByTestId('tab-page-home')).toHaveAttribute('data-front', 'yes');
  await expect(page.getByTestId('board')).toBeVisible();
  await expect(inStrip(page, PR)).toBeVisible();
  await expect(aboveBoard(page, PR)).toHaveCount(0);
  expect(closes('pulls', PR)).toEqual([200]);
  await shot(page, '447-03-last-tab-closed-home');

  // ---- 6. closed elsewhere (on GitHub, by the daemon): the tab is not put away, only its icon follows ----
  await row(page, D).click({ modifiers: ['Control'] });
  change(D, { state: 'closed' });
  await beatWhenIdle(app, page);
  await expect(tab(page, D)).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
  await expect(tab(page, D)).toHaveCount(1);
  await app.close();
});

test('GitHub#447: a close in the floating panel puts the panel away — only the opening it was started from; the result shows above every page; with a failed comment it stays until put away', async () => {
  const [D, E, F, G] = [135, 136, 137, 138];
  for (const n of [D, E, F, G]) change(n, { state: 'open', labels: [] });
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);
  // GitHub#582: written for the panel's old default width (560); the default now follows the window (its own test)
  await page.evaluate(() => (window as any).cavil.setView({ panelWidth: 560 }));

  // ---- 1. the panel shows the item it was closed in: it goes, the board is whole, the result at the top ----
  await row(page, A).click();
  await expect(detail(page)).toHaveAttribute('data-mode', 'float');
  await closeIssueHere(page);
  await expect(detail(page)).toHaveCount(0);
  await expect(page.getByTestId('board')).toBeVisible();
  await expect(inStrip(page, A)).toBeVisible();
  await expect(aboveBoard(page, A)).toHaveCount(0);
  expect(closes('issues', A)).toEqual([200]);
  await shot(page, '447-04-float-closed');

  // ---- 2. the panel moved to another item while waiting: the other item stays; the result in the notice area (GitHub#488: one place for all) ----
  await row(page, B).click();
  let release = holdClose('issues', B);
  await closeIssueHere(page);
  await row(page, C).click();
  await expect(detail(page)).toHaveAttribute('data-key', K(C));
  release();
  await expect.poll(() => closes('issues', B), { timeout: 15_000 }).toEqual([200]);
  await expect(inStrip(page, B)).toBeVisible({ timeout: 15_000 });
  await expect(detail(page)).toHaveAttribute('data-key', K(C));
  await expect(detail(page)).toHaveAttribute('data-mode', 'float');
  await expect(aboveBoard(page, B)).toHaveCount(0);

  // ---- 3. the item moved into a tab while waiting: its tab stays ----
  release = holdClose('issues', C);
  await closeIssueHere(page);
  await row(page, C).click({ modifiers: ['Control'] });
  await expect(tab(page, C)).toHaveAttribute('data-front', 'yes');
  release();
  await expect.poll(() => closes('issues', C), { timeout: 15_000 }).toEqual([200]);
  await page.waitForTimeout(500);
  await expect(tab(page, C)).toHaveCount(1);
  await expect(detail(page)).toHaveAttribute('data-key', K(C));
  await tab(page, C).getByTestId('tab-close').click();
  await expect(tab(page, C)).toHaveCount(0);

  // ---- 4. a tab came forward while waiting (the panel hidden behind it): the panel still goes; the result shows over the tab ----
  await row(page, D).click();
  release = holdClose('issues', D);
  await closeIssueHere(page);
  await row(page, E).click({ modifiers: ['Control'] });
  await expect(detail(page)).toHaveAttribute('data-key', K(E));
  release();
  await expect(inStrip(page, D)).toBeVisible({ timeout: 15_000 });
  await expect(detail(page)).toHaveAttribute('data-key', K(E));
  await expect(detail(page)).toHaveAttribute('data-mode', 'tab');
  await home(page).click();
  await expect(detail(page)).toHaveCount(0);
  await tab(page, E).getByTestId('tab-close').click();

  // ---- 5. the attached comment is refused: the panel goes all the same, the notice stays with what to do ----
  // (the last tab gone, the strip moved up under the pointer: a notice the pointer is on waits — GitHub#256)
  await page.mouse.move(600, 600);
  await expect(strip(page)).toHaveCount(0, { timeout: 15_000 });
  store().w.failComment = true;
  await row(page, F).click();
  await closeIssueHere(page, '做完了');
  await expect(detail(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(inStrip(page, F)).toBeVisible();
  // GitHub#490: closed, the comment surely not sent: 「再发评论」 + 「到 GitHub 上处理」
  await expect(inStrip(page, F).getByTestId('op-retry')).toHaveText('再发评论', { timeout: 15_000 });
  await expect(inStrip(page, F)).not.toHaveAttribute('data-kind', 'ok');
  await shot(page, '447-05-float-closed-comment-failed');
  await page.waitForTimeout(6_500);
  await expect(inStrip(page, F)).toBeVisible();
  store().w.failComment = false;
  // GitHub#490: its × gives the comment back to the item's reply box (it surely did not go out); opened again, the
  // text is there; GitHub#488: nothing about it is said in the detail
  await inStrip(page, F).getByTestId('op-dismiss').click();
  await expect(page.locator(`[data-testid="op-notice"][data-key="${K(F)}"]`)).toHaveCount(0);
  // (closed now, it is no longer on the open board: a clicked notification opens it the way a click does)
  app.desktop.push({ kind: 'open', key: K(F), url: `https://github.com/${REPO}/issues/${F}` });
  await expect(detail(page)).toHaveAttribute('data-key', K(F));
  await expect(detail(page).getByTestId('op-notice')).toHaveCount(0);
  await expect(detail(page).getByTestId('reply-input')).toHaveValue('做完了');
  await detail(page).getByTestId('reply-input').fill('');
  await detail(page).getByTestId('detail-close').click();

  // ---- 6. text not sent yet in the panel: closed on GitHub, the panel stays and says why ----
  await row(page, G).click();
  await detail(page).getByTestId('reply-input').fill('half a reply');
  await closeIssueHere(page);
  await expect(held(page)).toBeVisible({ timeout: 15_000 });
  await expect(held(page)).toHaveAttribute('data-mode', 'float');
  expect(closes('issues', G)).toEqual([200]);
  await expect(detail(page)).toHaveAttribute('data-key', K(G));
  await expect(detail(page).getByTestId('reply-input')).toHaveValue('half a reply');
  await shot(page, '447-06-float-kept-unsent-text');
  await app.close();
});

test('GitHub#447 (PR #454 code review round 1): a tab closed by hand while its close waits, then the item opened again — the late answer leaves the new tab alone, with or without text in it', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);

  // ---- 1. the new tab is empty: it stays, the close itself went through ----
  await row(page, A).click({ modifiers: ['Control'] });
  let release = holdClose('issues', A);
  await closeIssueHere(page);
  await tab(page, A).getByTestId('tab-close').click();
  await expect(tab(page, A)).toHaveCount(0);
  await row(page, A).click({ modifiers: ['Control'] });
  await expect(tab(page, A)).toHaveCount(1);
  release();
  await expect.poll(() => closes('issues', A), { timeout: 15_000 }).toEqual([200]);
  // the answer is in (its notice says so: the item is shown in front, so it is the detail's) — and the new tab is still there
  await expect(detail(page).getByTestId('detail-kind')).toHaveAttribute('data-tone', 'done', { timeout: 15_000 });
  await page.waitForTimeout(1_000);
  await expect(tab(page, A)).toHaveCount(1);
  await expect(detail(page)).toHaveAttribute('data-key', K(A));
  await expect(held(page)).toHaveCount(0);
  await expect(inStrip(page, A)).toHaveCount(0);

  // ---- 2. the new tab holds text: no "kept because of unsent text" line from the old tab's close either ----
  await home(page).click();
  await row(page, B).click({ modifiers: ['Control'] });
  release = holdClose('issues', B);
  await closeIssueHere(page);
  await tab(page, B).getByTestId('tab-close').click();
  await expect(tab(page, B)).toHaveCount(0);
  await home(page).click();
  await row(page, B).click({ modifiers: ['Control'] });
  await detail(page).getByTestId('reply-input').fill('half a reply');
  release();
  await expect.poll(() => closes('issues', B), { timeout: 15_000 }).toEqual([200]);
  await expect(detail(page).getByTestId('detail-kind')).toHaveAttribute('data-tone', 'done', { timeout: 15_000 });
  await page.waitForTimeout(1_000);
  await expect(tab(page, B)).toHaveCount(1);
  await expect(held(page)).toHaveCount(0);
  await expect(detail(page).getByTestId('reply-input')).toHaveValue('half a reply');
  await app.close();
});

function store() {
  return { projects: env.fake.state.projects, repos: env.fake.state.repos, w: env.fake.state.w };
}

// ---- GitHub#633: 交给 agent / 托管 put the tab / floating panel away as soon as the client accepted them ----

/** the requests of one kind that reached the fake for item `n` (labels added / comments posted) */
const posted = (n: number, what: 'labels' | 'comments') => env.fake.log.filter((l) => l.method === 'POST' && l.path.endsWith(`/repos/${REPO}/issues/${n}/${what}`));

test('GitHub#633: 交给 agent / 托管 put the floating panel or the tab away once the client accepted them — before GitHub answers; a later refusal is said in the notice area', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);
  await page.evaluate(() => (window as any).cavil.setView({ panelWidth: 560 }));

  // ---- 1. floating panel, 交给 agent with text in the reply box: the panel goes while the comment is still on its way ----
  await row(page, A).click();
  await expect(detail(page)).toHaveAttribute('data-mode', 'float');
  await expect(detail(page).getByTestId('hand-back')).toBeEnabled({ timeout: 15_000 });
  await detail(page).getByTestId('reply-input').fill('按这个方向做');
  let release = env.fake.holdWhen((l) => l.method === 'POST' && l.path.endsWith(`/repos/${REPO}/issues/${A}/comments`));
  await detail(page).getByTestId('hand-back').click();
  await expect(detail(page)).toHaveCount(0);
  await expect(page.getByTestId('board')).toBeVisible();
  await expect(inStrip(page, A)).toBeVisible();
  // accepted, not answered: no label went out yet — the panel did not wait for GitHub
  expect(posted(A, 'labels')).toHaveLength(0);
  await shot(page, '633-01-float-gone-on-its-way');
  release();
  await expect(inStrip(page, A).getByTestId('op-notice-text')).toContainText('已评论并交给 agent', { timeout: 15_000 });
  expect(posted(A, 'comments')).toHaveLength(1);
  expect(posted(A, 'labels')).toHaveLength(1);
  await expect(detail(page)).toHaveCount(0);

  // ---- 2. a tab, 托管 through its dialog: the tab goes, home comes forward, the result in the notice area ----
  await row(page, B).click({ modifiers: ['Control'] });
  await expect(detail(page)).toHaveAttribute('data-mode', 'tab');
  await expect(detail(page).getByTestId('autopilot')).toBeEnabled({ timeout: 15_000 });
  await detail(page).getByTestId('autopilot').click();
  await page.getByTestId('confirm-ok').click();
  await expect(tab(page, B)).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId('tabs')).toHaveCount(0);
  await expect(page.getByTestId('tab-page-home')).toHaveAttribute('data-front', 'yes');
  await expect(inStrip(page, B).getByTestId('op-notice-text')).toContainText('已评论并托管', { timeout: 15_000 });
  // GitHub#722: the reply box was empty, so 「继续」 went out before the labels
  expect(posted(B, 'comments').map((l) => l.body)).toEqual([{ body: '继续' }]);
  expect(posted(B, 'labels').length).toBeGreaterThan(0);

  // ---- 3. GitHub refuses after the client accepted: the panel is already gone; the refusal and 重新交给 agent are in the notice area ----
  store().w.readOnlyRepos.add('gigleai/cavil-loop');
  await row(page, C).click();
  await expect(detail(page).getByTestId('hand-back')).toBeEnabled({ timeout: 15_000 });
  await detail(page).getByTestId('hand-back').click();
  await expect(detail(page)).toHaveCount(0);
  await expect(inStrip(page, C)).toHaveAttribute('data-kind', 'error', { timeout: 15_000 });
  await expect(inStrip(page, C).getByTestId('op-retry')).toHaveText('重新交给 agent');
  // GitHub#722: the reply box was empty — 「继续」 is what GitHub refused, so no label request followed it
  expect(posted(C, 'comments').map((l) => [l.status, l.body])).toEqual([[403, { body: '继续' }]]);
  expect(posted(C, 'labels')).toHaveLength(0);
  await shot(page, '633-02-refused-later-in-notice-area');
  store().w.readOnlyRepos.delete('gigleai/cavil-loop');
  await app.close();
});

test('GitHub#633: a hand-over refused before anything was sent leaves the floating panel and the reply text as they were', async () => {
  const E = 136;
  change(E, { state: 'open', labels: [] });
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);
  await page.evaluate(() => (window as any).cavil.setView({ panelWidth: 560 }));

  // ---- refused before anything was sent (the same words are still on their way from the reply box): nothing moves, the text stays ----
  await row(page, E).click();
  await expect(detail(page)).toHaveAttribute('data-key', K(E));
  await expect(detail(page).getByTestId('hand-back')).toBeEnabled({ timeout: 15_000 });
  const release = env.fake.holdWhen((l) => l.method === 'POST' && l.path.endsWith(`/repos/${REPO}/issues/${E}/comments`));
  await detail(page).getByTestId('reply-input').fill('同一段话');
  await detail(page).getByTestId('reply-send').click();
  await expect(detail(page).getByTestId('reply-input')).toHaveValue('');
  await detail(page).getByTestId('reply-input').fill('同一段话');
  await detail(page).getByTestId('hand-back').click();
  // the refusal really came (said in the panel: nothing was sent, so nothing is said in the notice area)
  await expect(detail(page).getByTestId('detail-notices-toggle')).toHaveAttribute('data-count', '1', { timeout: 15_000 });
  await expect(detail(page).getByTestId('detail-notices')).toContainText('同样的一段评论刚从回复框发过');
  await expect(detail(page)).toHaveAttribute('data-key', K(E));
  await expect(detail(page)).toHaveAttribute('data-mode', 'float');
  await expect(detail(page).getByTestId('reply-input')).toHaveValue('同一段话');
  await expect(held(page)).toHaveCount(0);
  expect(posted(E, 'labels')).toHaveLength(0);
  release();
  await app.close();
});

/**
 * GitHub#633 (PR #638 code review round 1): hold the client's answer to the next hand-overs — the operation itself
 * is accepted and goes ahead (it reaches the fake GitHub); only the answer to the window waits for `release`
 */
async function holdAcceptance(page: Page) {
  await page.evaluate(() => {
    const w = window as any;
    const orig = w.cavil.startOp.bind(w.cavil);
    w.__accept = { released: false, waiters: [] as (() => void)[], answered: 0 };
    w.cavil.startOp = async (...args: unknown[]) => {
      const r = await orig(...args);
      w.__accept.answered++;
      if (!w.__accept.released) await new Promise<void>((res) => w.__accept.waiters.push(res));
      return r;
    };
  });
  return {
    answered: () => page.evaluate(() => (window as any).__accept.answered as number),
    release: () => page.evaluate(() => {
      const a = (window as any).__accept;
      a.released = true;
      for (const f of a.waiters.splice(0)) f();
    }),
  };
}

test('GitHub#633 (PR #638 code review round 1): the client answers after the tab went behind — the tab it came from is put away all the same, the reply that went with it never comes back, the tab in front is left alone', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);
  await row(page, B).click({ modifiers: ['Control'] });
  await home(page).click();
  await row(page, A).click({ modifiers: ['Control'] });
  await expect(detail(page)).toHaveAttribute('data-key', K(A));
  await expect(detail(page).getByTestId('hand-back')).toBeEnabled({ timeout: 15_000 });
  await detail(page).getByTestId('reply-input').fill('按这个方向做');
  const gate = await holdAcceptance(page);
  await detail(page).getByTestId('hand-back').click();
  // accepted by the client (its answer held back): then another tab comes forward, the detail of #A goes
  await expect.poll(() => gate.answered(), { timeout: 15_000 }).toBe(1);
  await tab(page, B).click();
  await expect(detail(page)).toHaveAttribute('data-key', K(B));
  await detail(page).getByTestId('reply-input').fill('B 自己的草稿');
  await gate.release();
  // the operation really went out
  await expect.poll(() => posted(A, 'comments').length, { timeout: 15_000 }).toBe(1);
  await expect.poll(() => posted(A, 'labels').length, { timeout: 15_000 }).toBe(1);
  // the tab it came from is put away; the tab in front stays, its own text untouched
  await expect(tab(page, A)).toHaveCount(0, { timeout: 15_000 });
  await expect(tab(page, B)).toHaveAttribute('data-front', 'yes');
  await expect(detail(page)).toHaveAttribute('data-key', K(B));
  await expect(detail(page).getByTestId('reply-input')).toHaveValue('B 自己的草稿');
  // opened again: the reply that went with the hand-over is not there to be sent twice
  await home(page).click();
  await row(page, A).click({ modifiers: ['Control'] });
  await expect(detail(page)).toHaveAttribute('data-key', K(A));
  await expect(detail(page).getByTestId('reply-input')).toHaveValue('');
  expect(posted(A, 'comments')).toHaveLength(1);
  await app.close();
});

test('GitHub#633 (PR #638 code review round 1): the reply box emptied and the same words typed again before the client answered — a new draft: the panel stays and says why, the words stay, the first ones went out once', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);
  await page.evaluate(() => (window as any).cavil.setView({ panelWidth: 560 }));
  await row(page, C).click();
  await expect(detail(page)).toHaveAttribute('data-mode', 'float');
  await expect(detail(page).getByTestId('hand-back')).toBeEnabled({ timeout: 15_000 });
  const box = detail(page).getByTestId('reply-input');
  await box.fill('按这个方向做');
  const gate = await holdAcceptance(page);
  await detail(page).getByTestId('hand-back').click();
  await expect.poll(() => gate.answered(), { timeout: 15_000 }).toBe(1);
  // while the answer is held: emptied, the same words typed again — a new draft
  await box.fill('');
  await box.fill('按这个方向做');
  await gate.release();
  await expect(held(page)).toBeVisible({ timeout: 15_000 });
  await expect(held(page)).toHaveAttribute('data-mode', 'float');
  await expect(held(page)).toContainText('已开始交给 agent');
  await expect(detail(page)).toHaveAttribute('data-key', K(C));
  await expect(box).toHaveValue('按这个方向做');
  await expect.poll(() => posted(C, 'labels').length, { timeout: 15_000 }).toBe(1);
  expect(posted(C, 'comments')).toHaveLength(1);
  await shot(page, '633-03-new-draft-kept');
  await app.close();
});

test('GitHub#633 (PR #638 code review round 2): left and come back to the tab before the client answered, new words typed there — the tab stays and says why, the new words stay, the first ones went out once', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);
  await row(page, A).click({ modifiers: ['Control'] });
  await expect(detail(page)).toHaveAttribute('data-key', K(A));
  await expect(detail(page).getByTestId('hand-back')).toBeEnabled({ timeout: 15_000 });
  await detail(page).getByTestId('reply-input').fill('按这个方向做');
  const gate = await holdAcceptance(page);
  await detail(page).getByTestId('hand-back').click();
  await expect.poll(() => gate.answered(), { timeout: 15_000 }).toBe(1);
  // away to the board and back: the tab's detail is mounted again from its kept draft
  await home(page).click();
  await expect(detail(page)).toHaveCount(0);
  await tab(page, A).click();
  await expect(detail(page)).toHaveAttribute('data-key', K(A));
  const box = detail(page).getByTestId('reply-input');
  await box.fill('另起一段新的话');
  await gate.release();
  // the operation really went out, once
  await expect.poll(() => posted(A, 'comments').length, { timeout: 15_000 }).toBe(1);
  await expect.poll(() => posted(A, 'labels').length, { timeout: 15_000 }).toBe(1);
  // the tab stays, in front, with its new words and the line saying why
  await expect(held(page)).toBeVisible({ timeout: 15_000 });
  await expect(held(page)).toHaveAttribute('data-mode', 'tab');
  await expect(held(page)).toContainText('已开始交给 agent');
  await expect(tab(page, A)).toHaveAttribute('data-front', 'yes');
  await expect(box).toHaveValue('另起一段新的话');
  await page.waitForTimeout(500);
  await expect(tab(page, A)).toHaveCount(1);
  expect(posted(A, 'comments')).toHaveLength(1);
  await app.close();
});

test('GitHub#633 (PR #638 code review round 2): left and come back to the tab before the client answered, nothing typed — the tab is put away and the words that went out do not come back', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page);
  await row(page, A).click({ modifiers: ['Control'] });
  await expect(detail(page).getByTestId('hand-back')).toBeEnabled({ timeout: 15_000 });
  await detail(page).getByTestId('reply-input').fill('按这个方向做');
  const gate = await holdAcceptance(page);
  await detail(page).getByTestId('hand-back').click();
  await expect.poll(() => gate.answered(), { timeout: 15_000 }).toBe(1);
  await home(page).click();
  await tab(page, A).click();
  await expect(detail(page)).toHaveAttribute('data-key', K(A));
  await gate.release();
  await expect.poll(() => posted(A, 'comments').length, { timeout: 15_000 }).toBe(1);
  await expect(tab(page, A)).toHaveCount(0, { timeout: 15_000 });
  await row(page, A).click({ modifiers: ['Control'] });
  await expect(detail(page)).toHaveAttribute('data-key', K(A));
  await expect(detail(page).getByTestId('reply-input')).toHaveValue('');
  expect(posted(A, 'comments')).toHaveLength(1);
  await app.close();
});

for (const previewState of ['shown', 'on its way'] as const) {
  test(`GitHub#633 (PR #638 code review round 3): back in the tab before the client answered, the sent reply's preview ${previewState} and a title being edited — the tab stays for the title, and the sent reply goes with everything hanging off it`, async () => {
    const app = await launchApp(env);
    const page = app.page;
    await signIn(page);
    await row(page, A).click({ modifiers: ['Control'] });
    await expect(detail(page).getByTestId('hand-back')).toBeEnabled({ timeout: 15_000 });
    await detail(page).getByTestId('reply-input').fill('按这个方向做');
    const gate = await holdAcceptance(page);
    await detail(page).getByTestId('hand-back').click();
    await expect.poll(() => gate.answered(), { timeout: 15_000 }).toBe(1);
    // away and back: the detail is mounted again from the kept draft, the sent words still in its box
    await home(page).click();
    await tab(page, A).click();
    await expect(detail(page)).toHaveAttribute('data-key', K(A));
    await expect(detail(page).getByTestId('reply-input')).toHaveValue('按这个方向做');
    const markdown = () => env.fake.log.filter((l) => l.method === 'POST' && l.path === '/api/markdown').length;
    const before = markdown();
    const release = previewState === 'on its way' ? env.fake.holdWhen((l) => l.method === 'POST' && l.path === '/api/markdown') : () => {};
    await detail(page).getByTestId('reply-preview-toggle').click();
    if (previewState === 'shown') await expect(detail(page).getByTestId('reply-preview')).toBeVisible({ timeout: 15_000 });
    // the preview request really went out (held back in the second case)
    await expect.poll(markdown, { timeout: 15_000 }).toBe(before + 1);
    // a title edit not saved yet: text not sent, so the tab must stay
    await detail(page).getByTestId('detail-edit-title').click();
    await page.getByTestId('edit-title-input').fill('改了一半的标题');
    await gate.release();
    release();
    await expect.poll(() => posted(A, 'comments').length, { timeout: 15_000 }).toBe(1);
    await expect(held(page)).toHaveCount(1, { timeout: 15_000 });
    await expect(held(page)).toContainText('已开始交给 agent');
    await expect(page.getByTestId('edit-title-input')).toHaveValue('改了一半的标题');
    await expect(detail(page).getByTestId('reply-input')).toHaveValue('');
    // a late preview answer does not bring it back either
    await page.waitForTimeout(800);
    await expect(detail(page).getByTestId('reply-preview')).toHaveCount(0);
    await expect(tab(page, A)).toHaveCount(1);
    expect(posted(A, 'comments')).toHaveLength(1);
    await app.close();
  });
}
