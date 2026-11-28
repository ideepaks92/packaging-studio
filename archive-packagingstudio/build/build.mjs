// Builds dist/Design_Packaging_Studio.html: one offline file with all CSS, JS and icons inlined.
// Usage: npm run build            (stable: dist/Design_Packaging_Studio.html)
//        DPS_CHANNEL=next npm run build   (preview: dist/next/Design_Packaging_Studio_next.html, its own browser storage)
// Optional env: NODE_PATH (extra module folders) and DPS_ESBUILD (path to esbuild's main.js) for sandboxed builds.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {fileURLToPath, pathToFileURL} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const esbuild = await import(process.env.DPS_ESBUILD ? pathToFileURL(process.env.DPS_ESBUILD).href : 'esbuild');
const nodePaths = (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean);
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
// DPS_VERSION overrides the version shown (a hotfix of the stable file built from newer sources).
if (process.env.DPS_VERSION) pkg.version = process.env.DPS_VERSION;
// The preview channel keeps its own autosave, recent list and cache, so the stable file can stay in use alongside it.
const NEXT = process.env.DPS_CHANNEL === 'next';
const STORE_NS = NEXT ? 'design-packaging-studio-next' : 'design-packaging-studio';

const ICONS = [
  'arrow-back-up', 'arrow-forward-up', 'box', 'chevron-down', 'circle-check', 'cone', 'copy', 'cube',
  'cylinder', 'device-floppy', 'download', 'eye', 'eye-off', 'focus-centered', 'info-circle', 'keyboard',
  'letter-l', 'letter-u', 'maximize', 'perspective', 'plus', 'search', 'sphere', 'square', 'trash',
  'upload', 'x', 'file-plus', 'template', 'stack-2', 'pencil', 'dots', 'eye-check', 'alert-triangle', 'home',
  'arrows-split', 'magnet', 'droplet', 'egg', 'package', 'library', 'external-link', 'wifi-off', 'refresh',
  'check', 'chevron-left', 'chevron-right', 'loader-2', 'lock', 'lock-open', 'marquee-2', 'slice', 'adjustments',
  'table', 'file-export', 'folder-open', 'list-check', 'sun', 'moon', 'arrows-left-right', 'chevron-up', 'report',
  'photo', 'file-zip', 'circle-x', 'target', 'help', 'book', 'arrow-left', 'arrow-right', 'clock', 'alert-circle',
  'layout-sidebar-left-collapse', 'layout-sidebar-right-collapse', 'menu-2', 'file-3d', 'box-multiple', 'clipboard-copy',
  'contrast-2', 'ruler-measure', 'sparkles', 'shape-2', 'camera', 'clipboard-check', 'arrow-up-right', 'shield-check', 'file-type-pdf', 'player-play', 'player-pause', 'stack-3', 'arrows-maximize', 'chart-bar', 'wand',
  'arrows-move', 'texture'
];

/** First existing file among node_modules folders. */
function moduleFile(rel) {
  for (const base of [path.join(ROOT, 'node_modules'), ...nodePaths]) {
    const f = path.join(base, rel);
    if (fs.existsSync(f)) return f;
  }
  throw new Error(rel + ' not found. Run npm install.');
}

function iconFolder() {
  for (const base of [path.join(ROOT, 'node_modules'), ...nodePaths]) {
    const dir = path.join(base, '@tabler/icons/icons/outline');
    if (fs.existsSync(dir)) return dir;
  }
  throw new Error('Icons not found. Run npm install.');
}

const iconsPlugin = {
  name: 'icons',
  setup(build) {
    build.onResolve({filter: /^virtual:icons$/}, args => ({path: args.path, namespace: 'icons'}));
    build.onLoad({filter: /.*/, namespace: 'icons'}, () => {
      const dir = iconFolder();
      const out = {};
      for (const name of ICONS) {
        out[name] = fs.readFileSync(path.join(dir, name + '.svg'), 'utf8')
          .replace(/<!--[\s\S]*?-->/g, '')
          .replace(/\s(width|height|class)="[^"]*"/g, '')
          .replace(/<path stroke="none" d="M0 0h24v24H0z" fill="none"\s*\/>/, '')
          .replace(/\s+/g, ' ')
          .trim();
      }
      return {contents: 'export default ' + JSON.stringify(out), loader: 'js'};
    });
  }
};

