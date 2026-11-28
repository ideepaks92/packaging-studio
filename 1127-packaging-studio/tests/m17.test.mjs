// v1.6.0: scroll zoom as quick as orbiting, "config" instead of "variant" everywhere the user
// reads it (with older projects' automatic names renamed), and the home page built around the
// five things the studio is for, each shown with pictures of the studio itself.
// Usage: npm run build:next && node tests/m17.test.mjs
import {open, assert, near} from './helpers.mjs';

const t = await open('M17');
const {page, settle} = t;
const check = t.check;
await t.idle();

// ---------- scroll zoom ----------
const canvas = await page.locator('.viewport-canvas').boundingBox();
const cx = canvas.x + canvas.width / 2, cy = canvas.y + canvas.height / 2;
const cam = () => page.evaluate(() => window.__dps.viewport.cameraInfo());
/** OrbitControls' own rate for a wheel delta, with the studio's gain (2.5) and zoom speed (1.1). */
const rate = (delta, gain = 2.5) => Math.pow(0.95, 1.1 * Math.abs(delta * gain) / 100);

await check('a mouse-wheel notch zooms about 13 % (OrbitControls alone: 5 %), eased over a few frames', async () => {
  await page.mouse.move(cx, cy);
  const d0 = (await cam()).distance;
  await page.mouse.wheel(0, -100);
  const d1 = (await cam()).distance;
  await settle(500);
  const d2 = (await cam()).distance;
  near(d2 / d0, rate(100), 0.012, 'a notch in');
  assert(d1 / d0 > d2 / d0 + 0.005, `eased, not all at once: ${(d1 / d0).toFixed(3)} then ${(d2 / d0).toFixed(3)}`);
  await page.mouse.wheel(0, 100);
  await settle(500);
  near((await cam()).distance / d0, 1, 0.02, 'a notch out comes back');
});

await check('a trackpad swipe follows the fingers at once, 2.5 times OrbitControls\' rate', async () => {
  const d0 = (await cam()).distance;
  for (let i = 0; i < 25; i++) await page.mouse.wheel(0, 12);
  await settle(80);
  near((await cam()).distance / d0, 1 / rate(300), 0.06, '25 small steps out');
  for (let i = 0; i < 25; i++) await page.mouse.wheel(0, -12);
  await settle(80);
  near((await cam()).distance / d0, 1, 0.04, 'and back');
});

await check('a pinch (Ctrl + wheel) zooms at once; orthographic zoom keeps the same rate', async () => {
  const pinch = dy => page.evaluate(([x, y, dy]) => {
    const c = document.querySelector('.viewport-canvas');
    c.dispatchEvent(new WheelEvent('wheel', {deltaY: dy, ctrlKey: true, clientX: x, clientY: y, bubbles: true, cancelable: true}));
  }, [cx, cy, dy]);
  const d0 = (await cam()).distance;
  await pinch(-10);
  await settle(60); // the controls apply it on the next frame
  near((await cam()).distance / d0, rate(10, 10), 0.01, 'pinch in, no easing');
  await pinch(10);
  await settle(60);
  await page.evaluate(() => window.__dps.viewport.setProjection('orthographic'));
  await settle(200);
  const z0 = (await cam()).zoom;
  await page.mouse.wheel(0, -100);
  await settle(500);
  near((await cam()).zoom / z0, 1 / rate(100), 0.015, 'orthographic notch in');
  await page.evaluate(() => window.__dps.viewport.setProjection('perspective'));
  await settle(200);
});

await check('the wheel handler is cheap (under 0.1 ms an event) and the page does not scroll', async () => {
  const r = await page.evaluate(([x, y]) => {
    const c = document.querySelector('.viewport-canvas');
    let prevented = 0;
    const t0 = performance.now();
    for (let i = 0; i < 300; i++) {
      const e = new WheelEvent('wheel', {deltaY: 3, clientX: x, clientY: y, bubbles: true, cancelable: true});
      c.dispatchEvent(e);
      if (e.defaultPrevented) prevented++;
    }
    return {ms: (performance.now() - t0) / 300, prevented};
  }, [cx, cy]);
  assert(r.ms < 0.1, 'per event: ' + r.ms.toFixed(4) + ' ms');
  assert(r.prevented === 300, 'every wheel event handled by the view: ' + r.prevented);
  await page.keyboard.press('KeyF');
  await settle(500);
});

// ---------- config, not variant ----------
const noVariant = async where => {
  const txt = await page.evaluate(() => document.body.innerText);
  const m = txt.match(/.{0,30}\bvariants?\b.{0,30}/i);
  assert(!m, `${where} says "variant": ${m?.[0]}`);
};

