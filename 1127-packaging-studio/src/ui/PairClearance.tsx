// Clearance between chosen parts, set from a selection: the default (each part's own clearance),
// a custom gap, or "can touch" (flush is fine; going into each other is still an overlap). Also the
// list of gaps set for one part or assembly, each with Remove.
import type {PairRule, Part} from '../app/types';
import {asmIndex, checkUnitsNow, pairRulesNow, parts, removePairRule, selectionGroups, setPairGap, settingsNow, activeVariant} from '../app/store';
import {gapText, refParts, selectionState, type SelItem} from '../app/pairRules';
import {pairClearance} from '../app/rules';
import {sameUnit} from '../app/assemblies';
import {NumberField, Section, Segmented, fmt} from './components';

type Mode = 'default' | 'custom' | 'touch' | 'mixed';

const range = ([lo, hi]: [number, number]) => (Math.abs(hi - lo) < 1e-9 ? fmt(lo) : `${fmt(lo)}–${fmt(hi)}`);

/** Names of the groups: "Battery pack ↔ PCBA", or "4 parts: A, B, C, D". */
function namesOf(groups: SelItem[]) {
  if (groups.length === 2) return `${groups[0].name} ↔ ${groups[1].name}`;
  const list = groups.map(g => g.name);
  return `${groups.length} groups: ${list.slice(0, 4).join(', ')}${list.length > 4 ? ', …' : ''}`;
}

/** Bring the section into view and onto the keyboard (from the right-click menu). */
export function focusPairClearance() {
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>('[data-testid=pair-clearance]');
    if (!el) return;
    el.scrollIntoView({block: 'nearest'});
    (el.querySelector<HTMLButtonElement>('[role=radio][aria-checked=true]') ?? el.querySelector<HTMLButtonElement>('[role=radio]'))?.focus();
  });
}

export function PairClearance({groups: given}: {groups?: SelItem[]}) {
  const groups = given ?? selectionGroups.value;
  if (groups.length < 2) return null;
  const base = settingsNow.value.clearance;
  const all = parts.value;
  const st = selectionState(groups, all, pairRulesNow.value, (a: Part, b: Part) => pairClearance(a, b, base));
  if (!st.pairs) return null;
  const one = st.values.length === 1 ? st.values[0] : undefined;
  const mode: Mode = st.values.length !== 1 ? 'mixed' : one === null ? 'default' : one === 0 ? 'touch' : 'custom';
  const custom = mode === 'custom' ? one! : null;
  // Gaps inside one rigid assembly are neither checked nor pushed: the rule then waits for a move.
  const units = checkUnitsNow.value;
  const inUnit = groups.every((g, i) => groups.every((h, j) => i === j || sameUnit(units, g.ids[0], h.ids[0])));
  const has = (g: SelItem) => g.ref.startsWith('a:');
  return (
    <div data-testid="pair-clearance">
      <Section title="Clearance between these">
        <p class="pair-names" data-testid="pair-names">{namesOf(groups)}</p>
        <Segmented<Mode> label="Clearance between these" value={mode}
          onChange={m => {
            if (m === 'default') setPairGap(groups, null);
            else if (m === 'touch') setPairGap(groups, 0);
            else if (m === 'custom') setPairGap(groups, custom ?? Math.max(0.5, st.defaults[1]));
          }}
          options={[{value: 'default', label: 'Default'}, {value: 'custom', label: 'Custom'}, {value: 'touch', label: 'Can touch'}]} />
        {mode === 'custom' && (
          <div class="grid-2" style={{marginTop: '8px'}}>
            <NumberField label="Gap" value={custom!} min={0} step={0.5} testId="pair-gap" onChange={v => setPairGap(groups, Math.max(0, v))} />
          </div>
        )}
        <p class="hint" data-testid="pair-hint">{mode === 'default'
          ? `Each part's own clearance: ${range(st.defaults)} mm between them.`
          : mode === 'touch'
            ? 'They may sit flush against each other. Drag one through the other: when you let go it moves out to the nearest face, without turning (hold Alt to leave it inside). Going into each other is still reported as an overlap.'
            : mode === 'custom'
              ? `Push and the checks keep ${fmt(custom!)} mm between them${groups.some(has) ? ', for every part in each assembly (also ones added later)' : ''}. Other gaps are unchanged.`
              : 'Different gaps apply inside this selection. A choice here sets one for all of them.'}</p>
        {inUnit && mode !== 'default' && <p class="hint" data-testid="pair-rigid">They are in one assembly that moves as one, so their gaps are not checked or pushed until one of them is moved on its own, or the assembly's parts move separately.</p>}
      </Section>
    </div>
  );
}

/** Gaps set between this part (or assembly: `self` is its ref) and others, each with Remove. */
export function PairRuleList({ids, self}: {ids: string[]; self: string}) {
  const rules = activeVariant.value.pairRules ?? [];
  if (!rules.length) return null;
  const idx = asmIndex.value;
  const byPart = new Map(parts.value.map(p => [p.id, p.name]));
  const nameOf = (ref: string) => (ref.startsWith('a:') ? idx.byId.get(ref.slice(2))?.name ?? 'an assembly' : byPart.get(ref.slice(2)) ?? 'a part');
  const mine = new Set(ids);
  const rows: {rule: PairRule; others: string; via?: string}[] = [];
  for (const rule of rules) {
    // An assembly: rules set on it. A part: rules on it, or on an assembly holding it.
    const at = self.startsWith('a:') ? rule.items.findIndex(g => g.includes(self))
      : rule.items.findIndex(g => g.some(ref => refParts(ref, idx).some(id => mine.has(id))));
    if (at < 0) continue;
    const via = rule.items[at].find(ref => ref.startsWith('a:') && ref !== self && refParts(ref, idx).some(id => mine.has(id)));
    const others = rule.items.filter((_, i) => i !== at).map(g => g.map(nameOf).join(' + ')).join(', ');
    rows.push({rule, others, via: via && !rule.items[at].includes(self) ? nameOf(via) : undefined});
  }
  if (!rows.length) return null;
  return (
    <div class="pair-rules" data-testid="pair-rules">
      <span class="field-label">Set to other parts</span>
      {rows.map(r => (
        <div key={r.rule.id} class="kv pair-rule" data-testid="pair-rule">
          <span title={r.via ? `Set for ${r.via}` : undefined}>{r.others}{r.via && <small> · via {r.via}</small>}</span>
          <span class="num">{gapText(r.rule.gap, fmt)}
            <button type="button" class="link pair-remove" data-testid="pair-rule-remove" aria-label={`Remove the gap to ${r.others}`}
              onClick={() => removePairRule(r.rule.id)}>Remove</button></span>
        </div>
      ))}
    </div>
  );
}
