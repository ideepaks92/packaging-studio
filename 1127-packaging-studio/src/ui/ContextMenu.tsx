// Right-click menu for parts, in the parts list and the 3D view. Works from the keyboard too
// (arrows, Home/End, Enter, Esc). Pointing at Delete previews what the body does without the parts.
import {signal} from '@preact/signals';
import {useEffect, useLayoutEffect, useRef} from 'preact/hooks';
import {
  asmIndex, deletePreview, duplicateParts, hideParts, parts, renaming, selectAssembly, selectedAssembly, selection,
  selectionContainer, selectionGroups, selectionWholes, setRigid, takeOutOfAssembly, addToAssembly, toggleIsolate, toggleLock, ungroup
} from '../app/store';
import {focusPairClearance} from './PairClearance';
import {sideTab} from './reviewState';
import {deleteWithFeedback, makeSubAssembly, mergeAssembly} from './partActions';
import {Icon} from './components';

/** Open at a screen point for the current selection. */
export const ctxMenu = signal<{x: number; y: number} | null>(null);
/** Zoom to the selection (set by the app, which owns the view). */
export const focusSelection = {run: () => {}};

interface Item {label: string; icon: string; hint?: string; run: () => void; danger?: boolean; testId?: string; preview?: string[]}

function itemsFor(): (Item | '-')[] {
  const ids = selection.value;
  const list = parts.value.filter(p => ids.includes(p.id));
  if (!list.length) return [];
  const comps = list.filter(p => p.role === 'component');
  const asm = selectedAssembly.value;
  const one = list.length === 1 ? list[0] : null;
  const holder = one?.assembly ? asmIndex.value.byId.get(one.assembly) : null;
  const out: (Item | '-')[] = [];
  if (one) out.push({label: 'Rename', icon: 'pencil', hint: 'F2', run: () => { renaming.value = one.id; }});
  const up = holder ?? (asm?.parent ? asmIndex.value.byId.get(asm.parent) : null);
  if (up) out.push({label: 'Select ' + up.name, icon: 'box-multiple', testId: 'ctx-select-asm', run: () => selectAssembly(up.id)});
  out.push({label: 'Zoom to', icon: 'focus-centered', hint: 'Shift+F', run: () => focusSelection.run()});
  out.push('-');
  out.push({label: 'Duplicate', icon: 'copy', hint: 'Ctrl+D', run: () => duplicateParts(ids)});
  out.push({label: list.every(p => p.locked) ? 'Unlock' : 'Lock', icon: list.every(p => p.locked) ? 'lock-open' : 'lock', hint: 'L', run: () => toggleLock(ids)});
  out.push({label: 'Hide', icon: 'eye-off', hint: 'H', run: () => hideParts(ids)});
  out.push({label: 'Isolate', icon: 'focus-centered', hint: 'I', run: () => toggleIsolate()});
  if (selectionGroups.value.length >= 2 && !(asm && asm.rigid !== false)) {
    out.push({label: 'Clearance between these…', icon: 'arrows-left-right', testId: 'ctx-pair-clearance', run: () => { sideTab.value = 'props'; focusPairClearance(); }});
  }
  // Sub-assemblies: make one of the selection, add to the one selected with it, or take out of the one holding it.
  const wholes = selectionWholes.value;
  const sub: Item[] = [];
  if (wholes.length >= 2) sub.push({label: 'Make sub-assembly', icon: 'box-multiple', hint: 'Ctrl+G', testId: 'ctx-group', run: () => makeSubAssembly(ids)});
  const into = wholes.filter(w => w.ref.startsWith('a:'));
  if (wholes.length >= 2 && into.length === 1) {
    const target = into[0];
    sub.push({label: `Add to ${target.name}`, icon: 'plus', testId: 'ctx-add-to', run: () => addToAssembly(ids, target.ref.slice(2))});
  }
  const from = selectionContainer.value;
  if (from && comps.length) sub.push({label: `Take out of ${from.name}`, icon: 'arrow-back-up', testId: 'ctx-take-out', run: () => takeOutOfAssembly(ids)});
  if (sub.length) out.push('-', ...sub);
  if (asm) {
    out.push('-');
    out.push({label: asm.rigid === false ? 'Move as one' : 'Move parts separately', icon: 'arrows-split', testId: 'ctx-rigid', run: () => setRigid(asm.id, asm.rigid === false)});
    out.push({label: 'Ungroup', icon: 'arrows-split', hint: 'Ctrl+Shift+G', testId: 'ctx-ungroup', run: () => ungroup(asm.id)});
    out.push({label: 'Merge into one part', icon: 'package', testId: 'ctx-merge', run: () => void mergeAssembly(asm.id)});
  }
  out.push('-');
  out.push({label: ids.length > 1 ? `Delete ${ids.length} parts` : 'Delete', icon: 'trash', hint: 'Del', danger: true, testId: 'ctx-delete', preview: ids,
    run: () => deleteWithFeedback(ids)});
  return out;
}

export function ContextMenu() {
  const at = ctxMenu.value;
  return at ? <MenuBody x={at.x} y={at.y} /> : null;
}

function MenuBody({x, y}: {x: number; y: number}) {
  const ref = useRef<HTMLDivElement>(null);
  const items = itemsFor();
  const close = () => { ctxMenu.value = null; deletePreview.value = null; };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Keep it on screen.
    const r = el.getBoundingClientRect();
    el.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + 'px';
    el.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + 'px';
    el.querySelector<HTMLButtonElement>('.menu-item')?.focus({preventScroll: true});
  }, [x, y]);
  useEffect(() => {
    const away = (e: Event) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('wheel', close, {passive: true});
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('wheel', close);
      window.removeEventListener('blur', close);
    };
  }, []);
  if (!items.length) { queueMicrotask(close); return null; }
  return (
    <div ref={ref} class="menu-pop ctx-menu" role="menu" aria-label="Part actions" data-testid="ctx-menu" style={{left: x, top: y}}
      onContextMenu={e => e.preventDefault()}
      onKeyDown={e => {
        const list = [...(ref.current?.querySelectorAll<HTMLButtonElement>('.menu-item') ?? [])];
        const i = list.indexOf(document.activeElement as HTMLButtonElement);
        const go = (k: number) => { e.preventDefault(); list[(k + list.length) % list.length]?.focus(); };
        if (e.key === 'ArrowDown') go(i + 1);
        else if (e.key === 'ArrowUp') go(i - 1);
        else if (e.key === 'Home') go(0);
        else if (e.key === 'End') go(list.length - 1);
        else if (e.key === 'Tab') close();
      }}>
      {items.map((it, i) => it === '-' ? <div key={'s' + i} class="menu-sep" role="separator" /> : (
        <button key={it.label} type="button" role="menuitem" class={'menu-item' + (it.danger ? ' is-danger' : '')} data-testid={it.testId}
          onPointerEnter={() => { deletePreview.value = it.preview ?? null; }}
          onPointerLeave={() => { if (it.preview) deletePreview.value = null; }}
          onFocus={() => { deletePreview.value = it.preview ?? null; }}
          onClick={() => { close(); it.run(); }}>
          <Icon name={it.icon} /><span class="menu-label">{it.label}</span>{it.hint && <span class="menu-hint">{it.hint}</span>}
        </button>
      ))}
    </div>
  );
}
