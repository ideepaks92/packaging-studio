// Parametric shape library: parameter schemas, display geometry, local size and exact volume.
// Every geometry is centred on its own bounding-box centre, with Z up.
import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type {ShapeSpec, ShapeType, Vec3} from '../app/types';
import {SIZE} from './size';

export interface ParamDef {
  key: string;
  label: string;
  default: number;
  min: number;
  max?: number;
  step?: number;
  unit?: string;
  /** Set by fitting or import, not edited directly. */
  hidden?: boolean;
}

export interface ShapeDef {
  type: ShapeType;
  label: string;
  icon: string;
  params: ParamDef[];
  size(p: Record<string, number>): Vec3;
  volume(p: Record<string, number>): number;
  problems(p: Record<string, number>): string[];
  geometry(p: Record<string, number>): THREE.BufferGeometry;
}

const SEG = 64;

function extrudeProfile(points: [number, number][], depth: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(shape, {depth, bevelEnabled: false, steps: 1});
  g.rotateX(Math.PI / 2); // profile Y -> world Z; extrusion -> world Y
  g.center();
  return g;
}

const clampThickness = (t: number, limit: number) => Math.max(0.01, Math.min(t, limit - 0.01));

/** Hidden x, y, z params: the fitted (or imported) bounding box. */
const BOX_PARAMS: ParamDef[] = [
  {key: 'x', label: 'Width X', default: 100, min: 0.1, hidden: true},
  {key: 'y', label: 'Depth Y', default: 60, min: 0.1, hidden: true},
  {key: 'z', label: 'Height Z', default: 60, min: 0.1, hidden: true}
];
const placeholderBox = (p: Record<string, number>) => new THREE.BoxGeometry(p.x, p.y, p.z);

