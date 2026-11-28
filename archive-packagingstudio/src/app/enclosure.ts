// Generated enclosure bodies: "organic" (follows each component), "wrap" (shrink wrap: spans the
// hollows between parts, so it runs straight from part to part and only steps in where a hollow is
// wide) and "pebble" (soft convex form).
//
// All are built the same way, so they can later go to STEP as true spline surfaces:
//   1. Every component becomes a signed distance function (SDF) in world space.
//   2. At a stack of heights, the region within clearance + wall of the components is sliced out
//      (organic: blended union that bridges nearby parts; wrap: the union closed with a large radius,
//      across each slice and from height to height; pebble: convex hull of the slice).
//   3. Each slice outline is resampled into a ring of control points. The rings form the pole
//      net of one cubic B-spline surface: periodic around (u), clamped bottom to top (v).
//   4. The surface is checked against the true distance to the components and its poles are pushed
//      outward until every sampled point is at least clearance + wall away.
// Ends are either flat caps bounded by the end ring (organic) or a smooth apex (pebble, or an
// organic end that comes to a point).
// Only the triangulation from three.js: the worker then carries a few kB of it rather than the library.
import {Earcut} from 'three/src/extras/Earcut.js';
import type {Part, Settings, Vec3} from './types';
import {sizeOf as localSize} from '../shapes/size';
import {meshSdf, sampleSdf, type SdfGrid} from './meshSdf';

export type EnclosureStyle = 'organic' | 'pebble' | 'wrap';
export type Quality = 'draft' | 'full';

export interface Enclosure {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  box: {min: Vec3; max: Vec3};
  /** Enclosed volume of the outer surface, mm³. */
  volume: number;
  /** Smallest distance from the sampled outer surface to any component, mm. */
  minGap: number;
  /** B-spline pole net: rows bottom→top, cols around. Rows that collapse to a point form an apex. */
  net: {rows: number; cols: number; poles: Float64Array; caps: [boolean, boolean]};
  ms: number;
  /** Outward-push passes used, and how far short of the target the worst sample was before the last one. */
  passes: number;
  residual: number;
  /** Milliseconds spent slicing, pushing the surface out, and building the mesh. */
  stages: {slices: number; correct: number; output: number; check?: number};
  /** 0 = built as asked; higher = a looser fallback was needed to keep every part inside. */
  fallback: number;
  /** Passed the clearance, containment and fold checks. */
  ok: boolean;
  /** Size of the largest place where the surface folds over itself, mm (0 = none). */
  fold: number;
}

// ---------- component distance functions ----------
interface Prim {
  c: Vec3;
  ax: Vec3; ay: Vec3; az: Vec3; // local axes in world space
  lo: Vec3; hi: Vec3;           // world-aligned bounds (for culling)
  s: Vec3;                      // local half-size
  f: (x: number, y: number, z: number) => number; // local SDF
}

const boxSdf = (x: number, y: number, z: number, hx: number, hy: number, hz: number, r = 0) => {
  const dx = Math.abs(x) - (hx - r), dy = Math.abs(y) - (hy - r), dz = Math.abs(z) - (hz - r);
  const ox = dx > 0 ? dx : 0, oy = dy > 0 ? dy : 0, oz = dz > 0 ? dz : 0;
  const inside = Math.min(Math.max(dx, dy, dz), 0);
  return Math.sqrt(ox * ox + oy * oy + oz * oz) + inside - r;
};

// ---------- imported meshes: their real shape ----------
export interface MeshArrays {positions: Float32Array; indices: Uint32Array | null}
const meshSources = new Map<string, MeshArrays>();
const grids = new Map<string, SdfGrid | null>();
let lookup: ((asset: string) => MeshArrays | null) | null = null;
let gridBudget = 0;
/** Meshes that may get a grid built in this run (the larger ones; the rest keep their boxes). */
let gridAllowed = new Set<string>();
/** How many meshes get a grid per body, largest first, and from what size (mm). */
const GRID_PARTS = 40, GRID_MIN = 8;
/** Triangles of imported meshes (by asset id), for bodies to follow (a worker is sent them once). */
export function provideMeshes(list: Record<string, MeshArrays>) { for (const [k, v] of Object.entries(list)) meshSources.set(k, v); }
/** Where to find a mesh's triangles on demand (the main thread reads them from the loaded assets). */
export function setMeshLookup(fn: (asset: string) => MeshArrays | null) { lookup = fn; }
export const hasGrid = (asset: string) => grids.has(asset);

function gridFor(asset: string): SdfGrid | null {
  if (grids.has(asset)) return grids.get(asset)!;
  const src = meshSources.get(asset) ?? lookup?.(asset) ?? null;
  // Not here yet, small, or out of time: its box for now.
  if (!src || !gridAllowed.has(asset) || performance.now() > gridBudget) return null;
  const P = src.positions, I = src.indices;
  // A mesh that fills its box (a block) is described exactly by the box.
  let vol = 0;
  const n = I ? I.length : P.length / 3;
  for (let t = 0; t < n; t += 3) {
    const a = (I ? I[t] : t) * 3, b = (I ? I[t + 1] : t + 1) * 3, c = (I ? I[t + 2] : t + 2) * 3;
    vol += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6;
  }
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], P[i + k]); hi[k] = Math.max(hi[k], P[i + k]); }
  const boxVol = (hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]);
  const g = boxVol > 0 && Math.abs(vol) / boxVol > 0.92 ? null : meshSdf(P, I, {cells: 28, minCell: 0.45, pad: 6.5, maxCells: 110000});
  grids.set(asset, g);
  meshSources.delete(asset);
  if (grids.size > 400) grids.delete(grids.keys().next().value!);
  return g;
}

/** Local SDF (part-centred, Z up), matching the display geometry in shapes/library.ts. */
function localSdf(p: Part): (x: number, y: number, z: number) => number {
  const P = p.shape.params;
  switch (p.shape.type) {
    case 'sphere': {
      const R = P.d / 2;
      return (x, y, z) => Math.sqrt(x * x + y * y + z * z) - R;
    }
    case 'cylinder': {
      const R = P.d / 2, h = P.h / 2;
      return (x, y, z) => {
        const dr = Math.sqrt(x * x + y * y) - R, dz = Math.abs(z) - h;
        const or = dr > 0 ? dr : 0, oz = dz > 0 ? dz : 0;
        return Math.min(Math.max(dr, dz), 0) + Math.sqrt(or * or + oz * oz);
      };
    }
    case 'cone': {
      // Capped cone along Z: base radius r1 at -h, top radius r2 at +h.
      const r1 = P.d1 / 2, r2 = P.d2 / 2, h = P.h / 2;
      const k2x = r2 - r1, k2y = 2 * h, k2d = k2x * k2x + k2y * k2y;
      return (x, y, z) => {
        const qx = Math.sqrt(x * x + y * y), qy = z;
        const cax = qx - Math.min(qx, qy < 0 ? r1 : r2), cay = Math.abs(qy) - h;
        const t = Math.min(1, Math.max(0, ((r2 - qx) * k2x + (h - qy) * k2y) / k2d));
        const cbx = qx - r2 + k2x * t, cby = qy - h + k2y * t;
        const s = cbx < 0 && cay < 0 ? -1 : 1;
        return s * Math.sqrt(Math.min(cax * cax + cay * cay, cbx * cbx + cby * cby));
      };
    }
    case 'cuboid': {
      const r = Math.min(P.r ?? 0, Math.min(P.x, P.y, P.z) / 2);
      return (x, y, z) => boxSdf(x, y, z, P.x / 2, P.y / 2, P.z / 2, r);
    }
    case 'cube':
      return (x, y, z) => boxSdf(x, y, z, P.size / 2, P.size / 2, P.size / 2);
    case 'lshape':
    case 'ushape': {
      // Union of boxes in the X/Z profile, full depth in Y (see extrudeProfile).
      const X = P.x / 2, Y = P.y / 2, Z = P.z / 2;
      const tb = Math.max(0.01, Math.min(P.tb, P.z - 0.01));
      const ts = Math.max(0.01, Math.min(P.ts, (p.shape.type === 'ushape' ? P.x / 2 : P.x) - 0.01));
      const boxes: [number, number, number, number, number, number][] = [[0, -Z + tb / 2, X, Z, tb / 2, 0]];
      boxes.push([-X + ts / 2, 0, ts / 2, Z, 0, 0]);
      if (p.shape.type === 'ushape') boxes.push([X - ts / 2, 0, ts / 2, Z, 0, 0]);
      return (x, y, z) => {
        let d = Infinity;
        for (const [cx, cz, hx, hz] of boxes) d = Math.min(d, boxSdf(x - cx, y, z - cz, hx, Y, hz));
        return d;
      };
    }
    default: {
      // Imported meshes: their real shape once its grid is built; until then (and anything else) their box.
      const g = p.shape.type === 'mesh' && p.shape.asset ? gridFor(p.shape.asset) : null;
      if (g) return (x, y, z) => sampleSdf(g, x, y, z);
      const s = localSize(p.shape);
      return (x, y, z) => boxSdf(x, y, z, s[0] / 2, s[1] / 2, s[2] / 2);
    }
  }
}

