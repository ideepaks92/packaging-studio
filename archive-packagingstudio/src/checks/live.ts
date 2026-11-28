// Live fit checks on the display meshes, with a spatial index per mesh (three-mesh-bvh).
//   Component → body wall: gap from the inside of the wall ≥ the component's clearance.
//   Component ↔ component: no overlap, gap ≥ the pair's clearance.
//   Keep-out intrusion: no other component inside a keep-out.
//   Outside: every component a body encloses lies inside it.
// Primitive shapes are measured against their exact surfaces (distance functions); organic bodies
// and imported meshes on their triangles, so accuracy follows the tessellation (about 0.05 mm).
// Results are cached per pair, so while a part is dragged only the pairs it is in are measured again.
import * as THREE from 'three';
import {ExtendedTriangle, MeshBVH} from 'three-mesh-bvh';
import type {Part, Settings, Vec3} from '../app/types';
import {GENERATED, shapeGeometry, shapeKey} from '../shapes/library';
import {clearanceOf, enclosedBy, keepoutPart, pairClearance} from '../app/rules';
import {worldBox, boxGap} from '../app/layout';
import {sameUnit} from '../app/assemblies';
import type {PairRuleIndex} from '../app/pairRules';

export type IssueKind = 'wall' | 'outside' | 'overlap' | 'gap' | 'keepout';

export interface Issue {
  id: string;
  kind: IssueKind;
  /** Amber: short of the clearance by at most 0.5 mm. Red: more, or overlapping, or outside. */
  severity: 'warn' | 'fail';
  /** The component (keep-out owner for keep-out issues). */
  a: string;
  /** The other part: body, component or intruder. */
  b?: string;
  /** Measured gap, mm (0 when touching or overlapping). */
  gap: number;
  /** Required gap, mm. */
  need: number;
  /** Closest points, world mm. */
  pa: Vec3;
  pb: Vec3;
  /** 'exact' for primitive bodies (analytic surface), else measured on the meshes. */
  method: 'mesh' | 'exact';
  text: string;
  /** The clearance rule between these parts that set `need`, if one did. */
  rule?: string;
}

export interface CheckResult {
  issues: Issue[];
  /** Status per part id: worst severity of its issues. */
  status: Map<string, 'warn' | 'fail'>;
  /** Smallest gap from a component to the inside of a body wall, mm (null with no body). */
  minWall: number | null;
  /** Number of checks made and how many passed. */
  count: number;
  passed: number;
  ms: number;
  /** Component pairs measured on their real shapes and found clear: pair key → pairSig when measured. */
  cleared?: Map<string, string>;
}

/** Key of a component pair, the same either way round. */
export const pairKey = (a: string, b: string) => a < b ? a + '|' + b : b + '|' + a;
const partSig = (p: Part) => p.position.join() + ';' + p.rotation.join() + ';' + JSON.stringify(p.shape.params);
/** What a pair's measurement depends on: where both parts are, their sizes and the gap needed. */
export const pairSig = (a: Part, b: Part, need: number) => {
  const [x, y] = a.id < b.id ? [a, b] : [b, a];
  return partSig(x) + '/' + partSig(y) + '/' + need;
};

export const AMBER = 0.5;

// ---------- meshes with a spatial index ----------
interface Indexed {geometry: THREE.BufferGeometry; bvh: MeshBVH; first: THREE.Vector3; tris: number}
/** Indexed meshes, least recently used first; kept under a triangle budget (not a part count, so
 * large assemblies don't rebuild every index on every run). */
const meshCache = new Map<string, Indexed>();
const MESH_BUDGET = 6_000_000;
let meshTris = 0;

function indexed(key: string, make: () => THREE.BufferGeometry): Indexed {
  let m = meshCache.get(key);
  if (m) {
    meshCache.delete(key);
    meshCache.set(key, m);
    return m;
  }
  const g = make();
  if (!g.index) {
    const n = g.getAttribute('position').count;
    const idx = new Uint32Array(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    g.setIndex(new THREE.BufferAttribute(idx, 1));
  }
  g.computeBoundingBox();
  // (Not set as geometry.boundsTree: three-mesh-bvh's tree-against-tree closest-point search
  // can miss pairs under a distance limit. Instead the mesh with fewer triangles is always the
  // one walked triangle by triangle; bodies are measured by vertices or exactly.)
  const bvh = new MeshBVH(g);
  const p = g.getAttribute('position');
  m = {geometry: g, bvh, first: new THREE.Vector3(p.getX(0), p.getY(0), p.getZ(0)), tris: g.index!.count / 3};
  meshCache.set(key, m);
  meshTris += m.tris;
  for (const [k, v] of meshCache) {
    if (meshTris <= MESH_BUDGET || meshCache.size <= 1) break;
    meshCache.delete(k);
    meshTris -= v.tris;
    v.geometry.dispose();
  }
  return m;
}

export interface SurfaceMesh {key: string; positions: Float32Array; indices: Uint32Array}

interface Solid {id: string; key: string; mesh: Indexed; matrix: THREE.Matrix4; inv: THREE.Matrix4}

const D2R = THREE.MathUtils.degToRad;
function solidOf(p: Part, surfaces: Record<string, SurfaceMesh | undefined>): Solid | null {
  if (GENERATED.has(p.shape.type)) {
    const s = surfaces[p.id];
    if (!s || !s.indices.length) return null;
    const mesh = indexed('surf:' + s.key, () => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(s.positions, 3));
      g.setIndex(new THREE.BufferAttribute(s.indices, 1));
      return g;
    });
    const I = new THREE.Matrix4();
    return {id: p.id, key: 'surf:' + s.key, mesh, matrix: I, inv: I};
  }
  const key = shapeKey(p.shape);
  if (key.endsWith(':pending')) return null;
  const mesh = indexed(key, () => shapeGeometry(p.shape));
  const matrix = new THREE.Matrix4().compose(new THREE.Vector3(...p.position),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(D2R(p.rotation[0]), D2R(p.rotation[1]), D2R(p.rotation[2]), 'XYZ')), new THREE.Vector3(1, 1, 1));
  return {id: p.id, key, mesh, matrix, inv: matrix.clone().invert()};
}

