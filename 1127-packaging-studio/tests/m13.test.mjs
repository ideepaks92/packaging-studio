// v1.3: clearance between chosen parts. Select two or more parts (or assemblies) and choose Default,
// Custom (a gap in mm) or Can touch in the inspector or from the right-click menu. Push and the
// checks follow the rule; parts that may touch can sit flush, and going into each other is still
// an overlap. A part lists the gaps set to it, with Remove; rules survive saving and opening.
// Usage: npm run build:next && node tests/m13.test.mjs
import {open, assert, near} from './helpers.mjs';

const t = await open('M13');
const {page, settle} = t;
const check = async (name, fn) => {
  await t.check(name, fn);
  if (await page.locator('[data-testid=ctx-menu]').count()) await page.keyboard.press('Escape');
};
await t.keepBox();
await t.idle();

const P = async () => t.parts();
const rules = () => page.evaluate(() => window.__dps.store.activeVariant.value.pairRules ?? []);
const selectNames = names => page.evaluate(n => {
  const s = window.__dps.store;
  s.selection.value = n.map(x => s.parts.value.find(p => p.name === x).id);
  s.focusAsm.value = null;
}, names);
const mode = () => page.locator('[data-testid=pair-clearance] [role=radio][aria-checked=true]').innerText().catch(() => '');
const choose = label => page.locator('[data-testid=pair-clearance] [role=radio]', {hasText: label}).click();
/** Move a part by its centre, as a typed value would (push included). */
const moveTo = (name, axis, v) => page.evaluate(([name, axis, v]) => {
  const s = window.__dps.store;
  const p = s.parts.value.find(x => x.name === name);
  const from = [...p.position], dir = [0, 0, 0];
  dir[axis] = Math.sign(v - p.position[axis]);
  s.updatePart(p.id, 'move part', x => { x.position[axis] = v; }, undefined, {push: {id: p.id, dir, from}});
}, [name, axis, v]);
const pairIssues = async (a, b) => {
  const p = await P();
  return (await t.issues()).filter(i => (i.a === p[a].id && i.b === p[b].id) || (i.a === p[b].id && i.b === p[a].id));
};
/** Gap between the Battery's −Y face and the PCB's +Y face (both boxes, no rotation). */
const yGap = async () => { const p = await P(); return (p.Battery.position[1] - 7) - (p['Main PCB'].position[1] + 0.8); };
/** Battery centre Y for a given gap to the PCB's back face. */
const atGap = async g => { const p = await P(); return p['Main PCB'].position[1] + 0.8 + g + 7; };
const push = on => page.evaluate(on => { const s = window.__dps.store; s.prefs.value = {...s.prefs.value, push: on}; }, on);

await check('two parts selected: the inspector offers the clearance between them, at the default', async () => {
  await selectNames(['Battery', 'Main PCB']);
  await settle(150);
  const box = page.locator('[data-testid=pair-clearance]');
  await box.waitFor();
  assert((await page.locator('[data-testid=pair-names]').innerText()) === 'Battery ↔ Main PCB', await page.locator('[data-testid=pair-names]').innerText());
  assert(await mode() === 'Default', 'default: ' + await mode());
  assert(/own clearance: 3 mm/.test(await page.locator('[data-testid=pair-hint]').innerText()), 'says the default gap');
  await t.shot('m13_01_pair_default.png');
});

await check('Can touch: the battery can sit flush on the PCB, nothing is pushed or reported', async () => {
  await choose('Can touch');
  await settle(150);
  const r = await rules();
  assert(r.length === 1 && r[0].gap === 0 && r[0].items.length === 2, JSON.stringify(r));
  assert(await mode() === 'Can touch', 'shown as chosen');
  const pcbBefore = (await P())['Main PCB'].position;
  await moveTo('Battery', 1, await atGap(0)); // flush on the PCB's back face
  await t.idle();
  await settle(300);
  const p = await P();
  near(p['Main PCB'].position[1], pcbBefore[1], 1e-6, 'the PCB was not pushed');
  near(await yGap(), 0, 1e-6, 'flush');
  await page.waitForFunction(() => !window.__dps.checks.value.issues.some(i => /Battery and Main PCB|Main PCB and Battery/.test(i.text)), null, {timeout: 20000});
  assert(!(await t.issues()).some(i => /overlap/.test(i.text) && /Battery/.test(i.text) && /PCB/.test(i.text)), 'no overlap reported');
  await t.shot('m13_02_touching.png');
});

