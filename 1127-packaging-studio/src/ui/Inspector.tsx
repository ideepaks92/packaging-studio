// Right panel: properties of the selected part, or project settings when nothing is selected.
import type {Assembly, Keepout, Part, Vec3} from '../app/types';
import {
  commit, displayParts, duplicateParts, hideParts, metrics, outsideIds, parts, prefs, project,
  selectedParts, setFit, setRole, updatePart, keepCandidate, kindOf, mainBody, showBodyType, type BodyKind,
  activeVariant, setVariantClearance, settingsNow, toggleLock, deletePreview, asmIndex, renameAssembly, setRigid, ungroup, selectedAssembly, selectAssembly, unitsNow, selectionWholes
} from '../app/store';
import {asmPath} from '../app/assemblies';
import {useEffect} from 'preact/hooks';
import {ReviewPanel} from './Review';
import {reviewCount, sideTab} from './reviewState';
import {deleteWithFeedback, makeSubAssembly, mergeAssembly} from './partActions';
import {DEFAULT_KEEPOUT, keepoutSides} from '../app/rules';
import {checks, clearanceWarnings} from '../app/checksState';
import {pickIssue} from './Issues';
import {bodyStats, deriving} from '../app/derive';
import {assetErrors} from '../app/library';
import {COMPONENT_COLORS} from '../app/sample';
import {FITTABLE} from '../app/layout';
import {PairClearance, PairRuleList} from './PairClearance';

const nameOf = (id: string) => displayParts.value.find(p => p.id === id)?.name ?? 'another part';
import {GENERATED, SHAPES, localSize, shapeVolume} from '../shapes/library';
import {Icon, NumberField, Section, Segmented, fmt} from './components';

const AXES = ['X', 'Y', 'Z'] as const;

/** Keep angles in (-180, 180]. */
const wrapDegrees = (v: number) => {
  const a = ((v % 360) + 360) % 360;
  return a > 180 ? a - 360 : a;
};

function formatVolume(mm3: number) {
  const cm3 = mm3 / 1000;
  return cm3 >= 1000 ? `${fmt(cm3 / 1000, 3)} L` : `${fmt(cm3, 1)} cm³`;
}

function SizeRow({label, size}: {label: string; size: Vec3 | null}) {
  return (
    <div class="kv">
      <span>{label}</span>
      <span class="num">{size ? size.map(v => fmt(v, 1)).join(' × ') : '—'} <small>mm</small></span>
    </div>
  );
}

