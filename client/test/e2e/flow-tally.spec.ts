// GigleAI/cavil-loop#404: the view bar's right end shows "运行中 / 等 agent / 等人处理" instead of
// "显示 N / M 条 · 另有 K 个子 issue 随父 issue 显示". In the real window (built with --test-bridge),
// the real back end behind the loopback bridge, the fake GitHub serving the board recorded from the
// real cavil project. The expected numbers are counted here straight from the items the window holds,
// with a rule written out in this file (open, whole label name, any case) — not with the app's function.
// GitHub#418: a fourth number, "未处理" — open items with no label at all; its click is `no:label`.
// GitHub#464: the click queries carry no `is:open`; the lit number's own "显示已关闭" switch (off) keeps
// the list to open items, so a click still lists exactly the counted ones.
// GitHub#468: the numbers are a table in Settings (顶栏计数): rows that follow a flow label count as before,
// rows with a condition of their own count and click through that one text; kept across a restart.
// Screenshots land in test-results/screens/.

import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRelationIssues, loadRelationPages, startFakeGitHub } from '../fake-github/server';
import { launchApp, closeEngine, type AppEnv, type RunningApp } from './bridge';
import { unfoldSettings } from './unfold';
import { press, tally } from './tally';
import type { Item } from '../../src/shared/types';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const screens = join(root, 'test-results', 'screens');
mkdirSync(screens, { recursive: true });

let env: AppEnv;
/** GitHub#418: drop the labels of the items numbered in `unlabel`, wherever the recorded GitHub answers carry them */
function stripLabels<T>(data: T, unlabel: number[]): T {
  const walk = (o: any) => {
    if (!o || typeof o !== 'object') return;
    if (typeof o.number === 'number' && unlabel.includes(o.number) && o.labels) {
      if (Array.isArray(o.labels)) o.labels = [];
      else if (Array.isArray(o.labels.nodes)) {
        o.labels.nodes = [];
        if ('totalCount' in o.labels) o.labels.totalCount = 0;
      }
    }
    for (const v of Object.values(o)) walk(v);
  };
  walk(data);
  return data;
}
test.beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cavil-e2e-tally-'));
  env = {
    fake: await startFakeGitHub({ projects: new Map([['org/gigleai/11', loadRelationPages()]]), repos: new Map([['gigleai/cavil-loop', loadRelationIssues()]]) }),
    userData: join(dir, 'userData'),
    cred: join(dir, 'cred'),
    opened: join(dir, 'opened.txt'),
    requests: join(dir, 'requests.txt'),
  };
});
test.afterEach(async () => {
  await env.fake.close();
});
test.afterAll(async () => {
  await closeEngine();
});

const items = (page: Page) => page.evaluate(async () => (await (window as any).cavil.get()).data.items as Item[]);
/** open items carrying the label (whole name, any case) — written out here, independent of the app; `anyState` = closed ones too ("等人处理", GitHub#462) */
const expected = async (page: Page, label: string, anyState = false) =>
  (await items(page)).filter((i) => (anyState || i.state === 'open') && i.labels.some((l) => l.name.toLowerCase() === label.toLowerCase())).length;
const countOf = async (page: Page, kind: string) => Number(await tally(page, kind).getByTestId('tally-count').textContent());
const shown = (page: Page) => page.locator('[data-testid="row"]:not([data-pulled]):not([data-carried])');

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
  await page.getByTestId('source-input').fill('https://github.com/orgs/GigleAI/projects/11');
  await page.getByTestId('source-add').click();
  await page.getByTestId('back').click();
  // the saved web view is imported (table); its filter only hid finished items, so the box stays empty (GitHub#464)
  await expect(page.getByTestId('table')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('search')).toHaveValue('');
}

async function shot(page: Page, name: string) {
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(screens, `${name}.png`) });
}