const sig = (s: Solid) => s.key + '@' + s.matrix.elements.map(v => v.toFixed(4)).join(',');

/** Closest points between two solids' surfaces (world), or null if further apart than `max`. */
const triCount = (s: Solid) => (s.mesh.geometry.index?.count ?? s.mesh.geometry.getAttribute('position').count) / 3;
const triB = new ExtendedTriangle();
// The library's types leave out the optional closest-point targets its distanceToTriangle takes.
type TriDist = (other: ExtendedTriangle, onThis: THREE.Vector3, onOther: THREE.Vector3) => number;
const tbox = new THREE.Box3(), rootBox = new THREE.Box3();
const qa = new THREE.Vector3(), qb = new THREE.Vector3();
/** Distance between two boxes (0 when they overlap). */
function boxDist(p: THREE.Box3, q: THREE.Box3): number {
  const dx = Math.max(0, q.min.x - p.max.x, p.min.x - q.max.x), dy = Math.max(0, q.min.y - p.max.y, p.min.y - q.max.y), dz = Math.max(0, q.min.z - p.max.z, p.min.z - q.max.z);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}
/**
 * Triangle against triangle, pruned both ways: each triangle of the smaller mesh that comes within
 * the best distance so far of the larger one's box is measured against the larger one's index,
 * which only opens nodes nearer than the best so far. (three-mesh-bvh's own closestPointToGeometry
 * measures every leaf in range against every triangle of the other mesh, which takes seconds on
 * two imported parts of 20 000 triangles each.)
 */
function closest(a: Solid, b: Solid, max = Infinity): {d: number; pa: Vec3; pb: Vec3} | null {
  if (triCount(b) > triCount(a)) {
    const r = closest(b, a, max);
    return r && {d: r.d, pa: r.pb, pb: r.pa};
  }
  const toA = a.inv.clone().multiply(b.matrix);
  const g = b.mesh.geometry, P = g.getAttribute('position'), I = g.index!;
  rootBox.copy(a.mesh.geometry.boundingBox!);
  let best = max;
  let found = false;
  const pa = new THREE.Vector3(), pb = new THREE.Vector3();
  const cast = {
    boundsTraverseOrder: (box: THREE.Box3) => boxDist(box, tbox),
    intersectsBounds: (_box: THREE.Box3, _leaf: boolean, score: number | undefined) => score! < best,
    intersectsTriangle: (tri: ExtendedTriangle) => {
      const d = (tri.distanceToTriangle as unknown as TriDist).call(tri, triB, qa, qb);
      if (d < best) { best = d; found = true; pa.copy(qa); pb.copy(qb); }
      return d === 0;
    }
  };
  for (let t = 0; t < I.count; t += 3) {
    triB.a.fromBufferAttribute(P, I.getX(t)).applyMatrix4(toA);
    triB.b.fromBufferAttribute(P, I.getX(t + 1)).applyMatrix4(toA);
    triB.c.fromBufferAttribute(P, I.getX(t + 2)).applyMatrix4(toA);
    tbox.makeEmpty().expandByPoint(triB.a).expandByPoint(triB.b).expandByPoint(triB.c);
    if (boxDist(tbox, rootBox) >= best) continue;
    triB.needsUpdate = true;
    a.mesh.bvh.shapecast(cast);
    if (best === 0) break;
  }
  if (!found) return null;
  pa.applyMatrix4(a.matrix);
  pb.applyMatrix4(a.matrix);
  return {d: best, pa: pa.toArray() as Vec3, pb: pb.toArray() as Vec3};
}

/**
 * Do two meshes cross? Walks both indexes together (the other mesh's index is lent to it for the
 * call); without it, three-mesh-bvh tests each leaf in range against every triangle of the other mesh.
 */
