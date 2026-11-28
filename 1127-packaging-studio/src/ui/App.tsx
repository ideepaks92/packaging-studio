// Application shell: top bar, parts tree, viewport with overlays, inspector and variant bar.
import {batch, computed, effect, signal} from '@preact/signals';
import {useEffect, useLayoutEffect, useRef, useState} from 'preact/hooks';
import * as store from '../app/store';
import {
  activeVariant, addShape, darkTheme, commit, commitParts, commitSerial, deleteVariant,
  displayParts, duplicateParts, duplicateVariant, hiddenSet, hideParts, historyState, hovered, metrics, newProject, notify,
  outsideIds, parts, prefs, preview, project, projection, redo, renameVariant, renaming, restoredFromAutosave, round,
  selection, setFit, showAll, showShortcuts, switchVariant, toast, toggleIsolate, undo,
  candidates, generateCandidates, keepCandidate, toggleHidden, BODY_KINDS, kindOf, mainBody, showBodyType, type BodyKind,
  selectMany, settingsNow, toggleLock, moveVariant, unitsNow, pairRulesNow, deletePreview, pickInView, climbInView, reveal, selectAllComponents, ungroup
} from '../app/store';
import {checks, clearanceWarningIds, clearanceWarnings, pickedIssue} from '../app/checksState';
import {snapToContact, type Snap} from '../checks/live';
import {ContextMenu, ctxMenu, focusSelection} from './ContextMenu';
import {deleteEffect, deleteWithFeedback, makeSubAssembly} from './partActions';
import {innerSpec, keepoutShape} from '../app/rules';
import {variantStats} from '../app/stats';
import {CompareDialog, compareOpen} from './Compare';
import {ExportDialog, exportOpen} from './ExportDialog';
import {ImportDialog} from './ImportDialog';
import {importFile, importFiles} from '../io/importer';
import {download, safeName, statsCsv} from '../io/export';
import {importModel, openProject, openRecentProject, recent, saveProject} from './projectActions';
import {vpRef} from './viewportRef';
import {len, unitName, vol, volShort} from './units';
import {pickIssue} from './Issues';
import {BODY_COLORS} from '../app/sample';
import {bodyStats, derived, deriving, engineMode, startDeriving} from '../app/derive';
import {assetVersion, startAssetLoading} from '../app/library';
import {LibraryDialog, libraryOpen} from './Library';
import type {Part, Vec3} from '../app/types';
import {FITTABLE, applyAutoFit, applyPush, innerSize, isAutoFitted, rotateAboutAxis, transformGroup, unionBox, worldBox} from '../app/layout';
import {GENERATED, SHAPES, SHAPE_ORDER, shapeGeometry, shapeKey, shapeVolume} from '../shapes/library';
import {GROUP_ID, SECTION_ID, Viewport, type Decor, type DragInfo, type DragKind, type Guide, type Section as Cut, type Surface, type ViewName} from '../viewport/Viewport';
import {TILT_AXES, axisSection, distanceRange, makeSection, sectionDistance, sectionTilt, withDistance, withTilt} from '../viewport/section';
import {Icon, IconButton, Menu, NumberField, evaluate, fmt, useDialog} from './components';
import {Inspector} from './Inspector';
import {PartsTree} from './PartsTree';
import {Logo} from './Logo';
import {Home, homeOpen} from './Home';
import {SnapshotDialog, snapshotOpen} from './SnapshotDialog';
import {copyView, snapping} from './snapshot';
import {downloadStudyReport} from './studyReport';

let viewport: Viewport | null = null;

/** Live drag details for the readout: what moved and how many neighbours were pushed. */
const dragState = signal<{id: string; info: DragInfo; pushed: number} | null>(null);

/**
 * The last move or rotation, kept after release so its value can be typed in exactly.
 * Typed values are applied from the pre-drag parts and replace the drag's undo step.
 */
interface LastOp {
  id: string;
  kind: DragKind;
  delta: Vec3 | number;
  /** Parts as they were before the drag. */
  base: Part[];
  noPush: boolean;
  /** True once the op has an undo step of its own that typed values amend. */
  committed: boolean;
  /** commitSerial right after the op was applied; any other edit makes the op stale. */
  serial: number;
  variantId: string;
  /** Changes for each new drag, so the value field takes focus once per drag. */
  focus: number;
  /** Several parts moved together (id is GROUP_ID): which ones. */
  ids?: string[];
}
const lastOp = signal<LastOp | null>(null);
let opCounter = 0;
const XYZ = ['x', 'y', 'z'] as const;

/** What the dimension guide and value fields show: the live drag, or the last op while it is current. */
interface OpView {id: string; kind: DragKind; delta: Vec3 | number; live: boolean; focus: number}
const opView = computed<OpView | null>(() => {
  const ds = dragState.value;
  if (ds) return {id: ds.id, kind: ds.info, delta: ds.info.delta, live: true, focus: 0};
  const op = lastOp.value;
  if (!op || op.serial !== commitSerial.value || op.variantId !== activeVariant.value.id) return null;
  if (op.ids) {
    if (gizmoTarget() !== GROUP_ID || groupMembers().join() !== op.ids.join()) return null;
  } else if (selection.value.length !== 1 || selection.value[0] !== op.id || hiddenSet.value.has(op.id)) return null;
  return {id: op.id, kind: op.kind, delta: op.delta, live: false, focus: op.focus};
});

function guideOf(v: OpView | null): Guide | null {
  if (!v) return null;
  const k = v.kind;
  return k.kind === 'move'
    ? {kind: 'move', id: v.id, start: k.start, startRot: k.startRot, axes: k.axes, delta: v.delta as Vec3}
    : {kind: 'rotate', id: v.id, start: k.start, startRot: k.startRot, axis: k.axis, ref: k.ref ?? [1, 0, 0], angle: v.delta as number};
}

/** Re-apply the last op with exact values (mm per axis, or degrees), from the pre-drag parts. */
function applyOp(values: Partial<Record<'x' | 'y' | 'z' | 'r', number>>) {
  const op = lastOp.value;
  if (!op || op.serial !== commitSerial.value) return;
  const k = op.kind;
  const s = settingsNow.value;
  let pos = k.start;
  let rot = k.startRot;
  let dir: Vec3 | null = null;
  let delta: Vec3 | number;
  if (k.kind === 'move') {
    const d = [...(op.delta as Vec3)] as Vec3;
    for (const i of k.axes) {
      const v = values[XYZ[i]];
      if (v !== undefined) d[i] = round(v, 3);
    }
    pos = k.start.map((v, i) => round(v + d[i], 3)) as Vec3;
    dir = Math.hypot(...d) > 1e-9 ? d : null;
    delta = d;
  } else {
    const a = round(values.r ?? (op.delta as number), 3);
    rot = rotateAboutAxis(k.startRot, k.axis, a);
    delta = a;
  }
  let next = op.ids
    ? transformGroup(op.base, op.ids, k.kind, delta, k.start, k.axis)
    : op.base.map(p => (p.id === op.id ? {...p, position: pos, rotation: rot} : p));
  if (prefs.value.push && !op.noPush) next = applyPush(next, op.ids ?? op.id, s.clearance, dir, k.kind === 'move' ? delta as Vec3 : null, unitsNow.value, pairRulesNow.value);
  next = applyAutoFit(next, s);
  batch(() => {
    if (JSON.stringify(next) !== JSON.stringify(parts.value)) {
      commitParts((k.kind === 'rotate' ? 'rotate ' : 'move ') + (op.ids ? op.ids.length + ' parts' : 'part'), next, {amend: op.committed});
      lastOp.value = {...op, delta, committed: true, serial: commitSerial.value};
    } else {
      lastOp.value = {...op, delta};
    }
  });
}

/** Selected parts the handle can move: visible, not auto-fitted, not locked. */
const groupMembers = () => {
  const sel = new Set(selection.value);
  return parts.value.filter(p => sel.has(p.id) && !hiddenSet.value.has(p.id) && !isAutoFitted(p) && !p.locked).map(p => p.id);
};

/** Which part carries the move/rotate handle: one movable selected part, or GROUP_ID for several. */
const gizmoTarget = () => {
  const ids = groupMembers();
  if (selection.value.length === 1) return ids.length === 1 ? ids[0] : null;
  if (ids.length >= 2) return GROUP_ID;
  // Nothing picked and a section on: the handle moves and turns the section.
  return section.value && !selection.value.length ? SECTION_ID : null;
};

/** Pivot of a group move: centre of the members' bounds (committed positions). */
const groupPivot = (): Vec3 | null => {
  const ids = new Set(groupMembers());
  const b = unionBox(parts.value.filter(p => ids.has(p.id)).map(worldBox));
  return b ? b.min.map((v, i) => round((v + b.max[i]) / 2, 2)) as Vec3 : null;
};

const VIEW_KEYS: Record<string, ViewName> = {
  Digit1: 'front', Digit2: 'back', Digit3: 'left', Digit4: 'right', Digit5: 'top', Digit6: 'bottom', Digit7: 'iso', Digit8: 'dimetric',
  Numpad1: 'front', Numpad2: 'back', Numpad3: 'left', Numpad4: 'right', Numpad5: 'top', Numpad6: 'bottom', Numpad7: 'iso', Numpad8: 'dimetric'
};

function focusSelected() {
  if (!viewport) return;
  const ids = selection.value;
  viewport.fit(ids.length ? viewport.bounds(ids) : null);
}

/** Narrow screens: which side panel is open as a drawer. */
const drawer = signal<'parts' | 'inspector' | null>(null);
/** Box select tool (B). */
/** Which way a single part was dragged (for the snap's tie-break). */
function dragDir(base: Part[], next: Part[], id: string): Vec3 | null {
  const a = base.find(p => p.id === id), b = next.find(p => p.id === id);
  return a && b ? b.position.map((v, i) => v - a.position[i]) as Vec3 : null;
}

const boxSelect = signal(false);
/** Section cut through the view. */
const section = signal<Cut | null>(null);
/** The section's handle being dragged: what it does, and the section when it started (Esc puts it back). */
const sectionDrag = signal<{info: DragInfo; from: Cut} | null>(null);
/**
 * After a drag of the section's handle, the panel field to type the exact value in: the distance
 * after the blue arrow, the tilt that changed after a ring (as a part's move fields take focus).
 */
