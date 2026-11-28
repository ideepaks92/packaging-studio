// Imported meshes in generated bodies: the distance grid of a mesh is close to the true distance and
// never says a point is further than it is; Organic and Pebble bodies around an imported cylinder or
// L-bracket come out about as tight as around the same shape drawn as a primitive, much tighter
// than around its box, and still keep the clearance. Slots between parts are filled and the
// surface never folds over itself (a fold shows as a thin fin inside the body).
// Usage: node tests/run-cad.mjs tests/sdf.node.ts
import * as THREE from 'three';
import {meshSdf, sampleSdf} from '../src/app/meshSdf';
import {generateEnclosure, provideMeshes} from '../src/app/enclosure';
import {DEFAULT_SETTINGS, type Part} from '../src/app/types';

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, info = '') => { console.log(ok ? 'PASS' : 'FAIL', name, info); ok ? pass++ : fail++; };

/** A closed cylinder along Z, centred, as triangles. */
function cylinder(d: number, h: number, seg = 64) {
  const P: number[] = [], I: number[] = [];
  const r = d / 2;
  P.push(0, 0, -h / 2, 0, 0, h / 2);
  for (let i = 0; i < seg; i++) { const a = (i / seg) * Math.PI * 2; P.push(r * Math.cos(a), r * Math.sin(a), -h / 2, r * Math.cos(a), r * Math.sin(a), h / 2); }
  for (let i = 0; i < seg; i++) {
    const a = 2 + i * 2, b = 2 + ((i + 1) % seg) * 2;
    I.push(a, b, a + 1, b, b + 1, a + 1, 0, b, a, 1, a + 1, b + 1);
  }
  return {positions: new Float32Array(P), indices: new Uint32Array(I)};
}
/** An L in X/Z, extruded along Y: a 40 × 20 × 30 box less a 30 × 20 × 24 corner. */
function lbracket() {
  // Two boxes unioned (overlapping volumes are fine for distance purposes; keep it closed per box).
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, base: number, P: number[], I: number[]) => {
    const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    for (const p of v) P.push(...p);
    for (const t of [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]) I.push(...t.map(k => k + base));
  };
  const P: number[] = [], I: number[] = [];
  box(-20, 20, -10, 10, -15, -9, 0, P, I);   // the foot, 6 thick
  box(-20, -14, -10, 10, -9, 15, 8, P, I);   // the upright, 6 thick
  return {positions: new Float32Array(P), indices: new Uint32Array(I)};
}
const cylSdf = (x: number, y: number, z: number, d: number, h: number) => {
  const dr = Math.hypot(x, y) - d / 2, dz = Math.abs(z) - h / 2;
  return Math.min(Math.max(dr, dz), 0) + Math.hypot(Math.max(dr, 0), Math.max(dz, 0));
};
const boxSdf = (x: number, y: number, z: number, c: number[], s: number[]) => {
  const q = [0, 1, 2].map(i => Math.abs([x, y, z][i] - c[i]) - s[i] / 2);
  return Math.min(Math.max(...q), 0) + Math.hypot(...q.map(v => Math.max(v, 0)));
};
const lSdf = (x: number, y: number, z: number) => Math.min(boxSdf(x, y, z, [0, 0, -12], [40, 20, 6]), boxSdf(x, y, z, [-17, 0, 3], [6, 20, 24]));

let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
for (const [name, mesh, truth, span] of [
  ['cylinder Ø20 × 30', cylinder(20, 30), (x: number, y: number, z: number) => cylSdf(x, y, z, 20, 30), 24],
  ['L-bracket 40 × 20 × 30', lbracket(), lSdf, 28]
] as const) {
  const t0 = performance.now();
  const g = meshSdf(mesh.positions, mesh.indices, {cells: 28, minCell: 0.45, pad: 6.5, maxCells: 110000})!;
  const ms = performance.now() - t0;
  let over = 0, worst = 0, sum = 0, n = 0, insideOk = 0, insideN = 0;
  for (let k = 0; k < 4000; k++) {
    const x = (rnd() * 2 - 1) * span, y = (rnd() * 2 - 1) * span, z = (rnd() * 2 - 1) * span;
    const t = truth(x, y, z), v = sampleSdf(g, x, y, z);
    if (t > 0.5) { over = Math.max(over, v - t); if (t < 10) { worst = Math.max(worst, t - v); sum += t - v; n++; } }
    if (t < -1) { insideN++; if (v < 0) insideOk++; }
  }
  check(`${name}: grid ${g.n.join('×')} at ${g.h.toFixed(2)} mm in ${ms.toFixed(0)} ms never reads further than the true distance`, over < 0.1, `(most ${over.toFixed(3)} mm)`);
  check(`${name}: within 10 mm of it, at most ${worst.toFixed(2)} mm nearer than true (mean ${(sum / n).toFixed(2)})`, worst < 1.2);
  check(`${name}: points well inside read as inside`, insideOk / insideN > 0.98, `(${insideOk}/${insideN})`);
}

