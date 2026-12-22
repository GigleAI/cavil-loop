// GigleAI/cavil-loop#899: in the real window, the real back end behind the loopback bridge and the fake GitHub —
// a new issue starts on the repository of the last one; the repository is an icon in the title column and the
// detail head; a pasted image carried on to GitHub's page, with the real clipboard of the browser (what is on it
// is read the way a person would: pasted into a box). Screenshots land in test-results/screens/.

import { test, expect, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeGitHub } from '../fake-github/server';
import { launchApp, closeEngine, type AppEnv } from './bridge';
import { unfoldSettings } from './unfold';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const screens = join(root, 'test-results', 'screens');
mkdirSync(screens, { recursive: true });
const shot = (page: Page, name: string) => page.screenshot({ path: join(screens, `899-${name}.png`) });

const PROJECT = 'https://github.com/orgs/GigleAI/projects/11';
const REPO = 'GigleAI/cavil-loop';
const OTHER = 'GigleAI/zeta-tools';

let env: AppEnv;
test.beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cavil-e2e-899-'));
  env = { fake: await startFakeGitHub(), userData: join(dir, 'userData'), cred: join(dir, 'cred'), opened: join(dir, 'opened.txt'), requests: join(dir, 'requests.txt') };
  env.fake.state.repos.set(OTHER.toLowerCase(), []);
});
test.afterEach(async () => {
  await env.fake.close();
});
test.afterAll(closeEngine);

async function signIn(page: Page, sources: string[]) {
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
    await expect(page.getByTestId('source-input')).toHaveValue('');
  }
  await page.getByTestId('back').click();
}
const openedUrls = () => (existsSync(env.opened) ? readFileSync(env.opened, 'utf8').trim().split('\n').filter(Boolean) : []);
const created = () => env.fake.writes().filter((w) => w.method === 'POST' && /\/issues$/.test(w.path));

