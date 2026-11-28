// Layout engine (pure functions, no scene): world bounds, clearance checks, pushing neighbours
// apart and fitting bodies around the components. Spacing uses world-aligned bounding boxes
// (exact for box-like shapes, slightly conservative for rotated round ones); round and cone
// bodies are fitted against the components' own form.
import * as THREE from 'three';
import type {Part, Settings, ShapeType, Vec3} from './types';
import {GENERATED, localSize, shapeGeometry, shapeKey} from '../shapes/library';
import {clearanceOf, enclosedBy, keepoutPart, pairClearance} from './rules';
import {sameUnit} from './assemblies';
import type {PairRuleIndex} from './pairRules';

export interface Box {min: Vec3; max: Vec3}

const EPS = 0.005; // mm tolerance for clearance comparisons
const PUSH_EXTRA = 0.01; // mm added to each push so results sit just outside the clearance
export const FITTABLE: ReadonlySet<ShapeType> = new Set(['cuboid', 'cube', 'cylinder', 'sphere', 'cone', 'organic', 'pebble', 'wrap']);

// ---------- world bounds ----------
const positionCache = new Map<string, Float32Array>();
const rotatedCache = new Map<string, Box>();

function positionsFor(part: Part): Float32Array {
  const key = shapeKey(part.shape);
  let arr = positionCache.get(key);
  if (!arr) {
    const g = shapeGeometry(part.shape);
    arr = (g.getAttribute('position').array as Float32Array).slice();
    g.dispose();
    if (positionCache.size > 400) positionCache.clear();
    positionCache.set(key, arr);
  }
  return arr;
}

/** Bounds of the part's geometry after rotation, relative to its origin. */
function rotatedBox(part: Part): Box {
  const key = shapeKey(part.shape) + '|' + part.rotation.join(',');
  let b = rotatedCache.get(key);
  if (!b) {
    const arr = positionsFor(part);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...part.rotation.map(THREE.MathUtils.degToRad) as Vec3, 'XYZ'));
    const v = new THREE.Vector3();
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < arr.length; i += 3) {
      v.set(arr[i], arr[i + 1], arr[i + 2]).applyQuaternion(q);
      const c = [v.x, v.y, v.z];
      for (let k = 0; k < 3; k++) {
        if (c[k] < min[k]) min[k] = c[k];
        if (c[k] > max[k]) max[k] = c[k];
      }
    }
    b = {min, max};
    if (rotatedCache.size > 2000) rotatedCache.clear();
    rotatedCache.set(key, b);
  }
  return b;
}

export function worldBox(part: Part): Box {
  const r = rotatedBox(part);
  const p = part.position;
  return {min: [r.min[0] + p[0], r.min[1] + p[1], r.min[2] + p[2]], max: [r.max[0] + p[0], r.max[1] + p[1], r.max[2] + p[2]]};
}

export function unionBox(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const b of boxes) for (let i = 0; i < 3; i++) {
    min[i] = Math.min(min[i], b.min[i]);
    max[i] = Math.max(max[i], b.max[i]);
  }
  return {min, max};
}

export const boxSize = (b: Box): Vec3 => [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
const boxCenter = (b: Box): Vec3 => [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Distance between two boxes; negative means they overlap (by the smallest penetration). */
export function boxGap(a: Box, b: Box): number {
  let sq = 0;
  let overlapAll = true;
  let pen = Infinity;
  for (let i = 0; i < 3; i++) {
    const sep = Math.max(b.min[i] - a.max[i], a.min[i] - b.max[i]);
    if (sep > 0) { sq += sep * sep; overlapAll = false; } else pen = Math.min(pen, -sep);
  }
  return overlapAll ? -pen : Math.sqrt(sq);
}

// ---------- solids used for spacing: the part's box and its keep-out box ----------
interface Solid {box: Box; keep: boolean; part: string}
/** What push moves: one part, or a rigid assembly (all its parts' solids, moved together). */
interface Item {id: string; solids: Solid[]; cl: number; locked: boolean; bound: Box; members: string[]}

function boundOf(solids: Solid[]): Box {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const s of solids) for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], s.box.min[i]); max[i] = Math.max(max[i], s.box.max[i]); }
  return {min, max};
}

function solidsOf(p: Part): Solid[] {
  const solids: Solid[] = [{box: worldBox(p), keep: false, part: p.id}];
  const k = keepoutPart(p);
  if (k) solids.push({box: worldBox(k), keep: true, part: p.id});
  return solids;
}

/** Clearance rules between chosen parts, while a push runs. */
let RULES: PairRuleIndex | undefined;

function itemOf(p: Part, base: number): Item {
  const solids = solidsOf(p);
  return {id: p.id, solids, cl: clearanceOf(p, base), locked: !!p.locked, bound: boundOf(solids), members: [p.id]};
}