const sectionFocus = signal<{field: 'dist' | 'a' | 'b'; n: number} | null>(null);
let sectionFocusN = 0;
function focusAfterDrag(from: Cut, to: Cut, kind: DragInfo['kind']) {
  let field: 'dist' | 'a' | 'b' | null = null;
  if (kind === 'move') {
    if (Math.abs(sectionDistance(to) - sectionDistance(from)) > 1e-6) field = 'dist';
  } else {
    const t0 = sectionTilt(from), t1 = sectionTilt(to);
    const da = Math.abs(t1.a - t0.a), db = Math.abs(t1.b - t0.b);
    if (Math.max(da, db) > 1e-6) field = da >= db ? 'a' : 'b';
  }
  sectionFocus.value = field ? {field, n: ++sectionFocusN} : null;
}
/** Middle of what is on screen (a new section goes through it). */
const sceneCenter = (): Vec3 => {
  const b = metrics.value.overall;
  return b ? b.min.map((v, i) => round((v + b.max[i]) / 2, 1)) as Vec3 : [0, 0, 0];
};
/**
 * Start a cut across X, Y or Z through the middle, with its handle showing (parts let go). The
 * side towards the camera is taken away, so the cut faces are in view.
 */
function startSection(axis: 0 | 1 | 2) {
  const dir = viewport?.cameraInfo().dir;
  batch(() => {
    section.value = axisSection(axis, sceneCenter(), !!dir && dir[axis] < -1e-6);
    selection.value = [];
  });
}
const dropping = signal(false);

// ---------- top bar ----------
function TopBar() {
  const h = historyState.value;
  const p = project.value;
  return (
    <header class="topbar">
      <button type="button" class="brand" data-testid="brand" title="Home: what Design Packaging Studio does" onClick={() => { homeOpen.value = true; }}>
        <Logo />
        <span>Design Packaging Studio</span>
      </button>
      <span class="divider" />
      <input class="project-name" value={p.name} aria-label="Project name" title="Rename project"
        onChange={e => {
          const v = (e.target as HTMLInputElement).value.trim();
          if (v && v !== p.name) commit('rename project', d => { d.name = v; });
        }}
        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      <Menu label="Project" testId="project-menu" items={[
        {label: 'New empty project', icon: 'file-plus', onSelect: () => newProject('empty')},
        {label: 'Load sample project', icon: 'template', onSelect: () => newProject('sample')},
        {label: 'Open the 10-part phone example', icon: 'stack-3', testId: 'menu-phone', onSelect: () => store.openPhoneExample()},
        '-',
        {label: 'Open project (.dps)…', icon: 'folder-open', hint: 'Ctrl+O', testId: 'menu-open', onSelect: () => void openProject()},
        {label: 'Save project (.dps)', icon: 'device-floppy', hint: 'Ctrl+S', testId: 'menu-save', onSelect: () => void saveProject()},
        ...recent.value.slice(0, 4).map(r => ({label: 'Open recent: ' + r.name, icon: 'clock', onSelect: () => void openRecentProject(r.key)})),
        '-',
        {label: 'Compare configs', icon: 'table', testId: 'menu-compare', onSelect: () => { compareOpen.value = true; }},
        {label: 'Copy the view as a picture', icon: 'clipboard-copy', hint: 'Ctrl+C', testId: 'menu-copy-view', onSelect: () => void copyView()},
        {label: 'Snapshot of the view…', icon: 'camera', testId: 'menu-snapshot', onSelect: () => { snapshotOpen.value = true; }},
        {label: 'Download study report (PDF)', icon: 'file-type-pdf', testId: 'menu-report', onSelect: () => void downloadStudyReport()},
        {label: darkTheme.value ? 'Light theme' : 'Dark theme', icon: darkTheme.value ? 'sun' : 'moon', testId: 'menu-theme',
          onSelect: () => { prefs.value = {...prefs.value, theme: darkTheme.value ? 'light' : 'dark'}; }},
        {label: 'Keyboard shortcuts', icon: 'keyboard', hint: '?', onSelect: () => { showShortcuts.value = true; }},
        {label: 'About and licences', icon: 'info-circle', onSelect: () => { showAbout.value = true; }}
      ]} />
      <div class="history">
        <IconButton icon="arrow-back-up" label={h.canUndo ? `Undo ${h.undoLabel}` : 'Nothing to undo'} shortcut="Ctrl/Cmd+Z"
          disabled={!h.canUndo} onClick={undo} />
        <IconButton icon="arrow-forward-up" label={h.canRedo ? `Redo ${h.redoLabel}` : 'Nothing to redo'} shortcut="Shift+Ctrl/Cmd+Z"
          disabled={!h.canRedo} onClick={redo} />
      </div>
      <span class="spacer" />
      <Menu label="Add shape" icon="plus" primary align="right" testId="add-shape" items={[
        ...SHAPE_ORDER.map(t => ({label: SHAPES[t].label, icon: SHAPES[t].icon, onSelect: () => addShape(t)})),
        '-' as const,
        {label: 'Body options: Box, Shrink wrap, Organic, Pebble', icon: 'droplet', onSelect: () => generateCandidates()}
      ]} />
      <Menu label="Import" icon="upload" align="right" testId="import-menu" items={[
        {label: 'Parts library (step.parts)…', icon: 'library', testId: 'menu-library', onSelect: () => { libraryOpen.value = true; }},
        {label: 'STEP or STL file…', icon: 'file-3d', hint: 'or drop it', testId: 'menu-import-file', onSelect: () => void importModel()}
      ]} />
      <button type="button" class="btn" data-testid="export-open" title="Export (Ctrl+E)" onClick={() => { exportOpen.value = true; }}><Icon name="download" /> Export</button>
      <span class="drawer-toggles">
        <IconButton icon="layout-sidebar-left-collapse" label="Parts panel" active={drawer.value === 'parts'} onClick={() => { drawer.value = drawer.value === 'parts' ? null : 'parts'; }} />
        <IconButton icon="layout-sidebar-right-collapse" label="Inspector panel" active={drawer.value === 'inspector'} onClick={() => { drawer.value = drawer.value === 'inspector' ? null : 'inspector'; }} />
      </span>
      <span class="badge" title={`Built ${__BUILT__}`}>v{__VERSION__}{__MILESTONE__ ? ` · ${__MILESTONE__}` : ''}</span>
    </header>
  );
}

// ---------- dimensions card ----------
async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); } catch {
    const t = document.createElement('textarea');
    t.value = text;
    document.body.appendChild(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  }
}

