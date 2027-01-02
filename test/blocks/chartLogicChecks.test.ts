// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { renamePort, setBlockType } from '../../src/core/blocks/edit';
import { chartFaults } from '../../src/core/blocks/chart/faults';
import { chartOf } from '../../src/core/blocks/chart/record';
import { logicFaults } from '../../src/core/blocks/logic/rules';
import { logicOf } from '../../src/core/blocks/logic/record';
import { FINDING_RULES, judge } from '../../src/core/checks';
import { analyse } from '../../src/core/checks/analysis';
import { chartRules } from '../../src/core/checks/charts';
import { logicRules } from '../../src/core/checks/logic';
import type { BlockPort, ChartState, ChartTransition, LogicElement, Project, SoftwareBlock } from '../../src/core/model/types';
import { missingParts } from '../../src/core/targets';
import { sampleProject } from '../../src/webview/model/sample';
import { BLOCK, blockTypes, PORT, TYPE, withBlocks } from './fixture';

/** The rules `chart` and `logic` of Checks (#445, #448). */

const p = withBlocks();
const found = (x: Project) => judge(analyse(x), [...chartRules, ...logicRules]).findings;
const says = (x: Project) => found(x).map((f) => `${f.level} ${f.item}: ${f.text}`);
const change = (id: string, how: (b: SoftwareBlock) => SoftwareBlock, from = p): Project => ({ ...from, blocks: from.blocks!.map((b) => (b.id === id ? how(b) : b)) });
const ports = (id: string, how: (x: BlockPort) => BlockPort, from = p) => change(id, (b) => ({ ...b, ports: b.ports.map(how) }), from);
const states = (how: (s: ChartState) => ChartState) => change(BLOCK.modes, (b) => ({ ...b, chart: { ...b.chart!, states: b.chart!.states.map(how) } }));
const moves = (how: (all: ChartTransition[]) => ChartTransition[]) => change(BLOCK.modes, (b) => ({ ...b, chart: { ...b.chart!, transitions: how(b.chart!.transitions) } }));
const elements = (how: (all: LogicElement[]) => LogicElement[], from = p) => change(BLOCK.monitor, (b) => ({ ...b, logic: { elements: how(b.logic!.elements) } }), from);
const noRate = (from = p): Project => ({ ...from, blocks: from.blocks!.map(({ rateHz: _, startStep: __, ...b }) => b) });
const active = `${BLOCK.modes}-S100002`;
const [high, late] = [`${BLOCK.monitor}-E100001`, `${BLOCK.monitor}-E100002`];
const NO_TIME = ['Error exec/modes: The transition from "Standby" to "Active" waits for a time, but the block has no rate. Give the block a rate.', `Error exec/monitor: On delay "${late}" needs the rate of the block. Give the block a rate.`];

it('a right program has no finding, and a project without blocks is not even asked', () => {
  expect(found(p)).toEqual([]);
  const a = analyse(sampleProject());
  for (const r of [...chartRules, ...logicRules]) { expect(r.applies!(a)).toBe(false); expect(r.applies!(analyse(p))).toBe(true); expect(FINDING_RULES).toContain(r.id); }
});

