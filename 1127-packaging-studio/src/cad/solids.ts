// Exact solids with OpenCascade (replicad), used by the CAD worker for STEP export and the exact
// fit check. Kept free of the DOM so it can also run under Node for tests.
//
// What each part becomes:
//   primitives          exact solids (box with fillet, sphere, cylinder, frustum by revolve, L/U by extrude)
//   organic / wrap / pebble  one cubic B-spline face from the stored pole net, capped and sewn into a solid
//   imported STEP       the original solid, re-read from the stored file and placed
//   imported mesh       a faceted solid (up to a triangle limit), else its bounding box
// Hollow bodies are shelled inward by cutting the inner cavity out.
import type * as RT from 'replicad';

type R = typeof RT;
type Shape = RT.AnyShape;
type Vec3 = [number, number, number];

export interface Net {rows: number; cols: number; poles: Float64Array | number[]; caps: [boolean, boolean]}

/** A part as the worker receives it: geometry plus placement (centre and XYZ rotation in degrees). */
export type SolidSpec = {
  id: string;
  name: string;
  color: string;
  position: Vec3;
  rotation: Vec3;
  /** Hollow bodies: wall thickness (the inner cavity is cut out). */
  hollow?: number;
  /** The assembly holding the part (STEP export keeps the structure). */
  assembly?: string;
} & (
  | {kind: 'cuboid'; x: number; y: number; z: number; r?: number}
  | {kind: 'sphere'; d: number}
  | {kind: 'cylinder'; d: number; h: number}
  | {kind: 'cone'; d1: number; d2: number; h: number}
  | {kind: 'lshape' | 'ushape'; x: number; y: number; z: number; tb: number; ts: number}
  /** World coordinates already (position/rotation ignored). */
  | {kind: 'bspline'; net: Net}
  | {kind: 'step'; file: ArrayBuffer; index?: number; center: Vec3; size: Vec3; /** Which file this is (the same in every request), for the cache. */ key?: string}
  | {kind: 'mesh'; positions: Float32Array; indices: Uint32Array; size: Vec3}
  | {kind: 'bbox'; size: Vec3}
);

export interface Built {id: string; shape: Shape; method: 'exact' | 'faceted' | 'box'; note?: string; volume?: number}

export const FACET_LIMIT = 4000;

