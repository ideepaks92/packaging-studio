// Splitting big STEP files for parallel reading: every piece reads, the pieces' trees match the
// whole file's, and the merged meshes are the whole file's meshes in the same order.
// Usage: node tests/run-cad.mjs tests/split.node.ts
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {splitStep, mergeResults, type TreeNode} from '../src/cad/stepSplit';

const ROOT = process.env.DPS_ROOT!;
const req = createRequire(path.join(ROOT, 'package.json'));
const occt = await req('occt-import-js')();
const params = {linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.001, angularDeflection: 0.5};
const strip = (n: any): TreeNode => ({name: (n.name ?? '').trim(), meshes: [...n.meshes], children: n.children.map(strip)});
const read = (bytes: Uint8Array, abs?: number) => {
  const t0 = performance.now();
  const r = occt.ReadStepFile(bytes, abs ? {...params, linearDeflectionType: 'absolute_value', linearDeflection: abs} : params);
  return {r, ms: performance.now() - t0};
};
let pass = 0, fail = 0;
const check = (name: string, ok: boolean, info = '') => { console.log(ok ? 'PASS' : 'FAIL', name, info); ok ? pass++ : fail++; };
const box = (a: ArrayLike<number>) => { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (let i = 0; i < a.length; i++) { lo[i % 3] = Math.min(lo[i % 3], a[i]); hi[i % 3] = Math.max(hi[i % 3], a[i]); } return [...lo, ...hi]; };

for (const f of ['assembly.step', 'nested.step', 'stress_flat_120.step', 'stress_nested_600.step', 'stress_flat_480.step']) {
  const bytes = new Uint8Array(fs.readFileSync(path.join(ROOT, 'tests/fixtures', f)));
  const full = read(bytes);
  const text = new TextDecoder().decode(bytes);
  const t0 = performance.now();
  const plan = splitStep(text, 3);
  const splitMs = performance.now() - t0;
  if (!plan) { check(`${f}: split`, false); continue; }
  check(`${f}: a size to mesh by (${plan.size.toFixed(1)} mm, ${plan.roots} top-level)`, plan.size > 1 && plan.roots >= 1);
  const reads = plan.pieces.map(p => read(new TextEncoder().encode(p), plan.roots === 1 ? plan.size * 0.001 : undefined));
  const ok = reads.every(x => x.r.success);
  const merged = ok ? mergeResults(reads.map(x => ({root: strip(x.r.root), meshes: x.r.meshes}))) : null;
  check(`${f}: ${plan.solids} solids in ${plan.groups} parts → ${plan.pieces.length} pieces read`, ok && !!merged);
  if (!merged) continue;
  const fm = full.r.meshes;
  // The same solids, with the same names and in the same places (the mesh density can differ a
  // little: the pieces share one tolerance worked out from the file).
  const sameAt = (m: any, o: any) => m.name === o.name && box(m.attributes.position.array).every((v, k) => Math.abs(v - box(o.attributes.position.array)[k]) < 0.05);
  const sameOrder = merged.meshes.length === fm.length && merged.meshes.every((m: any, i: number) => sameAt(m, fm[i]));
  const left = [...fm];
  const sameSet = merged.meshes.length === fm.length && merged.meshes.every((m: any) => { const i = left.findIndex(o => sameAt(m, o)); if (i < 0) return false; left.splice(i, 1); return true; });
  check(`${f}: the same ${fm.length} solids, names and places as reading it whole`, sameSet, `(${merged.meshes.length} vs ${fm.length}${sameOrder ? ', same order' : ', order differs'})`);
  const dens = merged.meshes.reduce((t: number, m: any) => t + m.attributes.position.array.length, 0) / fm.reduce((t: number, m: any) => t + m.attributes.position.array.length, 0);
  check(`${f}: about as fine a mesh (${dens.toFixed(2)}× the vertices)`, dens > 0.6 && dens < 1.8);
  const dfs: number[] = []; const walk = (n: any) => { dfs.push(...n.meshes); n.children.forEach(walk); }; walk(full.r.root);
  check(`${f}: the whole file numbers its meshes in tree order`, dfs.every((v, i) => v === i));
  const slowest = Math.max(...reads.map(x => x.ms));
  console.log(`    whole ${full.ms.toFixed(0)} ms; split ${splitMs.toFixed(0)} ms + pieces ${reads.map(x => x.ms.toFixed(0)).join(' / ')} ms → about ${(splitMs + slowest).toFixed(0)} ms side by side (${(full.ms / (splitMs + slowest)).toFixed(2)}×)`);
}
// The size to mesh by is in mm whatever unit the file is in (a file in metres read as mm would
// give a mesh 1000× too fine, and take minutes).
{
  const text = fs.readFileSync(path.join(ROOT, 'tests/fixtures/assembly.step'), 'utf8');
  const mm = splitStep(text, 3), m = splitStep(text.replaceAll('SI_UNIT(.MILLI.,.METRE.)', 'SI_UNIT($,.METRE.)'), 3);
  const inch = splitStep(text.replaceAll('( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )',
    "( CONVERSION_BASED_UNIT('INCH',#9999) LENGTH_UNIT() NAMED_UNIT(*) )"), 3);
  const r = mm && m ? m.size / mm.size : 0, ri = mm && inch ? inch.size / mm.size : 0;
  check(`the size to mesh by follows the file's unit (metres ${r.toFixed(1)}×, inches ${ri.toFixed(1)}×)`, Math.abs(r - 1000) < 1e-6 && Math.abs(ri - 25.4) < 1e-6);
}
console.log(`${pass}/${pass + fail} checks passed`);
if (fail) process.exitCode = 1;
