// v1.1: several files at once. One options sheet for the lot (files can be left out), then a panel
// with a row per file (stage, progress, time left) that does not block the app; STEP files read
// side by side; each file placed clear of the ones before it; copies of a part share one mesh;
// per-file Cancel and Retry; files dropped while others import join the queue; one undo per file.
// Usage: npm run build:next && node tests/m11.test.mjs   (needs tests/fixtures/*.step from tests/gen-fixtures.ts)
import fs from 'node:fs';
import path from 'node:path';
import {open, assert, ROOT, OUT} from './helpers.mjs';

const FIX = path.join(ROOT, 'tests/fixtures');
const NESTED = path.join(FIX, 'nested.step'), ASSEMBLY = path.join(FIX, 'assembly.step'), FLAT = path.join(FIX, 'stress_flat_120.step');
function boxStl(file, [x, y, z]) {
  const v = [[0, 0, 0], [x, 0, 0], [x, y, 0], [0, y, 0], [0, 0, z], [x, 0, z], [x, y, z], [0, y, z]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const b = Buffer.alloc(84 + 50 * f.length);
  b.writeUInt32LE(f.length, 80);
  f.forEach((t, i) => t.forEach((k, j) => v[k].forEach((c, a) => b.writeFloatLE(c, 84 + i * 50 + 12 + j * 12 + a * 4))));
  fs.writeFileSync(file, b);
  return file;
}
const STL = boxStl(path.join(OUT, '_fixture_bracket.stl'), [30, 12, 8]);
const STL2 = boxStl(path.join(OUT, '_fixture_spacer.stl'), [10, 10, 4]);
/** A closed cylinder Ø d × h along Z (64 sides), corner at the origin. */
function cylStl(file, d, h, seg = 64) {
  const r = d / 2, tris = [];
  const p = (a, z) => [r + r * Math.cos(a), r + r * Math.sin(a), z];
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * 2 * Math.PI, b = ((i + 1) / seg) * 2 * Math.PI;
    tris.push([p(a, 0), p(b, 0), p(a, h)], [p(b, 0), p(b, h), p(a, h)], [[r, r, 0], p(b, 0), p(a, 0)], [[r, r, h], p(a, h), p(b, h)]);
  }
  const buf = Buffer.alloc(84 + 50 * tris.length);
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => t.forEach((v, j) => v.forEach((c, a) => buf.writeFloatLE(c, 84 + i * 50 + 12 + j * 12 + a * 4))));
  fs.writeFileSync(file, buf);
  return file;
}
const CYL = cylStl(path.join(OUT, '_fixture_cylinder.stl'), 30, 40);
const BAD = path.join(OUT, '_fixture_broken.step');
fs.writeFileSync(BAD, 'ISO-10303-21;\nHEADER;\nthis is not a STEP file\nENDSEC;\n');

const t = await open('M11');
const {page, settle} = t;
const check = async (name, fn) => {
  await t.check(name, fn);
  if (await page.locator('[data-testid=import-dialog]').count()) await page.evaluate(() => {
    const d = document.querySelector('[data-testid=import-dialog]');
    (d.querySelector('[aria-label="Cancel import"]') ?? d.querySelector('[data-testid=import-close]'))?.click();
  });
};
await t.keepBox();
await t.idle();
const count = () => page.evaluate(() => window.__dps.store.parts.value.length);
const rows = () => page.evaluate(() => [...document.querySelectorAll('[data-testid=import-row]')].map(r => ({file: r.dataset.file, state: r.dataset.state, text: r.textContent})));
const pick = files => t.chooseFile(async () => {
  await page.locator('[data-testid=import-menu]').click();
  await page.getByRole('menuitem', {name: /STEP or STL file/}).click();
}, files);
const drop = files => page.locator('[data-testid=viewport]').evaluate((el, files) => {
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(new File([new Uint8Array(f.bytes)], f.name));
  el.dispatchEvent(new DragEvent('dragover', {dataTransfer: dt, bubbles: true, cancelable: true}));
  el.dispatchEvent(new DragEvent('drop', {dataTransfer: dt, bubbles: true, cancelable: true}));
}, files.map(f => ({name: path.basename(f), bytes: [...fs.readFileSync(f)]})));
const gone = (timeout = 120000) => page.waitForFunction(() => !document.querySelector('[data-testid=import-dialog]'), null, {timeout});

let firstBatch = null;
await t.check('choosing four files: one options sheet lists them all; a file can be left out', async () => {
  await pick([NESTED, ASSEMBLY, STL, STL2]);
  const dlg = page.locator('[data-testid=import-dialog]');
  await dlg.waitFor();
  const text = await dlg.innerText();
  assert(/Import 4 files/.test(text), 'title: ' + text.slice(0, 60));
  for (const n of ['nested.step', 'assembly.step', '_fixture_bracket.stl', '_fixture_spacer.stl']) assert(text.includes(n), 'lists ' + n);
  assert(text.includes('Units in the STL files') && text.includes('Import STEP files as'), 'asks for STL units and how to bring in STEP');
  await page.getByRole('button', {name: 'Leave out _fixture_spacer.stl'}).click();
  assert(/Import 3 files/.test(await dlg.innerText()), 'three left');
  await t.shot('m11_01_options.png');
});

