// Splitting a big STEP file so several readers can mesh it at once. Every piece keeps the whole
// product structure (products, placements, names, colours) but only some of the solids' geometry,
// so each reader parses the light structure and meshes a share of the heavy part. The readers'
// trees then match node for node and their meshes are put back together in file order.

/** Solid roots: the geometry under one of these is what a reader meshes. */
const SOLID = new Set(['MANIFOLD_SOLID_BREP', 'BREP_WITH_VOIDS', 'FACETED_BREP', 'SHELL_BASED_SURFACE_MODEL']);

interface Entity {id: number; type: string; start: number; end: number; refs: number[]}

/** The DATA section's entities: id, first type name, where the statement is, and what it points at. */
export function parseEntities(text: string): {head: number; tail: number; list: Entity[]} | null {
  const d = text.search(/\bDATA\s*(\([^)]*\))?\s*;/);
  if (d < 0) return null;
  const head = text.indexOf(';', d) + 1;
  const list: Entity[] = [];
  let i = head;
  const n = text.length;
  let tail = -1;
  while (i < n) {
    // Start of a statement.
    while (i < n && (text.charCodeAt(i) <= 32)) i++;
    if (text.startsWith('/*', i)) { const e = text.indexOf('*/', i + 2); if (e < 0) return null; i = e + 2; continue; }
    if (text.startsWith('ENDSEC', i)) { tail = i; break; }
    if (text.charCodeAt(i) !== 35 /* # */) return null;
    const start = i;
    let j = i + 1, id = 0;
    while (j < n) { const c = text.charCodeAt(j); if (c < 48 || c > 57) break; id = id * 10 + c - 48; j++; }
    while (j < n && text.charCodeAt(j) <= 32) j++;
    if (text.charCodeAt(j) !== 61 /* = */) return null;
    j++;
    while (j < n && text.charCodeAt(j) <= 32) j++;
    let k = j;
    while (k < n && /[A-Z0-9_]/.test(text[k])) k++;
    const type = k > j ? text.slice(j, k) : '(';
    const refs: number[] = [];
    let p = k, inStr = false;
    for (; p < n; p++) {
      const c = text.charCodeAt(p);
      if (inStr) { if (c === 39) inStr = false; continue; }
      if (c === 39) { inStr = true; continue; }
      if (c === 59 /* ; */) break;
      if (c === 47 && text.charCodeAt(p + 1) === 42) { const e = text.indexOf('*/', p + 2); if (e < 0) return null; p = e + 1; continue; }
      if (c === 35) {
        let r = 0, q = p + 1;
        while (q < n) { const cc = text.charCodeAt(q); if (cc < 48 || cc > 57) break; r = r * 10 + cc - 48; q++; }
        if (q > p + 1) refs.push(r);
        p = q - 1;
      }
    }
    if (p >= n) return null;
    list.push({id, type, start, end: p + 1, refs});
    i = p + 1;
  }
  if (tail < 0) return null;
  return {head, tail, list};
}

/** Refs in the statement that are direct attributes (not members of a list). */
function directRefs(stmt: string): Set<number> {
  const out = new Set<number>();
  const eq = stmt.indexOf('=');
  let depth = 0, inStr = false;
  // A simple entity's attributes sit at depth 1; a complex entity's at depth 2.
  const rest = stmt.slice(eq + 1).trimStart();
  const base = rest.startsWith('(') ? 2 : 1;
  for (let p = eq + 1; p < stmt.length; p++) {
    const c = stmt[p];
    if (inStr) { if (c === "'") inStr = false; continue; }
    if (c === "'") { inStr = true; continue; }
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === '#' && depth === base) {
      const m = /^#(\d+)/.exec(stmt.slice(p));
      if (m) out.add(Number(m[1]));
    }
  }
  return out;
}

/** Take the given refs out of the lists in a statement. */
function dropFromLists(stmt: string, gone: Set<number>): string {
  const eq = stmt.indexOf('=');
  return stmt.slice(0, eq + 1) + stmt.slice(eq + 1).replace(/#(\d+)/g, (m, d) => (gone.has(Number(d)) ? '\u0000' : m))
    .replace(/\s*,\s*\u0000/g, '').replace(/\u0000\s*,\s*/g, '').replace(/\u0000/g, '');
}

/**
 * `size`: the model's rough extent, for one mesh tolerance across the pieces when the file has a
 * single top-level product (`roots` 1). With several top-level shapes each is meshed against its
 * own box, as when the file is read whole, so then the pieces keep the reader's own tolerance.
 */
export interface SplitPlan {pieces: string[]; solids: number; groups: number; size: number; roots: number}

const SI_PREFIX: Record<string, number> = {EXA: 1e21, PETA: 1e18, TERA: 1e15, GIGA: 1e12, MEGA: 1e9, KILO: 1e6, HECTO: 1e5, DECA: 1e4,
  DECI: 100, CENTI: 10, MILLI: 1, MICRO: 1e-3, NANO: 1e-6, PICO: 1e-9};
/** Millimetres per unit of length in the file (metres, inches and so on; millimetres if not stated). */
export function lengthScale(text: string, list: Entity[]): number {
  for (const e of list) {
    if (e.type !== '(' && e.type !== 'SI_UNIT' && e.type !== 'CONVERSION_BASED_UNIT') continue;
    const s = text.slice(e.start, e.end);
    if (!s.includes('LENGTH_UNIT')) continue;
    const si = /SI_UNIT\s*\(\s*(\$|\.([A-Z]+)\.)\s*,\s*\.METRE\.\s*\)/.exec(s);
    if (si) return si[2] ? SI_PREFIX[si[2]] ?? 1 : 1000;
    const conv = /CONVERSION_BASED_UNIT\s*\(\s*'([^']*)'/.exec(s);
    if (conv) {
      const n = conv[1].toUpperCase();
      if (/INCH/.test(n)) return 25.4;
      if (/FOOT|FEET/.test(n)) return 304.8;
      if (/^MM|MILLI/.test(n)) return 1;
      if (/^CM|CENTI/.test(n)) return 10;
      if (/^M$|METRE|METER/.test(n)) return 1000;
    }
  }
  return 1;
}

