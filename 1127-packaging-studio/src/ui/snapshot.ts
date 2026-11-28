// Snapshots of the 3D view: exactly what it shows now (camera, orientation, zoom, projection and
// section), without the selection or the move handle, drawn at twice the screen resolution, with
// an optional caption strip and axes. Copy it to the clipboard, download it, or take the same view
// of every variant (a ZIP of PNGs, or the pictures for the study report).
import {signal} from '@preact/signals';
import {zipSync} from 'fflate';
import {DEFAULT_SNAPSHOT, type SnapshotPrefs, type Variant} from '../app/types';
import {activeVariant, darkTheme, displayParts, hiddenSet, notify, prefs, project, selection, switchVariant} from '../app/store';
import {deriving} from '../app/derive';
import {GENERATED} from '../shapes/library';
import {download, safeName} from '../io/export';
import {LOGO_SVG} from './logoMark';
import {len, unitName} from './units';
import {vpRef} from './viewportRef';
import type {Viewport, ViewName} from '../viewport/Viewport';

export const VIEW_LABEL: Record<ViewName, string> = {
  front: 'Front', back: 'Back', left: 'Left', right: 'Right', top: 'Top', bottom: 'Bottom', iso: 'Isometric', dimetric: 'Dimetric'
};

/** The snapshot choices (kept with the preferences). */
export const snapOptions = (): SnapshotPrefs => ({...DEFAULT_SNAPSHOT, ...prefs.value.snapshot});
export function setSnapOptions(o: Partial<SnapshotPrefs>) { prefs.value = {...prefs.value, snapshot: {...snapOptions(), ...o}}; }

/** Pictures of every variant being taken: how far along, for the dialog and the report. */
export const snapping = signal<{done: number; total: number; name: string} | null>(null);

export interface Caption {title: string; detail: string}

/** "Isometric view · Orthographic", or "Custom view · Perspective" after orbiting freely. */
export function viewText(vp: Viewport): string {
  const v = vp.viewName();
  return `${v ? VIEW_LABEL[v] + ' view' : 'Custom view'} · ${vp.cameraInfo().type === 'orthographic' ? 'Orthographic' : 'Perspective'}`;
}

/** Caption for the view on screen: project and variant; view, projection, body size and date. */
export function captionNow(vp: Viewport): Caption {
  const hid = hiddenSet.peek();
  const bodies = displayParts.peek().filter(p => p.role === 'body' && !hid.has(p.id));
  const b = bodies.length ? vp.bounds(bodies.map(p => p.id)) : null;
  const size = b ? `${bodies.length === 1 ? bodies[0].name + ' ' : ''}${[b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z].map(v => len(v)).join(' × ')} ${unitName()}` : '';
  const date = new Date().toLocaleDateString(undefined, {day: 'numeric', month: 'short', year: 'numeric'});
  return {title: `${project.peek().name} · ${activeVariant.peek().name}`, detail: [viewText(vp), size, date].filter(Boolean).join(' · ')};
}

const logo = typeof Image !== 'undefined' ? Object.assign(new Image(), {src: 'data:image/svg+xml,' + encodeURIComponent(LOGO_SVG)}) : null;
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

