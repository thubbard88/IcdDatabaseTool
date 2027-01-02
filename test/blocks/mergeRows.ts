import * as edit from '../../src/core/blocks/edit';
import type { Result } from '../../src/core/blocks/edit';
import type { BlockPort, Project, SoftwareBlock } from '../../src/core/model/types';
import { resolvedOrder } from '../../src/core/blocks/order';
import { designOf } from '../../src/core/stored/migrate';
import { stored } from '../../src/core/stored/names';
import { block, type, type Edit } from './edits';
import { BLOCK, PORT, TYPE, withBlocks } from './fixture';

/** The table "Cases" of "Two people change one model" in docs/design/software-blocks.md, row by row. */

export const TASKS = { tasks: 'ICD-BLK-200000', a: 'ICD-BLK-200001', b: 'ICD-BLK-200002', c: 'ICD-BLK-200003', d: 'ICD-BLK-200004', guard: 'ICD-BLK-200005', box: 'ICD-BLK-200006', crate: 'ICD-BLK-200007', inner: 'ICD-BLK-200008' } as const;
const height = `${TASKS.a}-P100001`;
const [low, high] = [`${TASKS.guard}-S100001`, `${TASKS.guard}-S100002`];
const port = (id: string, name: string, direction: 'in' | 'out', more: Partial<BlockPort> = {}): BlockPort => ({ id, name, place: 1, direction, type: { base: 'double', unit: 'm' }, ...more });
const code = (id: string, name: string, more: Partial<SoftwareBlock> = {}): SoftwareBlock => ({ id, name, kind: 'code', parent: TASKS.tasks, ports: [], source: { form: 'function', path: `src/${name}.cpp` }, ...more });
/** A second program without a fault: four blocks that have nothing to do with each other, a chart that compares a height, and two boxes. */
const more = (): SoftwareBlock[] => [
  { id: TASKS.tasks, name: 'tasks', kind: 'parent', rateHz: 10, ports: [] },
  code(TASKS.a, 'a', { ports: [port(height, 'height', 'out', { initial: '0' })] }), code(TASKS.b, 'b'), code(TASKS.c, 'c'), code(TASKS.d, 'd'),
  {
    id: TASKS.guard, name: 'guard', kind: 'chart', parent: TASKS.tasks, ports: [port(`${TASKS.guard}-P100001`, 'height', 'in', { from: height }), { ...port(`${TASKS.guard}-P100002`, 'on', 'out'), type: { base: 'bool' } }],
    chart: {
      start: low, states: [{ id: low, name: 'Low', entry: [{ id: `${low}-A100001`, port: `${TASKS.guard}-P100002`, value: 'false' }] }, { id: high, name: 'High', entry: [{ id: `${high}-A100001`, port: `${TASKS.guard}-P100002`, value: 'true' }] }],
      transitions: [{ id: `${TASKS.guard}-T100001`, from: low, to: high, condition: 'height > 50', units: { [`${TASKS.guard}-P100001`]: 'm' }, order: 1 }],
    },
  },
  { id: TASKS.box, name: 'box', kind: 'parent', parent: TASKS.tasks, ports: [] }, { id: TASKS.crate, name: 'crate', kind: 'parent', parent: TASKS.tasks, ports: [] }, code(TASKS.inner, 'inner', { parent: TASKS.box }),
];
export const clean = (p: Project): Project => ({ ...p, committed: designOf(stored(p)), commitDraft: '' });
export const base: Project = clean((() => { const p = withBlocks(); return { ...p, blocks: [...p.blocks!, ...more()] as unknown as Project['blocks'] }; })());