function DimCard() {
  const m = metrics.value;
  const all = displayParts.value;
  const list = all.filter(p => !hiddenSet.value.has(p.id));
  const bodies = list.filter(p => p.role === 'body');
  const comps = all.filter(p => p.role === 'component');
  const boxes = (bodies.length ? bodies : list).map(p => m.boxes[p.id]).filter(Boolean);
  const size = boxes.length
    ? [0, 1, 2].map(i => Math.max(...boxes.map(b => b.max[i])) - Math.min(...boxes.map(b => b.min[i])))
    : null;
  const s = settingsNow.value;
  const u = unitName();
  const fitted = bodies.find(b => b.fit && b.fit !== 'off' && FITTABLE.has(b.shape.type));
  const generated = bodies.length === 1 && GENERATED.has(bodies[0].shape.type) ? bodies[0] : null;
  const gen = generated ? bodyStats(generated) : null;
  const one = bodies.length === 1 ? bodies[0] : null;
  const inner = one ? (generated ? (gen?.size ? gen.size.map(v => Math.max(0, v - 2 * s.wall)) : null) : innerSize(one, s.wall)) : null;
  const bodyVolume = bodies.reduce((t, p) => t + (bodyStats(p).volume ?? NaN), 0);
  const innerSp = one && !generated ? innerSpec(one, s.wall) : null;
  const innerVolume = one ? (innerSp ? shapeVolume(innerSp) : inner ? (generated && gen?.volume && gen.size ? gen.volume * (inner[0] * inner[1] * inner[2]) / (gen.size[0] * gen.size[1] * gen.size[2]) : inner[0] * inner[1] * inner[2]) : null) : null;
  const compVolume = comps.reduce((t, p) => t + shapeVolume(p.shape), 0);
  const packing = innerVolume ? compVolume / innerVolume : null;
  const bad = clearanceWarnings.value;
  const out = outsideIds.value;
  const ck = checks.value;
  const allBodies = all.filter(p => p.role === 'body');
  // One manual body that can fit: offer to switch it to Fit. Otherwise select the parts that stick out.
  const fixable = allBodies.length === 1 && FITTABLE.has(allBodies[0].shape.type) ? allBodies[0] : null;
  const drag = dragState.value;
  const text = () => [
    `${project.value.name} · ${activeVariant.value.name}`,
    size ? `Outer X × Y × Z: ${size.map(v => len(v)).join(' × ')} ${u}` : '',
    inner ? `Inner X × Y × Z: ${inner.map(v => len(v)).join(' × ')} ${u}` : '',
    bodies.length ? `Outer volume: ${vol(bodyVolume)}` : '',
    innerVolume ? `Inner volume: ${vol(innerVolume)}` : '',
    `Components: ${vol(compVolume)}`,
    packing ? `Packing ratio: ${(packing * 100).toFixed(1)}%` : '',
    ck.minWall !== null ? `Closest wall: ${len(ck.minWall)} ${u}` : '',
    `Checks: ${ck.passed}/${ck.count} pass${ck.issues.length ? ` · ${ck.issues.length} issue${ck.issues.length > 1 ? 's' : ''}` : ''}`
  ].filter(Boolean).join('\n');
  return (
    <div class="dimcard" data-testid="dimcard" aria-live="polite">
      <div class="dimcard-head">{bodies.length
        ? (generated ? `${SHAPES[generated.shape.type].label} body · outer size` : fitted ? 'Body · outer size · fitted' : 'Body · outer size')
        : 'Visible parts · overall'}
        <button type="button" class="unit-toggle" data-testid="unit-toggle" title="Show figures in mm or inches"
          onClick={() => { prefs.value = {...prefs.value, units: u === 'mm' ? 'in' : 'mm'}; }}>{u}</button></div>
      <div class="dims">
        {['X', 'Y', 'Z'].map((a, i) => (
          <div key={a} class="dim"><span class={'axis axis-' + a.toLowerCase()}>{a}</span>
            <span class="num" data-testid={'dim-' + a.toLowerCase()}>{size ? len(size[i]) : '—'}</span></div>
        ))}
      </div>
      <div class="dim-rows">
        {inner && <div class="kv" title={`Outer size minus a ${fmt(s.wall)} mm wall on each side`}><span>Inner</span>
          <span class="num" data-testid="inner-size">{inner.map(v => len(v)).join(' × ')}</span></div>}
        <div class="dim-details" hidden={!prefs.value.dimDetails}>
        <div class="kv"><span>Bounding box</span><span class="num">{size ? vol(size[0] * size[1] * size[2]) : '—'}</span></div>
        {gen && gen.minGap !== undefined && <div class="kv" title="Smallest distance from the inside of the wall to any component" data-testid="gen-clearance">
          <span>Inner clearance</span><span class="num">≥ {len(Math.max(0, gen.minGap - s.wall))} {u}</span></div>}
        {bodies.length > 0 && <div class="kv"><span>Outer volume</span><span class="num" data-testid="body-volume">{vol(bodyVolume)}</span></div>}
        {innerVolume !== null && <div class="kv"><span>Inner volume</span><span class="num" data-testid="inner-volume">{vol(innerVolume)}</span></div>}
        <div class="kv"><span>Components</span><span class="num" data-testid="comp-volume">{vol(compVolume)}</span></div>
        {packing !== null && <div class="kv" title="Component volume ÷ inner volume"><span>Packing ratio</span><span class="num" data-testid="packing">{(packing * 100).toFixed(1)}%</span></div>}
        {ck.minWall !== null && <div class="kv" title="Smallest gap from a component to the inside of a body wall (live check)"><span>Closest wall</span>
          <span class="num" data-testid="min-clearance">{len(ck.minWall)} {u}</span></div>}
        </div>
        {ck.count > 0 && (ck.issues.length === 0
          ? <div class="kv ok" data-testid="check-status"><span>Fit checks</span><span><Icon name="circle-check" size={13} /> {ck.passed}/{ck.count} pass</span></div>
          : <button type="button" class={'kv warnrow' + (ck.issues.some(i => i.severity === 'fail') ? ' is-fail' : '')} data-testid="check-status" title="Show the first issue"
              onClick={() => pickIssue(ck.issues[0])}>
              <span>Fit checks</span><span><Icon name="alert-triangle" size={13} /> {ck.issues.length} issue{ck.issues.length > 1 ? 's' : ''} · {ck.passed}/{ck.count} pass</span>
            </button>)}
        {comps.length > 1 && (bad.length === 0
          ? <div class="kv ok" data-testid="clearance-status"><span>Clearance</span><span><Icon name="circle-check" size={13} /> all ≥ {fmt(s.clearance)} mm</span></div>
          : <button type="button" class="kv warnrow" data-testid="clearance-status" title="Select the closest pair"
              onClick={() => { selection.value = [bad[0].a, bad[0].b]; }}>
              <span>Clearance</span><span><Icon name="alert-triangle" size={13} /> {bad.length} pair{bad.length > 1 ? 's' : ''} under {fmt(s.clearance)} mm</span>
            </button>)}
        {out.length > 0 && (
          <button type="button" class="kv warnrow" data-testid="outside-status"
            title={fixable ? 'The body is sized by hand. Switch it to Fit so it grows around every component.' : 'Select the components outside the body'}
            onClick={() => { if (fixable) setFit(fixable.id, 'fit'); else selection.value = [...out]; }}>
            <span>Outside body</span>
            <span><Icon name="alert-triangle" size={13} /> {out.length} part{out.length > 1 ? 's' : ''}{fixable ? ' · Fit body' : ''}</span>
          </button>
        )}
        {drag && drag.info.kind && <div class="kv drag-note"><span>{drag.info.noPush || !prefs.value.push ? 'Push off' : 'Pushed'}</span>
          <span class="num">{drag.info.noPush || !prefs.value.push ? '—' : `${drag.pushed} part${drag.pushed === 1 ? '' : 's'}`}</span></div>}
      </div>
      <div class="dimcard-foot">
        <button type="button" class="link" data-testid="dims-copy" onClick={() => { void copyText(text()); notify('Figures copied'); }}><Icon name="clipboard-copy" size={13} /> Copy</button>
        <button type="button" class="link" data-testid="dims-csv" onClick={() => {
          const p = project.value;
          const v = activeVariant.value;
          const row = variantStats(p, v, hiddenSet.value, b => derived.value[b.id]?.enc ?? null, checks.value);
          download(statsCsv([row], u), safeName(p.name + ' ' + v.name) + '.csv', 'text/csv');
        }}><Icon name="download" size={13} /> CSV</button>
        <button type="button" class="link" onClick={() => { compareOpen.value = true; }}><Icon name="table" size={13} /> Compare</button>
        <button type="button" class="link dim-more" data-testid="dims-more" aria-expanded={!!prefs.value.dimDetails}
          onClick={() => { prefs.value = {...prefs.value, dimDetails: !prefs.value.dimDetails}; }}>{prefs.value.dimDetails ? 'Less' : 'Details'}</button>
      </div>
    </div>
  );
}

// ---------- body options (Box, Organic, Pebble) ----------
/** Keep-outs (hatched, red when intruded) and inner walls of hollow bodies, for the viewport. */
const decor = computed<Record<string, Decor>>(() => {
  const out: Record<string, Decor> = {};
  const bad = new Set(checks.value.issues.filter(i => i.kind === 'keepout').map(i => i.a));
  for (const p of intrusionsOwners()) bad.add(p);
  const wall = settingsNow.value.wall;
  for (const p of displayParts.value) {
    const d: Decor = {};
    const k = keepoutShape(p);
    if (k) d.keepout = {key: shapeKey(k.spec) + '|' + k.offset.join(), geometry: () => shapeGeometry(k.spec), offset: k.offset, state: bad.has(p.id) ? 'fail' : 'ok'};
    if (p.role === 'body' && p.hollow) {
      const inner = innerSpec(p, wall);
      if (inner) d.inner = {key: shapeKey(inner), geometry: () => shapeGeometry(inner)};
    }
    if (d.keepout || d.inner) out[p.id] = d;
  }
  return out;
});
const intrusionsOwners = () => store.intrusions.value.map(c => c.a);

/** Generated surfaces for the viewport, keyed so a mesh is rebuilt only when its result changes. */
const surfaces = computed<Record<string, Surface>>(() => {
  const out: Record<string, Surface> = {};
  for (const [id, d] of Object.entries(derived.value)) {
    if (d.enc) out[id] = {key: d.quality + ':' + d.key, positions: d.enc.positions, normals: d.enc.normals, indices: d.enc.indices};
  }
  return out;
});

const KIND_LABEL: Record<BodyKind, string> = {box: 'Box', wrap: 'Shrink wrap', organic: 'Organic', pebble: 'Pebble'};
const KIND_ICON: Record<BodyKind, string> = {box: 'box', wrap: 'shape-2', organic: 'droplet', pebble: 'egg'};
const KIND_COLOR: Record<BodyKind, string> = {box: BODY_COLORS.cuboid, wrap: BODY_COLORS.wrap, organic: BODY_COLORS.organic, pebble: BODY_COLORS.pebble};
const KIND_HINT: Record<BodyKind, string> = {
  box: 'A rounded box fitted around the components',
  wrap: 'Drawn tight over the components: straight runs, few curves, steps in only at wide hollows',
  organic: 'Follows each component, blending between neighbours',
  pebble: 'A smooth, rounded form around everything'
};

/**
 * Body type switch for the housing, always at the top of the view: Box, Organic, Pebble.
 * With options out, each segment shows one (size, volume and change against the box); without,
 * the current type is lit and clicking another builds the options and shows that one.
 */
function BodyTypeBar() {
  if (!displayParts.value.some(p => p.role === 'component')) return null;
  const group = candidates.value;
  const main = group.length ? null : mainBody.value;
  const hid = hiddenSet.value;
  const m = metrics.value;
  const byKind = (k: BodyKind) => (group.length ? group.find(p => kindOf(p) === k) : main && kindOf(main) === k ? main : undefined);
  const shown = group.filter(p => !hid.has(p.id));
  const sel = selection.value.length === 1 ? group.find(p => p.id === selection.value[0]) : undefined;
  const pick = sel && !hid.has(sel.id) ? sel : shown.length === 1 ? shown[0] : undefined;
  const boxPart = byKind('box');
  const boxVol = boxPart ? bodyStats(boxPart).volume : null;
  const busy = new Set(deriving.value);
  return (
    <div class="typebar-wrap">
      <div class="typebar" data-testid="body-type-bar" role="group" aria-label="Body type">
        <span class="typebar-label">Body type</span>
        <div class="typebar-seg">
          {BODY_KINDS.map(k => {
            const p = byKind(k);
            const on = !!p && !hid.has(p.id);
            const st = p ? bodyStats(p, m.boxes[p.id], displayParts.value) : null;
            const pct = boxVol && st?.volume && p !== boxPart ? Math.round((st.volume / boxVol - 1) * 100) : null;
            const vol = volShort(st?.volume);
            return (
              <div key={k} class={'tseg' + (on ? ' is-on' : '') + (pick && p?.id === pick.id ? ' is-picked' : '') + (p ? '' : ' is-new')}
                data-testid={'option-' + k}>
                <button type="button" class="tseg-main" aria-pressed={on} data-testid={'body-type-' + k}
                  title={`${KIND_LABEL[k]}: ${KIND_HINT[k].toLowerCase()}.${st?.size ? ` Outer ${st.size.map(v => v.toFixed(1)).join(' × ')} mm, ${vol}.` : ''} ${p ? (group.length ? 'Click to show this option.' : 'This is the current body.') : 'Click to build it and compare.'}`}
                  onClick={() => showBodyType(k)}>
                  <span class="tseg-swatch" style={{background: p?.color ?? KIND_COLOR[k]}}><Icon name={KIND_ICON[k]} size={15} /></span>
                  <span class="tseg-text">
                    <span class="tseg-name">{KIND_LABEL[k]}
                      {p && (busy.has(p.id) || st?.stale) && <span class="spin"><Icon name="loader-2" size={11} /></span>}</span>
                    <span class={'tseg-stats num' + (st?.stale ? ' is-stale' : '')} data-testid={'option-stats-' + k}>
                      {!p ? 'Click to compare' : vol || 'building…'}
                      {pct !== null && <span class={'option-delta' + (pct < 0 ? ' is-less' : '')}>{pct > 0 ? '+' : ''}{pct}%</span>}
                    </span>
                  </span>
                </button>
                {group.length > 0 && p && (
                  <button type="button" class="tseg-eye" aria-pressed={on} aria-label={(on ? 'Hide ' : 'Show ') + KIND_LABEL[k]}
                    title={on ? `Hide the ${KIND_LABEL[k].toLowerCase()} body` : `Show the ${KIND_LABEL[k].toLowerCase()} body alongside the others`}
                    onClick={() => toggleHidden(p.id)}><Icon name={on ? 'eye' : 'eye-off'} size={14} /></button>
                )}
              </div>
            );
          })}
        </div>
        {group.length > 1 && (
          <button type="button" class="btn btn-primary typebar-keep" data-testid="keep-option" disabled={!pick}
            title={pick ? `Keep the ${KIND_LABEL[kindOf(pick)!].toLowerCase()} body and remove the other options` : 'Show just one option, or select one, to keep it'}
            onClick={() => pick && keepCandidate(pick.id)}><Icon name="check" size={15} /> {pick ? `Keep ${KIND_LABEL[kindOf(pick)!]}` : 'Keep one'}</button>
        )}
      </div>
    </div>
  );
}

