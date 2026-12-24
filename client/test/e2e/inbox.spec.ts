// GigleAI/cavil-loop#752: the table's 「收件箱」 and 「最近完成」, at the top of its left column. In the real window
// (built with --test-bridge), the real back end behind the loopback bridge, the fake GitHub serving the board
// recorded from the real cavil project, signed in as user-6 (the author of most of its items). The expected
// rows are picked here straight from what the window holds, with the rules written out in this file (author
// or assignee, any case; the pending label; completed / merged; the update time) — not with the app's functions.

import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCavilProjectPages, startFakeGitHub } from '../fake-github/server';
import { launchApp, closeEngine, type AppEnv, type RunningApp } from './bridge';
import { unfoldSettings } from './unfold';
import { dragRow } from './dragRow';
import { NARROW_BELOW } from '../../src/shared/layout';
import type { Item } from '../../src/shared/types';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const screens = join(root, 'test-results', 'screens');
mkdirSync(screens, { recursive: true });

const ME = 'user-6';
const DAY = 86_400_000;
const lc = (s: string | null) => (s ?? '').toLowerCase();

// The recording has no item of ME carrying the pending label: one open issue and one closed issue of ME get it
// here; a third open issue of ME (no label) and an open issue of someone else get an unread notification.
const recorded = loadCavilProjectPages();
const contents = recorded.flatMap((pg: any) => pg.items.nodes).map((n: any) => n.content).filter((c: any) => c?.number != null && c.labels && c.__typename === 'Issue');
const isMineRaw = (c: any) => lc(c.author?.login) === ME || (c.assignees?.nodes ?? []).some((a: any) => lc(a.login) === ME);
const openMine = contents.filter((c: any) => c.state === 'OPEN' && isMineRaw(c));
const PENDING_OPEN: number = openMine[0]?.number;
const NOTIFIED: number = openMine[1]?.number;
const NOTIFIED_2: number = openMine[2]?.number;
const PENDING_CLOSED: number = contents.find((c: any) => c.state === 'CLOSED' && isMineRaw(c))?.number;
const OTHERS: number = contents.find((c: any) => c.state === 'OPEN' && !isMineRaw(c))?.number;
function pages() {
  const data = loadCavilProjectPages();
  let done = 0;
  const walk = (v: any): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== 'object') return;
    if (v.content && typeof v.content === 'object' && (v.content.number === PENDING_OPEN || v.content.number === PENDING_CLOSED) && v.content.__typename === 'Issue' && v.content.labels) {
      v.content.labels = { ...v.content.labels, nodes: [...v.content.labels.nodes, { name: 'pending/human', color: 'd93f0b' }] };
      done++;
    }
    Object.values(v).forEach(walk);
  };
  walk(data);
  if (done !== 2) throw new Error(`the recording no longer holds #${PENDING_OPEN} / #${PENDING_CLOSED} as expected`);
  return data;
}

let env: AppEnv;
test.beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cavil-e2e-inbox-'));
  env = {
    fake: await startFakeGitHub({ viewer: ME, projects: new Map([['org/gigleai/11', pages()]]) }),
    userData: join(dir, 'userData'),
    cred: join(dir, 'cred'),
    opened: join(dir, 'opened.txt'),
    requests: join(dir, 'requests.txt'),
  };
  // the window runs on the real clock: GitHub's gap between inbox reads made short, so each beat may read it
  env.fake.state.inbox.pollSecs = 1;
  env.fake.state.inbox.threads = [];
});
test.afterEach(async () => {
  await env.fake.close();
});
test.afterAll(async () => {
  await closeEngine();
});

const mine = (i: Item) => lc(i.author) === ME || i.assignees.some((a) => lc(a) === ME);
const human = (i: Item) => i.labels.some((l) => l.name.toLowerCase() === 'pending/human');
const done = (i: Item) => (i.kind === 'pr' ? i.state === 'merged' : i.state !== 'open' && i.stateReason === 'completed');
const newest = (a: Item, b: Item) => (a.updatedAt !== b.updatedAt ? (a.updatedAt > b.updatedAt ? -1 : 1) : a.key < b.key ? -1 : 1);
const items = (page: Page) => page.evaluate(async () => (await (window as any).cavil.get()).data.items as Item[]);
const groupRows = (page: Page, key: string) => page.locator(`[data-testid="group"][data-key="${key}"] [data-testid="row"]`);
const groupKeys = (page: Page, key: string) => page.$$eval(`[data-testid="group"][data-key="${key}"] [data-testid="row"]`, (rs) => rs.map((r) => r.getAttribute('data-key')!));
const rowKeys = (page: Page) => page.$$eval('[data-testid="row"]', (rs) => rs.map((r) => r.getAttribute('data-key')!));
const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(screens, `${name}.png`) });
};

const REPO = 'GigleAI/cavil-loop';
/** a thread of GitHub's notification inbox for an issue of the board (GitHub's shape) */
function notify(n: number, id: string, reason: string) {
  const url = `${env.fake.api}/repos/${REPO}/issues/${n}`;
  env.fake.state.inbox.threads.push({ id, unread: true, reason, updated_at: new Date(Date.now() - 60_000).toISOString(), subject: { title: `issue ${n}`, url, latest_comment_url: url, type: 'Issue' }, repository: { full_name: REPO } });
}

/**
 * What the back end has stored now. The window shows a change first and stores it after, one write at a time in order:
 * on a busy machine a restart right after a click beats the last writes (as a killed app would). So before a restart a
 * test waits for its last change to be here — a value that goes A → B → A is waited for at B too, or the first A passes.
 */
const stored = (app: RunningApp) => app.backend.call<any>('init');
const storedSlice = async (app: RunningApp) => (await stored(app)).settings.view.table.slice;

async function ready(page: Page) {
  await page.getByTestId('oauth-settings-toggle').click();
  await page.getByTestId('client-id').fill(env.fake.state.oauthClientId);
  await page.getByTestId('save-client-id').click();
  await page.getByTestId('start-login').click();
  await expect(page.getByTestId('user-code')).toBeVisible();
  env.fake.resolveGrant('approved');
  await expect(page.getByTestId('board')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('open-settings').click();
  await unfoldSettings(page);
  // the inbox lists GitHub notifications only with this reminding on, and it is off until switched on (GitHub#767)
  await page.getByTestId('github-activity-toggle').click();
  await expect(page.getByTestId('github-activity-toggle')).toBeChecked();
  await page.getByTestId('source-input').fill('https://github.com/orgs/GigleAI/projects/11');
  await page.getByTestId('source-add').click();
  await page.getByTestId('back').click();
  await expect(page.getByTestId('table')).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await items(page)).length).toBeGreaterThan(0);
}

