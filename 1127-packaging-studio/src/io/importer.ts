// Importing your own files: STL (units chosen on import), STEP (one part, or a sub-assembly that
// keeps the file's part names, colours and structure) and .dps projects. Several files go into one
// queue with a row each (stage, progress, Cancel, Retry); STEP files are read side by side by a
// small pool of readers. Originals and meshes are stored in the browser (IndexedDB) and go into
// .dps files.
import {effect, signal} from '@preact/signals';
import type {Assembly, Part, Vec3} from '../app/types';
import {addParts, importing, loadProject, notify, parts, preview, selection, settingsNow} from '../app/store';
import {COMPONENT_COLORS, uid} from '../app/sample';
import {assetVersion, cachePutMany, registerMesh} from '../app/library';
import {placeNew} from '../app/layout';
import {centreIndexed, encodeMesh, meshFrom, weld} from './meshbin';
import {parseStl} from './stl';
import {READERS, READ_BUDGET, SPLIT_MIN, readStep, type Progress, type StepTreeNode} from '../cad/occt';
import {addRecent, readDps} from './dps';

export type Placement = 'beside' | 'origin' | 'centre' | 'floor';
export type StlUnit = 'mm' | 'in' | 'm';
const UNIT_SCALE: Record<StlUnit, number> = {mm: 1, in: 25.4, m: 1000};

export interface ImportOptions {placement: Placement; unit?: StlUnit; assembly?: boolean; role?: Part['role']}

/** One file in the import queue. */
export interface ImportItem {
  id: string;
  file: File;
  format: 'stl' | 'step';
  state: 'waiting' | 'running' | 'done' | 'error' | 'cancelled';
  progress?: Progress;
  started?: number;
  /** When the reader started on the file itself (after starting up). */
  reading?: number;
  ended?: number;
  error?: string;
  /** Readers working on this file at once (a big file shared out between them). */
  parallel?: number;
  /** What it added, e.g. "21 parts · 4 assemblies". */
  result?: string;
  /** The message shown when this is the only file. */
  toast?: string;
  count?: number;
}
/** Files waiting for their options (one set for all of them), or being imported. */
export interface ImportBatch {phase: 'options' | 'running'; items: ImportItem[]; opts?: ImportOptions; folded?: boolean}
export const importBatch = signal<ImportBatch | null>(null);
// While files are still coming in, bodies are drafts: one full build once the last file is in,
// not one per file (each can take seconds with many imported parts).
effect(() => {
  const b = importBatch.value;
  const on = !!b && b.phase === 'running' && b.items.some(x => x.state === 'running' || x.state === 'waiting');
  if (on !== importing.peek()) importing.value = on;
});
const aborts = new Map<string, AbortController>();

/** Seconds per MB the reader takes on this machine (measured on each STEP file; a first guess). */
export const readRate = signal(1.15);
/** Seconds to start a reader the first time. */
export const STARTUP_S = 3;

export const formatOf = (name: string): 'stl' | 'step' | 'dps' | null => {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  return ext === 'stl' ? 'stl' : ext === 'step' || ext === 'stp' ? 'step' : ext === 'dps' ? 'dps' : null;
};

const sameFile = (a: File, b: File) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

/** Start importing dropped or chosen files: a project opens at once; models ask for options first. */
export async function importFiles(files: File[]) {
  const bad: File[] = [], dps: File[] = [], models: File[] = [];
  for (const f of files) {
    const k = formatOf(f.name);
    (k === null ? bad : k === 'dps' ? dps : models).push(f);
  }
  if (bad.length) {
    notify(bad.length === 1 ? `${bad[0].name}: only STEP, STP, STL and .dps files can be opened`
      : `${bad.length} files left out (${bad.map(f => f.name).slice(0, 3).join(', ')}${bad.length > 3 ? '…' : ''}): only STEP, STP, STL and .dps files can be opened`);
  }
  if (dps.length) {
    await openDpsFile(dps[0]);
    if (dps.length > 1) notify(`Opened ${dps[0].name}. One project opens at a time; open the others from the menu.`);
  }
  if (!models.length) return;
  const big = models.filter(f => f.size > 100 * 1048576);
  if (big.length) notify(`${big.map(f => f.name).join(', ')}: over 100 MB; large files take a while and use a lot of memory`);
  const b = importBatch.peek();
  const fresh = models.filter(f => !b?.items.some(x => sameFile(x.file, f) && (x.state === 'waiting' || x.state === 'running')))
    .map(f => ({id: uid('imp'), file: f, format: formatOf(f.name) as 'stl' | 'step', state: 'waiting' as const}));
  if (!fresh.length) return;
  if (b?.phase === 'options') {
    importBatch.value = {...b, items: [...b.items, ...fresh]};
  } else if (b?.phase === 'running' && b.items.some(x => x.state === 'waiting' || x.state === 'running')) {
    // Joins the queue with the options already chosen.
    importBatch.value = {...b, items: [...b.items, ...fresh], folded: false};
    pump();
  } else {
    importBatch.value = {phase: 'options', items: fresh};
  }
}

