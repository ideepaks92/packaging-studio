// Design rules shared by layout, checks and the enclosure: clearance at project, variant and
// part level, keep-out volumes, which components a body encloses, and hollow bodies.
import * as THREE from 'three';
import type {Keepout, Part, Project, Settings, ShapeSpec, Variant, Vec3} from './types';
import {localSize} from '../shapes/library';
import type {EncPart} from './enclosure';
import type {PairRuleIndex} from './pairRules';

/** The project settings with the variant's clearance override applied. */
export function settingsFor(p: Project, v?: Variant): Settings {
  const vv = v ?? p.variants.find(x => x.id === p.activeVariantId) ?? p.variants[0];
  return vv && vv.clearance !== undefined ? {...p.settings, clearance: vv.clearance} : p.settings;
}

/** A component's clearance: its own override, else the variant/project value. */
export const clearanceOf = (p: Part, base: number) => (p.role === 'component' && p.clearance !== undefined ? p.clearance : base);

/**
 * Required gap between two components: a rule set between them (see pairRules.ts), else the larger
 * of their clearances.
 */
export const pairClearance = (a: Part, b: Part, base: number, rules?: PairRuleIndex) =>
  rules?.gapFor(a.id, b.id) ?? Math.max(clearanceOf(a, base), clearanceOf(b, base));

export const keepoutSides = (k: Keepout): number[] => (k.mode === 'uniform' ? [k.all, k.all, k.all, k.all, k.all, k.all] : k.sides);
export const hasKeepout = (p: Part) => p.role === 'component' && !!p.keepout && keepoutSides(p.keepout).some(v => v > 0);
export const DEFAULT_KEEPOUT: Keepout = {mode: 'uniform', all: 5, sides: [0, 0, 0, 0, 0, 0], shape: 'box'};

/** Keep-out volume as a shape in the part's own frame, with its centre offset from the part centre. */
export function keepoutShape(p: Part): {spec: ShapeSpec; offset: Vec3} | null {
  if (!hasKeepout(p)) return null;
  const k = p.keepout!;
  const P = p.shape.params;
  const zero: Vec3 = [0, 0, 0];
  if (k.shape === 'follow' && k.mode === 'uniform') {
    const o = k.all;
    switch (p.shape.type) {
      case 'cube': return {spec: {type: 'cube', params: {size: P.size + 2 * o}}, offset: zero};
      case 'cuboid': return {spec: {type: 'cuboid', params: {x: P.x + 2 * o, y: P.y + 2 * o, z: P.z + 2 * o, r: (P.r ?? 0) + o}}, offset: zero};
      case 'sphere': return {spec: {type: 'sphere', params: {d: P.d + 2 * o}}, offset: zero};
      case 'cylinder': return {spec: {type: 'cylinder', params: {d: P.d + 2 * o, h: P.h + 2 * o}}, offset: zero};
      case 'cone': {
        // Offset frustum: the slanted side moves out by o (o / cos α sideways), the ends by o.
        const r1 = P.d1 / 2, r2 = P.d2 / 2, slope = (r2 - r1) / P.h;
        const side = o * Math.sqrt(1 + slope * slope);
        return {spec: {type: 'cone', params: {d1: 2 * Math.max(0, r1 - slope * o + side), d2: 2 * Math.max(0, r2 + slope * o + side), h: P.h + 2 * o}}, offset: zero};
      }
      case 'lshape':
      case 'ushape':
        return {spec: {type: p.shape.type, params: {x: P.x + 2 * o, y: P.y + 2 * o, z: P.z + 2 * o, tb: P.tb + 2 * o, ts: P.ts + 2 * o}}, offset: zero};
      default: break; // imported meshes: box
    }
  }
  const s = localSize(p.shape);
  const [px, nx, py, ny, pz, nz] = keepoutSides(k);
  return {
    spec: {type: 'cuboid', params: {x: s[0] + px + nx, y: s[1] + py + ny, z: s[2] + pz + nz, r: 0}},
    offset: [(px - nx) / 2, (py - ny) / 2, (pz - nz) / 2]
  };
}

