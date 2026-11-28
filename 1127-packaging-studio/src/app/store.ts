// Application state. Model edits go through commit() so they can be undone.
// View state (hidden parts, selection, hover) is kept outside undo history.
import {batch, computed, effect, signal} from '@preact/signals';
import type {Assembly, FitMode, Part, StepPartsSource, Prefs, Project, ShapeType, Vec3, Variant, ViewState} from './types';
import {DEFAULT_PREFS} from './types';
import {BODY_COLOR, BODY_COLORS, COMPONENT_COLORS, defaultHidden, emptyProject, phoneProject, sampleProject, uid} from './sample';
import {GENERATED, SHAPES, defaultParams, localSize} from '../shapes/library';
import {FITTABLE, applyAutoFit, applyPush, clearanceConflicts, componentsOutside, keepoutIntrusions, placeNew, unionBox, worldBox} from './layout';
import {settingsFor} from './rules';
import {asmPath, assemblyMatching, checkUnitMap, climbSelection, commonParent, containerOf, freshAsmName, indexAssemblies, moveInto, movedAlone, pruneAssemblies, unitMap} from './assemblies';
import {asmRef, gapText, indexPairRules, partRef, prunePairRules, rewriteRules, ruleWithin, selectionItems, type SelItem} from './pairRules';

const AUTOSAVE_KEY = __STORE_NS__ + '.autosave.v1';

export interface Bounds {min: [number, number, number]; max: [number, number, number]}

export interface Metrics {
  /** World-aligned bounds of all visible parts, or null when nothing is visible. */
  overall: Bounds | null;
  /** World-aligned bounds of every part, visible or not. */
  boxes: Record<string, Bounds>;
}

function loadAutosave(): {project: Project; view: ViewState; prefs: Prefs} | null {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data?.project?.schema !== 1 || !Array.isArray(data.project.variants) || !data.project.variants.length) return null;
    return {project: migrate(data.project), view: {hidden: data.view?.hidden ?? {}}, prefs: {...DEFAULT_PREFS, ...(data.prefs ?? {})}};
  } catch {
    return null;
  }
}

/**
 * Bring a project saved by an older build up to date. Bodies saved before v0.2 have no fit
 * mode; they are switched to Fit (if the shape can be fitted) so they follow the components.
 */
export function migrate(p: Project): Project {
  for (const v of p.variants) {
    // Before v1.6 configs were called variants: rename the names the app gave them (never typed ones).
    const auto = /^Variant ([A-Z]|copy)$/.exec(v.name);
    if (auto && !p.variants.some(o => o.name === 'Config ' + auto[1])) v.name = 'Config ' + auto[1];
    for (const part of v.parts) {
      if (part.role === 'body' && part.fit === undefined) part.fit = FITTABLE.has(part.shape.type) ? 'fit' : 'off';
    }
    // Before v1.0.1 a STEP sub-assembly came in as loose parts: group them by file again, so they
    // move as one unit and the gaps between them (designed together) are not checked.
    const loose = new Map<string, Part[]>();
    for (const part of v.parts) {
      const src = part.source;
      if (part.assembly || part.role !== 'component' || src?.kind !== 'file' || src.format !== 'step' || src.index === undefined) continue;
      const list = loose.get(src.fileId) ?? [];
      list.push(part);
      loose.set(src.fileId, list);
    }
    for (const list of loose.values()) {
      if (list.length < 2) continue;
      const src = list[0].source as {fileName: string};
      const a: Assembly = {id: uid('a'), name: src.fileName.replace(/\.[^.]+$/, ''), fileName: src.fileName};
      (v.assemblies ??= []).push(a);
      for (const part of list) part.assembly = a.id;
    }
    // Clearance rules from a file: only well-formed ones, and only refs to what is there.
    if (v.pairRules !== undefined) {
      const ok = Array.isArray(v.pairRules) ? v.pairRules.filter(r => r && typeof r.id === 'string' && Number.isFinite(r.gap) && r.gap >= 0 &&
        Array.isArray(r.items) && r.items.every(g => Array.isArray(g) && g.every(x => typeof x === 'string'))) : [];
      const pruned = prunePairRules(v.parts, v.assemblies, ok.length ? ok : undefined);
      if (pruned?.length) v.pairRules = pruned; else delete v.pairRules;
    }
  }
  return p;
}

/** Fit every fitted body in every variant. */
function fitAll(p: Project): Project {
  let changed = false;
  const variants = p.variants.map(v => {
    const parts = applyAutoFit(v.parts, settingsFor(p, v));
    if (parts !== v.parts) changed = true;
    return parts === v.parts ? v : {...v, parts};
  });
  return changed ? {...p, variants} : p;
}

const restored = loadAutosave();

