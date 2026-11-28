// Clearance between chosen parts: which rule wins, how a selection becomes groups, push and the
// box checks keeping a rule's gap, and parts that may touch (flush is fine, going into each other
// is an overlap) on exact shapes and on meshes.
// Usage: node tests/run-cad.mjs tests/pairs.node.ts
import * as THREE from 'three';
import {registerAsset} from '../src/shapes/library';
import {runChecks, snapToContact} from '../src/checks/live';
import {applyPush, clearanceConflicts} from '../src/app/layout';
import {indexAssemblies} from '../src/app/assemblies';
import {indexPairRules, prunePairRules, rewriteRules, ruleWithin, selectionItems} from '../src/app/pairRules';
import {pairClearance} from '../src/app/rules';
import {DEFAULT_SETTINGS, type Assembly, type PairRule, type Part, type Vec3} from '../src/app/types';

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, info = '') => { console.log(ok ? 'PASS' : 'FAIL', name, info); ok ? pass++ : fail++; };
const S = {...DEFAULT_SETTINGS}; // 3 mm clearance

const box = (id: string, position: Vec3, size: Vec3 = [10, 10, 10], extra: Partial<Part> = {}): Part => ({
  id, name: id, role: 'component', position, rotation: [0, 0, 0], color: '#888888',
  shape: {type: 'cuboid', params: {x: size[0], y: size[1], z: size[2], r: 0}}, ...extra
});
const mesh = (id: string, asset: string, position: Vec3, size: Vec3 = [10, 10, 10]): Part => ({
  id, name: id, role: 'component', position, rotation: [0, 0, 0], color: '#888888', shape: {type: 'mesh', asset, params: {x: size[0], y: size[1], z: size[2]}}
} as unknown as Part);
registerAsset('cube10', {geometry: new THREE.BoxGeometry(10, 10, 10, 3, 3, 3), volume: 1000});

// ---------- which rule applies ----------
{
  // Battery pack (cells c1, c2) and PCBA (board b1, chip b2); a loose screw s.
  const parts = [box('c1', [0, 0, 0]), box('c2', [12, 0, 0]), box('b1', [0, 30, 0]), box('b2', [12, 30, 0]), box('s', [40, 0, 0])]
    .map(p => ({...p, assembly: p.id[0] === 'c' ? 'bat' : p.id[0] === 'b' ? 'pcba' : undefined}));
  const asms: Assembly[] = [{id: 'bat', name: 'Battery pack', rigid: false}, {id: 'pcba', name: 'PCBA', rigid: false}];
  const rules: PairRule[] = [
    {id: 'r1', items: [['a:bat'], ['a:pcba']], gap: 1},
    {id: 'r2', items: [['p:c1'], ['a:pcba']], gap: 0},
    {id: 'r3', items: [['p:s'], ['p:c2']], gap: 6}
  ];
  const ix = indexPairRules(parts, asms, rules);
  check('an assembly rule covers every part in it', ix.gapFor('c2', 'b1') === 1 && ix.gapFor('b2', 'c2') === 1);
  check('a rule on a part wins over its assembly\'s', ix.gapFor('c1', 'b1') === 0 && ix.gapFor('b2', 'c1') === 0);
  check('pairs no rule covers keep their own clearance', ix.gapFor('c1', 'c2') === undefined && pairClearance(parts[0], parts[1], 3, ix) === 3);
  check('a rule can ask for more than the clearance', pairClearance(parts[4], parts[1], 3, ix) === 6 && ix.maxGap === 6);
  const later = indexPairRules(parts, asms, [...rules, {id: 'r4', items: [['a:bat'], ['a:pcba']], gap: 2}]);
  check('the newest of two equal rules wins', later.gapFor('c2', 'b1') === 2 && later.gapFor('c1', 'b1') === 0);
  // A part added to the assembly later is covered too.
  const grown = [...parts, {...box('b3', [24, 30, 0]), assembly: 'pcba'}];
  check('parts added to an assembly later follow its rule', indexPairRules(grown, asms, rules).gapFor('c2', 'b3') === 1);

  const idx = indexAssemblies(parts, asms);
  const items = selectionItems(['c1', 'c2', 'b1', 'b2'], parts, idx);
  check('a selection of two whole assemblies is two groups', items.length === 2 && items.map(i => i.ref).join() === 'a:bat,a:pcba', JSON.stringify(items.map(i => i.ref)));
  const one = selectionItems(['c1', 'c2'], parts, idx);
  check('one assembly on its own stands for its parts', one.length === 2 && one.map(i => i.ref).join() === 'p:c1,p:c2');
  const mixed = selectionItems(['c1', 'c2', 's'], parts, idx);
  check('an assembly and a loose part', mixed.length === 2 && mixed[0].ref === 'a:bat' && mixed[1].ref === 'p:s');
  check('a rule inside the selection is replaced by a new choice for it', ruleWithin(rules[1], items, idx) && ruleWithin(rules[0], items, idx) && !ruleWithin(rules[2], items, idx));

  const ung = rewriteRules(rules, new Map([['a:bat', ['p:c1', 'p:c2']]]))!;
  check('ungrouping turns an assembly in a rule into its parts', JSON.stringify(ung[0].items) === '[["p:c1","p:c2"],["a:pcba"]]');
  const pruned = prunePairRules(parts.filter(p => p.id !== 's'), asms, rules)!;
  check('deleting a part drops the rules left with one side', pruned.length === 2 && !pruned.some(r => r.id === 'r3'));
}