function PartInspector({part}: {part: Part}) {
  const def = SHAPES[part.shape.type];
  const problems = def.problems(part.shape.params);
  const box = metrics.value.boxes[part.id];
  const world: Vec3 | null = box ? [0, 1, 2].map(i => box.max[i] - box.min[i]) as Vec3 : null;
  const s = settingsNow.value;
  const isBody = part.role === 'body';
  const canFit = FITTABLE.has(part.shape.type);
  const mine = checks.value.issues.filter(i => i.a === part.id || i.b === part.id);
  const fitted = isBody && canFit && !!part.fit && part.fit !== 'off';
  const closest = clearanceWarnings.value.filter(c => c.a === part.id || c.b === part.id);
  const gen = GENERATED.has(part.shape.type);
  const stats = bodyStats(part, box);
  // Repeated edits to the same field within 1.5 s merge into one undo step. Component edits push neighbours.
  const edit = (label: string, key: string, dir?: Vec3 | null) => (fn: (p: Part) => void) =>
    updatePart(part.id, label, fn, `${part.id}:${key}`, isBody ? undefined : {push: {id: part.id, dir, from: part.position}});
  return (
    <>
      <div class="insp-title">
        <span class="swatch lg" style={{background: part.color}} />
        <input class="title-input" value={part.name} aria-label="Name" data-testid="insp-name"
          onChange={e => {
            const v = (e.target as HTMLInputElement).value.trim();
            if (v && v !== part.name) updatePart(part.id, 'rename part', p => { p.name = v; });
          }}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
        <button type="button" class={'icon-btn' + (part.locked ? ' is-active' : '')} aria-pressed={!!part.locked} data-testid="insp-lock"
          aria-label={part.locked ? 'Unlock' : 'Lock'} title={part.locked ? 'Unlock (L)' : 'Lock: can\'t be moved by hand or pushed (L)'}
          onClick={() => toggleLock([part.id])}><Icon name={part.locked ? 'lock' : 'lock-open'} /></button>
      </div>
      <div class="insp-sub"><Icon name={def.icon} size={14} /> {def.label}{part.locked && <span class="locked-tag"><Icon name="lock" size={12} /> locked</span>}</div>
      {part.assembly && <AssemblyPath part={part} />}
      {mine.length > 0 && (
        <div class="insp-issues" data-testid="insp-issues">
          {mine.slice(0, 4).map(i => (
            <button key={i.id} type="button" class={'issue-chip is-' + i.severity} onClick={() => pickIssue(i)} title="Show in the view">
              <Icon name="alert-triangle" size={13} /> {i.text}
            </button>
          ))}
        </div>
      )}

      {isBody && kindOf(part) && (part.group || mainBody.value?.id === part.id) && (
        <Section title="Body type">
          <div data-testid="insp-body-type">
            <Segmented label="Body type" value={kindOf(part)!} onChange={(k: BodyKind) => showBodyType(k)}
              options={[{value: 'box', label: 'Box'}, {value: 'wrap', label: 'Shrink wrap'}, {value: 'organic', label: 'Organic'}, {value: 'pebble', label: 'Pebble'}]} />
          </div>
          <p class="hint">{part.group
            ? 'Switches the housing between the body options. The same switch is at the top of the view.'
            : 'Builds the other types alongside this one so you can compare, then keep one.'}</p>
        </Section>
      )}

      {gen && <GeneratedSection part={part} />}

      {!gen && <Section title="Role">
        <Segmented label="Role" value={part.role} onChange={r => setRole(part.id, r)}
          options={[{value: 'component', label: 'Component'}, {value: 'body', label: 'Body'}]} />
        <p class="hint">{isBody
          ? 'Outer volume, shown see-through.'
          : `Sits inside the body. Moving or resizing it pushes neighbours to keep ${fmt(s.clearance)} mm clearance.`}</p>
        {closest.length > 0 && (
          <p class="warn" data-testid="part-conflict"><Icon name="alert-triangle" size={14} />
            {closest.length === 1 ? 'Closer than' : `${closest.length} parts closer than`} {fmt(s.clearance)} mm
            {closest.length === 1 ? ` to ${nameOf(closest[0].a === part.id ? closest[0].b : closest[0].a)} (${fmt(Math.max(0, closest[0].gap), 1)} mm)` : ''}.
          </p>
        )}
      </Section>}

      {!isBody && <ComponentRules part={part} />}

      {isBody && <BodyRules part={part} />}

      {isBody && !gen && (
        <Section title="Fit to components">
          {canFit ? (
            <>
              <Segmented label="Fit mode" value={part.fit ?? 'off'} onChange={m => setFit(part.id, m)}
                options={[{value: 'fit', label: 'Fit'}, {value: 'grow', label: 'Grow only'}, {value: 'off', label: 'Off'}]} />
              <p class="hint">{part.fit === 'fit'
                ? `Wraps ${part.encloses ? 'its components' : 'all components'} with their clearance (${fmt(s.clearance)} mm unless set per part) and a ${fmt(s.wall)} mm wall, growing and shrinking as they move.${part.shape.type === 'cone' ? ' The top-to-base ratio is kept.' : ''}`
                : part.fit === 'grow'
                  ? 'Grows to keep every component inside, but never shrinks.'
                  : 'Sized by hand.'}</p>
            </>
          ) : <p class="hint">Fitting supports cuboid, cube, cylinder, sphere and cone bodies.</p>}
          {!fitted && outsideIds.value.length > 0 && (
            <p class="warn" data-testid="body-outside"><Icon name="alert-triangle" size={14} />
              <span>{outsideIds.value.length} component{outsideIds.value.length > 1 ? 's stick' : ' sticks'} out of the body.</span>
              {canFit && <button type="button" class="link warn-action" onClick={() => setFit(part.id, 'fit')}>Fit body</button>}
            </p>
          )}
        </Section>
      )}

      {!gen && <Section title="Dimensions">
        {part.shape.type === 'mesh' ? (
          <p class="hint">Imported at its real size. Its box is used for clearance and pushing.</p>
        ) : fitted ? (
          def.params.filter(d => d.key !== 'r' && !d.hidden).map(d => (
            <div key={d.key} class="kv"><span>{d.label}</span><span class="num" data-testid={`param-${d.key}`}>{fmt(part.shape.params[d.key], 1)} <small>mm</small></span></div>
          ))
        ) : (
          <div class="grid-2">
            {def.params.map(d => (
              <NumberField key={d.key} label={d.label} value={part.shape.params[d.key]} min={d.min} step={d.step ?? 1}
                testId={`param-${d.key}`}
                onChange={v => edit('change ' + d.label.toLowerCase(), d.key)(p => { p.shape.params[d.key] = v; })} />
            ))}
          </div>
        )}
        {fitted && part.shape.type === 'cuboid' && (
          <div class="grid-2" style={{marginTop: '8px'}}>
            <NumberField label="Edge radius" value={part.shape.params.r} min={0} step={0.5} testId="param-r"
              onChange={v => edit('change edge radius', 'r')(p => { p.shape.params.r = v; })} />
          </div>
        )}
        {problems.map(m => <p key={m} class="warn"><Icon name="alert-triangle" size={14} /> {m}</p>)}
      </Section>}

      <Section title="Position" aside={!fitted &&
        <button type="button" class="link" title="Move the part so its lowest point sits on Z = 0"
          onClick={() => box && edit('drop to floor', 'drop', [0, 0, -1])(p => { p.position[2] = Math.round((p.position[2] - box.min[2]) * 1000) / 1000; })}>
          Drop to floor
        </button>}>
        {fitted ? (
          <div class="kv"><span>Centre X, Y, Z</span><span class="num">{part.position.map(v => fmt(v, 1)).join(', ')} <small>mm</small></span></div>
        ) : (
          <div class="grid-3">
            {AXES.map((a, i) => (
              <NumberField key={a} label={a} compact value={part.position[i]} testId={`pos-${a.toLowerCase()}`}
                onChange={v => {
                  const dir: Vec3 = [0, 0, 0];
                  dir[i] = Math.sign(v - part.position[i]);
                  edit('move part', 'pos' + a, dir)(p => { p.position[i] = v; });
                }} />
            ))}
          </div>
        )}
      </Section>

      {!fitted && (
        <Section title="Rotation">
          <div class="grid-3">
            {AXES.map((a, i) => (
              <NumberField key={a} label={a} compact unit="°" step={15} value={part.rotation[i]} testId={`rot-${a.toLowerCase()}`}
                onChange={v => edit('rotate part', 'rot' + a)(p => { p.rotation[i] = wrapDegrees(v); })} />
            ))}
          </div>
        </Section>
      )}

      <Section title="Size">
        {!gen && <SizeRow label="Own X × Y × Z" size={localSize(part.shape)} />}
        <SizeRow label="World X × Y × Z" size={gen ? stats.size : world} />
        <div class="kv"><span>Volume</span><span class="num" data-testid="insp-volume">{stats.volume != null && Number.isFinite(stats.volume) ? formatVolume(stats.volume) : '…'}</span></div>
      </Section>

      {part.source?.kind === 'step.parts' && (
        <Section title="Source">
          <div class="kv"><span>Library</span><span>step.parts</span></div>
          <div class="kv"><span>Part</span><span class="src-id" title={part.source.id}>{part.source.id}</span></div>
          {assetErrors.value[part.shape.asset ?? ''] && <p class="warn"><Icon name="alert-triangle" size={14} /> Mesh not loaded ({assetErrors.value[part.shape.asset ?? '']}). Showing its box.</p>}
          <div class="src-links">
            {part.source.pageUrl && <a href={part.source.pageUrl} target="_blank" rel="noopener noreferrer"><Icon name="external-link" size={13} /> Part page</a>}
            <a href={part.source.stepUrl} target="_blank" rel="noopener noreferrer" data-testid="step-link"><Icon name="download" size={13} /> STEP file</a>
          </div>
        </Section>
      )}
      {part.source?.kind === 'file' && (
        <Section title="Source">
          <div class="kv"><span>File</span><span class="src-id" title={part.source.fileName} data-testid="src-file">{part.source.fileName}</span></div>
          <div class="kv"><span>Format</span><span>{part.source.format.toUpperCase()}{part.source.unit ? ` · imported in ${part.source.unit}` : ''}{part.source.index !== undefined ? ` · solid ${part.source.index + 1}` : ''}</span></div>
          {assetErrors.value[part.shape.asset ?? ''] && <p class="warn"><Icon name="alert-triangle" size={14} /> {assetErrors.value[part.shape.asset ?? '']}. Showing its box.</p>}
          <p class="hint">{part.source.format === 'step' ? 'The original STEP solid is used for export.' : 'Exported as a faceted solid (STEP) or as its mesh.'}</p>
        </Section>
      )}

      <Section title="Color">
        <div class="colors">
          {COMPONENT_COLORS.concat('#a9bccf', '#3f4a5a').map(c => (
            <button key={c} type="button" class={'chip' + (c.toLowerCase() === part.color.toLowerCase() ? ' is-on' : '')}
              style={{background: c}} aria-label={'Color ' + c} onClick={() => updatePart(part.id, 'change color', p => { p.color = c; })} />
          ))}
          <label class="chip chip-custom" title="Custom color">
            <input type="color" value={part.color} aria-label="Custom color"
              onInput={e => updatePart(part.id, 'change color', p => { p.color = (e.target as HTMLInputElement).value; }, part.id + ':color')} />
          </label>
        </div>
      </Section>

      <div class="insp-actions">
        <button type="button" class="btn" onClick={() => duplicateParts([part.id])} title="Duplicate (Ctrl/Cmd+D)"><Icon name="copy" /> Duplicate</button>
        <button type="button" class="btn" onClick={() => hideParts([part.id])} title="Hide (H)"><Icon name="eye-off" /> Hide</button>
        <DeleteButton ids={[part.id]} />
      </div>
    </>
  );
}