/** One item per part, or per rigid unit when `units` maps parts to their unit. */
function itemsOf(comps: Part[], base: number, units?: Map<string, string>): Map<string, Item> {
  const items = new Map<string, Item>();
  for (const p of comps) {
    const u = units?.get(p.id);
    if (!u) { items.set(p.id, itemOf(p, base)); continue; }
    const key = 'unit:' + u;
    const s = solidsOf(p);
    const it = items.get(key);
    if (!it) items.set(key, {id: key, solids: s, cl: clearanceOf(p, base), locked: !!p.locked, bound: boundOf(s), members: [p.id]});
    else {
      it.solids.push(...s);
      it.cl = Math.max(it.cl, clearanceOf(p, base));
      it.locked ||= !!p.locked;
      it.members.push(p.id);
      const b = boundOf(s);
      for (let i = 0; i < 3; i++) { it.bound.min[i] = Math.min(it.bound.min[i], b.min[i]); it.bound.max[i] = Math.max(it.bound.max[i], b.max[i]); }
    }
  }
  return items;
}

/** Below this a rule's gap means "may touch". */
export const TOUCH_GAP = 0.01;

/**
 * Gap each pair of solids needs: the rule between the two parts or their clearance, nothing inside
 * a keep-out, and keep-outs may overlap. Parts that may touch don't push each other at all: they
 * pass through while dragging, and the moved one snaps out to touching when let go (on their real
 * shapes; boxes would keep irregular parts apart).
 */
const need = (A: Item, B: Item, a: Solid, b: Solid): number | null => {
  if (a.keep && b.keep) return null;
  if (a.keep || b.keep) return 0;
  const g = RULES?.gapFor(a.part, b.part);
  return g === undefined ? Math.max(A.cl, B.cl) : g < TOUCH_GAP ? null : g;
};
/** The most two items can need between them. */
const reach = (A: Item, B: Item) => Math.max(A.cl, B.cl, RULES?.maxGap ?? 0);

const near = (A: Item, B: Item) => {
  const c = reach(A, B);
  return [0, 1, 2].every(i => A.bound.min[i] - c < B.bound.max[i] - EPS && B.bound.min[i] < A.bound.max[i] + c - EPS);
};

/** Solids of X that come within `pad` of Y's bounds (all of them for a single part). */
function nearSolids(X: Item, Y: Item, pad: number): Solid[] {
  if (X.solids.length <= 2) return X.solids;
  const b = Y.bound;
  return X.solids.filter(s => [0, 1, 2].every(i => s.box.min[i] - pad < b.max[i] && b.min[i] < s.box.max[i] + pad));
}

function tooCloseItems(A: Item, B: Item): boolean {
  if (!near(A, B)) return false;
  const pad = reach(A, B);
  const Bs = nearSolids(B, A, pad);
  for (const a of nearSolids(A, B, pad)) for (const b of Bs) {
    const c = need(A, B, a, b);
    if (c === null) continue;
    if ([0, 1, 2].every(i => a.box.min[i] - c < b.box.max[i] - EPS && b.box.min[i] < a.box.max[i] + c - EPS)) return true;
  }
  return false;
}

/** How far B must move along axis i (dir ±1) to clear A. */
function neededItems(A: Item, B: Item, i: number, dir: number): number {
  let amt = 0;
  if (!near(A, B)) return 0;
  const pad = reach(A, B);
  const Bs = nearSolids(B, A, pad);
  for (const a of nearSolids(A, B, pad)) for (const b of Bs) {
    const c = need(A, B, a, b);
    if (c === null) continue;
    if (![0, 1, 2].every(k => a.box.min[k] - c < b.box.max[k] - EPS && b.box.min[k] < a.box.max[k] + c - EPS)) continue;
    amt = Math.max(amt, dir > 0 ? a.box.max[i] + c - b.box.min[i] : b.box.max[i] - (a.box.min[i] - c));
  }
  return amt;
}

const shiftItem = (B: Item, axis: number, d: number) => {
  for (const s of B.solids) { s.box.min[axis] += d; s.box.max[axis] += d; }
  B.bound.min[axis] += d; B.bound.max[axis] += d;
};
const movedItem = (B: Item, axis: number, d: number): Item => {
  const solids = B.solids.map(s => {
    const min = [...s.box.min] as Vec3, max = [...s.box.max] as Vec3;
    min[axis] += d; max[axis] += d;
    return {keep: s.keep, part: s.part, box: {min, max}};
  });
  return {...B, solids, bound: boundOf(solids)};
};

// ---------- clearance ----------
export interface Conflict {a: string; b: string; gap: number; need: number}

