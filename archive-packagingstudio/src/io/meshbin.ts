// Compact binary form of an imported mesh (stored in IndexedDB and inside .dps files):
//   'DPSM' | u32 vertex count | u32 index count | f32 positions × 3n | u32 indices
// Positions are in mm, centred on the mesh's bounding box.
import * as THREE from 'three';
import {mergeVertices} from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const MAGIC = 0x4d535044; // 'DPSM' little-endian

export function encodeMesh(positions: Float32Array, indices: Uint32Array): ArrayBuffer {
  const n = positions.length / 3;
  const buf = new ArrayBuffer(12 + positions.byteLength + indices.byteLength);
  const dv = new DataView(buf);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, n, true);
  dv.setUint32(8, indices.length, true);
  new Float32Array(buf, 12, n * 3).set(positions);
  new Uint32Array(buf, 12 + positions.byteLength, indices.length).set(indices);
  return buf;
}

export function isMeshBin(buf: ArrayBuffer) {
  return buf.byteLength >= 12 && new DataView(buf).getUint32(0, true) === MAGIC;
}

export interface MeshData {geometry: THREE.BufferGeometry; size: [number, number, number]; volume: number; triangles: number}

export function decodeMesh(buf: ArrayBuffer): MeshData {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error('not a mesh file');
  const n = dv.getUint32(4, true), m = dv.getUint32(8, true);
  const positions = new Float32Array(buf.slice(12, 12 + n * 12));
  const indices = new Uint32Array(buf.slice(12 + n * 12, 12 + n * 12 + m * 4));
  return meshFrom(positions, indices);
}

/** Geometry with normals, its size, enclosed volume (divergence theorem) and triangle count. */
export function meshFrom(positions: Float32Array, indices: Uint32Array): MeshData {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  const s = g.boundingBox!.getSize(new THREE.Vector3());
  return {geometry: g, size: [s.x, s.y, s.z], volume: Math.abs(signedVolume(positions, indices)), triangles: indices.length / 3};
}

export function signedVolume(p: ArrayLike<number>, idx: ArrayLike<number>): number {
  let v = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v / 6;
}

/**
 * Turn raw triangles (non-indexed, file coordinates) into a centred, welded mesh. Returns the
 * centre that was removed (file coordinates) so the part can be placed back where it was.
 */
export function weld(raw: Float32Array, scale = 1): {positions: Float32Array; indices: Uint32Array; center: [number, number, number]} {
  const g = new THREE.BufferGeometry();
  const p = scale === 1 ? raw : raw.map(v => v * scale);
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const w = mergeVertices(g, 1e-5 * Math.max(1, scale));
  w.computeBoundingBox();
  const c = w.boundingBox!.getCenter(new THREE.Vector3());
  w.translate(-c.x, -c.y, -c.z);
  const positions = (w.getAttribute('position').array as Float32Array).slice();
  const index = w.getIndex()!.array;
  return {positions, indices: Uint32Array.from(index), center: [c.x, c.y, c.z]};
}

/** Centre an indexed mesh (file coordinates) on its bounds. */
export function centreIndexed(positions: Float32Array, indices: Uint32Array): {positions: Float32Array; indices: Uint32Array; center: [number, number, number]} {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const c: [number, number, number] = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    out[i] = positions[i] - c[0]; out[i + 1] = positions[i + 1] - c[1]; out[i + 2] = positions[i + 2] - c[2];
  }
  return {positions: out, indices, center: c};
}