await check('the exact check (OpenCascade) agrees: flush passes, 0.5 mm in is an overlap', async () => {
  const dlg = page.locator('[data-testid=export-dialog]');
  const run = async () => {
    await page.keyboard.press('Control+KeyE');
    await dlg.waitFor();
    await page.locator('[data-testid=exact-check]').click();
    await page.locator('[data-testid=exact-summary]').waitFor({timeout: 90000});
    await dlg.locator('summary', {hasText: 'Measured gaps'}).click();
    const row = (await dlg.locator('.exact-table tr', {hasText: 'Battery'}).filter({hasText: 'Main PCB'}).innerText()).replace(/\s+/g, ' ');
    const summary = await page.locator('[data-testid=exact-summary]').innerText();
    await page.keyboard.press('Escape');
    return {row, summary};
  };
  const flush = await run();
  assert(/may touch/.test(flush.row) && !/overlap/.test(flush.row) && /✓/.test(flush.summary), 'flush passes: ' + JSON.stringify(flush));
  await push(false);
  await moveTo('Battery', 1, await atGap(-0.5));
  await t.idle();
  const into = await run();
  assert(/overlap/.test(into.row) && /^1 of/.test(into.summary), 'into each other fails: ' + JSON.stringify(into));
  await page.keyboard.press('Control+KeyZ');
  await push(true);
  await t.idle();
});

await check('parts that may touch are still reported when they go into each other', async () => {
  await push(false); // (with push on, the PCB would simply be pushed clear)
  await moveTo('Battery', 1, await atGap(-0.5));
  await page.waitForFunction(() => window.__dps.checks.value.issues.some(i => i.kind === 'overlap' && /may touch, not overlap/.test(i.text)), null, {timeout: 20000});
  await push(true);
  await page.keyboard.press('Control+KeyZ');
  await t.idle();
});

await check('Custom: a larger gap, kept by push and named in the issue', async () => {
  await selectNames(['Battery', 'Main PCB']);
  await settle(150);
  await choose('Custom');
  await settle(150);
  const field = page.locator('[data-testid=pair-gap]');
  await field.waitFor();
  await field.fill('8');
  await field.press('Enter');
  await t.idle();
  await settle(200);
  const r = await rules();
  assert(r.length === 1 && r[0].gap === 8, 'one rule, 8 mm (replacing the first): ' + JSON.stringify(r));
  assert(await yGap() >= 8 - 1e-6, 'pushed out to 8 mm: ' + (await yGap()));
  assert((await pairIssues('Battery', 'Main PCB')).length === 0, 'no issue at 8 mm');
  // Bring them to 5 mm by hand (no push): under the rule, not under the default 3 mm.
  await push(false);
  await moveTo('Battery', 1, await atGap(5));
  await page.waitForFunction(() => window.__dps.checks.value.issues.some(i => /Battery|Main PCB/.test(i.text) && /need 8, set between them/.test(i.text)), null, {timeout: 20000});
  await push(true);
  await t.shot('m13_03_custom.png');
});

await check('a part lists the gaps set to it, with Remove; Default clears the rule', async () => {
  await selectNames(['Battery']);
  await settle(150);
  const row = page.locator('[data-testid=pair-rule]');
  assert(await row.count() === 1, 'one rule listed');
  assert(/Main PCB/.test(await row.innerText()) && /8 mm/.test(await row.innerText()), await row.innerText());
  await selectNames(['Battery', 'Main PCB']);
  await settle(150);
  await choose('Default');
  await settle(150);
  assert((await rules()).length === 0, 'rule removed');
  await page.waitForFunction(() => window.__dps.checks.value.issues.every(i => !/set between them/.test(i.text)), null, {timeout: 20000});
});

