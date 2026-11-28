// Enclosure engine stress check: 4 edge cases + 24 random overlapping/rotated layouts, every style.
// Every full-quality result must keep all part vertices inside (ray parity) and 6 mm away (min gap).
// Run: npx esbuild tests/enclosure.stress.ts --bundle --platform=node --format=esm --outfile=/tmp/stress.mjs && node /tmp/stress.mjs
// Optional env: SEED, BLEND, SOFT, SPAN, STYLES (comma separated).
import * as THREE from 'three';
import {generateEnclosure} from '../src/app/enclosure';
import {sampleProject} from '../src/app/sample';
import {SHAPES, defaultParams} from '../src/shapes/library';
import type {Part} from '../src/app/types';
const settings = {units: 'mm', upAxis: 'Z', wall: 3, clearance: 3} as any;
let seed = Number(process.env.SEED ?? 7); const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
function pts(p: Part, n = 30) {
  const g = SHAPES[p.shape.type].geometry(p.shape.params); const a = g.getAttribute('position');
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...p.rotation.map(THREE.MathUtils.degToRad) as any, 'XYZ'));
  const out: THREE.Vector3[] = []; const st = Math.max(1, Math.floor(a.count / n));
  for (let i = 0; i < a.count; i += st) out.push(new THREE.Vector3(a.getX(i), a.getY(i), a.getZ(i)).applyQuaternion(q).add(new THREE.Vector3(...p.position)));
  return out;
}
function inside(pt: THREE.Vector3, pos: Float32Array, idx: Uint32Array) {
  const ray = new THREE.Ray(pt, new THREE.Vector3(1, 0.0137, 0.0071).normalize());
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), t = new THREE.Vector3(); let n = 0;
  for (let i = 0; i < idx.length; i += 3) { a.fromArray(pos, idx[i]*3); b.fromArray(pos, idx[i+1]*3); c.fromArray(pos, idx[i+2]*3); if (ray.intersectTriangle(a, b, c, false, t)) n++; }
  return n % 2 === 1;
}
const mk = (type: any, position: number[], rotation = [0, 0, 0], params?: any): Part => ({id: Math.random().toString(36), name: type, role: 'component', shape: {type, params: params ?? defaultParams(type)}, position: position as any, rotation: rotation as any, color: '#888'});
const cases: [string, Part[]][] = [
  ['one cuboid', [mk('cuboid', [0, 0, 10])]],
  ['one sphere', [mk('sphere', [0, 0, 20])]],
  ['two far apart', [mk('cube', [-150, 0, 20]), mk('cylinder', [150, 40, 20])]],
  ['all shapes', ['cube', 'cuboid', 'sphere', 'cylinder', 'cone', 'lshape', 'ushape'].map((t, i) => mk(t, [i * 55 - 160, (i % 2) * 30, 25 + (i % 3) * 15], [i * 20, i * 35, i * 50]))],
];
const base = sampleProject().variants[0].parts.filter(p => p.role === 'component');
for (let r = 0; r < 24; r++) cases.push(['random ' + r, base.map(p => ({...p, position: p.position.map((v, i) => v + (rnd() - 0.5) * (i === 2 ? 40 : 80)) as any, rotation: [rnd() < 0.3 ? Math.round(rnd() * 8) * 45 : 0, 0, Math.round(rnd() * 12) * 15] as any}))]);
let fails = 0; const times: Record<string, number[]> = {}; const fallbacks: Record<string, number[]> = {};
for (const [label, comps] of cases) {
  const P = comps.flatMap(p => pts(p));
  for (const style of (process.env.STYLES ?? 'organic,wrap,pebble').split(',') as ('organic' | 'wrap' | 'pebble')[]) for (const q of ['draft', 'full'] as const) {
    const e = generateEnclosure(style, comps, settings, {blend: Number(process.env.BLEND ?? 10), soft: Number(process.env.SOFT ?? 50), span: Number(process.env.SPAN ?? 24)}, q);
    if (!e) { console.log('NULL', label, style, q); fails++; continue; }
    (times[style + ' ' + q] ??= []).push(e.ms);
    if (q === 'draft') continue;
    let out = 0; for (const p of P) if (!inside(p, e.positions, e.indices)) out++;
    const ok = out === 0 && e.minGap >= 5.95;
    if (!ok) { fails++; console.log('FAIL', label.padEnd(14), style, 'minGap', e.minGap.toFixed(2), 'outside', out, 'res', e.residual.toFixed(2), 'caps', e.net.caps); }
    (fallbacks[style] ??= []).push(e.fallback);
  }
}
for (const [k, v] of Object.entries(times)) { v.sort((a, b) => a - b); console.log(k.padEnd(14), 'median', v[v.length >> 1].toFixed(0), 'ms  p90', v[Math.floor(v.length * 0.9)].toFixed(0), 'ms  max', v[v.length - 1].toFixed(0)); }
for (const [k, v] of Object.entries(fallbacks)) console.log(k.padEnd(8), 'fallbacks', v.filter(x => x > 0).length, 'of', v.length, JSON.stringify(v));
console.log(`${cases.length} layouts × ${Object.keys(fallbacks).length} styles: ${fails} failures`);