export function makeSolids(oc: any, R: R) {
  // STEP files read, by file key (or the buffer): the exact check and the export that follows,
  // and every part of one file, read it once. The last few files are kept.
  const stepCache = new Map<ArrayBuffer | string, Promise<Shape[]>>();
  const STEP_KEEP = 8;

  const centred = (s: Shape): Shape => {
    const bb = (s as RT.Shape3D).boundingBox;
    const c = bb.center as Vec3;
    return Math.hypot(...c) > 1e-9 ? (s as RT.Shape3D).translate([-c[0], -c[1], -c[2]]) : s;
  };

  /** Apply XYZ Euler rotation (three.js order: Rz first, then Ry, then Rx, about world axes) and move. */
  const place = (s: Shape, rot: Vec3, pos: Vec3): Shape => {
    let out = s as RT.Shape3D;
    if (rot[2]) out = out.rotate(rot[2], [0, 0, 0], [0, 0, 1]);
    if (rot[1]) out = out.rotate(rot[1], [0, 0, 0], [0, 1, 0]);
    if (rot[0]) out = out.rotate(rot[0], [0, 0, 0], [1, 0, 0]);
    if (pos.some(v => v)) out = out.translate(pos);
    return out;
  };

  const profileSolid = (pts: [number, number][], depth: number): Shape => {
    // Profile in X/Z, extruded along Y (matches the display geometry), then centred.
    let pen = R.draw(pts[0]);
    for (const p of pts.slice(1)) pen = pen.lineTo(p);
    return centred(pen.close().sketchOnPlane('XZ').extrude(depth) as Shape);
  };

  function primitive(s: SolidSpec): {shape: Shape; note?: string} | null {
    switch (s.kind) {
      case 'cuboid': {
        let b = centred(R.makeBaseBox(s.x, s.y, s.z));
        const r = Math.min(s.r ?? 0, Math.min(s.x, s.y, s.z) / 2 - 1e-3);
        if (r > 0.01) {
          try { b = (b as RT.Shape3D).fillet(r); } catch { return {shape: b, note: 'edge radius could not be applied; exported without it'}; }
        }
        return {shape: b};
      }
      case 'sphere': return {shape: R.makeSphere(s.d / 2)};
      case 'cylinder': return {shape: R.makeCylinder(s.d / 2, s.h, [0, 0, -s.h / 2], [0, 0, 1])};
      case 'cone': {
        const h = s.h / 2, r1 = Math.max(s.d1 / 2, 0), r2 = Math.max(s.d2 / 2, 0);
        const pts: [number, number][] = [[0, -h], [r1, -h]];
        if (r2 > 1e-6) pts.push([r2, h]);
        pts.push([0, h]);
        let pen = R.draw(pts[0]);
        for (const p of pts.slice(1)) pen = pen.lineTo(p);
        return {shape: pen.close().sketchOnPlane('XZ').revolve() as Shape};
      }
      case 'lshape': case 'ushape': {
        const X = s.x / 2, Z = s.z / 2;
        const tb = Math.max(0.01, Math.min(s.tb, s.z - 0.01));
        const ts = Math.max(0.01, Math.min(s.ts, (s.kind === 'ushape' ? X : s.x) - 0.01));
        const pts: [number, number][] = s.kind === 'lshape'
          ? [[-X, -Z], [X, -Z], [X, -Z + tb], [-X + ts, -Z + tb], [-X + ts, Z], [-X, Z]]
          : [[-X, -Z], [X, -Z], [X, Z], [X - ts, Z], [X - ts, -Z + tb], [-X + ts, -Z + tb], [-X + ts, Z], [-X, Z]];
        return {shape: profileSolid(pts, s.y)};
      }
      default: return null;
    }
  }

  /** Closed solid from a periodic-in-u, clamped-in-v cubic pole net (see app/enclosure.ts). */
  function bsplineSolid(net: Net): Shape {
    const {rows: K, cols: N, poles: P, caps} = net;
    const arr = new oc.NCollection_Array2_gp_Pnt(1, N, 1, K);
    for (let j = 0; j < K; j++) for (let i = 0; i < N; i++) {
      const o = (j * N + i) * 3;
      arr.SetValue(i + 1, j + 1, new oc.gp_Pnt(P[o], P[o + 1], P[o + 2]));
    }
    const uk = new oc.NCollection_Array1_double(1, N + 1), um = new oc.NCollection_Array1_int(1, N + 1);
    for (let i = 0; i <= N; i++) { uk.SetValue(i + 1, i); um.SetValue(i + 1, 1); }
    const nv = K - 2;
    const vk = new oc.NCollection_Array1_double(1, nv), vm = new oc.NCollection_Array1_int(1, nv);
    for (let i = 0; i < nv; i++) { vk.SetValue(i + 1, i); vm.SetValue(i + 1, i === 0 || i === nv - 1 ? 4 : 1); }
    const surf = new oc.Geom_BSplineSurface(arr, uk, vk, um, vm, 3, 3, true, false);
    const face = new oc.BRepBuilderAPI_MakeFace(surf, 1e-6).Face();
    const sew = new oc.BRepBuilderAPI_Sewing(1e-4, true, true, true, false);
    sew.Add(face);
    for (const [end, v] of [[0, 0], [1, nv - 1]] as const) {
      if (!caps[end]) continue;
      const edge = new oc.BRepBuilderAPI_MakeEdge(surf.VIso(v)).Edge();
      const wire = new oc.BRepBuilderAPI_MakeWire(edge).Wire();
      sew.Add(new oc.BRepBuilderAPI_MakeFace(wire, true).Face());
    }
    sew.Perform(new oc.Message_ProgressRange());
    const sewed = sew.SewedShape();
    let shell;
    if (sewed.ShapeType() === oc.TopAbs_ShapeEnum.TopAbs_FACE) {
      shell = new oc.TopoDS_Shell();
      const b = new oc.TopoDS_Builder();
      b.MakeShell(shell);
      b.Add(shell, sewed);
    } else shell = oc.TopoDS.Shell(sewed);
    return R.cast(new oc.ShapeFix_Solid().SolidFromShell(shell));
  }

  function solidsOf(s: Shape): Shape[] {
    const out: Shape[] = [];
    const ex = new oc.TopExp_Explorer(s.wrapped, oc.TopAbs_ShapeEnum.TopAbs_SOLID, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
    for (; ex.More(); ex.Next()) out.push(R.cast(ex.Current()));
    return out;
  }

  async function stepSolid(s: Extract<SolidSpec, {kind: 'step'}>): Promise<Shape> {
    const key = s.key ?? s.file;
    let job = stepCache.get(key);
    if (job) {
      stepCache.delete(key);
      stepCache.set(key, job); // most recently used last
    } else {
      job = R.importSTEP(new Blob([s.file])).then(sh => {
        const list = solidsOf(sh);
        return list.length ? list : [sh];
      });
      job.catch(() => stepCache.delete(key));
      stepCache.set(key, job);
      while (stepCache.size > STEP_KEEP) stepCache.delete(stepCache.keys().next().value!);
    }
    const list = await job;
    let pick = list[0];
    if (s.index !== undefined && list.length > 1) {
      // Match the solid by where its bounds sit in the file, and their size.
      let best = Infinity;
      for (const c of list) {
        const bb = (c as RT.Shape3D).boundingBox;
        const cc = bb.center as Vec3;
        const sz = [bb.width, bb.height, bb.depth];
        const d = Math.hypot(cc[0] - s.center[0], cc[1] - s.center[1], cc[2] - s.center[2]) + Math.hypot(...sz.map((v, i) => v - s.size[i]));
        if (d < best) { best = d; pick = c; }
      }
    } else if (list.length > 1) {
      pick = R.makeCompound(list.map(c => c.clone()));
      return (pick as RT.Shape3D).translate([-s.center[0], -s.center[1], -s.center[2]]);
    }
    // The cached solid is used again (the same part twice, or the next export): move a copy.
    return (pick as RT.Shape3D).clone().translate([-s.center[0], -s.center[1], -s.center[2]]);
  }

  function facetedSolid(positions: Float32Array, indices: Uint32Array): Shape {
    const faces: RT.Face[] = [];
    const pt = (i: number): [number, number, number] => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
    for (let t = 0; t < indices.length; t += 3) {
      const a = pt(indices[t]), b = pt(indices[t + 1]), c = pt(indices[t + 2]);
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) < 1e-9) continue; // degenerate
      faces.push(R.makePolygon([a, b, c]));
    }
    return R.makeSolid(faces);
  }

  const boxOf = (size: Vec3) => centred(R.makeBaseBox(size[0], size[1], size[2]));

  /** Build one part's solid, placed in the world. */
  async function build(s: SolidSpec): Promise<Built> {
    let shape: Shape;
    let method: Built['method'] = 'exact';
    let note: string | undefined;
    if (s.kind === 'bspline') {
      shape = bsplineSolid(s.net);
    } else {
      if (s.kind === 'step') {
        shape = await stepSolid(s);
      } else if (s.kind === 'mesh') {
        if (s.indices.length / 3 <= FACET_LIMIT) {
          try { shape = facetedSolid(s.positions, s.indices); method = 'faceted'; } catch { shape = boxOf(s.size); method = 'box'; note = 'mesh could not be closed into a solid; exported as its bounding box'; }
        } else {
          shape = boxOf(s.size);
          method = 'box';
          note = `mesh has ${(s.indices.length / 3).toLocaleString()} triangles (over ${FACET_LIMIT.toLocaleString()}); exported as its bounding box`;
        }
      } else if (s.kind === 'bbox') {
        shape = boxOf(s.size);
        method = 'box';
      } else {
        const p = primitive(s)!;
        shape = p.shape;
        note = p.note;
      }
      shape = place(shape, s.rotation, s.position);
    }
    if (s.hollow && s.hollow > 0) {
      let shelled: Shape | null = null;
      try {
        const inner = innerOf(s, s.hollow);
        // A generated body's cavity is its own surface offset inward, so it sits wholly inside:
        // the wall is the two surfaces as one solid (a boolean cut of a B-spline by its own offset
        // is unreliable). Anything else is cut.
        if (inner && s.kind === 'bspline') shelled = withCavity(shape, inner);
        if (inner && !shelled) shelled = (shape as RT.Shape3D).cut(inner as RT.Shape3D);
        // A result that lost (nearly) all of its volume or none of it is not a shell.
        const v0 = R.measureVolume(shape as RT.Shape3D);
        const v1 = shelled ? R.measureVolume(shelled as RT.Shape3D) : 0;
        if (!(v1 > v0 * 0.001 && v1 < v0 * 0.999)) shelled = null;
      } catch {
        shelled = null;
      }
      if (shelled) shape = shelled;
      else note = (note ? note + '; ' : '') + 'could not be shelled; exported solid';
    }
    let volume: number | undefined;
    try { volume = R.measureVolume(shape as RT.Shape3D); } catch { volume = undefined; }
    return {id: s.id, shape, method, note, volume};
  }

  /** The first shell of a shape. */
  function shellOf(s: Shape) {
    const ex = new oc.TopExp_Explorer(s.wrapped, oc.TopAbs_ShapeEnum.TopAbs_SHELL, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
    return ex.More() ? oc.TopoDS.Shell(ex.Current()) : null;
  }

  /** A solid with an inner solid (wholly inside it) as its cavity, or null if that isn't valid. */
  function withCavity(outer: Shape, inner: Shape): Shape | null {
    const a = shellOf(outer), b = shellOf(inner);
    if (!a || !b) return null;
    const mk = new oc.BRepBuilderAPI_MakeSolid(a);
    mk.Add(oc.TopoDS.Shell(b.Reversed()));
    const fix = new oc.ShapeFix_Solid(mk.Solid());
    fix.Perform(new oc.Message_ProgressRange());
    const out = fix.Solid();
    return new oc.BRepCheck_Analyzer(out, true, false).IsValid() ? R.cast(out) : null;
  }

  /** The cavity of a hollow body, placed. */
  function innerOf(s: SolidSpec, w: number): Shape | null {
    const w2 = 2 * w;
    let spec: SolidSpec | null = null;
    switch (s.kind) {
      case 'cuboid': spec = Math.min(s.x, s.y, s.z) > w2 ? {...s, x: s.x - w2, y: s.y - w2, z: s.z - w2, r: Math.max(0, (s.r ?? 0) - w), hollow: 0} : null; break;
      case 'sphere': spec = s.d > w2 ? {...s, d: s.d - w2, hollow: 0} : null; break;
      case 'cylinder': spec = s.d > w2 && s.h > w2 ? {...s, d: s.d - w2, h: s.h - w2, hollow: 0} : null; break;
      case 'cone': {
        const slope = (s.d2 - s.d1) / 2 / s.h, side = w * Math.sqrt(1 + slope * slope);
        const a = s.d1 / 2 + slope * w - side, b = s.d2 / 2 - slope * w - side;
        spec = s.h > w2 && a > 0 ? {...s, d1: 2 * a, d2: 2 * Math.max(0, b), h: s.h - w2, hollow: 0} : null;
        break;
      }
      case 'bspline': {
        // Offset the closed surface inward by the wall.
        const solid = bsplineSolid(s.net);
        const off = new oc.BRepOffsetAPI_MakeOffsetShape();
        off.PerformBySimple(solid.wrapped, -w);
        const res = R.cast(off.Shape());
        off.delete();
        return solidsOf(res)[0] ?? null;
      }
      default: return null;
    }
    if (!spec) return null;
    const p = primitive(spec);
    return p ? place(p.shape, s.rotation, s.position) : null;
  }

  /** Smallest distance between two placed solids (0 when they touch or overlap). */
  const distance = (a: Shape, b: Shape) => R.measureDistanceBetween(a, b);

  /** Distance from a solid to the outside surface of a body (its faces only, so containment doesn't read as 0). */
  function distanceToSurface(part: Shape, body: Shape) {
    const faces = (body as RT.Shape3D).faces;
    return R.measureDistanceBetween(part, R.makeCompound(faces));
  }

  return {build, distance, distanceToSurface, bsplineSolid, solidsOf};
}