test('GitHub#404: three flow numbers replace "显示 N / M 条…"; the same with or without a search; a click filters, a second click gives the search back', async () => {
  const { page } = await launchApp(env);
  await ready(page);
  const bar = page.locator('.vbar');

  // ---- the numbers: open items per label, counted from what the window holds ----
  // GitHub#514: five numbers, 未处理 first, 稍后处理 last
  await expect(page.getByTestId('tally')).toHaveCount(5);
  // (in the table's order; GitHub#634 moves folded ones into the fold, tested in flow-tally-fold.spec.ts)
  await expect(page.locator('[data-testid="tally"][data-order="0"]')).toHaveAttribute('data-kind', 'unlabeled');
  await expect(page.locator('[data-testid="tally"][data-order="4"]')).toHaveAttribute('data-kind', 'later');
  const want = { running: await expected(page, 'doing/agent'), agent: await expected(page, 'pending/agent'), human: await expected(page, 'pending/human', true) };
  // the recorded board really has items in flow, so equality is not 0 = 0
  expect(want.running).toBeGreaterThan(0);
  const now = async () => ({ running: await countOf(page, 'running'), agent: await countOf(page, 'agent'), human: await countOf(page, 'human') });
  expect(await now()).toEqual(want);
  await expect(tally(page, 'running')).toContainText(`运行中 ${want.running}`);
  // GitHub#464: the imported view brings no search any more (its filter only hid finished items), so no "搜索命中" line
  await expect(tally(page, 'human')).toHaveAttribute('title', new RegExp(`^带 pending/human 标签的条目（开着的和已关闭的都算）有 ${want.human} 个 · 点一下只看这些\\n当前来源共 ${(await items(page)).length} 个条目$`));
  // the old sentence is gone, with or without a search
  await expect(bar.locator('.vbar-count')).not.toContainText('显示'); // (the "显示已关闭" switch is elsewhere on the bar, GitHub#464)
  // the total is kept only for screen readers (and as the hover's second line)
  await expect(page.getByTestId('item-total')).toHaveClass('sr-only');
  await shot(page, 'flow-tally-01-searching');

  // ---- a search does not change them ----
  await page.getByTestId('search').fill('新增依赖图视图');
  await expect(page.locator('[data-testid="row"][data-pulled]')).not.toHaveCount(0);
  expect(await now()).toEqual(want);
  await expect(bar).not.toContainText('随父 issue 显示');
  await page.getByTestId('search').fill('');
  expect(await now()).toEqual(want);
  // the total is kept only for screen readers (and as the hover's second line)
  await expect(page.getByTestId('item-total')).toHaveClass('sr-only');
  await shot(page, 'flow-tally-02-no-search');

  // ---- a search, click 运行中, click again: the search comes back whole ----
  await page.getByTestId('search').fill('新增依赖图视图');
  await press(page, 'running');
  await expect(page.getByTestId('search')).toHaveValue('label:"doing/agent"');
  await expect(tally(page, 'running')).toHaveAttribute('aria-pressed', 'true');
  await expect(tally(page, 'running')).toHaveAttribute('title', /再点一下回到之前的搜索/);
  await expect(shown(page)).toHaveCount(want.running);
  for (const k of await shown(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-key')))) {
    const it = (await items(page)).find((i) => i.key === k)!;
    expect(it.state).toBe('open');
    expect(it.labels.map((l) => l.name.toLowerCase())).toContain('doing/agent');
  }
  await shot(page, 'flow-tally-03-running-on');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'flow-tally-03-running-on-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await press(page, 'running');
  await expect(page.getByTestId('search')).toHaveValue('新增依赖图视图');
  await expect(tally(page, 'running')).toHaveAttribute('aria-pressed', 'false');

  // ---- switching numbers keeps the first search ----
  await press(page, 'running');
  await press(page, 'human');
  await expect(page.getByTestId('search')).toHaveValue('label:"pending/human"');
  await expect(tally(page, 'human')).toHaveAttribute('aria-pressed', 'true');
  await expect(tally(page, 'running')).toHaveAttribute('aria-pressed', 'false');
  await press(page, 'human');
  await expect(page.getByTestId('search')).toHaveValue('新增依赖图视图');

  // ---- the settings page in between does not lose the remembered search ----
  await press(page, 'running');
  await page.getByTestId('open-settings').click();
  await unfoldSettings(page);
  await page.getByTestId('back').click();
  await expect(tally(page, 'running')).toHaveAttribute('aria-pressed', 'true');
  await press(page, 'running');
  await expect(page.getByTestId('search')).toHaveValue('新增依赖图视图');

  // ---- a hand edit voids it: typed back to a number's query, a click gives an empty box ----
  await press(page, 'running');
  await page.getByTestId('search').fill('bug');
  await page.getByTestId('search').fill('label:"doing/agent"');
  await expect(tally(page, 'running')).toHaveAttribute('aria-pressed', 'true');
  await press(page, 'running');
  await expect(page.getByTestId('search')).toHaveValue('');

  // ---- an empty box: click, click again → empty ----
  await press(page, 'agent');
  await expect(page.getByTestId('search')).toHaveValue('label:"pending/agent"');
  await press(page, 'agent');
  await expect(page.getByTestId('search')).toHaveValue('');

  // ---- the board layout shows them too; the graph keeps its own sentence ----
  await page.locator('[data-testid="layout"] button[data-value="board"]').click();
  expect(await now()).toEqual(want);
  await page.locator('[data-testid="layout"] button[data-value="graph"]').click();
  await expect(page.getByTestId('tally')).toHaveCount(0);
  await expect(page.getByTestId('graph-count')).toBeVisible();
});

test('GitHub#404: Settings — the running label can be renamed or cleared (the number goes); the two hand-back labels cleared come back as defaults and keep counting', async () => {
  const { page } = await launchApp(env);
  await ready(page);
  await page.getByTestId('open-settings').click();
  await unfoldSettings(page);
  const section = page.getByTestId('hand-back-settings');
  await expect(section.locator('h3')).toHaveText('流程标签');
  await expect(page.getByTestId('hand-back-running')).toHaveValue('doing/agent');
  await section.scrollIntoViewIfNeeded();
  await page.evaluate(() => document.getElementById('set-hand-back')!.scrollIntoView({ block: 'start' }));
  await shot(page, 'flow-tally-04-settings');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'flow-tally-04-settings-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // another running label: the number follows it
  await page.getByTestId('hand-back-running').fill('pending/blocked');
  await page.getByTestId('hand-back-running').blur();
  await page.getByTestId('back').click();
  const blocked = await expected(page, 'pending/blocked');
  expect(blocked).toBeGreaterThan(0);
  await expect(tally(page, 'running').getByTestId('tally-count')).toHaveText(String(blocked));

  // a label the search box cannot carry (a leading ">" is a comparison the filter drops): shown, not clickable
  await page.getByTestId('open-settings').click();
  await unfoldSettings(page);
  await page.getByTestId('hand-back-running').fill('>待处理');
  await page.getByTestId('hand-back-running').blur();
  await page.getByTestId('back').click();
  const before = await page.getByTestId('search').inputValue();
  await expect(tally(page, 'running')).toBeDisabled();
  await expect(tally(page, 'running')).toHaveAttribute('title', /写不进搜索框/);
  await tally(page, 'running').click({ force: true });
  await expect(page.getByTestId('search')).toHaveValue(before);

  // cleared: no "运行中"; the other two stay
  await page.getByTestId('open-settings').click();
  await unfoldSettings(page);
  await page.getByTestId('hand-back-running').fill('');
  await page.getByTestId('hand-back-running').blur();
  await page.getByTestId('back').click();
  await expect(tally(page, 'running')).toHaveCount(0);
  await expect(page.getByTestId('tally')).toHaveCount(4);
  await expect(tally(page, 'unlabeled')).toHaveCount(1);
  await expect.poll(() => page.evaluate(async () => (await (window as any).cavil.get()).state.handBack.running)).toBe('');

  // the two hand-back labels cleared: the boxes show the defaults again, the numbers still count them
  const pendingBefore = await page.evaluate(async () => (await (window as any).cavil.get()).state.pendingCount);
  await page.getByTestId('open-settings').click();
  await unfoldSettings(page);
  for (const id of ['hand-back-human', 'hand-back-agent']) {
    await page.getByTestId(id).fill('');
    await page.getByTestId(id).blur();
  }
  await expect(page.getByTestId('hand-back-human')).toHaveValue('pending/human');
  await expect(page.getByTestId('hand-back-agent')).toHaveValue('pending/agent');
  await expect
    .poll(() => page.evaluate(async () => (await (window as any).cavil.get()).state.handBack))
    .toEqual({ human: 'pending/human', agent: 'pending/agent', autopilot: 'autopilot', running: '', blocked: 'pending/blocked', later: 'pending/later' });
  expect(await page.evaluate(async () => (await (window as any).cavil.get()).state.pendingCount)).toBe(pendingBefore);
  await page.getByTestId('back').click();
  await expect(tally(page, 'agent').getByTestId('tally-count')).toHaveText(String(await expected(page, 'pending/agent')));
  await expect(tally(page, 'human').getByTestId('tally-count')).toHaveText(String(await expected(page, 'pending/human', true)));
});

test('GitHub#418: 未处理 counts open issues / PRs with no label; a click shows exactly them, a second click gives the search back', async () => {
  // the recorded board has no open item without labels: #350 (open, only pending/blocked — none of the three
  // flow labels) is served without its labels, so it is the one "未处理"
  await env.fake.close();
  env.fake = await startFakeGitHub({
    projects: new Map([['org/gigleai/11', stripLabels(loadRelationPages(), [350])]]),
    repos: new Map([['gigleai/cavil-loop', stripLabels(loadRelationIssues(), [350])]]),
  });
  const { page } = await launchApp(env);
  await ready(page);
  const u = tally(page, 'unlabeled');

  /** open items with no label — written out here, independent of the app */
  const bare = async () => (await items(page)).filter((i) => i.state === 'open' && i.labels.length === 0);
  const want = await bare();
  expect(want.map((i) => i.number)).toEqual([350]);
  await expect(u.getByTestId('tally-count')).toHaveText('1');
  await expect(u).toContainText('未处理 1');
  await expect(u).toHaveAttribute('title', new RegExp(`^开着的条目里一个标签都没有的有 1 个 · 点一下只看这些\\n当前来源共 ${(await items(page)).length} 个条目`));
  // the three flow numbers are unchanged by it
  const flow = { running: await expected(page, 'doing/agent'), agent: await expected(page, 'pending/agent'), human: await expected(page, 'pending/human', true) };
  for (const [k, v] of Object.entries(flow)) await expect(tally(page, k).getByTestId('tally-count')).toHaveText(String(v));
  // a search does not change it
  await page.getByTestId('search').fill('新增依赖图视图');
  await expect(u.getByTestId('tally-count')).toHaveText('1');
  await shot(page, 'flow-tally-05-unlabeled');

  // click: the box says `no:label`, lit, and the list is exactly the counted items
  await u.click();
  await expect(page.getByTestId('search')).toHaveValue('no:label');
  await expect(u).toHaveAttribute('aria-pressed', 'true');
  await expect(u).toHaveAttribute('title', /再点一下回到之前的搜索/);
  await expect(shown(page)).toHaveCount(want.length);
  expect((await shown(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-key')))).sort()).toEqual(want.map((i) => i.key).sort());
  await shot(page, 'flow-tally-06-unlabeled-on');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'flow-tally-06-unlabeled-on-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // switching to another number and back keeps the first search; the lit one again gives it back
  await press(page, 'running');
  await expect(page.getByTestId('search')).toHaveValue('label:"doing/agent"');
  await expect(u).toHaveAttribute('aria-pressed', 'false');
  await u.click();
  await expect(page.getByTestId('search')).toHaveValue('no:label');
  await u.click();
  await expect(page.getByTestId('search')).toHaveValue('新增依赖图视图');
  await expect(u).toHaveAttribute('aria-pressed', 'false');

  // the board layout shows it too
  await page.locator('[data-testid="layout"] button[data-value="board"]').click();
  await expect(u.getByTestId('tally-count')).toHaveText('1');
});

const state = (page: Page) => page.evaluate(async () => (await (window as any).cavil.get()).state);
/**
 * What the back end has stored (its own read, not the window's). The window applies a setting at once and
 * writes it to the back end in order a moment later; a test that "quits" kills the back end outright, so
 * before a restart it waits for the back end to hold what the window shows (PR #500 review round 3: a
 * restart right after the window showed the new table found the table of three changes earlier).
 */
const stored = async (app: RunningApp) => ((await app.backend.call('init')) as { settings: Record<string, unknown> }).settings;
const rowOf = (page: Page, id: string) => page.locator(`[data-testid="tally-row"][data-id="${id}"]`);
/** the numbers' ids in the table's order (GitHub#634: folded ones included, wherever they are drawn) */
const barOrder = (page: Page) =>
  page.getByTestId('tally').evaluateAll((els) => els.slice().sort((a, b) => Number(a.getAttribute('data-order')) - Number(b.getAttribute('data-order'))).map((e) => e.getAttribute('data-kind')));

test('GitHub#468: Settings → 顶栏计数 — add a number with a condition of its own, rename, recolour, move, delete; kept across a restart; the reminders do not move', async () => {
  let app = await launchApp(env);
  let page = app.page;
  await ready(page);
  const pendingBefore = (await state(page)).pendingCount;
  await expect.poll(() => barOrder(page)).toEqual(['unlabeled', 'human', 'agent', 'running', 'later']);

  await page.getByTestId('open-settings').click();

  await unfoldSettings(page);
  const section = page.getByTestId('tally-settings');
  await page.evaluate(() => document.getElementById('set-tallies')!.scrollIntoView({ block: 'start' }));
  await expect(section.getByTestId('tally-row')).toHaveCount(5);
  await expect(rowOf(page, 'human').getByTestId('tally-flow')).toHaveText('跟随流程标签 pending/human');
  await expect(rowOf(page, 'unlabeled').getByTestId('tally-query')).toHaveValue('no:label');
  await shot(page, 'flow-tally-07-tally-settings');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'flow-tally-07-tally-settings-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // add a number: open issues waiting for a prerequisite
  await section.getByTestId('tally-add').click();
  await expect(section.getByTestId('tally-row')).toHaveCount(6);
  const added = section.getByTestId('tally-row').last();
  const id = (await added.getAttribute('data-id'))!;
  await added.getByTestId('tally-name').fill('等前置');
  await added.getByTestId('tally-name').blur();
  await rowOf(page, id).getByTestId('tally-query').fill('is:open is:issue label:"pending/blocked"');
  await rowOf(page, id).getByTestId('tally-query').blur();
  await rowOf(page, id).locator('[data-testid="tally-color"][data-color="red"]').click();
  await expect(rowOf(page, id).locator('[data-testid="tally-color"][data-color="red"]')).toHaveAttribute('aria-pressed', 'true');
  // an unsupported word is named under the row
  await expect(rowOf(page, id).getByTestId('tally-unsupported')).toHaveCount(0);
  // move it to the top, delete "未处理"
  for (let i = 0; i < 5; i++) await rowOf(page, id).getByTestId('tally-up').click();
  await rowOf(page, 'unlabeled').getByTestId('tally-remove').click();
  await expect.poll(async () => ((await state(page)).tallies ?? []).map((d: any) => d.id)).toEqual([id, 'human', 'agent', 'running', 'later']);
  await shot(page, 'flow-tally-08-tally-settings-edited');

  // the bar follows the table; the count is what a click lists (written out here: open issues carrying pending/blocked)
  await page.getByTestId('back').click();
  await expect.poll(() => barOrder(page)).toEqual([id, 'human', 'agent', 'running', 'later']);
  const mine = (await items(page)).filter((i) => i.state === 'open' && i.kind === 'issue' && i.labels.some((l) => l.name.toLowerCase() === 'pending/blocked'));
  expect(mine.length).toBeGreaterThan(0);
  expect(mine.length).toBeLessThan((await items(page)).filter((i) => i.state === 'open').length);
  const t = tally(page, id);
  await expect(t).toContainText(`等前置 ${mine.length}`);
  await expect(t.locator('.dot')).toHaveClass(/c-red/);
  await expect(t).toHaveAttribute('title', new RegExp(`^符合「is:open is:issue label:"pending/blocked"」的有 ${mine.length} 个 · 点一下只看这些`));
  await page.getByTestId('search').fill('新增依赖图视图');
  await t.click();
  await expect(page.getByTestId('search')).toHaveValue('is:open is:issue label:"pending/blocked"');
  await expect(t).toHaveAttribute('aria-pressed', 'true');
  await expect(shown(page)).toHaveCount(mine.length);
  expect((await shown(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-key')))).sort()).toEqual(mine.map((i) => i.key).sort());
  await shot(page, 'flow-tally-09-own-number-on');
  await t.click();
  await expect(page.getByTestId('search')).toHaveValue('新增依赖图视图');
  // the flow rows still count as before
  await expect(tally(page, 'human').getByTestId('tally-count')).toHaveText(String(await expected(page, 'pending/human', true)));
  // the reminders are not the table's
  expect((await state(page)).pendingCount).toBe(pendingBefore);

  // restart: the same table — once the back end holds it
  await expect.poll(async () => (((await stored(app)).tallies as { id: string }[] | undefined) ?? []).map((d) => d.id)).toEqual([id, 'human', 'agent', 'running', 'later']);
  await app.close();
  app = await launchApp(env);
  page = app.page;
  await expect(page.getByTestId('board')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => barOrder(page), { timeout: 15_000 }).toEqual([id, 'human', 'agent', 'running', 'later']);
  await expect(tally(page, id)).toContainText(`等前置 ${mine.length}`);

  // back to the default
  await page.getByTestId('open-settings').click();
  await unfoldSettings(page);
  await page.getByTestId('tally-reset').click();
  await expect.poll(async () => (await state(page)).tallies).toBeNull();
  await page.getByTestId('back').click();
  await expect.poll(() => barOrder(page)).toEqual(['unlabeled', 'human', 'agent', 'running', 'later']);
  // every row removed: no number at all
  await page.getByTestId('open-settings').click();
  await unfoldSettings(page);
  for (let i = 0; i < 5; i++) await page.getByTestId('tally-settings').getByTestId('tally-remove').first().click();
  await expect(page.getByTestId('tally-empty')).toBeVisible();
  await page.getByTestId('back').click();
  await expect(page.getByTestId('tally')).toHaveCount(0);
  await app.close();
});

test('GitHub#468: a row following a label the search box cannot carry counts exactly; "改成自己写条件" leaves it empty and says why; back to following', async () => {
  const { page } = await launchApp(env);
  await ready(page);
  await page.getByTestId('open-settings').click();
  await unfoldSettings(page);
  await page.getByTestId('hand-back-human').fill('>待处理');
  await page.getByTestId('hand-back-human').blur();
  const row = rowOf(page, 'human');
  await expect(row.getByTestId('tally-flow')).toHaveText('跟随流程标签 >待处理');
  await expect(row.getByTestId('tally-note')).toContainText('写不进搜索框');
  await page.getByTestId('back').click();
  // counted exactly (the recorded board has none carrying it), not every open item; not clickable
  await expect(tally(page, 'human').getByTestId('tally-count')).toHaveText(String(await expected(page, '>待处理')));
  expect(await expected(page, '>待处理')).toBe(0);
  await expect(tally(page, 'human')).toBeDisabled();

  // turned into a condition of its own: nothing is guessed
  await page.getByTestId('open-settings').click();
  await unfoldSettings(page);
  await row.getByTestId('tally-to-query').click();
  await expect(row.getByTestId('tally-query')).toHaveValue('');
  await expect(row.getByTestId('tally-note')).toContainText('没法自动转换');
  await page.evaluate(() => document.getElementById('set-tallies')!.scrollIntoView({ block: 'start' }));
  await shot(page, 'flow-tally-10-cannot-convert');
  await page.getByTestId('back').click();
  await expect(tally(page, 'human')).toHaveCount(0);

  // back to following; then with a plain label the conversion is exact and counts the same
  await page.getByTestId('open-settings').click();
  await unfoldSettings(page);
  await row.getByTestId('tally-to-flow').click();
  await page.getByTestId('hand-back-human').fill('pending/human');
  await page.getByTestId('hand-back-human').blur();
  await row.getByTestId('tally-to-query').click();
  // GitHub#462 + #464: the "等人处理" row counts closed items too; as a condition of its own that is written out
  await expect(row.getByTestId('tally-query')).toHaveValue('label:"pending/human" is:open,closed');
  await page.getByTestId('back').click();
  await expect(tally(page, 'human').getByTestId('tally-count')).toHaveText(String(await expected(page, 'pending/human', true)));
  await expect(tally(page, 'human')).toBeEnabled();
});

/** what a row of numbers shows, number by number: id, the text on it, its colour, enabled or not */
/** each number's id, "name count" and colour in the table's order (GitHub#634: wherever it is drawn — the row or the fold) */
const shapeOf = (page: Page, testid: string) =>
  page.getByTestId(testid).evaluateAll((els) =>
    els
      .slice()
      .sort((a, b) => Number(a.getAttribute('data-order')) - Number(b.getAttribute('data-order')))
      .map((e) => {
        const why = e.querySelector('[data-testid="tally-fold-why"]')?.textContent ?? '';
        return [e.getAttribute('data-kind'), (e.textContent ?? '').replace(why, '').replace(/\s+/g, ' ').trim(), e.getAttribute('data-color')];
      }),
  );

test('GitHub#514: Settings → 顶栏计数 shows a live preview — the bar\'s own numbers, changed at once by every edit; the parked label drives "稍后处理"', async () => {
  const { page } = await launchApp(env);
  await ready(page);
  // five numbers by default still leave the view bar on one line in the board layout (its widest: 分列 + 泳道 switches),
  // at the window size the app opens with — a second line pushes the board down. With the repository added too, as
  // people use it, "等人处理" has two digits (the case that wrapped with the numbers' old spacing).
  await page.getByTestId('open-settings').click();
  await unfoldSettings(page);
  await page.getByTestId('source-input').fill('GigleAI/cavil-loop');
  await page.getByTestId('source-add').click();
  await expect(page.getByTestId('source-row')).toHaveCount(2);
  await page.getByTestId('back').click();
  await expect.poll(() => page.evaluate(async () => ((await (window as any).cavil.get()).state.sync.sources as { ok: boolean }[]).map((s) => s.ok)), { timeout: 20_000 }).toEqual([true, true]);
  await page.locator('[data-testid="layout"] button[data-value="board"]').click();
  await expect(page.getByTestId('tally')).toHaveCount(5);
  const spread = (ts: number[]) => Math.max(...ts) - Math.min(...ts);
  const tops = await page.locator('.vbar > *').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => r.top + r.height / 2));
  expect(spread(tops)).toBeLessThan(8);
  // and keeps room for a count one digit longer: the widest count gets one more digit and the bar must stay on one
  // line. Checked directly rather than as a fixed number of spare pixels — the spare room moved with every control the
  // bar gained (52 px with 「只看我的」 as text, GitHub#689; 25 px as a bordered button, GitHub#723; 29 / 18 px in
  // Chromium / WebKit with the thin line of GitHub#763), while what matters is only that it does not wrap. The digit
  // is put into the drawn text and taken out again within one synchronous call, so the app never renders it
  const longer = await page.locator('.vbar').evaluate((v) => {
    const counts = [...v.querySelectorAll('[data-testid="tally-count"]')] as HTMLElement[];
    const widest = counts.reduce((a, b) => (b.getBoundingClientRect().width > a.getBoundingClientRect().width ? b : a));
    const text = widest.firstChild as Text;
    const was = text.nodeValue!;
    text.nodeValue = was + '0';
    const ts = [...v.children].map((e) => e.getBoundingClientRect()).map((r) => r.top + r.height / 2);
    const withDigit = v.getBoundingClientRect().height;
    text.nodeValue = was;
    return { tops: ts, count: was, withDigit, without: v.getBoundingClientRect().height };
  });
  expect(spread(longer.tops), `the bar wrapped with "${longer.count}" one digit longer: ${JSON.stringify(longer)}`).toBeLessThan(8);
  // and did not get taller
  expect(longer.withDigit).toBe(longer.without);
  await page.locator('[data-testid="layout"] button[data-value="table"]').click();
  // the bar as the board shows it, before Settings is opened
  const bar = await shapeOf(page, 'tally');
  expect(bar.map((x) => x[0])).toEqual(['unlabeled', 'human', 'agent', 'running', 'later']);
  expect(bar[4]).toEqual(['later', '稍后处理 0', 'purple']);

  await page.getByTestId('open-settings').click();

  await unfoldSettings(page);
  await page.evaluate(() => document.getElementById('set-tallies')!.scrollIntoView({ block: 'start' }));
  const preview = page.getByTestId('tally-preview');
  // the same numbers, names, colours and order as the bar; only shown, never clicked
  await expect.poll(() => shapeOf(page, 'tally-preview-item')).toEqual(bar);
  for (const b of await page.getByTestId('tally-preview-item').all()) await expect(b).toBeDisabled();
  await expect(page.getByTestId('tally')).toHaveCount(0);
  await shot(page, 'flow-tally-11-preview');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'flow-tally-11-preview-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // rename, recolour, move: the preview changes at once, without leaving Settings
  await rowOf(page, 'human').getByTestId('tally-name').fill('待我');
  await rowOf(page, 'human').getByTestId('tally-name').blur();
  await rowOf(page, 'human').locator('[data-testid="tally-color"][data-color="red"]').click();
  await rowOf(page, 'later').getByTestId('tally-up').click();
  const humanCount = await expected(page, 'pending/human', true);
  await expect.poll(() => shapeOf(page, 'tally-preview-item')).toEqual([
    bar[0],
    ['human', `待我 ${humanCount}`, 'red'],
    bar[2],
    bar[4],
    bar[3],
  ]);

  // the parked label: renamed → "稍后处理" counts the new name (open items carrying it); cleared → it is not shown
  const blocked = await expected(page, 'pending/blocked');
  expect(blocked).toBeGreaterThan(0);
  await expect(page.getByTestId('hand-back-later')).toHaveValue('pending/later');
  await page.getByTestId('hand-back-later').fill('pending/blocked');
  await page.getByTestId('hand-back-later').blur();
  await expect(preview.locator('[data-kind="later"] [data-testid="tally-count"]')).toHaveText(String(blocked));
  await expect(rowOf(page, 'later').getByTestId('tally-flow')).toHaveText('跟随流程标签 pending/blocked');
  const edited = await shapeOf(page, 'tally-preview-item');

  // the bar shows exactly what the preview showed
  await page.getByTestId('back').click();
  await expect.poll(() => shapeOf(page, 'tally')).toEqual(edited);
  await expect(page.getByTestId('search')).toHaveValue('');

  await page.getByTestId('open-settings').click();

  await unfoldSettings(page);
  await page.getByTestId('hand-back-later').fill('');
  await page.getByTestId('hand-back-later').blur();
  await expect(preview.locator('[data-kind="later"]')).toHaveCount(0);
  await expect(rowOf(page, 'later').getByTestId('tally-note')).toContainText('留空');
  await expect.poll(() => page.evaluate(async () => (await (window as any).cavil.get()).state.handBack.later)).toBe('');
  await page.getByTestId('back').click();
  await expect(tally(page, 'later')).toHaveCount(0);

  // no row left: the preview says the bar shows nothing
  await page.getByTestId('open-settings').click();
  await unfoldSettings(page);
  for (let i = 0; i < 5; i++) await page.getByTestId('tally-settings').getByTestId('tally-remove').first().click();
  await expect(page.getByTestId('tally-preview-empty')).toBeVisible();
  await expect(page.getByTestId('tally-preview-item')).toHaveCount(0);
  // back to the default: the preview is the default bar again (the parked label stays cleared)
  await page.getByTestId('tally-reset').click();
  await expect.poll(async () => (await shapeOf(page, 'tally-preview-item')).map((x) => x[0])).toEqual(['unlabeled', 'human', 'agent', 'running']);
});
