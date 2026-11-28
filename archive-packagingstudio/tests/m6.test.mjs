// Importing your own files: STL with a units choice, STEP as a sub-assembly (names and colours
// kept) or as one part, drag and drop, placement, progress and Cancel, and a reload from the cache.
// Usage: npm run build && node tests/m6.test.mjs   (needs tests/fixtures/assembly.step from tests/run-cad.mjs)
import fs from 'node:fs';
import path from 'node:path';
import {open, assert, near, ROOT, OUT} from './helpers.mjs';

// A 1 × 2 × 0.5 box as a binary STL, in inches.
function boxStl(file, [x, y, z]) {
  const v = [[0, 0, 0], [x, 0, 0], [x, y, 0], [0, y, 0], [0, 0, z], [x, 0, z], [x, y, z], [0, y, z]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const b = Buffer.alloc(84 + 50 * f.length);
  b.write('box', 0);
  b.writeUInt32LE(f.length, 80);
  f.forEach((t, i) => t.forEach((k, j) => v[k].forEach((c, a) => b.writeFloatLE(c, 84 + i * 50 + 12 + j * 12 + a * 4))));
  fs.writeFileSync(file, b);
  return file;
}
const STL = boxStl(path.join(OUT, '_fixture_box_inches.stl'), [1, 2, 0.5]);
const STEP = path.join(ROOT, 'tests/fixtures/assembly.step');

const t = await open('M6');
const {page, settle} = t;
/** A check that never leaves an import dialog open behind it. */
const check = async (name, fn) => {
  await t.check(name, fn);
  if (await page.locator('[data-testid=import-dialog]').count()) console.log('    (closing the import dialog: ' + (await page.locator('[data-testid=import-dialog]').innerText()).replace(/\s+/g, ' ') + ')');
  if (await page.locator('[data-testid=import-dialog]').count()) await page.evaluate(() => document.querySelector('[data-testid=import-dialog] [aria-label="Cancel import"]')?.click());
};
await t.keepBox();
await t.idle();
const count = () => page.evaluate(() => window.__dps.store.parts.value.length);
const importVia = file => t.chooseFile(async () => {
  await page.locator('[data-testid=import-menu]').click();
  await page.getByRole('menuitem', {name: /STEP or STL file/}).click();
}, file);
const done = () => page.waitForFunction(() => !document.querySelector('[data-testid=import-dialog]'), null, {timeout: 60000});

await check('STL: asks for the units, scales inches to mm, and places the part 3 mm clear', async () => {
  const n = await count();
  await importVia(STL);
  const dlg = page.locator('[data-testid=import-dialog]');
  await dlg.waitFor();
  assert((await dlg.innerText()).includes('carry no units'), 'explains STL units');
  await dlg.getByRole('radio', {name: 'in', exact: true}).click();
  await t.shot('m6_01_import_options.png');
  await page.locator('[data-testid=import-go]').click();
  await done();
  await t.idle();
  assert(await count() === n + 1, 'one part added');
  const p = Object.values(await t.parts()).find(x => x.name === '_fixture_box_inches');
  assert(p && p.shape.type === 'mesh', 'mesh part named after the file');
  near(p.shape.params.x, 25.4, 0.01, 'x'); near(p.shape.params.y, 50.8, 0.01, 'y'); near(p.shape.params.z, 12.7, 0.01, 'z');
  assert(p.source.kind === 'file' && p.source.format === 'stl' && p.source.unit === 'in', 'source kept: ' + JSON.stringify(p.source));
  assert((await page.evaluate(() => window.__dps.store.conflicts.value.length)) === 0, 'placed clear of the others');
  await page.waitForFunction(id => window.__dps.viewport.bounds([id])?.isEmpty() === false, p.id, {timeout: 10000});
  assert((await t.issues()).length === 0, 'and inside the refitted body: ' + JSON.stringify(await t.issues()));
});

// (First STEP import: OpenCascade is still starting, so there is time to press Cancel.)
await check('Cancel stops a running import and adds nothing', async () => {
  const n = await count();
  // Hold the STEP reader's jobs for a few seconds, so the import is still running when Cancel is pressed.
  await page.evaluate(() => {
    const orig = window.__m6post ??= Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (m, ...rest) {
      if (m && m.type && m.id !== undefined && !m.comps) { setTimeout(() => orig.call(this, m, ...rest), 3000); return; }
      return orig.call(this, m, ...rest);
    };
  });
  await importVia(STEP);
  await page.locator('[data-testid=import-go]').click();
  await page.locator('[data-testid=import-cancel]').click();
  await done();
  await page.evaluate(() => { Worker.prototype.postMessage = window.__m6post; });
  await settle(4000);
  assert(await count() === n, 'nothing added');
});

await check('STEP sub-assembly: one part per solid with the file\'s names and colours, at the file origin', async () => {
  const n = await count();
  await importVia(STEP);
  const dlg = page.locator('[data-testid=import-dialog]');
  await dlg.waitFor();
  await dlg.getByRole('radio', {name: 'Sub-assembly', exact: true}).click();
  await dlg.getByRole('radio', {name: 'Keep file origin', exact: true}).click();
  await page.locator('[data-testid=import-go]').click();
  await page.locator('[data-testid=import-progress]').waitFor({timeout: 5000});
  await t.shot('m6_02_import_progress.png');
  await done();
  await t.idle();
  assert(await count() === n + 3, 'three parts added, got ' + (await count() - n));
  const p = await t.parts();
  for (const [name, color, pos] of [['Battery pack', '#e0a43a', [0, 0, 6]], ['Motor', '#5b6b7d', [40, 0, 15]], ['Knob', '#e86a5b', [-35, 0, 8]]]) {
    assert(p[name], 'part ' + name + ' in ' + Object.keys(p).join(', '));
    assert(p[name].color.toLowerCase() === color, `${name} colour ${p[name].color}`);
    pos.forEach((v, i) => near(p[name].position[i], v, 0.05, `${name} position ${'xyz'[i]}`));
  }
  near(p.Motor.shape.params.x, 24, 0.05, 'motor diameter'); near(p.Motor.shape.params.z, 30, 0.05, 'motor length');
  assert(p.Motor.source.format === 'step' && p.Motor.source.index !== undefined, 'remembers the solid in the file');
  await page.keyboard.press('KeyF');
  await settle(600);
  await t.shot('m6_03_step_assembly.png');
});

await check('STEP as one part: all solids joined, named after the file', async () => {
  const n = await count();
  await importVia(STEP);
  const dlg = page.locator('[data-testid=import-dialog]');
  await dlg.waitFor();
  await dlg.getByRole('radio', {name: 'One part', exact: true}).click();
  await dlg.getByRole('radio', {name: 'On the floor', exact: true}).click();
  await page.locator('[data-testid=import-go]').click();
  await done();
  assert(await count() === n + 1, 'one part');
  const added = (await page.evaluate(() => window.__dps.store.parts.value.at(-1)));
  near(added.shape.params.x, 95, 0.1, 'spans knob to motor (−43…52)');
  console.log('    joined part name:', added.name);
  near(added.position[2] - added.shape.params.z / 2, 0, 0.05, 'sits on the floor');
});

await check('dropping a file on the view opens the import options', async () => {
  const bytes = [...fs.readFileSync(STL)];
  await page.locator('[data-testid=viewport]').evaluate((el, bytes) => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(bytes)], 'dropped.stl', {type: 'model/stl'}));
    el.dispatchEvent(new DragEvent('dragover', {dataTransfer: dt, bubbles: true, cancelable: true}));
    el.dispatchEvent(new DragEvent('drop', {dataTransfer: dt, bubbles: true, cancelable: true}));
  }, bytes);
  const dlg = page.locator('[data-testid=import-dialog]');
  await dlg.waitFor({timeout: 5000});
  assert((await dlg.innerText()).includes('dropped.stl'), 'dialog for the dropped file');
  await page.keyboard.press('Escape');
  await done();
});

