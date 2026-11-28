// v1.4: sub-assemblies made by hand. Select parts, right-click (in the view or the list) and choose
// Make sub-assembly: they move together from then on, and the name can be typed straight away.
// Add to an assembly selected with them, take parts out again, nest whole sub-assemblies, and
// undo each step. Parts that may touch pass through each other while dragging, and on letting go
// the moved part backs out to the nearest face without turning (Alt leaves it inside).
// Usage: npm run build:next && node tests/m14.test.mjs
import {open, assert, near, dragHandle} from './helpers.mjs';

const t = await open('M14');
const {page, settle} = t;
const check = async (name, fn) => {
  await t.check(name, fn);
  if (await page.locator('[data-testid=ctx-menu]').count()) await page.keyboard.press('Escape');
};
await t.keepBox();
await t.idle();

const P = () => t.parts();
const asms = () => page.evaluate(() => window.__dps.store.assemblies.value);
const sel = () => page.evaluate(() => [...window.__dps.store.selection.value]);
const asmRow = name => page.locator('[data-testid=asm-row]', {hasText: name});
const menuItems = () => page.locator('[data-testid=ctx-menu] .menu-item').allInnerTexts();

/** A screen point on the part that nothing else covers. */
const spotOn = async name => {
  const p = (await P())[name];
  const h = p.shape.params;
  for (const [dx, dy] of [[0, 0], [0.25, -0.25], [-0.25, 0.25], [0.3, 0.3], [-0.3, -0.3]]) {
    const s = await t.screen([p.position[0] + dx * (h.x ?? h.d ?? 10), p.position[1] + dy * (h.y ?? h.d ?? 10), p.position[2]]);
    const ok = await page.evaluate(([x, y, id]) => {
      const vp = window.__dps.viewport;
      return vp.pick(x, y) === id && !(vp.gizmo.root.visible && vp.gizmo.pick(vp.rayAt(x, y)));
    }, [s.x, s.y, p.id]);
    if (ok) return s;
  }
  throw new Error('no clear point on ' + name);
};

await check('pick two parts, right-click one in the view: Make sub-assembly, and type its name', async () => {
  await t.row('Button').click();
  await t.row('Sensor').click({modifiers: ['Control']});
  await settle(150);
  const at = await spotOn('Button');
  await page.mouse.click(at.x, at.y, {button: 'right'});
  await page.locator('[data-testid=ctx-menu]').waitFor();
  assert((await menuItems()).some(x => /Make sub-assembly/.test(x)), 'offered: ' + (await menuItems()).join(' | '));
  await page.locator('[data-testid=ctx-group]').click();
  await settle(200);
  const a = (await asms()).at(-1);
  const p = await P();
  assert(a.name === 'Sub-assembly' && !a.parent && a.rigid !== false, 'a new top-level sub-assembly that moves as one: ' + JSON.stringify(a));
  assert(p.Button.assembly === a.id && p.Sensor.assembly === a.id, 'both parts are in it');
  const input = page.locator('[data-testid=rename-input]');
  assert(await input.count() === 1 && await page.evaluate(() => document.activeElement?.dataset?.testid === 'rename-input'), 'its name field is open in the list');
  await input.fill('Front');
  await input.press('Enter');
  await settle(150);
  assert((await asms()).at(-1).name === 'Front', 'renamed');
  assert(await asmRow('Front').count() === 1, 'its row');
  assert((await sel()).length === 2, 'and it is selected');
  await t.shot('m14_01_made.png');
});

await check('the new sub-assembly moves as one, and a double-click on one of its parts picks it again', async () => {
  await page.evaluate(() => { const s = window.__dps.store; s.prefs.value = {...s.prefs.value, push: false}; });
  const before = await P();
  await dragHandle(t, 'tx', 60);
  await t.idle();
  const after = await P();
  const dB = after.Button.position[0] - before.Button.position[0], dS = after.Sensor.position[0] - before.Sensor.position[0];
  assert(Math.abs(dB) > 2, 'moved: ' + dB);
  near(dS, dB, 1e-6, 'by the same amount');
  await page.evaluate(() => { const s = window.__dps.store; s.prefs.value = {...s.prefs.value, push: true}; s.selection.value = []; });
  await settle(250);
  const at = await spotOn('Button');
  await page.mouse.dblclick(at.x, at.y);
  await settle(250);
  const p = await P();
  const s = await sel();
  assert(s.length === 2 && s.includes(p.Button.id) && s.includes(p.Sensor.id), 'Front picked: ' + s.length);
});

