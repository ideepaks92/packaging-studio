// Design review rules under Node: each rule on a small made-up layout.
// Run: node tests/run-cad.mjs tests/review.node.ts
import fs from 'node:fs';
import path from 'node:path';
import type {Part, Settings, Vec3} from '../src/app/types';
import {applyAutoFit, worldBox} from '../src/app/layout';
import {reviewVariant, kindOf, type Note} from '../src/app/review';
import {shapeVolume} from '../src/shapes/library';

declare const process: {env: Record<string, string | undefined>; exitCode?: number};
const ROOT = process.env.DPS_ROOT ?? '.';
const results: {name: string; pass: boolean; error?: string; ms: number}[] = [];
const assert = (c: unknown, m: string) => { if (!c) throw new Error(m); };
async function check(name: string, fn: () => void) {
  const t0 = Date.now();
  try { fn(); results.push({name, pass: true, ms: Date.now() - t0}); console.log('PASS', name); }
  catch (e) { results.push({name, pass: false, error: String((e as Error)?.message ?? e), ms: Date.now() - t0}); console.log('FAIL', name, '\n   ', (e as Error)?.message ?? e); }
}
const S: Settings = {units: 'mm', upAxis: 'Z', wall: 2.5, clearance: 2};
let n = 0;
const box = (name: string, size: Vec3, at: Vec3, extra: Partial<Part> = {}): Part =>
  ({id: 'p' + ++n, name, role: 'component', color: '#888888', shape: {type: 'cuboid', params: {x: size[0], y: size[1], z: size[2], r: 0}}, position: at, rotation: [0, 0, 0], ...extra});
const housing = (r = 6): Part => ({id: 'body', name: 'Housing', role: 'body', fit: 'fit', color: '#cccccc', shape: {type: 'cuboid', params: {x: 10, y: 10, z: 10, r}}, position: [0, 0, 0], rotation: [0, 0, 0]});
function run(parts: Part[], settings = S) {
  const fitted = applyAutoFit(parts, settings);
  const body = fitted.find(p => p.role === 'body')!;
  const b = worldBox(body);
  const inner = [0, 1, 2].map(i => b.max[i] - b.min[i] - 2 * settings.wall);
  const iv = inner[0] * inner[1] * inner[2];
  const cv = fitted.filter(p => p.role === 'component').reduce((t, p) => t + shapeVolume(p.shape), 0);
  return reviewVariant({parts: fitted, body, bodyBox: b, settings, packing: cv / iv, outerVolume: shapeVolume(body.shape), innerVolume: iv, L: (mm: number) => mm.toFixed(1) + ' mm'});
}
const find = (notes: Note[], prefix: string) => notes.find(x => x.id.startsWith(prefix));

await check('part kinds come from their names', () => {
  const cases: [string, string][] = [['USB-C port', 'port'], ['Power button', 'control'], ['OLED display', 'display'], ['Li-ion cell', 'battery'], ['Light pipe', 'light'], ['Main PCB', 'pcb'], ['M3 screw', 'metal'], ['BLE antenna', 'antenna'], ['Speaker', 'acoustic'], ['Cooling fan', 'fan'], ['Bracket', 'metal'], ['Thing', 'other']];
  for (const [name, kind] of cases) assert(kindOf(name) === kind, `${name} → ${kindOf(name)}, expected ${kind}`);
});

await check('a deep display and a port inside the wall are flagged, with a move that reaches the face', () => {
  const parts = [housing(), box('Display', [60, 4, 40], [0, -2, 30]), box('Main PCB', [70, 1.6, 50], [0, 6, 30]), box('Cell', [50, 10, 30], [0, 16, 30]),
    box('Knob', [12, 12, 12], [0, -24, 30]), box('USB-C port', [9, 7, 3.5], [10, 8, 12])];
  const r = run(parts);
  const d = find(r.notes, 'use.display.depth')!;
  assert(d.level === 'important' && /behind the front face/.test(d.title), 'display: ' + JSON.stringify(d));
  // The knob is in front of the display: no automatic move, and it is named.
  assert(!d.fix && /Knob/.test(d.detail), 'blocked by the knob: ' + d.detail);
  const port = find(r.notes, 'use.port:')!;
  assert(port && port.level === 'important' && port.fix?.kind === 'move', 'port flagged with a move: ' + JSON.stringify(port));
});

