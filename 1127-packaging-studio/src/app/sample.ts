// Sample project: a generic wall-mounted device. Front faces -Y, Z is up, all values in mm.
import type {Part, Project, ShapeType, Vec3} from './types';
import {DEFAULT_SETTINGS} from './types';
import {defaultParams} from '../shapes/library';

export function uid(prefix = 'p'): string {
  return prefix + '_' + Math.random().toString(36).slice(2, 9);
}

export function part(name: string, type: ShapeType, params: Record<string, number>, position: Vec3, color: string,
  extra: Partial<Part> = {}): Part {
  return {
    id: uid(), name, role: 'component', color, position, rotation: [0, 0, 0],
    shape: {type, params: {...defaultParams(type), ...params}}, ...extra
  };
}

export function sampleProject(): Project {
  const vid = uid('v');
  const group = uid('g');
  return {
    schema: 1,
    name: 'Sample device',
    settings: {...DEFAULT_SETTINGS},
    activeVariantId: vid,
    variants: [{
      id: vid,
      name: 'Config A',
      parts: [
        part('Housing', 'cuboid', {x: 170, y: 56, z: 120, r: 8}, [0, 0, 60], BODY_COLORS.cuboid, {role: 'body', fit: 'fit', group}),
        part('Shrink wrap body', 'wrap', {}, [0, 0, 60], BODY_COLORS.wrap, {role: 'body', fit: 'fit', group}),
        part('Organic body', 'organic', {}, [0, 0, 60], BODY_COLORS.organic, {role: 'body', fit: 'fit', group}),
        part('Pebble body', 'pebble', {}, [0, 0, 60], BODY_COLORS.pebble, {role: 'body', fit: 'fit', group}),
        part('Display', 'cuboid', {x: 120, y: 6, z: 70}, [0, -15, 78], '#3f4a5a'),
        part('Main PCB', 'cuboid', {x: 130, y: 1.6, z: 85}, [0, -5, 64], '#2f9e6e'),
        part('Battery', 'cuboid', {x: 80, y: 14, z: 48, r: 2}, [-20, 12, 50], '#e0a43a'),
        part('Speaker', 'cylinder', {d: 32, h: 8}, [50, -16, 22], '#5b6b7d', {rotation: [90, 0, 0]}),
        part('Sensor', 'sphere', {d: 14}, [-60, -16, 20], '#5b8def'),
        part('Bracket', 'lshape', {x: 40, y: 20, z: 30, tb: 3, ts: 3}, [55, 10, 22], '#9aa5b1'),
        part('Cable clip', 'ushape', {x: 24, y: 12, z: 14, tb: 3, ts: 3}, [55, 12, 95], '#d9739b'),
        part('Light pipe', 'cone', {d1: 10, d2: 6, h: 12}, [-68, -14, 105], '#8ec5e8'),
        part('Button', 'cube', {size: 10}, [68, -15, 108], '#e86a5b')
      ]
    }]
  };
}

/**
 * Example study: a 10-part phone, standing up with its screen to the front (−Y). Clearance 0.5 mm,
 * wall 1.5 mm. Three variants: the baseline, a bigger battery, and a slim one whose charging coil
 * sits too close to the battery (one issue, to show the checks).
 */
