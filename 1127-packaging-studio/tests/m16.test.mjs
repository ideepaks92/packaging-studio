// v1.5.0: the logo and favicon, the home page (made from the 10-part phone example, never from the
// project on screen), the phone example itself, snapshots of the view (copy, PNG, every config),
// the study report (PDF) and the shrink wrap body type.
// Usage: npm run build:next && node tests/m16.test.mjs
import {unzipSync} from 'fflate';
import {open, assert} from './helpers.mjs';

const t = await open('M16');
const {page, settle} = t;
const check = t.check;
await t.idle();

const home = page.locator('[data-testid=home]');
const project = () => page.evaluate(() => JSON.stringify(window.__dps.store.project.value));
/** Width, height and the alpha of the top-left pixel of a PNG (by data or object URL, or bytes). */
const png = src => page.evaluate(async src => {
  const url = typeof src === 'string' ? src : URL.createObjectURL(new Blob([new Uint8Array(src)], {type: 'image/png'}));
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const x = c.getContext('2d');
  x.drawImage(img, 0, 0);
  return {w: img.naturalWidth, h: img.naturalHeight, alpha: x.getImageData(1, 1, 1, 1).data[3]};
}, src);
const pngSize = b => ({w: b.readUInt32BE(16), h: b.readUInt32BE(20), png: b.subarray(1, 4).toString() === 'PNG'});
// The clipboard: record what is written to it (headless Chromium has no real one).
await page.evaluate(() => {
  window.__clip = [];
  Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {write: async items => {
    for (const it of items) for (const type of it.types) { const b = await it.getType(type); window.__clip.push({type, size: b.size, bytes: [...new Uint8Array(await b.arrayBuffer())]}); }
  }}});
});

// ---------- logo, favicon and home page ----------
await check('the favicon and the top-left logo are the blocks mark', async () => {
  const href = await page.evaluate(() => document.querySelector('link[rel=icon]')?.getAttribute('href') ?? '');
  assert(href.startsWith('data:image/svg+xml,'), 'an SVG favicon: ' + href.slice(0, 40));
  const svg = decodeURIComponent(href.slice('data:image/svg+xml,'.length));
  assert((svg.match(/<path/g) ?? []).length >= 6, 'several blocks: ' + (svg.match(/<path/g) ?? []).length);
  const brand = page.locator('[data-testid=brand]');
  assert(await brand.locator('svg').count() === 1, 'the mark in the top bar');
  assert(/Design Packaging Studio/.test(await brand.innerText()), 'with the name');
});

let before = '', heroMs = 0;
await check('the logo opens the home page; its pictures are made from the phone example, not from the project on screen', async () => {
  before = await project();
  const c0 = Date.now();
  await page.locator('[data-testid=brand]').click();
  await home.waitFor();
  await page.waitForFunction(() => { const i = document.querySelector('[data-testid=home-hero-gif]'); return i?.complete && i.naturalWidth > 0; }, null, {timeout: 5000});
  heroMs = Date.now() - c0;
  console.log(`    hero animation showing ${heroMs} ms after the click`);
  assert(/Fit every part/.test(await home.locator('h1').innerText()), 'headline');
  const t0 = Date.now();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=home] img.home-shot').length >= 5, null, {timeout: 60000});
  console.log(`    home pictures ready in ${Date.now() - t0} ms`);
  assert(await project() === before, 'the project on screen is untouched');
  const name = await page.evaluate(() => window.__dps.store.project.value.name);
  assert(name !== 'Phone example', 'still the user\'s project: ' + name);
  for (const k of ['box', 'wrap', 'organic', 'pebble']) {
    const txt = await page.locator(`[data-testid=home-body-${k}]`).innerText();
    assert(/0\.\d{3} L/.test(txt), `${k} volume: ${txt}`);
    if (k !== 'box') assert(/−\d+% vs box/.test(txt), `${k} against the box: ${txt}`);
  }
  assert(/New/.test(await page.locator('[data-testid=home-body-wrap]').innerText()), 'shrink wrap marked new');
  const issue = await page.locator('[data-testid=home-issue]').innerText();
  assert(/Battery/.test(issue) && /Charging coil/.test(issue) && /0\.3 mm/.test(issue), 'the slim config\'s issue: ' + issue);
  assert(/0\.3 mm/.test(await page.locator('.home-gap').innerText()), 'gap marked on the picture');
  const rows = page.locator('[data-testid=home-compare] tbody tr');
  assert(await rows.count() === 3, '3 configs compared');
  assert(await page.locator('[data-testid=home-compare] tr.is-best').count() === 1, 'one smallest passing');
  assert(/1 issue/.test(await rows.nth(2).innerText()), 'slim fails: ' + await rows.nth(2).innerText());
  await t.shot('m16_01_home.png');
  await home.evaluate(h => { h.style.scrollBehavior = 'auto'; h.scrollTop = h.querySelector('#export').offsetTop - 60; });
  await settle(200);
  await t.shot('m16_02_home_export.png');
});

