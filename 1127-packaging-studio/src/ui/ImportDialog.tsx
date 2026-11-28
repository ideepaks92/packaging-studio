// Import: one options sheet for every file chosen or dropped (units for STL, one part or
// sub-assembly for STEP, placement, role), then a small panel with a row per file (stage, progress,
// time left, Cancel, Retry) that stays out of the way so work can go on while the files come in.
import {useEffect, useRef, useState} from 'preact/hooks';
import {
  cancelImport, cancelItem, closeImport, foldImport, importBatch, readRate, removeItem, retryItem, runImport, STARTUP_S,
  type ImportItem, type Placement, type StlUnit
} from '../io/importer';
import {Icon, Segmented, useDialog} from './components';

const sizeOf = (bytes: number) => { const mb = bytes / 1048576; return mb >= 1 ? mb.toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' kB'; };
const FORMAT = {stl: 'STL', step: 'STEP'} as const;

export function ImportDialog() {
  const b = importBatch.value;
  if (!b) return null;
  return b.phase === 'options' ? <ImportOptions /> : <ImportPanel />;
}

function ImportOptions() {
  const items = importBatch.value!.items;
  const [unit, setUnit] = useState<StlUnit>('mm');
  const [assembly, setAssembly] = useState<'one' | 'assembly'>('assembly');
  const [placement, setPlacement] = useState<Placement>('beside');
  const [role, setRole] = useState<'component' | 'body'>('component');
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, cancelImport);
  const one = items.length === 1 ? items[0] : null;
  const hasStl = items.some(x => x.format === 'stl'), hasStep = items.some(x => x.format === 'step');
  const title = one ? `Import ${FORMAT[one.format]}` : `Import ${items.length} files`;
  const total = items.reduce((t, x) => t + x.file.size, 0);
  return (
    <div class="scrim">
      <div class="dialog import-dialog" ref={ref} role="dialog" aria-modal="true" aria-label={one ? 'Import ' + one.file.name : title} data-testid="import-dialog">
        <div class="dialog-head">
          <h2><Icon name="upload" /> {title}</h2>
          <button type="button" class="icon-btn" aria-label="Cancel import" onClick={cancelImport}><Icon name="x" /></button>
        </div>
        {one
          ? <p class="import-file"><Icon name="file-3d" size={15} /> <b>{one.file.name}</b> <span class="muted">{sizeOf(one.file.size)}</span></p>
          : (
            <ul class="import-files" aria-label="Files to import">
              {items.map(it => (
                <li key={it.id}>
                  <Icon name="file-3d" size={15} />
                  <b title={it.file.name}>{it.file.name}</b>
                  <span class="fmt">{FORMAT[it.format]}</span>
                  <span class="muted num">{sizeOf(it.file.size)}</span>
                  <button type="button" class="icon-btn" aria-label={'Leave out ' + it.file.name} title="Leave out" onClick={() => removeItem(it.id)}><Icon name="x" size={13} /></button>
                </li>
              ))}
              <li class="import-files-total"><span class="muted">{items.length} files · {sizeOf(total)}</span></li>
            </ul>
          )}
        <div class="import-opts">
          {hasStl && (
            <div class="field"><span class="field-label">{hasStep ? 'Units in the STL files' : one ? 'Units in the file' : 'Units in the files'}</span>
              <Segmented label="Units" value={unit} onChange={setUnit} options={[{value: 'mm', label: 'mm'}, {value: 'in', label: 'in'}, {value: 'm', label: 'm'}]} />
              <p class="hint">STL files carry no units. Most CAD tools write millimetres.</p>
            </div>
          )}
          {hasStep && (
            <div class="field"><span class="field-label">{hasStl ? 'Import STEP files as' : 'Import as'}</span>
              <Segmented label="Import as" value={assembly} onChange={setAssembly} options={[{value: 'assembly', label: 'Sub-assembly'}, {value: 'one', label: 'One part'}]} />
              <p class="hint">{assembly === 'assembly' ? 'One part per solid, with its name, colour and place in the file\'s assembly tree.' : 'Everything in a file as a single part.'}</p>
            </div>
          )}
          <div class="field"><span class="field-label">Place</span>
            <Segmented label="Placement" value={placement} onChange={setPlacement} options={[
              {value: 'beside', label: 'Beside the others'}, {value: 'origin', label: 'Keep file origin'}, {value: 'centre', label: 'Centre at origin'}, {value: 'floor', label: 'On the floor'}
            ]} />
            {!one && placement === 'beside' && <p class="hint">Each file goes next to the ones before it, clear of everything.</p>}
          </div>
          <div class="field"><span class="field-label">Role</span>
            <Segmented label="Role" value={role} onChange={setRole} options={[{value: 'component', label: 'Component'}, {value: 'body', label: 'Body (check against it)'}]} />
          </div>
          <div class="dialog-actions">
            <button type="button" class="btn" onClick={cancelImport}>Cancel</button>
            <button type="button" class="btn btn-primary" data-testid="import-go" data-autofocus onClick={() => runImport({placement, unit, assembly: assembly === 'assembly', role})}>
              <Icon name="upload" /> {one ? 'Import' : `Import ${items.length} files`}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 0..1 through the file, and seconds left (estimated from this machine's reading speed). */
function estimate(it: ImportItem, now: number): {frac: number; left: number | null} {
  if (it.state === 'done') return {frac: 1, left: 0};
  if (it.state !== 'running' || !it.started) return {frac: 0, left: null};
  const soft = (x: number) => (x < 0.9 ? x : 0.9 + 0.1 * (1 - Math.exp(-(x - 0.9) * 6)));
  const mb = it.file.size / 1048576;
  const p = it.progress;
  if (p?.total) return {frac: 0.85 + 0.15 * ((p.done ?? 0) / p.total), left: null};
  if (it.format === 'stl') {
    const expect = 0.3 + 0.25 * mb;
    return {frac: 0.85 * soft((now - it.started) / 1000 / expect), left: null};
  }
  // A file shared out between k readers: about k × 0.85 as fast, after a short split.
  const k = it.parallel ?? 1;
  const read = k > 1 ? readRate.value * mb / (k * 0.85) + 0.05 * mb : readRate.value * mb;
  if (!it.reading) return {frac: 0.06 * soft((now - it.started) / 1000 / STARTUP_S), left: Math.round(STARTUP_S + read)};
  const t = (now - it.reading) / 1000;
  return {frac: 0.06 + 0.79 * soft(t / Math.max(0.3, read)), left: Math.max(0, Math.round(read - t))};
}

function Row({it, now}: {it: ImportItem; now: number}) {
  const {frac, left} = estimate(it, now);
  const secs = it.started ? ((it.ended ?? now) - it.started) / 1000 : 0;
  const name = it.file.name;
  const icon = it.state === 'done' ? 'circle-check' : it.state === 'error' ? 'alert-circle' : it.state === 'cancelled' ? 'circle-x' : it.state === 'waiting' ? 'clock' : 'loader-2';
  return (
    <li class={'import-row is-' + it.state} data-testid="import-row" data-state={it.state} data-file={name}>
      <span class={'import-row-icon' + (it.state === 'running' ? ' spin' : '')} aria-hidden="true"><Icon name={icon} size={16} /></span>
      <div class="import-row-main">
        <div class="import-row-top"><b class="import-row-name" title={name}>{name}</b><span class="muted num">{sizeOf(it.file.size)}</span></div>
        {it.state === 'running' && (
          <div class="progress is-thin" role="progressbar" aria-label={'Importing ' + name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(frac * 100)}>
            <div class="progress-bar" style={{width: `${Math.max(2, frac * 100)}%`}} />
          </div>
        )}
        {it.state === 'error'
          ? <p class="import-row-stage warn" data-testid="import-error">{it.error}</p>
          : (
            <p class="import-row-stage">
              {it.state === 'waiting' && 'Waiting'}
              {it.state === 'cancelled' && 'Cancelled'}
              {it.state === 'done' && <>{it.result} <span class="muted num">· {secs.toFixed(1)} s</span></>}
              {it.state === 'running' && <>
                {it.progress?.stage ?? 'Working'}{it.progress?.parallel ? ` (${it.progress.parallel} at once)` : ''}{it.progress?.total ? ` ${it.progress.done ?? 0} of ${it.progress.total}` : '…'}
                <span class="muted num"> · {left !== null && left >= 2 ? `about ${left} s left` : `${secs.toFixed(0)} s`}</span>
              </>}
            </p>
          )}
      </div>
      <span class="import-row-act">
        {(it.state === 'waiting' || it.state === 'running') && (
          <button type="button" class="icon-btn" data-testid="import-row-cancel" aria-label={'Cancel ' + name} title="Cancel" onClick={() => cancelItem(it.id)}><Icon name="x" size={14} /></button>
        )}
        {(it.state === 'error' || it.state === 'cancelled') && (
          <button type="button" class="icon-btn" data-testid="import-retry" aria-label={'Retry ' + name} title="Retry" onClick={() => retryItem(it.id)}><Icon name="refresh" size={14} /></button>
        )}
      </span>
    </li>
  );
}

function ImportPanel() {
  const b = importBatch.value!;
  const [now, setNow] = useState(performance.now());
  const active = b.items.some(x => x.state === 'running' || x.state === 'waiting');
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(performance.now()), 250);
    return () => clearInterval(t);
  }, [active]);
  const n = b.items.length;
  const done = b.items.filter(x => x.state === 'done').length;
  const failed = b.items.filter(x => x.state === 'error').length;
  const weights = b.items.filter(x => x.state !== 'cancelled');
  const totalBytes = weights.reduce((t, x) => t + x.file.size + 65536, 0) || 1;
  const overall = weights.reduce((t, x) => t + estimate(x, now).frac * (x.file.size + 65536), 0) / totalBytes;
  const head = active
    ? (n === 1 ? `Importing ${b.items[0].file.name}` : `Importing ${n} files${done ? ` · ${done} done` : ''}`)
    : failed ? `${failed} of ${n} ${n === 1 ? 'file' : 'files'} could not be imported` : `Imported ${done} of ${n}`;
  const step = b.items.some(x => x.format === 'step' && x.state === 'running' && !x.reading);
  return (
    <section class={'import-panel' + (b.folded ? ' is-folded' : '')} role="region" aria-label="Imports" data-testid="import-dialog">
      <header class="import-panel-head">
        <span class="import-panel-icon" aria-hidden="true"><Icon name={active ? 'upload' : failed ? 'alert-triangle' : 'circle-check'} size={15} /></span>
        <h2 class="import-panel-title" aria-live="polite" title={head}>{head}</h2>
        <button type="button" class="icon-btn" aria-label={b.folded ? 'Show the files' : 'Hide the files'} title={b.folded ? 'Show' : 'Hide'} aria-expanded={!b.folded} onClick={() => foldImport(!b.folded)}>
          <Icon name={b.folded ? 'chevron-up' : 'chevron-down'} size={15} />
        </button>
        <button type="button" class="icon-btn" aria-label={active ? 'Cancel import' : 'Close'} title={active ? 'Cancel what is left' : 'Close'} onClick={active ? cancelImport : closeImport}>
          <Icon name="x" size={15} />
        </button>
      </header>
      <div class="import-panel-body" data-testid="import-progress" aria-live="polite">
        {active && (b.folded || n > 1) && (
          <div class="progress is-thin import-overall" role="progressbar" aria-label="All files" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(overall * 100)}>
            <div class="progress-bar" style={{width: `${Math.max(2, overall * 100)}%`}} />
          </div>
        )}
        {!b.folded && <ul class="import-rows">{b.items.map(it => <Row key={it.id} it={it} now={now} />)}</ul>}
        {!b.folded && step && <p class="hint import-panel-hint">The STEP reader starts the first time (a few seconds). You can keep working while files come in.</p>}
        <div class="import-panel-foot">
          {active
            ? <button type="button" class="btn btn-plain" data-testid="import-cancel" onClick={cancelImport}>{n > 1 ? 'Cancel all' : 'Cancel'}</button>
            : <>
              {failed > 0 && <button type="button" class="btn btn-plain" data-testid="import-retry-all" onClick={() => b.items.filter(x => x.state === 'error').forEach(x => retryItem(x.id))}>Retry {failed > 1 ? 'all' : ''}</button>}
              <button type="button" class="btn" data-testid="import-close" onClick={closeImport}>Close</button>
            </>}
        </div>
      </div>
    </section>
  );
}
