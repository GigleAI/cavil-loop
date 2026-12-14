/**
 * GitHub#872: in the wide layout the detail's labels and iterations sit in its head, which never folds; the fields
 * (folded by the head's fields button) keep only the milestone and the boards' status. Everything here runs the real
 * back end against the fake GitHub, and every change is checked by the write GitHub received.
 *
 * The narrow (phone) layout is unchanged — its summary line and fields are covered by mobile.spec.ts.
 */
import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeGitHub } from '../fake-github/server';
import { findCopies } from '../fake-github/writes';
import { launchApp, closeEngine, type AppEnv } from './bridge';
import { unfoldSettings } from './unfold';
import type { Item } from '../../src/shared/types';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const screens = join(root, 'test-results', 'screens');
mkdirSync(screens, { recursive: true });

const ME = 'user-6';
/** an open issue on the board org/gigleai/11 (which has an iteration and a status field) in the recording */
const N = 135;
const KEY = `gigleai/cavil-loop#${N}`;
const BOARD = 'org/gigleai/11';

let env: AppEnv;
test.beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cavil-e2e-head-fields-'));
  env = {
    fake: await startFakeGitHub({ viewer: ME }),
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

/** item n's labels on GitHub, in every copy the fake holds */
function setLabels(n: number, labels: { name: string; color: string }[]) {
  let found = 0;
  for (const r of env.fake.state.repos.get('gigleai/cavil-loop') ?? []) if (r.number === n) (r.labels = labels.map((l) => ({ ...l }))), found++;
  for (const p of env.fake.state.projects.get(BOARD)!)
    for (const node of p.items.nodes) if (node.content?.number === n) (node.content.labels.nodes = labels.map((l) => ({ ...l }))), found++;
  if (!found) throw new Error(`the recording no longer holds #${n}`);
}
const items = (page: Page) => page.evaluate(async () => (await (window as any).cavil.get()).data.items as Item[]);
const writes = () => env.fake.writes().map((w) => ({ method: w.method, path: w.path, operation: w.operation, body: w.body, variables: w.variables }));

async function shot(page: Page, name: string) {
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(screens, `${name}.png`) });
}

async function ready(page: Page, key = KEY) {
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
  await expect(page.getByTestId('table')).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await items(page)).some((i) => i.key === key)).toBe(true);
}

async function openDetail(page: Page, key = KEY) {
  const row = page.locator(`[data-testid="row"][data-key="${key}"] [data-testid="title-cell"]`).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.click();
  const detail = page.getByTestId('detail');
  await expect(detail).toHaveAttribute('data-key', key);
  await expect(page.getByTestId('timeline-frame')).toHaveAttribute('data-ready', 'yes', { timeout: 15_000 });
  return detail;
}

/** where the head's three parts are, and whether any of its labels is cut off */
const headShape = (page: Page) =>
  page.evaluate(() => {
    const head = document.querySelector('[data-testid="detail"] .detail-head') as HTMLElement;
    const box = (sel: string) => {
      const r = head.querySelector(sel)!.getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) };
    };
    const hr = head.getBoundingClientRect();
    const labels = [...head.querySelectorAll('[data-testid="head-fields"] [data-testid="detail-label"]')].map((l) => {
      const r = l.getBoundingClientRect();
      // whole: its text not cut inside it, and the chip itself inside the head
      return { name: (l as HTMLElement).dataset.label, whole: (l as HTMLElement).scrollWidth <= Math.ceil(r.width) + 1 && r.left >= hr.left - 1 && r.right <= hr.right + 1 };
    });
    return {
      own: head.classList.contains('fields-own-line'),
      info: box(':scope > .head-info'),
      fields: box(':scope > [data-testid="head-fields"]'),
      actions: box(':scope > .head-actions'),
      labels,
    };
  });