/**
 * The model's rough average extent in mm: a mesh tolerance that every piece shares. Taken from the
 * vertices (the corners of faces; spline control points can sit well outside the shape) and the
 * origins the assembly places its parts at, scaled from the file's length unit. Within about
 * 0.75–1.6× of the assembled model's size on the test files.
 */
function roughSize(text: string, list: Entity[], byId: Map<number, Entity>): number {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const add = (e: Entity | undefined) => {
    if (!e || e.type !== 'CARTESIAN_POINT') return;
    const m = /\(\s*'[^']*'\s*,\s*\(([^)]*)\)/.exec(text.slice(e.start, e.end));
    if (!m) return;
    const v = m[1].split(',').map(Number);
    if (v.length !== 3 || v.some(x => !Number.isFinite(x))) return;
    for (let i = 0; i < 3; i++) { if (v[i] < lo[i]) lo[i] = v[i]; if (v[i] > hi[i]) hi[i] = v[i]; }
  };
  for (const e of list) if (e.type === 'VERTEX_POINT') add(byId.get(e.refs[0]));
  for (const e of list) {
    if (e.type !== 'ITEM_DEFINED_TRANSFORMATION') continue;
    for (const r of e.refs) { const a = byId.get(r); if (a?.type === 'AXIS2_PLACEMENT_3D') add(byId.get(a.refs[0])); }
  }
  // No vertices (faceted or point-only models): every point.
  if (!Number.isFinite(lo[0])) for (const e of list) add(e);
  if (!Number.isFinite(lo[0])) return 0;
  return ((hi[0] - lo[0] + hi[1] - lo[1] + hi[2] - lo[2]) / 3) * lengthScale(text, list);
}

/**
 * Split into up to `parts` files (null when the file has too few separate solids to be worth it,
 * or uses something this reader doesn't follow).
 */
