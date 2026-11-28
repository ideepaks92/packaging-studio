// Parts library dialog: search step.parts, see a thumbnail per result and a spinning 3D preview of
// the chosen part, then add it to the project at its real size (mm).
import {signal} from '@preact/signals';
import {useEffect, useRef, useState} from 'preact/hooks';
import * as THREE from 'three';
import {addImportedPart, notify} from '../app/store';
import {assetIdOf, loadMesh, searchParts, sourceOf, registerMesh, type Facet, type LibraryItem, type SearchResult} from '../app/library';
import type {ParsedGlb} from '../app/glb';
import {Icon} from './components';

export const libraryOpen = signal(false);

const fmtBytes = (n?: number) => (n === undefined ? '' : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`);
const pretty = (s?: string) => (s ?? '').replace(/-/g, ' ');

/** Small turntable view of a parsed mesh, in the mesh's own colours. */
function Preview({mesh}: {mesh: ParsedGlb}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.current!;
    const w = el.clientWidth || 300, h = el.clientHeight || 220;
    const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true, preserveDrawingBuffer: true});
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.setAttribute('data-testid', 'library-preview-canvas');
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa5b1, 2.2));
    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(1, -1.5, 2);
    scene.add(key);
    const mat = new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.55, metalness: 0.1});
    const obj = new THREE.Mesh(mesh.geometry, mat);
    const spin = new THREE.Group();
    spin.add(obj);
    scene.add(spin);
    const r = mesh.geometry.boundingSphere?.radius || 10;
    const cam = new THREE.PerspectiveCamera(30, w / h, r / 50, r * 50);
    cam.up.set(0, 0, 1);
    cam.position.set(r * 2.6, -r * 2.6, r * 1.7);
    cam.lookAt(0, 0, 0);
    let raf = 0;
    const t0 = performance.now();
    const loop = () => {
      spin.rotation.z = ((performance.now() - t0) / 1000) * 0.6;
      renderer.render(scene, cam);
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => {
      cancelAnimationFrame(raf);
      mat.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [mesh]);
  return <div class="lib-preview-3d" ref={host} />;
}

function Details({item, onAdded}: {item: LibraryItem; onAdded: () => void}) {
  const [mesh, setMesh] = useState<ParsedGlb | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    setMesh(null);
    setErr('');
    loadMesh(assetIdOf(item), item.glbUrl).then(m => { if (live) setMesh(m); }, e => { if (live) setErr(String(e?.message ?? e)); });
    return () => { live = false; };
  }, [item.id, item.glbUrl]);
  const add = () => {
    if (!mesh) return;
    const id = assetIdOf(item);
    registerMesh(id, mesh);
    addImportedPart(sourceOf(item), id, mesh.size, mesh.mainColor);
    notify(`Added ${item.name} · ${mesh.size.map(v => v.toFixed(1)).join(' × ')} mm`);
    onAdded();
  };
  return (
    <div class="lib-details" data-testid="library-details">
      <div class="lib-preview">
        {mesh ? <Preview mesh={mesh} /> : item.pngUrl ? <img src={item.pngUrl} alt="" /> : null}
        {!mesh && !err && <span class="lib-loading"><span class="spin"><Icon name="loader-2" size={14} /></span> Loading 3D preview…</span>}
      </div>
      <h3 data-testid="library-detail-name">{item.name}</h3>
      {item.description && <p class="lib-desc">{item.description}</p>}
      <div class="kv"><span>Category</span><span>{pretty(item.category)}{item.family ? ' · ' + pretty(item.family) : ''}</span></div>
      {item.standard && <div class="kv"><span>Standard</span><span>{item.standard}</span></div>}
      <div class="kv"><span>Size X × Y × Z</span><span class="num" data-testid="library-size">{mesh ? mesh.size.map(v => v.toFixed(1)).join(' × ') + ' mm' : '…'}</span></div>
      {item.byteSize !== undefined && <div class="kv"><span>STEP file</span><span>{fmtBytes(item.byteSize)}</span></div>}
      {err && <p class="warn" data-testid="library-mesh-error"><Icon name="alert-triangle" size={14} /> Couldn't load the 3D model ({err}).</p>}
      <div class="lib-actions">
        <button type="button" class="btn btn-primary" data-testid="library-add" disabled={!mesh} onClick={add}>
          <Icon name="plus" /> Add to project
        </button>
        {item.pageUrl && <a class="btn" href={item.pageUrl} target="_blank" rel="noopener noreferrer"><Icon name="external-link" /> step.parts</a>}
      </div>
      <p class="hint">Added at real size in millimetres, 3 mm clear of the other parts. The STEP link is kept with the part for exact export later.</p>
    </div>
  );
}

export function LibraryDialog() {
  if (!libraryOpen.value) return null;
  return <LibraryBody />;
}

function LibraryBody() {
  const [q, setQ] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [res, setRes] = useState<SearchResult | null>(null);
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [cats, setCats] = useState<Facet[]>([]);
  const [page, setPage] = useState(1);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<LibraryItem | null>(null);
  const [retry, setRetry] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const close = () => { libraryOpen.value = false; };

  useEffect(() => { input.current?.focus(); }, []);
  // Debounced search; a new query or category starts again at page 1.
  useEffect(() => {
    const ctl = new AbortController();
    setState('loading');
    const t = setTimeout(() => {
      searchParts(q, category, page, ctl.signal).then(r => {
        setRes(r);
        setItems(prev => (page === 1 ? r.items : [...prev, ...r.items]));
        if (r.categories.length && !cats.length) setCats(r.categories);
        setState('ready');
      }, e => {
        if (ctl.signal.aborted) return;
        setError(String(e?.message ?? e));
        setState('error');
      });
    }, page === 1 ? 250 : 0);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q, category, page, retry]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const offline = state === 'error' && typeof navigator !== 'undefined' && navigator.onLine === false;
  return (
    <div class="scrim" onClick={close}>
      <div class="dialog lib-dialog" role="dialog" aria-modal="true" aria-label="Parts library" data-testid="library" onClick={e => e.stopPropagation()}>
        <div class="dialog-head">
          <h2><Icon name="library" /> Parts library <span class="lib-src">step.parts{res?.partCount ? ` · ${res.partCount.toLocaleString()} parts` : ''}</span></h2>
          <button type="button" class="icon-btn" aria-label="Close" onClick={close}><Icon name="x" /></button>
        </div>
        <div class="lib-search">
          <span class="lib-search-box"><Icon name="search" size={15} />
            <input ref={input} type="search" placeholder="Search motors, connectors, screws, boards…" value={q} data-testid="library-search"
              onInput={e => { setQ((e.target as HTMLInputElement).value); setPage(1); }} /></span>
        </div>
        {cats.length > 0 && (
          <div class="lib-cats" role="radiogroup" aria-label="Category">
            <button type="button" role="radio" aria-checked={!category} class={'lib-cat' + (!category ? ' is-on' : '')}
              onClick={() => { setCategory(null); setPage(1); }}>All</button>
            {cats.slice(0, 12).map(c => (
              <button key={c.value} type="button" role="radio" aria-checked={category === c.value} data-testid={'library-cat-' + c.value}
                class={'lib-cat' + (category === c.value ? ' is-on' : '')}
                onClick={() => { setCategory(category === c.value ? null : c.value); setPage(1); }}>{pretty(c.value)}</button>
            ))}
          </div>
        )}
        <div class="lib-body">
          <div class="lib-results">
            {state === 'error' ? (
              <div class="lib-empty" data-testid="library-error">
                <Icon name="wifi-off" size={22} />
                <p>{offline ? "You're offline. The parts library needs an internet connection; the rest of the app works offline." : `Couldn't reach step.parts (${error}).`}</p>
                <button type="button" class="btn" onClick={() => setRetry(retry + 1)}><Icon name="refresh" /> Try again</button>
              </div>
            ) : (
              <>
                <div class="lib-count" data-testid="library-count">{res ? `${res.total.toLocaleString()} result${res.total === 1 ? '' : 's'}` : ' '}
                  {state === 'loading' && <span class="spin"><Icon name="loader-2" size={12} /></span>}</div>
                <div class="lib-grid">
                  {items.map(it => (
                    <button key={it.id} type="button" class={'lib-card' + (picked?.id === it.id ? ' is-on' : '')} data-testid="library-card"
                      title={it.name} onClick={() => setPicked(it)} onDblClick={() => setPicked(it)}>
                      <span class="lib-thumb">{it.pngUrl ? <img src={it.pngUrl} alt="" loading="lazy" /> : <Icon name="package" size={28} />}</span>
                      <span class="lib-name">{it.name}</span>
                      <span class="lib-cat-label">{pretty(it.category)}</span>
                    </button>
                  ))}
                </div>
                {state === 'ready' && !items.length && <p class="lib-none">No parts match. Try fewer words or another category.</p>}
                {res?.hasNextPage && state === 'ready' && (
                  <button type="button" class="btn lib-more" data-testid="library-more" onClick={() => setPage(page + 1)}>Load more</button>
                )}
              </>
            )}
          </div>
          <div class="lib-side">
            {picked ? <Details key={picked.id} item={picked} onAdded={close} /> : (
              <div class="lib-empty"><Icon name="package" size={22} /><p>Pick a part to see it in 3D and add it to the project.</p></div>
            )}
          </div>
        </div>
        <p class="lib-foot">Models from <a href="https://github.com/earthtojake/step.parts" target="_blank" rel="noopener noreferrer">step.parts</a> (MIT; some models carry their own licence, see the part page). Searching and downloading need an internet connection.</p>
      </div>
    </div>
  );
}