/**
 * STEP file of named, coloured solids (an XCAF assembly), in mm. replicad's own exportSTEP always
 * writes AP242, so the writer is set up here: write.step.schema 4 = AP214IS, 5 = AP242DIS.
 */
export function writeStep(oc: any, R: R, shapes: {shape: Shape; name: string; color?: string}[], schema: 'AP214' | 'AP242'): Uint8Array {
  const doc = R.createAssembly(shapes as Parameters<R['createAssembly']>[0]);
  const session = new oc.XSControl_WorkSession();
  const writer = new oc.STEPCAFControl_Writer(session, false);
  const progress = new oc.Message_ProgressRange();
  try {
    writer.SetColorMode(true);
    writer.SetLayerMode(true);
    writer.SetNameMode(true);
    oc.Interface_Static.SetIVal('write.surfacecurve.mode', 1);
    oc.Interface_Static.SetIVal('write.precision.mode', 0);
    oc.Interface_Static.SetIVal('write.step.assembly', 2);
    oc.Interface_Static.SetIVal('write.step.schema', schema === 'AP214' ? 4 : 5);
    oc.Interface_Static.SetCVal('write.step.unit', 'MM');
    if (!writer.Perform(doc.wrapped, 'export.step', progress)) throw new Error('OpenCascade could not write the STEP file');
    const file: Uint8Array = oc.FS.readFile('/export.step');
    oc.FS.unlink('/export.step');
    return file;
  } finally {
    progress.delete(); writer.delete(); session.delete(); doc.delete();
  }
}