const initial = fitAll(restored?.project ?? sampleProject());
export const project = signal<Project>(initial);
export const hidden = signal<Record<string, string[]>>(restored?.view.hidden ?? defaultHidden(initial));
export const prefs = signal<Prefs>(restored?.prefs ?? {...DEFAULT_PREFS});
const darkQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
/** The system appearance is dark. */
export const systemDark = signal(!!darkQuery?.matches);
const readSystem = () => { if (darkQuery && systemDark.peek() !== darkQuery.matches) systemDark.value = darkQuery.matches; };
darkQuery?.addEventListener?.('change', readSystem);
// Some browsers only report the change when the window comes back to the front.
if (typeof window !== 'undefined') { window.addEventListener('focus', readSystem); document.addEventListener('visibilitychange', readSystem); }
/** The dark theme is showing (chosen, or following a dark system appearance). */
export const darkTheme = computed(() => {
  const t = prefs.value.theme;
  if (t === 'system') readSystem();
  return t === 'dark' || (t === 'system' && systemDark.value);
});
/** Live parts while a drag is in progress (with pushes and fitted bodies), otherwise null. */
export const preview = signal<Part[] | null>(null);
/** Files are being imported (generated bodies stay drafts until the last one is in). */
export const importing = signal(false);
export const selection = signal<string[]>([]);
export const hovered = signal<string | null>(null);
export const renaming = signal<string | null>(null);
export interface ToastAction {label: string; run: () => void}
export const toast = signal<{text: string; id: number; actions?: ToastAction[]} | null>(null);
/** Perspective or orthographic view, kept with the preferences. */
export const projection = signal<'perspective' | 'orthographic'>(prefs.value.projection === 'orthographic' ? 'orthographic' : 'perspective');
effect(() => {
  const p = projection.value;
  if (prefs.peek().projection !== p) prefs.value = {...prefs.peek(), projection: p};
});
export const metrics = signal<Metrics>({overall: null, boxes: {}});
export const isolated = signal<string[] | null>(null); // hidden list to restore when isolate ends
export const showShortcuts = signal(false);
export const restoredFromAutosave = !!restored;

export const activeVariant = computed<Variant>(() => {
  const p = project.value;
  return p.variants.find(v => v.id === p.activeVariantId) ?? p.variants[0];
});
export const parts = computed<Part[]>(() => activeVariant.value.parts);
/** Project settings with the active variant's clearance override. */
export const settingsNow = computed(() => settingsFor(project.value, activeVariant.value));
/** What is on screen: the drag preview if there is one, otherwise the committed parts. */
export const displayParts = computed<Part[]>(() => preview.value ?? parts.value);
export const hiddenSet = computed(() => new Set(hidden.value[activeVariant.value.id] ?? []));
export const selectedParts = computed(() => {
  const ids = new Set(selection.value);
  const shown = displayParts.value.filter(p => ids.has(p.id));
  // While a delete is previewed the selected parts are not on screen: keep showing them here.
  return shown.length === ids.size ? shown : parts.value.filter(p => ids.has(p.id));
});
/** Assemblies of the active variant. */
export const assemblies = computed<Assembly[]>(() => activeVariant.value.assemblies ?? []);
/** Part id → rigid unit (assembly) for parts that move and are pushed as one. */
export const unitsNow = computed(() => unitMap(displayParts.value, assemblies.value));
/** The same for the fit checks: parts moved on their own are checked against their assembly. */
export const checkUnitsNow = computed(() => checkUnitMap(displayParts.value, assemblies.value));
/** Clearance rules between chosen parts, for lookups (what is on screen). */
export const pairRulesNow = computed(() => indexPairRules(displayParts.value, assemblies.value, activeVariant.value.pairRules));
/** Component pairs closer than the project clearance (box-based, hidden parts included). */
export const conflicts = computed(() => clearanceConflicts(displayParts.value, settingsNow.value.clearance, checkUnitsNow.value, pairRulesNow.value));
/** Components inside another component's keep-out (box-based). */
export const intrusions = computed(() => keepoutIntrusions(displayParts.value, checkUnitsNow.value));
export const conflictIds = computed(() => new Set(conflicts.value.flatMap(c => [c.a, c.b])));
/** Components that sit outside every body's inner cavity (only possible with manual bodies). */
export const outsideIds = computed(() => componentsOutside(displayParts.value, project.value.settings.wall));
/** Increases on every model change, undo and redo (lets a typed-value field know it is still current). */
export const commitSerial = signal(0);

// ---------- undo / redo ----------
interface Entry {project: Project; variantId: string; label: string}
const undoStack: Entry[] = [];
const redoStack: Entry[] = [];
export const historyState = signal({canUndo: false, canRedo: false, undoLabel: '', redoLabel: ''});
let lastMerge = {key: '', time: 0};

function refreshHistory() {
  historyState.value = {
    canUndo: undoStack.length > 0, canRedo: redoStack.length > 0,
    undoLabel: undoStack.at(-1)?.label ?? '', redoLabel: redoStack.at(-1)?.label ?? ''
  };
}

export interface CommitOptions {
  /** Push neighbours away from these components (if pushing is on), favouring `dir`; `from` is a single part's old position. */
  push?: {id: string | string[]; dir?: Vec3 | null; from?: Vec3 | null};
  /** Replace the result of the last edit instead of adding an undo step (typed value after a drag). */
  amend?: boolean;
}

/**
 * Apply a model edit. Pushes and body fitting are applied in the same step, so one undo
 * reverts everything. Edits sharing a mergeKey within 1.5 s become one undo step.
 */
