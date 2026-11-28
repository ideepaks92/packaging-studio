// OpenCascade checks under Node: the solids the STEP export and the exact check are built from.
// Run: node tests/run-cad.mjs   (bundles this file with esbuild, then runs it; writes tests/output/RESULTS_CAD.json)
import fs from 'node:fs';
import path from 'node:path';
import opencascade from 'replicad-opencascadejs';
import * as R from 'replicad';
import {makeSolids, stepTree, writeStep, writeStepTree, type SolidSpec} from '../src/cad/solids';
import {generateEnclosure} from '../src/app/enclosure';
import {sampleProject} from '../src/app/sample';
import {DEFAULT_SETTINGS} from '../src/app/types';

declare const process: {env: Record<string, string | undefined>; exitCode?: number};
const ROOT = process.env.DPS_ROOT ?? '.';
const WASM = process.env.DPS_WASM!;
const results: {name: string; pass: boolean; error?: string; ms: number}[] = [];
const assert = (c: unknown, m: string) => { if (!c) throw new Error(m); };
const near = (a: number, b: number, tol: number, m: string) => assert(Math.abs(a - b) <= tol, `${m}: expected ${b.toFixed(3)}, got ${a.toFixed(3)}`);
async function check(name: string, fn: () => Promise<void> | void) {
  const t0 = Date.now();
  try { await fn(); results.push({name, pass: true, ms: Date.now() - t0}); console.log('PASS', name, `(${Date.now() - t0} ms)`); }
  catch (e) { results.push({name, pass: false, error: String((e as Error)?.message ?? e), ms: Date.now() - t0}); console.log('FAIL', name, '\n   ', (e as Error)?.message ?? e); }
}

const t0 = Date.now();
const oc = await (opencascade as unknown as (o: object) => Promise<any>)({locateFile: () => WASM});
R.setOC(oc);
console.log('OpenCascade ready in', Date.now() - t0, 'ms');
const S = makeSolids(oc, R);
const vol = (s: R.AnyShape) => R.measureVolume(s as R.Shape3D);
const bbox = (s: R.AnyShape) => (s as R.Shape3D).boundingBox;
/** Is the world point inside the solid? (a tiny cube's common volume with it) */
const inside = (s: R.AnyShape, p: [number, number, number]) => {
  const probe = R.makeBaseBox(0.2, 0.2, 0.2).translate([p[0], p[1], p[2] - 0.1]);
  try { return vol((s as R.Shape3D).intersect(probe)) > 0.004; } catch { return false; }
};
const base = (id: string, extra: Partial<SolidSpec> = {}) => ({id, name: id, color: '#888888', position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], ...extra});

await check('cuboid with edge radius: centred, placed and filleted', async () => {
  const b = await S.build({...base('box', {position: [10, 20, 30]}), kind: 'cuboid', x: 40, y: 20, z: 10, r: 2} as SolidSpec);
  const bb = bbox(b.shape);
  near(bb.center[0], 10, 1e-6, 'centre x'); near(bb.center[2], 30, 1e-6, 'centre z');
  near(bb.width, 40, 1e-6, 'width');
  const exact = 40 * 20 * 10 - (4 - Math.PI) * 4 * (40 + 20 + 10) * 1 + 0; // edges lose (4−π)r² per mm; corners adjust slightly
  near(b.volume!, exact, 25, 'volume');
  assert(b.method === 'exact', 'exact');
});

await check('sphere, cylinder and frustum volumes match the formulas', async () => {
  const s = await S.build({...base('s'), kind: 'sphere', d: 20} as SolidSpec);
  near(s.volume!, (4 / 3) * Math.PI * 1000, 0.5, 'sphere');
  const c = await S.build({...base('c'), kind: 'cylinder', d: 20, h: 30} as SolidSpec);
  near(c.volume!, Math.PI * 100 * 30, 0.5, 'cylinder');
  near(bbox(c.shape).center[2], 0, 1e-6, 'cylinder centred');
  const k = await S.build({...base('k'), kind: 'cone', d1: 20, d2: 10, h: 30} as SolidSpec);
  near(k.volume!, Math.PI * 30 / 3 * (100 + 50 + 25), 0.5, 'frustum');
  const bb = bbox(k.shape);
  near(bb.center[2], 0, 1e-6, 'frustum centred');
  near(bb.width, 20, 1e-6, 'base diameter');
  assert(inside(k.shape, [8, 0, -14]) && !inside(k.shape, [8, 0, 14]), 'wide end at the bottom');
});