function crosses(host: Solid, other: Solid): boolean {
  const g = other.mesh.geometry as THREE.BufferGeometry & {boundsTree?: MeshBVH};
  g.boundsTree = other.mesh.bvh;
  try {
    return host.mesh.bvh.intersectsGeometry(g, host.inv.clone().multiply(other.matrix));
  } finally {
    delete g.boundsTree;
  }
}

/**
 * Gap from a component to a surface around it, from the vertices of each mesh to the other's
 * surface (both directions, so a face meeting a vertex is measured exactly; only edge-to-edge
 * contacts are approximated, by the tessellation). Much faster than triangle pairs against a
 * finely tessellated organic body.
 */
function closestByVertices(a: Solid, b: Solid): {d: number; pa: Vec3; pb: Vec3} {
  const v = new THREE.Vector3(), hit = {point: new THREE.Vector3(), distance: 0, faceIndex: 0};
  let best = Infinity;
  const pa = new THREE.Vector3(), pb = new THREE.Vector3();
  const aToB = b.inv.clone().multiply(a.matrix), bToA = a.inv.clone().multiply(b.matrix);
  const A = a.mesh.geometry.getAttribute('position'), B = b.mesh.geometry.getAttribute('position');
  for (let i = 0; i < A.count; i++) {
    v.fromBufferAttribute(A, i).applyMatrix4(aToB);
    if (!b.mesh.bvh.closestPointToPoint(v, hit, 0, best)) continue;
    if (hit.distance < best) { best = hit.distance; pb.copy(hit.point).applyMatrix4(b.matrix); pa.copy(v).applyMatrix4(b.matrix); }
  }
  // Vertices of the surface near the component, against the component.
  const box = a.mesh.geometry.boundingBox!.clone().expandByScalar(Math.min(best, 1e6)).applyMatrix4(aToB);
  for (let i = 0; i < B.count; i++) {
    v.fromBufferAttribute(B, i);
    if (!box.containsPoint(v)) continue;
    v.applyMatrix4(bToA);
    if (!a.mesh.bvh.closestPointToPoint(v, hit, 0, best)) continue;
    if (hit.distance < best) { best = hit.distance; pa.copy(hit.point).applyMatrix4(a.matrix); pb.copy(v).applyMatrix4(a.matrix); }
  }
  return {d: best, pa: pa.toArray() as Vec3, pb: pb.toArray() as Vec3};
}

const RAY_DIR =new THREE.Vector3(0.1234, 0.3456, 0.93).normalize();
/** True when the world point is inside the closed mesh (ray parity, hits along one slanted ray). */
function insideOf(s: Solid, world: THREE.Vector3): boolean {
  const local = world.clone().applyMatrix4(s.inv);
  const hits = s.mesh.bvh.raycast(new THREE.Ray(local, RAY_DIR), THREE.DoubleSide);
  const ds = hits.map(h => h.distance).sort((x, y) => x - y);
  let n = 0;
  for (let i = 0; i < ds.length; i++) if (i === 0 || ds[i] - ds[i - 1] > 1e-6) n++;
  return n % 2 === 1;
}
const pointOf = (s: Solid) => s.mesh.first.clone().applyMatrix4(s.matrix);

// ---------- cache of pair results ----------
interface PairResult {d: number; pa: Vec3; pb: Vec3; aInB: boolean; bInA: boolean}
const pairCache = new Map<string, PairResult | null>();
const PAIR_LIMIT = 60_000;
function cached(key: string): PairResult | null | undefined {
  if (!pairCache.has(key)) return undefined;
  const v = pairCache.get(key)!;
  pairCache.delete(key);
  pairCache.set(key, v);
  return v;
}
function remember(key: string, v: PairResult | null) {
  pairCache.set(key, v);
  if (pairCache.size > PAIR_LIMIT) for (const k of pairCache.keys()) { pairCache.delete(k); if (pairCache.size <= PAIR_LIMIT * 0.8) break; }
}
/** Measurements made since the last call (the driver yields after each one). */
let measured = 0;

/** Component against the wall of a body around it: vertex distances, and zero where they cross. */
function wallGap(c: Solid, body: Solid): {d: number; pa: Vec3; pb: Vec3} {
  const r = closestByVertices(c, body);
  return crosses(body, c) ? {...r, d: 0} : r;
}

function measure(a: Solid, b: Solid, max: number, needInside: boolean, wall = false): PairResult | null {
  const key = sig(a) + '|' + sig(b) + '|' + max + '|' + needInside + '|' + wall;
  const hit = cached(key);
  if (hit !== undefined) return hit;
  measured++;
  const c = wall ? wallGap(a, b) : closest(a, b, max);
  let res: PairResult | null = null;
  if (c) {
    const touching = c.d < 1e-4;
    res = {...c, aInB: !touching && insideOf(b, pointOf(a)), bInA: !touching && needInside && insideOf(a, pointOf(b))};
  } else if (needInside) {
    // Further apart than `max`: still find out whether one is inside the other (a part in a body).
    res = {d: Infinity, pa: [0, 0, 0], pb: [0, 0, 0], aInB: insideOf(b, pointOf(a)), bInA: insideOf(a, pointOf(b))};
  }
  remember(key, res);
  return res;
}

