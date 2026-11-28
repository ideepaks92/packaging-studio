// OpenCascade, started lazily on the first STEP import, exact check or STEP export.
// The WebAssembly binaries are embedded in the page gzipped and base64-encoded
// (<script type="application/octet-stream" id="wasm-…">) and inflated with DecompressionStream.
import importWorkerSrc from 'virtual:import-worker';
import cadWorkerSrc from 'virtual:cad-worker';

import {mergeResults} from './stepSplit';

export interface Progress {stage: string; done?: number; total?: number; parallel?: number}

async function embedded(id: string): Promise<ArrayBuffer> {
  const el = document.getElementById(id);
  const b64 = el?.textContent?.trim();
  if (!b64) throw new Error('OpenCascade is not included in this build of the page');
  let bin: Uint8Array;
  try {
    bin = new Uint8Array(await (await fetch('data:application/octet-stream;base64,' + b64)).arrayBuffer());
  } catch {
    const s = atob(b64);
    bin = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) bin[i] = s.charCodeAt(i);
  }
  const stream = new Blob([bin as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

// One copy of each binary, inflated once and shared by every worker that uses it.
const binaries = new Map<string, Promise<ArrayBuffer>>();
const binary = (id: string) => { let b = binaries.get(id); if (!b) { b = embedded(id); binaries.set(id, b); b.catch(() => binaries.delete(id)); } return b; };
// Compiled once: a pool of readers then starts in a fraction of a second each.
const compiled = new Map<string, Promise<WebAssembly.Module | null>>();
const compiledFor = (id: string) => {
  let m = compiled.get(id);
  if (!m) { m = binary(id).then(b => WebAssembly.compile(b)).catch(() => null); compiled.set(id, m); }
  return m;
};

class Client {
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private seq = 0;
  private waiting = new Map<number, {resolve: (v: any) => void; reject: (e: Error) => void; progress?: (p: Progress) => void}>();
  /** Busy with a request (the pool hands out idle readers first). */
  busy = false;

  constructor(private src: string, private wasmId: string, private label: string, private precompile = false) {}

  get started() { return !!this.ready; }

  /** Stop the worker and give its memory back (it starts again on the next request). */
  stop() {
    this.worker?.terminate();
    this.worker = null;
    this.ready = null;
    for (const h of this.waiting.values()) h.reject(new DOMException('Cancelled', 'AbortError'));
    this.waiting.clear();
  }

  private start(onProgress?: (p: Progress) => void): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      onProgress?.({stage: `Starting ${this.label}`});
      const module = this.precompile ? await compiledFor(this.wasmId) : null;
      const wasm = module ? null : await binary(this.wasmId);
      const url = URL.createObjectURL(new Blob([this.src], {type: 'text/javascript'}));
      const w = new Worker(url);
      URL.revokeObjectURL(url);
      w.onmessage = e => {
        const m = e.data;
        const h = this.waiting.get(m.id);
        if (!h) return;
        if (m.type === 'progress') { h.progress?.(m); return; }
        this.waiting.delete(m.id);
        if (m.type === 'error') h.reject(new Error(m.message)); else h.resolve(m);
      };
      w.onerror = e => {
        for (const h of this.waiting.values()) h.reject(new Error(e.message || `${this.label} stopped`));
        this.waiting.clear();
      };
      this.worker = w;
      if (module) {
        try {
          await this.send('init', {module});
          return;
        } catch {
          // A compiled module could not be handed over (older browsers): send the bytes instead.
          if (this.worker !== w) throw new DOMException('Cancelled', 'AbortError');
        }
      }
      // The worker needs its own copy: the bytes are kept for a restart after Cancel.
      await this.send('init', {wasm: (wasm ?? await binary(this.wasmId)).slice(0)});
    })();
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  private send(type: string, payload: object, progress?: (p: Progress) => void, transfer: Transferable[] = []): Promise<any> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, {resolve, reject, progress});
      try {
        this.worker!.postMessage({id, type, ...payload}, transfer);
      } catch (e) {
        this.waiting.delete(id);
        reject(e as Error);
      }
    });
  }

  /** Run a request; `signal` cancels it (the worker is stopped and started again next time). */
  async call(type: string, payload: object, opts: {progress?: (p: Progress) => void; signal?: AbortSignal; transfer?: Transferable[]} = {}): Promise<any> {
    await this.start(opts.progress);
    if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const job = this.send(type, payload, opts.progress, opts.transfer);
    if (!opts.signal) return job;
    return new Promise((resolve, reject) => {
      const stop = () => this.stop();
      opts.signal!.addEventListener('abort', stop, {once: true});
      job.then(resolve, reject).finally(() => opts.signal!.removeEventListener('abort', stop));
    });
  }
}

