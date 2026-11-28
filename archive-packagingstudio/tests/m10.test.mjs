// v1.1: the design review (notes on form, use and making; Show, Apply, Try as new variant, set
// aside; the Compare column) and the look: text contrast checked on every visible label in the
// light and the dark theme (WCAG AA: 4.5:1, 3:1 for large text), with the two themes matched.
// Usage: npm run build:next && node tests/m10.test.mjs
import {open, assert} from './helpers.mjs';

const t = await open('M10');
const {page, settle} = t;
const check = async (name, fn) => {
  await t.check(name, fn);
  for (const sel of ['[data-testid=compare]', '[data-testid=ctx-menu]']) if (await page.locator(sel).count()) await page.keyboard.press('Escape');
};
await t.idle();
const notes = () => page.evaluate(() => [...document.querySelectorAll('[data-testid=review-note]')].map(e => ({id: e.dataset.note, level: e.dataset.level, text: e.textContent})));
const parts = () => t.parts();

// ---------- review ----------
await check('the Review tab lists notes for the config, most important first, with a badge count', async () => {
  const badge = await page.locator('[data-testid=tab-review] .tab-badge').innerText();
  assert(Number(badge) >= 1, 'badge count: ' + badge);
  await page.locator('[data-testid=tab-review]').click();
  await page.locator('[data-testid=review]').waitFor();
  const list = await notes();
  assert(list.length >= 3, 'notes: ' + list.length);
  const order = {important: 0, consider: 1, idea: 2};
  assert(list.every((n, i) => i === 0 || order[list[i - 1].level] <= order[n.level]), 'sorted by level: ' + list.map(n => n.level).join(','));
  const deep = list.find(n => n.id.startsWith('use.display.depth'));
  assert(deep && deep.level === 'important' && /behind the front face/.test(deep.text), 'the deep display is flagged: ' + JSON.stringify(deep));
  assert(/≈ \d+ g/.test(await page.locator('[data-testid=review-mass]').innerText()), 'estimated mass');
  await t.shot('m10_01_review.png');
});

await check('filtering by Form, Use and Make', async () => {
  const seg = page.locator('[data-testid=review] .segmented');
  try {
    await seg.getByRole('radio', {name: /^Use/}).click();
    const use = await notes();
    assert(use.length > 0 && use.every(n => n.id.startsWith('use.')), 'only use notes: ' + use.map(n => n.id).join(', '));
    await seg.getByRole('radio', {name: /^Make/}).click();
    const make = await notes();
    assert(make.every(n => n.id.startsWith('make.')), 'only make notes: ' + make.map(n => n.id).join(', '));
    if (!make.length) assert(await page.locator('.review-none').isVisible(), 'says there is nothing to flag');
  } finally {
    await seg.getByRole('radio', {name: 'All'}).click();
  }
});

await check('Show selects the parts a note is about', async () => {
  const card = page.locator('[data-testid=review-note][data-note^="use.display.centre"]');
  await card.locator('[data-testid=note-show]').click();
  const p = await parts();
  const sel = await page.evaluate(() => window.__dps.store.selection.value);
  assert(sel.length === 1 && sel[0] === p.Display.id, 'Display selected');
  assert(await page.locator('[data-testid=tab-review]').getAttribute('aria-selected') === 'true', 'still on the Review tab');
});

await check('Apply brings the display to the front face; the note turns into a good one; one undo', async () => {
  const before = (await parts()).Display.position[1];
  await page.locator('[data-testid=review-note][data-note^="use.display.depth"] [data-testid=note-apply]').click();
  await t.idle();
  const after = (await parts()).Display.position[1];
  assert(after < before - 2, `moved forward (−Y): ${before} → ${after}`);
  assert(!(await notes()).some(n => n.id.startsWith('use.display.depth')), 'no longer flagged');
  await page.locator('[data-testid=review-good]').click();
  assert(await page.locator('.good-list li[data-note^="use.display.depth"]').count() === 1, 'listed under What works');
  await page.keyboard.press('Control+KeyZ');
  await t.idle();
  assert(Math.abs((await parts()).Display.position[1] - before) < 1e-6, 'undo puts it back');
});

await check('Try as new config makes the change in a copy, to compare', async () => {
  const before = (await parts()).Display.position[1];
  await page.locator('[data-testid=review-note][data-note^="use.display.depth"] [data-testid=note-variant]').click();
  await t.idle();
  const p = await page.evaluate(() => window.__dps.store.project.value);
  assert(p.variants.length === 2, 'two variants');
  const [a, b] = p.variants;
  assert(p.activeVariantId === b.id, 'the copy is shown');
  const da = a.parts.find(x => x.name === 'Display'), db = b.parts.find(x => x.name === 'Display');
  assert(da.position[1] === before && db.position[1] < before - 2, `A unchanged (${da.position[1]}), B moved (${db.position[1]})`);
  await page.locator('[data-testid=menu-compare]').count();
  await page.evaluate(() => { document.querySelector('.review-foot .link:last-child')?.click(); });
  const cmp = page.locator('[data-testid=compare]');
  await cmp.waitFor();
  const cells = await cmp.locator('[data-testid=compare-review]').allInnerTexts();
  assert(cells.length === 2, 'a review cell per variant');
  console.log('    compare review cells:', cells.map(c => c.replace(/\s+/g, ' ')).join(' | '));
  await t.shot('m10_02_compare_review.png');
  await page.keyboard.press('Escape');
});

await check('a note can be set aside and brought back', async () => {
  const first = (await notes())[0];
  await page.locator(`[data-testid=review-note][data-note="${first.id}"]`).hover();
  await page.locator(`[data-testid=review-note][data-note="${first.id}"] [data-testid=note-dismiss]`).click();
  assert(!(await notes()).some(n => n.id === first.id), 'gone from the list');
  await page.locator('[data-testid=review-dismissed]').click();
  await page.locator('.gone-chip').first().click();
  assert((await notes()).some(n => n.id === first.id), 'back');
});

