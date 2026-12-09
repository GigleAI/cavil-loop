// GigleAI/cavil-loop#856: a tap on a card's 「＋」 (add a label) that did not bring up the label list. The nightly
// WebKit run saw it once on the iPad test and it never came back here, so the test keeps its own verdict — the
// list shows within the time — and, when that fails, says what the moment of the tap looked like: where the
// finger events landed, whether the repository's label / milestone reads (both are read before the list opens,
// src/data/actions.ts listRepoOptions) had been answered, whether the list ever appeared. That account never
// decides pass / fail: on a pass it goes into the test's attachments, on a failure it follows the original error,
// and anything it cannot read is said to be unknown — never turned into a verdict of its own.

import { expect, test, type Locator, type Page } from '@playwright/test';
import type { FakeGitHub, LoggedRequest } from '../fake-github/server';

/** the issue that follows this tap from here on (#856 was the night's report) */
export const PLUS_TRACKING = 'GigleAI/cavil-loop#862';

type Read = { kind: '标签' | '里程碑'; status: number };
/** what the page recorded: finger events (and where they landed), the list appearing / going away */
export type PageRecord = { events: { type: string; plus: boolean; on: string }[]; shown: number[]; gone: number[] };

const PAGE_KEY = '__cavilPlusRecord';

/** both reads that come before the list, in the fake's request log, oldest first */
function repoReads(log: LoggedRequest[], repo: string): (Read & { i: number })[] {
  const out: (Read & { i: number })[] = [];
  const base = `/api/repos/${repo}/`.toLowerCase();
  log.forEach((e, i) => {
    const path = e.path.toLowerCase();
    if (e.method !== 'GET' || !path.startsWith(base)) return;
    if (path.startsWith(`${base}labels?`)) out.push({ kind: '标签', status: e.status, i });
    else if (path.startsWith(`${base}milestones?`)) out.push({ kind: '里程碑', status: e.status, i });
  });
  return out;
}

const listed = (rs: Read[]) => rs.map((r) => `${r.kind}（${r.status === 0 ? '服务端还没回答' : `服务端已回答 ${r.status}`}）`).join('、') || '无';
const pending = (rs: Read[]) => [...new Set(rs.filter((r) => r.status === 0).map((r) => r.kind))];
const kindsSaid = (ks: string[]) => (ks.length === 2 ? '标签和里程碑两条都是' : `是${ks[0]}`);

export interface PlusTapOptions {
  /** how long the list may take (the original test: Playwright's default 5 s) */
  timeout?: number;
  /** the tap itself; by default 2 px inside the top left corner of the card's 「＋」 */
  tap?: () => Promise<void>;
  /** test-side only: what reading the page's record gives back (the "record missing" cases) */
  readPage?: (raw: PageRecord | null) => PageRecord | null;
  /** test-side only: what reading the fake's request log gives back */
  readLog?: (raw: LoggedRequest[]) => LoggedRequest[] | null;
}

/**
 * Tap the card's 「＋」 and expect its label list within `timeout`. The expectation alone decides; the field
 * record is added to its error on a failure and attached on a pass. Returns the account, for the cases that check it.
 */
