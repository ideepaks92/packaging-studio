// v1.2: a part picked on its own inside an assembly moves on its own (the rest stays put), is marked
// moved and is then checked against the rest of its assembly; picking the assembly (list, the
// inspector's path, or a double-click) moves it all. Box select picks parts, not whole assemblies.
// Speed: while files import, bodies stay drafts (one full build once the last file is in), and the
// page never stalls for long.
// Usage: npm run build:next && node tests/m12.test.mjs   (needs tests/fixtures/*.step from tests/gen-fixtures.ts)
import path from 'node:path';
import {open, assert, near, ROOT, dragHandle} from './helpers.mjs';

const FIX = path.join(ROOT, 'tests/fixtures');
const t = await open('M12');
const {page, settle} = t;
await t.keepBox();
await t.idle();

const sel = () => page.evaluate(() => [...window.__dps.store.selection.value]);
const all = () => page.evaluate(() => window.__dps.store.parts.value.map(p => ({id: p.id, name: p.name, assembly: p.assembly, position: p.position, moved: !!p.moved, role: p.role, shape: p.shape})));
const asms = () => page.evaluate(() => window.__dps.store.assemblies.value);
const pushOff = () => page.evaluate(() => { const s = window.__dps.store; s.prefs.value = {...s.prefs.value, push: false}; });
const pushOn = () => page.evaluate(() => { const s = window.__dps.store; s.prefs.value = {...s.prefs.value, push: true}; });

// Watch the jobs sent to the body worker and long tasks on the page.
await page.evaluate(() => {
  window.__jobs = [];
  const orig = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (m, ...rest) {
    if (m && m.style && m.comps) window.__jobs.push({t: performance.now(), quality: m.quality, importing: window.__dps.store.importing.value});
    return orig.call(this, m, ...rest);
  };
  window.__long = [];
  new PerformanceObserver(l => { for (const e of l.getEntries()) window.__long.push(Math.round(e.duration)); }).observe({type: 'longtask'});
});

/** A screen point on the part that the move handle of the selection does not cover. */
const spotOn = async part => {
  const h = part.shape.params;
  for (const [dx, dy] of [[0, 0], [0.3, -0.3], [-0.3, 0.3], [-0.3, -0.3], [0.3, 0.3], [0.4, 0], [0, 0.4], [-0.4, 0], [0, -0.4]]) {
    const s = await t.screen([part.position[0] + dx * (h.x ?? 10), part.position[1] + dy * (h.y ?? 10), part.position[2] + (h.z ?? 0) / 2]);
    const ok = await page.evaluate(([x, y, id]) => {
      const vp = window.__dps.viewport;
      return vp.pick(x, y) === id && !(vp.gizmo.root.visible && vp.gizmo.pick(vp.rayAt(x, y)));
    }, [s.x, s.y, part.id]);
    if (ok) return s;
  }
  throw new Error('no clear point on ' + part.name);
};

const importFiles = async (names, assembly = true) => {
  await page.evaluate(() => {
    if (!document.getElementById('m12-input')) { const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.id = 'm12-input'; document.body.append(i); }
  });
  await page.setInputFiles('#m12-input', names.map(n => path.join(FIX, n)));
  await page.evaluate(() => window.__dps.importFiles([...document.getElementById('m12-input').files]));
  const dlg = page.locator('[data-testid=import-dialog]');
  await dlg.waitFor();
  if (assembly) await dlg.getByRole('radio', {name: /Sub-assembl/}).first().click().catch(() => {});
  await page.locator('[data-testid=import-go]').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid=import-dialog]'), null, {timeout: 110000});
};

