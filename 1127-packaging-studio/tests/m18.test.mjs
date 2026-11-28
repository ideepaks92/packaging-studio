// v1.9.0: the Open-SmartWatch example (v1.7.0) is gone. The start screen, the Project menu and the
// home page offer the phone example only, and the start cards still sit three to a row with the
// last row centred.
// Usage: npm run build:next && node tests/m18.test.mjs
import {open, assert} from './helpers.mjs';

const t = await open('M18');
const {page, settle} = t;
const check = t.check;
await t.idle();

await check('the start screen: five cards, the phone example and no smartwatch', async () => {
  await t.store(s => s.newProject('empty'));
  await settle(300);
  const cards = await page.locator('.start-card').allInnerTexts();
  assert(cards.length === 5, 'five cards: ' + cards.join(' / '));
  assert(cards.some(c => /Phone example/.test(c)), 'the phone example');
  assert(!cards.some(c => /watch/i.test(c)), 'no smartwatch: ' + cards.join(' / '));
  assert(await page.locator('[data-testid=start-watch]').count() === 0, 'no watch card');
  // Three to a row: the last two centred under the first three.
  const boxes = await page.locator('.start-card').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width}; }));
  const rows = [...new Set(boxes.map(b => Math.round(b.y)))];
  assert(rows.length === 2, 'two rows: ' + rows.join());
  const top = boxes.filter(b => Math.round(b.y) === rows[0]), low = boxes.filter(b => Math.round(b.y) === rows[1]);
  assert(top.length === 3 && low.length === 2, `3 + 2: ${top.length} + ${low.length}`);
  const mid = bs => (Math.min(...bs.map(b => b.x)) + Math.max(...bs.map(b => b.x + b.w))) / 2;
  assert(Math.abs(mid(top) - mid(low)) < 2, 'last row centred: ' + mid(top) + ' vs ' + mid(low));
  await t.shot('m18_01_start.png');
  await page.locator('[data-testid=start-phone]').click();
  await settle(400);
  assert((await t.store(s => s.project.value.name)) === 'Phone example', 'the phone card opens it');
});

await check('the Project menu has the phone example and no smartwatch', async () => {
  await page.locator('[data-testid=project-menu]').click();
  await settle(150);
  assert(await page.locator('[data-testid=menu-phone]').count() === 1, 'phone item');
  assert(await page.locator('[data-testid=menu-watch]').count() === 0, 'no watch item');
  assert(!(await page.locator('[role=menu]').innerText()).match(/watch/i), 'no watch text');
  await page.keyboard.press('Escape');
});

await check('the home page: no smartwatch card or button; the phone example from the foot', async () => {
  await t.store(s => s.newProject('sample'));
  await settle(300);
  await page.locator('[data-testid=brand]').click();
  const home = page.locator('[data-testid=home]');
  await home.waitFor();
  assert(await page.locator('[data-testid=home-watch], [data-testid=home-watch-foot]').count() === 0, 'no watch card or button');
  assert(!/smartwatch/i.test(await home.innerText()), 'no smartwatch text');
  await page.locator('.home-foot button', {hasText: 'Try the phone example'}).click();
  await settle(400);
  assert(!(await home.isVisible()), 'home closed');
  assert((await t.store(s => s.project.value.name)) === 'Phone example', 'phone example open');
});

await t.finish('M18');
