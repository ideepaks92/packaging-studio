// Design review for a variant (from the shapes on screen), and the actions its notes offer:
// show the parts, apply the fix, try the fix in a new variant, set a note aside.
import {computed, signal} from '@preact/signals';
import type {Part, Project, Variant, Vec3} from '../app/types';
import {
  activeVariant, commit, duplicateVariant, hidden, hiddenSet, notify, parts, prefs, project, selection, settingsNow, unitsNow, updatePart, variantOf
} from '../app/store';
import {derived, encloseNow} from '../app/derive';
import {settingsFor} from '../app/rules';
import {mainBodyOf, variantStats, type VariantStats} from '../app/stats';
import {worldBox} from '../app/layout';
import {GENERATED, shapeVolume} from '../shapes/library';
import {reviewVariant, type Fix, type Note, type Review} from '../app/review';
import type {CheckResult} from '../checks/live';
import {unitMap} from '../app/assemblies';
import type {Enclosure} from '../app/enclosure';
import {focusSelection} from './ContextMenu';
import {len, unitName} from './units';

/** Which tab the right panel shows. */
export const sideTab = signal<'props' | 'review'>('props');

const L = (mm: number, places?: number) => `${len(mm, places ?? (prefs.value.units === 'in' ? 2 : Math.abs(mm) >= 10 ? 0 : 1))} ${unitName()}`;
const M = (g: number) => (prefs.value.units === 'in' ? `${(g / 28.35).toFixed(1)} oz` : g >= 1000 ? `${(g / 1000).toFixed(2)} kg` : `${Math.round(g)} g`);

/** The review of one variant. `encOf` gives a generated body's surface. */
export function reviewOf(p: Project, v: Variant, hid: Set<string>, encOf: (b: Part) => Enclosure | null, stats: VariantStats): Review {
  const body = mainBodyOf(v.parts, hid);
  const enc = body && GENERATED.has(body.shape.type) ? encOf(body) : null;
  const bodyBox = body ? (GENERATED.has(body.shape.type) ? (enc ? {min: enc.box.min, max: enc.box.max} : null) : worldBox(body)) : null;
  const options = body?.group ? v.parts.filter(x => x.role === 'body' && x.group === body.group && x.id !== body.id).map(x => ({
    type: x.shape.type, name: x.name, volume: GENERATED.has(x.shape.type) ? encOf(x)?.volume ?? null : shapeVolume(x.shape)
  })) : [];
  return reviewVariant({
    parts: v.parts, body, bodyBox, settings: settingsFor(p, v), packing: stats.packing, outerVolume: stats.outerVolume, innerVolume: stats.innerVolume,
    options, surface: enc?.positions ?? null, units: unitMap(v.parts, v.assemblies), L, M
  });
}

const NO_CHECKS: CheckResult = {issues: [], status: new Map(), minWall: null, count: 0, passed: 0, ms: 0};

/** The active variant's review (live). */
export const review = computed<Review>(() => {
  const p = project.value;
  const v = activeVariant.value;
  void prefs.value.units;
  const hid = hiddenSet.value;
  const s = settingsNow.value;
  const d = derived.value;
  void s;
  // The surfaces already built (the latest one, even while a newer one is on its way). Options
  // not built yet are left out rather than built here.
  const encOf = (b: Part) => d[b.id]?.enc ?? null;
  const stats = variantStats(p, v, hid, encOf, NO_CHECKS);
  return reviewOf(p, v, hid, encOf, stats);
});

/** Notes still open (not set aside) in the active variant. */
export const openNotes = computed(() => {
  const gone = new Set(activeVariant.value.reviewDismissed ?? []);
  return review.value.notes.filter(n => !gone.has(n.id));
});
/** How many notes want attention (important + consider). */
export const reviewCount = computed(() => openNotes.value.filter(n => n.level === 'important' || n.level === 'consider').length);

export function showNote(n: Note) {
  if (!n.parts?.length) return;
  selection.value = [...n.parts];
  focusSelection.run();
}

export function applyFix(f: Fix) {
  if (f.kind === 'radius') {
    updatePart(f.body, 'round edges', p => { p.shape.params.r = f.r; });
  } else if (f.kind === 'wall') {
    commit('change wall thickness', d => { d.settings.wall = f.wall; });
  } else {
    // A part in a sub-assembly that moves as one takes its assembly with it.
    const units = unitsNow.peek();
    const u = units.get(f.part);
    const ids = u ? parts.peek().filter(p => units.get(p.id) === u).map(p => p.id) : [f.part];
    const one = parts.peek().find(p => p.id === f.part);
    const L1 = Math.hypot(...f.delta) || 1;
    commit(f.label.toLowerCase(), d => {
      for (const p of variantOf(d).parts) if (ids.includes(p.id)) p.position = p.position.map((x, i) => Math.round((x + f.delta[i]) * 1000) / 1000) as Vec3;
    }, undefined, {push: {id: ids.length === 1 ? ids[0] : ids, dir: f.delta.map(x => x / L1) as Vec3, from: ids.length === 1 ? one?.position ?? null : null}});
  }
  notify('Done: ' + f.label);
}

/** Copy the variant and apply the fix there, to compare the two. */
export function tryAsVariant(f: Fix) {
  const from = activeVariant.peek().name;
  duplicateVariant();
  applyFix(f);
  notify(`${activeVariant.peek().name}: ${f.label} (${from} unchanged) · compare them in Compare`);
}

export function dismissNote(id: string, back = false) {
  commit(back ? 'restore review note' : 'set aside review note', d => {
    const v = variantOf(d);
    const set = new Set(v.reviewDismissed ?? []);
    if (back) set.delete(id); else set.add(id);
    v.reviewDismissed = [...set];
    if (!v.reviewDismissed.length) delete v.reviewDismissed;
  });
}

/** Reviews of every variant (Compare): counts by level and the first notes needing attention. */
export function reviewCounts(p: Project, v: Variant, stats: VariantStats, encOf: (b: Part) => Enclosure | null) {
  const hid = new Set(hidden.peek()[v.id] ?? []);
  const r = reviewOf(p, v, hid, encOf, stats);
  const gone = new Set(v.reviewDismissed ?? []);
  const open = r.notes.filter(n => !gone.has(n.id));
  return {
    important: open.filter(n => n.level === 'important').length,
    consider: open.filter(n => n.level === 'consider').length,
    ideas: open.filter(n => n.level === 'idea').length,
    good: open.filter(n => n.level === 'good').length,
    top: open.filter(n => n.level === 'important' || n.level === 'consider').slice(0, 4).map(n => n.title),
    summary: r.summary
  };
}

/** A variant's open notes, for the JSON report. */
export function reviewNotes(p: Project, v: Variant, stats: VariantStats) {
  const s = settingsFor(p, v);
  const active = v.id === activeVariant.peek().id;
  const encOf = (b: Part) => (active ? derived.peek()[b.id]?.enc ?? null : null) ?? (GENERATED.has(b.shape.type) ? encloseNow(b, v.parts, s) : null);
  const gone = new Set(v.reviewDismissed ?? []);
  return reviewOf(p, v, new Set(hidden.peek()[v.id] ?? []), encOf, stats).notes.filter(n => !gone.has(n.id))
    .map(n => ({level: n.level, area: n.area, title: n.title, detail: n.detail}));
}
