// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { joinPorts, removeLine } from '../../src/core/blocks/edit';
import { blockFaults, faultsOf } from '../../src/core/blocks/faults';
import { judge, runChecks } from '../../src/core/checks';
import { analyse } from '../../src/core/checks/analysis';
import { blockRules } from '../../src/core/checks/blocks';
import type { BlockKind, BlockPort, BlockType, DataType, Project, SoftwareBlock } from '../../src/core/model/types';
import { blockItem, missingParts } from '../../src/core/targets';
import { sampleProject } from '../../src/webview/model/sample';
import { withBlocks } from './fixture';

const bid = (n: number) => `ICD-BLK-${100000 + n}`;
const pid = (block: number, n: number) => `${bid(block)}-P${100000 + n}`;
const DOUBLE: DataType = { base: 'double' };
const BOOL: DataType = { base: 'bool' };

type Extra = Partial<BlockPort>;
const inn = (name: string, from?: string, more: Extra = {}): [string, 'in', Extra] => [name, 'in', { type: DOUBLE, ...(from && { from }), ...more }];
const out = (name: string, more: Extra = {}): [string, 'out', Extra] => [name, 'out', { type: DOUBLE, ...more }];
/** Block number `n`. Its ports get the IDs pid(n, 1), pid(n, 2) and so on, in the order given. */
function block(n: number, name: string, kind: BlockKind, ports: [string, 'in' | 'out', Extra][] = [], more: Partial<SoftwareBlock> = {}): SoftwareBlock {
  return {
    id: bid(n), name, kind,
    ...(kind === 'code' && { source: { form: 'function' as const, path: `src/${name}.cpp` } }),
    ports: ports.map(([port, direction, extra], i) => ({ id: pid(n, i + 1), name: port, place: i + 1, direction, ...extra })),
    ...more,
  };
}
const project = (blocks: SoftwareBlock[], blockTypes: BlockType[] = []): Project => ({ ...sampleProject(), blocks, blockTypes });
const found = (p: Project) => judge(analyse(p), blockRules).findings;
const rules = (p: Project) => found(p).map((f) => f.rule);
/** Root `exec` (block 1) with these blocks inside (2, 3 and so on). */
const inExec = (inside: SoftwareBlock[], ports: [string, 'in' | 'out', Extra][] = [], more: Partial<SoftwareBlock> = {}, types: BlockType[] = []) =>
  project([block(1, 'exec', 'parent', ports, more), ...inside.map((b) => ({ parent: bid(1), ...b }))], types);
/** `a` gives a value to `b`, and nothing is wrong. */
const a = (more: Partial<SoftwareBlock> = {}, port: Extra = {}) => block(2, 'a', 'code', [out('x', port)], more);
const b = (port: Extra = {}, more: Partial<SoftwareBlock> = {}) => block(3, 'b', 'code', [inn('y', pid(2, 1), port)], more);

describe('a model without faults', () => {
  it('gives nothing, and so does a project without blocks', () => {
    expect(found(inExec([a(), b()]))).toEqual([]);
    expect(found(sampleProject())).toEqual([]);
    expect(judge(analyse(sampleProject()), blockRules)).toEqual({ findings: [], passing: [], unassessed: [] });
  });
});

describe('block-port-line', () => {
  it('is an error for an in port without a line, unless it is optional or of a root', () => {
    const p = inExec([a(), b(), block(4, 'c', 'code', [inn('z')])]);
    expect(found(p)).toMatchObject([{ rule: 'block-port-line', level: 'Error', item: 'c.z', text: 'In port c.z has no line. Draw a line to it, or mark it optional.', targets: [{ screen: 'blocks', target: { block: bid(1), item: pid(4, 1) } }] }]);
    expect(found(inExec([block(4, 'c', 'code', [inn('z', undefined, { optional: true })])]))).toEqual([]);
    expect(found(project([block(1, 'main', 'code', [inn('z')])]))).toEqual([]);
  });
  it('is an error for an out port of a parent that gets nothing, but says nothing more of an empty parent', () => {
    expect(rules(inExec([a(), b()], [out('r')]))).toEqual(['block-port-line']);
    expect(rules(project([block(1, 'exec', 'parent', [out('r')])]))).toEqual(['block-empty']);
  });
});

