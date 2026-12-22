// GigleAI/cavil-loop#812: in the real window (built with --test-bridge), the real back end behind the
// loopback bridge and the fake GitHub. An item's "owner/repo #N" is two pieces wherever it names the
// item (board card, table row, detail head, tab): the number in the body colour, bold, and never cut
// short — on a card too narrow for both, only the repository gives way to the ellipsis.
// Screenshots land in test-results/screens/.

import { test, expect, type Locator, type Page } from '@playwright/test';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeGitHub } from '../fake-github/server';
import { launchApp, closeEngine, type AppEnv } from './bridge';
import { unfoldSettings } from './unfold';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const screens = join(root, 'test-results', 'screens');
mkdirSync(screens, { recursive: true });
const shot = (page: Page, name: string) => page.screenshot({ path: join(screens, `812-${name}.png`) });

const REPO = 'GigleAI/cavil-loop';
const K = (n: number) => `gigleai/cavil-loop#${n}`;
const A = 139;

let env: AppEnv;
test.beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cavil-e2e-ref-'));
  env = { fake: await startFakeGitHub(), userData: join(dir, 'userData'), cred: join(dir, 'cred'), opened: join(dir, 'opened.txt'), requests: join(dir, 'requests.txt') };
});
test.afterEach(async () => {
  await env.fake.close();
});
test.afterAll(closeEngine);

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
  await page.getByTestId('back').click();
}

/** what the browser drew for a ref: the number's look, and whether each piece shows in full */
const look = (ref: Locator) =>
  ref.evaluate((el) => {
    const num = el.querySelector('.ref-num') as HTMLElement | null;
    const repo = el.querySelector('.ref-repo') as HTMLElement | null;
    const fg = getComputedStyle(document.documentElement).getPropertyValue('--fg').trim();
    const probe = document.createElement('span');
    probe.style.color = fg;
    document.body.appendChild(probe);
    const fgColor = getComputedStyle(probe).color;
    probe.remove();
    const outer = el.getBoundingClientRect();
    const n = num?.getBoundingClientRect();
    return {
      text: (el.textContent ?? '').replace(/\s+/g, ' ').trim(),
      num: num?.textContent ?? null,
      numColor: num ? getComputedStyle(num).color : null,
      numWeight: num ? Number(getComputedStyle(num).fontWeight) : 0,
      fgColor,
      repoColor: repo ? getComputedStyle(repo).color : null,
      // the number in full and inside the ref's own box
      numWhole: !!num && num.scrollWidth <= num.clientWidth + 1 && !!n && n.right <= outer.right + 1 && n.left >= outer.left - 1,
      repoCut: !!repo && repo.scrollWidth > repo.clientWidth + 1,
    };
  });

test('GitHub#812: the number stands out (body colour, bold) on a card, a table row, the detail head and a tab; a narrow card cuts the repository, never the number', async () => {
  const { page } = await launchApp(env);
  await signIn(page);
  await page.locator('[data-testid="layout"] button[data-value="board"]').click();
  const card = page.locator(`[data-testid="card"][data-key="${K(A)}"]`).first();
  await expect(card).toBeVisible({ timeout: 20_000 });

  // ---- the board card, at its own width ----
  const cardRef = card.locator('.card-repo');
  let l = await look(cardRef);
  expect(l.text).toBe(`${REPO} #${A}`);
  expect(l.num).toBe(`#${A}`);
  expect(l.numColor).toBe(l.fgColor);
  expect(l.numColor).not.toBe(l.repoColor);
  expect(l.numWeight).toBeGreaterThanOrEqual(600);
  expect(l.numWhole).toBe(true);

  // ---- a card too narrow for the whole "owner/repo #N": the repository is cut, the number is whole ----
  await card.evaluate((el) => {
    (el as HTMLElement).style.width = '190px';
    (el as HTMLElement).style.maxWidth = '190px';
  });
  l = await look(cardRef);
  expect(l.repoCut).toBe(true);
  expect(l.numWhole).toBe(true);
  await card.screenshot({ path: join(screens, '812-narrow-card.png') });
  await card.evaluate((el) => {
    (el as HTMLElement).style.width = '';
    (el as HTMLElement).style.maxWidth = '';
  });

  // ---- the detail head ----
  await card.getByTestId('card-title').click();
  const detail = page.getByTestId('detail');
  await expect(detail).toHaveAttribute('data-key', K(A));
  // GitHub#899: here the repository is its icon; the whole name is in the hover text and for a screen reader
  const headRef = detail.locator('.detail-head .item-ref');
  l = await look(headRef);
  expect(l.text).toBe(`CL #${A}`);
  await expect(headRef).toHaveAttribute('title', `${REPO} #${A}`);
  await expect(headRef.getByRole('img', { name: REPO })).toBeVisible();
  expect(l.numColor).toBe(l.fgColor);
  expect(l.numWeight).toBeGreaterThanOrEqual(600);
  expect(l.numWhole).toBe(true);
  await shot(page, 'detail-head');
  await page.keyboard.press('Escape');

  // ---- a table row under its own repository's heading: "#N" alone, styled the same ----
  await page.keyboard.press('Control+Shift+2');
  const row = page.locator(`[data-testid="row"][data-key="${K(A)}"]`).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  l = await look(row.getByTestId('row-ref'));
  expect(l.text).toBe(`#${A}`);
  expect(l.num).toBe(`#${A}`);
  expect(l.numColor).toBe(l.fgColor);
  expect(l.numWeight).toBeGreaterThanOrEqual(600);
  await shot(page, 'table');

  // ---- a tab: "#N", styled the same ----
  await row.getByTestId('title-cell').click({ modifiers: ['Control'] });
  const tab = page.locator(`[data-testid="tab"][data-key="${K(A)}"]`);
  await expect(tab).toBeVisible();
  l = await look(tab.locator('.tab-ref'));
  expect(l.text).toBe(`#${A}`);
  expect(l.numColor).toBe(l.fgColor);
  expect(l.numWeight).toBeGreaterThanOrEqual(600);
  await shot(page, 'tab');
});