// ---------- primitive bodies: exact distance to the wall ----------
type Sdf = (x: number, y: number, z: number) => number;
/** Signed distance to a primitive body's outer surface in its own frame (negative inside), or null. */
function sdfOf(body: Part): Sdf | null {
  const P = body.shape.params;
  switch (body.shape.type) {
    case 'sphere': { const R = P.d / 2; return (x, y, z) => Math.hypot(x, y, z) - R; }
    case 'cylinder': {
      const R = P.d / 2, h = P.h / 2;
      return (x, y, z) => { const a = Math.hypot(x, y) - R, b = Math.abs(z) - h; return Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0); };
    }
    case 'cone': {
      // Capped cone (frustum) along Z: radius r1 at the bottom, r2 at the top (after Quilez).
      const h = P.h / 2, r1 = P.d1 / 2, r2 = P.d2 / 2, k2x = r2 - r1, k2y = 2 * h, kk = k2x * k2x + k2y * k2y;
      return (x, y, z) => {
        const qx = Math.hypot(x, y), qy = z;
        const cax = qx - Math.min(qx, qy < 0 ? r1 : r2), cay = Math.abs(qy) - h;
        const t = Math.min(1, Math.max(0, ((r2 - qx) * k2x + (h - qy) * k2y) / kk));
        const cbx = qx - r2 + k2x * t, cby = qy - h + k2y * t;
        const sgn = cbx < 0 && cay < 0 ? -1 : 1;
        return sgn * Math.sqrt(Math.min(cax * cax + cay * cay, cbx * cbx + cby * cby));
      };
    }
    case 'cube': case 'cuboid': {
      const X = body.shape.type === 'cube' ? P.size : P.x, Y = body.shape.type === 'cube' ? P.size : P.y, Z = body.shape.type === 'cube' ? P.size : P.z;
      const r = body.shape.type === 'cuboid' ? Math.min(P.r ?? 0, X / 2, Y / 2, Z / 2) : 0;
      const hx = X / 2 - r, hy = Y / 2 - r, hz = Z / 2 - r;
      return (x, y, z) => {
        const a = Math.abs(x) - hx, b = Math.abs(y) - hy, c = Math.abs(z) - hz;
        return Math.hypot(Math.max(a, 0), Math.max(b, 0), Math.max(c, 0)) + Math.min(Math.max(a, b, c), 0) - r;
      };
    }
    default: return null;
  }
}

const bodyFrame = (b: Part) => new THREE.Matrix4().compose(new THREE.Vector3(...b.position),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(D2R(b.rotation[0]), D2R(b.rotation[1]), D2R(b.rotation[2]), 'XYZ')), new THREE.Vector3(1, 1, 1));

/**
 * A component in a primitive body, measured against the exact surface: the inside distance of a
 * convex body is smallest at a vertex of the component, so the component's vertices are enough.
 */
function measureExact(c: Solid, body: Part, sdf: Sdf): PairResult {
  const key = sig(c) + '|exact:' + shapeKey(body.shape) + '@' + body.position.join(',') + '/' + body.rotation.join(',');
  const hit = cached(key);
  if (hit) return hit;
  measured++;
  const M = bodyFrame(body), toBody = M.clone().invert().multiply(c.matrix);
  const pos = c.mesh.geometry.getAttribute('position');
  const v = new THREE.Vector3(), best = new THREE.Vector3();
  let inside = 0, outside = 0, dIn = Infinity, dOut = Infinity;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(toBody);
    const s = sdf(v.x, v.y, v.z);
    if (s <= 0) { inside++; if (-s < dIn) { dIn = -s; if (!outside) best.copy(v); } }
    else { outside++; if (s < dOut) { dOut = s; best.copy(v); } }
  }
  const d = outside ? (inside ? 0 : dOut) : dIn;
  // The closest point on the wall, along the distance gradient.
  const e = 0.01, s0 = sdf(best.x, best.y, best.z);
  const g = new THREE.Vector3(sdf(best.x + e, best.y, best.z) - sdf(best.x - e, best.y, best.z),
    sdf(best.x, best.y + e, best.z) - sdf(best.x, best.y - e, best.z), sdf(best.x, best.y, best.z + e) - sdf(best.x, best.y, best.z - e)).normalize();
  const onWall = best.clone().addScaledVector(g, -s0);
  const res: PairResult = {d, pa: best.clone().applyMatrix4(M).toArray() as Vec3, pb: onWall.applyMatrix4(M).toArray() as Vec3, aInB: !outside, bInA: false};
  remember(key, res);
  return res;
}

/**
 * Two primitives (each with an exact distance function): every vertex of one against the other's
 * exact surface, both ways. Face-to-vertex contacts come out exact; edge-to-edge ones to within
 * the tessellation. Crossing shapes with no vertex inside the other are caught by a mesh test.
 */