/** occt-import-js: reads STEP with part names and colours. Several readers can run at once. */
const readers: Client[] = [];
/** How many STEP files can be read at the same time (each reader is a worker with its own memory). */
export const READERS = (() => {
  const nav = typeof navigator === 'undefined' ? null : navigator as Navigator & {deviceMemory?: number};
  const cores = nav?.hardwareConcurrency ?? 4, mem = nav?.deviceMemory ?? 8;
  return cores >= 8 && mem >= 8 ? 3 : cores >= 4 && mem >= 4 ? 2 : 1;
})();
/** The bytes a set of readers can work on at once before the rest wait (memory). */
export const READ_BUDGET = (() => {
  const mem = (typeof navigator === 'undefined' ? 8 : (navigator as Navigator & {deviceMemory?: number}).deviceMemory) ?? 8;
  return (mem >= 8 ? 40 : 16) * 1048576;
})();
function reader(): Client {
  const idle = readers.find(r => !r.busy && r.started) ?? readers.find(r => !r.busy);
  if (idle) return idle;
  const r = new Client(importWorkerSrc, 'wasm-occt-import', 'the STEP reader', true);
  readers.push(r);
  return r;
}
/** Files above this size leave the reader restarted afterwards: its memory only grows. */
const RESTART_AFTER = 8 * 1048576;
/** replicad + OpenCascade: exact solids, distances and STEP export. */
export const cadKernel = new Client(cadWorkerSrc, 'wasm-occt-cad', 'OpenCascade');

export interface ImportedMesh {name: string; color: string | null; positions: Float32Array; indices: Uint32Array}

/** A node of the file's assembly structure: its name, the meshes it holds directly, its children. */
export interface StepTreeNode {name: string; meshes: number[]; children: StepTreeNode[]}

export interface StepResult {meshes: ImportedMesh[]; rootName: string; tree?: StepTreeNode}

/** Files from this size up are worth sharing out between readers. */
export const SPLIT_MIN = 1.5 * 1048576;

/**
 * Read one big file with several readers: one shares the file out (each piece has the whole
 * structure and some of the solids), each reads a piece, and the results are put back together.
 * Null when the file can't be shared out, or the pieces don't fit back together (then it is read whole).
 */
async function readShared(file: Blob, parts: number, opts: {progress?: (p: Progress) => void; signal?: AbortSignal}): Promise<StepResult | null> {
  const a = reader();
  a.busy = true;
  let plan: {pieces: ArrayBuffer[] | null; size: number; roots: number};
  try {
    plan = await a.call('split', {file, parts}, opts);
  } finally {
    a.busy = false;
  }
  if (!plan.pieces || plan.pieces.length < 2) return null;
  const k = plan.pieces.length;
  let told = false;
  const progress = (p: Progress) => { if (!told && p.stage === 'Reading and meshing') { told = true; opts.progress?.({stage: 'Reading and meshing', parallel: k}); } };
  const used: Client[] = [];
  try {
    const results: StepResult[] = await Promise.all(plan.pieces.map(buf => {
      const r = reader();
      r.busy = true;
      used.push(r);
      const absolute = plan.roots === 1 && plan.size > 1 ? plan.size * 0.001 : undefined;
      return r.call('step', {bytes: buf, absolute}, {progress, signal: opts.signal, transfer: [buf]})
        .finally(() => { r.busy = false; });
    }));
    if (results.some(r => !r.meshes.length || !r.tree)) return null;
    const merged = mergeResults(results.map(r => ({root: r.tree!, meshes: r.meshes})));
    if (!merged) return null;
    return {meshes: merged.meshes, rootName: results[0].rootName, tree: merged.root};
  } catch (e) {
    if (opts.signal?.aborted || (e instanceof DOMException && e.name === 'AbortError')) throw e;
    for (const r of used) r.stop();
    return null; // read it whole instead
  } finally {
    if (file.size > RESTART_AFTER) for (const r of used) if (!r.busy) r.stop();
  }
}

/**
 * Read a STEP file (a File is read by the worker itself; bytes are copied over). `share` lets a
 * big file be read by that many readers at once.
 */
export async function readStep(src: ArrayBuffer | Blob, opts: {progress?: (p: Progress) => void; signal?: AbortSignal; share?: number} = {}): Promise<StepResult> {
  if (src instanceof Blob && (opts.share ?? 0) > 1 && src.size >= SPLIT_MIN) {
    const r = await readShared(src, opts.share!, opts);
    if (r) return r;
  }
  const r = reader();
  r.busy = true;
  const size = src instanceof Blob ? src.size : src.byteLength;
  try {
    if (src instanceof Blob) return await r.call('step', {file: src}, opts);
    const copy = src.slice(0);
    return await r.call('step', {bytes: copy}, {...opts, transfer: [copy]});
  } catch (e) {
    // Out of memory and the like leave the module unusable: start afresh next time.
    if (!(e instanceof DOMException && e.name === 'AbortError')) r.stop();
    const m = String((e as Error)?.message ?? e);
    if (/memory|OOM|Aborted\(/i.test(m)) throw new Error('The STEP reader ran out of memory on this file. Import it on its own, or close other tabs and retry.');
    throw e;
  } finally {
    if (size > RESTART_AFTER && r.started) r.stop();
    r.busy = false;
  }
}
