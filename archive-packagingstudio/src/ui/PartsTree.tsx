// Left panel: bodies, then components as a tree of assemblies (sub-assemblies from STEP files and
// groups made by hand), with filter, rename in place, visibility, lock and isolate.
// Click selects, Ctrl/Cmd-click adds or removes, Shift-click selects a range; right-click opens
// the part menu. Repeated parts of one assembly (the same product) share one row, "×N".
import {useEffect, useLayoutEffect, useRef, useState} from 'preact/hooks';
import {computed, signal} from '@preact/signals';
import type {Assembly, Part} from '../app/types';
import {
  asmIndex, expanded, focusAsm, hiddenSet, hidden, activeVariant, hovered, isolated, parts, renameAssembly, renaming, renamingAsm,
  selectedAssembly, selection, showAll, toggleExpanded, toggleHidden, toggleIsolate, updatePart, generateCandidates, settingsNow,
  toggleLock
} from '../app/store';
import {checks, clearanceWarningIds} from '../app/checksState';
import {IssuesPanel} from './Issues';
import {SHAPES} from '../shapes/library';
import {Icon, IconButton} from './components';
import {ctxMenu} from './ContextMenu';

function RenameInput({value, onDone, label = 'Part name'}: {value: string; onDone: (name: string | null) => void; label?: string}) {
  const [text, setText] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  const born = useRef(performance.now());
  const take = () => { if (ref.current && document.activeElement !== ref.current) { ref.current.focus(); ref.current.select(); } };
  useLayoutEffect(() => {
    take();
    // A closing menu can hand focus back to its button just after: take it again on the next frame.
    const f = requestAnimationFrame(take);
    return () => cancelAnimationFrame(f);
  }, []);
  const done = (save: boolean) => {
    const clean = text.trim();
    onDone(save && clean && clean !== value ? clean : null);
  };
  return (
    <input ref={ref} class="rename" value={text} aria-label={label} data-testid="rename-input"
      onInput={e => setText((e.target as HTMLInputElement).value)}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Enter') done(true);
        if (e.key === 'Escape') done(false);
      }}
      onBlur={() => {
        // Focus taken away in the first moments (a menu closing on a slow machine) is taken back.
        if (performance.now() - born.current < 400) { requestAnimationFrame(take); return; }
        done(true);
      }} onClick={e => e.stopPropagation()} />
  );
}

/** Warning per part for the list: computed once per change, not once per row. */
const rowWarnings = computed(() => {
  const out = new Map<string, {fail: boolean; title: string}>();
  const clr = settingsNow.value.clearance;
  for (const id of clearanceWarningIds.value) out.set(id, {fail: false, title: `Closer than ${clr} mm to another component`});
  const texts = new Map<string, string[]>();
  for (const i of checks.value.issues) for (const id of [i.a, i.b]) if (id) { const l = texts.get(id) ?? []; if (l.length < 12) l.push(i.text); texts.set(id, l); }
  for (const [id, st] of checks.value.status) out.set(id, {fail: st === 'fail', title: texts.get(id)?.join('\n') ?? ''});
  return out;
});
const selectedSet = computed(() => new Set(selection.value));
/** Children shown per assembly before "Show more" (long lists are slow to draw). */
const PAGE = 200;
const shownCount = signal<Record<string, number>>({});

// ---------- rows ----------
type RowItem =
  | {kind: 'part'; key: string; part: Part; depth: number}
  | {kind: 'asm'; key: string; asm: Assembly; depth: number; ids: string[]}
  | {kind: 'repeat'; key: string; name: string; first: Part; ids: string[]; depth: number}
  | {kind: 'more'; key: string; container: string; left: number; depth: number};

const idsOf = (r: RowItem): string[] => (r.kind === 'part' ? [r.part.id] : r.kind === 'more' ? [] : r.ids);
const baseName = (n: string) => n.replace(/\s\d+$/, '');