await check('the studio says Config: the bar, the tabs, a duplicate, the inspector, Compare and Export', async () => {
  const bar = await page.locator('footer.variantbar').innerText();
  assert(/^Configs/.test(bar.trim()), 'bar label: ' + bar.slice(0, 40));
  assert(await page.getByRole('tablist', {name: 'Configs'}).count() === 1, 'tab list named Configs');
  const names = () => page.locator('[data-testid=variant-tab]').allInnerTexts();
  const n0 = (await names()).length;
  await page.getByRole('button', {name: 'Duplicate this config'}).click();
  await settle(300);
  const after = await names();
  assert(after.length === n0 + 1 && after.some(n => /Config [B-Z]/.test(n)), 'a new config, named Config B or on: ' + after.join(' | '));
  await noVariant('the studio');
  assert(/Configs/.test(await page.locator('aside, .inspector').last().innerText()), 'Contents lists Configs');
  await page.locator('[data-testid=compare-open]').click();
  await page.locator('[data-testid=compare]').waitFor();
  assert(/Config/.test(await page.locator('[data-testid=compare] th').first().innerText()), 'Compare: first column Config');
  await noVariant('Compare');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+KeyE');
  await page.locator('[data-testid=export-dialog]').waitFor();
  assert(/PNG of every config/.test(await page.locator('[data-testid=export-dialog]').innerText()), 'Export: PNG of every config');
  await noVariant('Export');
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.__dps.store.undo());
  await settle(300);
});

await check('the CSV report heads its first column Config', async () => {
  await page.keyboard.press('Control+KeyE');
  for (const f of ['step', 'csv', 'pdf', 'png', 'pngs', 'json', '3mf', 'stl', 'glb']) {
    const box = page.locator(`[data-testid=fmt-${f}]`);
    if (await box.count() && (await box.isChecked()) !== (f === 'csv')) await box.click();
  }
  const out = await t.download(() => page.locator('[data-testid=export-go]').click());
  const csv = out.bytes.toString('utf8').replace(/^﻿/, '');
  assert(/^"?Config"?[,;]/.test(csv), 'CSV head: ' + csv.slice(0, 60));
  assert(!/variant/i.test(csv), 'no "variant" in the CSV');
  await page.keyboard.press('Escape');
});

await check('a project from before v1.6: its automatic Variant names become Config names; typed names and clashes stay', async () => {
  const names = await page.evaluate(() => {
    const s = window.__dps.store;
    const p = structuredClone(s.project.value);
    const base = p.variants[0];
    const copy = name => ({...structuredClone(base), id: 'v-' + name.replace(/\W/g, ''), name});
    p.variants = [copy('Variant A'), copy('Variant B'), copy('Variant copy'), copy('Battery first'), copy('Variant C'), copy('Config C')];
    p.activeVariantId = p.variants[0].id;
    s.loadProject(p);
    const out = s.project.value.variants.map(v => v.name);
    s.undo();
    return out;
  });
  assert(names.join() === 'Config A,Config B,Config copy,Battery first,Variant C,Config C', 'names: ' + names.join(', '));
});

// ---------- home page ----------
const home = page.locator('[data-testid=home]');
await check('the home page leads with the five value points, in order, each with its own section', async () => {
  await page.locator('[data-testid=brand]').click();
  await home.waitFor();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=home] img.home-shot').length >= 5, null, {timeout: 60000});
  const items = await page.locator('[data-testid=home-values] li').allInnerTexts();
  const want = ['Your CAD, in configs', 'Shapes on the go', 'Parts from the catalog', 'See the packaging', 'Export body and report'];
  assert(items.length === 5 && want.every((w, i) => items[i].includes(w) && items[i].includes(String(i + 1))), 'the five: ' + items.map(s => s.replace(/\s+/g, ' ')).join(' / '));
  assert(/mates/.test(items[0]) && /keep-out/i.test(items[1]) && /library|catalog/i.test(items[2]) && /shrink wrap/.test(items[3]) && /STEP/.test(items[4]) && /PDF/.test(items[4]), 'what each says');
  for (const id of ['configs', 'shapes', 'catalog', 'bodies', 'export']) assert(await page.locator(`[data-testid=home-sec-${id}]`).count() === 1, 'section ' + id);
  // A click on a value point scrolls to its section.
  await home.evaluate(h => { h.style.scrollBehavior = 'auto'; });
  await page.locator('.home-value', {hasText: 'Parts from the catalog'}).click();
  let top = null;
  for (let i = 0; i < 30; i++) { await settle(100); top = await page.locator('[data-testid=home-sec-catalog]').boundingBox(); if (top.y > -10 && top.y < 200) break; }
  assert(top.y > -10 && top.y < 200, 'scrolled to the catalog: ' + top.y);
  await noVariant('the home page');
  await home.evaluate(h => { h.scrollTop = 0; });
});