/** Component pairs closer than their clearance, or the rule between them (box-based). Hidden parts count too. */
export function clearanceConflicts(parts: Part[], clearance: number, units?: Map<string, string>, rules?: PairRuleIndex): Conflict[] {
  const comps = parts.filter(p => p.role === 'component');
  const boxes = comps.map(worldBox);
  const pad = comps.reduce((m, p) => Math.max(m, clearanceOf(p, clearance)), Math.max(clearance, rules?.maxGap ?? 0));
  // Sweep along X: only pairs whose boxes overlap in X (within the clearance) can conflict.
  const order = comps.map((_, i) => i).sort((a, b) => boxes[a].min[0] - boxes[b].min[0]);
  const out: Conflict[] = [];
  for (let oi = 0; oi < order.length; oi++) {
    const i = order[oi];
    for (let oj = oi + 1; oj < order.length; oj++) {
      const j = order[oj];
      if (boxes[j].min[0] > boxes[i].max[0] + pad) break;
      if (units && sameUnit(units, comps[i].id, comps[j].id)) continue;
      // Parts that may touch are judged on their real shapes (the live checks), not their boxes.
      if ((rules?.gapFor(comps[i].id, comps[j].id) ?? 1) < TOUCH_GAP) continue;
      const gap = boxGap(boxes[i], boxes[j]);
      const c = pairClearance(comps[i], comps[j], clearance, rules);
      if (gap < c - 2 * EPS) out.push(i < j ? {a: comps[i].id, b: comps[j].id, gap, need: c} : {a: comps[j].id, b: comps[i].id, gap, need: c});
    }
  }
  return out.sort((x, y) => x.gap - y.gap);
}

/** Components inside another component's keep-out (box-based): `a` owns the keep-out, `b` intrudes. */
export function keepoutIntrusions(parts: Part[], units?: Map<string, string>): Conflict[] {
  const comps = parts.filter(p => p.role === 'component');
  const out: Conflict[] = [];
  for (const a of comps) {
    const k = keepoutPart(a);
    if (!k) continue;
    const kb = worldBox(k);
    for (const b of comps) {
      if (b.id === a.id || (units && sameUnit(units, a.id, b.id))) continue;
      const gap = boxGap(kb, worldBox(b));
      if (gap < -2 * EPS) out.push({a: a.id, b: b.id, gap, need: 0});
    }
  }
  return out;
}

// ---------- push ----------
/**
 * Move other components away from the `sources` (and from each other, in a chain) until every
 * moved pair keeps its clearance and nothing sits in a keep-out. Parts that are not involved
 * never move, and locked parts never move.
 *
 * `prefer` is the direction the sources are travelling and `moved` how far they have come. A part
 * that started ahead of a moving pusher is bulldozed along the direction of travel; anything else
 * takes the shortest way out, avoiding pushes back toward the pusher.
 */
export function applyPush(parts: Part[], sources: string | string[], clearance: number, prefer?: Vec3 | null, moved?: Vec3 | null,
  units?: Map<string, string>, rules?: PairRuleIndex): Part[] {
  RULES = rules?.size ? rules : undefined;
  try {
    return pushParts(parts, sources, clearance, prefer, moved, units);
  } finally {
    RULES = undefined;
  }
}

