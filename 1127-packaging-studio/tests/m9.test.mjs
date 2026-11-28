// v1.1: STEP sub-assemblies keep their structure in the parts list (nested rows, ×N for repeated
// parts), picking assemblies in the list and the view, range select, select all, the right-click
// menu, deleting several parts with a preview of the body, Undo in the toast, group / ungroup /
// merge, and an assembly that moves as one.
// Usage: npm run build:next && node tests/m9.test.mjs   (needs tests/fixtures/nested.step from tests/gen-fixtures.ts)
import path from 'node:path';
import {unzipSync, strFromU8} from 'fflate';
import {open, assert, near, ROOT, dragHandle} from './helpers.mjs';

const NESTED = path.join(ROOT, 'tests/fixtures/nested.step');
const t = await open('M9');
const {page, settle} = t;
/** A check that leaves no menu or delete preview open behind it. */
const check = async (name, fn) => {
  await t.check(name, fn);
  if (await page.locator('[data-testid=ctx-menu]').count()) await page.keyboard.press('Escape');
  await page.evaluate(() => { window.__dps.store.deletePreview.value = null; });
};
await t.keepBox();
await t.idle();

const count = () => page.evaluate(() => window.__dps.store.parts.value.length);
const sel = () => page.evaluate(() => [...window.__dps.store.selection.value]);
const asms = () => page.evaluate(() => window.__dps.store.assemblies.value);
const all = () => page.evaluate(() => window.__dps.store.parts.value.map(p => ({id: p.id, name: p.name, assembly: p.assembly, proto: p.source?.proto, position: p.position, role: p.role, shape: p.shape})));
const asmRow = name => page.locator('[data-testid=asm-row]', {hasText: name});
const housing = () => page.evaluate(() => window.__dps.store.parts.value.find(p => p.name === 'Housing').shape.params);

// ---------- import ----------
await check('a nested STEP keeps its structure: Drive unit › Motor assy, PCB assy ×2, Battery pack, Fan', async () => {
  const n = await count();
  await t.chooseFile(async () => {
    await page.locator('[data-testid=import-menu]').click();
    await page.getByRole('menuitem', {name: /STEP or STL file/}).click();
  }, NESTED);
  const dlg = page.locator('[data-testid=import-dialog]');
  await dlg.waitFor();
  await dlg.getByRole('radio', {name: 'Sub-assembly', exact: true}).click();
  await page.locator('[data-testid=import-go]').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid=import-dialog]'), null, {timeout: 90000});
  await t.idle();
  assert(await count() === n + 21, 'parts added: ' + (await count() - n));
  const a = await asms();
  assert(JSON.stringify(a.map(x => x.name).sort()) === JSON.stringify(['Drive unit', 'Motor assy', 'PCB assy', 'PCB assy']), 'assemblies: ' + a.map(x => x.name).join(', '));
  const top = a.find(x => !x.parent);
  assert(top?.name === 'Drive unit' && a.filter(x => x.parent === top.id).length === 3, 'Drive unit holds the three sub-assemblies');
  const ps = await all();
  const motor = a.find(x => x.name === 'Motor assy');
  const screws = ps.filter(p => p.name.startsWith('M3 screw'));
  assert(screws.length === 4 && screws.every(p => p.assembly === motor.id), 'four screws in Motor assy');
  assert(new Set(screws.map(p => p.proto)).size === 1, 'the screws are one product: ' + screws.map(p => p.proto).join(' / '));
  for (const name of ['Battery pack', 'Fan']) assert(ps.find(p => p.name === name)?.assembly === top.id, name + ' directly in Drive unit');
});