describe('a chart', () => {
  it('a wrong condition names the block, the transition and the place, and opens it', () => {
    const x = moves((all) => [{ ...all[0], condition: 'alrm && mode' }, all[1]]);
    expect(says(x)).toEqual(['Error exec/modes: The transition from "Standby" to "Active" has a wrong condition. Line 1, column 1: the block has no port "alrm". Line 1, column 9: "mode" is an out port. A condition reads only in ports.']);
    const [f] = found(x);
    expect(f).toMatchObject({ id: `chart:${BLOCK.modes}/condition/${BLOCK.modes}-T100001`, rule: 'chart', where: 'blocks' });
    expect(f.targets).toEqual([{ label: 'exec/modes, transition from Standby to Active', action: 'Open', screen: 'blocks', target: { block: BLOCK.modes, item: `${BLOCK.modes}-T100001` } }]);
  });
  it('what has no clear meaning is an error, and what a person can want is a warning', () => {
    expect(says(states((s) => (s.id === active ? { ...s, during: [{ ...s.during![0], port: PORT.modesAlarm }] } : s)))).toEqual(['Error exec/modes: A during action of state "Active" is wrong. "alarm" is an in port. A chart sets only out ports.']);
    expect(says(moves((all) => [...all, { ...all[0], id: `${BLOCK.modes}-T100003`, condition: 'alarm' }]))).toEqual(['Error exec/modes: 2 transitions that leave state "Standby" have the order 1. Nothing says which one is first. Give each its own order.']);
    expect(says(states((s) => ({ ...s, name: 'Same' })))).toEqual(['Error exec/modes: Two states at the same level have the name "Same". Give each its own name.']);
    expect(says(moves((all) => [all[1]]))).toEqual(['Warning exec/modes: No way leads to state "Active". Draw a transition to it, or remove it.']);
    expect(says(states(({ during: _, entry: __, ...s }) => s))).toEqual(['Warning exec/modes: No state sets the out port "mode". It keeps its first value for ever. Set it in a state, or remove the port.']);
  });
  it('an accepted warning stays when a state gets another name, and not when its condition changes', () => {
    const inner = (condition: string, name = 'Active') => change(BLOCK.modes, (b) => ({ ...b, chart: { ...b.chart!, states: b.chart!.states.map((s) => (s.id === active ? { ...s, name, start: `${BLOCK.modes}-S100003` } : s)).concat({ id: `${BLOCK.modes}-S100003`, name: 'Inside', outer: active }),
      transitions: [...b.chart!.transitions, { id: `${BLOCK.modes}-T100003`, from: active, to: `${BLOCK.modes}-S100003`, condition, order: 1 }] } }));
    const at = (x: Project) => found(x).map(({ id, level, evidence }) => ({ id, level, evidence }));
    expect(at(inner('after(2, sec) || alarm'))).toEqual([{ id: `chart:${BLOCK.modes}/enters-again/${BLOCK.modes}-T100003`, level: 'Warning', evidence: 'after(2, sec) || alarm' }]);
    expect(at(inner('after(2, sec) || alarm', 'Other'))).toEqual(at(inner('after(2, sec) || alarm')));
    expect(at(inner('true'))[0].evidence).toBe('true');
  });
  it('a new name of a port or a value goes into the text, and a name that a merge left is found', () => {
    const renamed = renamePort(p, PORT.modesAlarm, 'warning');
    expect('project' in renamed && found(renamed.project)).toEqual([]);
    const type = blockTypes().find((t) => t.id === TYPE.mode)!;
    const named = setBlockType(p, { ...type, name: 'Phase' });
    expect('project' in named && found(named.project)).toEqual([]);
    expect(says({ ...p, blockTypes: p.blockTypes!.map((t) => (t.id === TYPE.mode ? { ...t, name: 'Phase' } : t)) })).toEqual([
      'Error exec/modes: An entry action of state "Standby" is wrong. "mode" is Phase and cannot be Mode::Standby.', 'Error exec/modes: A during action of state "Active" is wrong. "mode" is Phase and cannot be Mode::Active.',
    ]);
  });
});

describe('a logic block', () => {
  it('each finding names the element or the port and opens it', () => {
    const x = ports(BLOCK.monitor, (q) => (q.id === PORT.alarm ? { ...q, from: PORT.value } : q));
    expect(says(x)).toEqual(['Error exec/monitor: Port "alarm" gives a number (float64). A logic block gives only booleans. Compare the number with a limit, or use a code block.']);
    expect(found(x)[0].targets).toEqual([{ label: 'exec/monitor, alarm', action: 'Open', screen: 'blocks', target: { block: BLOCK.monitor, item: PORT.alarm } }]);
    const unit = ports(BLOCK.monitor, (q) => (q.id === PORT.value ? { ...q, type: { base: 'double', unit: 'm' } } : q));
    expect(says(unit)).toEqual(['Error exec/monitor: Comparison "too_high": what is written in it is in ft and "value" is in m. Both need the same unit.']);
    expect(found(unit)[0].targets).toEqual([{ label: 'exec/monitor, too_high', action: 'Open', screen: 'blocks', target: { block: BLOCK.monitor, item: high } }]);
  });
  it('an element that is not on the list, and one that is gone', () => {
    expect(says(elements((all) => [{ ...all[0], kind: 'divide' }, all[1]]))).toEqual(['Error exec/monitor: Element "too_high" is of the kind "divide", which a logic block does not have. Use a code block for it.']);
    expect(says(elements((all) => [all[1]]))).toEqual([`Error exec/monitor: Port 1 of On delay "${late}" has a line that begins at no in port and no element of the block. Draw the line again.`]);
  });
});

