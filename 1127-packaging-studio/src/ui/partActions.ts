// Actions on the selection shared by the keyboard, the inspector, the parts list and the
// right-click menu: delete (with what it did to the body), merge an assembly into one part.
import * as THREE from 'three';
import type {Part, Vec3} from '../app/types';
import {
  asmIndex, commit, deleteParts, focusAsm, groupParts, notify, parts, renamingAsm, reveal, selection, shrinkToFit, undo, variantOf, type ToastAction
} from '../app/store';
import {GENERATED, localSize, shapeGeometry, shapeVolume} from '../shapes/library';
import {FITTABLE, applyAutoFit} from '../app/layout';
import {settingsFor} from '../app/rules';
import {project} from '../app/store';
import {cachePut, registerMesh} from '../app/library';
import {centreIndexed, encodeMesh, meshFrom} from '../io/meshbin';
import {uid} from '../app/sample';
import {asmRef, partRef, rewriteRules} from '../app/pairRules';
import {len, unitName, vol} from './units';

/** Fitted box-like bodies: size and volume now (generated bodies follow a moment later). */
function bodySizes(list: Part[]) {
  const out = new Map<string, {name: string; size: Vec3; volume: number; grow: boolean}>();
  for (const b of list) {
    if (b.role !== 'body' || !b.fit || b.fit === 'off' || !FITTABLE.has(b.shape.type) || GENERATED.has(b.shape.type)) continue;
    out.set(b.id, {name: b.name, size: localSize(b.shape), volume: shapeVolume(b.shape), grow: b.fit === 'grow'});
  }
  return out;
}

const sizeText = (s: Vec3) => s.map(v => len(v, 1)).join(' × ') + ' ' + unitName();

/** What deleting `ids` would do to the fitted bodies: one line, or '' if nothing changes. */
export function deleteEffect(ids: string[]): string {
  const set = new Set(ids);
  const before = parts.value;
  const v = project.value.variants.find(x => x.id === project.value.activeVariantId)!;
  const after = applyAutoFit(before.filter(p => !set.has(p.id)), settingsFor(project.value, v));
  const a = bodySizes(before), b = bodySizes(after);
  for (const [id, x] of a) {
    const y = b.get(id);
    if (!y) continue;
    if (y.size.every((s, i) => Math.abs(s - x.size[i]) < 0.005)) continue;
    const dv = y.volume - x.volume;
    return `${x.name} ${sizeText(x.size)} → ${sizeText(y.size)} (${dv < 0 ? '−' : '+'}${vol(Math.abs(dv))})`;
  }
  return '';
}

/** Delete parts and say what happened to the body, with Undo (and Shrink for grow-only bodies). */
export function deleteWithFeedback(ids: string[]) {
  if (!ids.length) return;
  const before = bodySizes(parts.value);
  const n = ids.length;
  deleteParts(ids);
  const after = bodySizes(parts.value);
  let change = '';
  const actions: ToastAction[] = [{label: 'Undo', run: undo}];
  for (const [id, x] of before) {
    const y = after.get(id);
    if (!y) continue;
    const moved = !y.size.every((s, i) => Math.abs(s - x.size[i]) < 0.005);
    if (moved && !change) change = ` · ${x.name} now ${sizeText(y.size)} (${y.volume < x.volume ? '−' : '+'}${vol(Math.abs(y.volume - x.volume))})`;
    if (x.grow) {
      // A grow-only body keeps its size: offer to fit it to what is left.
      const fitted = bodySizes(applyAutoFit(parts.value.map(p => (p.id === id ? {...p, fit: 'fit' as const} : p)), settingsFor(project.value, variantOf(project.value))));
      const f = fitted.get(id);
      if (f && f.volume < y.volume - 1e-3) actions.push({label: 'Shrink ' + x.name, run: () => shrinkToFit(id)});
    }
  }
  if (parts.value.some(p => p.role === 'body' && GENERATED.has(p.shape.type)) && !change) change = ' · the body follows';
  notify(`Deleted ${n === 1 ? '1 part' : n + ' parts'}${change}`, actions);
}

/** Join an assembly's parts into one imported-style mesh part (one undo step). */
/**
 * Make a sub-assembly of the selection (right-click, Ctrl/Cmd + G, the inspector), then let the
 * name be typed straight away in the parts list (Enter keeps it, Esc keeps the default).
 */
export function makeSubAssembly(ids: string[]) {
  const id = groupParts(ids);
  if (!id) return;
  reveal(asmIndex.value.members.get(id) ?? []);
  renamingAsm.value = id;
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-testid=asm-row][data-id="${id}"]`)?.scrollIntoView({block: 'nearest'}));
}

export async function mergeAssembly(id: string) {
  const idx = asmIndex.value;
  const a = idx.byId.get(id);
  if (!a) return;
  const ids = new Set(idx.members.get(id) ?? []);
  const list = parts.value.filter(p => ids.has(p.id));
  if (list.length < 2) return;
  const pos: number[] = [], ind: number[] = [];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3();
  for (const p of list) {
    const g = shapeGeometry(p.shape);
    const P = g.getAttribute('position');
    if (!P) continue;
    e.set(...(p.rotation.map(THREE.MathUtils.degToRad) as Vec3), 'XYZ');
    m.compose(new THREE.Vector3(...p.position), q.setFromEuler(e), new THREE.Vector3(1, 1, 1));
    const base = pos.length / 3;
    for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).applyMatrix4(m); pos.push(v.x, v.y, v.z); }
    if (g.index) for (let i = 0; i < g.index.count; i++) ind.push(g.index.getX(i) + base);
    else for (let i = 0; i < P.count; i++) ind.push(base + i);
  }
  const c = centreIndexed(new Float32Array(pos), new Uint32Array(ind));
  const assetId = 'merged:' + uid('m');
  await cachePut(assetId, encodeMesh(c.positions, c.indices));
  const mesh = meshFrom(c.positions, c.indices);
  registerMesh(assetId, mesh);
  const part: Part = {
    id: uid(), name: a.name, role: 'component', color: list[0].color,
    shape: {type: 'mesh', params: {x: mesh.size[0], y: mesh.size[1], z: mesh.size[2]}, asset: assetId},
    position: c.center, rotation: [0, 0, 0], ...(a.parent ? {assembly: a.parent} : {})
  };
  const subs = new Set([id, ...[...idx.byId.keys()].filter(x => isUnder(x, id))]);
  commit(`merge ${a.name} into one part`, d => {
    const v2 = variantOf(d);
    // Clearance rules on the assembly or its parts now apply to the merged part.
    const to = [partRef(part.id)];
    const r = rewriteRules(v2.pairRules, new Map([...[...subs].map(x => [asmRef(x), to] as [string, string[]]), ...[...ids].map(x => [partRef(x), to] as [string, string[]])]));
    if (r) v2.pairRules = r; else delete v2.pairRules;
    const at = v2.parts.findIndex(p => ids.has(p.id));
    v2.parts = v2.parts.filter(p => !ids.has(p.id));
    v2.parts.splice(Math.max(0, at), 0, part);
    v2.assemblies = (v2.assemblies ?? []).filter(x => !subs.has(x.id));
  });
  selection.value = [part.id];
  focusAsm.value = null;
  notify(`Merged ${list.length} parts into ${a.name} · its STEP export will be faceted`);
}

function isUnder(id: string, root: string): boolean {
  const idx = asmIndex.value;
  let cur = idx.byId.get(id)?.parent;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) { if (cur === root) return true; seen.add(cur); cur = idx.byId.get(cur)?.parent; }
  return false;
}