describe('block-port-unread', () => {
  it('warns for an out port that nothing reads', () => {
    expect(found(inExec([a()]))).toMatchObject([{ rule: 'block-port-unread', level: 'Warning', item: 'a.x', targets: [{ target: { block: bid(1), item: pid(2, 1) } }] }]);
    expect(rules(project([block(1, 'main', 'code', [out('z')])]))).toEqual([]);
  });
});

describe('block-line-type', () => {
  it('says what differs, and opens the line', () => {
    const p = inExec([a({}, { type: { base: 'double', unit: 'ft' } }), b({ type: { base: 'double', unit: 'm' } })]);
    expect(found(p)).toMatchObject([{ rule: 'block-line-type', level: 'Error', text: 'The line from a.x to b.y has ends that differ. Unit: ft and m. Make both ends the same.', targets: [{ target: { block: bid(1), item: pid(3, 1) } }] }]);
  });
  it.each([
    ['no type', undefined, 'Port b.y has no type yet. Set its type.'],
    ['a type that is gone', { base: 'ICD-BTY-999999' }, 'Port b.y has a type that is gone. Choose another one.'],
  ])('is not said beside %s', (_what, type, text) => {
    expect(found(inExec([a(), b({ type })]))).toMatchObject([{ rule: 'block-type', text }]);
  });
  it('is not said twice for an in port of a logic block with a line and no type', () => {
    const logic = block(3, 'l', 'logic', [inn('y', pid(2, 1), { type: undefined })], { logic: { elements: [{ id: `${bid(3)}-E100001`, kind: 'NOT', from: { 1: pid(3, 1) } }] } });
    expect(rules(inExec([a(), logic]))).toEqual(['block-type']);
  });
  it('compares the signatures of a call line', () => {
    const call = (base: string) => ({ parameters: [{ id: 'x-A1', name: 't', place: 1, type: { base }, direction: 'in' as const }] });
    const p = (caller: string) => inExec([
      block(2, 'a', 'code', [['f', 'out', { call: call(caller), calls: pid(3, 1) }]]),
      block(3, 'b', 'code', [['f', 'in', { call: call('int8') }]], { source: { form: 'class', path: 'src/b.cpp', symbol: 'B' } }),
    ]);
    expect(found(p('int8'))).toEqual([]);
    expect(rules(p('int16'))).toEqual(['block-line-type']);
    // A type that is gone inside a signature.
    expect(found(p('ICD-BTY-999999'))).toMatchObject([{ rule: 'block-type', text: 'Call port a.f. Parameter t: It has a type that is gone. Choose another one.' }]);
  });
});

describe('block-line-place', () => {
  it('is an error for a line from a block that is no neighbour, or from nothing', () => {
    const far = inExec([a(), b(), block(4, 'inner', 'parent'), block(5, 'c', 'code', [inn('z', pid(2, 1))], { parent: bid(4) })]);
    expect(found(far).filter((f) => f.rule === 'block-line-place')).toMatchObject([{ level: 'Error', item: 'c.z' }]);
    expect(found(inExec([a(), b(), block(4, 'c', 'code', [inn('z', pid(9, 1))])]))).toMatchObject([{ rule: 'block-line-place', text: 'The line from a port that is gone to c.z is not possible. It comes from something that is gone. Remove the line and draw another.' }]);
  });
  it('is an error for a call to a port that is gone, and for passing on a port that is gone', () => {
    expect(rules(inExec([block(2, 'a', 'code', [['f', 'out', { call: { parameters: [] }, calls: pid(9, 1) }]])]))).toEqual(['block-line-place']);
    expect(rules(inExec([a({}, { type: undefined, passesOn: pid(2, 9) }), b()]))).toEqual(['block-line-place']);
    expect(found(inExec([a({}, { type: undefined, passesOn: pid(3, 1) }), b()]))).toMatchObject([{ text: 'Port a.x passes on b.y, which is no in port of a with a value. Choose another in port, or take "passes on" away.' }]);
  });
});

