// STEP import worker (occt-import-js, OpenCascade). The library's script is put in front of this
// one at build time, so `occtimportjs` is a global here.
import {splitStep} from './stepSplit';
declare const occtimportjs: (opts: object) => Promise<{ReadStepFile: (data: Uint8Array, params: object) => OcctResult}>;

interface OcctMesh {name?: string; color?: [number, number, number]; attributes: {position: {array: ArrayLike<number>}}; index: {array: ArrayLike<number>}}
interface OcctNode {name?: string; meshes: number[]; children: OcctNode[]}
interface OcctResult {success: boolean; root: OcctNode; meshes: OcctMesh[]}

let occt: ReturnType<typeof occtimportjs> | null = null;
const post = (m: unknown, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);
/** Bytes ↔ text one byte per character, so names in any 8-bit encoding come through unchanged. */
function textOf(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768) as unknown as number[]);
  return s;
}
function bytesOf(s: string): Uint8Array {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}
const hex = (c?: [number, number, number]) => (c ? '#' + c.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('') : null);

self.onmessage = async (e: MessageEvent) => {
  const {id, type} = e.data;
  try {
    if (type === 'init') {
      const mod: WebAssembly.Module | undefined = e.data.module;
      occt = occtimportjs(mod
        ? {instantiateWasm: (imports: WebAssembly.Imports, done: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) => {
          WebAssembly.instantiate(mod, imports).then(i => done(i, mod), err => post({id, type: 'error', message: 'start: ' + String(err?.message ?? err)}));
          return {};
        }}
        : {wasmBinary: e.data.wasm});
      await occt;
      post({id, type: 'result'});
      return;
    }
    if (type === 'split') {
      post({id, type: 'progress', stage: 'Sharing the file out between readers'});
      const bytes = new Uint8Array(await (e.data.file as Blob).arrayBuffer());
      const plan = splitStep(textOf(bytes), e.data.parts);
      if (!plan) { post({id, type: 'result', pieces: null}); return; }
      const pieces = plan.pieces.map(p => bytesOf(p).buffer);
      post({id, type: 'result', pieces, size: plan.size, roots: plan.roots, solids: plan.solids}, pieces);
      return;
    }
    if (type === 'step') {
      if (!occt) throw new Error('OpenCascade is not started');
      const o = await occt;
      const data = e.data.file ? new Uint8Array(await (e.data.file as Blob).arrayBuffer()) : new Uint8Array(e.data.bytes);
      post({id, type: 'progress', stage: 'Reading and meshing'});
      const r = o.ReadStepFile(data, {
        linearUnit: 'millimeter', angularDeflection: 0.5,
        // A piece of a split file: the tolerance the whole model would get (else each piece's own box sets it).
        ...(e.data.absolute ? {linearDeflectionType: 'absolute_value', linearDeflection: e.data.absolute} : {linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.001})
      });
      if (!r.success) throw new Error('The STEP file could not be read.');
      // Names: the mesh's own, else the assembly node that holds it.
      const nodeName: string[] = [];
      const walk = (n: OcctNode) => { for (const m of n.meshes) nodeName[m] = n.name ?? ''; n.children.forEach(walk); };
      walk(r.root);
      const meshes = r.meshes.map((m, i) => ({
        name: (m.name || nodeName[i] || '').trim(),
        color: hex(m.color),
        positions: Float32Array.from(m.attributes.position.array),
        indices: Uint32Array.from(m.index.array)
      }));
      const transfer = meshes.flatMap(m => [m.positions.buffer, m.indices.buffer]);
      // The assembly structure: which meshes each node holds (sub-assemblies hold their parts' meshes).
      const strip = (n: OcctNode): OcctNode => ({name: (n.name ?? '').trim(), meshes: [...n.meshes], children: n.children.map(strip)});
      post({id, type: 'result', meshes, rootName: (r.root.name ?? '').trim(), tree: strip(r.root)}, transfer);
      return;
    }
    throw new Error('unknown request ' + type);
  } catch (err) {
    post({id, type: 'error', message: String((err as Error)?.message ?? err)});
  }
};
