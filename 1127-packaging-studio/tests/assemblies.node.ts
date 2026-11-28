// Sub-assemblies made by hand: where a new one goes (the deepest assembly holding everything
// picked), whole assemblies moving in as they are at any depth, never into themselves, and
// assemblies left empty being dropped.
// Usage: node tests/run-cad.mjs tests/assemblies.node.ts
import {commonParent, containerOf, indexAssemblies, moveInto, pruneAssemblies} from '../src/app/assemblies';
import {selectionItems} from '../src/app/pairRules';
import type {Assembly, Part} from '../src/app/types';

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, info = '') => { console.log(ok ? 'PASS' : 'FAIL', name, info); ok ? pass++ : fail++; };
const part = (id: string, assembly?: string, extra: Partial<Part> = {}): Part => ({
  id, name: id, role: 'component', position: [0, 0, 0], rotation: [0, 0, 0], color: '#888888',
  shape: {type: 'cube', params: {size: 10}}, ...(assembly ? {assembly} : {}), ...extra
});
// Drive unit › Motor assy (can, s1, s2), Drive unit › pcb; loose: fan, knob.
const fresh = () => ({
  parts: [part('can', 'motor', {moved: 'm1'}), part('s1', 'motor', {moved: 'm1'}), part('s2', 'motor'), part('pcb', 'drive'), part('fan'), part('knob')],
  asms: [{id: 'drive', name: 'Drive unit'}, {id: 'motor', name: 'Motor assy', parent: 'drive'}] as Assembly[]
});

{
  const {parts, asms} = fresh();
  const idx = indexAssemblies(parts, asms);
  check('inside one assembly: the new one goes in it', commonParent(['p:can', 'p:pcb'], parts, idx) === 'drive');
  check('a whole sub-assembly and a part beside it', commonParent(['a:motor', 'p:pcb'], parts, idx) === 'drive');
  check('anything at the top level: the new one is at the top', commonParent(['p:can', 'p:fan'], parts, idx) === undefined);
  check('where a part or an assembly sits', containerOf('p:can', parts, idx) === 'motor' && containerOf('a:motor', parts, idx) === 'drive' && containerOf('p:fan', parts, idx) === undefined);
  const whole = selectionItems(['can', 's1', 's2', 'fan'], parts, idx, false);
  check('a wholly picked assembly is one item, at any depth', whole.map(i => i.ref).join() === 'a:motor,p:fan', JSON.stringify(whole.map(i => i.ref)));
  const one = selectionItems(['can', 's1', 's2'], parts, idx, false);
  check('...and one assembly alone stays one item (nothing to make)', one.length === 1);
}
{
  const {parts, asms} = fresh();
  asms.push({id: 'new', name: 'Sub-assembly'});
  moveInto(parts, asms, ['a:motor', 'p:fan'], 'new');
  const a = asms.find(x => x.id === 'motor')!;
  check('a whole assembly moves in as it is', a.parent === 'new' && parts.find(p => p.id === 'can')!.assembly === 'motor');
  check('a part moves in', parts.find(p => p.id === 'fan')!.assembly === 'new');
  check('placed by hand: no "moved" marks left', !parts.some(p => ['can', 's1'].includes(p.id) && p.moved));
  const kept = pruneAssemblies(parts, asms)!;
  check('nothing is emptied here', kept.length === 3);
}
{
  const {parts, asms} = fresh();
  moveInto(parts, asms, ['a:drive'], 'motor');
  check('never into itself or its own sub-assembly', !asms.find(x => x.id === 'drive')!.parent);
}
{
  const {parts, asms} = fresh();
  moveInto(parts, asms, ['p:pcb', 'a:motor'], undefined);
  const kept = pruneAssemblies(parts, asms) ?? [];
  check('taken out to the top level; the assembly left empty is dropped', !parts.find(p => p.id === 'pcb')!.assembly && !kept.some(a => a.id === 'drive') && !kept.find(a => a.id === 'motor')!.parent,
    JSON.stringify(kept));
}

console.log(`${pass}/${pass + fail} checks passed`);
if (fail) process.exitCode = 1;
