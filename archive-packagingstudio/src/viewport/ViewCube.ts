// Clickable orientation cube. Faces, edges and corners each select one of 26 view directions.
// The cube is modelled Y-up and rotated +90° about X so its labels read correctly in the Z-up world.
import * as THREE from 'three';

// BoxGeometry material order: +X, -X, +Y, -Y, +Z, -Z (cube-local, Y-up) -> world Right, Left, Top, Bottom, Front, Back.
const LABELS = ['Right', 'Left', 'Top', 'Bottom', 'Front', 'Back'];
const ACCENT = 0x2563eb;

function faceTexture(text: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fbfcfd';
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = '#d3dae2';
  g.lineWidth = 8;
  g.strokeRect(4, 4, 248, 248);
  g.fillStyle = '#334155';
  g.font = '600 60px -apple-system, "SF Pro Text", "Segoe UI", system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 128, 132);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export class ViewCube {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1.62, 1.62, 1.62, -1.62, 0.1, 20);
  private cube: THREE.Mesh;
  private highlight: THREE.Mesh;
  private ray = new THREE.Raycaster();
  private hoverKey = '';
  onPick: (dir: THREE.Vector3) => void = () => {};

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({antialias: true, alpha: true});
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);
    const size = host.clientWidth || 104;
    this.renderer.setSize(size, size);
    this.renderer.domElement.setAttribute('aria-label', 'View cube: click a face, edge or corner to change the view');
    this.renderer.domElement.setAttribute('role', 'img');
    host.appendChild(this.renderer.domElement);

    const geo = new THREE.BoxGeometry(2, 2, 2);
    this.cube = new THREE.Mesh(geo, LABELS.map(l => new THREE.MeshBasicMaterial({map: faceTexture(l)})));
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({color: 0x9aa6b3}));
    const group = new THREE.Group();
    group.add(this.cube, edges);
    group.rotation.x = Math.PI / 2;
    this.scene.add(group);

    this.highlight = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({color: ACCENT, transparent: true, opacity: 0.32, depthWrite: false})
    );
    this.highlight.visible = false;
    this.scene.add(this.highlight);

    const el = this.renderer.domElement;
    el.addEventListener('pointermove', e => this.hover(e));
    el.addEventListener('pointerleave', () => this.setHover(null));
    el.addEventListener('click', e => {
      const dir = this.regionAt(e);
      if (dir) this.onPick(dir.clone().normalize());
    });
  }

  /** Direction (components in {-1, 0, 1}) under the pointer, in world Z-up coordinates. */
  private regionAt(e: MouseEvent): THREE.Vector3 | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(ndc, this.camera);
    const hit = this.ray.intersectObject(this.cube, false)[0];
    if (!hit) return null;
    const p = hit.point;
    const comp = (v: number) => (Math.abs(v) > 0.55 ? Math.sign(v) : 0);
    return new THREE.Vector3(comp(p.x), comp(p.y), comp(p.z));
  }

  private hover(e: PointerEvent) {
    this.setHover(this.regionAt(e));
  }

  private setHover(dir: THREE.Vector3 | null) {
    const key = dir ? dir.toArray().join(',') : '';
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    this.renderer.domElement.style.cursor = dir ? 'pointer' : 'default';
    if (!dir) {
      this.highlight.visible = false;
    } else {
      const c = dir.toArray();
      const nonZero = c.filter(v => v !== 0).length;
      const size = c.map(v => (v === 0 ? 1.1 : nonZero === 1 ? 0.06 : 0.47));
      const pos = c.map(v => (v === 0 ? 0 : nonZero === 1 ? v : v * 0.785));
      this.highlight.scale.set(size[0], size[1], size[2]);
      this.highlight.position.set(pos[0], pos[1], pos[2]);
      this.highlight.visible = true;
    }
    this.render();
  }

  /** Match the main camera's orientation. */
  sync(main: THREE.Camera, target: THREE.Vector3) {
    const d = main.position.clone().sub(target);
    if (d.lengthSq() < 1e-12) return;
    this.camera.position.copy(d.normalize().multiplyScalar(6));
    this.camera.up.copy(main.up);
    this.camera.lookAt(0, 0, 0);
    this.render();
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.renderer.dispose();
    this.host.removeChild(this.renderer.domElement);
  }
}
