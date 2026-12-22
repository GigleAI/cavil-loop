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
const [REPLIED, BOT, NOBODY, GONE] = openIssues;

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
  w.comments.set(K(GONE), [{ id: 'IC_g', url: '', createdAt: at, bodyHTML: '<p>bye</p>', author: null }]);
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

  // ---- read: who, on hover the name and when; a GitHub App is marked ----
  const replied = cell(page, REPLIED).getByTestId('last-reply');
  await expect(replied).toHaveAttribute('data-state', 'read');
  // GitHub#903: the cell is the avatar alone; the name and the time are its hover text
  const when = await page.evaluate((iso) => {
    const d = new Date(iso);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }, at);
  await expect(replied).toHaveText('');
  await expect(replied.getByTestId('avatar')).toBeVisible();
  await expect(replied.getByTestId('avatar')).toHaveAttribute('title', `alice · 2 小时前 · ${when}`);
  await expect(replied.getByTestId('avatar')).toHaveAttribute('alt', `alice · 2 小时前 · ${when}`);
  await expect(replied.getByTestId('avatar')).toHaveAttribute('src', 'https://avatars.githubusercontent.com/alice?s=40');
  const bot = cell(page, BOT).getByTestId('last-reply');
  await expect(bot).toHaveText('');
  await expect(bot.getByTestId('avatar')).toHaveAttribute('title', `loop-app（bot） · 2 小时前 · ${when}`);
  // an App's own picture, not the one the host has for every unknown name
  await expect(bot.getByTestId('avatar')).toHaveAttribute('src', 'https://avatars.githubusercontent.com/loop-app%5Bbot%5D?s=40');
  const gone = cell(page, GONE).getByTestId('last-reply');
  await expect(gone).toHaveText('?');
  await expect(gone.getByTestId('avatar')).toHaveAttribute('title', `已删除的账号 · 2 小时前 · ${when}`);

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

test('GitHub#903: 作者 / 负责人 cells are avatars alone, each with its own name on hover', async () => {
  const list = env.fake.state.repos.get('gigleai/cavil-loop')!;
  const of = (n: number) => list.find((i: any) => i.number === n)!;
  of(REPLIED).user = { login: 'alice' };
  of(REPLIED).assignees = [{ login: 'bob' }, { login: 'carol' }, { login: 'dave' }];
  of(BOT).user = { login: 'dependabot[bot]' }; // REST names an App with its [bot]
  of(NOBODY).user = null;
  const app = await launchApp(env);
  const page = app.page;
  await ready(page);
  await page.evaluate(() => (window as any).cavil.setView({ table: { columns: ['title', 'author', 'assignees', 'updated'] } }));
  const at = (n: number, col: string) => page.locator(`[data-testid="row"][data-key="${K(n)}"] [data-testid="cell"][data-col="${col}"]`).first();

  const author = at(REPLIED, 'author');
  await expect(author.getByTestId('avatar')).toBeVisible();
  await expect(author.getByTestId('avatar')).toHaveAttribute('title', 'alice');
  await expect(author).toHaveText('');
  await expect(at(BOT, 'author').getByTestId('avatar')).toHaveAttribute('src', 'https://avatars.githubusercontent.com/dependabot%5Bbot%5D?s=40');
  await expect(at(NOBODY, 'author').getByTestId('avatar')).toHaveAttribute('title', '已删除的账号');

  // several assignees: side by side on one line, each with its own name
  const people = at(REPLIED, 'assignees').getByTestId('avatar');
  await expect(people).toHaveCount(3);
  await expect(at(REPLIED, 'assignees')).toHaveText('');
  expect(await people.evaluateAll((els) => els.map((e) => (e as HTMLElement).title))).toEqual(['bob', 'carol', 'dave']);
  await page.evaluate(() => (window as any).cavil.setView({ table: { columns: ['title', 'author', 'assignees', 'updated'], widths: { title: 500 } } }));
  await expect(page.locator('table.items.sized')).toHaveCount(1);
  expect(new Set(await people.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)))).size).toBe(1);
  await page.screenshot({ path: join(screens, '903-people-wide.png') });

  // the cell still opens the picker, which names everybody
  await people.first().click();
  await expect(page.getByTestId('cell-assignee-picker')).toContainText('bob');
  await page.keyboard.press('Escape');

  // an avatar that does not load shows the first letter, the name still on hover
  await page.route('https://avatars.githubusercontent.com/zed?**', (r) => r.abort());
  of(REPLIED).user = { login: 'zed' };
  of(REPLIED).updated_at = new Date().toISOString();
  await page.reload();
  await expect(at(REPLIED, 'author').getByTestId('avatar')).toHaveAttribute('data-fallback', 'yes', { timeout: 15_000 });
  await expect(at(REPLIED, 'author')).toHaveText('Z');
  await expect(at(REPLIED, 'author').getByTestId('avatar')).toHaveAttribute('title', 'zed');

  // a phone: the same avatars in the card
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.getByTestId('app-root').getAttribute('data-layout')).toBe('narrow');
  await expect(people).toHaveCount(3);
  await expect(at(REPLIED, 'assignees')).toHaveText('');
  await page.screenshot({ path: join(screens, '903-people-narrow.png') });
  await app.close();
});