// ---------- push and the box checks ----------
{
  const A = box('A', [0, 0, 5]), B = box('B', [10, 0, 5]); // flush faces at x = 5
  const rule0 = indexPairRules([A, B], [], [{id: 'r', items: [['p:A'], ['p:B']], gap: 0}]);
  check('flush parts conflict at the default clearance', clearanceConflicts([A, B], 3).length === 1);
  check('...and not when they may touch', clearanceConflicts([A, B], 3, undefined, rule0).length === 0);
  const pushed0 = applyPush([A, B], 'A', 3, [1, 0, 0], [1, 0, 0], undefined, rule0);
  check('push leaves a part that may touch where it is', pushed0.find(p => p.id === 'B')!.position[0] === 10);
  const pushed3 = applyPush([A, B], 'A', 3, [1, 0, 0], [1, 0, 0]);
  check('...and keeps the clearance without the rule', pushed3.find(p => p.id === 'B')!.position[0] >= 13 - 1e-6, String(pushed3.find(p => p.id === 'B')!.position[0]));
  const rule8 = indexPairRules([A, B], [], [{id: 'r', items: [['p:A'], ['p:B']], gap: 8}]);
  const pushed8 = applyPush([A, B], 'A', 3, [1, 0, 0], [1, 0, 0], undefined, rule8);
  const bx = pushed8.find(p => p.id === 'B')!.position[0];
  check('push keeps a larger gap set between two parts', bx >= 18 - 1e-6 && bx < 18.5, String(bx));
  // Inside a rigid assembly item, the rule applies to the part it names.
  const C = box('C', [-12, 0, 5]);
  const units = new Map([['A', 'u'], ['C', 'u']]);
  const pushedU = applyPush([A, B, C], 'A', 3, [1, 0, 0], [1, 0, 0], units, rule0);
  check('a rule holds for a part inside a rigid assembly', pushedU.find(p => p.id === 'B')!.position[0] === 10);
}

// ---------- live checks: touching and overlapping ----------
{
  const run = (parts: Part[], rules: PairRule[]) => runChecks(parts, S, {}, new Set(), undefined, indexPairRules(parts, [], rules));
  const may = (a: string, b: string): PairRule[] => [{id: 'touch', items: [['p:' + a], ['p:' + b]], gap: 0}];
  const flush = run([box('A', [0, 0, 5]), box('B', [10, 0, 5])], may('A', 'B'));
  check('exact shapes: flush parts that may touch pass', flush.issues.length === 0, JSON.stringify(flush.issues.map(i => i.text)));
  const flushDefault = run([box('A', [0, 0, 5]), box('B', [10, 0, 5])], []);
  check('...and fail without the rule', flushDefault.issues.length === 1);
  const into = run([box('A', [0, 0, 5]), box('B', [9.5, 0, 5])], may('A', 'B'));
  check('exact shapes: 0.5 mm into each other is an overlap', into.issues.length === 1 && into.issues[0].kind === 'overlap' && into.issues[0].rule === 'touch', JSON.stringify(into.issues.map(i => i.text)));
  // Two bars crossing in a plus: no corner of either is inside the other.
  const plus = run([box('A', [0, 0, 5], [40, 4, 4]), box('B', [0, 0, 5], [4, 40, 4.4])], may('A', 'B'));
  check('exact shapes: bars crossing with no corner inside are an overlap', plus.issues.length === 1 && plus.issues[0].kind === 'overlap');
  const meshFlush = run([mesh('M', 'cube10', [0, 0, 5]), mesh('N', 'cube10', [10, 0, 5])], may('M', 'N'));
  check('meshes: flush parts that may touch pass', meshFlush.issues.length === 0, JSON.stringify(meshFlush.issues.map(i => i.text)));
  const meshInto = run([mesh('M', 'cube10', [0, 0, 5]), mesh('N', 'cube10', [9.6, 0, 5])], may('M', 'N'));
  check('meshes: 0.4 mm into each other is an overlap', meshInto.issues.length === 1 && meshInto.issues[0].kind === 'overlap');
  const inside = run([mesh('M', 'cube10', [0, 0, 5]), box('k', [0, 0, 5], [2, 2, 2])], may('M', 'k'));
  check('a part wholly inside another is an overlap', inside.issues.length === 1 && inside.issues[0].kind === 'overlap');
  const wide = run([box('A', [0, 0, 5]), box('B', [14, 0, 5])], [{id: 'w', items: [['p:A'], ['p:B']], gap: 5}]);
  check('a larger gap is checked and named in the text', wide.issues.length === 1 && wide.issues[0].kind === 'gap' && wide.issues[0].need === 5 && /set between them/.test(wide.issues[0].text), JSON.stringify(wide.issues.map(i => i.text)));
}

