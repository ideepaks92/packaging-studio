// Live fit-check results for what is on screen, and the issue picked in the Issues list.
// The checks run in slices of about 10 ms: small projects finish in the first slice (so results
// are there at once), large ones carry on between frames and never block the page. A newer
// arrangement restarts the run; measurements already made are cached, so little is lost.
import {computed, effect, signal} from '@preact/signals';
import {candidates, checkUnitsNow, conflicts, displayParts, hiddenSet, pairRulesNow, preview, settingsNow} from './store';
import {derived, surfaceKey} from './derive';
import {checkSteps, pairKey, pairSig, type CheckResult, type SurfaceMesh} from '../checks/live';
import {GENERATED} from '../shapes/library';

/** Generated surfaces that match what is on screen. A surface built for an earlier arrangement
 * is not checked against (it would report parts outside while the new one is on its way). */
const surfaceMeshes = computed(() => {
  const out: Record<string, SurfaceMesh> = {};
  const parts = displayParts.value, settings = settingsNow.value;
  const d = derived.value;
  // While dragging, the last surface is close enough (a draft for the new position follows).
  const dragging = !!preview.value;
  for (const b of parts) {
    const r = d[b.id];
    if (!r?.enc || b.role !== 'body') continue;
    if (!dragging && r.key !== surfaceKey(b, parts, settings)) continue;
    out[b.id] = {key: r.quality + ':' + r.key, positions: r.enc.positions, indices: r.enc.indices};
  }
  return out;
});

const EMPTY: CheckResult = {issues: [], status: new Map(), minWall: null, count: 0, passed: 0, ms: 0};
/** Checks on the active variant (the latest finished run). Hidden body options are not checked. */
export const checks = signal<CheckResult>(EMPTY);
/** A run is in progress: `checks` is from an earlier arrangement. */
export const checking = signal(false);

const SLICE_MS = 10;
let current: Generator<void, CheckResult> | null = null;
let total = 0;

function slice(run: Generator<void, CheckResult>) {
  if (run !== current) return;
  const t0 = performance.now();
  try {
    for (;;) {
      const r = run.next();
      if (r.done) {
        current = null;
        checks.value = {...r.value, ms: total + (performance.now() - t0)};
        if (checking.peek()) checking.value = false;
        return;
      }
      if (performance.now() - t0 > SLICE_MS) break;
    }
  } catch (e) {
    console.warn('live checks failed', e);
    current = null;
    checks.value = EMPTY;
    checking.value = false;
    return;
  }
  total += performance.now() - t0;
  if (!checking.peek()) checking.value = true;
  setTimeout(() => slice(run), 0);
}

effect(() => {
  const hid = hiddenSet.value;
  const skip = new Set(candidates.value.filter(p => hid.has(p.id)).map(p => p.id));
  const parts = displayParts.value;
  // While dragging, generated bodies keep their last results (their surface follows every move).
  const carry = preview.value ? {bodies: new Set(parts.filter(p => p.role === 'body' && GENERATED.has(p.shape.type)).map(p => p.id)), from: checks.peek()} : undefined;
  const run = checkSteps(parts, settingsNow.value, surfaceMeshes.value, skip, checkUnitsNow.value, carry?.bodies.size ? carry : undefined, pairRulesNow.value);
  current = run;
  total = 0;
  slice(run);
});

/**
 * Component pairs closer than their clearance, as shown in the figures and the parts list: the
 * box-based pairs (store conflicts, at once while moving), less those with an imported mesh that
 * the live checks have measured on the real shapes, in this same arrangement, and found clear (a
 * mesh's box can be far bigger than the part: a round watch's angled buttons).
 */
export const clearanceWarnings = computed(() => {
  const box = conflicts.value;
  const cleared = checks.value.cleared;
  if (!box.length || !cleared?.size) return box;
  const byId = new Map(displayParts.value.map(p => [p.id, p]));
  return box.filter(c => {
    const a = byId.get(c.a), b = byId.get(c.b);
    if (!a || !b || (a.shape.type !== 'mesh' && b.shape.type !== 'mesh')) return true;
    return cleared.get(pairKey(a.id, b.id)) !== pairSig(a, b, c.need);
  });
});
export const clearanceWarningIds = computed(() => new Set(clearanceWarnings.value.flatMap(c => [c.a, c.b])));

/** The issue shown with a leader line (its id), or null. */
export const pickedIssue = signal<string | null>(null);
