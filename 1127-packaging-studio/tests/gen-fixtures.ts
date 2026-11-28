// Writes the STEP fixtures used by the import and speed tests (tests/fixtures/):
//   nested.step              a small drive unit: sub-assemblies, repeated screws, a turned instance
//   stress_flat_120.step     120 curved parts in one level (filleted boxes, cylinders, spheres, cones)
//   stress_flat_480.step     the same with 480 parts (about 10 MB)
//   stress_nested_600.step   20 modules × (board + 24 screws + 5 caps) = 600 instances of 3 products
// Run: node tests/run-cad.mjs tests/gen-fixtures.ts
import fs from 'node:fs';
import path from 'node:path';
import opencascade from 'replicad-opencascadejs';
import * as R from 'replicad';
import {makeSolids, writeStepTree, type SolidSpec, type StepNode} from '../src/cad/solids';

declare const process: {env: Record<string, string | undefined>};
const ROOT = process.env.DPS_ROOT ?? '.';
const oc = await (opencascade as unknown as (o: object) => Promise<any>)({locateFile: () => process.env.DPS_WASM!});
R.setOC(oc);
const S = makeSolids(oc, R);
const dir = path.join(ROOT, 'tests/fixtures');
fs.mkdirSync(dir, {recursive: true});
type V = [number, number, number];
const spec = (name: string, color: string, extra: object): SolidSpec =>
  ({id: name, name, color, position: [0, 0, 0], rotation: [0, 0, 0], ...extra}) as SolidSpec;
const leaf = async (name: string, color: string, extra: object): Promise<StepNode> =>
  ({name, color, shape: (await S.build(spec(name, color, extra))).shape as R.Shape3D});
const at = (node: StepNode, position: V, rotation: V = [0, 0, 0]) => ({node, position, rotation});
const write = (file: string, root: StepNode) => {
  const t0 = Date.now();
  const bytes = writeStepTree(oc, R, root, 'AP214');
  fs.writeFileSync(path.join(dir, file), bytes);
  console.log(`${file}: ${(bytes.length / 1048576).toFixed(2)} MB in ${Date.now() - t0} ms`);
};

// ---- nested.step: Drive unit ----
const screw = await leaf('M3 screw', '#9aa3ad', {kind: 'cylinder', d: 3, h: 10});
const motorBody = await leaf('Motor can', '#5b6b7d', {kind: 'cylinder', d: 24, h: 30});
const board = await leaf('PCB', '#2f8f5b', {kind: 'cuboid', x: 50, y: 30, z: 1.6});
const header = await leaf('Header', '#30343a', {kind: 'cuboid', x: 8, y: 2.5, z: 8.5, r: 0.3});
const battery = await leaf('Battery pack', '#e0a43a', {kind: 'cuboid', x: 40, y: 20, z: 12, r: 1.5});
const fan = await leaf('Fan', '#4f5d75', {kind: 'cylinder', d: 30, h: 8});
const motor: StepNode = {name: 'Motor assy', children: [
  at(motorBody, [0, 0, 15]),
  ...[[-8, -8], [8, -8], [8, 8], [-8, 8]].map(([x, y]) => at(screw, [x, y, -5], [180, 0, 0]))
]};
const pcb: StepNode = {name: 'PCB assy', children: [
  at(board, [0, 0, 0.8]),
  ...[0, 1, 2, 3, 4, 5].map(i => at(header, [-20 + i * 8, 10, 5.85]))
]};
write('nested.step', {name: 'Drive unit', children: [
  at(motor, [60, 0, 0]),
  at(pcb, [0, 0, 0]),
  at(pcb, [0, 50, 0], [0, 0, 90]),
  at(battery, [-50, 0, 6]),
  at(fan, [0, -40, 4], [90, 0, 0])
]});

// ---- stress_flat_120.step ----
const kinds = [
  (i: number) => ({kind: 'cuboid', x: 12 + (i % 5) * 4, y: 10 + (i % 3) * 3, z: 6 + (i % 4) * 2, r: 1.5}),
  (i: number) => ({kind: 'cylinder', d: 6 + (i % 6) * 4, h: 8 + (i % 4) * 5}),
  (i: number) => ({kind: 'sphere', d: 8 + (i % 5) * 3}),
  (i: number) => ({kind: 'cone', d1: 14 + (i % 3) * 4, d2: 4 + (i % 2) * 3, h: 12 + (i % 3) * 4})
];
const colors = ['#5b8def', '#e0a43a', '#2f8f5b', '#e86a5b', '#8a6fd1', '#4fb6c9'];
for (const N of [120, 480]) {
  const flat: StepNode = {name: `Stress ${N}`, children: []};
  for (let i = 0; i < N; i++) {
    const n = await leaf(`Part ${i + 1}`, colors[i % colors.length], kinds[i % kinds.length](i));
    flat.children!.push(at(n, [(i % 24) * 40, Math.floor(i / 24) * 40, 20], [0, 0, (i * 17) % 90]));
  }
  write(`stress_flat_${N}.step`, flat);
}

// ---- stress_nested_600.step ----
const cap = await leaf('Capacitor', '#3a6fb0', {kind: 'cylinder', d: 8, h: 11});
const modBoard = await leaf('Module board', '#2f8f5b', {kind: 'cuboid', x: 60, y: 40, z: 1.6, r: 2});
const module: StepNode = {name: 'Module', children: [
  at(modBoard, [0, 0, 0.8]),
  ...Array.from({length: 24}, (_, k) => at(screw, [-27 + (k % 12) * 4.9, k < 12 ? -17 : 17, 6.6])),
  ...Array.from({length: 5}, (_, k) => at(cap, [-20 + k * 10, 0, 7.1]))
]};
write('stress_nested_600.step', {name: 'Rack', children: Array.from({length: 20}, (_, i) =>
  at(module, [(i % 5) * 70, Math.floor(i / 5) * 50, 0], [0, 0, i % 2 ? 180 : 0]))});
