// Snapshot: a preview of exactly what is copied or downloaded (the view as it is now), its options,
// and the actions: copy to the clipboard, download a PNG, or a PNG of every variant from this view.
import {signal} from '@preact/signals';
import {useEffect, useRef, useState} from 'preact/hooks';
import {project, prefs} from '../app/store';
import {Icon, Segmented, useDialog} from './components';
import {captionNow, captureView, copyView, downloadEachVariant, downloadView, setSnapOptions, snapOptions, snapping, viewText} from './snapshot';
import {vpRef} from './viewportRef';

export const snapshotOpen = signal(false);

export function SnapshotDialog() {
  if (!snapshotOpen.value) return null;
  return <SnapshotBody />;
}

function SnapshotBody() {
  const o = {...snapOptions(), ...prefs.value.snapshot};
  const [preview, setPreview] = useState<{url: string; w: number; h: number; view: string} | null>(null);
  const [busy, setBusy] = useState(false);
  const ctl = useRef<AbortController | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const close = () => { ctl.current?.abort(); snapshotOpen.value = false; };
  useDialog(ref, close);
  const key = JSON.stringify(o);
  useEffect(() => {
    const vp = vpRef.current;
    if (!vp || busy) return;
    const c = captureView(vp, o, captionNow(vp));
    setPreview({url: c.toDataURL('image/png'), w: c.width, h: c.height, view: viewText(vp)});
  }, [key, busy]);
  const n = project.value.variants.length;
  const run = async (fn: (s?: AbortSignal) => Promise<unknown>) => {
    const c = new AbortController();
    ctl.current = c;
    setBusy(true);
    try { await fn(c.signal); } catch (e) { if ((e as Error)?.name !== 'AbortError') throw e; } finally { ctl.current = null; setBusy(false); }
  };
  const sn = snapping.value;
  return (
    <div class="scrim" onClick={() => !busy && close()}>
      <div class="dialog snapshot-dialog" ref={ref} role="dialog" aria-modal="true" aria-label="Snapshot of the view" data-testid="snapshot-dialog" onClick={e => e.stopPropagation()}>
        <div class="dialog-head">
          <h2><Icon name="camera" /> Snapshot of this view</h2>
          <button type="button" class="icon-btn" aria-label="Close" onClick={close}><Icon name="x" /></button>
        </div>
        <div class={'snap-preview' + (o.bg === 'transparent' ? ' is-transparent' : '')}>
          {preview ? <img src={preview.url} alt="What is copied or downloaded" data-testid="snap-preview" /> : <div class="snap-wait" />}
        </div>
        <p class="hint snap-meta" data-testid="snap-meta">{preview ? `${preview.w} × ${preview.h} px · ${preview.view} · ` : ''}exactly as the view shows it now, at twice the screen resolution, without the selection or the move handle.</p>
        <div class="snap-opts">
          <label><input type="checkbox" checked={o.caption} data-testid="snap-caption" onChange={() => setSnapOptions({caption: !o.caption})} /> Caption (project, config, view, size, date)</label>
          <label><input type="checkbox" checked={o.axes} data-testid="snap-axes" onChange={() => setSnapOptions({axes: !o.axes})} /> Axes</label>
          <label><input type="checkbox" checked={o.grid} data-testid="snap-grid" onChange={() => setSnapOptions({grid: !o.grid})} /> Floor grid</label>
          <span class="snap-bg">Background <Segmented<'white' | 'transparent'> label="Background" value={o.bg} onChange={bg => setSnapOptions({bg})}
            options={[{value: 'white', label: 'White'}, {value: 'transparent', label: 'Transparent'}]} /></span>
        </div>
        {sn && <div class="import-run" aria-live="polite" data-testid="snap-progress">
          <div class="progress"><div class="progress-bar" style={{width: `${((sn.done + 0.5) / sn.total) * 100}%`}} /></div>
          <p><span class="spin"><Icon name="loader-2" size={14} /></span> Picturing {sn.name} ({sn.done + 1} of {sn.total}): its body is built first…</p>
        </div>}
        <div class="dialog-actions">
          <span class="hint">Ctrl/Cmd+C in the view copies it straight away.</span>
          {busy
            ? <button type="button" class="btn" onClick={() => ctl.current?.abort()}>Cancel</button>
            : <>
                <button type="button" class="btn" data-testid="snap-each" disabled={busy} onClick={() => run(downloadEachVariant)}
                  title="Each config is shown in turn from this same view and pictured once its body is ready">
                  <Icon name="file-zip" /> {n > 1 ? `Every config (${n} PNGs)` : 'PNG'}</button>
                <button type="button" class="btn" data-testid="snap-download" onClick={() => run(downloadView)}><Icon name="download" /> Download PNG</button>
                <button type="button" class="btn btn-primary" data-testid="snap-copy" data-autofocus onClick={() => run(async () => { if (await copyView()) close(); })}>
                  <Icon name="clipboard-copy" /> Copy to clipboard</button>
              </>}
        </div>
      </div>
    </div>
  );
}
