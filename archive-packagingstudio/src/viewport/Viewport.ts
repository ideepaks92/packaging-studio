// 3D viewport: Z-up scene, orbit/pan/zoom, picking, standard views, fit and projection switching.
import * as THREE from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import type {Part, Role, Vec3} from '../app/types';
import {GENERATED, shapeGeometry, shapeKey} from '../shapes/library';
import {ViewCube} from './ViewCube';
import {AXIS_COLORS, Gizmo, RING_RADIUS, UNIT_PX, type Handle} from './Gizmo';
import {HATCH_STYLES, assignHatch, baseSpacing, clipPlane, hatchMaterial, sectionBasis, sectionQuat, stencilMaterial, type CutBox, type Section} from './section';

export type {Section} from './section';

/** What a drag is doing; fixed for the whole drag. */
export interface DragKind {
  kind: 'move' | 'rotate';
  handle: Handle;
  /** Part centre and rotation (XYZ Euler, degrees) when the drag started. */
  start: Vec3;
  startRot: Vec3;
  /** Axes a move can change (0 X, 1 Y, 2 Z); empty for rotations. */
  axes: number[];
  /** Rotation axis (0 X, 1 Y, 2 Z), or -1 for moves. */
  axis: number;
  /** Rotation only: unit vector from the centre toward the grab point, in the ring plane. */
  ref: Vec3 | null;
}

export interface DragInfo extends DragKind {
  /** Direction of travel so far (move), or null (rotate). */
  dir: Vec3 | null;
  /** Hold Alt to move without pushing neighbours. */
  noPush: boolean;
  /** Translation (mm) or rotation (degrees) since the drag started. */
  delta: Vec3 | number;
}

/** Dimension guide drawn for a move or rotation: legs per axis, or an angle sector, plus a ghost of the start pose. */
export type Guide =
  | {kind: 'move'; id: string; start: Vec3; startRot: Vec3; axes: number[]; delta: Vec3}
  | {kind: 'rotate'; id: string; start: Vec3; startRot: Vec3; axis: number; ref: Vec3; angle: number};

export interface Anchor {key: string; x: number; y: number}

interface DragState {
  id: string;
  kind: DragKind;
  handle: Handle;
  c0: THREE.Vector3;
  q0: THREE.Quaternion;
  axis: THREE.Vector3;
  t0: number;
  plane: THREE.Plane;
  p0: THREE.Vector3;
  rotMode: 'plane' | 'tangent';
  v0: THREE.Vector3;
  lastRaw: number;
  angle: number;
  tangentPx: THREE.Vector2;
  start: THREE.Vector2;
  result: {pos: Vec3; rot: Vec3; info: DragInfo} | null;
  /** The handle's frame (the section plane's), or null for world axes (parts). */
  frame: THREE.Quaternion | null;
}

const AXIS_VEC: Record<string, THREE.Vector3> = {
  x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1)
};
const PLANE_NORMAL: Record<string, THREE.Vector3> = {txy: AXIS_VEC.z, txz: AXIS_VEC.y, tyz: AXIS_VEC.x};
const r2 = (n: number) => {
  const v = Math.round(n * 100) / 100;
  return Object.is(v, -0) ? 0 : v;
};
const r4 = (n: number) => {
  const v = Math.round(n * 1e4) / 1e4;
  return Object.is(v, -0) ? 0 : v;
};
const wrapDeg = (d: number) => {
  const a = ((d % 360) + 360) % 360;
  return r2(a > 180 + 1e-9 ? a - 360 : a);
};
const eulerDeg = (q: THREE.Quaternion): Vec3 => {
  const eu = new THREE.Euler().setFromQuaternion(q, 'XYZ');
  return [eu.x, eu.y, eu.z].map(v => wrapDeg(THREE.MathUtils.radToDeg(v))) as Vec3;
};
const quatOf = (rot: Vec3) => new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot.map(THREE.MathUtils.degToRad) as Vec3, 'XYZ'));

// Guide pieces: unit cylinder along +Y from 0 to 1, and a unit dot. Scaled per frame for a constant on-screen thickness.
const LEG_GEO = new THREE.CylinderGeometry(1, 1, 1, 10, 1).translate(0, 0.5, 0);
const DOT_GEO = new THREE.SphereGeometry(1, 16, 10);
const Y_UP = new THREE.Vector3(0, 1, 0);
const GHOST = '#475569';
const XYZ = ['x', 'y', 'z'] as const;
// Overlay materials are shared and never disposed: the guide is rebuilt on every drag frame, and
// disposing its last material would make three.js drop and recompile the shader each time.
const shared = new Map<string, THREE.Material>();
function sharedMat<T extends THREE.Material>(key: string, make: () => T): T {
  let m = shared.get(key) as T | undefined;
  if (!m) { m = make(); m.userData.shared = true; shared.set(key, m); }
  return m;
}
const disposeMat = (m: THREE.Material | THREE.Material[] | undefined) => {
  for (const x of Array.isArray(m) ? m : m ? [m] : []) if (!x.userData.shared) x.dispose();
};
const guideMat = (color: string, opacity = 1) => sharedMat('guide:' + color + ':' + opacity, () => new THREE.MeshBasicMaterial({
  color, transparent: true, opacity, depthTest: false, depthWrite: false, toneMapped: false, side: THREE.DoubleSide
}));

export type ViewName = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'iso' | 'dimetric';

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).normalize();
export const VIEWS: Record<ViewName, THREE.Vector3> = {
  front: v3(0, -1, 0),
  back: v3(0, 1, 0),
  left: v3(-1, 0, 0),
  right: v3(1, 0, 0),
  top: v3(0, -1e-4, 1),
  bottom: v3(0, -1e-4, -1),
  // Isometric: the three axes equally foreshortened (from the front right, above).
  iso: v3(1, -1, 1),
  // Dimetric (ISO 5456-3): width and height at the same scale, depth at half of it; mostly from
  // the front, which faces −Y. The X axis drops about 7° on screen and the depth axis rises at 42°.
  dimetric: v3(1 / 3, -Math.sqrt(7) / 3, 1 / 3)
};

const ACCENT = new THREE.Color('#2563eb');
const WHITE = new THREE.Color(1, 1, 1);
const IDENTITY_Q = new THREE.Quaternion();
const WARN = new THREE.Color('#d97706');
const FAIL = new THREE.Color('#dc2626');
const FOV = 35;
/** Wheel and trackpad zoom, against OrbitControls' own rate (a notch about 13 % instead of 5 %). */
const WHEEL_GAIN = 2.5;
const H0 = 1000; // orthographic frustum height at zoom 1, mm
const ORTHO_DIST = 20000;
const EDGE_LIGHT = {component: {color: '#243142', opacity: 0.3}, body: {color: '#4f6479', opacity: 0.55}};
const EDGE_DARK = {component: {color: '#0b1220', opacity: 0.55}, body: {color: '#9fb3c8', opacity: 0.6}};
let EDGE = EDGE_LIGHT;

/** Gizmo target id used when several parts move together about a shared pivot. */
export const GROUP_ID = '__group__';
/** Gizmo target id of the section plane (its handle moves and turns the plane, in the plane's own frame). */
export const SECTION_ID = '__section__';

/** Extra display for a part: its keep-out volume, and (hollow bodies) the inner wall. */
export interface Decor {
  keepout?: {key: string; geometry: () => THREE.BufferGeometry; offset: Vec3; state: 'ok' | 'fail'};
  inner?: {key: string; geometry: () => THREE.BufferGeometry};
}


/** Screen-space hatching: every other diagonal band of pixels is dropped. */
function hatch<M extends THREE.Material>(m: M): M {
  m.onBeforeCompile = s => {
    s.fragmentShader = s.fragmentShader.replace('#include <clipping_planes_fragment>',
      '#include <clipping_planes_fragment>\n  if (mod(gl_FragCoord.x + gl_FragCoord.y, 10.0) < 5.0) discard;');
  };
  return m;
}

/** A generated body's triangle mesh, world coordinates. */
export interface Surface {key: string; positions: Float32Array; normals: Float32Array; indices: Uint32Array}

