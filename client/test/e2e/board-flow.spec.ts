// GigleAI/cavil-loop#887: the board's 「流程」 columns — 等人处理 / 运行中 / 未开始 / 稍后处理 / 已完成 — the default of a new
// install. In the real window (built with --test-bridge), the real back end behind the loopback bridge, the fake GitHub
// serving the recorded repository (no Project: the columns go by labels and open / closed only). Labels move by
// changing them in the fake GitHub and syncing. What each column should hold is written out here from the labels the
// test put on, not with the app's functions; "listed" is compared with what 「状态」 lists under the same switches.
// Screenshots land in test-results/screens/.

import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCavilRepoIssues, startFakeGitHub } from '../fake-github/server';
import { findCopies } from '../fake-github/writes';
import { launchApp, closeEngine, type AppEnv } from './bridge';
import { unfoldSettings } from './unfold';
import type { Item } from '../../src/shared/types';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const screens = join(root, 'test-results', 'screens');
mkdirSync(screens, { recursive: true });

const REPO = 'GigleAI/cavil-loop';
const K = (n: number) => `gigleai/cavil-loop#${n}`;
const FLOW = ['flow:human', 'flow:running', 'flow:todo', 'flow:later', 'flow:done'];

let env: AppEnv;
test.beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cavil-e2e-flow-'));
  env = {
    fake: await startFakeGitHub({ repos: new Map([['gigleai/cavil-loop', loadCavilRepoIssues()]]) }),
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
const columnKeys = (page: Page) => page.$$eval('[data-testid="column"]', (cs) => cs.map((c) => c.getAttribute('data-key')!));
const cardKeys = (page: Page) => page.$$eval('[data-testid="card"]', (cs) => [...new Set(cs.map((c) => c.getAttribute('data-key')!))].sort());
/** the column a card sits in (every card is in exactly one) */
const columnOf = (page: Page, n: number) =>
  page.$$eval(`[data-testid="card"][data-key="${K(n)}"]`, (cs) => cs.map((c) => c.closest('[data-testid="column"]')!.getAttribute('data-key')!));
const closedBox = (page: Page) => page.getByTestId('show-closed');
const parkedBox = (page: Page) => page.getByTestId('show-parked');
async function toggle(page: Page, which: 'show-closed' | 'show-parked', on: boolean) {
  const box = page.getByTestId(which);
  await expect(box).toBeEnabled();
  if ((await box.isChecked()) !== on) await page.getByTestId(`${which}-toggle`).click();
  await expect(box).toBeChecked({ checked: on });
}

/** put a label on / take it off an item in the fake GitHub, as a label change on GitHub would */
function setLabel(n: number, name: string, on: boolean) {
  const store = { projects: env.fake.state.projects, repos: env.fake.state.repos, w: env.fake.state.w };
  const c = findCopies(store as any, REPO, n);
  if (!c) throw new Error(`the fake GitHub does not serve #${n}`);
  const now = new Date().toISOString();
  for (const r of c.rest) {
    r.labels = r.labels.filter((l: any) => l.name !== name);
    if (on) r.labels.push({ name, color: 'ededed' });
    r.updated_at = now;
  }
  for (const g of c.gql) {
    g.labels.nodes = g.labels.nodes.filter((l: any) => l.name !== name);
    if (on) g.labels.nodes.push({ name, color: 'ededed' });
    if ('totalCount' in g.labels) g.labels.totalCount = g.labels.nodes.length;
    g.updatedAt = now;
  }
}
async function sync(page: Page, ok: (all: Item[]) => boolean) {
  await page.evaluate(() => (window as any).cavil.syncNow());
  await expect.poll(async () => ok(await items(page)), { timeout: 20_000 }).toBe(true);
}
const has = (i: Item | undefined, label: string) => Boolean(i?.labels.some((l) => l.name === label));

async function signIn(page: Page) {
  await page.getByTestId('oauth-settings-toggle').click();
  await page.getByTestId('client-id').fill(env.fake.state.oauthClientId);
  await page.getByTestId('save-client-id').click();
  await page.getByTestId('start-login').click();
  await expect(page.getByTestId('user-code')).toBeVisible();
  env.fake.resolveGrant('approved');
  await expect(page.getByTestId('board')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('open-settings').click();
  await unfoldSettings(page);
  await page.getByTestId('source-input').fill(REPO);
  await page.getByTestId('source-add').click();
  await expect(page.getByTestId('source-row')).toHaveCount(1);
  await page.getByTestId('back').click();
  await expect(page.getByTestId('board')).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(async () => {
      const ss = (await page.evaluate(async () => (await (window as any).cavil.get()).state.sync.sources)) as { ok: boolean }[];
      return ss.length === 1 && ss[0].ok;
    }, { timeout: 20_000 })
    .toBe(true);
  await expect.poll(async () => (await items(page)).length, { timeout: 20_000 }).toBeGreaterThan(30);
}

test('GitHub#887: a new install opens the board in 「流程」; cards go by their labels, the same items as 「状态」, nothing drags; the two switches and the search decide which columns show', async () => {
  const { page } = await launchApp(env, { freshView: true });
  await signIn(page);

  // ---- the default: 「流程」, first in the picker; its own 「显示已关闭」 on ----
  await expect(page.getByTestId('mode')).toHaveValue('flow');
  expect(await page.$$eval('[data-testid="mode"] option', (os) => os.map((o) => (o as HTMLOptionElement).value))).toEqual(['flow', 'iteration', 'status', 'milestone']);
  await expect(closedBox(page)).toBeChecked();
  await expect.poll(() => columnKeys(page)).toEqual(FLOW);
  await expect(page.locator('[data-testid="column"][data-key="flow:human"] .column-head b')).toHaveText('等人处理');

  // ---- the recording: #146 #147 #148 open PRs on doing/agent, #149 an open PR with no label, #138 a closed issue
  // (Done). #146 is handed to a person, #148 parked on top of its doing/agent (parked wins), #147 keeps running ----
  const all = await items(page);
  const at = (n: number) => all.find((i) => i.key === K(n));
  // not vacuous: the recording is what the cases assume
  for (const n of [146, 147, 148]) expect(at(n)?.state === 'open' && has(at(n), 'doing/agent')).toBe(true);
  expect(at(149)?.state === 'open' && at(149)!.labels.length === 0).toBe(true);
  expect(at(138)?.state).toBe('closed');
  const [human, running, todo] = [146, 147, 149];
  const parked = { number: 148 };
  const closed = at(138)!;
  setLabel(human, 'doing/agent', false);
  setLabel(human, 'pending/human', true);
  setLabel(parked.number, 'pending/later', true);
  await sync(page, (xs) => has(xs.find((i) => i.key === K(human)), 'pending/human') && has(xs.find((i) => i.key === K(parked.number)), 'pending/later'));
  // PRs under issues off for these checks: every card by its own labels
  await page.evaluate(() => (window as any).cavil.setView({ prsUnderIssues: false }));
  await expect.poll(() => columnOf(page, human)).toEqual(['flow:human']);
  await expect.poll(() => columnOf(page, parked.number)).toEqual(['flow:later']);
  await expect.poll(() => columnOf(page, running)).toEqual(['flow:running']);
  await expect.poll(() => columnOf(page, todo)).toEqual(['flow:todo']);
  await expect.poll(() => columnOf(page, closed.number)).toEqual(['flow:done']);
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(screens, 'board-flow-01.png') });

  // ---- nothing drags: a card is not draggable and says why ----
  const card = page.locator(`[data-testid="card"][data-key="${K(todo)}"]`);
  await expect(card).toHaveAttribute('draggable', 'false');
  await expect(card).toHaveAttribute('title', /按流程分列时不能拖动/);

  // ---- the same items as 「状态」 under the same switches (closed items listed in both) ----
  const flowCards = await cardKeys(page);
  expect(flowCards).toContain(K(closed.number));
  await page.getByTestId('mode').selectOption('status');
  await toggle(page, 'show-closed', true);
  await expect.poll(() => cardKeys(page)).toEqual(flowCards);
  await expect(card).toHaveAttribute('draggable', 'true');
  await page.getByTestId('mode').selectOption('flow');
  await expect.poll(() => columnKeys(page)).toEqual(FLOW);

  // ---- 「显示已关闭」 off: no 已完成 column and no closed card; the board's other modes keep their own switch ----
  await toggle(page, 'show-closed', false);
  await expect.poll(() => columnKeys(page)).toEqual(['flow:human', 'flow:running', 'flow:todo', 'flow:later']);
  await expect.poll(() => columnOf(page, closed.number)).toEqual([]);
  // a search naming the state decides: the switch greys out, the column is back with the closed card
  await page.getByTestId('search').fill('is:closed');
  await expect(closedBox(page)).toBeDisabled();
  await expect.poll(() => columnKeys(page)).toEqual(FLOW);
  await expect.poll(() => columnOf(page, closed.number)).toEqual(['flow:done']);
  // a title search finds the old closed item with the switch on — the columns do not narrow what is listed
  await page.getByTestId('search').fill('');
  await toggle(page, 'show-closed', true);
  await page.getByTestId('search').fill(closed.title);
  await expect.poll(() => columnOf(page, closed.number)).toEqual(['flow:done']);
  await page.getByTestId('search').fill('');

  // ---- 「显示稍后处理」 off: no 稍后处理 column; a search naming the parked label brings it back ----
  await toggle(page, 'show-parked', false);
  await expect.poll(() => columnKeys(page)).toEqual(['flow:human', 'flow:running', 'flow:todo', 'flow:done']);
  await expect.poll(() => columnOf(page, parked.number)).toEqual([]);
  await page.getByTestId('search').fill('label:pending/later');
  await expect(parkedBox(page)).toBeDisabled();
  await expect.poll(() => columnOf(page, parked.number)).toEqual(['flow:later']);
  await expect.poll(() => columnKeys(page)).toEqual(FLOW);
  await page.getByTestId('search').fill('');
  await toggle(page, 'show-parked', true);

  // ---- PRs under issues on: a PR waiting for a person takes its issue along to 等人处理 ----
  await page.evaluate(() => (window as any).cavil.setView({ prsUnderIssues: true }));
  const host = await page.$$eval(`[data-testid="card"][data-key="${K(human)}"]`, (cs) => cs.map((c) => c.getAttribute('data-under')));
  if (host[0]) {
    const issueNo = Number(host[0].split('#')[1]);
    await expect.poll(() => columnOf(page, issueNo)).toEqual(['flow:human']);
  }
  await expect.poll(() => columnOf(page, human)).toEqual(['flow:human']);
});

test('GitHub#887: a client that saved a column mode before keeps it', async () => {
  const { page } = await launchApp(env);
  await signIn(page);
  await expect(page.getByTestId('mode')).toHaveValue('iteration');
  await expect(closedBox(page)).not.toBeChecked();
});