const SIDE_LABELS = ['+X', '−X', '+Y', '−Y', '+Z', '−Z'];

/** Component clearance override and keep-out volume. */
function ComponentRules({part}: {part: Part}) {
  const s = settingsNow.value;
  const own = part.clearance !== undefined;
  const k = part.keepout;
  const setK = (label: string, fn: (k: Keepout) => void, key: string) =>
    updatePart(part.id, label, p => { const next = structuredClone(p.keepout ?? DEFAULT_KEEPOUT); fn(next); p.keepout = next; }, `${part.id}:ko:${key}`, {push: {id: part.id}});
  const follow = part.shape.type !== 'mesh';
  return (
    <>
      <Section title="Clearance">
        <label class="check">
          <input type="checkbox" checked={own} data-testid="own-clearance"
            onChange={() => updatePart(part.id, own ? 'use default clearance' : 'set part clearance', p => { if (own) delete p.clearance; else p.clearance = s.clearance; }, undefined, {push: {id: part.id}})} />
          Own clearance for this part
        </label>
        {own ? (
          <div class="grid-2">
            <NumberField label="Clearance" value={part.clearance!} min={0} step={0.5} testId="part-clearance"
              onChange={v => updatePart(part.id, 'change part clearance', p => { p.clearance = Math.max(0, v); }, `${part.id}:clr`, {push: {id: part.id}})} />
          </div>
        ) : <p class="hint">Uses {fmt(s.clearance)} mm ({activeVariant.value.clearance !== undefined ? 'this config' : 'the project'}). Between two parts the larger clearance applies, unless a gap is set between them.</p>}
        <PairRuleList ids={[part.id]} self={'p:' + part.id} />
        <p class="hint">To set the gap to particular parts (or let them touch), select them together and use <b>Clearance between these</b>.</p>
      </Section>
      <Section title="Keep-out" aside={k && <button type="button" class="link" data-testid="keepout-remove" onClick={() => updatePart(part.id, 'remove keep-out', p => { delete p.keepout; })}>Remove</button>}>
        {!k ? (
          <>
            <p class="hint">Space kept free around the part, for connector access, airflow, a cable bend or a finger reach. Counts in fitting, pushing and the checks.</p>
            <button type="button" class="btn" data-testid="keepout-add" onClick={() => setK('add keep-out', () => {}, 'add')}><Icon name="plus" /> Add keep-out</button>
          </>
        ) : (
          <div data-testid="keepout">
            <Segmented label="Keep-out mode" value={k.mode} onChange={m => setK('change keep-out', x => { x.mode = m; if (m === 'sides') x.shape = 'box'; if (m === 'sides' && x.sides.every(v => !v)) x.sides = [x.all, x.all, x.all, x.all, x.all, x.all]; }, 'mode')}
              options={[{value: 'uniform', label: 'All round'}, {value: 'sides', label: 'Per side'}]} />
            {k.mode === 'uniform' ? (
              <div class="grid-2" style={{marginTop: '8px'}}>
                <NumberField label="Offset" value={k.all} min={0} step={1} testId="keepout-all" onChange={v => setK('change keep-out', x => { x.all = Math.max(0, v); }, 'all')} />
              </div>
            ) : (
              <div class="grid-3" style={{marginTop: '8px'}}>
                {keepoutSides(k).map((v, i) => (
                  <NumberField key={i} label={SIDE_LABELS[i]} compact value={v} min={0} step={1} testId={'keepout-side-' + i}
                    onChange={x => setK('change keep-out', y => { y.sides[i] = Math.max(0, x); }, 'side' + i)} />
                ))}
              </div>
            )}
            {k.mode === 'uniform' && follow && (
              <div style={{marginTop: '8px'}}>
                <Segmented label="Keep-out shape" value={k.shape} onChange={sh => setK('change keep-out', x => { x.shape = sh; }, 'shape')}
                  options={[{value: 'box', label: 'Box'}, {value: 'follow', label: 'Follow shape'}]} />
              </div>
            )}
            <p class="hint">{k.mode === 'sides' ? 'Sides are in the part\'s own frame and turn with it.' : k.shape === 'follow' ? 'An offset of the part\'s own shape.' : 'A box around the part\'s bounds.'} Shown hatched; red when another part is inside it.</p>
          </div>
        )}
      </Section>
    </>
  );
}

