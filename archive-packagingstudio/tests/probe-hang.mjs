// Where does the page block? Imports the STEP fixtures, then drags, and reports long main-thread tasks.
// Usage: DPS_HTML=dist/Design_Packaging_Studio.html node tests/probe-hang.mjs   (default: the preview build)
import path from 'node:path';
import {open, ROOT, dragHandle} from './helpers.mjs';

const t = await open('PROBE');
const {page, settle} = t;
await page.evaluate(() => {
  window.__long = [];
  new PerformanceObserver(l => { for (const e of l.getEntries()) window.__long.push({start: Math.round(e.startTime), ms: Math.round(e.duration)}); }).observe({type: 'longtask', buffered: true});
});
const longs = async label => {
  const l = await page.evaluate(() => { const x = window.__long; window.__long = []; return x; });
  const worst = l.reduce((m, e) => Math.max(m, e.ms), 0), total = l.reduce((s, e) => s + e.ms, 0);
  console.log(`  ${label}: ${l.length} long tasks, worst ${worst} ms, total ${total} ms`);
  return {worst, total};
};
await settle(3000);
await longs('opening the page');
for (const f of (process.env.FILES ?? 'nested.step,stress_flat_120.step,stress_nested_600.step').split(',')) {
  const t0 = Date.now();
  await t.chooseFile(async () => {
    await page.locator('[data-testid=import-menu]').click();
    await page.getByRole('menuitem', {name: /STEP or STL file/}).click();
  }, path.join(ROOT, 'tests/fixtures', f));
  const dlg = page.locator('[data-testid=import-dialog]');
  await dlg.waitFor();
  await dlg.getByRole('radio', {name: 'Sub-assembly', exact: true}).click();
  await page.locator('[data-testid=import-go]').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid=import-dialog]'), null, {timeout: 300000});
  const ms = Date.now() - t0;
  await settle(1500);
  const tris = await page.evaluate(() => { let n = 0; window.__dps.viewport.scene?.traverse?.(o => { if (o.isMesh && o.geometry?.index) n += o.geometry.index.count / 3; }); return n; });
  console.log('    triangles drawn:', Math.round(tris).toLocaleString());
  const info = await page.evaluate(() => ({parts: window.__dps.store.parts.value.length, checkMs: window.__dps.checks.value.ms, issues: window.__dps.checks.value.issues.length,
    kinds: window.__dps.checks.value.issues.reduce((m, i) => (m[i.kind] = (m[i.kind] ?? 0) + 1, m), {}), first: window.__dps.checks.value.issues.slice(0, 3).map(i => i.text)}));
  console.log('   ', JSON.stringify(info.kinds), info.first.join(' | '));
  console.log(`${f}: imported in ${ms} ms · ${info.parts} parts · live check ${info.checkMs?.toFixed(1)} ms · ${info.issues} issues`);
  await longs('after import');
}
// Drag one imported part.
await page.evaluate(() => { const s = window.__dps.store; const p = s.parts.value.find(x => x.name.startsWith('Part 5')); s.selection.value = [p.id]; });
await settle(500);
await longs('select');
const cdp = process.env.PROFILE ? await page.context().newCDPSession(page) : null;
if (cdp) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', {interval: 200}); await cdp.send('Profiler.start'); }
const t0 = Date.now();
await dragHandle(t, 'tx', 120);
if (cdp) {
  const {profile} = await cdp.send('Profiler.stop');
  const self = new Map();
  const dt = profile.timeDeltas; const byId = new Map(profile.nodes.map(n => [n.id, n]));
  profile.samples.forEach((id, i) => { const n = byId.get(id); const k = n.callFrame.functionName + ' ' + (n.callFrame.url.split('/').pop() || '') + ':' + n.callFrame.lineNumber; self.set(k, (self.get(k) ?? 0) + (dt[i] ?? 0)); });
  console.log([...self].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `   ${(v / 1000).toFixed(0)} ms  ${k}`).join('\n'));
}
console.log(`drag: ${Date.now() - t0} ms`);
await longs('drag');
await page.keyboard.press('Control+KeyA');
await settle(500);
await longs('select all');
await t.finish('PROBE');
