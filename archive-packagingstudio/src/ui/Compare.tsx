// Compare view: each variant's outer size, volume, packing ratio, closest wall gap and issues,
// with the smallest passing variant highlighted. Also where a variant's clearance is set.
import {signal} from '@preact/signals';
import {useMemo, useRef} from 'preact/hooks';
import {activeVariant, hidden, moveVariant, project, setVariantClearance, switchVariant} from '../app/store';
import {derived, encloseNow, surfaceKey} from '../app/derive';
import {settingsFor} from '../app/rules';
import {variantStats, type VariantStats} from '../app/stats';
import {checks} from '../app/checksState';
import type {Part, Variant} from '../app/types';
import {Icon, NumberField, useDialog} from './components';
import {len, unitName, vol} from './units';
import {download, safeName, statsCsv} from '../io/export';
import {reviewCounts, sideTab} from './reviewState';

export const compareOpen = signal(false);

/** Figures for every variant (the active one uses the live surfaces and checks). */
export function allStats(): VariantStats[] {
  const p = project.value;
  return p.variants.map((v: Variant) => {
    const hid = new Set(hidden.value[v.id] ?? []);
    const s = settingsFor(p, v);
    const active = v.id === activeVariant.value.id;
    // A variant shown earlier (or pictured for the report) still has its full-quality surface.
    const encOf = (b: Part) => {
      const d = derived.value[b.id];
      if (d?.enc && d.key === surfaceKey(b, v.parts, s)) return d.enc;
      return encloseNow(b, v.parts, s);
    };
    return variantStats(p, v, hid, encOf, active ? checks.value : undefined);
  });
}

/** A generated body's surface for any variant (live for the one on screen, a draft for the others). */
function encFor(p: ReturnType<typeof project.peek>, v: Variant) {
  const s = settingsFor(p, v);
  const active = v.id === activeVariant.value.id;
  return (b: Part) => {
    const d = derived.value[b.id];
    if (active && d?.enc) return d.enc;
    return encloseNow(b, v.parts, s);
  };
}

/** The passing variant with the smallest outer volume. */
export function smallestPassing(rows: VariantStats[]): string | null {
  const ok = rows.filter(r => r.pass && r.outerVolume !== null);
  if (!ok.length) return null;
  return ok.reduce((a, b) => (b.outerVolume! < a.outerVolume! ? b : a)).variantId;
}

export function CompareDialog() {
  if (!compareOpen.value) return null;
  return <CompareBody />;
}

