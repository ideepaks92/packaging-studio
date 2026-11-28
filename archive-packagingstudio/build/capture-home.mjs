// Takes the home page's studio pictures from the built preview app, with the 10-part phone example
// open (never a user's project): the config bar and pair clearance, the Add shape menu with a
// shape's sizes, the Import menu, the Export dialog, the study report and the four body types.
// Usage: node build/capture-home.mjs <out dir>   (then python3 build/home-assets.py <out dir>)
// Needs the preview build (npm run build:next) and Playwright's Chromium.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {chromium} from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTML = path.join(ROOT, 'dist/next/Design_Packaging_Studio_next.html');
const OUT = path.resolve(process.argv[2] ?? '');
if (!process.argv[2]) throw new Error('usage: node build/capture-home.mjs <out dir>');
fs.mkdirSync(OUT, {recursive: true});

const browser = await chromium.launch({args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
const context = await browser.newContext({viewport: {width: 1440, height: 900}, deviceScaleFactor: 2, acceptDownloads: true, colorScheme: 'light'});
const page = await context.newPage();
page.on('pageerror', e => console.log('pageerror', e.message));
await page.goto(pathToFileURL(HTML).href);
await page.waitForFunction(() => window.__dps?.viewport);
// The sandbox has no SF Pro: a font with the same weights reads closer to the Mac app than DejaVu.
const FONT = process.env.CAPTURE_FONT ?? 'TeX Gyre Heros';
await page.addStyleTag({content: `:root { --font: "${FONT}", sans-serif; --font-display: "${FONT}", sans-serif; }`});
const idle = () => page.waitForFunction(() => !window.__dps.deriving.value.length, null, {timeout: 30000}).then(() => page.waitForTimeout(400));
const shot = (name, loc, opts = {}) => (loc ?? page).screenshot({path: path.join(OUT, name), animations: 'disabled', ...opts});
const only = process.argv.slice(3);
const want = k => !only.length || only.includes(k);

/** A fresh copy of the phone example, nothing selected, no notice showing. */
async function fresh() {
  await page.evaluate(() => {
    const s = window.__dps.store;
    s.prefs.value = {...s.prefs.value, theme: 'light'};
    s.openPhoneExample();
  });
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelectorAll('.toast').forEach(t => t.remove()));
  await idle();
}
await fresh();
const ids = () => page.evaluate(() => Object.fromEntries(window.__dps.store.displayParts.value.map(p => [p.name, p.id])));

/** Isometric from the back right (orthographic), so the parts show through the body. */
async function backIso() {
  await page.locator('[data-testid=proj-orthographic]').click();
  await page.waitForTimeout(800);
  await page.evaluate(() => {
    const vp = window.__dps.viewport;
    vp.animateTo({dir: vp.controls.target.clone().set(1, 1, 1)}, 1);
    vp.fit(vp.bounds(), 1);
    // Zoomed out a little, and moved right, clear of the size card at the top left.
    const t = vp.controls.target.clone();
    vp.animateTo({zoom: vp.cameraInfo().zoom * 0.94, target: t.set(t.x + 14, t.y - 14, t.z + 4)}, 1);
  });
  await page.waitForTimeout(700);
}

if (want('configs')) {
  // Two parts picked: their clearance (Default, Custom or Can touch), with the config bar below.
  const n = await ids();
  await page.evaluate(sel => { window.__dps.store.selection.value = sel; }, [n['Battery'], n['Charging coil']]);
  await page.waitForTimeout(400);
  const pair = page.locator('[data-testid=pair-clearance]');
  await pair.scrollIntoViewIfNeeded();
  await shot('pair.png', pair);
  const bar = await page.locator('footer.variantbar').boundingBox();
  const cmp = await page.locator('footer.variantbar button', {hasText: 'Compare'}).boundingBox();
  await shot('configs.png', null, {clip: {x: bar.x, y: bar.y, width: cmp.x + cmp.width + 14 - bar.x, height: bar.height}});
  await shot('app-pair.png');
  await page.evaluate(() => { window.__dps.store.selection.value = []; });
}

/** An open menu and its button alone, on a clear background (everything else hidden, and no
 *  shadow: the home page draws its own, which a crop would cut off). */
async function menuShot(name, button) {
  await page.locator(`[data-testid=${button}]`).click();
  const menu = page.locator('.menu-pop[role=menu]');
  await menu.waitFor();
  const tag = await page.addStyleTag({content: `html, body, #app, .app { background: transparent !important; }
    body * { visibility: hidden !important; } .menu-pop, .menu-pop *, [data-testid=${button}], [data-testid=${button}] * { visibility: visible !important; }
    .menu-pop { background: #fff !important; -webkit-backdrop-filter: none !important; backdrop-filter: none !important; box-shadow: none !important; }`});
  await page.waitForTimeout(300);
  const mb = await menu.boundingBox();
  const bb = await page.locator(`[data-testid=${button}]`).boundingBox();
  const pad = 24, x0 = Math.min(mb.x, bb.x) - pad, y0 = bb.y - pad;
  await shot(name, null, {omitBackground: true, clip: {x: x0, y: y0, width: Math.max(mb.x + mb.width, bb.x + bb.width) + pad - x0, height: mb.y + mb.height + pad - y0}});
  await tag.evaluate(t => t.remove());
  return menu;
}

if (want('shapes')) {
  await fresh();
  const menu = await menuShot('addshape.png', 'add-shape');
  await menu.getByRole('menuitem', {name: 'Cylinder'}).click();
  await idle();
  // A stand-in for a part with no CAD yet (a 12 × 6 mm coin cell), with 2 mm kept free round it.
  const id = await page.evaluate(() => window.__dps.store.selection.value[0]);
  await page.evaluate(id => window.__dps.store.updatePart(id, 'size', p => { p.name = 'Coin cell'; p.shape.params.d = 12; p.shape.params.h = 6; }), id);
  await page.locator('[data-testid=keepout-add]').click();
  await page.waitForTimeout(200);
  const off = page.locator('[data-testid=keepout-all] input, input[data-testid=keepout-all]').first();
  await off.fill('2');
  await off.press('Enter');
  await idle();
  await shot('app-shape.png');
  const secs = page.locator('section.section');
  const titles = await secs.locator('.section-head h3').allInnerTexts();
  for (const [i, t] of titles.entries()) {
    if (/^(Dimensions|Keep-out)$/.test(t.trim())) await shot('sec-' + t.trim().toLowerCase() + '.png', secs.nth(i));
  }
  for (let i = 0; i < 6 && (await page.evaluate(() => window.__dps.store.displayParts.value.some(p => p.name === 'Coin cell'))); i++) await page.evaluate(() => window.__dps.store.undo());
  await page.evaluate(() => { window.__dps.store.selection.value = []; });
  await idle();
}

if (want('import')) {
  await fresh();
  await menuShot('import.png', 'import-menu');
  await page.keyboard.press('Escape');
}

if (want('bodies')) {
  // The four body types, one after the other: isometric from the back right (orthographic), so
  // the parts show through the body, with the type bar and the body's size above.
  await page.setViewportSize({width: 1250, height: 820});
  await fresh();
  await page.evaluate(() => { const s = window.__dps.store; s.prefs.value = {...s.prefs.value, bodyOpacity: 0.34}; });
  await backIso();
  const tag = await page.addStyleTag({content: '.bottom-stack { visibility: hidden !important; }'});
  const vp = page.locator('section.viewport');
  const box = await vp.boundingBox();
  for (const k of ['box', 'wrap', 'organic', 'pebble']) {
    await page.locator('[data-testid=body-type-' + k + ']').click();
    await idle();
    await page.mouse.move(box.x + 4, box.y + box.height - 4);
    await page.waitForTimeout(500);
    await shot('body-' + k + '.png', null, {clip: box});
  }
  await tag.evaluate(t => t.remove());
  await page.setViewportSize({width: 1440, height: 900});
}

if (want('export')) {
  await fresh();
  await page.locator('[data-testid=export-open]').click();
  const dlg = page.locator('[role=dialog]').first();
  await dlg.waitFor();
  for (const k of ['step', '3mf', 'stl', 'glb', 'csv', 'json', 'pdf', 'png', 'pngs']) {
    const box = page.locator('[data-testid=fmt-' + k + ']');
    if (await box.count() && (await box.isChecked()) !== (k === 'step' || k === 'pdf')) await box.click();
  }
  const tag = await page.addStyleTag({content: `html, body, #app, .app { background: transparent !important; }
    body * { visibility: hidden !important; } [role=dialog], [role=dialog] * { visibility: visible !important; } [role=dialog] { box-shadow: none !important; }`});
  await page.waitForTimeout(300);
  await shot('export.png', dlg, {omitBackground: true});
  await tag.evaluate(t => t.remove());
  await page.keyboard.press('Escape');
}

if (want('report')) {
  await fresh();
  await backIso();
  await page.locator('[data-testid=project-menu]').click();
  const [d] = await Promise.all([page.waitForEvent('download', {timeout: 90000}), page.locator('[data-testid=menu-report]').click()]);
  await d.saveAs(path.join(OUT, 'report.pdf'));
}

await browser.close();
console.log(fs.readdirSync(OUT).join(' '));