function pushParts(parts: Part[], sources: string | string[], clearance: number, prefer?: Vec3 | null, moved?: Vec3 | null,
  units?: Map<string, string>): Part[] {
  const keyOf = (id: string) => (units?.has(id) ? 'unit:' + units.get(id) : id);
  const srcIds = new Set((Array.isArray(sources) ? sources : [sources]).filter(id => parts.some(p => p.id === id && p.role === 'component')).map(keyOf));
  if (!srcIds.size) return parts;
  const comps = parts.filter(p => p.role === 'component');
  const items = itemsOf(comps, clearance, units);
  const start = new Map([...items.values()].map(it => [it.id, boxCenter(it.bound)]));
  if (moved) for (const id of srcIds) start.set(id, start.get(id)!.map((v, i) => v - moved[i]) as Vec3);
  const unit = (v?: Vec3 | null) => {
    const L = v ? Math.hypot(...v) : 0;
    return L > 1e-9 ? v!.map(x => x / L) as Vec3 : null;
  };
  interface Pusher {id: string; dir: Vec3 | null}
  const pushers: Pusher[] = [...srcIds].map(id => ({id, dir: unit(prefer)}));
  const pusherOf = new Map(pushers.map(p => [p.id, p]));
  const shift = new Map<string, Vec3>();
  const fixed = [...items.values()].filter(it => srcIds.has(it.id) || it.locked);

  for (let pass = 0; pass < 80; pass++) {
    let changed = false;
    for (let pi = 0; pi < pushers.length; pi++) {
      const P = pushers[pi];
      const A = items.get(P.id)!;
      const S0 = start.get(P.id)!;
      const fromSource = srcIds.has(P.id);
      for (const [b, B] of items) {
        if (b === P.id || srcIds.has(b) || B.locked || !tooCloseItems(A, B)) continue;
        const B0 = start.get(b)!;
        // Two pushed parts in a chain: the one in front gets moved by the one behind, not the reverse.
        const Bp = pusherOf.get(b);
        const aheadOf = (dir: Vec3 | null, from: Vec3, to: Vec3) => !!dir && dir.reduce((s, v, i) => s + v * (to[i] - from[i]), 0) > 1e-6;
        if (!fromSource && Bp && aheadOf(Bp.dir, B0, S0) && !aheadOf(P.dir, S0, B0)) continue;
        let best = {axis: 0, dir: 1, amt: Infinity};
        let bestScore = Infinity;
        for (let i = 0; i < 3; i++) for (const dir of [1, -1]) {
          const amt = neededItems(A, B, i, dir);
          let score = amt;
          // Ahead of a moving pusher: strongly prefer carrying it along the direction of travel.
          const ahead = !!P.dir && Math.abs(P.dir[i]) >= 0.2 && Math.sign(P.dir[i]) === dir && dir * (B0[i] - S0[i]) > 0;
          if (ahead) score *= 0.25;
          if (dir * (B0[i] - S0[i]) < -1e-6) score += 1e4; // never back toward (or past) the pusher unless nothing else works
          const mv = movedItem(B, i, dir * (amt + PUSH_EXTRA));
          const bb = B.bound;
          if (i === 2 && dir < 0 && bb.min[2] >= -EPS && bb.min[2] - amt < -EPS) score *= 3; // keep parts above the floor
          // Never into a part being edited (other than the pusher itself) or a locked part.
          if (fixed.some(f => f.id !== P.id && tooCloseItems(f, mv))) score += 1e6;
          if (score < bestScore) { bestScore = score; best = {axis: i, dir, amt}; }
        }
        const d = best.dir * (best.amt + PUSH_EXTRA);
        shiftItem(B, best.axis, d);
        const s = shift.get(b) ?? [0, 0, 0];
        s[best.axis] += d;
        shift.set(b, s);
        const axisDir: Vec3 = [0, 0, 0];
        axisDir[best.axis] = best.dir;
        const existing = pusherOf.get(b);
        if (existing) existing.dir = axisDir;
        else {
          const np = {id: b, dir: axisDir};
          pushers.push(np);
          pusherOf.set(b, np);
        }
        changed = true;
      }
    }
    if (!changed) break;
  }
  if (!shift.size) return parts;
  const byPart = new Map<string, Vec3>();
  for (const [k, v] of shift) for (const m of items.get(k)!.members) byPart.set(m, v);
  return parts.map(p => {
    const s = byPart.get(p.id);
    return s ? {...p, position: [r3(p.position[0] + s[0]), r3(p.position[1] + s[1]), r3(p.position[2] + s[2])] as Vec3} : p;
  });
}

// ---------- body fitting ----------
/** Resize and centre every fitted body around the components it encloses (hidden ones included). */
export function applyAutoFit(parts: Part[], settings: Settings): Part[] {
  let changed = false;
  const out = parts.map(p => {
    if (p.role !== 'body' || !p.fit || p.fit === 'off' || !FITTABLE.has(p.shape.type)) return p;
    const comps = enclosedBy(p, parts);
    if (!comps.length) return p;
    const fit = fitBody(p, comps, settings);
    const params = {...p.shape.params, ...fit.params};
    if (p.shape.type === 'cuboid') params.r = Math.min(params.r ?? 0, Math.min(params.x, params.y, params.z) / 2);
    for (const k of Object.keys(fit.params)) params[k] = r3(params[k]);
    const center = fit.center.map(r3) as Vec3;
    const same = p.rotation.every(v => v === 0) && p.position.every((v, i) => v === center[i]) &&
      Object.keys(params).every(k => params[k] === p.shape.params[k]);
    if (same) return p;
    changed = true;
    return {...p, position: center, rotation: [0, 0, 0] as Vec3, shape: {...p.shape, params}};
  });
  return changed ? out : parts;
}

/** Smallest sphere/circle (in the given axes) containing two others. */
function encloseRound(c1: number[], r1: number, c2: number[], r2: number): {c: number[]; r: number} {
  const d = Math.hypot(...c1.map((v, i) => c2[i] - v));
  if (d + r2 <= r1 + 1e-9) return {c: c1, r: r1};
  if (d + r1 <= r2 + 1e-9) return {c: c2, r: r2};
  const r = (d + r1 + r2) / 2;
  return {c: c1.map((v, i) => v + ((c2[i] - v) / d) * (r - r1)), r};
}

/** A point the body must stay `r` away from (a ball): part vertices, sampled rims, or a whole sphere. */
interface Ball {p: Vec3; r: number}
const RIM = 64;