await check('L- and U-shapes match the display geometry (profile in XZ, depth along Y)', async () => {
  const L = await S.build({...base('L'), kind: 'lshape', x: 40, y: 20, z: 30, tb: 3, ts: 4} as SolidSpec);
  near(L.volume!, (40 * 3 + 4 * 27) * 20, 0.1, 'L volume');
  const bb = bbox(L.shape);
  near(bb.width, 40, 1e-6, 'x'); near(bb.height, 20, 1e-6, 'y'); near(bb.depth, 30, 1e-6, 'z');
  assert(inside(L.shape, [-18, 0, 10]) && !inside(L.shape, [10, 0, 10]) && inside(L.shape, [10, 0, -14]), 'upright on −X, foot along the bottom');
  const U = await S.build({...base('U'), kind: 'ushape', x: 24, y: 12, z: 14, tb: 3, ts: 3} as SolidSpec);
  near(U.volume!, (24 * 3 + 2 * 3 * 11) * 12, 0.1, 'U volume');
  assert(inside(U.shape, [10.5, 0, 5]) && !inside(U.shape, [0, 0, 5]), 'two uprights, open in the middle');
});

await check('rotation follows three.js XYZ order', async () => {
  const c = await S.build({...base('rot', {rotation: [90, 0, 0]}), kind: 'cylinder', d: 10, h: 40} as SolidSpec);
  const bb = bbox(c.shape);
  near(bb.height, 40, 1e-6, 'axis now along Y'); near(bb.depth, 10, 1e-6, 'z extent = diameter');
  const b = await S.build({...base('rot2', {rotation: [0, 0, 90], position: [5, 0, 0]}), kind: 'cuboid', x: 30, y: 10, z: 4} as SolidSpec);
  near(bbox(b.shape).height, 30, 1e-6, 'box turned onto Y');
});

const settings = {...DEFAULT_SETTINGS};
const comps = sampleProject().variants[0].parts.filter(p => p.role === 'component');
const organic = generateEnclosure('organic', comps, settings, {blend: 10}, 'full')!;
const pebble = generateEnclosure('pebble', comps, settings, {soft: 50}, 'full')!;

await check('organic and pebble bodies become closed B-spline solids with the mesh volume', async () => {
  for (const [name, e] of [['organic', organic], ['pebble', pebble]] as const) {
    assert(e && e.ok, name + ' enclosure built');
    const b = await S.build({...base(name), kind: 'bspline', net: e.net} as SolidSpec);
    near(b.volume! / e.volume, 1, 0.02, name + ' volume ratio');
    const faces = (b.shape as R.Shape3D).faces;
    assert(faces.some(f => f.geomType === 'BSPLINE_SURFACE'), name + ' has a B-spline face');
    for (const c of comps) assert(inside(b.shape, c.position), `${name} contains ${c.name}`);
  }
});

await check('exact gaps from components to the organic wall are at least clearance + wall', async () => {
  const body = (await S.build({...base('org'), kind: 'bspline', net: organic.net} as SolidSpec)).shape;
  let min = Infinity;
  for (const c of comps.slice(0, 4)) {
    const P = c.shape.params;
    const spec = c.shape.type === 'cuboid' ? {kind: 'cuboid', x: P.x, y: P.y, z: P.z, r: P.r ?? 0} : c.shape.type === 'cylinder' ? {kind: 'cylinder', d: P.d, h: P.h} : {kind: 'sphere', d: P.d};
    const part = (await S.build({...base(c.id, {position: c.position, rotation: c.rotation}), ...spec} as SolidSpec)).shape;
    min = Math.min(min, S.distanceToSurface(part, body));
  }
  assert(min >= settings.clearance + settings.wall - 0.05, `smallest gap ${min.toFixed(3)} mm`);
});