describe('block-parent', () => {
  it('names a block whose parent is gone, and says no more of its ports', () => {
    const p = project([block(1, 'c', 'code', [inn('z')], { parent: bid(9) })]);
    expect(found(p)).toMatchObject([{ rule: 'block-parent', text: 'The block around c is gone. Move c into another block, or remove it.' }]);
    expect(missingParts(p, { screen: 'blocks', target: found(p)[0].targets[0].target })).toEqual([]);
  });
  it('says a circle once', () => {
    const p = project([block(1, 'c', 'parent', [], { parent: bid(2), rateHz: 10 }), block(2, 'd', 'parent', [], { parent: bid(1) })]);
    expect(found(p)).toMatchObject([{ rule: 'block-parent', text: 'The blocks c and d are inside each other. Move one of them to where it belongs.' }]);
  });
});

describe('block-loop', () => {
  const round = (delayed?: true) => inExec([
    block(2, 'a', 'code', [out('x'), inn('y', pid(3, 1), { delayed })]),
    block(3, 'b', 'code', [out('z'), inn('w', pid(2, 1))]),
  ]);
  it('says a loop once, and no order beside it', () => {
    expect(found(round())).toMatchObject([{ rule: 'block-loop', level: 'Error', text: 'The blocks a and b lead round in a circle without a delay, by b.z to a.y and a.x to b.w. Mark one of these in ports as delayed.' }]);
    expect(found(round(true))).toEqual([]);
  });
});

describe('block-order', () => {
  it('is an error for a set order against the data', () => {
    const p = inExec([a({ order: 2 }), b({}, { order: 1 })]);
    expect(found(p)).toMatchObject([{ rule: 'block-order', level: 'Error', text: 'In exec, the set order of b runs a block before the block that feeds it: b before a (a.x to b.y). Change the set order, or mark the in port as delayed.', targets: [{ target: { block: bid(1), item: pid(3, 1) } }] }]);
    expect(found(inExec([a({ order: 1 }), b({}, { order: 2 })]))).toEqual([]);
  });
  it('is an error for two blocks with one set order', () => {
    expect(found(inExec([a({ order: 1 }), b({}, { order: 1 })]))).toMatchObject([{ rule: 'block-order', text: 'In exec, a and b have the same set order, 1. Give each its own order.' }]);
  });
});

describe('block-rate', () => {
  const at = (rate: Partial<SoftwareBlock>, port: Extra = {}) => inExec([a(), b(port, rate)], [], { rateHz: 100 });
  it('is an error for two rates without a rate change, and a warning for a rate change between equal rates', () => {
    expect(found(at({ rateHz: 25 }))).toMatchObject([{ rule: 'block-rate', level: 'Error', text: 'The line from a.x to b.y joins two rates, 100 Hz and 25 Hz. Mark the port that it feeds as a rate change.' }]);
    expect(found(at({ rateHz: 25 }, { rateChange: true }))).toEqual([]);
    expect(found(at({}, { rateChange: true }))).toMatchObject([{ rule: 'block-rate', level: 'Warning', item: 'b.y' }]);
  });
  it('is an error for a ratio that is not whole, and says no more of its lines', () => {
    expect(found(at({ rateHz: 30 }))).toMatchObject([{ rule: 'block-rate', text: 'Block b runs at 30 Hz, and exec around it at 100 Hz. The second divided by the first must be a whole number. Change one of the rates.' }]);
  });
  it('is an error for a start step above the ratio', () => {
    expect(found(at({ rateHz: 25, startStep: 4 }, { rateChange: true }))).toEqual([]);
    expect(found(at({ rateHz: 25, startStep: 5 }, { rateChange: true }))).toMatchObject([{ rule: 'block-rate', text: 'The start step of b is 5, but it runs only every 4 steps. Set a start step from 1 to 4.' }]);
    expect(rules(inExec([a(), b({}, { startStep: 2 })]))).toEqual(['block-rate']);
    expect(found(at({ startStep: 2 }))).toMatchObject([{ text: 'The start step of b is 2, but it runs at every step. Take the start step away.' }]);
    expect(rules(project([block(1, 'main', 'code', [], { startStep: 1 })]))).toEqual(['block-rate']);
  });
  it.each([0, -1, Number.NaN])('says a rate of %s once, on the block and on the one around it', (rateHz) => {
    expect(found(at({ rateHz }))).toMatchObject([{ rule: 'block-rate', text: 'Block b has a rate that is not above 0. Set another rate.' }]);
    expect(rules(inExec([a(), b({}, { rateHz: 10, startStep: 2 })], [], { rateHz }))).toEqual(['block-rate']);
  });
  it('is an error for a rate under a block without one, once for all', () => {
    expect(found(inExec([a({ rateHz: 10 }), b({}, { rateHz: 10 })]))).toMatchObject([{ rule: 'block-rate', text: 'exec has no rate, but blocks inside have one: a and b. Set the rate of exec or of a block around it.' }]);
  });
});

