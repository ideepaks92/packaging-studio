// Combined move and rotate handle drawn at the selected part's centre, always on top.
// Arrows move along world X/Y/Z, squares move in a plane, the centre dot moves in the screen
// plane, and the three rings rotate about world X/Y/Z. Sizes are in "gizmo units", scaled
// every frame so the handle keeps a constant size on screen.
import * as THREE from 'three';

export type Handle = 'tx' | 'ty' | 'tz' | 'txy' | 'tyz' | 'txz' | 'free' | 'rx' | 'ry' | 'rz';

export const AXIS_COLORS = {x: '#e5484d', y: '#2f9e55', z: '#3e63dd'};
const HOVER = '#f5a623';
export const RING_RADIUS = 1.45;
export const UNIT_PX = 62; // on-screen size of one gizmo unit

interface HandleMesh {
  handle: Handle;
  visual: THREE.Mesh[];
  picker: THREE.Mesh;
  base: string;
  baseOpacity: number;
}

function mat(color: string, opacity = 1) {
  return new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, depthTest: false, depthWrite: false, toneMapped: false, side: THREE.DoubleSide
  });
}
const pickMat = new THREE.MeshBasicMaterial({visible: false});

/** Rotate geometry built along +Y so it points along the given axis. */
function alongAxis<T extends THREE.BufferGeometry>(g: T, axis: 'x' | 'y' | 'z'): T {
  if (axis === 'x') g.rotateZ(-Math.PI / 2);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  return g;
}

export class Gizmo {
  readonly scene = new THREE.Scene();
  readonly root = new THREE.Group();
  private handles: HandleMesh[] = [];
  private hovered: Handle | null = null;
  private active: Handle | null = null;

  constructor() {
    this.scene.add(this.root);
    this.root.visible = false;
    const axes = ['x', 'y', 'z'] as const;

    for (const a of axes) {
      const color = AXIS_COLORS[a];
      const shaft = new THREE.Mesh(alongAxis(new THREE.CylinderGeometry(0.02, 0.02, 0.8, 12).translate(0, 0.55, 0), a), mat(color));
      const head = new THREE.Mesh(alongAxis(new THREE.ConeGeometry(0.075, 0.24, 24).translate(0, 1.07, 0), a), mat(color));
      const picker = new THREE.Mesh(alongAxis(new THREE.CylinderGeometry(0.1, 0.1, 1.1, 8).translate(0, 0.65, 0), a), pickMat);
      this.add(('t' + a) as Handle, [shaft, head], picker, color, 1);
    }

    const planes: [Handle, string, (g: THREE.PlaneGeometry) => THREE.PlaneGeometry][] = [
      ['txy', AXIS_COLORS.z, g => g.translate(0.42, 0.42, 0)],
      ['txz', AXIS_COLORS.y, g => g.translate(0.42, 0.42, 0).rotateX(Math.PI / 2)],
      ['tyz', AXIS_COLORS.x, g => g.translate(0.42, 0.42, 0).rotateY(-Math.PI / 2)]
    ];
    for (const [h, color, place] of planes) {
      const quad = new THREE.Mesh(place(new THREE.PlaneGeometry(0.24, 0.24)), mat(color, 0.38));
      const picker = new THREE.Mesh(place(new THREE.PlaneGeometry(0.3, 0.3)), pickMat);
      this.add(h, [quad], picker, color, 0.38);
    }

    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.085, 20, 12), mat('#334155', 0.9));
    this.add('free', [dot], new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), pickMat), '#334155', 0.9);

    for (const a of axes) {
      const color = AXIS_COLORS[a];
      const orient = (g: THREE.TorusGeometry) => (a === 'x' ? g.rotateY(Math.PI / 2) : a === 'y' ? g.rotateX(Math.PI / 2) : g);
      const ring = new THREE.Mesh(orient(new THREE.TorusGeometry(RING_RADIUS, 0.016, 8, 128)), mat(color, 0.9));
      const picker = new THREE.Mesh(orient(new THREE.TorusGeometry(RING_RADIUS, 0.09, 6, 64)), pickMat);
      this.add(('r' + a) as Handle, [ring], picker, color, 0.9);
    }
    for (const h of this.handles) for (const m of h.visual) m.renderOrder = h.handle.startsWith('r') ? 1 : 2;
  }

  private add(handle: Handle, visual: THREE.Mesh[], picker: THREE.Mesh, base: string, baseOpacity: number) {
    picker.userData.handle = handle;
    this.root.add(...visual, picker);
    this.handles.push({handle, visual, picker, base, baseOpacity});
  }

  get visible() { return this.root.visible; }

  show(position: THREE.Vector3 | null) {
    this.root.visible = !!position;
    if (position) this.root.position.copy(position);
  }

  /** Keep a constant on-screen size. */
  updateScale(camera: THREE.Camera, viewportHeight: number, fovDeg: number, orthoHeight: number) {
    let worldPerPx: number;
    if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
      worldPerPx = orthoHeight / (camera as THREE.OrthographicCamera).zoom / viewportHeight;
    } else {
      const d = camera.position.distanceTo(this.root.position);
      worldPerPx = (2 * d * Math.tan(THREE.MathUtils.degToRad(fovDeg / 2))) / viewportHeight;
    }
    this.root.scale.setScalar(worldPerPx * UNIT_PX);
  }

  /** World length of one gizmo unit right now. */
  get unit() { return this.root.scale.x; }

  pick(ray: THREE.Raycaster): {handle: Handle; point: THREE.Vector3} | null {
    if (!this.root.visible) return null;
    this.root.updateMatrixWorld(true);
    const hits = ray.intersectObjects(this.handles.map(h => h.picker), false);
    if (!hits.length) return null;
    // Prefer precise handles (arrows, planes, centre) over the large ring pickers when both are hit.
    const best = hits.find(h => !String(h.object.userData.handle).startsWith('r')) ?? hits[0];
    return {handle: best.object.userData.handle, point: best.point.clone()};
  }

  setHover(h: Handle | null) {
    if (h === this.hovered) return false;
    this.hovered = h;
    this.paint();
    return true;
  }

  setActive(h: Handle | null) {
    this.active = h;
    this.paint();
  }

  private paint() {
    for (const h of this.handles) {
      const on = h.handle === this.active || (!this.active && h.handle === this.hovered);
      const dim = !!this.active && h.handle !== this.active;
      for (const m of h.visual) {
        const material = m.material as THREE.MeshBasicMaterial;
        material.color.set(on ? HOVER : h.base);
        material.opacity = dim ? 0.18 : on ? Math.max(0.85, h.baseOpacity) : h.baseOpacity;
      }
    }
  }
}
