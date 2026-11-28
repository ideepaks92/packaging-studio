// The section plane, and the hatch patterns of the faces it cuts.
//
// A section is a plane through `origin`, turned by `rotation` (degrees, XYZ, as a part is): its
// own X and Y lie in the plane and its own Z is the normal. The side behind the normal is kept
// (the side in front of it with `flip`). `axis` says when the normal is along X, Y or Z, and
// `offset` is how far the plane is from the world origin along its normal (the old axis cut:
// keep x ≤ offset for X).
//
// Each component the plane cuts gets a hatch pattern; components that touch or nearly touch get
// different ones (a greedy colouring of their neighbour graph), as on a drawing.
import * as THREE from 'three';
import type {Vec3} from '../app/types';

export interface Section {
  /** A point on the plane; the move handle sits here. */
  origin: Vec3;
  /** The plane's frame, degrees XYZ: its local Z is the normal. */
  rotation: Vec3;
  /** Keep the side the normal points to (else the side behind it). */
  flip: boolean;
  /** The world axis the normal lies along, or null when the plane is tilted. */
  axis: 0 | 1 | 2 | null;
  /** Distance of the plane from the world origin along the normal, mm. */
  offset: number;
  /** The axis the cut was started across; its distance and tilt angles are measured from it. */
  base: 0 | 1 | 2;
}

const D2R = Math.PI / 180;
const r3 = (n: number) => Math.round(n * 1000) / 1000 || 0;
const r4 = (n: number) => Math.round(n * 1e4) / 1e4 || 0;

export const sectionQuat = (rot: Vec3) => new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0] * D2R, rot[1] * D2R, rot[2] * D2R, 'XYZ'));

/** The plane's in-plane axes and normal, world. */
export function sectionBasis(rot: Vec3): {u: THREE.Vector3; v: THREE.Vector3; n: THREE.Vector3} {
  const q = sectionQuat(rot);
  return {u: new THREE.Vector3(1, 0, 0).applyQuaternion(q), v: new THREE.Vector3(0, 1, 0).applyQuaternion(q), n: new THREE.Vector3(0, 0, 1).applyQuaternion(q)};
}

/**
 * A section from its origin, turn and side, with `axis` and `offset` worked out. `base` is the axis
 * the cut started across (by default the one the normal is closest to).
 */
export function makeSection(origin: Vec3, rotation: Vec3, flip: boolean, base?: 0 | 1 | 2): Section {
  const {n} = sectionBasis(rotation);
  const c = [n.x, n.y, n.z];
  const a = c.findIndex(v => Math.abs(Math.abs(v) - 1) < 1e-6);
  const near = c.map(Math.abs).reduce((best, v, i, all) => (v > all[best] ? i : best), 0) as 0 | 1 | 2;
  return {
    origin: origin.map(r4) as Vec3, rotation: rotation.map(r3) as Vec3, flip, axis: a < 0 ? null : a as 0 | 1 | 2,
    offset: r3(n.dot(new THREE.Vector3(...origin))), base: base ?? near
  };
}

/** The turn that lays the plane's normal along +X, +Y or +Z. */
export const AXIS_ROTATION: Record<0 | 1 | 2, Vec3> = {0: [0, 90, 0], 1: [-90, 0, 0], 2: [0, 0, 0]};

/** A cut across X, Y or Z through `center`. */
export const axisSection = (axis: 0 | 1 | 2, center: Vec3, flip = false) => makeSection(center, AXIS_ROTATION[axis], flip, axis);

/** The same plane moved along its normal to `offset`. */
export function withOffset(s: Section, offset: number): Section {
  const {n} = sectionBasis(s.rotation);
  const o = new THREE.Vector3(...s.origin).addScaledVector(n, offset - s.offset);
  return makeSection(o.toArray() as Vec3, s.rotation, s.flip, s.base);
}

// ---------- distance and tilt, as typed in ----------
/**
 * The two world axes a cut across `base` tilts about (X and Z for a cut across Y), and the Euler
 * order that reads them back: the turn is tilt about the second · tilt about the first · spin
 * about the base axis (the spin only turns the plane in itself), then the square cut's own turn.
 */
export const TILT_AXES: Record<0 | 1 | 2, [0 | 1 | 2, 0 | 1 | 2]> = {0: [1, 2], 1: [0, 2], 2: [0, 1]};
const TILT_ORDER: Record<0 | 1 | 2, 'ZYX' | 'ZXY' | 'YXZ'> = {0: 'ZYX', 1: 'ZXY', 2: 'YXZ'};
const KEYS = ['x', 'y', 'z'] as const;

/** Where the plane is along its cut axis: the pivot's X, Y or Z (mm). Tilting keeps it. */
export const sectionDistance = (s: Section) => s.origin[s.base];

/** The plane moved along its cut axis so its pivot is at `d` (the tilt stays). */
export function withDistance(s: Section, d: number): Section {
  const o = [...s.origin] as Vec3;
  o[s.base] = d;
  return makeSection(o, s.rotation, s.flip, s.base);
}

