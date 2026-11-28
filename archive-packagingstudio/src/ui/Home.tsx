// Home page: what the studio does and why, in five points, each shown with the studio itself.
// Pictures of the studio's panels and menus are fixed ones (src/assets/home, taken from the built
// app by build/capture-home.mjs, with the phone example open); the figures, the parts picture, the clearance close-up and the config pictures are made
// live from the 10-part phone example as the page opens (never from the project on screen).
// Opened from the logo.
import {signal} from '@preact/signals';
import {useEffect, useRef, useState} from 'preact/hooks';
import HERO_GIF from '../assets/hero.gif';
import BODIES_GIF from '../assets/home/bodies.gif';
import PAIR from '../assets/home/pair.webp';
import CONFIGS from '../assets/home/configs.webp';
import ADD_SHAPE from '../assets/home/addshape.webp';
import DIMS from '../assets/home/dims.webp';
import KEEPOUT from '../assets/home/keepout.webp';
import IMPORT from '../assets/home/import.webp';
import EXPORT from '../assets/home/export.webp';
import REPORT_1 from '../assets/home/report-1.webp';
import REPORT_2 from '../assets/home/report-2.webp';
import {openPhoneExample} from '../app/store';
import {Icon} from './components';
import {Logo} from './Logo';
import {showcase, showcaseError, startShowcase, type Showcase} from './showcase';
import {vol} from './units';

export const homeOpen = signal(false);

const close = () => { homeOpen.value = false; };
const tryPhone = () => { openPhoneExample(); close(); };

export function Home() {
  if (!homeOpen.value) return null;
  return <HomeBody />;
}

const pct = (a: number, b: number) => `${a < b ? '−' : '+'}${Math.abs(Math.round((a / b - 1) * 100))}%`;
const mm = (v: number[]) => v.map(x => x.toFixed(1)).join(' × ') + ' mm';

/** A picture made live, or a soft placeholder while it is being made. */
function Shot({src, alt, ratio, cls = ''}: {src?: string; alt: string; ratio: string; cls?: string}) {
  return src
    ? <img class={'home-shot ' + cls} src={src} alt={alt} style={{aspectRatio: ratio}} />
    : <div class={'home-shot is-wait ' + cls} style={{aspectRatio: ratio}} aria-label={alt + ' (being drawn)'} />;
}

/** A fixed picture of the studio (taken at twice the size it was on screen). */
function Ui({src, w, h, alt, cls = ''}: {src: string; w: number; h: number; alt: string; cls?: string}) {
  return <img class={'home-ui ' + cls} src={src} width={w / 2} height={h / 2} alt={alt} decoding="async" />;
}

/** The five things the studio is for, in order; each has a section below. */
const VALUES: {id: string; nav: string; icon: string; title: string; text: string}[] = [
  {id: 'configs', nav: 'Configs', icon: 'upload', title: 'Your CAD, in configs', text: 'Import STEP or STL and try layouts side by side. Set contacts and clearances, no mates.'},
  {id: 'shapes', nav: 'Shapes', icon: 'shape-2', title: 'Shapes on the go', text: 'Keep-outs, and stand-ins for parts with no CAD yet, at exact sizes.'},
  {id: 'catalog', nav: 'Catalog', icon: 'library', title: 'Parts from the catalog', text: 'Motors, connectors, screws and boards from the built-in library.'},
  {id: 'bodies', nav: 'Bodies', icon: 'package', title: 'See the packaging', text: 'Box, shrink wrap, organic or pebble, built around the parts.'},
  {id: 'export', nav: 'Export', icon: 'file-export', title: 'Export body and report', text: 'STEP of the body with every part, and a PDF of every config.'}
];

const BODY_TEXT: Record<string, [string, string, string]> = {
  box: ['Box', 'A rounded box fitted around everything. Simplest to make.', '#8fa6c8'],
  wrap: ['Shrink wrap', 'Drawn tight like a film: straight runs, few curves.', '#9b87d8'],
  organic: ['Organic', 'Follows each part and blends between them.', '#79b4ad'],
  pebble: ['Pebble', 'One smooth, rounded form around the lot.', '#c9a77d']
};