// ---------- readout next to the move/rotate handle ----------
/** The section's handle: where the plane is along its cut axis, and its tilt about the other two. */
function SectionHud({hudRef}: {hudRef: {current: HTMLDivElement | null}}) {
  const c = section.value;
  if (!c) return null;
  const A = 'XYZ'[c.base];
  const tilt = sectionTilt(c);
  const [ia, ib] = TILT_AXES[c.base];
  const d = sectionDrag.value;
  const moved = d && d.info.kind === 'move' ? sectionDistance(c) - sectionDistance(d.from) : null;
  const t0 = d && d.info.kind === 'rotate' ? sectionTilt(d.from) : null;
  return (
    <div class="hud" ref={hudRef} data-testid="gizmo-hud">
      <div class="hud-name">Section across {A}{c.axis === null ? ', tilted' : ''}<span class="hud-tag"> · keeps {c.flip ? '+' : '−'}{c.axis !== null ? 'XYZ'[c.axis] : 'N'}</span></div>
      <div class="hud-row">
        <span class={'hud-cell' + (moved ? ' is-live' : '')}><b class={'axis axis-' + A.toLowerCase()}>{A}</b><span class="num" data-testid="hud-section-offset">{len(sectionDistance(c), 1)}</span></span>
        <span class="hud-unit">{unitName()}</span>
      </div>
      <div class="hud-row" title={`Tilt about ${'XYZ'[ia]} and ${'XYZ'[ib]}: 0° is square to ${A}`}>
        <b>Tilt</b>
        {([[ia, tilt.a, t0?.a], [ib, tilt.b, t0?.b]] as const).map(([ax, v, was]) => (
          <span key={ax} class={'hud-cell' + (was !== undefined && Math.abs(v - was) > 1e-6 ? ' is-live' : '')}>
            <b class={'axis axis-' + 'xyz'[ax]}>{'XYZ'[ax]}</b><span class="num" data-testid={'hud-tilt-' + 'xyz'[ax]}>{fmt(v, 1)}°</span>
          </span>
        ))}
      </div>
      {d && (
        <div class="hud-delta">
          {d.info.kind === 'move'
            ? `Δ ${A} ${moved! > 0 ? '+' : ''}${len(moved!, 1)} ${unitName()}`
            : `Δ ${typeof d.info.delta === 'number' && d.info.delta > 0 ? '+' : ''}${d.info.delta}°`}
        </div>
      )}
    </div>
  );
}

const HUD_AXES = ['X', 'Y', 'Z'];
function GizmoHud({hudRef}: {hudRef: {current: HTMLDivElement | null}}) {
  const id = gizmoTarget();
  if (id === SECTION_ID) return <SectionHud hudRef={hudRef} />;
  const group = id === GROUP_ID;
  const piv = group ? groupPivot() : null;
  const found = id && !group ? displayParts.value.find(x => x.id === id) : null;
  const p = group && piv ? {name: `${groupMembers().length} parts`, position: piv, rotation: [0, 0, 0] as Vec3} : found;
  if (!p) return null;
  const drag = dragState.value?.id === id ? dragState.value : null;
  const delta = drag?.info.delta;
  const shownPos = group && drag && drag.info.kind === 'move' && Array.isArray(delta) ? p.position.map((v, i) => v + delta[i]) : p.position;
  return (
    <div class="hud" ref={hudRef} data-testid="gizmo-hud">
      <div class="hud-name">{p.name}{group && <span class="hud-tag"> · about their centre</span>}</div>
      <div class="hud-row">
        {HUD_AXES.map((a, i) => (
          <span key={a} class={'hud-cell' + (drag?.info.kind === 'move' && Array.isArray(delta) && delta[i] !== 0 ? ' is-live' : '')}>
            <b class={'axis axis-' + a.toLowerCase()}>{a}</b><span class="num" data-testid={'hud-' + a.toLowerCase()}>{shownPos[i].toFixed(1)}</span>
          </span>
        ))}
        <span class="hud-unit">mm</span>
      </div>
      <div class="hud-row">
        {HUD_AXES.map((a, i) => (
          <span key={a} class={'hud-cell' + (drag?.info.kind === 'rotate' && drag.info.handle === 'r' + a.toLowerCase() ? ' is-live' : '')}>
            <b class={'axis axis-' + a.toLowerCase()}>R{a.toLowerCase()}</b><span class="num" data-testid={'hud-r' + a.toLowerCase()}>{group ? (drag?.info.kind === 'rotate' && drag.info.axis === i ? fmt(delta as number, 1) : '0') : fmt(p.rotation[i], 1)}°</span>
          </span>
        ))}
      </div>
      {drag && (
        <div class="hud-delta">
          {drag.info.kind === 'move' && Array.isArray(delta)
            ? 'Δ ' + delta.map((v, i) => v ? `${HUD_AXES[i]} ${v > 0 ? '+' : ''}${v.toFixed(1)}` : '').filter(Boolean).join(' · ') || 'Δ 0'
            : `Δ ${typeof delta === 'number' && delta > 0 ? '+' : ''}${delta}°`}
          {!drag.info.noPush && prefs.value.push && drag.pushed > 0 && <span> · pushed {drag.pushed}</span>}
        </div>
      )}
    </div>
  );
}

// ---------- move / rotate value fields on the dimension guide ----------
const signed = (v: number) => (v > 0 ? '+' : '') + fmt(v, 2);
const EDIT_KEY = /^[0-9.,+\-*/() ]$/;

function readFields(wrap: HTMLElement | null): Partial<Record<'x' | 'y' | 'z' | 'r', number>> | null {
  const out: Partial<Record<'x' | 'y' | 'z' | 'r', number>> = {};
  for (const el of wrap?.querySelectorAll<HTMLInputElement>('input[data-key]') ?? []) {
    const v = evaluate(el.value);
    if (v === null) {
      el.classList.add('is-bad');
      return null;
    }
    el.classList.remove('is-bad');
    out[el.dataset.key as 'x'] = v;
  }
  return out;
}

/** Show the applied values in the fields again (e.g. "10+5" becomes "+15"). */
function refreshFields(wrap: HTMLElement | null) {
  const op = lastOp.value;
  if (!op) return;
  for (const el of wrap?.querySelectorAll<HTMLInputElement>('input[data-key]') ?? []) {
    const key = el.dataset.key!;
    el.value = signed(key === 'r' ? op.delta as number : (op.delta as Vec3)[XYZ.indexOf(key as 'x')]);
    el.classList.remove('is-bad');
  }
}

function OpFields({wrapRef}: {wrapRef: {current: HTMLDivElement | null}}) {
  const v = opView.value;
  useEffect(() => { viewport?.requestRender(); });
  // After each drag, put the cursor in the main value so a number + Enter sets it exactly.
  // Layout effect: focus lands in the same frame as release, so fast typing isn't lost.
  useLayoutEffect(() => {
    if (!v || v.live) return;
    const el = wrapRef.current?.querySelector<HTMLInputElement>('input[data-primary]');
    el?.focus({preventScroll: true});
    el?.select();
  }, [v?.focus, v?.live]);
  if (!v) return null;
  const k = v.kind;
  const fields = k.kind === 'move'
    ? k.axes.map(i => ({key: XYZ[i], axis: XYZ[i], label: 'Δ' + XYZ[i].toUpperCase(), value: (v.delta as Vec3)[i], unit: 'mm',
      title: `Distance moved along ${XYZ[i].toUpperCase()}`}))
    : [{key: 'r', axis: XYZ[k.axis], label: 'R' + XYZ[k.axis], value: v.delta as number, unit: '°',
      title: `Angle turned about ${XYZ[k.axis].toUpperCase()}`}];
  const primary = fields.reduce((best, f) => (Math.abs(f.value) > Math.abs(best.value) + 1e-9 ? f : best), fields[0]).key;

  const submit = (input: HTMLInputElement, keepFocus: boolean) => {
    const values = readFields(wrapRef.current);
    if (!values) return;
    applyOp(values);
    refreshFields(wrapRef.current);
    if (keepFocus) input.select(); else input.blur();
  };
  const onKey = (e: KeyboardEvent) => {
    const input = e.currentTarget as HTMLInputElement;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'Enter') { e.preventDefault(); submit(input, false); return; }
    if (e.key === 'Escape') { e.preventDefault(); input.blur(); lastOp.value = null; return; }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const cur = evaluate(input.value) ?? 0;
      const step = (e.shiftKey ? 10 : e.altKey ? 0.1 : 1) * (e.key === 'ArrowUp' ? 1 : -1);
      input.value = fmt(cur + step, 3);
      submit(input, true);
      return;
    }
    if (mod) {
      // Copy, paste, select all and cut stay in the field; undo, redo and duplicate act on the model.
      if (['KeyZ', 'KeyY', 'KeyD'].includes(e.code)) { input.blur(); handleShortcut(e); }
      return;
    }
    if (e.key.length === 1 && !EDIT_KEY.test(e.key) || /^F\d+$/.test(e.key)) {
      // Not part of a number: leave the field and treat the key as a shortcut (F to fit, H to hide, ...).
      input.blur();
      handleShortcut(e);
    }
  };
  return (
    <div class={'opfields' + (v.live ? ' is-live' : '')} ref={wrapRef} data-testid="op-fields">
      {fields.map(f => (
        <label key={(v.live ? 'live' : 'edit' + v.focus) + f.key} class="opfield" data-key={f.key} data-testid={'op-' + f.key} title={f.title}>
          <b class={'axis axis-' + f.axis}>{f.label}</b>
          {v.live
            ? <input class="num" readOnly tabIndex={-1} value={signed(f.value)} data-key={f.key} aria-label={f.title} />
            : <input class="num" defaultValue={signed(f.value)} data-key={f.key} aria-label={f.title + ' (type a value, Enter to apply)'}
                inputMode="decimal" spellcheck={false} autocomplete="off" data-primary={f.key === primary ? '' : undefined}
                onKeyDown={onKey} onFocus={e => (e.currentTarget as HTMLInputElement).select()}
                onBlur={e => {
                  // Leaving the fields without Enter discards what was typed; Tab between fields keeps it.
                  const to = e.relatedTarget as Node | null;
                  if (!to || !wrapRef.current?.contains(to)) refreshFields(wrapRef.current);
                }} />}
          <span class="opunit">{f.unit}</span>
        </label>
      ))}
    </div>
  );
}

