// Export: choose formats, run the exact check (OpenCascade), then download the files.
import {signal} from '@preact/signals';
import {useRef, useState} from 'preact/hooks';
import {zipSync, strToU8} from 'fflate';
import {reviewNotes} from './reviewState';
import {activeVariant, candidates, displayParts, hiddenSet, notify, prefs, project, settingsNow} from '../app/store';
import {derived} from '../app/derive';
import {checks} from '../app/checksState';
import type {Enclosure} from '../app/enclosure';
import {
  dataUrlBytes, download, exactCheck, glb, reportJson, safeName, statsCsv, stepFile, stlFiles, threeMf, worldMeshes,
  type ExactResult, type ExportInput, type StepReport
} from '../io/export';
import type {Progress} from '../cad/occt';
import {allStats} from './Compare';
import {Icon, useDialog} from './components';
import {vpRef} from './viewportRef';
import {captureEachVariant, captureView, snapOptions, snapping, viewFileName} from './snapshot';
import {buildStudyReport} from './studyReport';
import {len, unitName} from './units';

export const exportOpen = signal(false);

type Fmt = 'step' | '3mf' | 'stl' | 'glb' | 'csv' | 'json' | 'pdf' | 'png' | 'pngs';
const FORMATS: {key: Fmt; label: string; hint: string}[] = [
  {key: 'step', label: 'STEP assembly', hint: 'One named, coloured solid per part, the body included (mm). Shrink wrap, organic and pebble bodies as true B-spline surfaces.'},
  {key: '3mf', label: '3MF', hint: 'Multi-object file with names and colours, ready for a slicer.'},
  {key: 'stl', label: 'STL', hint: 'Triangles only, no names or colours.'},
  {key: 'glb', label: 'GLB', hint: 'Lightweight file for review in viewers.'},
  {key: 'csv', label: 'Report CSV', hint: 'Dimensions, volumes and fit results per config.'},
  {key: 'json', label: 'Report JSON', hint: 'The same, plus every issue and the exact check.'},
  {key: 'pdf', label: 'Study report (PDF)', hint: 'Summary and comparison of every config, then a page each: picture from this view, key figures, issues.'},
  {key: 'png', label: 'PNG of this view', hint: 'Exactly what the view shows, at twice the screen resolution.'},
  {key: 'pngs', label: 'PNG of every config', hint: 'This same view of each config, one picture each.'}
];

/** Parts that go out: everything in the variant except body options that are hidden. */
export function exportInput(includeKeepouts: boolean): ExportInput {
  const hid = hiddenSet.value;
  const skip = new Set(candidates.value.filter(p => hid.has(p.id)).map(p => p.id));
  const enc: Record<string, Enclosure | undefined> = {};
  for (const [id, d] of Object.entries(derived.value)) if (d.enc) enc[id] = d.enc;
  return {project: project.value, variant: activeVariant.value, settings: settingsNow.value, parts: displayParts.value.filter(p => !skip.has(p.id)), enc, includeKeepouts};
}

export function ExportDialog() {
  if (!exportOpen.value) return null;
  return <ExportBody />;
}