export const SHAPES: Record<ShapeType, ShapeDef> = {
  cube: {
    type: 'cube', label: 'Cube', icon: 'cube',
    params: [{key: 'size', label: 'Edge length', default: 40, min: 0.1}],
    size: SIZE.cube,
    volume: p => p.size ** 3,
    problems: () => [],
    geometry: p => new THREE.BoxGeometry(p.size, p.size, p.size)
  },
  cuboid: {
    type: 'cuboid', label: 'Cuboid', icon: 'box',
    params: [
      {key: 'x', label: 'Width X', default: 60, min: 0.1},
      {key: 'y', label: 'Depth Y', default: 40, min: 0.1},
      {key: 'z', label: 'Height Z', default: 20, min: 0.1},
      {key: 'r', label: 'Edge radius', default: 0, min: 0, step: 0.5}
    ],
    size: SIZE.cuboid,
    volume: p => {
      const r = Math.min(p.r, Math.min(p.x, p.y, p.z) / 2);
      const a = p.x - 2 * r, b = p.y - 2 * r, c = p.z - 2 * r;
      return a * b * c + 2 * r * (a * b + b * c + a * c) + Math.PI * r * r * (a + b + c) + (4 / 3) * Math.PI * r ** 3;
    },
    problems: p => (p.r > Math.min(p.x, p.y, p.z) / 2 ? ['Edge radius is larger than half the smallest side.'] : []),
    geometry: p => {
      const r = Math.min(p.r, Math.min(p.x, p.y, p.z) / 2 - 0.001);
      return r > 0.01 ? new RoundedBoxGeometry(p.x, p.y, p.z, 6, r) : new THREE.BoxGeometry(p.x, p.y, p.z);
    }
  },
  sphere: {
    type: 'sphere', label: 'Sphere', icon: 'sphere',
    params: [{key: 'd', label: 'Diameter', default: 40, min: 0.1}],
    size: SIZE.sphere,
    volume: p => (Math.PI / 6) * p.d ** 3,
    problems: () => [],
    geometry: p => new THREE.SphereGeometry(p.d / 2, SEG, SEG / 2)
  },
  cylinder: {
    type: 'cylinder', label: 'Cylinder', icon: 'cylinder',
    params: [
      {key: 'd', label: 'Diameter', default: 30, min: 0.1},
      {key: 'h', label: 'Height Z', default: 40, min: 0.1}
    ],
    size: SIZE.cylinder,
    volume: p => Math.PI * (p.d / 2) ** 2 * p.h,
    problems: () => [],
    geometry: p => new THREE.CylinderGeometry(p.d / 2, p.d / 2, p.h, SEG, 1).rotateX(Math.PI / 2)
  },
  cone: {
    type: 'cone', label: 'Cone', icon: 'cone',
    params: [
      {key: 'd1', label: 'Base diameter', default: 40, min: 0.1},
      {key: 'd2', label: 'Top diameter', default: 0, min: 0},
      {key: 'h', label: 'Height Z', default: 40, min: 0.1}
    ],
    size: SIZE.cone,
    volume: p => {
      const R = p.d1 / 2, r = p.d2 / 2;
      return (Math.PI * p.h / 3) * (R * R + R * r + r * r);
    },
    problems: () => [],
    geometry: p => new THREE.CylinderGeometry(p.d2 / 2, p.d1 / 2, p.h, SEG, 1).rotateX(Math.PI / 2)
  },
  lshape: {
    type: 'lshape', label: 'L-shape', icon: 'letter-l',
    params: [
      {key: 'x', label: 'Width X', default: 60, min: 0.1},
      {key: 'y', label: 'Depth Y', default: 30, min: 0.1},
      {key: 'z', label: 'Height Z', default: 50, min: 0.1},
      {key: 'tb', label: 'Base thickness', default: 8, min: 0.1, step: 0.5},
      {key: 'ts', label: 'Upright thickness', default: 8, min: 0.1, step: 0.5}
    ],
    size: SIZE.cuboid,
    volume: p => {
      const tb = clampThickness(p.tb, p.z), ts = clampThickness(p.ts, p.x);
      return p.y * (p.x * tb + ts * (p.z - tb));
    },
    problems: p => [
      ...(p.tb >= p.z ? ['Base thickness must be less than Height Z.'] : []),
      ...(p.ts >= p.x ? ['Upright thickness must be less than Width X.'] : [])
    ],
    geometry: p => {
      const tb = clampThickness(p.tb, p.z), ts = clampThickness(p.ts, p.x);
      return extrudeProfile([[0, 0], [p.x, 0], [p.x, tb], [ts, tb], [ts, p.z], [0, p.z]], p.y);
    }
  },
  ushape: {
    type: 'ushape', label: 'U-shape', icon: 'letter-u',
    params: [
      {key: 'x', label: 'Width X', default: 60, min: 0.1},
      {key: 'y', label: 'Depth Y', default: 30, min: 0.1},
      {key: 'z', label: 'Height Z', default: 40, min: 0.1},
      {key: 'tb', label: 'Base thickness', default: 6, min: 0.1, step: 0.5},
      {key: 'ts', label: 'Side thickness', default: 6, min: 0.1, step: 0.5}
    ],
    size: SIZE.cuboid,
    volume: p => {
      const tb = clampThickness(p.tb, p.z), ts = clampThickness(p.ts, p.x / 2);
      return p.y * (p.x * tb + 2 * ts * (p.z - tb));
    },
    problems: p => [
      ...(p.tb >= p.z ? ['Base thickness must be less than Height Z.'] : []),
      ...(2 * p.ts >= p.x ? ['Two side thicknesses must be less than Width X.'] : [])
    ],
    geometry: p => {
      const tb = clampThickness(p.tb, p.z), ts = clampThickness(p.ts, p.x / 2);
      return extrudeProfile([
        [0, 0], [p.x, 0], [p.x, p.z], [p.x - ts, p.z], [p.x - ts, tb], [ts, tb], [ts, p.z], [0, p.z]
      ], p.y);
    }
  },
  organic: {
    type: 'organic', label: 'Organic', icon: 'droplet',
    params: [{key: 'blend', label: 'Blend', default: 10, min: 0, max: 60, step: 1, unit: 'mm'}, ...BOX_PARAMS],
    size: SIZE.cuboid,
    volume: p => p.x * p.y * p.z, // the real value comes from the generated surface
    problems: () => [],
    geometry: placeholderBox
  },
  wrap: {
    type: 'wrap', label: 'Shrink wrap', icon: 'shape-2',
    params: [{key: 'span', label: 'Span', default: 24, min: 4, max: 80, step: 1, unit: 'mm'}, ...BOX_PARAMS],
    size: SIZE.cuboid,
    volume: p => p.x * p.y * p.z,
    problems: () => [],
    geometry: placeholderBox
  },
  pebble: {
    type: 'pebble', label: 'Pebble', icon: 'egg',
    params: [{key: 'soft', label: 'Softness', default: 50, min: 0, max: 100, step: 5, unit: '%'}, ...BOX_PARAMS],
    size: SIZE.cuboid,
    volume: p => p.x * p.y * p.z,
    problems: () => [],
    geometry: placeholderBox
  },
  mesh: {
    type: 'mesh', label: 'Imported part', icon: 'package',
    params: BOX_PARAMS,
    size: SIZE.cuboid,
    volume: p => p.x * p.y * p.z * 0.5,
    problems: () => [],
    geometry: placeholderBox
  }
};