test('GitHub#872: labels and the iteration sit in the head — shown with the fields folded, changed there with the same writes', async () => {
  setLabels(N, [{ name: 'pending/human', color: 'ededed' }]);
  const { page } = await launchApp(env);
  await ready(page);
  await page.evaluate(() => (window as any).cavil.setView({ panelWidth: 1100 }));
  const detail = await openDetail(page);
  const head = detail.getByTestId('head-fields');

  // ---- 1. where things are: labels + iteration in the head, milestone + status in the fields ----
  await expect(head.locator('[data-testid="detail-label"][data-label="pending/human"]')).toBeVisible();
  await expect(head.getByTestId('label-add')).toBeVisible();
  const pick = head.getByTestId('iteration-select');
  await expect(pick).toHaveCount(1);
  await expect(pick).toHaveAttribute('data-project', `project:${BOARD}`);
  const fields = detail.getByTestId('detail-fields');
  await expect(fields).toBeVisible();
  await expect(fields.getByTestId('milestone-select')).toBeVisible();
  await expect(fields.getByTestId('status-select')).toBeVisible();
  for (const id of ['detail-label', 'label-add', 'iteration-select']) await expect(fields.getByTestId(id)).toHaveCount(0);
  // the iteration in the head: its face shows the chosen name alone (no date), the list it opens says every
  // candidate's start date — the words a person sees in each, read from what is on screen and in the list
  const opts = await pick.evaluate((s: HTMLSelectElement) => [...s.querySelectorAll('optgroup option')].map((o) => o.textContent!));
  expect(opts.length).toBeGreaterThan(0);
  for (const o of opts) expect(o).toMatch(/（\d{4}-\d{2}-\d{2} 起）/);
  const face = head.getByTestId('head-iteration-text');
  const chosen = await pick.evaluate((s: HTMLSelectElement) => s.selectedOptions[0]?.textContent ?? '');
  const faceText = (await face.innerText()).trim();
  expect(faceText).not.toMatch(/起）/);
  expect(chosen.startsWith(faceText === '无迭代' ? '（无迭代）' : faceText)).toBe(true);
  // the picker lies over its face: a click on the face is a click on the picker
  const fb = (await head.getByTestId('head-iteration').boundingBox())!;
  expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.getAttribute('data-testid'), [fb.x + fb.width / 2, fb.y + fb.height / 2])).toBe('iteration-select');
  await expect(pick).toHaveAttribute('title', /看板「.+」的迭代/);
  await expect(detail.getByTestId('fields-toggle')).toHaveAttribute('title', /收起里程碑、看板状态/);

  // ---- 2. a wide panel: all on the head's first line, the labels right after the people ----
  await expect.poll(async () => (await headShape(page)).own).toBe(false);
  const one = await headShape(page);
  expect(Math.abs(one.fields.top - one.info.top)).toBeLessThanOrEqual(4);
  expect(Math.abs(one.actions.top - one.info.top)).toBeLessThanOrEqual(4);
  expect(one.fields.left).toBeGreaterThanOrEqual(one.info.right);
  expect(one.fields.right).toBeLessThanOrEqual(one.actions.left);
  // the info before them is not cut: the number and the author show
  await expect(detail.locator('.head-info .ref')).toBeVisible();
  expect(await detail.locator('.head-info').evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  expect(await detail.getByTestId('detail-people').evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  // the fields left: milestone and the board's status, side by side on one line
  const top = (id: string) => fields.getByTestId(id).evaluate((e) => Math.round(e.getBoundingClientRect().top));
  expect(Math.abs((await top('milestone-select')) - (await top('status-select')))).toBeLessThanOrEqual(4);
  await shot(page, '872-01-head-fields');

  // ---- 3. the fields fold: labels and iteration stay; milestone and status go ----
  await detail.getByTestId('fields-toggle').click();
  await expect(detail.getByTestId('detail-fields')).toHaveCount(0);
  await expect(head.locator('[data-testid="detail-label"][data-label="pending/human"]')).toBeVisible();
  await expect(head.getByTestId('iteration-select')).toBeVisible();
  await expect(detail.getByTestId('milestone-select')).toHaveCount(0);
  await expect(detail.getByTestId('status-select')).toHaveCount(0);
  await shot(page, '872-02-fields-folded');

  // ---- 4. changes from the head, folded: the same writes as before ----
  const w0 = writes().length;
  await head.getByTestId('label-add').click();
  // the picker opens in the head; any of the repository's labels this item does not carry yet
  const add = head.locator('[data-testid="label-picker"] [data-testid="picker-item"][data-checked="no"][data-blocked="no"]').first();
  const added = (await add.getAttribute('data-name'))!;
  expect(added).toBeTruthy();
  await add.click();
  await page.keyboard.press('Escape');
  await expect(head.getByTestId('label-picker')).toHaveCount(0);
  await expect.poll(() => writes().slice(w0).map((w) => [w.method, w.path, w.body])).toEqual([['POST', `/api/repos/GigleAI/cavil-loop/issues/${N}/labels`, { labels: [added] }]]);
  await expect(head.locator(`[data-testid="detail-label"][data-label="${added}"]`)).toBeVisible({ timeout: 15_000 });

  const w1 = writes().length;
  await head.locator('[data-testid="label-remove"][data-label="pending/human"]').click();
  await expect.poll(() => writes().slice(w1).map((w) => [w.method, w.path])).toEqual([['DELETE', `/api/repos/GigleAI/cavil-loop/issues/${N}/labels/pending%2Fhuman`]]);
  await expect(head.locator('[data-testid="detail-label"][data-label="pending/human"]')).toHaveCount(0, { timeout: 15_000 });

  // the label key opens the picker in the head and leaves the fields folded
  await detail.focus();
  await page.keyboard.press('l');
  await expect(head.getByTestId('label-picker')).toBeVisible();
  await expect(detail.getByTestId('detail-fields')).toHaveCount(0);
  await page.keyboard.press('Escape');

  const target = await pick.evaluate((s: HTMLSelectElement) => [...s.querySelectorAll('optgroup option')].map((o) => (o as HTMLOptionElement).value).find((v) => v !== s.value)!);
  expect(target).toBeTruthy();
  const w2 = writes().length;
  await pick.selectOption(target);
  await expect.poll(() => writes().slice(w2).map((w) => [w.operation, (w.variables as any)?.iterationId])).toEqual([['CavilSetIteration', target]]);
  await expect(pick).toHaveValue(target, { timeout: 15_000 });
  // the face follows: the new iteration's name, without its date
  const targetName = await pick.evaluate((s: HTMLSelectElement, v) => [...s.options].find((o) => o.value === v)!.textContent!.replace(/（\d{4}-\d{2}-\d{2} 起）.*$/, ''), target);
  await expect(face).toHaveText(targetName);
  await expect.poll(async () => (await items(page)).find((i) => i.key === KEY)?.projects.find((p) => p.projectKey === `project:${BOARD}`)?.iteration?.id).toBe(target);
});