/** Components and assemblies as visible rows, depth first, in parts order. */
function componentRows(comps: Part[], open: Set<string>, shown: Record<string, number>): RowItem[] {
  const idx = asmIndex.value;
  const order = new Map(comps.map((p, i) => [p.id, i]));
  const first = (a: Assembly) => Math.min(...(idx.members.get(a.id) ?? []).map(id => order.get(id) ?? Infinity));
  const out: RowItem[] = [];
  const walk = (container: string, depth: number) => {
    const ps = (idx.childParts.get(container) ?? []).filter(p => p.role === 'component');
    const as = (idx.childAsm.get(container) ?? []).filter(a => (idx.members.get(a.id) ?? []).some(id => order.has(id)));
    // Repeated products (same proto, two or more) share a row.
    const byProto = new Map<string, Part[]>();
    for (const p of ps) {
      const k = p.source?.kind === 'file' ? p.source.proto : undefined;
      if (k) byProto.set(k, [...(byProto.get(k) ?? []), p]);
    }
    type Entry = {at: number; row: () => void};
    const entries: Entry[] = [];
    const done = new Set<string>();
    for (const p of ps) {
      const k = p.source?.kind === 'file' ? p.source.proto : undefined;
      const group = k ? byProto.get(k)! : null;
      if (group && group.length > 1) {
        if (done.has(k!)) continue;
        done.add(k!);
        const key = 'rep:' + container + ':' + k;
        entries.push({at: order.get(p.id)!, row: () => {
          out.push({kind: 'repeat', key, name: baseName(p.name), first: p, ids: group.map(x => x.id), depth});
          if (open.has(key)) for (const x of group) out.push({kind: 'part', key: x.id, part: x, depth: depth + 1});
        }});
      } else entries.push({at: order.get(p.id)!, row: () => out.push({kind: 'part', key: p.id, part: p, depth})});
    }
    for (const a of as) entries.push({at: first(a), row: () => {
      out.push({kind: 'asm', key: 'asm:' + a.id, asm: a, depth, ids: (idx.members.get(a.id) ?? []).filter(id => order.has(id))});
      if (open.has(a.id)) walk(a.id, depth + 1);
    }});
    entries.sort((x, y) => x.at - y.at);
    const limit = container ? (shown[container] ?? PAGE) : Infinity;
    entries.slice(0, limit).forEach(e => e.row());
    if (entries.length > limit) out.push({kind: 'more', key: 'more:' + container, container, left: entries.length - limit, depth});
  };
  walk('', 0);
  return out;
}

/** The row last clicked, for Shift-click ranges. */
let anchor: string | null = null;

function clickRow(e: MouseEvent, row: RowItem, rows: RowItem[]) {
  const ids = idsOf(row);
  if (!ids.length) return;
  renaming.value = null;
  if (e.shiftKey && anchor) {
    const i = rows.findIndex(r => r.key === anchor), j = rows.findIndex(r => r.key === row.key);
    if (i >= 0 && j >= 0) {
      const range = rows.slice(Math.min(i, j), Math.max(i, j) + 1).flatMap(idsOf);
      selection.value = [...new Set([...(e.ctrlKey || e.metaKey ? selection.value : []), ...range])];
      focusAsm.value = null;
      return;
    }
  }
  anchor = row.key;
  if (e.ctrlKey || e.metaKey) {
    const set = new Set(selection.value);
    const all = ids.every(id => set.has(id));
    for (const id of ids) if (all) set.delete(id); else set.add(id);
    selection.value = [...set];
    focusAsm.value = null;
    return;
  }
  selection.value = [...ids];
  focusAsm.value = row.kind === 'asm' ? row.asm.id : null;
}

function openMenu(e: MouseEvent, row: RowItem) {
  e.preventDefault();
  const ids = idsOf(row);
  if (!ids.length) return;
  const set = selectedSet.value;
  if (!ids.every(id => set.has(id))) {
    selection.value = [...ids];
    focusAsm.value = row.kind === 'asm' ? row.asm.id : null;
    anchor = row.key;
  }
  ctxMenu.value = {x: e.clientX, y: e.clientY};
}