await t.check('while four files import, bodies stay drafts; one full build follows; no long stall', async () => {
  // An organic body, so a full build is real work.
  await page.evaluate(() => {
    const s = window.__dps.store;
    const h = s.parts.value.find(p => p.name === 'Housing');
    s.selection.value = [h.id];
  });
  await page.evaluate(() => window.__dps.store.showBodyType('organic'));
  await t.idle();
  assert(await page.evaluate(() => window.__dps.store.parts.value.some(p => p.role === 'body' && p.shape.type === 'organic')), 'an organic body');
  await page.evaluate(() => { window.__jobs = []; window.__long = []; window.__dps.store.selection.value = []; });
  await importFiles(['nested.step', 'stress_flat_120.step', 'assembly.step', 'stress_nested_600.step']);
  await t.idle();
  const jobs = await page.evaluate(() => window.__jobs);
  const during = jobs.filter(j => j.importing);
  assert(during.every(j => j.quality === 'draft'), 'drafts only while importing: ' + JSON.stringify(during.map(j => j.quality)));
  const after = jobs.filter(j => !j.importing && j.quality === 'full');
  assert(after.length >= 1, 'a full build once the files are in: ' + JSON.stringify(jobs.map(j => [j.quality, j.importing])));
  const long = await page.evaluate(() => window.__long);
  const worst = Math.max(0, ...long);
  console.log(`    ${jobs.length} body builds (${during.length} drafts while importing); longest stall ${worst} ms`);
  assert(worst < 1500, 'the page never stalls for 1.5 s: ' + worst);
  // The rest is about moving parts: no generated bodies (an organic body round 750 parts is slow here).
  await page.evaluate(() => {
    const s = window.__dps.store;
    s.deleteParts(s.parts.value.filter(p => p.role === 'body' && (p.shape.type === 'organic' || p.shape.type === 'pebble')).map(p => p.id));
  });
  await t.idle();
});

let motor, can, mates;
await t.check('a click in the view picks one part of an assembly; dragging it moves only that part', async () => {
  const a = await asms();
  motor = a.find(x => x.name === 'Motor assy');
  const ps = await all();
  can = ps.find(p => p.name === 'Motor can' && p.assembly === motor.id);
  mates = ps.filter(p => p.assembly === motor.id && p.id !== can.id);
  assert(can && mates.length === 4, 'the motor can and its four screws');
  await page.evaluate(id => window.__dps.viewport.fit(window.__dps.viewport.bounds([id])), can.id);
  await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});
  await settle(300);
  const at = await spotOn(can);
  await page.mouse.click(at.x, at.y);
  await settle(200);
  assert(JSON.stringify(await sel()) === JSON.stringify([can.id]), 'the can alone: ' + (await sel()).length);
  const path_ = await page.locator('[data-testid=insp-asm-path]').innerText();
  assert(/Drive unit/.test(path_) && /Motor assy/.test(path_), 'the inspector shows where it sits: ' + path_);
  await pushOff();
  const before = Object.fromEntries((await all()).map(p => [p.id, p.position]));
  await dragHandle(t, 'tx', 70);
  await t.idle();
  const after = await all();
  const moved = after.filter(p => p.role === 'component' && before[p.id] && before[p.id].some((v, i) => Math.abs(v - p.position[i]) > 1e-6));
  assert(moved.length === 1 && moved[0].id === can.id, 'only the can moved: ' + moved.map(p => p.name).join(', '));
  assert(after.find(p => p.id === can.id).moved, 'it is marked as moved on its own');
  assert(await t.row('Motor can').locator('[data-testid=row-moved]').count() === 1, 'tagged "moved" in the list');
  assert(/Moved on its own/.test(await page.locator('[data-testid=insp-moved]').innerText()), 'the inspector says its gaps are checked now');
  await t.shot('m12_01_part_moved.png');
});

await t.check('a part moved on its own is checked against the rest of its assembly; undo puts it back', async () => {
  // Back onto the screws: they overlap it now, and that is reported. Gaps among the screws are not.
  const ps = await all();
  const screw = mates[0];
  await page.evaluate(([id, p]) => {
    const s = window.__dps.store;
    s.updatePart(id, 'move part', x => { x.position = p; });
  }, [can.id, ps.find(p => p.id === screw.id).position]);
  await page.waitForFunction(([a, b]) => window.__dps.checks.value.issues.some(i => (i.a === a && b.includes(i.b)) || (i.b === a && b.includes(i.a))), [can.id, mates.map(m => m.id)], {timeout: 40000});
  const issues = await t.issues();
  const ids = mates.map(m => m.id);
  assert(!issues.some(i => ids.includes(i.a) && ids.includes(i.b)), 'no issues between the screws themselves');
  for (let i = 0; i < 2; i++) await page.keyboard.press('Control+KeyZ');
  await t.idle();
  const back = (await all()).find(p => p.id === can.id);
  near(back.position[0], can.position[0], 1e-6, 'back where it was');
  assert(!back.moved, 'no longer marked moved');
  await page.waitForFunction(a => !window.__dps.checks.value.issues.some(i => i.a === a || i.b === a), can.id, {timeout: 20000});
});

