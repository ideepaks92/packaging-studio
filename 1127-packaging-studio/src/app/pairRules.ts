// Clearance between chosen parts: rules that set the gap between groups of parts (or whole
// assemblies) in place of the parts' own clearance. A gap of 0 lets them touch; an overlap is
// still reported. Pure functions over a variant's parts, assemblies and rules.
import type {Assembly, PairRule, Part} from './types';
import {asmPath, indexAssemblies, pathOf, type AsmIndex} from './assemblies';

export const partRef = (id: string) => 'p:' + id;
export const asmRef = (id: string) => 'a:' + id;

export interface PairRuleIndex {
  /** The rule that sets the gap between two parts, if any. */
  ruleFor(a: string, b: string): PairRule | undefined;
  /** Its gap, mm. */
  gapFor(a: string, b: string): number | undefined;
  /** The largest gap any rule asks for (0 with none). */
  maxGap: number;
  size: number;
}

export const NO_RULES: PairRuleIndex = {ruleFor: () => undefined, gapFor: () => undefined, maxGap: 0, size: 0};

/** Specificity of a ref: a part beats any assembly, a deeper assembly a shallower one. */
const PART_SPEC = 1000;

/** The part ids a ref stands for. */
export function refParts(ref: string, idx: AsmIndex, partIds?: Set<string>): string[] {
  const id = ref.slice(2);
  if (ref.startsWith('p:')) return !partIds || partIds.has(id) ? [id] : [];
  return idx.members.get(id) ?? [];
}

/**
 * Index a variant's rules for pair lookups. When several rules cover a pair, the one whose two
 * refs are the most specific wins, and the newest of equals.
 */
export function indexPairRules(parts: Part[], assemblies: Assembly[] | undefined, rules: PairRule[] | undefined, idx?: AsmIndex): PairRuleIndex {
  if (!rules?.length) return NO_RULES;
  const ix = idx ?? indexAssemblies(parts, assemblies);
  const partIds = new Set(parts.map(p => p.id));
  // part id → rule index → group index → its most specific ref there
  const at = new Map<string, Map<number, Map<number, number>>>();
  rules.forEach((r, k) => r.items.forEach((item, i) => {
    for (const ref of item) {
      const spec = ref.startsWith('p:') ? PART_SPEC : asmPath(ref.slice(2), ix).length;
      for (const id of refParts(ref, ix, partIds)) {
        let m = at.get(id);
        if (!m) at.set(id, m = new Map());
        let e = m.get(k);
        if (!e) m.set(k, e = new Map());
        e.set(i, Math.max(e.get(i) ?? -1, spec));
      }
    }
  }));
  const memo = new Map<string, PairRule | null>();
  const ruleFor = (a: string, b: string): PairRule | undefined => {
    const ma = at.get(a), mb = at.get(b);
    if (!ma || !mb || a === b) return undefined;
    const key = a < b ? a + '|' + b : b + '|' + a;
    const hit = memo.get(key);
    if (hit !== undefined) return hit ?? undefined;
    let best = -1, bestK = -1;
    for (const [k, ea] of ma) {
      const eb = mb.get(k);
      if (!eb) continue;
      for (const [i, sa] of ea) for (const [j, sb] of eb) {
        if (i === j) continue;
        const s = sa + sb;
        if (s > best || (s === best && k > bestK)) { best = s; bestK = k; }
      }
    }
    const r = bestK >= 0 ? rules[bestK] : null;
    if (memo.size > 200_000) memo.clear();
    memo.set(key, r);
    return r ?? undefined;
  };
  return {ruleFor, gapFor: (a, b) => ruleFor(a, b)?.gap, maxGap: Math.max(0, ...rules.map(r => r.gap)), size: rules.length};
}

/** One group of a selection: a whole assembly, or a part. */
export interface SelItem {ref: string; name: string; ids: string[]}

/**
 * A selection as groups: each wholly selected assembly (the outermost one) is a group, and every
 * other selected component is one. With `split`, a single assembly on its own stands for its direct
 * contents (sub-assemblies and parts), so its parts can be given a gap among themselves.
 */