await check('one part alone: no Make sub-assembly; Ctrl/Cmd + G says why', async () => {
  await t.row('Speaker').click();
  await t.row('Speaker').click({button: 'right'});
  await page.locator('[data-testid=ctx-menu]').waitFor();
  assert(!(await menuItems()).some(x => /Make sub-assembly/.test(x)), 'not offered for one part');
  await page.keyboard.press('Escape');
  const n = (await asms()).length;
  await page.keyboard.press('Control+KeyG');
  await settle(150);
  assert((await asms()).length === n, 'nothing made');
  assert(/two or more/.test(await page.locator('[data-testid=toast]').innerText().catch(() => '')), 'the message explains');
});

await check('Add to: a sub-assembly picked with another part takes it in', async () => {
  await asmRow('Front').click();
  await t.row('Speaker').click({modifiers: ['Control']});
  await t.row('Speaker').click({button: 'right'});
  await page.locator('[data-testid=ctx-add-to]').click();
  await settle(150);
  const p = await P();
  const power = (await asms()).find(a => a.name === 'Front');
  assert(p.Speaker.assembly === power.id, 'Speaker is in Front');
  assert(await page.locator('[data-testid=asm-row]', {hasText: 'Front'}).locator('.row-count').innerText() === '3', 'Front has 3 parts');
});

await check('Take out of: a part leaves its sub-assembly and moves on its own again', async () => {
  await page.evaluate(() => { const s = window.__dps.store; s.selection.value = [s.parts.value.find(p => p.name === 'Speaker').id]; });
  await settle(150);
  await t.row('Speaker').click({button: 'right'});
  const item = page.locator('[data-testid=ctx-take-out]');
  assert(/Take out of Front/.test(await item.innerText()), await item.innerText());
  await item.click();
  await settle(150);
  assert(!(await P()).Speaker.assembly, 'loose again');
});

await check('a whole sub-assembly and a part make a new one around both (nested)', async () => {
  await asmRow('Front').click();
  await t.row('Display').click({modifiers: ['Control']});
  await page.keyboard.press('Control+KeyG');
  await settle(150);
  await page.keyboard.press('Escape'); // keep the default name
  const a = await asms();
  const outer = a.at(-1), power = a.find(x => x.name === 'Front');
  const p = await P();
  assert(power.parent === outer.id && p.Display.assembly === outer.id && p.Button.assembly === power.id, 'Front inside the new one, with Display: ' + JSON.stringify(a));
  assert(outer.name === 'Sub-assembly', 'default name kept: ' + outer.name);
  // The path in the inspector shows both levels.
  await page.evaluate(() => { const s = window.__dps.store; s.selection.value = [s.parts.value.find(p => p.name === 'Button').id]; });
  await settle(150);
  assert(/Sub-assembly/.test(await page.locator('[data-testid=insp-asm-path]').innerText()) && /Front/.test(await page.locator('[data-testid=insp-asm-path]').innerText()), 'path: ' + await page.locator('[data-testid=insp-asm-path]').innerText());
  await t.shot('m14_02_nested.png');
});

await check('take a whole sub-assembly out of the one holding it, then ungroup that', async () => {
  // Front (Button and Sensor) taken out of the outer one.
  const n = (await asms()).length;
  await asmRow('Front').click({button: 'right'});
  assert(/Take out of Sub-assembly/.test(await page.locator('[data-testid=ctx-take-out]').innerText()), await page.locator('[data-testid=ctx-take-out]').innerText());
  await page.locator('[data-testid=ctx-take-out]').click();
  await settle(150);
  const a = await asms();
  assert(!a.find(x => x.name === 'Front').parent, 'Front is at the top again');
  assert(a.length === n, 'the outer one still holds Display');
  // Display alone is all that is left in it: taking it out is Ungroup.
  await asmRow('Sub-assembly').click({button: 'right'});
  await page.locator('[data-testid=ctx-ungroup]').click();
  await settle(150);
  assert((await asms()).length === n - 1 && !(await P()).Display.assembly, 'it is gone and Display is loose');
});

await check('each step is one undo', async () => {
  const shape = async () => JSON.stringify([(await asms()).map(a => [a.name, a.parent ?? '']), Object.values(await P()).map(p => [p.name, p.assembly ?? ''])]);
  const now = await shape();
  await page.keyboard.press('Control+KeyZ');
  await settle(150);
  assert(await shape() !== now, 'undo changed it');
  await page.keyboard.press('Control+Shift+KeyZ');
  await settle(150);
  assert(await shape() === now, 'redo puts it back');
});