test('GitHub#872: many labels on a narrow panel take a head line of their own, whole; the buttons keep the first line', async () => {
  const many = ['pending/review', 'autopilot', 'priority/p1', 'client', 'enhancement', 'a-rather-long-label-name'].map((name) => ({ name, color: 'c5def5' }));
  setLabels(N, many);
  const { page } = await launchApp(env);
  await ready(page);
  await page.evaluate(() => (window as any).cavil.setView({ panelWidth: 560 }));
  const detail = await openDetail(page);
  await expect(detail.getByTestId('head-fields').getByTestId('detail-label')).toHaveCount(many.length);
  await expect.poll(async () => (await headShape(page)).own).toBe(true);
  const s = await headShape(page);
  // the buttons on the first line, the labels + iteration all below it
  expect(Math.abs(s.actions.top - s.info.top)).toBeLessThanOrEqual(4);
  expect(s.fields.top).toBeGreaterThanOrEqual(Math.max(s.info.bottom, s.actions.bottom) - 1);
  expect(s.labels.map((l) => l.name).sort()).toEqual(many.map((l) => l.name).sort());
  for (const l of s.labels) expect(l.whole, `${l.name} shown whole`).toBe(true);
  await expect(detail.getByTestId('head-fields').getByTestId('iteration-select')).toBeVisible();
  await shot(page, '872-03-own-line');


  // wide again with one label: back on the first line
  await page.getByTestId('detail-close').click();
  setLabels(N, [many[0]]);
  await page.evaluate(() => (window as any).cavil.syncNow());
  await expect.poll(async () => (await items(page)).find((i) => i.key === KEY)?.labels.length, { timeout: 20_000 }).toBe(1);
  await page.evaluate(() => (window as any).cavil.setView({ panelWidth: 1100 }));
  await openDetail(page);
  await expect.poll(async () => (await headShape(page)).own).toBe(false);
});

