// GigleAI/cavil-loop#777: the same window at an iPhone's size (390×844) and an iPad's (1180×820), both with a
// touchscreen, and a desktop window made narrow. The real window (built with --test-bridge), the real back end
// behind the loopback bridge, the fake GitHub serving the cavil project recording; the fake shell says what an
// iOS shell says this device can do (bridge.ts `PHONE_CAPABILITIES`).
//
// What is checked is what a person does with a finger: every write is read back from the fake GitHub, never
// only from the window. The layout is told apart by the width alone (src/shared/layout.ts): the iPhone and a
// narrowed desktop window get the narrow layout, the iPad the wide one with the finger-sized controls.

import { test, expect, type Locator, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeGitHub } from '../fake-github/server';
import { findCopies, pullOf } from '../fake-github/writes';
import { launchApp, closeEngine, type AppEnv } from './bridge';
import { unfoldSettings } from './unfold';
import { NARROW_BELOW } from '../../src/shared/layout';
import { tapPlusExpectList, type PageRecord } from './plusRecord';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const screens = join(root, 'test-results', 'screens');
mkdirSync(screens, { recursive: true });

const ME = 'user-6';
const PROJECT_URL = 'https://github.com/orgs/GigleAI/projects/11';
/**
 * two open issues of ME in the recording; they get the pending label so 收件箱 lists them, and one label more:
 * 收件箱's 待我处理 leaves the pending label out of its cards (GitHub#841), and a card here still shows a label line
 */
const PENDING = [137, 139];
const PENDING_LABELS = () => [
  { name: 'pending/human', color: 'ededed' },
  { name: 'bug', color: 'd73a4a' },
];
const keyOf = (n: number) => `gigleai/cavil-loop#${n}`;

let env: AppEnv;
test.beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cavil-e2e-mobile-'));
  env = { fake: await startFakeGitHub({ viewer: ME }), userData: join(dir, 'userData'), cred: join(dir, 'cred'), opened: join(dir, 'opened.txt'), requests: join(dir, 'requests.txt') };
  for (const n of PENDING) {
    for (const r of env.fake.state.repos.get('gigleai/cavil-loop')!) if (r.number === n) r.labels = PENDING_LABELS();
    for (const p of env.fake.state.projects.get('org/gigleai/11')!) for (const node of p.items.nodes) if (node.content?.number === n) node.content.labels.nodes = PENDING_LABELS();
  }
});
test.afterEach(async () => {
  await env.fake.close();
});
test.afterAll(async () => {
  await closeEngine();
});

const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(screens, `${name}.png`) });
};
const writes = () => env.fake.writes().map((w) => [w.method === 'POST' && w.path === '/api/graphql' ? w.operation : w.method, w.path, w.body ?? w.variables] as const);
const layout = (page: Page) => page.getByTestId('app-root').getAttribute('data-layout');
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/**
 * A finger on the element for 700 ms, then lifted — `moveBy` pixels sideways first when given (a swipe, which
 * must not count as a long press). On Chromium this is the browser's own touch input (DevTools protocol):
 * the browser hit-tests every event itself, so the click that ends the press goes to whatever is under the
 * finger by then — the 移到… sheet's backdrop or one of its rows, as on a phone (PR #781 review round 1,
 * problem 1). Where that channel does not exist (WebKit) the same sequence is built from pointer events, and
 * the click is sent to the element the page itself finds under the finger at that moment, never to the card;
 * after a swipe no click is sent at all, as a browser sends none.
 */
async function longPress(page: Page, el: Locator, moveBy = 0) {
  await el.scrollIntoViewIfNeeded();
  const box = (await el.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + 12;
  if (page.context().browser()?.browserType().name() === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    if (moveBy) for (let i = 1; i <= 4; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (moveBy * i) / 4, y }] });
    await page.waitForTimeout(700);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
    return;
  }
  await page.evaluate(
    async ({ x, y, moveBy }) => {
      const at = (cx: number) => ({ clientX: cx, clientY: y, pointerType: 'touch', isPrimary: true, pointerId: 7, bubbles: true, cancelable: true, composed: true });
      const target = document.elementFromPoint(x, y)!;
      target.dispatchEvent(new PointerEvent('pointerdown', at(x)));
      if (moveBy) for (let i = 1; i <= 4; i++) target.dispatchEvent(new PointerEvent('pointermove', at(x + (moveBy * i) / 4)));
      await new Promise((r) => setTimeout(r, 700));
      const end = x + moveBy;
      (document.elementFromPoint(end, y) ?? target).dispatchEvent(new PointerEvent('pointerup', at(end)));
      // only a finger held still ends in a click: a browser sends none after a swipe (sending one here opened the
      // card's detail, and the long press that followed landed on the detail)
      if (!moveBy) (document.elementFromPoint(end, y) ?? target).dispatchEvent(new MouseEvent('click', { clientX: end, clientY: y, bubbles: true, cancelable: true, detail: 1 }));
    },
    { x, y, moveBy },
  );
}

/**
 * PR #781 review round 2: a box that measures 44 × 44 is no use when part of it belongs to something else. For
 * every control fully on screen (and not cut off by a scrolling box), five points — the centre and each corner
 * 2 px in — are hit-tested the way a tap is: the control that point reaches must be that control itself. A
 * point that reaches another control, or a card's own body (a tap there opens the card), is listed as
 * "control @x,y → what it reached". A point under a layer drawn over the page on purpose is not a conflict.
 */
const hitConflicts = (page: Page) =>
  page.evaluate(() => {
    const CONTROL = 'button, a[href], input, select, textarea, [role="tab"]';
    const name = (e: Element | null) => (e ? (e.getAttribute('data-testid') ?? `${e.tagName.toLowerCase()}.${(e.getAttribute('class') ?? '').split(' ')[0]}`) : 'nothing');
    const out: string[] = [];
    for (const el of document.querySelectorAll(CONTROL)) {
      const r = el.getBoundingClientRect();
      if (r.width < 6 || r.height < 6 || getComputedStyle(el).visibility === 'hidden') continue;
      // fully on screen and inside every box that clips it (columns and lists scroll)
      let shown = r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
      for (let a = el.parentElement; shown && a; a = a.parentElement) {
        const st = getComputedStyle(a);
        if (st.overflowX === 'visible' && st.overflowY === 'visible') continue;
        const c = a.getBoundingClientRect();
        shown = r.left >= c.left - 0.5 && r.right <= c.right + 0.5 && r.top >= c.top - 0.5 && r.bottom <= c.bottom + 0.5;
      }
      if (!shown) continue;
      const pts = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 2, r.top + 2], [r.right - 2, r.top + 2], [r.left + 2, r.bottom - 2], [r.right - 2, r.bottom - 2]];
      for (const [x, y] of pts) {
        const hit = document.elementFromPoint(x, y);
        const owner = hit?.closest(CONTROL) ?? null;
        if (owner === el) continue;
        // a layer drawn over the page on purpose (a detail panel, a sheet, a dialog, the notices) covers what is under it
        const layer = hit?.closest('.detail.floating, .sheet-backdrop, .modal-back, [data-testid="notice-area"]');
        if (layer && !layer.contains(el)) continue;
        // reached no control: only a card's body is an action of its own (it opens the card)
        if (!owner && !hit?.closest('[data-testid="card"]')) continue;
        out.push(`${name(el)} @${Math.round(x)},${Math.round(y)} → ${name(owner ?? hit?.closest('[data-testid="card"]') ?? null)}`);
      }
    }
    return out;
  });

/** every button on screen whose own box is smaller than 44 × 44 (the touch target size), as "test id or class: w×h" */
const smallButtons = (page: Page) =>
  page.$$eval('button', (bs) =>
    bs
      .filter((b) => {
        const r = b.getBoundingClientRect();
        const st = getComputedStyle(b);
        return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && r.bottom > 0 && r.top < innerHeight && (r.width < 43.5 || r.height < 43.5);
      })
      .map((b) => `${b.getAttribute('data-testid') ?? b.className}: ${Math.round(b.getBoundingClientRect().width)}×${Math.round(b.getBoundingClientRect().height)}`),
  );