await check('hollow bodies: box and cylinder shelled by the wall; organic body offset inward', async () => {
  const w = 2;
  const box = await S.build({...base('hb', {hollow: w}), kind: 'cuboid', x: 50, y: 40, z: 30} as SolidSpec);
  near(box.volume!, 50 * 40 * 30 - 46 * 36 * 26, 0.5, 'box shell');
  const cyl = await S.build({...base('hc', {hollow: w}), kind: 'cylinder', d: 30, h: 40} as SolidSpec);
  near(cyl.volume!, Math.PI * (225 * 40 - 169 * 36), 1, 'cylinder shell');
  const org = await S.build({...base('ho', {hollow: w}), kind: 'bspline', net: organic.net} as SolidSpec);
  assert(!org.note, 'organic shelled: ' + org.note);
  // About the surface area times the wall: a tenth of this body, not nothing and not all of it.
  assert(org.volume! < organic.volume * 0.5 && org.volume! > organic.volume * 0.03, `shell volume ${org.volume!.toFixed(0)} of ${organic.volume.toFixed(0)}`);
  assert(new oc.BRepCheck_Analyzer(org.shape.wrapped, true, false).IsValid(), 'the shell is a valid solid');
});

await check('shrink wrap body: a closed B-spline solid with the mesh volume, holding every part, and shelled when hollow', async () => {
  const e = generateEnclosure('wrap', comps, settings, {span: 24}, 'full')!;
  assert(e && e.ok && e.fallback === 0, 'shrink wrap built as asked');
  const b = await S.build({...base('wr'), kind: 'bspline', net: e.net} as SolidSpec);
  near(b.volume! / e.volume, 1, 0.02, 'volume ratio');
  assert((b.shape as R.Shape3D).faces.some(f => f.geomType === 'BSPLINE_SURFACE'), 'a B-spline face');
  for (const c of comps) assert(inside(b.shape, c.position), 'contains ' + c.name);
  const h = await S.build({...base('wh', {hollow: 2}), kind: 'bspline', net: e.net} as SolidSpec);
  assert(!h.note, 'shelled: ' + h.note);
  assert(h.volume! < e.volume * 0.5 && h.volume! > e.volume * 0.03, `shell volume ${h.volume!.toFixed(0)} of ${e.volume.toFixed(0)}`);
  assert(new oc.BRepCheck_Analyzer(h.shape.wrapped, true, false).IsValid(), 'the shell is a valid solid');
});

let stepBytes: ArrayBuffer;
await check('STEP export: named, coloured solids, AP214 schema', async () => {
  const specs: SolidSpec[] = [
    {...base('a', {name: 'Battery', color: '#e0a43a', position: [-30, 0, 0]}), kind: 'cuboid', x: 20, y: 10, z: 8} as SolidSpec,
    {...base('b', {name: 'Speaker', color: '#5b6b7d', position: [30, 0, 0]}), kind: 'cylinder', d: 16, h: 6} as SolidSpec,
    {...base('c', {name: 'Organic body', color: '#8fc3b1'}), kind: 'bspline', net: pebble.net} as SolidSpec
  ];
  const built = [];
  for (const s of specs) { const b = await S.build(s); built.push({shape: b.shape, name: s.name, color: s.color}); }
  const file = writeStep(oc, R, built, 'AP214');
  stepBytes = file.slice().buffer;
  const txt = new TextDecoder().decode(stepBytes);
  const ap242 = new TextDecoder().decode(writeStep(oc, R, built.slice(0, 1), 'AP242'));
  assert(/AP242/.test(ap242.match(/FILE_SCHEMA[^;]*/)?.[0] ?? ''), 'AP242 when asked');
  for (const n of ['Battery', 'Speaker', 'Organic body']) assert(txt.includes(n), 'name ' + n);
  assert(txt.includes('COLOUR_RGB'), 'colours');
  assert(/AUTOMOTIVE_DESIGN/i.test(txt), 'AP214 schema: ' + txt.match(/FILE_SCHEMA[^;]*/)?.[0]);
  assert(txt.includes('B_SPLINE_SURFACE'), 'B-spline surface written');
  fs.writeFileSync(path.join(ROOT, 'tests/output/cad_export.step'), new Uint8Array(stepBytes));
});