function partBalls(p: Part, margin: number, out: Ball[]) {
  const P = p.shape.params;
  const q = toQuat(p.rotation);
  const v = new THREE.Vector3();
  const add = (x: number, y: number, z: number, r: number) => {
    v.set(x, y, z).applyQuaternion(q);
    out.push({p: [v.x + p.position[0], v.y + p.position[1], v.z + p.position[2]], r});
  };
  const rim = (R: number, z: number) => {
    if (R <= 1e-9) { add(0, 0, z, margin); return; }
    const sag = R * (1 - Math.cos(Math.PI / RIM)); // the circle bulges this far beyond its sampled chords
    for (let i = 0; i < RIM; i++) { const a = (i / RIM) * 2 * Math.PI; add(R * Math.cos(a), R * Math.sin(a), z, margin + sag); }
  };
  switch (p.shape.type) {
    case 'sphere': add(0, 0, 0, margin + P.d / 2); return;
    case 'cylinder': rim(P.d / 2, -P.h / 2); rim(P.d / 2, P.h / 2); return;
    case 'cone': rim(P.d1 / 2, -P.h / 2); rim(P.d2 / 2, P.h / 2); return;
    case 'lshape':
    case 'ushape': {
      const arr = positionsFor(p);
      for (let i = 0; i < arr.length; i += 3) add(arr[i], arr[i + 1], arr[i + 2], margin);
      return;
    }
    case 'mesh': {
      const arr = positionsFor(p);
      if (arr.length / 3 <= 6000) { for (let i = 0; i < arr.length; i += 3) add(arr[i], arr[i + 1], arr[i + 2], margin); return; }
      break; // dense mesh: its bounding box corners (never smaller than the mesh)
    }
    default: break;
  }
  const s = localSize(p.shape).map(x => x / 2);
  for (const x of [-s[0], s[0]]) for (const y of [-s[1], s[1]]) for (const z of [-s[2], s[2]]) add(x, y, z, margin);
}

/** Every ball the body must clear: each enclosed component and keep-out, at its clearance plus the wall. */
function ballsFor(comps: Part[], settings: Settings): Ball[] {
  const out: Ball[] = [];
  for (const c of comps) {
    const m = clearanceOf(c, settings.clearance) + settings.wall;
    partBalls(c, m, out);
    const k = keepoutPart(c);
    if (k) partBalls(k, m, out);
  }
  return out;
}

/** Minimise a convex function of 2 or 3 coordinates by pattern search (26 or 8 directions, halving steps). */
function minimise(f: (c: number[]) => number, c0: number[], step: number): number[] {
  const dim = c0.length;
  const dirs: number[][] = [];
  const rec = (pre: number[]) => {
    if (pre.length === dim) { if (pre.some(x => x)) dirs.push(pre.map(x => x / Math.hypot(...pre))); return; }
    for (const s of [-1, 0, 1]) rec([...pre, s]);
  };
  rec([]);
  let c = [...c0];
  let fc = f(c);
  for (let it = 0; it < 200 && step > 1e-4; it++) {
    let moved = false;
    for (const d of dirs) {
      const t = c.map((v, i) => v + d[i] * step);
      const ft = f(t);
      if (ft < fc - 1e-9) { c = t; fc = ft; moved = true; break; }
    }
    if (!moved) step /= 2;
  }
  return c;
}

/**
 * A box with rounded edges is tighter at its edges and corners than its envelope: how much to grow
 * it on every side so each ball is still inside (bisection on the exact rounded-box distance).
 */
function roundedGrowth(r: number, half: number[], c: Vec3, balls: Ball[]): number {
  // (balls is filtered below)
  if (r <= 0.01 || !balls.length) return 0;
  const worst = (g: number) => {
    const R = Math.min(r, ...half.map(h => h + g));
    const core = half.map(h => h + g - R);
    let m = -Infinity;
    for (const b of balls) {
      const q0 = Math.abs(b.p[0] - c[0]) - core[0], q1 = Math.abs(b.p[1] - c[1]) - core[1], q2 = Math.abs(b.p[2] - c[2]) - core[2];
      const out = Math.hypot(Math.max(q0, 0), Math.max(q1, 0), Math.max(q2, 0));
      const d = out + Math.min(Math.max(q0, q1, q2), 0) - R;
      if (d + b.r > m) m = d + b.r;
    }
    return m;
  };
  // Growing only ever helps, so balls already inside at no growth never decide it: drop them.
  const R0 = Math.min(r, ...half), core0 = half.map(h => h - R0);
  balls = balls.filter(b => {
    const q0 = Math.abs(b.p[0] - c[0]) - core0[0], q1 = Math.abs(b.p[1] - c[1]) - core0[1], q2 = Math.abs(b.p[2] - c[2]) - core0[2];
    return Math.hypot(Math.max(q0, 0), Math.max(q1, 0), Math.max(q2, 0)) + Math.min(Math.max(q0, q1, q2), 0) - R0 + b.r > 1e-4;
  });
  if (!balls.length) return 0;
  let lo = 0, hi = r + 1;
  for (let i = 0; i < 30 && hi - lo > 1e-4; i++) {
    const mid = (lo + hi) / 2;
    if (worst(mid) <= 1e-4) hi = mid; else lo = mid;
  }
  return hi;
}