/** Rotation matrix (row-major 3×3) for XYZ Euler angles in degrees, as three.js and the app use them. */
export function eulerMatrix(rot: Vec3): number[] {
  const [x, y, z] = rot.map(v => (v * Math.PI) / 180);
  const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z);
  // three.js Matrix4.makeRotationFromEuler, order XYZ.
  return [c * e, -c * f, d, a * f + b * e * d, a * e - b * f * d, -b * c, b * f - a * e * d, b * e + a * f * d, a * c];
}

/** A node of an assembly to write: a part (shape) or an assembly of placed children. Reusing a
 * node object for several children writes one product with several instances. */
export interface StepNode {
  name: string;
  color?: string;
  shape?: Shape;
  children?: {node: StepNode; position?: Vec3; rotation?: Vec3}[];
}

/** The assemblies to write: id, name and parent. */
export interface TreeAsm {id: string; name: string; parent?: string}

/**
 * Nest built parts (already in world position) under their assemblies, below a root named
 * `title`. Parts and assemblies keep their order; empty assemblies are left out.
 */
export function stepTree(title: string, built: {shape: Shape; name: string; color?: string; assembly?: string}[], asms: TreeAsm[]): StepNode {
  const root: StepNode = {name: title, children: []};
  const byId = new Map(asms.map(a => [a.id, a]));
  const nodes = new Map<string, StepNode>();
  // An assembly joins its parent when its first part is written, so the order follows the parts.
  const attach = (id: string, visiting = new Set<string>()): StepNode => {
    let n = nodes.get(id);
    if (n) return n;
    n = {name: byId.get(id)!.name, children: []};
    nodes.set(id, n);
    visiting.add(id);
    const up = byId.get(id)!.parent;
    const parent = up && byId.has(up) && !visiting.has(up) ? attach(up, visiting) : root;
    parent.children!.push({node: n});
    return n;
  };
  for (const b of built) {
    const into = b.assembly && byId.has(b.assembly) ? attach(b.assembly) : root;
    into.children!.push({node: {name: b.name, color: b.color, shape: b.shape}});
  }
  return root;
}