function HomeBody() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    startShowcase();
    ref.current?.focus({preventScroll: true});
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const sc = showcase.value;
  const err = showcaseError.value;
  const go = (id: string) => ref.current?.querySelector('#' + id)?.scrollIntoView({behavior: 'smooth', block: 'start'});
  const n = (id: string) => VALUES.findIndex(v => v.id === id) + 1;
  return (
    <div class="home" ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Design Packaging Studio home" data-testid="home">
      <nav class="home-nav">
        <button type="button" class="home-brand" onClick={() => go('top')}><Logo size={26} /> <span>Design Packaging Studio</span></button>
        <span class="home-links">
          {VALUES.map(v => <button key={v.id} type="button" onClick={() => go(v.id)}>{v.nav}</button>)}
        </span>
        <span class="home-nav-cta">
          <button type="button" class="btn" data-testid="home-phone-top" onClick={tryPhone}><Icon name="stack-3" /> Try the phone example</button>
          <button type="button" class="btn btn-primary" data-testid="home-open" onClick={close}>Open the studio <Icon name="arrow-right" /></button>
        </span>
      </nav>

      <header class="home-hero" id="top">
        <div class="home-hero-text">
          <p class="home-eyebrow">Packaging studies from your own CAD</p>
          <h1>Fit every part.<br />Get the smallest body that holds them.</h1>
          <p class="home-lede">Bring in your CAD, try the layout as several configs, and see the box, shrink wrap, organic or pebble body that holds it. Set clearances and contacts between parts instead of mates. Then export the body as STEP with every part, and a report of every config.</p>
          <div class="home-cta">
            <button type="button" class="btn btn-primary btn-lg" data-testid="home-phone" onClick={tryPhone}><Icon name="player-play" /> Try the 10-part phone example</button>
            <button type="button" class="btn btn-lg" onClick={close}>Open the studio</button>
          </div>
          <p class="home-fine">One file that works offline. Your models never leave this computer.</p>
        </div>
        <div class="home-hero-side">
          <HeroMovie />
          <div class="home-hero-stats" aria-live="polite">{sc && <HeroChips sc={sc} />}</div>
        </div>
      </header>

      <ol class="home-values" aria-label="What the studio does" data-testid="home-values">
        {VALUES.map((v, i) => (
          <li key={v.id}>
            <button type="button" class="home-value" onClick={() => go(v.id)}>
              <span class="home-value-n">{i + 1}</span>
              <Icon name={v.icon} size={20} />
              <b>{v.title}</b>
              <span>{v.text}</span>
            </button>
          </li>
        ))}
      </ol>

      {/* 1 · Your CAD, in configs */}
      <section class="home-sec home-split" id="configs" data-testid="home-sec-configs">
        <div>
          <p class="home-kicker"><span class="home-kn">{n('configs')}</span> Bring your own CAD</p>
          <h2>Run the packaging study in configs, not in mates</h2>
          <p>Import STEP or STL files, assemblies and all, and lay the parts out. Duplicate the config to try a bigger battery or a slimmer layout: each config keeps its own positions, body and figures, and they compare side by side.</p>
          <ul class="home-list">
            <li><Icon name="arrows-split" /> <span>Pick two parts and set their clearance: the default, a gap of your own, or <b>Can touch</b> for parts that rest on each other. Nothing to constrain or repair.</span></li>
            <li><Icon name="magnet" /> <span>Drag a part and its neighbours move aside to keep the gap; type exact moves and angles.</span></li>
            <li><Icon name="circle-check" /> <span>Every clearance, wall, overlap and keep-out is checked as you move.</span></li>
          </ul>
        </div>
        <div class="home-stage home-collage is-configs">
          <Shot src={sc?.parts} alt="The ten components of the phone example" ratio="560 / 620" cls="home-collage-parts" />
          <figure class="home-float-ui is-pair"><Ui src={PAIR} w={534} h={302} alt="The Clearance between these panel for the battery and the charging coil: Default, Custom or Can touch" /></figure>
          <figure class="home-float-ui is-bar"><Ui src={CONFIGS} w={1184} h={84} alt="The config bar: Baseline, Bigger battery and Slim, and Compare" /></figure>
        </div>
      </section>

      <section class="home-sec home-split is-flip is-tight" id="checks">
        <div class="home-card home-issue">
          <div class="home-issue-pic">
            <Shot src={sc?.issue.url} alt="Side view of the slim config, close up: the battery and the charging coil too close" ratio="640 / 420" />
            {sc?.issue.mark && <span class="home-gap" style={{left: `${sc.issue.mark.x * 100}%`, top: `${sc.issue.mark.y * 100}%`}}>
              <b>{sc.issue.gap.toFixed(1)} mm</b></span>}
          </div>
          {sc?.issue.text && <div class="home-issue-tag" data-testid="home-issue"><Icon name="alert-triangle" size={14} /> {sc.issue.text}</div>}
        </div>
        <div>
          <p class="home-kicker">Checks that keep up with you</p>
          <h3 class="home-h3">Catch the 0.2 mm before the prototype does</h3>
          <p>In the slim config the charging coil sits 0.3 mm from the battery where 0.5 mm is needed. The studio marks both in red and lists the issue while you are still moving parts, measured on the real shapes, with an exact OpenCascade check before you export.</p>
        </div>
      </section>

      {/* 2 · Shapes on the go */}
      <section class="home-sec home-split is-flip" id="shapes" data-testid="home-sec-shapes">
        <div class="home-stage home-collage is-shapes">
          <figure class="home-float-ui is-menu"><Ui src={ADD_SHAPE} w={516} h={710} alt="The Add shape menu: cube, cuboid, sphere, cylinder, cone, L-shape, U-shape and body options" /></figure>
          <div class="home-collage-col">
            <figure class="home-float-ui is-panel"><Ui src={DIMS} w={534} h={208} alt="Dimensions of a cylinder: diameter 12 mm, height 6 mm" /></figure>
            <figure class="home-float-ui is-panel"><Ui src={KEEPOUT} w={534} h={444} alt="Keep-out round the part: all round or per side, 2 mm offset, box or follow shape" /></figure>
          </div>
        </div>
        <div>
          <p class="home-kicker"><span class="home-kn">{n('shapes')}</span> Add shapes on the go</p>
          <h2>Block out space, or stand in for a part you don't have yet</h2>
          <p>Cubes, boxes, spheres, cylinders, cones, L and U shapes, at the sizes you type. Use one as a keep-out for a connector, a cable bend or a finger, or as a stand-in body until the real CAD arrives.</p>
          <ul class="home-list">
            <li><Icon name="ruler-measure" /> <span>Exact sizes, positions and angles, in millimetres or inches.</span></li>
            <li><Icon name="target" /> <span>A keep-out round any part, the same all round or set per side, as a box or following the shape.</span></li>
            <li><Icon name="box-multiple" /> <span>Shapes count in fitting, pushing and every check, like any imported part.</span></li>
          </ul>
        </div>
      </section>

      {/* 3 · Parts from the catalog */}
      <section class="home-sec home-split" id="catalog" data-testid="home-sec-catalog">
        <div>
          <p class="home-kicker"><span class="home-kn">{n('catalog')}</span> Built-in parts catalog</p>
          <h2>Pull standard parts from the catalog</h2>
          <p><b>Import › Parts library</b> searches the step.parts catalog: motors, connectors, screws, boards and more. Each part comes in at its true size with its 3D model, and the link to its STEP file stays with the project.</p>
          <ul class="home-list">
            <li><Icon name="search" /> <span>Search, filter by category and see the part in 3D before you add it.</span></li>
            <li><Icon name="wifi-off" /> <span>Parts you have added are kept, so projects reopen offline. The catalog is the only part of the studio that goes online.</span></li>
          </ul>
        </div>
        <div class="home-stage home-collage is-catalog">
          <figure class="home-float-ui is-menu"><Ui src={IMPORT} w={516} h={360} alt="The Import menu: Parts library (step.parts) and STEP or STL file" /></figure>
        </div>
      </section>

      {/* 4 · See the packaging */}
      <section class="home-sec" id="bodies" data-testid="home-sec-bodies">
        <p class="home-kicker"><span class="home-kn">{n('bodies')}</span> See what the packaging could look like</p>
        <h2>Box, shrink wrap, organic or pebble: switch and compare</h2>
        <p class="home-sub">Each body keeps your clearance and wall to every part. Switch at the top of the view and its size, volume and checks update; keep the one you like.</p>
        <div class="home-bodies-row">
          <BodiesMovie />
          <div class="home-bodies">
            {(['box', 'wrap', 'organic', 'pebble'] as const).map(k => {
              const b = sc?.bodies.find(x => x.kind === k);
              return (
                <figure key={k} class={'home-card home-body' + (k === 'wrap' ? ' is-new' : '')} data-testid={'home-body-' + k}>
                  <figcaption>
                    <b><span class="home-swatch" style={{background: BODY_TEXT[k][2]}} />{BODY_TEXT[k][0]}{k === 'wrap' && <span class="home-badge">New</span>}</b>
                    <span class="num">{b ? vol(b.volume) : '…'}{b && sc && (k === 'box' ? <small>reference</small> : <em class="is-less">{pct(b.volume, sc.boxVolume)} vs box</em>)}</span>
                    {b && <span class="home-body-size">{mm(b.size)}</span>}
                    <small>{BODY_TEXT[k][1]}</small>
                  </figcaption>
                </figure>
              );
            })}
          </div>
        </div>
      </section>

      {/* 5 · Export body and report */}
      <section class="home-sec" id="export" data-testid="home-sec-export">
        <p class="home-kicker"><span class="home-kn">{n('export')}</span> Export the body and the study</p>
        <h2>The enclosed volume as STEP, every part with it, and a report of every config</h2>
        <p class="home-sub">The body goes out as a solid with each component named and coloured, shrink wrap, organic and pebble forms as true B-spline surfaces, ready for your CAD tool. The study report puts every config side by side, then gives each a page.</p>
        <div class="home-export">
          <figure class="home-stage home-export-dialog"><Ui src={EXPORT} w={1440} h={1120} alt="The Export dialog with STEP assembly and Study report (PDF) ticked" cls="is-dialog" /></figure>
          <figure class="home-stage home-export-pages" aria-label="Two pages of the study report">
            <Ui src={REPORT_1} w={910} h={1287} alt="Study report, first page: the smallest config that passes every check, the configs compared and their outer volumes" cls="is-page" />
            <Ui src={REPORT_2} w={910} h={1287} alt="Study report, the page of the slim config: its picture, key figures and its one issue" cls="is-page is-back" />
          </figure>
        </div>
        <div class="home-compare home-card">
          <div class="home-thumbs">
            {(sc?.variants ?? [{name: 'Baseline'}, {name: 'Bigger battery'}, {name: 'Slim'}]).map((v, i) => (
              <figure key={i}><Shot src={'url' in v ? v.url : undefined} alt={v.name} ratio="300 / 340" /><figcaption>{v.name}</figcaption></figure>
            ))}
          </div>
          <CompareTable sc={sc} />
        </div>
        <div class="home-chips">
          {[['STEP', 'one solid per part, the body included'], ['3MF', 'named and coloured, for a slicer'], ['STL', 'merged or one file per part'],
            ['GLB', 'for viewers and reviews'], ['PDF', 'the study report'], ['PNG', 'this view, every config, or copied'], ['CSV · JSON', 'figures and every issue']].map(([f, d]) => (
            <span key={f} class="home-chip"><b>{f}</b>{d}</span>
          ))}
        </div>
        <p class="home-private"><Icon name="shield-check" size={18} /> Private by design: the whole studio is one HTML file that runs offline. Models are read and kept in your browser; only the optional parts catalog goes online.</p>
      </section>

      <footer class="home-foot">
        <div><Logo size={30} /><b>Ready when you are</b><span>Start with an example, or open the studio with your own parts.</span></div>
        <div class="home-cta">
          <button type="button" class="btn btn-primary btn-lg" onClick={tryPhone}><Icon name="player-play" /> Try the phone example</button>          <button type="button" class="btn btn-lg" onClick={close}>Open the studio</button>
        </div>
      </footer>
      {err && <p class="home-err">The example pictures could not be drawn here ({err}). Everything in the studio still works.</p>}
      <button type="button" class="icon-btn home-close" aria-label="Close the home page" title="Back to the studio (Esc)" onClick={close}><Icon name="x" /></button>
    </div>
  );
}