/** A component as the enclosure sees it; `inflate` grows it (its clearance above the smallest one). */
export type EncPart = Part & {inflate?: number};

function prepare(p: EncPart): Prim {
  // The part's axes in world space: the columns of R = Rx · Ry · Rz (XYZ order, degrees).
  const [cx, sx, cy, sy, cz, sz] = p.rotation.flatMap(deg => [Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180)]);
  const ax: Vec3 = [cy * cz, cx * sz + sx * cz * sy, sx * sz - cx * cz * sy];
  const ay: Vec3 = [-cy * sz, cx * cz - sx * sz * sy, sx * cz + cx * sz * sy];
  const az: Vec3 = [sy, -sx * cy, cx * cy];
  const grow = Math.max(0, p.inflate ?? 0);
  const s = localSize(p.shape).map(v => v / 2 + grow);
  const ext = [0, 1, 2].map(i => Math.abs(ax[i]) * s[0] + Math.abs(ay[i]) * s[1] + Math.abs(az[i]) * s[2]);
  const c = p.position;
  const f0 = localSdf(p);
  const f = grow > 0 ? (x: number, y: number, z: number) => f0(x, y, z) - grow : f0;
  return {c, ax, ay, az, s: s as Vec3, lo: c.map((v, i) => v - ext[i]) as Vec3, hi: c.map((v, i) => v + ext[i]) as Vec3, f};
}

function evalPrim(q: Prim, x: number, y: number, z: number) {
  const dx = x - q.c[0], dy = y - q.c[1], dz = z - q.c[2];
  return q.f(dx * q.ax[0] + dy * q.ax[1] + dz * q.ax[2], dx * q.ay[0] + dy * q.ay[1] + dz * q.ay[2], dx * q.az[0] + dy * q.az[1] + dz * q.az[2]);
}

/**
 * Components binned on a coarse grid by their bounds grown by `reach`, so a query only visits the
 * ones that can be within reach of it (in their original order). A point outside the grid is
 * further than `reach` from every component.
 */
interface PrimIndex {lo: Vec3; s: number; n: [number, number, number]; start: Int32Array; items: Int32Array}
function indexPrims(prims: Prim[], reach: number): PrimIndex {
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const q of prims) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], q.lo[i] - reach); hi[i] = Math.max(hi[i], q.hi[i] + reach); }
  const ext = [0, 1, 2].map(i => Math.max(hi[i] - lo[i], 1e-6));
  // Cells about the reach across (never more than ~64³ of them).
  const s = Math.max(reach, Math.cbrt((ext[0] * ext[1] * ext[2]) / 250000), Math.max(...ext) / 64, 1e-3);
  const n = ext.map(e => Math.max(1, Math.ceil(e / s))) as [number, number, number];
  const cell = (v: number, i: number) => Math.min(n[i] - 1, Math.max(0, Math.floor((v - lo[i]) / s)));
  const count = new Int32Array(n[0] * n[1] * n[2] + 1);
  const span = prims.map(q => [0, 1, 2].flatMap(i => [cell(q.lo[i] - reach, i), cell(q.hi[i] + reach, i)]));
  for (const [x0, x1, y0, y1, z0, z1] of span) for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) count[(z * n[1] + y) * n[0] + x + 1]++;
  for (let c = 1; c < count.length; c++) count[c] += count[c - 1];
  const start = count.slice();
  const items = new Int32Array(count[count.length - 1]);
  span.forEach(([x0, x1, y0, y1, z0, z1], k) => {
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) items[count[(z * n[1] + y) * n[0] + x]++] = k;
  });
  return {lo, s, n, start, items};
}
/** The cell holding the point, or -1 outside the grid. */
function cellOf(ix: PrimIndex, x: number, y: number, z: number): number {
  const i = Math.floor((x - ix.lo[0]) / ix.s), j = Math.floor((y - ix.lo[1]) / ix.s), k = Math.floor((z - ix.lo[2]) / ix.s);
  if (i < 0 || j < 0 || k < 0 || i >= ix.n[0] || j >= ix.n[1] || k >= ix.n[2]) return -1;
  return (k * ix.n[1] + j) * ix.n[0] + i;
}

/** Distance to the nearest component, capped at `cap` (parts further away than cap are skipped). */
function makeDist(prims: Prim[], cap: number) {
  const ix = indexPrims(prims, cap);
  return (x: number, y: number, z: number) => {
    let d = cap;
    const c = cellOf(ix, x, y, z);
    if (c < 0) return d;
    for (let t = ix.start[c], b = ix.start[c + 1]; t < b; t++) {
      const q = prims[ix.items[t]];
      if (x < q.lo[0] - d || x > q.hi[0] + d || y < q.lo[1] - d || y > q.hi[1] + d || z < q.lo[2] - d || z > q.hi[2] + d) continue;
      const v = evalPrim(q, x, y, z);
      if (v < d) d = v;
    }
    return d;
  };
}

/** Smoothly blended union (blend radius k), capped at `cap`. Never larger than the plain distance. */
function makeBlend(prims: Prim[], k: number, cap: number) {
  const reach = cap + k;
  const ix = indexPrims(prims, reach);
  return (x: number, y: number, z: number) => {
    let d = reach;
    const c = cellOf(ix, x, y, z);
    if (c < 0) return d;
    for (let t = ix.start[c], b = ix.start[c + 1]; t < b; t++) {
      const q = prims[ix.items[t]];
      if (x < q.lo[0] - reach || x > q.hi[0] + reach || y < q.lo[1] - reach || y > q.hi[1] + reach || z < q.lo[2] - reach || z > q.hi[2] + reach) continue;
      const v = evalPrim(q, x, y, z);
      if (k > 0) {
        const h = Math.max(k - Math.abs(d - v), 0) / k;
        d = Math.min(d, v) - h * h * k * 0.25;
      } else if (v < d) d = v;
    }
    return d;
  };
}

// ---------- 2D slice → ring ----------
interface Grid {nx: number; ny: number; x0: number; y0: number; h: number}

/** Closed contours of g <= 0 (marching squares with linear interpolation), as [x, y][] loops. */
function contours(g: Float32Array, G: Grid): [number, number][][] {
  const {nx, ny, x0, y0, h} = G;
  const pt = new Map<number, [number, number]>();
  const adj = new Map<number, number[]>();
  const edgePoint = (id: number) => {
    let p = pt.get(id);
    if (p) return p;
    const cell = id >> 1, i = cell % nx, j = (cell / nx) | 0;
    const a = g[j * nx + i];
    if ((id & 1) === 0) { // horizontal edge (i,j)-(i+1,j)
      const b = g[j * nx + i + 1];
      p = [x0 + (i + a / (a - b)) * h, y0 + j * h];
    } else { // vertical edge (i,j)-(i,j+1)
      const b = g[(j + 1) * nx + i];
      p = [x0 + i * h, y0 + (j + a / (a - b)) * h];
    }
    pt.set(id, p);
    return p;
  };
  const link = (a: number, b: number) => {
    (adj.get(a) ?? adj.set(a, []).get(a)!).push(b);
    (adj.get(b) ?? adj.set(b, []).get(b)!).push(a);
  };
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const v0 = g[j * nx + i], v1 = g[j * nx + i + 1], v2 = g[(j + 1) * nx + i + 1], v3 = g[(j + 1) * nx + i];
    const c = (v0 <= 0 ? 1 : 0) | (v1 <= 0 ? 2 : 0) | (v2 <= 0 ? 4 : 0) | (v3 <= 0 ? 8 : 0);
    if (c === 0 || c === 15) continue;
    const bottom = 2 * (j * nx + i), top = 2 * ((j + 1) * nx + i), left = 2 * (j * nx + i) + 1, right = 2 * (j * nx + i + 1) + 1;
    const centreIn = (v0 + v1 + v2 + v3) / 4 <= 0;
    switch (c) {
      case 1: case 14: link(left, bottom); break;
      case 2: case 13: link(bottom, right); break;
      case 3: case 12: link(left, right); break;
      case 4: case 11: link(right, top); break;
      case 6: case 9: link(bottom, top); break;
      case 7: case 8: link(left, top); break;
      case 5: if (centreIn) { link(left, top); link(bottom, right); } else { link(left, bottom); link(right, top); } break;
      case 10: if (centreIn) { link(left, bottom); link(right, top); } else { link(left, top); link(bottom, right); } break;
    }
  }
  const seen = new Set<number>();
  const loops: [number, number][][] = [];
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    const loop: [number, number][] = [];
    let prev = -1, cur = start;
    while (!seen.has(cur)) {
      seen.add(cur);
      loop.push(edgePoint(cur));
      const next = (adj.get(cur) ?? []).find(n => n !== prev && !seen.has(n));
      if (next === undefined) break;
      prev = cur;
      cur = next;
    }
    if (loop.length >= 4) loops.push(loop);
  }
  return loops;
}