await check('an imported STEP part is re-read, picked by index and placed', async () => {
  // The file above has its battery at x = −30: as a part centred at (5, 5, 5) it should land there.
  const b = await S.build({...base('imp', {position: [5, 5, 5]}), kind: 'step', file: stepBytes, index: 0, center: [-30, 0, 0], size: [20, 10, 8]} as SolidSpec);
  near(b.volume!, 1600, 0.5, 'battery volume');
  const bb = bbox(b.shape);
  near(bb.center[0], 5, 1e-3, 'placed x'); near(bb.center[2], 5, 1e-3, 'placed z');
});

await check('an imported mesh becomes a faceted solid; a huge one its bounding box', async () => {
  // A closed 10 mm cube as 12 triangles.
  const P = new Float32Array([-5, -5, -5, 5, -5, -5, 5, 5, -5, -5, 5, -5, -5, -5, 5, 5, -5, 5, 5, 5, 5, -5, 5, 5]);
  const I = new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);
  const m = await S.build({...base('mesh'), kind: 'mesh', positions: P, indices: I, size: [10, 10, 10]} as SolidSpec);
  assert(m.method === 'faceted', 'faceted, got ' + m.method + ' ' + (m.note ?? ''));
  near(Math.abs(m.volume!), 1000, 0.5, 'volume');
  const big = await S.build({...base('big'), kind: 'mesh', positions: P, indices: new Uint32Array(3 * 4001), size: [10, 20, 30]} as SolidSpec);
  assert(big.method === 'box' && /4,001|4001/.test(big.note ?? ''), 'bounding box with a note');
});

await check('distances: pair gap and gap to the inside of a wall', async () => {
  const a = (await S.build({...base('d1', {position: [-10, 0, 0]}), kind: 'cuboid', x: 10, y: 10, z: 10} as SolidSpec)).shape;
  const b = (await S.build({...base('d2', {position: [8, 0, 0]}), kind: 'sphere', d: 10} as SolidSpec)).shape;
  near(S.distance(a, b), 8, 1e-4, 'cube ↔ sphere');
  const shell = (await S.build({...base('d3'), kind: 'cuboid', x: 60, y: 30, z: 30} as SolidSpec)).shape;
  near(S.distanceToSurface(a, shell), 10, 1e-4, 'cube to the box wall');
});

