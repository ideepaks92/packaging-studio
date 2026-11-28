// Rules and checks: per-part clearance, keep-outs, which parts a body encloses, exact sphere /
// cylinder / cone fits, hollow bodies, section cut, body opacity, live checks with the Issues
// list and leader line, and the dimensions card (units, copy, CSV).
// Usage: npm run build && node tests/m5.test.mjs   (writes RESULTS_M5.json and screenshots to tests/output/)
import {open, assert, near} from './helpers.mjs';

const t = await open('M5', {permissions: ['clipboard-read', 'clipboard-write']});
const {page, settle} = t;
await t.keepBox();
await t.idle();
const ids = async () => Object.fromEntries(Object.entries(await t.parts()).map(([n, p]) => [n, p.id]));
const push = on => page.evaluate(on => { const s = window.__dps.store; s.prefs.value = {...s.prefs.value, push: on}; }, on);
const undo = async (n = 1) => { for (let i = 0; i < n; i++) await page.evaluate(() => window.__dps.store.undo()); await t.idle(); };
const id = await ids();

await t.clean('live checks: the fitted sample passes; a part 2.7 mm off is amber, 2 mm off is red', async () => {
  assert((await t.issues()).length === 0, 'sample passes: ' + JSON.stringify(await t.issues()));
  assert((await page.locator('[data-testid=check-status]').innerText()).includes('pass'), 'card says pass');
  await push(false);
  // Battery back face is 9.2 mm behind the PCB; move it 6.5 mm towards it (gap 2.7 mm).
  await t.store((s, id) => s.updatePart(id, 'move', p => { p.position[1] -= 6.5; }), id.Battery);
  let is = (await t.issues()).filter(i => i.kind === 'gap');
  assert(is.length === 1 && is[0].severity === 'warn' && Math.abs(is[0].gap - 2.7) < 0.02, 'amber at 2.7 mm: ' + JSON.stringify(is));
  assert(await t.row('Battery').locator('[data-testid=row-warn]').count() === 1, 'row flagged');
  await t.store((s, id) => s.updatePart(id, 'move', p => { p.position[1] -= 0.7; }), id.Battery);
  is = (await t.issues()).filter(i => i.kind === 'gap');
  assert(is.length === 1 && is[0].severity === 'fail' && Math.abs(is[0].gap - 2.0) < 0.02, 'red at 2.0 mm: ' + JSON.stringify(is));
  assert(await page.locator('[data-testid=issue][data-kind=gap]').count() === 1, 'listed under Issues');
  assert((await page.locator('[data-testid=issue-count]').innerText()).trim() === '1', 'count 1');
});

await t.clean('picking an issue selects the pair, frames it and draws a leader line with the gap', async () => {
  await push(false);
  await t.store((s, id) => s.updatePart(id, 'move', p => { p.position[1] -= 7.2; }), id.Battery);
  await page.locator('[data-testid=issue]').first().click();
  await settle(500);
  const sel = await page.evaluate(() => window.__dps.store.selection.value);
  assert(sel.length === 2 && sel.includes(id.Battery) && sel.includes(id['Main PCB']), 'pair selected');
  const label = page.locator('[data-testid=leader-label]');
  assert(await label.isVisible(), 'leader label shown');
  assert((await label.innerText()).includes('2.0') && (await label.innerText()).includes('3.0'), 'gap and need: ' + await label.innerText());
  await t.shot('m5_01_issue_leader.png');
  await page.keyboard.press('Escape');
  await settle(100);
  assert(await label.count() === 0, 'Esc clears the leader');
});

await t.clean('a part\'s own clearance pushes its neighbours and grows the fitted body', async () => {
  const before = await t.dims();
  const pcbY = (await t.parts())['Main PCB'].position[1];
  await t.row('Battery').click();
  await page.locator('[data-testid=own-clearance]').check();
  const f = page.locator('[data-testid=part-clearance]');
  await f.fill('12');
  await f.press('Enter');
  await t.idle();
  const p = await t.parts();
  assert(p.Battery.clearance === 12, 'stored on the battery');
  near(p['Main PCB'].position[1], pcbY - 2.81, 0.05, 'PCB pushed 2.8 mm to keep 12 mm from the battery');
  const after = await t.dims();
  assert(after[1] > before[1] + 4, `body deeper for the battery's 12 mm (Y ${before[1]} → ${after[1]})`);
  assert((await t.issues()).length === 0, 'still passing: ' + JSON.stringify(await t.issues()));
});