// ---------- viewport toolbar ----------
function ViewToolbar() {
  const views: [ViewName, string, string, string][] = [
    ['front', 'Front', '1', 'Front'], ['back', 'Back', '2', 'Back'], ['left', 'Left', '3', 'Left'], ['right', 'Right', '4', 'Right'],
    ['top', 'Top', '5', 'Top'], ['bottom', 'Bottom', '6', 'Bottom'],
    ['iso', 'Iso', '7', 'Isometric: the three axes at the same scale'],
    ['dimetric', 'Dimetric', '8', 'Dimetric: width and height at the same scale, depth at half']
  ];
  const persp = projection.value === 'perspective';
  const pf = prefs.value;
  const clr = settingsNow.value.clearance;
  return (
    <div class="viewbar" role="toolbar" aria-label="View">
      <button type="button" class={'vb vb-toggle' + (boxSelect.value ? ' is-on' : '')} aria-pressed={boxSelect.value} data-testid="box-select"
        title="Box select (B): drag left to right to pick parts wholly inside, right to left to pick parts touched. Shift adds."
        onClick={() => { boxSelect.value = !boxSelect.value; }}><Icon name="marquee-2" /> Box</button>
      <Menu label={section.value ? `Section ${section.value.axis !== null ? 'XYZ'[section.value.axis] : '(tilted)'}` : 'Section'} icon="slice" up testId="section-menu" items={[
        {label: 'No section', hint: section.value ? '' : '✓', onSelect: () => { section.value = null; }},
        ...([0, 1, 2] as const).map(axis => ({label: `Cut across ${'XYZ'[axis]}`, hint: section.value?.axis === axis ? '✓' : '', testId: 'section-' + 'xyz'[axis],
          onSelect: () => startSection(axis)}))
      ]} />
      <label class="vb vb-opacity" title="Body opacity">
        <Icon name="contrast-2" />
        <input type="range" min={0.04} max={0.9} step={0.02} value={pf.bodyOpacity} aria-label="Body opacity" data-testid="opacity"
          onInput={e => { prefs.value = {...prefs.value, bodyOpacity: +(e.target as HTMLInputElement).value}; }} />
      </label>
      <span class="vb-sep" />
      {views.map(([v, label, key, title]) => (
        <button key={v} type="button" class="vb" title={`${title} view (${key})`} data-testid={'view-' + v}
          onClick={() => viewport?.setView(v)}>{label}</button>
      ))}
      <span class="vb-sep" />
      <IconButton icon="maximize" label="Fit all" shortcut="F" onClick={() => viewport?.fit()} />
      <button type="button" class="vb" data-testid="snapshot-open" title="Snapshot: copy this view to the clipboard or download it, also for every config (Ctrl/Cmd+C copies)"
        onClick={() => { snapshotOpen.value = true; }}><Icon name="camera" /> Snapshot</button>
      <IconButton icon="focus-centered" label="Focus selected" shortcut="Shift+F" onClick={focusSelected} />
      <div class="vb-seg" role="radiogroup" aria-label="Projection" data-testid="projection" title="Projection (O switches)">
        <Icon name="perspective" />
        {([['perspective', 'Perspective', 'Perspective: far things look smaller'], ['orthographic', 'Orthographic', 'Orthographic: no perspective, parallel lines stay parallel and sizes are true at any depth']] as const).map(([v, label, tip]) => (
          <button key={v} type="button" role="radio" aria-checked={persp === (v === 'perspective')} data-testid={'proj-' + v} title={`${tip} (O)`}
            class={'vb vb-toggle' + (persp === (v === 'perspective') ? ' is-on' : '')}
            onClick={() => { projection.value = v; }}>{label}</button>
        ))}
      </div>
      <span class="vb-sep" />
      <button type="button" class={'vb vb-toggle' + (pf.push ? ' is-on' : '')} aria-pressed={pf.push} data-testid="push-toggle"
        title={`Push neighbouring components to keep ${fmt(clr)} mm clearance while moving or resizing (hold Alt to skip)`}
        onClick={() => { prefs.value = {...pf, push: !pf.push}; }}>
        <Icon name="arrows-split" /> Push {fmt(clr)} mm
      </button>
      <Menu label={`Snap ${pf.snapMove ? fmt(pf.snapMove) + ' mm' : 'off'} · ${pf.snapRotate ? pf.snapRotate + '°' : 'off'}`}
        icon="magnet" align="right" up testId="snap-menu" items={[
          ...[0, 0.1, 0.5, 1, 5, 10].map(v => ({
            label: v ? `Move in ${fmt(v)} mm steps` : 'Move freely', hint: pf.snapMove === v ? '✓' : '',
            onSelect: () => { prefs.value = {...prefs.value, snapMove: v}; }
          })),
          '-' as const,
          ...[0, 5, 15, 45, 90].map(v => ({
            label: v ? `Rotate in ${v}° steps` : 'Rotate freely', hint: pf.snapRotate === v ? '✓' : '',
            onSelect: () => { prefs.value = {...prefs.value, snapRotate: v}; }
          }))
        ]} />
    </div>
  );
}

/**
 * Section controls: where the plane is along its cut axis (slider and a typed distance), its tilt
 * about the other two axes (0° is a square cut), the handle (shown on the plane whenever no part is
 * picked), which side to keep, and the hatched cut faces. After a drag of the handle the matching
 * field takes the cursor, so a number and Enter set the exact distance or angle.
 */
function SectionPanel() {
  const c = section.value;
  const ref = useRef<HTMLDivElement>(null);
  const f = sectionFocus.value;
  useLayoutEffect(() => {
    if (!f) return;
    const sel = `[data-testid=${f.field === 'dist' ? 'section-dist' : 'section-tilt-' + f.field}]`;
    // On the next frame, after the fields show the final values (a later value would drop the selection).
    requestAnimationFrame(() => {
      const el = ref.current?.querySelector<HTMLInputElement>(sel);
      el?.focus({preventScroll: true});
      el?.select();
    });
    sectionFocus.value = null; // once: a later cut doesn't take the cursor
  }, [f?.n]);
  if (!c) return null;
  const A = 'XYZ'[c.base];
  const dist = sectionDistance(c);
  const [lo, hi] = distanceRange(c, metrics.value.overall);
  const u = unitName(), inch = u === 'in';
  const tilt = sectionTilt(c);
  const [ia, ib] = TILT_AXES[c.base];
  const handleOn = gizmoTarget() === SECTION_ID;
  const hatch = prefs.value.sectionHatch !== false;
  // In a field, keys that can't be part of a number leave it and act as shortcuts (X ends the cut, F fits, …).
  const passKeys = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.tagName !== 'INPUT' || (t as HTMLInputElement).type === 'range' || e.metaKey || e.ctrlKey) return;
    if (e.key.length === 1 && !EDIT_KEY.test(e.key)) {
      e.preventDefault();
      t.blur();
      handleShortcut(e);
    }
  };
  return (
    <div class="section-panel" data-testid="section-panel" ref={ref} onKeyDown={passKeys}>
      <b class={'axis ' + (c.axis !== null ? 'axis-' + 'xyz'[c.axis] : 'axis-free')} title={c.axis !== null ? `Cut across ${A}` : `A cut across ${A}, tilted`}>{c.axis !== null ? A : '∠'}</b>
      <input type="range" min={lo} max={hi} step={0.5} value={dist} aria-label={`Section position along ${A}`} data-testid="section-offset"
        onInput={e => { section.value = withDistance(c, +(e.target as HTMLInputElement).value); }} />
      <span class="section-dist" title={`Where the plane is along ${A} (its pivot's ${A}). Type a value, or drag the handle's blue arrow.`}>
        <NumberField label="Distance" compact value={inch ? dist / 25.4 : dist} unit={u} step={inch ? 0.05 : 0.5} testId="section-dist"
          onChange={v => { section.value = withDistance(section.value!, inch ? v * 25.4 : v); }} />
      </span>
      <span class="section-turn" title={`Tilt of the plane about ${'XYZ'[ia]} and ${'XYZ'[ib]}, degrees: 0° is square to ${A}. Type a value, or drag the handle's rings.`}>
        <span class="section-turn-label">Tilt</span>
        <span class={'tilt-' + 'xyz'[ia]}>
          <NumberField label={'XYZ'[ia]} compact unit="°" step={5} value={tilt.a} testId="section-tilt-a"
            onChange={v => { const s = section.value!; section.value = withTilt(s, v, sectionTilt(s).b); }} />
        </span>
        <span class={'tilt-' + 'xyz'[ib]}>
          <NumberField label={'XYZ'[ib]} compact unit="°" step={5} value={tilt.b} testId="section-tilt-b"
            onChange={v => { const s = section.value!; section.value = withTilt(s, sectionTilt(s).a, v); }} />
        </span>
      </span>
      <button type="button" class={'vb vb-toggle' + (handleOn ? ' is-on' : '')} aria-pressed={handleOn} data-testid="section-handle"
        title="Move or turn the section with the handle, as you move a part (shown when no part is picked)"
        onClick={() => { selection.value = []; }}><Icon name="arrows-move" size={14} /> Handle</button>
      <button type="button" class="vb" data-testid="section-flip" title="Keep the other side" onClick={() => { section.value = {...c, flip: !c.flip}; }}><Icon name="arrows-left-right" size={14} /> Flip</button>
      <button type="button" class={'vb vb-toggle' + (hatch ? ' is-on' : '')} aria-pressed={hatch} data-testid="section-hatch"
        title="Hatch the cut faces: each part its own pattern, different from the parts next to it"
        onClick={() => { prefs.value = {...prefs.value, sectionHatch: !hatch}; }}><Icon name="texture" size={14} /> Hatch</button>
      <button type="button" class="icon-btn" aria-label="End section" onClick={() => { section.value = null; }}><Icon name="x" size={14} /></button>
    </div>
  );
}