await check('the list shows the assembly closed, then its sub-assemblies and ×N rows for repeated parts', async () => {
  assert(await page.locator('[data-testid=asm-row]').count() === 1, 'one closed row at first');
  assert(/21/.test(await asmRow('Drive unit').innerText()), 'Drive unit shows its 21 parts');
  await asmRow('Drive unit').locator('[data-testid=twisty]').click();
  assert(await asmRow('Motor assy').count() === 1 && await asmRow('PCB assy').count() === 2, 'sub-assembly rows');
  assert(await t.row('Battery pack').isVisible() && await t.row('Fan').isVisible(), 'loose parts of Drive unit');
  await asmRow('Motor assy').locator('[data-testid=twisty]').click();
  const rep = page.locator('[data-testid=repeat-row]', {hasText: 'M3 screw'});
  assert(await rep.count() === 1 && /×4/.test(await rep.innerText()), 'one ×4 row for the screws');
  await rep.locator('[data-testid=twisty]').click();
  assert(await page.locator('[data-testid=part-row]', {hasText: 'M3 screw'}).count() === 4, 'four screw rows when opened');
  await page.keyboard.press('KeyF');
  await settle(500);
  await t.shot('m9_01_tree.png');
});

// ---------- selection ----------
await check('a click on an assembly row selects all its parts; the inspector shows the group', async () => {
  await asmRow('Motor assy').click();
  assert((await sel()).length === 5, 'five parts');
  const insp = page.locator('[data-testid=asm-inspector]');
  await insp.waitFor();
  assert(await page.locator('[data-testid=asm-name]').inputValue() === 'Motor assy', 'name field');
  assert(await page.locator('[data-testid=asm-rigid]').isChecked(), 'moves as one by default');
});

await check('Shift-click selects a range of rows; Ctrl/Cmd + A selects every component', async () => {
  await asmRow('Motor assy').click();
  await t.row('Battery pack').click({modifiers: ['Shift']});
  assert((await sel()).length === 5 + 7 + 7 + 1, 'Motor assy … Battery pack: ' + (await sel()).length);
  await page.locator('.viewport-canvas').click({position: {x: 20, y: 20}});
  await page.keyboard.press('Control+KeyA');
  const comps = (await all()).filter(p => p.role === 'component').length;
  assert((await sel()).length === comps, `all ${comps} components, got ${(await sel()).length}`);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
});

await check('in the view: a click picks the part itself; a double-click its assembly, the next one the assembly above', async () => {
  await page.evaluate(() => { window.__dps.store.selection.value = []; });
  await page.keyboard.press('Digit5'); await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000}); // top view: a click hits the highest part under the pointer
  await page.keyboard.press('KeyF');
  await settle(600);
  const ps = await all();
  const can = ps.find(p => p.name === 'Motor can');
  const top = [can.position[0], can.position[1], can.position[2] + can.shape.params.z / 2];
  // Off the centre, so the move handle of a selected assembly is not in the way.
  // A point on the can's top that the move handle of the selection does not cover.
  const spot = async () => {
    for (const [dx, dy] of [[6, -6], [-6, 6], [-6, -6], [6, 6], [9, 0], [0, 9], [-9, 0], [0, -9], [3, -9], [-9, 3]]) {
      const s = await t.screen([top[0] + dx, top[1] + dy, top[2]]);
      const ok = await page.evaluate(([x, y, id]) => {
        const vp = window.__dps.viewport;
        return vp.pick(x, y) === id && !(vp.gizmo.root.visible && vp.gizmo.pick(vp.rayAt(x, y)));
      }, [s.x, s.y, can.id]);
      if (ok) return s;
    }
    throw new Error('no clear point on the can');
  };
  const pick = async (mods = []) => {
    // The handle moves to the new selection on the next frames.
    await settle(250);
    const at = await spot();
    await page.mouse.move(at.x, at.y);
    for (const k of mods) await page.keyboard.down(k);
    await page.mouse.down(); await page.mouse.up();
    for (const k of mods) await page.keyboard.up(k);
    await settle(150);
  };
  await pick();
  assert(JSON.stringify(await sel()) === JSON.stringify([can.id]), 'the can on its own: ' + (await sel()).length);
  await pick();
  assert(JSON.stringify(await sel()) === JSON.stringify([can.id]), 'a click on the picked part keeps it');
  const dbl = async () => {
    await settle(250);
    const at = await spot();
    await page.mouse.dblclick(at.x, at.y);
    await settle(200);
  };
  await dbl();
  assert((await sel()).length === 5, 'double-click: Motor assy: ' + (await sel()).length);
  await dbl();
  assert((await sel()).length === 21, 'double-click again: Drive unit: ' + (await sel()).length);
  await dbl();
  assert((await sel()).length === 21, 'at the top it stays: ' + (await sel()).length);
  await pick();
  assert(JSON.stringify(await sel()) === JSON.stringify([can.id]), 'a click inside the selected assembly picks the part');
  // Shift-click adds the part under the pointer (not its assembly).
  const pcb = ps.find(p => p.name === 'PCB 1') ?? ps.filter(p => p.name.startsWith('PCB'))[1];
  const at2 = await t.screen([pcb.position[0] + 8, pcb.position[1], pcb.position[2] + 0.8]);
  assert(await page.evaluate(([x, y]) => window.__dps.viewport.pick(x, y), [at2.x, at2.y]) === pcb.id, 'the point is on the second PCB');
  await page.keyboard.down('Shift');
  await page.mouse.click(at2.x, at2.y);
  await page.keyboard.up('Shift');
  await settle(150);
  assert(JSON.stringify((await sel()).sort()) === JSON.stringify([can.id, pcb.id].sort()), 'Shift-click: the can and that PCB: ' + (await sel()).length);
  await t.shot('m9_02_pick_in_view.png');
  await page.keyboard.press('Digit7'); await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});
  await page.keyboard.press('KeyF');
  await settle(300);
});

