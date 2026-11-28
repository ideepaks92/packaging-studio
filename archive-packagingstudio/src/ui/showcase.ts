// Pictures and figures for the home page, made live from the 10-part phone example (never from
// the project on screen): its bodies are built in the worker, then drawn by a viewport of its own
// that is never shown, and taken as pictures. Done once per session, when the home page opens.
// (The pictures of the studio itself are fixed ones, in src/assets/home, taken by build/capture-home.mjs.)
import {signal} from '@preact/signals';
import * as THREE from 'three';
import type {Part, Project, Variant} from '../app/types';
import {phoneProject} from '../app/sample';
import {applyAutoFit} from '../app/layout';
import {settingsFor} from '../app/rules';
import {encloseAsync} from '../app/derive';
import type {Enclosure} from '../app/enclosure';
import {variantStats, type VariantStats} from '../app/stats';
import {GENERATED, shapeVolume} from '../shapes/library';
import {Viewport, type Surface} from '../viewport/Viewport';
import {darkTheme} from '../app/store';
import {vpRef} from './viewportRef';

export type Kind = 'box' | 'wrap' | 'organic' | 'pebble';
export interface BodyFigures {kind: Kind; name: string; volume: number; size: [number, number, number]}
export interface Showcase {
  project: Project;
  parts: string;
  bodies: BodyFigures[];
  issue: {url: string; text: string; need: number; gap: number; mark: {x: number; y: number} | null};
  variants: {name: string; url: string; stats: VariantStats}[];
  best: string | null;
  boxVolume: number;
}

export const showcase = signal<Showcase | null>(null);
export const showcaseError = signal('');
let started = false;

const KIND_OF = (p: Part): Kind | null => (p.shape.type === 'cuboid' ? 'box' : p.shape.type === 'wrap' || p.shape.type === 'organic' || p.shape.type === 'pebble' ? p.shape.type : null);
const frame = () => new Promise<void>(r => requestAnimationFrame(() => r()));

/** Start making the pictures (once). */
export function startShowcase() {
  if (started) return;
  started = true;
  make().catch(e => { showcaseError.value = String((e as Error)?.message ?? e); started = false; });
}

