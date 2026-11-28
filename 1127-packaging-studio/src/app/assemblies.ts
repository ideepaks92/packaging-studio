// Assemblies (groups of parts): tree lookups, rigid units for push and checks, and tidying.
// Pure functions over a variant's parts and assemblies, shared by the store, layout and checks.
import type {Assembly, Part} from './types';

export interface AsmIndex {
  byId: Map<string, Assembly>;
  /** Child assemblies per assembly id ('' = top level), in tree order. */
  childAsm: Map<string, Assembly[]>;
  /** Parts directly in each assembly ('' = top level), in parts order. */
  childParts: Map<string, Part[]>;
  /** Every part id under an assembly, at any depth. */
  members: Map<string, string[]>;
}

const push = <T>(m: Map<string, T[]>, k: string, v: T) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };

/** Index a variant's assemblies. Parts pointing at a missing assembly count as top level. */
export function indexAssemblies(parts: Part[], assemblies: Assembly[] = []): AsmIndex {
  const byId = new Map(assemblies.map(a => [a.id, a]));
  const childAsm = new Map<string, Assembly[]>();
  const childParts = new Map<string, Part[]>();
  for (const a of assemblies) push(childAsm, a.parent && byId.has(a.parent) ? a.parent : '', a);
  for (const p of parts) push(childParts, p.assembly && byId.has(p.assembly) ? p.assembly : '', p);
  const members = new Map<string, string[]>();
  const collect = (id: string, seen: Set<string>): string[] => {
    if (members.has(id)) return members.get(id)!;
    if (seen.has(id)) return []; // a loop in bad data
    seen.add(id);
    const out = (childParts.get(id) ?? []).map(p => p.id);
    for (const c of childAsm.get(id) ?? []) out.push(...collect(c.id, seen));
    members.set(id, out);
    return out;
  };
  for (const a of assemblies) collect(a.id, new Set());
  return {byId, childAsm, childParts, members};
}

/** Assemblies from the top level down to the one holding the part (empty for a top-level part). */
export function pathOf(part: Part | undefined, idx: AsmIndex): Assembly[] {
  const out: Assembly[] = [];
  let id = part?.assembly;
  const seen = new Set<string>();
  while (id && idx.byId.has(id) && !seen.has(id)) {
    seen.add(id);
    const a = idx.byId.get(id)!;
    out.unshift(a);
    id = a.parent;
  }
  return out;
}

/** Ancestors of an assembly, top level first, ending with the assembly itself. */
export function asmPath(id: string, idx: AsmIndex): Assembly[] {
  const out: Assembly[] = [];
  const seen = new Set<string>();
  let cur: string | undefined = id;
  while (cur && idx.byId.has(cur) && !seen.has(cur)) {
    seen.add(cur);
    const a: Assembly = idx.byId.get(cur)!;
    out.unshift(a);
    cur = a.parent;
  }
  return out;
}

/**
 * The rigid unit a part belongs to: the outermost rigid assembly holding it below any loose one,
 * or null when it moves on its own. A loose assembly ("move parts separately") frees its parts
 * even inside a rigid parent. Bodies are never part of a unit.
 */
export function unitOf(part: Part, idx: AsmIndex): string | null {
  if (part.role !== 'component') return null;
  const path = pathOf(part, idx);
  let start = 0;
  for (let i = path.length - 1; i >= 0; i--) if (path[i].rigid === false) { start = i + 1; break; }
  return path[start]?.id ?? null;
}

/** Map of part id → rigid unit id, for components in a rigid assembly. */
export function unitMap(parts: Part[], assemblies: Assembly[] | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!assemblies?.length) return out;
  const idx = indexAssemblies(parts, assemblies);
  for (const p of parts) {
    const u = unitOf(p, idx);
    if (u) out.set(p.id, u);
  }
  return out;
}

/**
 * Units for the fit checks: as unitMap, except that parts moved on their own inside their unit
 * form a unit of their own with whatever moved with them (so their gaps to the rest of the
 * assembly are checked, and the rest still are not among themselves).
 */
export function checkUnitMap(parts: Part[], assemblies: Assembly[] | undefined): Map<string, string> {
  const out = unitMap(parts, assemblies);
  for (const p of parts) if (p.moved && out.has(p.id)) out.set(p.id, 'moved:' + p.moved);
  return out;
}

/** True when two parts are in the same rigid unit (their own gaps are not checked or pushed). */
export const sameUnit = (units: Map<string, string>, a: string, b: string) => {
  const u = units.get(a);
  return !!u && u === units.get(b);
};

/**
 * Parts that moved on their own inside a rigid unit, one list per unit: the ones that changed
 * position or rotation while others in the same unit did not (a whole unit moved or pushed
 * together is not that).
 */
export function movedAlone(before: Part[], after: Part[], assemblies: Assembly[] | undefined): string[][] {
  if (!assemblies?.length) return [];
  const units = unitMap(after, assemblies);
  if (!units.size) return [];
  const old = new Map(before.map(p => [p.id, p]));
  const changed = (p: Part) => {
    const o = old.get(p.id);
    return !!o && (o.position.some((v, i) => v !== p.position[i]) || o.rotation.some((v, i) => v !== p.rotation[i]));
  };
  const byUnit = new Map<string, {moved: string[]; still: number}>();
  for (const p of after) {
    const u = units.get(p.id);
    if (!u) continue;
    const e = byUnit.get(u) ?? byUnit.set(u, {moved: [], still: 0}).get(u)!;
    if (changed(p)) e.moved.push(p.id); else e.still++;
  }
  return [...byUnit.values()].filter(e => e.moved.length && e.still).map(e => e.moved);
}