// ---------- right-click menu, delete preview, toast Undo ----------
await check('right-click shows the group actions; pointing at Delete previews the body without the parts', async () => {
  const before = await housing();
  const n = await count();
  await asmRow('Motor assy').click({button: 'right'});
  const menu = page.locator('[data-testid=ctx-menu]');
  await menu.waitFor();
  for (const id of ['ctx-rigid', 'ctx-ungroup', 'ctx-merge', 'ctx-delete']) assert(await menu.locator(`[data-testid=${id}]`).count() === 1, id + ' in the menu');
  assert(/Delete 5 parts/.test(await menu.innerText()), 'Delete 5 parts');
  await page.keyboard.press('Escape');
  await menu.waitFor({state: 'detached'});
  // The whole Drive unit: the body goes back to the sample's size.
  await asmRow('Drive unit').click({button: 'right'});
  await menu.waitFor();
  await menu.locator('[data-testid=ctx-delete]').hover();
  const banner = page.locator('[data-testid=delete-banner]');
  await banner.waitFor({timeout: 5000});
  const text = await banner.innerText();
  assert(/Delete 21 parts/.test(text), 'banner: ' + text);
  assert(/Housing .*→.*−/.test(text), 'banner says how the body changes: ' + text);
  assert(await page.evaluate(() => window.__dps.viewport.ghostCount()) === 22, 'red outlines for the 21 parts and grey for the body: ' + await page.evaluate(() => window.__dps.viewport.ghostCount()));
  // The view already shows the refitted body; the project is untouched until Delete is pressed.
  const shown = await page.evaluate(() => window.__dps.store.displayParts.value);
  assert(shown.length === n - 21 && await count() === n, `preview ${shown.length}, project ${await count()}`);
  const ph = shown.find(p => p.name === 'Housing').shape.params;
  assert(ph.y < before.y - 20, `the preview body is smaller: ${before.y} → ${ph.y}`);
  await t.shot('m9_03_delete_preview.png');
  await menu.locator('[data-testid=ctx-delete]').click();
  await t.idle();
  assert(await count() === n - 21, 'deleted');
  assert((await asms()).length === 0, 'the empty assemblies went too');
  near((await housing()).y, ph.y, 0.01, 'the body is what the preview showed');
  assert(await page.evaluate(() => window.__dps.viewport.ghostCount()) === 0, 'outlines gone');
  const toast = page.locator('[data-testid=toast]');
  const tt = await toast.innerText();
  assert(/Deleted 21 parts · Housing now/.test(tt), 'toast: ' + tt);
  await t.shot('m9_04_deleted_toast.png');
  await toast.getByRole('button', {name: 'Undo'}).click();
  await t.idle();
  assert(await count() === n, 'Undo brings them back');
  assert((await asms()).length === 4, 'and the assemblies');
  near((await housing()).y, before.y, 0.01, 'and the body size');
});

