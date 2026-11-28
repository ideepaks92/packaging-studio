// v1.8.0–1.9.0: the section tools. A section is a plane at any angle: it moves along its cut axis
// (slider, a typed distance, or the move handle's blue arrow), its pivot moves in the plane, and it
// turns with the same rings as a part or by typed tilt angles (0° is square). After a drag the
// matching field takes the cursor. Each part it cuts gets a hatched cut face, a different pattern
// from the parts next to it; bodies get a faint wide hatch behind them. The removed half can't be picked.
// Usage: npm run build:next && node tests/m19.test.mjs
import {open, assert, near, dragHandle} from './helpers.mjs';

const t = await open('M19');
const {page, settle} = t;
const check = t.check;
await t.idle();

const sec = () => page.evaluate(() => window.__dps.section.value);
const info = () => page.evaluate(() => {
  const vp = window.__dps.viewport, i = vp.sectionInfo();
  return {...i, faces: vp.capGroup.children.length, stencils: (() => { let n = 0; vp.scene.traverse(o => { if (o.userData.stencil) n++; }); return n; })()};
});
const clip = () => page.evaluate(() => window.__dps.viewport.clip.map(p => ({n: p.normal.toArray(), c: p.constant})));
const names = () => t.store(s => Object.fromEntries(s.parts.value.map(p => [p.id, p.name])));
/** The plane's normal from its turn (degrees XYZ; local Z). */
const normalOf = ([a, b, c]) => {
  const [x, y, z] = [a, b, c].map(d => d * Math.PI / 180);
  // R = Rx·Ry·Rz applied to (0,0,1): the third column of R.
  return [Math.sin(y), -Math.sin(x) * Math.cos(y), Math.cos(x) * Math.cos(y)];
};
const cutAcross = async axis => {
  await page.locator('[data-testid=section-menu]').click();
  await page.getByRole('menuitem', {name: new RegExp('Cut across ' + axis)}).click();
  await settle(400);
};
const ringDrag = async (h, dist) => {
  const g = await t.gizmo(), ring = await t.handle(h);
  const rx = ring.x - g.center.x, ry = ring.y - g.center.y, L = Math.hypot(rx, ry);
  await dragHandle(t, h, dist, {dir: [-ry / L, rx / L]});
};

await t.store(s => s.openPhoneExample());
await settle(500);
await t.idle();
await page.evaluate(() => document.querySelectorAll('.toast').forEach(x => x.remove()));

await check('Cut across Y removes the half facing the camera and gives the plane the move handle', async () => {
  const dir = await page.evaluate(() => window.__dps.viewport.cameraInfo().dir);
  await cutAcross('Y');
  const s = await sec();
  assert(s && s.axis === 1 && s.rotation.join() === '-90,0,0', 'across Y: ' + JSON.stringify(s));
  assert(s.flip === dir[1] < 0, 'the side towards the camera goes: flip ' + s.flip + ', view ' + dir.join());
  const camSide = await page.evaluate(() => { const vp = window.__dps.viewport; return vp.clip[0].distanceToPoint(vp.camera.position); });
  assert(camSide < 0, 'the camera is on the removed side: ' + camSide);
  assert((await t.gizmo())?.id === '__section__', 'the handle is on the plane');
  const hud = await page.locator('[data-testid=gizmo-hud]').innerText();
  assert(/Section across Y/.test(hud) && /keeps [+−]Y/.test(hud), 'HUD: ' + hud);
  await t.shot('m19_01_cut_y.png');
});

await check('the blue arrow moves the plane along its normal (snapped); Esc puts it back', async () => {
  const s0 = await sec();
  await dragHandle(t, 'tz', 14, {release: false});
  const mid = await sec();
  assert(mid.offset !== s0.offset, 'moves while dragging: ' + mid.offset);
  assert(await page.locator('[data-testid=hud-section-offset]').isVisible(), 'offset in the HUD');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await settle(200);
  assert((await sec()).offset === s0.offset, 'Esc restores: ' + (await sec()).offset);
  await dragHandle(t, 'tz', 14);
  const s1 = await sec();
  assert(s1.offset !== s0.offset && Number.isInteger(s1.offset), 'moved to a whole mm (snap 1 mm): ' + s1.offset);
  assert(s1.origin[0] === s0.origin[0] && s1.origin[2] === s0.origin[2] && s1.rotation.join() === s0.rotation.join(), 'only along the normal: ' + JSON.stringify(s1));
  const typed = await page.locator('[data-testid=section-dist]').inputValue();
  near(+typed, s1.origin[1], 1e-6, 'the Distance field follows');
  const c = await clip();
  near(Math.abs(c[0].c), Math.abs(s1.offset), 1e-6, 'the clip plane moved');
  // As for a part: after the drag the Distance field has the cursor, so a number and Enter set it.
  assert(await page.evaluate(() => document.activeElement?.dataset?.testid) === 'section-dist', 'Distance field focused after the drag');
  await page.keyboard.type('3.5');
  await page.keyboard.press('Enter');
  await settle(150);
  const s2 = await sec();
  near(s2.origin[1], 3.5, 1e-6, 'typed distance');
  near(s2.offset, 3.5, 1e-6, 'the cut is there');
  assert(s2.origin[0] === s1.origin[0] && s2.origin[2] === s1.origin[2], 'moved along Y only');
});

