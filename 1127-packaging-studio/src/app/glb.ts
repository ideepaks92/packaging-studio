// Minimal binary glTF (.glb) reader for step.parts previews: triangle meshes with positions,
// optional normals and indices, node transforms, and one base colour per material.
// step.parts converts STEP to GLB in millimetres, so coordinates are used as they are (Z up).
import * as THREE from 'three';

export interface ParsedGlb {
  /** Merged triangles, centred on their bounding box, with a colour per vertex. */
  geometry: THREE.BufferGeometry;
  /** Bounding box size before centring, mm. */
  size: [number, number, number];
  /** Enclosed volume (closed meshes), mm³. */
  volume: number;
  /** Colour covering the most triangles, as #rrggbb. */
  mainColor: string;
  triangles: number;
}

interface Gltf {
  scene?: number;
  scenes?: {nodes?: number[]}[];
  nodes?: {mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]}[];
  meshes?: {primitives: {attributes: Record<string, number>; indices?: number; material?: number; mode?: number}[]}[];
  accessors?: {bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string}[];
  bufferViews?: {buffer: number; byteOffset?: number; byteLength: number; byteStride?: number}[];
  materials?: {pbrMetallicRoughness?: {baseColorFactor?: number[]}}[];
}

const COMPONENTS: Record<string, number> = {SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4};

export function parseGlb(buf: ArrayBuffer): ParsedGlb {
  const dv = new DataView(buf);
  if (buf.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB file');
  let json: Gltf | null = null;
  let bin: DataView | null = null;
  for (let o = 12; o + 8 <= buf.byteLength;) {
    const len = dv.getUint32(o, true), type = dv.getUint32(o + 4, true);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, o + 8, len)));
    else if (type === 0x004e4942) bin = new DataView(buf, o + 8, len);
    o += 8 + len;
  }
  if (!json || !bin) throw new Error('GLB has no mesh data');
  const g = json;
  const body = bin;

  /** Read an accessor as plain numbers (float, or unsigned integer indices). */
  const read = (index: number): {data: Float32Array | Uint32Array; size: number} => {
    const a = g.accessors![index];
    const size = COMPONENTS[a.type] ?? 1;
    const view = g.bufferViews![a.bufferView ?? 0];
    const bytes = a.componentType === 5126 || a.componentType === 5125 ? 4 : a.componentType === 5123 ? 2 : 1;
    const stride = view.byteStride || size * bytes;
    const base = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const out = a.componentType === 5126 ? new Float32Array(a.count * size) : new Uint32Array(a.count * size);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < size; k++) {
      const at = base + i * stride + k * bytes;
      out[i * size + k] = a.componentType === 5126 ? body.getFloat32(at, true)
        : a.componentType === 5125 ? body.getUint32(at, true)
          : a.componentType === 5123 ? body.getUint16(at, true) : body.getUint8(at);
    }
    return {data: out, size};
  };

  const pos: number[] = [], col: number[] = [];
  const colorArea = new Map<string, number>();
  const v = new THREE.Vector3();
  const visit = (ni: number, parent: THREE.Matrix4) => {
    const n = g.nodes?.[ni];
    if (!n) return;
    const local = new THREE.Matrix4();
    if (n.matrix) local.fromArray(n.matrix);
    else local.compose(
      new THREE.Vector3(...(n.translation ?? [0, 0, 0]) as [number, number, number]),
      new THREE.Quaternion(...(n.rotation ?? [0, 0, 0, 1]) as [number, number, number, number]),
      new THREE.Vector3(...(n.scale ?? [1, 1, 1]) as [number, number, number]));
    const world = parent.clone().multiply(local);
    if (n.mesh !== undefined) {
      for (const prim of g.meshes?.[n.mesh]?.primitives ?? []) {
        if ((prim.mode ?? 4) !== 4 || prim.attributes.POSITION === undefined) continue;
        const P = read(prim.attributes.POSITION).data;
        const count = P.length / 3;
        const I = prim.indices !== undefined ? read(prim.indices).data : Uint32Array.from({length: count}, (_, i) => i);
        const f = g.materials?.[prim.material ?? -1]?.pbrMetallicRoughness?.baseColorFactor ?? [0.62, 0.66, 0.7, 1];
        const c = new THREE.Color().setRGB(f[0], f[1], f[2], THREE.SRGBColorSpace);
        const key = '#' + c.getHexString(THREE.SRGBColorSpace);
        colorArea.set(key, (colorArea.get(key) ?? 0) + I.length / 3);
        for (let t = 0; t < I.length; t++) {
          const k = I[t] * 3;
          v.set(P[k], P[k + 1], P[k + 2]).applyMatrix4(world);
          pos.push(v.x, v.y, v.z);
          col.push(f[0], f[1], f[2]);
        }
      }
    }
    for (const ch of n.children ?? []) visit(ch, world);
  };
  const roots = g.scenes?.[g.scene ?? 0]?.nodes ?? (g.nodes ?? []).map((_, i) => i);
  for (const r of roots) visit(r, new THREE.Matrix4());
  if (!pos.length) throw new Error('GLB has no triangles');

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geometry.computeBoundingBox();
  const bb = geometry.boundingBox!;
  const c = bb.getCenter(new THREE.Vector3());
  const s = bb.getSize(new THREE.Vector3());
  geometry.translate(-c.x, -c.y, -c.z);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  let vol = 0;
  const p = geometry.getAttribute('position').array as Float32Array;
  for (let i = 0; i < p.length; i += 9) {
    vol += (p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) - p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6])) / 6;
  }
  const mainColor = [...colorArea.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return {geometry, size: [s.x, s.y, s.z], volume: Math.abs(vol), mainColor, triangles: pos.length / 9};
}
