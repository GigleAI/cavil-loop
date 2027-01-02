// GitHub#764: a heading inside a comment's fold title (the round log's 「当前完整方案」 title is written as
// <summary><h3>…</h3></summary>) stays on the fold triangle's line in the detail frame, as it does on
// GitHub, and is larger than an ordinary fold title. Measured on the real frame document
// (timelineDocument) holding GitHub's HTML for such a record, laid out by the real engine.
import { test, expect, chromium, webkit, type Browser } from '@playwright/test';
import { escapeHtml, timelineDocument, TIMELINE_SANDBOX } from '../../src/renderer/detailHtml';
import type { ItemDetail } from '../../src/shared/actions';

/** what GitHub's bodyHTML looks like for a round log: the full-version fold, then one round's fold */
const RECORD =
  '<p dir="auto"><strong>agent 往返记录</strong>：说明</p>\n' +
  '<details><summary><h3 dir="auto">当前完整方案</h3></summary>\n<h2 dir="auto">方案</h2>\n<p dir="auto">全文</p>\n</details>\n' +
  '<details><summary>⏱️ 1m 5s · worker · ✅ 第 1 版</summary>\n<p dir="auto">这一节</p>\n</details>';

const detail: ItemDetail = {
  key: 'o/r#1', repo: 'o/r', number: 1, kind: 'issue', title: 't', url: 'https://github.com/o/r/issues/1',
  state: 'open', pr: null, fetchedAt: 0, labels: [],
  timeline: [{ kind: 'comment', id: 'C_RL', url: '', author: 'loop', at: '2026-11-29T00:00:00Z', bodyHtml: RECORD }],
};

let browser: Browser;
test.beforeAll(async () => {
  browser = await (process.env.CAVIL_E2E_ENGINE === 'chromium' ? chromium : webkit).launch();
});
test.afterAll(async () => {
  await browser.close();
});

for (const dark of [false, true]) {
  test(`a heading in a fold title stays on the triangle's line (${dark ? 'dark' : 'light'})`, async () => {
    const p = await browser.newPage({ viewport: { width: 600, height: 500 } });
    await p.setContent(timelineDocument(detail, dark, 'all'));
    const m = await p.evaluate(() => {
      const [top, round] = [...document.querySelectorAll('.md details > summary')] as HTMLElement[];
      const h = top.querySelector('h3')!;
      const box = (e: Element) => e.getBoundingClientRect();
      return {
        titles: [top.textContent, round.textContent],
        topHeight: box(top).height,
        headingHeight: box(h).height,
        headingIndent: box(h).left - box(top).left,
        headingSize: parseFloat(getComputedStyle(h).fontSize),
        roundSize: parseFloat(getComputedStyle(round).fontSize),
      };
    });
    expect(m.titles).toEqual(['当前完整方案', '⏱️ 1m 5s · worker · ✅ 第 1 版']);
    // one line: the fold title is no taller than its heading (a heading on its own line would add the triangle's line)
    expect(m.topHeight).toBeLessThanOrEqual(m.headingHeight + 2);
    // after the triangle, not under it
    expect(m.headingIndent).toBeGreaterThan(6);
    // and larger than an ordinary fold title
    expect(m.headingSize).toBeGreaterThan(m.roundSize * 1.1);
    await p.close();
  });
}

// GitHub#949: what a drawing puts back of the one before it, and whose word it takes on the boxes
test('GitHub#949: a new drawing puts back folds and place — not onto an entry whose folds changed, nor by an entry that is gone; only the window, for this drawing, changes the boxes', async () => {
  const text = Array.from({ length: 30 }, (_, i) => `<p>${i}</p>`).join('');
  const fold = `<details><summary>f</summary>${text}</details>`;
  const boxed = '<ul><li class="task-list-item"><input type="checkbox" id="" disabled="" class="task-list-item-checkbox" aria-label="Incomplete task"> A</li></ul>';
  const e = (id: string, bodyHtml: string) => ({ kind: 'comment' as const, id, url: '', author: 'a', at: '2026-11-29T00:00:00Z', bodyHtml, tasks: { clickable: true as const, source: '' } });
  const d: ItemDetail = { ...detail, timeline: [e('NEW', text), e('SAME', fold + fold + boxed), e('FEWER', fold)] };
  const p = await browser.newPage({ viewport: { width: 700, height: 500 } });
  const draw = async (at: { entry: string; top: number }) => {
    const view = { known: ['SAME', 'FEWER', 'GONE'], open: ['SAME', 'FEWER'], scroll: 77, folds: { SAME: '01', FEWER: '11', GONE: '1' }, at };
    await p.setContent(`<iframe sandbox="${TIMELINE_SANDBOX}" style="width:640px;height:400px" srcdoc="${escapeHtml(timelineDocument(d, false, 'latest', { render: 'r1', canTick: true, view }))}"></iframe>`);
    const f = p.frames()[1];
    await expect.poll(() => f.evaluate(() => document.querySelectorAll('details.entry').length).catch(() => 0)).toBe(3);
    await f.waitForLoadState();
    return f;
  };
  // the comment that came in above is unfolded; SAME is where it was all the same
  let f = await draw({ entry: 'SAME', top: -40 });
  const folds = (id: string) => f.evaluate((x) => [...document.querySelectorAll(`[data-entry="${x}"] .md details`)].map((n) => (n as HTMLDetailsElement).open), id);
  expect(await folds('SAME')).toEqual([false, true]);
  expect(await folds('FEWER')).toEqual([false]);
  // to the nearest pixel, whatever fraction the fonts of this machine leave (WebKit drops a scroll's fraction)
  for (const top of [-40, -40.25, -40.5, -40.75]) {
    f = await draw({ entry: 'SAME', top });
    const off = await f.evaluate((x) => document.querySelector('[data-entry="SAME"]')!.getBoundingClientRect().top - x, top);
    expect(Math.abs(off), `SAME put back at ${top}, off by ${off}`).toBeLessThanOrEqual(0.5);
  }

  const said = (render: string) => ({ cavil: 'boxes', render, canTick: false, entries: [{ id: 'SAME', boxes: [{ checked: true, pending: true, disabled: true, label: 'Completed task' }] }] });
  const box = () => f.evaluate(() => { const x = document.querySelector('input')!; return [x.checked, x.disabled, x.hasAttribute('data-pending'), x.getAttribute('aria-label')]; });
  const plain = [false, false, false, 'Incomplete task'];
  expect(await box()).toEqual(plain);
  await p.evaluate((m) => document.querySelector('iframe')!.contentWindow!.postMessage(m, '*'), said('r0')); // an older drawing's
  await f.evaluate((m) => window.postMessage(m, '*'), said('r1')); // not from the window
  await p.waitForTimeout(200);
  expect(await box()).toEqual(plain);
  await p.evaluate((m) => document.querySelector('iframe')!.contentWindow!.postMessage(m, '*'), said('r1'));
  await expect.poll(box).toEqual([true, true, true, 'Completed task']);

  // the entry that was being read is gone: the scroll as it was
  f = await draw({ entry: 'GONE', top: -40 });
  expect(await f.evaluate(() => Math.round(scrollY))).toBe(77);
  await p.close();
});
