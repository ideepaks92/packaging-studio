// The section plane and its hatch patterns: axis presets, offsets along a tilted normal, which side
// the clip plane keeps, the slider range, and neighbouring parts never sharing a pattern.
// Usage: node tests/run-cad.mjs tests/section.node.ts
import * as THREE from 'three';
import {
  HATCH_STYLES, TILT_AXES, assignHatch, axisSection, baseSpacing, clipPlane, distanceRange, makeSection, offsetRange, sectionBasis,
  sectionDistance, sectionTilt, withDistance, withOffset, withTilt, type CutBox
} from '../src/viewport/section';
import type {Vec3} from '../src/app/types';

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, info = '') => { console.log(ok ? 'PASS' : 'FAIL', name, info); ok ? pass++ : fail++; };
const close = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol;
const v = (p: Vec3) => new THREE.Vector3(...p);

// ---------- the plane ----------
{
  const ok = ([0, 1, 2] as const).every(a => {
    const s = axisSection(a, [10, 20, 30]);
    const {n} = sectionBasis(s.rotation);
    return s.axis === a && close(n.getComponent(a), 1) && close(s.offset, [10, 20, 30][a]);
  });
  check('axis presets: the normal along +X, +Y, +Z through the centre', ok);
}
{
  const s = axisSection(0, [5, 0, 0]);
  const p = clipPlane(s), q = clipPlane({...s, flip: true});
  check('unflipped keeps x ≤ offset, flipped keeps x ≥ offset',
    p.distanceToPoint(v([0, 0, 0])) > 0 && p.distanceToPoint(v([9, 0, 0])) < 0 && q.distanceToPoint(v([9, 0, 0])) > 0 && q.distanceToPoint(v([0, 0, 0])) < 0);
}
{
  const s = makeSection([3, 4, 5], [30, -20, 10], false);
  const {u, v: w, n} = sectionBasis(s.rotation);
  check('a tilted plane: in-plane axes and normal at right angles', close(u.dot(w), 0) && close(u.dot(n), 0) && close(w.dot(n), 0) && close(n.length(), 1));
  check('...not along an axis', s.axis === null);
  check('...offset is the pivot along the normal', close(s.offset, n.dot(v([3, 4, 5])), 1e-3));
  const m = withOffset(s, s.offset + 7.5);
  const moved = v(m.origin).sub(v(s.origin));
  check('withOffset moves the pivot along the normal only', close(moved.length(), 7.5, 1e-3) && close(moved.normalize().dot(n), 1, 1e-6) && m.rotation.join() === s.rotation.join(), JSON.stringify(m));
  const p = clipPlane(m);
  check('...and the clip plane goes through it', close(p.distanceToPoint(v(m.origin)), 0, 1e-3));
}
{
  const s = axisSection(2, [0, 0, 50]);
  const [lo, hi] = offsetRange(s, {min: [0, 0, 0], max: [10, 10, 100]}, 5);
  check('slider range: the model along the normal, with a margin', lo === -5 && hi === 105, `${lo}..${hi}`);
  const t = makeSection([0, 0, 0], [0, 45, 0], false);
  const [a, b] = offsetRange(t, {min: [0, 0, 0], max: [10, 10, 10]}, 0);
  check('...for a tilted plane, the projected box', a === 0 && b === Math.ceil(10 * Math.SQRT2), `${a}..${b}`);
}