/** The axes as a small triad, bottom left: where X, Y and Z point in this view. */
function drawAxes(ctx: CanvasRenderingContext2D, axes: {x: number; y: number; z: number}[], k: number, bottom: number) {
  const L = 30 * k, ox = 22 * k + L, oy = bottom - 22 * k - L;
  const colors = ['#e5484d', '#30a46c', '#3e7bfa'];
  const order = [0, 1, 2].sort((a, b) => axes[a].z - axes[b].z); // farthest first
  ctx.save();
  ctx.lineCap = 'round';
  ctx.font = `600 ${11 * k}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const i of order) {
    const a = axes[i];
    const ex = ox + a.x * L, ey = oy + a.y * L;
    ctx.strokeStyle = colors[i];
    ctx.fillStyle = colors[i];
    ctx.lineWidth = 2 * k;
    if (Math.hypot(a.x, a.y) > 0.12) {
      ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(ex, ey); ctx.stroke();
    } else {
      ctx.beginPath(); ctx.arc(ox, oy, 3 * k, 0, Math.PI * 2); ctx.fill();
    }
    const lx = ox + a.x * (L + 9 * k), ly = oy + a.y * (L + 9 * k);
    ctx.fillText('XYZ'[i], Math.hypot(a.x, a.y) > 0.12 ? lx : ox + 8 * k * (i - 1), Math.hypot(a.x, a.y) > 0.12 ? ly : oy - 10 * k);
  }
  ctx.restore();
}

/** The picture with its axes and caption strip added, as chosen. */
export function compose(render: HTMLCanvasElement, o: SnapshotPrefs, caption: Caption | null, axes: {x: number; y: number; z: number}[] | null, k: number): HTMLCanvasElement {
  const strip = o.caption && caption ? Math.round(54 * k) : 0;
  const c = document.createElement('canvas');
  c.width = render.width;
  c.height = render.height + strip;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(render, 0, 0);
  if (o.axes && axes) drawAxes(ctx, axes, k, render.height);
  if (strip && caption) {
    const y0 = render.height;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, y0, c.width, strip);
    ctx.fillStyle = '#e3e6ea';
    ctx.fillRect(0, y0, c.width, Math.max(1, Math.round(k)));
    const pad = 18 * k;
    const right = 170 * k;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#16191d';
    ctx.font = `600 ${14 * k}px ${FONT}`;
    ctx.fillText(fit(ctx, caption.title, c.width - pad * 2 - right), pad, y0 + 23 * k);
    ctx.fillStyle = '#5f6873';
    ctx.font = `${11.5 * k}px ${FONT}`;
    ctx.fillText(fit(ctx, caption.detail, c.width - pad * 2 - right), pad, y0 + 41 * k);
    if (c.width > 420 * k) {
      ctx.textAlign = 'right';
      ctx.fillStyle = '#8a939e';
      ctx.font = `500 ${11 * k}px ${FONT}`;
      ctx.fillText('Design Packaging Studio', c.width - pad, y0 + 32 * k);
      const tw = ctx.measureText('Design Packaging Studio').width;
      if (logo?.complete && logo.naturalWidth) ctx.drawImage(logo, c.width - pad - tw - 24 * k, y0 + 17 * k, 19 * k, 19 * k);
      ctx.textAlign = 'left';
    }
  }
  return c;
}

function fit(ctx: CanvasRenderingContext2D, s: string, max: number) {
  if (ctx.measureText(s).width <= max) return s;
  let t = s;
  while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}

/**
 * The view on screen as a picture, at `scale` pixels per screen pixel. On a white background the
 * light-theme edge colours are used, so the picture reads the same in either theme.
 */
export function captureView(vp: Viewport, o: SnapshotPrefs = snapOptions(), caption: Caption | null = captionNow(vp), scale = 2): HTMLCanvasElement {
  vp.flushEdges();
  const relight = darkTheme.peek() && o.bg === 'white';
  if (relight) vp.setTheme(false);
  let r: HTMLCanvasElement;
  try {
    r = vp.capture({bg: o.bg === 'white' ? '#ffffff' : null, grid: o.grid, scale});
  } finally {
    if (relight) vp.setTheme(true);
  }
  const k = r.width / Math.max(1, vp.cssSize().w);
  return compose(r, o, caption, vp.axesOnScreen(), k);
}

const blobOf = (c: HTMLCanvasElement, type = 'image/png', q?: number) =>
  new Promise<Blob>((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('Could not encode the picture'))), type, q));

export const viewFileName = (variant = activeVariant.peek().name) => safeName(`${project.peek().name} - ${variant}`);

/** Copy the view to the clipboard (a download where the browser won't allow it). */
export async function copyView(): Promise<boolean> {
  const vp = vpRef.current;
  if (!vp) return false;
  const c = captureView(vp);
  const blob = blobOf(c);
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('no clipboard');
    // The promise goes straight in, so browsers that want the copy inside the click still allow it.
    await navigator.clipboard.write([new ClipboardItem({'image/png': blob})]);
    notify(`Copied the view: ${c.width} × ${c.height} px, ready to paste`);
    return true;
  } catch {
    download(new Uint8Array(await (await blob).arrayBuffer()), viewFileName() + '.png', 'image/png');
    notify("This browser doesn't allow pictures on the clipboard here, so the view was downloaded as a PNG instead");
    return false;
  }
}

/** Download the view as a PNG. */
export async function downloadView() {
  const vp = vpRef.current;
  if (!vp) return;
  const c = captureView(vp);
  download(new Uint8Array(await (await blobOf(c)).arrayBuffer()), viewFileName() + '.png', 'image/png');
  notify(`Downloaded ${viewFileName()}.png (${c.width} × ${c.height} px)`);
}

const frame = () => new Promise<void>(r => requestAnimationFrame(() => r()));
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** Until the bodies on screen have their current surfaces (or `ms` have gone by). */
async function bodiesReady(ms = 120000) {
  const t0 = performance.now();
  for (;;) {
    const hid = hiddenSet.peek();
    const shown = new Set(displayParts.peek().filter(p => p.role === 'body' && GENERATED.has(p.shape.type) && !hid.has(p.id)).map(p => p.id));
    if (!deriving.peek().some(id => shown.has(id))) break;
    if (performance.now() - t0 > ms) break;
    await wait(60);
  }
  await frame();
  await frame();
}

/**
 * The same view of every variant: each is shown in turn (its bodies built at full quality first)
 * and taken without moving the camera; the variant on screen and the selection come back after.
 */
export async function captureEachVariant(o: SnapshotPrefs, signal?: AbortSignal, scale = 2): Promise<{variant: Variant; canvas: HTMLCanvasElement}[]> {
  const vp = vpRef.current;
  if (!vp) return [];
  const start = activeVariant.peek().id;
  const sel = selection.peek();
  const list = project.peek().variants;
  const out: {variant: Variant; canvas: HTMLCanvasElement}[] = [];
  vp.lockView = true;
  try {
    for (let i = 0; i < list.length; i++) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const v = list[i];
      snapping.value = {done: i, total: list.length, name: v.name};
      if (activeVariant.peek().id !== v.id) switchVariant(v.id);
      await bodiesReady();
      out.push({variant: v, canvas: captureView(vp, o, captionNow(vp), scale)});
    }
  } finally {
    if (activeVariant.peek().id !== start) switchVariant(start);
    selection.value = sel;
    await frame();
    vp.lockView = false;
    snapping.value = null;
  }
  return out;
}

/** A PNG of every variant from this view: one ZIP (or one PNG when there is only one variant). */
export async function downloadEachVariant(signal?: AbortSignal) {
  const shots = await captureEachVariant(snapOptions(), signal);
  if (!shots.length) return;
  const files: Record<string, Uint8Array> = {};
  for (const s of shots) files[viewFileName(s.variant.name) + '.png'] = new Uint8Array(await (await blobOf(s.canvas)).arrayBuffer());
  const names = Object.keys(files);
  if (names.length === 1) download(files[names[0]], names[0], 'image/png');
  else download(zipSync(files, {level: 0}), safeName(project.peek().name) + ' views.zip', 'application/zip');
  notify(names.length === 1 ? `Downloaded ${names[0]}` : `Downloaded ${names.length} pictures, one per config, in ${safeName(project.peek().name)} views.zip`);
}

/** A canvas as JPEG bytes on white (for the PDF report). */
export async function jpegOf(c: HTMLCanvasElement, q = 0.9): Promise<{jpeg: Uint8Array; w: number; h: number}> {
  const flat = document.createElement('canvas');
  flat.width = c.width;
  flat.height = c.height;
  const ctx = flat.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, flat.width, flat.height);
  ctx.drawImage(c, 0, 0);
  return {jpeg: new Uint8Array(await (await blobOf(flat, 'image/jpeg', q)).arrayBuffer()), w: flat.width, h: flat.height};
}