/** Body options: solid or hollow, and which components it encloses. */
function BodyRules({part}: {part: Part}) {
  const comps = parts.value.filter(p => p.role === 'component');
  const all = !part.encloses;
  const set = new Set(part.encloses ?? comps.map(c => c.id));
  const hollowable = ['cube', 'cuboid', 'sphere', 'cylinder', 'cone', 'organic', 'pebble', 'wrap'].includes(part.shape.type);
  return (
    <Section title="Body">
      {hollowable && (
        <>
          <Segmented label="Solid or hollow" value={part.hollow ? 'hollow' : 'solid'} onChange={v => updatePart(part.id, v === 'hollow' ? 'make body hollow' : 'make body solid', p => { if (v === 'hollow') p.hollow = true; else delete p.hollow; })}
            options={[{value: 'solid', label: 'Solid'}, {value: 'hollow', label: 'Hollow'}]} />
          <p class="hint">{part.hollow ? `Shelled inward by the ${fmt(settingsNow.value.wall)} mm wall. Use a section cut to see inside.` : 'Exported as one solid block.'}</p>
        </>
      )}
      <div class="field" data-testid="encloses">
        <span class="field-label">Encloses</span>
        <label class="check"><input type="checkbox" checked={all} data-testid="encloses-all"
          onChange={() => updatePart(part.id, 'change enclosed parts', p => { if (all) p.encloses = comps.map(c => c.id); else delete p.encloses; })} /> All components</label>
        {!all && (
          <div class="enc-list">
            {comps.map(c => (
              <label key={c.id} class="check"><input type="checkbox" checked={set.has(c.id)} data-testid="encloses-item"
                onChange={() => updatePart(part.id, 'change enclosed parts', p => {
                  const next = new Set(p.encloses ?? []);
                  if (next.has(c.id)) next.delete(c.id); else next.add(c.id);
                  p.encloses = comps.map(x => x.id).filter(id => next.has(id));
                })} /> <span class="swatch" style={{background: c.color}} /> {c.name}</label>
            ))}
          </div>
        )}
      </div>
    </Section>
  );
}