await check('the dimensions card is compact; Details shows every figure', async () => {
  await page.locator('[data-testid=tab-props]').click();
  assert(!(await page.locator('[data-testid=comp-volume]').isVisible()), 'volumes folded away');
  await page.locator('[data-testid=dims-more]').click();
  assert(await page.locator('[data-testid=comp-volume]').isVisible(), 'shown with Details');
  await page.locator('[data-testid=dims-more]').click();
});

// ---------- contrast ----------
/** Every visible text: its colour against the colour behind it (alpha layers composited). */
async function audit() {
  return page.evaluate(() => {
    const parse = c => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const v = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return [v[0], v[1], v[2], v[3] ?? 1]; };
    const lum = ([r, g, b]) => { const f = x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const over = (top, under) => { const a = top[3]; return [0, 1, 2].map(i => top[i] * a + under[i] * (1 - a)).concat(1); };
    const cs = getComputedStyle(document.documentElement);
    const viewMid = (() => { const el = document.querySelector('.viewport'); const g = getComputedStyle(el).backgroundImage.match(/rgba?\([^)]+\)/g); if (!g) return [128, 128, 128, 1]; const a = parse(g[0]), b = parse(g[1]); return [0, 1, 2].map(i => (a[i] + b[i]) / 2).concat(1); })();
    const behind = el => {
      const layers = [];
      for (let e = el; e; e = e.parentElement) {
        const s = getComputedStyle(e);
        const c = parse(s.backgroundColor);
        if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break; }
        if (e.classList?.contains('viewport')) { layers.push(viewMid); break; }
        if (e === document.body) { layers.push(parse(getComputedStyle(document.body).backgroundColor) ?? [255, 255, 255, 1]); break; }
      }
      let col = layers.pop() ?? [255, 255, 255, 1];
      while (layers.length) col = over(layers.pop(), col);
      return col;
    };
    const out = [];
    const seen = new Set();
    for (const el of document.querySelectorAll('body *')) {
      if (!['SPAN', 'BUTTON', 'H1', 'H2', 'H3', 'H4', 'P', 'LABEL', 'TD', 'TH', 'DT', 'DD', 'LI', 'A', 'DIV', 'B', 'SMALL', 'INPUT'].includes(el.tagName)) continue;
      const own = el.tagName === 'INPUT' ? el.value : [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
      if (!own) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      const s = getComputedStyle(el);
      if (s.visibility !== 'visible') continue;
      let op = 1; for (let e = el; e; e = e.parentElement) op *= Number(getComputedStyle(e).opacity);
      if (op < 0.99) continue; // dimmed on purpose (hidden parts, disabled controls)
      if (el.closest('[disabled], .hud, .tip, .leader-label')) continue;
      const fg = parse(s.color); if (!fg) continue;
      const bg = behind(el);
      const f = fg[3] < 1 ? over(fg, bg) : fg;
      const L1 = lum(f), L2 = lum(bg);
      const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      const px = parseFloat(s.fontSize), bold = Number(s.fontWeight) >= 700;
      const large = px >= 24 || (bold && px >= 18.66);
      const key = el.className + '|' + own.slice(0, 20);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({text: own.slice(0, 40), cls: String(el.className).slice(0, 40), ratio: Math.round(ratio * 100) / 100, need: large ? 3 : 4.5});
    }
    return out;
  });
}
const stats = list => { const r = list.map(x => x.ratio).sort((a, b) => a - b); return {n: r.length, min: r[0], median: r[Math.floor(r.length / 2)]}; };
const results = {};
for (const theme of ['light', 'dark']) {
  await check(`${theme} theme: every visible text meets WCAG AA contrast`, async () => {
    await page.evaluate(th => { const s = window.__dps.store; s.prefs.value = {...s.prefs.value, theme: th}; }, theme);
    await settle(300);
    const all = [];
    // Main window with a part selected, the Review tab, and the Compare table.
    await page.locator('[data-testid=tab-props]').click();
    await t.row('Battery').click();
    await settle(300);
    all.push(...await audit());
    await page.locator('[data-testid=tab-review]').click();
    await settle(200);
    all.push(...await audit());
    await t.shot(`m10_03_${theme}.png`);
    await page.evaluate(() => { document.querySelector('.review-foot .link:last-child')?.click(); });
    await page.locator('[data-testid=compare]').waitFor();
    all.push(...await audit());
    await page.keyboard.press('Escape');
    const bad = all.filter(x => x.ratio < x.need);
    results[theme] = stats(all);
    console.log(`    ${theme}: ${all.length} texts, lowest ${results[theme].min}:1, median ${results[theme].median}:1`);
    assert(bad.length === 0, 'below AA: ' + JSON.stringify(bad.slice(0, 12)));
  });
}
await check('light and dark read alike (median contrast within 20%)', async () => {
  const a = results.light?.median, b = results.dark?.median;
  assert(a && b && Math.abs(a - b) / Math.max(a, b) < 0.2, `light ${a}, dark ${b}`);
});

await check('Auto follows the system appearance', async () => {
  await page.emulateMedia({colorScheme: 'dark'});
  await page.evaluate(() => { const s = window.__dps.store; s.prefs.value = {...s.prefs.value, theme: 'system'}; });
  await settle(200);
  assert(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'dark with a dark system');
  await page.emulateMedia({colorScheme: 'light'});
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await settle(200);
  assert(await page.evaluate(() => document.documentElement.dataset.theme) === 'light', 'light with a light system');
});

await t.finish('M10');