export function phoneProject(): Project {
  const settings = {...DEFAULT_SETTINGS, clearance: 0.5, wall: 1.5};
  const X: Vec3 = [90, 0, 0]; // cylinders turned to face the back (axis along Y)
  const variant = (name: string, battery: {y: number; t: number; z0: number; h: number; w: number}, coilY: number) => {
    const group = uid('g');
    const by = battery.y;
    return {
      id: uid('v'),
      name,
      parts: [
        part('Housing', 'cuboid', {x: 74, y: 12, z: 150, r: 4}, [0, 1, 75], BODY_COLORS.cuboid, {role: 'body', fit: 'fit', group}),
        part('Shrink wrap body', 'wrap', {span: 24}, [0, 1, 75], BODY_COLORS.wrap, {role: 'body', fit: 'fit', group}),
        part('Organic body', 'organic', {blend: 6}, [0, 1, 75], BODY_COLORS.organic, {role: 'body', fit: 'fit', group}),
        part('Pebble body', 'pebble', {soft: 50}, [0, 1, 75], BODY_COLORS.pebble, {role: 'body', fit: 'fit', group}),
        part('Display', 'cuboid', {x: 68, y: 1.4, z: 145, r: 0.6}, [0, -3.2, 75], '#202833'),
        part('Battery', 'cuboid', {x: battery.w, y: battery.t, z: battery.h, r: 1.5}, [0, by, battery.z0 + battery.h / 2], '#e0a43a'),
        part('Logic board', 'cuboid', {x: 60, y: 3.2, z: 40, r: 0.5}, [0, -0.4, 120], '#2f9e6e'),
        part('Main camera', 'cylinder', {d: 12, h: 6}, [-19, 4.7, 131], '#3a3f47', {rotation: X}),
        part('Ultra-wide camera', 'cylinder', {d: 10, h: 5.4}, [-19, 4.4, 116], '#4a515b', {rotation: X}),
        part('Front sensors', 'cuboid', {x: 28, y: 4, z: 6, r: 1}, [0, 0, 144], '#5b6b7d'),
        part('Charging coil', 'cylinder', {d: 44, h: 0.8}, [0, coilY, 62], '#c96f3b', {rotation: X}),
        part('Haptic motor', 'cuboid', {x: 30, y: 3.4, z: 9, r: 1}, [12, 0, 17], '#8e7cc3'),
        part('Loudspeaker', 'cuboid', {x: 18, y: 4, z: 9, r: 1}, [-18, 0, 9], '#5b8def'),
        part('USB-C port', 'cuboid', {x: 9, y: 3.2, z: 7, r: 1.2}, [0, -0.4, 5.5], '#9aa5b1')
      ]
    };
  };
  // Battery back face + clearance + half the coil: where the coil sits.
  const coil = (b: {y: number; t: number}, gap: number) => b.y + b.t / 2 + gap + 0.4;
  const base = {y: 0.3, t: 4.6, z0: 24.5, h: 75, w: 56};
  const big = {y: 0.7, t: 5.4, z0: 22, h: 77.5, w: 58};
  const slim = {y: -0.1, t: 3.8, z0: 24.5, h: 75, w: 56};
  const variants = [variant('Baseline', base, coil(base, 0.5)), variant('Bigger battery', big, coil(big, 0.5)), variant('Slim', slim, coil(slim, 0.3))];
  return {schema: 1, name: 'Phone example', settings, activeVariantId: variants[0].id, variants};
}

export function emptyProject(): Project {
  const vid = uid('v');
  return {
    schema: 1, name: 'Untitled project', settings: {...DEFAULT_SETTINGS}, activeVariantId: vid,
    variants: [{id: vid, name: 'Config A', parts: []}]
  };
}

export const COMPONENT_COLORS = ['#5b8def', '#2bb5a0', '#e0a43a', '#e86a5b', '#8e7cc3', '#6cc17a', '#d9739b', '#7a8794'];
export const BODY_COLOR = '#a9bccf';
/** Body colours per style, so options side by side are easy to tell apart. */
export const BODY_COLORS: Record<'cuboid' | 'organic' | 'pebble' | 'wrap', string> = {cuboid: '#a9bccf', organic: '#8fc3b1', pebble: '#cdb48a', wrap: '#b4a7d6'};

/** Start with only the organic option of each group of body options showing. */
export function defaultHidden(p: Project): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const v of p.variants) {
    const ids = v.parts.filter(x => x.group && x.shape.type !== 'organic').map(x => x.id);
    if (ids.length) out[v.id] = ids;
  }
  return out;
}