test('GitHub#752: 「收件箱」 lists my pending items open and closed plus my unread GitHub notifications, newest first; 「最近完成」 my done items of the last N days; both kept across a restart', async () => {
  expect([PENDING_OPEN, NOTIFIED, PENDING_CLOSED, OTHERS].every((n) => typeof n === 'number')).toBe(true);
  notify(NOTIFIED, '9001', 'mention');
  notify(OTHERS, '9002', 'mention');

  let app = await launchApp(env);
  let page = app.page;
  await ready(page);
  app.desktop.push({ kind: 'active' });
  // the inbox read once (the first sync round reads it)
  await expect.poll(async () => (app.desktop.push({ kind: 'tick' }), env.fake.log.filter((e) => e.operation === 'notifications' && e.status === 200).length), { timeout: 15_000 }).toBeGreaterThan(0);
  const all = await items(page);
  const mineKey = `${lc(REPO)}#${NOTIFIED}`;
  const othersKey = `${lc(REPO)}#${OTHERS}`;
  expect(all.find((i) => i.key === mineKey)).toBeTruthy();
  const pendingMine = all.filter((i) => human(i) && mine(i));
  // not vacuous: pending items of mine, one of them closed; pending items of others the inbox leaves out
  expect(pendingMine.length).toBeGreaterThan(0);
  expect(pendingMine.some((i) => i.state !== 'open')).toBe(true);
  expect(all.some((i) => human(i) && !mine(i))).toBe(true);
  // GitHub#768: two groups — 待我处理 (newest first), then GitHub 通知
  const pendingWant = [...pendingMine].sort(newest).map((i) => i.key);
  const inboxWant = [...pendingWant, mineKey];

  // ---- the two entries are there, above the repositories, with their counts; 「显示已关闭」 is off ----
  await expect(page.getByTestId('slice-inbox')).toBeVisible();
  await expect(page.getByTestId('slice-done')).toBeVisible();
  // GitHub#768: the number counts only the pending ones; the notification lights the dot
  await expect.poll(() => page.getByTestId('slice-inbox-count').textContent(), { timeout: 15_000 }).toBe(String(pendingWant.length));
  await expect(page.getByTestId('slice-inbox-dot')).toBeVisible();
  const before = await rowKeys(page);
  expect(before).not.toEqual(inboxWant);

  // ---- 收件箱: exactly those, newest update first, flat, the repository a column; the notified one says why ----
  await page.getByTestId('slice-inbox').click();
  await expect(page.getByTestId('slice-inbox')).toHaveClass(/on/);
  await expect.poll(() => rowKeys(page)).toEqual(inboxWant);
  await expect(page.locator('[data-testid="row"]:not([data-depth="0"])')).toHaveCount(0);
  await expect(page.getByTestId('group-head')).toHaveCount(2);
  expect(await page.$$eval('[data-testid="group"]', (gs) => gs.map((g) => g.getAttribute('data-title')))).toEqual(['待我处理', 'GitHub 通知']);
  await expect(groupRows(page, 'flat:inbox:pending')).toHaveCount(pendingWant.length);
  await expect(page.locator('[data-testid="group"][data-key="flat:inbox:pending"] [data-testid="group-count"]')).toHaveText(String(pendingWant.length));
  await expect(page.locator('[data-testid="group"][data-key="flat:inbox:notified"] [data-testid="group-count"]')).toHaveCount(0);
  expect(await groupKeys(page, 'flat:inbox:notified')).toEqual([mineKey]);
  // GitHub#765's row number counts from 1 in each group
  expect(await page.$$eval('[data-testid="group"][data-key="flat:inbox:notified"] [data-testid="row-no"]', (cs) => cs.map((c) => c.textContent))).toEqual(['1']);
  expect(await page.$$eval('[data-testid="group"][data-key="flat:inbox:pending"] [data-testid="row-no"]', (cs) => cs.map((c) => c.textContent))).toEqual(pendingWant.map((_, i) => String(i + 1)));
  await expect(page.locator(`[data-testid="row"][data-key="${mineKey}"] [data-testid="inbox-why"]`)).toHaveAttribute('data-why', 'mention');
  await expect(page.locator(`[data-testid="row"][data-key="${othersKey}"]`)).toHaveCount(0);
  await expect(page.locator('[data-testid="cell"][data-col="repo"]').first()).toBeVisible();
  await expect(page.getByTestId('list-line')).toContainText(`待我处理 ${pendingWant.length} 条、GitHub 通知 1 条`);
  await expect(page.getByTestId('inbox-note')).toHaveCount(0);
  await expect(page.getByTestId('inbox-stale')).toHaveCount(0);
  // a group folds by a click on its head, and unfolds again
  await page.locator('[data-testid="group"][data-key="flat:inbox:pending"] [data-testid="group-head"]').click();
  await expect(groupRows(page, 'flat:inbox:pending')).toHaveCount(0);
  await expect(groupRows(page, 'flat:inbox:notified')).toHaveCount(1);
  await page.locator('[data-testid="group"][data-key="flat:inbox:pending"] [data-testid="group-head"]').click();
  await expect(groupRows(page, 'flat:inbox:pending')).toHaveCount(pendingWant.length);
  await shot(page, 'inbox-01-inbox');

  // ---- opened in the app: the notified one leaves; the pending ones stay ----
  await page.locator(`[data-testid="row"][data-key="${mineKey}"] [data-testid="title-cell"]`).click();
  await expect.poll(() => rowKeys(page)).toEqual(inboxWant.filter((k) => k !== mineKey));
  await page.keyboard.press('Escape');
  // GitHub#768: no notification left — the group goes, the dot goes out, the number stays
  await expect(page.getByTestId('slice-inbox-dot')).toHaveCount(0);
  await expect(page.locator('[data-testid="group"][data-key="flat:inbox:notified"]')).toHaveCount(0);
  await expect(page.getByTestId('slice-inbox-count')).toHaveText(String(pendingWant.length));

  // ---- 最近完成: my done items updated in the last 7 days, newest first; 30 days widens it ----
  const doneWant = (days: number) =>
    all
      .filter((i) => mine(i) && done(i) && Date.parse(i.updatedAt) >= Date.now() - days * DAY)
      .sort(newest)
      .map((i) => i.key);
  expect(doneWant(30).length).toBeGreaterThan(doneWant(7).length);
  await page.getByTestId('slice-done').click();
  await expect.poll(() => rowKeys(page)).toEqual(doneWant(7));
  await expect(page.getByTestId('slice-done-count')).toHaveText(String(doneWant(7).length));
  await page.getByTestId('done-days').selectOption('30');
  await expect.poll(() => rowKeys(page)).toEqual(doneWant(30));
  await expect(page.getByTestId('slice-done-count')).toHaveText(String(doneWant(30).length));
  await shot(page, 'inbox-02-done');
  // PR #756 review round 1, problem 1: a fixed number picked while typing one — the box goes, the picker says it,
  // and nothing typed earlier can come back
  await page.getByTestId('done-days').selectOption('custom');
  await expect(page.getByTestId('done-days-custom')).toHaveValue('30');
  await page.getByTestId('done-days').selectOption('7');
  await expect(page.getByTestId('done-days')).toHaveValue('7');
  await expect(page.getByTestId('done-days-custom')).toHaveCount(0);
  await expect(page.getByTestId('done-days-apply')).toHaveCount(0);
  await expect.poll(() => rowKeys(page)).toEqual(doneWant(7));
  await expect.poll(async () => (await page.evaluate(async () => (await (window as any).cavil.get()).state.doneDays))).toBe(7);
  await page.getByTestId('done-days').selectOption('30');
  await expect.poll(() => rowKeys(page)).toEqual(doneWant(30));
  // a number typed by hand: out of range is refused, 365 is taken
  await page.getByTestId('done-days').selectOption('custom');
  await page.getByTestId('done-days-custom').fill('0');
  await page.getByTestId('done-days-apply').click();
  await expect(page.getByTestId('done-days-bad')).toBeVisible();
  await expect.poll(async () => (await page.evaluate(async () => (await (window as any).cavil.get()).state.doneDays))).toBe(30);
  await page.getByTestId('done-days-custom').fill('365');
  await page.getByTestId('done-days-custom').press('Enter');
  await expect.poll(async () => (await page.evaluate(async () => (await (window as any).cavil.get()).state.doneDays))).toBe(365);
  await expect.poll(() => rowKeys(page)).toEqual(doneWant(365));
  await expect.poll(async () => (await stored(app)).settings.doneDays, { timeout: 20_000 }).toBe(365);

  // ---- the view bar's 「只看我的」 switch makes no difference here (its panel's conditions always apply) ----
  await expect(page.getByTestId('mine-filter-toggle')).toHaveAttribute('data-on', 'no');

  // ---- a restart keeps the entry picked and the days ----
  await app.close();
  app = await launchApp(env);
  page = app.page;
  await expect(page.getByTestId('table')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('slice-done')).toHaveClass(/on/);
  await expect(page.getByTestId('done-days')).toHaveValue('365');

  // ---- 「左侧按仓库切片」 off: the two entries stay, the repositories go; 「全部」 stays as the way back ----
  await page.getByTestId('open-view-panel').click();
  await page.getByTestId('slice-by-repo').uncheck();
  await page.getByTestId('open-view-panel').click();
  await expect(page.getByTestId('slice-inbox')).toBeVisible();
  await expect(page.locator('[data-testid="slice"]')).toHaveCount(0);
  await expect(page.getByTestId('slice-done')).toHaveClass(/on/);
  await expect(page.getByTestId('list-line')).toBeVisible();
  // PR #756 review round 1, problem 2: back to the ordinary table without turning the repository list on again
  await page.getByTestId('slice-all').click();
  await expect(page.getByTestId('slice-all')).toHaveClass(/on/);
  await expect(page.getByTestId('slice-done')).not.toHaveClass(/on/);
  await expect(page.getByTestId('list-line')).toHaveCount(0);
  const openKeys = all.filter((i) => i.state === 'open').map((i) => i.key).sort();
  await expect.poll(async () => (await page.$$eval('[data-testid="row"]:not([data-pulled]):not([data-carried])', (rs) => [...new Set(rs.map((r) => r.getAttribute('data-key')!))])).sort()).toEqual(openKeys);
  await expect(page.locator('[data-testid="slice"]')).toHaveCount(0);
  // in and out again, and a restart keeps 「全部」
  await page.getByTestId('slice-inbox').click();
  await expect(page.getByTestId('list-line')).toBeVisible();
  await expect.poll(() => storedSlice(app), { timeout: 20_000 }).toBe('@inbox');
  await page.getByTestId('slice-all').click();
  await expect(page.getByTestId('list-line')).toHaveCount(0);
  await expect.poll(() => storedSlice(app), { timeout: 20_000 }).toBe(null);
  await app.close();
  app = await launchApp(env);
  page = app.page;
  await expect(page.getByTestId('table')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('slice-all')).toHaveClass(/on/);
  await expect(page.getByTestId('list-line')).toHaveCount(0);
  await app.close();
});

test('GitHub#760: the entry already shown, clicked again, goes back to the ordinary table; clicking the other one still switches', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await ready(page);
  const all = await items(page);
  const openKeys = all.filter((i) => i.state === 'open').map((i) => i.key).sort();
  const tableKeys = async () => (await page.$$eval('[data-testid="row"]:not([data-pulled]):not([data-carried])', (rs) => [...new Set(rs.map((r) => r.getAttribute('data-key')!))])).sort();
  // the ordinary table to start with: every open item, the repository list's 「全部」 on
  await expect.poll(tableKeys).toEqual(openKeys);
  await expect(page.locator('[data-testid="slice"][data-value=""]')).toHaveClass(/on/);
  for (const [entry, other] of [
    ['slice-inbox', 'slice-done'],
    ['slice-done', 'slice-inbox'],
  ] as const) {
    await page.getByTestId(entry).click();
    await expect(page.getByTestId(entry)).toHaveClass(/on/);
    await expect(page.getByTestId('list-line')).toBeVisible();
    // the other entry: switches, it does not go back
    await page.getByTestId(other).click();
    await expect(page.getByTestId(other)).toHaveClass(/on/);
    await expect(page.getByTestId(entry)).not.toHaveClass(/on/);
    await expect(page.getByTestId('list-line')).toBeVisible();
    await page.getByTestId(entry).click();
    await expect(page.getByTestId(entry)).toHaveClass(/on/);
    // the same one again: back to every item, nothing picked on the left but 「全部」
    await expect(page.getByTestId(entry)).toHaveAttribute('title', '再点一次回到全部条目');
    await page.getByTestId(entry).click();
    await expect(page.getByTestId(entry)).not.toHaveClass(/on/);
    await expect(page.getByTestId(other)).not.toHaveClass(/on/);
    await expect(page.getByTestId('list-line')).toHaveCount(0);
    await expect(page.locator('[data-testid="slice"][data-value=""]')).toHaveClass(/on/);
    await expect.poll(tableKeys).toEqual(openKeys);
  }
  await shot(page, '760-back-to-all');
  await app.close();
});

