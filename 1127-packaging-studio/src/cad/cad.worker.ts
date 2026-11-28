// CAD worker: OpenCascade (replicad) for STEP export and the exact fit check.
// Messages: {id, type: 'init', wasm} | {id, type: 'export', parts, schema} | {id, type: 'check', parts, pairs}
import opencascade from 'replicad-opencascadejs';
import * as R from 'replicad';
import {makeSolids, stepTree, writeStep, writeStepTree, type SolidSpec, type TreeAsm} from './solids';

let ready: Promise<ReturnType<typeof makeSolids>> | null = null;
let OC: any = null;
const post = (m: unknown, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);

async function init(wasm: ArrayBuffer) {
  const oc = await (opencascade as unknown as (o: object) => Promise<any>)({
    locateFile: () => 'replicad_single.wasm',
    instantiateWasm(imports: WebAssembly.Imports, done: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) {
      WebAssembly.instantiate(wasm, imports).then(r => done(r.instance, r.module));
      return {};
    }
  });
  OC = oc;
  R.setOC(oc);
  return makeSolids(oc, R);
}

/** `touch`: parts allowed to touch; the volume they share is measured too. */
export interface Pair {a: string; b: string; kind: 'wall' | 'pair'; touch?: boolean}

self.onmessage = async (e: MessageEvent) => {
  const {id, type} = e.data;
  try {
    if (type === 'init') {
      ready = init(e.data.wasm);
      await ready;
      post({id, type: 'result'});
      return;
    }
    if (!ready) throw new Error('OpenCascade is not started');
    const S = await ready;
    if (type === 'export') {
      const parts: SolidSpec[] = e.data.parts;
      const built = [];
      const report: {id: string; method: string; note?: string; volume?: number}[] = [];
      for (let i = 0; i < parts.length; i++) {
        post({id, type: 'progress', stage: `Building ${parts[i].name}`, done: i, total: parts.length});
        try {
          const b = await S.build(parts[i]);
          built.push({shape: b.shape, name: parts[i].name, color: parts[i].color, assembly: parts[i].assembly});
          report.push({id: parts[i].id, method: b.method, note: b.note, volume: b.volume});
        } catch (err) {
          report.push({id: parts[i].id, method: 'failed', note: String((err as Error)?.message ?? err)});
        }
      }
      post({id, type: 'progress', stage: 'Writing STEP', done: parts.length, total: parts.length});
      const asms: TreeAsm[] = e.data.assemblies ?? [];
      const schema = e.data.schema ?? 'AP214';
      // With assemblies, the file keeps the structure (products nested as in the parts list).
      const file = asms.length && built.some(b => b.assembly)
        ? writeStepTree(OC, R, stepTree(e.data.title ?? 'Assembly', built, asms), schema)
        : writeStep(OC, R, built, schema);
      const buf = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
      post({id, type: 'result', step: buf, report}, [buf]);
      return;
    }
    if (type === 'check') {
      const parts: SolidSpec[] = e.data.parts;
      const pairs: Pair[] = e.data.pairs;
      const shapes = new Map<string, R.AnyShape>();
      const methods: Record<string, string> = {};
      for (let i = 0; i < parts.length; i++) {
        post({id, type: 'progress', stage: `Building ${parts[i].name}`, done: i, total: parts.length + pairs.length});
        const b = await S.build(parts[i]);
        shapes.set(parts[i].id, b.shape);
        methods[parts[i].id] = b.method;
      }
      const out: {a: string; b: string; kind: string; d: number; shared?: number}[] = [];
      for (let i = 0; i < pairs.length; i++) {
        const p = pairs[i];
        post({id, type: 'progress', stage: 'Measuring', done: parts.length + i, total: parts.length + pairs.length});
        const A = shapes.get(p.a), B = shapes.get(p.b);
        if (!A || !B) continue;
        const d = p.kind === 'wall' ? S.distanceToSurface(A, B) : S.distance(A, B);
        let shared: number | undefined;
        if (p.touch && d < 1e-6) {
          try { shared = R.measureVolume((A as R.Shape3D).intersect(B as R.Shape3D)); } catch { shared = undefined; }
        }
        out.push({a: p.a, b: p.b, kind: p.kind, d, ...(shared !== undefined ? {shared} : {})});
      }
      post({id, type: 'result', distances: out, methods});
      return;
    }
    throw new Error('unknown request ' + type);
  } catch (err) {
    post({id, type: 'error', message: String((err as Error)?.message ?? err)});
  }
};