/** One file (kept for callers and tests). */
export const importFile = (file: File) => importFiles([file]);

export async function openDpsFile(file: File) {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const {project, view} = await readDps(bytes);
    loadProject(project, view);
    void addRecent(project, bytes, file.name);
    notify(`Opened ${project.name}`);
  } catch (e) {
    notify(String((e as Error)?.message ?? e));
  }
}

const update = (id: string, p: Partial<ImportItem>) => {
  const b = importBatch.peek();
  const i = b ? b.items.findIndex(x => x.id === id) : -1;
  if (!b || i < 0) return;
  const items = b.items.slice();
  items[i] = {...items[i], ...p};
  importBatch.value = {...b, items};
};

/** Leave a file out before the import starts. */
export function removeItem(id: string) {
  const b = importBatch.peek();
  if (!b) return;
  const items = b.items.filter(x => x.id !== id);
  importBatch.value = items.length ? {...b, items} : null;
}

/** Stop everything still to do and close (parts already added stay). */
export function cancelImport() {
  for (const a of aborts.values()) a.abort();
  aborts.clear();
  importBatch.value = null;
}

/** Stop one file. */
export function cancelItem(id: string) {
  aborts.get(id)?.abort();
  aborts.delete(id);
  const it = importBatch.peek()?.items.find(x => x.id === id);
  if (it && (it.state === 'waiting' || it.state === 'running')) update(id, {state: 'cancelled', ended: performance.now(), progress: undefined});
  pump();
}

/** Try a failed or cancelled file again. */
export function retryItem(id: string) {
  update(id, {state: 'waiting', error: undefined, progress: undefined, started: undefined, reading: undefined, ended: undefined});
  pump();
}

/** Close the finished list. */
export function closeImport() {
  if (importBatch.peek()?.items.some(x => x.state === 'running' || x.state === 'waiting')) return;
  importBatch.value = null;
}

export function foldImport(folded: boolean) {
  const b = importBatch.peek();
  if (b) importBatch.value = {...b, folded};
}

/** Start the queue with these options. */
export function runImport(opts: ImportOptions) {
  const b = importBatch.peek();
  if (!b || b.phase !== 'options') return;
  autoSel = null;
  importBatch.value = {...b, phase: 'running', opts};
  pump();
}

/** Start what can start: STEP files side by side (within the readers and memory), STL one at a time. */
function pump() {
  const b = importBatch.peek();
  if (!b || b.phase !== 'running') return;
  const running = b.items.filter(x => x.state === 'running');
  let steps = running.filter(x => x.format === 'step').reduce((t, x) => t + (x.parallel ?? 1), 0);
  let bytes = running.filter(x => x.format === 'step').reduce((t, x) => t + x.file.size, 0);
  let stl = running.some(x => x.format === 'stl');
  for (const it of b.items) {
    if (it.state !== 'waiting') continue;
    if (it.format === 'stl') {
      if (stl) continue;
      stl = true;
    } else {
      if (steps >= READERS || (steps > 0 && bytes + it.file.size > READ_BUDGET)) continue;
      steps++;
      bytes += it.file.size;
    }
    void run(it.id);
  }
  const now = importBatch.peek();
  if (now && !now.items.some(x => x.state === 'running' || x.state === 'waiting')) finish();
}

function finish() {
  const b = importBatch.peek();
  if (!b) return;
  const done = b.items.filter(x => x.state === 'done');
  if (b.items.some(x => x.state === 'error')) return; // stays open with the reasons and Retry
  importBatch.value = null;
  if (done.length === 1 && b.items.length === 1) notify(done[0].toast!);
  else if (done.length) notify(`Imported ${done.length} files · ${done.reduce((t, x) => t + (x.count ?? 0), 0)} parts`);
}

