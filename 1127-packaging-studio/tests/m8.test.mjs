// Hardening: start screen with recent projects, keyboard menus, licences, dark theme, accessible
// names, narrow-screen drawers, and speed with many parts.
// Usage: npm run build && node tests/m8.test.mjs   (writes RESULTS_M8.json and screenshots to tests/output/)
import {open, assert, dragHandle} from './helpers.mjs';

const t = await open('M8');
const {page, check, settle} = t;
await t.keepBox();
await t.idle();

await check('a new project shows the start screen with recent projects; one click reopens one', async () => {
  await t.download(() => page.keyboard.press('Control+KeyS'));
  await page.locator('[data-testid=project-menu]').click();
  await page.getByRole('menuitem', {name: 'New empty project'}).click();
  const start = page.locator('[data-testid=start-screen]');
  await start.waitFor();
  assert(await page.locator('[data-testid=start-import]').isVisible(), 'import card');
  const recent = page.locator('[data-testid=recent] .recent-row');
  assert(await recent.count() >= 1 && (await recent.first().innerText()).includes('Sample device'), 'recent list');
  await t.shot('m8_01_start_screen.png');
  await recent.first().click();
  await page.waitForFunction(() => window.__dps.store.parts.value.length === 10, null, {timeout: 10000});
  assert(await start.count() === 0, 'start screen gone');
});

await check('menus work from the keyboard: Enter opens, arrows move, Esc closes and returns focus', async () => {
  const btn = page.locator('[data-testid=project-menu]');
  await btn.focus();
  await page.keyboard.press('Enter');
  await settle(100);
  const focused = () => page.evaluate(() => ({cls: document.activeElement?.className ?? '', text: document.activeElement?.textContent?.trim() ?? ''}));
  let f = await focused();
  assert(f.cls.includes('menu-item') && f.text.startsWith('New empty project'), 'first item focused: ' + JSON.stringify(f));
  await page.keyboard.press('ArrowDown');
  f = await focused();
  assert(f.text.startsWith('Load sample project'), 'ArrowDown moves: ' + f.text);
  await page.keyboard.press('End');
  f = await focused();
  assert(f.text.startsWith('About'), 'End goes to the last item: ' + f.text);
  await page.keyboard.press('Escape');
  await settle(100);
  assert(await page.getByRole('menu').count() === 0, 'menu closed');
  assert(await btn.evaluate(el => el === document.activeElement), 'focus back on the menu button');
});

await check('About lists the open-source parts and the OpenCascade licence', async () => {
  await page.keyboard.press('Escape');
  await page.locator('[data-testid=project-menu]').click();
  await page.getByRole('menuitem', {name: /About/}).click();
  const d = page.getByRole('dialog');
  await d.waitFor();
  const text = await d.innerText();
  for (const s of ['OpenCascade', 'three.js', 'Preact', 'step.parts']) assert(text.includes(s), 'mentions ' + s);
  const lic = await page.evaluate(() => document.getElementById('licence-occt')?.textContent ?? '');
  assert(/LESSER GENERAL PUBLIC LICENSE/i.test(lic), 'LGPL text embedded');
  await page.keyboard.press('Escape');
  await page.getByRole('button', {name: 'Close'}).click().catch(() => {});
});

await check('dark theme from the Project menu, remembered after a reload', async () => {
  await page.locator('[data-testid=project-menu]').click();
  await page.locator('[data-testid=menu-theme]').click();
  await settle(300);
  assert(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'dark');
  const bg = await page.evaluate(() => getComputedStyle(document.querySelector('.topbar') ?? document.body).backgroundColor);
  const [r, g, b] = bg.match(/\d+/g).map(Number);
  assert(r + g + b < 200, 'dark top bar: ' + bg);
  await t.row('Battery').click();
  await t.shot('m8_02_dark.png');
  await settle(600);
  await page.reload();
  await page.waitForFunction(() => window.__dps?.viewport);
  assert(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'still dark after reload');
  await page.locator('[data-testid=project-menu]').click();
  await page.locator('[data-testid=menu-theme]').click();
  assert(await page.evaluate(() => document.documentElement.dataset.theme) !== 'dark', 'light again');
});

await check('every visible button and field has an accessible name', async () => {
  await t.row('Housing').click();
  const missing = await page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('button, input, select, [role=radio], [role=menuitem]')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || el.type === 'hidden') continue;
      const name = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim()
        || (el.id && document.querySelector(`label[for="${el.id}"]`)?.textContent?.trim())
        || el.closest('label')?.textContent?.trim() || el.getAttribute('placeholder') || '';
      if (!name) out.push(el.outerHTML.slice(0, 120));
    }
    return out;
  });
  assert(missing.length === 0, missing.length + ' unnamed:\n' + missing.join('\n'));
});

await check('narrow screens: side panels become drawers', async () => {
  await page.setViewportSize({width: 820, height: 860});
  try { await narrow(); } finally {
    await page.evaluate(() => document.querySelector('.app')?.classList.remove('drawer-parts', 'drawer-inspector'));
    await page.setViewportSize({width: 1440, height: 900});
    await settle(300);
  }
});
async function narrow() {
  const visible = sel => page.locator(sel).first().evaluate(el => { const r = el.getBoundingClientRect(); return r.right > 4 && r.left < innerWidth - 4 && getComputedStyle(el).visibility !== 'hidden'; });
  /** The drawers slide (a 0.2 s transition, slower on a software renderer): wait for the end state. */
  const until = async (sel, want) => { for (let i = 0; i < 30 && (await visible(sel)) !== want; i++) await settle(100); return want; };
  assert(!(await until('.workspace > .parts', false) && await visible('.workspace > .parts')), 'parts panel tucked away');
  await page.getByRole('button', {name: 'Parts panel'}).click();
  await until('.workspace > .parts', true);
  assert(await visible('.workspace > .parts'), 'parts drawer open');
  await t.shot('m8_03_narrow_parts_drawer.png');
  const box = await page.locator('.viewport-canvas').boundingBox();
  await page.mouse.click(box.x + box.width - 80, box.y + box.height / 2);
  await until('.workspace > .parts', false);
  assert(await page.locator('.app.drawer-parts').count() === 0 && !(await visible('.workspace > .parts')), 'clicking the view closes the drawer');
  await page.getByRole('button', {name: 'Inspector panel'}).click();
  await settle(300);
  assert(await page.locator('[data-testid=inspector]').isVisible(), 'inspector drawer');
  await page.getByRole('button', {name: 'Inspector panel'}).click();
}

await check('speed: 60 parts, a drag with push and fit stays interactive', async () => {
  await page.evaluate(() => {
    const s = window.__dps.store;
    for (let i = 0; i < 50; i++) s.addShape(['cuboid', 'cylinder', 'sphere', 'cube', 'lshape'][i % 5]);
    s.renaming.value = null;
  });
  await t.idle();
  const n = await page.evaluate(() => window.__dps.store.parts.value.length);
  assert(n === 60, n + ' parts');
  const ms = await page.evaluate(() => window.__dps.checks.value.ms);
  await t.row('Battery').click();
  await settle(200);
  const t0 = Date.now();
  await dragHandle(t, 'tx', 160);
  const dragMs = Date.now() - t0;
  console.log(`    60 parts: live check ${ms.toFixed(1)} ms; a 12-step drag with push, fit and checks took ${dragMs} ms`);
  assert(dragMs < 8000, 'drag took ' + dragMs + ' ms');
  assert((await page.evaluate(() => window.__dps.store.conflicts.value.length)) === 0, 'no clearance conflicts after the drag');
});

await t.finish('M8');
