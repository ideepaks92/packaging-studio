// Body options (Box, Organic, Pebble) and the step.parts library, with the library's network mocked.
// Usage: npm run build && node tests/m3.test.mjs   (writes screenshots and RESULTS_M3.json to tests/output/)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {chromium} from 'playwright';

const ROOT = process.env.DPS_ROOT ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTML = process.env.DPS_HTML ?? path.join(ROOT, process.env.DPS_CHANNEL === 'stable' ? 'dist/Design_Packaging_Studio.html' : 'dist/next/Design_Packaging_Studio_next.html');
const OUT = path.join(ROOT, 'tests/output');
fs.mkdirSync(OUT, {recursive: true});

const results = [];
const errors = [];
let page;

async function check(name, fn) {
  try {
    await fn();
    results.push({name, pass: true});
    console.log('PASS', name);
  } catch (e) {
    results.push({name, pass: false, error: String(e?.message ?? e)});
    console.log('FAIL', name, '\n   ', e?.message ?? e);
  }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const settle = (ms = 150) => page.waitForTimeout(ms);
const shot = name => page.screenshot({path: path.join(OUT, name)});

// ---------- fixtures: a two-colour GLB (mm) and a PNG thumbnail ----------
function makeGlb() {
  // Box A 30 × 20 × 10 at the origin, box B 6 × 6 × 4 on top (node translation): overall 30 × 20 × 14.
  const box = (sx, sy, sz) => {
    const p = [];
    for (const z of [-sz / 2, sz / 2]) for (const y of [-sy / 2, sy / 2]) for (const x of [-sx / 2, sx / 2]) p.push(x, y, z);
    return new Float32Array(p);
  };
  const idx = new Uint16Array([0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5]);
  const A = box(30, 20, 10), B = box(6, 6, 4);
  const parts = [Buffer.from(A.buffer), Buffer.from(idx.buffer), Buffer.from(B.buffer), Buffer.from(idx.buffer)];
  const views = [];
  let off = 0;
  for (const b of parts) { views.push({buffer: 0, byteOffset: off, byteLength: b.length}); off += Math.ceil(b.length / 4) * 4; }
  const bin = Buffer.concat(parts.map(b => Buffer.concat([b, Buffer.alloc(Math.ceil(b.length / 4) * 4 - b.length)])));
  const json = {
    asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0, 1]}],
    nodes: [{mesh: 0}, {mesh: 1, translation: [10, 0, 7]}],
    meshes: [{primitives: [{attributes: {POSITION: 0}, indices: 1, material: 0}]}, {primitives: [{attributes: {POSITION: 2}, indices: 3, material: 1}]}],
    materials: [{pbrMetallicRoughness: {baseColorFactor: [0.55, 0.6, 0.68, 1]}}, {pbrMetallicRoughness: {baseColorFactor: [0.85, 0.2, 0.15, 1]}}],
    accessors: [
      {bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-15, -10, -5], max: [15, 10, 5]},
      {bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR'},
      {bufferView: 2, componentType: 5126, count: 8, type: 'VEC3', min: [-3, -3, -2], max: [3, 3, 2]},
      {bufferView: 3, componentType: 5123, count: 36, type: 'SCALAR'}
    ],
    bufferViews: views, buffers: [{byteLength: bin.length}]
  };
  let js = Buffer.from(JSON.stringify(json));
  js = Buffer.concat([js, Buffer.alloc(Math.ceil(js.length / 4) * 4 - js.length, 0x20)]);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
  const chunk = (data, type) => { const h = Buffer.alloc(8); h.writeUInt32LE(data.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, data]); };
  return Buffer.concat([head, chunk(js, 0x4e4f534a), chunk(bin, 0x004e4942)]);
}
function makePng(hue) {
  const W = 64;
  const raw = Buffer.alloc((W * 4 + 1) * W);
  for (let y = 0; y < W; y++) {
    raw[y * (W * 4 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      const o = y * (W * 4 + 1) + 1 + x * 4;
      const inside = (x - 32) ** 2 + (y - 32) ** 2 < 26 ** 2;
      raw[o] = inside ? 80 + hue : 0; raw[o + 1] = inside ? 120 : 0; raw[o + 2] = inside ? 200 - hue : 0; raw[o + 3] = inside ? 255 : 0;
    }
  }
  const crcTable = Array.from({length: 256}, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data])));
    return Buffer.concat([len, t, data, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(W, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const GLB = makeGlb();
const PNGS = [0, 40, 80].map(makePng);
const CATS = ['actuator', 'electronics', 'fastener'];
const ITEMS = Array.from({length: 30}, (_, i) => ({
  id: `fixture_part_${i}`, name: i % 3 === 0 ? `Fixture motor ${i}` : `Fixture part ${i}`, description: 'A test part.',
  category: CATS[i % 3], family: 'fixture', tags: i % 3 === 0 ? ['motor'] : ['misc'],
  stepUrl: `https://media.githubusercontent.com/media/earthtojake/step.parts/x/catalog/step/fixture_part_${i}.step`,
  glbUrl: `https://blob.test/preview/glb/fixture_part_${i}-0123456789abcdef0123.glb`,
  pngUrl: `https://blob.test/preview/png/fixture_part_${i}.png`,
  pageUrl: `https://www.step.parts/parts/fixture_part_${i}`, byteSize: 123456, sha256: '0123456789abcdef'
}));
const apiCalls = [];
let apiDown = false, glbDown = false;

async function mockNetwork(ctx) {
  await ctx.route('https://api.step.parts/**', route => {
    if (apiDown) return route.abort('internetdisconnected');
    const u = new URL(route.request().url());
    apiCalls.push(u.search);
    const q = (u.searchParams.get('q') ?? '').toLowerCase();
    const cat = u.searchParams.get('category');
    const page = Number(u.searchParams.get('page') ?? 1), size = Number(u.searchParams.get('pageSize') ?? 24);
    const hits = ITEMS.filter(it => (!q || it.name.toLowerCase().includes(q) || it.tags.includes(q)) && (!cat || it.category === cat));
    route.fulfill({status: 200, contentType: 'application/json', headers: {'access-control-allow-origin': '*'}, body: JSON.stringify({
      catalog: {partCount: ITEMS.length}, items: hits.slice((page - 1) * size, page * size), page, pageSize: size, total: hits.length,
      totalPages: Math.ceil(hits.length / size), hasNextPage: page * size < hits.length,
      facets: {categories: CATS.map(c => ({value: c, count: ITEMS.filter(it => it.category === c).length}))}
    })});
  });
  await ctx.route('https://blob.test/**', route => {
    const url = route.request().url();
    if (url.endsWith('.glb')) {
      if (glbDown) return route.abort('internetdisconnected');
      return route.fulfill({status: 200, contentType: 'model/gltf-binary', headers: {'access-control-allow-origin': '*'}, body: GLB});
    }
    const n = Number(url.match(/_(\d+)\.png$/)?.[1] ?? 0);
    route.fulfill({status: 200, contentType: 'image/png', headers: {'access-control-allow-origin': '*'}, body: PNGS[n % 3]});
  });
}

// ---------- page helpers ----------
const state = () => page.evaluate(() => {
  const s = window.__dps.store;
  const d = window.__dps.derived.value;
  return {
    parts: s.displayParts.value.map(p => ({id: p.id, name: p.name, role: p.role, type: p.shape.type, group: p.group, params: p.shape.params, position: p.position, source: p.source, asset: p.shape.asset})),
    hidden: [...s.hiddenSet.value], selection: s.selection.value, conflicts: s.conflicts.value.length,
    surfaces: Object.fromEntries(Object.entries(d).map(([id, r]) => [id, r.enc && {quality: r.quality, ok: r.enc.ok, minGap: r.enc.minGap, volume: r.enc.volume, fallback: r.enc.fallback, box: r.enc.box}])),
    deriving: window.__dps.deriving.value
  };
});
const byName = (s, n) => s.parts.find(p => p.name === n);
/** Wait until every generated body has a full-quality surface for the current arrangement. */
const builtAll = () => page.waitForFunction(() => {
  const s = window.__dps.store;
  const d = window.__dps.derived.value;
  const gen = s.displayParts.value.filter(p => p.shape.type === 'organic' || p.shape.type === 'pebble');
  return !window.__dps.deriving.value.length && gen.every(p => d[p.id]?.quality === 'full');
}, null, {timeout: 20000});
/**
 * Ray-parity containment check, done independently of the app: sample vertices of every component
 * (world space, from the 3D view) and test each against the body's generated triangle mesh.
 */
const containsAll = bodyName => page.evaluate(n => {
  const s = window.__dps.store, vp = window.__dps.viewport;
  const body = s.displayParts.value.find(p => p.name === n);
  const enc = window.__dps.derived.value[body.id].enc;
  const P = enc.positions, I = enc.indices;
  const inside = (x, y, z) => {
    const d = [0.9137, 0.3123, 0.2611];
    let hits = 0;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
      const h = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
      const det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
      if (Math.abs(det) < 1e-12) continue;
      const f = 1 / det, sv = [x - P[a], y - P[a + 1], z - P[a + 2]];
      const u = f * (sv[0] * h[0] + sv[1] * h[1] + sv[2] * h[2]);
      if (u < 0 || u > 1) continue;
      const q = [sv[1] * e1[2] - sv[2] * e1[1], sv[2] * e1[0] - sv[0] * e1[2], sv[0] * e1[1] - sv[1] * e1[0]];
      const v = f * (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]);
      if (v < 0 || u + v > 1) continue;
      if (f * (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) > 1e-9) hits++;
    }
    return hits % 2 === 1;
  };
  let tested = 0;
  const outside = [];
  for (const p of s.displayParts.value.filter(x => x.role === 'component')) {
    const o = vp.objs.get(p.id);
    o.mesh.updateMatrixWorld(true);
    const pos = o.mesh.geometry.getAttribute('position');
    const step = Math.max(1, Math.floor(pos.count / 40));
    const e = o.mesh.matrixWorld.elements;
    for (let i = 0; i < pos.count; i += step) {
      const x0 = pos.getX(i), y0 = pos.getY(i), z0 = pos.getZ(i);
      const x = e[0] * x0 + e[4] * y0 + e[8] * z0 + e[12], y = e[1] * x0 + e[5] * y0 + e[9] * z0 + e[13], z = e[2] * x0 + e[6] * y0 + e[10] * z0 + e[14];
      tested++;
      if (!inside(x, y, z)) { outside.push(p.name); break; }
    }
  }
  return {tested, outside};
}, bodyName);
const option = t => page.locator(`[data-testid=option-${t}]`);
const handle = h => page.evaluate(h => window.__dps.viewport.handlePoint(h), h);
const gizmo = () => page.evaluate(() => window.__dps.viewport.gizmoInfo());

const browser = await chromium.launch({args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
const context = await browser.newContext({viewport: {width: 1440, height: 900}, deviceScaleFactor: 1});
await mockNetwork(context);
page = await context.newPage();
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error' && !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
await page.goto(pathToFileURL(HTML).href);
await page.waitForFunction(() => window.__dps?.viewport);

// ---------- body options ----------
await check('the sample opens with Box, Shrink wrap, Organic and Pebble body options, showing the organic one', async () => {
  const s = await state();
  const bodies = s.parts.filter(p => p.role === 'body');
  assert(bodies.map(b => b.type).join() === 'cuboid,wrap,organic,pebble', 'four options: ' + bodies.map(b => b.type));
  assert(new Set(bodies.map(b => b.group)).size === 1 && bodies[0].group, 'one group');
  assert(s.hidden.includes(byName(s, 'Housing').id) && s.hidden.includes(byName(s, 'Shrink wrap body').id) && s.hidden.includes(byName(s, 'Pebble body').id) && !s.hidden.includes(byName(s, 'Organic body').id), 'only organic shown');
  const bar = page.locator('[data-testid=body-type-bar]');
  assert(await bar.isVisible(), 'body type switch');
  const box = await bar.boundingBox(), vp = await page.locator('.viewport').boundingBox();
  assert(box.y - vp.y < 20, 'at the top of the view: ' + (box.y - vp.y));
  assert(await page.locator('[data-testid=body-type-organic]').getAttribute('aria-pressed') === 'true', 'organic lit');
  assert(await page.locator('[data-testid=body-type-box]').getAttribute('aria-pressed') === 'false', 'box not lit');
});

await check('shrink wrap, organic and pebble surfaces are built and keep every part 3 mm + wall inside', async () => {
  await builtAll();
  const s = await state();
  const org = s.surfaces[byName(s, 'Organic body').id], peb = s.surfaces[byName(s, 'Pebble body').id], wrap = s.surfaces[byName(s, 'Shrink wrap body').id];
  assert(org?.ok && peb?.ok && wrap?.ok, 'checked by the engine');
  assert(org.minGap >= 6 - 0.06 && peb.minGap >= 6 - 0.06 && wrap.minGap >= 6 - 0.06, `min gap ≥ 6 mm (organic ${org.minGap.toFixed(2)}, pebble ${peb.minGap.toFixed(2)}, wrap ${wrap.minGap.toFixed(2)})`);
  assert(org.fallback === 0 && wrap.fallback === 0, `built as asked, no fallback: organic ${org.fallback}, wrap ${wrap.fallback}`);
  assert(await page.evaluate(() => window.__dps.engineMode()) === 'worker', 'built in a web worker, off the main thread');
  const box = byName(s, 'Housing').params;
  const boxVol = 1.03e6;
  assert(org.volume < wrap.volume && wrap.volume < peb.volume && peb.volume < boxVol, `volumes organic ${(org.volume / 1e6).toFixed(3)} < wrap ${(wrap.volume / 1e6).toFixed(3)} < pebble ${(peb.volume / 1e6).toFixed(3)} < box ~1.03 L (${box.x}×${box.y}×${box.z})`);
  for (const n of ['Shrink wrap body', 'Organic body', 'Pebble body']) {
    const c = await containsAll(n);
    assert(c.tested > 200 && !c.outside.length, `${n}: ${c.tested} sampled points, outside: ${c.outside.join(', ')}`);
  }
  await settle(400);
  await shot('m3_01_organic_option.png');
});

await check('the body type switch lists each option with its volume and change against the box', async () => {
  const text = await page.locator('[data-testid=body-type-bar]').innerText();
  assert(/Box/.test(text) && /Shrink wrap/.test(text) && /Organic/.test(text) && /Pebble/.test(text), 'labels: ' + text);
  const org = await page.locator('[data-testid=option-stats-organic]').innerText();
  assert(/^0\.\d\d L/.test(org), 'organic stats: ' + org);
  const tip = await page.locator('[data-testid=body-type-organic]').getAttribute('title');
  assert(/Outer \d+\.\d × \d+\.\d × \d+\.\d mm/.test(tip), 'size in the tooltip: ' + tip);
  assert(/-\d+%/.test(await option('organic').innerText()), 'volume change vs box');
  assert((await page.locator('[data-testid=keep-option]').innerText()).includes('Keep Organic'), 'keep the shown one');
});

await check('the organic body grows live while a component is dragged, then refines', async () => {
  await page.locator('[data-testid=part-row]', {hasText: 'Battery'}).first().click();
  await settle(200);
  const s0 = await state();
  const orgId = byName(s0, 'Organic body').id;
  const x0 = s0.surfaces[orgId].box.max[0];
  const g = await gizmo(), p = await handle('tx');
  let dx = p.x - g.center.x, dy = p.y - g.center.y;
  const L = Math.hypot(dx, dy); dx /= L; dy /= L;
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  for (let i = 1; i <= 14; i++) await page.mouse.move(p.x + dx * 280 * i / 14, p.y + dy * 280 * i / 14);
  await page.waitForFunction(id => window.__dps.derived.value[id]?.quality === 'draft', orgId, {timeout: 10000});
  await page.waitForFunction(([id, x]) => window.__dps.derived.value[id].enc.box.max[0] > x + 20, [orgId, x0], {timeout: 10000});
  await shot('m3_02_dragging_organic.png');
  await page.mouse.up();
  await builtAll();
  const s1 = await state();
  assert(s1.surfaces[orgId].quality === 'full' && s1.surfaces[orgId].ok, 'full quality after release');
  assert(s1.surfaces[orgId].box.max[0] > x0 + 20, 'stays grown');
  const c = await containsAll('Organic body');
  assert(!c.outside.length, 'contains every part after the move: ' + c.outside.join(', '));
  await page.keyboard.press('Control+KeyZ');
  await builtAll();
});

await check('clicking an option shows it alone; the eye shows another alongside', async () => {
  await option('pebble').locator('.tseg-main').click();
  await settle(200);
  let s = await state();
  assert(!s.hidden.includes(byName(s, 'Pebble body').id) && s.hidden.includes(byName(s, 'Organic body').id), 'pebble alone');
  assert(s.selection[0] === byName(s, 'Pebble body').id, 'pebble selected');
  await option('box').locator('.tseg-eye').click();
  await settle(200);
  s = await state();
  assert(!s.hidden.includes(byName(s, 'Housing').id) && !s.hidden.includes(byName(s, 'Pebble body').id), 'box shown alongside');
  await settle(300);
  await shot('m3_03_pebble_and_box.png');
  assert((await page.locator('[data-testid=keep-option]').innerText()).includes('Keep Pebble'), 'keeps the selected one');
});

await check('blend makes the organic body fuller and it still holds every part', async () => {
  await option('organic').locator('.tseg-main').click();
  await builtAll();
  const s0 = await state();
  const id = byName(s0, 'Organic body').id;
  const v0 = s0.surfaces[id].volume;
  const f = page.locator('[data-testid=param-blend]');
  // As a user would: click the field (selects its text), type, Enter.
  await f.click();
  await page.keyboard.type('30');
  await page.keyboard.press('Enter');
  await page.waitForFunction(id => window.__dps.store.displayParts.value.find(p => p.id === id).shape.params.blend === 30, id, {timeout: 5000});
  await builtAll();
  const s1 = await state();
  assert(s1.surfaces[id].volume > v0 * 1.02, `volume grew: ${(v0 / 1e6).toFixed(3)} → ${(s1.surfaces[id].volume / 1e6).toFixed(3)} L`);
  assert(s1.surfaces[id].ok, 'still holds every part');
  await page.keyboard.press('Control+KeyZ');
  await builtAll();
});

await check('Keep removes the other options in one undoable step', async () => {
  await option('organic').locator('.tseg-main').click();
  await page.locator('[data-testid=keep-option]').click();
  await settle(200);
  let s = await state();
  assert(s.parts.filter(p => p.role === 'body').map(p => p.name).join() === 'Organic body', 'only organic left');
  assert(!byName(s, 'Organic body').group, 'no longer an option');
  assert(!(await page.locator('[data-testid=keep-option]').count()), 'Keep gone');
  assert(await page.locator('[data-testid=body-type-bar]').isVisible(), 'switch still there');
  assert(await page.locator('[data-testid=body-type-organic]').getAttribute('aria-pressed') === 'true', 'organic lit');
  assert((await page.locator('[data-testid=option-stats-pebble]').innerText()).includes('Click to compare'), 'others offered');
  await shot('m3_07_kept_organic.png');
  await page.keyboard.press('Control+KeyZ');
  await settle(200);
  s = await state();
  assert(s.parts.filter(p => p.role === 'body').length === 4, 'undo brings the options back');
});

await check('after Keep, clicking another type rebuilds the options around the kept body and shows it', async () => {
  await option('organic').locator('.tseg-main').click();
  await page.locator('[data-testid=keep-option]').click();
  await settle(200);
  const kept = byName(await state(), 'Organic body').id;
  await page.locator('[data-testid=body-type-pebble]').click();
  await settle(200);
  let s = await state();
  const bodies = s.parts.filter(p => p.role === 'body');
  assert(bodies.length === 4 && bodies.every(b => b.group && b.group === bodies[0].group), 'four options again');
  assert(bodies.some(b => b.id === kept), 'kept organic body reused');
  const peb = bodies.find(b => b.type === 'pebble');
  assert(!s.hidden.includes(peb.id) && s.hidden.includes(kept) && s.selection[0] === peb.id, 'pebble shown and selected');
  await builtAll();
  await page.keyboard.press('Control+KeyZ');
  await page.keyboard.press('Control+KeyZ');
  await settle(200);
  s = await state();
  assert(s.parts.filter(p => p.role === 'body').map(b => b.name).join() === 'Housing,Shrink wrap body,Organic body,Pebble body', 'back to the original options');
  await page.evaluate(() => window.__dps.store.soloCandidate(window.__dps.store.parts.value.find(p => p.name === 'Organic body').id));
});

await check('the inspector has the same Box / Shrink wrap / Organic / Pebble switch', async () => {
  await option('organic').locator('.tseg-main').click();
  await settle(150);
  const seg = page.locator('[data-testid=insp-body-type]');
  assert(await seg.isVisible(), 'body type in the inspector');
  await seg.locator('button', {hasText: 'Pebble'}).click();
  await settle(150);
  let s = await state();
  const peb = byName(s, 'Pebble body').id;
  assert(s.selection[0] === peb && !s.hidden.includes(peb) && s.hidden.includes(byName(s, 'Organic body').id), 'switched to pebble');
  assert(await page.locator('[data-testid=body-type-pebble]').getAttribute('aria-pressed') === 'true', 'top switch follows');
  await shot('m3_08_inspector_switch.png');
  await page.locator('[data-testid=insp-body-type] button', {hasText: 'Organic'}).click();
  await settle(150);
  s = await state();
  assert(!s.hidden.includes(byName(s, 'Organic body').id), 'back to organic');
});

await check('Add shape › Body options regenerates options around a kept box body', async () => {
  await page.evaluate(() => { const s = window.__dps.store; s.keepCandidate(s.parts.value.find(p => p.name === 'Housing').id); });
  await settle(150);
  await page.locator('[data-testid=add-shape]').click();
  await page.locator('.menu-item', {hasText: 'Body options'}).click();
  await settle(200);
  const s = await state();
  const bodies = s.parts.filter(p => p.role === 'body');
  assert(bodies.length === 4 && bodies.find(b => b.name === 'Housing').group, 'Housing joined as the box option');
  assert(!s.hidden.includes(byName(s, 'Organic body').id), 'organic shown');
  await builtAll();
});

// ---------- step.parts library ----------
await check('Import › Parts library opens a search with categories and thumbnails', async () => {
  await page.locator('[data-testid=import-menu]').click();
  await page.locator('.menu-item', {hasText: 'Parts library'}).click();
  await page.waitForSelector('[data-testid=library]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=library-card]').length > 0);
  assert(await page.locator('[data-testid=library-card]').count() === 24, 'first page of 24');
  assert((await page.locator('[data-testid=library-count]').innerText()).includes('30 results'), 'count');
  assert(await page.locator('[data-testid=library-cat-actuator]').isVisible(), 'category chips');
  await page.waitForFunction(() => [...document.querySelectorAll('.lib-thumb img')].slice(0, 6).every(i => i.complete && i.naturalWidth === 64));
  await page.locator('[data-testid=library-more]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=library-card]').length === 30);
});

await check('typing searches step.parts, and a category narrows it', async () => {
  await page.locator('[data-testid=library-search]').fill('motor');
  await page.waitForFunction(() => document.querySelector('[data-testid=library-count]')?.textContent.includes('10 results'));
  assert(apiCalls.some(c => c.includes('q=motor')), 'query sent: ' + apiCalls.at(-1));
  await page.locator('[data-testid=library-search]').fill('');
  const req = page.waitForRequest(r => r.url().includes('category=fastener') && !r.url().includes('q='));
  await page.locator('[data-testid=library-cat-fastener]').click();
  await req;
  await page.waitForFunction(() => [...document.querySelectorAll('.lib-cat-label')].every(c => c.textContent === 'fastener'));
  assert(await page.locator('[data-testid=library-card]').count() === 10, 'ten fasteners');
  const cats = await page.locator('.lib-cat-label').allInnerTexts();
  assert(cats.every(c => c.toLowerCase() === 'fastener'), 'all fasteners: ' + cats.join());
});

await check('picking a part shows a 3D preview at its real size in mm', async () => {
  await page.locator('[data-testid=library-card]').first().click();
  await page.waitForSelector('[data-testid=library-preview-canvas]');
  const size = await page.locator('[data-testid=library-size]').innerText();
  assert(size === '30.0 × 20.0 × 14.0 mm', 'size: ' + size);
  assert(await page.locator('[data-testid=library-add]').isEnabled(), 'add enabled');
  await settle(500);
  await shot('m3_04_library_preview.png');
});

await check('Add places the part 3 mm clear, keeps its STEP link, and the organic body takes it in', async () => {
  const before = await state();
  await page.locator('[data-testid=library-add]').click();
  await settle(200);
  assert(!(await page.locator('[data-testid=library]').count()), 'dialog closed');
  const s = await state();
  const added = s.parts.find(p => p.type === 'mesh');
  assert(added && s.parts.length === before.parts.length + 1, 'one part added');
  assert(added.params.x === 30 && added.params.y === 20 && added.params.z === 14, 'real size: ' + JSON.stringify(added.params));
  assert(added.source?.stepUrl.endsWith('fixture_part_2.step') && added.source.kind === 'step.parts', 'STEP link kept');
  assert(s.conflicts === 0, 'clear of every part');
  assert(s.selection[0] === added.id, 'selected');
  await builtAll();
  const c = await containsAll('Organic body');
  assert(!c.outside.length, 'organic body contains the new part: ' + c.outside.join(', '));
  const verts = await page.evaluate(id => window.__dps.viewport.objs.get(id).mesh.geometry.getAttribute('position').count, added.id);
  assert(verts === 72, 'shows the imported mesh, not a box: ' + verts);
  assert(await page.locator('[data-testid=step-link]').isVisible(), 'STEP link in the inspector');
  await settle(300);
  await shot('m3_05_imported_part.png');
});

await check('after a reload the imported mesh comes back from the cache, offline', async () => {
  glbDown = true;
  await page.waitForTimeout(700); // autosave
  await page.reload();
  await page.waitForFunction(() => window.__dps?.viewport);
  const id = (await state()).parts.find(p => p.type === 'mesh').id;
  await page.waitForFunction(id => window.__dps.viewport.objs.get(id)?.mesh.geometry.getAttribute('position').count === 72, id, {timeout: 10000});
  glbDown = false;
});

await check('the library explains when step.parts cannot be reached, and retries', async () => {
  apiDown = true;
  await page.locator('[data-testid=import-menu]').click();
  await page.locator('.menu-item', {hasText: 'Parts library'}).click();
  await page.waitForSelector('[data-testid=library-error]');
  await shot('m3_06_library_offline.png');
  apiDown = false;
  await page.locator('[data-testid=library-error] button').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=library-card]').length > 0);
  await page.keyboard.press('Escape');
  await settle(100);
  assert(!(await page.locator('[data-testid=library]').count()), 'Escape closes');
});

await check('no console or page errors', async () => {
  assert(errors.length === 0, errors.join('; '));
});

await browser.close();
const pass = results.every(r => r.pass);
fs.writeFileSync(path.join(OUT, 'RESULTS_M3.json'), JSON.stringify({
  pass, passed: results.filter(r => r.pass).length, total: results.length, ran: new Date().toISOString(), results
}, null, 2) + '\n');
console.log(`\n${results.filter(r => r.pass).length}/${results.length} checks passed`);
process.exit(pass ? 0 : 1);