const area2 = (r: [number, number][]) => {
  let a = 0;
  for (let i = 0, n = r.length; i < n; i++) {
    const [x1, y1] = r[i], [x2, y2] = r[(i + 1) % n];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
};

function resample(loop: [number, number][], n: number): [number, number][] {
  const L: number[] = [0];
  for (let i = 1; i <= loop.length; i++) {
    const a = loop[i - 1], b = loop[i % loop.length];
    L.push(L[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = L[L.length - 1];
  const out: [number, number][] = [];
  let k = 0;
  for (let s = 0; s < n; s++) {
    const t = (s / n) * total;
    while (k < loop.length - 1 && L[k + 1] < t) k++;
    const a = loop[k], b = loop[(k + 1) % loop.length];
    const f = L[k + 1] > L[k] ? (t - L[k]) / (L[k + 1] - L[k]) : 0;
    out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
  }
  return out;
}

/**
 * Re-sample `ring` (closed, CCW) so its i-th point corresponds to ref's i-th point: best start
 * offset first, then a monotone dynamic-time-warping match against a dense copy of the ring.
 */
function matchRing(ref: [number, number][], ring: [number, number][]): [number, number][] {
  const N = ref.length, M = N * 4;
  let dense = resample(ring, M);
  // Start at the ring point nearest ref's first point, so the seam column stays on the outside.
  let bestS = 0, bestD = Infinity;
  for (let s = 0; s < M; s++) {
    const d = (ref[0][0] - dense[s][0]) ** 2 + (ref[0][1] - dense[s][1]) ** 2;
    if (d < bestD) { bestD = d; bestS = s; }
  }
  dense = dense.slice(bestS).concat(dense.slice(0, bestS));
  dense.push(dense[0]);
  const R = [...ref, ref[0]];
  const W = M + 1;
  const D = new Float64Array((N + 1) * W).fill(Infinity);
  const c = (i: number, j: number) => (R[i][0] - dense[j][0]) ** 2 + (R[i][1] - dense[j][1]) ** 2;
  D[0] = c(0, 0);
  for (let i = 0; i <= N; i++) for (let j = 0; j < W; j++) {
    if (!i && !j) continue;
    const best = Math.min(i ? D[(i - 1) * W + j] : Infinity, j ? D[i * W + j - 1] : Infinity, i && j ? D[(i - 1) * W + j - 1] : Infinity);
    D[i * W + j] = c(i, j) + best;
  }
  // Walk back from the end, recording the matched dense indices for each ref point.
  const lo = new Int32Array(N + 1).fill(W), hi = new Int32Array(N + 1).fill(-1);
  let i = N, j = M;
  for (;;) {
    lo[i] = Math.min(lo[i], j); hi[i] = Math.max(hi[i], j);
    if (!i && !j) break;
    const a = i && j ? D[(i - 1) * W + j - 1] : Infinity, b = i ? D[(i - 1) * W + j] : Infinity, d = j ? D[i * W + j - 1] : Infinity;
    if (a <= b && a <= d) { i--; j--; } else if (b <= d) i--; else j--;
  }
  return Array.from({length: N}, (_, k) => dense[Math.round((lo[k] + hi[k]) / 2) % M]);
}

function convexHull(pts: [number, number][]): [number, number][] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [], upper: [number, number][] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** Label 4-connected regions where g <= 0. Returns labels (0 = outside) and the region count. */
function label(g: Float32Array, nx: number, ny: number): {lab: Int32Array; n: number} {
  const lab = new Int32Array(nx * ny);
  let n = 0;
  const stack: number[] = [];
  for (let s = 0; s < g.length; s++) {
    if (g[s] > 0 || lab[s]) continue;
    n++;
    lab[s] = n;
    stack.push(s);
    while (stack.length) {
      const c = stack.pop()!, i = c % nx, j = (c / nx) | 0;
      for (const d of [i > 0 ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, j > 0 ? c - nx : -1, j < ny - 1 ? c + nx : -1]) {
        if (d >= 0 && !lab[d] && g[d] <= 0) { lab[d] = n; stack.push(d); }
      }
    }
  }
  return {lab, n};
}

/**
 * Make the slice one solid region: join separate islands with blended bridges (shortest links
 * first) and fill enclosed holes. Edits g in place.
 */
/**
 * The shortest links that join every island: each cell takes the nearest island cell (spread out
 * from the islands in a few sweeps), neighbouring cells that reach different islands give the
 * closest pair of points between those two, and the shortest of those that join everything
 * (Kruskal) are the links. Linear in the cells, where comparing every island's points with every
 * other's took minutes with dozens of islands in a slice.
 */
function islandLinks(lab: Int32Array, n: number, nx: number, ny: number): {a: number; b: number; ca: number; cb: number; d: number}[] {
  const N = nx * ny;
  const src = new Int32Array(N).fill(-1);
  const d2 = new Float64Array(N).fill(Infinity);
  for (let s = 0; s < N; s++) if (lab[s]) { src[s] = s; d2[s] = 0; }
  const offer = (c: number, nb: number) => {
    const q = src[nb];
    if (q < 0) return;
    const dx = (c % nx) - (q % nx), dy = ((c / nx) | 0) - ((q / nx) | 0);
    const d = dx * dx + dy * dy;
    if (d < d2[c]) { d2[c] = d; src[c] = q; }
  };
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const c = j * nx + i;
      if (i > 0) offer(c, c - 1);
      if (j > 0) { offer(c, c - nx); if (i > 0) offer(c, c - nx - 1); if (i < nx - 1) offer(c, c - nx + 1); }
    }
    for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) {
      const c = j * nx + i;
      if (i < nx - 1) offer(c, c + 1);
      if (j < ny - 1) { offer(c, c + nx); if (i < nx - 1) offer(c, c + nx + 1); if (i > 0) offer(c, c + nx - 1); }
    }
  }
  const best = new Map<number, {a: number; b: number; ca: number; cb: number; d: number}>();
  const link = (c: number, nb: number) => {
    const p = src[c], q = src[nb];
    if (p < 0 || q < 0) return;
    let a = lab[p] - 1, b = lab[q] - 1, ca = p, cb = q;
    if (a === b) return;
    if (a > b) { [a, b] = [b, a]; [ca, cb] = [cb, ca]; }
    const dx = (ca % nx) - (cb % nx), dy = ((ca / nx) | 0) - ((cb / nx) | 0);
    const d = Math.sqrt(dx * dx + dy * dy);
    const key = a * n + b;
    const e = best.get(key);
    if (!e || d < e.d) best.set(key, {a, b, ca, cb, d});
  };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = j * nx + i;
    if (i < nx - 1) link(c, c + 1);
    if (j < ny - 1) link(c, c + nx);
  }
  const edges = [...best.values()].sort((x, y) => x.d - y.d);
  const parent = Int32Array.from({length: n}, (_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const out: typeof edges = [];
  for (const e of edges) {
    const ra = find(e.a), rb = find(e.b);
    if (ra === rb) continue;
    parent[ra] = rb;
    out.push(e);
    if (out.length === n - 1) break;
  }
  return out;
}

function unify(g: Float32Array, G: Grid, bridge: number) {
  const {nx, ny, x0, y0, h} = G;
  for (let attempt = 0; attempt < 3; attempt++) {
    const {lab, n} = label(g, nx, ny);
    if (n <= 1) break;
    const count = new Float64Array(n);
    for (let s = 0; s < lab.length; s++) if (lab[s]) count[lab[s] - 1]++;
    const sizes = Array.from(count, c => Math.sqrt(c) * h);
    let vmax = 0;
    for (let s = 0; s < g.length; s++) if (g[s] > vmax) vmax = g[s];
    const at = (c: number): [number, number] => [x0 + (c % nx) * h, y0 + ((c / nx) | 0) * h];
    for (const e of islandLinks(lab, n, nx, ny)) {
      const a = at(e.ca), b = at(e.cb);
      const r = Math.max(bridge * (1 + attempt), 2.5 * h, 0.3 * Math.min(sizes[e.a], sizes[e.b]));
      // A cell further than this from the link keeps its value (the blend can't reach it).
      const reach = 2 * r + vmax + h;
      const i0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - reach - x0) / h)), i1 = Math.min(nx - 1, Math.ceil((Math.max(a[0], b[0]) + reach - x0) / h));
      const j0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - reach - y0) / h)), j1 = Math.min(ny - 1, Math.ceil((Math.max(a[1], b[1]) + reach - y0) / h));
      const abx = b[0] - a[0], aby = b[1] - a[1], L2 = abx * abx + aby * aby || 1;
      const k = r;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const s = j * nx + i;
        const x = x0 + i * h, y = y0 + j * h;
        const t = Math.max(0, Math.min(1, ((x - a[0]) * abx + (y - a[1]) * aby) / L2));
        const d = Math.hypot(x - a[0] - abx * t, y - a[1] - aby * t) - r;
        const v = g[s];
        const hh = Math.max(k - Math.abs(v - d), 0) / k;
        g[s] = Math.min(v, d) - hh * hh * k * 0.25;
      }
    }
  }
  // Fill holes: anything outside that can't be reached from the border is inside.
  const reach = new Uint8Array(nx * ny);
  const stack: number[] = [];
  for (let i = 0; i < nx; i++) for (const j of [0, ny - 1]) { const s = j * nx + i; if (g[s] > 0 && !reach[s]) { reach[s] = 1; stack.push(s); } }
  for (let j = 0; j < ny; j++) for (const i of [0, nx - 1]) { const s = j * nx + i; if (g[s] > 0 && !reach[s]) { reach[s] = 1; stack.push(s); } }
  while (stack.length) {
    const c = stack.pop()!, i = c % nx, j = (c / nx) | 0;
    for (const d of [i > 0 ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, j > 0 ? c - nx : -1, j < ny - 1 ? c + nx : -1]) {
      if (d >= 0 && !reach[d] && g[d] > 0) { reach[d] = 1; stack.push(d); }
    }
  }
  for (let s = 0; s < g.length; s++) if (g[s] > 0 && !reach[s]) g[s] = -0.5 * h;
}