/** Organic, shrink wrap and pebble bodies: their one setting, and how well the surface turned out. */
function GeneratedSection({part}: {part: Part}) {
  const s = settingsNow.value;
  const st = bodyStats(part);
  const type = part.shape.type as 'organic' | 'wrap' | 'pebble';
  const organic = type === 'organic';
  const def = SHAPES[part.shape.type].params[0];
  const busy = deriving.value.includes(part.id);
  const gap = `${fmt(s.clearance)} mm clearance and a ${fmt(s.wall)} mm wall`;
  return (
    <Section title={{organic: 'Organic body', wrap: 'Shrink wrap body', pebble: 'Pebble body'}[type]}>
      <p class="hint">{{
        organic: `Follows each component with ${gap}, blending between neighbours.`,
        wrap: `Drawn tight over the components like a film, with ${gap}: it runs straight from part to part and steps in only where a hollow is wider than twice the span.`,
        pebble: `A smooth, rounded form around all components, at least ${fmt(s.clearance)} mm clearance plus a ${fmt(s.wall)} mm wall.`
      }[type]}</p>
      <div class="grid-2 gen-field">
        <NumberField label={def.label} value={part.shape.params[def.key]} min={def.min} max={def.max} step={def.step ?? 1} unit={def.unit}
          testId={`param-${def.key}`}
          onChange={v => updatePart(part.id, 'change ' + def.label.toLowerCase(), p => { p.shape.params[def.key] = Math.min(def.max ?? Infinity, Math.max(def.min, v)); }, `${part.id}:${def.key}`)} />
      </div>
      <p class="hint">{{
        organic: 'More blend fills the gaps between parts with smoother bridges.',
        wrap: 'More span bridges wider hollows: flatter, calmer faces, a little more volume.',
        pebble: 'More softness gives a rounder, simpler form.'
      }[type]}</p>
      <div class="kv"><span>Inner clearance</span><span class="num" data-testid="insp-gap">{st.minGap !== undefined ? `≥ ${fmt(Math.max(0, st.minGap - s.wall), 1)} mm` : busy ? 'building…' : '—'}</span></div>
      {st.ok === false && <p class="warn"><Icon name="alert-triangle" size={14} /> Could not keep every part inside this form. Try more {{organic: 'blend', wrap: 'span', pebble: 'softness'}[type]}.</p>}
      {st.ok && (st.fallback ?? 0) > 0 && <p class="hint" data-testid="insp-fallback">{(st.fallback ?? 0) >= 3
        ? `These parts overlap in a way the ${organic ? 'organic' : 'shrink wrap'} form cannot follow, so it is shown as a ${type === 'wrap' && st.fallback === 2 ? 'smoother organic' : 'pebble'} form.`
        : 'Loosened slightly where parts overlap, so every part stays inside.'}</p>}
      {part.group && <button type="button" class="btn btn-primary gen-keep" data-testid="insp-keep" onClick={() => keepCandidate(part.id)}>
        <Icon name="check" size={15} /> Keep this option</button>}
    </Section>
  );
}