describe('block-source, block-empty and block-kind', () => {
  it('warns for a code block without a path, and a class without a name', () => {
    const p = (source: SoftwareBlock['source']) => inExec([a({ source }), b()]);
    expect(found(p(undefined))).toMatchObject([{ rule: 'block-source', level: 'Warning', text: 'Code block a has no source path. Set it in the source of the block.' }]);
    expect(found(p({ form: 'class' }))).toMatchObject([{ text: 'Code block a has no source path and no class name. Set them in the source of the block.' }]);
    expect(found(p({ form: 'class', path: 'a.cpp', symbol: 'A' }))).toEqual([]);
  });
  it('warns for a parent, chart and logic block with nothing in it', () => {
    for (const kind of ['parent', 'chart', 'logic'] as const) expect(found(project([block(1, 'm', kind)]))).toMatchObject([{ rule: 'block-empty', level: 'Warning' }]);
    // A logic diagram with only a line from an in port to an out port is not empty.
    expect(rules(project([block(1, 'm', 'logic', [inn('i', undefined, { type: BOOL }), out('o', { type: BOOL, from: pid(1, 1) })])]))).toEqual([]);
  });
  it('is an error for contents of another kind', () => {
    const p = project([block(1, 'm', 'code', [], { chart: { states: [{ id: `${bid(1)}-S1`, name: 'S' }], transitions: [] } })]);
    expect(found(p)).toMatchObject([{ rule: 'block-kind', level: 'Error', text: 'Block m is a code block, but has a chart. Remove it, or move it to a block of the right kind.' }]);
  });
});

describe('block-name', () => {
  it('is an error for two names that differ only in case, and for a name that C++ does not take', () => {
    expect(found(inExec([a(), b({}, { name: 'A' })]))).toMatchObject([{ rule: 'block-name', text: '2 blocks in exec have the name A and a. Names that differ only in upper and lower case count as one. Give each its own name.' }]);
    expect(rules(inExec([a(), b({}, { name: 'class' })]))).toEqual(['block-name']);
    expect(rules(inExec([a(), b({ name: 'int' })]))).toEqual(['block-name']);
  });
  it('is an error for two ports of one block with one name', () => {
    expect(found(project([block(1, 'main', 'code', [inn('v'), out('v')])]))).toMatchObject([{ rule: 'block-name', text: 'Block main has 2 ports with the name v. Give each its own name.' }]);
  });
  it('is an error for two signals with one name in one parent, said once', () => {
    const p = inExec([a(), b(), block(4, 'c', 'code', [out('x')]), block(5, 'd', 'code', [inn('y', pid(4, 1))])]);
    expect(found(p)).toMatchObject([{ rule: 'block-name', text: '2 signals have the name x in exec: a.x and c.x. They would be one variable. Give all but one of these out ports another name.' }]);
  });
  it('is an error for two delays in a row on one signal, but not for a delayed and a current value read directly', () => {
    const handOn = block(3, 'h', 'code', [inn('i', pid(2, 1), { delayed: true }), out('o', { type: undefined, passesOn: pid(3, 1) })]);
    const reader = (delayed?: true) => block(4, 'r', 'code', [inn('j', pid(3, 2), { delayed })]);
    expect(found(inExec([a(), handOn, reader(true)]))).toMatchObject([{ rule: 'block-name', item: 'x' }]);
    expect(found(inExec([a(), handOn, reader(), block(5, 's', 'code', [inn('k', pid(2, 1))])]))).toEqual([]);
  });
});