await check('Delete in the inspector previews too; Delete key removes several picked parts at once', async () => {
  const n = await count();
  await t.row('Battery pack').click();
  await t.row('Fan').click({modifiers: ['Control']});
  await page.locator('[data-testid=insp-delete]').hover();
  await page.locator('[data-testid=delete-banner]').waitFor({timeout: 5000}).catch(async e => {
    throw new Error(e.message.split('\n')[0] + ' · ' + JSON.stringify(await page.evaluate(() => ({sel: window.__dps.store.selection.value.length, pv: window.__dps.store.deletePreview.value,
      btns: [...document.querySelectorAll('[data-testid=insp-delete]')].map(b => b.textContent + ':' + b.getBoundingClientRect().top)}))));
  });
  await page.mouse.move(5, 5);
  await page.locator('[data-testid=delete-banner]').waitFor({state: 'detached', timeout: 5000});
  await page.keyboard.press('Delete');
  await t.idle();
  assert(await count() === n - 2, 'two deleted');
  await page.keyboard.press('Control+KeyZ');
  await t.idle();
  assert(await count() === n, 'one undo');
});

// ---------- group, ungroup, merge ----------
await check('Ctrl/Cmd + G makes a sub-assembly of the selected parts, Ctrl/Cmd + Shift + G ungroups', async () => {
  const k = (await asms()).length;
  await t.row('Sensor').click();
  await t.row('Display').click({modifiers: ['Control']});
  await page.keyboard.press('Control+KeyG');
  await settle(150);
  const a = await asms();
  assert(a.length === k + 1, 'one more assembly');
  const g = a.at(-1);
  assert(g.name === 'Sub-assembly' && !g.parent, 'top-level "Sub-assembly": ' + JSON.stringify(g));
  await page.keyboard.press('Escape'); // keep the name (its name field opens straight away)
  await settle(100);
  assert(await asmRow('Sub-assembly').count() === 1, 'its row');
  await page.keyboard.press('Control+Shift+KeyG');
  await settle(150);
  assert((await asms()).length === k, 'ungrouped');
  assert((await all()).find(p => p.name === 'Sensor').assembly === undefined, 'Sensor is loose again');
});

await check('Merge joins an assembly into one mesh part (one undo step)', async () => {
  const n = await count();
  await asmRow('Motor assy').click({button: 'right'});
  await page.locator('[data-testid=ctx-merge]').click();
  await page.waitForFunction(n => window.__dps.store.parts.value.length === n - 4, n, {timeout: 10000});
  const m = (await all()).find(p => p.name === 'Motor assy');
  assert(m && m.shape.type === 'mesh' && m.shape.asset.startsWith('merged:'), 'a mesh part named Motor assy');
  near(m.shape.params.z, 40, 0.1, 'spans screws to the can top');
  await page.keyboard.press('Control+KeyZ');
  await t.idle();
  assert(await count() === n && (await asms()).some(a => a.name === 'Motor assy'), 'undo restores the parts and the assembly');
});