/** A looping GIF with a pause button. The button (and the reduced-motion setting) holds it on the
 *  frame showing at that moment, drawn on a canvas, since a GIF itself can't be paused. */
function Movie({src, w, h, alt, testId, cls}: {src: string; w: number; h: number; alt: string; testId: string; cls: string}) {
  const img = useRef<HTMLImageElement>(null);
  const still = useRef<HTMLCanvasElement>(null);
  const [paused, setPaused] = useState(() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const hold = () => {
    const i = img.current, c = still.current;
    if (!i || !c || !i.naturalWidth) return;
    c.width = i.naturalWidth;
    c.height = i.naturalHeight;
    c.getContext('2d')?.drawImage(i, 0, 0);
  };
  useEffect(() => { if (paused) hold(); }, [paused]);
  return (
    <div class={cls + (paused ? ' is-paused' : '')} data-testid={testId} style={{aspectRatio: `${w} / ${h}`}}>
      <img ref={img} class="home-movie-gif" src={src} width={w} height={h} decoding="sync" data-testid={testId + '-gif'} alt={alt}
        onLoad={() => { if (paused) hold(); }} />
      <canvas ref={still} class="home-movie-still" aria-hidden="true" />
      <button type="button" class="home-movie-pause" data-testid={testId + '-pause'} aria-pressed={paused}
        aria-label={paused ? 'Play the animation' : 'Pause the animation'} title={paused ? 'Play' : 'Pause'} onClick={() => setPaused(!paused)}>
        <Icon name={paused ? 'player-play' : 'player-pause'} size={15} />
      </button>
    </div>
  );
}

const HeroMovie = () => (
  <Movie src={HERO_GIF} w={600} h={399} testId="home-hero" cls="home-movie home-hero-art"
    alt="Screen recording of the studio: moving the battery, cameras and logic board of the phone example while its shrink wrap body follows, checking the views, then switching configs and body types" />
);

const BodiesMovie = () => (
  <Movie src={BODIES_GIF} w={698} h={726} testId="home-bodies-movie" cls="home-movie home-bodies-art"
    alt="The phone example in the isometric view from the back, its body switched in turn from box to shrink wrap, organic and pebble, with the body's outer size shown each time" />
);

function HeroChips({sc}: {sc: Showcase}) {
  const wrap = sc.bodies.find(b => b.kind === 'wrap')!;
  const base = sc.variants[0]?.stats;
  return (
    <>
      <span class="home-float"><b>10</b> components</span>
      <span class="home-float"><b>{vol(wrap.volume)}</b> shrink wrap · <em class="is-less">{pct(wrap.volume, sc.boxVolume)}</em> vs box</span>
      {base?.checks && <span class="home-float"><Icon name="circle-check" size={14} /> {base.checks.passed}/{base.checks.count} checks pass</span>}
      <span class="home-float"><b>3</b> configs compared</span>
    </>
  );
}

function CompareTable({sc}: {sc: Showcase | null}) {
  const rows = sc?.variants.map(v => v.stats) ?? [];
  return (
    <table class="home-table" data-testid="home-compare">
      <thead><tr><th>Config</th><th class="num">Outer size</th><th class="num">Outer volume</th><th class="num">Packing</th><th class="num">Closest wall</th><th>Checks</th></tr></thead>
      <tbody>
        {rows.length ? rows.map(r => (
          <tr key={r.variantId} class={r.variantId === sc!.best ? 'is-best' : ''}>
            <td><b>{r.variant}</b>{r.variantId === sc!.best && <span class="home-badge is-ok">Smallest passing</span>}</td>
            <td class="num">{r.size ? mm(r.size) : '—'}</td>
            <td class="num">{vol(r.outerVolume)}</td>
            <td class="num">{r.packing !== null ? (r.packing * 100).toFixed(1) + '%' : '—'}</td>
            <td class="num">{r.minClearance !== null ? r.minClearance.toFixed(2) + ' mm' : '—'}</td>
            <td>{r.pass ? <span class="ok"><Icon name="circle-check" size={14} /> all pass</span> : <span class="bad"><Icon name="alert-triangle" size={14} /> {r.issues} issue{r.issues === 1 ? '' : 's'}</span>}</td>
          </tr>
        )) : [0, 1, 2].map(i => <tr key={i} class="is-wait"><td colSpan={6}><span /></td></tr>)}
      </tbody>
    </table>
  );
}
