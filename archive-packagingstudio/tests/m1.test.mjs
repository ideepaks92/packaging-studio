// Move/rotate handle, push-with-clearance and body fitting, driven with real mouse drags.
// Usage: npm run build && node tests/m1.test.mjs   (writes screenshots and RESULTS_M1.json to tests/output/)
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
const settle = (ms = 150) => page.waitForTimeout(ms);

const snapshot = () => page.evaluate(() => {
  const s = window.__dps.store;
  return {
    parts: Object.fromEntries(s.displayParts.value.map(p => [p.name, {id: p.id, role: p.role, fit: p.fit, position: p.position, rotation: p.rotation, params: p.shape.params}])),
    conflicts: s.conflicts.value.length,
    preview: !!s.preview.value,
    selection: s.selection.value
  };
});
const dims = () => Promise.all(['x', 'y', 'z'].map(a => page.locator(`[data-testid=dim-${a}]`).innerText().then(Number)));
const row = name => page.locator('[data-testid=part-row]', {hasText: name}).first();
const gizmo = () => page.evaluate(() => window.__dps.viewport.gizmoInfo());
const handle = h => page.evaluate(h => window.__dps.viewport.handlePoint(h), h);
/** Gap between two parts' world boxes (mm), computed in the page with the app's own bounds. */
const gap = (a, b) => page.evaluate(([a, b]) => {
  const vp = window.__dps.viewport;
  const s = window.__dps.store;
  const id = n => s.displayParts.value.find(p => p.name === n).id;
  const A = vp.bounds([id(a)]), B = vp.bounds([id(b)]);
  let sq = 0, overlap = true;
  for (const k of ['x', 'y', 'z']) {
    const sep = Math.max(B.min[k] - A.max[k], A.min[k] - B.max[k]);
    if (sep > 0) { sq += sep * sep; overlap = false; }
  }
  return overlap ? -1 : Math.sqrt(sq);
}, [a, b]);

/** Press on a handle, drag `dist` px along the handle's on-screen direction, optionally hold keys. */
async function dragHandle(h, dist, {release = true, modifiers = [], dir} = {}) {
  // The handle appears (or moves) on the next frame after a change; give a busy machine a moment.
  await settle(100);
  let g = await gizmo(), p = await handle(h);
  for (let i = 0; i < 20 && !(g && p); i++) { await settle(100); g = await gizmo(); p = await handle(h); }
  assert(g && p, 'handle visible: ' + h);
  let dx = dir?.[0], dy = dir?.[1];
  if (dx === undefined) {
    dx = p.x - g.center.x; dy = p.y - g.center.y;
    const L = Math.hypot(dx, dy) || 1;
    dx /= L; dy /= L;
  }
  for (const k of modifiers) await page.keyboard.down(k);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(p.x + dx * dist * i / 12, p.y + dy * dist * i / 12);
  await settle(60);
  if (release) await page.mouse.up();
  for (const k of modifiers) await page.keyboard.up(k);
  await settle();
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

await check('sample starts fitted (161.2 × 56.2 × 120.2 mm) with every component at least 3 mm apart', async () => {
  const [x, y, z] = await dims();
  near(x, 161.2, 0.05, 'X'); near(y, 56.2, 0.05, 'Y'); near(z, 120.2, 0.05, 'Z');
  const s = await snapshot();
  assert(s.conflicts === 0, 'conflicts ' + s.conflicts);
  assert((await page.locator('[data-testid=clearance-status]').innerText()).includes('all ≥ 3 mm'), 'status text');
  assert(s.parts.Housing.fit === 'fit', 'housing fitted');
});

await check('clicking a part shows the move/rotate handle at its centre with X/Y/Z and rotation readout', async () => {
  // The battery sits behind the display, so click it from the back view.
  await page.keyboard.press('Digit2'); await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});
  await settle(600);
  const id = (await snapshot()).parts.Battery.id;
  const pt = await page.evaluate(id => {
    const vp = window.__dps.viewport;
    const c = vp.bounds([id]).getCenter(vp.bounds([id]).min.clone());
    return vp.screenOf(c);
  }, id);
  await page.mouse.click(pt.x, pt.y);
  await settle(200);
  const g = await gizmo();
  assert(g && g.id === id, 'gizmo on Battery');
  near(g.center.x, pt.x, 1.5, 'gizmo centre x'); near(g.center.y, pt.y, 1.5, 'gizmo centre y');
  const hud = page.locator('[data-testid=gizmo-hud]');
  assert(await hud.isVisible(), 'readout visible');
  assert((await hud.innerText()).includes('Battery'), 'readout names the part');
  assert(await page.locator('[data-testid=hud-x]').innerText() === '-20.0', 'X readout');
  assert(await page.locator('[data-testid=hud-rz]').innerText() === '0°', 'Rz readout');
  await page.keyboard.press('Digit7'); await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});
  await settle(600);
  assert((await gizmo())?.id === id, 'handle stays on the part after changing view');
  await page.screenshot({path: path.join(OUT, 'm1_01_handle_on_part.png')});
});