await check('sharp box edges and inside corners get a radius fix; thick walls a wall fix', () => {
  const r = run([housing(0), box('A', [40, 30, 20], [0, 0, 10]), box('B', [20, 20, 20], [40, 0, 10])], {...S, wall: 4});
  const f = find(r.notes, 'form.radius')!;
  assert(f.level === 'consider' && f.fix?.kind === 'radius' && f.fix.r >= 5, 'edge radius: ' + JSON.stringify(f));
  const ir = find(r.notes, 'make.innerRadius')!;
  assert(ir && ir.fix?.kind === 'radius' && (ir.fix as {r: number}).r >= 5, 'inside radius ≥ wall + 1: ' + JSON.stringify(ir));
  const w = find(r.notes, 'make.wall')!;
  assert(w.level === 'consider' && w.fix?.kind === 'wall', 'wall: ' + JSON.stringify(w));
});

await check('a heavy battery up high, and a tall narrow product, are flagged', () => {
  const r = run([housing(), box('Battery pack', [40, 30, 30], [0, 0, 130]), box('Board', [30, 25, 1.6], [0, 0, 10]), box('Spacer', [10, 10, 100], [0, 0, 60])]);
  assert(find(r.notes, 'use.battery.high')?.level === 'consider', 'battery high');
  const s = find(r.notes, 'use.stability')!;
  assert(s.level === 'important' || s.level === 'consider', 'tips easily: ' + JSON.stringify(s));
  assert(r.summary.tipDeg !== null && r.summary.tipDeg < 20, 'tip angle ' + r.summary.tipDeg);
});

await check('split line: found where no part crosses; reported when every plane is blocked', () => {
  const free = run([housing(), box('Lower', [60, 40, 20], [0, 0, 10]), box('Upper', [60, 40, 20], [0, 0, 34])]);
  const s = find(free.notes, 'make.split')!;
  assert(s.level === 'good' && /Z = /.test(s.title), 'split found: ' + s.title);
  const blocked = run([housing(), box('Long X', [80, 10, 10], [0, 0, 0]), box('Long Y', [10, 80, 10], [0, 0, 12]), box('Long Z', [10, 10, 80], [20, 20, 0])]);
  assert(find(blocked.notes, 'make.split')?.level === 'consider', 'no free plane');
});

await check('screw bosses: busy corners are named', () => {
  const r = run([housing(), box('Core', [60, 40, 20], [0, 0, 10]), box('Corner part', [12, 12, 10], [-40, -26, 10]), box('Other corner', [12, 12, 10], [40, 26, 10])]);
  const b = find(r.notes, 'make.bosses')!;
  assert(b.level === 'consider' && /Corner part/.test(b.detail) && /front-left/.test(b.detail), 'bosses: ' + b.detail);
});

await check('a near-square front and nearly empty inside are flagged; a 4:3 front is praised', () => {
  const sq = run([housing(), box('Display', [100, 4, 96], [0, -20, 50]), box('Small', [10, 10, 10], [0, 20, 10])]);
  assert(find(sq.notes, 'form.ratio')?.level === 'consider', 'near-square front: ' + JSON.stringify(find(sq.notes, 'form.ratio')));
  assert(find(sq.notes, 'form.packing')?.level === 'consider', 'mostly air');
  const ok = run([housing(), box('Display', [115.4, 6, 84.6], [0, 0, 50])]);
  assert(find(ok.notes, 'form.ratio')?.level === 'good', '4:3 front: ' + JSON.stringify(find(ok.notes, 'form.ratio')));
});

const passed = results.filter(r => r.pass).length;
console.log(`${passed}/${results.length} checks passed`);
fs.mkdirSync(path.join(ROOT, 'tests/output'), {recursive: true});
fs.writeFileSync(path.join(ROOT, 'tests/output/RESULTS_REVIEW.json'), JSON.stringify({suite: 'review', ran: new Date().toISOString(), passed, total: results.length, results}, null, 2) + '\n');
if (passed !== results.length) process.exitCode = 1;
