// Bundles tests/cad.node.ts (with the app's CAD and enclosure code) and runs it under Node.
// Usage: node tests/run-cad.mjs [script.ts]   (default tests/cad.node.ts; e.g. tests/gen-fixtures.ts)
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';

const ROOT = process.env.DPS_ROOT ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));
const esbuild = require('esbuild');
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dps-cad-')), 'cad.test.mjs');
await esbuild.build({
  entryPoints: [path.join(ROOT, process.argv[2] ?? 'tests/cad.node.ts')], absWorkingDir: ROOT, bundle: true, platform: 'node', format: 'esm',
  target: 'node20', outfile: out, external: ['replicad', 'replicad-opencascadejs', 'three'], logLevel: 'warning',
  banner: {js: "import {createRequire as __cr} from 'node:module'; const require = __cr(import.meta.url);"}
});
// Resolve the externals from the project's node_modules.
fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(path.dirname(out), 'node_modules'));
process.env.DPS_ROOT = ROOT;
process.env.DPS_WASM = path.join(ROOT, 'node_modules/replicad-opencascadejs/dist/replicad_single.wasm');
await import(pathToFileURL(out).href);