await check('the hero is the screen recording as a GIF inside the file: showing at once, looping, and it can be paused', async () => {
  assert(heroMs < 1500, 'showing within 1.5 s of the click: ' + heroMs);
  const g = await page.evaluate(async () => {
    const i = document.querySelector('[data-testid=home-hero-gif]');
    const b = new Uint8Array(await (await fetch(i.src)).arrayBuffer());
    let frames = 0;
    for (let k = 0; k + 1 < b.length; k++) if (b[k] === 0x21 && b[k + 1] === 0xf9) frames++; // graphic control blocks, one a frame
    return {inline: i.src.startsWith('data:image/gif;base64,'), bytes: b.length, w: i.naturalWidth, h: i.naturalHeight, frames,
      loops: new TextDecoder().decode(b.subarray(0, 2000)).includes('NETSCAPE2.0'), alt: i.alt};
  });
  assert(g.inline, 'inline in the file, nothing to fetch');
  assert(g.bytes < 2.2e6, 'small: ' + g.bytes + ' bytes');
  assert(g.w === 600 && g.h === 399 && g.frames > 200 && g.loops, 'a looping 600 × 399 animation: ' + JSON.stringify({...g, alt: undefined}));
  assert(/phone example/.test(g.alt), 'described for screen readers');
  await home.evaluate(h => { h.scrollTop = 0; });
  await settle(300);
  const hero = page.locator('[data-testid=home-hero]');
  const pause = page.locator('[data-testid=home-hero-pause]');
  // The picture inside the rounded corners (their edge pixels can differ by a shade between paints).
  const box = await hero.boundingBox();
  const shotIn = () => page.screenshot({clip: {x: box.x + 12, y: box.y + 12, width: box.width - 24, height: box.height - 24}});
  assert(await pause.getAttribute('aria-label') === 'Pause the animation', 'playing at first');
  const a = await shotIn();
  await settle(900);
  assert(Buffer.compare(a, await shotIn()) !== 0, 'moving');
  await pause.click();
  await settle(450); // the button's fade
  const p1 = await shotIn();
  await settle(1200);
  assert(Buffer.compare(p1, await shotIn()) === 0, 'held on one frame');
  assert(await pause.getAttribute('aria-label') === 'Play the animation' && await pause.getAttribute('aria-pressed') === 'true', 'the button says Play');
  await pause.click();
  await settle(900);
  assert(Buffer.compare(p1, await shotIn()) !== 0, 'moving again');
  assert(/10\s+components[^]*shrink wrap[^]*checks pass/.test(await page.locator('.home-hero-stats').innerText()), 'figures under it: ' + await page.locator('.home-hero-stats').innerText());
});