function Warn({ids}: {ids: string[]}) {
  const w = rowWarnings.value;
  const list = ids.map(id => w.get(id)).filter(Boolean) as {fail: boolean; title: string}[];
  if (!list.length) return null;
  const fail = list.some(x => x.fail);
  const title = ids.length === 1 ? (list[0].title || `Closer than ${settingsNow.value.clearance} mm to another component`)
    : `${list.length} of these parts have fit problems`;
  return (
    <span class={'row-warn' + (fail ? ' is-fail' : '')} data-testid="row-warn" title={title}>
      <Icon name="alert-triangle" size={14} />
    </span>
  );
}

function setHidden(ids: string[], hide: boolean) {
  const vid = activeVariant.value.id;
  const set = new Set(hiddenSet.value);
  for (const id of ids) if (hide) set.add(id); else set.delete(id);
  hidden.value = {...hidden.value, [vid]: [...set]};
}

function PartRow({row, rows}: {row: Extract<RowItem, {kind: 'part'}>; rows: RowItem[]}) {
  const {part, depth} = row;
  const sel = selectedSet.value.has(part.id);
  const hid = hiddenSet.value.has(part.id);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (sel && selection.value.length === 1) ref.current?.scrollIntoView({block: 'nearest'});
  }, [sel]);
  return (
    <div ref={ref} role="treeitem" aria-selected={sel} aria-level={depth + 1} tabIndex={-1} data-testid="part-row" data-id={part.id}
      class={'row' + (sel ? ' is-selected' : '') + (hid ? ' is-hidden' : '') + (hovered.value === part.id ? ' is-hover' : '')}
      style={{paddingLeft: 8 + depth * 14 + 'px'}}
      onClick={e => clickRow(e, row, rows)}
      onContextMenu={e => openMenu(e, row)}
      onDblClick={() => { renaming.value = part.id; }}
      onMouseEnter={() => { hovered.value = part.id; }}
      onMouseLeave={() => { if (hovered.value === part.id) hovered.value = null; }}>
      <span class="swatch" style={{background: part.color}} />
      <span class="row-icon"><Icon name={SHAPES[part.shape.type].icon} size={15} /></span>
      {renaming.value === part.id
        ? <RenameInput value={part.name} onDone={n => { if (n) updatePart(part.id, 'rename part', p => { p.name = n; }); renaming.value = null; }} />
        : <span class="row-name" title={part.name}>{part.name}</span>}
      <Warn ids={[part.id]} />
      {part.role === 'body' && part.group
        ? <span class="row-tag row-tag-option" title="One of the body options. Switch between them at the top of the view.">option</span>
        : part.role === 'body' && part.fit && part.fit !== 'off' && <span class="row-tag" title="Fitted to the components">fit</span>}
      {part.moved && part.assembly && <span class="row-tag" data-testid="row-moved" title="Moved on its own inside its assembly: its gaps to the rest of it are checked">moved</span>}
      <button type="button" class={'lockbtn' + (part.locked ? ' is-on' : '')} aria-label={(part.locked ? 'Unlock ' : 'Lock ') + part.name}
        aria-pressed={!!part.locked} title={part.locked ? 'Locked · click to unlock (L)' : 'Lock (L)'} data-testid="lock"
        onClick={e => { e.stopPropagation(); toggleLock([part.id]); }}>
        <Icon name={part.locked ? 'lock' : 'lock-open'} size={14} />
      </button>
      <button type="button" class={'eye' + (hid ? ' is-off' : '')} aria-label={(hid ? 'Show ' : 'Hide ') + part.name}
        title={hid ? 'Show (H toggles selected)' : 'Hide (H)'} data-testid="eye"
        onClick={e => { e.stopPropagation(); toggleHidden(part.id); }}>
        <Icon name={hid ? 'eye-off' : 'eye'} size={15} />
      </button>
    </div>
  );
}

