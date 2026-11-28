// Design review: industrial-design notes on a variant's housing and layout, in three areas:
//   form  how it looks: proportions, edge radius, balance, empty space, big flat faces
//   use   how it works: display, buttons, ports, speaker and light pipes reaching a face, the
//         battery and centre of mass, tipping, fans and antennas
//   make  how it is made: wall, inside radii, draft, a split line no part crosses, screw bosses
// Rules of thumb from product design and injection moulding, worked out from the shapes and the
// part names (a part called "USB-C port" is treated as a port). Pure: no store, no DOM.
import type {Part, Settings, Vec3} from './types';
import {worldBox, type Box} from './layout';
import {enclosedBy} from './rules';
import {GENERATED, shapeVolume} from '../shapes/library';

export type Area = 'form' | 'use' | 'make';
export type Level = 'important' | 'consider' | 'idea' | 'good';

/** A one-click change that follows a note. */
export type Fix =
  | {kind: 'radius'; body: string; r: number; label: string}
  | {kind: 'wall'; wall: number; label: string}
  | {kind: 'move'; part: string; delta: Vec3; label: string};

export interface Note {
  /** Stable key (rule and part), used to dismiss a note. */
  id: string;
  area: Area;
  level: Level;
  title: string;
  detail: string;
  /** Parts to show for this note. */
  parts?: string[];
  fix?: Fix;
}

export interface ReviewSummary {
  /** Estimated mass, g (components from their volume and kind, housing as moulded plastic). */
  mass: number;
  /** Centre of mass, world mm. */
  com: Vec3 | null;
  /** Tilt at which it tips over when standing on its bottom face, degrees. */
  tipDeg: number | null;
  /** Outer size of the housing, mm. */
  size: Vec3 | null;
}

export interface Review {
  notes: Note[];
  summary: ReviewSummary;
  /** The body's surface is still being built: no notes yet. */
  pending?: boolean;
}

export interface ReviewInput {
  parts: Part[];
  /** The housing the notes are about (null: no body yet). */
  body: Part | null;
  /** Outer world box of the housing (generated bodies: their surface's box). */
  bodyBox: Box | null;
  settings: Settings;
  /** Component volume ÷ inner volume. */
  packing: number | null;
  /** Outer volume of the housing, mm³. */
  outerVolume: number | null;
  /** Inner volume, mm³. */
  innerVolume: number | null;
  /** The other body options in the variant: their type and outer volume. */
  options?: {type: string; name: string; volume: number | null}[];
  /** Generated body surface vertices (to find where an organic form is widest). */
  surface?: Float32Array | null;
  /** Part id → rigid unit, for moving a whole sub-assembly. */
  units?: Map<string, string>;
  /** A length in the display unit, with the unit ("14 mm", "0.55 in"). */
  L: (mm: number, places?: number) => string;
  /** A mass as text. */
  M?: (g: number) => string;
}

// ---------- what parts are, from their names ----------
export type Kind = 'display' | 'control' | 'port' | 'light' | 'acoustic' | 'battery' | 'fan' | 'motor' | 'pcb' | 'sensor' | 'antenna' | 'heat' | 'metal' | 'other';
const KINDS: [Kind, RegExp][] = [
  ['light', /light ?pipe|light ?guide|lightguide|\bleds?\b|indicator/],
  ['display', /display|screen|\blcd\b|oled|\btft\b|e-?ink|e-?paper|touch ?panel|monitor/],
  ['port', /\busb|\bport\b|connector|\bjack\b|socket|charg|\bplug\b|hdmi|\bsd\b|\bsim\b|barrel|\bdc\b|rj ?45|ethernet|lightning/],
  ['control', /button|\bbtn\b|\bkeys?\b|keypad|switch|knob|\bdial\b|trigger|encoder|slider|joystick|rocker|crown/],
  ['acoustic', /speaker|buzzer|\bmic\b|microphone|piezo|transducer|earpiece/],
  ['battery', /batt|\bcells?\b|accu|lipo|li-?ion|18650|21700|power ?bank/],
  ['fan', /\bfan\b|blower/],
  ['motor', /motor|actuator|servo|stepper|\bpump\b|vibrat/],
  ['antenna', /antenna|\bble\b|bluetooth|wi-?fi|\bgps\b|gnss|\blte\b|radio|\bnfc\b|\brf\b/],
  ['sensor', /camera|\blens\b|sensor|\btof\b|lidar|\bpir\b|\bir\b/],
  ['heat', /\bcpu\b|\bsoc\b|processor|regulator|heat ?sink|heater|\bmcu\b|\bgpu\b/],
  ['pcb', /\bpcba?\b|board|mainboard|motherboard/],
  ['metal', /screw|bolt|\bnut\b|bracket|\bframe\b|chassis|weight|spring|shield|\bpin\b|standoff/]
];
export function kindOf(name: string): Kind {
  const n = name.toLowerCase();
  for (const [k, re] of KINDS) if (re.test(n)) return k;
  return 'other';
}
/** Rough densities, g/mm³ (whole-part averages: a cell is denser than a board of parts). */
const DENSITY: Record<Kind, number> = {
  battery: 2.6e-3, motor: 4.5e-3, metal: 7.8e-3, display: 2.4e-3, acoustic: 2.6e-3, pcb: 1.9e-3, fan: 0.6e-3,
  port: 3e-3, control: 1.2e-3, light: 1.2e-3, sensor: 2e-3, antenna: 1.5e-3, heat: 3e-3, other: 1.4e-3
};
/** Moulded plastic (PC/ABS), g/mm³. */
const PLASTIC = 1.15e-3;