/** Squared distance transform of one line (Felzenszwalb & Huttenlocher): f is 0 on sites, INF elsewhere. */
function edt1(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array) {
  let k = -1;
  const cut = (q: number, r: number) => ((f[q] + q * q) - (f[r] + r * r)) / (2 * q - 2 * r);
  for (let q = 0; q < n; q++) {
    if (f[q] === Infinity) continue;
    if (k < 0) { k = 0; v[0] = q; z[0] = -Infinity; z[1] = Infinity; continue; }
    let s = cut(q, v[k]);
    while (s <= z[k]) { k--; s = cut(q, v[k]); } // z[0] = -∞ stops it at the first site
    k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  if (k < 0) { d.fill(Infinity, 0, n); return; }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}
/** Squared distance (in cells) from every cell to the nearest site, over a W × H grid. */
function edt2(site: Uint8Array, W: number, H: number): Float64Array {
  const out = new Float64Array(W * H);
  const L = Math.max(W, H);
  const f = new Float64Array(L), d = new Float64Array(L), v = new Int32Array(L), z = new Float64Array(L + 1);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) f[i] = site[j * W + i] ? 0 : Infinity;
    edt1(f, W, d, v, z);
    for (let i = 0; i < W; i++) out[j * W + i] = d[i];
  }
  for (let i = 0; i < W; i++) {
    for (let j = 0; j < H; j++) f[j] = out[j * W + i];
    edt1(f, H, d, v, z);
    for (let j = 0; j < H; j++) out[j * W + i] = d[j];
  }
  return out;
}

/**
 * Close the slice region with a disc of radius r (dilate, then erode): narrow inlets and slots
 * between parts, under 2r across, are filled and inner corners rounded, while the outline
 * elsewhere stays as it was (closing never removes any of the region). A slot that comes and
 * goes from height to height can't be lofted: the surface folds into the body as a thin fin.
 * Edits g in place.
 */
function closeSlice(g: Float32Array, G: Grid, r: number) {
  const {nx, ny, h} = G;
  const R = r / h;
  if (R < 1) return;
  // A margin, so that the erosion sees everything beyond the grid as outside.
  const p = Math.ceil(R) + 2, W = nx + 2 * p, H = ny + 2 * p;
  const site = new Uint8Array(W * H);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (g[j * nx + i] <= 0) site[(j + p) * W + i + p] = 1;
  const toRegion = edt2(site, W, H);
  // Sites for the erosion: every cell outside the dilated region.
  const R2 = R * R;
  for (let s = 0; s < site.length; s++) site[s] = toRegion[s] > R2 ? 1 : 0;
  const toOutside = edt2(site, W, H);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    // Negative inside the closed region. One cell of slack, so the outline the region already
    // has keeps its exact (interpolated) position, and only the filled parts come from here.
    const c = (R - Math.sqrt(toOutside[(j + p) * W + i + p])) * h + h;
    const s = j * nx + i;
    if (c < g[s]) g[s] = c;
  }
}

/**
 * Fill the shallow hollows of a slice: the part of its convex hull outside the region splits into
 * pockets, and a pocket less than `depth` deep (from the hull edge) is filled; deeper ones stay.
 * A wide, shallow wave in the outline then becomes a straight run. Edits g in place.
 */
function fillShallow(g: Float32Array, G: Grid, depth: number) {
  const {nx, ny, x0, y0, h} = G;
  const pts: [number, number][] = [];
  for (const l of contours(g, G)) for (const q of l) pts.push(q);
  if (pts.length < 3) return;
  const hull = convexHull(pts);
  if (hull.length < 3) return;
  if (area2(hull) < 0) hull.reverse();
  const inHull = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + i * h, y = y0 + j * h;
    let inside = true;
    for (let k = 0; k < hull.length && inside; k++) {
      const [ax, ay] = hull[k], [bx, by] = hull[(k + 1) % hull.length];
      if ((bx - ax) * (y - ay) - (by - ay) * (x - ax) < 0) inside = false;
    }
    inHull[j * nx + i] = inside ? 1 : 0;
  }
  // Distance of each cell from the hull edge (from the cells outside it).
  const site = new Uint8Array(nx * ny);
  for (let s = 0; s < site.length; s++) site[s] = inHull[s] ? 0 : 1;
  const toEdge = edt2(site, nx, ny);
  const lab = new Int32Array(nx * ny);
  const stack: number[] = [];
  const cells: number[] = [];
  let n = 0;
  const lim = (depth / h) ** 2;
  for (let s0 = 0; s0 < g.length; s0++) {
    if (lab[s0] || !inHull[s0] || g[s0] <= 0) continue;
    lab[s0] = ++n;
    stack.push(s0);
    cells.length = 0;
    let deep = 0;
    while (stack.length) {
      const c = stack.pop()!, i = c % nx, j = (c / nx) | 0;
      cells.push(c);
      if (toEdge[c] > deep) deep = toEdge[c];
      for (const d of [i > 0 ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, j > 0 ? c - nx : -1, j < ny - 1 ? c + nx : -1]) {
        if (d >= 0 && !lab[d] && inHull[d] && g[d] > 0) { lab[d] = n; stack.push(d); }
      }
    }
    if (deep < lim) for (const c of cells) g[c] = -0.5 * h;
  }
}

/**
 * The same from height to height: at each point of the plan, a run of slices where the point is
 * outside the region, with the region at it below and above, is filled when the point is never
 * more than `depth` from the region over the run (a shallow dip in the side). Over slices `from`
 * to `to`; edits the fields in place.
 */
function fillShallowHeights(fields: Float32Array[], G: Grid, depth: number, from: number, to: number) {
  const {nx, ny, h} = G;
  const L = nx * ny;
  // Distance (mm) from each cell to the region, per slice.
  const site = new Uint8Array(L);
  const dist = fields.map((f, k) => {
    if (k < from || k > to) return null;
    for (let s = 0; s < L; s++) site[s] = f[s] <= 0 ? 1 : 0;
    const d = edt2(site, nx, ny);
    const out = new Float32Array(L);
    for (let s = 0; s < L; s++) out[s] = Math.sqrt(d[s]) * h;
    return out;
  });
  for (let s = 0; s < L; s++) {
    let k = from;
    while (k <= to) {
      if (fields[k][s] <= 0) { k++; continue; }
      let e = k, deep = 0;
      while (e <= to && fields[e][s] > 0) { deep = Math.max(deep, dist[e]![s]); e++; }
      if (k > from && e <= to && deep < depth) for (let n = k; n < e; n++) fields[n][s] = -0.5 * h;
      k = e;
    }
  }
}

// ---------- B-spline bases ----------
/** Periodic uniform cubic: weights for poles s-1..s+2 at parameter u in [0, n). */
function periodicBasis(u: number, n: number): {idx: number[]; w: number[]} {
  const s = Math.floor(u), t = u - s;
  const t2 = t * t, t3 = t2 * t;
  const w = [(1 - t) ** 3 / 6, (3 * t3 - 6 * t2 + 4) / 6, (-3 * t3 + 3 * t2 + 3 * t + 1) / 6, t3 / 6];
  return {idx: [s - 1, s, s + 1, s + 2].map(i => ((i % n) + n) % n), w};
}

/** Clamped cubic B-spline (end rows interpolated) over `k` rows: nonzero weights at v in [0, k-3]. */
function clampedBasis(v: number, k: number): {idx: number[]; w: number[]} {
  const p = 3;
  const knots: number[] = [];
  for (let i = 0; i <= p; i++) knots.push(0);
  for (let i = 1; i < k - p; i++) knots.push(i);
  for (let i = 0; i <= p; i++) knots.push(k - p);
  const vmax = k - p;
  const x = Math.min(Math.max(v, 0), vmax - 1e-9);
  let span = p;
  while (span < k - 1 && knots[span + 1] <= x) span++;
  // Cox–de Boor, local (The NURBS Book A2.2).
  const N = [1, 0, 0, 0];
  const left = [0, 0, 0, 0], right = [0, 0, 0, 0];
  for (let j = 1; j <= p; j++) {
    left[j] = x - knots[span + 1 - j];
    right[j] = knots[span + j] - x;
    let saved = 0;
    for (let r = 0; r < j; r++) {
      const temp = N[r] / (right[r + 1] + left[j - r]);
      N[r] = saved + right[r + 1] * temp;
      saved = left[j - r] * temp;
    }
    N[j] = saved;
  }
  return {idx: [span - 3, span - 2, span - 1, span], w: N};
}