test('GitHub#768: a read refused (403) or failed (500) after a successful one keeps the notifications and the dot; only the refusal is said; switched off in Settings, they go', async () => {
  expect([NOTIFIED, NOTIFIED_2].every((n) => typeof n === 'number')).toBe(true);
  notify(NOTIFIED, '9101', 'mention');
  const app = await launchApp(env);
  const page = app.page;
  await ready(page);
  app.desktop.push({ kind: 'active' });
  // a successful read is a 200, or a 304 when nothing changed since the last one
  const OK = [200, 304];
  const reads = (status: number[]) => env.fake.log.filter((e) => e.operation === 'notifications' && status.includes(e.status)).length;
  /** tick until GitHub has really answered one more inbox read with one of `status` */
  const readOnce = async (status: number[]) => {
    const before = reads(status);
    await expect.poll(() => (app.desktop.push({ kind: 'tick' }), reads(status)), { timeout: 30_000 }).toBeGreaterThan(before);
  };
  await expect.poll(() => (app.desktop.push({ kind: 'tick' }), reads([200])), { timeout: 15_000 }).toBeGreaterThan(0);
  const k1 = `${lc(REPO)}#${NOTIFIED}`;
  const k2 = `${lc(REPO)}#${NOTIFIED_2}`;
  await page.getByTestId('slice-inbox').click();
  await expect.poll(() => groupKeys(page, 'flat:inbox:notified'), { timeout: 15_000 }).toEqual([k1]);
  await expect(page.getByTestId('slice-inbox-dot')).toBeVisible();
  await expect(page.getByTestId('inbox-stale')).toHaveCount(0);

  // ---- refused: the last read's notification stays, the dot stays lit, the line says the latest read was refused ----
  env.fake.state.inbox.refuse = 403;
  await readOnce([403]);
  await expect(page.getByTestId('inbox-stale')).toContainText('GitHub 拒绝了最新一次读取通知', { timeout: 15_000 });
  await expect(page.getByTestId('inbox-stale')).toContainText('下面的通知是上次成功读到的');
  await expect(page.getByTestId('inbox-note')).toHaveCount(0);
  expect(await groupKeys(page, 'flat:inbox:notified')).toEqual([k1]);
  await expect(page.getByTestId('slice-inbox-dot')).toBeVisible();
  await shot(page, 'inbox-768-refused');

  // ---- allowed again, one more notification: both listed, the refusal no longer said ----
  env.fake.state.inbox.refuse = null;
  notify(NOTIFIED_2, '9102', 'assign');
  await readOnce([200]);
  await expect.poll(() => groupKeys(page, 'flat:inbox:notified').then((k) => k.sort()), { timeout: 15_000 }).toEqual([k1, k2].sort());
  await expect(page.getByTestId('inbox-stale')).toHaveCount(0);

  // ---- a passing failure (500): both stay, the dot stays, nothing is said; back, still both ----
  env.fake.state.inbox.refuse = 500;
  await readOnce([500]);
  await page.waitForTimeout(300);
  expect((await groupKeys(page, 'flat:inbox:notified')).sort()).toEqual([k1, k2].sort());
  await expect(page.getByTestId('slice-inbox-dot')).toBeVisible();
  await expect(page.getByTestId('inbox-stale')).toHaveCount(0);
  await expect(page.getByTestId('inbox-note')).toHaveCount(0);
  env.fake.state.inbox.refuse = null;
  await readOnce(OK);
  expect((await groupKeys(page, 'flat:inbox:notified')).sort()).toEqual([k1, k2].sort());

  // ---- switched off in Settings: the group and the dot go, the line says why ----
  await page.getByTestId('open-settings').click();
  await unfoldSettings(page);
  await page.getByTestId('github-activity-toggle').uncheck();
  await page.getByTestId('back').click();
  await expect(page.getByTestId('table')).toBeVisible();
  await expect(page.locator('[data-testid="group"][data-key="flat:inbox:notified"]')).toHaveCount(0);
  await expect(page.getByTestId('slice-inbox-dot')).toHaveCount(0);
  await expect(page.getByTestId('inbox-note')).toContainText('设置里关掉了');
  await app.close();
});

test('GitHub#765: the two flat lists number their rows 1, 2, 3… as shown (after a search too); a click on the number opens the item; the ordinary table has no number', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await ready(page);
  const all = await items(page);
  const nos = () => page.$$eval('[data-testid="row"] [data-testid="row-no"]', (cs) => cs.map((c) => c.textContent));
  const count = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));
  const heads = () => page.$$eval('table.items thead th', (hs) => hs.map((h) => h.getAttribute('data-testid') + ':' + (h.getAttribute('data-col') ?? '')));
  // the ordinary table first: no number anywhere, the title the first heading
  await expect.poll(async () => (await rowKeys(page)).length).toBeGreaterThan(0);
  await expect(page.getByTestId('row-no')).toHaveCount(0);
  await expect(page.getByTestId('row-no-head')).toHaveCount(0);
  expect((await heads())[0]).toBe('col-head:title');

  // 「最近完成」 over 30 days: one number per row, 1 to the last, in the first cell; the heading says 「序号」
  await page.getByTestId('slice-done').click();
  await page.getByTestId('done-days').selectOption('30');
  const want = all.filter((i) => mine(i) && done(i) && Date.parse(i.updatedAt) >= Date.now() - 30 * DAY).sort(newest);
  expect(want.length).toBeGreaterThan(2);
  await expect.poll(() => rowKeys(page)).toEqual(want.map((i) => i.key));
  expect(await nos()).toEqual(count(want.length));
  expect(await page.$$eval('[data-testid="row"]', (rs) => rs.every((r) => r.firstElementChild?.getAttribute('data-testid') === 'row-no'))).toBe(true);
  await expect(page.getByTestId('row-no-head')).toHaveText('序号');
  const h = await heads();
  expect(h[0]).toBe('row-no-head:');
  expect(h[1]).toBe('col-head:title');
  // the number is not a column of the view: the column headings are the ones the ordinary table has, plus the repository
  expect(h.filter((x) => x.startsWith('col-head:')).length).toBe(h.length - 1);
  await shot(page, '765-done-numbered');

  // a search leaves some rows: they are numbered again from 1, with no gap
  const pick = want[1];
  await page.getByTestId('search').fill(pick.title);
  await expect.poll(async () => (await rowKeys(page)).includes(pick.key)).toBe(true);
  await expect.poll(async () => (await rowKeys(page)).length).toBeLessThan(want.length);
  const left = await rowKeys(page);
  expect(await nos()).toEqual(count(left.length));
  await page.getByTestId('search').fill('');
  await expect.poll(() => rowKeys(page)).toEqual(want.map((i) => i.key));
  expect(await nos()).toEqual(count(want.length));

  // a click on a row's number opens that item, the same as its title
  const third = want[2].key;
  await page.locator(`[data-testid="row"][data-key="${third}"] [data-testid="row-no"]`).click();
  await expect(page.getByTestId('detail')).toHaveAttribute('data-key', third);
  await page.keyboard.press('Escape');

  // a column width set: the number keeps a cell of its own in the table's width list, the headings still line up
  const repoHead = page.locator('thead [data-testid="col-head"][data-col="repo"]');
  const handle = repoHead.locator('[data-testid="col-resize"]');
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('table.items.sized')).toHaveCount(1);
  await expect(page.locator('table.items colgroup col')).toHaveCount(h.length);
  const noBox = (await page.getByTestId('row-no-head').boundingBox())!;
  const firstNo = (await page.locator('[data-testid="row"] [data-testid="row-no"]').first().boundingBox())!;
  expect(Math.abs(noBox.width - firstNo.width)).toBeLessThan(1.5);

  // 「收件箱」: the same numbering
  await page.getByTestId('slice-inbox').click();
  await expect(page.getByTestId('slice-inbox')).toHaveClass(/on/);
  await expect.poll(async () => (await rowKeys(page)).length).toBeGreaterThan(0);
  expect(await nos()).toEqual(count((await rowKeys(page)).length));
  await shot(page, '765-inbox-numbered');

  // back to every item: the number goes
  await page.getByTestId('slice-inbox').click();
  await expect(page.getByTestId('row-no')).toHaveCount(0);
  expect((await heads())[0]).toBe('col-head:title');
  await app.close();
});

test('GitHub#922: the number sits on the first line of the title in both flat lists — a title that wraps, and a one-line title in a row its labels make tall', async () => {
  // two open issues (made ME's, with the pending label) and ME's completed ones get the titles and labels this is about
  const open = [...new Set<number>(contents.filter((c: any) => c.state === 'OPEN').map((c: any) => c.number))];
  const [WRAPS, TALL] = open;
  const LONG = '标题比较长、一行放不下 and goes on in English 的条目，'.repeat(4);
  const data = loadCavilProjectPages();
  const walk = (v: any): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== 'object') return;
    const c = v.content;
    if (c?.__typename === 'Issue' && c.labels) {
      if (c.number === WRAPS || c.number === TALL) {
        const more = c.number === TALL ? Array.from({ length: 12 }, (_, i) => ({ name: `area/label-${i}`, color: '0e8a16' })) : [];
        c.author = { ...c.author, login: ME };
        c.title = c.number === WRAPS ? LONG : '短标题';
        c.labels = { ...c.labels, nodes: [...c.labels.nodes, { name: 'pending/human', color: 'd93f0b' }, ...more] };
      } else if (c.state === 'CLOSED' && isMineRaw(c)) c.title = LONG;
    }
    Object.values(v).forEach(walk);
  };
  walk(data);
  await env.fake.close();
  env.fake = await startFakeGitHub({ viewer: ME, projects: new Map([['org/gigleai/11', data]]) });

  const app = await launchApp(env);
  const page = app.page;
  await ready(page);
  // per row: how far the number's baseline is from the baseline of the title's first line, the title's lines, the heights
  const measure = (key?: string) =>
    page.$$eval(`[data-testid="row"]${key ? `[data-key="${key}"]` : ''}`, (rs) =>
      rs.map((r) => {
        // an empty inline-block put first in a cell stands on the baseline of its first line
        const baseline = (cell: Element) => {
          const probe = document.createElement('span');
          probe.style.cssText = 'display:inline-block;width:0;height:0';
          cell.insertBefore(probe, cell.firstChild);
          const y = probe.getBoundingClientRect().bottom;
          probe.remove();
          return y;
        };
        const link = r.querySelector('[data-testid="row-title"]')!;
        return {
          no: r.querySelector('[data-testid="row-no"]')!.textContent,
          off: Math.abs(baseline(r.querySelector('[data-testid="row-no"]')!) - baseline(r.querySelector('[data-testid="title-cell"]')!)),
          lines: link.getClientRects().length,
          titleHeight: link.getBoundingClientRect().height,
          rowHeight: r.getBoundingClientRect().height,
        };
      }),
    );
  const key = (n: number) => `${lc(REPO)}#${n}`;

  await page.getByTestId('slice-inbox').click();
  await expect.poll(() => rowKeys(page)).toEqual(expect.arrayContaining([key(WRAPS), key(TALL)]));
  const [wraps] = await measure(key(WRAPS));
  expect(wraps.no).toMatch(/^\d+$/);
  expect(wraps.lines).toBeGreaterThan(1);
  expect(wraps.off).toBeLessThan(1);
  const [tall] = await measure(key(TALL));
  expect(tall.no).toMatch(/^\d+$/);
  expect(tall.lines).toBe(1);
  expect(tall.rowHeight).toBeGreaterThan(tall.titleHeight * 3);
  expect(tall.off).toBeLessThan(1);
  await shot(page, '922-inbox-first-line');

  await page.getByTestId('slice-done').click();
  await page.getByTestId('done-days').selectOption('30');
  await expect.poll(async () => (await measure()).filter((r) => r.lines > 1).length).toBeGreaterThan(0);
  for (const r of await measure()) expect(r.off).toBeLessThan(1);
  await shot(page, '922-done-first-line');
  await app.close();
});