/** sign in and add the two sources; `nav`: the narrow layout's bottom bar instead of the top row's ⚙ and 返回看板 */
async function signIn(page: Page, nav: boolean, touch = true) {
  const press = (l: Locator) => (touch ? l.tap() : l.click());
  await page.getByTestId('oauth-settings-toggle').click();
  await page.getByTestId('client-id').fill(env.fake.state.oauthClientId);
  await page.getByTestId('save-client-id').click();
  await page.getByTestId('start-login').click();
  await expect(page.getByTestId('user-code')).toBeVisible();
  env.fake.resolveGrant('approved');
  await expect(page.getByTestId('board')).toBeVisible({ timeout: 15_000 });
  await press(nav ? page.getByTestId('narrow-nav-settings') : page.getByTestId('open-settings'));
  await unfoldSettings(page);
  for (const s of [PROJECT_URL, 'GigleAI/cavil-loop']) {
    await page.getByTestId('source-input').fill(s);
    await press(page.getByTestId('source-add'));
  }
}

/**
 * GitHub#898: the card is where it stays. While the first sync runs, the repository may land before the project:
 * the card is then on screen in the 「未上板」 column, its 「＋」 below the window's edge, and moves to its status
 * column later — a finger put down by coordinates misses it, and nothing is read.
 */
async function cardSettled(page: Page, card: Locator) {
  await expect(page.locator('[data-testid="column"][data-key^="status:"]').filter({ has: card })).toHaveCount(1, { timeout: 30_000 });
  await expect(page.getByTestId('refresh')).toHaveAttribute('data-syncing', 'no', { timeout: 30_000 });
}

test('GitHub#777 iPhone: 收件箱 → 详情 → 回复 → 交给 agent → 看板换列 → 长按移列, the narrow layout throughout; Settings leave out what a phone cannot do', async () => {
  const app = await launchApp(env, { device: 'iphone' });
  const page = app.page;
  expect(await page.evaluate(() => [window.innerWidth, window.innerHeight])).toEqual([390, 844]);
  await expect.poll(() => layout(page)).toBe('narrow');
  await signIn(page, true);

  // ---- Settings on a phone: no local daemon, no remote daemon, no updates, no launch at login; the rest is there ----
  await expect(page.getByTestId('settings')).toBeVisible();
  await expect(page.getByTestId('language-settings')).toBeVisible();
  await expect(page.getByTestId('pending-settings')).toBeVisible();
  for (const id of ['set-daemon', 'set-remote', 'set-update']) await expect(page.locator(`#${id}`)).toHaveCount(0);
  await expect(page.getByTestId('launch-at-login')).toHaveCount(0);
  // GitHub#779: what a phone has instead — the background reminder, on by default, kept when switched off
  const bgSwitch = page.getByTestId('background-refresh');
  await expect(bgSwitch).toBeChecked();
  await bgSwitch.click();
  await expect(bgSwitch).not.toBeChecked();
  await bgSwitch.click();
  await expect(bgSwitch).toBeChecked();
  expect(await smallButtons(page)).toEqual([]);
  expect(await hitConflicts(page)).toEqual([]);
  await expect(page.getByTestId('narrow-nav-settings')).toHaveAttribute('aria-current', 'page');
  expect(await noSideScroll(page)).toBe(true);
  await shot(page, 'mobile-01-iphone-settings');

  // ---- 收件箱: the bottom bar's first entry; its number is what waits on me ----
  await page.getByTestId('narrow-nav-inbox').tap();
  await expect(page.getByTestId('narrow-title')).toHaveText('收件箱');
  for (const n of PENDING) await expect(page.locator(`[data-testid="row"][data-key="${keyOf(n)}"]`)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('narrow-nav-inbox-count')).toHaveText(String(PENDING.length));
  // a row is a card as wide as the screen, minus the margins (no table running off the side)
  const rowBox = (await page.locator(`[data-testid="row"][data-key="${keyOf(PENDING[0])}"]`).boundingBox())!;
  expect(rowBox.x).toBeGreaterThanOrEqual(0);
  expect(rowBox.x + rowBox.width).toBeLessThanOrEqual(390);
  expect(await noSideScroll(page)).toBe(true);
  expect(await smallButtons(page)).toEqual([]);
  expect(await hitConflicts(page)).toEqual([]);
  await shot(page, 'mobile-02-iphone-inbox');

  // ---- 详情: covers the window, 「‹」 back; the bottom bar steps aside ----
  await page.locator(`[data-testid="row"][data-key="${keyOf(PENDING[0])}"] [data-testid="title-cell"]`).tap();
  const detail = page.getByTestId('detail');
  await expect(detail).toBeVisible();
  const dBox = (await detail.boundingBox())!;
  expect([dBox.x, dBox.width]).toEqual([0, 390]);
  await expect(page.getByTestId('narrow-nav')).toHaveCount(0);
  await expect(detail.getByTestId('narrow-back')).toBeVisible();
  // the less used buttons are in 「更多」, the two hand-overs and 发送 stay
  await expect(detail.getByTestId('hand-back')).toBeVisible({ timeout: 15_000 });
  await expect(detail.getByTestId('reply-send')).toBeVisible();
  await expect(detail.getByTestId('close-issue')).toHaveCount(0);
  await detail.getByTestId('detail-more').tap();
  const sheet = page.getByTestId('detail-more-sheet');
  await expect(sheet.getByTestId('close-issue')).toBeVisible();
  await expect(sheet.getByTestId('reply-preview-toggle')).toBeVisible();
  await expect(sheet.getByTestId('detail-more-web')).toBeVisible();
  await shot(page, 'mobile-03-iphone-more');
  await sheet.getByTestId('detail-more-cancel').tap();
  await expect(sheet).toHaveCount(0);
  // the reply box sits at the bottom of the screen
  const replyBox = (await detail.getByTestId('reply').boundingBox())!;
  expect(replyBox.y + replyBox.height).toBeGreaterThan(844 - 4);
  expect(await smallButtons(page)).toEqual([]);
  expect(await hitConflicts(page)).toEqual([]);
  await shot(page, 'mobile-04-iphone-detail');

  // ---- 回复: the comment reaches GitHub ----
  let from = writes().length;
  await detail.getByTestId('reply-input').fill('手机上看过了');
  await detail.getByTestId('reply-send').tap();
  await expect.poll(() => writes().slice(from)).toContainEqual(['POST', `/api/repos/GigleAI/cavil-loop/issues/${PENDING[0]}/comments`, { body: '手机上看过了' }]);

  // ---- 交给 agent: 「继续」 then the labels, on GitHub; the detail puts itself away ----
  from = writes().length;
  await detail.getByTestId('hand-back').tap();
  await expect.poll(() => writes().slice(from).map((w) => `${w[0]} ${w[1]}`)).toEqual(
    expect.arrayContaining([`POST /api/repos/GigleAI/cavil-loop/issues/${PENDING[0]}/comments`, `POST /api/repos/GigleAI/cavil-loop/issues/${PENDING[0]}/labels`]),
  );
  await expect.poll(() => (env.fake.state.repos.get('gigleai/cavil-loop')!.find((r: any) => r.number === PENDING[0])?.labels ?? []).map((l: any) => l.name)).toContain('pending/agent');
  await expect(page.getByTestId('detail')).toHaveCount(0);
  await expect(page.getByTestId('narrow-nav')).toBeVisible();

  // ---- 「‹」 goes back from a detail ----
  await page.locator(`[data-testid="row"][data-key="${keyOf(PENDING[1])}"] [data-testid="title-cell"]`).tap();
  await expect(page.getByTestId('detail')).toBeVisible();
  await page.getByTestId('narrow-back').tap();
  await expect(page.getByTestId('detail')).toHaveCount(0);

  // ---- 看板: one column at a time; the chips switch columns ----
  await page.getByTestId('narrow-nav-board').tap();
  await expect(page.getByTestId('narrow-title')).toHaveText('看板');
  // by Status: several columns whatever today's date (the recording's iterations may all have ended)
  await page.getByTestId('narrow-more').tap();
  await page.getByTestId('mode').selectOption('status');
  await page.getByTestId('narrow-more').tap();
  const chips = page.getByTestId('column-chip');
  await expect(chips.first()).toBeVisible({ timeout: 15_000 });
  expect(await chips.count()).toBeGreaterThan(1);
  const firstCol = page.locator('[data-testid="column"]').first();
  const cBox = (await firstCol.boundingBox())!;
  expect(Math.round(cBox.width)).toBe(390);
  // a column other than the first that has cards (its chip says how many)
  const counts = await chips.locator('.count').allTextContents();
  const at = counts.findIndex((n, i) => i > 0 && Number(n) > 0);
  expect(at).toBeGreaterThan(0);
  const second = chips.nth(at);
  const secondKey = (await second.getAttribute('data-key'))!;
  await second.tap();
  await expect(second).toHaveAttribute('aria-selected', 'true');
  await expect.poll(async () => Math.round((await page.locator(`[data-testid="column"][data-key="${secondKey}"]`).boundingBox())!.x)).toBe(0);
  // the view bar is behind 「⋯」
  await expect(page.getByTestId('vbar')).toBeHidden();
  await page.getByTestId('narrow-more').tap();
  await expect(page.getByTestId('vbar')).toBeVisible();
  await expect(page.getByTestId('mode')).toHaveValue('status');
  await page.getByTestId('narrow-more').tap();
  await expect(page.getByTestId('vbar')).toBeHidden();
  expect(await noSideScroll(page)).toBe(true);
  expect(await smallButtons(page)).toEqual([]);
  expect(await hitConflicts(page)).toEqual([]);
  await shot(page, 'mobile-05-iphone-board');

  // ---- 长按移列: a finger held on a card opens 「移到…」; picking a column writes it to GitHub ----
  const card = page.locator(`[data-testid="column"][data-key="${secondKey}"] [data-testid="card"]:not([data-carried])`).first();
  await expect(card).toBeVisible();
  const cardKey = (await card.getAttribute('data-key'))!;
  const move = page.getByTestId('move-sheet');
  const beforePress = writes().length;
  // a finger that moves while held is a swipe, not a long press: no sheet (the same card held still opens it, below)
  await longPress(page, card, 60);
  await page.waitForTimeout(300);
  await expect(move).toHaveCount(0);
  // held still, then lifted: the sheet opens and stays after the finger is lifted (the lift's click picks nothing, closes nothing)
  await longPress(page, card);
  await page.waitForTimeout(300);
  await expect(move).toBeVisible();
  // nothing was written by the presses and the lift
  expect(writes().length).toBe(beforePress);
  // a tap on the backdrop puts it away; a second long press brings it back
  await page.touchscreen.tap(195, 40);
  await expect(move).toHaveCount(0);
  await longPress(page, card);
  await page.waitForTimeout(300);
  await expect(move).toBeVisible();
  await expect(move).toHaveAttribute('data-key', cardKey);
  // the long press opened nothing else
  await expect(page.getByTestId('detail')).toHaveCount(0);
  await expect(move.locator(`[data-testid="move-to"][data-key="${secondKey}"]`)).toBeDisabled();
  await shot(page, 'mobile-06-iphone-move');
  const target = move.locator('[data-testid="move-to"]:not([disabled])').first();
  const targetKey = (await target.getAttribute('data-key'))!;
  from = writes().length;
  await target.tap();
  await expect(move).toHaveCount(0);
  await expect.poll(() => writes().slice(from).length, { timeout: 15_000 }).toBeGreaterThan(0);
  await expect(page.locator(`[data-testid="column"][data-key="${targetKey}"] [data-testid="card"][data-key="${cardKey}"]`)).toHaveCount(1);
  await app.close();
});