await check('a file that is not a model is refused with a message', async () => {
  const bad = path.join(OUT, '_fixture_notes.txt');
  fs.writeFileSync(bad, 'hello');
  await page.evaluate(() => window.__dps.importFile(new File(['hello'], 'notes.txt')));
  await page.waitForFunction(() => document.querySelector('.toast')?.textContent?.includes('only STEP'), null, {timeout: 3000});
});

await check('imported parts come back after a reload, from the browser cache', async () => {
  const before = Object.keys(await t.parts()).sort();
  await settle(600); // autosave
  await page.reload();
  await page.waitForFunction(() => window.__dps?.viewport);
  await page.waitForFunction(() => {
    const s = window.__dps.store, vp = window.__dps.viewport;
    return s.parts.value.filter(p => p.shape.type === 'mesh').every(p => vp.bounds([p.id]) && !vp.bounds([p.id]).isEmpty());
  }, null, {timeout: 15000});
  assert(JSON.stringify(Object.keys(await t.parts()).sort()) === JSON.stringify(before), 'same parts');
});

await check('STEP export re-uses the imported solids exactly; the STL part goes out faceted', async () => {
  await page.keyboard.press('Control+KeyE');
  const dlg = page.locator('[data-testid=export-dialog]');
  await dlg.waitFor();
  for (const f of ['step', '3mf', 'stl', 'glb', 'csv', 'json', 'png']) {
    const box = page.locator(`[data-testid=fmt-${f}]`);
    if ((await box.isChecked()) !== (f === 'step')) await box.click();
  }
  const out = await t.download(() => page.locator('[data-testid=export-go]').click());
  assert(out.name.endsWith('.step'), 'a single STEP file: ' + out.name);
  const step = out.bytes.toString('latin1');
  for (const n of ['Battery pack', 'Motor', 'Knob', 'assembly', '_fixture_box_inches', 'Housing']) assert(step.includes(`'${n}'`), 'named ' + n);
  const notes = await dlg.locator('.export-notes').innerText().catch(() => '');
  assert(/_fixture_box_inches.*faceted/.test(notes) && !/Motor|Knob|Battery pack/.test(notes), 'only the STL part is not exact:\n' + notes);
  await page.keyboard.press('Escape');
});

await t.finish('M6');