test('GitHub#872 (PR #874 review round 1): the label picker opened from a + near the panel\'s right edge stays inside the panel', async () => {
  setLabels(N, ['pending/review', 'autopilot', 'priority/p1', 'client', 'enhancement'].map((name) => ({ name, color: 'c5def5' })));
  const { page } = await launchApp(env);
  await ready(page);
  await page.evaluate(() => (window as any).cavil.setView({ panelWidth: 560 }));
  const detail = await openDetail(page);
  await expect(detail.getByTestId('head-fields').getByTestId('detail-label')).toHaveCount(5);
  // the label picker opened from the head stays inside the panel: nothing scrolls sideways, the title and
  // the reply box keep their place, the picker is whole inside the panel
  const sideways = () =>
    page.evaluate(() => {
      const d = document.querySelector('[data-testid="detail"]') as HTMLElement;
      const left = (sel: string) => Math.round(document.querySelector(sel)!.getBoundingClientRect().left);
      return { scroll: d.scrollLeft, over: d.scrollWidth - d.clientWidth, title: left('[data-testid="detail-title"]'), reply: left('[data-testid="reply-input"]') };
    });
  const before = await sideways();
  expect(before).toMatchObject({ scroll: 0, over: 0 });
  const plus = detail.getByTestId('head-fields').getByTestId('label-add');
  // the + sits near the panel's right edge: a picker hung from it would run past the edge
  const plusBox = (await plus.boundingBox())!;
  const panelBox = (await detail.boundingBox())!;
  expect(panelBox.x + panelBox.width - plusBox.x).toBeLessThan(300);
  await plus.click();
  const picker = detail.getByTestId('label-picker');
  await expect(picker).toBeVisible();
  await page.waitForTimeout(200); // the picker scrolls its chosen row into view as it opens
  expect(await sideways()).toEqual(before);
  const pb = (await picker.boundingBox())!;
  const db = (await detail.boundingBox())!;
  expect(pb.x).toBeGreaterThanOrEqual(db.x);
  expect(pb.x + pb.width).toBeLessThanOrEqual(db.x + db.width);
  await shot(page, '872-04-label-picker-narrow');
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
});

test('GitHub#872: a board this account cannot change — its iteration in the head is greyed and says why', async () => {
  env.fake.state.w.readOnlyProjects.add(BOARD);
  const { page } = await launchApp(env);
  await ready(page);
  const detail = await openDetail(page);
  const pick = detail.getByTestId('head-fields').getByTestId('iteration-select');
  await expect(pick).toBeVisible();
  await expect(pick).toBeDisabled();
  await expect(pick).toHaveAttribute('title', /没有修改权限/);
  // the labels belong to the repository, not the board: still changeable
  await expect(detail.getByTestId('head-fields').getByTestId('label-add')).toBeEnabled();
});

test('GitHub#872: a PR\'s detail has its labels and iteration in the head too', async () => {
  const node = env.fake.state.projects.get(BOARD)!.flatMap((p) => p.items.nodes).find((n: any) => n.content?.__typename === 'PullRequest')!;
  const prKey = `gigleai/cavil-loop#${node.content.number}`;
  // the recorded PR is closed: open it, so the default "open only" list shows it
  const c = findCopies(env.fake.state, 'GigleAI/cavil-loop', node.content.number)!;
  for (const g of c.gql) Object.assign(g, { state: 'OPEN', merged: false });
  for (const r of c.rest) Object.assign(r, { state: 'open', pull_request: { ...(r.pull_request ?? {}), merged_at: null } });
  const { page } = await launchApp(env);
  await ready(page, prKey);
  const detail = await openDetail(page, prKey);
  const head = detail.getByTestId('head-fields');
  await expect(head.getByTestId('label-add')).toBeVisible();
  await expect(head.getByTestId('iteration-select')).toBeVisible();
  await detail.getByTestId('fields-toggle').click();
  await expect(detail.getByTestId('detail-fields')).toHaveCount(0);
  await expect(head.getByTestId('iteration-select')).toBeVisible();
});