test('GitHub#777 iPad: the wide layout with finger-sized controls; a tap opens, 交给 agent writes, a long press moves a card', async () => {
  const app = await launchApp(env, { device: 'ipad' });
  const page = app.page;
  await expect.poll(() => layout(page)).toBe('wide');
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
  await signIn(page, false);
  await page.getByTestId('back').tap();
  await expect(page.getByTestId('narrow-nav')).toHaveCount(0);
  await page.locator('[data-testid="layout"] button[data-value="board"]').tap();
  await page.getByTestId('mode').selectOption('status');
  const card = page.locator(`[data-testid="card"][data-key="${keyOf(PENDING[0])}"]`).first();
  await expect(card).toBeVisible({ timeout: 15_000 });
  await cardSettled(page, card);
  // finger-sized: every button on screen — the label marks on the cards too, shown without hovering — at least 44 × 44
  await expect(card.locator('.label-plus')).toBeVisible();
  await expect(card.locator('.label-x').first()).toBeVisible();
  expect(await page.locator('button').count()).toBeGreaterThan(20);
  expect(await smallButtons(page)).toEqual([]);
  expect(await hitConflicts(page)).toEqual([]);
  // the chip stays shorter than the marks' 44 box (the box reaches into the gaps around it, never over a neighbour)
  const chip = (await card.locator('.label').first().boundingBox())!;
  expect(chip.height).toBeLessThan(44);
  // a tap 2 px inside the corner of ＋ opens the label picker and writes nothing; it never reaches the × beside it
  // (GitHub#856: when the list does not come, the error says what the moment of the tap looked like)
  let beforeTap = writes().length;
  await tapPlusExpectList(page, card, env.fake, 'GigleAI/cavil-loop');
  await page.waitForTimeout(500);
  expect(writes().slice(beforeTap)).toEqual([]);
  await expect(page.getByTestId('detail')).toHaveCount(0);
  await card.getByTestId('card-label-add-select').evaluate((e) => (e as HTMLSelectElement).blur());
  await expect(card.getByTestId('card-label-add')).toBeVisible();
  // a tap 2 px inside the opposite corner of × (on another card, so this one keeps its pending label) removes exactly that label
  const xCard = page
    .locator('[data-testid="card"]:not([data-carried])')
    .filter({ has: page.getByTestId('card-label-remove') })
    .filter({ hasNot: page.locator(`[data-testid="card-title"][href$="/${PENDING[0]}"], [data-testid="card-title"][href$="/${PENDING[1]}"]`) })
    .first();
  const x = xCard.getByTestId('card-label-remove').first();
  await x.scrollIntoViewIfNeeded();
  const xLabel = (await x.getAttribute('data-label'))!;
  const xNum = (await xCard.getAttribute('data-key'))!.split('#')[1];
  expect(PENDING.map(String)).not.toContain(xNum);
  const xBox = (await x.boundingBox())!;
  beforeTap = writes().length;
  await page.touchscreen.tap(xBox.x + xBox.width - 2, xBox.y + xBox.height - 2);
  await expect.poll(() => writes().slice(beforeTap).map((w) => `${w[0]} ${w[1]}`)).toEqual([`DELETE /api/repos/GigleAI/cavil-loop/issues/${xNum}/labels/${encodeURIComponent(xLabel)}`]);
  await expect(xCard.getByTestId('card-label-add-select')).toHaveCount(0);
  await expect(page.getByTestId('detail')).toHaveCount(0);
  await shot(page, 'mobile-07-ipad-board');

  // a tap opens the panel; 交给 agent reaches GitHub
  await card.locator('[data-testid="card-title"]').tap();
  const detail = page.getByTestId('detail');
  await expect(detail.getByTestId('hand-back')).toBeVisible({ timeout: 15_000 });
  await expect(detail.getByTestId('close-issue')).toBeVisible();
  expect(await smallButtons(page)).toEqual([]);
  expect(await hitConflicts(page)).toEqual([]);
  const from = writes().length;
  await detail.getByTestId('hand-back').tap();
  await expect.poll(() => writes().slice(from).map((w) => `${w[0]} ${w[1]}`)).toContain(`POST /api/repos/GigleAI/cavil-loop/issues/${PENDING[0]}/labels`);
  await expect(page.getByTestId('detail')).toHaveCount(0);

  // a long press moves a card
  const other = page.locator(`[data-testid="card"][data-key="${keyOf(PENDING[1])}"]`).first();
  const fromCol = (await other.locator('xpath=ancestor::*[@data-testid="column"][1]').getAttribute('data-key'))!;
  // the hand-over's writes (comment, add, remove) all landed first, so whatever comes after is the press's own
  await expect.poll(() => writes().slice(from).map((w) => `${w[0]} ${w[1]}`)).toContain(`DELETE /api/repos/GigleAI/cavil-loop/issues/${PENDING[0]}/labels/pending%2Fhuman`);
  const beforePress = writes().length;
  await longPress(page, other);
  const move = page.getByTestId('move-sheet');
  // still there after the finger is lifted, nothing picked
  await page.waitForTimeout(300);
  await expect(move).toBeVisible();
  expect(writes().length).toBe(beforePress);
  await expect(move.locator(`[data-testid="move-to"][data-key="${fromCol}"]`)).toBeDisabled();
  await shot(page, 'mobile-08-ipad-move');
  const target = move.locator('[data-testid="move-to"]:not([disabled])').first();
  const targetKey = (await target.getAttribute('data-key'))!;
  const before = writes().length;
  await target.tap();
  await expect.poll(() => writes().slice(before).length, { timeout: 15_000 }).toBeGreaterThan(0);
  await expect(page.locator(`[data-testid="column"][data-key="${targetKey}"] [data-testid="card"][data-key="${keyOf(PENDING[1])}"]`)).toHaveCount(1);
  await app.close();
});

