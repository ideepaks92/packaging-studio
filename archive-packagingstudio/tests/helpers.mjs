// Shared set-up for the browser suites (m4 onwards): open the built page in headless Chromium,
// run named checks, and write RESULTS_<suite>.json and screenshots to tests/output/.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {chromium} from 'playwright';

export const ROOT = process.env.DPS_ROOT ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const HTML = process.env.DPS_HTML ?? path.join(ROOT, process.env.DPS_CHANNEL === 'stable' ? 'dist/Design_Packaging_Studio.html' : 'dist/next/Design_Packaging_Studio_next.html');
export const OUT = path.join(ROOT, 'tests/output');
fs.mkdirSync(OUT, {recursive: true});

export const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
export const near = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg}: expected ${b}, got ${a}`);

export async function open(suite, {viewport = {width: 1440, height: 900}, permissions = []} = {}) {
  const browser = await chromium.launch({args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
  const context = await browser.newContext({viewport, deviceScaleFactor: 1, acceptDownloads: true, permissions});
  const page = await context.newPage();
  const errors = [];
  const results = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(pathToFileURL(HTML).href);
  await page.waitForFunction(() => window.__dps?.viewport);
  const t = {
    browser, context, page, errors, results,
    settle: (ms = 150) => page.waitForTimeout(ms),
    async check(name, fn) {
      const t0 = Date.now();
      try {
        await fn();
        results.push({name, pass: true, ms: Date.now() - t0});
        console.log('PASS', name);
      } catch (e) {
        results.push({name, pass: false, error: String(e?.message ?? e), ms: Date.now() - t0});
        console.log('FAIL', name, '\n   ', e?.message ?? e);
      }
    },
    /** Like check, but afterwards undo until the project is back where it started (pass or fail). */
    async clean(name, fn) {
      const json = () => page.evaluate(() => JSON.stringify(window.__dps.store.project.value.variants));
      const base = await json();
      const prefs = await page.evaluate(() => JSON.stringify(window.__dps.store.prefs.value));
      await t.check(name, fn);
      for (let i = 0; i < 25 && (await json()) !== base; i++) await page.evaluate(() => window.__dps.store.undo());
      await page.evaluate(p => { const s = window.__dps.store; s.prefs.value = JSON.parse(p); s.selection.value = []; window.__dps.section.value = null; }, prefs);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !window.__dps.deriving.value.length, null, {timeout: 20000}).catch(() => {});
    },
    shot: name => page.screenshot({path: path.join(OUT, name)}),
    /** Name → part, from what is on screen. */
    parts: () => page.evaluate(() => Object.fromEntries(window.__dps.store.displayParts.value.map(p => [p.name, p]))),
    store: (fn, arg) => page.evaluate(([src, arg]) => new Function('s', 'arg', 'd', `return (${src})(s, arg, d)`)(window.__dps.store, arg, window.__dps), [fn.toString(), arg]),
    dims: () => Promise.all(['x', 'y', 'z'].map(a => page.locator(`[data-testid=dim-${a}]`).innerText().then(Number))),
    row: name => page.locator('[data-testid=part-row]', {hasText: name}).first(),
    gizmo: () => page.evaluate(() => window.__dps.viewport.gizmoInfo()),
    handle: h => page.evaluate(h => window.__dps.viewport.handlePoint(h), h),
    issues: () => page.evaluate(() => window.__dps.checks.value.issues.map(i => ({kind: i.kind, severity: i.severity, a: i.a, b: i.b, gap: i.gap, need: i.need, text: i.text}))),
    /** Wait until no body surface is being rebuilt. */
    idle: () => page.waitForFunction(() => !window.__dps.deriving.value.length, null, {timeout: 20000}).then(() => page.waitForTimeout(120)),
    /** Screen point of a world point. */
    screen: p => page.evaluate(p => window.__dps.viewport.screenOf(p), p),
    /** Keep only the box body of the sample's options (most checks are about a box). */
    keepBox: () => page.evaluate(() => {
      const s = window.__dps.store;
      const h = s.parts.value.find(p => p.name === 'Housing');
      if (h?.group) s.keepCandidate(h.id, {amend: true});
      s.selection.value = [];
    }),
    /** A fresh sample project (clears the autosave and reloads). */
    async reset() {
      await page.waitForTimeout(500); // let a pending autosave land first
      await page.evaluate(() => { for (const ns of ['design-packaging-studio', 'design-packaging-studio-next']) localStorage.removeItem(ns + '.autosave.v1'); });
      await page.reload();
      await page.waitForFunction(() => window.__dps?.viewport);
    },
    async download(trigger) {
      const [d] = await Promise.all([page.waitForEvent('download', {timeout: 60000}), trigger()]);
      const file = path.join(OUT, '_downloads', d.suggestedFilename());
      fs.mkdirSync(path.dirname(file), {recursive: true});
      await d.saveAs(file);
      return {name: d.suggestedFilename(), file, bytes: fs.readFileSync(file)};
    },
    async chooseFile(trigger, file) {
      const [fc] = await Promise.all([page.waitForEvent('filechooser', {timeout: 10000}), trigger()]);
      await fc.setFiles(file);
    },
    async finish(suite) {
      await t.check('no console or page errors', async () => assert(errors.length === 0, errors.join('\n')));
      const passed = results.filter(r => r.pass).length;
      console.log(`${passed}/${results.length} checks passed`);
      fs.writeFileSync(path.join(OUT, `RESULTS_${suite}.json`), JSON.stringify({suite, ran: new Date().toISOString(), passed, total: results.length, results}, null, 2) + '\n');
      await browser.close();
      if (passed !== results.length) process.exitCode = 1;
    }
  };
  return t;
}

/** Press on a gizmo handle and drag `dist` px along its on-screen direction (or `dir`). */
export async function dragHandle(t, h, dist, {release = true, modifiers = [], dir} = {}) {
  const {page} = t;
  let g = await t.gizmo(), p = await t.handle(h);
  // The handle appears on the next frame after a selection; give a busy machine a moment.
  for (let i = 0; i < 20 && !(g && p); i++) { await t.settle(100); g = await t.gizmo(); p = await t.handle(h); }
  assert(g && p, 'handle visible: ' + h);
  let dx = dir?.[0], dy = dir?.[1];
  if (dx === undefined) {
    dx = p.x - g.center.x; dy = p.y - g.center.y;
    const L = Math.hypot(dx, dy) || 1;
    dx /= L; dy /= L;
  }
  for (const k of modifiers) await page.keyboard.down(k);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(p.x + dx * dist * i / 12, p.y + dy * dist * i / 12);
  await t.settle(60);
  if (release) await page.mouse.up();
  for (const k of modifiers) await page.keyboard.up(k);
  await t.settle();
}
