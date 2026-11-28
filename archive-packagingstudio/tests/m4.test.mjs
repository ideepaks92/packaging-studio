// Box select, locking, moving several parts at once, .dps save/open, and variants compared.
// Usage: npm run build && node tests/m4.test.mjs   (writes RESULTS_M4.json and screenshots to tests/output/)
import fs from 'node:fs';
import path from 'node:path';
import {unzipSync, strFromU8} from 'fflate';
import {open, assert, near, dragHandle, OUT} from './helpers.mjs';

const t = await open('M4');
const {page, check, settle} = t;
await t.keepBox();
await t.idle();

/** Screen rectangle around world XY rectangle (top view, orthographic). */
async function rectAround(x0, y0, x1, y1) {
  const a = await t.screen([x0, y0, 60]), b = await t.screen([x1, y1, 60]);
  return {left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y)};
}
async function drawBox(from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + (to.x - from.x) * i / 10, from.y + (to.y - from.y) * i / 10);
  const {shown, crossing} = await page.evaluate(() => {
    const m = document.querySelector('[data-testid=marquee]');
    return {shown: !!m && !m.hidden && m.offsetWidth > 20, crossing: !!m?.classList.contains('is-crossing')};
  });
  await page.mouse.up();
  await settle(150);
  return {shown, crossing};
}
const names = async () => {
  const p = await t.parts();
  const byId = Object.fromEntries(Object.values(p).map(x => [x.id, x.name]));
  return (await page.evaluate(() => window.__dps.store.selection.value)).map(id => byId[id]).sort();
};

await check('B turns on box select: left-to-right picks parts wholly inside, right-to-left anything it touches', async () => {
  await page.keyboard.press('KeyO');            // orthographic, so heights don't skew the screen box
  await page.keyboard.press('Digit5'); await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});          // top view
  await settle(700);
  await page.keyboard.press('KeyB');
  await settle(100);
  assert(await page.locator('[data-testid=box-select].is-on, [data-testid=box-select][aria-pressed=true]').count() === 1, 'box select button on');
  // Sensor (x −67…−53, y −23…−9) and Light pipe (x −73…−63, y −19…−9) lie wholly in this box;
  // the Display (x −60…60, y −18…−12) only crosses it.
  const r = await rectAround(-78, -26, -50, -6.5);
  // (Start below the box: the dimensions card covers the view's top-left corner.)
  let m = await drawBox({x: r.left, y: r.bottom}, {x: r.right, y: r.top});
  assert(m.shown && !m.crossing, 'window marquee shown while dragging');
  assert(JSON.stringify(await names()) === JSON.stringify(['Light pipe', 'Sensor']), 'window: ' + (await names()).join(', '));
  m = await drawBox({x: r.right, y: r.bottom}, {x: r.left, y: r.top});
  assert(m.crossing, 'crossing marquee (dashed) when dragged right to left');
  assert(JSON.stringify(await names()) === JSON.stringify(['Display', 'Light pipe', 'Sensor']), 'crossing: ' + (await names()).join(', '));
  await t.shot('m4_01_box_select.png');
});

await check('the handle moves the selected parts together; a typed distance applies to all; one undo', async () => {
  // Keep Sensor + Light pipe (Ctrl-click a row toggles; Shift selects a range).
  await page.keyboard.press('Escape');          // Esc leaves box select
  assert(await page.evaluate(() => window.__dps.boxSelect.value) === false, 'Esc turned box select off');
  await t.row('Sensor').click();
  await t.row('Light pipe').click({modifiers: ['Control']});
  await settle(150);
  const g = await t.gizmo();
  assert(g && g.id === '__group__', 'group handle, got ' + g?.id);
  const before = await t.parts();
  await page.evaluate(() => { const s = window.__dps.store; s.prefs.value = {...s.prefs.value, push: false}; });
  const p = await t.handle('tx');
  await page.mouse.click(p.x, p.y);
  await settle(200);
  await page.keyboard.type('12');
  await page.keyboard.press('Enter');
  await settle(200);
  const after = await t.parts();
  near(after.Sensor.position[0] - before.Sensor.position[0], 12, 1e-6, 'Sensor +12 X');
  near(after['Light pipe'].position[0] - before['Light pipe'].position[0], 12, 1e-6, 'Light pipe +12 X');
  assert(after.Battery.position.join() === before.Battery.position.join(), 'others stay');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+KeyZ');
  await settle(200);
  const back = await t.parts();
  assert(back.Sensor.position.join() === before.Sensor.position.join() && back['Light pipe'].position.join() === before['Light pipe'].position.join(), 'one undo moves both back');
});