async function make() {
  const raw = phoneProject();
  const project: Project = {...raw, variants: raw.variants.map(v => ({...v, parts: applyAutoFit(v.parts, settingsFor(raw, v))}))};
  const [base, , slim] = project.variants;
  // Bodies: all four for the baseline, the shrink wrap for the others.
  const encs = new Map<string, Enclosure | null>();
  const want: [Variant, Part][] = [];
  for (const v of project.variants) for (const b of v.parts) if (b.role === 'body' && GENERATED.has(b.shape.type) && (v === base || b.shape.type === 'wrap')) want.push([v, b]);
  await Promise.all(want.map(async ([v, b]) => encs.set(b.id, await encloseAsync(b, v.parts, settingsFor(project, v)))));
  const surf = (b: Part): Surface | undefined => {
    const e = encs.get(b.id);
    return e ? {key: 'home:' + b.id, positions: e.positions, normals: e.normals, indices: e.indices} : undefined;
  };
  const surfaces: Record<string, Surface> = {};
  for (const v of project.variants) for (const b of v.parts) { const x = surf(b); if (x) surfaces[b.id] = x; }
  const only = (v: Variant, kind: Kind | null) => new Set(v.parts.filter(p => p.role === 'body' && KIND_OF(p) !== kind).map(p => p.id));
  const stats = project.variants.map(v => variantStats(project, v, only(v, 'wrap'), b => encs.get(b.id) ?? null));
  const ok = stats.filter(r => r.pass && r.outerVolume !== null);
  const best = ok.length ? ok.reduce((a, b) => (b.outerVolume! < a.outerVolume! ? b : a)).variantId : null;

  // A viewport of its own, off screen.
  const host = document.createElement('div');
  const cube = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-20000px;top:0;width:800px;height:600px;pointer-events:none;';
  cube.style.cssText = 'position:fixed;left:-20000px;top:0;width:104px;height:104px;';
  document.body.append(host, cube);
  const vp = new Viewport(host, cube);
  vp.setTheme(false);
  const url = async (c: HTMLCanvasElement) => URL.createObjectURL(await new Promise<Blob>((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('picture'))), 'image/png')));
  const shoot = async (o: {v: Variant; hidden: Set<string>; w: number; h: number; dir: THREE.Vector3; ortho?: boolean; opacity?: number; fitIds?: string[]; fitBox?: THREE.Box3; fail?: string[]; pad?: number}) => {
    host.style.width = o.w + 'px';
    host.style.height = o.h + 'px';
    vp.refreshSize();
    vp.sync(o.v.parts, o.hidden, surfaces, {});
    vp.setBodyOpacity(o.opacity ?? 0.2);
    vp.setProjection(o.ortho ? 'orthographic' : 'perspective');
    vp.setHighlight([], null, new Set(), new Set(o.fail ?? []));
    vp.animateTo({dir: o.dir}, 1);
    const box = o.fitBox ?? vp.bounds(o.fitIds);
    if (box && o.pad) box.expandByScalar(o.pad);
    vp.fit(box, 1);
    vp.flushEdges();
    await frame();
    return vp.capture({bg: null, grid: false, scale: 2, clean: !o.fail});
  };
  const back = new THREE.Vector3(0.42, 0.82, 0.4).normalize();
  try {
    const comps = new Set(base.parts.filter(p => p.role === 'body').map(p => p.id));
    const parts = await url(await shoot({v: base, hidden: comps, w: 560, h: 620, dir: back}));
    const bodies: BodyFigures[] = (['box', 'wrap', 'organic', 'pebble'] as Kind[]).map(kind => {
      const b = base.parts.find(p => p.role === 'body' && KIND_OF(p) === kind)!;
      const e = encs.get(b.id);
      const size = (e ? [0, 1, 2].map(i => e.box.max[i] - e.box.min[i]) : [b.shape.params.x, b.shape.params.y, b.shape.params.z]) as [number, number, number];
      return {kind, name: b.name, volume: e ? e.volume : shapeVolume(b.shape), size};
    });
    // The slim config's issue, from the side and close up on the top edge of the coil, where it
    // comes nearest the battery: both in red.
    const issue = stats[2].checks?.issues[0];
    const pair = issue ? [issue.a, issue.b].filter(Boolean) as string[] : [];
    const coil = slim.parts.find(p => p.name === 'Charging coil');
    const cz = coil ? coil.position[2] + coil.shape.params.d / 2 : 84;
    const issueUrl = await url(await shoot({v: slim, hidden: only(slim, 'wrap'), w: 640, h: 420, dir: new THREE.Vector3(1, 0.001, 0.0001).normalize(), ortho: true,
      opacity: 0.18, fitBox: new THREE.Box3(new THREE.Vector3(-1, -4, cz - 6), new THREE.Vector3(1, 4, cz + 2)), fail: pair}));
    // Where the gap is in that picture (0–1 across and down), for the marker drawn over it.
    const battery = slim.parts.find(p => p.name === 'Battery');
    let mark: Showcase['issue']['mark'] = null;
    if (coil && battery) {
      const r = host.getBoundingClientRect();
      const y = (battery.position[1] + battery.shape.params.y / 2 + coil.position[1] - coil.shape.params.h / 2) / 2;
      const s = vp.screenOf([0, y, cz - 4]);
      if (s) mark = {x: (s.x - r.left) / r.width, y: (s.y - r.top) / r.height};
    }
    const variants: Showcase['variants'] = [];
    for (const [i, v] of project.variants.entries()) {
      variants.push({name: v.name, stats: stats[i], url: await url(await shoot({v, hidden: only(v, 'wrap'), w: 300, h: 340, dir: back, opacity: 0.3}))});
    }
    showcase.value = {
      project, parts, bodies,
      issue: {url: issueUrl, text: issue?.text ?? '', need: issue?.need ?? 0, gap: issue?.gap ?? 0, mark},
      variants, best, boxVolume: bodies[0].volume
    };
  } finally {
    vp.dispose();
    host.remove();
    cube.remove();
    // Edge colours are shared by every view: put the app's back.
    vpRef.current?.setTheme(darkTheme.peek());
  }
}