export function commit(label: string, mutate: (draft: Project) => void, mergeKey?: string, opts: CommitOptions = {}) {
  const before = project.value;
  let draft = structuredClone(before);
  mutate(draft);
  if (opts.push && prefs.value.push) {
    const v = variantOf(draft);
    const {id, dir, from} = opts.push;
    const one = typeof id === 'string' ? v.parts.find(x => x.id === id) : undefined;
    const moved = one && from ? one.position.map((x, i) => x - from[i]) as Vec3 : null;
    v.parts = applyPush(v.parts, id, settingsFor(draft, v).clearance, dir, moved, unitMap(v.parts, v.assemblies), indexPairRules(v.parts, v.assemblies, v.pairRules));
  }
  // Rules that point at deleted parts or assemblies lose those refs.
  for (const v of draft.variants) {
    const r = prunePairRules(v.parts, v.assemblies, v.pairRules);
    if (r !== v.pairRules) { if (r) v.pairRules = r; else delete v.pairRules; }
  }
  // A part moved on its own inside a rigid assembly is checked against the rest of it from now on.
  {
    const vb = variantOf(before), va = variantOf(draft);
    if (vb.id === va.id) {
      const mark = new Map<string, string>();
      for (const ids of movedAlone(vb.parts, va.parts, va.assemblies)) { const m = uid('m'); for (const id of ids) mark.set(id, m); }
      if (mark.size) for (const p of va.parts) { const m = mark.get(p.id); if (m) p.moved = m; }
    }
  }
  draft = fitAll(draft);
  const now = Date.now();
  const merge = (!!mergeKey && mergeKey === lastMerge.key && now - lastMerge.time < 1500) || (!!opts.amend && undoStack.length > 0);
  if (!merge) {
    undoStack.push({project: before, variantId: before.activeVariantId, label});
    // Every step keeps a whole copy of the project: keep fewer for big projects.
    const size = before.variants.reduce((n, v) => n + v.parts.length, 0);
    const limit = size > 2000 ? 30 : size > 400 ? 80 : 200;
    while (undoStack.length > limit) undoStack.shift();
  }
  lastMerge = {key: mergeKey ?? '', time: now};
  redoStack.length = 0;
  batch(() => {
    project.value = draft;
    commitSerial.value++;
  });
  pruneSelection();
  refreshHistory();
}

export function undo() {
  const entry = undoStack.pop();
  if (!entry) return;
  redoStack.push({project: project.value, variantId: project.value.activeVariantId, label: entry.label});
  batch(() => {
    project.value = {...entry.project, activeVariantId: entry.variantId};
    commitSerial.value++;
  });
  lastMerge = {key: '', time: 0};
  pruneSelection();
  refreshHistory();
  notify('Undid ' + entry.label);
}

export function redo() {
  const entry = redoStack.pop();
  if (!entry) return;
  undoStack.push({project: project.value, variantId: project.value.activeVariantId, label: entry.label});
  batch(() => {
    project.value = {...entry.project, activeVariantId: entry.variantId};
    commitSerial.value++;
  });
  lastMerge = {key: '', time: 0};
  pruneSelection();
  refreshHistory();
  notify('Redid ' + entry.label);
}

function pruneSelection() {
  const ids = new Set(parts.value.map(p => p.id));
  if (selection.value.some(id => !ids.has(id))) selection.value = selection.value.filter(id => ids.has(id));
}

// ---------- helpers ----------
let toastId = 0;
export function notify(text: string, actions?: ToastAction[]) {
  toast.value = {text, id: ++toastId, ...(actions?.length ? {actions} : {})};
}

export function variantOf(draft: Project): Variant {
  return draft.variants.find(v => v.id === draft.activeVariantId) ?? draft.variants[0];
}

export function updatePart(id: string, label: string, change: (p: Part) => void, mergeKey?: string, opts?: CommitOptions) {
  commit(label, d => {
    const p = variantOf(d).parts.find(x => x.id === id);
    if (p) change(p);
  }, mergeKey, opts);
}

/** Replace the active variant's parts with a finished drag result (one undo step). */
export function commitParts(label: string, next: Part[], opts: CommitOptions = {}) {
  preview.value = null;
  commit(label, d => { variantOf(d).parts = structuredClone(next); }, undefined, opts);
}

export function setFit(id: string, mode: FitMode) {
  updatePart(id, mode === 'off' ? 'stop fitting body' : 'fit body', p => { p.fit = mode; });
}

