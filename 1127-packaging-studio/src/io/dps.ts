// Project files (.dps): a ZIP of project.json plus every imported mesh and original file, so a
// project reopens exactly on another machine, offline. Also the Recent projects list.
import {strFromU8, strToU8, unzipSync, zipSync} from 'fflate';
import type {Project, ViewState} from '../app/types';
import {cacheGet, cachePut} from '../app/library';

export const DPS_FORMAT = 'design-packaging-studio';

const enc = (s: string) => encodeURIComponent(s);
const dec = (s: string) => decodeURIComponent(s);

/** Asset ids (meshes) and stored original files used anywhere in the project. */
function usedAssets(p: Project): {assets: Set<string>; files: Set<string>} {
  const assets = new Set<string>(), files = new Set<string>();
  for (const v of p.variants) for (const part of v.parts) {
    if (part.shape.type === 'mesh' && part.shape.asset) assets.add(part.shape.asset);
    if (part.source?.kind === 'file') files.add(part.source.fileId);
  }
  return {assets, files};
}

export async function buildDps(project: Project, view: ViewState): Promise<{data: Uint8Array; missing: string[]}> {
  const files: Record<string, Uint8Array> = {};
  const missing: string[] = [];
  const {assets, files: originals} = usedAssets(project);
  for (const id of assets) {
    const d = await cacheGet(id);
    if (d) files['assets/' + enc(id)] = new Uint8Array(d); else missing.push(id);
  }
  for (const id of originals) {
    const d = await cacheGet('file:' + id);
    if (d) files['files/' + enc(id)] = new Uint8Array(d); else missing.push('file:' + id);
  }
  files['project.json'] = strToU8(JSON.stringify({format: DPS_FORMAT, version: __VERSION__, saved: new Date().toISOString(), project, view}, null, 1));
  return {data: zipSync(files, {level: 6}), missing};
}

export async function readDps(bytes: Uint8Array): Promise<{project: Project; view: ViewState}> {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch {
    throw new Error('This is not a Design Packaging Studio project file.');
  }
  const json = entries['project.json'];
  if (!json) throw new Error('The file has no project.json.');
  const data = JSON.parse(strFromU8(json));
  if (data.format !== DPS_FORMAT || data.project?.schema !== 1 || !Array.isArray(data.project.variants) || !data.project.variants.length) {
    throw new Error('The project file is from an unknown version.');
  }
  // Put the meshes and original files back in this browser's store before the project loads.
  for (const [name, d] of Object.entries(entries)) {
    const buf = d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) as ArrayBuffer;
    if (name.startsWith('assets/')) await cachePut(dec(name.slice(7)), buf);
    else if (name.startsWith('files/')) await cachePut('file:' + dec(name.slice(6)), buf);
  }
  return {project: data.project, view: {hidden: data.view?.hidden ?? {}}};
}

// ---------- recent projects ----------
const RECENT = __STORE_NS__ + '.recent.v1';
export interface RecentEntry {key: string; name: string; saved: string; parts: number; variants: number; file?: string}

export function listRecent(): RecentEntry[] {
  try { return JSON.parse(localStorage.getItem(RECENT) || '[]'); } catch { return []; }
}

/** Remember a project (its .dps bytes are kept in the browser store). */
export async function addRecent(project: Project, data: Uint8Array, file?: string) {
  const key = 'recent:' + project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60) + ':' + (file ?? '');
  await cachePut(key, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
  const entry: RecentEntry = {key, name: project.name, saved: new Date().toISOString(), parts: project.variants.reduce((t, v) => t + v.parts.length, 0), variants: project.variants.length, file};
  const list = [entry, ...listRecent().filter(e => e.key !== key)].slice(0, 8);
  try { localStorage.setItem(RECENT, JSON.stringify(list)); } catch { /* storage full or blocked */ }
}

export async function openRecent(key: string): Promise<{project: Project; view: ViewState}> {
  const d = await cacheGet(key);
  if (!d) throw new Error('That project is no longer stored in this browser.');
  return readDps(new Uint8Array(d));
}

export function forgetRecent(key: string) {
  try { localStorage.setItem(RECENT, JSON.stringify(listRecent().filter(e => e.key !== key))); } catch { /* ignore */ }
}

/** Ask for a file (resolves null if the dialog is closed). */
/** Several files at once (an empty list when cancelled). */
export function pickFiles(accept: string): Promise<File[]> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = true;
    input.style.display = 'none';
    input.setAttribute('data-testid', 'file-input');
    document.body.appendChild(input);
    input.addEventListener('change', () => { resolve([...(input.files ?? [])]); input.remove(); }, {once: true});
    input.addEventListener('cancel', () => { resolve([]); input.remove(); }, {once: true});
    input.click();
  });
}

export function pickFile(accept: string): Promise<File | null> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    input.setAttribute('data-testid', 'file-input');
    document.body.appendChild(input);
    input.addEventListener('change', () => { resolve(input.files?.[0] ?? null); input.remove(); }, {once: true});
    input.addEventListener('cancel', () => { resolve(null); input.remove(); }, {once: true});
    input.click();
  });
}
