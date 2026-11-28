// Local bounding-box size of each shape type (mm, Z up). Kept free of three.js geometry so the
// enclosure worker can use it without pulling in the display library.
import type {ShapeSpec, ShapeType, Vec3} from '../app/types';

type P = Record<string, number>;
const box = (p: P): Vec3 => [p.x, p.y, p.z];

export const SIZE: Record<ShapeType, (p: P) => Vec3> = {
  cube: p => [p.size, p.size, p.size],
  cuboid: box,
  sphere: p => [p.d, p.d, p.d],
  cylinder: p => [p.d, p.d, p.h],
  cone: p => {
    const d = Math.max(p.d1, p.d2);
    return [d, d, p.h];
  },
  lshape: box,
  ushape: box,
  organic: box,
  pebble: box,
  wrap: box,
  mesh: box
};

export const sizeOf = (s: ShapeSpec): Vec3 => SIZE[s.type](s.params);