// ---------- geometry helpers ----------
const AX = ['X', 'Y', 'Z'];
/** Faces by axis and side; the model's front faces −Y. */
const FACE: Record<string, string> = {'0-1': 'left', '01': 'right', '1-1': 'front', '11': 'back', '2-1': 'bottom', '21': 'top'};
const faceName = (axis: number, dir: number) => FACE[`${axis}${dir}`];
const size = (b: Box): Vec3 => [0, 1, 2].map(i => b.max[i] - b.min[i]) as Vec3;
const centre = (b: Box): Vec3 => [0, 1, 2].map(i => (b.min[i] + b.max[i]) / 2) as Vec3;
const shrink = (b: Box, d: number): Box => ({min: b.min.map(v => v + d) as Vec3, max: b.max.map(v => v - d) as Vec3});
const r1 = (v: number) => Math.round(v * 10) / 10;
const pct = (v: number) => Math.round(v * 100) + '%';
const deg = (r: number) => (r * 180) / Math.PI;
/** Gap from a part's box to the inner wall on one side. */
const gapTo = (b: Box, inner: Box, axis: number, dir: number) => (dir > 0 ? inner.max[axis] - b.max[axis] : b.min[axis] - inner.min[axis]);
/** The wall a part is closest to. */
function nearestFace(b: Box, inner: Box, only?: number): {axis: number; dir: number; gap: number} {
  let best = {axis: 0, dir: 1, gap: Infinity};
  for (const axis of only === undefined ? [0, 1, 2] : [only]) for (const dir of [-1, 1]) {
    const g = gapTo(b, inner, axis, dir);
    if (g < best.gap) best = {axis, dir, gap: g};
  }
  return best;
}
const thinAxis = (b: Box) => { const s = size(b); return s.indexOf(Math.min(...s)); };
const overlap1 = (a: Box, b: Box, i: number) => a.min[i] < b.max[i] && b.min[i] < a.max[i];
/** Gap between two boxes (0 when they touch or overlap). */
function boxGap(a: Box, b: Box): number {
  let s = 0;
  for (let i = 0; i < 3; i++) { const d = Math.max(0, a.min[i] - b.max[i], b.min[i] - a.max[i]); s += d * d; }
  return Math.sqrt(s);
}
/** Parts between `b` and the wall on that side (they stop it moving out). */
function blockers(b: Box, list: {p: Part; box: Box}[], self: string, axis: number, dir: number): Part[] {
  const o = [0, 1, 2].filter(i => i !== axis);
  return list.filter(x => x.p.id !== self && o.every(i => overlap1(b, x.box, i)) &&
    (dir > 0 ? x.box.min[axis] >= b.max[axis] - 0.01 : x.box.max[axis] <= b.min[axis] + 0.01)).map(x => x.p);
}

/** Named proportions, and how much a face must grow to reach the nearest one. */
const RATIOS: [number, string][] = [[1, '1:1'], [1.25, '5:4'], [4 / 3, '4:3'], [1.5, '3:2'], [1.618, 'the golden ratio'], [16 / 9, '16:9'], [2, '2:1']];