function measurePairExact(a: Solid, sa: Sdf, b: Solid, sb: Sdf, boxesTouch: boolean): PairResult {
  const key = sig(a) + '|' + sig(b) + '|pairx';
  const hit = cached(key);
  if (hit) return hit;
  measured++;
  let best = Infinity, inside = false;
  const pa = new THREE.Vector3(), pb = new THREE.Vector3();
  const v = new THREE.Vector3();
  const one = (from: Solid, to: Solid, sdf: Sdf, flip: boolean) => {
    const M = to.inv.clone().multiply(from.matrix);
    const pos = from.mesh.geometry.getAttribute('position');
    let k = -1;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(M);
      const d = sdf(v.x, v.y, v.z);
      if (d < 0) inside = true;
      if (d < best) { best = d; k = i; }
    }
    if (k < 0) return;
    v.fromBufferAttribute(pos, k).applyMatrix4(M);
    const e = 0.01, s0 = sdf(v.x, v.y, v.z);
    const g = new THREE.Vector3(sdf(v.x + e, v.y, v.z) - sdf(v.x - e, v.y, v.z), sdf(v.x, v.y + e, v.z) - sdf(v.x, v.y - e, v.z), sdf(v.x, v.y, v.z + e) - sdf(v.x, v.y, v.z - e)).normalize();
    const on = v.clone().addScaledVector(g, -s0).applyMatrix4(to.matrix);
    const at = v.clone().applyMatrix4(to.matrix);
    if (flip) { pa.copy(on); pb.copy(at); } else { pa.copy(at); pb.copy(on); }
  };
  one(a, b, sb, false);
  one(b, a, sa, true);
  let d = inside ? 0 : Math.max(0, best);
  if (d > 0 && boxesTouch && crosses(a, b)) d = 0;
  const res: PairResult = {d, pa: pa.toArray() as Vec3, pb: pb.toArray() as Vec3, aInB: false, bInA: false};
  remember(key, res);
  return res;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

// ---------- parts allowed to touch: overlap depth ----------
/** Parts that may touch can go into each other this far (mm) before it counts as an overlap. */
export const TOUCH = 0.02;
/** How far short of the clearance a part may read against a generated body's mesh, mm (see the wall check). */
export const WALL_MESH_SLACK = 0.05;
const EDGE_STEP = 0.5, EDGE_MAX = 16, SAMPLE_CAP = 40_000;
const hitP = {point: new THREE.Vector3(), distance: 0, faceIndex: 0};

/**
 * Points on a solid's surface inside a world box: its vertices and points along its edges (so two
 * boxes crossing in a plus, with no corner inside the other, are found too).
 */
function surfacePoints(s: Solid, region: THREE.Box3): THREE.Vector3[] {
  const g = s.mesh.geometry, P = g.getAttribute('position'), I = g.index!;
  const local = region.clone().applyMatrix4(s.inv);
  if (!local.intersectsBox(g.boundingBox!)) return [];
  const out: THREE.Vector3[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let t = 0; t < I.count && out.length < SAMPLE_CAP; t += 3) {
    for (let e = 0; e < 3; e++) {
      const ia = I.getX(t + e), ib = I.getX(t + (e + 1) % 3);
      if (ia > ib) continue; // each shared edge once
      a.fromBufferAttribute(P, ia); b.fromBufferAttribute(P, ib);
      const n = Math.min(EDGE_MAX, Math.max(1, Math.ceil(a.distanceTo(b) / EDGE_STEP)));
      for (let k = 0; k < n; k++) {
        const q = a.clone().lerp(b, k / n);
        if (local.containsPoint(q)) out.push(q.applyMatrix4(s.matrix));
      }
    }
  }
  return out;
}

/** How far any of the points goes into the solid (mm), stopping once past `stop`. */
function depthInto(points: THREE.Vector3[], s: Solid, sdf: Sdf | null, stop: number): number {
  let deepest = 0;
  const v = new THREE.Vector3();
  for (const p of points) {
    v.copy(p).applyMatrix4(s.inv);
    let d: number;
    if (sdf) d = -sdf(v.x, v.y, v.z);
    else {
      if (!s.mesh.bvh.closestPointToPoint(v, hitP, 0, Infinity)) continue;
      if (hitP.distance <= deepest || hitP.distance <= TOUCH) continue;
      d = insideOf(s, p) ? hitP.distance : 0;
    }
    if (d > deepest) { deepest = d; if (deepest > stop) break; }
  }
  return deepest;
}

/** How deep two solids that touch or cross go into each other (0 when they only touch). */
function overlapDepth(a: Solid, sa: Sdf | null, b: Solid, sb: Sdf | null): number {
  const key = sig(a) + '|' + sig(b) + '|depth';
  const hit = cached(key);
  if (hit) return hit.d;
  measured++;
  const ba = a.mesh.geometry.boundingBox!.clone().applyMatrix4(a.matrix).expandByScalar(TOUCH);
  const bb = b.mesh.geometry.boundingBox!.clone().applyMatrix4(b.matrix).expandByScalar(TOUCH);
  let d = depthInto(surfacePoints(a, bb), b, sb, TOUCH);
  if (d <= TOUCH) d = Math.max(d, depthInto(surfacePoints(b, ba), a, sa, TOUCH));
  remember(key, {d, pa: [0, 0, 0], pb: [0, 0, 0], aInB: false, bInA: false});
  return d;
}