function fitBody(p: Part, comps: Part[], settings: Settings): {params: Record<string, number>; center: Vec3} {
  const grow = p.fit === 'grow';
  const wall = settings.wall;
  if (p.shape.type === 'cuboid' || p.shape.type === 'cube' || GENERATED.has(p.shape.type)) {
    // Envelope of each component and keep-out grown by its own clearance, then the wall.
    const env = unionBox(comps.flatMap(c => {
      const m = clearanceOf(c, settings.clearance);
      const k = keepoutPart(c);
      return [c, ...(k ? [k] : [])].map(x => {
        const b = worldBox(x);
        return {min: b.min.map(v => v - m) as Vec3, max: b.max.map(v => v + m) as Vec3};
      });
    }))!;
    if (GENERATED.has(p.shape.type)) {
      // The surface itself is generated elsewhere; this box is its approximate extent.
      const s = boxSize(env);
      return {params: {x: s[0] + 2 * wall, y: s[1] + 2 * wall, z: s[2] + 2 * wall}, center: boxCenter(env)};
    }
    let t = env;
    if (grow) {
      // Keep the current inner region and extend it to cover the components.
      const cur = worldBox({...p, rotation: [0, 0, 0]});
      t = unionBox([{min: cur.min.map(v => v + wall) as Vec3, max: cur.max.map(v => v - wall) as Vec3}, env])!;
    }
    const s = boxSize(t);
    const c = boxCenter(t);
    if (p.shape.type === 'cube') return {params: {size: Math.max(...s) + 2 * wall}, center: c};
    const half = s.map(v => v / 2 + wall);
    // Only parts near an edge of the box can reach into its rounded edges and corners.
    const r = p.shape.params.r ?? 0;
    const edgy = r > 0.01 ? comps.filter(x => {
      const m = clearanceOf(x, settings.clearance) + wall;
      const k = keepoutPart(x);
      return [x, ...(k ? [k] : [])].some(y => {
        const b = worldBox(y);
        let n = 0;
        for (let i = 0; i < 3; i++) if (b.max[i] + m > c[i] + half[i] - r - 1e-6 || b.min[i] - m < c[i] - half[i] + r + 1e-6) n++;
        return n >= 2;
      });
    }) : [];
    const grown = edgy.length ? roundedGrowth(r, half, c, ballsFor(edgy, settings)) : 0;
    return {params: {x: 2 * (half[0] + grown), y: 2 * (half[1] + grown), z: 2 * (half[2] + grown)}, center: c};
  }
  const balls = ballsFor(comps, settings);
  const lo = [0, 1, 2].map(i => Math.min(...balls.map(b => b.p[i] - b.r)));
  const hi = [0, 1, 2].map(i => Math.max(...balls.map(b => b.p[i] + b.r)));
  const mid = lo.map((v, i) => (v + hi[i]) / 2);
  const span = Math.max(...hi.map((v, i) => v - lo[i]), 1);
  switch (p.shape.type) {
    case 'sphere': {
      // Smallest sphere around every ball (exact containment; centre by pattern search).
      const f = (c: number[]) => { let m = 0; for (const b of balls) m = Math.max(m, Math.hypot(b.p[0] - c[0], b.p[1] - c[1], b.p[2] - c[2]) + b.r); return m; };
      let c = minimise(f, mid, span / 4);
      let r = f(c);
      if (grow) ({c, r} = encloseRound(p.position, p.shape.params.d / 2, c, r));
      return {params: {d: 2 * r}, center: c as Vec3};
    }
    case 'cylinder': {
      // Axis Z: smallest circle around the balls seen from above, and their height range.
      const f = (c: number[]) => { let m = 0; for (const b of balls) m = Math.max(m, Math.hypot(b.p[0] - c[0], b.p[1] - c[1]) + b.r); return m; };
      let cxy = minimise(f, [mid[0], mid[1]], span / 4);
      let r = f(cxy);
      let z0 = lo[2], z1 = hi[2];
      if (grow) {
        ({c: cxy, r} = encloseRound([p.position[0], p.position[1]], p.shape.params.d / 2, cxy, r));
        z0 = Math.min(z0, p.position[2] - p.shape.params.h / 2);
        z1 = Math.max(z1, p.position[2] + p.shape.params.h / 2);
      }
      return {params: {d: 2 * r, h: z1 - z0}, center: [cxy[0], cxy[1], (z0 + z1) / 2]};
    }
    default: { // cone / frustum, axis Z, keeping its top-to-base diameter ratio
      const P = p.shape.params;
      const k = Math.min(5, Math.max(0, P.d1 > 1e-9 ? P.d2 / P.d1 : 0));
      const z0 = lo[2], H = Math.max(hi[2] - z0, 1e-6);
      /** Smallest base radius for a cone of height Hc standing on z0 (the top at or above the parts). */
      const solve = (Hc: number) => {
        let sec = 1; // 1 / cos of the side's slope: the sideways margin needed to keep a margin square to the side
        let best = {c: [mid[0], mid[1]], R: Infinity};
        for (let pass = 0; pass < 3; pass++) {
          const f = (c: number[]) => {
            let R = 0;
            for (const b of balls) {
              const w = 1 - (1 - k) * ((b.p[2] - z0) / Hc);
              if (w <= 1e-9) return Infinity;
              R = Math.max(R, (Math.hypot(b.p[0] - c[0], b.p[1] - c[1]) + b.r * sec) / w);
            }
            return R;
          };
          const c = minimise(f, best.c, span / 4);
          best = {c, R: f(c)};
          const slope = (best.R - k * best.R) / Hc;
          sec = Math.sqrt(1 + slope * slope);
        }
        return best;
      };
      // A taper narrower at the top may need to stand taller than the parts (a pointed cone
      // always does): pick the height with the least volume.
      let Hc = H, best = solve(H);
      if (k < 0.98) {
        const vol = (h: number, R: number) => h * R * R;
        let bestV = vol(H, best.R);
        let a = H, b = H;
        for (let i = 1; i <= 8; i++) {
          const h = H * (1 + 0.35 * i * i / 4);
          const s = solve(h);
          if (vol(h, s.R) < bestV) { bestV = vol(h, s.R); Hc = h; best = s; a = H * (1 + 0.35 * (i - 1) ** 2 / 4); b = H * (1 + 0.35 * (i + 1) ** 2 / 4); }
        }
        // Golden-section refinement around the best sample.
        if (b > a) {
          const g = (Math.sqrt(5) - 1) / 2;
          for (let i = 0; i < 14; i++) {
            const x1 = b - g * (b - a), x2 = a + g * (b - a);
            const s1 = solve(x1), s2 = solve(x2);
            const v1 = vol(x1, s1.R), v2 = vol(x2, s2.R);
            if (v1 < bestV) { bestV = v1; Hc = x1; best = s1; }
            if (v2 < bestV) { bestV = v2; Hc = x2; best = s2; }
            if (v1 < v2) b = x2; else a = x1;
          }
        }
      }
      return {params: {d1: 2 * best.R, d2: 2 * best.R * k, h: Hc}, center: [best.c[0], best.c[1], z0 + Hc / 2]};
    }
  }
}