await check('Esc closes the home page; the logo opens it again (pictures kept, the hero held when motion is reduced); Open the studio closes it', async () => {
  await page.keyboard.press('Escape');
  await settle(100);
  assert(!(await home.count()), 'closed');
  await page.emulateMedia({reducedMotion: 'reduce'});
  await page.locator('[data-testid=brand]').click();
  await home.waitFor();
  assert(await page.locator('[data-testid=home] img.home-shot').count() >= 5, 'pictures straight away');
  assert(await page.locator('[data-testid=home-hero-pause]').getAttribute('aria-pressed') === 'true', 'with reduced motion, the hero starts held');
  await page.emulateMedia({reducedMotion: null});
  await page.locator('[data-testid=home-open]').click();
  await settle(100);
  assert(!(await home.count()), 'closed by Open the studio');
  assert(await project() === before, 'project still untouched');
});

await check('Try the phone example opens 3 configs of 10 parts with the shrink wrap body; Undo goes back', async () => {
  await page.locator('[data-testid=brand]').click();
  await home.waitFor();
  await page.locator('[data-testid=home-phone]').click();
  await settle(200);
  assert(!(await home.count()), 'home closed');
  const p = await page.evaluate(() => {
    const s = window.__dps.store;
    const v = s.project.value.variants;
    return {name: s.project.value.name, variants: v.map(x => x.name), comps: v.map(x => x.parts.filter(p => p.role === 'component').length),
      shown: s.displayParts.value.filter(p => p.role === 'body' && !s.hiddenSet.value.has(p.id)).map(p => p.shape.type)};
  });
  assert(p.name === 'Phone example' && p.variants.join() === 'Baseline,Bigger battery,Slim', 'the example: ' + JSON.stringify(p));
  assert(p.comps.every(n => n === 10), '10 parts each: ' + p.comps);
  assert(p.shown.join() === 'wrap', 'shrink wrap shown: ' + p.shown);
  const toast = page.locator('[data-testid=toast]', {hasText: 'phone example'});
  assert(await toast.isVisible(), 'told, with Undo');
  await t.idle();
  await settle(300);
  await t.shot('m16_03_phone_example.png');
  await toast.locator('button', {hasText: 'Undo'}).click();
  await settle(200);
  assert(await project() === before, 'back to the project as it was');
  await page.locator('[data-testid=project-menu]').click();
  await page.locator('[data-testid=menu-phone]').click();
  await settle(200);
  assert(await page.evaluate(() => window.__dps.store.project.value.name) === 'Phone example', 'also from the Project menu');
  await t.idle();
});

// ---------- snapshots ----------
await check('Snapshot shows exactly what is copied: the view at 2×, with the caption and axes', async () => {
  await page.locator('[data-testid=view-iso]').click();
  await settle(600);
  await page.locator('[data-testid=snapshot-open]').click();
  const img = page.locator('[data-testid=snap-preview]');
  await img.waitFor();
  const meta = await page.locator('[data-testid=snap-meta]').innerText();
  const css = await page.evaluate(() => window.__dps.viewport.cssSize());
  const s = await png(await img.getAttribute('src'));
  assert(s.w === Math.round(css.w * 2), `twice the view's width: ${s.w} vs ${css.w}`);
  assert(s.h > Math.round(css.h * 2), `the view's height plus the caption strip: ${s.h} vs ${css.h}`);
  assert(meta.includes(`${s.w} × ${s.h} px`) && /Isometric/.test(meta), 'size and view named: ' + meta);
  await t.shot('m16_04_snapshot_dialog.png');
  await page.locator('[data-testid=snap-caption]').click();
  await settle(150);
  const s2 = await png(await img.getAttribute('src'));
  assert(s2.h === Math.round(css.h * 2) && s2.w === s.w, `no caption strip: ${s2.w}×${s2.h}`);
  assert(s2.alpha === 255, 'white background');
  await page.locator('[data-testid=snapshot-dialog] button', {hasText: 'Transparent'}).click();
  await settle(150);
  const s3 = await png(await img.getAttribute('src'));
  assert(s3.alpha === 0, 'transparent background: ' + s3.alpha);
  await page.locator('[data-testid=snapshot-dialog] button', {hasText: 'White'}).click();
  await page.locator('[data-testid=snap-caption]').click();
  await settle(150);
});