// ---------- typed distance and tilt ----------
{
  const ok = ([0, 1, 2] as const).every(a => { const t = sectionTilt(axisSection(a, [1, 2, 3])); return t.a === 0 && t.b === 0 && t.spin === 0; });
  check('a square cut has no tilt', ok);
  const s = axisSection(1, [0, 5, 70]);
  const t = withTilt(s, 30, -20);
  const back = sectionTilt(t);
  check('tilts read back as typed', close(back.a, 30, 1e-3) && close(back.b, -20, 1e-3), JSON.stringify(back));
  check('...about the pivot: the distance along Y stays', sectionDistance(t) === 5 && t.origin.join() === s.origin.join());
  check('...the cut keeps its axis', t.base === 1 && t.axis === null);
  const {n} = sectionBasis(t.rotation);
  const r = Math.PI / 180;
  check('...and the normal is square Y turned 30° about X, then −20° about Z',
    close(n.x, -Math.sin(-20 * r) * Math.cos(30 * r), 1e-4) && close(n.y, Math.cos(-20 * r) * Math.cos(30 * r), 1e-4) && close(n.z, Math.sin(30 * r), 1e-4), n.toArray().join());
  const m = withDistance(t, 12);
  check('a typed distance moves the pivot along the axis, the tilt stays', m.origin.join() === '0,12,70' && close(sectionTilt(m).a, 30, 1e-3) && close(sectionTilt(m).b, -20, 1e-3));
  check('...flipping keeps the axis', ({...m, flip: true}).base === 1);
  const x = withTilt(axisSection(0, [0, 0, 0]), 0, 45);
  check('a cut across X tilts about Y and Z', TILT_AXES[0].join() === '1,2' && close(sectionTilt(x).b, 45, 1e-3) && close(sectionBasis(x.rotation).n.x, Math.SQRT1_2, 1e-6));
  check('distance range: the model along the cut axis', distanceRange(s, {min: [0, -4, 0], max: [70, 8, 150]}, 5).join() === '-9,13');
  check('without a base, the axis the normal is nearest', makeSection([0, 0, 0], [-80, 0, 0], false).base === 1);
}

// ---------- hatch patterns ----------
{
  // A row of touching boxes: alternate patterns, the classic 45°/135° pair.
  const row: CutBox[] = [0, 1, 2, 3].map(i => ({id: 'r' + i, min: [i * 10, 0, 0], max: [i * 10 + 10, 10, 10]}));
  const {style, pairs} = assignHatch(row, 0.5);
  check('a row of touching parts: neighbours paired', pairs.length === 3, JSON.stringify(pairs));
  check('...and each differs from the next', [0, 1, 2].every(i => style.get('r' + i) !== style.get('r' + (i + 1))));
  check('...using the first two patterns', new Set(style.values()).size === 2 && [...style.values()].every(k => k < 2));
}
{
  // A 3×3 grid touching at faces and corners: every touching pair differs.
  const grid: CutBox[] = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) grid.push({id: `g${i}${j}`, min: [i * 10, j * 10, 0], max: [i * 10 + 10, j * 10 + 10, 5]});
  const {style, pairs} = assignHatch(grid, 0.5);
  check('a grid (corners touch too): no neighbours share a pattern', pairs.every(([a, b]) => style.get(a) !== style.get(b)), `${pairs.length} pairs`);
  check('...within the set of patterns', [...style.values()].every(k => k >= 0 && k < HATCH_STYLES.length));
}
{
  // Parts spread out wider than `near`: the k nearest within reach still differ.
  const spread: CutBox[] = [0, 1, 2].map(i => ({id: 's' + i, min: [i * 20, 0, 0], max: [i * 20 + 10, 10, 10]}));
  const none = assignHatch(spread, 1);
  const knn = assignHatch(spread, 1, 15, 1);
  check('spaced parts: no pairs by touch alone', none.pairs.length === 0);
  check('...the nearest ones within reach are paired and differ', knn.pairs.length >= 2 && knn.pairs.every(([a, b]) => knn.style.get(a) !== knn.style.get(b)), JSON.stringify(knn.pairs));
  const again = assignHatch(spread, 1, 15, 1);
  check('...the same patterns every time', [...again.style].join() === [...knn.style].join());
}
check('line spacing scales with the model, 0.35–4 mm', baseSpacing(10) === 0.35 && close(baseSpacing(220), 2) && baseSpacing(5000) === 4);

console.log(`${pass}/${pass + fail} checks passed`);
if (fail) process.exitCode = 1;