// ---------- variants ----------
function VariantBar() {
  const p = project.value;
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <footer class="variantbar">
      <span class="vbar-label">Configs</span>
      <div class="tabs" role="tablist" aria-label="Configs">
        {p.variants.map(v => {
          const on = v.id === p.activeVariantId;
          return (
            <div key={v.id} class={'tab' + (on ? ' is-on' : '')} role="tab" aria-selected={on} data-testid="variant-tab"
              onClick={() => switchVariant(v.id)} onDblClick={() => setEditing(v.id)} title="Double-click to rename">
              {editing === v.id ? (
                <input class="rename" value={v.name} aria-label="Config name" ref={el => el?.focus()}
                  onKeyDown={e => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') setEditing(null);
                    e.stopPropagation();
                  }}
                  onBlur={e => { renameVariant(v.id, (e.target as HTMLInputElement).value); setEditing(null); }} />
              ) : <span>{v.name}</span>}
              <span class="tab-count">{v.parts.length}</span>
              {on && p.variants.length > 1 && (
                <span class="tab-move">
                  <button type="button" class="tab-x" aria-label={'Move ' + v.name + ' left'} title="Move left" disabled={p.variants[0].id === v.id}
                    onClick={e => { e.stopPropagation(); moveVariant(v.id, -1); }}><Icon name="chevron-left" size={12} /></button>
                  <button type="button" class="tab-x" aria-label={'Move ' + v.name + ' right'} title="Move right" disabled={p.variants.at(-1)!.id === v.id}
                    onClick={e => { e.stopPropagation(); moveVariant(v.id, 1); }}><Icon name="chevron-right" size={12} /></button>
                </span>
              )}
              {p.variants.length > 1 && (
                <button type="button" class="tab-x" aria-label={'Delete ' + v.name} title="Delete config (undo with Ctrl/Cmd+Z)"
                  onClick={e => { e.stopPropagation(); deleteVariant(v.id); }}><Icon name="x" size={12} /></button>
              )}
            </div>
          );
        })}
        <IconButton icon="plus" label="Duplicate this config" onClick={duplicateVariant} class="tab-add" />
      </div>
      <button type="button" class="btn btn-sm" data-testid="compare-open" onClick={() => { compareOpen.value = true; }}><Icon name="table" /> Compare</button>
      <span class="spacer" />
      <span class="status">Z up · {unitName()} · wall {fmt(p.settings.wall)} mm · clearance {fmt(settingsNow.value.clearance)} mm{activeVariant.value.clearance !== undefined ? ' (config)' : ''}</span>
      <IconButton icon="keyboard" label="Keyboard shortcuts" shortcut="?" onClick={() => { showShortcuts.value = true; }} />
    </footer>
  );
}

// ---------- overlays ----------
function Toast() {
  const t = toast.value;
  const [hold, setHold] = useState(false);
  useEffect(() => {
    if (!t || hold) return;
    // Messages with a button (Undo) stay longer.
    const timer = setTimeout(() => { if (toast.value?.id === t.id) toast.value = null; }, t.actions ? 7000 : 2600);
    return () => clearTimeout(timer);
  }, [t?.id, hold]);
  if (!t) return null;
  return (
    <div class={'toast' + (t.actions ? ' has-actions' : '')} role="status" key={t.id} data-testid="toast"
      onPointerEnter={() => setHold(true)} onPointerLeave={() => setHold(false)}>
      <span>{t.text}</span>
      {t.actions?.map(a => (
        <button key={a.label} type="button" class="toast-btn" data-testid={'toast-' + a.label.split(' ')[0].toLowerCase()}
          onClick={() => { toast.value = null; a.run(); }}>{a.label}</button>
      ))}
    </div>
  );
}

/** While the pointer is on a Delete control: what goes and what the body becomes. */
function DeleteBanner() {
  const ids = deletePreview.value;
  if (!ids?.length) return null;
  const effect = deleteEffect(ids);
  return (
    <div class="delete-banner" role="status" data-testid="delete-banner">
      <Icon name="trash" size={14} /> Delete {ids.length === 1 ? '1 part' : ids.length + ' parts'}{effect ? ': ' + effect : ''}
    </div>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Orbit', 'Left-drag on the view, or arrow keys'],
  ['Pan', 'Right-drag, Shift + left-drag, or Shift + arrow keys'],
  ['Zoom', 'Scroll or pinch (zooms toward the pointer), + and −'],
  ['Standard views', '1 Front · 2 Back · 3 Left · 4 Right · 5 Top · 6 Bottom · 7 Isometric · 8 Dimetric'],
  ['Fit all / focus selected', 'F / Shift + F, or double-click empty space / a part'],
  ['Perspective or orthographic', 'O'],
  ['Select / add to selection', 'Click / Shift-click in the view · in the list: Ctrl/Cmd-click adds, Shift-click selects a range'],
  ['Parts in an assembly', 'Click picks the part (it moves on its own) · double-click picks its assembly, again for the next one out'],
  ['Select all components', 'Ctrl/Cmd + A'],
  ['Make sub-assembly / ungroup', 'Ctrl/Cmd + G / Ctrl/Cmd + Shift + G (a sub-assembly moves as one) · or right-click'],
  ['Part menu', 'Right-click a part in the view or the list'],
  ['Box select', 'B, then drag: left to right picks parts wholly inside, right to left picks parts touched · Shift adds'],
  ['Move several parts', 'Select them (Shift-click or box), then drag the handle at their centre'],
  ['Lock / unlock selected', 'L (locked parts are not moved or pushed)'],
  ['Section cut', 'X toggles a cut across Z; the toolbar picks the axis'],
  ['Open / save project', 'Ctrl/Cmd + O / Ctrl/Cmd + S'],
  ['Import files', 'Drop STEP, STL or .dps files on the view (several at once)'],
  ['Export', 'Ctrl/Cmd + E'],
  ['Copy the view as a picture', 'Ctrl/Cmd + C (with no text selected) · Snapshot in the toolbar for options and every config'],
  ['Move a part', 'Drag an arrow (one axis), a square (one plane) or the centre dot (screen plane)'],
  ['Rotate a part', 'Drag a ring: red about X, green about Y, blue about Z'],
  ['While dragging', 'Ctrl/Cmd: no snapping · Alt: don’t push neighbours · Esc: cancel'],
  ['Exact move or angle', 'After a drag (or a click on a handle) type the distance or angle, then Enter · ↑/↓ step · Esc closes'],
  ['Hide selected / show all', 'H / Alt + H'],
  ['Isolate selected', 'I (press again to restore)'],
  ['Rename selected', 'F2, or double-click the name'],
  ['Duplicate / delete', 'Ctrl/Cmd + D / Delete (point at a Delete button to preview the body without them)'],
  ['Undo / redo', 'Ctrl/Cmd + Z / Shift + Ctrl/Cmd + Z'],
  ['Number fields', 'Type sums like 120-2*3; ↑/↓ step, Shift ×10, Alt ×0.1']
];

function Shortcuts() {
  return showShortcuts.value ? <ShortcutsBody /> : null;
}
function ShortcutsBody() {
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, () => { showShortcuts.value = false; });
  return (
    <div class="scrim" onClick={() => { showShortcuts.value = false; }}>
      <div class="dialog" ref={ref} role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={e => e.stopPropagation()}>
        <div class="dialog-head"><h2>Keyboard and mouse</h2>
          <IconButton icon="x" label="Close" onClick={() => { showShortcuts.value = false; }} /></div>
        <table class="shortcuts"><tbody>
          {SHORTCUTS.map(([a, b]) => <tr key={a}><th>{a}</th><td>{b}</td></tr>)}
        </tbody></table>
      </div>
    </div>
  );
}

const showAbout = signal(false);

function About() {
  return showAbout.value ? <AboutBody /> : null;
}
function AboutBody() {
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, () => { showAbout.value = false; });
  const occt = document.getElementById('licence-occt')?.textContent ?? '';
  return (
    <div class="scrim" onClick={() => { showAbout.value = false; }}>
      <div class="dialog about-dialog" ref={ref} role="dialog" aria-modal="true" aria-label="About" onClick={e => e.stopPropagation()}>
        <div class="dialog-head"><h2>Design Packaging Studio {__VERSION__}</h2>
          <IconButton icon="x" label="Close" onClick={() => { showAbout.value = false; }} /></div>
        <p>Offline tool for sizing outer bodies around components and checking fit. Built {__BUILT__}.</p>
        <p class="hint">Uses Preact (MIT), three.js (MIT), three-mesh-bvh (MIT), fflate (MIT), replicad (MIT), and OpenCascade Technology through
          replicad-opencascadejs and occt-import-js (LGPL-2.1 with the OCCT exception), included unmodified as separate WebAssembly modules.
          Parts library: step.parts (MIT; some models carry their own licence).</p>
        {occt && <details><summary>OpenCascade licence</summary><pre class="licence">{occt}</pre></details>}
      </div>
    </div>
  );
}