describe('block-type', () => {
  const ENUM = 'ICD-BTY-100001';
  const mode = (more: Partial<BlockType> = {}): BlockType => ({ id: ENUM, name: 'Mode', kind: 'enum', base: 'uint8', values: [{ id: `${ENUM}-V1`, name: 'On', place: 1, number: '1' }], ...more });
  it.each([
    ['uint8', '300', 1], ['uint8', '255', 0], ['bool', '1', 1], ['bool', 'true', 0], ['float', '1e50', 1], ['int64', '9223372036854775807', 0],
  ])('checks the first value of a %s out port: %s', (base, initial, count) => {
    expect(found(project([block(1, 'main', 'code', [out('v', { type: { base }, initial })])]))).toHaveLength(count);
  });
  it('wants a first value of an enumeration without the number 0', () => {
    const p = (initial?: string) => project([block(1, 'main', 'code', [out('v', { type: { base: ENUM }, ...(initial && { initial }) })])], [mode()]);
    expect(found(p())).toMatchObject([{ rule: 'block-type', text: 'Port main.v: Mode has no value with the number 0. Choose the first value.' }]);
    expect(found(p(`${ENUM}-V1`))).toEqual([]);
  });
  it('says what is wrong with a type once, and opens a port that uses it', () => {
    const p = project([block(1, 'main', 'code', [out('v', { type: { base: ENUM } })])], [mode({ values: [] })]);
    expect(found(p)).toMatchObject([{ rule: 'block-type', text: 'Type Mode: An enumeration has at least one value.', targets: [{ target: { item: pid(1, 1) } }] }]);
    expect(blockFaults(p, bid(1))).toEqual(['Type Mode: An enumeration has at least one value.']);
  });
  it('says two types with one name once, and a circle of structs once', () => {
    const struct = (n: number, name: string, base: string): BlockType => ({ id: `ICD-BTY-10000${n}`, name, kind: 'struct', members: [{ id: `ICD-BTY-10000${n}-M1`, name: 'm', place: 1, type: { base } }] });
    expect(rules(project([], [struct(2, 'S', 'bool'), struct(3, 's', 'bool')]))).toEqual(['block-type']);
    expect(found(project([], [struct(2, 'S', 'ICD-BTY-100003'), struct(3, 'T', 'ICD-BTY-100002')]))).toMatchObject([{ text: 'The types S and T hold themselves through the members. Choose another type for one of the members.' }]);
    expect(found(project([], [struct(2, 'S', 'ICD-BTY-999999')]))).toMatchObject([{ text: 'Type S: member m has a type that is gone. Choose another type.' }]);
  });
});

