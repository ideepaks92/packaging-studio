// Exports: STEP assembly (OpenCascade worker), 3MF, STL, GLB, CSV/JSON report, PNG; and the
// exact fit check that runs before an export.
import * as THREE from 'three';
import {zipSync, strToU8} from 'fflate';
import {GLTFExporter} from 'three/examples/jsm/exporters/GLTFExporter.js';
import type {Part, Project, Settings, Variant, Vec3} from '../app/types';
import {GENERATED, shapeGeometry, shapeVolume} from '../shapes/library';
import {clearanceOf, enclosedBy, innerSpec, keepoutPart, pairClearance} from '../app/rules';
import {boxGap, boxSize, worldBox} from '../app/layout';
import {checkUnitMap, sameUnit} from '../app/assemblies';
import {indexPairRules} from '../app/pairRules';
import type {Enclosure} from '../app/enclosure';
import type {SolidSpec} from '../cad/solids';
import {cadKernel, type Progress} from '../cad/occt';
import {cacheGet, cachePut} from '../app/library';
import {writeStl} from './stl';
import type {CheckResult} from '../checks/live';
import type {VariantStats} from '../app/stats';

export interface ExportInput {
  project: Project;
  variant: Variant;
  settings: Settings;
  /** Parts to export, in order (hidden body options already left out). */
  parts: Part[];
  /** Generated bodies' current surfaces. */
  enc: Record<string, Enclosure | undefined>;
  includeKeepouts: boolean;
}

const D2R = THREE.MathUtils.degToRad;
const matrixOf = (p: Part) => new THREE.Matrix4().compose(new THREE.Vector3(...p.position),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(D2R(p.rotation[0]), D2R(p.rotation[1]), D2R(p.rotation[2]), 'XYZ')), new THREE.Vector3(1, 1, 1));

export const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim() || 'part';

// ---------- world meshes ----------
export interface WorldMesh {id: string; name: string; color: string; positions: Float32Array; indices: Uint32Array; assembly?: string}

function indexedOf(g: THREE.BufferGeometry): {positions: Float32Array; indices: Uint32Array} {
  const pos = g.getAttribute('position').array as Float32Array;
  let idx: Uint32Array;
  if (g.index) idx = Uint32Array.from(g.index.array);
  else { idx = new Uint32Array(pos.length / 3); for (let i = 0; i < idx.length; i++) idx[i] = i; }
  return {positions: Float32Array.from(pos), indices: idx};
}

/** Every exported part as a triangle mesh in world mm. Hollow bodies include their inner wall (facing in). */
export function worldMeshes(inp: ExportInput): WorldMesh[] {
  const out: WorldMesh[] = [];
  const list = inp.includeKeepouts ? inp.parts.flatMap(p => { const k = keepoutPart(p); return k ? [p, {...k, name: p.name + ' keep-out'}] : [p]; }) : inp.parts;
  for (const p of list) {
    let positions: Float32Array, indices: Uint32Array;
    if (GENERATED.has(p.shape.type)) {
      const e = inp.enc[p.id];
      if (!e) continue;
      positions = Float32Array.from(e.positions);
      indices = Uint32Array.from(e.indices);
    } else {
      const g = shapeGeometry(p.shape).applyMatrix4(matrixOf(p));
      ({positions, indices} = indexedOf(g));
      g.dispose();
    }
    if (p.role === 'body' && p.hollow) {
      const inner = innerSpec(p, inp.settings.wall);
      if (inner) {
        const g = shapeGeometry(inner).applyMatrix4(matrixOf(p));
        const m = indexedOf(g);
        g.dispose();
        const n = positions.length / 3;
        const P = new Float32Array(positions.length + m.positions.length);
        P.set(positions); P.set(m.positions, positions.length);
        const I = new Uint32Array(indices.length + m.indices.length);
        I.set(indices);
        for (let t = 0; t < m.indices.length; t += 3) { // flipped so the cavity faces inward
          I[indices.length + t] = m.indices[t] + n; I[indices.length + t + 1] = m.indices[t + 2] + n; I[indices.length + t + 2] = m.indices[t + 1] + n;
        }
        positions = P; indices = I;
      }
    }
    out.push({id: p.id, name: p.name, color: p.color, positions, indices, ...(p.assembly && p.role === 'component' ? {assembly: p.assembly} : {})});
  }
  return out;
}