test('GitHub#777 desktop: a window made narrower than the narrow layout\'s edge switches to it and back; the right-click menu has 「移到…」 too', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page, false, false);
  await page.getByTestId('back').click();
  await page.locator('[data-testid="layout"] button[data-value="board"]').click();
  await page.getByTestId('mode').selectOption('status');
  await expect(page.locator(`[data-testid="card"][data-key="${keyOf(PENDING[0])}"]`).first()).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => layout(page)).toBe('wide');
  // one pixel below the edge: narrow; at the edge: wide (the rule's own number, src/shared/layout.ts)
  await page.setViewportSize({ width: NARROW_BELOW - 1, height: 800 });
  await expect.poll(() => layout(page)).toBe('narrow');
  await expect(page.getByTestId('narrow-nav')).toBeVisible();
  await expect(page.getByTestId('column-chips')).toBeVisible();
  // the settings page is still a tap away, from the bottom bar
  await page.getByTestId('narrow-nav-settings').click();
  await expect(page.getByTestId('settings')).toBeVisible();
  // the desktop still has its daemon sections (no list from this fake shell: as before)
  await expect(page.locator('#set-daemon')).toHaveCount(1);
  await page.getByTestId('narrow-nav-board').click();
  await page.setViewportSize({ width: NARROW_BELOW, height: 800 });
  await expect.poll(() => layout(page)).toBe('wide');
  await expect(page.getByTestId('narrow-nav')).toHaveCount(0);
  await expect(page.getByTestId('column-chips')).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });

  // 「移到…」 from the right-click menu: the same sheet, the same write as a drop
  const card = page.locator(`[data-testid="card"][data-key="${keyOf(PENDING[1])}"]`).first();
  await card.click({ button: 'right' });
  await page.getByTestId('open-menu-move').click();
  const move = page.getByTestId('move-sheet');
  await expect(move).toBeVisible();
  const target = move.locator('[data-testid="move-to"]:not([disabled])').first();
  const targetKey = (await target.getAttribute('data-key'))!;
  const before = writes().length;
  await target.click();
  await expect.poll(() => writes().slice(before).length, { timeout: 15_000 }).toBeGreaterThan(0);
  await expect(page.locator(`[data-testid="column"][data-key="${targetKey}"] [data-testid="card"][data-key="${keyOf(PENDING[1])}"]`)).toHaveCount(1);
  await app.close();
});

// ---- GitHub#800: a phone's cards, labels and detail made smaller; no zoom, no sideways scroll; the reply buttons on screen ----

/** fully inside the visible window, and a tap at its centre reaches it (not something laid over it) */
const onScreen = (l: Locator) =>
  l.evaluate((e) => {
    const r = e.getBoundingClientRect();
    const h = window.visualViewport?.height ?? innerHeight;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), shown: r.top >= 0 && r.bottom <= h + 0.5 && r.left >= 0 && r.right <= innerWidth + 0.5, hit: hit === e || e.contains(hit) };
  });
const fontPx = (l: Locator) => l.evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
const closes = (n: number) => env.fake.log.filter((l: any) => l.method === 'PATCH' && l.path.endsWith(`/repos/GigleAI/cavil-loop/issues/${n}`)).map((l: any) => l.status);

/** close the item the detail shows while the repository is read-only for the account: GitHub refuses, a notice says so */
async function refusedClose(page: Page, n: number, viaMore: boolean) {
  const d = page.getByTestId('detail');
  await expect(d).toHaveAttribute('data-key', keyOf(n));
  await expect(d.getByTestId(viaMore ? 'detail-more' : 'close-issue')).toBeEnabled({ timeout: 15_000 });
  env.fake.state.w.readOnlyRepos.add('gigleai/cavil-loop');
  if (viaMore) await d.getByTestId('detail-more').tap();
  await page.getByTestId('close-issue').tap();
  await page.getByTestId('confirm-ok').tap();
  await expect.poll(() => closes(n), { timeout: 15_000 }).toEqual([403]);
  env.fake.state.w.readOnlyRepos.delete('gigleai/cavil-loop');
}

/**
 * GitHub#898: on a touchscreen the empty reply box is one line and names no key, grows with its text and comes back;
 * the dashed pill of a button with words goes around all of them (it was drawn through "+ 指派").
 */