// Bodies around an imported mesh vs. the same shape as a primitive, and vs. its box.
const settings = {...DEFAULT_SETTINGS};
const part = (p: Partial<Part>): Part => ({id: 'p' + Math.random(), name: 'x', role: 'component', color: '#888', position: [0, 0, 0], rotation: [0, 0, 0], ...p} as Part);
const cyl = cylinder(20, 30);
provideMeshes({'test:cyl': cyl, 'test:l': lbracket()});
const prim = [part({shape: {type: 'cylinder', params: {d: 20, h: 30}}}), part({shape: {type: 'cylinder', params: {d: 20, h: 30}}, position: [32, 0, 0]})];
const meshed = [part({shape: {type: 'mesh', params: {x: 20, y: 20, z: 30}, asset: 'test:cyl'}}), part({shape: {type: 'mesh', params: {x: 20, y: 20, z: 30}, asset: 'test:cyl'}, position: [32, 0, 0]})];
const boxed = [part({shape: {type: 'mesh', params: {x: 20, y: 20, z: 30}, asset: 'nothing'}}), part({shape: {type: 'mesh', params: {x: 20, y: 20, z: 30}, asset: 'nothing'}, position: [32, 0, 0]})];
for (const style of ['organic', 'pebble'] as const) {
  const params = style === 'organic' ? {blend: 10} : {soft: 50};
  const a = generateEnclosure(style, prim, settings, params, 'full')!;
  const b = generateEnclosure(style, meshed, settings, params, 'full')!;
  const c = generateEnclosure(style, boxed, settings, params, 'full')!;
  const ratio = b.volume / a.volume, boxRatio = c.volume / a.volume;
  check(`${style} around two imported cylinders: ${(b.volume / 1000).toFixed(1)} cm³, ${(ratio * 100).toFixed(0)} % of the primitive one (box-based: ${(boxRatio * 100).toFixed(0)} %)`, ratio < 1.08 && ratio > 0.97 && boxRatio > ratio + 0.05);
  // Clearance + wall from the true cylinders, on the output surface.
  let least = Infinity;
  for (let i = 0; i < b.positions.length; i += 3) {
    const x = b.positions[i], y = b.positions[i + 1], z = b.positions[i + 2];
    least = Math.min(least, cylSdf(x, y, z, 20, 30), cylSdf(x - 32, y, z, 20, 30));
  }
  check(`${style}: the surface keeps clearance + wall (${settings.clearance + settings.wall} mm) from the real cylinders`, least >= settings.clearance + settings.wall - 0.25, `(closest ${least.toFixed(2)} mm)`);
}
{
  const L = [part({shape: {type: 'mesh', params: {x: 40, y: 20, z: 30}, asset: 'test:l'}})];
  const Lbox = [part({shape: {type: 'mesh', params: {x: 40, y: 20, z: 30}, asset: 'none'}})];
  const a = generateEnclosure('organic', L, settings, {blend: 10}, 'full')!;
  const b = generateEnclosure('organic', Lbox, settings, {blend: 10}, 'full')!;
  check(`organic around an imported L-bracket follows the L (${(a.volume / 1000).toFixed(1)} vs ${(b.volume / 1000).toFixed(1)} cm³ around its box)`, a.volume < b.volume * 0.9 && a.ok);
}
// ---------- no folds: slots between parts are filled, so the loft can't fold into them ----------
{
  /** The largest loop where one row of the output grid crosses itself in plan, mm (a fold shows as a fin). */
  const foldOf = (e: NonNullable<ReturnType<typeof generateEnclosure>>) => {
    const ou = e.net.cols * 2, rows = Math.max(10, e.net.rows * 3) + 1, P = e.positions;
    const o = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    let worst = 0;
    for (let a = 0; a < rows; a++) {
      const r = Array.from({length: ou}, (_, b) => [P[(a * ou + b) * 3], P[(a * ou + b) * 3 + 1]]);
      for (let i = 0; i < ou; i++) for (let j = i + 2; j < ou; j++) {
        if (i === 0 && j === ou - 1) continue;
        const A = r[i], B = r[(i + 1) % ou], C = r[j], D = r[(j + 1) % ou];
        if (!(o(C, D, A) * o(C, D, B) < 0 && o(A, B, C) * o(A, B, D) < 0)) continue;
        const loop = j - i <= ou / 2 ? r.slice(i + 1, j + 1) : [...r.slice(j + 1), ...r.slice(0, i + 1)];
        worst = Math.max(worst, Math.max(...loop.map(p => p[0])) - Math.min(...loop.map(p => p[0])), Math.max(...loop.map(p => p[1])) - Math.min(...loop.map(p => p[1])));
      }
    }
    return worst;
  };
  const inside = (e: NonNullable<ReturnType<typeof generateEnclosure>>, p: number[]) => {
    const ray = new THREE.Ray(new THREE.Vector3(...p), new THREE.Vector3(1, 0.0137, 0.0071).normalize());
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), t = new THREE.Vector3();
    let n = 0;
    for (let i = 0; i < e.indices.length; i += 3) {
      a.fromArray(e.positions, e.indices[i] * 3); b.fromArray(e.positions, e.indices[i + 1] * 3); c.fromArray(e.positions, e.indices[i + 2] * 3);
      if (ray.intersectTriangle(a, b, c, false, t)) n++;
    }
    return n % 2 === 1;
  };
  const box = (x: number, y: number, z: number, sx: number, sy: number, sz: number) => part({position: [x, y, z], shape: {type: 'cuboid', params: {x: sx, y: sy, z: sz, r: 0}}});
  // A U of plates: the slot between the two arms is 20 mm wide, 8 mm once each side keeps its 6 mm.
  const U = generateEnclosure('organic', [box(-15, 0, 50, 10, 60, 100), box(15, 0, 50, 10, 60, 100), box(0, 35, 50, 40, 10, 100)], settings, {blend: 10}, 'full')!;
  check('an 8 mm slot left between parts is filled: the middle of it is inside the body', inside(U, [0, -10, 50]) && inside(U, [0, -25, 50]) && U.ok && foldOf(U) === 0);
  // Plates side by side with slots between them, of different heights, under a slab: before 1.4.1
  // the loft folded into the slots (fins up to 21 mm across in 4 of these 30 layouts).
  seed = 3;
  const layouts: Part[][] = [];
  for (let r = 0; r < 28; r++) {
    const comps: Part[] = [];
    const n = 3 + Math.floor(rnd() * 3);
    let x = 0;
    for (let i = 0; i < n; i++) {
      const t = 4 + rnd() * 10, h = 60 + rnd() * 90, d = 50 + rnd() * 60;
      const y = (rnd() - 0.5) * 30;
      rnd(); // (the generator these came from drew an id here)
      comps.push(box(x + t / 2, y, h / 2, t, d, h));
      x += t + 13 + rnd() * 9;
    }
    const slab = [x / 2 + (rnd() - 0.5) * 30, (rnd() - 0.5) * 40, 160 + rnd() * 20, x * (0.5 + rnd() * 0.5), 60 + rnd() * 40, 15 + rnd() * 10];
    rnd();
    comps.push(box(slab[0], slab[1], slab[2], slab[3], slab[4], slab[5]));
    layouts.push(comps);
  }
  for (const r of [2, 25, 26, 27]) {
    const e = generateEnclosure('organic', layouts[r], settings, {blend: 10}, 'full')!;
    const f = foldOf(e);
    check(`slotted plates ${r}: the surface doesn't fold (largest fold ${f.toFixed(1)} mm, engine says ${e.fold.toFixed(1)}), and passes its checks`, f <= 1.5 && e.fold <= 1.5 && e.ok, `fallback ${e.fallback}`);
  }
}

console.log(`${pass}/${pass + fail} checks passed`);
if (fail) process.exitCode = 1;