// ---------- containment ----------
const D2R = THREE.MathUtils.degToRad;
const toQuat = (rot: Vec3) => new THREE.Quaternion().setFromEuler(new THREE.Euler(D2R(rot[0]), D2R(rot[1]), D2R(rot[2]), 'XYZ'));

export const isAutoFitted = (p: Part) => p.role === 'body' && !!p.fit && p.fit !== 'off' && FITTABLE.has(p.shape.type);

/** True when the point (in the body's own frame) lies inside the body's inner cavity. */
function inCavity(body: Part, v: THREE.Vector3, wall: number): boolean {
  const P = body.shape.params;
  const t = EPS;
  switch (body.shape.type) {
    case 'sphere': return v.length() <= P.d / 2 - wall + t;
    case 'cylinder': return Math.hypot(v.x, v.y) <= P.d / 2 - wall + t && Math.abs(v.z) <= P.h / 2 - wall + t;
    case 'cone': {
      if (Math.abs(v.z) > P.h / 2 - wall + t) return false;
      const r1 = P.d1 / 2, r2 = P.d2 / 2, slope = (r2 - r1) / P.h;
      const R = r1 + slope * (v.z + P.h / 2) - wall * Math.sqrt(1 + slope * slope);
      return Math.hypot(v.x, v.y) <= R + t;
    }
    default: {
      const s = localSize(body.shape);
      return Math.abs(v.x) <= s[0] / 2 - wall + t && Math.abs(v.y) <= s[1] / 2 - wall + t && Math.abs(v.z) <= s[2] / 2 - wall + t;
    }
  }
}

/**
 * Components (with their keep-outs) that are not inside the inner cavity (body minus wall) of a
 * body meant to enclose them. Uses the corners of each world bounds, so it can over-report near
 * the curved wall of a round body. Components no body encloses are not counted.
 */