async function touchReplyBox(detail: Locator) {
  const box = detail.getByTestId('reply-input');
  const height = () => box.evaluate((el) => el.getBoundingClientRect().height);
  await expect(box).toHaveAttribute('placeholder', '回复（支持 markdown）');
  const empty = await height();
  // one 16-point line and the padding: a second line would not fit
  const { line, pad } = await box.evaluate((el) => ({ line: parseFloat(getComputedStyle(el).fontSize), pad: parseFloat(getComputedStyle(el).paddingTop) * 2 }));
  expect(empty).toBeGreaterThanOrEqual(line + pad);
  expect(empty).toBeLessThan(2 * line + pad);
  await box.fill('一\n二\n三');
  expect(await height()).toBeGreaterThan(empty + line * 1.5);
  expect(await box.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  await box.fill('');
  expect(await height()).toBe(empty);
}
const pillAroundWords = (button: Locator) =>
  button.evaluate((b) => {
    const r = b.getBoundingClientRect();
    const p = getComputedStyle(b, '::before');
    const range = document.createRange();
    range.selectNodeContents(b.firstChild!);
    const words = range.getBoundingClientRect();
    const left = r.left + parseFloat(p.left);
    const right = r.right - parseFloat(p.right);
    return { text: b.firstChild!.textContent, drawn: p.borderTopStyle, around: left < words.left && right > words.right };
  });

test('GitHub#800 iPhone: three-line cards with small labels, no zoom or sideways scroll, 16-point text boxes, a one-line detail head and folded fields, one notice, the reply buttons always on screen', async () => {
  const app = await launchApp(env, { device: 'iphone' });
  const page = app.page;
  await expect.poll(() => layout(page)).toBe('narrow');
  // the page declares no zoom and the whole screen (the home indicator / status bar are kept clear by the stylesheet)
  const vp = (await page.locator('meta[name="viewport"]').getAttribute('content'))!;
  for (const part of ['maximum-scale=1', 'user-scalable=no', 'viewport-fit=cover']) expect(vp).toContain(part);
  await signIn(page, true);
  // a text box on a touchscreen is 16 points (iOS zooms into a smaller one)
  expect(await fontPx(page.getByTestId('source-input'))).toBeGreaterThanOrEqual(16);

  // ---- 收件箱: each card is the title, then its labels, then one small line of the rest ----
  await page.getByTestId('narrow-nav-inbox').tap();
  for (const n of PENDING) await expect(page.locator(`[data-testid="row"][data-key="${keyOf(n)}"]`)).toBeVisible({ timeout: 15_000 });
  for (const n of PENDING) {
    const row = page.locator(`[data-testid="row"][data-key="${keyOf(n)}"]`);
    const cells = await row.evaluate((tr) =>
      [...tr.children].map((td) => {
        const r = td.getBoundingClientRect();
        return { cls: td.className.split(' ')[0], shown: r.width > 0 && r.height > 0, top: r.top, bottom: r.bottom };
      }),
    );
    const shown = cells.filter((c) => c.shown);
    const title = shown.find((c) => c.cls === 'title-cell')!;
    const labels = shown.find((c) => c.cls === 'col-labels')!;
    const rest = shown.filter((c) => c !== title && c !== labels);
    // no row number, no repository column (the title's ref names it)
    expect(shown.map((c) => c.cls)).not.toContain('row-no');
    expect(shown.map((c) => c.cls)).not.toContain('col-repo');
    expect(labels.top).toBeGreaterThanOrEqual(title.bottom - 0.5);
    expect(rest.length).toBeGreaterThan(0);
    for (const c of rest) {
      expect(c.top).toBeGreaterThanOrEqual(labels.bottom - 0.5);
      expect(Math.abs(c.top - rest[0].top)).toBeLessThan(4);
    }
    // the label is a word, not a 32-point touch target (it has no × here)
    expect((await row.locator('.label').first().boundingBox())!.height).toBeLessThanOrEqual(24);
  }
  // the card with a two-line title: 183 points before GitHub#800 (the design's measurement), now within 130
  const second = (await page.locator(`[data-testid="row"][data-key="${keyOf(PENDING[1])}"]`).boundingBox())!;
  expect(second.height).toBeLessThanOrEqual(130);
  // the fold arrow is big enough to see
  expect(await fontPx(page.getByTestId('group-toggle').first())).toBeGreaterThanOrEqual(20);
  // 收件箱's line is one line, cut short; a tap shows it whole
  const line = page.getByTestId('list-line');
  await expect(line).toHaveAttribute('data-whole', 'no');
  const oneLine = (await line.boundingBox())!.height;
  await line.tap();
  await expect(line).not.toHaveAttribute('data-whole', 'no');
  expect((await line.boundingBox())!.height).toBeGreaterThan(oneLine);
  expect(await noSideScroll(page)).toBe(true);
  expect(await smallButtons(page)).toEqual([]);
  expect(await hitConflicts(page)).toEqual([]);
  await shot(page, 'mobile-800-01-iphone-inbox');

  // ---- 详情: the head is one line; the fields are one summary line until tapped ----
  await page.locator(`[data-testid="row"][data-key="${keyOf(PENDING[0])}"] [data-testid="title-cell"]`).tap();
  const detail = page.getByTestId('detail');
  await expect(detail.getByTestId('hand-back')).toBeVisible({ timeout: 15_000 });
  for (const id of ['detail-open-web', 'fields-toggle', 'detail-refresh']) await expect(detail.getByTestId(id)).toHaveCount(0);
  expect((await detail.locator('.detail-head').boundingBox())!.height).toBeLessThanOrEqual(56);
  await expect(detail.getByTestId('detail-fields')).toHaveCount(0);
  const summary = detail.getByTestId('fields-summary');
  await expect(summary).toContainText('pending/human');
  expect(await fontPx(detail.getByTestId('reply-input'))).toBeGreaterThanOrEqual(16);
  expect(await noSideScroll(page)).toBe(true);
  expect(await smallButtons(page)).toEqual([]);
  expect(await hitConflicts(page)).toEqual([]);
  await shot(page, 'mobile-800-02-iphone-detail');
  await touchReplyBox(detail);
  expect(await pillAroundWords(detail.getByTestId('assignee-edit'))).toEqual({ text: expect.stringMatching(/指派|负责人/), drawn: 'dashed', around: true });
  // the three buttons from the head are in 「更多」
  await detail.getByTestId('detail-more').tap();
  const sheet = page.getByTestId('detail-more-sheet');
  await expect(sheet.getByTestId('detail-more-web')).toBeVisible();
  await expect(sheet.getByTestId('detail-more-fields')).toBeVisible();
  const reads = env.fake.log.length;
  await sheet.getByTestId('detail-more-refresh').tap();
  await expect(sheet).toHaveCount(0);
  // it reads the item again
  await expect.poll(() => env.fake.log.length).toBeGreaterThan(reads);
  // a tap on the summary unfolds the fields; a label is removed from there, on GitHub
  await summary.tap();
  const fields = detail.getByTestId('detail-fields');
  await expect(fields).toBeVisible();
  await expect(detail.getByTestId('fields-summary')).toHaveCount(0);
  await expect.poll(() => pillAroundWords(fields.getByTestId('label-add'))).toEqual({ text: '+ 加标签', drawn: 'dashed', around: true });
  expect(await smallButtons(page)).toEqual([]);
  expect(await hitConflicts(page)).toEqual([]);
  let from = writes().length;
  await fields.locator('[data-testid="label-remove"][data-label="pending/human"]').tap();
  await expect.poll(() => writes().slice(from).map((w) => `${w[0]} ${w[1]}`)).toContain(`DELETE /api/repos/GigleAI/cavil-loop/issues/${PENDING[0]}/labels/pending%2Fhuman`);
  // folded again from 「更多」
  await detail.getByTestId('detail-more').tap();
  await page.getByTestId('detail-more-fields').tap();
  await expect(detail.getByTestId('detail-fields')).toHaveCount(0);

  // ---- notices: on a phone one shows, the rest behind 「还有 N 条」; the reply buttons stay on screen ----
  await refusedClose(page, PENDING[0], true);
  await page.getByTestId('narrow-back').tap();
  await page.locator(`[data-testid="row"][data-key="${keyOf(PENDING[1])}"] [data-testid="title-cell"]`).tap();
  await refusedClose(page, PENDING[1], true);
  const area = page.getByTestId('notice-area');
  await expect(area).toHaveAttribute('data-count', '2');
  await expect(area.getByTestId('op-notice')).toHaveCount(1);
  await expect(area.getByTestId('notice-more')).toHaveAttribute('data-more', '1');
  for (const id of ['reply-send', 'hand-back']) expect(await onScreen(detail.getByTestId(id))).toMatchObject({ shown: true, hit: true });
  // the fields unfolded and the keyboard up (the visible window 500 points tall): still on screen
  await detail.getByTestId('fields-summary').tap();
  await expect(detail.getByTestId('detail-fields')).toBeVisible();
  await detail.getByTestId('reply-input').tap();
  await page.setViewportSize({ width: 390, height: 500 });
  for (const id of ['reply-send', 'hand-back']) await expect.poll(() => onScreen(detail.getByTestId(id))).toMatchObject({ shown: true, hit: true });
  expect(await noSideScroll(page)).toBe(true);
  await shot(page, 'mobile-800-03-iphone-notice-keyboard');
  // GitHub#898: with the keyboard up there is no room to spare, and typed lines still show
  await touchReplyBox(detail);
  // and a tap there does its work on GitHub
  from = writes().length;
  await detail.getByTestId('hand-back').tap();
  await expect.poll(() => writes().slice(from).map((w) => `${w[0]} ${w[1]}`)).toContain(`POST /api/repos/GigleAI/cavil-loop/issues/${PENDING[1]}/labels`);
  await page.setViewportSize({ width: 390, height: 844 });

  // ---- 看板: a card's labels are only shown (no × / ＋ on a phone) ----
  await page.getByTestId('narrow-nav-board').tap();
  await expect(page.locator('[data-testid="card"]').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-testid="card"] .label').first()).toBeVisible();
  await expect(page.getByTestId('card-label-remove')).toHaveCount(0);
  await expect(page.getByTestId('card-label-add')).toHaveCount(0);
  expect((await page.locator('[data-testid="card"] .label').first().boundingBox())!.height).toBeLessThanOrEqual(24);
  expect(await noSideScroll(page)).toBe(true);
  await shot(page, 'mobile-800-04-iphone-board');
  await app.close();
});

// ---- GitHub#913: on a phone the discussion has at least half the screen, whatever the board or the PR holds ----

/** PR 146 of the recording, open, waiting for ME, two comments, with or without a conflict */
function openPr(conflict: boolean) {
  const st = env.fake.state;
  // full-width characters are as wide in every font, so these are three lines on any machine
  const title = '手机上打开一个标题比较长的合并请求时讨论区仍然要占到屏幕的一半以上不能被标题挤得只剩下一小条';
  for (const r of st.repos.get('gigleai/cavil-loop')!) if (r.number === 146) Object.assign(r, { title, state: 'open', labels: PENDING_LABELS(), pull_request: { ...r.pull_request, merged_at: null } });
  for (const p of st.projects.get('org/gigleai/11')!)
    for (const n of p.items.nodes)
      if (n.content?.number === 146) {
        Object.assign(n.content, { title, state: 'OPEN', merged: false });
        n.content.labels.nodes = PENDING_LABELS();
      }
  st.w.comments.set(
    'gigleai/cavil-loop#146',
    [1, 2].map((i) => ({ id: `C_913_${i}`, url: `https://github.com/GigleAI/cavil-loop/pull/146#c${i}`, createdAt: `2026-11-0${i}T01:00:00Z`, bodyHTML: '', author: { login: 'user-2' }, body: `## 第 ${i} 条\n\n${'这一版把登录之后的几项都接上了。\n\n'.repeat(12)}` })),
  );
  Object.assign(pullOf(st, findCopies(st, 'GigleAI/cavil-loop', 146)!), conflict ? { mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' } : { mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' });
}
/** the discussion's height on screen: down to the reply card laid over it, inside the window */
const discussion = (page: Page) =>
  page.evaluate(() => {
    const t = document.querySelector('.detail > .timeline')!.getBoundingClientRect();
    const r = document.querySelector('.detail > .reply')!.getBoundingClientRect();
    return Math.min(t.bottom, r.top, innerHeight) - Math.max(t.top, 0);
  });
const heightOf = (l: Locator) => l.evaluate((e) => e.getBoundingClientRect().height);
const openPr146 = async (page: Page) => {
  await page.locator(`[data-testid="row"][data-key="${keyOf(146)}"] [data-testid="title-cell"]`).tap({ timeout: 15_000 });
  await expect(page.getByTestId('timeline-frame')).toHaveAttribute('data-ready', 'yes', { timeout: 15_000 });
};

test('GitHub#913 iPhone: a PR with a conflict leaves the discussion half the screen; the board rows make room and come back; the merge area unfolds; 全部展开 is in 「更多」', async () => {
  openPr(true);
  const app = await launchApp(env, { device: 'iphone' });
  const page = app.page;
  await signIn(page, true);
  // what a real iPhone keeps for the status bar and the home indicator (0 in a browser)
  await page.addStyleTag({ content: '.app { padding-top: 47px !important } .app .reply { padding-bottom: 34px !important }' });
  await page.getByTestId('narrow-nav-inbox').tap();
  // as in the issue's screenshot: the view bar was left open
  await page.getByTestId('narrow-more').tap();
  await expect(page.getByTestId('vbar')).toBeVisible();
  await openPr146(page);
  const detail = page.getByTestId('detail');
  // a third of this repository's titles take three lines at this width
  expect(Math.round((await heightOf(detail.getByTestId('detail-title'))) / 21.6)).toBe(3);
  await expect(detail.getByTestId('merge')).toBeVisible();
  await shot(page, 'mobile-913-01-iphone-pr-conflict');
  expect(await discussion(page)).toBeGreaterThanOrEqual(844 / 2);
  await expect(page.getByTestId('vbar')).toBeHidden();
  expect(await heightOf(page.getByTestId('topbar'))).toBe(0);

  // one line of buttons with an empty box
  const tops = await Promise.all(['hand-back', 'autopilot', 'reply-send'].map(async (id) => (await detail.getByTestId(id).boundingBox())!.y));
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(2);
  const healthy = async () => {
    expect(await noSideScroll(page)).toBe(true);
    expect(await smallButtons(page)).toEqual([]);
    expect(await hitConflicts(page)).toEqual([]);
    for (const id of ['reply-send', 'hand-back']) expect(await onScreen(detail.getByTestId(id))).toMatchObject({ shown: true, hit: true });
  };
  await healthy();

  // the merge area: one line that says the conflict and cannot merge; a tap unfolds the whole of it, another folds it
  const fold = detail.getByTestId('pr-fold');
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(detail.locator('[data-testid="pr-icon"][data-key="conflict"]')).toHaveAttribute('data-tone', 'bad');
  await expect(detail.getByTestId('merge')).toHaveText('有冲突');
  await expect(detail.getByTestId('merge')).toBeDisabled();
  for (const id of ['pr-conflict', 'merge-method', 'close-pr']) await expect(detail.getByTestId(id)).toHaveCount(0);
  await fold.tap();
  await expect(detail.getByTestId('pr-conflict')).toContainText('有冲突');
  await expect(detail.getByTestId('merge-method')).toBeVisible();
  await expect(detail.getByTestId('close-pr')).toBeVisible();
  await expect(detail.getByTestId('merge')).toHaveCount(1);
  await expect(detail.getByTestId('merge')).toHaveText('有冲突，不能合并');
  await shot(page, 'mobile-913-02-iphone-pr-unfolded');
  await healthy();
  await fold.tap();
  await expect(detail.getByTestId('pr-conflict')).toHaveCount(0);

  // 「⋯」 is at the detail's top right, on the head's one line; its first entry opens this PR's page on GitHub
  const more = (await detail.getByTestId('detail-more').boundingBox())!;
  const back = (await detail.getByTestId('narrow-back').boundingBox())!;
  expect(more.x + more.width).toBeGreaterThan(390 - 12);
  expect(Math.abs(more.y - back.y)).toBeLessThan(2);
  await expect(detail.getByTestId('reply').getByTestId('detail-more')).toHaveCount(0);
  // the number and the state still show whole beside it
  const cut = await detail.locator('.head-info').evaluate((info) => {
    const right = info.getBoundingClientRect().right;
    return ['.ref-num', '.kind-state'].map((q) => {
      const e = info.querySelector(q)!;
      const box = e.closest('.ref') ?? e;
      return { text: e.textContent, whole: e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().right <= Math.min(right, box.getBoundingClientRect().right) + 0.5 };
    });
  });
  expect(cut).toEqual([{ text: '#146', whole: true }, { text: '开', whole: true }]);
  await detail.getByTestId('detail-more').tap();
  const sheet = page.getByTestId('detail-more-sheet');
  await expect(sheet.locator('button').first()).toHaveAttribute('data-testid', 'detail-more-web');
  await shot(page, 'mobile-913-04-iphone-more');
  expect(existsSync(env.opened) ? readFileSync(env.opened, 'utf8') : '').not.toContain('/pull/146');
  await sheet.getByTestId('detail-more-web').tap();
  await expect.poll(() => (existsSync(env.opened) ? readFileSync(env.opened, 'utf8') : '')).toContain('https://github.com/GigleAI/cavil-loop/pull/146\n');
  await expect(sheet).toHaveCount(0);

  // 「全部展开」 from the sheet opens every comment
  const entries = page.frameLocator('[data-testid="timeline-frame"]').locator('details.entry');
  const all = await entries.count();
  expect(all).toBeGreaterThan(1);
  expect(await entries.evaluateAll((es) => es.filter((e) => (e as HTMLDetailsElement).open).length)).toBeLessThan(all);
  await detail.getByTestId('detail-more').tap();
  await page.getByTestId('detail-more-sheet').getByTestId('unfold-toggle').tap();
  await expect(page.getByTestId('detail-more-sheet')).toHaveCount(0);
  await expect.poll(() => entries.evaluateAll((es) => es.filter((e) => (e as HTMLDetailsElement).open).length)).toBe(all);

  // text in the box: longer words may take a second line, never off the screen; the same with the keyboard up
  await detail.getByTestId('reply-input').fill('这两件事都做完了，可以继续');
  await shot(page, 'mobile-913-03-iphone-pr-typed');
  await healthy();
  await page.setViewportSize({ width: 390, height: 500 });
  await expect.poll(() => onScreen(detail.getByTestId('reply-send'))).toMatchObject({ shown: true, hit: true });
  await expect.poll(() => onScreen(detail.getByTestId('hand-back'))).toMatchObject({ shown: true, hit: true });
  await detail.getByTestId('reply-input').fill('');

  // a small phone (one with a home button: a 20-point status bar, nothing kept at the bottom)
  await page.addStyleTag({ content: '.app { padding-top: 20px !important } .app .reply { padding-bottom: 0 !important }' });
  await page.setViewportSize({ width: 375, height: 667 });
  await expect.poll(() => discussion(page)).toBeGreaterThanOrEqual(280);
  await healthy();
  await page.setViewportSize({ width: 390, height: 844 });

  // 「‹」: the board's rows are back, the view bar still open
  await page.getByTestId('narrow-back').tap();
  await expect(detail).toHaveCount(0);
  await expect(page.getByTestId('vbar')).toBeVisible();
  expect(await heightOf(page.getByTestId('topbar'))).toBeGreaterThan(40);
  await app.close();
});

test('GitHub#913 iPhone: a PR that can merge is merged from the folded line', async () => {
  openPr(false);
  const app = await launchApp(env, { device: 'iphone' });
  const page = app.page;
  await signIn(page, true);
  await page.getByTestId('narrow-nav-inbox').tap();
  await openPr146(page);
  const merge = page.getByTestId('detail').getByTestId('merge');
  await expect(page.getByTestId('pr-fold')).toHaveAttribute('aria-expanded', 'false');
  await expect(merge).toHaveText('合并…');
  const from = writes().length;
  await merge.tap();
  await page.getByTestId('confirm-ok').tap();
  await expect.poll(() => writes().slice(from).map((w) => `${w[0]} ${w[1]}`), { timeout: 15_000 }).toContain('PUT /api/repos/GigleAI/cavil-loop/pulls/146/merge');
  await app.close();
});

test('GitHub#913 desktop, narrow: `/` still searches with a detail in front; the row that is the window\'s title bar stays; wide is as before', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await signIn(page, false, false);
  await page.getByTestId('back').click();
  await page.setViewportSize({ width: 500, height: 800 });
  await page.getByTestId('narrow-nav-inbox').click();
  await page.locator(`[data-testid="row"][data-key="${keyOf(PENDING[0])}"] [data-testid="title-cell"]`).click({ timeout: 15_000 });
  const detail = page.getByTestId('detail');
  await expect(detail.getByTestId('hand-back')).toBeVisible({ timeout: 15_000 });
  const bar = page.getByTestId('topbar');
  await expect.poll(() => heightOf(bar)).toBe(0);
  await page.keyboard.press('/');
  await expect(page.getByTestId('search')).toBeFocused();
  expect(await heightOf(bar)).toBeGreaterThan(40);
  expect(await onScreen(page.getByTestId('search'))).toMatchObject({ shown: true, hit: true });
  await page.keyboard.press('Escape');
  await expect.poll(() => heightOf(bar)).toBe(0);
  // macOS: the row holds the window's three buttons and is what the window is moved by
  app.desktop.frame = { overlay: true, fullscreen: false };
  await page.setViewportSize({ width: 501, height: 800 });
  await expect(bar).toHaveAttribute('data-frame', 'overlay');
  expect(await heightOf(bar)).toBeGreaterThan(40);
  // the wide layout: both rows are there with the detail in front
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByTestId('vbar')).toBeVisible();
  await expect(detail).toBeVisible();
  expect(await heightOf(bar)).toBeGreaterThan(40);
  await app.close();
});