const D2R = THREE.MathUtils.degToRad;
const quatOf = (rot: Vec3) => new THREE.Quaternion().setFromEuler(new THREE.Euler(D2R(rot[0]), D2R(rot[1]), D2R(rot[2]), 'XYZ'));

/** The keep-out as a stand-in part in world space (same rotation as its part), or null. */
export function keepoutPart(p: Part): Part | null {
  const k = keepoutShape(p);
  if (!k) return null;
  const off = new THREE.Vector3(...k.offset).applyQuaternion(quatOf(p.rotation));
  return {
    id: p.id + ':keepout', name: p.name + ' keep-out', role: 'component', shape: k.spec, color: p.color, rotation: p.rotation,
    position: [p.position[0] + off.x, p.position[1] + off.y, p.position[2] + off.z]
  };
}

/** Components a body encloses: its list, or all components. */
export function enclosedBy(body: Part, parts: Part[]): Part[] {
  const comps = parts.filter(p => p.role === 'component');
  if (!body.encloses) return comps;
  const set = new Set(body.encloses);
  return comps.filter(p => set.has(p.id));
}

/**
 * What a generated body is built around: each enclosed component and its keep-out, grown by how
 * much its clearance exceeds the smallest one, plus settings carrying that smallest clearance.
 */
export function enclosureInputs(body: Part, parts: Part[], settings: Settings): {comps: EncPart[]; settings: Settings} {
  const comps = enclosedBy(body, parts);
  if (!comps.length) return {comps: [], settings};
  const cl = comps.map(c => clearanceOf(c, settings.clearance));
  const base = Math.min(...cl);
  const out: EncPart[] = [];
  comps.forEach((c, i) => {
    const inflate = cl[i] - base;
    out.push(inflate > 1e-9 ? {...c, inflate} : c);
    const k = keepoutPart(c);
    if (k) out.push(inflate > 1e-9 ? {...k, inflate} : k);
  });
  return {comps: out, settings: base === settings.clearance ? settings : {...settings, clearance: base}};
}

/** Inner cavity of a hollow primitive body (its shape shrunk by the wall), or null. */
export function innerSpec(body: Part, wall: number): ShapeSpec | null {
  const P = body.shape.params;
  const w2 = 2 * wall;
  switch (body.shape.type) {
    case 'cube': return P.size > w2 ? {type: 'cube', params: {size: P.size - w2}} : null;
    case 'cuboid': return Math.min(P.x, P.y, P.z) > w2 ? {type: 'cuboid', params: {x: P.x - w2, y: P.y - w2, z: P.z - w2, r: Math.max(0, (P.r ?? 0) - wall)}} : null;
    case 'sphere': return P.d > w2 ? {type: 'sphere', params: {d: P.d - w2}} : null;
    case 'cylinder': return P.d > w2 && P.h > w2 ? {type: 'cylinder', params: {d: P.d - w2, h: P.h - w2}} : null;
    case 'cone': {
      const r1 = P.d1 / 2, r2 = P.d2 / 2, slope = (r2 - r1) / P.h;
      const side = wall * Math.sqrt(1 + slope * slope);
      const a = r1 + slope * wall - side, b = r2 - slope * wall - side;
      return P.h > w2 && a > 0 ? {type: 'cone', params: {d1: 2 * a, d2: 2 * Math.max(0, b), h: P.h - w2}} : null;
    }
    default: return null;
  }
}

/** Volume inside a body's wall: for generated bodies, the outer volume shrunk by the wall (estimate). */
export function innerVolumeEstimate(outerVolume: number, outerSize: Vec3, wall: number): number {
  const [x, y, z] = outerSize;
  if (x <= 0 || y <= 0 || z <= 0) return 0;
  const k = Math.max(0, (x - 2 * wall) * (y - 2 * wall) * (z - 2 * wall)) / (x * y * z);
  return outerVolume * k;
}
