// Older sessions, parts outside a manual body, the move/rotate dimension guide and typed values.
// Usage: npm run build && node tests/m2.test.mjs   (writes screenshots and RESULTS_M2.json to tests/output/)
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
const shot = name => page.screenshot({path: path.join(OUT, name)});

const snapshot = () => page.evaluate(() => {
  const s = window.__dps.store;
  return {
    parts: Object.fromEntries(s.displayParts.value.map(p => [p.name, {id: p.id, role: p.role, fit: p.fit, position: p.position, rotation: p.rotation, params: p.shape.params}])),
    conflicts: s.conflicts.value.length,
    outside: s.outsideIds.value.length,
    preview: !!s.preview.value,
    selection: s.selection.value,
    undoLabel: s.historyState.value.undoLabel
  };
});
const gizmo = () => page.evaluate(() => window.__dps.viewport.gizmoInfo());
const handle = h => page.evaluate(h => window.__dps.viewport.handlePoint(h), h);
const anchors = () => page.evaluate(() => window.__dps.viewport.guideAnchors());
const field = key => page.locator(`[data-testid=op-${key}] input`);
const focusedKey = () => page.evaluate(() => document.activeElement?.closest('.opfield')?.dataset.key ?? null);
const selectPart = name => page.evaluate(n => {
  const s = window.__dps.store;
  s.selection.value = [s.displayParts.value.find(p => p.name === n).id];
}, name);
/** True when every component's box lies inside the housing's box minus the wall. */
const enclosed = () => page.evaluate(() => {
  const s = window.__dps.store;
  const vp = window.__dps.viewport;
  const wall = s.project.value.settings.wall;
  const ps = s.displayParts.value;
  const H = vp.bounds([ps.find(p => p.role === 'body').id]);
  return ps.filter(p => p.role === 'component').every(p => {
    const b = vp.bounds([p.id]);
    return ['x', 'y', 'z'].every(k => b.min[k] >= H.min[k] + wall - 0.01 && b.max[k] <= H.max[k] - wall + 0.01);
  });
});

async function dragHandle(h, dist, {release = true, modifiers = [], dir} = {}) {
  const g = await gizmo();
  const p = await handle(h);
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
  if (release) await editable();
}
/** Wait until the value fields have switched from the live readout to editable inputs. */
const editable = () => page.waitForFunction(() => document.querySelector('.opfields:not(.is-live) input:not([readonly])'), null, {timeout: 5000});
const ringTangent = async h => {
  const g = await gizmo();
  const p = await handle(h);
  const rx = p.x - g.center.x, ry = p.y - g.center.y;
  const L = Math.hypot(rx, ry);
  return [-ry / L, rx / L];
};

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
await settle(500);

// ---------- older sessions and manual bodies ----------
await check('a session saved before fit modes loads with the body fitted around every component', async () => {
  // Save a v0.1-style session: Housing has no fit mode and the display sits far outside it.
  await page.evaluate(() => {
    const s = window.__dps.store;
    const p = structuredClone(s.project.value);
    for (const part of p.variants[0].parts) {
      if (part.role === 'body') delete part.fit;
      if (part.name === 'Display') part.position = [150, -15, 78];
    }
    for (const ns of ['design-packaging-studio', 'design-packaging-studio-next']) localStorage.setItem(ns + '.autosave.v1', JSON.stringify({project: p, view: {hidden: {}}}));
  });
  await page.reload();
  await page.waitForFunction(() => window.__dps?.viewport);
  await settle(500);
  const s = await snapshot();
  assert(s.parts.Housing.fit === 'fit', 'housing migrated to fit: ' + s.parts.Housing.fit);
  assert(s.parts.Display.position[0] === 150, 'display kept where it was saved');
  assert(s.outside === 0, 'nothing outside');
  assert(await enclosed(), 'housing encloses every component');
  assert(s.parts.Housing.params.x > 250, 'housing grew to reach the display: ' + s.parts.Housing.params.x);
  await shot('m2_01_old_session_fitted.png');
});

await check('a manual body warns about parts sticking out and fits in one click', async () => {
  await page.evaluate(() => {
    const s = window.__dps.store;
    const h = s.parts.value.find(p => p.role === 'body');
    s.setFit(h.id, 'off');
    const d = s.parts.value.find(p => p.name === 'Display');
    s.updatePart(d.id, 'move part', p => { p.position = [260, -15, 78]; });
  });
  await settle();
  const s = await snapshot();
  assert(s.outside === 1, 'one part outside: ' + s.outside);
  const row = page.locator('[data-testid=outside-status]');
  assert(await row.isVisible(), 'warning in the dimensions card');
  const text = await row.innerText();
  assert(text.includes('1 part') && text.includes('Fit body'), 'warning text: ' + text);
  await selectPart('Housing');
  await settle();
  assert(await page.locator('[data-testid=body-outside]').isVisible(), 'warning in the body inspector');
  await shot('m2_02_part_outside_manual_body.png');
  await row.click();
  await settle();
  const after = await snapshot();
  assert(after.parts.Housing.fit === 'fit' && after.outside === 0, 'fitted, nothing outside');
  assert(await enclosed(), 'housing encloses every component');
  assert(await row.count() === 0, 'warning gone');
});