test('GitHub#800 iPad: a notice above the detail leaves its reply buttons on screen and tappable; no key hints on a touchscreen', async () => {
  const app = await launchApp(env, { device: 'ipad' });
  const page = app.page;
  await expect.poll(() => layout(page)).toBe('wide');
  await signIn(page, false);
  await page.getByTestId('back').tap();
  await page.locator('[data-testid="layout"] button[data-value="table"]').tap();
  const row = page.locator(`[data-testid="row"][data-key="${keyOf(PENDING[0])}"] [data-testid="title-cell"]`).first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.tap();
  const detail = page.getByTestId('detail');
  await expect(detail.getByTestId('hand-back')).toBeVisible({ timeout: 15_000 });
  // the fields shown (the wide layout remembers the choice; shown by default) and nothing else above: on screen
  await expect(detail.getByTestId('detail-fields')).toBeVisible();
  for (const id of ['reply-send', 'hand-back', 'close-issue']) expect(await onScreen(detail.getByTestId(id))).toMatchObject({ shown: true, hit: true });
  await expect(detail.locator('kbd:visible')).toHaveCount(0);
  await touchReplyBox(detail);
  expect(await pillAroundWords(detail.getByTestId('assignee-edit'))).toEqual({ text: expect.stringMatching(/指派|负责人/), drawn: 'dashed', around: true });
  // GitHub refuses a close: a notice above the page; the buttons are still on screen
  await refusedClose(page, PENDING[0], false);
  await expect(page.getByTestId('notice-area').getByTestId('op-notice')).toHaveCount(1);
  for (const id of ['reply-send', 'hand-back', 'close-issue']) await expect.poll(() => onScreen(detail.getByTestId(id))).toMatchObject({ shown: true, hit: true });
  await shot(page, 'mobile-800-05-ipad-notice');
  expect(await noSideScroll(page)).toBe(true);
  expect(await smallButtons(page)).toEqual([]);
  expect(await hitConflicts(page)).toEqual([]);
  const from = writes().length;
  await detail.getByTestId('hand-back').tap();
  await expect.poll(() => writes().slice(from).map((w) => `${w[0]} ${w[1]}`)).toContain(`POST /api/repos/GigleAI/cavil-loop/issues/${PENDING[0]}/labels`);
  await app.close();
});