export function reviewVariant(inp: ReviewInput): Review {
  const {parts, body, settings, L} = inp;
  const M = inp.M ?? ((g: number) => (g >= 1000 ? (g / 1000).toFixed(2) + ' kg' : Math.round(g) + ' g'));
  const notes: Note[] = [];
  const add = (n: Note) => notes.push(n);
  const comps = (body ? enclosedBy(body, parts) : parts.filter(p => p.role === 'component'));
  const list = comps.map(p => ({p, box: worldBox(p), kind: kindOf(p.name), vol: shapeVolume(p.shape)}));
  const wall = settings.wall, clr = settings.clearance;
  const O = inp.bodyBox;
  const isBox = !!body && (body.shape.type === 'cuboid' || body.shape.type === 'cube');
  const generated = !!body && GENERATED.has(body.shape.type);
  const summary: ReviewSummary = {mass: 0, com: null, tipDeg: null, size: O ? size(O) : null};

  // ---------- mass and centre of mass ----------
  let mass = 0;
  const m: Vec3 = [0, 0, 0];
  for (const x of list) {
    const g = x.vol * DENSITY[x.kind];
    const c = centre(x.box);
    mass += g;
    for (let i = 0; i < 3; i++) m[i] += c[i] * g;
  }
  if (O && inp.outerVolume && inp.innerVolume !== null) {
    const shell = Math.max(0, inp.outerVolume - (inp.innerVolume ?? 0)) * PLASTIC;
    const c = centre(O);
    mass += shell;
    for (let i = 0; i < 3; i++) m[i] += c[i] * shell;
  }
  summary.mass = mass;
  if (mass > 0) summary.com = m.map(v => v / mass) as Vec3;

  if (body && !O) return {notes, summary, pending: true};
  if (!O || !body) {
    if (comps.length) add({id: 'form.nobody', area: 'form', level: 'idea', title: 'Add a housing to get design notes',
      detail: 'Add shape › Body options puts a Box, an Organic and a Pebble body round the parts; the notes then cover its form, use and making.'});
    return {notes, summary};
  }
  const I = shrink(O, wall);
  const S = size(O);
  const sorted = [...S].sort((a, b) => b - a);

  // ---------- which way is the front: the display's face, else −Y ----------
  const displays = list.filter(x => x.kind === 'display');
  /** The side a display faces: along its thin axis, the side with less in the way (then the nearer). */
  const faceOf = (d: typeof list[number]) => {
    const axis = thinAxis(d.box);
    const sides = [-1, 1].map(dir => {
      const block = blockers(d.box, list, d.p.id, axis, dir);
      return {axis, dir, gap: gapTo(d.box, I, axis, dir), block, cost: block.reduce((t, b) => t + shapeVolume(b.shape), 0)};
    });
    // The model's front (−Y) wins a tie.
    sides.sort((a, b) => a.block.length - b.block.length || a.cost - b.cost || a.gap - b.gap || a.dir - b.dir);
    return sides[0];
  };
  let front = {axis: 1, dir: -1};
  if (displays.length) {
    const f = faceOf(displays.reduce((a, b) => (b.vol > a.vol ? b : a)));
    front = {axis: f.axis, dir: f.dir};
  }
  const faceDims = (axis: number) => [0, 1, 2].filter(i => i !== axis).map(i => S[i]).sort((a, b) => b - a);

  // ================= FORM =================
  {
    const [a, b] = faceDims(front.axis);
    const ratio = a / b;
    const name = faceName(front.axis, front.dir);
    const named = RATIOS.find(([r]) => Math.abs(ratio / r - 1) < 0.025);
    if (named && named[0] !== 1) {
      add({id: 'form.ratio', area: 'form', level: 'good', title: `The ${name} is close to ${named[1]}`,
        detail: `${L(a)} × ${L(b)}: a familiar, calm proportion. Keep it as the layout changes.`});
    } else if (ratio > 1.02 && ratio < 1.1) {
      add({id: 'form.ratio', area: 'form', level: 'consider', title: `The ${name} is nearly square (${ratio.toFixed(2)} : 1)`,
        detail: `${L(a)} × ${L(b)} reads as a near miss. Make the two sides equal, or open the ratio to about 5:4 or more (${L(b * 1.25)} wide) so it looks intended.`});
    } else if (!named) {
      // The nearest named ratio that only needs the face to grow (the layout sets the minimum).
      let best: {r: number; label: string; grow: number; axisLabel: string; to: number} | null = null;
      for (const [r, label] of RATIOS) {
        if (r === 1) continue;
        const wantShort = a / r, wantLong = b * r;
        const opt = wantShort >= b ? {grow: wantShort - b, axisLabel: 'shorter side', to: wantShort} : {grow: wantLong - a, axisLabel: 'longer side', to: wantLong};
        if (!best || opt.grow < best.grow) best = {r, label, ...opt};
      }
      if (best && best.grow <= 0.12 * Math.max(a, b)) {
        add({id: 'form.ratio', area: 'form', level: 'idea', title: `The ${name} is ${ratio.toFixed(2)} : 1`,
          detail: `${L(a)} × ${L(b)}. Growing the ${best.axisLabel} to about ${L(best.to)} (+${L(best.grow)}) gives ${best.label}, which reads more deliberate. The extra room can take cables or a bigger battery.`});
      }
    }
  }
  if (isBox) {
    const r = body.shape.params.r ?? 0;
    const thin = sorted[2];
    const target = Math.max(wall + 1, Math.round(thin * 0.1 * 2) / 2);
    if (r < 0.04 * thin) {
      add({id: 'form.radius', area: 'form', level: 'consider', title: r > 0 ? `Edges are sharp for this size (r ${L(r)})` : 'The box has sharp edges',
        detail: `Its thinnest side is ${L(thin)}. Softer edges look more finished, feel better in the hand, chip less and mould better. About 10% of the thinnest side, r ${L(target)}, is a good start.`,
        parts: [body.id], fix: {kind: 'radius', body: body.id, r: target, label: `Round edges to r ${L(target)}`}});
    } else if (r > 0.25 * thin) {
      add({id: 'form.radius', area: 'form', level: 'idea', title: `Very round edges (r ${L(r)})`,
        detail: `r is ${pct(r / thin)} of the ${L(thin)} side: it reads soft, almost toy-like, and leaves less flat area for a display, buttons and labels. 8–12% keeps it friendly but crisp.`,
        parts: [body.id], fix: {kind: 'radius', body: body.id, r: target, label: `Use r ${L(target)}`}});
    } else {
      add({id: 'form.radius', area: 'form', level: 'good', title: `Edge radius r ${L(r)} suits the size`,
        detail: `${pct(r / thin)} of the thinnest side: soft to hold, still crisp in silhouette.`});
    }
  }
  // Balance: where the components' volume sits against the housing's centre.
  {
    let v = 0;
    const c: Vec3 = [0, 0, 0];
    for (const x of list) { const k = centre(x.box); v += x.vol; for (let i = 0; i < 3; i++) c[i] += k[i] * x.vol; }
    if (v > 0) {
      const oc = centre(O);
      const off = c.map((x, i) => x / v - oc[i]);
      const rel = off.map((d, i) => Math.abs(d) / S[i]);
      const i = rel.indexOf(Math.max(...rel));
      if (rel[i] > 0.12 && list.length > 1) {
        const side = faceName(i, off[i] > 0 ? 1 : -1);
        const other = faceName(i, off[i] > 0 ? -1 : 1);
        add({id: 'form.balance', area: 'form', level: 'consider', title: `The parts crowd the ${side}`,
          detail: `Their volume centre is ${L(Math.abs(off[i]))} ${side} of the housing's centre, so the ${other} side is mostly air. Re-balance the layout, use that space (a bigger battery or speaker), or let the form step or taper down there.`});
      }
    }
  }
  if (inp.packing !== null) {
    const p = inp.packing;
    const smaller = (inp.options ?? []).filter(o => o.volume !== null && inp.outerVolume && o.volume < inp.outerVolume * 0.95)
      .sort((a, b) => a.volume! - b.volume!)[0];
    if (p < 0.18) {
      add({id: 'form.packing', area: 'form', level: 'consider', title: `Only ${pct(p)} of the inside is used`,
        detail: `A first layout usually lands at 30–50%. Turn or stack parts so the housing can shrink${smaller ? `, or keep the ${smaller.name} (${pct(1 - smaller.volume! / inp.outerVolume!)} smaller)` : ''}. Try it in a new config and compare.`});
    } else if (p <= 0.55) {
      add({id: 'form.packing', area: 'form', level: 'good', title: `Packing ${pct(p)}: room to assemble`, detail: 'Space for cables, bosses and tolerances without wasted volume.'});
    }
  }
  if (isBox) {
    const [a, b] = [sorted[0], sorted[1]];
    if (a > 80 && b > 80) {
      add({id: 'form.panel', area: 'form', level: 'idea', title: `Large flat faces (${L(a)} × ${L(b)})`,
        detail: 'Big flat plastic panels show every ripple (sink and flow marks) and flex when pressed. A gentle 0.5–1 mm crown, a step or break line, or a fine texture makes them look calm and stiffens them.'});
    }
  }
  for (const o of inp.options ?? []) {
    if (o.volume === null || !inp.outerVolume) continue;
    const d = o.volume / inp.outerVolume - 1;
    if (o.type === 'organic' && !generated && d < -0.05) {
      add({id: 'form.option.organic', area: 'form', level: 'idea', title: `${o.name}: ${pct(-d)} less volume`,
        detail: 'It follows the parts, so it is softer in the hand and smaller. It needs a curved parting line and costs more to tool than the box, and buttons or a display want flat spots on it.'});
    }
    if (o.type === 'wrap' && !generated && d < -0.05) {
      add({id: 'form.option.wrap', area: 'form', level: 'idea', title: `${o.name}: ${pct(-d)} less volume, still calm`,
        detail: 'It runs straight between the parts and keeps long, flat-ish faces, so it reads almost as simply as the box and takes a display or buttons on its larger faces. It still needs a stepped or gently curved parting line.'});
    }
    if ((o.type === 'cuboid' || o.type === 'cube') && generated) {
      add({id: 'form.option.box', area: 'form', level: 'idea', title: `The ${o.name} is ${d > 0 ? pct(d) + ' bigger' : 'similar in size'}, but simpler to make`,
        detail: 'A box opens in a straight mould, takes flat buttons, labels and a display easily, and is cheaper to tool. The organic form looks softer and saves volume.'});
    }
  }

  // ================= USE =================
  const moveFix = (x: {p: Part; box: Box}, axis: number, dir: number, gap: number, what: string): Fix | undefined => {
    const d = gap - clr;
    if (d <= 0.05) return undefined;
    if (blockers(x.box, list, x.p.id, axis, dir).length) return undefined;
    const delta: Vec3 = [0, 0, 0];
    delta[axis] = r1(dir * d);
    return {kind: 'move', part: x.p.id, delta, label: what};
  };
  for (const d of displays) {
    const f = faceOf(d);
    const face = faceName(f.axis, f.dir);
    const block = f.block;
    if (f.gap > clr + 2) {
      add({id: 'use.display.depth:' + d.p.id, area: 'use', level: 'important', title: `${d.p.name} sits ${L(f.gap)} behind the ${face} face`,
        detail: `A deep display becomes a well: hard to read at an angle, it gathers dust and needs a thick window.${block.length ? ` ${block.map(b => b.name).join(', ')} ${block.length > 1 ? 'are' : 'is'} in front of it: move ${block.length > 1 ? 'them' : 'it'} behind the display first.` : ' Bring it forward to the face.'}`,
        parts: [d.p.id, ...block.map(b => b.id)], fix: moveFix(d, f.axis, f.dir, f.gap, `Bring ${d.p.name} to the ${face}`)});
    } else {
      add({id: 'use.display.depth:' + d.p.id, area: 'use', level: 'good', title: `${d.p.name} sits right behind the ${face} face`, detail: 'A thin bezel and a wide viewing angle are possible.'});
    }
    // Centred on its face?
    const oc = centre(O), dc = centre(d.box);
    const others = [0, 1, 2].filter(i => i !== f.axis);
    const offs = others.map(i => ({i, d: dc[i] - oc[i], rel: Math.abs(dc[i] - oc[i]) / S[i]}));
    const worst = offs.reduce((a, b) => (b.rel > a.rel ? b : a));
    if (worst.rel > 0.12) {
      const delta: Vec3 = [0, 0, 0];
      delta[worst.i] = r1(-worst.d);
      add({id: 'use.display.centre:' + d.p.id, area: 'form', level: 'idea', title: `${d.p.name} is off-centre by ${L(Math.abs(worst.d))}`,
        detail: `Along ${AX[worst.i]} on the ${face} face. Centre it, or balance it with controls or a logo on the other side so the face looks planned.`,
        parts: [d.p.id], fix: {kind: 'move', part: d.p.id, delta, label: `Centre ${d.p.name}`}});
    }
  }
  /** Parts that must reach a wall; `facing` uses the part's thin axis (a speaker faces out flat). */
  const reach = (kinds: Kind[], allow: number, level: Level, why: (x: {p: Part}, face: string, gap: number) => string, idp: string, facing = false) => {
    for (const x of list.filter(y => kinds.includes(y.kind))) {
      const f = nearestFace(x.box, I, facing ? thinAxis(x.box) : undefined);
      const face = faceName(f.axis, f.dir);
      if (f.gap > clr + allow) {
        const block = blockers(x.box, list, x.p.id, f.axis, f.dir);
        add({id: idp + ':' + x.p.id, area: 'use', level, title: `${x.p.name} is ${L(f.gap)} inside the ${face} wall`, detail: why(x, face, f.gap) +
          (block.length ? ` ${block.map(b => b.name).join(', ')} ${block.length > 1 ? 'are' : 'is'} in the way.` : ''),
          parts: [x.p.id, ...block.map(b => b.id)], fix: moveFix(x, f.axis, f.dir, f.gap, `Move ${x.p.name} to the ${face} wall`)});
      }
    }
  };
  reach(['port'], 1.5, 'important', (_x, face) => `A plug can't reach it there. Put the connector at the wall (most often the bottom or back; the ${face} is nearest).`, 'use.port');
  reach(['control'], 3, 'consider', () => 'It needs a long plunger or an extension, which feels vague and rattles. Put it next to the wall so the cap is short and crisp.', 'use.control');
  reach(['light'], 1, 'consider', () => 'Light fades along a long light pipe and the glow looks dim and uneven; it should end at the wall.', 'use.light');
  reach(['acoustic'], 2, 'consider', () => 'A speaker or microphone needs a wall for its grille and a seal round it; air in between muffles it.', 'use.acoustic', true);
  // Ports on the top collect dust and drips.
  for (const x of list.filter(y => y.kind === 'port')) {
    const f = nearestFace(x.box, I);
    if (f.axis === 2 && f.dir === 1 && f.gap <= clr + 1.5) {
      add({id: 'use.port.top:' + x.p.id, area: 'use', level: 'idea', title: `${x.p.name} is on the top`, detail: 'Ports on top collect dust and drips and leave the cable standing up. The bottom or back keeps the top clean; a side suits handhelds.', parts: [x.p.id]});
    }
  }
  // Controls at the same face, at different depths.
  {
    const byFace = new Map<string, {x: typeof list[number]; gap: number}[]>();
    for (const x of list.filter(y => y.kind === 'control')) {
      const f = nearestFace(x.box, I);
      const k = faceName(f.axis, f.dir);
      byFace.set(k, [...(byFace.get(k) ?? []), {x, gap: f.gap}]);
    }
    for (const [face, xs] of byFace) {
      if (xs.length < 2) continue;
      const gs = xs.map(e => e.gap);
      if (Math.max(...gs) - Math.min(...gs) > 1) {
        add({id: 'use.control.align:' + face, area: 'use', level: 'idea', title: `Controls on the ${face} sit at different depths`,
          detail: `${xs.map(e => `${e.x.p.name} ${L(e.gap)}`).join(', ')} from the wall. Line them up so the caps, travel and feel match.`, parts: xs.map(e => e.x.p.id)});
      }
    }
  }
  // Battery: low and central, and away from heat.
  const heavy = list.filter(x => x.kind === 'battery');
  for (const b of heavy) {
    const c = centre(b.box);
    const h = (c[2] - I.min[2]) / Math.max(1e-6, I.max[2] - I.min[2]);
    const share = mass > 0 ? (b.vol * DENSITY.battery) / mass : 0;
    if (h > 0.6 && share > 0.2) {
      add({id: 'use.battery.high:' + b.p.id, area: 'use', level: 'consider', title: `${b.p.name} is high up`,
        detail: `It is about ${pct(share)} of the mass and sits ${pct(h)} up the inside. Low and central makes the product steadier and feel balanced in the hand.`, parts: [b.p.id]});
    } else if (h <= 0.45 && share > 0.2) {
      add({id: 'use.battery.high:' + b.p.id, area: 'use', level: 'good', title: `${b.p.name} sits low`, detail: `About ${pct(share)} of the mass, in the lower part: steady and well balanced.`});
    }
    for (const x of list.filter(y => y.kind === 'motor' || y.kind === 'heat')) {
      const g = boxGap(b.box, x.box);
      if (g < 5) {
        add({id: `use.battery.heat:${b.p.id}:${x.p.id}`, area: 'use', level: 'consider', title: `${b.p.name} is ${L(g)} from ${x.p.name}`,
          detail: 'Heat shortens battery life. Keep at least 5 mm, or add a barrier or an air gap.', parts: [b.p.id, x.p.id]});
      }
    }
    const t = Math.min(...size(b.box));
    if (clr < 0.08 * t) {
      add({id: 'use.battery.swell:' + b.p.id, area: 'use', level: 'idea', title: `Leave room for ${b.p.name} to swell`,
        detail: `Pouch cells grow by up to 8–10% of their thickness with age: leave about ${L(0.08 * t)} over its broad face (the clearance is ${L(clr)}).`, parts: [b.p.id]});
    }
  }
  for (const a of list.filter(x => x.kind === 'antenna')) {
    const near = list.filter(x => x.p.id !== a.p.id && ['battery', 'metal', 'motor', 'display'].includes(x.kind) && boxGap(a.box, x.box) < 10);
    if (near.length) {
      add({id: 'use.antenna:' + a.p.id, area: 'use', level: 'consider', title: `${a.p.name} is close to ${near.map(x => x.p.name).join(', ')}`,
        detail: 'Metal and batteries detune antennas and cut range. Keep about 10 mm clear, near an outer wall with no metal finish over it.', parts: [a.p.id, ...near.map(x => x.p.id)]});
    }
  }
  for (const f of list.filter(x => x.kind === 'fan')) {
    const t = thinAxis(f.box);
    const dia = Math.max(...size(f.box));
    const wallGap = nearestFace(f.box, I, t);
    const blocked = list.filter(x => x.p.id !== f.p.id && [0, 1, 2].filter(i => i !== t).every(i => overlap1(f.box, x.box, i)) && boxGap(f.box, x.box) < 0.3 * dia);
    if (wallGap.gap > clr + 3 || blocked.length) {
      add({id: 'use.fan:' + f.p.id, area: 'use', level: 'consider', title: `${f.p.name} has a poor air path`,
        detail: `${wallGap.gap > clr + 3 ? `It is ${L(wallGap.gap)} from the nearest wall along its axis; put it at a wall with a vent. ` : ''}${blocked.length ? `${blocked.map(x => x.p.name).join(', ')} ${blocked.length > 1 ? 'block' : 'blocks'} its face: leave about a third of its diameter (${L(0.3 * dia)}) free.` : ''}`.trim(),
        parts: [f.p.id, ...blocked.map(x => x.p.id)]});
    }
  }
  // Standing on its bottom face: how far it tilts before it falls.
  if (summary.com) {
    const c = summary.com;
    const h = c[2] - O.min[2];
    const toEdge = Math.min(c[0] - O.min[0], O.max[0] - c[0], c[1] - O.min[1], O.max[1] - c[1]);
    if (h > 0 && toEdge > 0) {
      const tip = deg(Math.atan(toEdge / h));
      summary.tipDeg = tip;
      const n = heavy[0];
      if (tip < 20) {
        add({id: 'use.stability', area: 'use', level: tip < 12 ? 'important' : 'consider', title: `Tips over at ${Math.round(tip)}°`,
          detail: `Standing on its bottom, its centre of mass is ${L(h)} up and ${L(toEdge)} from the nearest edge. Most products aim for 20–25° or more: lower the heavy parts${n ? ` (${n.p.name})` : ''} or widen the base.`, parts: n ? [n.p.id] : undefined});
      } else {
        add({id: 'use.stability', area: 'use', level: 'good', title: `Stands steadily (tips at ${Math.round(tip)}°)`, detail: `Centre of mass ${L(h)} up, about ${M(mass)} in all (estimated).`});
      }
    }
  }
  // Held in one hand?
  if (sorted[0] <= 230 && sorted[1] <= 100) {
    if (sorted[2] > 35) {
      add({id: 'use.grip', area: 'use', level: 'idea', title: `${L(sorted[2])} thick for one hand`,
        detail: 'If it is held in one hand, 20–35 mm grips best. Taper the back, round the long edges more, or try the Organic body.'});
    }
    if (mass > 450) add({id: 'use.heavy', area: 'use', level: 'idea', title: `About ${M(mass)} for a handheld`, detail: 'Over about 450 g gets tiring to hold. Lighter parts, or a strap or stand, help.'});
  }

  // ================= MAKE =================
  if (wall < 1.2 && sorted[0] > 100) {
    add({id: 'make.wall', area: 'make', level: 'consider', title: `${L(wall)} walls are thin for a ${L(sorted[0])} part`,
      detail: 'They flex and fill badly in the mould. 1.5–2.5 mm is typical for moulded plastic at this size.', fix: {kind: 'wall', wall: 2, label: `Use a ${L(2)} wall`}});
  } else if (wall > 3.5) {
    add({id: 'make.wall', area: 'make', level: 'consider', title: `${L(wall)} walls are thick for moulding`,
      detail: 'Thick walls sink, warp and take long to cool. 2–3 mm with ribs where it needs strength is stiffer per gram.', fix: {kind: 'wall', wall: 2.5, label: `Use a ${L(2.5)} wall`}});
  } else if (wall >= 1.5) {
    add({id: 'make.wall', area: 'make', level: 'good', title: `${L(wall)} wall: in the usual range`, detail: 'Moulded housings are mostly 1.5–3 mm.'});
  }
  if (isBox) {
    const r = body.shape.params.r ?? 0;
    if (r < wall + 0.5) {
      const to = Math.max(wall + 1, Math.round(sorted[2] * 0.06 * 2) / 2);
      add({id: 'make.innerRadius', area: 'make', level: 'consider', title: 'Inside corners would be sharp',
        detail: `An outer r ${L(r)} with a ${L(wall)} wall leaves ${r - wall > 0 ? `r ${L(r - wall)}` : 'a sharp corner'} inside. Sharp inside corners crack and fill badly; outer r ≥ wall + 1 mm (r ${L(to)}) keeps the wall even round the corner.`,
        parts: [body.id], fix: {kind: 'radius', body: body.id, r: to, label: `Use r ${L(to)}`}});
    }
  }
  if (inp.packing !== null && inp.packing > 0.6) {
    add({id: 'make.tight', area: 'make', level: 'consider', title: `Very tight inside (${pct(inp.packing)})`,
      detail: 'Little room for cables, bosses, ribs and tolerances. 30–50% is usual for a first layout; raise the clearance or move parts apart.'});
  }
  if (clr < 1) {
    add({id: 'make.clearance', area: 'make', level: 'consider', title: `${L(clr)} clearance is tight`,
      detail: 'Moulding tolerance and assembly slop add up to about 0.5 mm. Use at least 1 mm, and 2–3 mm where cables run.'});
  }
  // Split line: a plane no part crosses, near the middle; front/back when there is a display.
  {
    // With a display, a front/back split gives it its own cover; otherwise top/bottom is usual.
    const axes = displays.length ? [front.axis, ...[2, 1, 0].filter(a => a !== front.axis)] : [2, 1, 0];
    let best: {axis: number; at: number; score: number} | null = null;
    for (const axis of axes) {
      const lo = I.min[axis], hi = I.max[axis];
      const spans = list.map(x => [x.box.min[axis] - 0.5, x.box.max[axis] + 0.5]).sort((a, b) => a[0] - b[0]);
      // Free intervals between the parts' spans.
      const free: [number, number][] = [];
      let cur = lo;
      for (const [a, b] of spans) { if (a > cur) free.push([cur, a]); cur = Math.max(cur, b); }
      if (cur < hi) free.push([cur, hi]);
      const mid = (lo + hi) / 2;
      for (const [a, b] of free) {
        // Keep the split off the very ends (a lid under 15% deep is a cover, not a shell).
        const a2 = Math.max(a, lo + 0.15 * (hi - lo)), b2 = Math.min(b, hi - 0.15 * (hi - lo));
        if (a2 > b2) continue;
        const at = Math.min(Math.max(mid, a2), b2);
        const score = Math.abs(at - mid) / (hi - lo) + axes.indexOf(axis) * 0.08;
        if (!best || score < best.score) best = {axis, at, score};
      }
    }
    if (best) {
      const depthA = best.at - O.min[best.axis], depthB = O.max[best.axis] - best.at;
      const lo = faceName(best.axis, -1), hi = faceName(best.axis, 1);
      add({id: 'make.split', area: 'make', level: 'good', title: `Split it at ${AX[best.axis]} = ${L(best.at)}`,
        detail: `No part crosses that plane, so the housing opens as a ${lo} shell ${L(depthA)} deep and a ${hi} shell ${L(depthB)} deep${best.axis === front.axis ? ', with the display in its own cover' : ''}.`});
      if (!generated) {
        add({id: 'make.draft', area: 'make', level: 'idea', title: 'Give the side walls 1–2° of draft',
          detail: `So the shells release from the mould (it opens along ${AX[best.axis]}). Over ${L(Math.max(depthA, depthB))}, 1.5° takes ${L(Math.max(depthA, depthB) * Math.tan((1.5 * Math.PI) / 180), 2)} off each side at the far end: check the parts there still fit.`});
      }
    } else {
      const ax = axes[0];
      const mid = (I.min[ax] + I.max[ax]) / 2;
      const cross = list.filter(x => x.box.min[ax] < mid && x.box.max[ax] > mid).map(x => x.p);
      add({id: 'make.split', area: 'make', level: 'consider', title: 'No straight split line is free',
        detail: `Every plane across the housing cuts a part (at the middle: ${cross.slice(0, 4).map(p => p.name).join(', ')}${cross.length > 4 ? '…' : ''}). Plan a stepped parting line or a lid, or move parts so one plane stays clear.`, parts: cross.map(p => p.id)});
    }
    if (generated && inp.surface && inp.surface.length >= 9) {
      // Where the form is widest along Z: the natural parting line for a soft shape.
      const P = inp.surface;
      const bins = 24, w = new Array(bins).fill(0);
      const c = centre(O);
      for (let i = 0; i < P.length; i += 3) {
        const k = Math.min(bins - 1, Math.max(0, Math.floor(((P[i + 2] - O.min[2]) / S[2]) * bins)));
        w[k] = Math.max(w[k], Math.hypot(P[i] - c[0], P[i + 1] - c[1]));
      }
      const k = w.indexOf(Math.max(...w));
      const z = O.min[2] + ((k + 0.5) / bins) * S[2];
      const cross = list.filter(x => x.box.min[2] < z && x.box.max[2] > z);
      add({id: 'make.parting', area: 'make', level: cross.length ? 'idea' : 'good', title: `Widest at Z = ${L(z)}`,
        detail: `A soft form releases from the mould best when split at its widest section, with no undercuts either side.${cross.length ? ` ${cross.slice(0, 3).map(x => x.p.name).join(', ')} cross${cross.length === 1 ? 'es' : ''} that height: shift ${cross.length === 1 ? 'it' : 'them'} or step the line.` : ' No part crosses it.'}`,
        parts: cross.map(x => x.p.id)});
    }
  }
  // Screw bosses in the corners (box bodies, corners round the split axis... vertical here).
  if (isBox) {
    const B = 8; // Ø7 boss + its wall
    const corners: [number, number, string][] = [[-1, -1, 'front-left'], [1, -1, 'front-right'], [-1, 1, 'back-left'], [1, 1, 'back-right']];
    const busy: {name: string; parts: Part[]}[] = [];
    for (const [sx, sy, name] of corners) {
      const x0 = sx < 0 ? I.min[0] : I.max[0] - B, x1 = x0 + B;
      const y0 = sy < 0 ? I.min[1] : I.max[1] - B, y1 = y0 + B;
      const hit = list.filter(x => x.box.min[0] < x1 && x.box.max[0] > x0 && x.box.min[1] < y1 && x.box.max[1] > y0).map(x => x.p);
      if (hit.length) busy.push({name, parts: hit});
    }
    if (busy.length >= 2) {
      add({id: 'make.bosses', area: 'make', level: 'consider', title: `${4 - busy.length} of 4 corners are free for screw bosses`,
        detail: `Bosses (about Ø7 mm) sit best in the corners. ${busy.map(b => `${b.parts.slice(0, 2).map(p => p.name).join(', ')} in the ${b.name}`).join('; ')}. Move them in by ${L(B)}, or plan snap fits or bosses along the edges.`,
        parts: busy.flatMap(b => b.parts.map(p => p.id))});
    } else {
      add({id: 'make.bosses', area: 'make', level: 'good', title: `${4 - busy.length} of 4 corners are free for screw bosses`, detail: 'Room for Ø7 mm bosses where they hold the shells together best.'});
    }
  }

  const order: Record<Level, number> = {important: 0, consider: 1, idea: 2, good: 3};
  notes.sort((a, b) => order[a.level] - order[b.level]);
  return {notes, summary};
}