// The enclosure engine also runs in a web worker; it is built first and inlined as a string.
const workerBuild = await esbuild.build({
  entryPoints: [path.join(ROOT, 'src/app/enclosure.worker.ts')],
  absWorkingDir: ROOT, bundle: true, minify: true, format: 'iife', write: false, logLevel: 'warning',
  target: ['chrome110', 'safari16', 'firefox115', 'edge110'], nodePaths
});
// OpenCascade workers: STEP reading (occt-import-js, its script put in front) and the CAD kernel
// (replicad). Their WebAssembly is embedded gzipped + base64 at the end of the page.
const WORKER_TARGET = ['chrome110', 'safari16', 'firefox115', 'edge110'];
const importBuild = await esbuild.build({
  entryPoints: [path.join(ROOT, 'src/cad/import.worker.ts')],
  absWorkingDir: ROOT, bundle: true, minify: true, format: 'iife', write: false, logLevel: 'warning', target: WORKER_TARGET, nodePaths
});
const importGlue = fs.readFileSync(moduleFile('occt-import-js/dist/occt-import-js.js'), 'utf8');
const cadBuild = await esbuild.build({
  entryPoints: [path.join(ROOT, 'src/cad/cad.worker.ts')],
  absWorkingDir: ROOT, bundle: true, minify: true, format: 'iife', write: false, logLevel: 'error', target: WORKER_TARGET, nodePaths,
  external: ['node:*'], define: {'import.meta.url': '""'}
});
const WORKERS = {
  'enclosure-worker': workerBuild.outputFiles[0].text,
  'import-worker': importGlue + '\n;' + importBuild.outputFiles[0].text,
  'cad-worker': cadBuild.outputFiles[0].text
};
const workerPlugin = {
  name: 'workers',
  setup(build) {
    build.onResolve({filter: /^virtual:(enclosure|import|cad)-worker$/}, args => ({path: args.path.slice(8), namespace: 'worker'}));
    build.onLoad({filter: /.*/, namespace: 'worker'}, args => ({contents: 'export default ' + JSON.stringify(WORKERS[args.path]), loader: 'js'}));
  }
};
const WASM = process.env.DPS_NO_OCCT ? [] : [
  ['wasm-occt-import', moduleFile('occt-import-js/dist/occt-import-js.wasm')],
  ['wasm-occt-cad', moduleFile('replicad-opencascadejs/dist/replicad_single.wasm')]
];
const wasmTags = WASM.map(([id, f]) =>
  `<script type="application/octet-stream" id="${id}">${zlib.gzipSync(fs.readFileSync(f), {level: 9}).toString('base64')}</script>`).join('\n');

const built = new Date().toISOString();
const result = await esbuild.build({
  entryPoints: [path.join(ROOT, 'src/main.tsx')],
  absWorkingDir: ROOT,
  bundle: true,
  minify: !process.env.DPS_DEBUG,
  format: 'iife',
  target: ['chrome110', 'safari16', 'firefox115', 'edge110'],
  jsx: 'automatic',
  jsxImportSource: 'preact',
  nodePaths,
  plugins: [iconsPlugin, workerPlugin],
  loader: {'.gif': 'dataurl', '.webp': 'dataurl'}, // the home page's pictures, inline so they show at once
  write: false,
  legalComments: 'eof',
  logLevel: 'warning',
  define: {
    __VERSION__: JSON.stringify(pkg.version),
    __MILESTONE__: JSON.stringify(NEXT ? 'preview' : pkg.milestone || ''),
    __STORE_NS__: JSON.stringify(STORE_NS),
    __BUILT__: JSON.stringify(built.slice(0, 10))
  }
});

const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
// Minified, as everything else (about a third smaller).
const css = (await esbuild.transform(fs.readFileSync(path.join(ROOT, 'src/styles.css'), 'utf8'), {loader: 'css', minify: !process.env.DPS_DEBUG, target: ['chrome110', 'safari16', 'firefox115', 'edge110']})).code;
const licences = ['occt-import-js/dist/license.occt.txt'].map(moduleFile).map(f => fs.readFileSync(f, 'utf8'));
let html = fs.readFileSync(path.join(ROOT, 'src/index.html'), 'utf8')
  .replace('/*__CSS__*/', () => css)
  .replace('/*__JS__*/', () => js);
// The binaries go before the app script: the parser reads them before any JS runs (parsing them
// after the app has started made the page stall while the renderer kept interleaving frames).
const blobs = wasmTags + '\n<script type="text/plain" id="licence-occt">' + licences[0].replace(/</g, '&lt;') + '</script>\n';
html = html.replace('<div id="app"></div>', () => '<div id="app"></div>\n' + blobs);

if (NEXT) html = html.replace('<title>Design Packaging Studio</title>', '<title>Design Packaging Studio (preview)</title>');
const dist = path.join(ROOT, NEXT ? 'dist/next' : 'dist');
fs.mkdirSync(dist, {recursive: true});
const out = path.join(dist, NEXT ? 'Design_Packaging_Studio_next.html' : 'Design_Packaging_Studio.html');
fs.writeFileSync(out, html);
const sha256 = crypto.createHash('sha256').update(html).digest('hex');
fs.writeFileSync(path.join(dist, 'BUILD.json'), JSON.stringify({
  file: path.basename(out), channel: NEXT ? 'next' : 'stable', version: pkg.version, milestone: pkg.milestone, built, bytes: Buffer.byteLength(html), sha256
}, null, 2) + '\n');
const mb = Buffer.byteLength(html) / 1048576;
console.log(`Built ${path.relative(ROOT, out)} · ${mb.toFixed(2)} MB · ${sha256.slice(0, 12)}${WASM.length ? '' : ' (no OpenCascade)'}`);
// About 14.8 MB of app (mostly the two OpenCascade modules) plus 2 MB for the home page's hero GIF.
if (mb > 19) console.warn('Warning: over the 19 MB budget');