// ---------- main ----------
interface Ring {z: number; pts: [number, number][] | null}

/** Everything needed to build one generated body (what the worker receives). */
export interface EnclosureJob {
  style: EnclosureStyle;
  comps: Part[];
  settings: Settings;
  params: EnclosureParams;
  quality: Quality;
  startAt: number;
}

export interface EnclosureParams {
  /** Organic: blend radius between neighbouring parts, mm. */
  blend?: number;
  /** Pebble: 0–100, how soft and domed the form is. */
  soft?: number;
  /** Wrap: hollows narrower than twice this (mm), across or from height to height, are spanned. */
  span?: number;
}

/**
 * Builds the enclosure and checks it: every surface sample at least clearance + wall from the
 * parts, and every part inside the closed surface. If a tight organic form fails the check (parts
 * overlapping at odd angles can make the loft fold), it is rebuilt more loosely, and as a last
 * resort as a pebble (fewer poles, so it can't fold). `fallback` says how far down that list it went.
 */
export function generateEnclosure(style: EnclosureStyle, comps: Part[], settings: Settings, params: EnclosureParams, quality: Quality, startAt = 0): Enclosure | null {
  const t0 = performance.now();
  if (!comps.length) return null;
  // Real shapes for imported meshes, within a time budget (the rest use their boxes this time round).
  gridBudget = quality === 'full' ? t0 + 6000 : t0 + 300;
  gridAllowed = new Set(comps.filter(c => c.shape.type === 'mesh' && c.shape.asset && Math.max(...localSize(c.shape)) >= GRID_MIN)
    .sort((a, b) => localSize(b.shape).reduce((t, v) => t * v, 1) - localSize(a.shape).reduce((t, v) => t * v, 1))
    .slice(0, GRID_PARTS).map(c => c.shape.asset!));
  const prims = comps.map(prepare);
  const m = settings.clearance + settings.wall;
  const probes = probePoints(prims);
  const tries: [EnclosureStyle, number, EnclosureParams][] = style === 'organic'
    ? [['organic', 0, params], ['organic', 1, params], ['organic', 2, params], ['pebble', 0, {soft: 40}], ['pebble', 0, {soft: 100}]]
    : style === 'wrap'
      ? [['wrap', 0, params], ['wrap', 1, params], ['organic', 2, {blend: 6}], ['pebble', 0, {soft: 40}], ['pebble', 0, {soft: 100}]]
      : [['pebble', 0, params], ['pebble', 0, {soft: Math.max(40, params.soft ?? 50)}], ['pebble', 0, {soft: 100}]];
  let first: Enclosure | null = null;
  const cache = new Map<string, Float32Array[]>();
  // While dragging, the caller may start at the level the last draft needed.
  for (let k = Math.min(startAt, tries.length - 1); k < tries.length; k++) {
    const e = build(tries[k][0], tries[k][1], prims, settings, tries[k][2], quality, cache);
    if (!e) continue;
    e.fallback = k;
    const tc = performance.now();
    e.ok = e.minGap >= m - (quality === 'full' ? 0.05 : 0.3) && e.fold <= FOLD_MAX && contains(e, probes);
    e.stages.check = performance.now() - tc;
    first ??= e;
    if (e.ok) { e.ms = performance.now() - t0; return e; }
  }
  if (first) first.ms = performance.now() - t0;
  return first;
}

/** A fold larger than this (mm across) makes a build fail its check, so a looser one is tried. */
const FOLD_MAX = 1.5;

/**
 * Where the surface folds over itself: each row of the output grid (a loop around the body) is
 * checked for crossing itself in plan, and the smaller of the two loops a crossing makes is
 * measured. A fold shows as a thin fin or sheet inside the body; the largest one's size, mm.
 */
function foldSize(side: Float32Array, rows: number, cols: number): number {
  let worst = 0;
  const X = new Float64Array(cols), Y = new Float64Array(cols);
  const lo = new Float64Array(cols * 2), hi = new Float64Array(cols * 2);
  for (let a = 0; a < rows; a++) {
    for (let b = 0; b < cols; b++) { X[b] = side[(a * cols + b) * 3]; Y[b] = side[(a * cols + b) * 3 + 1]; }
    // Segment boxes, to skip most pairs at once.
    for (let i = 0; i < cols; i++) {
      const k = (i + 1) % cols;
      lo[i * 2] = Math.min(X[i], X[k]); hi[i * 2] = Math.max(X[i], X[k]);
      lo[i * 2 + 1] = Math.min(Y[i], Y[k]); hi[i * 2 + 1] = Math.max(Y[i], Y[k]);
    }
    for (let i = 0; i < cols; i++) for (let j = i + 2; j < cols; j++) {
      if (i === 0 && j === cols - 1) continue;
      if (hi[i * 2] < lo[j * 2] || hi[j * 2] < lo[i * 2] || hi[i * 2 + 1] < lo[j * 2 + 1] || hi[j * 2 + 1] < lo[i * 2 + 1]) continue;
      const i1 = (i + 1) % cols, j1 = (j + 1) % cols;
      const o = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const d1 = o(X[j], Y[j], X[j1], Y[j1], X[i], Y[i]), d2 = o(X[j], Y[j], X[j1], Y[j1], X[i1], Y[i1]);
      const d3 = o(X[i], Y[i], X[i1], Y[i1], X[j], Y[j]), d4 = o(X[i], Y[i], X[i1], Y[i1], X[j1], Y[j1]);
      if (!(d1 * d2 < 0 && d3 * d4 < 0)) continue;
      // The smaller loop: points i+1..j, or the rest.
      const inner = j - i <= cols - (j - i);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      const n = inner ? j - i : cols - (j - i);
      for (let t = 0; t < n; t++) {
        const b = inner ? i + 1 + t : (j + 1 + t) % cols;
        x0 = Math.min(x0, X[b]); x1 = Math.max(x1, X[b]); y0 = Math.min(y0, Y[b]); y1 = Math.max(y1, Y[b]);
      }
      worst = Math.max(worst, x1 - x0, y1 - y0);
    }
  }
  return worst;
}

/**
 * Points known to be inside the parts: a grid through each part's box, kept where the SDF is
 * negative. Points just under the surface are favoured, since that is where a fold would show.
 */
function probePoints(prims: Prim[]): number[] {
  const out: number[] = [];
  for (const q of prims) {
    const near: number[] = [], deep: number[] = [];
    const n = 6;
    for (let a = 0; a <= n; a++) for (let b = 0; b <= n; b++) for (let c = 0; c <= n; c++) {
      const lx = q.s[0] * 0.99 * (2 * a / n - 1), ly = q.s[1] * 0.99 * (2 * b / n - 1), lz = q.s[2] * 0.99 * (2 * c / n - 1);
      const f = q.f(lx, ly, lz);
      if (f > -0.01) continue;
      (f > -1.5 ? near : deep).push(q.c[0] + lx * q.ax[0] + ly * q.ay[0] + lz * q.az[0], q.c[1] + lx * q.ax[1] + ly * q.ay[1] + lz * q.az[1], q.c[2] + lx * q.ax[2] + ly * q.ay[2] + lz * q.az[2]);
    }
    for (const [list, cap] of [[near, 60], [deep, 10]] as [number[], number][]) {
      const count = list.length / 3, step = Math.max(1, Math.ceil(count / cap));
      for (let i = 0; i < count; i += step) out.push(list[i * 3], list[i * 3 + 1], list[i * 3 + 2]);
    }
  }
  return out;
}

/**
 * Ray-parity test: are all probe points inside the closed mesh? Rays are cast along X, Y and Z
 * (triangles binned on the other two axes); a folded or self-crossing surface gives a different
 * parity along some axis, so it fails too.
 */
function contains(e: Enclosure, probes: number[]): boolean {
  for (let p = 0; p < probes.length; p += 3) for (let k = 0; k < 3; k++) {
    if (probes[p + k] < e.box.min[k] || probes[p + k] > e.box.max[k]) return false;
  }
  return [0, 1, 2].every(axis => containsAlong(e, probes, axis));
}