export const by = (f: (p: Project) => Result): Edit => (p) => { const r = f(p); if ('refused' in r) throw new Error(r.refused); return r.project; };
export const inTurn = (...all: Edit[]): Edit => (p) => all.reduce((q, e) => e(q), p);
export const adds = (b: Partial<SoftwareBlock> & { id: string; name: string }): Edit => (p) => ({ ...p, blocks: [...p.blocks!, code(b.id, b.name, b)] as unknown as Project['blocks'] });
const values = (change: (v: { id: string; name: string; place: number; number: string }[]) => object[]): Edit => by((p) => { const t = p.blockTypes!.find((x) => x.id === TYPE.mode)!; return edit.setBlockType(p, { ...t, values: change(t.values as never) } as never); });
const value = (n: string, name: string, number: string): Edit => type(TYPE.mode, (t) => { t.values!.push({ id: `${TYPE.mode}-V${n}`, name, place: 3, number }); });
const active = `${BLOCK.modes}-S100002`;
const transition = (n: string, condition: string): Edit => block(BLOCK.modes, (b) => { b.chart!.transitions.push({ id: `${BLOCK.modes}-T${n}`, from: active, to: `${BLOCK.modes}-S100001`, condition, order: 2 }); });
const noActive = block(BLOCK.modes, (b) => { b.chart!.states = b.chart!.states.filter((s) => s.id !== active); b.chart!.transitions = []; });
const heightIn = (unit: string): Edit => inTurn(block(TASKS.a, (b) => { b.ports[0].type!.unit = unit; }), block(TASKS.guard, (b) => { b.ports[0].type!.unit = unit; }));
const order = (...set: [string, number][]): Edit => inTurn(...set.map(([id, n]) => by((p) => edit.setOrder(p, id, n))));

const readsFromD = inTurn(block(TASKS.d, (b) => { b.ports.push({ ...port(`${b.id}-P100001`, 'y', 'out'), initial: '0' }); }), block(TASKS.c, (b) => { b.ports.push(port(`${b.id}-P100001`, 'x', 'in', { from: `${TASKS.d}-P100001` })); }));

export interface Row {
  what: string;
  one: Edit;
  other: Edit;
  /** 'both': it goes through with both. 'choice': one question to answer, about this path. A text: does not fit, and every one of these words is said. */
  save: 'both' | { choice: RegExp } | { says: string[] };
  /** What both of them leave in the model. */
  holds?: (p: Project) => unknown;
}
const portOf = (p: Project, id: string) => p.blocks!.flatMap((b) => b.ports as BlockPort[]).find((x) => x.id === id)!;
const blockOf = (p: Project, id: string) => p.blocks!.find((b) => b.id === id)!;