// GitHub#773: two open PRs of ME, each closing an open issue of ME that carries no pending label, picked from the
// recording; the PRs get the pending label here (and nothing else does), so 收件箱 lists the two PRs and not their issues.
function prsWithIssues(): { pr: number; issue: number }[] {
  const nodes = loadCavilProjectPages().flatMap((pg: any) => pg.items.nodes).map((n: any) => n.content).filter((c: any) => c?.number != null);
  const prs = new Map(nodes.filter((c: any) => c.__typename === 'PullRequest').map((c: any) => [c.number, c]));
  const out: { pr: number; issue: number }[] = [];
  for (const c of nodes) {
    if (c.__typename !== 'Issue' || c.state !== 'OPEN' || !isMineRaw(c)) continue;
    const ref = (c.closedByPullRequestsReferences?.nodes ?? [])[0];
    const p: any = ref && prs.get(ref.number);
    if (p && p.state === 'OPEN' && isMineRaw(p) && !out.some((o) => o.pr === p.number)) out.push({ pr: p.number, issue: c.number });
  }
  return out.slice(0, 2);
}

test('GitHub#773: a listed PR brings its issue along in 「收件箱」 — faded, 「随 PR 显示」, no number, not counted — the PR under it; 「PR 放在 issue 下」 off: the PRs alone', async () => {
  const pairs = prsWithIssues();
  expect(pairs).toHaveLength(2);
  const data = loadCavilProjectPages();
  let labelled = 0;
  const walk = (v: any): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== 'object') return;
    if (v.content?.__typename === 'PullRequest' && pairs.some((p) => p.pr === v.content.number) && v.content.labels) {
      v.content.labels = { ...v.content.labels, nodes: [...v.content.labels.nodes, { name: 'pending/human', color: 'd93f0b' }] };
      labelled++;
    }
    Object.values(v).forEach(walk);
  };
  walk(data);
  expect(labelled).toBe(2);
  await env.fake.close();
  env.fake = await startFakeGitHub({ viewer: ME, projects: new Map([['org/gigleai/11', data]]) });
  env.fake.state.inbox.pollSecs = 1;
  env.fake.state.inbox.threads = [];

  const app = await launchApp(env);
  const page = app.page;
  await ready(page);
  const all = await items(page);
  const key = (n: number) => `${lc(REPO)}#${n}`;
  // the issues are in the window and not pending themselves; the PRs are, and nothing else of ME is
  for (const p of pairs) {
    expect(human(all.find((i) => i.key === key(p.pr))!)).toBe(true);
    expect(human(all.find((i) => i.key === key(p.issue))!)).toBe(false);
  }
  const prs = pairs.map((p) => all.find((i) => i.key === key(p.pr))!).sort(newest);
  const issueOf = (pr: Item) => key(pairs.find((p) => key(p.pr) === pr.key)!.issue);

  await page.getByTestId('slice-inbox').click();
  const want = prs.flatMap((p) => [issueOf(p), p.key]);
  await expect.poll(() => groupKeys(page, 'flat:inbox:pending')).toEqual(want);
  const row = (k: string) => page.locator(`[data-testid="row"][data-key="${k}"]`);
  for (const p of prs) {
    const issue = row(issueOf(p));
    await expect(issue).toHaveAttribute('data-carried', '');
    await expect(issue).toHaveClass(/pulled/);
    await expect(issue.getByTestId('carried-tag')).toHaveText('随 PR 显示');
    await expect(issue).toHaveAttribute('title', '此 issue 不在收件箱里；因下面的 PR 在收件箱里而显示');
    await expect(issue.getByTestId('row-no')).toHaveText('');
    await expect(row(p.key)).toHaveAttribute('data-under', issueOf(p));
    await expect(row(p.key)).toHaveAttribute('data-depth', '1');
    await expect(row(p.key)).not.toHaveAttribute('data-carried', '');
  }
  // only the PRs are numbered and counted: 1, 2 down the list, the group head and the left column say 2
  expect(await page.$$eval('[data-testid="group"][data-key="flat:inbox:pending"] [data-testid="row"] [data-testid="row-no"]', (cs) => cs.map((c) => c.textContent))).toEqual(['', '1', '', '2']);
  await expect(page.locator('[data-testid="group"][data-key="flat:inbox:pending"] [data-testid="group-count"]')).toHaveText('2');
  await expect(page.getByTestId('slice-inbox-count')).toHaveText('2');
  await shot(page, '773-inbox-carried');
  // GitHub#820: a grouped table's guide line (a 1px background on the title cell) lines up only with a grouped
  // table's indent; the flat list draws none under its one head — the ordinary table grouped by status does
  const guide = (sel: string) => page.$$eval(`${sel} [data-testid="row"] [data-testid="title-cell"]`, (cs) => cs.map((c) => getComputedStyle(c).backgroundImage));
  const inboxGuides = await guide('[data-testid="group"][data-key="flat:inbox:pending"]');
  expect(inboxGuides).toHaveLength(4);
  expect(inboxGuides.every((b) => b === 'none')).toBe(true);
  await page.evaluate(() => (window as any).cavil.setView({ table: { slice: null, groupBy: 'status' } }));
  await expect(page.locator('[data-testid="row-no"]')).toHaveCount(0);
  await expect.poll(async () => (await guide('[data-testid="group"]')).length).toBeGreaterThan(0);
  const tableGuides = await guide('[data-testid="group"]');
  expect(tableGuides.every((b) => b.startsWith('linear-gradient'))).toBe(true);
  await page.getByTestId('slice-inbox').click();
  await expect.poll(() => groupKeys(page, 'flat:inbox:pending')).toEqual(want);

  // 「PR 放在 issue 下」 off: the PRs alone, at the top level, as before
  await page.evaluate(() => (window as any).cavil.setView({ prsUnderIssues: false }));
  await expect.poll(() => groupKeys(page, 'flat:inbox:pending')).toEqual(prs.map((p) => p.key));
  await expect(page.locator('[data-testid="row"][data-carried]')).toHaveCount(0);
  expect(await page.$$eval('[data-testid="row"] [data-testid="row-no"]', (cs) => cs.map((c) => c.textContent))).toEqual(['1', '2']);
  await expect(page.getByTestId('slice-inbox-count')).toHaveText('2');
  await app.close();
});

test('GitHub#889: an issue and the PR under it are one block — no line inside, a darker line between blocks, every second block shaded; short columns on one line; on a phone one card per block', async () => {
  const pairs = prsWithIssues();
  expect(pairs).toHaveLength(2);
  const data = loadCavilProjectPages();
  const walk = (v: any): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== 'object') return;
    if (v.content?.__typename === 'PullRequest' && pairs.some((p) => p.pr === v.content.number) && v.content.labels) {
      v.content.labels = { ...v.content.labels, nodes: [...v.content.labels.nodes, { name: 'pending/human', color: 'd93f0b' }] };
    }
    Object.values(v).forEach(walk);
  };
  walk(data);
  await env.fake.close();
  env.fake = await startFakeGitHub({ viewer: ME, projects: new Map([['org/gigleai/11', data]]) });
  env.fake.state.inbox.pollSecs = 1;
  env.fake.state.inbox.threads = [];

  const app = await launchApp(env);
  const page = app.page;
  await ready(page);
  const key = (n: number) => `${lc(REPO)}#${n}`;
  await page.getByTestId('slice-inbox').click();
  const G = '[data-testid="group"][data-key="flat:inbox:pending"]';
  // the list is issue, its PR, issue, its PR (GitHub#773): two blocks of two rows
  await expect.poll(async () => (await groupKeys(page, 'flat:inbox:pending')).length).toBe(4);
  const keys = await groupKeys(page, 'flat:inbox:pending');
  expect(new Set(keys)).toEqual(new Set(pairs.flatMap((p) => [key(p.issue), key(p.pr)])));
  await page.mouse.move(1, 1);
  const look = () =>
    page.$$eval(`${G} [data-testid="row"]`, (rs) =>
      rs.map((r) => {
        const td = r.querySelector('[data-testid="title-cell"]')!;
        return { block: r.getAttribute('data-block'), carried: r.hasAttribute('data-carried'), bg: getComputedStyle(r).backgroundColor, line: getComputedStyle(td).borderBottomColor };
      }),
    );
  const NONE = 'rgba(0, 0, 0, 0)';
  const ALT = 'rgb(246, 248, 250)'; // --row-alt
  const BORDER = 'rgb(209, 217, 224)'; // --border, darker than the line the table draws elsewhere
  expect(await look()).toEqual([
    { block: '0', carried: true, bg: NONE, line: NONE },
    { block: '0', carried: false, bg: NONE, line: BORDER },
    { block: '1', carried: true, bg: ALT, line: NONE },
    { block: '1', carried: false, bg: ALT, line: BORDER },
  ]);
  // the carried issue is faded, its block colour is not (the colour is on the row, the fading on its cells)
  expect(Number(await page.locator(`${G} [data-testid="row"]`).nth(2).locator('td').first().evaluate((e) => getComputedStyle(e).opacity))).toBeLessThan(1);
  // hover and the open row still paint over the shade
  const third = page.locator(`${G} [data-testid="row"]`).nth(3);
  await third.getByTestId('row-ref').hover();
  await expect.poll(() => third.locator('td').first().evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(238, 241, 244)'); // --hover
  await page.mouse.move(1, 1);
  // the short columns stay on one line in a sized table, the author is an avatar with the name on hover (GitHub#903)
  await page.evaluate(() => (window as any).cavil.setView({ table: { columns: ['title', 'author', 'assignees', 'labels', 'updated'], widths: { author: 60 } } }));
  await expect(page.locator('table.items.sized')).toHaveCount(1);
  const author = page.locator(`${G} [data-testid="row"]`).nth(1).locator('[data-testid="cell-author"]');
  const login = (await items(page)).find((i) => i.key === keys[1])!.author!;
  await expect(author.getByTestId('avatar')).toHaveAttribute('title', login);
  await expect(author).toHaveText('');
  await shot(page, '889-blocks-wide');
  // dark: the shade is its own colour, apart from the surface, the hover and the open row
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(async () => (await look())[2].bg).toBe('rgb(26, 32, 41)'); // --row-alt, dark
  const tokens = await page.evaluate(() => {
    const st = getComputedStyle(document.documentElement);
    return ['--surface', '--row-alt', '--hover', '--accent-subtle'].map((n) => st.getPropertyValue(n).trim());
  });
  expect(new Set(tokens).size).toBe(4);
  await shot(page, '889-blocks-wide-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(async () => (await look())[2].bg).toBe(ALT);

  // ---- a phone: a block is one card; blocks are cards 8 apart; no shading ----
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.getByTestId('app-root').getAttribute('data-layout')).toBe('narrow');
  const cards = () =>
    page.$$eval(`${G} [data-testid="row"]`, (rs) =>
      rs.map((r) => {
        const b = r.getBoundingClientRect();
        const st = getComputedStyle(r);
        const title = r.querySelector('[data-testid="row-title"]')!.getBoundingClientRect();
        const cellLines = [...r.querySelectorAll('td')].filter((td) => getComputedStyle(td).display !== 'none' && getComputedStyle(td).boxShadow !== 'none').length;
        return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, titleLeft: title.left, bg: st.backgroundColor, radiusTop: st.borderTopLeftRadius, radiusBottom: st.borderBottomLeftRadius, line: getComputedStyle(r, '::before').borderTopWidth, cellLines };
      }),
    );
  const c = await cards();
  for (const [a, b] of [[0, 1], [2, 3]]) {
    expect(Math.abs(c[b].top - c[a].bottom)).toBeLessThan(0.5); // the PR's row touches its issue's
    expect([c[b].left, c[b].right]).toEqual([c[a].left, c[a].right]); // same card edges
    expect(c[b].titleLeft - c[a].titleLeft).toBeGreaterThan(31); // the PR sits 32 in, inside the card
    expect(c[b].titleLeft - c[a].titleLeft).toBeLessThan(33);
    expect(c[b].line).toBe('1px'); // a thin line between them
    expect(c[a].radiusTop).toBe('8px');
    expect(c[a].radiusBottom).toBe('0px');
    expect(c[b].radiusTop).toBe('0px');
    expect(c[b].radiusBottom).toBe('8px');
  }
  expect(Math.round(c[2].top - c[1].bottom)).toBe(8); // blocks stay 8 apart
  expect(new Set(c.map((x) => x.bg)).size).toBe(1); // no shading on a phone
  expect(c.map((x) => x.cellLines)).toEqual([0, 0, 0, 0]); // no line between a card's cells (the wide table's)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(page, '889-blocks-phone');
  // a block of one row is the card it always was: PRs alone at the top level
  await page.evaluate(() => (window as any).cavil.setView({ prsUnderIssues: false }));
  await expect.poll(async () => (await groupKeys(page, 'flat:inbox:pending')).length).toBe(2);
  const solo = await cards();
  for (const x of solo) expect([x.radiusTop, x.radiusBottom, x.line]).toEqual(['8px', '8px', '0px']);
  expect(Math.round(solo[1].top - solo[0].bottom)).toBe(8);
  await page.setViewportSize({ width: 1280, height: 800 });
  await app.close();
});