await check('a dragged group rotates about its centre', async () => {
  const before = await t.parts();
  const g = await t.gizmo();
  assert(g?.id === '__group__', 'group handle');
  const ring = await t.handle('rz');
  const rx = ring.x - g.center.x, ry = ring.y - g.center.y, L = Math.hypot(rx, ry);
  await dragHandle(t, 'rz', 80, {dir: [-ry / L, rx / L]});
  const after = await t.parts();
  const c0 = before.Sensor.position, c1 = before['Light pipe'].position;
  const mid = [(c0[0] + c1[0]) / 2, (c0[1] + c1[1]) / 2];
  const r0 = Math.hypot(c0[0] - mid[0], c0[1] - mid[1]), r1 = Math.hypot(after.Sensor.position[0] - mid[0], after.Sensor.position[1] - mid[1]);
  assert(Math.abs(after.Sensor.rotation[2]) > 1 && Math.abs(after.Sensor.rotation[2] - after['Light pipe'].rotation[2]) < 1e-6, 'both turned by the same angle');
  near(r1, r0, 2.5, 'Sensor kept its distance from the group centre');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+KeyZ');
  await settle(150);
  await page.evaluate(() => { const s = window.__dps.store; s.prefs.value = {...s.prefs.value, push: true}; });
});

await check('L locks a part: lock shown, no handle, and pushes go around it', async () => {
  await page.keyboard.press('KeyO');
  await page.keyboard.press('Digit7'); await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});
  await settle(600);
  await t.row('Main PCB').click();
  await page.keyboard.press('KeyL');
  await settle(150);
  let p = await t.parts();
  assert(p['Main PCB'].locked === true, 'locked');
  assert(await t.row('Main PCB').locator('[data-testid=lock][aria-pressed=true]').count() === 1, 'row lock pressed');
  assert(await t.gizmo() === null, 'no handle on a locked part');
  assert(await page.locator('[data-testid=insp-lock]').count() === 1, 'inspector lock button');
  // Drag the display back into the PCB: the PCB must not move.
  await t.row('Display').click();
  await settle(150);
  const pcb = p['Main PCB'].position.join();
  await dragHandle(t, 'ty', 140);
  p = await t.parts();
  assert(p['Main PCB'].position.join() === pcb, 'locked PCB stayed at ' + pcb + ', now ' + p['Main PCB'].position);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+KeyZ');
  await settle(150);
  await t.row('Main PCB').locator('[data-testid=lock]').click();
  assert((await t.parts())['Main PCB'].locked !== true, 'unlocked from the row');
  await page.locator('.viewport-canvas').click({position: {x: 5, y: 300}});
});

let saved;
await check('Ctrl+S saves a .dps file (zip with project.json) and lists it under recent projects', async () => {
  await page.evaluate(() => window.__dps.store.renameVariant(window.__dps.store.project.value.activeVariantId, 'Config A'));
  saved = await t.download(() => page.keyboard.press('Control+KeyS'));
  assert(saved.name.endsWith('.dps'), 'name ' + saved.name);
  const zip = unzipSync(new Uint8Array(saved.bytes));
  const doc = JSON.parse(strFromU8(zip['project.json']));
  assert(doc.format === 'design-packaging-studio' && doc.project.variants[0].parts.length === 10, 'project.json with 10 parts');
  await page.locator('[data-testid=project-menu]').click();
  assert(await page.getByRole('menuitem', {name: /Open recent: Sample device/}).count() === 1, 'recent entry in the Project menu');
  await page.keyboard.press('Escape');
});