function nextName(base: string, existing: Part[]): string {
  const names = new Set(existing.map(p => p.name));
  let n = 1;
  while (names.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

export function addShape(type: ShapeType) {
  const def = SHAPES[type];
  const params = defaultParams(type);
  const size = localSize({type, params});
  const existing = parts.value;
  const part: Part = {
    id: uid(), name: nextName(def.label, existing), role: 'component',
    shape: {type, params}, position: placeNew(existing, size, settingsNow.value.clearance), rotation: [0, 0, 0],
    color: COMPONENT_COLORS[existing.length % COMPONENT_COLORS.length]
  };
  commit('add ' + def.label.toLowerCase(), d => { variantOf(d).parts.push(part); }, undefined, {push: {id: part.id}});
  batch(() => {
    selection.value = [part.id];
    renaming.value = part.id;
  });
  return part.id;
}

/** Add a part imported from the step.parts library, beside the others and 3 mm clear of them. */
export function addImportedPart(source: StepPartsSource, assetId: string, size: Vec3, color: string) {
  const existing = parts.value;
  const taken = new Set(existing.map(p => p.name));
  const part: Part = {
    id: uid(), name: taken.has(source.name) ? nextName(source.name, existing) : source.name, role: 'component',
    shape: {type: 'mesh', params: {x: round(size[0], 3), y: round(size[1], 3), z: round(size[2], 3)}, asset: assetId},
    position: placeNew(existing, size, settingsNow.value.clearance), rotation: [0, 0, 0], color, source
  };
  commit('add ' + source.name, d => { variantOf(d).parts.push(part); }, undefined, {push: {id: part.id}});
  selection.value = [part.id];
  return part.id;
}

/** Add finished parts in one undo step (imports); names are made unique. Selects them. */
export function addParts(list: Part[], label: string, groups: Assembly[] = []) {
  if (!list.length) return;
  const existing = [...parts.value];
  const named = list.map(p => {
    const taken = new Set(existing.map(x => x.name));
    const q = {...p, name: taken.has(p.name) ? nextName(p.name, existing) : p.name};
    existing.push(q);
    return q;
  });
  commit(label, d => {
    const v = variantOf(d);
    v.parts.push(...structuredClone(named));
    if (groups.length) (v.assemblies ??= []).push(...structuredClone(groups));
  });
  selection.value = named.map(p => p.id);
}

export function deleteParts(ids: string[]) {
  if (!ids.length) return;
  const set = new Set(ids);
  commit(ids.length === 1 ? 'delete part' : `delete ${ids.length} parts`, d => {
    const v = variantOf(d);
    v.parts = v.parts.filter(p => !set.has(p.id));
    v.assemblies = pruneAssemblies(v.parts, v.assemblies);
  });
  selection.value = [];
}

export function duplicateParts(ids: string[]) {
  const list = parts.value.filter(p => ids.includes(p.id) && p.role === 'component');
  if (!list.length) return;
  const gap = settingsNow.value.clearance + 0.01;
  const asm = selectedAssembly.value;
  if (asm && list.length > 1) { duplicateAssembly(asm.id, gap); return; }
  const created: string[] = [];
  for (const src of list) {
    // Place each copy just to the +X side of its original, then push neighbours clear of it.
    const b = worldBox(src);
    const copy: Part = structuredClone(src);
    copy.id = uid();
    copy.name = nextName(src.name.replace(/\s\d+$/, ''), parts.value);
    copy.position = [round(src.position[0] + (b.max[0] - b.min[0]) + gap, 3), src.position[1], src.position[2]];
    commit('duplicate part', d => { variantOf(d).parts.push(copy); }, 'dup:' + list[0].id, {push: {id: copy.id, dir: [1, 0, 0]}});
    created.push(copy.id);
  }
  selection.value = created;
}

/** Copy an assembly with everything in it, beside the original (+X), as one undo step. */
function duplicateAssembly(id: string, gap: number) {
  const idx = asmIndex.value;
  const root = idx.byId.get(id)!;
  const subs = [...idx.byId.values()].filter(a => asmPath(a.id, idx).some(x => x.id === id));
  const map = new Map(subs.map(a => [a.id, uid('a')]));
  const members = new Set(idx.members.get(id) ?? []);
  const src = parts.value.filter(p => members.has(p.id));
  const b = unionBox(src.map(worldBox))!;
  const dx = b.max[0] - b.min[0] + gap;
  const names = [...parts.value];
  const copies = src.map(p => {
    const c: Part = structuredClone(p);
    c.id = uid();
    c.name = nextName(p.name.replace(/\s\d+$/, ''), names);
    names.push(c);
    c.position = [round(p.position[0] + dx, 3), p.position[1], p.position[2]];
    if (p.assembly) c.assembly = map.get(p.assembly) ?? p.assembly;
    return c;
  });
  const groups = subs.map(a => ({...a, id: map.get(a.id)!, ...(a.id === id ? {name: freshAsmName(root.name, assemblies.value)} : {}),
    ...(a.parent && map.has(a.parent) ? {parent: map.get(a.parent)} : {})}));
  commit('duplicate ' + root.name, d => {
    const v = variantOf(d);
    v.parts.push(...copies);
    v.assemblies = [...(v.assemblies ?? []), ...groups];
  }, undefined, {push: {id: copies.map(c => c.id), dir: [1, 0, 0]}});
  selection.value = copies.map(c => c.id);
  focusAsm.value = map.get(id)!;
}

export function setRole(id: string, role: Part['role']) {
  if (role === 'component' && parts.value.some(p => p.id === id && GENERATED.has(p.shape.type))) return;
  updatePart(id, 'change role', p => {
    p.role = role;
    if (role === 'body') {
      if (COMPONENT_COLORS.includes(p.color)) p.color = BODY_COLOR;
      p.fit = FITTABLE.has(p.shape.type) ? 'fit' : 'off';
    } else {
      delete p.fit;
    }
  });
}

// ---------- body options ----------
/** Bodies offered together as alternatives (Box, Shrink wrap, Organic, Pebble), in the active variant. */
export const candidates = computed(() => {
  const list = displayParts.value.filter(p => p.role === 'body' && p.group);
  const first = list[0]?.group;
  return first ? list.filter(p => p.group === first) : [];
});

/** The body types the housing can take, from the most to the least boxy. */
export type BodyKind = 'box' | 'wrap' | 'organic' | 'pebble';
export const BODY_KINDS: BodyKind[] = ['box', 'wrap', 'organic', 'pebble'];
const BODY_NAMES: Record<BodyKind, string> = {box: 'Box body', wrap: 'Shrink wrap body', organic: 'Organic body', pebble: 'Pebble body'};
export const kindOf = (p: Part): BodyKind | null =>
  p.shape.type === 'cuboid' || p.shape.type === 'cube' ? 'box' : p.shape.type === 'organic' || p.shape.type === 'pebble' || p.shape.type === 'wrap' ? p.shape.type : null;

/** With no options out, the body the type switch acts on: the first fitted box, shrink wrap, organic or pebble body. */
export const mainBody = computed(() =>
  displayParts.value.find(p => p.role === 'body' && !p.group && kindOf(p) && p.fit && p.fit !== 'off') ?? null);

/**
 * Put Box, Shrink wrap, Organic and Pebble bodies side by side and show `show`. Bodies that already exist are
 * reused: the options already out, or the fitted housing (which becomes the option of its type).
 * Only the missing types are created.
 */
export function generateCandidates(show: BodyKind = 'organic') {
  const existing = candidates.value.length ? candidates.value : mainBody.value ? [mainBody.value] : [];
  const group = existing[0]?.group ?? uid('g');
  const have = new Set(existing.map(kindOf));
  const body = (kind: BodyKind): Part => {
    const type = kind === 'box' ? 'cuboid' : kind;
    return {
      id: uid(), name: BODY_NAMES[kind], role: 'body',
      shape: {type, params: {...defaultParams(type), ...(type === 'cuboid' ? {r: 8} : {})}},
      position: [0, 0, 0], rotation: [0, 0, 0], color: BODY_COLORS[type], fit: 'fit', group
    };
  };
  const created = BODY_KINDS.filter(k => !have.has(k)).map(body);
  if (created.length || existing.some(p => !p.group)) {
    commit(created.length ? 'generate body options' : 'show body options', d => {
      const list = variantOf(d).parts;
      for (const e of existing) { const x = list.find(p => p.id === e.id); if (x) x.group = group; }
      list.push(...created);
    });
  }
  const all = [...existing, ...created];
  const target = all.find(p => kindOf(p) === show) ?? all[0];
  soloCandidate(target.id);
  selection.value = [target.id];
  if (created.length === BODY_KINDS.length) notify('Box, Shrink wrap, Organic and Pebble bodies generated · switch between them at the top of the view');
}

/** Switch the housing to another body type: show that option (building the options if needed). */
export function showBodyType(kind: BodyKind) {
  const option = candidates.value.find(p => kindOf(p) === kind);
  if (option) {
    soloCandidate(option.id);
    selection.value = [option.id];
    return;
  }
  const main = mainBody.value;
  if (!candidates.value.length && main && kindOf(main) === kind) {
    selection.value = [main.id];
    return;
  }
  generateCandidates(kind);
}

/** Show one option and hide the others in its group (view state only). */
export function soloCandidate(id: string) {
  const p = parts.value.find(x => x.id === id);
  if (!p?.group) return;
  const others = parts.value.filter(x => x.group === p.group && x.id !== id).map(x => x.id);
  const set = new Set(hiddenSet.value);
  set.delete(id);
  for (const o of others) set.add(o);
  setHiddenList([...set]);
}

/** Keep one option: the others in its group are deleted (one undo step). */
export function keepCandidate(id: string, opts: CommitOptions = {}) {
  const p = parts.value.find(x => x.id === id);
  if (!p?.group) return;
  const others = parts.value.filter(x => x.group === p.group && x.id !== id);
  commit('keep ' + p.name, d => {
    const v = variantOf(d);
    const drop = new Set(others.map(o => o.id));
    v.parts = v.parts.filter(x => !drop.has(x.id));
    const kept = v.parts.find(x => x.id === id);
    if (kept) delete kept.group;
  }, undefined, opts);
  setHiddenList(hiddenSet.value.size ? [...hiddenSet.value].filter(x => x !== id && !others.some(o => o.id === x)) : []);
  selection.value = [id];
  notify(`Kept ${p.name} · removed ${others.map(o => o.name).join(' and ')}`);
}

// ---------- visibility (not in undo history) ----------
function setHiddenList(list: string[]) {
  hidden.value = {...hidden.value, [activeVariant.value.id]: list};
}

export function toggleHidden(id: string) {
  const set = new Set(hiddenSet.value);
  if (set.has(id)) set.delete(id); else set.add(id);
  setHiddenList([...set]);
}

export function hideParts(ids: string[]) {
  if (!ids.length) return;
  setHiddenList([...new Set([...hiddenSet.value, ...ids])]);
  selection.value = selection.value.filter(id => !ids.includes(id));
}

export function showAll() {
  setHiddenList([]);
  isolated.value = null;
}

export function toggleIsolate() {
  if (isolated.value) {
    setHiddenList(isolated.value);
    isolated.value = null;
    notify('Isolation ended');
    return;
  }
  const keep = new Set(selection.value);
  if (!keep.size) {
    notify('Select one or more parts to isolate');
    return;
  }
  isolated.value = [...hiddenSet.value];
  setHiddenList(parts.value.filter(p => !keep.has(p.id)).map(p => p.id));
  notify(`Isolated ${keep.size} part${keep.size > 1 ? 's' : ''} · press I again to restore`);
}

// ---------- selection ----------
export function select(id: string | null, additive = false) {
  if (!id) {
    if (!additive) selection.value = [];
    return;
  }
  if (additive) {
    selection.value = selection.value.includes(id) ? selection.value.filter(x => x !== id) : [...selection.value, id];
  } else {
    selection.value = [id];
  }
}

/** Select a set of parts (box select); `additive` adds them to the current selection. */
export function selectMany(ids: string[], additive = false) {
  selection.value = additive ? [...new Set([...selection.value, ...ids])] : ids;
}

// ---------- assemblies (groups) ----------
/** Tree lookups for the active variant's assemblies. */
export const asmIndex = computed(() => indexAssemblies(parts.value, assemblies.value));
/** The assembly last picked (tree row or a click in the view), to tell nested look-alikes apart. */
export const focusAsm = signal<string | null>(null);
/** The assembly whose parts are exactly the selection, if any. */
export const selectedAssembly = computed(() => assemblyMatching(selection.value, asmIndex.value, focusAsm.value));
/** Assemblies open in the parts list (view state). Imported ones start closed. */
export const expanded = signal<Set<string>>(new Set());

export function toggleExpanded(id: string, open?: boolean) {
  const next = new Set(expanded.value);
  if (open ?? !next.has(id)) next.add(id); else next.delete(id);
  expanded.value = next;
}

/** Open the assemblies holding these parts, so they show in the list. */
export function reveal(ids: string[]) {
  const idx = asmIndex.value;
  const byId = new Map(parts.value.map(p => [p.id, p]));
  const next = new Set(expanded.value);
  let changed = false;
  for (const id of ids) {
    const a = byId.get(id)?.assembly;
    if (!a) continue;
    for (const x of asmPath(a, idx)) if (!next.has(x.id)) { next.add(x.id); changed = true; }
  }
  if (changed) expanded.value = next;
}

/** Select an assembly (all its parts). `toggle` adds or removes it from the selection. */
export function selectAssembly(id: string, toggle = false) {
  const members = asmIndex.value.members.get(id) ?? [];
  if (!toggle) { selection.value = [...members]; focusAsm.value = id; return; }
  const set = new Set(selection.value);
  const all = members.every(m => set.has(m));
  for (const m of members) if (all) set.delete(m); else set.add(m);
  selection.value = [...set];
  focusAsm.value = null;
}

/** Recent clicks in the view and what was selected before each (a double-click starts with two). */
let clicks: {t: number; id: string; before: string[]; asm: string | null}[] = [];

/**
 * A click on a part in the view picks that part, also inside an assembly (it then moves on its
 * own). Shift/Ctrl/Cmd adds or removes it. A double-click picks its assembly: see climbInView.
 */
export function pickInView(id: string | null, additive: boolean) {
  const now = performance.now();
  clicks = [...clicks.filter(c => now - c.t < 700), {t: now, id: id ?? '', before: selection.value, asm: focusAsm.value}].slice(-3);
  if (!id) { if (!additive) { selection.value = []; focusAsm.value = null; } return; }
  select(id, additive);
  focusAsm.value = null;
}

/**
 * A double-click on a part: the assembly holding it; on a part whose assembly is already
 * selected, the next one out. Works from the selection before the double-click's own two clicks.
 * False when the part is in no assembly or the top level is already selected.
 */
export function climbInView(id: string): boolean {
  if (!parts.value.find(p => p.id === id)?.assembly) return false;
  const now = performance.now();
  const first = clicks.find(c => c.id === id && now - c.t < 700);
  const base = first ? first.before : selection.value;
  clicks = [];
  const r = climbSelection(id, base, parts.value, assemblies.value);
  if (!r) {
    // Nothing further out: keep what was selected before the double-click (the whole assembly).
    if (first) { selection.value = first.before; focusAsm.value = first.asm; }
    return false;
  }
  selection.value = r.ids;
  focusAsm.value = r.asm;
  return true;
}

/** Every component (Ctrl/Cmd + A). Hidden ones are left out. */
export function selectAllComponents() {
  const hid = hiddenSet.value;
  selection.value = parts.value.filter(p => p.role === 'component' && !hid.has(p.id)).map(p => p.id);
  focusAsm.value = null;
}

/** An assembly whose name is being typed in the parts list (a new sub-assembly starts there). */
export const renamingAsm = signal<string | null>(null);

/** The selection as whole parts and whole assemblies (the outermost wholly selected ones). */
export const selectionWholes = computed(() => selectionItems(selection.value, parts.value, asmIndex.value, false));

/**
 * Make a sub-assembly of the selected parts and whole assemblies: a new assembly, inside the
 * deepest one that holds all of them, that moves as one. Returns its id.
 */
export function groupParts(ids: string[], name?: string) {
  const idx = asmIndex.value;
  const items = selectionItems(ids, parts.value, idx, false);
  if (items.length < 2) { notify('Select two or more parts or sub-assemblies to make a sub-assembly'); return null; }
  const refs = items.map(i => i.ref);
  const parent = commonParent(refs, parts.value, idx);
  const a: Assembly = {id: uid('a'), name: name ?? freshAsmName('Sub-assembly', assemblies.value), ...(parent ? {parent} : {})};
  const members = items.flatMap(i => i.ids);
  commit('make sub-assembly', d => {
    const v = variantOf(d);
    v.assemblies = [...(v.assemblies ?? []), a];
    moveInto(v.parts, v.assemblies, refs, a.id);
    v.assemblies = pruneAssemblies(v.parts, v.assemblies);
  });
  selection.value = members;
  focusAsm.value = a.id;
  toggleExpanded(a.id, true);
  notify(`Made ${a.name} from ${members.length} parts · they move together. Double-click one in the view to pick them all again.`);
  return a.id;
}

/** Put the selected parts and assemblies into an existing assembly (which then moves them with it). */
export function addToAssembly(ids: string[], target: string) {
  const idx = asmIndex.value;
  const t = idx.byId.get(target);
  if (!t) return;
  const items = selectionItems(ids, parts.value, idx, false).filter(i => i.ref !== asmRef(target));
  if (!items.length) return;
  const n = items.flatMap(i => i.ids).length;
  commit('add to ' + t.name, d => {
    const v = variantOf(d);
    moveInto(v.parts, v.assemblies ?? [], items.map(i => i.ref), target);
    v.assemblies = pruneAssemblies(v.parts, v.assemblies);
  });
  selection.value = idx.members.get(target)!.concat(items.flatMap(i => i.ids));
  focusAsm.value = target;
  notify(`Added ${n === 1 ? items[0].name : n + ' parts'} to ${t.name}`);
}

/** The one assembly directly holding all the selected parts and assemblies, if they share one. */
export const selectionContainer = computed(() => {
  const items = selectionWholes.value;
  if (!items.length) return null;
  const idx = asmIndex.value;
  const c = containerOf(items[0].ref, parts.value, idx);
  return c && items.every(i => containerOf(i.ref, parts.value, idx) === c) ? idx.byId.get(c) ?? null : null;
});

/** Move the selected parts and assemblies out of the assembly holding them, one level up. */
export function takeOutOfAssembly(ids: string[]) {
  const idx = asmIndex.value;
  const items = selectionItems(ids, parts.value, idx, false);
  const c = items.length ? containerOf(items[0].ref, parts.value, idx) : undefined;
  const from = c ? idx.byId.get(c) : undefined;
  if (!from || !items.every(i => containerOf(i.ref, parts.value, idx) === c)) return;
  const n = items.flatMap(i => i.ids).length;
  commit('take out of ' + from.name, d => {
    const v = variantOf(d);
    moveInto(v.parts, v.assemblies ?? [], items.map(i => i.ref), from.parent);
    v.assemblies = pruneAssemblies(v.parts, v.assemblies);
  });
  notify(`Took ${n === 1 ? items[0].name : n + ' parts'} out of ${from.name}${from.parent ? '' : ' · they move on their own now'}`);
}

/** Dissolve an assembly: its parts and sub-assemblies move up one level. */
export function ungroup(id: string) {
  const a = asmIndex.value.byId.get(id);
  if (!a) return;
  const idx = asmIndex.value;
  const contents = [...(idx.childAsm.get(id) ?? []).map(x => asmRef(x.id)), ...(idx.childParts.get(id) ?? []).map(p => partRef(p.id))];
  commit('ungroup ' + a.name, d => {
    const v = variantOf(d);
    const r = rewriteRules(v.pairRules, new Map([[asmRef(id), contents]]));
    if (r) v.pairRules = r; else delete v.pairRules;
    for (const p of v.parts) if (p.assembly === id) { if (a.parent) p.assembly = a.parent; else { delete p.assembly; delete p.moved; } }
    v.assemblies = (v.assemblies ?? []).filter(x => x.id !== id).map(x => (x.parent === id ? {...x, parent: a.parent} : x));
  });
  if (focusAsm.value === id) focusAsm.value = null;
  notify(`Ungrouped ${a.name}`);
}

export function renameAssembly(id: string, name: string) {
  const clean = name.trim();
  if (!clean) return;
  commit('rename group', d => { const x = variantOf(d).assemblies?.find(y => y.id === id); if (x) x.name = clean; });
}

/** Rigid: the parts move and are pushed as one, and their own gaps are not checked. */
export function setRigid(id: string, rigid: boolean) {
  commit(rigid ? 'move group as one' : 'move group parts separately', d => {
    const x = variantOf(d).assemblies?.find(y => y.id === id);
    if (x) { if (rigid) delete x.rigid; else x.rigid = false; }
  });
}

// ---------- clearance between chosen parts ----------
/** The selection as groups for a clearance rule (whole assemblies, single parts). */
export const selectionGroups = computed(() => selectionItems(selection.value, parts.value, asmIndex.value));

/**
 * Set the gap between the groups (null: back to the parts' own clearance). Rules already set
 * inside the selection are replaced; with push on, parts are moved apart to the new gap.
 */
export function setPairGap(items: SelItem[], gap: number | null) {
  if (items.length < 2) return;
  const names = items.length === 2 ? `${items[0].name} and ${items[1].name}` : `${items.length} groups`;
  const idx = asmIndex.value;
  // Rules for parts inside the selection that the new choice replaces (not counting one for exactly these groups).
  const key = items.map(it => it.ref).sort().join();
  const replaced = (activeVariant.value.pairRules ?? []).filter(r => ruleWithin(r, items, idx) && r.items.map(g => g.join('+')).sort().join() !== key).length;
  commit(gap === null ? 'clear clearance between parts' : 'set clearance between parts', d => {
    const v = variantOf(d);
    const keep = (v.pairRules ?? []).filter(r => !ruleWithin(r, items, idx));
    if (gap !== null) keep.push({id: uid('cr'), items: items.map(it => [it.ref]), gap: Math.max(0, round(gap, 3))});
    if (keep.length) v.pairRules = keep; else delete v.pairRules;
  // The first group stays put; the others are pushed out to the new gap.
  }, 'pair:' + items.map(it => it.ref).join(), gap !== null ? {push: {id: items[0].ids}} : {});
  const more = replaced ? ` · replaced ${replaced} rule${replaced > 1 ? 's' : ''} for parts inside` : '';
  notify(gap === null ? `${names}: back to their own clearance${more}` : `${names}: ${gapText(gap)}${more}`);
}

/** Remove one clearance rule. */
export function removePairRule(id: string) {
  commit('remove clearance rule', d => {
    const v = variantOf(d);
    const keep = (v.pairRules ?? []).filter(r => r.id !== id);
    if (keep.length) v.pairRules = keep; else delete v.pairRules;
  });
}

// ---------- delete preview ----------
/** Parts about to be deleted (the pointer is on a Delete control): the view shows the result. */
export const deletePreview = signal<string[] | null>(null);

/** A grow-only body made to fit its components again (it never shrinks on its own). */
export function shrinkToFit(id: string) {
  commit('shrink body to fit', d => {
    const v = variantOf(d);
    const fitted = applyAutoFit(v.parts.map(p => (p.id === id ? {...p, fit: 'fit' as const} : p)), settingsFor(d, v));
    v.parts = fitted.map(p => (p.id === id ? {...p, fit: 'grow' as const} : p));
  });
}

// ---------- locking ----------
/** Lock or unlock parts: locked parts can't be moved by hand and are never pushed. */
export function toggleLock(ids: string[]) {
  const list = parts.value.filter(p => ids.includes(p.id));
  if (!list.length) return;
  const lock = !list.every(p => p.locked);
  const what = list.length > 1 ? `${list.length} parts` : list[0].name;
  commit((lock ? 'lock ' : 'unlock ') + (list.length > 1 ? what : 'part'), d => {
    for (const p of variantOf(d).parts) if (ids.includes(p.id)) { if (lock) p.locked = true; else delete p.locked; }
  });
  notify(lock ? `Locked ${what} · it won't move or be pushed` : `Unlocked ${what}`);
}

// ---------- variants ----------
export function switchVariant(id: string) {
  if (id === project.value.activeVariantId) return;
  project.value = {...project.value, activeVariantId: id};
  batch(() => {
    selection.value = [];
    isolated.value = null;
  });
}

export function duplicateVariant() {
  const src = activeVariant.value;
  const id = uid('v');
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const used = new Set(project.value.variants.map(v => v.name));
  const name = [...letters].map(l => 'Config ' + l).find(n => !used.has(n)) ?? 'Config copy';
  commit('duplicate config', d => {
    d.variants.push({id, name, parts: structuredClone(src.parts), ...(src.assemblies?.length ? {assemblies: structuredClone(src.assemblies)} : {}),
      ...(src.pairRules?.length ? {pairRules: structuredClone(src.pairRules)} : {})});
    d.activeVariantId = id;
  });
  hidden.value = {...hidden.value, [id]: [...(hidden.value[src.id] ?? [])]};
  selection.value = [];
}

export function renameVariant(id: string, name: string) {
  const clean = name.trim();
  if (!clean) return;
  commit('rename config', d => {
    const v = d.variants.find(x => x.id === id);
    if (v) v.name = clean;
  });
}

/** Clearance override for one variant (undefined = use the project clearance). */
export function setVariantClearance(id: string, value: number | undefined) {
  commit('change config clearance', d => {
    const v = d.variants.find(x => x.id === id);
    if (!v) return;
    if (value === undefined) delete v.clearance; else v.clearance = value;
  }, 'vclr:' + id);
}

/** Move a variant tab one place left (-1) or right (+1). */
export function moveVariant(id: string, by: -1 | 1) {
  const i = project.value.variants.findIndex(v => v.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= project.value.variants.length) return;
  commit('reorder configs', d => {
    const [v] = d.variants.splice(i, 1);
    d.variants.splice(j, 0, v);
  });
}

export function deleteVariant(id: string) {
  if (project.value.variants.length < 2) return;
  commit('delete config', d => {
    const i = d.variants.findIndex(v => v.id === id);
    d.variants.splice(i, 1);
    if (d.activeVariantId === id) d.activeVariantId = d.variants[Math.max(0, i - 1)].id;
  });
  selection.value = [];
}

// ---------- project ----------
export function newProject(kind: 'empty' | 'sample') {
  const next = kind === 'empty' ? emptyProject() : sampleProject();
  commit(kind === 'empty' ? 'new project' : 'load sample', d => {
    Object.assign(d, next);
  });
  batch(() => {
    hidden.value = kind === 'sample' ? defaultHidden(project.value) : {};
    selection.value = [];
    isolated.value = null;
  });
}

/** Open the 10-part phone example (three variants); one undo step goes back to the project before. */
export function openPhoneExample() {
  const p = phoneProject();
  // The shrink wrap option showing (the others are a click away at the top of the view).
  loadProject(p, {hidden: Object.fromEntries(p.variants.map(v => [v.id, v.parts.filter(x => x.group && x.shape.type !== 'wrap').map(x => x.id)]))});
  notify('Opened the 10-part phone example: three configs, one with a clearance issue', [{label: 'Undo', run: undo}]);
}

/** Replace the whole project (opening a .dps file); one undo step goes back. */
export function loadProject(next: Project, view?: ViewState) {
  const p = fitAll(migrate(structuredClone(next)));
  commit('open ' + p.name, d => { Object.assign(d, p); });
  batch(() => {
    hidden.value = view?.hidden ?? {};
    selection.value = [];
    isolated.value = null;
  });
}

export function round(n: number, places = 2) {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

// ---------- autosave ----------
let saveTimer: number | undefined;
effect(() => {
  const data = {project: project.value, view: {hidden: hidden.value}, prefs: prefs.value};
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(data));
    } catch {
      // Storage can be unavailable (private mode, some previews). Autosave is a convenience only.
    }
  }, 400);
});