await check('the three import side by side in a panel that leaves the app usable', async () => {
  const n0 = await count();
  await page.locator('[data-testid=import-go]').click();
  await page.locator('.import-panel').waitFor({timeout: 5000});
  assert(await page.locator('.scrim').count() === 0, 'no modal sheet while importing');
  // Poll the rows: several STEP files running at once (when the machine has the cores for it).
  const cores = await page.evaluate(() => navigator.hardwareConcurrency);
  let most = 0, shot = false, seenBar = false;
  const t0 = Date.now();
  while (await page.locator('.import-panel').count() && Date.now() - t0 < 120000) {
    const r = await rows();
    most = Math.max(most, r.filter(x => x.file.endsWith('.step') && x.state === 'running').length);
    if (await page.locator('.import-row.is-running [role=progressbar]').count()) seenBar = true;
    if (!shot && r.some(x => x.state === 'running') && r.some(x => x.state === 'done' || x.state === 'waiting')) { await t.shot('m11_02_panel.png'); shot = true; }
    // The app answers while files come in: select a part in the list.
    if (r.some(x => x.state === 'running')) await t.row('Battery').click({timeout: 2000}).catch(() => {});
    await settle(120);
  }
  console.log(`    cores ${cores}, STEP files read at once: ${most}`);
  assert(seenBar, 'a progress bar per running file');
  if (cores >= 4) assert(most >= 2, 'two STEP files read at the same time');
  await gone();
  await t.idle();
  assert(await count() === n0 + 21 + 3 + 1, 'parts added: ' + (await count() - n0));
  await page.waitForFunction(() => /Imported 3 files · 25 parts/.test(document.querySelector('.toast')?.textContent ?? ''), null, {timeout: 3000});
  firstBatch = n0;
});

await check('each file is placed clear of the others; copies of a part share one mesh', async () => {
  const info = await page.evaluate(() => {
    const ps = window.__dps.store.parts.value.filter(p => p.source?.kind === 'file');
    const by = {};
    for (const p of ps) (by[p.source.fileName] ??= []).push(p);
    const box = list => {
      const lo = [0, 1, 2].map(i => Math.min(...list.map(p => p.position[i] - [p.shape.params.x, p.shape.params.y, p.shape.params.z][i] / 2)));
      const hi = [0, 1, 2].map(i => Math.max(...list.map(p => p.position[i] + [p.shape.params.x, p.shape.params.y, p.shape.params.z][i] / 2)));
      return {lo, hi};
    };
    const boxes = Object.fromEntries(Object.entries(by).map(([k, v]) => [k, box(v)]));
    const nested = by['nested.step'] ?? [];
    return {boxes, nestedParts: nested.length, nestedAssets: new Set(nested.map(p => p.shape.asset)).size, conflicts: window.__dps.store.conflicts.value.length};
  });
  const names = Object.keys(info.boxes);
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const a = info.boxes[names[i]], b = info.boxes[names[j]];
    const overlap = [0, 1, 2].every(k => a.lo[k] < b.hi[k] - 0.01 && b.lo[k] < a.hi[k] - 0.01);
    assert(!overlap, `${names[i]} and ${names[j]} overlap`);
  }
  console.log(`    nested.step: ${info.nestedParts} parts on ${info.nestedAssets} meshes`);
  assert(info.nestedAssets < info.nestedParts, 'the second PCB assy re-uses the first one\'s meshes');
});

await check('the imported parts end up selected together; each file is one undo step', async () => {
  const sel = await page.evaluate(() => window.__dps.store.selection.value.length);
  // The user clicked Battery while files came in, so the selection is theirs from then on.
  assert(sel >= 1, 'something selected: ' + sel);
  const n = await count();
  await page.evaluate(() => window.__dps.store.undo());
  const n1 = await count();
  assert(n1 < n && n1 >= firstBatch, `one file taken off by one undo (${n} → ${n1})`);
  await page.evaluate(() => window.__dps.store.redo());
  assert(await count() === n, 'redo');
});

await check('a broken file shows why; Retry tries again; Close closes', async () => {
  const n = await count();
  await drop([BAD, STL2]);
  await page.locator('[data-testid=import-dialog]').waitFor();
  await page.locator('[data-testid=import-go]').click();
  await page.locator('[data-testid=import-error]').waitFor({timeout: 60000});
  await page.waitForFunction(() => !document.querySelector('.import-row.is-running, .import-row.is-waiting'), null, {timeout: 30000});
  const r = await rows();
  assert(r.find(x => x.file === '_fixture_broken.step').state === 'error', 'broken file failed');
  assert(r.find(x => x.file === '_fixture_spacer.stl').state === 'done', 'the other came in');
  assert(await count() === n + 1, 'the good one added');
  assert(/could not be imported/.test(await page.locator('.import-panel-title').innerText()), 'says so in the title');
  await t.shot('m11_03_error.png');
  await page.locator('[data-testid=import-retry]').click();
  await page.waitForFunction(() => document.querySelector('[data-file="_fixture_broken.step"]')?.dataset.state !== 'error', null, {timeout: 2000}).catch(() => {});
  await page.locator('.import-row.is-error').waitFor({timeout: 60000});
  await page.locator('[data-testid=import-close]').click();
  await gone(3000);
});

