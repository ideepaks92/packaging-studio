// Distance to an imported mesh, as a small voxel grid, so generated bodies (Organic, Pebble) follow
// the real shape of a STEP or STL part instead of its bounding box.
//   1. Near the surface (a band of two cells): the exact distance to the nearest triangle.
//   2. Further out: each cell takes the nearest triangles of its neighbours and measures to them
//      exactly (sweeps forward and back), so distances stay true rather than stepped.
//   3. Inside or out: a flood fill from the grid's border through cells the surface doesn't cross.
//      Cells it can't reach are inside (a slot narrower than a cell counts as solid, which only
//      makes the body keep further off).
// Lookups are trilinear; beyond the grid the distance to the bounding box is used. Every value is
// lowered by a third of a cell (for the interpolation), so a part reads slightly fatter than it is, never thinner.
import type {Vec3} from './types';

export interface SdfGrid {
  /** Grid origin (corner of cell 0), cell size and cell counts. */
  lo: Vec3; h: number; n: [number, number, number];
  /** Signed distances at the cell corners (mm), x fastest. */
  d: Float32Array;
  /** The mesh's own box (local, mm). */
  bmin: Vec3; bmax: Vec3;
}

const BAND = 2;

function pointTriangle(px: number, py: number, pz: number, P: ArrayLike<number>, a: number, b: number, c: number): number {
  // Closest point on triangle (Ericson, Real-Time Collision Detection 5.1.5), squared distance.
  const ax = P[a], ay = P[a + 1], az = P[a + 2];
  const abx = P[b] - ax, aby = P[b + 1] - ay, abz = P[b + 2] - az;
  const acx = P[c] - ax, acy = P[c + 1] - ay, acz = P[c + 2] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  let qx: number, qy: number, qz: number;
  if (d1 <= 0 && d2 <= 0) { qx = ax; qy = ay; qz = az; } else {
    const bpx = px - P[b], bpy = py - P[b + 1], bpz = pz - P[b + 2];
    const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) { qx = P[b]; qy = P[b + 1]; qz = P[b + 2]; } else {
      const vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); qx = ax + abx * v; qy = ay + aby * v; qz = az + abz * v; } else {
        const cpx = px - P[c], cpy = py - P[c + 1], cpz = pz - P[c + 2];
        const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
        if (d6 >= 0 && d5 <= d6) { qx = P[c]; qy = P[c + 1]; qz = P[c + 2]; } else {
          const vb = d5 * d2 - d1 * d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); qx = ax + acx * w; qy = ay + acy * w; qz = az + acz * w; } else {
            const va = d3 * d6 - d5 * d4;
            if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
              const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
              qx = P[b] + (P[c] - P[b]) * w; qy = P[b + 1] + (P[c + 1] - P[b + 1]) * w; qz = P[b + 2] + (P[c + 2] - P[b + 2]) * w;
            } else {
              const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
              qx = ax + abx * v + acx * w; qy = ay + aby * v + acy * w; qz = az + abz * v + acz * w;
            }
          }
        }
      }
    }
  }
  const dx = px - qx, dy = py - qy, dz = pz - qz;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Build the grid. `cells`: cells across the longest side; `minCell`: no finer than this (mm);
 * `pad`: how far beyond the mesh the grid reaches (mm); `maxCells`: total cell budget.
 */