await check('Copy to clipboard puts that PNG on the clipboard and closes the dialog', async () => {
  const want = await png(await page.locator('[data-testid=snap-preview]').getAttribute('src'));
  await page.locator('[data-testid=snap-copy]').click();
  await page.waitForFunction(() => window.__clip.length === 1, null, {timeout: 10000});
  const c = await page.evaluate(() => window.__clip[0]);
  const b = Buffer.from(c.bytes);
  assert(c.type === 'image/png' && pngSize(b).png, 'a PNG: ' + c.type);
  const got = pngSize(b);
  assert(got.w === want.w && got.h === want.h, `same as the preview: ${got.w}×${got.h} vs ${want.w}×${want.h}`);
  assert(!(await page.locator('[data-testid=snapshot-dialog]').count()), 'dialog closed');
  assert(await page.locator('[data-testid=toast]', {hasText: 'Copied the view'}).isVisible(), 'told');
});

await check('Ctrl/Cmd+C in the view copies it straight away, at the view and orientation of that instant', async () => {
  await page.locator('[data-testid=view-front]').click();
  await settle(600);
  await page.locator('.viewport-canvas').click({position: {x: 8, y: 300}});
  await page.keyboard.press('Control+KeyC');
  await page.waitForFunction(() => window.__clip.length === 2, null, {timeout: 10000});
  const c = await page.evaluate(() => window.__clip[1]);
  assert(c.type === 'image/png' && c.size > 10000, 'a picture: ' + c.size);
  assert(await page.evaluate(() => window.__dps.viewport.viewName()) === 'front', 'front view');
});

await check('Every config: one ZIP with a PNG per config from the same view; the view and config come back', async () => {
  await page.locator('[data-testid=view-iso]').click();
  await settle(600);
  const cam0 = await page.evaluate(() => window.__dps.viewport.cameraInfo());
  const v0 = await page.evaluate(() => window.__dps.store.project.value.activeVariantId);
  await page.locator('[data-testid=snapshot-open]').click();
  const t0 = Date.now();
  const out = await t.download(() => page.locator('[data-testid=snap-each]').click());
  console.log(`    3 configs pictured in ${Date.now() - t0} ms`);
  assert(out.name === 'Phone example views.zip', 'name: ' + out.name);
  const files = unzipSync(new Uint8Array(out.bytes));
  const names = Object.keys(files).sort();
  assert(names.length === 3 && names.every(n => n.endsWith('.png')), 'three PNGs: ' + names);
  assert(names.some(n => n.includes('Slim')) && names.some(n => n.includes('Bigger battery')), 'named by config: ' + names);
  const sizes = names.map(n => pngSize(Buffer.from(files[n])));
  assert(sizes.every(s => s.png && s.w === sizes[0].w && s.h === sizes[0].h), 'same size: ' + JSON.stringify(sizes));
  const cam1 = await page.evaluate(() => window.__dps.viewport.cameraInfo());
  assert(cam1.dir.every((x, i) => Math.abs(x - cam0.dir[i]) < 1e-3) && cam1.target.every((x, i) => Math.abs(x - cam0.target[i]) < 0.5) && Math.abs(cam1.distance - cam0.distance) < 0.5, 'the camera did not move');
  assert(await page.evaluate(() => window.__dps.store.project.value.activeVariantId) === v0, 'back on the first variant');
  await page.keyboard.press('Escape');
});