function containsAlong(e: Enclosure, probes: number[], axis: number): boolean {
  const P = e.positions, I = e.indices;
  const A = (axis + 1) % 3, C = (axis + 2) % 3; // the two binned axes
  const a0 = e.box.min[A], c0 = e.box.min[C];
  const B = 48, sa = (e.box.max[A] - a0) / B || 1, sc = (e.box.max[C] - c0) / B || 1;
  const bins: number[][] = Array.from({length: B * B}, () => []);
  const cell = (v: number, v0: number, s: number) => Math.min(B - 1, Math.max(0, Math.floor((v - v0) / s)));
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const i0 = cell(Math.min(P[a + A], P[b + A], P[c + A]), a0, sa), i1 = cell(Math.max(P[a + A], P[b + A], P[c + A]), a0, sa);
    const j0 = cell(Math.min(P[a + C], P[b + C], P[c + C]), c0, sc), j1 = cell(Math.max(P[a + C], P[b + C], P[c + C]), c0, sc);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) bins[i * B + j].push(t);
  }
  for (let p = 0; p < probes.length; p += 3) {
    // Nudge off exact edges and vertices.
    const px = probes[p + axis], py = probes[p + A] + 1.37e-4, pz = probes[p + C] + 0.71e-4;
    let n = 0;
    for (const t of bins[cell(py, a0, sa) * B + cell(pz, c0, sc)]) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      const ay = P[a + A] - py, az = P[a + C] - pz, by = P[b + A] - py, bz = P[b + C] - pz, cy = P[c + A] - py, cz = P[c + C] - pz;
      const w0 = by * cz - bz * cy, w1 = cy * az - cz * ay, w2 = ay * bz - az * by;
      if (!((w0 > 0 && w1 > 0 && w2 > 0) || (w0 < 0 && w1 < 0 && w2 < 0))) continue;
      const x = (w0 * P[a + axis] + w1 * P[b + axis] + w2 * P[c + axis]) / (w0 + w1 + w2);
      if (x > px) n++;
    }
    if (n % 2 === 0) return false;
  }
  return true;
}

/**
 * Close the region from height to height: at every point of the plan, hollows between slices less
 * than `r` apart in height are filled (a dilation then an erosion along Z, over the slices `from`
 * to `to`; the others are left as they are). Never removes any of the region.
 */
function closeHeights(fields: Float32Array[], zs: number[], r: number, from: number, to: number): Float32Array[] {
  if (to - from < 2) return fields;
  const L = fields[0].length;
  const pass = (src: Float32Array[], grow: boolean) => src.map((f, k) => {
    if (k < from || k > to) return f;
    const g = new Float32Array(f);
    for (let n = from; n <= to; n++) {
      if (n === k || Math.abs(zs[n] - zs[k]) > r + 1e-6) continue;
      const o = src[n];
      if (grow) { for (let s = 0; s < L; s++) if (o[s] < g[s]) g[s] = o[s]; }
      else for (let s = 0; s < L; s++) if (o[s] > g[s]) g[s] = o[s];
    }
    return g;
  });
  return pass(pass(fields, true), false);
}

/**
 * One build. Organic variants: 0 tight; 1 twice the blend, each slice merged with two neighbours
 * either side; 2 convex slices (still following the parts from height to height). Wrap variants:
 * 0 as asked; 1 spanning 1.6 times as far.
 * `cache` shares the slice fields between variants.
 */