it('something that is gone is not shown by its ID', () => {
  const gone = (x: Project) => says(x).join('\n');
  const cases: [Project, string][] = [
    [states((s) => ({ ...s, entry: s.entry?.map((a) => ({ ...a, port: `${BLOCK.modes}-P999999` })) })), 'It sets a port that is gone. Choose another one, or remove the action.'],
    [moves((all) => [{ ...all[0], to: `${BLOCK.modes}-S999999` }, all[1]]), 'The transition from "Standby" to a state that is gone needs a state at both ends. Draw it again, or remove it.'],
    [elements((all) => [{ ...all[0], from: { 1: 'ICD-BLK-999999-P999999' } }, all[1]]), 'Port 1 of Comparison "too_high" has a line that begins at no in port and no element of the block. Draw the line again.'],
  ];
  for (const [x, text] of cases) { expect(gone(x)).toContain(text); expect(gone(x)).not.toContain('999999'); }
  // A port that became a call port is still there, and has its name.
  expect(gone(ports(BLOCK.modes, (q) => (q.id === PORT.mode ? { id: q.id, name: q.name, place: q.place, direction: q.direction, call: { parameters: [] } } : q)))).toContain('The block has no port "mode" that holds a value.');
});

describe('one cause gives one finding', () => {
  it('no rate is said once for a block, and the rate of any outer block ends it', () => {
    expect(says(noRate())).toEqual(NO_TIME);
    expect(says(change(BLOCK.exec, (b) => ({ ...b, rateHz: 10 }), noRate()))).toEqual([]);
  });
  it('a rate that is none, and a block in no program, are for the rules of blocks', () => {
    for (const rateHz of [0, -5]) expect(says(change(BLOCK.exec, (b) => ({ ...b, rateHz }), noRate()))).toEqual([]);
    expect(says({ ...noRate(), blocks: noRate().blocks!.filter((b) => b.id !== BLOCK.exec) })).toEqual([]);
  });
  it('so are an empty block, the names and types of ports, and a first value', () => {
    for (const x of [
      change(BLOCK.modes, ({ chart: _, ...b }) => b),
      change(BLOCK.monitor, ({ logic: _, ...b }) => ({ ...b, ports: b.ports.map(({ from: __, ...q }) => q) })),
      ports(BLOCK.modes, (q) => (q.id === PORT.mode ? { ...q, initial: '7' } : q)),
      ports(BLOCK.modes, (q) => (q.id === PORT.mode ? { ...q, name: 'true' } : q)),
      ports(BLOCK.modes, (q) => ({ ...q, name: 'alarm' })),
      ...[undefined, { base: 'ICD-BTY-999999' }, { base: TYPE.mode, length: 0 }].map((type) => ports(BLOCK.monitor, (q) => ({ ...q, type }))),
      // Conditions and actions use these ports, and nothing is said of each one.
      ...[undefined, { base: 'ICD-BTY-999999' }].map((type) => ports(BLOCK.modes, (q) => ({ ...q, type }))),
      // An enumeration of no whole number type.
      { ...ports(BLOCK.monitor, (q) => (q.id === PORT.value ? { ...q, type: { base: TYPE.mode } } : q)), blockTypes: p.blockTypes!.map((t) => (t.id === TYPE.mode ? { ...t, base: 'float' } : t)) },
    ]) expect(says(x)).toEqual([]);
    // The faults themselves are there, so nothing is run or generated from it.
    const kinds = (x: Project) => chartFaults(chartOf(x, BLOCK.modes), 1).map((f) => f.kind);
    expect(kinds(ports(BLOCK.modes, (q) => (q.id === PORT.mode ? { ...q, initial: '7' } : q)))).toEqual(['first-value']);
    expect(kinds(ports(BLOCK.modes, (q) => ({ ...q, type: undefined })))).toEqual(['port-type', 'port-type']);
    expect(logicFaults(logicOf(ports(BLOCK.monitor, (q) => ({ ...q, type: undefined })), BLOCK.monitor), 1).map((f) => f.kind)).toEqual(['port-type', 'port-type']);
  });
  it('so is a block around it without a rate that has another block with one inside', () => {
    const inside = (rateHz: number | undefined) => change(BLOCK.filter, (b) => ({ ...b, rateHz }), noRate());
    expect(says(inside(undefined))).toEqual(NO_TIME);
    expect(says(inside(25))).toEqual([]);
  });
  it('so is an enumeration that is wrong itself, in a port and in an element', () => {
    const mode = blockTypes().find((t) => t.id === TYPE.mode)!, [first, ...rest] = mode.values!;
    const constant = (from: Project) => elements((all) => [...all, { id: `${BLOCK.monitor}-E100009`, kind: 'constant', type: { base: TYPE.mode }, value: [first.id] }], from);
    expect(says(constant(p))).toEqual([]);
    for (const wrong of [{ values: undefined }, { base: 'float' }, { values: [{ ...first, number: 'x' }, ...rest] }, { values: [{ ...first, number: '300' }, ...rest] }, { values: [first, { ...first, id: `${TYPE.mode}-V100009`, number: '9' }, ...rest] }]) {
      const x = constant({ ...p, blockTypes: p.blockTypes!.map((t) => (t.id === TYPE.mode ? { ...t, ...wrong } : t)) });
      expect(says(x), JSON.stringify(wrong)).toEqual([]);
      // They cannot run all the same.
      expect(chartFaults(chartOf(x, BLOCK.modes), 1).map((f) => f.kind)).toEqual(['port-type']);
      expect(logicFaults(logicOf(x, BLOCK.monitor), 1).map((f) => f.kind)).toEqual(['element-type']);
    }
    // Of an element, no other rule says that its type is gone.
    expect(says(elements((all) => [{ ...all[0], type: { base: 'ICD-BTY-999999' } }, all[1]]))).toEqual(['Error exec/monitor: Comparison "too_high" has a type that is gone.']);
  });
  it('so are an array of no length, transitions without any state, and a port that is there twice', () => {
    for (const x of [
      ports(BLOCK.modes, (q) => ({ ...q, type: { ...q.type!, length: 0 } })),
      change(BLOCK.modes, (b) => ({ ...b, chart: { ...b.chart!, states: [] } })),
      ...[BLOCK.modes, BLOCK.monitor].flatMap((id) => [0, 1].map((i) => change(id, (b) => ({ ...b, ports: [...b.ports, b.ports[i]] })))),
    ]) expect(says(x)).toEqual([]);
    // With another name, no rule of names sees it.
    expect(says(change(BLOCK.modes, (b) => ({ ...b, ports: [...b.ports, { ...b.ports[0], name: 'other' }] })))).toEqual([`Error exec/modes: Two parts of the chart have the ID ${PORT.modesAlarm}. Each needs its own.`]);
  });
  it('what follows from a fault of the chart or the diagram is not said as well', () => {
    const twice = (x: Project) => found(x).map((f) => f.id);
    expect(twice(change(BLOCK.modes, (b) => ({ ...b, chart: { ...b.chart!, states: [...b.chart!.states, b.chart!.states[1]] } })))).toEqual([`chart:${BLOCK.modes}/same-id/${active}`]);
    expect(twice(elements((all) => [...all, all[0]]))).toEqual([`logic:${BLOCK.monitor}/same-id/${high}`]);
    // Two out ports with one name, and one state that sets both: the name is said by block-name.
    const other = `${BLOCK.modes}-P900001`;
    const both = change(BLOCK.modes, (b) => ({ ...b, ports: [...b.ports, { ...b.ports.find((q) => q.id === PORT.mode)!, id: other }], chart: { ...b.chart!, states: b.chart!.states.map((s) => (s.id === active ? { ...s, during: [...s.during!, { ...s.during![0], id: `${s.id}-A900001`, port: other }] } : s)) } }));
    expect(says(both)).toEqual([]);
    // The first state inside is in the wrong place. Only that is said.
    const inner = `${BLOCK.modes}-S100003`;
    const lost = change(BLOCK.modes, (b) => ({ ...b, chart: { ...b.chart!, states: [...b.chart!.states.map((s) => (s.id === active ? { ...s, start: inner } : s)), { id: inner, name: 'Inside', outer: `${BLOCK.modes}-S999999` }, { id: `${BLOCK.modes}-S100004`, name: 'More', outer: active }] } }));
    expect(says(lost)).toEqual(['Error exec/modes: State "Inside" is inside a state that is gone. Move it to where it belongs.']);
  });
  it('a right type that is not for a chart or a logic block is said here, and so is a word of the conditions as a name', () => {
    const struct = { ...p, blockTypes: [...p.blockTypes!, { id: 'ICD-BTY-900001', name: 'Position', kind: 'struct' as const }] };
    const held = (q: BlockPort) => ({ ...q, type: { base: 'ICD-BTY-900001' } });
    expect(says(ports(BLOCK.monitor, (q) => (q.id === PORT.value ? held(q) : q), struct))).toEqual(['Error exec/monitor: Port "value" has the type Position, which a logic block does not know.']);
    expect(says(ports(BLOCK.modes, (q) => (q.id === PORT.modesAlarm ? held(q) : q), struct))[0]).toContain('"alarm" has the type struct Position. A condition reads only a boolean, a number or an enumeration.');
    expect(says(ports(BLOCK.modes, (q) => (q.id === PORT.mode ? { ...q, name: 'after' } : q)))).toEqual(['Error exec/modes: A port cannot have the name "after". It is a word of the conditions.']);
  });
});