test('GitHub#813: ⌘1 / ⌘2 / ⌘3 (Ctrl+1 / 2 / 3 elsewhere) go to 收件箱 / 最近完成 / 全部 from any page, the discussion included — not while the shortcut list is up; the buttons say their keys', async () => {
  const { page, close } = await launchApp(env);
  await ready(page);
  // the window under test is not a Mac: Ctrl+N
  const INBOX = 'Control+1';
  const DONE = 'Control+2';
  const ALL = 'Control+3';
  const layoutNow = () => page.locator('[data-testid="layout"] button.on').getAttribute('data-value');
  const sliceNow = () => page.evaluate(async () => (await (window as any).cavil.get()).state.view.table.slice as string | null);
  const blur = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  // ---- from the board: one key, straight into 收件箱 (layout and group change together) ----
  await page.locator('[data-testid="layout"] button[data-value="board"]').click();
  await expect(page.getByTestId('board')).toBeVisible();
  await blur();
  await page.keyboard.press(INBOX);
  await expect(page.getByTestId('table')).toBeVisible();
  expect(await layoutNow()).toBe('table');
  await expect(page.getByTestId('slice-inbox')).toHaveClass(/on/);
  expect(await sliceNow()).toBe('@inbox');
  await expect(page.getByTestId('list-line')).toBeVisible();
  // pressed again it stays (the button's "click again to go back" is the mouse's)
  await page.keyboard.press(INBOX);
  await page.waitForTimeout(200);
  await expect(page.getByTestId('slice-inbox')).toHaveClass(/on/);
  // ⌘2: 最近完成, and it stays there too
  await page.keyboard.press(DONE);
  await expect(page.getByTestId('slice-done')).toHaveClass(/on/);
  await expect(page.getByTestId('slice-inbox')).not.toHaveClass(/on/);
  expect(await sliceNow()).toBe('@done');
  await page.keyboard.press(DONE);
  await page.waitForTimeout(200);
  expect(await sliceNow()).toBe('@done');
  // from the board again: 最近完成 in one step
  await page.locator('[data-testid="layout"] button[data-value="board"]').click();
  await blur();
  await page.keyboard.press(DONE);
  await expect(page.getByTestId('slice-done')).toHaveClass(/on/);
  expect(await layoutNow()).toBe('table');
  // ⌘3: 全部 — no group picked, every item
  await page.keyboard.press(ALL);
  await expect(page.locator('[data-testid="slice"][data-value=""]')).toHaveClass(/on/);
  await expect(page.getByTestId('slice-done')).not.toHaveClass(/on/);
  expect(await sliceNow()).toBeNull();
  await expect(page.getByTestId('list-line')).toHaveCount(0);
  // from a repository's group too
  await page.locator('[data-testid="slice"][data-value]:not([data-value=""])').first().click();
  expect(await sliceNow()).not.toBeNull();
  await blur();
  await page.keyboard.press(ALL);
  await expect.poll(sliceNow).toBeNull();
  // the keys of the first version do nothing any more
  await page.keyboard.press('Control+Shift+4');
  await page.waitForTimeout(300);
  expect(await sliceNow()).toBeNull();

  // ---- the tooltips name the keys ----
  await expect(page.getByTestId('slice-inbox')).toHaveAttribute('title', /（Ctrl\+1）$/);
  await expect(page.getByTestId('slice-done')).toHaveAttribute('title', /（Ctrl\+2）$/);
  await expect(page.locator('[data-testid="slice"][data-value=""]')).toHaveAttribute('title', /（Ctrl\+3）$/);

  // ---- the shortcut list up: the key does nothing; closed, it goes ----
  await page.keyboard.press('?');
  await expect(page.getByTestId('shortcut-help')).toBeVisible();
  const rows = await page.getByTestId('shortcut-help').getByTestId('shortcut-row').evaluateAll((rs) => rs.map((r) => r.getAttribute('data-id')));
  expect(rows.slice(rows.indexOf('viewBoard'), rows.indexOf('viewBoard') + 6)).toEqual(['viewBoard', 'viewTable', 'viewGraph', 'viewInbox', 'viewDone', 'viewAll']);
  await expect(page.locator('[data-testid="shortcut-row"][data-id="tabAt"]')).toContainText('Ctrl4 … Ctrl9');
  await page.keyboard.press(INBOX);
  await page.waitForTimeout(300);
  await expect(page.getByTestId('shortcut-help')).toBeVisible();
  expect(await sliceNow()).toBeNull();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('shortcut-help')).toHaveCount(0);
  await page.keyboard.press(INBOX);
  await expect(page.getByTestId('slice-inbox')).toHaveClass(/on/);

  // ---- from a detail tab in front: home comes forward, showing 全部 ----
  await page.locator('[data-testid="row"] [data-testid="title-cell"]').first().click({ modifiers: ['Control'] });
  await expect(page.getByTestId('tab-home')).toHaveAttribute('data-front', 'no');
  await blur();
  await page.keyboard.press(ALL);
  await expect(page.getByTestId('tab-home')).toHaveAttribute('data-front', 'yes');
  await expect(page.getByTestId('table')).toBeVisible();
  await expect.poll(sliceNow).toBeNull();

  // ---- from inside the discussion of a detail tab: the frame passes the key on ----
  await page.getByTestId('tab').first().click();
  await expect(page.getByTestId('tab-home')).toHaveAttribute('data-front', 'no');
  const frameEl = page.getByTestId('timeline-frame');
  await expect(frameEl).toHaveAttribute('data-ready', 'yes', { timeout: 15_000 });
  await page.frameLocator('[data-testid="timeline-frame"]').locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press(DONE);
  await expect(page.getByTestId('tab-home')).toHaveAttribute('data-front', 'yes');
  await expect(page.getByTestId('slice-done')).toHaveClass(/on/);

  // ---- from the settings page: back to the board page, in 收件箱 ----
  await page.getByTestId('open-settings').click();
  await expect(page.getByTestId('settings')).toBeVisible();
  await blur();
  await page.keyboard.press(INBOX);
  await expect(page.getByTestId('settings')).toHaveCount(0);
  await expect(page.getByTestId('slice-inbox')).toHaveClass(/on/);
  await shot(page, 'inbox-813-keys');
  await close();
});