// ---- GitHub#856: the field record of a tap on a card's 「＋」, checked on situations made on purpose ----
// The nightly run once saw the iPad tap on 「＋」 bring up no label list, and it never came back here. These make
// each situation the record must tell apart and check what it says; the list's own expectation still decides,
// shortened to 2 s where the list must not come, so a failing case does not wait the full 5. Those 2 s start only
// once the reads are where the case wants them (`tapPlus`): how fast the machine sends them is no part of it.

const PLUS_WAIT = 2_000;
/** for what must come: a ceiling for a loaded machine, not a wait */
const COMES = { timeout: 15_000 };
const REPO = 'GigleAI/cavil-loop';
const labelsPath = (e: { method: string; path: string }) => e.method === 'GET' && /^\/api\/repos\/gigleai\/cavil-loop\/labels\?/i.test(e.path);
const milestonesPath = (e: { method: string; path: string }) => e.method === 'GET' && /^\/api\/repos\/gigleai\/cavil-loop\/milestones\?/i.test(e.path);
const reads = (pred: (e: { method: string; path: string }) => boolean) => env.fake.log.filter(pred);
/** the page record read as missing (the account must say "unknown", never decide) */
const noPage = (): PageRecord | null => null;

async function ipadCard(page: Page) {
  await expect.poll(() => layout(page)).toBe('wide');
  await signIn(page, false);
  await page.getByTestId('back').tap();
  await page.locator('[data-testid="layout"] button[data-value="board"]').tap();
  await page.getByTestId('mode').selectOption('status');
  const card = page.locator(`[data-testid="card"][data-key="${keyOf(PENDING[0])}"]`).first();
  await expect(card).toBeVisible({ timeout: 15_000 });
  await cardSettled(page, card);
  await expect(card.getByTestId('card-label-add')).toBeVisible();
  return card;
}