it('every address leads to something', () => {
  for (const x of [noRate(), elements((all) => [all[1]]), moves(() => []), states((s) => ({ ...s, outer: s.id })), change(BLOCK.modes, (b) => ({ ...b, chart: { ...b.chart!, start: undefined } })), change(BLOCK.modes, (b) => ({ ...b, chart: { ...b.chart!, states: [...b.chart!.states, { ...b.chart!.states[1], id: `${BLOCK.modes}-S100009`, name: 'More' }] } }))]) {
    expect(found(x).length).toBeGreaterThan(0);
    for (const f of found(x)) { expect(f.targets.length).toBeGreaterThan(0); for (const t of f.targets) { expect(t.target?.item, f.id).toBeTruthy(); expect(missingParts(x, t), f.id).toEqual([]); } }
  }
  expect(found(change(BLOCK.modes, (b) => ({ ...b, chart: { ...b.chart!, start: undefined } })))[0].targets).toEqual([{ label: 'exec/modes', action: 'Open', screen: 'blocks', target: { block: BLOCK.exec, item: BLOCK.modes } }]);
});

it('2,000 charts and logic blocks are judged in a moment', () => {
  const many = Array.from({ length: 1000 }, (_, i) => [BLOCK.monitor, BLOCK.modes].map((id, k) => {
    const own = `ICD-BLK-${300000 + 2 * i + k}`;
    return JSON.parse(JSON.stringify(p.blocks!.find((b) => b.id === id)).replaceAll(id, own)) as SoftwareBlock;
  })).flat();
  const whole = { ...p, blocks: [p.blocks![0], ...many] };
  const began = performance.now();
  expect(found(whole)).toEqual([]);
  // It takes some 50 ms alone. The room is for a busy computer.
  expect(performance.now() - began).toBeLessThan(3000);
});