// ---------- STL ----------
export function stlFiles(meshes: WorldMesh[], mode: 'merged' | 'zip', base: string): {name: string; data: Uint8Array} {
  if (mode === 'merged') return {name: base + '.stl', data: new Uint8Array(writeStl(meshes, base))};
  const files: Record<string, Uint8Array> = {};
  const used = new Set<string>();
  for (const m of meshes) {
    let n = safeName(m.name), k = 2;
    while (used.has(n)) n = safeName(m.name) + ' ' + k++;
    used.add(n);
    files[n + '.stl'] = new Uint8Array(writeStl([m], m.name));
  }
  return {name: base + ' STL.zip', data: zipSync(files)};
}

// ---------- 3MF ----------
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function threeMf(meshes: WorldMesh[], title: string): Uint8Array {
  const mats = meshes.map(m => `<base name="${esc(m.name)}" displaycolor="${m.color.toUpperCase()}FF"/>`).join('');
  const objs = meshes.map((m, i) => {
    const v: string[] = [];
    for (let k = 0; k < m.positions.length; k += 3) v.push(`<vertex x="${+m.positions[k].toFixed(4)}" y="${+m.positions[k + 1].toFixed(4)}" z="${+m.positions[k + 2].toFixed(4)}"/>`);
    const t: string[] = [];
    for (let k = 0; k < m.indices.length; k += 3) t.push(`<triangle v1="${m.indices[k]}" v2="${m.indices[k + 1]}" v3="${m.indices[k + 2]}"/>`);
    return `<object id="${i + 2}" type="model" name="${esc(m.name)}" pid="1" pindex="${i}"><mesh><vertices>${v.join('')}</vertices><triangles>${t.join('')}</triangles></mesh></object>`;
  }).join('');
  const items = meshes.map((_, i) => `<item objectid="${i + 2}"/>`).join('');
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<metadata name="Title">${esc(title)}</metadata><metadata name="Application">Design Packaging Studio</metadata>
<resources><basematerials id="1">${mats}</basematerials>${objs}</resources><build>${items}</build></model>`;
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(model)
  });
}

// ---------- GLB ----------
export async function glb(meshes: WorldMesh[], title: string, assemblies: {id: string; name: string; parent?: string}[] = []): Promise<Uint8Array> {
  const scene = new THREE.Scene();
  scene.name = title;
  // Assemblies become named groups (nodes) holding their parts, as in the parts list.
  const groups = new Map(assemblies.map(a => { const g = new THREE.Group(); g.name = a.name; return [a.id, g]; }));
  for (const a of assemblies) (a.parent && groups.get(a.parent) ? groups.get(a.parent)! : scene).add(groups.get(a.id)!);
  for (const m of meshes) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
    g.setIndex(new THREE.BufferAttribute(m.indices, 1));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({color: m.color, roughness: 0.6, metalness: 0.05}));
    mesh.name = m.name;
    (m.assembly && groups.get(m.assembly) ? groups.get(m.assembly)! : scene).add(mesh);
  }
  // Leave out groups with no parts in them.
  const empty = (g: THREE.Object3D): boolean => g.children.every(c => c instanceof THREE.Group && empty(c));
  for (const g of groups.values()) if (g.parent && empty(g)) g.parent.remove(g);
  // glTF is Y-up: turn the Z-up model so viewers show it upright.
  scene.rotation.x = -Math.PI / 2;
  const buf = await new GLTFExporter().parseAsync(scene, {binary: true}) as ArrayBuffer;
  return new Uint8Array(buf);
}

// ---------- STEP ----------
/** Largest STEP file the exact check reads for its real solids (bytes). */
const CHECK_STEP_MAX = 25e6;

/** The key of a part's STEP file (the same for every part from that file). */
function stepKeyOf(p: Part): string | null {
  const s = p.source;
  if (!s) return null;
  if (s.kind === 'file') return s.format === 'step' ? 'file:' + s.fileId : null;
  return 'stepfile:' + s.id + ':' + (s.sha256 ?? '');
}

/** STEP bytes read during one export or check, by file key: every part of a file shares one copy. */
type FileMemo = Map<string, Promise<ArrayBuffer | null>>;

function stepBytesOf(p: Part, signal?: AbortSignal, memo?: FileMemo): Promise<ArrayBuffer | null> {
  const k = stepKeyOf(p);
  if (!k) return Promise.resolve(null);
  let job = memo?.get(k);
  if (!job) { job = readStepBytes(p, signal); memo?.set(k, job); }
  return job;
}

async function readStepBytes(p: Part, signal?: AbortSignal): Promise<ArrayBuffer | null> {
  const s = p.source;
  if (!s) return null;
  if (s.kind === 'file') return s.format === 'step' ? cacheGet('file:' + s.fileId) : null;
  const key = 'stepfile:' + s.id + ':' + (s.sha256 ?? '');
  const hit = await cacheGet(key);
  if (hit) return hit;
  try {
    const r = await fetch(s.stepUrl, {signal});
    if (!r.ok) return null;
    const data = await r.arrayBuffer();
    void cachePut(key, data);
    return data;
  } catch {
    return null; // offline: the faceted mesh or box is used instead
  }
}

/** What the CAD worker builds for a part. */
export async function solidSpecOf(p: Part, inp: Pick<ExportInput, 'enc' | 'settings'>, opts: {forCheck?: boolean; signal?: AbortSignal; files?: FileMemo} = {}): Promise<SolidSpec | null> {
  const base = {id: p.id, name: p.name, color: p.color, position: p.position, rotation: p.rotation, hollow: p.role === 'body' && p.hollow ? inp.settings.wall : undefined,
    ...(p.assembly && p.role === 'component' ? {assembly: p.assembly} : {})};
  const P = p.shape.params;
  switch (p.shape.type) {
    case 'cube': return {...base, kind: 'cuboid', x: P.size, y: P.size, z: P.size, r: 0};
    case 'cuboid': return {...base, kind: 'cuboid', x: P.x, y: P.y, z: P.z, r: P.r ?? 0};
    case 'sphere': return {...base, kind: 'sphere', d: P.d};
    case 'cylinder': return {...base, kind: 'cylinder', d: P.d, h: P.h};
    case 'cone': return {...base, kind: 'cone', d1: P.d1, d2: P.d2, h: P.h};
    case 'lshape': case 'ushape': return {...base, kind: p.shape.type, x: P.x, y: P.y, z: P.z, tb: P.tb, ts: P.ts};
    case 'organic': case 'pebble': case 'wrap': {
      const e = inp.enc[p.id];
      return e ? {...base, kind: 'bspline', net: {rows: e.net.rows, cols: e.net.cols, poles: e.net.poles, caps: e.net.caps}} : null;
    }
    case 'mesh': {
      const size: Vec3 = [P.x, P.y, P.z];
      // The exact check uses the real solid of a STEP file on this computer too: far fewer faces
      // than its mesh, so it measures faster, and exactly. (A catalog part's file is fetched only
      // to export it.)
      if (!opts.forCheck || (p.source?.kind === 'file' && p.source.format === 'step')) {
        const file = await stepBytesOf(p, opts.signal, opts.files);
        // (A very large file is left to the export; the check measures its mesh.)
        if (file && !(opts.forCheck && file.byteLength > CHECK_STEP_MAX)) {
          const src = p.source!;
          const center = src.kind === 'file' ? src.center : [0, 0, 0] as Vec3;
          return {...base, kind: 'step', file, key: stepKeyOf(p)!, index: src.kind === 'file' ? src.index : undefined, center, size};
        }
      }
      const g = shapeGeometry(p.shape);
      const m = indexedOf(g);
      g.dispose();
      if (opts.forCheck && m.indices.length / 3 > 4000) return {...base, kind: 'bbox', size};
      return {...base, kind: 'mesh', positions: m.positions, indices: m.indices, size};
    }
  }
}

export interface StepReport {id: string; method: string; note?: string; volume?: number}

export async function stepFile(inp: ExportInput, opts: {progress?: (p: Progress) => void; signal?: AbortSignal; schema?: 'AP214' | 'AP242'} = {}): Promise<{data: Uint8Array; report: StepReport[]}> {
  const list = inp.includeKeepouts ? inp.parts.flatMap(p => { const k = keepoutPart(p); return k ? [p, {...k, name: p.name + ' keep-out', color: '#7c3aed'}] : [p]; }) : inp.parts;
  const specs: SolidSpec[] = [];
  const files: FileMemo = new Map();
  for (const p of list) {
    opts.progress?.({stage: `Preparing ${p.name}`});
    const s = await solidSpecOf(p, inp, {signal: opts.signal, files});
    if (s) specs.push(s);
  }
  const assemblies = (inp.variant.assemblies ?? []).map(a => ({id: a.id, name: a.name, ...(a.parent ? {parent: a.parent} : {})}));
  const title = inp.project.name + (inp.project.variants.length > 1 ? ' - ' + inp.variant.name : '');
  const r = await cadKernel.call('export', {parts: specs, schema: opts.schema ?? 'AP214', assemblies, title}, opts);
  return {data: new Uint8Array(r.step), report: r.report};
}

/** Volume two parts allowed to touch may share before it counts as an overlap, mm³ (OpenCascade's tolerance). */
const SHARED_MAX = 0.01;

// ---------- exact check ----------
export interface ExactResult {
  /** `overlap`: parts allowed to touch that go into each other. */
  rows: {a: string; b: string; kind: 'wall' | 'pair'; gap: number; need: number; ok: boolean; method: string; overlap?: boolean}[];
  failed: number;
  ms: number;
}

export async function exactCheck(inp: ExportInput, opts: {progress?: (p: Progress) => void; signal?: AbortSignal} = {}): Promise<ExactResult> {
  const t0 = performance.now();
  const comps = inp.parts.filter(p => p.role === 'component');
  const bodies = inp.parts.filter(p => p.role === 'body');
  const pairs: {a: string; b: string; kind: 'wall' | 'pair'; need: number; touch?: boolean}[] = [];
  for (const b of bodies) for (const c of enclosedBy(b, inp.parts)) pairs.push({a: c.id, b: b.id, kind: 'wall', need: clearanceOf(c, inp.settings.clearance)});
  // As the live checks: not inside a rigid assembly, and with the rules set between chosen parts.
  const units = checkUnitMap(inp.parts, inp.variant.assemblies);
  const rules = indexPairRules(inp.parts, inp.variant.assemblies, inp.variant.pairRules);
  for (let i = 0; i < comps.length; i++) for (let j = i + 1; j < comps.length; j++) {
    if (sameUnit(units, comps[i].id, comps[j].id)) continue;
    const need = pairClearance(comps[i], comps[j], inp.settings.clearance, rules);
    // Parts that may touch: the kernel also measures how much they share.
    if (boxGap(worldBox(comps[i]), worldBox(comps[j])) < need + 1) pairs.push({a: comps[i].id, b: comps[j].id, kind: 'pair', need, ...(need < 0.01 ? {touch: true} : {})});
  }
  const used = new Set(pairs.flatMap(p => [p.a, p.b]));
  const specs: SolidSpec[] = [];
  const files: FileMemo = new Map();
  for (const p of inp.parts) {
    if (!used.has(p.id)) continue;
    const s = await solidSpecOf({...p, hollow: false}, inp, {forCheck: true, signal: opts.signal, files});
    if (s) specs.push(s);
  }
  if (!pairs.length) return {rows: [], failed: 0, ms: 0};
  const r = await cadKernel.call('check', {parts: specs, pairs}, opts);
  const wall = inp.settings.wall;
  const rows = (r.distances as {a: string; b: string; kind: 'wall' | 'pair'; d: number; shared?: number}[]).map(d => {
    const need = pairs.find(p => p.a === d.a && p.b === d.b)!.need;
    const gap = d.kind === 'wall' ? d.d - wall : d.d;
    const method = [r.methods[d.a], r.methods[d.b]].includes('box') ? 'exact (box for dense meshes)' : 'exact';
    const overlap = (d.shared ?? 0) > SHARED_MAX;
    return {a: d.a, b: d.b, kind: d.kind, gap, need, ok: gap >= need - 0.01 && !overlap, method, ...(overlap ? {overlap} : {})};
  });
  return {rows, failed: rows.filter(x => !x.ok).length, ms: performance.now() - t0};
}

// ---------- report ----------
export function statsCsv(rows: VariantStats[], unit: 'mm' | 'in'): string {
  const k = unit === 'in' ? 1 / 25.4 : 1;
  const L = (v: number | null) => (v === null ? '' : (v / 1e6).toFixed(4));
  const n = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? '' : (v * k).toFixed(d));
  const q = (v: string | null) => '"' + (v ?? '').replace(/"/g, '""') + '"';
  const head = ['Config', 'Body', `X (${unit})`, `Y (${unit})`, `Z (${unit})`, `Inner X (${unit})`, `Inner Y (${unit})`, `Inner Z (${unit})`,
    'Outer volume (L)', 'Inner volume (L)', 'Component volume (L)', 'Packing ratio', `Min clearance (${unit})`, 'Issues', 'Result'];
  const lines = rows.map(r => [
    q(r.variant), q(r.body), n(r.size?.[0]), n(r.size?.[1]), n(r.size?.[2]), n(r.inner?.[0]), n(r.inner?.[1]), n(r.inner?.[2]),
    L(r.outerVolume), L(r.innerVolume), L(r.componentVolume), r.packing === null ? '' : (r.packing * 100).toFixed(1) + '%',
    n(r.minClearance), String(r.issues), r.pass ? 'pass' : 'fail'
  ].join(','));
  return [head.join(','), ...lines].join('\n') + '\n';
}

/** A variant's clearance rules by name, for the report. */
function rulesOf(v: Variant | undefined) {
  if (!v?.pairRules?.length) return undefined;
  const parts = new Map(v.parts.map(p => [p.id, p.name])), asms = new Map((v.assemblies ?? []).map(a => [a.id, a.name]));
  const name = (ref: string) => (ref.startsWith('a:') ? (asms.get(ref.slice(2)) ?? '?') + ' (assembly)' : parts.get(ref.slice(2)) ?? '?');
  return v.pairRules.map(r => ({between: r.items.map(g => g.map(name)), gap: r.gap, mayTouch: r.gap === 0}));
}

export function reportJson(project: Project, rows: VariantStats[], checks: Record<string, CheckResult>, exact: ExactResult | null, names: Map<string, string>,
  reviews: Record<string, {level: string; area: string; title: string; detail: string}[]> = {}) {
  return JSON.stringify({
    tool: 'Design Packaging Studio', version: __VERSION__, created: new Date().toISOString(), project: project.name, units: 'mm',
    settings: project.settings,
    variants: rows.map(({checks: _c, ...r}) => ({...r, designReview: reviews[r.variantId] ?? undefined, clearanceRules: rulesOf(project.variants.find(v => v.id === r.variantId)), issueList: (checks[r.variantId]?.issues ?? []).map(i => ({kind: i.kind, severity: i.severity, text: i.text, gap: i.gap, need: i.need, method: i.method === 'exact' ? 'live (exact surface)' : 'live (mesh, ±0.05 mm)'}))})),
    exactCheck: exact && {ms: Math.round(exact.ms), failed: exact.failed, rows: exact.rows.map(r => ({...r, a: names.get(r.a) ?? r.a, b: names.get(r.b) ?? r.b, gap: Math.round(r.gap * 1000) / 1000}))}
  }, null, 2);
}

export function componentVolume(parts: Part[]) {
  return parts.filter(p => p.role === 'component').reduce((t, p) => t + shapeVolume(p.shape), 0);
}
export {boxSize};

// ---------- download ----------
export function download(data: Uint8Array | string, name: string, mime = 'application/octet-stream') {
  const blob = new Blob([data as BlobPart], {type: mime});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 2000);
}

export function dataUrlBytes(url: string): Uint8Array {
  const b = atob(url.split(',')[1]);
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}