/** Delete, previewing the result while the pointer (or focus) is on it. */
function DeleteButton({ids, label}: {ids: string[]; label?: string}) {
  const on = () => { deletePreview.value = ids; };
  const off = () => { if (deletePreview.value === ids || deletePreview.value?.join() === ids.join()) deletePreview.value = null; };
  useEffect(() => off, [ids.join()]);
  return (
    <button type="button" class="btn btn-danger" data-testid="insp-delete" title="Delete (Delete) · point at it to preview"
      onPointerEnter={on} onPointerLeave={off} onFocus={on} onBlur={off}
      onClick={() => { deletePreview.value = null; deleteWithFeedback(ids); }}>
      <Icon name="trash" /> {label ?? 'Delete'}
    </button>
  );
}

/** Where a part sits: its assemblies (each one picks that level), and how it moves. */
function AssemblyPath({part}: {part: Part}) {
  const path = asmPath(part.assembly!, asmIndex.value);
  if (!path.length) return null;
  const rigid = unitsNow.value.has(part.id);
  return (
    <div class="insp-path" data-testid="insp-asm-path">
      <p class="crumbs"><span>In</span>
        {path.map((a, i) => (
          <span key={a.id}>{i > 0 && <span class="crumb-sep" aria-hidden="true">›</span>}
            <button type="button" class="link crumb" data-testid="insp-asm-crumb" title={`Select ${a.name} (the whole assembly moves)`}
              onClick={() => selectAssembly(a.id)}>{a.name}</button></span>
        ))}
      </p>
      {rigid && <p class="hint" data-testid="insp-moved">{part.moved
        ? <>Moved on its own: its gaps to the rest of {path[0].name} are checked now.</>
        : <>Picked on its own, it moves on its own. To move the whole assembly, pick it above, double-click the part in the view, or click it in the list.</>}</p>}
    </div>
  );
}