// ---------- may touch: drag through, snap out to the nearest face ----------
/** Gap between the Battery's −Y face and the PCB's +Y face (both boxes, no rotation). */
const yGap = async () => { const p = await P(); return (p.Battery.position[1] - 7) - (p['Main PCB'].position[1] + 0.8); };
/** Drag the Battery's Y arrow towards the PCB by `mm` (screen pixels worked out from the view). */
const dragBattery = async (mm, opts = {}) => {
  const p = (await P()).Battery;
  const a = await t.screen(p.position), b = await t.screen([p.position[0], p.position[1] - 10, p.position[2]]);
  const px = Math.hypot(b.x - a.x, b.y - a.y) / 10;
  await dragHandle(t, 'ty', mm * px, {...opts, dir: [(b.x - a.x) / (px * 10), (b.y - a.y) / (px * 10)]});
};

await check('can touch: dragging the battery into the PCB pushes nothing, and on letting go it sits flush, not turned', async () => {
  await page.evaluate(() => {
    const s = window.__dps.store;
    s.prefs.value = {...s.prefs.value, push: true, snapMove: 0};
    s.selection.value = ['Battery', 'Main PCB'].map(n => s.parts.value.find(p => p.name === n).id);
    s.focusAsm.value = null;
  });
  await settle(150);
  await page.locator('[data-testid=pair-clearance] [role=radio]', {hasText: 'Can touch'}).click();
  await settle(150);
  assert(/nearest face/.test(await page.locator('[data-testid=pair-hint]').innerText()), 'the hint says what letting go does');
  // The battery 1 mm off the PCB's back face, selected on its own.
  await page.evaluate(() => {
    const s = window.__dps.store;
    const pcb = s.parts.value.find(p => p.name === 'Main PCB'), bat = s.parts.value.find(p => p.name === 'Battery');
    s.updatePart(bat.id, 'move part', x => { x.position[1] = pcb.position[1] + 0.8 + 1 + 7; });
    s.selection.value = [bat.id];
  });
  await t.idle();
  await settle(200);
  const before = await P();
  near(await yGap(), 1, 1e-6, 'starts 1 mm off');
  await dragBattery(4, {release: false});
  const mid = await P();
  assert(await yGap() < -2, 'while dragging it goes into the PCB: ' + (await yGap()));
  near(mid['Main PCB'].position[1], before['Main PCB'].position[1], 1e-6, 'the PCB is not pushed');
  await page.mouse.up();
  await settle(200);
  await t.idle();
  const p = await P();
  const g = await yGap();
  assert(g >= -1e-6 && g < 0.01, 'let go: flush on the PCB, ' + g);
  near(p.Battery.position[0], before.Battery.position[0], 1e-6, 'X unchanged');
  near(p.Battery.position[2], before.Battery.position[2], 1e-6, 'Z unchanged');
  assert(JSON.stringify(p.Battery.rotation) === JSON.stringify(before.Battery.rotation), 'not turned');
  near(p['Main PCB'].position[1], before['Main PCB'].position[1], 1e-6, 'the PCB stayed put');
  assert(/Snapped to Main PCB/.test(await page.locator('[data-testid=toast]').innerText().catch(() => '')), 'the message names the part');
  // The move readout shows the net move (1 mm), not the drag.
  const dy = await page.locator('[data-testid=op-y] input').inputValue();
  assert(Math.abs(parseFloat(dy) + 1) < 0.02, 'net move shown: ' + dy);
  await page.waitForFunction(() => !window.__dps.checks.value.issues.some(i => /Battery/.test(i.text) && /Main PCB/.test(i.text)), null, {timeout: 20000});
  await t.shot('m14_03_snapped.png');
});

await check('holding Alt leaves it inside (reported as an overlap), and one undo puts it back', async () => {
  const before = await yGap();
  await dragBattery(3, {modifiers: ['Alt']});
  await t.idle();
  assert(await yGap() < -2, 'left inside: ' + (await yGap()));
  await page.waitForFunction(() => window.__dps.checks.value.issues.some(i => i.kind === 'overlap' && /Battery/.test(i.text) && /may touch, not overlap/.test(i.text)), null, {timeout: 20000});
  await page.keyboard.press('Control+KeyZ');
  await settle(150);
  near(await yGap(), before, 1e-6, 'undo: flush again');
});

await t.finish('M14');