function CompareBody() {
  const p = project.value;
  const rows = useMemo(allStats, [p, hidden.value, derived.value, checks.value]);
  const reviews = useMemo(() => rows.map((r, i) => reviewCounts(p, p.variants[i], r, encFor(p, p.variants[i]))), [rows]);
  const best = smallestPassing(rows);
  const u = unitName();
  const close = () => { compareOpen.value = false; };
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, close);
  return (
    <div class="scrim" onClick={close}>
      <div class="dialog compare-dialog" ref={ref} role="dialog" aria-modal="true" aria-label="Compare configs" data-testid="compare" onClick={e => e.stopPropagation()}>
        <div class="dialog-head">
          <h2><Icon name="table" /> Compare configs</h2>
          <button type="button" class="icon-btn" aria-label="Close" onClick={close}><Icon name="x" /></button>
        </div>
        <div class="compare-scroll">
          <table class="compare">
            <thead>
              <tr>
                <th>Config</th><th>Body</th><th class="num">X × Y × Z ({u})</th><th class="num">Inner ({u})</th><th class="num">Outer vol.</th>
                <th class="num">Packing</th><th class="num">Closest wall</th><th class="num">Issues</th><th>Design review</th><th>Clearance</th><th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const v = p.variants[i];
                return (
                  <tr key={r.variantId} class={(r.variantId === best ? 'is-best ' : '') + (v.id === p.activeVariantId ? 'is-active' : '')} data-testid="compare-row" data-best={r.variantId === best ? '' : undefined}>
                    <th scope="row">
                      <button type="button" class="link" title="Show this config" onClick={() => switchVariant(v.id)}>{r.variant}</button>
                      {r.variantId === best && <span class="best-tag" title="Smallest outer volume among the configs that pass every check">smallest passing</span>}
                    </th>
                    <td>{r.body ?? '—'}</td>
                    <td class="num">{r.size ? r.size.map(x => len(x)).join(' × ') : '—'}</td>
                    <td class="num">{r.inner ? r.inner.map(x => len(x)).join(' × ') : '—'}</td>
                    <td class="num" data-testid="compare-volume">{vol(r.outerVolume)}</td>
                    <td class="num">{r.packing === null ? '—' : (r.packing * 100).toFixed(1) + '%'}</td>
                    <td class="num">{r.minClearance === null ? '—' : len(r.minClearance) + ' ' + u}</td>
                    <td class="num"><span class={r.issues ? 'bad' : 'good'}>{r.issues ? `${r.issues}${r.fails ? ` (${r.fails} red)` : ''}` : '✓ pass'}</span></td>
                    <td class="compare-review" data-testid="compare-review" title={reviews[i].top.join('\n') || 'Nothing to flag'}>
                      <button type="button" class="link" onClick={() => { switchVariant(v.id); sideTab.value = 'review'; compareOpen.value = false; }}>
                        {reviews[i].important + reviews[i].consider === 0 ? <span class="good">✓ nothing to flag</span> : <>
                          {reviews[i].important > 0 && <span class="pill is-important">{reviews[i].important} important</span>}
                          {reviews[i].consider > 0 && <span class="pill is-consider">{reviews[i].consider} to consider</span>}
                        </>}
                        {reviews[i].ideas > 0 && <span class="pill is-idea">{reviews[i].ideas} {reviews[i].ideas === 1 ? 'idea' : 'ideas'}</span>}
                      </button>
                      <span class="compare-mass">≈ {reviews[i].summary.mass >= 1000 ? (reviews[i].summary.mass / 1000).toFixed(2) + ' kg' : Math.round(reviews[i].summary.mass) + ' g'}{reviews[i].summary.tipDeg !== null ? ` · tips at ${Math.round(reviews[i].summary.tipDeg)}°` : ''}</span>
                    </td>
                    <td><div class="compare-clr">
                      <NumberField label="Clearance" compact value={v.clearance ?? p.settings.clearance} min={0} step={0.5} testId={'variant-clearance-' + i}
                        onChange={x => setVariantClearance(v.id, x === p.settings.clearance ? undefined : x)} />
                      {v.clearance !== undefined && <button type="button" class="link" title="Use the project clearance" onClick={() => setVariantClearance(v.id, undefined)}>reset</button>}
                    </div></td>
                    <td class="compare-move">
                      <button type="button" class="icon-btn" aria-label={'Move ' + v.name + ' left'} disabled={i === 0} onClick={() => moveVariant(v.id, -1)}><Icon name="arrow-left" size={14} /></button>
                      <button type="button" class="icon-btn" aria-label={'Move ' + v.name + ' right'} disabled={i === rows.length - 1} onClick={() => moveVariant(v.id, 1)}><Icon name="arrow-right" size={14} /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div class="compare-foot">
          <p class="hint">Packing ratio = component volume ÷ inner volume. Figures for configs not on screen use a draft surface for shrink wrap, organic and pebble bodies (full quality once they have been shown). Issues come from the live check. Design review: important, to consider and ideas (open a config's notes from its row).</p>
          <button type="button" class="btn" data-testid="compare-csv" onClick={() => download(statsCsv(rows, u), safeName(p.name) + ' configs.csv', 'text/csv')}>
            <Icon name="download" /> CSV</button>
        </div>
      </div>
    </div>
  );
}