export function componentsOutside(parts: Part[], wall: number): string[] {
  const bodies = parts.filter(p => p.role === 'body');
  if (!bodies.length) return [];
  const frames = bodies.map(b => ({b, gen: GENERATED.has(b.shape.type), set: b.encloses ? new Set(b.encloses) : null, c: new THREE.Vector3(...b.position), q: toQuat(b.rotation).invert()}));
  const v = new THREE.Vector3();
  const inside = (box: Box, f: typeof frames[number]) => {
    // A generated body is built around every component it encloses, so nothing can be outside it.
    if (f.gen) return true;
    for (const x of [box.min[0], box.max[0]]) for (const y of [box.min[1], box.max[1]]) for (const z of [box.min[2], box.max[2]]) {
      v.set(x, y, z).sub(f.c).applyQuaternion(f.q);
      if (!inCavity(f.b, v, wall)) return false;
    }
    return true;
  };
  return parts.filter(p => p.role === 'component').filter(p => {
    const mine = frames.filter(f => !f.set || f.set.has(p.id));
    if (!mine.length) return false;
    const k = keepoutPart(p);
    const box = k ? unionBox([worldBox(p), worldBox(k)])! : worldBox(p);
    return !mine.some(f => inside(box, f));
  }).map(p => p.id);
}

// ---------- rotation ----------
const wrap = (d: number) => {
  const a = ((d % 360) + 360) % 360;
  const v = r3(a > 180 + 1e-9 ? a - 360 : a);
  return Object.is(v, -0) ? 0 : v;
};

/** Rotation (XYZ Euler, degrees) after turning `startRot` by `deg` about world axis 0/1/2. */
export function rotateAboutAxis(startRot: Vec3, axis: number, deg: number): Vec3 {
  const ax = new THREE.Vector3();
  ax.setComponent(axis, 1);
  const q = new THREE.Quaternion().setFromAxisAngle(ax, D2R(deg)).multiply(toQuat(startRot));
  const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
  return [e.x, e.y, e.z].map(r => wrap(THREE.MathUtils.radToDeg(r))) as Vec3;
}

/** Inner size of a fitted or manual body: outer minus two walls. */
export function innerSize(body: Part, wall: number): Vec3 {
  return boxSize(worldBox(body)).map(v => Math.max(0, v - 2 * wall)) as Vec3;
}

// ---------- placing new parts ----------
/** Position for a new part of `size`: beside the components, on the side that grows the envelope least. */
export function placeNew(parts: Part[], size: Vec3, clearance: number): Vec3 {
  const comps = parts.filter(p => p.role === 'component');
  const env = unionBox((comps.length ? comps : parts).map(worldBox));
  if (!env) return [0, 0, r3(size[2] / 2)];
  const [cx, cy] = boxCenter(env);
  const zb = env.min[2] + size[2] / 2;
  const g = clearance + PUSH_EXTRA;
  const candidates: Vec3[] = [
    [env.max[0] + g + size[0] / 2, cy, zb],
    [env.min[0] - g - size[0] / 2, cy, zb],
    [cx, env.max[1] + g + size[1] / 2, zb],
    [cx, env.min[1] - g - size[1] / 2, zb],
    [cx, cy, env.max[2] + g + size[2] / 2]
  ];
  let best = candidates[0];
  let bestVol = Infinity;
  for (const c of candidates) {
    const b: Box = {min: c.map((v, i) => v - size[i] / 2) as Vec3, max: c.map((v, i) => v + size[i] / 2) as Vec3};
    const [x, y, z] = boxSize(unionBox([env, b])!);
    if (x * y * z < bestVol - 1e-6) { bestVol = x * y * z; best = c; }
  }
  return best.map(r3) as Vec3;
}

/** A point turned by `deg` about world axis 0/1/2 through `pivot`. */
export function rotatePointAbout(p: Vec3, pivot: Vec3, axis: number, deg: number): Vec3 {
  const ax = new THREE.Vector3();
  ax.setComponent(axis, 1);
  const v = new THREE.Vector3(p[0] - pivot[0], p[1] - pivot[1], p[2] - pivot[2]).applyAxisAngle(ax, D2R(deg));
  return [r3(v.x + pivot[0]), r3(v.y + pivot[1]), r3(v.z + pivot[2])];
}

/** Move (delta mm) or turn (delta degrees about `axis` through `pivot`) several parts together. */
export function transformGroup(parts: Part[], ids: string[], kind: 'move' | 'rotate', delta: Vec3 | number, pivot: Vec3, axis: number): Part[] {
  const set = new Set(ids);
  return parts.map(p => {
    if (!set.has(p.id)) return p;
    if (kind === 'move') {
      const d = delta as Vec3;
      return {...p, position: p.position.map((v, i) => r3(v + d[i])) as Vec3};
    }
    const a = delta as number;
    return {...p, position: rotatePointAbout(p.position, pivot, axis, a), rotation: rotateAboutAxis(p.rotation, axis, a)};
  });
}