/** Write a nested assembly with instances (one product per distinct node). */
export function writeStepTree(oc: any, R: R, root: StepNode, schema: 'AP214' | 'AP242'): Uint8Array {
  const str = (t: string) => new oc.TCollection_ExtendedString(t, true);
  const doc = new oc.TDocStd_Document(str('XmlOcaf'));
  oc.XCAFDoc_ShapeTool.SetAutoNaming(false);
  const main = doc.Main();
  const tool = oc.XCAFDoc_DocumentTool.ShapeTool(main);
  const ctool = oc.XCAFDoc_DocumentTool.ColorTool(main);
  const labels = new Map<StepNode, any>();
  const rgba = (hex: string) => {
    const h = hex.replace('#', '');
    return new oc.Quantity_ColorRGBA(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255, 1);
  };
  const loc = (pos: Vec3 = [0, 0, 0], rot: Vec3 = [0, 0, 0]) => {
    const m = eulerMatrix(rot);
    const t = new oc.gp_Trsf();
    t.SetValues(m[0], m[1], m[2], pos[0], m[3], m[4], m[5], pos[1], m[6], m[7], m[8], pos[2]);
    return new oc.TopLoc_Location(t);
  };
  // A located shape (an imported solid moved into place) is written as its bare shape placed by
  // that location: XCAF would otherwise add an unnamed product for the bare shape.
  const located = (n: StepNode) => !!n.shape && !n.shape.wrapped.Location().IsIdentity();
  const make = (n: StepNode): any => {
    if (labels.has(n)) return labels.get(n);
    const lab = tool.NewShape();
    if (n.shape) tool.SetShape(lab, located(n) ? n.shape.wrapped.Located(new oc.TopLoc_Location(), false) : n.shape.wrapped);
    oc.TDataStd_Name.Set(lab, str(n.name));
    if (n.color && n.shape) ctool.SetColor(lab, rgba(n.color), oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf);
    labels.set(n, lab);
    for (const c of n.children ?? []) {
      const at = loc(c.position, c.rotation);
      tool.AddComponent(lab, make(c.node), located(c.node) ? at.Multiplied(c.node.shape!.wrapped.Location()) : at);
    }
    return lab;
  };
  make(root);
  tool.UpdateAssemblies();
  const session = new oc.XSControl_WorkSession();
  const writer = new oc.STEPCAFControl_Writer(session, false);
  const progress = new oc.Message_ProgressRange();
  try {
    writer.SetColorMode(true);
    writer.SetNameMode(true);
    oc.Interface_Static.SetIVal('write.surfacecurve.mode', 1);
    oc.Interface_Static.SetIVal('write.precision.mode', 0);
    oc.Interface_Static.SetIVal('write.step.assembly', 1);
    oc.Interface_Static.SetIVal('write.step.schema', schema === 'AP214' ? 4 : 5);
    oc.Interface_Static.SetCVal('write.step.unit', 'MM');
    if (!writer.Perform(doc, 'tree.step', progress)) throw new Error('OpenCascade could not write the STEP file');
    const file: Uint8Array = oc.FS.readFile('/tree.step');
    oc.FS.unlink('/tree.step');
    return file;
  } finally {
    progress.delete(); writer.delete(); session.delete(); doc.delete();
  }
}
