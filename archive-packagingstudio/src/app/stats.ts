// Key figures of a variant: outer and inner size, volumes, packing ratio, closest wall gap and
// issue count. Used by the Dimensions card, the Compare table and the report.
import type {Part, Project, Variant, Vec3} from './types';
import {GENERATED, shapeVolume} from '../shapes/library';
import {boxSize, innerSize, worldBox} from './layout';
import {innerSpec, innerVolumeEstimate, settingsFor} from './rules';
import {runChecks, type CheckResult, type SurfaceMesh} from '../checks/live';
import {checkUnitMap} from './assemblies';
import {indexPairRules} from './pairRules';
import type {Enclosure} from './enclosure';

export interface VariantStats {
  variant: string;
  variantId: string;
  body: string | null;
  size: Vec3 | null;
  inner: Vec3 | null;
  outerVolume: number | null;
  innerVolume: number | null;
  componentVolume: number;
  packing: number | null;
  minClearance: number | null;
  issues: number;
  fails: number;
  pass: boolean;
  checks: CheckResult | null;
}

/** The body a variant's figures are about: the first body that isn't a hidden option. */
export function mainBodyOf(parts: Part[], hidden: Set<string>): Part | null {
  const bodies = parts.filter(p => p.role === 'body');
  return bodies.find(b => !(b.group && hidden.has(b.id))) ?? bodies[0] ?? null;
}

export function variantStats(project: Project, v: Variant, hidden: Set<string>, encOf: (b: Part) => Enclosure | null, checks?: CheckResult): VariantStats {
  const s = settingsFor(project, v);
  const parts = v.parts;
  const comps = parts.filter(p => p.role === 'component');
  const componentVolume = comps.reduce((t, p) => t + shapeVolume(p.shape), 0);
  const body = mainBodyOf(parts, hidden);
  let size: Vec3 | null = null, inner: Vec3 | null = null, outerVolume: number | null = null, innerVolume: number | null = null;
  const surfaces: Record<string, SurfaceMesh> = {};
  if (body) {
    if (GENERATED.has(body.shape.type)) {
      const e = encOf(body);
      if (e) {
        size = [0, 1, 2].map(i => e.box.max[i] - e.box.min[i]) as Vec3;
        inner = size.map(x => Math.max(0, x - 2 * s.wall)) as Vec3;
        outerVolume = e.volume;
        innerVolume = innerVolumeEstimate(e.volume, size, s.wall);
        surfaces[body.id] = {key: 'stats:' + e.volume + ':' + e.positions.length, positions: e.positions, indices: e.indices};
      }
    } else {
      size = boxSize(worldBox(body));
      inner = innerSize(body, s.wall);
      outerVolume = shapeVolume(body.shape);
      const sp = innerSpec(body, s.wall);
      innerVolume = sp ? shapeVolume(sp) : inner[0] * inner[1] * inner[2];
    }
  } else if (comps.length) {
    const boxes = comps.map(worldBox);
    const lo = [0, 1, 2].map(i => Math.min(...boxes.map(b => b.min[i])));
    const hi = [0, 1, 2].map(i => Math.max(...boxes.map(b => b.max[i])));
    size = lo.map((x, i) => hi[i] - x) as Vec3;
  }
  const skip = new Set(parts.filter(p => p.role === 'body' && p.id !== body?.id).map(p => p.id));
  const units = checkUnitMap(parts, v.assemblies);
  const rules = indexPairRules(parts, v.assemblies, v.pairRules);
  const c = checks ?? (body ? runChecks(parts, s, surfaces, skip, units, rules) : runChecks(parts, s, {}, skip, units, rules));
  const fails = c.issues.filter(i => i.severity === 'fail').length;
  return {
    variant: v.name, variantId: v.id, body: body?.name ?? null, size, inner, outerVolume, innerVolume, componentVolume,
    packing: innerVolume ? componentVolume / innerVolume : null, minClearance: c.minWall, issues: c.issues.length, fails,
    pass: c.issues.length === 0, checks: c
  };
}