async function run(id: string) {
  const b = importBatch.peek()!;
  const it = b.items.find(x => x.id === id)!;
  const opts = b.opts!;
  const ac = new AbortController();
  aborts.set(id, ac);
  update(id, {state: 'running', started: performance.now(), reading: undefined, ended: undefined, error: undefined, parallel: undefined,
    progress: {stage: 'Reading the file'}});
  const progress = (p: Progress) => {
    if (ac.signal.aborted) return;
    const extra: Partial<ImportItem> = {};
    if (p.stage === 'Reading and meshing' && !importBatch.peek()?.items.find(x => x.id === id)?.reading) extra.reading = performance.now();
    update(id, {progress: p, ...extra});
  };
  try {
    const out = it.format === 'stl' ? await importStl(it.file, opts, ac.signal, progress) : await importStep(it.file, opts, ac.signal, progress, id);
    if (ac.signal.aborted) return;
    update(id, {state: 'done', ended: performance.now(), progress: undefined, ...out});
  } catch (e) {
    if (!(ac.signal.aborted || (e as Error)?.name === 'AbortError')) update(id, {state: 'error', ended: performance.now(), progress: undefined, error: String((e as Error)?.message ?? e)});
  } finally {
    if (aborts.get(id) === ac) aborts.delete(id);
    pump();
  }
}

// ---------- helpers ----------

/** Let the page draw and respond (not throttled like timers in a background tab). */
const yieldNow = (): Promise<void> => {
  const s = (globalThis as {scheduler?: {yield?: () => Promise<void>}}).scheduler;
  if (s?.yield) return s.yield();
  return new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
};
/** Yields when the current slice of work has taken a frame or so. */
function slicer() {
  let last = performance.now();
  return async () => { if (performance.now() - last > 12) { await yieldNow(); last = performance.now(); } };
}
const aborted = () => new DOMException('Cancelled', 'AbortError');

/** Parts are added when no drag is under way (a drag ends by writing back the parts it started with). */
function whenIdle(): Promise<void> {
  if (!preview.peek()) return Promise.resolve();
  return new Promise(resolve => {
    let off: (() => void) | undefined;
    off = effect(() => { if (!preview.value) { queueMicrotask(() => off?.()); resolve(); } });
  });
}

