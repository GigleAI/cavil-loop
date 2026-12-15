// A table row dragged by hand, shared by the UI tests that drag rows (GitHub#294 in app.spec, GitHub#882 in inbox.spec).

import type { Locator } from '@playwright/test';

/**
 * A row dragged onto a target by hand (GitHub#294): press, a first move (the drag starts), then the
 * target brought into view and moved onto. Playwright's dragTo scrolls to the target before the drag
 * has started, and a long table then never starts one.
 */
export async function dragRow(src: Locator, target: Locator) {
  const page = src.page();
  // in the middle of the view: a pointer near the edge makes the browser scroll the table while dragging
  await src.evaluate((el: Element) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  const a = (await src.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 8, a.y + a.height / 2 + 8, { steps: 4 });
  // a group head: its group's body, not the (sticky) head itself: scrolling to a sticky row can leave it under the next group's head
  await target.evaluate((el: Element) => ((el.closest('.group-head') && el.closest('tbody')) || el).scrollIntoView({ block: 'center', inline: 'nearest' }));
  const b = (await target.boundingBox())!;
  const x = b.x + Math.min(20, b.width / 2);
  const y = b.y + b.height / 2;
  await page.mouse.move(x, y, { steps: 6 });
  // WebKit only drops where the last "drag over" was accepted, and the last step above can end on an
  // element the pointer has only just entered: stay on it for two more moves before letting go — a hand
  // always does (GitHub#378: on WebKit the release right after entering dropped nothing)
  await page.mouse.move(x + 1, y);
  await page.mouse.move(x, y);
  await page.mouse.up();
}