/** Pairs of items whose boxes are within `pad` of each other (sweep along X instead of every pair). */
function nearPairs<T>(items: T[], boxOf: (t: T) => {min: Vec3; max: Vec3}, pad: number): [T, T][] {
  const list = items.map(t => ({t, b: boxOf(t)})).sort((x, y) => x.b.min[0] - y.b.min[0]);
  const out: [T, T][] = [];
  for (let i = 0; i < list.length; i++) {
    const A = list[i];
    for (let j = i + 1; j < list.length; j++) {
      const B = list[j];
      if (B.b.min[0] > A.b.max[0] + pad) break;
      if (B.b.min[1] > A.b.max[1] + pad || A.b.min[1] > B.b.max[1] + pad || B.b.min[2] > A.b.max[2] + pad || A.b.min[2] > B.b.max[2] + pad) continue;
      out.push([A.t, B.t]);
    }
  }
  return out;
}

// ---------- parts that may touch: snap back out to touching ----------
const AXES: Vec3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const shiftedBy = (s: Solid, o: THREE.Vector3): Solid => {
  const matrix = new THREE.Matrix4().makeTranslation(o.x, o.y, o.z).multiply(s.matrix);
  return {...s, matrix, inv: matrix.clone().invert()};
};

export interface Snap {
  /** Move for every moving part, mm (world). */
  offset: Vec3;
  /** The part it now touches. */
  partner: string;
  /** Which way and how far. */
  axis: number;
  distance: number;
}

/**
 * Parts let go inside parts they may touch: the shortest move along ±X, ±Y or ±Z (no turning)
 * that leaves them just touching, measured on the real meshes. Null when nothing overlaps.
 * `prefer` (the way they were dragged) breaks near-ties toward backing out the way they came.
 */
export function snapToContact(parts: Part[], moving: string[], rules: PairRuleIndex | undefined, prefer?: Vec3 | null, touch = 0.01): Snap | null {
  if (!rules?.size) return null;
  const mov = new Set(moving);
  const comps = parts.filter(p => p.role === 'component');
  const mine = comps.filter(p => mov.has(p.id));
  const pairs: {a: Solid; b: Solid; id: string}[] = [];
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  const plo: Vec3 = [Infinity, Infinity, Infinity], phi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const m of mine) {
    const bm = worldBox(m);
    for (const o of comps) {
      if (mov.has(o.id)) continue;
      const g = rules.gapFor(m.id, o.id);
      if (g === undefined || g >= touch) continue;
      const bo = worldBox(o);
      if (boxGap(bm, bo) >= 0) continue;
      const a = solidOf(m, {}), b = solidOf(o, {});
      if (!a || !b) continue;
      pairs.push({a, b, id: o.id});
      for (let i = 0; i < 3; i++) {
        lo[i] = Math.min(lo[i], bm.min[i]); hi[i] = Math.max(hi[i], bm.max[i]);
        plo[i] = Math.min(plo[i], bo.min[i]); phi[i] = Math.max(phi[i], bo.max[i]);
      }
    }
  }
  if (!pairs.length) return null;
  const off = new THREE.Vector3();
  /** The partner the moving parts overlap when moved by `o`, if any. */
  const hit = (o: THREE.Vector3): string | null => {
    for (const {a, b, id} of pairs) {
      const A = shiftedBy(a, o);
      if (crosses(b, A) || insideOf(b, pointOf(A)) || insideOf(A, pointOf(b))) return id;
    }
    return null;
  };
  const partner = hit(off.set(0, 0, 0));
  if (!partner) return null;
  // With the boxes apart the shapes are too: how far each way that takes (an upper bound).
  const L = prefer ? Math.hypot(...prefer) : 0;
  const back = L > 1e-9 ? prefer!.map(v => -v / L) : null;
  const dirs = AXES.map((d, k) => {
    const i = k >> 1, sgn = d[i];
    return {d, i, sgn, bound: (sgn > 0 ? phi[i] - lo[i] : hi[i] - plo[i]) + 0.01};
  }).sort((x, y) => x.bound - y.bound);
  let bestScore = Infinity, bestT = 0, bestDir: (typeof dirs)[number] | null = null;
  const at = (dir: (typeof dirs)[number], t: number) => off.set(dir.d[0] * t, dir.d[1] * t, dir.d[2] * t);
  for (const dir of dirs) {
    // A move back the way it came counts as a little shorter (a near-tie goes that way).
    const bonus = back && dir.d[0] * back[0] + dir.d[1] * back[1] + dir.d[2] * back[2] > 0.7 ? 0.25 : 0;
    const top = Math.min(dir.bound, bestScore + bonus);
    if (top <= 0 || hit(at(dir, top))) continue; // not clear within the best so far
    // The first clear step out, then halve the step down to about a micron.
    const N = 12;
    let a = 0, b = top;
    for (let k = 1; k <= N; k++) {
      const t = (top * k) / N;
      if (!hit(at(dir, t))) { b = t; break; }
      a = t;
    }
    for (let k = 0; k < 16 && b - a > 0.001; k++) {
      const m = (a + b) / 2;
      if (hit(at(dir, m))) a = m; else b = m;
    }
    if (b - bonus < bestScore) { bestScore = b - bonus; bestT = b; bestDir = dir; }
  }
  if (!bestDir) return null;
  // A micron past the contact, so rounding the position to 0.001 mm cannot put it back inside.
  const t = bestT + 0.001;
  return {offset: bestDir.d.map(v => v * t) as Vec3, partner, axis: bestDir.i * 2 + (bestDir.sgn > 0 ? 0 : 1), distance: t};
}