function surfaceGeometry(s?: Surface): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  if (!s) return g;
  g.setAttribute('position', new THREE.BufferAttribute(s.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(s.normals, 3));
  g.setIndex(new THREE.BufferAttribute(s.indices, 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** Feature edges; an empty geometry (a surface not built yet) or a very dense imported mesh has none. */
const edgesOf = (g: THREE.BufferGeometry, angle: number) => {
  const pos = g.getAttribute('position');
  return pos && pos.count < 150000 ? new THREE.EdgesGeometry(g, angle) : new THREE.BufferGeometry();
};

/**
 * Feature edges per shape, shared by every copy of it, worked out a few at a time between frames
 * (two hundred imported parts at once took half a second in one go).
 */
const EMPTY_EDGES = new THREE.BufferGeometry();
const edgeCache = new Map<string, {g: THREE.BufferGeometry; users: number}>();
const takeEdges = (key: string) => { const e = edgeCache.get(key); if (e) e.users++; return e?.g; };
function dropEdges(key: string | undefined) {
  if (!key) return;
  const e = edgeCache.get(key);
  if (e && --e.users <= 0) { e.g.dispose(); edgeCache.delete(key); }
}

interface Obj {
  group: THREE.Group;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  edges: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  key: string;
  role: Role;
  /** The shared feature edges it shows (none until they are worked out). */
  edgeKey?: string;
  keep?: {key: string; group: THREE.Group; mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; edges: THREE.LineSegments<THREE.BufferGeometry, THREE.LineDashedMaterial>};
  inner?: {key: string; mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>};
  /** Its cut face on the section plane, and the stencil passes of its mesh (and inner wall). */
  cap?: {face: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>; stencil: THREE.Mesh[]};
}

interface Anim {
  t0: number; ms: number;
  fromDir: THREE.Vector3; toDir: THREE.Vector3;
  fromTarget: THREE.Vector3; toTarget: THREE.Vector3;
  fromDist: number; toDist: number;
  fromZoom: number; toZoom: number;
}

export interface CaptureOptions {
  /** Background colour; null or left out: transparent. */
  bg?: string | null;
  /** Pixels per screen pixel (default 2). */
  scale?: number;
  /** Draw the floor grid (default true). */
  grid?: boolean;
  /** Leave out selection, hover and issue colours and the section frame (default true). */
  clean?: boolean;
}

export interface CameraInfo {
  type: 'perspective' | 'orthographic';
  dir: [number, number, number];
  target: [number, number, number];
  distance: number;
  zoom: number;
}

const ease = (t: number) => 1 - Math.pow(1 - t, 3);

/** Parameter t of the point on the line c + t·axis closest to the ray, or null if nearly parallel. */
function closestOnAxis(c: THREE.Vector3, axis: THREE.Vector3, ray: THREE.Ray): number | null {
  const w0 = c.clone().sub(ray.origin);
  const b = axis.dot(ray.direction);
  const denom = 1 - b * b;
  if (denom < 1e-4) return null;
  return (b * ray.direction.dot(w0) - axis.dot(w0)) / denom;
}

export class Viewport {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly persp = new THREE.PerspectiveCamera(FOV, 1, 0.5, 60000);
  readonly ortho = new THREE.OrthographicCamera(-H0 / 2, H0 / 2, H0 / 2, -H0 / 2, 1, 100000);
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera = this.persp;
  readonly controls: OrbitControls;
  readonly cube: ViewCube;

  private content = new THREE.Group();
  private gridGroup = new THREE.Group();
  private gridExtent = 0;
  private objs = new Map<string, Obj>();
  private key = new THREE.DirectionalLight(0xffffff, 1.7);
  private ray = new THREE.Raycaster();
  private anim: Anim | null = null;
  private dirty = true;
  private down: {x: number; y: number; button: number} | null = null;
  private hoverPending = false;
  private lastPointer = {x: 0, y: 0};
  private selected = new Set<string>();
  private hoveredId: string | null = null;
  private warned = new Set<string>();
  private gizmo = new Gizmo();
  private gizmoId: string | null = null;
  /** Several parts moving together: the shared pivot (centre of their bounds). */
  private groupPivot: THREE.Vector3 | null = null;
  private failed = new Set<string>();
  private bodyOpacity = 0.16;
  private clip: THREE.Plane[] = [];
  private sectionState: Section | null = null;
  /** Where the section handle sits, and the plane's turn (a drag shows its live pose). */
  private sectionOrigin = new THREE.Vector3();
  private sectionQ = new THREE.Quaternion();
  /** Cut faces: one per part the plane cuts, hatched; on unless turned off. */
  private hatchOn = true;
  private capGroup = new THREE.Group();
  private capGeom = new THREE.PlaneGeometry(1, 1);
  private stencilOpaque = stencilMaterial(this.clip, false);
  private stencilBody = stencilMaterial(this.clip, true);
  private capState: {cut: string[]; style: Record<string, number>; pairs: [string, string][]; spacing: number} = {cut: [], style: {}, pairs: [], spacing: 1};
  private sectionFrame = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({
    color: '#e11d48', dashSize: 6, gapSize: 4, transparent: true, opacity: 0.9, depthTest: false
  }));
  private leader = new THREE.Group();
  private leaderPts: [THREE.Vector3, THREE.Vector3] | null = null;
  private marquee: HTMLDivElement;
  private box: {x0: number; y0: number; x1: number; y1: number; additive: boolean; id: number} | null = null;
  /** Box select tool: a left-drag draws a selection rectangle instead of orbiting. */
  boxMode = false;
  onBoxSelect: (ids: string[], additive: boolean) => void = () => {};
  private xray = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({
    color: ACCENT, transparent: true, opacity: 0.6, depthTest: false, depthWrite: false
  }));
  private xrayKey = '';
  private drag: DragState | null = null;
  private guide: Guide | null = null;
  private guideKey = '';
  private guideGroup = new THREE.Group();
  private guideLegs: {mesh: THREE.Mesh; from: THREE.Vector3; axis: number; len: number}[] = [];
  private guideDots: THREE.Mesh[] = [];
  private guideGhost: THREE.LineSegments | null = null;
  private guideArc: THREE.Group | null = null;
  private anchors: Anchor[] = [];
  snapMove = 1;
  snapRotate = 15;
  /** Keep the camera where it is: fit() does nothing (while snapshots of each variant are taken). */
  lockView = false;
  private disposed = false;
  /** Wheel zoom still to apply (in OrbitControls' wheel units, eased over a few frames), and where. */
  private wheelLeft = 0;
  private wheelAt = {x: 0, y: 0};
  private resizeObserver: ResizeObserver;
  private aspect = 1;

  onSelect: (id: string | null, additive: boolean) => void = () => {};
  onDouble: (id: string | null) => void = () => {};
  /** Right-click without dragging: the part under the pointer (or null) and the screen point. */
  onContextMenu: (id: string | null, x: number, y: number) => void = () => {};
  onHover: (id: string | null, x: number, y: number) => void = () => {};
  /** Called on the first pointer or wheel input in the view. */
  onInteract: () => void = () => {};
  onDragPreview: (id: string, pos: Vec3, rot: Vec3, info: DragInfo) => void = () => {};
  onDragEnd: (id: string, pos: Vec3, rot: Vec3, info: DragInfo) => void = () => {};
  onDragCancel: () => void = () => {};
  /** Called after each rendered frame (for overlays that follow the camera). */
  onRender: () => void = () => {};

  constructor(private host: HTMLElement, cubeHost: HTMLElement) {
    // A stencil buffer for the section's cut faces.
    this.renderer = new THREE.WebGLRenderer({antialias: true, alpha: true, preserveDrawingBuffer: true, stencil: true});
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    // Reading back each shader's log after compiling waits for the GPU; only the preview build does.
    this.renderer.debug.checkShaderErrors = __MILESTONE__ === 'preview';
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.domElement.className = 'viewport-canvas';
    this.renderer.domElement.setAttribute('aria-label', '3D view of the assembly');
    host.appendChild(this.renderer.domElement);

    for (const cam of [this.persp, this.ortho]) cam.up.set(0, 0, 1);
    this.persp.position.copy(VIEWS.iso).multiplyScalar(600);

    const hemi = new THREE.HemisphereLight(0xffffff, 0xa9b3be, 1.9);
    hemi.position.set(0, 0, 1);
    this.scene.add(hemi, this.key, this.key.target, this.content, this.gridGroup);

    this.controls = new OrbitControls(this.persp, this.renderer.domElement);
    Object.assign(this.controls, {
      enableDamping: true, dampingFactor: 0.16, zoomToCursor: true, screenSpacePanning: true,
      rotateSpeed: 0.9, zoomSpeed: 1.1, minDistance: 1, maxDistance: 40000, minZoom: 0.02, maxZoom: 400
    });
    this.controls.mouseButtons = {LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN};
    this.controls.addEventListener('start', () => { this.anim = null; });

    this.xray.matrixAutoUpdate = false;
    this.xray.renderOrder = -1;
    this.gizmo.scene.add(this.xray, this.guideGroup, this.leader);
    this.sectionFrame.visible = false;
    this.sectionFrame.renderOrder = 30;
    this.scene.add(this.sectionFrame, this.capGroup);
    this.marquee = document.createElement('div');
    this.marquee.className = 'marquee';
    this.marquee.setAttribute('data-testid', 'marquee');
    this.marquee.hidden = true;
    host.appendChild(this.marquee);

    this.cube = new ViewCube(cubeHost);
    this.cube.onPick = dir => this.animateTo({dir}, 380);

    this.bindPointer();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
    this.buildGrid(300);
    this.loop();
  }

  // ---------- scene sync ----------
  /**
   * Show `parts`. Generated bodies take their surface from `surfaces` (world coordinates, keyed so
   * the mesh is rebuilt only when it changes); until one arrives they show nothing.
   */
  sync(parts: Part[], hidden: Set<string>, surfaces: Record<string, Surface | undefined> = {}, decor: Record<string, Decor | undefined> = {}) {
    const seen = new Set<string>();
    for (const p of parts) {
      seen.add(p.id);
      const gen = GENERATED.has(p.shape.type);
      const surf = gen ? surfaces[p.id] : undefined;
      const key = gen ? 'gen:' + (surf ? surf.key : 'none') : shapeKey(p.shape);
      let o = this.objs.get(p.id);
      if (!o) {
        o = this.create(p, key, surf);
        this.objs.set(p.id, o);
      } else if (o.key !== key) {
        const g = gen ? surfaceGeometry(surf) : shapeGeometry(p.shape);
        o.mesh.geometry.dispose();
        o.mesh.geometry = g;
        dropEdges(o.edgeKey);
        o.edgeKey = undefined;
        o.edges.geometry = EMPTY_EDGES;
        o.key = key;
        if (!gen) this.queueEdges(o, g, p);
        else this.edgeQueue.delete(o);
      }
      if (o.role !== p.role) this.applyRole(o, p.role);
      o.mesh.material.color.set(p.color);
      if (gen) {
        o.group.position.set(0, 0, 0);
        o.group.rotation.set(0, 0, 0);
      } else {
        o.group.position.set(...p.position);
        o.group.rotation.set(...p.rotation.map(THREE.MathUtils.degToRad) as [number, number, number], 'XYZ');
      }
      o.group.visible = !hidden.has(p.id);
      this.syncDecor(o, decor[p.id]);
    }
    for (const [id, o] of this.objs) {
      if (seen.has(id)) continue;
      this.content.remove(o.group);
      this.dropCap(o);
      this.syncDecor(o, undefined);
      o.mesh.geometry.dispose();
      o.mesh.material.dispose();
      dropEdges(o.edgeKey);
      this.edgeQueue.delete(o);
      o.edges.material.dispose();
      this.objs.delete(id);
    }
    this.content.updateMatrixWorld(true);
    this.refreshHighlight();
    const box = this.bounds();
    if (box) {
      const need = Math.max(Math.abs(box.min.x), Math.abs(box.max.x), Math.abs(box.min.y), Math.abs(box.max.y)) * 1.6;
      const extent = Math.max(200, Math.ceil(need / 100) * 100);
      if (extent > this.gridExtent || extent < this.gridExtent / 3) this.buildGrid(extent);
    }
    if (this.sectionState) {
      this.buildSectionFrame(this.sectionState);
      this.syncCaps();
    }
    this.dirty = true;
  }

  private create(p: Part, key: string, surf?: Surface): Obj {
    const g = GENERATED.has(p.shape.type) ? surfaceGeometry(surf) : shapeGeometry(p.shape);
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({
      color: p.color, roughness: 0.62, metalness: 0.04, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
      clippingPlanes: this.clip
    }));
    // Generated bodies are smooth all over: no feature edges, the shading shows the form. Other
    // parts get theirs shortly after (see queueEdges).
    const edges = new THREE.LineSegments(EMPTY_EDGES, new THREE.LineBasicMaterial({transparent: true, clippingPlanes: this.clip}));
    const group = new THREE.Group();
    group.add(mesh, edges);
    group.userData.id = p.id;
    mesh.userData.id = p.id;
    this.content.add(group);
    const o: Obj = {group, mesh, edges, key, role: p.role};
    this.applyRole(o, p.role);
    if (!GENERATED.has(p.shape.type)) this.queueEdges(o, g, p);
    return o;
  }

  // ---------- feature edges, between frames ----------
  private edgeQueue = new Map<Obj, {g: THREE.BufferGeometry; key: string; angle: number}>();
  private edgeTimer = 0;
  private queueEdges(o: Obj, g: THREE.BufferGeometry, p: Part) {
    const angle = p.shape.type === 'mesh' ? 40 : 30;
    const key = o.key + '@' + angle;
    const have = takeEdges(key);
    if (have) { o.edges.geometry = have; o.edgeKey = key; this.edgeQueue.delete(o); return; }
    this.edgeQueue.set(o, {g, key, angle});
    if (!this.edgeTimer) this.edgeTimer = window.setTimeout(this.pumpEdges, 0);
  }
  private pumpEdges = () => {
    this.edgeTimer = 0;
    const t0 = performance.now();
    for (const [o, job] of this.edgeQueue) {
      this.edgeQueue.delete(o);
      if (this.disposed) return;
      let g = takeEdges(job.key);
      if (!g) { g = edgesOf(job.g, job.angle); edgeCache.set(job.key, {g, users: 1}); }
      o.edges.geometry = g;
      o.edgeKey = job.key;
      this.dirty = true;
      if (performance.now() - t0 > 8) break;
    }
    if (this.edgeQueue.size && !this.disposed) this.edgeTimer = window.setTimeout(this.pumpEdges, 0);
  };

  private applyRole(o: Obj, role: Role) {
    o.role = role;
    const m = o.mesh.material;
    const body = role === 'body';
    m.transparent = body;
    m.opacity = body ? this.bodyOpacity : 1;
    m.depthWrite = !body;
    // With a section cut, components show their inside faces so the cut reads as solid.
    m.side = body || this.sectionState ? THREE.DoubleSide : THREE.FrontSide;
    m.needsUpdate = true;
    o.mesh.renderOrder = body ? 10 : 0;
    o.edges.renderOrder = body ? 11 : 0;
  }

  /** Selection and hover tint; `warned` parts are amber and `failed` parts red (fit status). */
  setHighlight(selected: string[], hovered: string | null, warned: Set<string> = this.warned, failed: Set<string> = this.failed) {
    this.selected = new Set(selected);
    this.hoveredId = hovered;
    this.warned = warned;
    this.failed = failed;
    this.refreshHighlight();
  }

  private refreshHighlight() {
    const op = this.bodyOpacity;
    for (const [id, o] of this.objs) {
      const sel = this.selected.has(id);
      const hov = this.hoveredId === id && !sel;
      const fail = this.failed.has(id);
      const warn = fail || this.warned.has(id);
      const status = fail ? FAIL : WARN;
      const base = EDGE[o.role];
      o.mesh.material.emissive.copy(sel || hov || !warn ? ACCENT : status);
      o.mesh.material.emissiveIntensity = sel ? 0.22 : hov ? 0.1 : warn ? 0.28 : 0;
      if (o.role === 'body') o.mesh.material.opacity = sel ? Math.min(1, op + 0.1) : hov ? Math.min(1, op + 0.04) : op;
      o.edges.material.color.set(sel ? ACCENT : warn ? status : base.color);
      o.edges.material.opacity = sel || warn ? 1 : hov ? Math.min(1, base.opacity + 0.3) : base.opacity;
    }
    this.dirty = true;
  }

  // ---------- keep-outs and inner walls ----------
  private syncDecor(o: Obj, d: Decor | undefined) {
    const k = d?.keepout;
    if (o.keep && (!k || o.keep.key !== k.key)) {
      o.group.remove(o.keep.group);
      o.keep.mesh.geometry.dispose();
      o.keep.mesh.material.dispose();
      o.keep.edges.geometry.dispose();
      o.keep.edges.material.dispose();
      o.keep = undefined;
    }
    if (k && !o.keep) {
      const g = k.geometry();
      const mesh = new THREE.Mesh(g, hatch(new THREE.MeshBasicMaterial({
        color: '#7c3aed', transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide, clippingPlanes: this.clip
      })));
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(g, 30), new THREE.LineDashedMaterial({
        color: '#7c3aed', dashSize: 3, gapSize: 2, transparent: true, opacity: 0.9, clippingPlanes: this.clip
      }));
      edges.computeLineDistances();
      const group = new THREE.Group();
      group.add(mesh, edges);
      group.position.set(...k.offset);
      mesh.renderOrder = 5;
      group.userData.keepout = true;
      o.group.add(group);
      o.keep = {key: k.key, group, mesh, edges};
    }
    if (o.keep && k) {
      const c = k.state === 'fail' ? '#dc2626' : '#7c3aed';
      o.keep.mesh.material.color.set(c);
      o.keep.edges.material.color.set(c);
    }
    const inn = d?.inner;
    if (o.inner && (!inn || o.inner.key !== inn.key)) {
      o.group.remove(o.inner.mesh);
      o.inner.mesh.geometry.dispose();
      o.inner.mesh.material.dispose();
      o.inner = undefined;
    }
    if (inn && !o.inner) {
      const mesh = new THREE.Mesh(inn.geometry(), new THREE.MeshStandardMaterial({
        color: o.mesh.material.color, roughness: 0.7, transparent: true, opacity: 0.22, depthWrite: false,
        side: THREE.BackSide, clippingPlanes: this.clip
      }));
      mesh.renderOrder = 9;
      o.group.add(mesh);
      o.inner = {key: inn.key, mesh};
    }
    if (o.inner) o.inner.mesh.material.color.copy(o.mesh.material.color).multiplyScalar(0.8);
  }

  /** Display transparency of bodies, 0 (invisible) to 1 (opaque). */
  setBodyOpacity(v: number) {
    this.bodyOpacity = Math.min(1, Math.max(0.02, v));
    for (const o of this.objs.values()) if (o.role === 'body') this.applyRole(o, 'body');
    this.refreshHighlight();
  }

  /** Cut the view with a plane (keeping the side behind its normal, or in front when flipped), or stop cutting. */
  setSection(s: Section | null) {
    const was = !!this.sectionState;
    this.sectionState = s;
    this.renderer.localClippingEnabled = !!s;
    this.clip.length = 0;
    if (s) {
      this.clip.push(clipPlane(s));
      this.sectionOrigin.set(...s.origin);
      this.sectionQ.copy(sectionQuat(s.rotation));
    }
    if (was !== !!s) for (const o of this.objs.values()) this.applyRole(o, o.role);
    this.sectionFrame.visible = !!s;
    if (s) this.buildSectionFrame(s);
    this.syncCaps();
    this.dirty = true;
  }

  /** The section as shown now. */
  get section(): Section | null { return this.sectionState; }

  /** Dashed outline of the plane where it crosses the parts' bounds. */
  private buildSectionFrame(s: Section) {
    const b = this.bounds() ?? new THREE.Box3(new THREE.Vector3(-50, -50, 0), new THREE.Vector3(50, 50, 50));
    b.expandByScalar(8);
    const {u, v, n} = sectionBasis(s.rotation);
    const c = b.getCenter(new THREE.Vector3());
    c.addScaledVector(n, s.offset - n.dot(c));
    const h = b.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    const span = (a: THREE.Vector3) => Math.abs(a.x) * h.x + Math.abs(a.y) * h.y + Math.abs(a.z) * h.z;
    const hu = span(u), hv = span(v);
    const corner = (i: number, j: number) => c.clone().addScaledVector(u, i ? hu : -hu).addScaledVector(v, j ? hv : -hv);
    const pts = [corner(0, 0), corner(1, 0), corner(1, 0), corner(1, 1), corner(1, 1), corner(0, 1), corner(0, 1), corner(0, 0)];
    this.sectionFrame.geometry.dispose();
    this.sectionFrame.geometry = new THREE.BufferGeometry().setFromPoints(pts);
    this.sectionFrame.computeLineDistances();
  }

  /** Hatched cut faces on the section plane (on by default). */
  setSectionHatch(on: boolean) {
    if (on === this.hatchOn) return;
    this.hatchOn = on;
    this.syncCaps();
    this.dirty = true;
  }

  /** Which parts the plane cuts, the pattern each got (an index into HATCH_STYLES) and the neighbouring pairs. */
  sectionInfo() {
    return {...this.capState, hatch: this.hatchOn && !!this.sectionState};
  }

  private dropCap(o: Obj) {
    if (!o.cap) return;
    this.capGroup.remove(o.cap.face);
    o.cap.face.material.dispose();
    for (const m of o.cap.stencil) m.parent?.remove(m);
    o.cap = undefined;
  }

  /**
   * Give every visible part the plane cuts its cut face, and the others none. Parts that touch or
   * nearly touch get different patterns; each keeps its own colour (lines darker, the ground lighter).
   * Bodies get a faint, wide hatch behind the parts' faces, so the space around them reads as the body.
   */
  private syncCaps() {
    const s = this.sectionState;
    const plane = s && this.hatchOn ? this.clip[0] : null;
    const comps: [string, Obj, THREE.Box3][] = [], bodies: [string, Obj, THREE.Box3][] = [];
    if (plane) {
      this.content.updateMatrixWorld(true);
      for (const [id, o] of this.objs) {
        if (!o.group.visible) continue;
        const b = this.meshBox(o.mesh);
        if (b.isEmpty() || !plane.intersectsBox(b)) continue;
        (o.role === 'body' ? bodies : comps).push([id, o, b]);
      }
    }
    const keep = new Set([...comps, ...bodies].map(c => c[0]));
    for (const [id, o] of this.objs) if (!keep.has(id)) this.dropCap(o);
    if (!plane || !s) {
      this.capState = {cut: [], style: {}, pairs: [], spacing: 1};
      return;
    }
    const all = this.bounds();
    const diag = all ? all.getSize(new THREE.Vector3()).length() : 100;
    const spacing = baseSpacing(diag);
    const cuts: CutBox[] = comps.map(([id, , b]) => ({id, min: b.min.toArray() as Vec3, max: b.max.toArray() as Vec3}));
    // Touching or within 2 % of the model's size; and each part's two nearest within 15 %.
    const {style, pairs} = assignHatch(cuts, Math.max(1, diag * 0.02), diag * 0.15, 2);
    // One big face per part on the plane, centred where the plane crosses the bounds.
    const {u, v, n} = sectionBasis(s.rotation);
    const center = all ? all.getCenter(new THREE.Vector3()) : new THREE.Vector3(...s.origin);
    center.addScaledVector(n, s.offset - n.dot(center));
    const size = diag * 2 + 100;
    const anchor = n.clone().multiplyScalar(s.offset); // the hatch stays put as the plane moves along its normal
    const place = (o: Obj, k: number, body: boolean) => {
      if (!o.cap) {
        const face = new THREE.Mesh(this.capGeom, hatchMaterial(body));
        face.frustumCulled = false;
        face.userData.capOf = o.group.userData.id;
        this.capGroup.add(face);
        o.cap = {face, stencil: []};
      }
      const c = o.cap;
      // Stencil passes: the part's mesh, and a hollow body's inner wall.
      const geoms = [o.mesh.geometry, ...(o.inner ? [o.inner.mesh.geometry] : [])];
      while (c.stencil.length > geoms.length) c.stencil.pop()!.removeFromParent();
      geoms.forEach((g, i) => {
        let m = c.stencil[i];
        if (!m) { m = new THREE.Mesh(g, body ? this.stencilBody : this.stencilOpaque); m.userData.stencil = true; o.group.add(m); c.stencil.push(m); }
        m.geometry = g;
        m.renderOrder = body ? 8 + 0.01 * (2 * k) : 1 + 2 * k;
      });
      c.face.renderOrder = body ? 8 + 0.01 * (2 * k + 1) : 2 + 2 * k;
      c.face.position.copy(center);
      c.face.quaternion.copy(sectionQuat(s.rotation));
      c.face.scale.set(size, size, 1);
      const un = c.face.material.uniforms;
      un.uOrigin.value.copy(anchor);
      un.uU.value.copy(u);
      un.uV.value.copy(v);
      const col = o.mesh.material.color;
      if (body) {
        un.uAngle.value = 60;
        un.uSpacing.value = spacing * 2.4;
        un.uCross.value = 0;
        un.uLine.value.copy(col).multiplyScalar(this.dark ? 1.1 : 0.75);
        un.uFill.value.copy(col);
        un.uLineAlpha.value = 0.5;
        un.uFillAlpha.value = 0.1;
      } else {
        const st = HATCH_STYLES[style.get(o.group.userData.id) ?? 0];
        un.uAngle.value = st.angle;
        un.uSpacing.value = spacing * st.spacing;
        un.uCross.value = st.cross ? 1 : 0;
        un.uLine.value.copy(col).multiplyScalar(this.dark ? 0.35 : 0.42);
        un.uFill.value.copy(col).lerp(WHITE, this.dark ? 0.35 : 0.6);
        un.uLineAlpha.value = 1;
        un.uFillAlpha.value = 1;
      }
    };
    comps.forEach(([, o], k) => place(o, k, false));
    bodies.forEach(([, o], k) => place(o, k, true));
    this.capState = {cut: comps.map(c => c[0]), style: Object.fromEntries(style), pairs, spacing};
  }

  /** Dashed outlines (world boxes) of parts about to be deleted, and of the body as it is now. */
  private ghosts = new THREE.Group();
  setGhosts(boxes: {min: Vec3; max: Vec3; kind: 'gone' | 'was'}[]) {
    if (!this.ghosts.parent) this.scene.add(this.ghosts);
    for (const c of [...this.ghosts.children]) { this.ghosts.remove(c); (c as THREE.LineSegments).geometry.dispose(); }
    for (const b of boxes) {
      const min = new THREE.Vector3(...b.min), max = new THREE.Vector3(...b.max);
      const s = max.clone().sub(min), c = min.clone().add(max).multiplyScalar(0.5);
      const box = new THREE.BoxGeometry(Math.max(s.x, 1e-3), Math.max(s.y, 1e-3), Math.max(s.z, 1e-3)).translate(c.x, c.y, c.z);
      const color = b.kind === 'gone' ? '#dc2626' : GHOST;
      const line = new THREE.LineSegments(new THREE.EdgesGeometry(box), sharedMat('del:' + color, () => new THREE.LineDashedMaterial({
        color, transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, dashSize: 4, gapSize: 3
      })));
      box.dispose();
      line.computeLineDistances();
      line.renderOrder = 10;
      this.ghosts.add(line);
    }
    this.dirty = true;
  }

  /** How many delete outlines are showing (for tests). */
  ghostCount() { return this.ghosts.children.length; }

  /** A line between two closest points (an issue), drawn over everything; null hides it. */
  setLeader(a: Vec3 | null, b?: Vec3, color = '#dc2626') {
    for (const c of [...this.leader.children]) {
      this.leader.remove(c);
      const m = c as THREE.Mesh;
      if (m.geometry !== DOT_GEO) m.geometry?.dispose();
      disposeMat(m.material as THREE.Material);
    }
    this.leaderPts = null;
    if (a && b) {
      const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
      this.leaderPts = [A, B];
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([A, B]), sharedMat('leader:' + color, () => new THREE.LineBasicMaterial({color, depthTest: false, transparent: true})));
      this.leader.add(line);
      for (const p of [A, B]) {
        const dot = new THREE.Mesh(DOT_GEO, guideMat(color));
        dot.position.copy(p);
        dot.userData.dot = true;
        this.leader.add(dot);
      }
    }
    this.dirty = true;
  }

  /** Screen point halfway along the leader line, for its label. */
  leaderAnchor(): {x: number; y: number} | null {
    if (!this.leaderPts) return null;
    return this.screenOf(this.leaderPts[0].clone().add(this.leaderPts[1]).multiplyScalar(0.5));
  }

  setTheme(dark: boolean) {
    EDGE = dark ? EDGE_DARK : EDGE_LIGHT;
    this.dark = dark;
    if (this.sectionState) this.syncCaps();
    this.buildGrid(this.gridExtent || 300, dark);
    this.refreshHighlight();
  }

  /** Ids of visible parts inside a screen rectangle (client px). Window (drawn left to right): wholly inside; crossing: touching. Bodies only count wholly inside. */
  idsInRect(x0: number, y0: number, x1: number, y1: number, crossing: boolean): string[] {
    const [l, r, t, b] = [Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1)];
    const out: string[] = [];
    for (const [id, o] of this.objs) {
      if (!o.group.visible) continue;
      const bb = this.meshBox(o.mesh);
      if (bb.isEmpty()) continue;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, ok = true;
      for (const x of [bb.min.x, bb.max.x]) for (const y of [bb.min.y, bb.max.y]) for (const z of [bb.min.z, bb.max.z]) {
        const s = this.screenOf(new THREE.Vector3(x, y, z));
        if (!s) { ok = false; continue; }
        minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x); minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y);
      }
      if (!ok) continue;
      const inside = minX >= l && maxX <= r && minY >= t && maxY <= b;
      const touch = maxX >= l && minX <= r && maxY >= t && minY <= b;
      if (inside || (crossing && touch && o.role !== 'body')) out.push(id);
    }
    return out;
  }

  /** PNG of the current view (transparent background replaced by `bg`). */
  snapshot(bg = '#ffffff'): string {
    this.renderer.render(this.scene, this.camera);
    const src = this.renderer.domElement;
    const c = document.createElement('canvas');
    c.width = src.width;
    c.height = src.height;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(src, 0, 0);
    this.dirty = true;
    return c.toDataURL('image/png');
  }

  /**
   * The view as it is now (same camera, projection and section), drawn at `scale` pixels per screen
   * pixel (at most 4096 px on the long side). Clean by default: no selection, hover or issue colours,
   * no move handle and no section frame. `bg` null keeps the background transparent.
   */
  capture(o: CaptureOptions = {}): HTMLCanvasElement {
    const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight);
    const k = Math.max(0.25, Math.min(o.scale ?? 2, 4096 / Math.max(w, h)));
    const pr = this.renderer.getPixelRatio();
    const keep = {sel: this.selected, hov: this.hoveredId, warn: this.warned, fail: this.failed, grid: this.gridGroup.visible, frame: this.sectionFrame.visible};
    if (o.clean !== false) {
      this.selected = new Set();
      this.hoveredId = null;
      this.warned = new Set();
      this.failed = new Set();
      this.refreshHighlight();
      this.sectionFrame.visible = false;
    }
    this.gridGroup.visible = o.grid ?? true;
    this.renderer.setPixelRatio(k);
    this.renderer.render(this.scene, this.camera);
    const src = this.renderer.domElement;
    const c = document.createElement('canvas');
    c.width = src.width;
    c.height = src.height;
    const ctx = c.getContext('2d')!;
    if (o.bg) { ctx.fillStyle = o.bg; ctx.fillRect(0, 0, c.width, c.height); }
    ctx.drawImage(src, 0, 0);
    this.selected = keep.sel;
    this.hoveredId = keep.hov;
    this.warned = keep.warn;
    this.failed = keep.fail;
    this.gridGroup.visible = keep.grid;
    this.sectionFrame.visible = keep.frame;
    this.refreshHighlight();
    this.renderer.setPixelRatio(pr);
    this.renderer.render(this.scene, this.camera);
    this.dirty = true;
    return c;
  }

  /** The named view the camera looks from now, or null after orbiting freely. */
  viewName(): ViewName | null {
    const d = this.dirNow();
    for (const [name, v] of Object.entries(VIEWS) as [ViewName, THREE.Vector3][]) if (d.distanceTo(v) < 2e-3) return name;
    return null;
  }

  /** Screen direction (x right, y down) and depth (towards the viewer) of the world X, Y and Z axes. */
  axesOnScreen(): {x: number; y: number; z: number}[] {
    this.camera.updateMatrixWorld();
    const inv = new THREE.Matrix4().extractRotation(this.camera.matrixWorldInverse);
    return [v3(1, 0, 0), v3(0, 1, 0), v3(0, 0, 1)].map(a => {
      const s = a.clone().applyMatrix4(inv);
      return {x: s.x, y: -s.y, z: s.z};
    });
  }

  /** Feature edges still being worked out between frames (a capture would miss them). */
  get edgesPending() { return this.edgeQueue.size > 0; }

  /** Work out the edges still queued, now. */
  flushEdges() {
    for (const [o, job] of this.edgeQueue) {
      let g = takeEdges(job.key);
      if (!g) { g = edgesOf(job.g, job.angle); edgeCache.set(job.key, {g, users: 1}); }
      o.edges.geometry = g;
      o.edgeKey = job.key;
    }
    this.edgeQueue.clear();
    this.dirty = true;
  }

  /** Size of the view on screen, CSS px. */
  cssSize() { return {w: this.host.clientWidth, h: this.host.clientHeight}; }

  /** Read the host's size again (after changing it by hand, before the resize observer runs). */
  refreshSize() { this.resize(); }

  // ---------- gizmo ----------
  /** Show the move/rotate handle on a part, or hide it. */
  setGizmoTarget(id: string | null, pivot?: Vec3) {
    if (this.drag && id !== this.drag.id) this.cancelDrag();
    this.gizmoId = id;
    if (id === GROUP_ID && pivot) {
      if (!this.groupPivot) this.groupPivot = new THREE.Vector3();
      this.groupPivot.set(...pivot);
    } else if (id !== GROUP_ID) {
      this.groupPivot = null;
    }
    this.dirty = true;
  }

  /** Where the handle sits: the target part's centre, or the group pivot (following a live move). */
  private gizmoAnchor(): THREE.Vector3 | null {
    if (this.gizmoId === SECTION_ID) {
      if (!this.sectionState) return null;
      const d = this.drag;
      return d && d.result ? new THREE.Vector3(...d.result.pos) : this.sectionOrigin;
    }
    if (this.gizmoId === GROUP_ID) {
      if (!this.groupPivot) return null;
      const d = this.drag;
      return d && d.result ? new THREE.Vector3(...d.result.pos) : this.groupPivot;
    }
    const o = this.gizmoId ? this.objs.get(this.gizmoId) : null;
    return o && o.group.visible ? o.group.position : null;
  }

  get dragging() { return !!this.drag; }

  cancelDrag() {
    if (!this.drag) return;
    this.drag = null;
    this.gizmo.setActive(null);
    this.controls.enabled = true;
    this.onDragCancel();
    this.dirty = true;
  }

  /** Screen position (client px) of a world point, or null when behind the camera. */
  screenOf(p: THREE.Vector3 | Vec3): {x: number; y: number} | null {
    const v = Array.isArray(p) ? new THREE.Vector3(...p) : p.clone();
    v.project(this.camera);
    if (v.z > 1) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    return {x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height};
  }

  /** Where the gizmo is and how big it is on screen (for overlays and tests). */
  gizmoInfo(): {id: string; center: {x: number; y: number}; ringPx: number} | null {
    if (!this.gizmo.visible || !this.gizmoId) return null;
    const center = this.screenOf(this.gizmo.root.position);
    return center ? {id: this.gizmoId, center, ringPx: RING_RADIUS * UNIT_PX} : null;
  }

  /** A grabbable screen point on a handle (used by tests and the help overlay). */
  handlePoint(h: Handle): {x: number; y: number} | null {
    if (!this.gizmo.visible) return null;
    const c = this.gizmo.root.position;
    const u = this.gizmo.unit;
    const q = this.gizmo.root.quaternion;
    const ax = (a: string) => AXIS_VEC[a].clone().applyQuaternion(q);
    const p = c.clone();
    if (h === 'tx' || h === 'ty' || h === 'tz') p.addScaledVector(ax(h[1]), 0.7 * u);
    else if (h in PLANE_NORMAL) {
      const [a, b] = h.slice(1).split('');
      p.addScaledVector(ax(a), 0.42 * u).addScaledVector(ax(b), 0.42 * u);
    } else if (h.startsWith('r')) {
      // The point on the ring nearest the camera.
      const axis = ax(h[1]);
      const toCam = this.camera.position.clone().sub(c);
      toCam.addScaledVector(axis, -toCam.dot(axis));
      if (toCam.lengthSq() < 1e-9) toCam.copy(h === 'rx' ? ax('y') : ax('x'));
      p.addScaledVector(toCam.normalize(), RING_RADIUS * u);
    }
    return this.screenOf(p);
  }

  private rayAt(clientX: number, clientY: number): THREE.Raycaster {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), this.camera);
    return this.ray;
  }

  private startDrag(e: PointerEvent, handle: Handle, point: THREE.Vector3): boolean {
    const grouped = this.gizmoId === GROUP_ID && !!this.groupPivot;
    const onSection = this.gizmoId === SECTION_ID && !!this.sectionState;
    const o = onSection ? {group: {position: this.sectionOrigin, quaternion: this.sectionQ}}
      : grouped ? {group: {position: this.groupPivot!, quaternion: new THREE.Quaternion()}} : this.gizmoId ? this.objs.get(this.gizmoId) : null;
    if (!o) return false;
    // The section's handle works in the plane's own frame: blue moves it along its normal.
    const frame = onSection ? this.sectionQ.clone() : null;
    const ax = (a: string) => frame ? AXIS_VEC[a].clone().applyQuaternion(frame) : AXIS_VEC[a].clone();
    const c0 = o.group.position.clone();
    const ray = this.rayAt(e.clientX, e.clientY).ray;
    const rotating = handle.startsWith('r');
    const kind: DragKind = {
      kind: rotating ? 'rotate' : 'move', handle,
      start: c0.toArray().map(r2) as Vec3, startRot: eulerDeg(o.group.quaternion),
      axes: rotating ? [] : handle === 'free' ? [0, 1, 2] : handle in PLANE_NORMAL
        ? handle.slice(1).split('').map(a => 'xyz'.indexOf(a)) : ['xyz'.indexOf(handle[1])],
      axis: rotating ? 'xyz'.indexOf(handle[1]) : -1,
      ref: null
    };
    const d: DragState = {
      id: this.gizmoId!, kind, handle, c0, q0: o.group.quaternion.clone(), axis: new THREE.Vector3(), t0: 0,
      plane: new THREE.Plane(), p0: new THREE.Vector3(), rotMode: 'plane', v0: new THREE.Vector3(), lastRaw: 0, angle: 0,
      tangentPx: new THREE.Vector2(), start: new THREE.Vector2(e.clientX, e.clientY), result: null, frame
    };
    if (handle === 'tx' || handle === 'ty' || handle === 'tz') {
      d.axis.copy(ax(handle[1]));
      const t = closestOnAxis(c0, d.axis, ray);
      if (t === null) return false;
      d.t0 = t;
    } else if (handle in PLANE_NORMAL || handle === 'free') {
      const n = handle === 'free' ? this.dirNow() : PLANE_NORMAL[handle].clone().applyQuaternion(frame ?? new THREE.Quaternion());
      d.plane.setFromNormalAndCoplanarPoint(n, c0);
      if (!ray.intersectPlane(d.plane, d.p0)) return false;
    } else {
      d.axis.copy(ax(handle[1]));
      const view = this.camera === this.ortho ? this.dirNow() : this.camera.position.clone().sub(c0).normalize();
      d.plane.setFromNormalAndCoplanarPoint(d.axis, c0);
      const hit = new THREE.Vector3();
      if (Math.abs(d.axis.dot(view)) > 0.22 && ray.intersectPlane(d.plane, hit)) {
        d.rotMode = 'plane';
        d.v0.copy(hit).sub(c0);
      } else {
        // Ring seen nearly edge-on: rotate by dragging along the ring's on-screen tangent.
        d.rotMode = 'tangent';
        const radial = point.clone().sub(c0);
        const tangent = d.axis.clone().cross(radial).normalize();
        const s0 = this.screenOf(point);
        const s1 = this.screenOf(point.clone().addScaledVector(tangent, this.gizmo.unit * 0.5));
        if (!s0 || !s1) return false;
        d.tangentPx.set(s1.x - s0.x, s1.y - s0.y).normalize();
      }
      // Where the angle is measured from: the grab point, flattened into the ring plane.
      const ref = d.rotMode === 'plane' ? d.v0.clone() : point.clone().sub(c0);
      ref.addScaledVector(d.axis, -ref.dot(d.axis));
      if (ref.lengthSq() < 1e-12) ref.copy(handle === 'rx' ? ax('y') : ax('x'));
      kind.ref = ref.normalize().toArray() as Vec3;
    }
    this.drag = d;
    this.gizmo.setActive(handle);
    this.controls.enabled = false;
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.dirty = true;
    return true;
  }

  private moveDrag(e: PointerEvent) {
    const d = this.drag!;
    const ray = this.rayAt(e.clientX, e.clientY).ray;
    const noSnap = e.ctrlKey || e.metaKey;
    let pos = d.c0.clone();
    let rot = d.kind.startRot;
    let info: DragInfo;
    if (d.handle.startsWith('r')) {
      let angle: number;
      if (d.rotMode === 'plane') {
        const hit = new THREE.Vector3();
        if (!ray.intersectPlane(d.plane, hit)) return;
        const v = hit.sub(d.c0);
        const raw = Math.atan2(d.axis.dot(d.v0.clone().cross(v)), d.v0.dot(v));
        let step = raw - d.lastRaw;
        if (step > Math.PI) step -= 2 * Math.PI;
        if (step < -Math.PI) step += 2 * Math.PI;
        d.angle += step;
        d.lastRaw = raw;
        angle = d.angle;
      } else {
        const moved = new THREE.Vector2(e.clientX - d.start.x, e.clientY - d.start.y).dot(d.tangentPx);
        angle = moved / (RING_RADIUS * UNIT_PX);
      }
      const snap = noSnap || !this.snapRotate ? 0 : THREE.MathUtils.degToRad(this.snapRotate);
      if (snap) angle = Math.round(angle / snap) * snap;
      rot = eulerDeg(new THREE.Quaternion().setFromAxisAngle(d.axis, angle).multiply(d.q0));
      info = {...d.kind, dir: null, noPush: e.altKey, delta: r2(THREE.MathUtils.radToDeg(angle))};
    } else {
      const affected = d.kind.axes;
      if (d.handle === 'tx' || d.handle === 'ty' || d.handle === 'tz') {
        const t = closestOnAxis(d.c0, d.axis, ray);
        if (t === null) return;
        pos.addScaledVector(d.axis, t - d.t0);
      } else {
        const hit = new THREE.Vector3();
        if (!ray.intersectPlane(d.plane, hit)) return;
        pos.add(hit.sub(d.p0));
      }
      if (d.frame) {
        // In the plane's frame: only the handle's own axes, in snap steps (along the normal, to
        // whole steps of the plane's distance from the origin, so offsets read 12, 13, 14…).
        const inv = d.frame.clone().invert();
        const local = pos.clone().sub(d.c0).applyQuaternion(inv);
        const n0 = new THREE.Vector3(0, 0, 1).applyQuaternion(d.frame).dot(d.c0);
        const l = local.toArray() as Vec3;
        const step = noSnap ? 0 : this.snapMove;
        for (let i = 0; i < 3; i++) {
          if (!affected.includes(i)) { l[i] = 0; continue; }
          if (!step) continue;
          l[i] = i === 2 ? Math.round((n0 + l[i]) / step) * step - n0 : Math.round(l[i] / step) * step;
        }
        const delta = l.map(r2) as Vec3;
        pos = d.c0.clone().add(new THREE.Vector3(...l).applyQuaternion(d.frame));
        info = {...d.kind, dir: Math.hypot(...delta) > 1e-6 ? delta : null, noPush: true, delta};
      } else {
        const p = pos.toArray() as Vec3;
        const c = d.c0.toArray() as Vec3;
        for (let i = 0; i < 3; i++) {
          if (!affected.includes(i)) { p[i] = c[i]; continue; }
          p[i] = noSnap || !this.snapMove ? r2(p[i]) : r2(Math.round(p[i] / this.snapMove) * this.snapMove);
        }
        pos = new THREE.Vector3(...p);
        const delta = p.map((v, i) => r2(v - c[i])) as Vec3;
        info = {...d.kind, dir: Math.hypot(...delta) > 1e-6 ? delta : null, noPush: e.altKey, delta};
      }
    }
    // (The section keeps finer positions: a tilted plane's offset comes from all three.)
    d.result = {pos: pos.toArray().map(d.frame ? r4 : r2) as Vec3, rot, info};
    this.onDragPreview(d.id, d.result.pos, d.result.rot, info);
  }

  private endDrag() {
    const d = this.drag!;
    this.drag = null;
    this.gizmo.setActive(null);
    this.controls.enabled = true;
    // A click on a handle without moving still reports a (zero) result, so a value can be typed in.
    const r = d.result ?? {pos: d.kind.start, rot: d.kind.startRot, info: {
      ...d.kind, dir: null, noPush: false, delta: d.kind.kind === 'move' ? [0, 0, 0] as Vec3 : 0
    }};
    this.onDragEnd(d.id, r.pos, r.rot, r.info);
    this.dirty = true;
  }

  // ---------- dimension guide ----------
  /** Show legs (move) or an angle sector (rotate) from the start pose, or hide the guide. */
  setGuide(g: Guide | null) {
    const key = g ? JSON.stringify(g) : '';
    if (key === this.guideKey) return;
    this.guideKey = key;
    this.clearGuide();
    this.guide = g;
    if (g) this.buildGuide(g);
    this.dirty = true;
  }

  /** Screen points (client px) where the guide's value labels belong, keyed x/y/z (move) or r (rotate). */
  guideAnchors(): Anchor[] { return this.anchors; }

  /** Ask for a frame (overlays that were just created need positioning). */
  requestRender() { this.dirty = true; }

  private clearGuide() {
    for (const c of [...this.guideGroup.children]) {
      this.guideGroup.remove(c);
      c.traverse(o => {
        const m = o as THREE.Mesh;
        if (m.geometry && m.geometry !== LEG_GEO && m.geometry !== DOT_GEO) m.geometry.dispose();
        disposeMat(m.material as THREE.Material | undefined);
      });
    }
    this.guideLegs = [];
    this.guideDots = [];
    this.guideGhost = null;
    this.guideArc = null;
    this.anchors = [];
  }

  private addDot(p: THREE.Vector3, color: string) {
    const dot = new THREE.Mesh(DOT_GEO, guideMat(color));
    dot.position.copy(p);
    this.guideGroup.add(dot);
    this.guideDots.push(dot);
  }

  private buildGuide(g: Guide) {
    const start = new THREE.Vector3(...g.start);
    const o = this.objs.get(g.id);
    if (o) {
      // Dashed outline of the part where it started.
      o.mesh.geometry.computeBoundingBox();
      const bb = o.mesh.geometry.boundingBox!;
      const s = bb.getSize(new THREE.Vector3());
      const c = bb.getCenter(new THREE.Vector3());
      const box = new THREE.BoxGeometry(s.x, s.y, s.z).translate(c.x, c.y, c.z);
      const ghost = new THREE.LineSegments(new THREE.EdgesGeometry(box), sharedMat('ghost', () => new THREE.LineDashedMaterial({
        color: GHOST, transparent: true, opacity: 0.85, depthTest: false, depthWrite: false, dashSize: 4, gapSize: 3
      })));
      box.dispose();
      ghost.computeLineDistances();
      ghost.matrixAutoUpdate = false;
      ghost.matrix.compose(start, quatOf(g.startRot), new THREE.Vector3(1, 1, 1));
      this.guideGroup.add(ghost);
      this.guideGhost = ghost;
    }
    if (g.kind === 'move') {
      // One leg per axis, end to end: start → +ΔX → +ΔY → +ΔZ (the last leg ends at the part centre).
      const p = start.clone();
      this.addDot(p, GHOST);
      for (const i of g.axes) {
        const len = g.delta[i];
        const color = AXIS_COLORS[XYZ[i]];
        const leg = new THREE.Mesh(LEG_GEO, guideMat(color));
        leg.position.copy(p);
        leg.quaternion.setFromUnitVectors(Y_UP, AXIS_VEC[XYZ[i]].clone().multiplyScalar(len < 0 ? -1 : 1));
        this.guideGroup.add(leg);
        this.guideLegs.push({mesh: leg, from: p.clone(), axis: i, len});
        p.addScaledVector(AXIS_VEC[XYZ[i]], len);
        if (Math.abs(len) > 1e-6) this.addDot(p, color);
      }
      return;
    }
    // Rotation: a sector in the ring plane from the grab direction through the angle.
    const axis = AXIS_VEC[XYZ[g.axis]];
    const ref = new THREE.Vector3(...g.ref).normalize();
    const side = axis.clone().cross(ref);
    const arc = new THREE.Group();
    const inner = new THREE.Group();
    inner.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(ref, side, axis));
    arc.add(inner);
    const color = AXIS_COLORS[XYZ[g.axis]];
    const a = THREE.MathUtils.degToRad(g.angle);
    const R = RING_RADIUS * 0.94;
    if (Math.abs(a) > 1e-4) {
      inner.add(new THREE.Mesh(new THREE.CircleGeometry(R, 72, Math.min(0, a), Math.abs(a)), guideMat(color, 0.2)));
    }
    const spoke = (angle: number, colour: string, opacity: number) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, R, 8).rotateZ(-Math.PI / 2).translate(R / 2, 0, 0).rotateZ(angle), guideMat(colour, opacity));
      inner.add(m);
    };
    spoke(0, GHOST, 0.9);
    spoke(a, color, 1);
    this.guideGroup.add(arc);
    this.guideArc = arc;
  }

  /** Per frame: keep guide lines a constant thickness on screen and work out where the labels go. */
  private updateGuide() {
    const g = this.guide;
    const on = !!g && this.gizmo.visible && this.gizmoId === g.id;
    this.guideGroup.visible = on;
    this.anchors = [];
    if (!on || !g) return;
    const unit = this.gizmo.unit;
    const px = unit / UNIT_PX; // world size of one screen pixel near the part
    for (const l of this.guideLegs) {
      const L = Math.abs(l.len);
      l.mesh.visible = L > 1e-6;
      l.mesh.scale.set(1.3 * px, Math.max(L, 1e-6), 1.3 * px);
    }
    for (const d of this.guideDots) d.scale.setScalar(3.2 * px);
    if (this.guideGhost) {
      const m = this.guideGhost.material as THREE.LineDashedMaterial;
      m.dashSize = 6 * px;
      m.gapSize = 4 * px;
    }
    if (this.guideArc) {
      this.guideArc.position.set(...g.start);
      this.guideArc.scale.setScalar(unit);
    }
    const cs = this.screenOf(this.gizmo.root.position);
    const clearPx = RING_RADIUS * UNIT_PX + 26; // keep labels outside the handle's rings
    if (g.kind === 'move') {
      for (const l of this.guideLegs) {
        const e = AXIS_VEC[XYZ[l.axis]];
        const mid = l.from.clone().addScaledVector(e, l.len / 2);
        const s = this.screenOf(mid);
        const s2 = this.screenOf(mid.clone().addScaledVector(e, unit));
        if (!s || !s2) continue;
        let dx = s2.x - s.x, dy = s2.y - s.y;
        const n0 = Math.hypot(dx, dy);
        if (n0 < 1e-6) { dx = 1; dy = 0; } else { dx /= n0; dy /= n0; }
        // Offset across the leg: upward on screen, or to the right when the leg runs up and down.
        let nx = -dy, ny = dx;
        if (Math.abs(dx) < 0.4 ? nx < 0 : ny > 0) { nx = -nx; ny = -ny; }
        let t = 20;
        if (cs) {
          const wx = s.x - cs.x, wy = s.y - cs.y;
          const wn = wx * nx + wy * ny;
          const disc = wn * wn - (wx * wx + wy * wy) + clearPx * clearPx;
          if (disc > 0) t = Math.max(t, -wn + Math.sqrt(disc));
        }
        this.anchors.push({key: XYZ[l.axis], x: s.x + nx * t, y: s.y + ny * t});
      }
    } else if (cs) {
      const axis = AXIS_VEC[XYZ[g.axis]];
      const mid = new THREE.Vector3(...g.ref).applyAxisAngle(axis, THREE.MathUtils.degToRad(g.angle / 2));
      const s = this.screenOf(new THREE.Vector3(...g.start).addScaledVector(mid, RING_RADIUS * unit));
      let dx = s ? s.x - cs.x : 1, dy = s ? s.y - cs.y : -1;
      const n0 = Math.hypot(dx, dy);
      if (n0 < 8) { dx = 0.7; dy = -0.7; } else { dx /= n0; dy /= n0; }
      this.anchors.push({key: 'r', x: cs.x + dx * clearPx, y: cs.y + dy * clearPx});
    }
  }

  // ---------- measurement ----------
  /** Exact world bounds of a mesh (every vertex), worked out again only when it moved or changed. */
  private boxCache = new WeakMap<THREE.Object3D, {geo: string; ver: number; m: string; box: THREE.Box3}>();
  private meshBox(mesh: THREE.Mesh): THREE.Box3 {
    mesh.updateWorldMatrix(true, false);
    const pos = mesh.geometry.getAttribute('position');
    const m = mesh.matrixWorld.elements.join(',');
    const c = this.boxCache.get(mesh);
    const ver = (pos as THREE.BufferAttribute | undefined)?.version ?? -1;
    if (c && c.geo === mesh.geometry.uuid && c.ver === ver && c.m === m) return c.box.clone();
    const box = new THREE.Box3().setFromObject(mesh, true);
    this.boxCache.set(mesh, {geo: mesh.geometry.uuid, ver, m, box: box.clone()});
    return box;
  }

  /** World-aligned bounds of the given ids (default: all visible parts). */
  bounds(ids?: string[]): THREE.Box3 | null {
    const box = new THREE.Box3();
    let any = false;
    const only = ids ? new Set(ids) : null;
    for (const [id, o] of this.objs) {
      if (only ? !only.has(id) : !o.group.visible) continue;
      const b = this.meshBox(o.mesh);
      if (b.isEmpty()) continue; // a generated body still waiting for its surface
      box.union(b);
      any = true;
    }
    return any ? box : null;
  }

  /** World-aligned bounds of every part, visible or not. */
  boxes(): Record<string, {min: [number, number, number]; max: [number, number, number]}> {
    const out: Record<string, {min: [number, number, number]; max: [number, number, number]}> = {};
    for (const [id, o] of this.objs) {
      const b = this.meshBox(o.mesh);
      if (b.isEmpty()) continue;
      out[id] = {min: b.min.toArray() as [number, number, number], max: b.max.toArray() as [number, number, number]};
    }
    return out;
  }

  /** True when every corner of the parts' bounds projects inside the view. */
  isInView(ids: string[]): boolean {
    const b = this.bounds(ids);
    if (!b) return true;
    this.camera.updateMatrixWorld();
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
      const p = new THREE.Vector3(x, y, z).project(this.camera);
      if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1 || p.z > 1) return false;
    }
    return true;
  }

  // ---------- camera ----------
  private dirNow(): THREE.Vector3 {
    return this.camera.position.clone().sub(this.controls.target).normalize();
  }

  private distNow(): number {
    return this.camera.position.distanceTo(this.controls.target);
  }

  animateTo(opts: {dir?: THREE.Vector3; target?: THREE.Vector3; dist?: number; zoom?: number}, ms = 380) {
    let dir = (opts.dir ?? this.dirNow()).clone().normalize();
    if (Math.abs(dir.z) > 0.9999) dir = new THREE.Vector3(0, -1e-4, Math.sign(dir.z)).normalize();
    const zoom = this.camera.zoom;
    this.stopControlsMotion();
    this.anim = {
      t0: performance.now(), ms: Math.max(1, ms),
      fromDir: this.dirNow(), toDir: dir,
      fromTarget: this.controls.target.clone(), toTarget: (opts.target ?? this.controls.target).clone(),
      fromDist: this.distNow(), toDist: opts.dist ?? (this.camera === this.ortho ? ORTHO_DIST : this.distNow()),
      fromZoom: zoom, toZoom: opts.zoom ?? zoom
    };
    if (ms <= 1) this.stepAnim(this.anim.t0 + this.anim.ms);
  }

  /** A camera move (view change, fit, zoom) is still under way. */
  get animating() { return !!this.anim; }

  setView(name: ViewName, ms = 380) {
    this.animateTo({dir: VIEWS[name]}, ms);
  }

  /** Frame a box (default: all visible parts, or a default volume when empty). */
  fit(box?: THREE.Box3 | null, ms = 420) {
    if (this.lockView) return;
    const b = box ?? this.bounds() ?? new THREE.Box3(new THREE.Vector3(-100, -100, 0), new THREE.Vector3(100, 100, 120));
    const sphere = b.getBoundingSphere(new THREE.Sphere());
    const r = Math.max(sphere.radius, 5);
    const half = THREE.MathUtils.degToRad(FOV / 2);
    const fitH = Math.min(1, this.aspect); // shorter side governs
    const dist = r / Math.sin(half) / fitH * 1.06;
    const zoom = (H0 * fitH) / (2.15 * r);
    this.animateTo(this.camera === this.ortho ? {target: sphere.center, dist: ORTHO_DIST, zoom} : {target: sphere.center, dist}, ms);
  }

  setProjection(type: 'perspective' | 'orthographic') {
    const cur = this.camera;
    if ((type === 'orthographic') === (cur === this.ortho)) return;
    this.anim = null;
    this.stopControlsMotion();
    const dir = this.dirNow();
    const target = this.controls.target.clone();
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    if (type === 'orthographic') {
      const visibleH = 2 * this.distNow() * tanHalf;
      this.ortho.zoom = H0 / visibleH;
      this.ortho.position.copy(target).addScaledVector(dir, ORTHO_DIST);
      this.camera = this.ortho;
    } else {
      const visibleH = H0 / this.ortho.zoom;
      this.persp.position.copy(target).addScaledVector(dir, visibleH / 2 / tanHalf);
      this.camera = this.persp;
    }
    this.camera.lookAt(target);
    this.camera.updateProjectionMatrix();
    this.controls.object = this.camera;
    this.controls.update();
    this.dirty = true;
  }

  /** Orbit by angles in degrees around the target (keyboard). */
  orbitBy(dAzimuth: number, dPolar: number) {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const s = new THREE.Spherical();
    // Spherical is Y-up; convert Z-up offset to Y-up, rotate, convert back.
    const yUp = new THREE.Vector3(offset.x, offset.z, -offset.y);
    s.setFromVector3(yUp);
    s.theta += THREE.MathUtils.degToRad(dAzimuth);
    s.phi = THREE.MathUtils.clamp(s.phi + THREE.MathUtils.degToRad(dPolar), 1e-4, Math.PI - 1e-4);
    yUp.setFromSpherical(s);
    this.animateTo({dir: new THREE.Vector3(yUp.x, -yUp.z, yUp.y)}, 160);
  }

  panBy(dxFrac: number, dyFrac: number) {
    const cam = this.camera;
    const h = cam === this.ortho ? H0 / this.ortho.zoom : 2 * this.distNow() * Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    const t = this.controls.target.clone().addScaledVector(right, dxFrac * h).addScaledVector(up, dyFrac * h);
    this.animateTo({target: t}, 160);
  }

  zoomBy(factor: number) {
    if (this.camera === this.ortho) this.animateTo({zoom: this.ortho.zoom * factor}, 160);
    else this.animateTo({dist: this.distNow() / factor}, 160);
  }

  cameraInfo(): CameraInfo {
    return {
      type: this.camera === this.ortho ? 'orthographic' : 'perspective',
      dir: this.dirNow().toArray() as [number, number, number],
      target: this.controls.target.toArray() as [number, number, number],
      distance: this.distNow(),
      zoom: this.camera.zoom
    };
  }

  private stopControlsMotion() {
    const c = this.controls as unknown as {_sphericalDelta?: THREE.Spherical; _panOffset?: THREE.Vector3; _scale?: number};
    c._sphericalDelta?.set(0, 0, 0);
    c._panOffset?.set(0, 0, 0);
    if (c._scale !== undefined) c._scale = 1;
  }

  private stepAnim(now: number) {
    const a = this.anim!;
    const k = ease(Math.min(1, (now - a.t0) / a.ms));
    const q = new THREE.Quaternion().setFromUnitVectors(a.fromDir, a.toDir);
    const dir = a.fromDir.clone().applyQuaternion(new THREE.Quaternion().slerp(q, k)).normalize();
    const target = a.fromTarget.clone().lerp(a.toTarget, k);
    const dist = a.fromDist + (a.toDist - a.fromDist) * k;
    this.controls.target.copy(target);
    this.camera.position.copy(target).addScaledVector(dir, dist);
    if (a.toZoom !== a.fromZoom) {
      this.camera.zoom = a.fromZoom * Math.pow(a.toZoom / a.fromZoom, k);
      this.camera.updateProjectionMatrix();
    }
    this.camera.lookAt(target);
    if (k >= 1) {
      this.anim = null;
      this.controls.update();
    }
    this.dirty = true;
  }

  // ---------- picking ----------
  pick(clientX: number, clientY: number): string | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(ndc, this.camera);
    const meshes = [...this.objs.values()].filter(o => o.group.visible).map(o => o.mesh);
    // With a section on, the half it removes can't be picked (the cut face and what's behind it can).
    const hits = this.ray.intersectObjects(meshes, false).filter(h => !this.sectionState || this.clip.every(p => p.distanceToPoint(h.point) >= -1e-3));
    if (!hits.length) return null;
    const solid = hits.find(h => this.objs.get(h.object.userData.id)?.role !== 'body');
    return (solid ?? hits[0]).object.userData.id ?? null;
  }

  private bindPointer() {
    const el = this.renderer.domElement;
    el.addEventListener('contextmenu', e => e.preventDefault());
    // Capture phase: the gizmo gets first refusal before the orbit controls see the event.
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      const hit = this.gizmo.visible ? this.gizmo.pick(this.rayAt(e.clientX, e.clientY)) : null;
      if (hit && this.startDrag(e, hit.handle, hit.point)) {
        e.stopImmediatePropagation();
        e.preventDefault();
        this.down = null;
        this.onHover(null, 0, 0);
        this.onInteract();
        return;
      }
      if (this.boxMode) {
        // Box select: the drag draws a rectangle instead of orbiting.
        e.stopImmediatePropagation();
        e.preventDefault();
        this.down = null;
        this.box = {x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY, additive: e.shiftKey || e.metaKey || e.ctrlKey, id: e.pointerId};
        el.setPointerCapture(e.pointerId);
        this.onInteract();
      }
    }, {capture: true});
    el.addEventListener('pointermove', e => {
      if (this.box) {
        e.stopImmediatePropagation();
        this.box.x1 = e.clientX;
        this.box.y1 = e.clientY;
        const r = this.host.getBoundingClientRect();
        const b = this.box;
        const moved = Math.hypot(b.x1 - b.x0, b.y1 - b.y0) > 4;
        this.marquee.hidden = !moved;
        this.marquee.classList.toggle('is-crossing', b.x1 < b.x0);
        Object.assign(this.marquee.style, {
          left: Math.min(b.x0, b.x1) - r.left + 'px', top: Math.min(b.y0, b.y1) - r.top + 'px',
          width: Math.abs(b.x1 - b.x0) + 'px', height: Math.abs(b.y1 - b.y0) + 'px'
        });
        return;
      }
      if (!this.drag) return;
      e.stopImmediatePropagation();
      this.moveDrag(e);
    }, {capture: true});
    const finish = (e: PointerEvent) => {
      if (this.box) {
        e.stopImmediatePropagation();
        const b = this.box;
        this.box = null;
        this.marquee.hidden = true;
        if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
        if (e.type === 'pointercancel') return;
        if (Math.hypot(b.x1 - b.x0, b.y1 - b.y0) <= 4) this.onSelect(this.pick(e.clientX, e.clientY), b.additive);
        else this.onBoxSelect(this.idsInRect(b.x0, b.y0, b.x1, b.y1, b.x1 < b.x0), b.additive);
        return;
      }
      if (!this.drag) return;
      e.stopImmediatePropagation();
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      this.endDrag();
    };
    el.addEventListener('pointerup', finish, {capture: true});
    el.addEventListener('pointercancel', finish, {capture: true});
    el.addEventListener('pointerdown', e => {
      this.down = {x: e.clientX, y: e.clientY, button: e.button};
      this.onInteract();
    });
    // Wheel zoom. OrbitControls zooms by 0.95^(Δ/100) per event: a mouse notch (Δ ≈ 100) was 5 %,
    // and a whole trackpad swipe about 25 %, far slower than orbiting feels. Here a notch is about
    // 13 % and a swipe about 2×, towards the pointer as before. A notch eases in over a few frames,
    // like the orbit's damping; trackpad scrolling and pinching (many small steps that the system
    // already smooths) apply at once.
    el.addEventListener('wheel', e => {
      const c = this.controls as unknown as {enabled: boolean; enableZoom: boolean; state: number};
      if (!c.enabled || !c.enableZoom || c.state !== -1) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.onInteract();
      this.anim = null;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1;
      // A pinch arrives as a wheel event with Ctrl held (scale changes of a few per cent).
      const d = e.deltaY * unit * (e.ctrlKey ? 10 : WHEEL_GAIN);
      this.wheelAt = {x: e.clientX, y: e.clientY};
      if (Math.abs(d) >= 40 * WHEEL_GAIN && !e.ctrlKey) this.wheelLeft += d;
      else this.wheelZoom(d);
    }, {capture: true, passive: false});
    el.addEventListener('pointerup', e => {
      const d = this.down;
      this.down = null;
      if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
      if (d.button === 2) { this.onContextMenu(this.pick(e.clientX, e.clientY), e.clientX, e.clientY); return; }
      if (d.button !== 0) return;
      this.onSelect(this.pick(e.clientX, e.clientY), e.shiftKey || e.metaKey || e.ctrlKey);
    });
    el.addEventListener('dblclick', e => this.onDouble(this.pick(e.clientX, e.clientY)));
    el.addEventListener('pointermove', e => {
      this.lastPointer = {x: e.clientX, y: e.clientY};
      if (e.buttons !== 0 || this.hoverPending) return;
      this.hoverPending = true;
      requestAnimationFrame(() => {
        this.hoverPending = false;
        if (this.drag) return;
        const handle = this.gizmo.visible ? this.gizmo.pick(this.rayAt(this.lastPointer.x, this.lastPointer.y))?.handle ?? null : null;
        if (this.gizmo.setHover(handle)) this.dirty = true;
        if (handle) {
          el.style.cursor = handle.startsWith('r') ? 'alias' : handle === 'free' ? 'move' : 'grab';
          this.onHover(null, 0, 0);
          return;
        }
        const id = this.pick(this.lastPointer.x, this.lastPointer.y);
        el.style.cursor = id ? 'pointer' : 'grab';
        this.onHover(id, this.lastPointer.x, this.lastPointer.y);
      });
    });
    el.addEventListener('pointerleave', () => this.onHover(null, 0, 0));
  }

  // ---------- grid ----------
  /** World size of one screen pixel at a point. */
  private pxAt(p: THREE.Vector3): number {
    const h = this.host.clientHeight || 1;
    if (this.camera === this.ortho) return H0 / this.ortho.zoom / h;
    const d = this.camera.position.distanceTo(p);
    return (2 * d * Math.tan(THREE.MathUtils.degToRad(FOV / 2))) / h;
  }

  private dark = false;
  private buildGrid(extent: number, dark = this.dark) {
    this.dark = dark;
    this.gridExtent = extent;
    for (const c of [...this.gridGroup.children]) {
      this.gridGroup.remove(c);
      const l = c as THREE.LineSegments;
      l.geometry.dispose();
      disposeMat(l.material as THREE.Material);
    }
    const minor = extent > 1500 ? 50 : 10;
    const major = minor * 5;
    const lines = (step: number, skip?: number) => {
      const pts: number[] = [];
      for (let v = -extent; v <= extent + 1e-6; v += step) {
        if (skip && Math.abs(Math.round(v / skip) * skip - v) < 1e-6) continue;
        if (Math.abs(v) < 1e-6) continue;
        pts.push(-extent, v, 0, extent, v, 0, v, -extent, 0, v, extent, 0);
      }
      return new THREE.Float32BufferAttribute(pts, 3);
    };
    const mk = (attr: THREE.BufferAttribute, color: string, opacity: number) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', attr);
      const l = new THREE.LineSegments(g, sharedMat(`grid:${color}:${opacity}`, () => new THREE.LineBasicMaterial({color, transparent: true, opacity, depthWrite: false})));
      l.renderOrder = -1;
      return l;
    };
    const axis = (pts: number[], color: string) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      const l = new THREE.LineSegments(g, sharedMat(`axis:${color}`, () => new THREE.LineBasicMaterial({color, transparent: true, opacity: 0.85, depthWrite: false})));
      l.renderOrder = -1;
      return l;
    };
    this.gridGroup.add(
      mk(lines(minor, major), dark ? '#2a3542' : '#cfd6de', dark ? 0.7 : 0.55),
      mk(lines(major), dark ? '#3b4857' : '#b7c1cc', 0.8),
      axis([-extent, 0, 0, extent, 0, 0], '#e07a7a'),
      axis([0, -extent, 0, 0, extent, 0], '#6fbf86'),
      axis([0, 0, 0, 0, 0, Math.min(60, extent / 4)], '#6f93e0')
    );
    this.dirty = true;
  }

  // ---------- frame loop ----------
  private resize() {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.aspect = w / h;
    this.renderer.setSize(w, h, false);
    this.persp.aspect = this.aspect;
    this.persp.updateProjectionMatrix();
    Object.assign(this.ortho, {left: -H0 / 2 * this.aspect, right: H0 / 2 * this.aspect, top: H0 / 2, bottom: -H0 / 2});
    this.ortho.updateProjectionMatrix();
    this.dirty = true;
  }

  /** Zoom by a wheel amount (OrbitControls' units) towards the last wheel position. */
  private wheelZoom(d: number) {
    if (!d) return;
    const c = this.controls as unknown as {_updateZoomParameters(x: number, y: number): void; _dollyIn(s: number): void; _dollyOut(s: number): void; _getZoomScale(d: number): number};
    c._updateZoomParameters(this.wheelAt.x, this.wheelAt.y);
    if (d < 0) c._dollyIn(c._getZoomScale(d));
    else c._dollyOut(c._getZoomScale(d));
    this.dirty = true;
  }

  private loop = () => {
    if (this.disposed) return;
    requestAnimationFrame(this.loop);
    if (this.wheelLeft) {
      // About 90 % of a notch lands within 6 frames (0.1 s).
      const step = Math.abs(this.wheelLeft) < 2 ? this.wheelLeft : this.wheelLeft * 0.32;
      this.wheelLeft -= step;
      this.wheelZoom(step);
    }
    if (this.anim) this.stepAnim(performance.now());
    const changed = this.anim ? false : this.controls.update();
    if (!changed && !this.dirty && !this.anim) return;
    this.dirty = false;
    // Key light follows the camera: above and to the right of the view direction.
    const cam = this.camera;
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    const dir = this.dirNow();
    this.key.position.copy(this.controls.target).add(dir.add(up.multiplyScalar(0.7)).add(right.multiplyScalar(0.35)).multiplyScalar(1000));
    this.key.target.position.copy(this.controls.target);
    this.renderer.render(this.scene, cam);
    // Gizmo: drawn over the scene at the target part's centre, with the part's outline
    // shown through anything in front of it.
    const o = this.gizmoId && this.gizmoId !== GROUP_ID ? this.objs.get(this.gizmoId) : null;
    this.gizmo.show(this.gizmoAnchor());
    // The section's handle is turned with the plane; a part's stays on the world axes.
    this.gizmo.root.quaternion.copy(this.gizmoId === SECTION_ID ? this.sectionQ : IDENTITY_Q);
    this.xray.visible = !!o;
    if (this.gizmo.visible && o) {
      // Outline of the part's own bounding box, so round and filleted shapes show up too.
      if (this.xrayKey !== this.gizmoId + o.key) {
        this.xrayKey = this.gizmoId + o.key;
        o.mesh.geometry.computeBoundingBox();
        const s = o.mesh.geometry.boundingBox!.getSize(new THREE.Vector3());
        const c = o.mesh.geometry.boundingBox!.getCenter(new THREE.Vector3());
        this.xray.geometry.dispose();
        this.xray.geometry = new THREE.EdgesGeometry(new THREE.BoxGeometry(s.x, s.y, s.z).translate(c.x, c.y, c.z));
      }
      this.xray.matrix.copy(o.group.matrixWorld);
    }
    if (this.gizmo.visible) this.gizmo.updateScale(cam, this.host.clientHeight || 1, FOV, H0);
    this.updateGuide();
    if (this.leaderPts) {
      for (const c of this.leader.children) if (c.userData.dot) c.scale.setScalar(4 * this.pxAt(c.position));
    }
    if (this.gizmo.visible || this.leaderPts) {
      if (!this.gizmo.visible) { this.xray.visible = false; this.guideGroup.visible = false; }
      this.renderer.autoClear = false;
      this.renderer.clearDepth();
      this.renderer.render(this.gizmo.scene, cam);
      this.renderer.autoClear = true;
    }
    this.cube.sync(cam, this.controls.target);
    this.onRender();
  };

  dispose() {
    this.disposed = true;
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.cube.dispose();
    this.renderer.dispose();
  }
}