await check('the in-plane arrows move the pivot, not the cut', async () => {
  const s0 = await sec();
  await dragHandle(t, 'tx', 40);
  const s1 = await sec();
  assert(s1.origin[0] !== s0.origin[0], 'pivot moved: ' + JSON.stringify(s1.origin));
  near(s1.offset, s0.offset, 1e-6, 'same cut');
});

await check('the rings turn the plane like a part (15° steps); the cut and hatch follow', async () => {
  const s0 = await sec();
  await ringDrag('rx', 60);
  const s1 = await sec();
  const turned = s1.rotation[0] - s0.rotation[0];
  assert(turned !== 0 && Math.abs(turned % 15) < 1e-6, 'turned in 15° steps: ' + turned);
  assert(s1.axis === null, 'a tilted cut');
  assert(await page.locator('[data-testid=section-panel] .axis-free').isVisible(), 'the panel shows a tilted cut');
  const n = normalOf(s1.rotation), c = (await clip())[0], k = s1.flip ? 1 : -1;
  for (let i = 0; i < 3; i++) near(c.n[i], k * n[i], 1e-6, 'clip normal ' + i);
  near(c.c, -k * (n[0] * s1.origin[0] + n[1] * s1.origin[1] + n[2] * s1.origin[2]), 1e-3, 'through the pivot');
  near(s1.offset, n[0] * s1.origin[0] + n[1] * s1.origin[1] + n[2] * s1.origin[2], 2e-3, 'offset along the new normal');
  assert(/tilted/.test(await page.locator('[data-testid=gizmo-hud]').innerText()), 'HUD says tilted');
  // The ring turned about X: the X tilt shows the angle (0° was square) and has the cursor.
  near(+(await page.locator('[data-testid=section-tilt-a]').inputValue()), turned, 1e-3, 'tilt about X');
  near(+(await page.locator('[data-testid=section-tilt-b]').inputValue()), 0, 1e-3, 'no tilt about Z');
  assert(await page.evaluate(() => document.activeElement?.dataset?.testid) === 'section-tilt-a', 'tilt field focused after the turn');
  await page.keyboard.press('Escape');
  await settle(200);
  await t.shot('m19_02_tilted.png');
});

await check('typed tilt and distance: the angle from square, the distance kept while tilting', async () => {
  const s0 = await sec();
  const a = page.locator('[data-testid=section-tilt-a]');
  await a.fill('30');
  await a.press('Enter');
  await settle(150);
  let s = await sec();
  assert(s.rotation.map(v => Math.round(v * 1000) / 1000).join() === '-60,0,0', 'a Y cut tilted 30° about X: ' + s.rotation.join());
  near(s.origin[1], s0.origin[1], 1e-6, 'distance kept');
  const b = page.locator('[data-testid=section-tilt-b]');
  await b.fill('-20');
  await b.press('Enter');
  await settle(150);
  s = await sec();
  near(+(await a.inputValue()), 30, 1e-3, 'X tilt kept');
  near(+(await b.inputValue()), -20, 1e-3, 'Z tilt typed');
  // The normal: square Y turned 30° about X, then −20° about Z.
  const c = Math.cos, sn = Math.sin, r = Math.PI / 180;
  const ny = [-sn(-20 * r) * c(30 * r), c(-20 * r) * c(30 * r), sn(30 * r)];
  const n = normalOf(s.rotation);
  for (let i = 0; i < 3; i++) near(n[i], ny[i], 2e-4, 'normal ' + i);
  const d = page.locator('[data-testid=section-dist]');
  await d.fill('10');
  await d.press('Enter');
  await settle(150);
  s = await sec();
  near(s.origin[1], 10, 1e-6, 'distance typed');
  near(+(await a.inputValue()), 30, 1e-3, 'tilt kept');
  assert(/Y/.test(await page.locator('[data-testid=gizmo-hud]').innerText()), 'HUD shows the distance along Y');
  await cutAcross('Z');
  s = await sec();
  assert(s.axis === 2 && s.rotation.join() === '0,0,0', 'square to Z: ' + JSON.stringify(s));
  near(+(await a.inputValue()), 0, 1e-6, 'tilt 0');
});

await check('a picked part takes the handle; Handle gives it back to the section', async () => {
  const id = await t.store(s => s.parts.value.find(p => p.role === 'component' && !p.locked && !s.hiddenSet.value.has(p.id)).id);
  await t.store((s, id) => { s.selection.value = [id]; }, id);
  await settle(200);
  for (let i = 0; i < 10 && (await t.gizmo())?.id !== id; i++) await settle(100);
  assert((await t.gizmo())?.id === id, 'the part has the handle');
  const btn = page.locator('[data-testid=section-handle]');
  assert(await btn.getAttribute('aria-pressed') === 'false', 'Handle not on');
  await btn.click();
  await settle(200);
  assert((await t.store(s => s.selection.value.length)) === 0, 'selection cleared');
  assert((await t.gizmo())?.id === '__section__', 'the section has it');
  assert(await btn.getAttribute('aria-pressed') === 'true', 'Handle on');
});

