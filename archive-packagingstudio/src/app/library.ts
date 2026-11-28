// step.parts library (https://www.step.parts, MIT): search the public API, download a part's GLB
// preview mesh (millimetres), and keep downloaded meshes in IndexedDB so projects reopen offline.
// Only the library needs a network connection; everything else in the app works offline.
import {effect, signal} from '@preact/signals';
import type {Part, StepPartsSource} from './types';
import {parseGlb, type ParsedGlb} from './glb';
import {decodeMesh, type MeshData} from '../io/meshbin';
import {hasAsset, registerAsset} from '../shapes/library';
import {project} from './store';

export const API = 'https://api.step.parts/v1';

export interface LibraryItem {
  id: string;
  name: string;
  description?: string;
  category?: string;
  family?: string;
  tags?: string[];
  standard?: string;
  attributes?: Record<string, string>;
  stepUrl: string;
  glbUrl: string;
  pngUrl?: string;
  pageUrl?: string;
  byteSize?: number;
  sha256?: string;
}

export interface Facet {value: string; count: number}

export interface SearchResult {
  items: LibraryItem[];
  page: number;
  total: number;
  hasNextPage: boolean;
  categories: Facet[];
  partCount?: number;
}

export async function searchParts(q: string, category: string | null, page: number, signal?: AbortSignal): Promise<SearchResult> {
  const u = new URL(API + '/parts');
  if (q.trim()) u.searchParams.set('q', q.trim());
  if (category) u.searchParams.set('category', category);
  u.searchParams.set('page', String(page));
  u.searchParams.set('pageSize', '24');
  const r = await fetch(u.toString(), {signal});
  if (!r.ok) throw new Error(`step.parts answered ${r.status}`);
  const j = await r.json();
  return {
    items: (j.items ?? []) as LibraryItem[], page: j.page ?? page, total: j.total ?? 0, hasNextPage: !!j.hasNextPage,
    categories: (j.facets?.categories ?? []) as Facet[], partCount: j.catalog?.partCount
  };
}

export const sourceOf = (it: LibraryItem): StepPartsSource => ({
  kind: 'step.parts', id: it.id, name: it.name, category: it.category, stepUrl: it.stepUrl, glbUrl: it.glbUrl,
  pngUrl: it.pngUrl, pageUrl: it.pageUrl, sha256: it.sha256, byteSize: it.byteSize
});

/** Asset id for a library item's mesh (the GLB url carries a content hash, so it changes with the file). */
export const assetIdOf = (src: {id: string; glbUrl: string}) => 'stepparts:' + src.id + ':' + (src.glbUrl.match(/-([0-9a-f]{12})[0-9a-f]*\.glb/)?.[1] ?? '');

// ---------- mesh cache (IndexedDB) ----------
const DB = __STORE_NS__;
const STORE = 'assets';
function openDb(): Promise<IDBDatabase | null> {
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null); // storage can be unavailable; meshes are then downloaded again when needed
    }
  });
}
/** A stored entry, or null. */
export async function cacheGet(id: string): Promise<ArrayBuffer | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const req = db.transaction(STORE).objectStore(STORE).get(id);
      req.onsuccess = () => resolve((req.result as ArrayBuffer | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}
/** Several entries in one transaction (an import of hundreds of meshes). */
export async function cachePutMany(entries: [string, ArrayBuffer][]): Promise<void> {
  if (!entries.length) return;
  const db = await openDb();
  if (!db) return;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      for (const [id, data] of entries) store.put(data, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch { resolve(); /* best effort */ }
  });
}

export async function cachePut(id: string, data: ArrayBuffer): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(data, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch { resolve(); /* best effort */ }
  });
}

/** Increases whenever a mesh finishes loading (the viewport and bounds re-read their geometry). */
export const assetVersion = signal(0);
/** Mesh ids that could not be loaded (offline, or blocked), with the reason. */
export const assetErrors = signal<Record<string, string>>({});
const loading = new Map<string, Promise<ParsedGlb>>();

/** Download (or read from cache) and parse a mesh. */
export function loadMesh(assetId: string, url: string): Promise<ParsedGlb> {
  let p = loading.get(assetId);
  if (!p) {
    p = (async () => {
      let data = await cacheGet(assetId);
      if (!data) {
        const r = await fetch(url);
        if (!r.ok) throw new Error(`download failed (${r.status})`);
        data = await r.arrayBuffer();
        void cachePut(assetId, data);
      }
      return parseGlb(data);
    })();
    loading.set(assetId, p);
    p.catch(() => loading.delete(assetId));
  }
  return p;
}

/** Make a loaded mesh available to the shape library (display, bounds, volume). */
export function registerMesh(assetId: string, g: {geometry: ParsedGlb['geometry']; volume: number}, bump = true) {
  if (hasAsset(assetId)) return;
  registerAsset(assetId, {geometry: g.geometry, volume: g.volume});
  if (bump) assetVersion.value++;
}

/** Read a stored mesh of an imported file (see io/meshbin.ts). */
export async function loadStoredMesh(assetId: string): Promise<MeshData> {
  const data = await cacheGet(assetId);
  if (!data) throw new Error('the imported file is not stored in this browser; open the .dps file it was saved in');
  return decodeMesh(data);
}

let started = false;
/** Load the meshes of imported parts in every variant (from cache, or downloaded again). */
export function startAssetLoading() {
  if (started) return;
  started = true;
  effect(() => {
    const wanted = new Map<string, Part>();
    for (const v of project.value.variants) for (const p of v.parts) {
      if (p.shape.type === 'mesh' && p.shape.asset && p.source && !hasAsset(p.shape.asset)) wanted.set(p.shape.asset, p);
    }
    for (const [id, p] of wanted) {
      const src = p.source!;
      const job = src.kind === 'file' ? loadStoredMesh(id) : loadMesh(id, src.glbUrl);
      job.then(g => registerMesh(id, g), e => {
        assetErrors.value = {...assetErrors.value, [id]: String(e?.message ?? e)};
      });
    }
  });
}