export function splitStep(text: string, parts: number): SplitPlan | null {
  const parsed = parseEntities(text);
  if (!parsed) return null;
  const {head, tail, list} = parsed;
  const byId = new Map<number, Entity>();
  for (const e of list) byId.set(e.id, e);
  const solids = list.filter(e => SOLID.has(e.type));
  if (solids.length < 2 || parts < 2) return null;
  // Group solids by the representation that holds them: a part's solids stay together.
  const owner = new Map<number, number>();
  for (const e of list) {
    if (!e.type.endsWith('REPRESENTATION') || e.type === 'DEFINITIONAL_REPRESENTATION') continue;
    for (const r of e.refs) if (!owner.has(r) && SOLID.has(byId.get(r)?.type ?? '')) owner.set(r, e.id);
  }
  const groups = new Map<number, number[]>();
  for (const s of solids) {
    const g = owner.get(s.id) ?? -s.id;
    (groups.get(g) ?? groups.set(g, []).get(g)!).push(s.id);
  }
  if (groups.size < 2) return null;
  // Weigh each group by the text of its geometry (what the reader parses and meshes).
  const geometry = new Set<number>();
  const weigh = (roots: number[]) => {
    let w = 0;
    const stack = [...roots];
    while (stack.length) {
      const id = stack.pop()!;
      if (geometry.has(id)) continue;
      const e = byId.get(id);
      if (!e) continue;
      geometry.add(id);
      w += e.end - e.start;
      for (const r of e.refs) if (!geometry.has(r)) stack.push(r);
    }
    return w;
  };
  // Pieces are runs of parts in file order (so the merged meshes keep, near enough, the file's
  // order within an assembly), cut where each run reaches its share of the weight.
  const weighted = [...groups.values()].map(ids => ({ids, at: Math.min(...ids), w: weigh(ids)})).sort((a, b) => a.at - b.at);
  const total = weighted.reduce((t, g) => t + g.w, 0);
  const k = Math.min(parts, weighted.length);
  const bins: {w: number; ids: number[]}[] = [{w: 0, ids: []}];
  let acc = 0;
  for (const [gi, g] of weighted.entries()) {
    const b = bins[bins.length - 1];
    // Start the next run once this one has its share, keeping one group for each run still to come.
    if (b.ids.length && bins.length < k && acc + g.w / 2 > (total * bins.length) / k && weighted.length - gi >= k - bins.length) bins.push({w: 0, ids: []});
    const cur = bins[bins.length - 1];
    cur.w += g.w;
    cur.ids.push(...g.ids);
    acc += g.w;
  }
  if (bins.length < 2) return null;
  const allSolids = new Set(solids.map(s => s.id));
  const pieces = bins.map(bin => {
    const mine = new Set(bin.ids);
    // Keep the structure and this piece's solids; stop at the other pieces' solids.
    const keep = new Set<number>();
    const stack = list.filter(e => !geometry.has(e.id) || mine.has(e.id)).map(e => e.id);
    while (stack.length) {
      const id = stack.pop()!;
      if (keep.has(id)) continue;
      if (allSolids.has(id) && !mine.has(id)) continue;
      const e = byId.get(id);
      if (!e) continue;
      keep.add(id);
      for (const r of e.refs) if (!keep.has(r)) stack.push(r);
    }
    // Statements pointing at something left out: drop it from lists; a direct pointer drops the
    // statement itself (a colour of a solid that is not here), and so on up.
    const out = new Map<number, string>();
    let changed = true;
    const gone = new Set<number>();
    for (const e of list) if (!keep.has(e.id)) gone.add(e.id);
    while (changed) {
      changed = false;
      for (const e of list) {
        if (gone.has(e.id) || !e.refs.some(r => gone.has(r))) continue;
        const stmt = out.get(e.id) ?? text.slice(e.start, e.end);
        const direct = directRefs(stmt);
        if ([...direct].some(r => gone.has(r))) { gone.add(e.id); out.delete(e.id); changed = true; continue; }
        const next = dropFromLists(stmt, gone);
        if (next !== stmt) out.set(e.id, next);
      }
    }
    const parts: string[] = [text.slice(0, head), '\n'];
    for (const e of list) if (!gone.has(e.id)) parts.push(out.get(e.id) ?? text.slice(e.start, e.end), '\n');
    parts.push(text.slice(tail));
    return parts.join('');
  });
  const children = new Set(list.filter(e => e.type === 'NEXT_ASSEMBLY_USAGE_OCCURRENCE' && e.refs.length >= 2).map(e => e.refs[1]));
  const roots = list.filter(e => e.type === 'PRODUCT_DEFINITION' && !children.has(e.id)).length;
  return {pieces, solids: solids.length, groups: groups.size, size: roughSize(text, list, byId), roots};
}

export interface TreeNode {name: string; meshes: number[]; children: TreeNode[]}

/** Same products in the same order (meshes aside). */
function sameShape(a: TreeNode, b: TreeNode): boolean {
  if ((a.name ?? '') !== (b.name ?? '') || a.children.length !== b.children.length) return false;
  for (let i = 0; i < a.children.length; i++) if (!sameShape(a.children[i], b.children[i])) return false;
  return true;
}

/**
 * Put the pieces' results back together and number the meshes in tree order. Below the top level
 * the trees match node for node (each node takes its meshes from whichever pieces have them).
 * At the top level a piece leaves out the free shapes it has no solids for, so the top-level lists
 * are lined up by name. Null if the trees disagree.
 */
export function mergeResults<M>(results: {root: TreeNode; meshes: M[]}[]): {root: TreeNode; meshes: M[]} | null {
  if (!results.length) return null;
  type Src = {node: TreeNode; k: number};
  // Line up the top-level shapes: longest common run of matching names, the rest put in order.
  let groups: Src[][] = results[0].root.children.map(node => [{node, k: 0}]);
  for (let k = 1; k < results.length; k++) {
    const next = results[k].root.children;
    const a = groups, n = a.length, m = next.length;
    const L = Array.from({length: n + 1}, () => new Int32Array(m + 1));
    const eq = (i: number, j: number) => sameShape(a[i][0].node, next[j]);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = eq(i, j) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const out: Src[][] = [];
    let i = 0, j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && eq(i, j) && L[i][j] === L[i + 1][j + 1] + 1) { out.push([...a[i], {node: next[j], k}]); i++; j++; }
      else if (j >= m || (i < n && L[i + 1][j] >= L[i][j + 1])) out.push(a[i++]);
      else out.push([{node: next[j++], k}]);
    }
    groups = out;
  }
  const meshes: M[] = [];
  const walk = (src: Src[]): TreeNode => {
    const list: number[] = [];
    for (const {node, k} of src) for (const mi of node.meshes) { list.push(meshes.length); meshes.push(results[k].meshes[mi]); }
    const first = src[0].node;
    return {name: first.name, meshes: list, children: first.children.map((_, i) => walk(src.map(s => ({node: s.node.children[i], k: s.k}))))};
  };
  const children = groups.map(walk);
  // The same top-level shape twice in one piece's list is not something to guess about.
  if (groups.some(g => new Set(g.map(s => s.k)).size !== g.length)) return null;
  return {root: {name: results[0].root.name, meshes: [], children}, meshes};
}