await check('Project › Open brings the saved project back after changes', async () => {
  await t.row('Button').click();
  await page.keyboard.press('Delete');
  await t.row('Sensor').click();
  await page.keyboard.press('Delete');
  assert(Object.keys(await t.parts()).length === 8, 'two parts deleted');
  await page.locator('[data-testid=project-menu]').click();
  await t.chooseFile(() => page.getByRole('menuitem', {name: /Open project/}).click(), saved.file);
  await page.waitForFunction(() => window.__dps.store.parts.value.length === 10, null, {timeout: 10000});
  const p = await t.parts();
  assert(p.Button && p.Sensor, 'parts restored');
  await page.waitForFunction(() => document.querySelector('.toast')?.textContent?.includes('Opened'), null, {timeout: 5000}).catch(() => {});
});

await check('configs: duplicate twice, rename, reorder with the tab arrows', async () => {
  const s = () => page.evaluate(() => window.__dps.store.project.value.variants.map(v => v.name));
  await page.getByRole('button', {name: 'Duplicate this config'}).click();
  await page.getByRole('button', {name: 'Duplicate this config'}).click();
  let v = await s();
  assert(v.length === 3, 'three configs: ' + v.join());
  await page.evaluate(() => { const st = window.__dps.store; const vs = st.project.value.variants; st.renameVariant(vs[1].id, 'Config B'); st.renameVariant(vs[2].id, 'Config C'); });
  // C is active: remove its light pipe (the left-most part) so it is the smallest.
  await t.row('Light pipe').click();
  await page.keyboard.press('Delete');
  await t.idle();
  await page.getByRole('button', {name: /Move Config C left/}).first().click();
  await settle(150);
  v = await s();
  assert(v.join() === 'Config A,Config C,Config B', 'reordered: ' + v.join());
});

await check('Compare lists every config and marks the smallest that passes; per-config clearance', async () => {
  await page.locator('[data-testid=compare-open]').click();
  const rows = page.locator('[data-testid=compare-row]');
  await rows.first().waitFor();
  assert(await rows.count() === 3, 'three rows');
  const best = page.locator('[data-testid=compare-row][data-best]');
  const table = async () => (await rows.allInnerTexts()).map(r => r.replace(/\s+/g, ' ')).join('\n') + '\nactive ' + await page.evaluate(() => window.__dps.store.activeVariant.value.name);
  assert(await best.count() === 1 && (await best.innerText()).includes('Config C'), 'C is the smallest passing:\n' + await table());
  // Give Config C (now the second column) a 6 mm clearance: it grows, so A becomes the smallest.
  const vol = async i => rows.nth(i).locator('[data-testid=compare-volume]').innerText();
  const before = await vol(1);
  const f = page.locator('[data-testid=variant-clearance-1]');
  await f.fill('6');
  await f.press('Enter');
  await t.idle();
  await settle(300);
  const after = await vol(1);
  assert(after !== before, `C volume changed (${before} → ${after})`);
  const clr = await page.evaluate(() => window.__dps.store.project.value.variants.map(v => v.clearance ?? null));
  assert(clr[1] === 6 && clr[0] === null, 'clearance stored on C only: ' + JSON.stringify(clr));
  assert((await best.innerText()).includes('Config A'), 'A is now the smallest passing:\n' + await table());
  await t.shot('m4_02_compare.png');
  const csv = await t.download(() => page.locator('[data-testid=compare-csv]').click());
  const lines = csv.bytes.toString('utf8').trim().split(/\r?\n/);
  assert(lines.length === 4 && /Config C/.test(lines[2]), 'CSV header + 3 rows:\n' + lines.join('\n'));
  await page.keyboard.press('Escape');
});

await check('a config\'s clearance is used by its live checks and fits', async () => {
  // C is the active variant: the housing is refitted to leave 6 mm, and pairs of components that
  // were placed 3 mm apart are now reported (they are not moved by a clearance change).
  const issues = await t.issues();
  assert(!issues.some(i => i.kind === 'wall' || i.kind === 'outside'), 'no wall issues: ' + JSON.stringify(issues));
  assert(issues.length > 0 && issues.every(i => i.kind === 'gap' && i.need === 6), 'pairs need 6 mm: ' + JSON.stringify(issues));
  const minGap = await page.locator('[data-testid=min-clearance]').innerText();
  assert(parseFloat(minGap) >= 5.95, 'closest wall ≥ 6 mm: ' + minGap);
});

await t.finish('M4');
