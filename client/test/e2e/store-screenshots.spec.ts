// GigleAI/cavil-loop#780: the App Store's screenshots of the iPhone / iPad app, at the two sizes App Store
// Connect asks for (iPhone 6.9": 1320 × 2868; iPad 13": 2064 × 2752; smaller devices are scaled from these).
//
// Not a test: it only runs with CAVIL_STORE_SHOTS=1 and writes the pictures; every other run skips it.
//   cd client && CAVIL_STORE_SHOTS=1 npm run test:e2e -- store-screenshots
// Into test-results/app-store/ (not committed: they are uploaded by hand in App Store Connect, see
// client/app-store/README.md). Same window and data as the user-guide screenshots (doc-screenshots.spec.ts):
// the real window on the real back end, fed by the fake GitHub with the recording of the public cavil project,
// at the device's size in points with its pixels per point, as the phone layout tests run it.
import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCavilProjectPages, loadCavilRepoIssues, startFakeGitHub } from '../fake-github/server';
import { launchApp, closeEngine, type AppEnv } from './bridge';
import { withRepoLabelColors } from './labelColors';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = join(root, 'test-results', 'app-store');
const PROJECT_URL = 'https://github.com/orgs/GigleAI/projects/11';
const BOARD = 'org/gigleai/11';
const REPO = 'GigleAI/cavil-loop';
/** App Store Connect's required sizes, in points × pixels per point */
const SCREENS = { iphone: { width: 440, height: 956, scale: 3 }, ipad: { width: 1032, height: 1376, scale: 2 } } as const;

test.skip(process.env.CAVIL_STORE_SHOTS !== '1', 'writes the App Store screenshots; run with CAVIL_STORE_SHOTS=1');

const dirs: string[] = [];
test.beforeAll(() => mkdirSync(out, { recursive: true }));
test.afterAll(async () => {
  await closeEngine();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

async function shot(page: Page, name: string, device: keyof typeof SCREENS) {
  await page.waitForTimeout(600);
  const file = join(out, `${device}-${name}.png`);
  await page.screenshot({ path: file });
  const size = await page.evaluate(() => [innerWidth * devicePixelRatio, innerHeight * devicePixelRatio]);
  expect(size).toEqual([SCREENS[device].width * SCREENS[device].scale, SCREENS[device].height * SCREENS[device].scale]);
}

for (const device of ['iphone', 'ipad'] as const) {
  test(`App Store screenshots: ${device}`, async () => {
    const fake = await startFakeGitHub({ projects: new Map([[BOARD, withRepoLabelColors(loadCavilProjectPages())]]), repos: new Map([['gigleai/cavil-loop', withRepoLabelColors(loadCavilRepoIssues())]]) });
    const dir = mkdtempSync(join(tmpdir(), 'cavil-e2e-storeshots-'));
    dirs.push(dir);
    const env: AppEnv = { fake, userData: join(dir, 'userData'), cred: join(dir, 'cred'), opened: join(dir, 'opened.txt'), requests: join(dir, 'requests.txt') };
    const { page, close } = await launchApp(env, { device, screen: SCREENS[device] });
    const narrow = device === 'iphone';
    await page.getByTestId('oauth-settings-toggle').click();
    await page.getByTestId('client-id').fill(fake.state.oauthClientId);
    await page.getByTestId('save-client-id').click();
    await page.getByTestId('start-login').click();
    await expect(page.getByTestId('user-code')).toBeVisible();
    fake.resolveGrant('approved');
    await expect(page.getByTestId('board')).toBeVisible({ timeout: 15_000 });
    await (narrow ? page.getByTestId('narrow-nav-settings') : page.getByTestId('open-settings')).tap();
    for (const s of [PROJECT_URL, REPO]) {
      await page.getByTestId('source-input').fill(s);
      await page.getByTestId('source-add').tap();
    }
    await expect(page.getByTestId('source-row')).toHaveCount(2);
    await expect
      .poll(() => page.evaluate(async () => ((await (window as any).cavil.get()).state.sync.sources as { ok: boolean }[]).map((s) => s.ok)), { timeout: 20_000 })
      .toEqual([true, true]);

    if (narrow) {
      await page.getByTestId('narrow-nav-inbox').tap();
      await expect(page.locator('[data-testid="row"]').first()).toBeVisible({ timeout: 15_000 });
      await shot(page, '1-inbox', device);
      await page.getByTestId('narrow-nav-board').tap();
    } else {
      // the phone shows one column at a time and keeps search and column mode in its 「⋯」 menu: the iPad sets them
      await page.getByTestId('back').tap();
      await page.locator('[data-testid="layout"] button[data-value="board"]').tap();
      await page.getByTestId('search').fill('is:open');
      await page.getByTestId('mode').selectOption('status');
    }
    const card = page.locator('[data-testid="card"]').first();
    await expect(card).toBeVisible({ timeout: 15_000 });
    await shot(page, '2-board', device);
    await card.tap();
    await expect(page.getByTestId('detail')).toBeVisible();
    await shot(page, '3-detail', device);
    if (!narrow) {
      await page.keyboard.press('Escape');
      await page.locator('[data-testid="layout"] button[data-value="table"]').tap();
      await shot(page, '4-table', device);
    }
    await close();
    await fake.close();
  });
}