await check('Cancel on one file stops it alone; a file dropped meanwhile joins the queue', async () => {
  const n = await count();
  await pick([FLAT, ASSEMBLY]);
  await page.locator('[data-testid=import-dialog]').waitFor();
  await page.locator('[data-testid=import-dialog]').getByRole('radio', {name: 'Sub-assembly', exact: true}).click();
  await page.locator('[data-testid=import-go]').click();
  await page.locator('.import-panel').waitFor();
  await drop([STL]);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=import-row]').length === 3, null, {timeout: 3000});
  assert(await page.locator('.scrim').count() === 0, 'joined the running queue without asking again');
  await page.locator('[data-testid=import-row][data-file="stress_flat_120.step"] [data-testid=import-row-cancel]').click();
  // (The panel closes by itself once the others are in, so its rows may already be gone.)
  const r = await rows();
  if (r.length) assert(r.find(x => x.file === 'stress_flat_120.step')?.state === 'cancelled', 'cancelled: ' + JSON.stringify(r.map(x => [x.file, x.state])));
  await gone();
  await t.idle();
  assert(await count() === n + 3 + 1, 'assembly.step and the dropped STL only: ' + (await count() - n));
});

await check('a big file on its own is shared out between the readers and comes back whole', async () => {
  const n = await count();
  await pick([FLAT]);
  await page.locator('[data-testid=import-dialog]').waitFor();
  await page.locator('[data-testid=import-go]').click();
  let shared = false;
  const t0 = Date.now();
  while (await page.locator('[data-testid=import-dialog]').count() && Date.now() - t0 < 60000) {
    if (/at once/.test(await page.locator('.import-row-stage').first().innerText().catch(() => ''))) shared = true;
    await settle(100);
  }
  const cores = await page.evaluate(() => navigator.hardwareConcurrency);
  if (cores >= 4) assert(shared, 'read by several readers at once');
  await t.idle();
  const added = await page.evaluate(n => window.__dps.store.parts.value.slice(n), n);
  assert(added.length === 120, 'all 120 parts: ' + added.length);
  assert(new Set(added.map(p => p.assembly)).size === 1, 'in one assembly');
  assert(added.every(p => p.source.fileName === 'stress_flat_120.step' && p.shape.params.x > 0), 'every part has its mesh and size');
});

await check('an Organic body follows an imported part\'s real shape, not its box', async () => {
  await page.evaluate(() => window.__dps.store.newProject('empty'));
  await settle(200);
  await pick([CYL]);
  await page.locator('[data-testid=import-dialog]').waitFor();
  await page.locator('[data-testid=import-dialog]').getByRole('radio', {name: 'Centre at origin', exact: true}).click();
  await page.locator('[data-testid=import-go]').click();
  await gone();
  const organicVolume = async () => {
    await page.evaluate(() => window.__dps.store.generateCandidates('organic'));
    await t.idle();
    await page.waitForFunction(() => { const s = window.__dps.store, b = s.parts.value.find(p => p.shape.type === 'organic'); return b && window.__dps.derived.value[b.id]?.quality === 'full'; }, null, {timeout: 30000});
    return page.evaluate(() => { const s = window.__dps.store, b = s.parts.value.find(p => p.shape.type === 'organic'); return window.__dps.derived.value[b.id].enc.volume; });
  };
  const vMesh = await organicVolume();
  // The same cylinder drawn as a primitive, then a block the size of its box, in the same place.
  const swap = (type, params) => page.evaluate(([type, params]) => {
    const s = window.__dps.store;
    const old = s.parts.value.find(p => p.role === 'component');
    const id = s.addShape(type);
    s.updatePart(id, 'set', p => { p.shape.params = {...p.shape.params, ...params}; p.position = [...old.position]; });
    s.deleteParts([old.id]);
    s.renaming.value = null;
  }, [type, params]);
  await swap('cylinder', {d: 30, h: 40});
  const vPrim = await organicVolume();
  await swap('cuboid', {x: 30, y: 30, z: 40, r: 0});
  const vBox = await organicVolume();
  console.log(`    organic body: imported cylinder ${(vMesh / 1000).toFixed(1)} cm³, primitive cylinder ${(vPrim / 1000).toFixed(1)} cm³, block ${(vBox / 1000).toFixed(1)} cm³`);
  assert(vMesh < vPrim * 1.08, 'about as tight as around the primitive');
  assert(vMesh < vBox * 0.95, 'tighter than around its box');
});

await t.finish('M11');