/** Tilt about the two other axes, degrees (0, 0 is square to the cut axis), and the spin in the plane. */
export function sectionTilt(s: Section): {a: number; b: number; spin: number} {
  const qb = sectionQuat(AXIS_ROTATION[s.base]);
  const qt = sectionQuat(s.rotation).multiply(qb.invert());
  const e = new THREE.Euler().setFromQuaternion(qt, TILT_ORDER[s.base]);
  const [i, j] = TILT_AXES[s.base];
  const deg = (r: number) => r3(r / D2R);
  return {a: deg(e[KEYS[i]]), b: deg(e[KEYS[j]]), spin: deg(e[KEYS[s.base]])};
}

/** The plane turned about its pivot to tilts `a` and `b` (degrees), keeping its spin. */
export function withTilt(s: Section, a: number, b: number): Section {
  const [i, j] = TILT_AXES[s.base];
  const e = new THREE.Euler(0, 0, 0, TILT_ORDER[s.base]);
  e[KEYS[i]] = a * D2R;
  e[KEYS[j]] = b * D2R;
  e[KEYS[s.base]] = sectionTilt(s).spin * D2R;
  const q = new THREE.Quaternion().setFromEuler(e).multiply(sectionQuat(AXIS_ROTATION[s.base]));
  const r = new THREE.Euler().setFromQuaternion(q, 'XYZ');
  return makeSection(s.origin, [r.x / D2R, r.y / D2R, r.z / D2R], s.flip, s.base);
}

/** The slider's range for the distance: the model along the cut axis, with a margin. */
export function distanceRange(s: Section, box: {min: Vec3; max: Vec3} | null, margin = 5): [number, number] {
  const d = sectionDistance(s);
  if (!box) return [Math.floor(d - 200), Math.ceil(d + 200)];
  return [Math.floor(Math.min(box.min[s.base] - margin, d)), Math.ceil(Math.max(box.max[s.base] + margin, d))];
}

/** The clipping plane (three.js keeps the side where the distance is ≥ 0). */
export function clipPlane(s: Section): THREE.Plane {
  const {n} = sectionBasis(s.rotation);
  const o = new THREE.Vector3(...s.origin);
  return s.flip ? new THREE.Plane().setFromNormalAndCoplanarPoint(n, o) : new THREE.Plane().setFromNormalAndCoplanarPoint(n.clone().negate(), o);
}

/** The range of offsets that cut through a box (with a margin), along the plane's normal. */
export function offsetRange(s: Section, box: {min: Vec3; max: Vec3} | null, margin = 5): [number, number] {
  if (!box) return [s.offset - 200, s.offset + 200];
  const {n} = sectionBasis(s.rotation);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < 8; i++) {
    const p = new THREE.Vector3(i & 1 ? box.max[0] : box.min[0], i & 2 ? box.max[1] : box.min[1], i & 4 ? box.max[2] : box.min[2]);
    const d = n.dot(p);
    lo = Math.min(lo, d);
    hi = Math.max(hi, d);
  }
  return [Math.floor(Math.min(lo - margin, s.offset)), Math.ceil(Math.max(hi + margin, s.offset))];
}

// ---------- hatch patterns ----------
export interface HatchStyle {
  /** Line angle in the plane, degrees from the plane's own X. */
  angle: number;
  /** Line spacing, as a multiple of the base spacing. */
  spacing: number;
  /** A second set of lines at right angles. */
  cross: boolean;
}

/**
 * The patterns, the classic pair first (45° and 135°, as adjacent parts on a drawing), then
 * wider spacings, cross-hatch and other angles for parts with more neighbours.
 */
export const HATCH_STYLES: HatchStyle[] = [
  {angle: 45, spacing: 1, cross: false},
  {angle: 135, spacing: 1, cross: false},
  {angle: 45, spacing: 1.9, cross: false},
  {angle: 135, spacing: 1.9, cross: false},
  {angle: 45, spacing: 1.6, cross: true},
  {angle: 0, spacing: 1.25, cross: false},
  {angle: 90, spacing: 1.25, cross: false},
  {angle: 22.5, spacing: 1.5, cross: true}
];

export interface CutBox {id: string; min: Vec3; max: Vec3}

const boxGap = (a: CutBox, b: CutBox) => {
  let s = 0;
  for (let i = 0; i < 3; i++) {
    const d = Math.max(a.min[i] - b.max[i], b.min[i] - a.max[i], 0);
    s += d * d;
  }
  return Math.sqrt(s);
};

/**
 * Neighbours among the parts the plane cuts: boxes within `near` mm of each other, and each
 * part's `k` nearest within `reach` (so parts laid out with wider gaps still differ from the ones
 * beside them). A pattern each, never the same as a neighbour's while there are patterns left
 * (most-connected first; ties in the order given, so the result is stable).
 */