await check('reset to the sample project', async () => {
  await page.evaluate(() => window.__dps.store.newProject('sample'));
  await settle(300);
  await keepBox();
  await page.keyboard.press('Digit7'); await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});
  await page.evaluate(() => window.__dps.viewport.fit(null, 1));
  await settle(500);
  const s = await snapshot();
  assert(s.parts.Battery.position.join() === '-20,12,50' && s.parts.Housing.fit === 'fit', 'sample loaded');
});

// ---------- dimension guide and typed values ----------
await check('dragging shows a live ΔX dimension that matches the move', async () => {
  await selectPart('Battery');
  await settle(200);
  await dragHandle('tx', 180, {release: false});
  const s = await snapshot();
  const dx = s.parts.Battery.position[0] - -20;
  assert(dx > 10, 'moved: ' + dx);
  assert(await page.locator('[data-testid=op-fields].is-live').count() === 1, 'live fields');
  const shown = await field('x').inputValue();
  assert(shown === '+' + dx, `field shows ${shown}, moved ${dx}`);
  const a = await anchors();
  assert(a.length === 1 && a[0].key === 'x', 'one anchor on the X leg: ' + JSON.stringify(a));
  const g = await gizmo();
  assert(Math.hypot(a[0].x - g.center.x, a[0].y - g.center.y) > g.ringPx, 'label sits outside the handle rings');
  await shot('m2_03_dragging_dimension.png');
  await page.mouse.up();
  await settle(200);
  await editable();
});

await check('after release the value field is focused; typing 30 + Enter moves exactly +30 mm with pushes and fitting', async () => {
  assert(await focusedKey() === 'x', 'ΔX field focused: ' + await focusedKey());
  assert(await page.locator('[data-testid=op-fields].is-live').count() === 0, 'fields editable');
  await page.keyboard.type('30');
  await page.keyboard.press('Enter');
  await settle(200);
  const s = await snapshot();
  assert(s.parts.Battery.position.join() === '10,12,50', 'battery at exactly -20 + 30: ' + s.parts.Battery.position);
  assert(s.conflicts === 0, 'neighbours kept clear: ' + s.conflicts);
  assert(s.parts.Bracket.position[0] > 55, 'bracket pushed');
  assert(await enclosed(), 'body fitted around everything');
  assert(await field('x').inputValue() === '+30', 'field shows the applied value');
  assert(await focusedKey() === null, 'Enter leaves the field');
  await shot('m2_04_typed_30.png');
});

await check('one undo reverts the drag and the typed value together', async () => {
  await page.keyboard.press('Control+KeyZ');
  await settle(200);
  const s = await snapshot();
  assert(s.parts.Battery.position.join() === '-20,12,50', 'battery back: ' + s.parts.Battery.position);
  assert(s.parts.Bracket.position[0] === 55, 'bracket back');
  assert(s.undoLabel === 'load sample', 'the step before is loading the sample: ' + s.undoLabel);
  assert(await page.locator('[data-testid=op-fields]').count() === 0, 'fields close after undo');
  await page.keyboard.press('Control+Shift+KeyZ');
  await settle(200);
  assert((await snapshot()).parts.Battery.position[0] === 10, 'redo restores the typed position');
});

await check('typed sums and arrow-key steps apply from the drag start; still one undo step', async () => {
  await dragHandle('tx', 90);
  assert(await focusedKey() === 'x', 'focused');
  await page.keyboard.type('10+5');
  await page.keyboard.press('Enter');
  await settle(150);
  assert((await snapshot()).parts.Battery.position[0] === 25, 'start 10 + 15');
  assert(await field('x').inputValue() === '+15', 'sum shown as its result');
  await field('x').click();
  await page.keyboard.press('ArrowUp');
  await settle(150);
  assert((await snapshot()).parts.Battery.position[0] === 26, 'ArrowUp adds 1 mm');
  assert(await focusedKey() === 'x', 'arrow keys keep the field focused');
  await page.keyboard.press('Escape');
  await settle(100);
  assert(await page.locator('[data-testid=op-fields]').count() === 0, 'Esc closes the fields');
  assert((await snapshot()).selection.length === 1, 'selection kept');
  await page.keyboard.press('Control+KeyZ');
  await settle(150);
  assert((await snapshot()).parts.Battery.position[0] === 10, 'one undo back to the drag start');
});

await check('clicking an arrow without dragging opens a field to type a distance', async () => {
  const p = await handle('ty');
  await page.mouse.click(p.x, p.y);
  await settle(200);
  await editable();
  assert(await focusedKey() === 'y', 'ΔY field focused');
  assert(await field('y').inputValue() === '0', 'starts at 0');
  await page.keyboard.type('-4');
  await page.keyboard.press('Enter');
  await settle(150);
  const s = await snapshot();
  assert(s.parts.Battery.position.join() === '10,8,50', 'moved -4 in Y: ' + s.parts.Battery.position);
  await page.keyboard.press('Control+KeyZ');
  await settle(150);
  assert((await snapshot()).parts.Battery.position[1] === 12, 'one undo back');
});