/** Found in the review of #475. */
describe('what no rule said, or said twice', () => {
  const passes = (n: number, name: string, from: string, more: Extra = {}) => block(n, name, 'code', [inn('i', from, more), out('o', { type: undefined, passesOn: pid(n, 1) })]);
  it('is an error for a signal that is only handed round, also with a delay and through a parent', () => {
    expect(found(inExec([passes(2, 'h', pid(2, 2), { delayed: true })]))).toMatchObject([{ rule: 'block-loop', level: 'Error', text: 'In exec, the value of h.i is only handed round in a circle, by h.i and h.o. No block makes it. Draw the line from a port that makes a value.', targets: [{ target: { block: bid(1), item: pid(2, 1) } }] }]);
    expect(rules(inExec([passes(2, 'h', pid(3, 2), { delayed: true }), passes(3, 'k', pid(2, 2))]))).toEqual(['block-loop']);
    const inner = block(2, 'h', 'parent', [inn('i', pid(2, 2), { delayed: true }), out('o', { from: pid(2, 1) })]);
    expect(rules(inExec([inner, block(3, 'c', 'code', [], { parent: bid(2) })]))).toEqual(['block-loop']);
    // Without a delay the loop is said, and no more.
    expect(rules(inExec([passes(2, 'h', pid(3, 2)), passes(3, 'k', pid(2, 2))]))).toEqual(['block-loop']);
  });
  it.each([0, -1, 1.5])('is an error for the set order %s', (order) => {
    expect(found(inExec([a({ order }), b()]))).toMatchObject([{ rule: 'block-order', level: 'Error', text: 'The set order of a is not a whole number from 1. Change it, or take it away.' }]);
  });
  it('is an error for a set order of a root', () => {
    expect(found(project([block(1, 'main', 'code', [], { order: 1 })]))).toMatchObject([{ rule: 'block-order', text: 'Block main is a root block, so it has no set order. Take the order away.' }]);
  });
  it('is an error for a delayed enumeration of a root that has no first value', () => {
    const type: BlockType = { id: 'ICD-BTY-100001', name: 'Mode', kind: 'enum', base: 'uint8', values: [{ id: 'ICD-BTY-100001-V100001', name: 'On', place: 1, number: '1' }] };
    const p = (delayed?: true, more: Extra = {}) => inExec([block(2, 'r', 'code', [inn('i', pid(1, 1), { type: { base: type.id }, delayed })])], [inn('mode', undefined, { type: { base: type.id }, ...more })], {}, [type]);
    expect(found(p(true))).toMatchObject([{ rule: 'block-type', level: 'Error', item: 'exec.mode', text: 'Port exec.mode is read with a delay, and Mode has no value with the number 0 for the first step. Mark the port optional and choose its first value, or give a value of Mode the number 0.' }]);
    expect(found(p())).toEqual([]);
    expect(found(p(true, { optional: true, initial: 'ICD-BTY-100001-V100001' }))).toEqual([]);
  });
  it('is an error for a delay on the out port of a logic block', () => {
    const p = (delayed?: true) => inExec([a({}, { type: BOOL }), block(3, 'l', 'logic', [inn('i', pid(2, 1), { type: BOOL }), out('o', { type: BOOL, from: pid(3, 1), delayed })]), block(4, 'c', 'code', [inn('z', pid(3, 2), { type: BOOL })])]);
    expect(found(p())).toEqual([]);
    expect(found(p(true))).toMatchObject([{ rule: 'block-line-place', level: 'Error', item: 'l.o' }]);
  });
  it.each(['__x', '_Foo'])('is an error for the name %s, which belongs to the compiler', (name) => {
    expect(found(inExec([a({ name }), b()]))).toMatchObject([{ rule: 'block-name', level: 'Error' }]);
    expect(found(inExec([a(), b({ name })]))).toMatchObject([{ rule: 'block-name', level: 'Error' }]);
    expect(rules(inExec([a({ name: '_x' }), b({ name: '_y' })]))).toEqual([]);
    // The generator refuses this one too.
    expect(found(inExec([a(), b({ name: 'y__z' })]))).toMatchObject([{ rule: 'block-name', level: 'Error' }]);
  });
  it('warns of a source path or class name that cannot be', () => {
    const p = (source: SoftwareBlock['source']) => found(inExec([a({ source }), b()]));
    expect(p({ form: 'function', path: '../a.cpp' })).toMatchObject([{ rule: 'block-source', level: 'Warning', text: 'Code block a: A source path starts at the source root and uses "/". It has no ".." and no "\\".' }]);
    expect(p({ form: 'class', path: 'a.cpp', symbol: 'nav Filter;' })).toMatchObject([{ rule: 'block-source' }]);
  });
  it('counts a port as read only by a line that is there', () => {
    const call = block(3, 'c', 'code', [['f', 'in', { call: { parameters: [] }, from: pid(2, 1) }]], { source: { form: 'class', path: 'src/c.cpp', symbol: 'C' } });
    expect(rules(inExec([a(), call]))).toEqual(['block-port-unread']);
  });
  it('says of a line that cannot be only that, and not its rates too', () => {
    const far = inExec([a(), b(), block(4, 'inner', 'parent', [], { rateHz: 10 }), block(5, 'c', 'code', [inn('z', pid(2, 1))], { parent: bid(4) })], [], { rateHz: 100 });
    expect(rules(far)).toEqual(['block-line-place']);
    // The line to the out port of a logic block belongs to its diagram, which has a rule of its own.
    const logic = block(4, 'l', 'logic', [inn('i', pid(2, 1)), out('o', { from: pid(2, 1) })], { rateHz: 10 });
    expect(rules(inExec([a(), logic], [], { rateHz: 100 }))).toEqual(['block-rate', 'block-port-unread']);
  });
  it('says of a logic diagram in a code block only that, and not its line to an out port too', () => {
    const p = project([block(1, 'm', 'code', [out('o', { type: BOOL, from: `${bid(1)}-E100001` })], { logic: { elements: [{ id: `${bid(1)}-E100001`, kind: 'constant', value: ['true'] }] } })]);
    expect(rules(p)).toEqual(['block-kind']);
  });
  it('says of a block whose parent is gone only that, and not its lines and rates too', () => {
    expect(rules(project([block(2, 'c', 'code', [inn('z', pid(9, 1))], { parent: bid(9) })]))).toEqual(['block-parent']);
    // Its neighbours do not hear of it either.
    expect(rules(inExec([a({ parent: bid(9) }), b()]))).toEqual(['block-parent']);
    const circle = project([block(1, 'c', 'parent', [], { parent: bid(2), rateHz: 10 }), block(2, 'd', 'parent', [], { parent: bid(1), rateHz: 20 })]);
    expect(rules(circle)).toEqual(['block-parent']);
  });
});