export function selectionItems(ids: string[], parts: Part[], idx: AsmIndex, split = true): SelItem[] {
  const sel = new Set(ids);
  const byId = new Map(parts.map(p => [p.id, p]));
  const out: SelItem[] = [];
  const seen = new Set<string>();
  const whole = (a: Assembly) => { const m = idx.members.get(a.id) ?? []; return m.length > 0 && m.every(x => sel.has(x)); };
  for (const id of ids) {
    const p = byId.get(id);
    if (!p || p.role !== 'component') continue;
    const top = pathOf(p, idx).find(whole);
    const item: SelItem = top ? {ref: asmRef(top.id), name: top.name, ids: idx.members.get(top.id) ?? []} : {ref: partRef(p.id), name: p.name, ids: [p.id]};
    if (seen.has(item.ref)) continue;
    seen.add(item.ref);
    out.push(item);
  }
  if (split && out.length === 1 && out[0].ref.startsWith('a:')) {
    const a = out[0].ref.slice(2);
    const inner: SelItem[] = [
      ...(idx.childAsm.get(a) ?? []).map(x => ({ref: asmRef(x.id), name: x.name, ids: idx.members.get(x.id) ?? []})).filter(x => x.ids.length),
      ...(idx.childParts.get(a) ?? []).filter(p => p.role === 'component').map(p => ({ref: partRef(p.id), name: p.name, ids: [p.id]}))
    ];
    if (inner.length >= 2) return inner;
  }
  return out;
}

/**
 * Is the rule wholly inside the selection's groups? Each of its groups lies within one selection
 * group, and no two of them within the same one: every pair it covers is a pair the selection
 * covers, so a new choice for the selection replaces it.
 */
export function ruleWithin(rule: PairRule, items: SelItem[], idx: AsmIndex): boolean {
  const sets = items.map(it => new Set(it.ids));
  const used = new Set<number>();
  for (const group of rule.items) {
    const ids = group.flatMap(ref => refParts(ref, idx));
    if (!ids.length) continue;
    const g = sets.findIndex(s => ids.every(id => s.has(id)));
    if (g < 0 || used.has(g)) return false;
    used.add(g);
  }
  return used.size >= 2;
}

/** What applies between the selection's groups now: one value for every pair, or several. */
export interface SelState {
  /** Rule gaps found (null = the parts' own clearance). */
  values: (number | null)[];
  /** The parts' own clearance between the groups (the larger of each pair's): smallest and largest. */
  defaults: [number, number];
  pairs: number;
}

export function selectionState(items: SelItem[], parts: Part[], rules: PairRuleIndex, ownNeed: (a: Part, b: Part) => number, cap = 20000): SelState {
  const byId = new Map(parts.map(p => [p.id, p]));
  const values = new Set<number | null>();
  let lo = Infinity, hi = -Infinity, n = 0;
  outer:
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    for (const a of items[i].ids) for (const b of items[j].ids) {
      if (a === b) continue;
      const A = byId.get(a), B = byId.get(b);
      if (!A || !B || A.role !== 'component' || B.role !== 'component') continue;
      values.add(rules.gapFor(a, b) ?? null);
      const d = ownNeed(A, B);
      lo = Math.min(lo, d); hi = Math.max(hi, d);
      if (++n >= cap) break outer;
    }
  }
  return {values: [...values], defaults: [Number.isFinite(lo) ? lo : 0, Number.isFinite(hi) ? hi : 0], pairs: n};
}

/**
 * Rules with their refs rewritten: each ref in `map` is replaced by its list (empty = dropped).
 * Groups left empty are dropped, and rules left with fewer than two groups.
 */
export function rewriteRules(rules: PairRule[] | undefined, map: Map<string, string[]>): PairRule[] | undefined {
  if (!rules?.length) return rules;
  let changed = false;
  const out: PairRule[] = [];
  for (const r of rules) {
    const items = r.items.map(g => {
      const next = [...new Set(g.flatMap(ref => map.get(ref) ?? [ref]))];
      if (next.length !== g.length || next.some((x, i) => x !== g[i])) changed = true;
      return next;
    }).filter(g => g.length);
    if (items.length < 2) { changed = true; continue; }
    out.push(items.length === r.items.length && !changed ? r : {...r, items});
  }
  return changed ? (out.length ? out : undefined) : rules;
}

/** Drop refs to parts and assemblies that no longer exist. */
export function prunePairRules(parts: Part[], assemblies: Assembly[] | undefined, rules: PairRule[] | undefined): PairRule[] | undefined {
  if (!rules?.length) return rules;
  const ok = new Set([...parts.map(p => partRef(p.id)), ...(assemblies ?? []).map(a => asmRef(a.id))]);
  const map = new Map<string, string[]>();
  for (const r of rules) for (const g of r.items) for (const ref of g) if (!ok.has(ref)) map.set(ref, []);
  return map.size ? rewriteRules(rules, map) : rules;
}

/** A short description of a rule's groups ("Battery pack ↔ PCBA", or "4 parts"). */
export function ruleLabel(rule: PairRule, names: (ref: string) => string): string {
  if (rule.items.length === 2) return rule.items.map(g => (g.length === 1 ? names(g[0]) : `${g.length} parts`)).join(' ↔ ');
  return `${rule.items.length} groups`;
}

/** "1 mm", or "may touch" for 0. */
export const gapText = (gap: number, fmt: (v: number) => string = v => String(Math.round(v * 100) / 100)) => (gap > 0 ? `${fmt(gap)} mm` : 'may touch');
