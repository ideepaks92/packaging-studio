// v1.4.1: views. Isometric and dimetric views from the view bar (7, 8), and the projection as a
// choice between Perspective and Orthographic (O switches), kept with the preferences. In
// orthographic, the isometric view shows the three axes at the same scale, and the dimetric view
// shows width and height at the same scale and depth at half.
// Usage: npm run build:next && node tests/m15.test.mjs
import {open, assert, near} from './helpers.mjs';

const t = await open('M15');
const {page, settle} = t;
const check = t.check;
await t.idle();

const cam = () => page.evaluate(() => window.__dps.viewport.cameraInfo());
const still = () => page.waitForFunction(() => !window.__dps.viewport.animating, null, {timeout: 10000});
const checked = () => page.locator('[data-testid=projection] [aria-checked=true]').innerText();
/** On-screen length (px) and angle above the horizontal (degrees) of 100 mm along each axis from the target. */
const axes = async () => {
  const c = await cam();
  const o = await t.screen(c.target);
  return [0, 1, 2].map(async i => {
    const p = [...c.target];
    p[i] += 100;
    const s = await t.screen(p);
    return {len: Math.hypot(s.x - o.x, s.y - o.y), up: Math.atan2(o.y - s.y, s.x - o.x) * 180 / Math.PI};
  }).reduce(async (all, a) => [...await all, await a], Promise.resolve([]));
};

await check('the view bar offers Iso and Dimetric, and the projection as two choices (Perspective at first)', async () => {
  assert(await page.locator('[data-testid=view-iso]').count() === 1 && await page.locator('[data-testid=view-dimetric]').count() === 1, 'both views');
  assert(await checked() === 'Perspective', 'perspective chosen: ' + await checked());
  assert((await cam()).type === 'perspective', 'perspective camera');
});

await check('Orthographic: the camera has no perspective; O switches back and forth', async () => {
  await page.locator('[data-testid=proj-orthographic]').click();
  await settle(200);
  assert((await cam()).type === 'orthographic' && await checked() === 'Orthographic', 'orthographic');
  await page.locator('.viewport-canvas').click({position: {x: 5, y: 5}});
  await page.keyboard.press('KeyO');
  await settle(200);
  assert((await cam()).type === 'perspective' && await checked() === 'Perspective', 'O: perspective');
  await page.keyboard.press('KeyO');
  await settle(200);
  assert((await cam()).type === 'orthographic', 'O: orthographic again');
});

await check('Isometric (7): the three axes at the same scale, 30° either side of horizontal', async () => {
  await page.locator('[data-testid=view-iso]').click();
  await still();
  const d = (await cam()).dir;
  const k = 1 / Math.sqrt(3);
  near(d[0], k, 1e-3, 'dir x'); near(d[1], -k, 1e-3, 'dir y'); near(d[2], k, 1e-3, 'dir z');
  const [x, y, z] = await axes();
  near(y.len / x.len, 1, 0.01, 'Y as long as X');
  near(z.len / x.len, 1, 0.01, 'Z as long as X');
  near(x.up, -30, 0.5, 'X axis 30° below horizontal'); near(y.up, 30, 0.5, 'Y axis 30° above'); near(z.up, 90, 0.5, 'Z straight up');
  await page.keyboard.press('Digit1');
  await still();
  await page.keyboard.press('Digit7');
  await still();
  near((await cam()).dir[2], k, 1e-3, 'key 7 too');
});

await check('Dimetric (8): width and height at the same scale, depth at half (ISO 5456-3)', async () => {
  await page.locator('[data-testid=view-dimetric]').click();
  await still();
  const d = (await cam()).dir;
  near(d[0], 1 / 3, 1e-3, 'dir x'); near(d[1], -Math.sqrt(7) / 3, 1e-3, 'dir y'); near(d[2], 1 / 3, 1e-3, 'dir z');
  const [x, y, z] = await axes();
  near(z.len / x.len, 1, 0.01, 'Z as long as X');
  near(y.len / x.len, 0.5, 0.01, 'Y (depth) half of X');
  near(x.up, -7.2, 0.5, 'X axis about 7° below horizontal'); near(y.up, 41.4, 0.5, 'depth axis at about 41°');
  await t.shot('m15_01_dimetric_orthographic.png');
  await page.keyboard.press('Digit1');
  await still();
  await page.keyboard.press('Digit8');
  await still();
  near((await cam()).dir[1], -Math.sqrt(7) / 3, 1e-3, 'key 8 too');
});

await check('in perspective the views look from the same directions', async () => {
  await page.locator('[data-testid=proj-perspective]').click();
  await settle(200);
  await page.locator('[data-testid=view-iso]').click();
  await still();
  const d = (await cam()).dir;
  assert((await cam()).type === 'perspective', 'perspective');
  near(d[0], 1 / Math.sqrt(3), 1e-3, 'iso dir x'); near(d[2], 1 / Math.sqrt(3), 1e-3, 'iso dir z');
  await t.shot('m15_02_iso_perspective.png');
});

await check('the projection is kept: orthographic again after a reload', async () => {
  await page.locator('[data-testid=proj-orthographic]').click();
  await settle(1200);
  await page.reload();
  await page.waitForFunction(() => window.__dps?.viewport);
  await t.idle();
  assert((await cam()).type === 'orthographic', 'orthographic after reload: ' + (await cam()).type);
  assert(await checked() === 'Orthographic', 'and shown as chosen');
});

await check('the shortcuts list has 7 Isometric and 8 Dimetric', async () => {
  await page.locator('.viewport-canvas').click({position: {x: 5, y: 5}});
  await page.keyboard.press('Shift+Slash');
  await page.getByRole('dialog').waitFor();
  const txt = await page.getByRole('dialog').innerText();
  await page.keyboard.press('Escape');
  assert(/7 Isometric/.test(txt) && /8 Dimetric/.test(txt), 'listed');
});

await t.finish('M15');
