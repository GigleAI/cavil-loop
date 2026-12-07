// GitHub#834: Ctrl+= / Ctrl+- / Ctrl+0 zoom the whole window where the window takes them itself — every desktop but
// macOS, whose 缩放 menu takes ⌘= / ⌘- / ⌘0 (the shell's `zoomKeys`, played here by the bridge's fake desktop). Real
// key presses in the real window (built with --test-bridge): before sign-in, under the shortcut list, while typing in
// the search box, and inside the isolated discussion frame. Each one steps the level the real back end keeps (read
// back from it); setting it on the window is the shell's (test/tauri/zoom.spec.ts runs the real app).
// Where the shell says no (a Mac), the same keys step nothing — and another shortcut still acts, so the keys did
// reach the window.

import { test, expect, type Frame, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeGitHub } from '../fake-github/server';
import { launchApp, closeEngine, type AppEnv, type RunningApp } from './bridge';
import { unfoldSettings } from './unfold';
import type { Capabilities } from '../../src/shared/types';

const PROJECT_URL = 'https://github.com/orgs/GigleAI/projects/11';
const REPO = 'GigleAI/cavil-loop';
const K = (n: number) => `gigleai/cavil-loop#${n}`;
const A = 139;
/** what a Windows shell answers (src-tauri/crates/core/src/capabilities.rs, `for_os("windows")`, pinned by its own test) */
const WINDOWS: Capabilities = { localDaemon: false, launchAtLogin: true, selfUpdate: true, backgroundRefresh: false, remoteDaemon: true, inboxBadge: false, zoomKeys: true };
/** and a Mac's */
const MAC: Capabilities = { localDaemon: true, launchAtLogin: true, selfUpdate: true, backgroundRefresh: false, remoteDaemon: true, inboxBadge: false, zoomKeys: false };

let env: AppEnv;
let dir: string;
test.beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cavil-e2e-'));
  env = { fake: await startFakeGitHub(), userData: join(dir, 'userData'), cred: join(dir, 'cred'), opened: join(dir, 'opened.txt'), requests: join(dir, 'requests.txt') };
});
test.afterEach(async () => {
  await env.fake.close();
  rmSync(dir, { recursive: true, force: true });
});
test.afterAll(closeEngine);

const row = (page: Page, n: number) => page.locator(`[data-testid="row"][data-key="${K(n)}"] [data-testid="title-cell"]`).first();
/** the level the back end keeps */
const level = async (app: RunningApp) => ((await app.backend.call('zoom', { step: 'get' })) as { percent: number }).percent;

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
  for (const s of [PROJECT_URL, REPO]) {
    await page.getByTestId('source-input').fill(s);
    await page.getByTestId('source-add').click();
  }
  await page.getByTestId('back').click();
  await page.keyboard.press('Control+Shift+2');
  await expect(row(page, A)).toBeVisible({ timeout: 20_000 });
}

async function frameOf(page: Page): Promise<Frame> {
  await expect(page.getByTestId('timeline-frame')).toHaveAttribute('data-ready', 'yes', { timeout: 15_000 });
  return (await page.getByTestId('timeline-frame').elementHandle())!.contentFrame() as Promise<Frame>;
}

test('GitHub#834 where the window takes the zoom keys: Ctrl+= / Ctrl++ / Ctrl+- / Ctrl+0 step the kept level everywhere — before sign-in, under the shortcut list, in the search box, in the discussion', async () => {
  const app = await launchApp(env, { capabilities: WINDOWS });
  const { page } = app;
  // the window has asked the shell what it can do
  await expect.poll(() => page.evaluate(async () => (await (window as any).cavil.get()).state.capabilities?.zoomKeys ?? null)).toBe(true);
  expect(await level(app)).toBe(100);

  // before sign-in (no shortcut acts there)
  await page.keyboard.press('Control+Equal');
  await expect.poll(() => level(app)).toBe(110);
  // Shift+= types "+" on this keyboard: still zoom in
  await page.keyboard.press('Control+Shift+Equal');
  await expect.poll(() => level(app)).toBe(125);
  await page.keyboard.press('Control+Digit0');
  await expect.poll(() => level(app)).toBe(100);

  await signIn(page);

  // under the shortcut list (a layer: only its own keys act there), which says which keys zoom
  await page.keyboard.press('Shift+?');
  await expect(page.getByTestId('shortcut-help')).toBeVisible();
  await expect(page.getByTestId('shortcut-help-notes')).toContainText('放大 / 缩小 / 实际大小：Ctrl+= / Ctrl+- / Ctrl+0，在哪里都能按，包括讨论区和输入框里。');
  await page.keyboard.press('Control+Minus');
  await expect.poll(() => level(app)).toBe(90);
  await expect(page.getByTestId('shortcut-help')).toBeVisible();
  await page.getByTestId('shortcut-help-close').click();

  // typing in the search box: the key zooms, nothing is typed
  const search = page.getByTestId('search');
  await search.click();
  await search.fill('abc');
  await page.keyboard.press('Control+Digit0');
  await expect.poll(() => level(app)).toBe(100);
  await expect(search).toHaveValue('abc');
  await search.fill('');
  await page.keyboard.press('Escape');

  // inside the discussion frame: its keys stay in the frame, except the ones it forwards — the zoom keys among them
  await row(page, A).click();
  const frame = await frameOf(page);
  await frame.locator('body').click({ position: { x: 5, y: 5 } });
  expect(await frame.evaluate(() => document.hasFocus())).toBe(true);
  await page.keyboard.press('Control+Minus');
  await expect.poll(() => level(app)).toBe(90);
  await page.keyboard.press('Control+Equal');
  await page.keyboard.press('Control+Equal');
  await expect.poll(() => level(app)).toBe(110);
  await page.keyboard.press('Control+Digit0');
  await expect.poll(() => level(app)).toBe(100);
});

test('GitHub#834 where the shell says the window does not take them (a Mac: its 缩放 menu does): the keys step nothing, other shortcuts still act', async () => {
  const app = await launchApp(env, { capabilities: MAC });
  const { page } = app;
  await expect.poll(() => page.evaluate(async () => (await (window as any).cavil.get()).state.capabilities?.zoomKeys ?? null)).toBe(false);
  await signIn(page);
  for (const k of ['Control+Equal', 'Meta+Equal', 'Control+Minus', 'Control+Digit0']) await page.keyboard.press(k);
  // the keys reached the window: the next shortcut, pressed right after them, acts
  await page.keyboard.press('Shift+?');
  await expect(page.getByTestId('shortcut-help')).toBeVisible();
  // the list says where zooming is: the menu (this test window is not a Mac's, so its keys read Ctrl)
  await expect(page.getByTestId('shortcut-help-notes')).toContainText('放大 / 缩小 / 实际大小在「缩放」菜单里（Ctrl+= / Ctrl+- / Ctrl+0）。');
  expect(await level(app)).toBe(100);
});