await check('an assembly and a part: the rule covers every part in the assembly, shown on each', async () => {
  await selectNames(['Battery', 'Sensor']);
  await page.evaluate(() => window.__dps.store.groupParts(window.__dps.store.selection.value, 'Power'));
  await settle(150);
  // Loose, so its own parts can be given a gap too.
  await page.evaluate(() => { const s = window.__dps.store; s.setRigid(s.assemblies.value.find(a => a.name === 'Power').id, false); });
  await selectNames(['Battery', 'Sensor', 'Speaker']);
  await settle(150);
  assert((await page.locator('[data-testid=pair-names]').innerText()) === 'Power ↔ Speaker', await page.locator('[data-testid=pair-names]').innerText());
  await choose('Custom');
  await page.locator('[data-testid=pair-gap]').fill('6');
  await page.locator('[data-testid=pair-gap]').press('Enter');
  await t.idle();
  const r = await rules();
  assert(r.length === 1 && r[0].items[0][0].startsWith('a:') && r[0].items[1][0].startsWith('p:'), JSON.stringify(r));
  await selectNames(['Sensor']);
  await settle(150);
  assert(/Speaker/.test(await page.locator('[data-testid=pair-rule]').innerText()) && /via Power/.test(await page.locator('[data-testid=pair-rule]').innerText()), 'Sensor shows it, via Power');
  await selectNames(['Speaker']);
  await settle(150);
  assert(/Power/.test(await page.locator('[data-testid=pair-rule]').innerText()), 'Speaker shows Power');
  await page.locator('[data-testid=pair-rule-remove]').click();
  await settle(150);
  assert((await rules()).length === 0, 'removed from the list');
  await page.keyboard.press('Control+KeyZ');
  await settle(150);
  assert((await rules()).length === 1, 'undo brings it back');
});

await check('one loose assembly selected: the gap between its own parts', async () => {
  await page.evaluate(() => { const s = window.__dps.store; s.selectAssembly(s.assemblies.value.find(a => a.name === 'Power').id); });
  await settle(150);
  assert(await page.locator('[data-testid=asm-inspector]').count() === 1, 'the assembly inspector');
  assert((await page.locator('[data-testid=pair-names]').innerText()) === 'Battery ↔ Sensor', await page.locator('[data-testid=pair-names]').innerText());
});

await check('ungrouping keeps the rule, on the parts that were in the assembly', async () => {
  await page.evaluate(() => { const s = window.__dps.store; s.ungroup(s.assemblies.value.find(a => a.name === 'Power').id); });
  await settle(150);
  const r = await rules();
  const p = await P();
  assert(r.length === 1 && r[0].items[0].length === 2 && r[0].items[0].includes('p:' + p.Battery.id) && r[0].items[0].includes('p:' + p.Sensor.id), JSON.stringify(r));
  const issues = await t.issues();
  assert(!issues.some(i => /need 6/.test(i.text) && /Battery/.test(i.text) && /Sensor/.test(i.text)), 'not between the two former members');
});

await check('the right-click menu opens the choice for the selection', async () => {
  await selectNames(['Display', 'Button']);
  await settle(150);
  await t.row('Display').click({button: 'right'});
  await page.locator('[data-testid=ctx-pair-clearance]').click();
  await settle(300);
  assert(await page.evaluate(() => !!document.activeElement?.closest('[data-testid=pair-clearance]')), 'focus is on the choice');
});

await check('rules are saved with the project and tidied on opening', async () => {
  const back = await page.evaluate(() => {
    const s = window.__dps.store;
    const p = structuredClone(s.project.value);
    const v = p.variants.find(x => x.id === p.activeVariantId);
    v.pairRules.push({id: 'bad', items: [['p:missing'], ['p:' + v.parts[3].id]], gap: 2}, {id: 'junk', items: 'x', gap: -1});
    s.loadProject(p);
    return s.activeVariant.value.pairRules;
  });
  assert(back.length === 1 && back[0].gap === 6, 'the good rule kept, the broken ones dropped: ' + JSON.stringify(back));
  const report = await page.evaluate(() => window.__dps.store.activeVariant.value.pairRules.length);
  assert(report === 1, 'still there');
});

await t.finish('M13');