/** Where a part ('p:<id>') or an assembly ('a:<id>') sits: the ids of the assemblies holding it, top level first. */
function containerPath(ref: string, parts: Map<string, Part>, idx: AsmIndex): string[] {
  const id = ref.slice(2);
  if (ref.startsWith('p:')) return pathOf(parts.get(id), idx).map(a => a.id);
  return asmPath(id, idx).slice(0, -1).map(a => a.id);
}

/** The deepest assembly holding every one of the refs (undefined: the top level). */
export function commonParent(refs: string[], parts: Part[], idx: AsmIndex): string | undefined {
  const byId = new Map(parts.map(p => [p.id, p]));
  const paths = refs.map(r => containerPath(r, byId, idx));
  if (!paths.length) return undefined;
  let common = paths[0];
  for (const p of paths.slice(1)) { let k = 0; while (k < common.length && common[k] === p[k]) k++; common = common.slice(0, k); }
  return common.at(-1);
}

/** The assembly directly holding each ref (undefined: the top level). */
export function containerOf(ref: string, parts: Part[], idx: AsmIndex): string | undefined {
  const id = ref.slice(2);
  if (ref.startsWith('p:')) { const a = parts.find(p => p.id === id)?.assembly; return a && idx.byId.has(a) ? a : undefined; }
  const a = idx.byId.get(id)?.parent;
  return a && idx.byId.has(a) ? a : undefined;
}

/**
 * Put parts ('p:<id>') and whole assemblies ('a:<id>') into `target` (undefined: the top level), in
 * place. Parts placed by hand count as designed together from then on (no "moved" mark).
 */
export function moveInto(parts: Part[], assemblies: Assembly[], refs: string[], target: string | undefined) {
  const idx = indexAssemblies(parts, assemblies);
  const touched = new Set<string>();
  for (const ref of refs) {
    const id = ref.slice(2);
    if (ref.startsWith('p:')) {
      const p = parts.find(x => x.id === id);
      if (!p) continue;
      if (target) p.assembly = target; else delete p.assembly;
      touched.add(id);
    } else {
      // Never into itself or one of its own sub-assemblies.
      if (target && (id === target || asmPath(target, idx).some(a => a.id === id))) continue;
      const a = assemblies.find(x => x.id === id);
      if (!a) continue;
      if (target) a.parent = target; else delete a.parent;
      for (const m of idx.members.get(id) ?? []) touched.add(m);
    }
  }
  for (const p of parts) if (touched.has(p.id)) delete p.moved;
}

/** Drop assemblies with nothing in them (after deletes), and parts' links to missing assemblies. */
export function pruneAssemblies(parts: Part[], assemblies: Assembly[] | undefined): Assembly[] | undefined {
  if (!assemblies?.length) return assemblies;
  const idx = indexAssemblies(parts, assemblies);
  const keep = assemblies.filter(a => (idx.members.get(a.id)?.length ?? 0) > 0);
  if (keep.length === assemblies.length) return assemblies;
  const ids = new Set(keep.map(a => a.id));
  for (const p of parts) if (p.assembly && !ids.has(p.assembly)) delete p.assembly;
  return keep.map(a => (a.parent && !ids.has(a.parent) ? {...a, parent: undefined} : a));
}

/** The assembly whose parts are exactly `ids` (the outermost one when several match), or null. */
export function assemblyMatching(ids: string[], idx: AsmIndex, prefer?: string | null): Assembly | null {
  if (!ids.length) return null;
  const key = [...ids].sort().join();
  const same = (a: Assembly) => {
    const m = idx.members.get(a.id) ?? [];
    return m.length === ids.length && [...m].sort().join() === key;
  };
  if (prefer && idx.byId.has(prefer) && same(idx.byId.get(prefer)!)) return idx.byId.get(prefer)!;
  let best: Assembly | null = null;
  let bestDepth = Infinity;
  for (const a of idx.byId.values()) {
    if (!same(a)) continue;
    const d = asmPath(a.id, idx).length;
    if (d < bestDepth) { best = a; bestDepth = d; }
  }
  return best;
}

/**
 * The selection for a double-click in the view on `id`: the assembly holding the part; when that
 * (or a level holding it) is already selected, the next one out. Levels that hold exactly the same
 * parts are skipped. Null when the part is in no assembly, or its top level is already selected.
 */
export function climbSelection(id: string, current: string[], parts: Part[], assemblies: Assembly[] | undefined): {ids: string[]; asm: string} | null {
  const part = parts.find(p => p.id === id);
  if (!part || !assemblies?.length || part.role !== 'component') return null;
  const idx = indexAssemblies(parts, assemblies);
  const path = pathOf(part, idx);
  if (!path.length) return null;
  const sorted = (ids: string[]) => [...ids].sort().join();
  const key = sorted(current);
  const members = (a: Assembly) => idx.members.get(a.id) ?? [];
  // The level selected now (the innermost one if several hold the same parts); one level out from
  // it, or the innermost assembly when no level on the part's path is selected.
  let at = path.length;
  for (let i = path.length - 1; i >= 0; i--) if (sorted(members(path[i])) === key) { at = i; break; }
  let next = at - 1;
  while (next >= 0 && sorted(members(path[next])) === key) next--;
  if (next < 0) return null;
  return {ids: members(path[next]), asm: path[next].id};
}

/** A name not used by any sibling assembly. */
export function freshAsmName(base: string, assemblies: Assembly[]): string {
  const used = new Set(assemblies.map(a => a.name));
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}