test('GitHub#841: 「收件箱」\'s 待我处理 leaves the pending label out of its rows\' labels cell — not of an issue brought along, not of a notified row, not in 全部; the cell still opens its editor with the label ticked; the narrow layout too', async () => {
  const pairs = prsWithIssues();
  expect(pairs).toHaveLength(2);
  const contentsOf = (data: any) => data.flatMap((pg: any) => pg.items.nodes).map((n: any) => n.content).filter((c: any) => c?.number != null);
  // a notified issue of ME that has labels of its own and is in no pair
  const noted: number = contentsOf(loadCavilProjectPages()).find(
    (c: any) => c.__typename === 'Issue' && c.state === 'OPEN' && isMineRaw(c) && (c.labels?.nodes ?? []).length > 0 && !pairs.some((p) => p.issue === c.number || p.pr === c.number),
  )?.number;
  expect(typeof noted).toBe('number');
  const data = loadCavilProjectPages();
  const HUMAN = { name: 'pending/human', color: 'd93f0b' };
  let changed = 0;
  const walk = (v: any): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== 'object') return;
    const c = v.content;
    if (c && typeof c === 'object' && c.labels && c.number != null) {
      // both PRs wait for a human: listed in 待我处理, each bringing its issue along
      if (c.__typename === 'PullRequest' && pairs.some((p) => p.pr === c.number)) {
        c.labels = { ...c.labels, nodes: [...c.labels.nodes, HUMAN] };
        changed++;
      }
      // the first pair's issue waits for a human too, but is someone else's: not listed, only brought along by its PR
      if (c.__typename === 'Issue' && c.number === pairs[0].issue) {
        c.labels = { ...c.labels, nodes: [...c.labels.nodes, HUMAN] };
        c.author = { ...(c.author ?? {}), login: 'someone-else' };
        if (c.assignees) c.assignees = { ...c.assignees, nodes: [] };
        changed++;
      }
    }
    Object.values(v).forEach(walk);
  };
  walk(data);
  expect(changed).toBeGreaterThanOrEqual(3);
  await env.fake.close();
  env.fake = await startFakeGitHub({ viewer: ME, projects: new Map([['org/gigleai/11', data]]) });
  env.fake.state.inbox.pollSecs = 1;
  env.fake.state.inbox.threads = [];
  notify(noted, '9101', 'mention');

  const app = await launchApp(env);
  const page = app.page;
  await ready(page);
  app.desktop.push({ kind: 'active' });
  await expect.poll(async () => (app.desktop.push({ kind: 'tick' }), env.fake.log.filter((e) => e.operation === 'notifications' && e.status === 200).length), { timeout: 15_000 }).toBeGreaterThan(0);
  const all = await items(page);
  const key = (n: number) => `${lc(REPO)}#${n}`;
  const byKey = (k: string) => all.find((i) => i.key === k)!;
  const prKeys = pairs.map((p) => key(p.pr));
  const carriedPending = key(pairs[0].issue);
  // the window holds what was set up: the PRs and the brought-along issue carry the label; that issue is not ME's
  for (const k of [...prKeys, carriedPending]) expect(human(byKey(k))).toBe(true);
  expect(mine(byKey(carriedPending))).toBe(false);
  expect(human(byKey(key(noted)))).toBe(false);

  const labelsOf = (k: string, scope = '') => page.$$eval(`${scope} [data-testid="row"][data-key="${k}"] [data-testid="cell"][data-col="labels"] .label`, (ls) => ls.map((l) => l.textContent));
  const want = (k: string, drop: boolean) => byKey(k).labels.map((l) => l.name).filter((n) => !drop || n !== 'pending/human');
  const pendingGroup = '[data-testid="group"][data-key="flat:inbox:pending"]';

  await page.getByTestId('slice-inbox').click();
  await expect.poll(() => groupKeys(page, 'flat:inbox:pending')).toEqual(expect.arrayContaining([...prKeys, carriedPending]));
  await expect.poll(() => groupKeys(page, 'flat:inbox:notified')).toEqual([key(noted)]);
  // 待我处理's listed rows: every label but the pending one — and they did have other labels to show
  for (const k of prKeys) {
    await expect.poll(() => labelsOf(k, pendingGroup)).toEqual(want(k, true));
    expect(want(k, false)).toContain('pending/human');
  }
  // the issue brought along by its PR is not there for the label: it shows it
  await expect(page.locator(`${pendingGroup} [data-testid="row"][data-key="${carriedPending}"]`)).toHaveAttribute('data-carried', '');
  expect(await labelsOf(carriedPending, pendingGroup)).toEqual(want(carriedPending, false));
  expect(await labelsOf(carriedPending, pendingGroup)).toContain('pending/human');
  // a notified row: all its labels, as before
  expect(await labelsOf(key(noted))).toEqual(want(key(noted), false));
  expect((await labelsOf(key(noted))).length).toBeGreaterThan(0);
  await shot(page, '841-inbox-no-pending-label');

  // the cell still opens the label editor, the pending label ticked there
  await page.locator(`${pendingGroup} [data-testid="row"][data-key="${prKeys[0]}"] [data-testid="cell"][data-col="labels"]`).click();
  await expect(page.locator('[data-testid="cell-label-picker"] [data-testid="picker-item"][data-name="pending/human"]')).toHaveAttribute('data-checked', 'yes');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('cell-label-picker')).toHaveCount(0);

  // the narrow layout: the same rows, the same labels left out
  await page.setViewportSize({ width: NARROW_BELOW - 1, height: 800 });
  await expect.poll(() => page.getByTestId('app-root').getAttribute('data-layout')).toBe('narrow');
  for (const k of prKeys) await expect.poll(() => labelsOf(k, pendingGroup)).toEqual(want(k, true));
  expect(await labelsOf(carriedPending, pendingGroup)).toContain('pending/human');
  await page.setViewportSize({ width: 1280, height: 800 });

  // 全部: the ordinary table shows the label on the same items
  await page.getByTestId('slice-inbox').click();
  await expect(page.getByTestId('slice-inbox')).not.toHaveClass(/on/);
  for (const k of prKeys) await expect.poll(() => labelsOf(k)).toEqual(want(k, false));
  await app.close();
});

test('GitHub#841: a repository that names its pending label itself — 待我处理 leaves that name out whatever its case, an item with only it shows an empty cell that still opens the editor with it ticked; 全部 shows it', async () => {
  // two open issues of ME: one carries only "Needs-Me", one "Needs-Me" and "bug"; the repository's pending
  // label is set to "needs-me" (another case), so 待我处理 lists both and must leave "Needs-Me" out — never "pending/human"
  const CUSTOM = { name: 'Needs-Me', color: '5319e7' };
  const BUG = { name: 'bug', color: 'd73a4a' };
  const [ONLY, MORE]: number[] = openMine.slice(0, 2).map((c: any) => c.number);
  expect([ONLY, MORE].every((n) => typeof n === 'number')).toBe(true);
  const data = loadCavilProjectPages();
  let changed = 0;
  const walk = (v: any): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== 'object') return;
    const c = v.content;
    if (c && typeof c === 'object' && c.__typename === 'Issue' && c.labels && (c.number === ONLY || c.number === MORE)) {
      c.labels = { ...c.labels, nodes: c.number === ONLY ? [CUSTOM] : [CUSTOM, BUG] };
      changed++;
    }
    Object.values(v).forEach(walk);
  };
  walk(data);
  expect(changed).toBeGreaterThanOrEqual(2);
  await env.fake.close();
  env.fake = await startFakeGitHub({ viewer: ME, projects: new Map([['org/gigleai/11', data]]) });
  env.fake.state.inbox.pollSecs = 1;
  env.fake.state.inbox.threads = [];

  let app = await launchApp(env);
  await ready(app.page);
  await expect.poll(async () => (await stored(app)).snapshots.length, { timeout: 20_000 }).toBeGreaterThan(0);
  // the repository's own pending label (a per-repository rename), read when the app starts
  await app.backend.call('setSetting', { key: 'repoLabels', value: { [lc(REPO)]: { hand: { human: 'needs-me' } } } });
  await app.close();
  app = await launchApp(env);
  const page = app.page;
  await expect.poll(async () => (await page.evaluate(async () => (await (window as any).cavil.get()).state.repoLabels)) ?? null, { timeout: 15_000 }).toEqual({ [lc(REPO)]: { hand: { human: 'needs-me' } } });
  await expect.poll(async () => (await items(page)).length, { timeout: 15_000 }).toBeGreaterThan(0);
  await page.evaluate(() => (window as any).cavil.setView({ layout: 'table' }));
  const key = (n: number) => `${lc(REPO)}#${n}`;
  const pendingGroup = '[data-testid="group"][data-key="flat:inbox:pending"]';
  const cell = (k: string, scope = '') => page.locator(`${scope} [data-testid="row"][data-key="${k}"] [data-testid="cell"][data-col="labels"]`);
  const labelsOf = (k: string, scope = '') => cell(k, scope).locator('.label').allTextContents();

  await page.getByTestId('slice-inbox').click();
  // listed under the repository's own name (the default "pending/human" is on neither)
  await expect.poll(() => groupKeys(page, 'flat:inbox:pending'), { timeout: 15_000 }).toEqual(expect.arrayContaining([key(ONLY), key(MORE)]));
  await expect.poll(() => labelsOf(key(MORE), pendingGroup)).toEqual(['bug']);
  await expect.poll(() => labelsOf(key(ONLY), pendingGroup)).toEqual([]);
  await shot(page, '841-inbox-custom-label');
  // the empty cell still opens the label editor, the hidden label ticked there
  await cell(key(ONLY), pendingGroup).click();
  await expect(page.locator('[data-testid="cell-label-picker"] [data-testid="picker-item"][data-name="Needs-Me"]')).toHaveAttribute('data-checked', 'yes');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('cell-label-picker')).toHaveCount(0);

  // 全部: the same items show it again
  await page.getByTestId('slice-inbox').click();
  await expect(page.getByTestId('slice-inbox')).not.toHaveClass(/on/);
  await expect.poll(() => labelsOf(key(MORE))).toEqual(['Needs-Me', 'bug']);
  await expect.poll(() => labelsOf(key(ONLY))).toEqual(['Needs-Me']);
  await app.close();
});