function ExportBody() {
  const [sel, setSel] = useState<Set<Fmt>>(new Set(['step', 'csv']));
  const [stl, setStl] = useState<'merged' | 'zip'>('merged');
  const [schema, setSchema] = useState<'AP214' | 'AP242'>('AP214');
  const [keepouts, setKeepouts] = useState(false);
  const [state, setState] = useState<'idle' | 'running' | 'done' | 'error'>('idle');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [exact, setExact] = useState<ExactResult | null>(null);
  const [report, setReport] = useState<StepReport[]>([]);
  const [error, setError] = useState('');
  const ctl = useRef<AbortController | null>(null);
  const close = () => { ctl.current?.abort(); exportOpen.value = false; };
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, close);
  const toggle = (k: Fmt) => { const s = new Set(sel); if (s.has(k)) s.delete(k); else s.add(k); setSel(s); };
  const names = new Map(displayParts.value.map(p => [p.id, p.name]));
  const base = safeName(project.value.name + (project.value.variants.length > 1 ? ' - ' + activeVariant.value.name : ''));

  const run = async (checkOnly: boolean) => {
    const c = new AbortController();
    ctl.current = c;
    setState('running');
    setError('');
    setReport([]);
    try {
      const inp = exportInput(keepouts);
      let ex: ExactResult | null = null;
      try {
        ex = await exactCheck(inp, {progress: p => setProgress({...p, stage: 'Exact check: ' + p.stage}), signal: c.signal});
        setExact(ex);
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') throw e;
        setExact(null);
        if (checkOnly) throw e;
        notify('The exact check could not run (' + String((e as Error)?.message ?? e) + '); exporting with the live check only');
      }
      if (checkOnly) { setState('done'); setProgress(null); return; }
      const files: {name: string; data: Uint8Array}[] = [];
      const meshes = sel.has('3mf') || sel.has('stl') || sel.has('glb') ? worldMeshes(inp) : [];
      if (sel.has('step')) {
        const r = await stepFile(inp, {progress: setProgress, signal: c.signal, schema});
        files.push({name: base + '.step', data: r.data});
        setReport(r.report);
      }
      setProgress({stage: 'Writing mesh files'});
      if (sel.has('3mf')) files.push({name: base + '.3mf', data: threeMf(meshes, project.value.name)});
      if (sel.has('stl')) files.push(stlFiles(meshes, stl, base));
      if (sel.has('glb')) files.push({name: base + '.glb', data: await glb(meshes, project.value.name, inp.variant.assemblies ?? [])});
      if (sel.has('csv') || sel.has('json')) {
        const rows = allStats();
        if (sel.has('csv')) files.push({name: base + ' report.csv', data: strToU8(statsCsv(rows, prefs.value.units))});
        if (sel.has('json')) {
          const byVariant = Object.fromEntries(rows.map(r => [r.variantId, r.checks!]));
          const reviews = Object.fromEntries(project.value.variants.map((v, i) => [v.id, reviewNotes(project.value, v, rows[i])]));
          files.push({name: base + ' report.json', data: strToU8(reportJson(project.value, rows, byVariant, ex, names, reviews))});
        }
      }
      if (sel.has('png') && vpRef.current) files.push({name: base + '.png', data: dataUrlBytes(captureView(vpRef.current).toDataURL('image/png'))});
      // These show each variant in turn (from this same view), so they come last.
      if (sel.has('pngs')) {
        setProgress({stage: 'Picturing every config'});
        for (const s of await captureEachVariant(snapOptions(), c.signal)) files.push({name: viewFileName(s.variant.name) + '.png', data: dataUrlBytes(s.canvas.toDataURL('image/png'))});
      }
      if (sel.has('pdf')) {
        setProgress({stage: 'Writing the study report'});
        const r = await buildStudyReport(c.signal);
        files.push({name: r.name, data: r.bytes});
      }
      if (!files.length) throw new Error('Choose at least one format.');
      if (files.length === 1) download(files[0].data, files[0].name);
      else download(zipSync(Object.fromEntries(files.map(f => [f.name, f.data]))), base + ' export.zip', 'application/zip');
      setState('done');
      setProgress(null);
      notify(files.length === 1 ? `Exported ${files[0].name}` : `Exported ${files.length} files in ${base} export.zip`);
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') { setState('idle'); setProgress(null); return; }
      setError(String((e as Error)?.message ?? e));
      setState('error');
    } finally {
      ctl.current = null;
    }
  };

  const live = checks.value;
  const u = unitName();
  return (
    <div class="scrim" onClick={() => state !== 'running' && close()}>
      <div class="dialog export-dialog" ref={ref} role="dialog" aria-modal="true" aria-label="Export" data-testid="export-dialog" onClick={e => e.stopPropagation()}>
        <div class="dialog-head">
          <h2><Icon name="file-export" /> Export {activeVariant.value.name}</h2>
          <button type="button" class="icon-btn" aria-label="Close" onClick={close}><Icon name="x" /></button>
        </div>
        <div class="export-grid">
          {FORMATS.map(f => (
            <label key={f.key} class={'export-fmt' + (sel.has(f.key) ? ' is-on' : '')} title={f.hint}>
              <input type="checkbox" checked={sel.has(f.key)} data-testid={'fmt-' + f.key} onChange={() => toggle(f.key)} disabled={state === 'running'} />
              <span><b>{f.label}</b><small>{f.hint}</small></span>
            </label>
          ))}
        </div>
        <div class="export-opts">
          {sel.has('step') && <label>STEP schema <select value={schema} onChange={e => setSchema((e.target as HTMLSelectElement).value as 'AP214')}><option value="AP214">AP214</option><option value="AP242">AP242</option></select></label>}
          {sel.has('stl') && <label>STL <select value={stl} data-testid="stl-mode" onChange={e => setStl((e.target as HTMLSelectElement).value as 'merged')}><option value="merged">one merged file</option><option value="zip">one file per part (ZIP)</option></select></label>}
          {(sel.has('step') || sel.has('3mf') || sel.has('stl') || sel.has('glb')) && <label><input type="checkbox" checked={keepouts} onChange={() => setKeepouts(!keepouts)} /> Include keep-outs as separate bodies</label>}
        </div>
        <div class="export-check">
          <div class="kv"><span>Live check</span><span class={live.issues.length ? 'bad' : 'good'}>{live.issues.length ? `${live.issues.length} issue${live.issues.length > 1 ? 's' : ''}` : '✓ no issues'}</span></div>
          {exact && (
            <div data-testid="exact-result">
              <div class="kv"><span>Exact check (OpenCascade)</span><span class={exact.failed ? 'bad' : 'good'} data-testid="exact-summary">{exact.failed ? `${exact.failed} of ${exact.rows.length} under the clearance or overlapping` : `✓ ${exact.rows.length} gaps OK`} · {(exact.ms / 1000).toFixed(1)} s</span></div>
              <details>
                <summary>Measured gaps</summary>
                <table class="exact-table"><tbody>
                  {exact.rows.slice().sort((a, b) => a.gap - a.need - (b.gap - b.need)).map(r => (
                    <tr key={r.a + r.b} class={r.ok ? '' : 'bad'}><td>{names.get(r.a)} {r.kind === 'wall' ? '→ wall of' : '↔'} {names.get(r.b)}</td>
                      <td class="num">{r.overlap ? 'overlap' : `${len(r.gap, 2)} ${u}`}</td><td class="num muted">{r.need < 0.01 ? 'may touch' : `≥ ${len(r.need)}`}</td><td class="muted">{r.method}</td></tr>
                  ))}
                </tbody></table>
              </details>
            </div>
          )}
          {report.some(r => r.method !== 'exact') && (
            <ul class="export-notes">
              {report.filter(r => r.method !== 'exact').map(r => <li key={r.id}><b>{names.get(r.id) ?? r.id}</b>: {r.method === 'failed' ? 'could not be built' : r.method === 'faceted' ? 'faceted solid from its mesh' : 'bounding box'}{r.note ? ` (${r.note})` : ''}</li>)}
            </ul>
          )}
        </div>
        {state === 'running' && (
          <div class="import-run" aria-live="polite" data-testid="export-progress">
            {snapping.value && <p class="hint">Picturing {snapping.value.name} ({snapping.value.done + 1} of {snapping.value.total})</p>}
            <div class="progress"><div class={'progress-bar' + (progress?.total ? '' : ' is-indeterminate')} style={progress?.total ? {width: `${((progress.done ?? 0) / progress.total) * 100}%`} : undefined} /></div>
            <p><span class="spin"><Icon name="loader-2" size={14} /></span> {progress?.stage ?? 'Working'}…</p>
          </div>
        )}
        {state === 'error' && <p class="warn" data-testid="export-error"><Icon name="alert-triangle" size={14} /> {error}</p>}
        <div class="dialog-actions">
          <span class="hint">OpenCascade starts on first use (a few seconds).</span>
          {state === 'running'
            ? <button type="button" class="btn" onClick={() => ctl.current?.abort()}>Cancel</button>
            : <>
                <button type="button" class="btn" data-testid="exact-check" onClick={() => run(true)}><Icon name="ruler-measure" /> Exact check only</button>
                <button type="button" class="btn btn-primary" data-testid="export-go" data-autofocus disabled={!sel.size} onClick={() => run(false)}><Icon name="download" /> Check and export</button>
              </>}
        </div>
      </div>
    </div>
  );
}