await check('STEP export keeps assemblies: nested products, parts where they were', async () => {
  const specs: SolidSpec[] = [
    {...base('t1', {name: 'Can', color: '#5b6b7d', position: [60, 0, 15], assembly: 'motor'}), kind: 'cylinder', d: 24, h: 30} as SolidSpec,
    {...base('t2', {name: 'Screw', color: '#9aa3ad', position: [52, -8, -5], assembly: 'motor'}), kind: 'cylinder', d: 3, h: 10} as SolidSpec,
    {...base('t3', {name: 'Board', color: '#2f8f5b', position: [0, 0, 0.8], assembly: 'drive'}), kind: 'cuboid', x: 50, y: 30, z: 1.6} as SolidSpec,
    {...base('t4', {name: 'Housing', color: '#c8d0d8', position: [10, 0, 10]}), kind: 'cuboid', x: 120, y: 60, z: 50} as SolidSpec
  ];
  const built = [];
  for (const s of specs) { const b = await S.build(s); built.push({shape: b.shape, name: s.name, color: s.color, assembly: s.assembly}); }
  // An imported solid moved into place (it carries a location rather than moved geometry).
  const moved = await S.build({...base('t5', {name: 'Imported cell', position: [-40, 10, 3]}), kind: 'step', file: stepBytes, index: 0, center: [-30, 0, 0], size: [20, 10, 8]} as SolidSpec);
  built.push({shape: moved.shape, name: 'Imported cell', color: '#e0a43a', assembly: 'drive'});
  const tree = stepTree('Device', built, [{id: 'drive', name: 'Drive unit'}, {id: 'motor', name: 'Motor assy', parent: 'drive'}, {id: 'empty', name: 'Nothing'}]);
  assert(tree.children!.map(c => c.node.name).join() === 'Drive unit,Housing', 'top level: ' + tree.children!.map(c => c.node.name).join());
  const drive = tree.children![0].node;
  assert(drive.children!.map(c => c.node.name).join() === 'Motor assy,Board,Imported cell', 'Drive unit holds: ' + drive.children!.map(c => c.node.name).join());
  const file = writeStepTree(oc, R, tree, 'AP214');
  const txt = new TextDecoder().decode(file);
  for (const n of ['Device', 'Drive unit', 'Motor assy', 'Can', 'Screw', 'Board', 'Housing', 'Imported cell']) assert(new RegExp(`PRODUCT\\('${n}'`).test(txt), 'product ' + n);
  assert(!txt.includes("'Nothing'"), 'empty assembly left out');
  assert(!/PRODUCT\('Open CASCADE/.test(txt), 'no unnamed products');
  const nauo = (txt.match(/NEXT_ASSEMBLY_USAGE_OCCURRENCE/g) ?? []).length;
  assert(nauo === 7, 'seven placements (2 + 3 + 2), got ' + nauo);
  fs.writeFileSync(path.join(ROOT, 'tests/output/cad_export_tree.step'), file);
  // Read back: every solid is where it was in the world (the moved import too).
  const back = await R.importSTEP(new Blob([file]));
  const got: string[] = [];
  const ex = new oc.TopExp_Explorer(back.wrapped, oc.TopAbs_ShapeEnum.TopAbs_SOLID, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  for (; ex.More(); ex.Next()) {
    const b = new R.Solid(ex.Current()).boundingBox;
    got.push(b.center.map((v: number) => v.toFixed(1)).join(','));
  }
  ex.delete();
  for (const c of ['60.0,0.0,15.0', '52.0,-8.0,-5.0', '0.0,0.0,0.8', '-40.0,10.0,3.0', '10.0,0.0,10.0']) assert(got.includes(c), `a solid at ${c}: ${got.join(' | ')}`);
});

await check('writes the STEP assembly used by the import tests (tests/fixtures/assembly.step)', async () => {
  const specs: SolidSpec[] = [
    {...base('f1', {name: 'Battery pack', color: '#e0a43a', position: [0, 0, 6]}), kind: 'cuboid', x: 40, y: 20, z: 12} as SolidSpec,
    {...base('f2', {name: 'Motor', color: '#5b6b7d', position: [40, 0, 15]}), kind: 'cylinder', d: 24, h: 30} as SolidSpec,
    {...base('f3', {name: 'Knob', color: '#e86a5b', position: [-35, 0, 8]}), kind: 'sphere', d: 16} as SolidSpec
  ];
  const built = [];
  for (const s of specs) { const b = await S.build(s); built.push({shape: b.shape, name: s.name, color: s.color}); }
  const file = writeStep(oc, R, built, 'AP214');
  fs.mkdirSync(path.join(ROOT, 'tests/fixtures'), {recursive: true});
  fs.writeFileSync(path.join(ROOT, 'tests/fixtures/assembly.step'), file);
  assert(file.length > 1000, 'written');
});

const passed = results.filter(r => r.pass).length;
console.log(`${passed}/${results.length} checks passed`);
fs.mkdirSync(path.join(ROOT, 'tests/output'), {recursive: true});
fs.writeFileSync(path.join(ROOT, 'tests/output/RESULTS_CAD.json'), JSON.stringify({suite: 'cad', ran: new Date().toISOString(), passed, total: results.length, results}, null, 2) + '\n');
if (passed !== results.length) process.exitCode = 1;
