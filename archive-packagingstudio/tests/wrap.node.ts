// Shrink wrap bodies: drawn tight like a film, so shallow pockets in plan are bridged and the
// outline turns less than an organic body's, while deep pockets are kept and the body stays well
// under the box. Every part keeps its clearance and wall, and the surface never folds.
// Usage: node tests/run-cad.mjs tests/wrap.node.ts
import {generateEnclosure, type Enclosure} from '../src/app/enclosure';
import {phoneProject} from '../src/app/sample';
import {applyAutoFit} from '../src/app/layout';
import {settingsFor} from '../src/app/rules';
import {DEFAULT_SETTINGS, type Part} from '../src/app/types';

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, info = '') => { console.log(ok ? 'PASS' : 'FAIL', name, info); ok ? pass++ : fail++; };
const L = (v: number) => (v / 1e6).toFixed(3) + ' L';

const settings = {...DEFAULT_SETTINGS, clearance: 1, wall: 2};
const part = (x: number, y: number, z: number, sx: number, sy: number, sz: number): Part =>
  ({id: 'p' + Math.random(), name: 'x', role: 'component', color: '#888', position: [x, y, z], rotation: [0, 0, 0], shape: {type: 'cuboid', params: {x: sx, y: sy, z: sz, r: 0}}} as Part);

/** Point in the body (ray parity against its triangles). */
function inside(e: Enclosure, p: [number, number, number]) {
  const d = [1, 0.0137, 0.0071];
  const n = Math.hypot(...d);
  const [dx, dy, dz] = d.map(v => v / n);
  let hits = 0;
  const P = e.positions, I = e.indices;
  for (let i = 0; i < I.length; i += 3) {
    const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3;
    const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const h = [dy * e2[2] - dz * e2[1], dz * e2[0] - dx * e2[2], dx * e2[1] - dy * e2[0]];
    const det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
    if (Math.abs(det) < 1e-12) continue;
    const f = 1 / det, s = [p[0] - P[a], p[1] - P[a + 1], p[2] - P[a + 2]];
    const u = f * (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]);
    if (u < 0 || u > 1) continue;
    const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
    const v = f * (dx * q[0] + dy * q[1] + dz * q[2]);
    if (v < 0 || u + v > 1) continue;
    if (f * (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) > 1e-9) hits++;
  }
  return hits % 2 === 1;
}

/** How much the outline turns beyond a convex one, per ring of the output grid (degrees, median
 *  over the middle rows): 0 for a convex section, more for every concave step or bulge. */
function excessTurn(e: Enclosure) {
  const ou = e.net.cols * 2, rows = Math.max(10, e.net.rows * 3) + 1, P = e.positions;
  const out: number[] = [];
  for (let a = Math.floor(rows * 0.2); a < rows * 0.8; a++) {
    let sum = 0;
    for (let b = 0; b < ou; b++) {
      const p = (k: number) => [P[(a * ou + ((k + ou) % ou)) * 3], P[(a * ou + ((k + ou) % ou)) * 3 + 1]];
      const [x0, y0] = p(b - 1), [x1, y1] = p(b), [x2, y2] = p(b + 1);
      const t = Math.atan2((x1 - x0) * (y2 - y1) - (y1 - y0) * (x2 - x1), (x1 - x0) * (x2 - x1) + (y1 - y0) * (y2 - y1));
      sum += Math.abs(t);
    }
    out.push((sum - 2 * Math.PI) * 180 / Math.PI);
  }
  out.sort((x, y) => x - y);
  return out[out.length >> 1];
}

// ---------- the phone example ----------
{
  const raw = phoneProject();
  const v = raw.variants[0];
  const parts = applyAutoFit(v.parts, settingsFor(raw, v));
  const comps = parts.filter(p => p.role === 'component');
  const s = settingsFor(raw, v);
  const t0 = performance.now();
  const wrap = generateEnclosure('wrap', comps, s, {span: 24}, 'full')!;
  const ms = performance.now() - t0;
  const org = generateEnclosure('organic', comps, s, {blend: 6}, 'full')!;
  const peb = generateEnclosure('pebble', comps, s, {soft: 50}, 'full')!;
  const box = parts.find(p => p.shape.type === 'cuboid' && p.role === 'body')!.shape.params;
  const boxV = box.x * box.y * box.z;
  check(`phone: shrink wrap built as asked in ${ms.toFixed(0)} ms and holds every part`, wrap.ok && wrap.fallback === 0, `(closest ${wrap.minGap.toFixed(2)} mm)`);
  check(`phone: shrink wrap ${L(wrap.volume)} well under the box ${L(boxV)} and the pebble ${L(peb.volume)}`, wrap.volume < boxV * 0.75 && wrap.volume < peb.volume);
  check(`phone: shrink wrap about as small as organic (${L(org.volume)})`, wrap.volume < org.volume * 1.08);
  const tw = excessTurn(wrap), to = excessTurn(org);
  check(`phone: the outline turns less than organic's (${tw.toFixed(0)}° vs ${to.toFixed(0)}° beyond convex)`, tw <= to);
  check('phone: no folds', wrap.fold <= 1.5, `(${wrap.fold.toFixed(1)} mm)`);
}

// ---------- pockets: shallow ones bridged, deep ones kept ----------
{
  // Three blocks in a row; the middle one is set back from the front (−Y) by `d`.
  const row = (d: number) => [part(-45, 0, 30, 30, 30, 60), part(0, d / 2, 30, 60, 30 - d, 60), part(45, 0, 30, 30, 30, 60)];
  const front = (d: number): [number, number, number] => [0, -15 - settings.clearance - settings.wall + d - 1.5, 30];
  for (const [d, filled] of [[6, true], [30, false]] as const) {
    const w = generateEnclosure('wrap', row(d), settings, {span: 24}, 'full')!;
    const o = generateEnclosure('organic', row(d), settings, {blend: 6}, 'full')!;
    const p = front(d);
    check(`a ${d} mm deep pocket is ${filled ? 'bridged' : 'kept'} by the shrink wrap (${L(w.volume)}; organic ${L(o.volume)})`,
      inside(w, p) === filled && w.ok && w.fold <= 1.5 && (!filled || w.volume > o.volume), `fallback ${w.fallback}`);
    if (filled) check('  …and its front runs straight across', excessTurn(w) < excessTurn(o) + 1, `(${excessTurn(w).toFixed(0)}° vs ${excessTurn(o).toFixed(0)}°)`);
  }
}

// ---------- span ----------
{
  const plates = [part(-30, 0, 40, 8, 50, 80), part(0, 0, 30, 8, 50, 60), part(30, 0, 45, 8, 50, 90)];
  const a = generateEnclosure('wrap', plates, settings, {span: 8}, 'full')!;
  const b = generateEnclosure('wrap', plates, settings, {span: 40}, 'full')!;
  check(`a longer span bridges wider gaps: ${L(a.volume)} at 8 mm, ${L(b.volume)} at 40 mm`, b.volume >= a.volume && a.ok && b.ok);
}

console.log(`${pass}/${pass + fail} checks passed`);
if (fail) process.exitCode = 1;