// ---------- moving and checking as one ----------
await check('an assembly moves as one, and the gaps inside it are not reported', async () => {
  const motor = (await asms()).find(a => a.name === 'Motor assy');
  const ids = (await all()).filter(p => p.assembly === motor.id).map(p => p.id);
  const inside = issues => issues.filter(i => ids.includes(i.a) && ids.includes(i.b));
  assert(inside(await t.issues()).length === 0, 'no issues between its own parts: ' + JSON.stringify(inside(await t.issues())));
  await asmRow('Motor assy').click();
  await page.evaluate(() => { const s = window.__dps.store; s.prefs.value = {...s.prefs.value, push: false}; });
  const before = Object.fromEntries((await all()).map(p => [p.id, p.position]));
  await dragHandle(t, 'tx', 60);
  await t.idle();
  const after = Object.fromEntries((await all()).map(p => [p.id, p.position]));
  const d = ids.map(id => after[id].map((v, i) => v - before[id][i]));
  assert(Math.abs(d[0][0]) > 2, 'moved: ' + d[0][0]);
  for (const x of d) for (let i = 0; i < 3; i++) near(x[i], d[0][i], 0.01, 'same move for every part');
  await page.keyboard.press('Control+KeyZ');
  await t.idle();
  // Loose: the screws touch the can, so they are reported.
  await page.locator('[data-testid=asm-rigid]').uncheck();
  await page.waitForFunction(ids => window.__dps.checks.value.issues.some(i => ids.includes(i.a) && ids.includes(i.b)), ids, {timeout: 10000});
  assert(/loose/.test(await asmRow('Motor assy').innerText()), 'tagged loose');
  await page.locator('[data-testid=asm-rigid]').check();
  await page.waitForFunction(ids => !window.__dps.checks.value.issues.some(i => ids.includes(i.a) && ids.includes(i.b)), ids, {timeout: 10000});
});

await check('STEP and GLB exports keep the assembly structure', async () => {
  await page.locator('[data-testid=export-open]').click();
  const dlg = page.locator('[data-testid=export-dialog]');
  await dlg.waitFor();
  for (const f of ['step', '3mf', 'stl', 'glb', 'csv', 'json', 'png']) {
    const box = page.locator(`[data-testid=fmt-${f}]`);
    if ((await box.isChecked()) !== ['step', 'glb'].includes(f)) await box.click();
  }
  const out = await t.download(() => page.locator('[data-testid=export-go]').click());
  const zip = unzipSync(new Uint8Array(out.bytes));
  const step = strFromU8(zip[Object.keys(zip).find(n => n.endsWith('.step'))]);
  for (const n of ['Drive unit', 'Motor assy', 'PCB assy', 'Motor can', 'Housing']) assert(step.includes(`PRODUCT('${n}'`), 'STEP product ' + n);
  const nauo = (step.match(/NEXT_ASSEMBLY_USAGE_OCCURRENCE/g) ?? []).length;
  assert(nauo >= 21 + 4, 'placements for every part and assembly: ' + nauo);
  const g = zip[Object.keys(zip).find(n => n.endsWith('.glb'))];
  const len = new DataView(g.buffer, g.byteOffset).getUint32(12, true);
  const gltf = JSON.parse(strFromU8(g.subarray(20, 20 + len)));
  const node = name => gltf.nodes.find(n => n.name === name);
  assert(node('Drive unit')?.children?.length === 5, 'GLB Drive unit node with 5 children: ' + JSON.stringify(node('Drive unit')));
  const motor = node('Motor assy');
  assert(motor?.children?.length === 5 && motor.children.every(i => gltf.nodes[i].mesh !== undefined), 'Motor assy holds its 5 meshes');
  if (await dlg.count()) await page.keyboard.press('Escape');
});

await check('assemblies are kept in the autosave', async () => {
  const k = (await asms()).length;
  await settle(1200);
  await page.reload();
  await page.waitForFunction(() => window.__dps?.viewport);
  await t.idle();
  assert((await asms()).length === k, 'still ' + k);
  assert(await asmRow('Drive unit').count() === 1, 'the row is back');
});

await t.finish('M9');