await check('plane handle: Tab between ΔX and ΔY, Enter applies both', async () => {
  await dragHandle('txy', 60);
  const keys = await page.locator('[data-testid=op-fields] .opfield').evaluateAll(els => els.map(e => e.dataset.key));
  assert(keys.join() === 'x,y', 'two fields: ' + keys);
  await field('x').focus();
  await page.keyboard.type('12');
  await page.keyboard.press('Tab');
  assert(await focusedKey() === 'y', 'Tab moves to ΔY');
  await page.keyboard.type('6');
  await page.keyboard.press('Enter');
  await settle(150);
  const s = await snapshot();
  assert(s.parts.Battery.position[0] === 22 && s.parts.Battery.position[1] === 18, 'moved +12, +6: ' + s.parts.Battery.position);
  assert(s.conflicts === 0, 'no conflicts');
  await shot('m2_05_plane_move_typed.png');
  await page.keyboard.press('Control+KeyZ');
  await settle(150);
});

await check('clicking away without Enter discards a typed value', async () => {
  await dragHandle('tz', 60);
  const z = (await snapshot()).parts.Battery.position[2];
  await page.keyboard.type('99');
  await page.locator('[data-testid=dimcard]').click();
  await settle(100);
  assert((await snapshot()).parts.Battery.position[2] === z, 'not applied');
  assert(await field('z').inputValue() === '+' + (z - 50), 'field shows the applied value again');
  await page.keyboard.press('Control+KeyZ');
  await settle(150);
});

await check('a letter key leaves the field and runs its shortcut', async () => {
  await dragHandle('tx', 60);
  assert(await focusedKey() === 'x', 'focused');
  const before = await page.evaluate(() => window.__dps.viewport.cameraInfo().type);
  await page.keyboard.press('KeyO');
  await settle(200);
  const after = await page.evaluate(() => window.__dps.viewport.cameraInfo().type);
  assert(before !== after, `O switched projection (${before} → ${after})`);
  assert(await focusedKey() === null, 'field blurred');
  await page.keyboard.press('KeyO');
  await page.keyboard.press('Control+KeyZ');
  await settle(200);
});

await check('rotating shows the angle sector live; typing 37.5 + Enter sets exactly 37.5° about Z', async () => {
  await selectPart('Battery');
  await settle(100);
  const tangent = await ringTangent('rz');
  await dragHandle('rz', 70, {release: false, dir: tangent});
  const live = await snapshot();
  const rz = live.parts.Battery.rotation[2];
  assert(rz !== 0, 'rotating');
  assert(await field('r').inputValue() === (rz > 0 ? '+' : '') + rz, 'live angle shown');
  const a = await anchors();
  assert(a.length === 1 && a[0].key === 'r', 'angle anchor');
  await shot('m2_06_rotating_sector.png');
  await page.mouse.up();
  await settle(200);
  await editable();
  assert(await focusedKey() === 'r', 'angle field focused');
  await page.keyboard.type('37.5');
  await page.keyboard.press('Enter');
  await settle(200);
  const s = await snapshot();
  assert(s.parts.Battery.rotation.join() === '0,0,37.5', 'rotation exactly 37.5° about Z: ' + s.parts.Battery.rotation);
  assert(s.parts.Battery.position.join() === '10,12,50', 'centre unchanged');
  assert(s.conflicts === 0, 'neighbours kept clear');
  assert(await enclosed(), 'body fitted around the rotated part');
  assert(await page.locator('[data-testid=hud-rz]').innerText() === '37.5°', 'readout');
  await shot('m2_07_typed_angle.png');
});

await check('typed angle on an already rotated part turns it further about the world axis', async () => {
  const tangent = await ringTangent('rz');
  await dragHandle('rz', 40, {dir: tangent});
  await page.keyboard.type('-7.5');
  await page.keyboard.press('Enter');
  await settle(200);
  const s = await snapshot();
  near(s.parts.Battery.rotation[2], 30, 1e-6, 'Rz 37.5 - 7.5');
  assert(s.parts.Battery.rotation[0] === 0 && s.parts.Battery.rotation[1] === 0, 'no tilt');
  await page.keyboard.press('Control+KeyZ');
  await settle(150);
  assert((await snapshot()).parts.Battery.rotation[2] === 37.5, 'undo back to 37.5');
});

await check('no console or page errors', async () => {
  assert(errors.length === 0, errors.join('; '));
});

await browser.close();
const pass = results.every(r => r.pass);
fs.writeFileSync(path.join(OUT, 'RESULTS_M2.json'), JSON.stringify({
  pass, passed: results.filter(r => r.pass).length, total: results.length, ran: new Date().toISOString(), results
}, null, 2) + '\n');
console.log(`\n${results.filter(r => r.pass).length}/${results.length} checks passed`);
process.exit(pass ? 0 : 1);
