// M0 browser checks: real mouse and keyboard input against the built single-file app.
// Usage: npm run build && npm test   (writes screenshots and RESULTS.json to tests/output/)
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {chromium} from 'playwright';

const ROOT = process.env.DPS_ROOT ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTML = process.env.DPS_HTML ?? path.join(ROOT, process.env.DPS_CHANNEL === 'stable' ? 'dist/Design_Packaging_Studio.html' : 'dist/next/Design_Packaging_Studio_next.html');
const OUT = path.join(ROOT, 'tests/output');
fs.mkdirSync(OUT, {recursive: true});

const results = [];
const errors = [];
let page;

async function check(name, fn) {
  try {
    await fn();
    results.push({name, pass: true});
    console.log('PASS', name);
  } catch (e) {
    results.push({name, pass: false, error: String(e?.message ?? e)});
    console.log('FAIL', name, '\n   ', e?.message ?? e);
  }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const near = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg}: expected ${b}, got ${a}`);
const settle = (ms = 650) => page.waitForTimeout(ms);
const cam = () => page.evaluate(() => window.__dps.viewport.cameraInfo());
const state = () => page.evaluate(() => {
  const s = window.__dps.store;
  return {
    parts: s.parts.value.map(p => ({id: p.id, name: p.name, role: p.role, shape: p.shape})),
    hidden: [...s.hiddenSet.value], selection: s.selection.value,
    variants: s.project.value.variants.map(v => ({id: v.id, name: v.name, n: v.parts.length})),
    active: s.project.value.activeVariantId
  };
});
const dims = async () => Promise.all(['x', 'y', 'z'].map(a => page.locator(`[data-testid=dim-${a}]`).innerText().then(Number)));
const row = name => page.locator('[data-testid=part-row]', {hasText: name}).first();
async function vpBox() { return page.locator('.viewport-canvas').boundingBox(); }
async function screenPointOf(id) {
  return page.evaluate(id => {
    const vp = window.__dps.viewport;
    const b = vp.bounds([id]);
    const c = b.getCenter(b.min.clone());
    c.project(vp.camera);
    const r = vp.renderer.domElement.getBoundingClientRect();
    return {x: r.left + (c.x + 1) / 2 * r.width, y: r.top + (1 - c.y) / 2 * r.height};
  }, id);
}

const keepBox = () => page.evaluate(() => {
  // These checks cover the box body; the sample's Organic and Pebble options are tested in m3.
  const s = window.__dps.store;
  const h = s.parts.value.find(p => p.name === 'Housing');
  if (h?.group) s.keepCandidate(h.id, {amend: true});
  s.selection.value = [];
});
const browser = await chromium.launch({args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
const context = await browser.newContext({viewport: {width: 1440, height: 900}, deviceScaleFactor: 1});
page = await context.newPage();
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.goto(pathToFileURL(HTML).href);
await page.waitForFunction(() => window.__dps?.viewport);
await keepBox();
await page.evaluate(() => window.__dps.viewport.fit(null, 1));
await settle(400);

await check('opens offline with the sample project and no errors', async () => {
  assert(/^Design Packaging Studio( \(preview\))?$/.test(await page.title()), 'title');
  assert((await page.locator('.brand').innerText()).includes('Design Packaging Studio'), 'brand');
  const s = await state();
  assert(s.parts.length === 10, 'expected 10 sample parts, got ' + s.parts.length);
  assert(await page.locator('[data-testid=part-row]').count() === 10, 'tree rows');
  assert(errors.length === 0, errors.join('; '));
});

await page.screenshot({path: path.join(OUT, '01_desktop_sample.png')});

await check('dimension card reports the fitted body outer size (161.2 × 56.2 × 120.2 mm: envelope + 3 mm + wall, grown for the 8 mm edge radius)', async () => {
  // Components span 148 × 43 × 107 mm; the fitted housing adds 3 mm clearance + 3 mm wall per side.
  const [x, y, z] = await dims();
  near(x, 161.2, 0.05, 'X'); near(y, 56.2, 0.05, 'Y'); near(z, 120.2, 0.05, 'Z');
  assert((await page.locator('.dimcard-head').innerText()).startsWith('Body'), 'header');
});

await check('eye button hides one part and the envelope follows', async () => {
  await row('Housing').hover();
  await row('Housing').locator('[data-testid=eye]').click();
  const s = await state();
  assert(s.hidden.length === 1, 'one hidden');
  assert((await page.locator('.dimcard-head').innerText()).startsWith('Visible parts'), 'header switches to visible parts');
  const [x] = await dims();
  near(x, 148, 0.05, 'components envelope X');
  await row('Housing').locator('[data-testid=eye]').click();
  assert((await state()).hidden.length === 0, 'shown again');
});

await check('isolate (I) hides everything but the selection, and I again restores', async () => {
  await row('Battery').click();
  assert((await page.locator('[data-testid=insp-name]').inputValue()) === 'Battery', 'inspector shows Battery');
  await page.keyboard.press('KeyI');
  let s = await state();
  assert(s.hidden.length === 9 && !s.hidden.includes(s.selection[0]), 'isolated to one part');
  await page.keyboard.press('KeyI');
  s = await state();
  assert(s.hidden.length === 0, 'restored');
});

await check('H hides the selection; Alt+H shows all', async () => {
  await row('Speaker').click();
  await page.keyboard.press('KeyH');
  assert((await state()).hidden.length === 1, 'hidden by H');
  await page.keyboard.press('Alt+KeyH');
  assert((await state()).hidden.length === 0, 'shown by Alt+H');
});

await check('keyboard standard views: 5 = top (+Z), 1 = front (−Y)', async () => {
  await page.locator('.viewport-canvas').click({position: {x: 5, y: 5}});
  await page.keyboard.press('Digit5'); await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});
  await settle();
  let c = await cam();
  near(c.dir[2], 1, 0.001, 'top dir z');
  await page.keyboard.press('Digit1'); await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});
  await settle();
  c = await cam();
  near(c.dir[1], -1, 0.001, 'front dir y');
});

await check('view cube: clicking the top edge of the front face gives the front-top view', async () => {
  const box = await page.locator('.cube-host canvas').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.27);
  await settle();
  const c = await cam();
  near(c.dir[1], -Math.SQRT1_2, 0.01, 'dir y'); near(c.dir[2], Math.SQRT1_2, 0.01, 'dir z');
});

await check('view toolbar buttons change the view (Right = +X)', async () => {
  await page.locator('[data-testid=view-right]').click();
  await settle();
  near((await cam()).dir[0], 1, 0.001, 'dir x');
  await page.locator('[data-testid=view-iso]').click();
  await settle();
});

await check('left-drag on empty space orbits without moving the target', async () => {
  const b = await vpBox();
  const before = await cam();
  await page.mouse.move(b.x + b.width - 80, b.y + b.height - 120);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width - 200, b.y + b.height - 140, {steps: 8});
  await page.mouse.up();
  await settle(800);
  const after = await cam();
  const dot = before.dir.reduce((s, v, i) => s + v * after.dir[i], 0);
  assert(dot < 0.99, 'direction changed (dot ' + dot.toFixed(3) + ')');
  before.target.forEach((v, i) => near(after.target[i], v, 0.01, 'target ' + i));
});

await check('scroll wheel zooms in', async () => {
  const b = await vpBox();
  const before = await cam();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.wheel(0, -400);
  await settle(800);
  assert((await cam()).distance < before.distance * 0.95, 'distance decreased');
});

await check('right-drag pans the target', async () => {
  const b = await vpBox();
  const before = await cam();
  await page.mouse.move(b.x + b.width - 80, b.y + 200);
  await page.mouse.down({button: 'right'});
  await page.mouse.move(b.x + b.width - 180, b.y + 240, {steps: 6});
  await page.mouse.up({button: 'right'});
  await settle(800);
  const after = await cam();
  const moved = Math.hypot(...after.target.map((v, i) => v - before.target[i]));
  assert(moved > 5, 'target moved ' + moved.toFixed(1) + ' mm');
});

await check('F fits all visible parts inside the view', async () => {
  await page.keyboard.press('KeyF');
  await settle(800);
  const inside = await page.evaluate(() => {
    const vp = window.__dps.viewport;
    const b = vp.bounds();
    const pts = [];
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) pts.push(b.min.clone().set(x, y, z).project(vp.camera));
    return pts.every(p => Math.abs(p.x) <= 1.001 && Math.abs(p.y) <= 1.001);
  });
  assert(inside, 'all bounding-box corners within the frame');
});

await check('projection switches to orthographic and back without changing dimensions', async () => {
  const before = await dims();
  await page.locator('[data-testid=proj-orthographic]').click();
  await settle(300);
  assert((await cam()).type === 'orthographic', 'ortho');
  assert((await page.locator('[data-testid=projection] [aria-checked=true]').innerText()) === 'Orthographic', 'shown as chosen');
  await page.keyboard.press('Digit5'); await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});
  await settle();
  await page.screenshot({path: path.join(OUT, '03_top_orthographic.png')});
  assert(JSON.stringify(await dims()) === JSON.stringify(before), 'dims unchanged');
  await page.keyboard.press('KeyO');
  await settle(300);
  assert((await cam()).type === 'perspective', 'back to perspective');
  await page.keyboard.press('Digit7'); await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});
  await settle();
});

await check('clicking a part in the 3D view selects it (through the see-through body)', async () => {
  const s = await state();
  const display = s.parts.find(p => p.name === 'Display');
  await page.keyboard.press('Digit1'); await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});
  await settle();
  const pt = await screenPointOf(display.id);
  await page.mouse.click(pt.x, pt.y);
  const sel = (await state()).selection;
  assert(sel.length === 1 && sel[0] === display.id, 'selected Display, got ' + JSON.stringify(sel));
  await page.keyboard.press('Digit7'); await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});
  await settle();
});

await check('add a sphere from the menu and name it in place', async () => {
  await page.locator('[data-testid=add-shape]').click();
  await page.getByRole('menuitem', {name: 'Sphere'}).click();
  const input = page.locator('[data-testid=rename-input]');
  await input.waitFor();
  // Focus lands in the field (within a frame or two on a busy machine).
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'rename-input', null, {timeout: 2000}).catch(() => {});
  assert(await input.evaluate(el => el === document.activeElement), 'rename field focused');
  await page.keyboard.press('Meta+A').catch(() => {});
  await input.fill('Fan');
  await page.keyboard.press('Enter');
  const s = await state();
  assert(s.parts.length === 11, 'now 11 parts');
  assert(s.parts.at(-1).name === 'Fan' && s.parts.at(-1).shape.type === 'sphere', 'named Fan');
  assert(await row('Fan').count() === 1, 'row shows Fan');
});

await check('typed sums in a dimension field, then undo and redo', async () => {
  const field = page.locator('[data-testid=param-d]');
  await field.click();
  await field.fill('20+5');
  await page.keyboard.press('Enter');
  let fan = (await state()).parts.find(p => p.name === 'Fan');
  near(fan.shape.params.d, 25, 1e-6, 'diameter');
  const world = await page.locator('.kv', {hasText: 'World X'}).innerText();
  assert(world.includes('25'), 'world size shows 25: ' + world);
  await page.locator('.viewport-canvas').click({position: {x: 5, y: 5}});
  await page.keyboard.press('Control+KeyZ');
  fan = (await state()).parts.find(p => p.name === 'Fan');
  near(fan.shape.params.d, 40, 1e-6, 'undo diameter');
  await page.keyboard.press('Control+Shift+KeyZ');
  fan = (await state()).parts.find(p => p.name === 'Fan');
  near(fan.shape.params.d, 25, 1e-6, 'redo diameter');
});

await check('all seven shape types can be added', async () => {
  for (const label of ['Cube', 'Cuboid', 'Cylinder', 'Cone', 'L-shape', 'U-shape']) {
    await page.locator('[data-testid=add-shape]').click();
    await page.getByRole('menuitem', {name: label, exact: true}).click();
    await page.keyboard.press('Escape');
  }
  const types = new Set((await state()).parts.map(p => p.shape.type));
  for (const t of ['cube', 'cuboid', 'sphere', 'cylinder', 'cone', 'lshape', 'ushape']) assert(types.has(t), 'missing ' + t);
  assert(errors.length === 0, errors.join('; '));
});

await check('role switch turns a component into a body', async () => {
  await row('Fan').click();
  await page.getByRole('radio', {name: 'Body'}).click();
  assert((await state()).parts.find(p => p.name === 'Fan').role === 'body', 'role body');
  await page.keyboard.press('Control+KeyZ');
  assert((await state()).parts.find(p => p.name === 'Fan').role === 'component', 'undo role');
});

await page.locator('.viewport-canvas').click({position: {x: 5, y: 5}});
await page.keyboard.press('KeyF');
await settle(800);
await row('Battery').click();
await page.screenshot({path: path.join(OUT, '02_part_selected.png')});

await check('duplicate a config; edits stay in that config', async () => {
  const before = await state();
  await page.getByRole('button', {name: 'Duplicate this config'}).click();
  let s = await state();
  assert(s.variants.length === 2 && s.active !== before.active, 'new active variant');
  await row('Fan').click();
  await page.keyboard.press('Delete');
  s = await state();
  assert(s.parts.length === before.parts.length - 1, 'deleted in B');
  await page.locator('[data-testid=variant-tab]').first().click();
  s = await state();
  assert(s.parts.length === before.parts.length, 'A unchanged');
});

await check('reload restores the autosaved session', async () => {
  const before = await state();
  await page.waitForTimeout(700);
  await page.reload();
  await page.waitForFunction(() => window.__dps?.viewport);
  const s = await state();
  assert(s.variants.length === before.variants.length, 'variants restored');
  assert(s.parts.length === before.parts.length, 'parts restored');
  assert((await page.locator('.toast').innerText()).includes('Restored'), 'restore notice');
});

await check('new empty project shows the start card', async () => {
  await page.getByRole('button', {name: 'Project'}).click();
  await page.getByRole('menuitem', {name: 'New empty project'}).click();
  await page.locator('.empty').waitFor();
  assert((await state()).parts.length === 0, 'empty');
  await page.screenshot({path: path.join(OUT, '04_empty_project.png')});
  await page.keyboard.press('Control+KeyZ');
  assert((await state()).parts.length > 0, 'undo restores previous project');
});

await check('shortcuts dialog opens with ? and closes with Escape', async () => {
  await page.locator('.viewport-canvas').click({position: {x: 5, y: 5}});
  await page.keyboard.press('Shift+Slash');
  await page.getByRole('dialog').waitFor();
  await page.keyboard.press('Escape');
  assert(await page.getByRole('dialog').count() === 0, 'closed');
});

await page.setViewportSize({width: 820, height: 700});
await settle(400);
await page.screenshot({path: path.join(OUT, '05_narrow.png')});

await check('no console or page errors during the run', async () => {
  assert(errors.length === 0, errors.join('; '));
});

await browser.close();
const pass = results.every(r => r.pass);
fs.writeFileSync(path.join(OUT, 'RESULTS.json'), JSON.stringify({
  pass, passed: results.filter(r => r.pass).length, total: results.length, ran: new Date().toISOString(), results
}, null, 2) + '\n');
console.log(`\n${results.filter(r => r.pass).length}/${results.length} checks passed`);
process.exit(pass ? 0 : 1);
