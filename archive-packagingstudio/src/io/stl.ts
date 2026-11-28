// STL reading (binary or ASCII) and binary writing. STL has no units: the caller chooses them.

/** Raw triangles (x, y, z per vertex, 9 numbers per triangle) in the file's units. */
export function parseStl(buf: ArrayBuffer): Float32Array {
  const bytes = new Uint8Array(buf);
  if (bytes.length >= 84) {
    const n = new DataView(buf).getUint32(80, true);
    if (84 + n * 50 === bytes.length) return parseBinary(buf, n);
  }
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(512, bytes.length))).trimStart().toLowerCase();
  if (head.startsWith('solid') && /facet|endsolid/.test(new TextDecoder().decode(bytes.subarray(0, Math.min(4096, bytes.length))).toLowerCase())) {
    return parseAscii(new TextDecoder().decode(bytes));
  }
  if (bytes.length >= 84) {
    // Some writers get the count wrong; read as many whole triangles as fit.
    return parseBinary(buf, Math.floor((bytes.length - 84) / 50));
  }
  throw new Error('This does not look like an STL file.');
}

function parseBinary(buf: ArrayBuffer, n: number): Float32Array {
  const dv = new DataView(buf);
  const out = new Float32Array(n * 9);
  for (let t = 0; t < n; t++) {
    const o = 84 + t * 50 + 12;
    for (let k = 0; k < 9; k++) out[t * 9 + k] = dv.getFloat32(o + k * 4, true);
  }
  if (!n) throw new Error('The STL file has no triangles.');
  return out;
}

function parseAscii(text: string): Float32Array {
  const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
  const v: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) v.push(+m[1], +m[2], +m[3]);
  const n = Math.floor(v.length / 9);
  if (!n) throw new Error('The STL file has no triangles.');
  return new Float32Array(v.slice(0, n * 9));
}

/** Binary STL of indexed meshes already in world coordinates (mm). */
export function writeStl(meshes: {positions: ArrayLike<number>; indices: ArrayLike<number>}[], name = 'Design Packaging Studio'): ArrayBuffer {
  const n = meshes.reduce((t, m) => t + m.indices.length / 3, 0);
  const buf = new ArrayBuffer(84 + n * 50);
  const dv = new DataView(buf);
  const header = new TextEncoder().encode(name.slice(0, 79));
  new Uint8Array(buf, 0, 80).set(header);
  dv.setUint32(80, n, true);
  let o = 84;
  for (const m of meshes) {
    const p = m.positions, idx = m.indices;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      dv.setFloat32(o, nx, true); dv.setFloat32(o + 4, ny, true); dv.setFloat32(o + 8, nz, true);
      let q = o + 12;
      for (const v of [a, b, c]) {
        dv.setFloat32(q, p[v], true); dv.setFloat32(q + 4, p[v + 1], true); dv.setFloat32(q + 8, p[v + 2], true);
        q += 12;
      }
      dv.setUint16(o + 48, 0, true);
      o += 50;
    }
  }
  return buf;
}
