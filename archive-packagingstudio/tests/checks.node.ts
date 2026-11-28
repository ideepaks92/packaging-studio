// Live fit checks on imported meshes: the gap between two meshes matches a brute-force measure of
// every triangle pair, touching and crossing meshes are reported, and two finely tessellated parts
// close together are measured in well under the time a frame budget allows.
// Usage: node tests/run-cad.mjs tests/checks.node.ts
import * as THREE from 'three';
import {ExtendedTriangle} from 'three-mesh-bvh';
import {registerAsset} from '../src/shapes/library';
import {runChecks} from '../src/checks/live';
import {DEFAULT_SETTINGS, type Part, type Vec3} from '../src/app/types';

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, info = '') => { console.log(ok ? 'PASS' : 'FAIL', name, info); ok ? pass++ : fail++; };

/** A sphere-ish blob (bumpy, so closest points fall inside triangles, on edges and at corners). */
function blob(r: number, w: number, h: number, bump: number): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(r, w, h);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(p, i);
    const k = 1 + bump * Math.sin(v.x * 0.7) * Math.cos(v.y * 0.5);
    p.setXYZ(i, v.x * k, v.y * k, v.z * k);
  }
  g.computeBoundingBox();
  const c = g.boundingBox!.getCenter(new THREE.Vector3());
  g.translate(-c.x, -c.y, -c.z);
  return g;
}
function add(id: string, g: THREE.BufferGeometry) {
  registerAsset(id, {geometry: g, volume: 1});
  g.computeBoundingBox();
  const s = g.boundingBox!.getSize(new THREE.Vector3());
  return s.toArray() as Vec3;
}
const part = (id: string, asset: string, size: Vec3, position: Vec3, rotation: Vec3 = [0, 0, 0]): Part => ({
  id, name: id, role: 'component', position, rotation, color: '#888888',
  shape: {type: 'mesh', asset, params: {x: size[0], y: size[1], z: size[2]}}
} as unknown as Part);

/** Smallest distance over every triangle pair (world). */
function brute(ga: THREE.BufferGeometry, ma: THREE.Matrix4, gb: THREE.BufferGeometry, mb: THREE.Matrix4): number {
  const tris = (g: THREE.BufferGeometry, m: THREE.Matrix4) => {
    const P = g.getAttribute('position'), I = g.index!;
    const out: ExtendedTriangle[] = [];
    for (let t = 0; t < I.count; t += 3) {
      const T = new ExtendedTriangle();
      T.a.fromBufferAttribute(P, I.getX(t)).applyMatrix4(m);
      T.b.fromBufferAttribute(P, I.getX(t + 1)).applyMatrix4(m);
      T.c.fromBufferAttribute(P, I.getX(t + 2)).applyMatrix4(m);
      T.needsUpdate = true;
      out.push(T);
    }
    return out;
  };
  const A = tris(ga, ma), B = tris(gb, mb);
  let best = Infinity;
  for (const a of A) for (const b of B) best = Math.min(best, a.distanceToTriangle(b));
  return best;
}
const mat = (p: Part) => new THREE.Matrix4().compose(new THREE.Vector3(...p.position),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(...p.rotation.map(THREE.MathUtils.degToRad) as Vec3, 'XYZ')), new THREE.Vector3(1, 1, 1));

const settings = {...DEFAULT_SETTINGS, clearance: 3};
const ga = blob(10, 24, 16, 0.08), gb = blob(7, 20, 14, 0.12);
const sa = add('blob-a', ga), sb = add('blob-b', gb);
let worst = 0;
for (const [i, [x, rot]] of ([[19.2, [0, 0, 0]], [18.4, [0, 30, 45]], [17.9, [70, 10, 0]], [19.6, [15, 0, 80]]] as [number, Vec3][]).entries()) {
  const A = part('a' + i, 'blob-a', sa, [0, 0, 0]);
  const B = part('b' + i, 'blob-b', sb, [x, 1.5, -0.8], rot);
  const r = runChecks([A, B], settings, {}, new Set());
  const want = brute(ga, mat(A), gb, mat(B));
  const got = r.issues.find(is => is.kind === 'gap' || is.kind === 'overlap');
  const gap = got ? got.gap : Infinity;
  worst = Math.max(worst, Math.abs(gap - want));
  check(`gap ${i + 1} matches every triangle pair (${want.toFixed(3)} mm)`, want < 3 ? !!got && Math.abs(gap - want) < 0.011 : !got, `got ${gap}`);
}
{
  // Crossing: B pushed into A.
  const A = part('ax', 'blob-a', sa, [0, 0, 0]), B = part('bx', 'blob-b', sb, [12, 0, 0]);
  const r = runChecks([A, B], settings, {}, new Set());
  check('crossing meshes are reported as overlapping', r.issues.some(is => is.kind === 'overlap'));
}
{
  // Two finely tessellated parts 1 mm apart (about 40 000 triangles each).
  const big1 = blob(30, 200, 100, 0), big2 = blob(30, 200, 100, 0);
  const s1 = add('big-1', big1), s2 = add('big-2', big2);
  const A = part('big-a', 'big-1', s1, [0, 0, 0]), B = part('big-b', 'big-2', s2, [s1[0] / 2 + s2[0] / 2 + 1, 0, 0]);
  // The meshes get their indexes on the first run; time the measuring of a moved pair.
  runChecks([A, B], settings, {}, new Set());
  const B2 = {...B, position: [B.position[0] + 0.3, 0.2, 0] as Vec3};
  const t0 = performance.now();
  const r = runChecks([A, B2], settings, {}, new Set());
  const ms = performance.now() - t0;
  const is = r.issues.find(x => x.kind === "gap");
  check(`two 40 000-triangle parts close together measured in ${ms.toFixed(0)} ms`, ms < 250 && !!is && is.gap > 0.5 && is.gap < 2.5, `gap ${is?.gap}`);
}
console.log(`largest difference from the brute-force gap: ${worst.toFixed(4)} mm`);
console.log(`${pass}/${pass + fail} checks passed`);
if (fail) process.exitCode = 1;