// GitHub#840: 收件箱, 最近完成 and 「全部」 (with the repositories) each keep a grouping of their own; 收件箱 grouped by
// priority (the labels named `priority/…`). Here: one pending issue and one notified issue get `priority/p0`, the other
// pending one `priority/p2`, a second notified issue none (any priority label they had is taken off first); the expected groups are worked out from
// the items the window holds, by the rule written out here.
test('GitHub#840: 收件箱 grouped by priority while 「全部」 stays by iteration — each list its own grouping, kept across a restart', async () => {
  const data = pages();
  // PR #844 review round 1, problem 5: an open PR of mine with a notification and priority/p0, whose open issue is
  // someone else's (never listed itself) and has no priority — it comes along only for the PR
  const nodes = recorded.flatMap((pg: any) => pg.items.nodes).map((n: any) => n.content).filter((c: any) => c?.number != null);
  const openPrs = new Map(nodes.filter((c: any) => c.__typename === 'PullRequest' && c.state === 'OPEN' && isMineRaw(c)).map((c: any) => [c.number, c]));
  const host = nodes.find((c: any) => c.__typename === 'Issue' && c.state === 'OPEN' && !isMineRaw(c) && (c.closedByPullRequestsReferences?.nodes ?? []).some((r: any) => openPrs.has(r.number)));
  expect(host).toBeTruthy();
  const pair = { issue: host.number as number, pr: (host.closedByPullRequestsReferences.nodes as any[]).find((r) => openPrs.has(r.number)).number as number };
  const give: Record<number, string> = { [PENDING_OPEN]: 'priority/p0', [NOTIFIED]: 'priority/p0', [PENDING_CLOSED]: 'priority/p2', [NOTIFIED_2]: '', [pair.issue]: '', [pair.pr]: 'priority/p0' };
  let given = 0;
  const walk = (v: any): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== 'object') return;
    if ((v.content?.__typename === 'Issue' || v.content?.__typename === 'PullRequest') && give[v.content.number] !== undefined && v.content.labels) {
      const kept = v.content.labels.nodes.filter((l: any) => !l.name.toLowerCase().startsWith('priority/'));
      const p = give[v.content.number];
      // GitHub#850: the issue brought along for the PR carries the pending label too (someone else's, so never listed itself)
      const extra = v.content.number === pair.issue ? [{ name: 'pending/human', color: 'd93f0b' }] : [];
      v.content.labels = { ...v.content.labels, nodes: [...kept, ...extra, ...(p ? [{ name: p, color: 'b60205' }] : [])] };
      given++;
    }
    Object.values(v).forEach(walk);
  };
  walk(data);
  expect(given).toBe(6);
  await env.fake.close();
  env.fake = await startFakeGitHub({ viewer: ME, projects: new Map([['org/gigleai/11', data]]) });
  env.fake.state.inbox.pollSecs = 1;
  env.fake.state.inbox.threads = [];
  notify(NOTIFIED, '9001', 'mention');
  notify(NOTIFIED_2, '9002', 'assign');
  const prUrl = `${env.fake.api}/repos/${REPO}/pulls/${pair.pr}`;
  env.fake.state.inbox.threads.push({ id: '9003', unread: true, reason: 'review_requested', updated_at: new Date(Date.now() - 60_000).toISOString(), subject: { title: `pr ${pair.pr}`, url: prUrl, latest_comment_url: prUrl, type: 'PullRequest' }, repository: { full_name: REPO } });

  let app = await launchApp(env);
  let page = app.page;
  await ready(page);
  app.desktop.push({ kind: 'active' });
  await expect.poll(async () => (app.desktop.push({ kind: 'tick' }), env.fake.log.filter((e) => e.operation === 'notifications' && e.status === 200).length), { timeout: 15_000 }).toBeGreaterThan(0);
  const all = await items(page);
  const key = (n: number) => `${lc(REPO)}#${n}`;
  const prio = (i: Item) => [...new Set(i.labels.map((l) => l.name.toLowerCase()).filter((n) => n.startsWith('priority/')))];
  const listed = [...all.filter((i) => human(i) && mine(i)), ...[NOTIFIED, NOTIFIED_2, pair.pr].map((n) => all.find((i) => i.key === key(n))!)];
  // the issue is in the window, not listed itself (mine, open, not pending, no notification)
  expect(all.find((i) => i.key === key(pair.issue))).toBeTruthy();
  expect(listed.some((i) => i.key === key(pair.issue))).toBe(false);
  // every listed item in the group of each of its priority labels, 无优先级 for none; groups p0, 无优先级, then p2
  // (GitHub#851: 无优先级 sits right before priority/p2)
  const want = new Map<string, string[]>();
  for (const i of listed) for (const p of prio(i).length ? prio(i).map((p) => `flat:inbox:priority:${p}`) : ['flat:inbox:none']) want.set(p, [...(want.get(p) ?? []), i.key].sort());
  expect(want.get('flat:inbox:priority:priority/p0')).toEqual([key(PENDING_OPEN), key(NOTIFIED), key(pair.pr)].sort());
  expect(want.get('flat:inbox:priority:priority/p2')).toEqual([key(PENDING_CLOSED)]);
  expect(want.get('flat:inbox:none')).toEqual([key(NOTIFIED_2)]);
  const groupOrder = ['flat:inbox:priority:priority/p0', 'flat:inbox:none', 'flat:inbox:priority:priority/p2'];
  expect([...want.keys()].sort()).toEqual([...groupOrder].sort());
  const listedIn = (k: string) => page.$$eval(`[data-testid="group"][data-key="${k}"] [data-testid="row"]:not([data-carried])`, (rs) => rs.map((r) => r.getAttribute('data-key')!));

  // ---- 收件箱: the grouping says whose it is and starts as its two parts ----
  await page.getByTestId('slice-inbox').click();
  await page.getByTestId('open-view-panel').click();
  await expect(page.getByTestId('group-by-label')).toContainText('分组（收件箱）');
  await expect(page.getByTestId('group-by')).toHaveValue('parts');
  await expect.poll(() => page.$$eval('[data-testid="group"]', (gs) => gs.map((g) => g.getAttribute('data-key')))).toEqual(['flat:inbox:pending', 'flat:inbox:notified']);
  await page.getByTestId('group-by').selectOption('priority');
  await expect.poll(() => page.$$eval('[data-testid="group"]', (gs) => gs.map((g) => g.getAttribute('data-key')))).toEqual(groupOrder);
  for (const k of groupOrder) {
    expect((await listedIn(k)).sort(), k).toEqual(want.get(k));
    await expect(page.locator(`[data-testid="group"][data-key="${k}"] [data-testid="group-count"]`)).toHaveText(String(want.get(k)!.length));
  }
  // in p0 the pending one comes first, whatever the update times; the PR's issue right above the PR — brought along
  // (faded, no number, not counted), the PR under it; that issue is nowhere else (not in 无优先级)
  const p0Rows = await page.$$eval('[data-testid="group"][data-key="flat:inbox:priority:priority/p0"] [data-testid="row"]', (rs) =>
    rs.map((r) => [r.getAttribute('data-key'), r.getAttribute('data-depth'), r.getAttribute('data-under'), r.hasAttribute('data-carried'), r.querySelector('[data-testid="row-no"]')?.textContent ?? null]),
  );
  expect(p0Rows).toHaveLength(4);
  expect(p0Rows[0]).toEqual([key(PENDING_OPEN), '0', null, false, '1']);
  const at = p0Rows.findIndex((r) => r[0] === key(pair.issue));
  expect(at).toBeGreaterThan(0);
  expect(p0Rows[at]).toEqual([key(pair.issue), '0', null, true, '']);
  expect(p0Rows[at + 1]).toEqual([key(pair.pr), '1', key(pair.issue), false, expect.any(String)]);
  expect(p0Rows.filter((r) => r[0] === key(NOTIFIED))).toHaveLength(1);
  expect(p0Rows.map((r) => r[4]).filter((n) => n !== '')).toEqual(['1', '2', '3']);
  await expect(page.locator(`[data-testid="row"][data-key="${key(pair.issue)}"]`)).toHaveCount(1);
  await expect(page.locator(`[data-testid="row"][data-key="${key(pair.pr)}"] [data-testid="inbox-why"]`)).toHaveAttribute('data-why', 'review_requested');
  await expect(page.locator('[data-testid="group"][data-key="flat:inbox:priority:priority/p0"] [data-testid="group-label"]')).toHaveText('priority/p0');
  await expect(page.locator('[data-testid="group"][data-key="flat:inbox:none"] [data-testid="group-head"] b')).toHaveText('无优先级');
  // GitHub#850: regrouped, a row listed for the pending label still leaves it out of its labels cell (GitHub#841 did
  // only in 待我处理); the issue brought along for the PR carries the label too and keeps it, with its 随 PR 显示 tag
  const p0Labels = (n: number) => page.$$eval(`[data-testid="group"][data-key="flat:inbox:priority:priority/p0"] [data-testid="row"][data-key="${key(n)}"] [data-testid="cell"][data-col="labels"] .label`, (ls) => ls.map((l) => l.textContent));
  await expect.poll(() => p0Labels(PENDING_OPEN)).toContain('priority/p0');
  expect(await p0Labels(PENDING_OPEN)).not.toContain('pending/human');
  expect(all.find((i) => i.key === key(PENDING_OPEN))!.labels.map((l) => l.name)).toContain('pending/human');
  expect(await p0Labels(pair.issue)).toContain('pending/human');
  await expect(page.locator(`[data-testid="row"][data-key="${key(pair.issue)}"] [data-testid="carried-tag"]`)).toHaveCount(1);
  expect(await p0Labels(NOTIFIED)).toContain('priority/p0');
  // the cell still opens the label editor, the pending label ticked there
  await page.locator(`[data-testid="group"][data-key="flat:inbox:priority:priority/p0"] [data-testid="row"][data-key="${key(PENDING_OPEN)}"] [data-testid="cell"][data-col="labels"]`).click();
  await expect(page.locator('[data-testid="cell-label-picker"] [data-testid="picker-item"][data-name="pending/human"]')).toHaveAttribute('data-checked', 'yes');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('cell-label-picker')).toHaveCount(0);
  await expect(page.locator(`[data-testid="row"][data-key="${key(NOTIFIED)}"] [data-testid="inbox-why"]`)).toHaveAttribute('data-why', 'mention');
  await expect(page.getByTestId('group-add')).toHaveCount(0);
  await expect(page.getByTestId('list-line')).toContainText('按优先级分组');
  // the left column's number still counts only what waits on the human
  await expect(page.getByTestId('slice-inbox-count')).toHaveText(String(listed.filter((i) => human(i)).length));
  await shot(page, 'inbox-840-priority');

  // ---- 「全部」: still by iteration, its own setting; changed there, 收件箱 keeps priority ----
  await page.locator('[data-testid="slice"][data-value=""]').click();
  await expect(page.getByTestId('group-by-label')).toContainText('分组（全部和各仓库）');
  await expect(page.getByTestId('group-by')).toHaveValue('iteration');
  await expect.poll(() => page.$$eval('[data-testid="group"]', (gs) => gs.map((g) => g.getAttribute('data-key')!).filter((k) => k.startsWith('flat:') || k.includes('priority:')))).toEqual([]);
  // 「全部」 shows the pending label on the same item again
  await expect(page.locator(`[data-testid="row"][data-key="${key(PENDING_OPEN)}"] [data-testid="cell"][data-col="labels"]`).first()).toContainText('pending/human');
  await page.getByTestId('group-by').selectOption('status');
  await page.getByTestId('slice-inbox').click();
  await expect(page.getByTestId('group-by')).toHaveValue('priority');
  await expect.poll(() => page.$$eval('[data-testid="group"]', (gs) => gs.map((g) => g.getAttribute('data-key')))).toEqual(groupOrder);
  // 最近完成 has its own, not grouped to start with
  await page.getByTestId('slice-done').click();
  await expect(page.getByTestId('group-by-label')).toContainText('分组（最近完成）');
  await expect(page.getByTestId('group-by')).toHaveValue('none');
  await expect(page.locator('[data-testid="group-by"] option[value="parts"]')).toHaveCount(0);
  await expect.poll(() => page.$$eval('[data-testid="group"]', (gs) => gs.map((g) => g.getAttribute('data-key')))).toEqual(['flat:done']);
  await page.getByTestId('group-by').selectOption('repo');
  await expect.poll(() => page.$$eval('[data-testid="group"]', (gs) => gs.map((g) => g.getAttribute('data-key')))).toEqual([`flat:done:repo:${lc(REPO)}`]);

  // ---- a restart keeps all three ----
  await page.getByTestId('slice-inbox').click();
  await expect
    .poll(async () => (({ slice, lists, groupBy }) => ({ slice, lists, groupBy }))((await stored(app)).settings.view.table), { timeout: 20_000 })
    .toEqual({ slice: '@inbox', lists: { inbox: 'priority', done: 'repo' }, groupBy: 'status' });
  await app.close();
  app = await launchApp(env);
  page = app.page;
  await expect(page.getByTestId('table')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => page.$$eval('[data-testid="group"]', (gs) => gs.map((g) => g.getAttribute('data-key')))).toEqual(groupOrder);
  await page.getByTestId('open-view-panel').click();
  await expect(page.getByTestId('group-by')).toHaveValue('priority');
  await page.locator('[data-testid="slice"][data-value=""]').click();
  await expect(page.getByTestId('group-by')).toHaveValue('status');
  await page.getByTestId('slice-done').click();
  await expect(page.getByTestId('group-by')).toHaveValue('repo');
  await expect.poll(() => page.$$eval('[data-testid="group"]', (gs) => gs.map((g) => g.getAttribute('data-key')))).toEqual([`flat:done:repo:${lc(REPO)}`]);
  await app.close();
});