/** Where to put an imported model (or assembly) whose bounds in file coordinates are lo..hi. */
function offsetFor(placement: Placement, lo: Vec3, hi: Vec3): Vec3 {
  const c = lo.map((v, i) => (v + hi[i]) / 2) as Vec3;
  const size = hi.map((v, i) => v - lo[i]) as Vec3;
  switch (placement) {
    case 'origin': return [0, 0, 0];
    case 'centre': return [-c[0], -c[1], -c[2]];
    case 'floor': return [-c[0], -c[1], -lo[2]];
    default: {
      const at = placeNew(parts.value, size, settingsNow.value.clearance);
      return [at[0] - c[0], at[1] - c[1], at[2] - c[2]];
    }
  }
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** The same product placed several times: same name, triangle count and size. */
const protoOf = (name: string, tris: number, size: Vec3) => `${name}|${tris}|${size.map(v => v.toFixed(2)).join('x')}`;
/** A quick fingerprint of a centred mesh: equal for copies of a part placed the same way round. */
function shapeKey(positions: Float32Array, indices: Uint32Array) {
  let h = 2166136261 >>> 0;
  const step = Math.max(3, Math.floor(positions.length / 3 / 97) * 3);
  for (let i = 0; i < positions.length; i += step) for (let k = 0; k < 3; k++) h = Math.imul(h ^ Math.round(positions[i + k] * 100), 16777619) >>> 0;
  return `${positions.length}:${indices.length}:${h.toString(36)}`;
}

/** The parts first selected by this batch: later files add to them while the user hasn't picked others. */
let autoSel: string[] | null = null;
function land(made: Part[], asms: Assembly[], label: string) {
  const cur = selection.peek();
  const keep = autoSel !== null && !(cur.length === autoSel.length && cur.every(x => autoSel!.includes(x)));
  addParts(made, label, asms);
  if (keep) selection.value = cur;
  else autoSel = selection.value = [...(autoSel ?? []), ...made.map(p => p.id)];
}

// ---------- formats ----------

type Out = Pick<ImportItem, 'result' | 'toast' | 'count'>;

async function importStl(file: File, opts: ImportOptions, signal: AbortSignal, progress: (p: Progress) => void): Promise<Out> {
  const buf = await file.arrayBuffer();
  const unit = opts.unit ?? 'mm';
  const role = opts.role ?? 'component';
  const raw = parseStl(buf);
  progress({stage: `Welding ${(raw.length / 9).toLocaleString()} triangles`});
  await yieldNow();
  const w = weld(raw, UNIT_SCALE[unit]);
  if (signal.aborted) throw aborted();
  const fileId = uid('f');
  const assetId = 'file:' + fileId + ':0';
  const m = meshFrom(w.positions, w.indices);
  registerMesh(assetId, m);
  await cachePutMany([[assetId, encodeMesh(w.positions, w.indices)], ['file:' + fileId, buf]]);
  await whenIdle();
  if (signal.aborted) throw aborted();
  const lo = w.center.map((c, i) => c - m.size[i] / 2) as Vec3, hi = w.center.map((c, i) => c + m.size[i] / 2) as Vec3;
  const off = offsetFor(opts.placement, lo, hi);
  const base = file.name.replace(/\.[^.]+$/, '');
  const p: Part = {
    id: uid(), name: base, role, color: COMPONENT_COLORS[parts.value.length % COMPONENT_COLORS.length],
    shape: {type: 'mesh', params: {x: r3(m.size[0]), y: r3(m.size[1]), z: r3(m.size[2])}, asset: assetId},
    position: w.center.map((v, i) => r3(v + off[i])) as Vec3, rotation: [0, 0, 0],
    source: {kind: 'file', fileId, fileName: file.name, format: 'stl', unit, center: w.center.map(r3) as Vec3},
    ...(role === 'body' ? {fit: 'off' as const} : {})
  };
  land([p], [], 'import ' + file.name);
  const dims = `${p.shape.params.x} × ${p.shape.params.y} × ${p.shape.params.z} mm`;
  return {count: 1, result: dims, toast: `Imported ${p.name} · ${dims}`};
}

async function importStep(file: File, opts: ImportOptions, signal: AbortSignal, progress: (p: Progress) => void, id: string): Promise<Out> {
  // The worker reads the file itself; the original is also kept (for .dps files and exact STEP export).
  const original = file.arrayBuffer().catch(() => null);
  // A big file on its own is shared out between the readers (other files waiting get them otherwise).
  const others = importBatch.peek()?.items.some(x => x.id !== id && x.format === 'step' && (x.state === 'running' || x.state === 'waiting'));
  const share = !others && READERS > 1 && file.size >= SPLIT_MIN ? READERS : 0;
  if (share) update(id, {parallel: share});
  const res = await readStep(file, {signal, progress, share});
  if (signal.aborted) throw aborted();
  const it = importBatch.peek()?.items.find(x => x.id === id);
  if (it?.reading && !share && file.size > 256 * 1024) {
    const rate = (performance.now() - it.reading) / 1000 / (file.size / 1048576);
    readRate.value = Math.min(20, Math.max(0.05, readRate.peek() * 0.4 + rate * 0.6));
  }
  const role = opts.role ?? 'component';
  const base = file.name.replace(/\.[^.]+$/, '');
  const color = COMPONENT_COLORS[parts.value.length % COMPONENT_COLORS.length];
  const keep = res.meshes.map((m, i) => [m, i] as const).filter(([m]) => m.indices.length);
  const meshes = keep.map(([m]) => m);
  if (!meshes.length) throw new Error('The STEP file has no solids to show.');
  const filtered = new Map(keep.map(([, i], k) => [i, k])); // file mesh index → index in `meshes`
  const groups = opts.assembly ? meshes.map((m, i) => ({list: [m], index: i as number | undefined})) : [{list: meshes, index: undefined}];
  const total = groups.length;
  progress({stage: 'Adding parts', done: 0, total});
  const tick = slicer();
  const pieces: {name: string; color: string; assetId: string; center: Vec3; size: Vec3; tris: number; index?: number}[] = [];
  const fileId = uid('f');
  const entries: [string, ArrayBuffer][] = [];
  const shared = new Map<string, {assetId: string; size: Vec3}>(); // copies of a part share one mesh
  let lastShown = performance.now();
  for (const [gi, g] of groups.entries()) {
    // One part from several meshes: join them.
    const n = g.list.reduce((t, m) => t + m.positions.length, 0), k = g.list.reduce((t, m) => t + m.indices.length, 0);
    const P = new Float32Array(n), I = new Uint32Array(k);
    let po = 0, io = 0;
    for (const m of g.list) {
      P.set(m.positions, po);
      for (let t = 0; t < m.indices.length; t++) I[io + t] = m.indices[t] + po / 3;
      po += m.positions.length; io += m.indices.length;
    }
    const c = centreIndexed(P, I);
    const first = g.list[0];
    const name = (opts.assembly ? first.name : res.rootName || (g.list.length === 1 ? first.name : '')) || base + (opts.assembly ? ' ' + ((g.index ?? 0) + 1) : '');
    const key = opts.assembly ? name + '|' + shapeKey(c.positions, c.indices) : '';
    let mesh = key ? shared.get(key) : undefined;
    if (!mesh) {
      const assetId = 'file:' + fileId + ':' + gi;
      const md = meshFrom(c.positions, c.indices);
      registerMesh(assetId, md, false);
      entries.push([assetId, encodeMesh(c.positions, c.indices)]);
      mesh = {assetId, size: md.size};
      if (key) shared.set(key, mesh);
    }
    pieces.push({name, color: first.color ?? color, assetId: mesh.assetId, center: c.center, size: mesh.size, tris: c.indices.length / 3, index: g.index});
    if (signal.aborted) throw aborted();
    if (performance.now() - lastShown > 100) { progress({stage: 'Adding parts', done: gi + 1, total}); lastShown = performance.now(); }
    await tick();
  }
  assetVersion.value++;
  progress({stage: 'Saving', done: total, total});
  const orig = await original;
  if (orig) entries.push(['file:' + fileId, orig]);
  await cachePutMany(entries);
  await whenIdle();
  if (signal.aborted) throw aborted();

  const lo = [0, 1, 2].map(i => Math.min(...pieces.map(p => p.center[i] - p.size[i] / 2))) as Vec3;
  const hi = [0, 1, 2].map(i => Math.max(...pieces.map(p => p.center[i] + p.size[i] / 2))) as Vec3;
  const off = offsetFor(opts.placement, lo, hi);
  // A sub-assembly keeps the file's structure: one assembly per assembly node, nested.
  const asms: Assembly[] = [];
  const asmOf = new Map<number, string>(); // index in `meshes` → assembly id
  if (opts.assembly && pieces.length > 1 && role === 'component') {
    const isAsm = (n: StepTreeNode) => n.children.length > 0 || n.meshes.length > 1;
    const walk = (n: StepTreeNode, parent?: string) => {
      if (!isAsm(n)) { for (const m of n.meshes) if (parent && filtered.has(m)) asmOf.set(filtered.get(m)!, parent); return; }
      const a: Assembly = {id: uid('a'), name: n.name || base, fileName: file.name, ...(parent ? {parent} : {})};
      asms.push(a);
      for (const m of n.meshes) if (filtered.has(m)) asmOf.set(filtered.get(m)!, a.id);
      for (const c of n.children) walk(c, a.id);
    };
    let top = res.tree;
    // An unnamed document root around a single assembly: start at that assembly.
    while (top && !top.name && !top.meshes.length && top.children.length === 1 && isAsm(top.children[0])) top = top.children[0];
    if (top) walk(top);
    else asms.push({id: uid('a'), name: res.rootName || base, fileName: file.name});
    for (let k = 0; k < pieces.length; k++) if (!asmOf.has(k) && asms[0]) asmOf.set(k, asms[0].id);
  }
  const made: Part[] = pieces.map((p, i) => ({
    id: uid(), name: p.name, role, color: p.color,
    shape: {type: 'mesh', params: {x: r3(p.size[0]), y: r3(p.size[1]), z: r3(p.size[2])}, asset: p.assetId},
    position: p.center.map((v, k) => r3(v + off[k])) as Vec3, rotation: [0, 0, 0],
    source: {kind: 'file', fileId, fileName: file.name, format: 'step', index: p.index, center: p.center.map(r3) as Vec3,
      ...(opts.assembly ? {proto: protoOf(p.name, p.tris, p.size)} : {})},
    ...(role === 'body' ? {fit: 'off' as const} : {}),
    ...(asmOf.has(i) ? {assembly: asmOf.get(i)} : {})
  }));
  land(made, asms, made.length > 1 ? `import ${made.length} parts from ${file.name}` : 'import ' + file.name);
  const one = made[0];
  const result = made.length > 1 ? `${made.length} parts${asms.length ? ` · ${asms.length} ${asms.length === 1 ? 'assembly' : 'assemblies'}` : ''}` : `${one.shape.params.x} × ${one.shape.params.y} × ${one.shape.params.z} mm`;
  return {
    count: made.length, result,
    toast: made.length > 1 ? `Imported ${made.length} parts from ${file.name}` : `Imported ${one.name} · ${result}`
  };
}