export function meshSdf(positions: Float32Array, indices: Uint32Array | null, opts: {cells?: number; minCell?: number; pad?: number; maxCells?: number} = {}): SdfGrid | null {
  const nv = positions.length / 3;
  if (nv < 3) return null;
  const bmin: Vec3 = [Infinity, Infinity, Infinity], bmax: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k++) {
    const v = positions[i + k];
    if (v < bmin[k]) bmin[k] = v;
    if (v > bmax[k]) bmax[k] = v;
  }
  const size = [0, 1, 2].map(k => bmax[k] - bmin[k]);
  const longest = Math.max(...size);
  if (!(longest > 0)) return null;
  let h = Math.max(longest / (opts.cells ?? 32), opts.minCell ?? 0.25);
  const padMm = opts.pad ?? 4;
  const budget = opts.maxCells ?? 70000;
  let n: [number, number, number], pc: number;
  for (;;) {
    pc = Math.ceil(padMm / h) + BAND;
    n = [0, 1, 2].map(k => Math.ceil(size[k] / h) + 2 * pc + 1) as [number, number, number];
    if (n[0] * n[1] * n[2] <= budget) break;
    h *= 1.15;
  }
  const lo: Vec3 = [0, 1, 2].map(k => bmin[k] - pc * h) as Vec3;
  const [nx, ny, nz] = n;
  const N = nx * ny * nz;
  const sq = new Float32Array(N).fill(Infinity); // squared distance, exact within the band
  const tid = new Int32Array(N).fill(-1);         // the nearest triangle found so far
  const tri = indices ?? Uint32Array.from({length: nv}, (_, i) => i);
  for (let t = 0; t < tri.length; t += 3) {
    const a = tri[t] * 3, b = tri[t + 1] * 3, c = tri[t + 2] * 3;
    const i0 = Math.max(0, Math.floor((Math.min(positions[a], positions[b], positions[c]) - lo[0]) / h) - BAND);
    const i1 = Math.min(nx - 1, Math.ceil((Math.max(positions[a], positions[b], positions[c]) - lo[0]) / h) + BAND);
    const j0 = Math.max(0, Math.floor((Math.min(positions[a + 1], positions[b + 1], positions[c + 1]) - lo[1]) / h) - BAND);
    const j1 = Math.min(ny - 1, Math.ceil((Math.max(positions[a + 1], positions[b + 1], positions[c + 1]) - lo[1]) / h) + BAND);
    const k0 = Math.max(0, Math.floor((Math.min(positions[a + 2], positions[b + 2], positions[c + 2]) - lo[2]) / h) - BAND);
    const k1 = Math.min(nz - 1, Math.ceil((Math.max(positions[a + 2], positions[b + 2], positions[c + 2]) - lo[2]) / h) + BAND);
    for (let k = k0; k <= k1; k++) {
      const z = lo[2] + k * h;
      for (let j = j0; j <= j1; j++) {
        const y = lo[1] + j * h;
        let o = (k * ny + j) * nx + i0;
        for (let i = i0; i <= i1; i++, o++) {
          const v = pointTriangle(lo[0] + i * h, y, z, positions, a, b, c);
          if (v < sq[o]) { sq[o] = v; tid[o] = t; }
        }
      }
    }
  }
  // Further out: each cell tries the nearest triangles of the cells next to it (exact distances to
  // those triangles), sweeping forward and back, so the distances stay true rather than stepped.
  const bandSq = (BAND * h) * (BAND * h);
  const fixed = new Uint8Array(N);
  for (let o = 0; o < N; o++) if (sq[o] <= bandSq) fixed[o] = 1;
  const steps: [number, number, number][] = [];
  for (let dk = -1; dk <= 1; dk++) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
    if (dk < 0 || (dk === 0 && (dj < 0 || (dj === 0 && di < 0)))) steps.push([di, dj, dk]);
  }
  const tried = new Int32Array(steps.length);
  for (const dir of [1, -1, 1]) {
    const kS = dir > 0 ? 0 : nz - 1, jS = dir > 0 ? 0 : ny - 1, iS = dir > 0 ? 0 : nx - 1;
    for (let k = kS; k >= 0 && k < nz; k += dir) {
      const z = lo[2] + k * h;
      for (let j = jS; j >= 0 && j < ny; j += dir) {
        const y = lo[1] + j * h;
        for (let i = iS; i >= 0 && i < nx; i += dir) {
          const o = (k * ny + j) * nx + i;
          if (fixed[o]) continue;
          let best = sq[o], bt = tid[o], nt = 0;
          for (const [di, dj, dk] of steps) {
            const ii = i + di * dir, jj = j + dj * dir, kk = k + dk * dir;
            if (ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz) continue;
            const t = tid[(kk * ny + jj) * nx + ii];
            if (t < 0 || t === bt) continue;
            let seen = false;
            for (let q = 0; q < nt; q++) if (tried[q] === t) { seen = true; break; }
            if (seen) continue;
            tried[nt++] = t;
            const v = pointTriangle(lo[0] + i * h, y, z, positions, tri[t] * 3, tri[t + 1] * 3, tri[t + 2] * 3);
            if (v < best) { best = v; bt = t; }
          }
          sq[o] = best;
          tid[o] = bt;
        }
      }
    }
  }
  const d = new Float32Array(N);
  for (let o = 0; o < N; o++) d[o] = Math.sqrt(sq[o]);
  // Inside or out: flood from the border through cells the surface doesn't pass through.
  const open = 0.87 * h;
  const outside = new Uint8Array(N);
  const queue = new Int32Array(N);
  let qh = 0, qt = 0;
  const seed = (o: number) => { if (!outside[o] && d[o] > open) { outside[o] = 1; queue[qt++] = o; } };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1) seed((k * ny + j) * nx + i);
  }
  while (qh < qt) {
    const o = queue[qh++];
    const i = o % nx, j = Math.floor(o / nx) % ny, k = Math.floor(o / (nx * ny));
    if (i > 0) seed(o - 1); if (i < nx - 1) seed(o + 1);
    if (j > 0) seed(o - nx); if (j < ny - 1) seed(o + nx);
    if (k > 0) seed(o - nx * ny); if (k < nz - 1) seed(o + nx * ny);
  }
  const margin = 0.35 * h;
  for (let o = 0; o < N; o++) d[o] = (outside[o] || d[o] <= open ? d[o] : -d[o]) - margin;
  return {lo, h, n, d, bmin, bmax};
}