describe('the blocks that a fault keeps from being generated', () => {
  const nested = (more: Extra) => inExec([
    block(2, 'mid', 'parent', [out('r', { from: pid(3, 1), ...more })]), block(3, 'a', 'code', [out('x')], { parent: bid(2) }), block(4, 'c', 'code', [inn('y', pid(2, 1), { type: more.type ?? DOUBLE })]),
  ]);
  it('has the parent in which the line lies, for a line to its own out port', () => {
    expect(rules(nested({ type: BOOL }))).toEqual(['block-line-type']);
    expect(blockFaults(nested({ type: BOOL }), bid(2))).toHaveLength(1);
    expect(blockFaults(nested({ from: pid(9, 1) }), bid(2))).toHaveLength(1);
  });
  it('has every parent in which two signals have one name, though it is said once', () => {
    // x of a and x of c go into the parents 5 and 6.
    const reader = (n: number, parent: number): SoftwareBlock[] => [
      block(parent, `p${parent}`, 'parent', [inn('i', pid(2, 1)), inn('j', pid(3, 1))]),
      block(n, `r${n}`, 'code', [inn('i', pid(parent, 1)), inn('j', pid(parent, 2))], { parent: bid(parent) }),
    ];
    const p = inExec([a(), block(3, 'c', 'code', [out('x')]), ...reader(7, 5), ...reader(8, 6)]);
    expect(rules(p)).toEqual(['block-name']);
    for (const n of [1, 5, 6]) expect(blockFaults(p, bid(n)), `block ${n}`).toHaveLength(1);
  });
});

describe('a right model of every sort', () => {
  it('gives nothing: parents in parents, a value handed on, a delayed circle, calls of a root, an enumeration and existing types', () => {
    const types: BlockType[] = [
      { id: 'ICD-BTY-100001', name: 'Mode', kind: 'enum', base: 'int8', values: [{ id: 'ICD-BTY-100001-V100001', name: 'On', place: 1, number: '-1' }] },
      { id: 'ICD-BTY-100002', name: 'Queue', kind: 'opaque', header: 'q.hpp', cppName: 'q::Handle*', initial: 'nullptr' },
      { id: 'ICD-BTY-100003', name: 'Pose', kind: 'struct', header: '<pose.hpp>', cppName: 'nav::Pose<3, 2>', members: [{ id: 'ICD-BTY-100003-M100001', name: 'x', place: 1, type: { base: 'double', length: 3, unit: 'm' } }] },
      { id: 'ICD-BTY-100004', name: 'State', kind: 'struct', members: [{ id: 'ICD-BTY-100004-M100001', name: 'pose', place: 1, type: { base: 'ICD-BTY-100003' } }, { id: 'ICD-BTY-100004-M100002', name: 'mode', place: 2, type: { base: 'ICD-BTY-100001' }, initial: 'ICD-BTY-100001-V100001' }] },
    ];
    const [mode, queue, state] = ['ICD-BTY-100001', 'ICD-BTY-100002', 'ICD-BTY-100004'].map((base) => ({ base }));
    const call = { call: { parameters: [], returns: BOOL }, type: undefined };
    const p = inExec([
      block(2, 'outer', 'parent', [inn('q', pid(1, 1), { type: queue, rateChange: true }), out('state', { type: state, from: pid(3, 1), rateChange: true }), inn('back', pid(5, 2), { type: mode, delayed: true, rateChange: true })], { rateHz: 50 }),
      block(3, 'slow', 'parent', [out('state', { type: state, from: pid(4, 2) }), inn('q', pid(2, 1), { type: queue, rateChange: true }), inn('back', pid(2, 3), { type: mode, rateChange: true })], { parent: bid(2), rateHz: 10, startStep: 5 }),
      block(4, 'filter', 'code', [inn('q', pid(3, 2), { type: queue }), out('nav', { type: state }), inn('back', pid(3, 3), { type: mode }), out('q_out', { type: undefined, passesOn: pid(4, 1) }), ['tick', 'out', { ...call }]], { parent: bid(3) }),
      block(6, 'user', 'code', [inn('q', pid(4, 4), { type: queue }), inn('spare', undefined, { optional: true, initial: '1.5' })], { parent: bid(3), order: 3 }),
      block(5, 'modes', 'code', [inn('nav', pid(2, 2), { type: state, rateChange: true }), out('mode', { type: mode, initial: 'ICD-BTY-100001-V100001' }), inn('own', pid(5, 2), { type: mode, delayed: true })], { rateHz: 100 }),
    ], [inn('q', undefined, { type: queue }), ['tick', 'out', { ...call }], ['ask', 'in', { ...call }]], { rateHz: 100 }, types);
    expect(found(p).map((f) => f.text)).toEqual([]);
  });
});

