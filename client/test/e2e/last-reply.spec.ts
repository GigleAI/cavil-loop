// GigleAI/cavil-loop#885: the table's 「最后回复」 column. In the real window (built with --test-bridge),
// the real back end behind the loopback bridge, the fake GitHub serving the repository recorded from the
// real cavil project. The fake answers the last reply from the comments it holds; the test puts them
// there the way people comment on github.com. Checked: the column is not shown until it is ticked in
// 「视图设置」, and its three states — who and when / nobody yet / not read — each on a real row.

import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeGitHub, loadCavilRepoIssues } from '../fake-github/server';
import { launchApp, closeEngine, type AppEnv } from './bridge';
import { unfoldSettings } from './unfold';
import type { Item } from '../../src/shared/types';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const screens = join(root, 'test-results', 'screens');
mkdirSync(screens, { recursive: true });

const REPO = 'GigleAI/cavil-loop';
const K = (n: number) => `gigleai/cavil-loop#${n}`;
const raw = loadCavilRepoIssues();
const openIssues = raw.filter((i: any) => i.state === 'open' && !i.pull_request).map((i: any) => i.number as number);
const [REPLIED, BOT, NOBODY] = openIssues;

let env: AppEnv;
test.beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cavil-e2e-last-reply-'));
  env = {
    fake: await startFakeGitHub(),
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
const cell = (page: Page, n: number) => page.locator(`[data-testid="row"][data-key="${K(n)}"] [data-testid="cell"][data-col="lastReply"]`).first();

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
  await page.getByTestId('source-input').fill(REPO);
  await page.getByTestId('source-add').click();
  await page.getByTestId('back').click();
  await page.locator('[data-testid="layout"] button[data-value="table"]').click();
  await expect(page.getByTestId('table')).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await items(page)).some((i) => i.key === K(NOBODY) && i.lastReplyAt !== undefined)).toBe(true);
}

/** a closed issue the repository read listed but its batch did not read (no relations, no pending label) — as the window holds it */
async function unreadClosed(page: Page): Promise<number> {
  const it = (await items(page)).find((i) => i.kind === 'issue' && i.state !== 'open' && i.lastReplyAt === undefined);
  expect(it, 'the repository read left a closed issue unread').toBeTruthy();
  expect('lastReply' in it!).toBe(false);
  return it!.number;
}

test('GitHub#885: the 「最后回复」 column — off until ticked, then who and when / nobody yet / not read', async () => {
  const at = new Date(Date.now() - 2 * 3_600_000).toISOString();
  const w = env.fake.state.w;
  w.comments.set(K(REPLIED), [{ id: 'IC_a', url: '', createdAt: at, bodyHTML: '<p>a reply</p>', author: { login: 'alice' } }]);
  w.comments.set(K(BOT), [{ id: 'IC_b', url: '', createdAt: at, bodyHTML: '<p>done</p>', author: { login: 'loop-app', __typename: 'Bot' } }]);
  // every closed issue has a comment: an unread one's column says "not read", not who wrote it
  for (const i of raw) if (i.state === 'closed' && !i.pull_request) w.comments.set(K(i.number), [{ id: `IC_${i.number}`, url: '', createdAt: at, bodyHTML: '<p>late</p>', author: { login: 'carol' } }]);

  const app = await launchApp(env);
  const page = app.page;
  await ready(page);

  // ---- not in the default columns: no such cell until ticked ----
  await expect(page.locator('[data-testid="row"]').first()).toBeVisible();
  await expect(page.locator('[data-testid="cell"][data-col="lastReply"]')).toHaveCount(0);
  await page.getByTestId('open-view-panel').click();
  const box = page.locator('[data-testid="columns-pick"] input[data-col="lastReply"]');
  await expect(box).not.toBeChecked();
  await expect(page.getByTestId('columns-pick')).toContainText('最后回复');
  await box.check();
  await expect(box).toBeChecked();
  await expect(page.locator('th', { hasText: '最后回复' })).toBeVisible();

  // ---- read: who and how long ago, the exact time on hover; a GitHub App is marked ----
  const replied = cell(page, REPLIED).getByTestId('last-reply');
  await expect(replied).toHaveAttribute('data-state', 'read');
  await expect(replied).toContainText('alice');
  await expect(replied).toContainText('2 小时前');
  await expect(replied).toHaveAttribute('title', at);
  await expect(replied.locator('.bot-mark')).toHaveCount(0);
  const bot = cell(page, BOT).getByTestId('last-reply');
  await expect(bot).toContainText('loop-app');
  await expect(bot.locator('.bot-mark')).toHaveText('bot');

  // ---- read, nobody has replied ----
  const nobody = cell(page, NOBODY).getByTestId('last-reply');
  await expect(nobody).toHaveAttribute('data-state', 'none');
  await expect(nobody).toHaveText('还没有回复');

  // ---- not read: a closed item of a repository source — "—", never "nobody", never the comment's author ----
  const UNREAD = await unreadClosed(page);
  if (!(await page.getByTestId('show-closed').isChecked())) await page.getByTestId('show-closed').check();
  const unread = cell(page, UNREAD).getByTestId('last-reply');
  await expect(unread).toHaveAttribute('data-state', 'unread');
  await expect(unread).toHaveText('—');
  await expect(unread).toHaveAttribute('title', /没有读到这一条的最后回复/);
  await expect(unread).not.toContainText('carol');
  await page.screenshot({ path: join(screens, 'last-reply-column.png') });
  await app.close();
});