await t.check('picking the assembly (the inspector path or a double-click) moves it all; its parts stay one unit for the checks', async () => {
  await page.evaluate(id => { window.__dps.store.selection.value = [id]; }, can.id);
  await settle(200);
  await page.locator('[data-testid=insp-asm-crumb]', {hasText: 'Motor assy'}).click();
  assert((await sel()).length === 5, 'Motor assy from the path: ' + (await sel()).length);
  const before = Object.fromEntries((await all()).map(p => [p.id, p.position]));
  await dragHandle(t, 'tx', 60);
  await t.idle();
  const after = await all();
  const d = [can, ...mates].map(m => after.find(p => p.id === m.id).position.map((v, i) => v - before[m.id][i]));
  assert(Math.abs(d[0][0]) > 2, 'moved: ' + d[0][0]);
  for (const x of d) for (let i = 0; i < 3; i++) near(x[i], d[0][i], 1e-6, 'the same move for every part');
  // Motor assy moved inside Drive unit: its five parts share one mark (one check unit), the rest have none.
  const marks = await page.evaluate(() => window.__dps.store.parts.value.filter(p => p.moved).map(p => [p.id, p.moved]));
  const ids = new Set([can.id, ...mates.map(m => m.id)]);
  assert(marks.length === 5 && marks.every(([id]) => ids.has(id)), 'the five Motor assy parts are marked: ' + marks.length);
  assert(new Set(marks.map(m => m[1])).size === 1, 'with one shared mark');
  const issues = await t.issues();
  assert(!issues.some(i => ids.has(i.a) && ids.has(i.b)), 'no issues among the Motor assy parts');
  await page.keyboard.press('Control+KeyZ');
  await t.idle();
  // A double-click on the can picks Motor assy; another, Drive unit.
  await page.evaluate(() => { window.__dps.store.selection.value = []; });
  await settle(250);
  await page.mouse.dblclick(...Object.values(await spotOn(can)));
  await settle(250);
  assert((await sel()).length === 5, 'double-click: Motor assy: ' + (await sel()).length);
  await page.mouse.dblclick(...Object.values(await spotOn(can)));
  await settle(250);
  assert((await sel()).length === 21, 'again: Drive unit: ' + (await sel()).length);
});

await t.check('box select picks the parts in the box, not their whole assemblies', async () => {
  await page.evaluate(() => { window.__dps.store.selection.value = []; });
  // Zoomed to the whole Drive unit, so the box around the can sits clear of the bars over the view.
  await page.evaluate(id => {
    const s = window.__dps.store, u = s.unitsNow.value.get(id);
    window.__dps.viewport.fit(window.__dps.viewport.bounds(s.parts.value.filter(p => s.unitsNow.value.get(p.id) === u).map(p => p.id)));
  }, can.id);
  await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});
  await settle(200);
  const ps = await all();
  const c = ps.find(p => p.id === can.id);
  const h = c.shape.params;
  const corners = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) corners.push(await t.screen([c.position[0] + sx * (h.x / 2 + 0.5), c.position[1] + sy * (h.y / 2 + 0.5), c.position[2] + sz * (h.z / 2 + 0.5)]));
  const x0 = Math.min(...corners.map(p => p.x)) - 2, x1 = Math.max(...corners.map(p => p.x)) + 2;
  const y0 = Math.min(...corners.map(p => p.y)) - 2, y1 = Math.max(...corners.map(p => p.y)) + 2;
  const clear = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName, [x0, y0]);
  assert(clear === 'CANVAS', 'the box starts on the view: ' + clear);
  await page.keyboard.press('KeyB');
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move((x0 + x1) / 2, (y0 + y1) / 2);
  await page.mouse.move(x1, y1);
  await page.mouse.up();
  await settle(200);
  const s = await sel();
  assert(s.includes(can.id), 'the can is picked');
  assert(s.length < 21, 'not the whole Drive unit: ' + s.length);
  await page.keyboard.press('Escape');
  await pushOn();
});

await t.finish('M12');
