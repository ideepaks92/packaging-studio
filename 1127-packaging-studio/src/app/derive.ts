// Generated bodies (organic, shrink wrap, pebble): rebuilt whenever the components change, in a web worker
// when the browser allows one, otherwise on the main thread between frames. Drafts while dragging,
// full quality once the drag ends. Results are kept per body in `derived`.
import {effect, signal} from '@preact/signals';
import type {Part} from './types';
import {generateEnclosure, setMeshLookup, type Enclosure, type EnclosureStyle, type EnclosureJob, type MeshArrays, type Quality} from './enclosure';
import workerSource from 'virtual:enclosure-worker';
import {displayParts, hiddenSet, importing, preview, settingsNow} from './store';
import {enclosureInputs} from './rules';
import {assetVersion} from './library';
import type {Settings} from './types';
import {GENERATED, hasAsset, meshArrays, shapeVolume} from '../shapes/library';

export interface Derived {key: string; quality: Quality; enc: Enclosure | null}
/** Latest generated surface per body id. */
export const derived = signal<Record<string, Derived>>({});
/** Bodies still waiting for (or being given) their first or updated surface. */
export const deriving = signal<string[]>([]);

interface Job extends EnclosureJob {bodyId: string; key: string; rank: number; done?: (enc: Enclosure | null) => void}

let worker: Worker | null = null;
/** Where surfaces are being built: a web worker, or the main thread if workers are unavailable. */
export const engineMode = () => (worker ? 'worker' : 'main');
let nextId = 1;
/** Meshes the worker already has (it keeps their distance grids). */
let sent = new Set<string>();
const pending = new Map<string, Job>();
let busy: (Job & {id: number}) | null = null;

function startWorker() {
  try {
    const url = URL.createObjectURL(new Blob([workerSource], {type: 'text/javascript'}));
    worker = new Worker(url);
    worker.onmessage = e => {
      const {id, enc} = e.data as {id: number; enc: Enclosure | null};
      if (busy && busy.id === id) finish(busy, enc);
    };
    worker.onerror = () => {
      // Workers can be blocked (some file:// setups); fall back to the main thread.
      worker?.terminate();
      worker = null;
      sent = new Set();
      if (busy) { const job = busy; busy = null; pending.set(job.bodyId, pending.get(job.bodyId) ?? job); }
      pump();
    };
  } catch {
    worker = null;
  }
}

function refreshDeriving() {
  // Bodies built for elsewhere (the home page's example) don't count.
  const ids = [...pending.values(), ...(busy ? [busy] : [])].filter(j => !j.done).map(j => j.bodyId);
  if (ids.join() !== deriving.peek().join()) deriving.value = ids;
}

function finish(job: Job, enc: Enclosure | null) {
  busy = null;
  if (job.done) { job.done(enc); refreshDeriving(); pump(); return; }
  // The body may have been deleted (an option not kept) while it was being built.
  if (displayParts.peek().some(p => p.id === job.bodyId)) {
    derived.value = {...derived.peek(), [job.bodyId]: {key: job.key, quality: job.quality, enc}};
  }
  refreshDeriving();
  pump();
}

function pump() {
  if (busy || !pending.size) { refreshDeriving(); return; }
  // Visible bodies and drafts first.
  const job = [...pending.values()].sort((a, b) => a.rank - b.rank)[0];
  pending.delete(job.bodyId);
  const run = {...job, id: nextId++};
  busy = run;
  refreshDeriving();
  if (worker) {
    const {bodyId: _b, key: _k, rank: _r, done: _d, ...msg} = run;
    // Imported meshes the worker hasn't seen: their triangles, once (it builds a distance grid).
    const meshes: Record<string, MeshArrays> = {};
    for (const c of run.comps) {
      const a = c.shape.type === 'mesh' ? c.shape.asset : undefined;
      if (!a || sent.has(a)) continue;
      const m = meshArrays(a);
      if (!m) continue;
      meshes[a] = {positions: m.positions.slice(), indices: m.indices ? m.indices.slice() : null};
      sent.add(a);
    }
    worker.postMessage(Object.keys(meshes).length ? {...msg, meshes} : msg);
  } else {
    setTimeout(() => {
      let enc: Enclosure | null = null;
      try { enc = generateEnclosure(run.style, run.comps, run.settings, run.params, run.quality, run.startAt); } catch { enc = null; }
      if (busy === run) finish(run, enc);
    }, 0);
  }
}

const paramsOf = (b: Part) => (b.shape.type === 'organic' ? {blend: b.shape.params.blend} : b.shape.type === 'wrap' ? {span: b.shape.params.span} : {soft: b.shape.params.soft});