// ---------- may touch: pass through while dragging, snap out to the nearest face when let go ----------
{
  const may = (a: string, b: string) => indexPairRules([a, b].map(id => box(id, [0, 0, 0])), [], [{id: 't', items: [['p:' + a], ['p:' + b]], gap: 0}]);
  const A = mesh('A', 'cube10', [0, 0, 5]);
  const pushed = applyPush([A, mesh('B', 'cube10', [7, 0, 5])], 'A', 3, [1, 0, 0], [1, 0, 0], undefined, may('A', 'B'));
  check('push lets parts that may touch pass through each other', pushed.find(p => p.id === 'B')!.position[0] === 7);
  const s1 = snapToContact([A, mesh('B', 'cube10', [7, 0, 5])], ['B'], may('A', 'B'), [-1, 0, 0]);
  check('let go 3 mm inside: back out 3 mm to the nearest face', !!s1 && s1.axis === 0 && Math.abs(s1.distance - 3) < 0.01 && Math.abs(s1.offset[1]) < 1e-9, JSON.stringify(s1));
  const s2 = snapToContact([A, mesh('B', 'cube10', [7, 9, 5])], ['B'], may('A', 'B'), [-1, 0, 0]);
  check('...the nearest face wins (1 mm up in Y, not 3 mm in X)', !!s2 && s2.axis === 2 && Math.abs(s2.distance - 1) < 0.01, JSON.stringify(s2));
  const s3 = snapToContact([A, mesh('B', 'cube10', [11, 0, 5])], ['B'], may('A', 'B'), [-1, 0, 0]);
  check('not inside: left where it is', s3 === null);
  // A part dragged deep into a bigger one comes out the nearest way, and the rest of its rigid group with it.
  registerAsset('slab', {geometry: new THREE.BoxGeometry(60, 60, 10), volume: 36000});
  const slab = mesh('S', 'slab', [0, 0, 5], [60, 60, 10]);
  const s4 = snapToContact([slab, mesh('B', 'cube10', [0, 0, 8]), mesh('C', 'cube10', [0, 0, 20])], ['B', 'C'], may('S', 'B'), [0, 0, -1]);
  check('a part sunk into a slab comes back up to sit on it', !!s4 && s4.axis === 4 && Math.abs(s4.distance - 7) < 0.01, JSON.stringify(s4));
  // Real shapes, not boxes: a cube by a sphere, boxes overlapping, the shapes apart.
  registerAsset('ball', {geometry: new THREE.SphereGeometry(10, 48, 32), volume: 4189});
  const ball = mesh('O', 'ball', [0, 0, 0], [20, 20, 20]);
  const cube = {...mesh('K', 'cube10', [12.5, 12.5, 0]), shape: {type: 'mesh', asset: 'cube10', params: {x: 10, y: 10, z: 10}}} as Part;
  check('real shapes: boxes overlapping, shapes apart, nothing to snap', snapToContact([ball, cube], ['K'], may('O', 'K')) === null);
  const into = {...cube, position: [9, 9, 0] as Vec3};
  const s5 = snapToContact([ball, into], ['K'], may('O', 'K'));
  check('...and inside the sphere, out to just touching it', !!s5 && Math.abs(s5.distance - 5.165) < 0.05, JSON.stringify(s5));
  const after = {...into, position: into.position.map((v, i) => v + s5!.offset[i]) as Vec3};
  const r = runChecks([ball, after], S, {}, new Set(), undefined, may('O', 'K'));
  check('...where the live check finds them touching, not overlapping', r.issues.length === 0, JSON.stringify(r.issues.map(i => i.text)));
}

console.log(`${pass}/${pass + fail} checks passed`);
if (fail) process.exitCode = 1;