/** Body shapes generated around the components rather than drawn from parameters. */
export const GENERATED: ReadonlySet<ShapeType> = new Set(['organic', 'pebble', 'wrap']);

// ---------- imported meshes ----------
interface MeshAsset {geometry: THREE.BufferGeometry; volume: number; colors?: string[]}
const assets = new Map<string, MeshAsset>();
/** Register a loaded mesh (centred on its bounding box, mm). */
export function registerAsset(id: string, a: MeshAsset) { assets.set(id, a); }
export const hasAsset = (id?: string) => !!id && assets.has(id);
/** A loaded mesh's triangles (centred, mm), or null. */
export function meshArrays(id: string): {positions: Float32Array; indices: Uint32Array | null} | null {
  const g = assets.get(id)?.geometry;
  if (!g) return null;
  const pos = g.getAttribute('position');
  const idx = g.index;
  return {positions: pos.array as Float32Array, indices: idx ? (idx.array instanceof Uint32Array ? idx.array : Uint32Array.from(idx.array)) : null};
}

/** Display geometry for a shape (a fresh copy the caller owns). */
export function shapeGeometry(s: ShapeSpec): THREE.BufferGeometry {
  if (s.type === 'mesh' && s.asset) {
    const a = assets.get(s.asset);
    if (a) return a.geometry.clone();
  }
  return SHAPES[s.type].geometry(s.params);
}

export const SHAPE_ORDER: ShapeType[] = ['cube', 'cuboid', 'sphere', 'cylinder', 'cone', 'lshape', 'ushape'];

export function defaultParams(type: ShapeType): Record<string, number> {
  return Object.fromEntries(SHAPES[type].params.map(d => [d.key, d.default]));
}

export function shapeKey(s: ShapeSpec): string {
  const base = s.type + ':' + SHAPES[s.type].params.map(d => s.params[d.key]).join(',');
  return s.type === 'mesh' ? base + ':' + (s.asset ?? '') + (hasAsset(s.asset) ? '' : ':pending') : base;
}

export function localSize(s: ShapeSpec): Vec3 {
  return SHAPES[s.type].size(s.params);
}

export function shapeVolume(s: ShapeSpec): number {
  if (s.type === 'mesh' && s.asset && assets.has(s.asset)) return assets.get(s.asset)!.volume;
  return SHAPES[s.type].volume(s.params);
}