/** A whole assembly is selected: its name, size, how it moves, and group actions. */
function AssemblyInspector({asm, list}: {asm: Assembly; list: Part[]}) {
  const ids = list.map(p => p.id);
  const boxes = list.map(p => metrics.value.boxes[p.id]).filter(Boolean);
  const size: Vec3 | null = boxes.length
    ? [0, 1, 2].map(i => Math.max(...boxes.map(b => b.max[i])) - Math.min(...boxes.map(b => b.min[i]))) as Vec3
    : null;
  const idx = asmIndex.value;
  const subs = (idx.childAsm.get(asm.id) ?? []).length;
  return (
    <>
      <div class="insp-title" data-testid="asm-inspector">
        <h2><Icon name="box-multiple" /> {asm.name}</h2>
      </div>
      <p class="hint">{list.length} parts{subs ? ` in ${subs} sub-assembl${subs > 1 ? 'ies' : 'y'}` : ''}{asm.fileName ? ` · from ${asm.fileName}` : ''}</p>
      <Section title="Sub-assembly">
        <label class="field"><span class="field-label">Name</span>
          <span class="field-box"><input type="text" value={asm.name} data-testid="asm-name" aria-label="Sub-assembly name"
            onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
            onBlur={e => renameAssembly(asm.id, (e.target as HTMLInputElement).value)} /></span></label>
        <label class="check"><input type="checkbox" checked={asm.rigid !== false} data-testid="asm-rigid"
          onChange={() => setRigid(asm.id, asm.rigid === false)} /> Move as one</label>
        <p class="hint">{asm.rigid === false
          ? 'Its parts move, get pushed and are checked one by one.'
          : 'Its parts move and get pushed together, and the gaps between them are not checked (they were designed together).'}</p>
      </Section>
      {asm.rigid === false && <PairClearance />}
      <PairRuleList ids={ids} self={'a:' + asm.id} />
      <Section title="Combined size">
        <SizeRow label="World X × Y × Z" size={size} />
        <div class="kv"><span>Total volume</span><span class="num">{formatVolume(list.reduce((s, p) => s + shapeVolume(p.shape), 0))}</span></div>
      </Section>
      <div class="insp-actions">
        <button type="button" class="btn" onClick={() => duplicateParts(ids)}><Icon name="copy" /> Duplicate</button>
        <button type="button" class="btn" onClick={() => hideParts(ids)}><Icon name="eye-off" /> Hide</button>
        <button type="button" class="btn" data-testid="asm-ungroup" onClick={() => ungroup(asm.id)} title="Ctrl/Cmd+Shift+G"><Icon name="arrows-split" /> Ungroup</button>
        <button type="button" class="btn" data-testid="asm-merge" onClick={() => void mergeAssembly(asm.id)}><Icon name="package" /> Merge</button>
        <DeleteButton ids={ids} />
      </div>
    </>
  );
}

function MultiInspector({list}: {list: Part[]}) {
  const ids = list.map(p => p.id);
  const boxes = list.map(p => metrics.value.boxes[p.id]).filter(Boolean);
  const size: Vec3 | null = boxes.length
    ? [0, 1, 2].map(i => Math.max(...boxes.map(b => b.max[i])) - Math.min(...boxes.map(b => b.min[i]))) as Vec3
    : null;
  return (
    <>
      <div class="insp-title"><h2>{list.length} parts selected</h2></div>
      <PairClearance />
      <Section title="Combined size">
        <SizeRow label="World X × Y × Z" size={size} />
        <div class="kv"><span>Total volume</span><span class="num">{formatVolume(list.reduce((s, p) => s + shapeVolume(p.shape), 0))}</span></div>
      </Section>
      <p class="hint">Drag the handle to move or turn them together (about the centre of their bounds). Locked parts stay put.</p>
      <div class="insp-actions">
        <button type="button" class="btn" data-testid="multi-lock" onClick={() => toggleLock(ids)}><Icon name={list.every(p => p.locked) ? 'lock-open' : 'lock'} /> {list.every(p => p.locked) ? 'Unlock' : 'Lock'}</button>
        <button type="button" class="btn" onClick={() => duplicateParts(ids)}><Icon name="copy" /> Duplicate</button>
        <button type="button" class="btn" onClick={() => hideParts(ids)}><Icon name="eye-off" /> Hide</button>
        {selectionWholes.value.length >= 2 && <button type="button" class="btn" data-testid="multi-group" onClick={() => makeSubAssembly(ids)} title="Make sub-assembly: they move together (Ctrl/Cmd+G)"><Icon name="box-multiple" /> Make sub-assembly</button>}
        <DeleteButton ids={ids} />
      </div>
    </>
  );
}