// ---------- study report ----------
const pdfText = b => b.toString('latin1');
await check('Project › Download study report: a PDF with a summary page and a page per config', async () => {
  await page.locator('[data-testid=project-menu]').click();
  const out = await t.download(() => page.locator('[data-testid=menu-report]').click());
  assert(out.name === 'Phone example study report.pdf', 'name: ' + out.name);
  const s = pdfText(out.bytes);
  assert(s.startsWith('%PDF-1.') && s.trimEnd().endsWith('%%EOF'), 'a PDF');
  assert((s.match(/\/Type \/Page\b/g) ?? []).length === 4, 'four pages: ' + (s.match(/\/Type \/Page\b/g) ?? []).length);
  assert((s.match(/\/Subtype \/Image/g) ?? []).length >= 3, 'pictures of the configs');
  // The cross-reference table points at each object.
  const xref = Number(s.match(/startxref\s+(\d+)/)[1]);
  assert(s.slice(xref, xref + 4) === 'xref', 'startxref points at the table');
  const offs = [...s.slice(xref).matchAll(/^(\d{10}) 00000 n/gm)].map(m => Number(m[1]));
  assert(offs.length > 8 && offs.every((o, i) => s.slice(o).startsWith(`${i + 1} 0 obj`)), 'every object where the table says');
  assert(/Phone example/.test(s.match(/\/Title <([0-9A-F]+)>/i) ? Buffer.from(s.match(/\/Title <([0-9A-F]+)>/i)[1].slice(4), 'hex').swap16().toString('utf16le') : ''), 'titled');
});

await check('Export dialog: Study report (PDF) and PNG of every config go in the ZIP', async () => {
  await page.keyboard.press('Control+KeyE');
  const dlg = page.locator('[data-testid=export-dialog]');
  await dlg.waitFor();
  for (const f of ['step', 'csv']) if (await page.locator(`[data-testid=fmt-${f}]`).isChecked()) await page.locator(`[data-testid=fmt-${f}]`).click();
  for (const f of ['pdf', 'pngs']) await page.locator(`[data-testid=fmt-${f}]`).click();
  const out = await t.download(() => page.locator('[data-testid=export-go]').click());
  const names = Object.keys(unzipSync(new Uint8Array(out.bytes))).sort();
  assert(names.filter(n => n.endsWith('.png')).length === 3 && names.some(n => n.endsWith('study report.pdf')), 'files: ' + names);
  await page.keyboard.press('Escape');
});

// ---------- shrink wrap ----------
await check('shrink wrap: between organic and box in size, holds every part, in the switch and the inspector', async () => {
  const r = await page.evaluate(() => {
    const d = window.__dps;
    const parts = d.store.displayParts.value;
    const by = t => parts.find(p => p.role === 'body' && p.shape.type === t);
    const e = t => d.derived.value[by(t).id]?.enc;
    return {wrap: e('wrap')?.volume, organic: e('organic')?.volume, ok: e('wrap')?.ok, fallback: e('wrap')?.fallback, box: by('cuboid').shape.params};
  });
  const box = r.box.x * r.box.y * r.box.z;
  assert(r.ok && r.fallback === 0, 'built as asked and holds the parts: ' + JSON.stringify(r));
  assert(r.wrap < box * 0.75, `well under the box: ${(r.wrap / 1e6).toFixed(3)} vs ${(box / 1e6).toFixed(3)} L`);
  if (r.organic) assert(r.wrap < r.organic * 1.12, `close to organic: ${(r.wrap / 1e6).toFixed(3)} vs ${(r.organic / 1e6).toFixed(3)} L`);
  assert(await page.locator('[data-testid=body-type-wrap]').getAttribute('aria-pressed') === 'true', 'lit in the switch');
  assert(/Shrink wrap/.test(await page.locator('[data-testid=body-type-bar]').innerText()), 'named');
  await page.locator('[data-testid=body-type-wrap]').click();
  await settle(150);
  assert(await page.locator('[data-testid=param-span]').count() === 1, 'its span in the inspector');
  assert(await page.locator('[data-testid=insp-body-type] button', {hasText: 'Shrink wrap'}).count() === 1, 'in the inspector switch');
  await t.shot('m16_05_shrink_wrap.png');
});

await t.finish('M16');