await t.clean('keep-out: added on a part, pushes others clear, counts in the fit; red when entered', async () => {
  await t.row('Speaker').click();
  await page.locator('[data-testid=keepout-add]').click();
  const f = page.locator('[data-testid=keepout-all]');
  await f.fill('10');
  await f.press('Enter');
  await t.idle();
  let p = await t.parts();
  assert(p.Speaker.keepout?.all === 10, 'keep-out 10 mm');
  assert((await page.evaluate(() => window.__dps.store.intrusions.value.length)) === 0, 'neighbours pushed out of it');
  assert((await t.issues()).length === 0, 'passing: ' + JSON.stringify(await t.issues()));
  // The speaker's keep-out box is x 24…76, y −30…−2, z −4…48; the body takes it in.
  const z = await t.dims();
  assert(z[2] > 124, 'body grew down around the keep-out: Z ' + z[2]);
  await t.shot('m5_02_keepout.png');
  // Move the sensor into the keep-out without pushing.
  await push(false);
  await t.store((s, id) => s.updatePart(id, 'move', p => { p.position = [30, -10, 44]; }), id.Sensor);
  const ko = (await t.issues()).filter(i => i.kind === 'keepout');
  assert(ko.length === 1 && ko[0].a === id.Speaker && ko[0].b === id.Sensor && ko[0].severity === 'fail', 'keep-out issue: ' + JSON.stringify(await t.issues()));
  await page.locator('[data-testid=issue][data-kind=keepout]').click();
  await settle(400);
  assert((await page.locator('[data-testid=leader-label]').innerText()).includes('keep-out'), 'leader says keep-out');
  await t.shot('m5_03_keepout_entered.png');
  await page.keyboard.press('Escape');
  await undo();
  await push(true);
  // Per-side mode.
  await t.row('Speaker').click();
  await page.locator('[data-testid=keepout]').getByRole('radio', {name: 'Per side'}).click();
  const side = page.locator('[data-testid=keepout-side-4]');
  await side.fill('25');
  await side.press('Enter');
  await t.idle();
  p = await t.parts();
  assert(p.Speaker.keepout.mode === 'sides' && p.Speaker.keepout.sides[4] === 25, 'per-side values: ' + JSON.stringify(p.Speaker.keepout));
  await page.locator('[data-testid=keepout-remove]').click();
  await t.idle();
  assert(!(await t.parts()).Speaker.keepout, 'removed');
});

await t.clean('a body can enclose only some components; the rest are left out of its fit and checks', async () => {
  const before = await t.dims();
  await t.row('Housing').click();
  await page.locator('[data-testid=encloses-all]').uncheck();
  const item = page.locator('[data-testid=encloses] label', {hasText: 'Light pipe'}).locator('input');
  await item.uncheck();
  await t.idle();
  const after = await t.dims();
  near(after[0], before[0] - 6, 0.05, 'narrower without the light pipe (it set the left side, 6 mm beyond the sensor)');
  const h = (await t.parts()).Housing;
  assert(Array.isArray(h.encloses) && !h.encloses.includes(id['Light pipe']) && h.encloses.length === 8, 'stored list');
  const out = (await t.issues()).filter(i => i.kind === 'outside');
  assert(out.length === 0, 'the light pipe now sticks out, but is not reported: ' + JSON.stringify(out));
  await page.locator('[data-testid=encloses-all]').check();
  await t.idle();
  near((await t.dims())[0], before[0], 0.05, 'all again');
});

async function fitCheck(type, members) {
  const bid = await t.store((s, a) => {
    const id = s.addShape(a.type);
    s.renaming.value = null;
    s.setRole(id, 'body');
    s.updatePart(id, 'fit', p => { p.fit = 'fit'; p.encloses = a.members; });
    return id;
  }, {type, members});
  await t.idle();
  const body = Object.values(await t.parts()).find(p => p.id === bid);
  const own = (await t.issues()).filter(i => i.b === bid);
  assert(own.length === 0, `${type} fitted with no issues: ` + JSON.stringify(own));
  // 1 mm smaller in its main size: now too tight.
  const k = type === 'cone' ? 'd1' : 'd';
  await t.store((s, a) => s.updatePart(a.bid, 'shrink', p => { p.fit = 'off'; p.shape.params[a.k] -= 1; if (a.k === 'd1') p.shape.params.d2 -= 1 * (p.shape.params.d2 / (p.shape.params.d1 + 1)); }), {bid, k});
  const tight = (await t.issues()).filter(i => i.b === bid && i.kind === 'wall');
  assert(tight.length >= 1 && tight.every(i => i.gap > 2 && i.gap < 3), `${type} 1 mm smaller is reported: ` + JSON.stringify(tight));
  await page.evaluate(id => window.__dps.store.deleteParts([id]), bid);
  await t.idle();
  return body;
}