export function assignHatch(cuts: CutBox[], near: number, reach = near, k = 0): {style: Map<string, number>; pairs: [string, string][]} {
  const adj = new Map<string, Set<string>>(cuts.map(c => [c.id, new Set()]));
  const close = new Map<string, {id: string; gap: number}[]>(cuts.map(c => [c.id, []]));
  const order = cuts.map((_, i) => i).sort((a, b) => cuts[a].min[0] - cuts[b].min[0]);
  const far = Math.max(near, reach);
  const link = (a: string, b: string) => { adj.get(a)!.add(b); adj.get(b)!.add(a); };
  for (let oi = 0; oi < order.length; oi++) {
    const a = cuts[order[oi]];
    for (let oj = oi + 1; oj < order.length; oj++) {
      const b = cuts[order[oj]];
      if (b.min[0] > a.max[0] + far) break;
      const g = boxGap(a, b);
      if (g <= near) link(a.id, b.id);
      else if (g <= reach) { close.get(a.id)!.push({id: b.id, gap: g}); close.get(b.id)!.push({id: a.id, gap: g}); }
    }
  }
  if (k > 0) for (const [id, list] of close) {
    list.sort((x, y) => x.gap - y.gap);
    for (const c of list.slice(0, Math.max(0, k - adj.get(id)!.size))) link(id, c.id);
  }
  const pairs: [string, string][] = [];
  for (const c of cuts) for (const o of adj.get(c.id)!) if (c.id < o) pairs.push([c.id, o]);
  const style = new Map<string, number>();
  const byDegree = cuts.map((c, i) => ({c, i})).sort((x, y) => adj.get(y.c.id)!.size - adj.get(x.c.id)!.size || x.i - y.i);
  for (const {c} of byDegree) {
    const used = new Set([...adj.get(c.id)!].map(id => style.get(id)).filter(s => s !== undefined));
    let i = 0;
    while (used.has(i) && i < HATCH_STYLES.length) i++;
    style.set(c.id, i % HATCH_STYLES.length);
  }
  return {style, pairs};
}

/** Line spacing for a model of this size, mm: about 110 lines across it, 0.35–4 mm. */
export const baseSpacing = (diag: number) => Math.min(4, Math.max(0.35, diag / 110));

// ---------- the cut faces ----------
/**
 * The cut face of one part: drawn on the section plane where the plane is inside the part. The
 * part's own (clipped) mesh first flips the stencil for every face along the view ray (an odd
 * count means inside, so a hollow body's wall comes out as a ring), then this face draws where
 * the stencil is set and clears it for the next part. Lines are measured in the plane and kept
 * about a pixel wide; when they come closer than a few pixels they fade to their average tone,
 * so a zoomed-out view shows a tint instead of a moiré.
 */
export function hatchMaterial(transparent: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uOrigin: {value: new THREE.Vector3()}, uU: {value: new THREE.Vector3(1, 0, 0)}, uV: {value: new THREE.Vector3(0, 1, 0)},
      uAngle: {value: 45}, uSpacing: {value: 1}, uCross: {value: 0}, uWidth: {value: 0.65},
      uLine: {value: new THREE.Color()}, uFill: {value: new THREE.Color()}, uLineAlpha: {value: 1}, uFillAlpha: {value: 1}
    },
    vertexShader: `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform vec3 uOrigin, uU, uV, uLine, uFill;
      uniform float uAngle, uSpacing, uCross, uWidth, uLineAlpha, uFillAlpha;
      varying vec3 vWorld;
      float lines(vec2 p, float a) {
        float d = (cos(a) * p.y - sin(a) * p.x) / uSpacing;
        float w = max(fwidth(d), 1e-5);
        float px = abs(fract(d + 0.5) - 0.5) / w;
        float cover = 1.0 - smoothstep(uWidth - 0.5, uWidth + 0.5, px);
        return mix(cover, min(1.0, 2.0 * uWidth * w), smoothstep(0.18, 0.4, w));
      }
      void main() {
        vec3 r = vWorld - uOrigin;
        vec2 p = vec2(dot(r, uU), dot(r, uV));
        float a = radians(uAngle);
        float c = lines(p, a);
        if (uCross > 0.5) c = max(c, lines(p, a + 1.5707963));
        gl_FragColor = vec4(mix(uFill, uLine, c), mix(uFillAlpha, uLineAlpha, c));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent, depthWrite: !transparent, side: THREE.DoubleSide,
    // A body's face sits behind the parts' faces on the same plane (they win where both are).
    polygonOffset: transparent, polygonOffsetFactor: transparent ? 1 : 0, polygonOffsetUnits: transparent ? 6 : 0,
    stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
    stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp
  });
}

/** The stencil pass of a part's mesh (no colour, no depth, every face flips the stencil). */
export function stencilMaterial(clip: THREE.Plane[], transparent: boolean): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    colorWrite: false, depthWrite: false, depthTest: false, side: THREE.DoubleSide, transparent, clippingPlanes: clip,
    stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc,
    stencilFail: THREE.InvertStencilOp, stencilZFail: THREE.InvertStencilOp, stencilZPass: THREE.InvertStencilOp
  });
}
