// GigleAI/cavil-loop#904: what a board card says about an item on the waiting label — the five cases of the
// approved plan, in the real window (built with --test-bridge) on the fake GitHub; and "等前置…" does not call a
// notice a pause. Screenshots land in test-results/screens/.

import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeGitHub } from '../fake-github/server';
import { restIdOf } from '../fake-github/blocked';
import { launchApp, closeEngine, type AppEnv } from './bridge';
import { unfoldSettings } from './unfold';

const screens = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'test-results', 'screens');
mkdirSync(screens, { recursive: true });
const REPO = 'acme/demo';
const K = (n: number) => `${REPO}#${n}`;
const issue = (number: number, title: string, labels: string[]) => ({
  id: restIdOf(REPO, number), number, node_id: `I_demo_${number}`, title, state: 'open', html_url: `https://github.com/acme/demo/issues/${number}`, updated_at: '2026-11-10T00:00:00Z',
  labels: labels.map((name) => ({ name, color: name === 'pending/human' ? 'd93f0b' : 'c5def5' })), assignees: [], milestone: null, user: { login: 'user-1' },
});
const BOTH = ['pending/blocked', 'pending/human'];

let env: AppEnv;
test.beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cavil-e2e-wait-card-'));
  env = {
    fake: await startFakeGitHub({
      projects: new Map(),
      repos: new Map([[REPO, [
        issue(1, '接口定稿', []), issue(2, '新版上线', []), issue(3, '数据迁移', []), issue(4, '压测', []),
        issue(11, '结论写好了，等上线后再看几天数据', BOTH),
        issue(12, '人喊停的等待', BOTH),
        issue(13, '登记由本机确认不了的账号写', BOTH),
        issue(14, '只是在等', ['pending/blocked']),
        issue(15, '还在别的流程里', [...BOTH, 'pending/review']),
      ]]]),
    }),
    userData: join(dir, 'userData'), cred: join(dir, 'cred'), opened: join(dir, 'opened.txt'), requests: join(dir, 'requests.txt'),
  };
  const w = env.fake.state.w;
  w.repoLabels.set(REPO, ['pending/human', 'pending/agent', 'pending/blocked', 'pending/review', 'doing/agent', 'autopilot'].map((name) => ({ name, color: 'ededed' })));
  const at = (s: number) => new Date(Date.parse('2026-11-10T01:00:00Z') + s * 1000).toISOString();
  const wait = (n: number, mark: string, assoc = 'MEMBER') => {
    w.labelEvents.set(K(n), ['pending/blocked', 'pending/human'].map((name, i) => ({ id: i + 1, event: 'labeled', label: { name }, actor: { login: 'loop' }, created_at: at(i) })));
    w.comments.set(K(n), [{ id: `IC_${n}`, url: `https://github.com/acme/demo/issues/${n}#issuecomment-1`, createdAt: at(5), bodyHTML: '<p>告知</p>', author: { login: 'loop' }, body: `<!-- agent-blocked-by: ${mark} -->`, authorAssociation: assoc }]);
  };
  wait(11, `#1 not-before=2099-01-02T03:04:00Z notice=LE_${K(11)}_2`);
  wait(12, '#1 #2');
  wait(13, `#3 notice=LE_${K(13)}_2`, 'CONTRIBUTOR');
  wait(14, '#1 #2 #3 #4');
  wait(15, `#1 notice=LE_${K(15)}_2`);
});
test.afterEach(async () => env.fake.close());
test.afterAll(async () => closeEngine());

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
  await expect(page.locator(`[data-testid="card"][data-key="${K(11)}"]`)).toBeVisible({ timeout: 15_000 });
}

test('GitHub#904: the five cards of an item that waits, and a notice is not a pause', async () => {
  const app = await launchApp(env);
  const page = app.page;
  await ready(page);
  const card = (n: number) => page.locator(`[data-testid="card"][data-key="${K(n)}"]`);
  const notice = (n: number) => card(n).getByTestId('card-wait-notice');
  const local = await page.evaluate(() => {
    const d = new Date('2099-01-02T03:04:00Z');
    const p = (x: number) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  });
  await expect(notice(11)).toHaveText('有事要看，看完去掉「pending/human」；等到后会自动继续');
  await expect(card(11).getByTestId('card-wait-for')).toHaveText(`在等 #1，且不早于 ${local}`);
  await expect(notice(12)).toHaveText('已叫停，等到后也不会自动继续');
  await expect(card(12).getByTestId('card-wait-for')).toHaveText('在等 #1、#2');
  await expect(notice(13)).toHaveText('有「pending/human」，没能确认会不会自动继续');
  await expect(card(14).getByTestId('card-wait-for')).toHaveText('在等 #1、#2、#3 等 4 个');
  await expect(notice(14)).toHaveCount(0);
  await expect(card(15).getByTestId('card-wait-for')).toHaveText('在等 #1');
  await expect(notice(15)).toHaveCount(0);
  await expect(card(1).getByTestId('card-wait')).toHaveCount(0);
  // nothing sticks out of a card
  expect(await page.locator('[data-testid="card-wait"]').evaluateAll((l) => l.filter((e) => e.scrollWidth > e.clientWidth).length)).toBe(0);
  await page.setViewportSize({ width: 1280, height: 1300 });
  await card(11).scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(screens, 'wait-card.png') });

  // "等前置…": the notice shows no "paused" line, the stop does
  for (const [n, count] of [[12, 1], [11, 0]] as const) {
    await card(n).getByTestId('card-title').click();
    await expect(page.getByTestId('detail')).toBeVisible();
    await expect(page.getByTestId('detail').getByTestId('blocked-open')).toBeEnabled({ timeout: 15_000 });
    await page.getByTestId('detail').getByTestId('blocked-open').click();
    await expect(page.getByTestId('blocked-current-ref').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('blocked-paused')).toHaveCount(count);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('blocked-dialog')).toHaveCount(0);
    await page.keyboard.press('Escape');
  }
});