/** tap 「＋」 and wait until both reads it starts stand as said at the fake (0 = arrived, not answered) */
const tapPlus = (page: Page, card: Locator, want: { labels: number; milestones: number }) => async () => {
  const l0 = reads(labelsPath).length;
  const m0 = reads(milestonesPath).length;
  const plus = (await card.getByTestId('card-label-add').boundingBox())!;
  await page.touchscreen.tap(plus.x + 2, plus.y + 2);
  await expect
    .poll(() => ({ labels: reads(labelsPath).slice(l0).map((e) => e.status), milestones: reads(milestonesPath).slice(m0).map((e) => e.status) }), COMES)
    .toEqual({ labels: [want.labels], milestones: [want.milestones] });
};

/** the error of a list that did not come, and the first line the same expectation gives without any record */
async function failedPlus(page: Page, card: Locator, opts: Parameters<typeof tapPlusExpectList>[4]) {
  const err = await tapPlusExpectList(page, card, env.fake, REPO, { timeout: PLUS_WAIT, ...opts }).then(
    () => null,
    (e: Error) => e,
  );
  expect(err, 'the list did not come, so the step fails').not.toBeNull();
  const plain = await expect(card.getByTestId('card-label-add-select'))
    .toBeVisible({ timeout: 300 })
    .then(
      () => null,
      (e: Error) => e,
    );
  // the original error comes first, word for word; the record follows it
  expect(err!.message.split('\n')[0]).toBe(plain!.message.split('\n')[0]);
  expect(err!.message).toContain('\n\n现场记录（');
  return err!.message;
}

test('GitHub#856 「＋」 record: a plain tap passes and says the list came from new reads, one of each, both answered', async () => {
  const { page } = await launchApp(env, { device: 'ipad' });
  const card = await ipadCard(page);
  const l0 = reads(labelsPath).length;
  const m0 = reads(milestonesPath).length;
  const text = await tapPlusExpectList(page, card, env.fake, REPO, COMES);
  expect(text).toContain('下拉框出现了');
  expect(text).toContain('读取来源：新读取');
  expect(reads(labelsPath).slice(l0).map((e) => e.status)).toEqual([200]);
  expect(reads(milestonesPath).slice(m0).map((e) => e.status)).toEqual([200]);
  expect(text).toContain('click→「＋」');
});

test('GitHub#856 「＋」 record: a finger on the card title instead fails with the original error, reason 2, landed on the title', async () => {
  const { page } = await launchApp(env, { device: 'ipad' });
  const card = await ipadCard(page);
  const title = card.getByTestId('card-title');
  const msg = await failedPlus(page, card, {
    tap: async () => {
      const b = (await title.boundingBox())!;
      await page.touchscreen.tap(b.x + 4, b.y + b.height / 2);
    },
  });
  expect(msg).toContain('最可能的原因：2. 没点中');
  expect(msg).toMatch(/click 落到了 [^\n]*card-title/);
});

test('GitHub#856 「＋」 record: labels held unanswered fails with the original error, reason 3 (labels); released, the list comes', async () => {
  const { page } = await launchApp(env, { device: 'ipad' });
  const card = await ipadCard(page);
  const release = env.fake.holdWhen(labelsPath);
  const msg = await failedPlus(page, card, { tap: tapPlus(page, card, { labels: 0, milestones: 200 }) });
  expect(msg).toContain('最可能的原因：3. 读取服务端还没回答：是标签');
  release();
  await expect(card.getByTestId('card-label-add-select')).toBeVisible(COMES);
});

test('GitHub#856 「＋」 record: only milestones held fails with the original error, reason 3 (milestones, labels answered); released, the list comes', async () => {
  const { page } = await launchApp(env, { device: 'ipad' });
  const card = await ipadCard(page);
  const l0 = reads(labelsPath).length;
  const release = env.fake.holdWhen(milestonesPath);
  const msg = await failedPlus(page, card, { tap: tapPlus(page, card, { labels: 200, milestones: 0 }) });
  // the label read did reach the fake and was answered: only the milestone read is waiting
  expect(reads(labelsPath).slice(l0).map((e) => e.status)).toEqual([200]);
  expect(msg).toContain('最可能的原因：3. 读取服务端还没回答：是里程碑');
  expect(msg).toContain('标签（服务端已回答 200）');
  release();
  await expect(card.getByTestId('card-label-add-select')).toBeVisible(COMES);
});

test('GitHub#856 「＋」 record: a second tap while the first read is unanswered lands on 「＋」, sends no new read, reason 5; released, the list comes', async () => {
  const { page } = await launchApp(env, { device: 'ipad' });
  const card = await ipadCard(page);
  const l0 = reads(labelsPath).length;
  const m0 = reads(milestonesPath).length;
  const release = env.fake.holdWhen(labelsPath);
  await tapPlus(page, card, { labels: 0, milestones: 200 })();
  // 「＋」 is still where it was: tap it again
  await expect(card.getByTestId('card-label-add')).toBeVisible();
  const msg = await failedPlus(page, card, {});
  expect(msg).toMatch(/手指事件：[^\n]*click→「＋」/);
  expect(reads(labelsPath).length - l0).toBe(1);
  expect(reads(milestonesPath).length - m0).toBe(1);
  expect(msg).toContain('最可能的原因：5. 先前那次读取服务端还没回答：是标签');
  release();
  await expect(card.getByTestId('card-label-add-select')).toBeVisible(COMES);
});

test('GitHub#856 「＋」 record: the list put away and 「＋」 tapped again passes with no new read, said as reused', async () => {
  const { page } = await launchApp(env, { device: 'ipad' });
  const card = await ipadCard(page);
  await tapPlusExpectList(page, card, env.fake, REPO, COMES);
  await card.getByTestId('card-label-add-select').evaluate((e) => (e as HTMLSelectElement).blur());
  await expect(card.getByTestId('card-label-add')).toBeVisible();
  const l0 = reads(labelsPath).length;
  const m0 = reads(milestonesPath).length;
  const text = await tapPlusExpectList(page, card, env.fake, REPO, COMES);
  expect(reads(labelsPath).length).toBe(l0);
  expect(reads(milestonesPath).length).toBe(m0);
  expect(text).toContain('下拉框出现了');
  expect(text).toContain('读取来源：复用了之前的读取，或等到了先前那次读取');
});

test('GitHub#856 「＋」 record: the page record unreadable on a plain tap still passes, the finger events said unknown', async () => {
  const { page } = await launchApp(env, { device: 'ipad' });
  const card = await ipadCard(page);
  const text = await tapPlusExpectList(page, card, env.fake, REPO, { ...COMES, readPage: noPage });
  expect(text).toContain('下拉框出现了');
  expect(text).toContain('手指事件：未知（读不到）');
});

test('GitHub#856 「＋」 record: the page record unreadable and labels held fails with the original error, reason 1; released, the list comes', async () => {
  const { page } = await launchApp(env, { device: 'ipad' });
  const card = await ipadCard(page);
  const release = env.fake.holdWhen(labelsPath);
  const msg = await failedPlus(page, card, { readPage: noPage, tap: tapPlus(page, card, { labels: 0, milestones: 200 }) });
  expect(msg).toContain('手指事件：未知（读不到）');
  expect(msg).toContain('最可能的原因：1. 原因不明：手指事件读不到');
  release();
  await expect(card.getByTestId('card-label-add-select')).toBeVisible(COMES);
});