await check('each part the plane cuts gets a hatch, different from the parts next to it', async () => {
  await cutAcross('Y');
  const i = await info(), nm = await names();
  assert(i.hatch && i.cut.length >= 3, 'parts cut: ' + i.cut.map(id => nm[id]).join(', '));
  assert(i.pairs.length >= 2, 'neighbours found: ' + i.pairs.length);
  for (const [a, b] of i.pairs) assert(i.style[a] !== i.style[b], `${nm[a]} and ${nm[b]} differ`);
  assert(new Set(Object.values(i.style)).size >= 2, 'more than one pattern');
  assert(i.faces >= i.cut.length, 'a cut face each (and the body): ' + i.faces);
  await page.keyboard.press('Digit1');
  await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});
  await settle(400);
  await t.shot('m19_03_hatch_front.png');
});

await check('Hatch off draws the cut plain; the setting is kept; snapshots include the hatch', async () => {
  const withHatch = await page.evaluate(() => window.__dps.viewport.capture({scale: 0.5, bg: '#ffffff'}).toDataURL());
  const btn = page.locator('[data-testid=section-hatch]');
  await btn.click();
  await settle(200);
  let i = await info();
  assert(!i.hatch && i.faces === 0 && i.stencils === 0, 'no cut faces: ' + JSON.stringify({h: i.hatch, f: i.faces, s: i.stencils}));
  assert((await t.store(s => s.prefs.value.sectionHatch)) === false, 'kept in prefs');
  const plain = await page.evaluate(() => window.__dps.viewport.capture({scale: 0.5, bg: '#ffffff'}).toDataURL());
  assert(plain !== withHatch, 'the snapshot shows the hatch');
  await btn.click();
  await settle(200);
  i = await info();
  assert(i.hatch && i.faces > 0, 'back on');
});

await check('the removed half cannot be picked', async () => {
  // A part wholly on the removed side: picking where it is finds what's behind the cut instead.
  const target = await page.evaluate(() => {
    const s = window.__dps.store, vp = window.__dps.viewport, pl = vp.clip[0];
    for (const p of s.parts.value) {
      if (p.role !== 'component' || s.hiddenSet.value.has(p.id)) continue;
      const b = vp.bounds([p.id]);
      if (!b || b.isEmpty()) continue;
      const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(i => b.min.clone().set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z));
      if (corners.every(c => pl.distanceToPoint(c) < -0.01)) { const c = b.getCenter(b.min.clone()); return {id: p.id, at: vp.screenOf(c)}; }
    }
    return null;
  });
  assert(target, 'a part on the removed side');
  const cut = await page.evaluate(({x, y}) => window.__dps.viewport.pick(x, y), target.at);
  assert(cut !== target.id, 'not picked with the section on');
  const s = await sec();
  await page.evaluate(() => { window.__dps.section.value = null; });
  await settle(200);
  const whole = await page.evaluate(({x, y}) => window.__dps.viewport.pick(x, y), target.at);
  assert(whole === target.id, 'picked without the section: ' + whole);
  await page.evaluate(s => { window.__dps.section.value = s; }, s);
  await settle(200);
});

await check('Flip keeps the other side; ending the section clears the cut faces', async () => {
  const s0 = await sec(), c0 = (await clip())[0];
  await page.locator('[data-testid=section-flip]').click();
  await settle(200);
  const s1 = await sec(), c1 = (await clip())[0];
  assert(s1.flip === !s0.flip, 'flipped');
  for (let i = 0; i < 3; i++) near(c1.n[i], -c0.n[i], 1e-9, 'normal reversed ' + i);
  assert((await info()).cut.length > 0, 'still cut');
  await page.locator('[data-testid=section-panel]').getByRole('button', {name: 'End section'}).click();
  await settle(200);
  const i = await info();
  assert((await sec()) === null && i.faces === 0 && i.stencils === 0, 'cleared: ' + JSON.stringify({f: i.faces, s: i.stencils}));
  assert(!(await t.gizmo()), 'no handle');
});

await check('dark theme: the phone cut across X, neighbours differ', async () => {
  await t.store(s => { s.prefs.value = {...s.prefs.value, theme: 'dark'}; });
  await cutAcross('X');
  await settle(400);
  const i = await info(), nm = await names();
  assert(i.cut.length >= 3, 'parts cut: ' + i.cut.map(id => nm[id]).join(', '));
  for (const [a, b] of i.pairs) assert(i.style[a] !== i.style[b], `${nm[a]} and ${nm[b]} differ`);
  await page.locator('[data-testid=view-right]').click();
  await page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});
  await settle(500);
  await t.shot('m19_04_phone_dark.png');
  await page.evaluate(() => { window.__dps.section.value = null; const s = window.__dps.store; s.prefs.value = {...s.prefs.value, theme: 'light'}; });
});

await t.finish('M19');