function build(style: EnclosureStyle, variant: number, prims: Prim[], settings: Settings, params: EnclosureParams, quality: Quality, cache: Map<string, Float32Array[]>): Enclosure | null {
  const t0 = performance.now();
  const m = settings.clearance + settings.wall;
  const wrap = style === 'wrap';
  const hullLike = style === 'pebble' || (style === 'organic' && variant === 2);
  const wrapR = wrap ? Math.max(2, params.span ?? 24) * (variant === 1 ? 1.6 : 1) : 0;
  // Wrap: hollows shallower than this are filled too, however wide.
  const shallow = 0.4 * wrapR;
  const blend = style === 'organic' ? Math.max(0, params.blend ?? 10) * (variant === 1 ? 2 : 1) : wrap ? 2 : 0;
  const soft = Math.min(100, Math.max(0, params.soft ?? 50)) / 100;
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const q of prims) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], q.lo[i]); hi[i] = Math.max(hi[i], q.hi[i]); }
  const span = Math.max(hi[0] - lo[0], hi[1] - lo[1], 1) + 2 * m;
  const full = quality === 'full';
  const h = full ? Math.min(2.5, Math.max(0.5, span / 100)) : span / 48;
  const pad = m + blend + 3 * h;
  const G: Grid = {x0: lo[0] - pad, y0: lo[1] - pad, h, nx: 0, ny: 0};
  G.nx = Math.ceil((hi[0] - lo[0] + 2 * pad) / h) + 1;
  G.ny = Math.ceil((hi[1] - lo[1] + 2 * pad) / h) + 1;
  const blendF = makeBlend(prims, blend, m + h * 2);
  const dist = makeDist(prims, m + 4);
  // Every surface point must end up at least `target` from the parts (a hair over clearance + wall).
  const target = m + (full ? 0.05 : 0.12);
  const zb = lo[2] - target, zt = hi[2] + target, H = zt - zb;

  /** Slice field g = F - m at height z; for slabs, the minimum over a few heights. */
  const slice = (zs: number[]): Float32Array => {
    const g = new Float32Array(G.nx * G.ny);
    for (let j = 0, s = 0; j < G.ny; j++) {
      const y = G.y0 + j * h;
      for (let i = 0; i < G.nx; i++, s++) {
        const x = G.x0 + i * h;
        let v = Infinity;
        for (const z of zs) v = Math.min(v, blendF(x, y, z));
        g[s] = v - m;
      }
    }
    return g;
  };
  const ringOf = (g: Float32Array, n: number, convex: boolean): [number, number][] | null => {
    let inside = 0;
    for (let s = 0; s < g.length; s++) if (g[s] <= 0) inside++;
    if (inside < 3) return null;
    unify(g, G, Math.max(blend, 2 * h));
    // Fill slots between parts (narrower than twice the blend) so the loft can't fold into them.
    if (!convex) closeSlice(g, G, Math.max(blend, 3 * h));
    const loops = contours(g, G);
    if (!loops.length) return null;
    let best = loops[0], bestA = Math.abs(area2(best));
    for (const l of loops) { const a = Math.abs(area2(l)); if (a > bestA) { best = l; bestA = a; } }
    if (bestA < 4 * h * h) return null;
    let loop = convex ? convexHull(loops.flat()) : best;
    if (area2(loop) < 0) loop = [...loop].reverse();
    return resample(loop, n);
  };

  // ---- section heights ----
  // A wrap has fewer poles around: longer, straighter runs and fewer changes of curvature.
  const N = style === 'pebble' ? Math.max(10, Math.round((full ? 26 : 18) - soft * 10)) : wrap ? (full ? 56 : 32) : (full ? 72 : 36);
  const rings: Ring[] = [];
  let silhouette: [number, number][] | null = null;
  if (style === 'organic' || wrap) {
    // Near each end, follow the rounded profile of the offset (a quarter circle of radius m).
    const ends = [0.04, 0.24, 0.58, 1].map(f => f * m);
    const step = wrap ? (full ? 6 : 12) : full ? 5 : 11;
    const zs: number[] = [];
    if (H <= 2 * m + 1) {
      for (let i = 0; i <= 6; i++) zs.push(zb + (H * i) / 6);
    } else {
      zs.push(...ends.map(e => zb + e));
      const a = zb + m, b = zt - m, n = Math.max(1, Math.ceil((b - a) / step));
      for (let i = 1; i < n; i++) zs.push(a + ((b - a) * i) / n);
      zs.push(...[...ends].reverse().map(e => zt - e));
    }
    const key = `${style}:${blend}`;
    const raw = cache.get(key) ?? zs.map(z => slice([z]));
    cache.set(key, raw);
    let fields = raw;
    if (wrap) {
      // Span the hollows: close each slice with the span as radius, then from height to height
      // (between the end rings, which keep the rounded profile of the caps).
      fields = raw.map(f => {
        const g = new Float32Array(f);
        // Separate islands first get a slim bridge; the closing then spans around it.
        unify(g, G, Math.max(4, 2 * h));
        fillShallow(g, G, shallow);
        closeSlice(g, G, Math.max(wrapR, 3 * h));
        return g;
      });
      if (zs.length > 8) {
        // From the bottom of the lowest part to the top of the highest. A part ending within the
        // span of the base or the top is carried to it, so the ends run flat across.
        const L = zs.length;
        fields = closeHeights(fields, zs, wrapR, 3, L - 4);
        fillShallowHeights(fields, G, shallow, 3, L - 4);
        for (let k = 3; k <= L - 4; k++) fillShallow(fields[k], G, shallow);
        // The end slices: the closed end, inset by the rounded profile of the offset (a quarter
        // circle of radius m), so the edge stays round.
        for (let k = 0; k < 3; k++) {
          const inset = m * (1 - Math.sqrt(1 - (1 - ends[k] / m) ** 2));
          for (const [to, from] of [[k, 3], [L - 1 - k, L - 4]]) {
            const f = new Float32Array(fields[from]);
            for (let s = 0; s < f.length; s++) f[s] += inset;
            fields[to] = f;
          }
        }
      }
    }
    const sil = new Float32Array(fields[0].length).fill(Infinity);
    for (const f of fields) for (let s = 0; s < f.length; s++) if (f[s] < sil[s]) sil[s] = f[s];
    if (wrap) { fillShallow(sil, G, shallow); closeSlice(sil, G, Math.max(wrapR, 3 * h)); }
    silhouette = ringOf(sil, N, false);
    // Each ring also covers its neighbours' slices. The smooth loft at any height is a blend of
    // about three neighbouring rings, so a feature present at only one height would otherwise be
    // pulled in by the others.
    const reach = style === 'organic' && variant !== 0 ? 2 : 1;
    zs.forEach((z, k) => {
      const g = new Float32Array(fields[k]);
      for (let n = k - reach; n <= k + reach; n++) {
        const f = fields[n];
        if (!f || n === k || n === 0 || n === zs.length - 1) continue; // keep the end rings true to the caps
        for (let s = 0; s < g.length; s++) if (f[s] < g[s]) g[s] = f[s];
      }
      rings.push({z, pts: ringOf(g, N, style === 'organic' && variant === 2)});
    });
    // The end rings sit exactly at the cap planes (sliced just inside them).
    rings[0].z = zb;
    rings[rings.length - 1].z = zt;
  } else {
    // Pebble: fewer, slab-covering convex sections; the softness smooths them further below.
    const n = full ? 10 : 6;
    for (let i = 0; i < n; i++) {
      const z = zb + (H * (i + 0.5)) / n;
      const half = H / n / 2;
      rings.push({z, pts: ringOf(slice([z - half, z, z + half]), N, true)});
    }
  }
  const valid = rings.filter(r => r.pts) as {z: number; pts: [number, number][]}[];
  if (style === 'pebble' && valid.length) {
    let hull = convexHull(valid.flatMap(r => r.pts));
    if (area2(hull) < 0) hull = hull.reverse();
    silhouette = resample(hull, N);
  }
  if (!valid.length) return null;

  const tSlices = performance.now();
  // Parametrise every ring against the plan-view silhouette (the union of all slices), which has
  // every lobe of every ring. Matching to it keeps corresponding points consistent from height to
  // height, so the loft neither twists nor pinches off a lobe that only some heights have.
  if (silhouette) for (const r of valid) r.pts = matchRing(silhouette, r.pts);

  // ---- pole net ----
  const rowsZ: number[] = [];
  const rowsP: [number, number][][] = [];
  const centroid = (r: [number, number][]) => r.reduce((s, p) => [s[0] + p[0] / r.length, s[1] + p[1] / r.length], [0, 0]) as [number, number];
  const scaled = (r: [number, number][], f: number) => { const c = centroid(r); return r.map(p => [c[0] + (p[0] - c[0]) * f, c[1] + (p[1] - c[1]) * f] as [number, number]); };
  const point = (r: [number, number][]) => { const c = centroid(r); return r.map(() => [c[0], c[1]] as [number, number]); };
  let caps: [boolean, boolean] = [true, true];
  if (style !== 'pebble') {
    for (const r of valid) { rowsZ.push(r.z); rowsP.push(r.pts); }
    // A cap needs a real ring on the clearance plane. An end that comes to (nearly) nothing there,
    // like the bottom of a sphere, closes as a smooth apex on that plane instead.
    const capOk = (r: Ring) => !!r.pts && Math.abs(area2(r.pts)) > 25 * h * h;
    if (!capOk(rings[0])) {
      if (rings[0].pts && rowsP.length > 1) { rowsP.shift(); rowsZ.shift(); }
      rowsP.unshift(point(rowsP[0]), scaled(rowsP[0], 0.6));
      rowsZ.unshift(zb, zb);
      caps[0] = false;
    }
    if (!capOk(rings[rings.length - 1])) {
      if (rings[rings.length - 1].pts && rowsP.length > 1) { rowsP.pop(); rowsZ.pop(); }
      const nb = rowsP[rowsP.length - 1];
      rowsP.push(scaled(nb, 0.6), point(nb));
      rowsZ.push(zt, zt);
      caps[1] = false;
    }
  } else {
    // Convex rings with few poles (softer with more softness), then domed ends with a horizontal
    // tangent at the apex.
    const minWidth = Math.min(hi[0] - lo[0], hi[1] - lo[1]) + 2 * m;
    const dome = (0.08 + 0.3 * soft) * Math.min(minWidth, H);
    const first = valid[0].pts, last = valid[valid.length - 1].pts;
    rowsZ.push(zb - dome, zb - dome);
    rowsP.push(point(first), scaled(first, 0.75));
    for (const r of valid) { rowsZ.push(r.z); rowsP.push(r.pts); }
    rowsZ.push(zt + dome, zt + dome);
    rowsP.push(scaled(last, 0.75), point(last));
    caps = [false, false];
  }
  while (rowsP.length < 4) { rowsP.splice(1, 0, rowsP[0]); rowsZ.splice(1, 0, rowsZ[0]); } // clamped cubic needs 4 rows
  const K = rowsP.length;
  const P = new Float64Array(K * N * 3);
  for (let j = 0; j < K; j++) for (let i = 0; i < N; i++) {
    const o = (j * N + i) * 3;
    P[o] = rowsP[j][i][0]; P[o + 1] = rowsP[j][i][1]; P[o + 2] = rowsZ[j];
  }

  // ---- push the surface out to clearance + wall ----
  const vmax = K - 3;
  const evalAt = (A: {idx: number[]; w: number[]}, B: {idx: number[]; w: number[]}, out: number[]) => {
    out[0] = out[1] = out[2] = 0;
    for (let jj = 0; jj < 4; jj++) for (let ii = 0; ii < 4; ii++) {
      const w = A.w[jj] * B.w[ii];
      if (!w) continue;
      const o = (A.idx[jj] * N + B.idx[ii]) * 3;
      out[0] += w * P[o]; out[1] += w * P[o + 1]; out[2] += w * P[o + 2];
    }
  };
  const isApexRow = (j: number) => !caps[0] && j <= 1 || !caps[1] && j >= K - 2;
  const tol = full ? 0.02 : 0.1;
  const pt3 = [0, 0, 0];
  const num = new Float64Array(K * N * 3), den = new Float64Array(K * N);
  const nrm = [0, 0, 0];
  let passes = 0, residual = 0;
  /** Up to `iterations` outward passes, checking the surface on an su × (sv + 1) sample grid. */
  const correct = (su: number, sv: number, iterations: number, flat = false) => {
  const bu = Array.from({length: su}, (_, b) => periodicBasis((b / su) * N, N));
  const bv = Array.from({length: sv + 1}, (_, a) => clampedBasis((a / sv) * vmax, K));
  const S = new Float64Array((sv + 1) * su * 3);
  const extra = new Float64Array((sv + 1) * su);
  const sampleNormal = (a: number, b: number, out: number[]) => {
    const o1 = (a * su + (b + 1) % su) * 3, o0 = (a * su + (b + su - 1) % su) * 3;
    const p1 = (Math.min(sv, a + 1) * su + b) * 3, p0 = (Math.max(0, a - 1) * su + b) * 3;
    const ux = S[o1] - S[o0], uy = S[o1 + 1] - S[o0 + 1], uz = S[o1 + 2] - S[o0 + 2];
    const vx = S[p1] - S[p0], vy = S[p1 + 1] - S[p0 + 1], vz = S[p1 + 2] - S[p0 + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) { nx = 0; ny = 0; nz = a < sv / 2 ? -1 : 1; } else { nx /= l; ny /= l; nz /= l; }
    out[0] = nx; out[1] = ny; out[2] = nz;
  };
  let bestWorst = Infinity, stalled = 0;
  for (let it = 0; it < iterations; it++) {
    passes++;
    num.fill(0); den.fill(0);
    for (let a = 0; a <= sv; a++) for (let b = 0; b < su; b++) {
      evalAt(bv[a], bu[b], pt3);
      const o = (a * su + b) * 3;
      S[o] = pt3[0]; S[o + 1] = pt3[1]; S[o + 2] = pt3[2];
    }
    let worst = 0;
    // At the output resolution the mesh is flat between samples, so a chord can cut inside the
    // curved surface. Check points on each quad (centre, diagonal and edge midpoints) and give
    // any shortfall to the quad's corners.
    if (flat) {
      extra.fill(0);
      const q = [0, 0, 0];
      const at = (w: [number, number][]) => {
        q[0] = q[1] = q[2] = 0;
        for (const [k, f] of w) { q[0] += S[k * 3] * f; q[1] += S[k * 3 + 1] * f; q[2] += S[k * 3 + 2] * f; }
        return target - dist(q[0], q[1], q[2]);
      };
      for (let a = 0; a < sv; a++) for (let b = 0; b < su; b++) {
        const i0 = a * su + b, i1 = a * su + (b + 1) % su, i2 = (a + 1) * su + (b + 1) % su, i3 = (a + 1) * su + b;
        const short = Math.max(at([[i0, 0.25], [i1, 0.25], [i2, 0.25], [i3, 0.25]]), at([[i0, 0.5], [i2, 0.5]]),
          at([[i0, 0.5], [i1, 0.5]]), at([[i0, 0.5], [i3, 0.5]]),
          at([[i0, 1 / 3], [i1, 1 / 3], [i2, 1 / 3]]), at([[i0, 1 / 3], [i2, 1 / 3], [i3, 1 / 3]]));
        if (short > 0) for (const i of [i0, i1, i2, i3]) extra[i] = Math.max(extra[i], short);
      }
    }
    for (let a = 0; a <= sv; a++) for (let b = 0; b < su; b++) {
      const o = (a * su + b) * 3;
      const x = S[o], y = S[o + 1], z = S[o + 2];
      const d = dist(x, y, z);
      const ex = flat ? extra[a * su + b] : 0;
      if (d >= target && ex <= 0) continue;
      worst = Math.max(worst, target - d, ex);
      sampleNormal(a, b, nrm);
      const e = 0.3;
      const gx = dist(x + e, y, z) - dist(x - e, y, z), gy = dist(x, y + e, z) - dist(x, y - e, z), gz = dist(x, y, z + e) - dist(x, y, z - e);
      const gl = Math.hypot(gx, gy, gz) || 1;
      const gn = (gx * nrm[0] + gy * nrm[1] + gz * nrm[2]) / gl;
      let dirX: number, dirY: number, dirZ: number, need: number;
      if (!hullLike && d > 0) {
        // Organic surfaces have concave valleys where normals converge and can fold, so push
        // straight away from the nearest part instead.
        dirX = gx / gl; dirY = gy / gl; dirZ = gz / gl;
        need = target - d;
      } else {
        // Convex pebble, or a point inside a part: push along the outward normal, which only
        // ever enlarges the body. Oblique faces need a longer push; a part poking out through
        // the surface needs the surface taken past it.
        dirX = nrm[0]; dirY = nrm[1]; dirZ = nrm[2];
        need = d < 0 ? target - d : gn < -0.2 ? d + target : (target - d) / Math.max(gn, 0.5);
      }
      need = Math.max(need, ex);
      const push = need * (hullLike ? 1.1 : 0.8);
      const dx = dirX * push, dy = dirY * push, dz = dirZ * push;
      let ww = 0;
      for (let jj = 0; jj < 4; jj++) for (let ii = 0; ii < 4; ii++) ww += (bv[a].w[jj] * bu[b].w[ii]) ** 2;
      for (let jj = 0; jj < 4; jj++) for (let ii = 0; ii < 4; ii++) {
        const w = bv[a].w[jj] * bu[b].w[ii];
        if (!w) continue;
        const k = bv[a].idx[jj] * N + bu[b].idx[ii];
        const f = w / ww;
        num[k * 3] += w * dx * f; num[k * 3 + 1] += w * dy * f; num[k * 3 + 2] += w * dz * f;
        den[k] += w;
      }
    }
    residual = worst;
    if (worst <= tol) break;
    // Stop when the passes no longer gain (the surface can't follow any closer at this resolution).
    if (worst < bestWorst * 0.97) { bestWorst = worst; stalled = 0; } else if (++stalled >= (flat ? 4 : 10)) break;
    // Apex ends move up or down as one (apex + tangent row), so the end stays a smooth point.
    const liftOf = (rows: number[]) => {
      // The largest vertical push wanted anywhere on the end, so the worst spot is fixed.
      let best = 0;
      for (const j of rows) for (let i = 0; i < N; i++) {
        const k = j * N + i;
        if (den[k]) { const v = num[k * 3 + 2] / den[k]; if (Math.abs(v) > Math.abs(best)) best = v; }
      }
      return best;
    };
    const lifts = [caps[0] ? 0 : liftOf([0, 1]), caps[1] ? 0 : liftOf([K - 2, K - 1])];
    for (let j = 0; j < K; j++) {
      if (isApexRow(j)) {
        const end = j <= 1 && !caps[0] ? 0 : 1;
        const tangent = j === 1 || j === K - 2;
        for (let i = 0; i < N; i++) {
          const k = j * N + i;
          // Tangent rows may widen; the apex point itself only moves vertically.
          if (tangent && den[k]) { P[k * 3] += num[k * 3] / den[k]; P[k * 3 + 1] += num[k * 3 + 1] / den[k]; }
          P[k * 3 + 2] += lifts[end];
        }
        continue;
      }
      const capRow = (j === 0 && caps[0]) || (j === K - 1 && caps[1]);
      for (let i = 0; i < N; i++) {
        const k = j * N + i;
        if (!den[k]) continue;
        P[k * 3] += num[k * 3] / den[k];
        P[k * 3 + 1] += num[k * 3 + 1] / den[k];
        if (!capRow) P[k * 3 + 2] += num[k * 3 + 2] / den[k]; // cap rows stay in their plane
      }
    }
  }
  };
  correct(N * (full ? 3 : 2), Math.max(8, K * (full ? 3 : 2)), full ? 40 : 14);

  // ---- output mesh ----
  const ou = N * 2, ov = Math.max(10, K * 3);
  // Final passes at the output resolution catch dips between the coarser check points. Tight
  // spots between parts can take 20 or so to settle; they stop early once they stop gaining.
  correct(ou, ov, full ? 30 : 3, true);
  const tCorrect = performance.now();
  const BU = Array.from({length: ou}, (_, b) => periodicBasis((b / ou) * N, N));
  const BV = Array.from({length: ov + 1}, (_, a) => clampedBasis((a / ov) * vmax, K));
  const side = new Float32Array((ov + 1) * ou * 3);
  let minGap = Infinity;
  for (let a = 0; a <= ov; a++) for (let b = 0; b < ou; b++) {
    evalAt(BV[a], BU[b], pt3);
    const o = (a * ou + b) * 3;
    side[o] = pt3[0]; side[o + 1] = pt3[1]; side[o + 2] = pt3[2];
    minGap = Math.min(minGap, dist(pt3[0], pt3[1], pt3[2]));
  }
  // Normals from the grid (central differences); at an apex the normal points straight out.
  const sideN = new Float32Array(side.length);
  for (let a = 0; a <= ov; a++) for (let b = 0; b < ou; b++) {
    const o = (a * ou + b) * 3;
    const ob1 = (a * ou + (b + 1) % ou) * 3, ob0 = (a * ou + (b + ou - 1) % ou) * 3;
    const oa1 = (Math.min(ov, a + 1) * ou + b) * 3, oa0 = (Math.max(0, a - 1) * ou + b) * 3;
    const tu = [side[ob1] - side[ob0], side[ob1 + 1] - side[ob0 + 1], side[ob1 + 2] - side[ob0 + 2]];
    const tv = [side[oa1] - side[oa0], side[oa1 + 1] - side[oa0 + 1], side[oa1 + 2] - side[oa0 + 2]];
    let nx = tu[1] * tv[2] - tu[2] * tv[1], ny = tu[2] * tv[0] - tu[0] * tv[2], nz = tu[0] * tv[1] - tu[1] * tv[0];
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) { nx = 0; ny = 0; nz = a < ov / 2 ? -1 : 1; } else { nx /= l; ny /= l; nz /= l; }
    sideN[o] = nx; sideN[o + 1] = ny; sideN[o + 2] = nz;
  }
  const idx: number[] = [];
  for (let a = 0; a < ov; a++) for (let b = 0; b < ou; b++) {
    const i0 = a * ou + b, i1 = a * ou + (b + 1) % ou, i2 = (a + 1) * ou + (b + 1) % ou, i3 = (a + 1) * ou + b;
    idx.push(i0, i1, i2, i0, i2, i3);
  }
  const pos: number[] = Array.from(side), nor: number[] = Array.from(sideN);
  const addCap = (row: number, down: boolean) => {
    const base = pos.length / 3;
    const ring: {x: number; y: number}[] = [];
    for (let b = 0; b < ou; b++) {
      const o = (row * ou + b) * 3;
      ring.push({x: side[o], y: side[o + 1]});
      pos.push(side[o], side[o + 1], side[o + 2]);
      nor.push(0, 0, down ? -1 : 1);
    }
    const flat = ring.flatMap(p => [p.x, p.y]);
    const tri = Earcut.triangulate(flat, [], 2);
    for (let t = 0; t + 2 < tri.length; t += 3) {
      const a = tri[t], b = tri[t + 1], c = tri[t + 2];
      // Wind each triangle so the cap faces out (down at the bottom, up at the top).
      const ccw = (ring[b].x - ring[a].x) * (ring[c].y - ring[a].y) - (ring[b].y - ring[a].y) * (ring[c].x - ring[a].x) > 0;
      if (ccw !== down) idx.push(base + a, base + b, base + c); else idx.push(base + a, base + c, base + b);
    }
  };
  if (caps[0]) addCap(0, true);
  if (caps[1]) addCap(ov, false);

  // Volume (divergence theorem) and bounds.
  let vol = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    vol += (pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1]) - pos[a + 1] * (pos[b] * pos[c + 2] - pos[b + 2] * pos[c]) + pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c])) / 6;
  }
  const bmin: Vec3 = [Infinity, Infinity, Infinity], bmax: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) {
    if (pos[i + k] < bmin[k]) bmin[k] = pos[i + k];
    if (pos[i + k] > bmax[k]) bmax[k] = pos[i + k];
  }
  return {
    positions: new Float32Array(pos), normals: new Float32Array(nor), indices: new Uint32Array(idx),
    box: {min: bmin, max: bmax}, volume: Math.abs(vol), minGap,
    net: {rows: K, cols: N, poles: P, caps}, ms: performance.now() - t0, passes, residual,
    stages: {slices: tSlices - t0, correct: tCorrect - tSlices, output: performance.now() - tCorrect},
    fallback: 0, ok: false, fold: foldSize(side, ov + 1, ou)
  };
}