await check('each section shows the studio itself: clearance and config bar, Add shape and sizes, the Import menu, Export and the report', async () => {
  const pics = await page.evaluate(() => [...document.querySelectorAll('[data-testid=home] img.home-ui')].map(i => ({
    sec: i.closest('section')?.id, inline: i.src.startsWith('data:image/webp;base64,'), w: i.naturalWidth, h: i.naturalHeight, alt: i.alt, ok: i.complete && i.naturalWidth > 0
  })));
  const by = id => pics.filter(p => p.sec === id);
  assert(pics.every(p => p.inline && p.ok), 'every picture inline (WebP) and loaded: ' + JSON.stringify(pics.filter(p => !p.inline || !p.ok)));
  assert(by('configs').some(p => /Can touch/.test(p.alt)) && by('configs').some(p => /config bar/.test(p.alt)), 'configs: clearance panel and config bar');
  assert(by('shapes').some(p => /Add shape menu/.test(p.alt)) && by('shapes').some(p => /Dimensions/.test(p.alt)) && by('shapes').some(p => /Keep-out/.test(p.alt)), 'shapes: menu, sizes, keep-out');
  assert(by('catalog').some(p => /Import menu/.test(p.alt) && /Parts library/.test(p.alt)), 'catalog: the Import menu');
  assert(by('export').some(p => /Export dialog/.test(p.alt)) && by('export').filter(p => /^Study report/.test(p.alt)).length === 2, 'export: dialog and two report pages');
  assert(pics.every(p => p.w >= 500), 'sharp: taken at twice the size shown');
  const total = await page.evaluate(() => [...document.querySelectorAll('[data-testid=home] img.home-ui'), document.querySelector('[data-testid=home-bodies-movie-gif]')]
    .reduce((n, i) => n + i.src.length * 0.75, 0));
  assert(total < 1.4e6, 'small: ' + Math.round(total / 1024) + ' KB');
  await t.shot('m17_01_home_values.png');
});

await check('the body types animation: the phone in the isometric view switching box, shrink wrap, organic and pebble; it can be paused', async () => {
  const g = await page.evaluate(async () => {
    const i = document.querySelector('[data-testid=home-bodies-movie-gif]');
    const b = new Uint8Array(await (await fetch(i.src)).arrayBuffer());
    const delays = [];
    for (let k = 0; k + 5 < b.length; k++) if (b[k] === 0x21 && b[k + 1] === 0xf9 && b[k + 2] === 4) delays.push((b[k + 4] | b[k + 5] << 8) * 10);
    return {inline: i.src.startsWith('data:image/gif;base64,'), bytes: b.length, w: i.naturalWidth, h: i.naturalHeight, delays,
      loops: new TextDecoder().decode(b.subarray(0, 2000)).includes('NETSCAPE2.0'), alt: i.alt, sec: i.closest('section')?.id};
  });
  assert(g.inline && g.sec === 'bodies', 'inline, in the bodies section');
  assert(g.bytes < 700e3 && g.loops, 'small and looping: ' + g.bytes);
  assert(g.delays.filter(d => d >= 1000).length === 4, 'four held frames, one per body type: ' + g.delays.join(','));
  assert(/isometric/.test(g.alt) && /box/.test(g.alt) && /shrink wrap/.test(g.alt) && /organic/.test(g.alt) && /pebble/.test(g.alt), 'described: ' + g.alt);
  for (const k of ['box', 'wrap', 'organic', 'pebble']) assert(/0\.\d{3} L/.test(await page.locator(`[data-testid=home-body-${k}]`).innerText()), k + ' volume beside it');
  const pause = page.locator('[data-testid=home-bodies-movie-pause]');
  await pause.click();
  assert(await pause.getAttribute('aria-pressed') === 'true', 'paused');
  await pause.click();
  await home.evaluate(h => { h.scrollTop = h.querySelector('#bodies').offsetTop - 60; });
  await settle(300);
  await t.shot('m17_02_home_bodies.png');
});

await check('narrow window: the value points and sections stack, nothing wider than the page', async () => {
  await page.setViewportSize({width: 760, height: 900});
  await settle(300);
  const over = await page.evaluate(() => {
    const h = document.querySelector('[data-testid=home]');
    return [...h.querySelectorAll('section, .home-values, img')].filter(e => e.getBoundingClientRect().right > h.clientWidth + 1).map(e => e.className || e.tagName);
  });
  assert(!over.length, 'too wide: ' + over.join(', '));
  const cols = await page.evaluate(() => getComputedStyle(document.querySelector('.home-values')).gridTemplateColumns.split(' ').length);
  assert(cols <= 2, 'value points in ' + cols + ' columns');
  await page.setViewportSize({width: 1440, height: 900});
  await page.keyboard.press('Escape');
});

await t.finish('M17');