// GitHub#882: 收件箱 grouped by priority — a row dragged to another group changes the item's priority labels on GitHub.
// Here the two pending issues of ME and two notified ones carry: PENDING_OPEN none, PENDING_CLOSED priority/p0, NOTIFIED
// priority/p1, NOTIFIED_2 priority/p3 (any priority label they had is taken off first). The repository's label list
// holds p0 and p1 but not p3 (an item can carry a label the repository has since deleted), so a drop on p3 is refused.
test('GitHub#882: 收件箱 grouped by priority — dragging a row to another group adds its label, then takes the old one off; a label the repository lacks is refused; 「全部」 too', async () => {
  const data = pages();
  const give: Record<number, string> = { [PENDING_OPEN]: '', [PENDING_CLOSED]: 'priority/p0', [NOTIFIED]: 'priority/p1', [NOTIFIED_2]: 'priority/p3' };
  let given = 0;
  const walk = (v: any): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== 'object') return;
    if (v.content?.__typename === 'Issue' && give[v.content.number] !== undefined && v.content.labels) {
      const kept = v.content.labels.nodes.filter((l: any) => !l.name.toLowerCase().startsWith('priority/'));
      const p = give[v.content.number];
      v.content.labels = { ...v.content.labels, nodes: [...kept, ...(p ? [{ name: p, color: 'b60205' }] : [])] };
      given++;
    }
    Object.values(v).forEach(walk);
  };
  walk(data);
  expect(given).toBe(4);
  await env.fake.close();
  env.fake = await startFakeGitHub({ viewer: ME, projects: new Map([['org/gigleai/11', data]]) });
  env.fake.state.inbox.pollSecs = 1;
  env.fake.state.inbox.threads = [];
  notify(NOTIFIED, '9001', 'mention');
  notify(NOTIFIED_2, '9002', 'assign');
  const repoKey = lc(REPO);
  env.fake.state.w.repoLabels.set(repoKey, [
    { name: 'pending/human', color: 'd93f0b' },
    { name: 'priority/p0', color: 'b60205' },
    { name: 'priority/p1', color: 'd93f0b' },
  ]);

  const app = await launchApp(env);
  const page = app.page;
  await ready(page);
  app.desktop.push({ kind: 'active' });
  await expect.poll(async () => (app.desktop.push({ kind: 'tick' }), env.fake.log.filter((e) => e.operation === 'notifications' && e.status === 200).length), { timeout: 15_000 }).toBeGreaterThan(0);
  const key = (n: number) => `${repoKey}#${n}`;
  const G = (p: string | null) => page.locator(`[data-testid="group"][data-key="flat:inbox:${p === null ? 'none' : `priority:${p}`}"]`);
  const rowIn = (p: string | null, n: number) => G(p).locator(`[data-testid="row"][data-key="${key(n)}"]`);
  const handle = (p: string | null, n: number) => rowIn(p, n).locator('[data-testid="row-ref"]');
  const writesOf = (n: number) =>
    env.fake
      .writes()
      .filter((w) => w.path.startsWith(`/api/repos/${REPO}/issues/${n}/labels`))
      .map((w) => `${w.method} ${w.method === 'POST' ? JSON.stringify((w.body as any)?.labels) : decodeURIComponent(w.path.split('/labels/')[1] ?? '')}`);
  const prioOf = async (n: number) => ((await items(page)).find((i) => i.key === key(n))?.labels ?? []).map((l) => l.name).filter((x) => x.startsWith('priority/')).sort();

  await page.getByTestId('slice-inbox').click();
  await page.getByTestId('open-view-panel').click();
  await page.getByTestId('group-by').selectOption('priority');
  await page.getByTestId('open-view-panel').click();
  await expect.poll(() => page.$$eval('[data-testid="group"]', (gs) => gs.map((g) => g.getAttribute('data-key')))).toEqual([
    'flat:inbox:priority:priority/p0',
    'flat:inbox:priority:priority/p1',
    'flat:inbox:none',
    'flat:inbox:priority:priority/p3',
  ]);
  await expect(rowIn(null, PENDING_OPEN)).toHaveAttribute('draggable', 'true');

  // ---- 1. 无优先级 → p0: the repository's labels are read, p0 added; the row moves at once ----
  await dragRow(handle(null, PENDING_OPEN), G('priority/p0').getByTestId('group-head'));
  await expect(rowIn('priority/p0', PENDING_OPEN)).toBeVisible();
  await expect(rowIn(null, PENDING_OPEN)).toHaveCount(0);
  await expect.poll(() => writesOf(PENDING_OPEN)).toEqual(['POST ["priority/p0"]']);
  expect(env.fake.log.some((e) => e.method === 'GET' && e.path.split('?')[0] === `/api/repos/${REPO}/labels`)).toBe(true);
  await expect(page.locator('[data-drop-over]')).toHaveCount(0);

  // ---- 2. p0 → p1, taking p0 off fails: p1 was added first, so the item keeps both and is in both groups; the failure is said ----
  env.fake.state.w.failUnlabel = 'priority/p0';
  await dragRow(handle('priority/p0', PENDING_CLOSED), G('priority/p1').getByTestId('group-head'));
  await expect.poll(() => writesOf(PENDING_CLOSED)).toEqual(['POST ["priority/p1"]', 'DELETE priority/p0']);
  await expect(page.locator('[data-testid="notice-area"] [data-testid="edit-issue"][data-field="label"]').first()).toHaveAttribute('data-edit', 'failed', { timeout: 15_000 });
  await expect.poll(() => prioOf(PENDING_CLOSED)).toEqual(['priority/p0', 'priority/p1']);
  await expect(rowIn('priority/p1', PENDING_CLOSED)).toBeVisible();
  await expect(rowIn('priority/p0', PENDING_CLOSED)).toBeVisible();
  env.fake.state.w.failUnlabel = null;

  // ---- 3. p1 → p0 (both written): p0 added first, then p1 taken off ----
  await dragRow(handle('priority/p1', NOTIFIED), G('priority/p0').getByTestId('group-head'));
  await expect.poll(() => writesOf(NOTIFIED)).toEqual(['POST ["priority/p0"]', 'DELETE priority/p1']);
  await expect(rowIn('priority/p0', NOTIFIED)).toBeVisible();
  await expect.poll(() => prioOf(NOTIFIED)).toEqual(['priority/p0']);

  // ---- 4. onto p3, which the repository does not have: refused with the reason, nothing sent ----
  await dragRow(handle('priority/p0', PENDING_OPEN), G('priority/p3').getByTestId('group-head'));
  await expect(page.getByTestId('board-action-result')).toContainText(`${REPO} 没有标签 priority/p3`);
  await page.waitForTimeout(300);
  expect(writesOf(PENDING_OPEN)).toEqual(['POST ["priority/p0"]']);
  await expect(rowIn('priority/p0', PENDING_OPEN)).toBeVisible();
  await shot(page, 'inbox-882-refused');

  // ---- 5. 「全部」 grouped by priority, by repository: onto 无优先级 takes every priority label off ----
  await page.locator('[data-testid="slice"][data-value=""]').click();
  await expect(page.getByTestId('list-line')).toHaveCount(0);
  await page.getByTestId('open-view-panel').click();
  await page.getByTestId('group-by').selectOption('priority');
  await page.getByTestId('open-view-panel').click();
  const A = (g: string) => page.locator(`[data-testid="group"][data-key$="${g}"]`).first();
  await expect(A('priority:priority/p0').locator(`[data-testid="row"][data-key="${key(PENDING_OPEN)}"]`)).toBeVisible();
  await dragRow(A('priority:priority/p0').locator(`[data-testid="row"][data-key="${key(PENDING_OPEN)}"] [data-testid="row-ref"]`), A('none').locator('[data-testid="row"]').first());
  await expect.poll(() => writesOf(PENDING_OPEN)).toEqual(['POST ["priority/p0"]', 'DELETE priority/p0']);
  await expect(A('none').locator(`[data-testid="row"][data-key="${key(PENDING_OPEN)}"]`)).toBeVisible();
  await app.close();
});