test('GitHub#899: 新建 starts on the repository of the last issue made, after a restart too; a repository group keeps its own', async () => {
  let app = await launchApp(env);
  let page = app.page;
  await signIn(page, [REPO, OTHER]);
  await page.getByTestId('write-entry').click();
  await expect(page.getByTestId('new-issue-repo')).toHaveValue(REPO);
  await page.getByTestId('new-issue-repo').selectOption(OTHER);
  await page.getByTestId('new-issue-title').fill('第一条');
  await page.getByTestId('confirm-ok').click();
  await expect.poll(() => created().map((w) => w.path)).toEqual([`/api/repos/${OTHER}/issues`]);
  await expect(page.getByTestId('detail')).toBeVisible();
  await page.getByTestId('detail-close').click();
  await page.getByTestId('write-entry').click();
  await expect(page.getByTestId('new-issue-repo')).toHaveValue(OTHER);
  await app.close();

  app = await launchApp(env);
  page = app.page;
  await expect(page.getByTestId('board')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('write-entry').click();
  await expect(page.getByTestId('new-issue-repo')).toHaveValue(OTHER);
  await page.getByTestId('confirm-cancel').click();
  // the "+" of a group in a repository's section: that repository
  await page.evaluate(() => (window as any).cavil.setView({ layout: 'table', table: { sliceByRepo: true, slice: null, groupBy: 'iteration' } }));
  await page.locator(`[data-testid="group"][data-key^="repo:${REPO.toLowerCase()}|"] [data-testid="group-add"]`).first().click();
  await expect(page.getByTestId('new-issue-repo')).toHaveValue(REPO);
  await page.getByTestId('confirm-cancel').click();
  // and with that one repository picked on the left
  await page.locator(`[data-testid="slice"][data-value]`).filter({ hasText: 'cavil-loop' }).first().click();
  await page.locator(`[data-testid="group-add"]`).first().click();
  await expect(page.getByTestId('new-issue-repo')).toHaveValue(REPO);
  await app.close();
});

test('GitHub#899: the repository is an icon in a title column that lists several, never under its own heading; a card keeps the name', async () => {
  const { page, close } = await launchApp(env);
  await signIn(page, [REPO]);
  await page.evaluate(() => (window as any).cavil.setView({ layout: 'table', table: { sliceByRepo: false, groupBy: 'none' } }));
  const ref = page.getByTestId('row-ref').first();
  await expect(ref).toBeVisible({ timeout: 20_000 });
  await expect(ref).toHaveText(/^CL\s*#\d+$/);
  await expect(ref).toHaveAttribute('title', /^GigleAI\/cavil-loop #\d+$/);
  await expect(page.locator('[data-testid="row-ref"] .ref-repo')).toHaveCount(0);
  await shot(page, 'title-column');
  await page.evaluate(() => (window as any).cavil.setView({ table: { sliceByRepo: true, slice: null, groupBy: 'iteration' } }));
  await expect(page.getByTestId('row-ref').first()).toHaveText(/^#\d+$/);
  await page.evaluate(() => (window as any).cavil.setView({ layout: 'board' }));
  await expect(page.locator('.card-repo').first()).toHaveText(/^GigleAI\/cavil-loop\s+#\d+$/);
  await close();
});

/** put a 24×16 picture on the clipboard, as a screenshot tool would, then paste it with the keyboard */
async function pasteScreenshot(page: Page) {
  await page.evaluate(() => {
    const b = document.createElement('button');
    b.id = 'take-shot';
    b.style.cssText = 'position:fixed;left:0;top:0;z-index:99999';
    b.textContent = 'shot';
    b.onclick = () => {
      const c = document.createElement('canvas');
      [c.width, c.height] = [24, 16];
      const g = c.getContext('2d')!;
      g.fillStyle = '#c03010';
      g.fillRect(0, 0, 24, 16);
      g.fillStyle = '#1030c0';
      g.fillRect(3, 5, 7, 4);
      const png = new Promise<Blob>((ok) => c.toBlob((x) => ok(x!), 'image/png'));
      void navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]).then(() => (b.dataset.done = 'yes'), (e) => (b.dataset.done = String(e)));
    };
    (document.querySelector('[data-testid="confirm-dialog"] .modal') ?? document.body).appendChild(b);
  });
  await page.locator('#take-shot').click();
  await expect(page.locator('#take-shot')).toHaveAttribute('data-done', 'yes');
  await page.locator('#take-shot').evaluate((e) => e.remove());
  await page.getByTestId('new-issue-body').focus();
  await page.keyboard.press('ControlOrMeta+v');
}

/** what a paste into another box brings: the text, or the picture (its size and two of its pixels) */
async function clipboard(page: Page): Promise<string> {
  await page.evaluate(() => {
    const box = document.createElement('textarea');
    box.id = 'probe';
    box.style.cssText = 'position:fixed;left:0;top:0;z-index:99999';
    box.addEventListener('paste', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const f = [...e.clipboardData!.items].find((i) => i.kind === 'file')?.getAsFile();
      if (!f) return void (box.dataset.got = `text:${e.clipboardData!.getData('text/plain')}`);
      const img = await createImageBitmap(f);
      const c = document.createElement('canvas');
      [c.width, c.height] = [img.width, img.height];
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const at = (x: number, y: number) => [...g.getImageData(x, y, 1, 1).data].join(',');
      box.dataset.got = `image:${img.width}x${img.height} ${at(0, 0)} ${at(4, 6)}`;
    });
    (document.querySelector('[data-testid="confirm-dialog"] .modal') ?? document.body).appendChild(box);
    box.focus();
  });
  await page.keyboard.press('ControlOrMeta+v');
  await expect(page.locator('#probe')).toHaveAttribute('data-got', /./);
  const got = (await page.locator('#probe').getAttribute('data-got'))!;
  await page.locator('#probe').evaluate((e) => e.remove());
  return got;
}
const PICTURE = 'image:24x16 192,48,16,255 16,48,192,255';

async function openWith(page: Page, body: string) {
  if (!process.env.CAVIL_E2E_ENGINE || process.env.CAVIL_E2E_ENGINE === 'chromium') await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await page.getByTestId('write-entry').click();
  await page.getByTestId('new-issue-title').fill('带图');
  await page.getByTestId('new-issue-body').fill(body);
  await pasteScreenshot(page);
  await expect(page.getByTestId('paste-image-note')).toContainText('这张图没有贴进来');
}

test('GitHub#899: a pasted image carried on to the web: the page opens with the board, nothing is created; submitted there, the current iteration is filled in', async () => {
  // the window's day is one of the board's iterations, so there is a current one
  const board = () => env.fake.state.projects.get('org/gigleai/11')!;
  const field = (board()[0] as any).fields.nodes.find((f: any) => f.name === 'Iteration');
  const current = field.configuration.iterations[0];
  const { page, desktop, close } = await launchApp(env, { clockAt: new Date(`${current.startDate}T12:00:00`).getTime() + 86_400_000 });
  await signIn(page, [PROJECT, REPO]);
  await openWith(page, '看图');
  await shot(page, 'paste-before');
  await expect(page.getByTestId('new-issue-project')).toBeChecked();
  await page.getByTestId('paste-image-web').click();
  await expect(page.getByTestId('paste-image-note')).toContainText('提交后客户端会自动补上迭代');
  await expect(page.getByTestId('paste-copy-body')).toHaveCount(0);
  await expect(page.getByTestId('paste-copy-image')).toHaveCount(0);
  await shot(page, 'paste-after');
  expect(openedUrls()).toHaveLength(1);
  const q = new URL(openedUrls()[0]).searchParams;
  expect(q.get('projects')).toBe('GigleAI/11');
  expect(q.get('body')).toMatch(/^看图\n\n<!-- cavil-loop-web-issue:[0-9a-f]{32} -->$/);
  expect(created()).toEqual([]);
  expect(await clipboard(page)).toBe(PICTURE);

  // submitted on GitHub's page: an issue with that body, outside the client
  const now = await page.evaluate(() => new Date().toISOString());
  env.fake.state.repos.get(REPO.toLowerCase())!.push({ number: 999, node_id: 'I_web_999', title: '带图', body: q.get('body'), state: 'open', html_url: `https://github.com/${REPO}/issues/999`, updated_at: now, created_at: now, user: { login: 'user-1' }, labels: [], assignees: [], milestone: null } as any);
  desktop.push({ kind: 'active' });
  const iterationOf = () => {
    const it = board().flatMap((p: any) => p.items.nodes).find((x: any) => x.content?.number === 999 && x.content?.title === '带图');
    return it?.fieldValues.nodes.find((v: any) => v.field?.id === field.id)?.iterationId ?? null;
  };
  await expect.poll(iterationOf).toBe(current.id);
  // written once, however often the window comes to the front afterwards
  desktop.push({ kind: 'active' });
  await page.waitForTimeout(500);
  expect(env.fake.writes().filter((w) => w.operation === 'CavilSetIteration')).toHaveLength(1);
  expect(created()).toEqual([]);
  await close();
});

test('GitHub#899: a body too long for the address: the clipboard is left alone, body and screenshot copied back by hand, a refused copy said so', async () => {
  const { page, close } = await launchApp(env);
  await signIn(page, [PROJECT, REPO]);
  const body = `复现步骤\n${'很长的说明。'.repeat(300)}\n完`;
  await openWith(page, body);
  await page.getByTestId('paste-image-web').click();
  const note = page.getByTestId('paste-image-note');
  await expect(note).toContainText('正文太长，没能带过去');
  await shot(page, 'paste-long');
  const url = openedUrls()[0];
  expect(url.length).toBeLessThanOrEqual(8000);
  expect(new URL(url).searchParams.get('body')).toMatch(/^<!-- cavil-loop-web-issue:[0-9a-f]{32} -->$/);
  await expect(page.getByTestId('new-issue-body')).toHaveValue(body);
  // the screenshot is still there, untouched
  expect(await clipboard(page)).toBe(PICTURE);
  await page.getByTestId('paste-copy-body').click();
  await expect(note).toContainText('正文已复制');
  expect(await clipboard(page)).toBe(`text:${body}`);
  await page.getByTestId('paste-copy-image').click();
  await expect(note).toContainText('截图已复制');
  expect(await clipboard(page)).toBe(PICTURE);
  // the system refuses: said, never "copied"; the body is still in its box
  await page.evaluate(() => {
    const no = () => Promise.reject(new Error('refused'));
    Object.defineProperty(navigator.clipboard, 'writeText', { value: no, configurable: true });
    Object.defineProperty(navigator.clipboard, 'write', { value: no, configurable: true });
  });
  await page.getByTestId('paste-copy-body').click();
  await expect(note).toContainText('没能复制正文');
  await expect(note).not.toContainText('正文已复制');
  await page.getByTestId('paste-copy-image').click();
  await expect(note).toContainText('没能复制截图');
  await expect(note).not.toContainText('截图已复制');
  await expect(page.getByTestId('new-issue-body')).toHaveValue(body);
  expect(created()).toEqual([]);
  await close();
});

test('GitHub#899: the browser does not open: said, both copies offered, and the next press works', async () => {
  const { page, close } = await launchApp(env);
  await signIn(page, [PROJECT, REPO]);
  await openWith(page, '看图');
  const at = env.opened;
  env.opened = join(at, 'no-such-dir', 'x'); // recording the address fails = the system could not open it
  await page.getByTestId('paste-image-web').click();
  await expect(page.getByTestId('paste-image-note')).toContainText('没能打开网页');
  await expect(page.getByTestId('paste-copy-image')).toBeVisible();
  await page.getByTestId('paste-copy-body').click();
  await expect(page.getByTestId('paste-image-note')).toContainText('正文已复制');
  env.opened = at;
  await page.getByTestId('paste-image-web').click();
  await expect(page.getByTestId('paste-image-note')).toContainText('已在浏览器打开新建页');
  expect(openedUrls()).toHaveLength(1);
  await close();
});