await t.clean('exact fits: a sphere body is the smallest sphere that keeps 3 mm + wall', async () => {
  const b = await fitCheck('sphere', [id.Sensor, id['Light pipe']]);
  // Sensor ball (r 7) at (−60, −16, 20) and the light pipe's top rim (r 3 at z 111): about 98 mm + 2×6.
  assert(b.shape.params.d > 100 && b.shape.params.d < 112, 'diameter ' + b.shape.params.d);
});
await t.clean('exact fits: a cylinder body (axis Z) fits the smallest circle and the height range', async () => {
  const b = await fitCheck('cylinder', [id.Sensor, id['Light pipe']]);
  near(b.shape.params.h, 111 - 13 + 12, 0.05, 'height: z 13…111 plus 6 mm each end');
});
await t.clean('exact fits: a cone body keeps its taper and holds the parts', async () => {
  const b = await fitCheck('cone', [id.Speaker, id.Bracket]);
  const P = b.shape.params;
  assert(P.d2 < P.d1 && P.h > 40, 'a frustum: ' + JSON.stringify(P));
});

await t.clean('hollow body, section cut and body opacity', async () => {
  await t.row('Housing').click();
  await page.locator('[data-testid=inspector]').getByRole('radio', {name: 'Hollow'}).click();
  assert((await t.parts()).Housing.hollow === true, 'hollow');
  await page.keyboard.press('Escape');
  await page.keyboard.press('KeyX');
  await settle(200);
  let cut = await page.evaluate(() => window.__dps.section.value);
  assert(cut && cut.axis === 2, 'X cuts across Z');
  assert(await page.locator('[data-testid=section-panel]').isVisible(), 'section panel');
  const off = page.locator('[data-testid=section-offset]');
  await off.fill('60');
  await off.press('Enter');
  await settle(150);
  cut = await page.evaluate(() => window.__dps.section.value);
  near(cut.offset, 60, 1e-6, 'offset typed');
  await page.locator('[data-testid=section-menu]').click();
  await page.getByRole('menuitem', {name: /Cut across Y/}).click();
  await settle(200);
  assert((await page.evaluate(() => window.__dps.section.value)).axis === 1, 'cut across Y');
  const clip = await page.evaluate(() => window.__dps.viewport.renderer.localClippingEnabled);
  assert(clip, 'clipping on');
  await page.locator('[data-testid=opacity]').evaluate(el => { el.value = '0.5'; el.dispatchEvent(new Event('input', {bubbles: true})); });
  await settle(200);
  near(await page.evaluate(() => window.__dps.store.prefs.value.bodyOpacity), 0.5, 1e-6, 'opacity stored');
  await page.keyboard.press('Digit1'); await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});
  await settle(600);
  await t.shot('m5_04_hollow_section.png');
  await page.keyboard.press('KeyX');
  await settle(100);
  assert(await page.evaluate(() => window.__dps.section.value) === null, 'X again removes the cut');
  await page.locator('[data-testid=opacity]').evaluate(el => { el.value = '0.16'; el.dispatchEvent(new Event('input', {bubbles: true})); });
});

await t.clean('dimensions card: inches, copy and CSV', async () => {
  await page.keyboard.press('Digit7'); await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});
  await page.locator('[data-testid=unit-toggle]').click();
  await settle(100);
  const [x] = await t.dims();
  near(x, 161.2 / 25.4, 0.006, 'X in inches');
  assert((await page.locator('[data-testid=inner-volume]').innerText()).includes('in³'), 'volumes in cubic inches');
  await page.locator('[data-testid=unit-toggle]').click();
  await page.locator('[data-testid=dims-copy]').click();
  await settle(150);
  const text = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '');
  assert(/161\.2/.test(text) && /Inner/i.test(text), 'copied figures:\n' + text);
  const csv = await t.download(() => page.locator('[data-testid=dims-csv]').click());
  const lines = csv.bytes.toString('utf8').trim().split(/\r?\n/);
  assert(lines.length === 2 && /^Config,/.test(lines[0]) && /161\.2/.test(lines[1]), 'CSV:\n' + lines.join('\n'));
});

await t.finish('M5');