/** Start screen for an empty project: new, open, import, sample and recent projects. */
function EmptyState() {
  if (parts.value.length) return null;
  const rec = recent.value;
  return (
    <div class="empty start" data-testid="start-screen">
      <h2>Start a packaging study</h2>
      <p>Add shapes for your components, import STEP or STL files, then fit a body around them and read its size here.</p>
      <div class="start-grid">
        <button type="button" class="start-card" onClick={() => void openProject()}><Icon name="folder-open" size={20} /><b>Open project</b><small>.dps file</small></button>
        <button type="button" class="start-card" data-testid="start-import" onClick={() => void importModel()}><Icon name="file-3d" size={20} /><b>Import STEP or STL</b><small>or drop a file here</small></button>
        <button type="button" class="start-card" onClick={() => { libraryOpen.value = true; }}><Icon name="library" size={20} /><b>Parts library</b><small>step.parts</small></button>
        <button type="button" class="start-card" onClick={() => newProject('sample')}><Icon name="template" size={20} /><b>Sample project</b><small>see how it works</small></button>
        <button type="button" class="start-card" data-testid="start-phone" onClick={() => store.openPhoneExample()}><Icon name="stack-3" size={20} /><b>Phone example</b><small>10 parts, 3 configs</small></button>      </div>
      <div class="empty-actions">
        {(['cuboid', 'cylinder', 'sphere', 'lshape'] as const).map(t => (
          <button key={t} type="button" class="btn" onClick={() => addShape(t)}><Icon name={SHAPES[t].icon} /> {SHAPES[t].label}</button>
        ))}
      </div>
      {rec.length > 0 && (
        <div class="recent" data-testid="recent">
          <h3>Recent projects</h3>
          {rec.slice(0, 5).map(r => (
            <button key={r.key} type="button" class="recent-row" onClick={() => void openRecentProject(r.key)}>
              <Icon name="clock" size={14} /> <b>{r.name}</b> <span class="muted">{r.parts} parts · {r.variants} config{r.variants > 1 ? 's' : ''} · {new Date(r.saved).toLocaleDateString()}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- keyboard ----------
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && viewport?.dragging) { e.preventDefault(); viewport.cancelDrag(); return; }
  if (libraryOpen.value || exportOpen.value || compareOpen.value || snapshotOpen.value || homeOpen.value) return; // dialogs handle their own keys
  if (document.querySelector('[data-testid=import-dialog]')) return;
  const t = e.target as HTMLElement;
  if (t.closest('input, textarea, select, [contenteditable="true"]')) return;
  handleShortcut(e);
}

function handleShortcut(e: KeyboardEvent) {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.code === 'KeyZ') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (mod && e.code === 'KeyY') { e.preventDefault(); redo(); return; }
  if (mod && e.code === 'KeyD') { e.preventDefault(); duplicateParts(selection.value); return; }
  if (mod && e.code === 'KeyA') { e.preventDefault(); selectAllComponents(); return; }
  if (mod && e.code === 'KeyG') {
    e.preventDefault();
    const a = store.selectedAssembly.value;
    if (e.shiftKey) { if (a) ungroup(a.id); else notify("Select a sub-assembly (its row in the list) to ungroup it"); }
    else makeSubAssembly(selection.value);
    return;
  }
  if (mod && e.code === 'KeyS') { e.preventDefault(); void saveProject(); return; }
  if (mod && e.code === 'KeyO') { e.preventDefault(); void openProject(); return; }
  if (mod && e.code === 'KeyE') { e.preventDefault(); exportOpen.value = true; return; }
  // Copy with no text selected: the view, as a picture.
  if (mod && e.code === 'KeyC' && !e.shiftKey && !e.altKey && !window.getSelection()?.toString()) { e.preventDefault(); void copyView(); return; }
  if (mod) return;
  const vp = viewport;
  if (VIEW_KEYS[e.code]) { vp?.setView(VIEW_KEYS[e.code]); return; }
  switch (e.code) {
    case 'KeyF': if (e.shiftKey) focusSelected(); else vp?.fit(); break;
    case 'KeyH': if (e.altKey) showAll(); else hideParts(selection.value); break;
    case 'KeyI': toggleIsolate(); break;
    case 'KeyL': toggleLock(selection.value); break;
    case 'KeyB': boxSelect.value = !boxSelect.value; break;
    case 'KeyX': if (section.value) section.value = null; else startSection(2); break;
    case 'KeyO': projection.value = projection.value === 'perspective' ? 'orthographic' : 'perspective'; break;
    case 'Delete': case 'Backspace': deleteWithFeedback(selection.value); break;
    case 'Escape':
      // First Esc closes the value fields of the last move, the next one clears the selection.
      if (opView.value) lastOp.value = null;
      else if (boxSelect.value) boxSelect.value = false;
      else if (pickedIssue.value) pickedIssue.value = null;
      else { selection.value = []; showShortcuts.value = false; }
      break;
    case 'Enter': case 'NumpadEnter': {
      const el = document.querySelector<HTMLInputElement>('.opfields input[data-primary]');
      if (!el) return;
      el.focus();
      break;
    }
    case 'F2': if (selection.value.length === 1) renaming.value = selection.value[0]; break;
    case 'Equal': case 'NumpadAdd': vp?.zoomBy(1.25); break;
    case 'Minus': case 'NumpadSubtract': vp?.zoomBy(0.8); break;
    case 'ArrowLeft': if (e.shiftKey) vp?.panBy(0.1, 0); else vp?.orbitBy(-15, 0); break;
    case 'ArrowRight': if (e.shiftKey) vp?.panBy(-0.1, 0); else vp?.orbitBy(15, 0); break;
    case 'ArrowUp': if (e.shiftKey) vp?.panBy(0, -0.1); else vp?.orbitBy(0, -15); break;
    case 'ArrowDown': if (e.shiftKey) vp?.panBy(0, 0.1); else vp?.orbitBy(0, 15); break;
    case 'Slash': if (e.shiftKey) showShortcuts.value = !showShortcuts.value; break;
    default: return;
  }
  e.preventDefault();
}

// ---------- app ----------
export function App() {
  const host = useRef<HTMLDivElement>(null);
  const cubeHost = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{id: string; x: number; y: number} | null>(null);
  const [touched, setTouched] = useState(false);
  const hudRef = useRef<HTMLDivElement | null>(null);
  const opRef = useRef<HTMLDivElement | null>(null);
  const leaderRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const vp = new Viewport(host.current!, cubeHost.current!);
    viewport = vp;
    vpRef.current = vp;
    startDeriving();
    startAssetLoading();
    (window as unknown as {__dps: unknown}).__dps = {viewport: vp, store, derived, deriving, engineMode, checks, clearanceWarnings, section, boxSelect, importFile, importFiles, lastOp, opView};
    vp.onSelect = (id, additive) => {
      renaming.value = null; pickedIssue.value = null; ctxMenu.value = null;
      pickInView(id, additive);
      // A part picked inside an assembly: open its assemblies in the list so its row shows.
      if (id && selection.value.length === 1 && selection.value[0] === id) reveal([id]);
    };
    vp.onContextMenu = (id, x, y) => {
      if (id && !selection.value.includes(id)) pickInView(id, false);
      if (selection.value.length) ctxMenu.value = {x, y};
    };
    vp.onBoxSelect = (ids, additive) => {
      renaming.value = null;
      selectMany(ids, additive);
      notify(ids.length ? `${ids.length} part${ids.length > 1 ? 's' : ''} selected` : 'Nothing in the box');
    };
    // Double-click: a part inside an assembly picks the assembly, and each further one the next
    // assembly out; anything else (or an assembly already at the top) is zoomed to.
    vp.onDouble = id => {
      if (id && climbInView(id)) { reveal([id]); return; }
      const sel = selection.value;
      if (id) vp.fit(vp.bounds(sel.includes(id) ? sel : [id])); else vp.fit();
    };
    focusSelection.run = focusSelected;
    vp.onHover = (id, x, y) => {
      hovered.value = id;
      setTip(id ? {id, x, y} : null);
    };
    let interacted = false;
    vp.onInteract = () => { interacted = true; setTouched(true); };

    // Dragging: preview the move with pushes and fitted bodies, commit once on release.
    vp.onDragPreview = (id, pos, rot, info) => {
      if (id === SECTION_ID) {
        const c = section.value;
        if (!c) return;
        batch(() => {
          sectionDrag.value = {info, from: sectionDrag.value?.from ?? c};
          section.value = makeSection(pos, rot, c.flip, c.base);
        });
        return;
      }
      const base = parts.value;
      const s = settingsNow.value;
      const group = id === GROUP_ID ? groupMembers() : null;
      const from = base.find(p => p.id === id)?.position ?? null;
      let next = group
        ? transformGroup(base, group, info.kind, info.delta, info.start, info.axis)
        : base.map(p => (p.id === id ? {...p, position: pos, rotation: rot} : p));
      const moved = info.kind === 'move' ? (group ? info.delta as Vec3 : from ? pos.map((v, i) => v - from[i]) as Vec3 : null) : null;
      if (prefs.value.push && !info.noPush) next = applyPush(next, group ?? id, s.clearance, info.dir, moved, unitsNow.value, pairRulesNow.value);
      next = applyAutoFit(next, s);
      const before = new Map(base.map(p => [p.id, p.position.join()]));
      const own = new Set(group ?? [id]);
      const pushed = next.filter(p => !own.has(p.id) && p.role === 'component' && before.get(p.id) !== p.position.join()).length;
      preview.value = next;
      dragState.value = {id, info, pushed};
    };
    vp.onDragEnd = (id, _pos, _rot, info) => {
      if (id === SECTION_ID) {
        const c = section.value, d = sectionDrag.value;
        batch(() => {
          if (c && d) {
            const to = makeSection(_pos, _rot, c.flip, c.base);
            section.value = to;
            focusAfterDrag(d.from, to, info.kind);
          }
          sectionDrag.value = null;
        });
        return;
      }
      let next = preview.value;
      const base = parts.value;
      const group = id === GROUP_ID ? groupMembers() : null;
      // Let go inside a part it may touch: back out to the nearest face, without turning (Alt: leave it).
      let snapped: Snap | null = null;
      if (next && !info.noPush) {
        snapped = snapToContact(next, group ?? [id], pairRulesNow.value, info.kind === 'move' ? (group ? info.delta as Vec3 : null) ?? dragDir(base, next, id) : null);
        if (snapped) {
          const own = new Set(group ?? [id]);
          const o = snapped.offset;
          next = next.map(p => (own.has(p.id) ? {...p, position: p.position.map((v, i) => Math.round((v + o[i]) * 1000) / 1000) as Vec3} : p));
          const s = settingsNow.value;
          if (prefs.value.push) next = applyPush(next, group ?? id, s.clearance, o, null, unitsNow.value, pairRulesNow.value);
          next = applyAutoFit(next, s);
        }
      }
      const src = group ? {position: info.start, rotation: info.startRot} : base.find(p => p.id === id);
      batch(() => {
        dragState.value = null;
        const moved = !!next && JSON.stringify(next) !== JSON.stringify(base);
        if (moved) commitParts((info.kind === 'rotate' ? 'rotate ' : 'move ') + (group ? group.length + ' parts' : 'part'), next!);
        else preview.value = null;
        if (snapped) {
          const nm = (pid: string) => base.find(p => p.id === pid)?.name ?? 'the part';
          notify(`Snapped to ${nm(snapped.partner)}: ${['+X', '−X', '+Y', '−Y', '+Z', '−Z'][snapped.axis]} ${round(snapped.distance, 2)} mm, now touching · hold Alt while dragging to leave it inside`);
        }
        if (!src) return;
        // Keep the op so its value can be typed in. Start from the stored part, not the rounded drag start.
        const kind: DragKind = {
          kind: info.kind, handle: info.handle, start: src.position, startRot: src.rotation,
          axes: info.axes, axis: info.axis, ref: info.ref
        };
        lastOp.value = {
          // After a snap the readout (and a typed value) starts from where the part ended up.
          id, kind, delta: snapped && info.kind === 'move' ? (info.delta as Vec3).map((v, i) => Math.round((v + snapped!.offset[i]) * 1000) / 1000) as Vec3 : info.delta,
          base, noPush: info.noPush, committed: moved,
          serial: commitSerial.value, variantId: activeVariant.value.id, focus: ++opCounter, ids: group ?? undefined
        };
      });
    };
    vp.onDragCancel = () => {
      batch(() => {
        if (sectionDrag.value) section.value = sectionDrag.value.from;
        sectionDrag.value = null;
        preview.value = null;
        dragState.value = null;
      });
    };
    // Keep the readout beside the handle as the camera or the part moves.
    vp.onRender = () => {
      const placed: {x: number; y: number; w: number; h: number}[] = [];
      const el = hudRef.current;
      const g = vp.gizmoInfo();
      if (el) {
        if (!g) el.style.visibility = 'hidden';
        else {
          const host = el.parentElement!.getBoundingClientRect();
          const w = el.offsetWidth, h = el.offsetHeight;
          let x = g.center.x - host.left + g.ringPx * 0.78;
          let y = g.center.y - host.top + g.ringPx * 0.62;
          x = Math.min(Math.max(8, x), host.width - w - 8);
          y = Math.min(Math.max(8, y), host.height - h - 70);
          el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
          el.style.visibility = 'visible';
          placed.push({x, y, w, h});
        }
      }
      // Leader line label for the picked issue.
      const lab = leaderRef.current;
      if (lab) {
        const a = vp.leaderAnchor();
        if (!a) lab.style.visibility = 'hidden';
        else {
          const r = lab.parentElement!.getBoundingClientRect();
          lab.style.transform = `translate(${Math.round(a.x - r.left + 10)}px, ${Math.round(a.y - r.top - 12)}px)`;
          lab.style.visibility = 'visible';
        }
      }
      // Value fields sit on the dimension guide, nudged so they don't cover the readout or each other.
      const wrap = opRef.current;
      if (!wrap) return;
      const anchors = vp.guideAnchors();
      const host = wrap.getBoundingClientRect();
      const hit = (a: {x: number; y: number; w: number; h: number}, x: number, y: number, w: number, h: number) =>
        x < a.x + a.w + 4 && a.x < x + w + 4 && y < a.y + a.h + 4 && a.y < y + h + 4;
      for (const f of wrap.querySelectorAll<HTMLElement>('.opfield')) {
        const a = anchors.find(p => p.key === f.dataset.key);
        if (!a) { f.classList.remove('is-placed'); continue; }
        const w = f.offsetWidth, h = f.offsetHeight;
        const x0 = Math.min(Math.max(8, a.x - host.left - w / 2), host.width - w - 8);
        let y = Math.min(Math.max(8, a.y - host.top - h / 2), host.height - h - 70);
        for (let i = 0; i < 8 && placed.some(r => hit(r, x0, y, w, h)); i++) {
          const r = placed.find(q => hit(q, x0, y, w, h))!;
          y = y + h / 2 < r.y + r.h / 2 && r.y - h - 6 >= 8 ? r.y - h - 6 : r.y + r.h + 6;
        }
        f.style.transform = `translate(${Math.round(x0)}px, ${Math.round(y)}px)`;
        f.classList.add('is-placed');
        placed.push({x: x0, y, w, h});
      }
    };

    let knownIds = new Set(parts.value.map(p => p.id));
    let deleteShown = false;
    const stops = [
      effect(() => {
        void assetVersion.value; // imported meshes finishing their download
        vp.sync(displayParts.value, hiddenSet.value, surfaces.value, decor.value);
        const b = vp.bounds();
        metrics.value = {
          overall: b ? {min: b.min.toArray() as [number, number, number], max: b.max.toArray() as [number, number, number]} : null,
          boxes: vp.boxes()
        };
        // Bring newly added parts into view if they landed off screen.
        const ids = parts.value.map(p => p.id);
        const added = ids.filter(id => !knownIds.has(id));
        knownIds = new Set(ids);
        if (added.length && added.length < ids.length && !vp.isInView(added)) vp.fit();
      }),
      effect(() => {
        const st = checks.value.status;
        const warn = new Set([...clearanceWarningIds.value, ...outsideIds.value]);
        const fail = new Set<string>();
        for (const [id, v] of st) (v === 'fail' ? fail : warn).add(id);
        vp.setHighlight(selection.value, hovered.value, warn, fail);
      }),
      effect(() => vp.setProjection(projection.value)),
      effect(() => {
        const t = gizmoTarget();
        vp.setGizmoTarget(t, t === GROUP_ID ? groupPivot() ?? undefined : undefined);
      }),
      effect(() => { vp.boxMode = boxSelect.value; }),
      effect(() => vp.setSection(section.value)),
      effect(() => vp.setSectionHatch(prefs.value.sectionHatch !== false)),
      effect(() => vp.setBodyOpacity(prefs.value.bodyOpacity)),
      effect(() => {
        const dark = darkTheme.value;
        document.documentElement.dataset.theme = dark ? 'dark' : 'light';
        vp.setTheme(dark);
      }),
      effect(() => {
        const id = pickedIssue.value;
        const is = id ? checks.value.issues.find(i => i.id === id) : null;
        if (id && !is) { pickedIssue.value = null; return; }
        vp.setLeader(is ? is.pa : null, is?.pb, is?.severity === 'warn' ? '#d97706' : '#dc2626');
      }),
      effect(() => vp.setGuide(guideOf(opView.value))),
      // Forget the last op once its part (or group) is no longer what is selected.
      effect(() => {
        const op = lastOp.value;
        if (!op) return;
        const sel = selection.value;
        const same = op.ids ? groupMembers().join() === op.ids.join() : sel.length === 1 && sel[0] === op.id;
        if (!same) lastOp.value = null;
      }),
      // Pointing at Delete: show the arrangement without those parts (bodies refitted), the
      // parts that go as red outlines and each fitted body's present size as a grey one.
      effect(() => {
        const ids = deletePreview.value;
        if (!ids?.length) {
          if (deleteShown) { deleteShown = false; if (!vp.dragging) preview.value = null; }
          vp.setGhosts([]);
          return;
        }
        if (vp.dragging) return;
        const set = new Set(ids);
        const base = parts.peek();
        const next = applyAutoFit(base.filter(p => !set.has(p.id)), settingsNow.peek());
        deleteShown = true;
        preview.value = next;
        const after = new Map(next.map(p => [p.id, p]));
        vp.setGhosts([
          ...base.filter(p => set.has(p.id)).map(p => ({...worldBox(p), kind: 'gone' as const})),
          ...base.filter(p => isAutoFitted(p) && after.has(p.id) && after.get(p.id) !== p).map(p => ({...worldBox(p), kind: 'was' as const}))
        ]);
      }),
      effect(() => {
        vp.snapMove = prefs.value.snapMove;
        vp.snapRotate = prefs.value.snapRotate;
      })
    ];
    vp.setView('iso', 1);
    vp.fit(null, 1);
    // The first generated surfaces arrive after the opening fit; refit once if the view is untouched.
    let refitted = false;
    setTimeout(() => { refitted = true; }, 4000);
    stops.push(effect(() => {
      const surf = surfaces.value;
      if (refitted) return;
      const shown = displayParts.value.some(p => GENERATED.has(p.shape.type) && surf[p.id] && !hiddenSet.value.has(p.id));
      if (!shown) return;
      refitted = true;
      if (!interacted) setTimeout(() => vp.fit(null, 300), 0);
    }));
    let lastVariant = activeVariant.value.id;
    stops.push(effect(() => {
      const id = activeVariant.value.id;
      // After the scene has the config's parts (a project just opened can differ a lot in size).
      if (id !== lastVariant) { lastVariant = id; setTimeout(() => vp.fit(), 0); }
    }));
    window.addEventListener('keydown', onKey);
    if (restoredFromAutosave) notify('Restored your last session');
    return () => {
      stops.forEach(s => s());
      window.removeEventListener('keydown', onKey);
      vp.dispose();
      viewport = null;
    };
  }, []);

  const tipPart = tip && parts.value.find(p => p.id === tip.id);
  const picked = pickedIssue.value ? checks.value.issues.find(i => i.id === pickedIssue.value) : null;
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    dropping.value = false;
    const files = [...(e.dataTransfer?.files ?? [])];
    if (!files.length) return;
    void importFiles(files);
  };
  return (
    <div class={'app' + (drawer.value ? ' drawer-' + drawer.value : '')}>
      <TopBar />
      <main class="workspace" onClick={e => { if (drawer.value && (e.target as HTMLElement).closest('.viewport')) drawer.value = null; }}>
        <PartsTree />
        <section class={'viewport' + (displayParts.value.some(p => p.role === 'component') ? ' has-typebar' : '') + (dropping.value ? ' is-dropping' : '') + (boxSelect.value ? ' is-boxmode' : '')}
          aria-label="3D view" data-testid="viewport"
          onDragOver={e => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); dropping.value = true; } }}
          onDragLeave={e => { if (e.currentTarget === e.target || !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) dropping.value = false; }}
          onDrop={onDrop}>
          <div class="viewport-host" ref={host} />
          <BodyTypeBar />
          <DimCard />
          <div class="cube-wrap">
            <div class="cube-host" ref={cubeHost} />
            <button type="button" class="cube-home" title="Home view (7)" aria-label="Home view" onClick={() => { viewport?.setView('iso'); viewport?.fit(); }}>
              <Icon name="home" size={14} />
            </button>
          </div>
          <div class="bottom-stack">
            <p class={'hint-line' + (touched && !boxSelect.value ? ' is-gone' : '')}>{boxSelect.value
              ? 'Box select: drag left → right for parts wholly inside, right → left for parts touched · Shift adds · Esc ends'
              : 'Drag to orbit · right-drag to pan · scroll to zoom · drop STEP/STL files · ? for shortcuts'}</p>
            <SectionPanel />
            <ViewToolbar />
          </div>
          {picked && <div class={'leader-label is-' + picked.severity} ref={leaderRef} data-testid="leader-label">{picked.kind === 'overlap' || picked.kind === 'outside' || picked.kind === 'keepout' ? picked.text : `${len(picked.gap)} ${unitName()} (needs ${len(picked.need)})`}</div>}
          {dropping.value && <div class="drop-overlay"><Icon name="upload" size={28} /><p>Drop STEP, STL or .dps files</p></div>}
          <DeleteBanner />
          {snapping.value && <div class="snap-busy" data-testid="snap-busy" aria-live="polite"><span class="spin"><Icon name="loader-2" size={14} /></span>
            Picturing {snapping.value.name} ({snapping.value.done + 1} of {snapping.value.total}) from this view…</div>}
          <GizmoHud hudRef={hudRef} />
          <OpFields wrapRef={opRef} />
          <EmptyState />
          {tipPart && <div class="tip" style={{left: tip!.x + 14, top: tip!.y + 12}}>{tipPart.name}</div>}
        </section>
        <Inspector />
      </main>
      <VariantBar />
      <Toast />
      <ContextMenu />
      <Shortcuts />
      <LibraryDialog />
      <ImportDialog />
      <ExportDialog />
      <CompareDialog />
      <SnapshotDialog />
      <About />
      <Home />
    </div>
  );
}