function GroupRow({row, rows}: {row: Extract<RowItem, {kind: 'asm' | 'repeat'}>; rows: RowItem[]}) {
  const isAsm = row.kind === 'asm';
  const key = isAsm ? row.asm.id : row.key;
  const open = expanded.value.has(key);
  const ids = row.ids;
  const set = selectedSet.value;
  const nSel = ids.filter(id => set.has(id)).length;
  const sel = nSel === ids.length && ids.length > 0;
  const hset = hiddenSet.value;
  const hid = ids.length > 0 && ids.every(id => hset.has(id));
  const list = parts.value.filter(p => ids.includes(p.id));
  const locked = list.length > 0 && list.every(p => p.locked);
  const name = isAsm ? row.asm.name : row.name;
  const focus = isAsm && selectedAssembly.value?.id === row.asm.id;
  return (
    <div role="treeitem" aria-selected={sel} aria-expanded={open} aria-level={row.depth + 1} tabIndex={-1}
      data-testid={isAsm ? 'asm-row' : 'repeat-row'} data-id={isAsm ? row.asm.id : undefined}
      class={'row row-group' + (sel ? ' is-selected' : nSel ? ' is-partial' : '') + (focus ? ' is-focus' : '') + (hid ? ' is-hidden' : '')}
      style={{paddingLeft: 2 + row.depth * 14 + 'px'}}
      onClick={e => clickRow(e, row, rows)}
      onContextMenu={e => openMenu(e, row)}
      onDblClick={() => { if (isAsm) renamingAsm.value = row.asm.id; }}>
      <button type="button" class="twisty" aria-label={(open ? 'Collapse ' : 'Expand ') + name} data-testid="twisty"
        onClick={e => { e.stopPropagation(); toggleExpanded(key); }}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size={13} />
      </button>
      <span class="row-icon">{isAsm ? <Icon name="box-multiple" size={15} /> : <span class="swatch" style={{background: row.first.color}} />}</span>
      {isAsm && renamingAsm.value === row.asm.id
        ? <RenameInput label="Sub-assembly name" value={row.asm.name} onDone={n => { if (n) renameAssembly(row.asm.id, n); renamingAsm.value = null; }} />
        : <span class="row-name" title={isAsm && row.asm.fileName ? `${name} · from ${row.asm.fileName}` : name}>{name}</span>}
      <span class="row-tag row-count" title={isAsm ? `${ids.length} parts` : `${ids.length} identical parts`}>{isAsm ? ids.length : '×' + ids.length}</span>
      {isAsm && row.asm.rigid === false && <span class="row-tag" title="Its parts move and are checked one by one">loose</span>}
      <Warn ids={ids} />
      <button type="button" class={'lockbtn' + (locked ? ' is-on' : '')} aria-label={(locked ? 'Unlock ' : 'Lock ') + name} aria-pressed={locked}
        title={locked ? 'Locked · click to unlock' : 'Lock all'} onClick={e => { e.stopPropagation(); toggleLock(ids); }}>
        <Icon name={locked ? 'lock' : 'lock-open'} size={14} />
      </button>
      <button type="button" class={'eye' + (hid ? ' is-off' : '')} aria-label={(hid ? 'Show ' : 'Hide ') + name} data-testid="asm-eye"
        title={hid ? 'Show all' : 'Hide all'} onClick={e => { e.stopPropagation(); setHidden(ids, !hid); }}>
        <Icon name={hid ? 'eye-off' : 'eye'} size={15} />
      </button>
    </div>
  );
}

function MoreRow({row}: {row: Extract<RowItem, {kind: 'more'}>}) {
  return (
    <div class="row row-more" style={{paddingLeft: 24 + row.depth * 14 + 'px'}}>
      <button type="button" class="link" onClick={() => { shownCount.value = {...shownCount.value, [row.container]: (shownCount.value[row.container] ?? PAGE) + 500}; }}>
        Show {Math.min(500, row.left)} more of {row.left}
      </button>
    </div>
  );
}