await check('dragging the X arrow moves the part, pushes the bracket clear by 3 mm and grows the body live', async () => {
  const before = await snapshot();
  // About 60 mm: the bracket is right ahead and is carried along. (Much further, about 85 mm, and
  // sliding it 18 mm sideways becomes the shorter way out, which push rightly prefers.)
  await dragHandle('tx', 180, {release: false});
  const mid = await snapshot();
  try {
  assert(mid.preview, 'live preview during drag');
  assert(mid.parts.Battery.position[0] > -20 + 20, 'battery moved +X: ' + mid.parts.Battery.position[0]);
  assert(Number.isInteger(mid.parts.Battery.position[0]), 'snapped to 1 mm');
  assert(mid.parts.Bracket.position[0] > before.parts.Bracket.position[0], 'bracket pushed');
  assert(mid.conflicts === 0, 'no conflicts mid-drag');
  const hud = await page.locator('[data-testid=gizmo-hud]').innerText();
  assert(/Δ X \+\d/.test(hud) && hud.includes('pushed'), 'readout shows delta and push: ' + hud);
  const [xMid] = await dims();
  assert(xMid > 161.2, 'body grew live: ' + xMid);
  await page.screenshot({path: path.join(OUT, 'm1_02_dragging_with_push.png')});
  } finally {
    await page.mouse.up(); // a failed check must not leave the drag running for the next ones
  }
  await settle();
  const after = await snapshot();
  assert(!after.preview, 'committed');
  const g = await gap('Battery', 'Bracket');
  assert(g >= 3 - 0.01, 'gap ≥ 3 mm, got ' + g.toFixed(3));
  assert(after.parts.Battery.position[1] === 12 && after.parts.Battery.position[2] === 50, 'Y and Z unchanged');
});

await check('one undo reverts the move, the pushes and the body size together', async () => {
  await page.keyboard.press('Control+KeyZ');
  await settle();
  const s = await snapshot();
  assert(s.parts.Battery.position[0] === -20, 'battery back');
  assert(s.parts.Bracket.position[0] === 55, 'bracket back');
  near((await dims())[0], 161.2, 0.05, 'body back');
});

await check('holding Alt moves without pushing and flags the clearance conflict', async () => {
  await dragHandle('tx', 200, {modifiers: ['Alt']});
  const s = await snapshot();
  assert(s.parts.Bracket.position[0] === 55, 'bracket not pushed');
  assert(s.conflicts > 0, 'conflict detected');
  assert((await page.locator('[data-testid=clearance-status]').innerText()).includes('under 3 mm'), 'status warns');
  assert(await page.locator('[data-testid=row-warn]').count() >= 2, 'tree flags both parts');
  await page.screenshot({path: path.join(OUT, 'm1_03_conflict_without_push.png')});
  await page.keyboard.press('Control+KeyZ');
  await settle();
  assert((await snapshot()).conflicts === 0, 'undo clears it');
});

await check('Escape cancels a drag in progress', async () => {
  await dragHandle('tz', 120, {release: false});
  assert((await snapshot()).preview, 'dragging');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await settle();
  const s = await snapshot();
  assert(!s.preview && s.parts.Battery.position[2] === 50, 'unchanged after cancel');
});

await check('dragging the Z ring rotates in 15° steps and keeps neighbours clear', async () => {
  await settle(200);
  const g = await gizmo();
  const p = await handle('rz');
  // Drag along the ring's tangent at the grab point.
  const rx = p.x - g.center.x, ry = p.y - g.center.y;
  const L = Math.hypot(rx, ry);
  await dragHandle('rz', 90, {dir: [-ry / L, rx / L]});
  const s = await snapshot();
  const rz = s.parts.Battery.rotation[2];
  assert(rz !== 0 && Math.abs(rz % 15) < 1e-6, 'rotation z is a non-zero multiple of 15°: ' + rz);
  assert(s.conflicts === 0, 'no conflicts after rotating');
  const shown = await page.locator('[data-testid=hud-rz]').innerText();
  assert(shown === `${rz}°`, 'readout shows rotation ' + shown);
  await page.screenshot({path: path.join(OUT, 'm1_04_rotated.png')});
  await page.keyboard.press('Control+KeyZ');
  await settle();
});