/** The key a body's surface must match to be current. */
export function surfaceKey(b: Part, parts: Part[], settings: Settings = settingsNow.peek()): string {
  const inp = enclosureInputs(b, parts, settings);
  // An imported mesh counts once its triangles are here (the body then follows its real shape).
  const comps = inp.comps.map(c => [c.shape.type, c.shape.params, c.position, c.rotation, c.inflate ?? 0, ...(c.shape.type === 'mesh' ? [c.shape.asset ?? '', hasAsset(c.shape.asset)] : [])]);
  return `${b.shape.type}|${JSON.stringify(paramsOf(b))}|${inp.settings.clearance}|${inp.settings.wall}|${JSON.stringify(comps)}`;
}

/** Build a generated body now, on this thread (Compare uses it for variants not on screen). */
const direct = new Map<string, Enclosure | null>();
export function encloseNow(b: Part, parts: Part[], settings: Settings): Enclosure | null {
  const key = surfaceKey(b, parts, settings);
  if (direct.has(key)) return direct.get(key)!;
  const inp = enclosureInputs(b, parts, settings);
  let e: Enclosure | null = null;
  try { e = inp.comps.length ? generateEnclosure(b.shape.type as EnclosureStyle, inp.comps, inp.settings, paramsOf(b), 'draft') : null; } catch { e = null; }
  if (direct.size > 40) direct.clear();
  direct.set(key, e);
  return e;
}

let extra = 0;
/**
 * Build a body at full quality for something other than the project on screen (the home page's
 * example), in the worker after the project's own bodies.
 */
export function encloseAsync(b: Part, parts: Part[], settings: Settings): Promise<Enclosure | null> {
  const inp = enclosureInputs(b, parts, settings);
  if (!inp.comps.length) return Promise.resolve(null);
  return new Promise(done => {
    const id = 'x:' + ++extra;
    pending.set(id, {
      bodyId: id, key: '', rank: 5, style: b.shape.type as EnclosureStyle, comps: inp.comps, settings: inp.settings, params: paramsOf(b),
      quality: 'full', startAt: 0, done
    });
    pump();
  });
}

let started = false;
/** Start following the model. Called once by the app. */
export function startDeriving() {
  if (started) return;
  started = true;
  if (typeof Worker !== 'undefined') startWorker();
  setMeshLookup(meshArrays);
  effect(() => {
    const parts = displayParts.value;
    const settings = settingsNow.value;
    const dragging = !!preview.value;
    const quick = dragging || importing.value;
    const hid = hiddenSet.value;
    void assetVersion.value; // a mesh that has just loaded changes what the body is built around
    const have = derived.peek();
    const ids = new Set(parts.map(p => p.id));
    for (const [id, j] of [...pending]) if (!ids.has(id) && !j.done) pending.delete(id);
    for (const b of parts) {
      if (b.role !== 'body' || !GENERATED.has(b.shape.type)) continue;
      const key = surfaceKey(b, parts, settings);
      const cur = have[b.id];
      const quality: Quality = quick ? 'draft' : 'full';
      if (cur && cur.key === key && (cur.quality === 'full' || quality === 'draft')) { pending.delete(b.id); continue; }
      const hiddenBody = hid.has(b.id);
      if (dragging && hiddenBody && cur) continue; // hidden options catch up after the drag
      const inp = enclosureInputs(b, parts, settings);
      if (!inp.comps.length) { pending.delete(b.id); continue; }
      pending.set(b.id, {
        bodyId: b.id, key, rank: (hiddenBody ? 2 : 0) + (quality === 'full' ? 1 : 0),
        style: b.shape.type as EnclosureStyle, comps: inp.comps, settings: inp.settings, params: paramsOf(b), quality,
        startAt: dragging && cur?.enc ? cur.enc.fallback : 0
      });
    }
    pump();
  });
}

/** Size and volume of a body, from its generated surface where it has one. */
export function bodyStats(b: Part, box?: {min: number[]; max: number[]}, parts?: Part[]): {
  size: [number, number, number] | null; volume: number | null; minGap?: number; fallback?: number; ok?: boolean;
  /** The surface was built for an earlier arrangement (a newer one is on its way). */
  stale?: boolean;
} {
  if (GENERATED.has(b.shape.type)) {
    const r = derived.value[b.id];
    const d = r?.enc;
    if (!d) return {size: null, volume: null};
    const stale = parts ? r.key !== surfaceKey(b, parts) : false;
    return {size: [0, 1, 2].map(i => d.box.max[i] - d.box.min[i]) as [number, number, number], volume: d.volume, minGap: d.minGap, fallback: d.fallback, ok: d.ok, stale};
  }
  return {size: box ? [0, 1, 2].map(i => box.max[i] - box.min[i]) as [number, number, number] : null, volume: shapeVolume(b.shape)};
}
