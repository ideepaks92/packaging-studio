// Export: the exact check (OpenCascade) and every format: STEP assembly with a true B-spline
// organic body, 3MF, STL (merged or one per part), GLB, CSV / JSON report and a PNG snapshot.
// Usage: npm run build && node tests/m7.test.mjs   (writes RESULTS_M7.json to tests/output/)
import {unzipSync, strFromU8} from 'fflate';
import {open, assert} from './helpers.mjs';

const t = await open('M7');
const {page, settle} = t;
await t.idle(); // the sample shows its organic option
const NAMES = ['Display', 'Main PCB', 'Battery', 'Speaker', 'Sensor', 'Bracket', 'Cable clip', 'Light pipe', 'Button', 'Organic body'];
const dlg = page.locator('[data-testid=export-dialog]');
const check = async (name, fn) => {
  await t.check(name, fn);
  if (await dlg.count()) await page.keyboard.press('Escape');
};
async function choose(formats) {
  for (const f of ['step', '3mf', 'stl', 'glb', 'csv', 'json', 'png']) {
    const box = page.locator(`[data-testid=fmt-${f}]`);
    if ((await box.isChecked()) !== formats.includes(f)) await box.click();
  }
}

await check('Ctrl+E opens Export; the exact check measures every gap with OpenCascade', async () => {
  await page.keyboard.press('Control+KeyE');
  await dlg.waitFor();
  assert((await dlg.innerText()).includes('✓ no issues'), 'live check summary');
  const t0 = Date.now();
  await page.locator('[data-testid=exact-check]').click();
  await page.locator('[data-testid=exact-summary]').waitFor({timeout: 90000});
  const s = await page.locator('[data-testid=exact-summary]').innerText();
  console.log('    exact check:', s, `(${((Date.now() - t0) / 1000).toFixed(1)} s with start-up)`);
  assert(/✓ \d+ gaps OK/.test(s), 'all gaps pass: ' + s);
  await t.shot('m7_01_exact_check.png');
});

await check('Check and export writes a ZIP with STEP, 3MF, STL, GLB, CSV, JSON and PNG', async () => {
  await page.keyboard.press('Control+KeyE');
  await dlg.waitFor();
  await choose(['step', '3mf', 'stl', 'glb', 'csv', 'json', 'png']);
  const out = await t.download(() => page.locator('[data-testid=export-go]').click());
  assert(out.name.endsWith('export.zip'), 'zip: ' + out.name);
  const zip = unzipSync(new Uint8Array(out.bytes));
  const names = Object.keys(zip);
  const pick = ext => names.find(n => n.endsWith(ext));
  for (const ext of ['.step', '.3mf', '.stl', '.glb', 'report.csv', 'report.json', '.png']) assert(pick(ext), `${ext} in ${names.join(', ')}`);
  // STEP: AP214, one named solid per part, the organic body as a B-spline surface.
  const step = strFromU8(zip[pick('.step')]);
  assert(/AUTOMOTIVE_DESIGN/.test(step), 'AP214 schema');
  for (const n of NAMES) assert(step.includes(`'${n}'`), 'STEP names ' + n);
  assert(/B_SPLINE_SURFACE_WITH_KNOTS/.test(step), 'organic body as B-spline');
  assert(/COLOUR_RGB/.test(step), 'colours');
  // 3MF: a zip with the model, one object per part.
  const model = strFromU8(unzipSync(zip[pick('.3mf')])['3D/3dmodel.model']);
  for (const n of NAMES) assert(model.includes(`name="${n}"`), '3MF object ' + n);
  // STL: binary, merged.
  const stl = zip[pick('.stl')];
  const tris = new DataView(stl.buffer, stl.byteOffset).getUint32(80, true);
  assert(stl.length === 84 + 50 * tris && tris > 1000, 'binary STL with ' + tris + ' triangles');
  assert(strFromU8(zip[pick('.glb')].slice(0, 4)) === 'glTF', 'GLB magic');
  assert(zip[pick('.png')][1] === 0x50 && zip[pick('.png')][2] === 0x4e, 'PNG magic');
  const csv = strFromU8(zip[pick('report.csv')]).trim().split(/\r?\n/);
  assert(csv.length === 2 && /Organic body/.test(csv[1]), 'CSV row:\n' + csv.join('\n'));
  const report = JSON.parse(strFromU8(zip[pick('report.json')]));
  assert(report.exactCheck && report.exactCheck.failed === 0 && report.exactCheck.rows.length >= 9, 'JSON has the exact check: ' + JSON.stringify(report).slice(0, 300));
  assert(Array.isArray(report.variants) && report.variants.length === 1, 'one variant in the report');
});

await check('STL can be one file per part', async () => {
  await page.keyboard.press('Control+KeyE');
  await dlg.waitFor();
  await choose(['stl']);
  await page.locator('[data-testid=stl-mode]').selectOption('zip');
  const out = await t.download(() => page.locator('[data-testid=export-go]').click());
  const zip = unzipSync(new Uint8Array(out.bytes));
  const stls = Object.keys(zip).filter(n => n.endsWith('.stl'));
  assert(stls.length === NAMES.length, `${stls.length} STL files: ${stls.join(', ')}`);
});

await check('the exact check reports a gap under the clearance', async () => {
  await page.evaluate(() => { const s = window.__dps.store; s.prefs.value = {...s.prefs.value, push: false}; });
  await page.evaluate(() => { const s = window.__dps.store; const b = s.parts.value.find(p => p.name === 'Battery'); s.updatePart(b.id, 'move', p => { p.position[1] -= 7.2; }); });
  await t.idle();
  await page.keyboard.press('Control+KeyE');
  await dlg.waitFor();
  await page.locator('[data-testid=exact-check]').click();
  await page.locator('[data-testid=exact-summary]').waitFor({timeout: 60000});
  const s = await page.locator('[data-testid=exact-summary]').innerText();
  assert(/^1 of \d+ under the clearance/.test(s), 'one failure: ' + s);
  await dlg.locator('summary', {hasText: 'Measured gaps'}).click();
  const first = await dlg.locator('.exact-table tr').first().innerText();
  assert(/Battery/.test(first) && /Main PCB/.test(first) && /2\.0/.test(first), 'worst gap first: ' + first);
  await t.shot('m7_02_exact_fail.png');
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.__dps.store.undo());
});

await t.finish('M7');