const boxDist = (x: number, y: number, z: number, g: SdfGrid) => {
  const dx = Math.max(g.bmin[0] - x, 0, x - g.bmax[0]), dy = Math.max(g.bmin[1] - y, 0, y - g.bmax[1]), dz = Math.max(g.bmin[2] - z, 0, z - g.bmax[2]);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
};

/** Signed distance at a local point (mm). */
export function sampleSdf(g: SdfGrid, x: number, y: number, z: number): number {
  const fx = (x - g.lo[0]) / g.h, fy = (y - g.lo[1]) / g.h, fz = (z - g.lo[2]) / g.h;
  const [nx, ny, nz] = g.n;
  if (fx < 0 || fy < 0 || fz < 0 || fx > nx - 1 || fy > ny - 1 || fz > nz - 1) return boxDist(x, y, z, g);
  const i = Math.min(nx - 2, Math.floor(fx)), j = Math.min(ny - 2, Math.floor(fy)), k = Math.min(nz - 2, Math.floor(fz));
  const u = fx - i, v = fy - j, w = fz - k;
  const D = g.d, o = (k * ny + j) * nx + i, sy = nx, sz = nx * ny;
  const c00 = D[o] + (D[o + 1] - D[o]) * u, c10 = D[o + sy] + (D[o + sy + 1] - D[o + sy]) * u;
  const c01 = D[o + sz] + (D[o + sz + 1] - D[o + sz]) * u, c11 = D[o + sz + sy] + (D[o + sz + sy + 1] - D[o + sz + sy]) * u;
  const c0 = c00 + (c10 - c00) * v, c1 = c01 + (c11 - c01) * v;
  const val = c0 + (c1 - c0) * w;
  // Outside: never closer than the box says (both are lower bounds of the true distance).
  return val > 0 ? Math.max(val, boxDist(x, y, z, g)) : val;
}