/** Run every check at once (exports, Compare). */
export function runChecks(parts: Part[], settings: Settings, surfaces: Record<string, SurfaceMesh | undefined>, skipBodies: Set<string>,
  units?: Map<string, string>, rules?: PairRuleIndex): CheckResult {
  const g = checkSteps(parts, settings, surfaces, skipBodies, units, undefined, rules);
  for (;;) { const r = g.next(); if (r.done) return r.value; }
}

/**
 * Every check, as steps: it yields after each new measurement, so a caller can spread the work
 * over several frames (measurements already made come from the cache and cost nothing).
 * `skipBodies` are bodies not to check against (hidden body options). Generated bodies need their
 * surface in `surfaces`; until it arrives they are skipped. Parts in the same rigid unit
 * (`units`) were designed together: the gaps between them are not checked. `rules` set the gap
 * between chosen parts; with a gap of 0 they may touch, and only going into each other counts.
 */
export function* checkSteps(parts: Part[], settings: Settings, surfaces: Record<string, SurfaceMesh | undefined>, skipBodies: Set<string>,
  units?: Map<string, string>, carry?: {bodies: Set<string>; from: CheckResult}, rules?: PairRuleIndex): Generator<void, CheckResult> {
  const t0 = performance.now();
  let busy = 0; // time spent in this generator (not between steps)
  let slice = performance.now();
  const step = function* () {
    if (!measured) return;
    measured = 0;
    busy += performance.now() - slice;
    yield;
    slice = performance.now();
  };
  const issues: Issue[] = [];
  let count = 0;
  const comps = parts.filter(p => p.role === 'component');
  const solids = new Map<string, Solid | null>();
  const solid = (p: Part) => {
    if (!solids.has(p.id)) solids.set(p.id, solidOf(p, surfaces));
    return solids.get(p.id)!;
  };
  const sev = (gap: number, need: number) => (need - gap <= AMBER ? 'warn' : 'fail') as Issue['severity'];
  const same = (a: string, b: string) => !!units && sameUnit(units, a, b);
  let minWall: number | null = null;
  measured = 0;

  // Bodies whose results are carried over from the last run (a generated body while dragging:
  // its surface changes with every move and is checked again once the part is let go).
  if (carry) {
    for (const is of carry.from.issues) if (is.b && carry.bodies.has(is.b) && (is.kind === 'wall' || is.kind === 'outside')) issues.push(is);
    if (carry.from.minWall !== null) minWall = carry.from.minWall;
  }
  // Component (and keep-out) → body wall, and containment.
  for (const body of parts.filter(p => p.role === 'body' && !skipBodies.has(p.id) && !carry?.bodies.has(p.id))) {
    const exact = sdfOf(body);
    const B = exact ? null : solid(body);
    if (!exact && !B) continue;
    // A generated body is checked on its mesh, whose flat triangles sit up to a few hundredths of a
    // mm inside the true surface (which the generator builds to within 0.05 mm, and the exact
    // check measures). Allow for that, so a body built right isn't reported short.
    const slack = GENERATED.has(body.shape.type) ? WALL_MESH_SLACK : 0.005;
    for (const c of enclosedBy(body, parts)) {
      const need = clearanceOf(c, settings.clearance);
      const k = keepoutPart(c);
      for (const [piece, label] of [[c, c.name], ...(k ? [[k, c.name + ' keep-out']] : [])] as [Part, string][]) {
        const C = solid(piece);
        if (!C) continue;
        count++;
        const r = exact ? measureExact(C, body, exact) : measure(C, B!, Infinity, false, true);
        yield* step();
        if (!r) continue;
        const out = r.d < 1e-4 || !r.aInB;
        if (out) {
          issues.push({id: `out:${piece.id}:${body.id}`, kind: 'outside', severity: 'fail', a: c.id, b: body.id, gap: 0, need, pa: r.pa, pb: r.pb, method: exact ? 'exact' : 'mesh',
            text: `${label} ${r.d < 1e-4 ? 'crosses the wall of' : 'is outside'} ${body.name}`});
          continue;
        }
        const gap = r.d - settings.wall;
        if (minWall === null || gap < minWall) minWall = gap;
        if (gap < need - slack) {
          issues.push({id: `wall:${piece.id}:${body.id}`, kind: 'wall', severity: sev(gap, need), a: c.id, b: body.id, gap: round2(Math.max(0, gap)), need, pa: r.pa, pb: r.pb, method: exact ? 'exact' : 'mesh',
            text: `${label} is ${round2(Math.max(0, gap))} mm from the inside of ${body.name} (needs ${need})`});
        }
      }
    }
  }

  // Component ↔ component, only for pairs whose boxes are near enough to matter.
  const boxes = new Map(comps.map(c => [c.id, worldBox(c)]));
  const maxNeed = comps.reduce((m, c) => Math.max(m, clearanceOf(c, settings.clearance)), Math.max(settings.clearance, rules?.maxGap ?? 0)) + 0.01;
  const pairs = nearPairs(comps, c => boxes.get(c.id)!, maxNeed);
  // Pairs that are far apart pass without measuring; they still count as checks made. Pairs in
  // one rigid unit are not checks.
  const unitSize = new Map<string, number>();
  for (const c of comps) { const u = units?.get(c.id); if (u) unitSize.set(u, (unitSize.get(u) ?? 0) + 1); }
  let counted = comps.length * (comps.length - 1) / 2;
  for (const n of unitSize.values()) counted -= n * (n - 1) / 2;
  const cleared = new Map<string, string>();
  for (const [a, b] of pairs) {
    if (same(a.id, b.id)) continue;
    const rule = rules?.ruleFor(a.id, b.id);
    const need = pairClearance(a, b, settings.clearance, rules);
    const bg = boxGap(boxes.get(a.id)!, boxes.get(b.id)!);
    if (bg >= need + 0.01) continue;
    const A = solid(a), Bs = solid(b);
    if (!A || !Bs) continue;
    const sa = sdfOf(a), sb = sdfOf(b);
    const r = sa && sb ? measurePairExact(A, sa, Bs, sb, bg <= 0) : measure(A, Bs, need + 0.01, true);
    yield* step();
    const clear = () => cleared.set(pairKey(a.id, b.id), pairSig(a, b, need));
    if (!r) { clear(); continue; }
    const why = rule ? ', set between them' : '';
    if (r.d < 1e-4 || r.aInB || r.bInA) {
      // Parts allowed to touch: only going into each other is an overlap.
      if (need < 0.01) {
        const depth = overlapDepth(A, sa, Bs, sb);
        yield* step();
        if (depth <= TOUCH) continue;
      }
      issues.push({id: `ov:${a.id}:${b.id}`, kind: 'overlap', severity: 'fail', a: a.id, b: b.id, gap: 0, need, pa: r.pa, pb: r.pb, method: sa && sb ? 'exact' : 'mesh',
        text: `${a.name} and ${b.name} overlap${need < 0.01 && rule ? ' (they may touch, not overlap)' : ''}`, ...(rule ? {rule: rule.id} : {})});
    } else if (r.d < need - 0.005) {
      issues.push({id: `gap:${a.id}:${b.id}`, kind: 'gap', severity: sev(r.d, need), a: a.id, b: b.id, gap: round2(r.d), need, pa: r.pa, pb: r.pb, method: sa && sb ? 'exact' : 'mesh',
        text: `${a.name} and ${b.name} are ${round2(r.d)} mm apart (need ${need}${why})`, ...(rule ? {rule: rule.id} : {})});
    } else clear();
  }
  count += counted;

  // Keep-out intrusion.
  const owners = comps.filter(a => keepoutPart(a));
  if (owners.length) {
    for (const a of owners) {
      const k = keepoutPart(a)!;
      const K = solid(k);
      if (!K) continue;
      const kb = worldBox(k);
      for (const b of comps) {
        if (b.id === a.id || same(a.id, b.id)) continue;
        count++;
        if (boxGap(kb, boxes.get(b.id)!) > 0.01) continue;
        const Bs = solid(b);
        if (!Bs) continue;
        const r = measure(K, Bs, 0.01, true);
        yield* step();
        if (r && (r.d < 1e-4 || r.aInB || r.bInA)) {
          issues.push({id: `ko:${a.id}:${b.id}`, kind: 'keepout', severity: 'fail', a: a.id, b: b.id, gap: 0, need: 0, pa: r.pa, pb: r.pb, method: 'mesh',
            text: `${b.name} is inside the keep-out of ${a.name}`});
        }
      }
    }
  }
  busy += performance.now() - slice;
  void t0;

  const status = new Map<string, 'warn' | 'fail'>();
  for (const is of issues) for (const id of [is.a, is.kind === 'wall' || is.kind === 'outside' ? null : is.b]) {
    if (!id) continue;
    if (status.get(id) !== 'fail') status.set(id, is.severity);
  }
  const order = {fail: 0, warn: 1};
  issues.sort((x, y) => order[x.severity] - order[y.severity] || x.gap - y.gap);
  return {issues, status, minWall, count, passed: count - issues.length, ms: busy, cleared};
}