export const ROWS: Row[] = [
  { what: 'joins a line to an in port / joins another', one: block(BLOCK.monitor, (b) => { b.ports[0].from = PORT.execPitch; }), other: block(BLOCK.monitor, (b) => { b.ports[0].from = PORT.navState; }), save: { choice: /P100001\/from$/ } },
  { what: 'renames a signal / joins it', one: by((p) => edit.renamePort(p, height, 'level')), other: adds({ id: 'ICD-BLK-500000', name: 'log', ports: [port('ICD-BLK-500000-P100001', 'x', 'in', { from: height })] }), save: 'both', holds: (p) => portOf(p, height).name === 'level' && portOf(p, 'ICD-BLK-500000-P100001').from === height },
  { what: 'removes a block / changes it', one: by((p) => edit.removeBlock(p, TASKS.b)), other: by((p) => edit.setBlock(p, TASKS.b, { description: 'other' })), save: { choice: /^blocks\/ICD-BLK-200002$/ } },
  { what: 'removes a block / joins a line into it', one: by((p) => edit.removeBlock(p, TASKS.b)), other: block(TASKS.b, (b) => { b.ports.push(port(`${b.id}-P100001`, 'x', 'in', { from: height })); }), save: { choice: /^blocks\/ICD-BLK-200002$/ } },
  { what: 'removes a block / joins a line from it', one: by((p) => edit.removeBlock(p, TASKS.a)), other: adds({ id: 'ICD-BLK-500000', name: 'log', ports: [port('ICD-BLK-500000-P100001', 'x', 'in', { from: height })] }), save: { says: ['log.x', 'comes from something that is gone', 'removed the block a', 'added the block log'] } },
  { what: 'sets an order / another on the same block', one: order([TASKS.b, 2]), other: order([TASKS.b, 3]), save: { choice: /order$/ } },
  { what: 'sets order 2 / order 2 on another block', one: order([TASKS.b, 2]), other: order([TASKS.c, 2]), save: { says: ['b and c have the same set order, 2', 'set the order of b to 2', 'set the order of c to 2'] } },
  { what: 'turns > into < / 50 into 60', one: block(BLOCK.monitor, (b) => { b.logic!.elements[0].op = '<'; }), other: block(BLOCK.monitor, (b) => { b.logic!.elements[0].value = ['60']; }), save: { choice: /E100001\/(op|value)$/ } },
  { what: 'joins another line to a delayed port / takes the delay away', one: block(BLOCK.monitor, (b) => { b.ports[0].from = PORT.navState; }), other: block(BLOCK.monitor, (b) => { delete b.ports[0].delayed; }), save: { choice: /P100001\/(from|delayed)$/ } },
  { what: 'changes m to ft / writes > 60 in a condition', one: heightIn('ft'), other: block(TASKS.guard, (b) => { b.chart!.transitions[0].condition = 'height > 60'; }), save: { says: ['guard', 'height', 'from m to ft', 'height > 60'] } },
  { what: 'changes m to ft / adds a condition with > 60', one: heightIn('ft'), other: block(TASKS.guard, (b) => { b.chart!.transitions.push({ id: `${TASKS.guard}-T200000`, from: high, to: low, condition: 'height < 60', units: { [b.ports[0].id]: 'm' }, order: 1 }); }), save: { says: ['guard', 'from m to ft', 'guard.High to Low'] } },
  { what: 'changes the unit of a port / the number that a logic block compares with it', one: block(BLOCK.monitor, (b) => { b.ports[0].type!.unit = 'm'; }), other: block(BLOCK.monitor, (b) => { b.logic!.elements[0].value = ['60']; }), save: { says: ['In monitor', 'from ft to m', 'monitor.too_high › Value from 50 to 60'] } },
  { what: 'adds a value / adds another', one: value('200000', 'Off', '2'), other: value('300000', 'Failed', '3'), save: 'both', holds: (p) => p.blockTypes!.find((t) => t.id === TYPE.mode)!.values!.length === 4 },
  { what: 'adds a value / adds one with its number', one: value('200000', 'Off', '2'), other: value('300000', 'Failed', '2'), save: { says: ['Mode', 'have the number 2', 'Mode::Off', 'Mode::Failed'] } },
  { what: 'adds a value / adds one with its name', one: value('200000', 'Off', '2'), other: value('300000', 'Off', '3'), save: { says: ['Mode', 'Off'] } },
  { what: 'removes a value / uses it in a port', one: type(TYPE.mode, (t) => { t.values!.splice(1, 1); }), other: block(BLOCK.modes, (b) => { b.ports[1].initial = `${TYPE.mode}-V100002`; }), save: { says: ['modes.mode', 'removed value Mode::Active', 'to Mode::Active'] } },
  { what: 'renames a value / writes an action with the old name', one: values((v) => v.map((x) => ({ ...x, name: x.name === 'Active' ? 'Running' : x.name }))), other: block(BLOCK.modes, (b) => { b.chart!.states[0].exit = [{ id: `${BLOCK.modes}-S100001-A200000`, port: PORT.mode, value: 'Mode::Active' }]; }), save: { says: ['In modes', 'has no value "Active"', 'the name Running'] } },
  { what: 'changes the rate / the start step', one: by((p) => edit.setRate(p, BLOCK.monitor, 50)), other: block(BLOCK.monitor, (b) => { b.startStep = 4; }), save: { choice: /rateHz|startStep/ } },
  { what: 'changes the rate of the parent / the start step', one: by((p) => edit.setRate(p, BLOCK.exec, 50)), other: block(BLOCK.monitor, (b) => { b.startStep = 4; }), save: { says: ['start step of monitor is 4', 'rate of exec from 100 Hz to 50 Hz', 'start step of monitor from 2 to 4'] } },
  { what: 'adds an LRU to a root / adds another', one: block(BLOCK.exec, (b) => { b.lrus = [...b.lrus!, 'ICD-DEV-999998']; }), other: block(BLOCK.exec, (b) => { b.lrus = [...b.lrus!, 'ICD-DEV-999999']; }), save: { choice: /lrus$/ } },
  { what: 'changes a member / another member', one: type(TYPE.navState, (t) => { t.members![0].name = 'level'; }), other: type(TYPE.navState, (t) => { t.members![1].name = 'bits'; }), save: 'both', holds: (p) => p.blockTypes![0].members!.map((m) => m.name).join() === 'level,bits' },
  { what: 'changes a member / the same field of it', one: type(TYPE.navState, (t) => { t.members![0].name = 'level'; }), other: type(TYPE.navState, (t) => { t.members![0].name = 'tall'; }), save: { choice: /M100001\/name$/ } },
  { what: 'changes a type / the same field of it', one: type(TYPE.navState, (t) => { t.name = 'Nav'; }), other: type(TYPE.navState, (t) => { t.name = 'State'; }), save: { choice: /name$/ } },
  { what: 'moves a block / adds a line between others', one: by((p) => edit.moveBlock(p, TASKS.b, TASKS.box)), other: block(TASKS.b, (b) => { b.description = 'other'; }), save: 'both', holds: (p) => blockOf(p, TASKS.b).parent === TASKS.box && blockOf(p, TASKS.b).description === 'other' },
  { what: 'moves a block / joins it to what is no neighbour then', one: by((p) => edit.moveBlock(p, TASKS.b, TASKS.box)), other: block(TASKS.b, (b) => { b.ports.push(port(`${b.id}-P100001`, 'x', 'in', { from: height })); }), save: { says: ['a.height to b.x is not possible', 'moved b into box', 'b.x'] } },
  { what: 'moves A into B / moves B into A', one: by((p) => edit.moveBlock(p, TASKS.box, TASKS.crate)), other: by((p) => edit.moveBlock(p, TASKS.crate, TASKS.box)), save: { says: ['box and crate are inside each other', 'moved box into crate', 'moved crate into box'] } },
  { what: 'changes a transition / removes its state', one: block(BLOCK.modes, (b) => { b.chart!.transitions[0].condition = 'alarm'; }), other: noActive, save: { choice: /T100001$/ } },
  { what: 'adds a transition / removes its state', one: transition('200000', 'alarm'), other: noActive, save: { says: ['In modes', 'a state that is gone', 'removed state modes.Active', 'added transition'] } },
  { what: 'adds a transition of order 2 / adds another', one: transition('200000', 'alarm'), other: transition('300000', '!alarm'), save: { says: ['In modes', 'leave state "Active" have the order 2'] } },
  { what: 'adds a block / adds one of the same name', one: adds({ id: 'ICD-BLK-500000', name: 'log' }), other: adds({ id: 'ICD-BLK-600000', name: 'log' }), save: { says: ['2 blocks in tasks have the name log', 'If they are the same thing, keep one of them'] } },
  { what: 'gives a signal a name / the same to another', one: by((p) => edit.renamePort(p, PORT.altitude, 'x')), other: by((p) => edit.renamePort(p, PORT.alarm, 'x')), save: { says: ['2 signals have the name x in exec', 'baro_alt of nav_filter', 'alarm of monitor'] } },
  { what: 'puts ports in another order / adds a port', one: by((p) => edit.movePort(p, PORT.navState, 1)), other: block(BLOCK.filter, (b) => { b.ports.push(port(`${b.id}-P500000`, 'extra', 'out', { place: 9, initial: '0' })); }), save: 'both', holds: (p) => portOf(p, PORT.navState).place < portOf(p, PORT.altitude).place && !!portOf(p, `${BLOCK.filter}-P500000`) },
  { what: 'renames a port of a chart / writes a condition with the old name', one: by((p) => edit.renamePort(p, PORT.modesAlarm, 'alert')), other: transition('200000', 'alarm'), save: { says: ['In modes', 'has no port "alarm"', 'the name alert'] } },
  { what: 'removes a type / uses it', one: inTurn(block(BLOCK.filter, (b) => { b.ports = b.ports.slice(0, 4); }), by((p) => edit.removeBlockType(p, TYPE.queue))), other: block(TASKS.b, (b) => { b.ports.push({ id: `${b.id}-P100001`, name: 'q', place: 1, direction: 'in', type: { base: TYPE.queue }, optional: true }); }), save: { says: ['b.q', 'type that is gone', 'removed the type Queue'] } },
  { what: 'closes a circle / takes the delay out of it', one: block(BLOCK.filter, (b) => { b.ports[0].from = PORT.alarm; b.ports[0].type = { base: 'bool' }; b.ports[0].rateChange = true; }), other: block(BLOCK.monitor, (b) => { delete b.ports[0].delayed; }), save: { says: ['nav_filter and monitor lead round in a circle', 'joined monitor.alarm to nav_filter.pitch', 'took away the delay of monitor.value'] } },
  { what: 'sets the order of two / of two others', one: order([TASKS.b, 1], [TASKS.a, 2]), other: order([TASKS.d, 3], [TASKS.c, 4]), save: 'both', holds: (p) => resolvedOrder(p, TASKS.tasks).order.slice(0, 4).join() === [TASKS.b, TASKS.a, TASKS.d, TASKS.c].join() },
  { what: 'lets c run first, but after d / lets b run fifth', one: inTurn(readsFromD, order([TASKS.c, 1])), other: order([TASKS.b, 5]), save: { says: ['In tasks', 'an order now that neither of you had: c now runs before b', 'the order of c to 1', 'set the order of b to 5', 'set the order of'] } },
];