describe('the whole', () => {
  it('knows the lines of a parent anew after each edit', () => {
    const p = inExec([a(), b()]);
    const kind = (x: Project) => blockItem(x, pid(3, 1))?.kind;
    const after = removeLine(p, pid(3, 1));
    if ('refused' in after) throw new Error(after.refused);
    const again = joinPorts(after.project, pid(2, 1), pid(3, 1));
    if ('refused' in again) throw new Error(again.refused);
    expect([kind(p), kind(after.project), kind(again.project), kind(p)]).toEqual(['line', 'port', 'line', 'line']);
  });

  it('is part of the checks, and names no bare ID', () => {
    const report = runChecks(withBlocks());
    const mine = report.findings.filter((f) => f.where === 'blocks');
    expect(mine.map((f) => f.rule)).toContain('block-rate');
    for (const f of mine) {
      expect(f.text).not.toMatch(/ICD-B/);
      expect(missingParts(withBlocks(), { screen: 'blocks', target: f.targets[0].target })).toEqual([]);
    }
  });

  it('neither hangs nor throws on wrong data', () => {
    const p = project([
      block(1, '', 'parent', [inn('a', pid(1, 1)), out('b', { from: pid(9, 9), type: { base: 'nothing' } })], { parent: bid(1), rateHz: -1, order: Number.NaN }),
      block(1, 'twin', 'logic', [out('c', { passesOn: pid(1, 1), initial: 'x' })], { startStep: 0.5 }),
      block(2, 'q', 'code', [inn('d', pid(2, 1), { delayed: true }), out('e', { passesOn: pid(2, 1), calls: pid(2, 2) })], { parent: bid(2) }),
    ], [{ id: 'ICD-BTY-1', name: '1', kind: 'enum' }, { id: 'ICD-BTY-1', name: '1', kind: 'struct' }]);
    expect(faultsOf(p).length).toBeGreaterThan(0);
  });

  it('judges 2,000 blocks inside each other', () => {
    const p = project(Array.from({ length: 2000 }, (_, i) => block(i + 1, `p${i}`, 'parent', [inn('i', i ? pid(i, 1) : undefined, i ? { delayed: true } : {})], { startStep: 2, ...(i && { parent: bid(i) }) })));
    const start = performance.now();
    expect(faultsOf(p).length).toBeGreaterThan(1999);
    expect(performance.now() - start).toBeLessThan(10000);
  });

  it('judges 2,000 blocks and 10,000 lines', () => {
    const inside = (parent: number, first: number, count: number) => Array.from({ length: count }, (_, i) => {
      const n = first + i;
      // Five in ports, fed by the block before: 10,000 lines in all.
      const ports = [out('x' + n), ...Array.from({ length: 5 }, (_, j) => inn(`i${j}`, i ? pid(n - 1, 1) : undefined, i ? {} : { optional: true }))];
      return block(n, `b${n}`, 'code', ports, { parent: bid(parent) });
    });
    for (const parents of [20, 1]) {
      const size = 2000 / parents;
      const p = project(Array.from({ length: parents }, (_, i) => [block(i + 1, `p${i}`, 'parent', [], { rateHz: 100 }), ...inside(i + 1, 100 + i * size, size)]).flat());
      const a = analyse(p);
      const start = performance.now();
      const findings = judge(a, blockRules).findings;
      const time = performance.now() - start;
      process.stdout.write(`block rules, ${parents} parents: ${time.toFixed(0)} ms, ${findings.length} findings\n`);
      // The last block of each parent is read by nothing.
      expect(findings).toHaveLength(parents);
      expect(time).toBeLessThan(5000);
    }
  });
});
