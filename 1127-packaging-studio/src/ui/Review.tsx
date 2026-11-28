// Review tab: design notes on the active variant's housing (form, use, make), with the numbers
// behind them and one-click changes. A change can go into a copy of the variant to compare.
import {useState} from 'preact/hooks';
import {activeVariant, prefs} from '../app/store';
import type {Area, Level, Note} from '../app/review';
import {applyFix, dismissNote, openNotes, review, showNote, tryAsVariant} from './reviewState';
import {compareOpen} from './Compare';
import {Icon, Segmented} from './components';
import {len, unitName} from './units';

const AREAS: {key: Area; label: string; hint: string}[] = [
  {key: 'form', label: 'Form', hint: 'How it looks'},
  {key: 'use', label: 'Use', hint: 'How it works in the hand and on the table'},
  {key: 'make', label: 'Make', hint: 'How it is moulded and put together'}
];
const LEVEL: Record<Level, string> = {important: 'Important', consider: 'Consider', idea: 'Idea', good: 'Works'};

function NoteCard({n}: {n: Note}) {
  return (
    <article class={'note is-' + n.level} data-testid="review-note" data-note={n.id} data-level={n.level}>
      <div class="note-head">
        <span class="note-level">{LEVEL[n.level]}<span class="note-area"> · {AREAS.find(a => a.key === n.area)!.label}</span></span>
        <button type="button" class="note-x" aria-label={'Set aside: ' + n.title} title="Set aside" data-testid="note-dismiss" onClick={() => dismissNote(n.id)}>
          <Icon name="x" size={13} />
        </button>
      </div>
      <h4 class="note-title">{n.title}</h4>
      <p class="note-detail">{n.detail}</p>
      {(n.parts?.length || n.fix) && (
        <div class="note-actions">
          {n.fix && <button type="button" class="btn btn-tint" data-testid="note-apply" onClick={() => applyFix(n.fix!)}>{n.fix.label}</button>}
          {n.fix && <button type="button" class="btn btn-plain" data-testid="note-variant" title="Copy this config and make the change there" onClick={() => tryAsVariant(n.fix!)}>Try as new config</button>}
          {!!n.parts?.length && <button type="button" class="btn btn-plain" data-testid="note-show" onClick={() => showNote(n)}>Show</button>}
        </div>
      )}
    </article>
  );
}

export function ReviewPanel() {
  const r = review.value;
  const notes = openNotes.value;
  const dismissed = activeVariant.value.reviewDismissed ?? [];
  const [showGood, setShowGood] = useState(false);
  const [area, setArea] = useState<'all' | Area>('all');
  const [showGone, setShowGone] = useState(false);
  const s = r.summary;
  const u = unitName();
  void prefs.value.units;
  const open = notes.filter(n => n.level !== 'good');
  const good = notes.filter(n => n.level === 'good');
  const count = (l: Level) => open.filter(n => n.level === l).length;
  return (
    <div class="review" data-testid="review">
      <header class="review-head">
        <h2>Design review</h2>
        <p class="review-sub">{activeVariant.value.name}{s.size ? ` · ${s.size.map(v => len(v, 0)).join(' × ')} ${u}` : ''}</p>
        {!r.pending && s.size && (
          <dl class="review-facts">
            <div><dt>Mass</dt><dd data-testid="review-mass">≈ {prefs.value.units === 'in' ? (s.mass / 28.35).toFixed(1) + ' oz' : s.mass >= 1000 ? (s.mass / 1000).toFixed(2) + ' kg' : Math.round(s.mass) + ' g'}</dd></div>
            <div><dt>Tips at</dt><dd>{s.tipDeg === null ? '—' : Math.round(s.tipDeg) + '°'}</dd></div>
            <div><dt>Notes</dt><dd>{open.length}</dd></div>
          </dl>
        )}
        {!r.pending && open.length > 0 && (
          <p class="review-counts">
            {count('important') > 0 && <span class="pill is-important">{count('important')} important</span>}
            {count('consider') > 0 && <span class="pill is-consider">{count('consider')} to consider</span>}
            {count('idea') > 0 && <span class="pill is-idea">{count('idea')} {count('idea') === 1 ? 'idea' : 'ideas'}</span>}
          </p>
        )}
      </header>
      {r.pending && <p class="hint">Waiting for the body's surface…</p>}
      {!r.pending && open.length > 0 && (
        <section class="review-area">
          <Segmented label="Show notes about" value={area} onChange={setArea}
            options={[{value: 'all', label: 'All'}, ...AREAS.map(a => ({value: a.key, label: `${a.label} ${open.filter(n => n.area === a.key).length || ''}`.trim()}))]} />
          <p class="review-area-hint">{area === 'all' ? 'Most important first' : AREAS.find(a => a.key === area)!.hint}</p>
          {open.filter(n => area === 'all' || n.area === area).map(n => <NoteCard key={n.id} n={n} />)}
          {!open.some(n => area === 'all' || n.area === area) && <p class="review-none">Nothing to flag here. See what works below.</p>}
        </section>
      )}
      {!r.pending && !open.length && <p class="review-empty">Nothing to flag. Have a look at what works below.</p>}
      {good.length > 0 && (
        <section class="review-area review-good">
          <button type="button" class="disclosure" aria-expanded={showGood} data-testid="review-good" onClick={() => setShowGood(!showGood)}>
            <Icon name={showGood ? 'chevron-down' : 'chevron-right'} size={13} /> What works ({good.length})
          </button>
          {showGood && <ul class="good-list">{good.map(n => <li key={n.id} data-note={n.id}><Icon name="check" size={13} /><span><b>{n.title}</b> {n.detail}</span></li>)}</ul>}
        </section>
      )}
      <footer class="review-foot">
        {dismissed.length > 0 && (
          <p>
            <button type="button" class="link" data-testid="review-dismissed" onClick={() => setShowGone(!showGone)}>{dismissed.length} set aside</button>
            {showGone && <span class="gone-list">{dismissed.map(id => {
              const n = r.notes.find(x => x.id === id);
              return n ? <button key={id} type="button" class="gone-chip" title="Bring back" onClick={() => dismissNote(id, true)}>{n.title} <Icon name="arrow-back-up" size={12} /></button> : null;
            })}</span>}
          </p>
        )}
        <p class="hint">Rules of thumb from product design and injection moulding, worked out from the shapes and the part names (name a part "USB-C port" or "Display" and it is treated as one). Masses are estimates. <button type="button" class="link" onClick={() => { compareOpen.value = true; }}>Compare configs</button></p>
      </footer>
    </div>
  );
}