/** Arrow keys in the list: move the selection, open and close assemblies. */
function onTreeKey(e: KeyboardEvent, rows: RowItem[]) {
  if ((e.target as HTMLElement).closest('input')) return;
  const sel = selectedSet.value;
  const i = rows.findIndex(r => r.key === anchor && idsOf(r).length && idsOf(r).every(id => sel.has(id)));
  const go = (k: number) => {
    const r = rows[Math.max(0, Math.min(rows.length - 1, k))];
    if (!r || r.kind === 'more') return;
    e.preventDefault();
    anchor = r.key;
    selection.value = idsOf(r);
    focusAsm.value = r.kind === 'asm' ? r.asm.id : null;
    document.querySelector<HTMLElement>(`[data-id="${r.kind === 'asm' ? r.asm.id : r.kind === 'part' ? r.part.id : ''}"]`)?.scrollIntoView({block: 'nearest'});
  };
  if (e.key === 'ArrowDown') go(i + 1);
  else if (e.key === 'ArrowUp') go(i < 0 ? 0 : i - 1);
  else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && i >= 0) {
    const r = rows[i];
    const k = r.kind === 'asm' ? r.asm.id : r.kind === 'repeat' ? r.key : null;
    if (k) { e.preventDefault(); toggleExpanded(k, e.key === 'ArrowRight'); }
  }
}

export function PartsTree() {
  const [filter, setFilter] = useState('');
  const all = parts.value;
  const q = filter.trim().toLowerCase();
  const shown = q ? all.filter(p => p.name.toLowerCase().includes(q)) : all;
  const bodies = shown.filter(p => p.role === 'body');
  const comps = shown.filter(p => p.role === 'component');
  const hiddenCount = all.filter(p => hiddenSet.value.has(p.id)).length;
  const bodyRows: RowItem[] = bodies.map(p => ({kind: 'part', key: p.id, part: p, depth: 0}));
  // A filter lists matching parts flat; otherwise the assembly tree.
  const compRows: RowItem[] = q ? comps.map(p => ({kind: 'part', key: p.id, part: p, depth: 0})) : componentRows(comps, expanded.value, shownCount.value);
  const rows = [...bodyRows, ...compRows];
  const render = (r: RowItem) => r.kind === 'part' ? <PartRow key={r.key} row={r} rows={rows} />
    : r.kind === 'more' ? <MoreRow key={r.key} row={r} /> : <GroupRow key={r.key} row={r} rows={rows} />;
  return (
    <aside class="panel parts" aria-label="Parts">
      <div class="panel-head">
        <h2>Parts <span class="count">{all.length}</span></h2>
        <div class="panel-tools">
          <IconButton icon="focus-centered" label={isolated.value ? 'End isolation' : 'Isolate selected'} shortcut="I"
            active={!!isolated.value} onClick={toggleIsolate} />
          <IconButton icon="eye-check" label="Show all" shortcut="Alt+H" onClick={showAll} />
        </div>
      </div>
      <div class="filter">
        <Icon name="search" size={14} />
        <input type="search" placeholder="Filter parts" value={filter} aria-label="Filter parts"
          onInput={e => setFilter((e.target as HTMLInputElement).value)} />
      </div>
      <div class="tree" role="tree" aria-multiselectable="true" aria-label="Parts" tabIndex={0}
        onKeyDown={e => onTreeKey(e, rows)}
        onClick={e => { if (e.target === e.currentTarget) { selection.value = []; focusAsm.value = null; } }}>
        <div class="group-head">Bodies <span class="count">{bodies.length}</span></div>
        {bodyRows.map(render)}
        {!bodies.length && !q && (
          <p class="empty-note">No outer body yet. {comps.length > 0
            ? <button type="button" class="link" data-testid="tree-generate-body" onClick={() => generateCandidates()}>Generate Box, Organic and Pebble</button>
            : 'Select a part and set its role to Body.'}</p>
        )}
        <div class="group-head">Components <span class="count">{comps.length}</span></div>
        {compRows.map(render)}
        {!comps.length && !q && <p class="empty-note">Add a shape to place a component.</p>}
        {q && !shown.length && <p class="empty-note">No parts match “{filter}”.</p>}
      </div>
      <IssuesPanel />
      {hiddenCount > 0 && (
        <div class="panel-foot">
          <span>{hiddenCount} hidden</span>
          <button type="button" class="link" onClick={showAll}>Show all</button>
        </div>
      )}
    </aside>
  );
}