function ProjectInspector() {
  const p = project.value;
  const s = p.settings;
  return (
    <>
      <div class="insp-title"><h2>Project</h2></div>
      <Section title="Defaults">
        <div class="grid-2">
          <NumberField label="Wall thickness" value={s.wall} min={0} step={0.5} testId="set-wall"
            onChange={v => commit('change wall thickness', d => { d.settings.wall = v; }, 'settings:wall')} />
          <NumberField label="Clearance" value={s.clearance} min={0} step={0.5} testId="set-clearance"
            onChange={v => commit('change clearance', d => { d.settings.clearance = v; }, 'settings:clearance')} />
        </div>
        <p class="hint">Fitted bodies add clearance and wall around the components. Moving or resizing a component pushes its neighbours to keep the clearance. A config or a component can override the clearance.</p>
        <div class="grid-2">
          <NumberField label={`Clearance in ${activeVariant.value.name}`} value={activeVariant.value.clearance ?? s.clearance} min={0} step={0.5} testId="set-variant-clearance"
            onChange={v => setVariantClearance(activeVariant.value.id, v === s.clearance ? undefined : v)} />
        </div>
        {activeVariant.value.clearance !== undefined && <p class="hint">This config uses {fmt(activeVariant.value.clearance)} mm. <button type="button" class="link" onClick={() => setVariantClearance(activeVariant.value.id, undefined)}>Use the project value</button></p>}
        <label class="check">
          <input type="checkbox" checked={prefs.value.push} data-testid="push-checkbox"
            onChange={e => { prefs.value = {...prefs.value, push: (e.target as HTMLInputElement).checked}; }} />
          Push neighbours while moving or resizing
        </label>
      </Section>
      <Section title="Display">
        <div class="field"><span class="field-label">Show figures in</span>
          <Segmented label="Units" value={prefs.value.units} onChange={u => { prefs.value = {...prefs.value, units: u}; }}
            options={[{value: 'mm', label: 'Millimetres'}, {value: 'in', label: 'Inches'}]} /></div>
        <div class="field"><span class="field-label">Theme</span>
          <Segmented label="Theme" value={prefs.value.theme} onChange={t => { prefs.value = {...prefs.value, theme: t}; }}
            options={[{value: 'system', label: 'Auto'}, {value: 'light', label: 'Light'}, {value: 'dark', label: 'Dark'}]} /></div>
        <div class="kv"><span>Model units</span><span>Millimetres (Z up, front faces −Y)</span></div>
      </Section>
      <Section title="Contents">
        <div class="kv"><span>Configs</span><span class="num">{p.variants.length}</span></div>
        <div class="kv"><span>Parts in this config</span><span class="num">{parts.value.length}</span></div>
      </Section>
      <p class="hint">Select a part in the list or the 3D view to edit it.</p>
    </>
  );
}

export function Inspector() {
  const list = selectedParts.value;
  const tab = sideTab.value;
  const n = reviewCount.value;
  return (
    <aside class="panel inspector" aria-label="Inspector" data-testid="inspector">
      <div class="side-tabs" role="tablist" aria-label="Right panel">
        <button type="button" role="tab" aria-selected={tab === 'props'} data-testid="tab-props" onClick={() => { sideTab.value = 'props'; }}>Properties</button>
        <button type="button" role="tab" aria-selected={tab === 'review'} data-testid="tab-review" onClick={() => { sideTab.value = 'review'; }}>
          Review{n > 0 && <span class="tab-badge" aria-label={n + ' notes to look at'}>{n}</span>}
        </button>
      </div>
      <div class="side-body" role="tabpanel">
        {tab === 'review' ? <ReviewPanel />
          : list.length === 0 ? <ProjectInspector /> : list.length === 1 ? <PartInspector part={list[0]} />
          : selectedAssembly.value ? <AssemblyInspector asm={selectedAssembly.value} list={list} /> : <MultiInspector list={list} />}
      </div>
    </aside>
  );
}
