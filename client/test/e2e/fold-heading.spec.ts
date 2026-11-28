// GitHub#764: a heading inside a comment's fold title (the round log's 「当前完整方案」 title is written as
// <summary><h3>…</h3></summary>) stays on the fold triangle's line in the detail frame, as it does on
// GitHub, and is larger than an ordinary fold title. Measured on the real frame document
// (timelineDocument) holding GitHub's HTML for such a record, laid out by the real engine.
import { test, expect, chromium, webkit, type Browser } from '@playwright/test';
import { timelineDocument } from '../../src/renderer/detailHtml';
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