await check('typing a larger size pushes neighbours and grows the body', async () => {
  await row('Battery').click();
  const field = page.locator('[data-testid=param-x]');
  await field.click();
  await field.fill('140');
  await page.keyboard.press('Enter');
  await settle();
  await page.waitForFunction(() => Number(document.querySelector('[data-testid=dim-x]')?.textContent) > 161.2, null, {timeout: 3000}).catch(() => {});
  const s = await snapshot();
  assert(s.parts.Battery.params.x === 140, 'width 140');
  assert(s.conflicts === 0, 'no conflicts');
  assert((await dims())[0] > 161.2, 'body grew');
  await page.locator('.viewport-canvas').click({position: {x: 5, y: 5}});
  await page.keyboard.press('Control+KeyZ');
  await settle();
  assert((await snapshot()).parts.Battery.params.x === 80, 'undo');
});

await check('fit modes: fitted body has no handle; Off makes it editable; Grow only never shrinks', async () => {
  await row('Housing').click();
  await settle(150);
  assert(!(await gizmo()), 'no handle on a fitted body');
  assert(await page.locator('[data-testid=param-x]').evaluate(el => el.tagName) !== 'INPUT', 'dimensions are read-only');
  await page.getByRole('radio', {name: 'Off'}).click();
  await settle(150);
  assert(await gizmo(), 'handle once fitting is off');
  assert(await page.locator('[data-testid=param-x]').evaluate(el => el.tagName) === 'INPUT', 'dimensions editable');
  await page.getByRole('radio', {name: 'Grow only'}).click();
  // Move the battery out (Alt: without pushing), then back: the body should keep its grown size.
  await row('Battery').click();
  await settle(150);
  await dragHandle('tx', 320, {modifiers: ['Alt']});
  const grown = (await dims())[0];
  assert(grown > 161.2, 'grew to ' + grown);
  await page.locator('[data-testid=pos-x]').fill('-20');
  await page.keyboard.press('Enter');
  await settle();
  near((await dims())[0], grown, 0.05, 'did not shrink');
  await row('Housing').click();
  await page.getByRole('radio', {name: 'Fit'}).click();
  await settle();
  // Fit wraps the components tightly again: envelope + 2 × (3 mm clearance + 3 mm wall), plus a
  // little on every side for the 8 mm edge radius (1.2 mm in total for the sample).
  const envX = await page.evaluate(() => {
    const s = window.__dps.store;
    const b = window.__dps.viewport.bounds(s.displayParts.value.filter(p => p.role === 'component').map(p => p.id));
    return b.max.x - b.min.x;
  });
  const fitted = (await dims())[0];
  assert(fitted >= envX + 12 && fitted <= envX + 12 + 2, `Fit wraps tightly: ${fitted} for an envelope of ${envX}`);
  assert(fitted < grown, 'smaller than the grown size');
});

await check('Push toggle off: dragging leaves neighbours where they are', async () => {
  await page.locator('[data-testid=push-toggle]').click();
  await row('Battery').click();
  await settle(150);
  const before = (await snapshot()).parts.Bracket.position[0];
  await dragHandle('tx', 220);
  assert((await snapshot()).parts.Bracket.position[0] === before, 'bracket stayed');
  await page.keyboard.press('Control+KeyZ');
  await page.locator('[data-testid=push-toggle]').click();
  await settle();
  assert(await page.locator('[data-testid=push-toggle]').getAttribute('aria-pressed') === 'true', 'push back on');
});

await check('snap menu: 5 mm steps', async () => {
  await page.locator('[data-testid=snap-menu]').click();
  await page.getByRole('menuitem', {name: 'Move in 5 mm steps'}).click();
  await row('Speaker').click();
  await settle(150);
  await dragHandle('tz', 90);
  const z = (await snapshot()).parts.Speaker.position[2];
  assert(z !== 22 && Math.abs(z % 5) < 1e-6, 'z multiple of 5: ' + z);
  await page.keyboard.press('Control+KeyZ');
});

await check('adding a shape places it 3 mm clear of the components and the body grows to include it', async () => {
  const [x0, y0, z0] = await dims();
  await page.locator('[data-testid=add-shape]').click();
  await page.getByRole('menuitem', {name: 'Cuboid', exact: true}).click();
  await page.keyboard.press('Escape');
  await settle();
  const s = await snapshot();
  assert(s.conflicts === 0, 'no conflicts');
  const [x1, y1, z1] = await dims();
  assert(x1 * y1 * z1 > x0 * y0 * z0, 'body grew');
});

await check('no console or page errors', async () => {
  assert(errors.length === 0, errors.join('; '));
});

await browser.close();
const pass = results.every(r => r.pass);
fs.writeFileSync(path.join(OUT, 'RESULTS_M1.json'), JSON.stringify({
  pass, passed: results.filter(r => r.pass).length, total: results.length, ran: new Date().toISOString(), results
}, null, 2) + '\n');
console.log(`\n${results.filter(r => r.pass).length}/${results.length} checks passed`);
process.exit(pass ? 0 : 1);