export async function tapPlusExpectList(page: Page, card: Locator, fake: FakeGitHub, repo: string, opts: PlusTapOptions = {}): Promise<string> {
  const select = card.getByTestId('card-label-add-select');
  const plusEl = card.getByTestId('card-label-add');
  const cardKey = await card.getAttribute('data-key');
  // ---- before: the reads so far, where 「＋」 is and what is under the point the finger will press ----
  const before = repoReads(fake.log, repo).map(({ kind, status }) => ({ kind, status }));
  const logMark = fake.log.length;
  const box = await plusEl.boundingBox();
  const pt = box ? { x: box.x + 2, y: box.y + 2 } : null;
  const where = (p: { x: number; y: number } | null) =>
    page.evaluate(
      ({ p, key }) => {
        const plus = document.querySelector(`[data-testid="card"][data-key="${CSS.escape(key ?? '')}"] [data-testid="card-label-add"]`);
        const r = plus?.getBoundingClientRect();
        const hit = p ? document.elementFromPoint(p.x, p.y) : null;
        const name = (e: Element | null) => (e ? (e.closest('[data-testid]')?.getAttribute('data-testid') ?? e.tagName.toLowerCase()) : '无');
        return { plus: r ? `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}×${Math.round(r.height)}` : '不在', under: hit && plus?.contains(hit) ? '「＋」' : name(hit) };
      },
      { p, key: cardKey },
    );
  const at0 = await where(pt).catch(() => null);
  // the page side: capture-phase finger events and the list coming / going, from now until the account is written
  await page
    .evaluate(
      ({ key, slot }) => {
        const rec = { events: [] as { type: string; plus: boolean; on: string }[], shown: [] as number[], gone: [] as number[] };
        const card = () => document.querySelector(`[data-testid="card"][data-key="${CSS.escape(key ?? '')}"]`);
        const isShown = () => Boolean(card()?.querySelector('[data-testid="card-label-add-select"]'));
        for (const type of ['pointerdown', 'pointerup', 'click'])
          window.addEventListener(
            type,
            (e) => {
              const t = e.target instanceof Element ? e.target : null;
              const plus = Boolean(t?.closest('[data-testid="card-label-add"]') && card()?.contains(t));
              rec.events.push({ type, plus, on: t ? (t.closest('[data-testid]')?.getAttribute('data-testid') ?? t.tagName.toLowerCase()) : '无' });
            },
            true,
          );
        let was = isShown();
        new MutationObserver(() => {
          const now = isShown();
          if (now !== was) (now ? rec.shown : rec.gone).push(Math.round(performance.now()));
          was = now;
        }).observe(document.body, { childList: true, subtree: true });
        (window as unknown as Record<string, unknown>)[slot] = rec;
      },
      { key: cardKey, slot: PAGE_KEY },
    )
    .catch(() => {});

  if (opts.tap) await opts.tap();
  else if (pt) await page.touchscreen.tap(pt.x, pt.y);
  else await plusEl.tap();

  /** `passed`: the expectation held, so the list was on screen whatever the record says */
  const account = async (passed: boolean): Promise<string> => {
    const at1 = await where(pt).catch(() => null);
    let raw: PageRecord | null = null;
    try {
      raw = await page.evaluate((slot) => {
        const r = (window as unknown as Record<string, PageRecord | undefined>)[slot];
        return r ? (JSON.parse(JSON.stringify(r)) as PageRecord) : null;
      }, PAGE_KEY);
    } catch {
      raw = null;
    }
    const rec = opts.readPage ? opts.readPage(raw) : raw;
    const rawLog = fake.log.slice();
    const log = opts.readLog ? opts.readLog(rawLog) : rawLog;
    const reads = log ? repoReads(log, repo) : null;
    const after = reads ? reads.filter((r) => r.i >= logMark) : null;
    const nowShown = passed || (await select.count().catch(() => 0)) > 0;

    // first: what the screen did
    let seen: string;
    if (nowShown) seen = '下拉框出现了';
    else if (!rec) seen = '下拉框的记录读不到';
    else if (rec.shown.length) seen = `下拉框出现过又消失（出现 ${rec.shown[0]} ms，消失 ${rec.gone[rec.gone.length - 1]} ms）`;
    else seen = '观察期间下拉框没出现';

    const lines = [`现场记录（${PLUS_TRACKING}）：${seen}`];
    lines.push(`- 手指事件：${rec ? rec.events.map((e) => `${e.type}→${e.plus ? '「＋」' : e.on}`).join('，') || '无' : '未知（读不到）'}`);
    lines.push(`- 「＋」位置：点之前 ${at0?.plus ?? '未知'}，之后 ${at1?.plus ?? '未知'}；落点下：点之前 ${at0?.under ?? '未知'}，之后 ${at1?.under ?? '未知'}`);
    lines.push(`- 同仓库读取：点之前 ${listed(before)}；点之后 ${after ? listed(after) : '未知（请求记录读不到）'}`);

    if (nowShown) {
      lines.push(`- 读取来源：${after === null ? '未知（请求记录读不到）' : after.length ? '新读取' : '复用了之前的读取，或等到了先前那次读取'}`);
      return lines.join('\n');
    }
    if (rec?.shown.length) return lines.join('\n');
    // not shown (or the list's own record unreadable): the first reason that holds
    const missing = [!rec && '手指事件', !log && '请求记录'].filter(Boolean) as string[];
    let why: string;
    if (missing.length) why = `1. 原因不明：${missing.join('、')}读不到`;
    else if (!rec!.events.some((e) => e.type === 'click' && e.plus)) why = `2. 没点中：click 落到了 ${rec!.events.filter((e) => e.type === 'click').map((e) => e.on).join('、') || '（没有 click）'}`;
    else if (after!.length && pending(after!).length) why = `3. 读取服务端还没回答：${kindsSaid(pending(after!))}`;
    else if (after!.length) why = '4. 服务端都已回答但下拉框没出现（只说到服务端，不能断定 App 已收到）';
    else {
      // the reads from before the tap, as they stand now
      const earlier = reads!.filter((r) => r.i < logMark);
      const last = { 标签: earlier.filter((r) => r.kind === '标签').pop(), 里程碑: earlier.filter((r) => r.kind === '里程碑').pop() };
      const lastPair = [last.标签, last.里程碑].filter(Boolean) as Read[];
      if (pending(lastPair).length) why = `5. 先前那次读取服务端还没回答：${kindsSaid(pending(lastPair))}`;
      else if (lastPair.length) why = '6. 可能用了之前读到的结果，但下拉框没出现';
      else why = '7. 点中了但没发出读取';
    }
    lines.push(`- 最可能的原因：${why}`);
    return lines.join('\n');
  };
  const safeAccount = async (passed: boolean) => {
    try {
      return await account(passed);
    } catch (e) {
      return `现场记录整理失败：${e instanceof Error ? e.message : String(e)}`;
    }
  };

  try {
    await expect(select).toBeVisible(opts.timeout === undefined ? undefined : { timeout: opts.timeout });
  } catch (e) {
    const text = await safeAccount(false);
    if (e instanceof Error) {
      const was = e.message;
      e.message = `${was}\n\n${text}`;
      if (e.stack?.includes(was)) e.stack = e.stack.replace(was, e.message);
    }
    throw e;
  }
  const text = await safeAccount(true);
  await test.info().attach('「＋」现场记录', { body: text, contentType: 'text/plain' });
  return text;
}
