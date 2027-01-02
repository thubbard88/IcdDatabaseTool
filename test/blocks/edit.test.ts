// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { addBlock, addBlockType, addPort, joinPorts, moveBlock, movePort, removeBlock, removeBlockType, removeLine, removePort, renameBlock, renamePort, setBlock, setBlockKind, setBlockType, setOrder, setPlaces, setPort, setRate, setSource, whatGoesWith, type ChangedType, type Result } from '../../src/core/blocks/edit';
import { blockById, linesOf, portById, portsInOrder } from '../../src/core/blocks/find';
import { emptyProject } from '../../src/core/model/empty';
import type { Project, SoftwareBlock } from '../../src/core/model/types';
import { numbers } from '../../src/core/newNumbers';
import { BLOCK, blockPlaces, blockTypes, PORT, TYPE, withBlocks } from './fixture';

/* Issue #429: the edits of blocks, ports, lines, types and places. */

/** Any write to it, or to anything in it, throws. */
function frozen<T>(x: T): T {
  if (typeof x === 'object' && x !== null) { Object.values(x).forEach(frozen); Object.freeze(x); }
  return x;
}
const p: Project = frozen(withBlocks());
const from = () => numbers(() => 0);

const done = (r: Result) => { if ('refused' in r) throw new Error(r.refused); return r; };
const why = (r: Result): string => ('refused' in r ? r.refused : 'not refused');
const block = (x: Project, id: string) => blockById(x, id)!;
const port = (x: Project, id: string) => portById(x, id)!;
const ids = (list: { id: string }[] | undefined) => (list ?? []).map((x) => x.id);
const isSorted = (list: { id: string }[] | undefined) => expect(ids(list)).toEqual([...ids(list)].sort());
/** A parent beside exec: a second program. */
const withRoot = () => done(addBlock(p, { name: 'other', kind: 'parent' }, from()));

describe('one edit', () => {
  it('keeps every object that it does not touch', () => {
    const q = done(renameBlock(p, BLOCK.filter, 'filter')).project;
    expect(block(q, BLOCK.filter).name).toBe('filter');
    expect(block(p, BLOCK.filter).name).toBe('nav_filter');
    expect(q.blocks!.filter((b, i) => b !== p.blocks![i]).map((b) => b.id)).toEqual([BLOCK.filter]);
    expect(block(q, BLOCK.filter).ports).toBe(block(p, BLOCK.filter).ports);
    for (const key of ['blockTypes', 'blockPlaces', 'signals', 'devices'] as const) expect(q[key]).toBe(p[key]);
  });
  it('gives the project itself when nothing changes', () => {
    const same = [
      renameBlock(p, BLOCK.filter, 'nav_filter'), setBlockKind(p, BLOCK.filter, 'code'), moveBlock(p, BLOCK.filter, BLOCK.exec), setBlock(p, BLOCK.exec, {}), setRate(p, BLOCK.monitor, 25, 2), setOrder(p, BLOCK.filter, 1),
      setSource(p, BLOCK.filter, block(p, BLOCK.filter).source), renamePort(p, PORT.pitch, 'pitch'), movePort(p, PORT.pitch, 1), setPort(p, PORT.pitch, {}), joinPorts(p, PORT.altitude, PORT.value),
      setBlockType(p, blockTypes()[1] as ChangedType), setPlaces(p, BLOCK.exec, { [BLOCK.filter]: { x: 40, y: 40 } }),
    ];
    same.forEach((r, i) => expect(done(r).project, `edit ${i}`).toBe(p));
  });
  it('refuses what is not there, with a sentence', () => {
    const no = 'ICD-BLK-999999';
    const answers = [renameBlock(p, no, 'a'), removeBlock(p, no), moveBlock(p, no, undefined), addPort(p, no, { name: 'a', direction: 'in' }), renamePort(p, `${no}-P100001`, 'a'), removePort(p, `${no}-P100001`), removeLine(p, `${no}-P100001`), removeBlockType(p, 'ICD-BTY-999999'), setPlaces(p, no, {})];
    for (const r of answers) expect(why(r)).toMatch(/not there/);
    expect(whatGoesWith(p, no)).toEqual([]);
  });
});

describe('blocks', () => {
  it('adds a block with a new ID, and has no list without blocks', () => {
    const r = done(addBlock(p, { name: 'alt', kind: 'code', parent: BLOCK.exec }, from()));
    expect(r.id).toMatch(/^ICD-BLK-\d{6}$/);
    expect(block(r.project, r.id!)).toEqual({ id: r.id, name: 'alt', kind: 'code', parent: BLOCK.exec, ports: [] });
    isSorted(r.project.blocks);
    const first = done(addBlock(emptyProject(), { name: 'exec', kind: 'parent' }, from()));
    expect(first.project.blocks).toHaveLength(1);
    expect('blocks' in done(removeBlock(first.project, first.id!)).project).toBe(false);
  });
  it('refuses a name that is no name, is reserved, or is there already', () => {
    for (const name of ['', '1st', 'a b', 'class', 'int', 'std', 'Block', 'Outputs']) expect(why(addBlock(p, { name, kind: 'code', parent: BLOCK.exec })), name).not.toBe('not refused');
    expect(why(addBlock(p, { name: 'Monitor', kind: 'code', parent: BLOCK.exec }))).toMatch(/There is a block monitor/);
    expect(why(renameBlock(p, BLOCK.filter, 'modes'))).toMatch(/There is a block modes/);
    expect(why(addBlock(p, { name: 'EXEC', kind: 'parent' }))).toMatch(/There is a block exec/);
    expect(done(renameBlock(p, BLOCK.filter, 'Nav_filter')).project).not.toBe(p);
    // The same name in another place is fine.
    const other = withRoot();
    expect(done(addBlock(other.project, { name: 'monitor', kind: 'code', parent: other.id })).id).toBeDefined();
  });
  it('takes blocks inside a parent block only', () => {
    expect(why(addBlock(p, { name: 'a', kind: 'code', parent: BLOCK.filter }))).toMatch(/Only a parent block/);
    expect(why(moveBlock(p, BLOCK.modes, BLOCK.filter))).toMatch(/Only a parent block/);
  });
  it('changes the kind only of an empty block', () => {
    for (const id of [BLOCK.exec, BLOCK.filter, BLOCK.monitor, BLOCK.modes]) expect(why(setBlockKind(p, id, id === BLOCK.filter ? 'chart' : 'code')), id).toMatch(/only while it is empty/);
    const r = withRoot();
    expect(block(done(setBlockKind(r.project, r.id!, 'logic')).project, r.id!).kind).toBe('logic');
    const a = done(addPort(r.project, r.id!, { name: 'a', direction: 'in' }, from()));
    const b = done(addPort(a.project, r.id!, { name: 'b', direction: 'out' }, from()));
    const wired = done(joinPorts(b.project, a.id!, b.id!)).project;
    expect(why(setBlockKind(wired, r.id!, 'code'))).toMatch(/lines inside/);
  });
  it('refuses a parent that would contain itself, and ends on a damaged project', () => {
    const r = done(addBlock(p, { name: 'inner', kind: 'parent', parent: BLOCK.exec }, from()));
    expect(why(moveBlock(r.project, BLOCK.exec, r.id))).toMatch(/inside itself/);
    expect(why(moveBlock(r.project, BLOCK.exec, BLOCK.exec))).toMatch(/inside itself/);
    const round: Project = frozen({ ...p, blocks: p.blocks!.map((b) => (b.id === BLOCK.exec ? { ...b, parent: BLOCK.exec } : b)) });
    expect(done(removeBlock(round, BLOCK.exec)).project.blocks).toBeUndefined();
    expect(why(moveBlock(round, BLOCK.filter, BLOCK.exec))).toBe('not refused');
  });
  it('leaves no mark behind when a call line goes that a merge has left one at', () => {
    const marked = { ...p, blocks: p.blocks!.map((b) => (b.id === BLOCK.modes ? { ...b, ports: [...b.ports, { id: `${BLOCK.modes}-P100009`, name: 'ask', place: 9, direction: 'out' as const, call: { parameters: [] }, calls: PORT.clock, delayed: true as const }] } : b)) };
    const left = port(done(removePort(marked, PORT.clock)).project, `${BLOCK.modes}-P100009`);
    expect(left).toEqual({ id: `${BLOCK.modes}-P100009`, name: 'ask', place: 9, direction: 'out', call: { parameters: [] } });
  });
  it('takes out the lines to old neighbours when a block moves, and names them', () => {
    const other = withRoot();
    const r = done(moveBlock(frozen(other.project), BLOCK.monitor, other.id));
    expect(r.gone!.map((g) => [g.what, g.id])).toEqual([['line', PORT.execAlarm], ['line', PORT.value], ['line', PORT.modesAlarm]]);
    expect(r.gone![1].text).toBe('The line from nav_filter.baro_alt to monitor.value.');
    expect(block(r.project, BLOCK.monitor).parent).toBe(other.id);
    expect(port(r.project, PORT.value)).toEqual({ id: PORT.value, name: 'value', place: 1, direction: 'in', type: { base: 'double', unit: 'ft' } });
    // Its own inner line stays, and so does a line that has nothing to do with it.
    expect(port(r.project, PORT.alarm).from).toBe(`${BLOCK.monitor}-E100002`);
    expect(port(r.project, PORT.pitch)).toBe(port(p, PORT.pitch));
    expect(r.project.blockPlaces![0].at).toEqual({ [BLOCK.filter]: { x: 40, y: 40 } });
  });
  it('names the LRUs and ICD signals that a root loses inside a parent, and the order that a block loses as a root', () => {
    const other = withRoot();
    const r = done(moveBlock(other.project, BLOCK.exec, other.id));
    expect(r.gone!.map((g) => g.text)).toEqual([`Block exec loses the LRU ${p.devices[0].id}.`, 'Port exec.pitch loses what it is in the ICD.']);
    expect(block(r.project, BLOCK.exec)).not.toHaveProperty('lrus');
    expect(port(r.project, PORT.execPitch)).not.toHaveProperty('icd');
    const out = done(moveBlock(p, BLOCK.filter, undefined));
    expect(out.gone!.map((g) => g.text)).toContain('Block nav_filter loses its order 1.');
    expect(block(out.project, BLOCK.filter)).not.toHaveProperty('order');
  });
  it('lists all that goes with a block before it is removed', () => {
    const list = whatGoesWith(p, BLOCK.filter);
    expect(list.filter((g) => g.what === 'block').map((g) => g.id)).toEqual([BLOCK.filter]);
    expect(list.filter((g) => g.what === 'port')).toHaveLength(6);
    expect(list.filter((g) => g.what === 'line').map((g) => g.id)).toEqual([PORT.pitch, PORT.value]);
    const r = done(removeBlock(p, BLOCK.filter));
    expect(r.gone).toEqual(list);
    expect(ids(r.project.blocks)).toEqual([BLOCK.exec, BLOCK.monitor, BLOCK.modes]);
    for (const key of ['from', 'delayed', 'rateChange']) expect(port(r.project, PORT.value)).not.toHaveProperty(key);
    expect(block(r.project, BLOCK.modes)).toBe(block(p, BLOCK.modes));
    expect(r.project.blockPlaces![0].at).toEqual({ [BLOCK.monitor]: { x: 360, y: 40 } });
  });
  it('removes the blocks inside with a parent, and their places', () => {
    const r = done(removeBlock(p, BLOCK.exec));
    expect(r.gone!.filter((g) => g.what === 'block').map((g) => g.text)).toEqual(['Block exec.', 'Block exec.nav_filter.', 'Block exec.monitor.', 'Block exec.modes.']);
    expect('blocks' in r.project || 'blockPlaces' in r.project).toBe(false);
    expect(r.project.blockTypes).toBe(p.blockTypes);
  });
  it('sets the description and the LRUs of a root, sorted by ID', () => {
    const q = done(setBlock(p, BLOCK.exec, { description: 'Runs all.', lrus: [p.devices[1].uid!, p.devices[0].uid!] })).project;
    expect(block(q, BLOCK.exec).lrus).toEqual([p.devices[0].uid!, p.devices[1].uid!].sort());
    const bare = done(setBlock(q, BLOCK.exec, { description: undefined, lrus: [] })).project;
    expect(block(bare, BLOCK.exec)).not.toHaveProperty('lrus');
    expect(block(bare, BLOCK.exec)).not.toHaveProperty('description');
    expect(why(setBlock(p, BLOCK.filter, { lrus: [p.devices[0].uid!] }))).toMatch(/Only a root block/);
    expect(why(setBlock(p, BLOCK.exec, { lrus: ['nothing'] }))).toMatch(/LRU is not there/);
  });
  it('sets rate, start step and order', () => {
    // A start step that is left out stays, and one that is handed over as undefined goes.
    const q = done(setRate(p, BLOCK.monitor, 50)).project;
    expect([block(q, BLOCK.monitor).rateHz, block(q, BLOCK.monitor).startStep]).toEqual([50, 2]);
    expect(block(done(setRate(p, BLOCK.monitor, 50, undefined)).project, BLOCK.monitor)).not.toHaveProperty('startStep');
    expect(block(done(setOrder(p, BLOCK.monitor, 3)).project, BLOCK.monitor).order).toBe(3);
    expect(block(done(setOrder(p, BLOCK.filter, undefined)).project, BLOCK.filter)).not.toHaveProperty('order');
    for (const r of [setRate(p, BLOCK.monitor, 0), setRate(p, BLOCK.monitor, NaN), setRate(p, BLOCK.monitor, 25, 1.5), setOrder(p, BLOCK.monitor, 0), setOrder(p, BLOCK.exec, 1)]) expect(why(r)).not.toBe('not refused');
  });
  it('sets the source of a code block', () => {
    const q = done(setSource(p, BLOCK.filter, { form: 'function', path: 'src/nav/filter.cpp', symbol: '', target: undefined })).project;
    expect(block(q, BLOCK.filter).source).toEqual({ form: 'function', path: 'src/nav/filter.cpp' });
    expect(block(done(setSource(q, BLOCK.filter, undefined)).project, BLOCK.filter)).not.toHaveProperty('source');
    expect(why(setSource(p, BLOCK.monitor, { form: 'class' }))).toMatch(/Only a code block/);
    for (const source of [{ form: 'class', path: '/abs.cpp' }, { form: 'class', path: '../x.cpp' }, { form: 'class', symbol: '1x' }, { form: 'function', symbol: 'f' }, { form: 'class', target: 'a b' }] as const) expect(why(setSource(p, BLOCK.filter, source))).not.toBe('not refused');
  });
});

describe('ports', () => {
  it('adds a port at the last place, with IDs that begin with those of what it is in', () => {
    const call = { parameters: [{ id: '', name: 'b', place: 1, type: { base: 'bool' }, direction: 'in' as const }, { id: '', name: 'a', place: 2, type: { base: 'bool' }, direction: 'out' as const }] };
    const r = done(addPort(p, BLOCK.filter, { name: 'reset', direction: 'in', call }, from()));
    const added = port(r.project, r.id!);
    expect(added.place).toBe(7);
    expect(r.id).toMatch(new RegExp(`^${BLOCK.filter}-P\\d{6}$`));
    for (const a of added.call!.parameters) expect(a.id.startsWith(`${r.id}-A`)).toBe(true);
    isSorted(added.call!.parameters);
    isSorted(block(r.project, BLOCK.filter).ports);
    // A low number sorts before the old ports: the list follows the ID, not the time of adding.
    const low = done(addPort(p, BLOCK.exec, { name: 'first', direction: 'in' }, from()));
    expect(ids(block(low.project, BLOCK.exec).ports)[0]).toBe(low.id);
  });
  it('refuses two ports with one name, and a wrong name or type', () => {
    expect(why(addPort(p, BLOCK.filter, { name: 'baro_alt', direction: 'out' }))).toMatch(/Two out ports with one name would be one variable/);
    expect(why(renamePort(p, PORT.navState, 'baro_alt'))).toMatch(/one variable/);
    expect(why(addPort(p, BLOCK.filter, { name: 'pitch', direction: 'out' }))).toMatch(/a port pitch already/);
    expect(why(addPort(p, BLOCK.filter, { name: 'new', direction: 'out' }))).toMatch(/reserved word/);
    expect(why(addPort(p, BLOCK.filter, { name: 'step', direction: 'in', call: { parameters: [] } }))).toMatch(/cannot have the name step here/);
    for (const type of [{ base: 'float128' }, { base: 'bool', length: 0 }, { base: TYPE.mode, unit: 'm' }]) expect(why(addPort(p, BLOCK.filter, { name: 'x', direction: 'in', type }))).not.toBe('not refused');
    expect(why(addPort(p, BLOCK.filter, { name: 'x', direction: 'in', type: { base: 'bool' }, call: { parameters: [] } }))).toMatch(/no data type/);
  });
  it('sets type, optional, first value and what is passed on', () => {
    const q = done(setPort(p, PORT.pitch, { type: { base: 'float', unit: 'deg' }, optional: true, initial: '1.5' })).project;
    expect(port(q, PORT.pitch)).toMatchObject({ type: { base: 'float', unit: 'deg' }, optional: true, initial: '1.5', from: PORT.execPitch });
    // A first value of an in port has no meaning once the port is not optional.
    expect(port(done(setPort(q, PORT.pitch, { optional: undefined })).project, PORT.pitch)).not.toHaveProperty('initial');
    expect(port(done(setPort(p, PORT.altitude, { type: undefined })).project, PORT.altitude)).not.toHaveProperty('type');
    expect(port(done(setPort(p, PORT.handleOut, { passesOn: undefined })).project, PORT.handleOut)).not.toHaveProperty('passesOn');
    expect(why(setPort(p, PORT.pitch, { initial: '1' }))).toMatch(/optional/);
    expect(why(setPort(p, PORT.altitude, { initial: 'nan' }))).toMatch(/first value is/);
    expect(why(setPort(p, PORT.altitude, { optional: true }))).toMatch(/Only an in port/);
    expect(why(setPort(p, PORT.navState, { passesOn: PORT.altitude }))).toMatch(/Choose an in port/);
    expect(why(setPort(p, PORT.mode, { passesOn: PORT.modesAlarm }))).toMatch(/code block/);
    expect(why(setPort(p, PORT.pitch, { call: { parameters: [] } }))).toMatch(/Remove the lines/);
  });
  it('rewrites the name of a port in the text of its chart, and nowhere else', () => {
    const q = done(renamePort(p, PORT.modesAlarm, 'fault')).project;
    expect(block(q, BLOCK.modes).chart!.transitions.map((t) => t.condition)).toEqual(['duration(fault, sec) > 2', '!fault']);
    expect(block(q, BLOCK.modes).chart!.states).toBe(block(p, BLOCK.modes).chart!.states);
    expect(block(q, BLOCK.monitor)).toBe(block(p, BLOCK.monitor));
    // A line knows the ID, so it stays.
    expect(port(done(renamePort(p, PORT.altitude, 'alt')).project, PORT.value).from).toBe(PORT.altitude);
    // A port can have the name of a value of an enumeration, and an action keeps the ID of its port.
    const r = done(renamePort(p, PORT.mode, 'Standby')).project;
    expect(block(r, BLOCK.modes).chart).toBe(block(p, BLOCK.modes).chart);
  });
  it('moves a port to another position by numbers, and leaves the list sorted', () => {
    const q = done(movePort(p, PORT.navState, 1)).project;
    expect(portsInOrder(block(q, BLOCK.filter)).map((x) => [x.name, x.place])).toEqual([['nav_state', 1], ['pitch', 2], ['baro_alt', 3], ['read_clock', 4], ['queue', 5], ['queue_out', 6]]);
    expect(ids(block(q, BLOCK.filter).ports)).toEqual(ids(block(p, BLOCK.filter).ports));
    expect(port(q, PORT.clock)).toBe(port(p, PORT.clock));
    expect(portsInOrder(block(done(movePort(p, PORT.pitch, 99)).project, BLOCK.filter)).at(-1)!.name).toBe('pitch');
    expect(why(movePort(p, PORT.pitch, 0))).toMatch(/whole number/);
  });
  it('removes a port with its lines, and names them', () => {
    const r = done(removePort(p, PORT.alarm));
    expect(r.gone!.map((g) => [g.what, g.id])).toEqual([['port', PORT.alarm], ['line', PORT.execAlarm], ['line', PORT.alarm], ['line', PORT.modesAlarm]]);
    expect(portById(r.project, PORT.alarm)).toBeUndefined();
    expect(port(r.project, PORT.execAlarm)).not.toHaveProperty('from');
    const passed = done(removePort(p, PORT.handle));
    expect(port(passed.project, PORT.handleOut)).not.toHaveProperty('passesOn');
    expect(passed.gone!.at(-1)!.text).toMatch(/no longer passes on queue/);
    // Lines of a logic diagram from the port go too.
    const value = done(removePort(p, PORT.value));
    expect(block(value.project, BLOCK.monitor).logic!.elements[0]).not.toHaveProperty('from');
    expect(block(value.project, BLOCK.monitor).logic!.elements[1]).toBe(block(p, BLOCK.monitor).logic!.elements[1]);
    expect(value.gone!.map((g) => g.id)).toContain(`${BLOCK.monitor}-E100001.1`);
  });
});

describe('IDs that went', () => {
  /** Always starts at the lowest number, so only what is noted keeps an ID from being given again. */
  const low = () => numbers(() => 0);
  const again = (x: Project, edit: (x: Project) => Result) => { const added = done(edit(x)); return { added: added.id!, without: (remove: (y: Project, id: string) => Result) => done(edit(done(remove(added.project, added.id!)).project)).id! }; };
  it('are not given again, for a block, a port and a type', () => {
    const edits: [(x: Project) => Result, (x: Project, id: string) => Result][] = [
      [(x) => addBlock(x, { name: 'new_block', kind: 'code' }, low()), removeBlock],
      [(x) => addPort(x, BLOCK.filter, { name: 'extra', direction: 'in' }, low()), removePort],
      [(x) => addBlockType(x, { name: 'Box', kind: 'struct' }, low()), removeBlockType],
    ];
    for (const [add, remove] of edits) {
      const first = again(p, add);
      expect(first.without(remove)).not.toBe(first.added);
    }
  });
  it('are not given again for a parameter, a member and a value', () => {
    const call = (name: string) => ({ parameters: [{ id: '', name, place: 1, type: { base: 'bool' }, direction: 'in' as const }] });
    const port = done(addPort(p, BLOCK.filter, { name: 'reset', direction: 'in', call: call('a') }, low()));
    const first = portById(port.project, port.id!)!.call!.parameters[0].id;
    const none = done(setPort(port.project, port.id!, { call: { parameters: [] } }, low())).project;
    expect(none.removedIds).toHaveProperty([first]);
    expect(portById(done(setPort(none, port.id!, { call: call('b') }, low())).project, port.id!)!.call!.parameters[0].id).not.toBe(first);

    for (const [type, key, entry] of [[blockTypes()[0], 'members', { name: 'z', place: 9, type: { base: 'bool' } }], [blockTypes()[1], 'values', { name: 'Z', place: 9, number: '9' }]] as const) {
      const old = (type as ChangedType)[key]!;
      const add = (x: Project) => done(setBlockType(x, { ...type, [key]: [...old, entry] } as ChangedType, low())).project;
      const idOf = (x: Project) => x.blockTypes!.find((t) => t.id === type.id)![key]!.find((m) => m.name === entry.name)!.id;
      const added = add(p);
      const removed = done(setBlockType(added, { ...type, [key]: old } as ChangedType, low())).project;
      expect(removed.removedIds).toHaveProperty([idOf(added)]);
      expect(idOf(add(removed))).not.toBe(idOf(added));
    }
  });
  it('names the unit of a condition that goes with a port', () => {
    const unit = { ...p, blocks: p.blocks!.map((b) => (b.id === BLOCK.modes ? { ...b, chart: { ...b.chart!, transitions: b.chart!.transitions.map((t, i) => (i ? t : { ...t, units: { [PORT.modesAlarm]: 'm' } })) } } : b)) } as Project;
    const r = done(removePort(unit, PORT.modesAlarm));
    expect(r.gone!.map((g) => g.text)).toContain('The transition from Standby to Active in modes loses the unit of alarm.');
    expect(block(r.project, BLOCK.modes).chart!.transitions[0]).not.toHaveProperty('units');
  });
});

describe('lines', () => {
  const free = () => done(removeLine(p, PORT.value)).project;
  it('joins an out port to an in port, and removes a line', () => {
    const r = done(removeLine(p, PORT.value));
    expect(r.gone).toEqual([{ id: PORT.value, what: 'line', text: 'The line from nav_filter.baro_alt to monitor.value.' }]);
    for (const key of ['from', 'delayed', 'rateChange']) expect(port(r.project, PORT.value)).not.toHaveProperty(key);
    const q = done(joinPorts(r.project, PORT.altitude, PORT.value, { rateChange: true }));
    expect(q.id).toBe(PORT.value);
    expect(port(q.project, PORT.value)).toMatchObject({ from: PORT.altitude, rateChange: true });
    expect(linesOf(q.project, BLOCK.exec).map((l) => l.id)).toContain(PORT.value);
  });
  it('changes the marks of a line that is there, and keeps what is left out', () => {
    const q = done(joinPorts(p, PORT.altitude, PORT.value, { delayed: false })).project;
    expect(port(q, PORT.value)).toMatchObject({ from: PORT.altitude, rateChange: true });
    expect(port(q, PORT.value)).not.toHaveProperty('delayed');
  });
  it('refuses a second writer', () => {
    expect(why(joinPorts(p, PORT.navState, PORT.value))).toMatch(/has a line already/);
    const more = done(addPort(p, BLOCK.exec, { name: 'more', direction: 'in' }, from()));
    expect(why(joinPorts(more.project, more.id!, PORT.execAlarm))).toMatch(/has a line already/);
  });
  it('refuses a line between two ports of one block, but for a delay', () => {
    const r = done(addPort(free(), BLOCK.monitor, { name: 'loud', direction: 'in' }, from()));
    expect(why(joinPorts(r.project, PORT.alarm, r.id!))).toMatch(/needs a delay/);
    const looped = done(joinPorts(r.project, PORT.alarm, r.id!, { delayed: true })).project;
    expect(port(looped, r.id!).delayed).toBe(true);
    expect(why(joinPorts(looped, PORT.alarm, r.id!, { delayed: false }))).toMatch(/needs a delay/);
    expect(why(joinPorts(r.project, PORT.value, r.id!))).toMatch(/two ports of one block/);
  });
  it('takes a rate change, but no delay, on the out port of a parent', () => {
    const bare = done(removeLine(p, PORT.execAlarm)).project;
    expect(why(joinPorts(bare, PORT.alarm, PORT.execAlarm, { delayed: true }))).toMatch(/Only an in port can have a delay/);
    expect(port(done(joinPorts(bare, PORT.alarm, PORT.execAlarm, { rateChange: true })).project, PORT.execAlarm).rateChange).toBe(true);
    expect(done(joinPorts(bare, PORT.execPitch, PORT.execAlarm)).id).toBe(PORT.execAlarm);
  });
  it('refuses what is no line', () => {
    const q = free();
    const other = done(addBlock(q, { name: 'far', kind: 'code' }, from()));
    const far = done(addPort(other.project, other.id!, { name: 'x', direction: 'in' }, from()));
    const answers = [
      joinPorts(far.project, PORT.altitude, far.id!), // a root in port
      joinPorts(q, PORT.altitude, PORT.alarm), // out port of a logic block
      joinPorts(q, PORT.altitude, PORT.navState), // out port of a code block
      joinPorts(q, PORT.pitch, PORT.value), // an in port of a neighbour
      joinPorts(q, PORT.execAlarm, PORT.value), // the out port of the parent
      joinPorts(q, PORT.clock, PORT.value), // a call port and a value
      joinPorts(far.project, far.id!, PORT.value), // another program
    ];
    answers.forEach((r, i) => expect(why(r), `line ${i}`).not.toBe('not refused'));
    expect(why(removeLine(p, `${BLOCK.monitor}-E100001.1`))).toMatch(/not there/);
  });
  it('joins and removes a call line, stored at the caller', () => {
    const server = done(addPort(p, BLOCK.monitor, { name: 'read_clock', direction: 'in', call: { parameters: [] } }, from()));
    const caller = done(addPort(server.project, BLOCK.modes, { name: 'clock', direction: 'out', call: { parameters: [] } }, from()));
    const q = done(joinPorts(caller.project, caller.id!, server.id!));
    expect(q.id).toBe(caller.id);
    expect(port(q.project, caller.id!).calls).toBe(server.id);
    expect(why(joinPorts(q.project, caller.id!, server.id!, { delayed: true }))).toMatch(/no delay/);
    const removed = done(removeBlock(q.project, BLOCK.monitor));
    expect(port(removed.project, caller.id!)).not.toHaveProperty('calls');
    expect(removed.gone!.map((g) => g.text)).toContain('The call from modes.clock to monitor.read_clock.');
    expect(port(done(removeLine(q.project, caller.id!)).project, caller.id!)).not.toHaveProperty('calls');
  });
});

describe('types', () => {
  const [navState, mode] = blockTypes() as ChangedType[];
  it('adds a type, with members and values by ID', () => {
    const r = done(addBlockType(p, { name: 'Reason', kind: 'enum', base: 'int8', values: [{ name: 'None', place: 1, number: '0' }, { name: 'Lost', place: 2, number: '-1' }] }, from()));
    const added = r.project.blockTypes!.find((t) => t.id === r.id)!;
    for (const v of added.values!) expect(v.id.startsWith(`${r.id}-V`)).toBe(true);
    isSorted(added.values);
    isSorted(r.project.blockTypes);
    expect(r.project.blockTypes!.filter((t) => t !== added)).toEqual(p.blockTypes);
  });
  it('refuses a type that has no meaning', () => {
    const value = (number: string, name = 'A') => ({ name, place: 1, number });
    const bad: Parameters<typeof addBlockType>[1][] = [
      { name: 'mode', kind: 'struct' }, { name: 'class', kind: 'struct' },
      { name: 'E', kind: 'enum', base: 'uint8', values: [] }, { name: 'E', kind: 'enum', base: 'float', values: [value('0')] },
      { name: 'E', kind: 'enum', base: 'uint8', values: [value('256')] }, { name: 'E', kind: 'enum', base: 'uint8', values: [value('0'), value('0', 'B')] },
      { name: 'S', kind: 'struct', header: 'a.hpp' }, { name: 'O', kind: 'opaque' }, { name: 'O', kind: 'opaque', cppName: 'a&' },
      { name: 'O', kind: 'opaque', cppName: 'a', header: '../a.hpp' }, { name: 'O', kind: 'opaque', cppName: 'a', initial: 'f(); g()' }, { name: 'O', kind: 'opaque', cppName: 'a', initial: 'f(1' },
      { name: 'S', kind: 'struct', members: [{ name: 'a', place: 1, type: { base: 'nothing' } }] },
    ];
    bad.forEach((t, i) => expect(why(addBlockType(p, t)), `type ${i}`).not.toBe('not refused'));
    expect(done(addBlockType(p, { name: 'M', kind: 'opaque', cppName: 'const la::Matrix<2, 2>*', header: '<la/matrix>', initial: 'la::Matrix<2,2>::Zero()' })).id).toBeDefined();
    const inside = { ...navState, members: [...navState.members!, { name: 'again', place: 3, type: { base: TYPE.navState } }] };
    expect(why(setBlockType(p, inside))).toMatch(/hold itself/);
  });
  it('writes a new name of a type and of a value into the text of the charts', () => {
    const q = done(setBlockType(p, { ...mode, name: 'State', values: mode.values!.map((v) => (v.name === 'Active' ? { ...v, name: 'Running' } : v)) })).project;
    const states = block(q, BLOCK.modes).chart!.states;
    expect([states[0].entry![0].value, states[1].during![0].value]).toEqual(['State::Standby', 'State::Running']);
    expect(block(q, BLOCK.filter)).toBe(block(p, BLOCK.filter));
    expect(q.blockTypes![0]).toBe(p.blockTypes![0]);
    expect(q.blockTypes![1].values![0]).toBe(p.blockTypes![1].values![0]);
  });
  it('does not remove a value or a type that is in use, and says where it is used', () => {
    expect(why(setBlockType(p, { ...mode, values: [mode.values![1]] }))).toBe('Value Standby is in use, so it cannot be removed. It is used by port modes.mode, the chart of modes.');
    expect(why(removeBlockType(p, TYPE.mode))).toMatch(/It is used by port modes\.mode, the chart of modes/);
    expect(why(removeBlockType(p, TYPE.queue))).toMatch(/port nav_filter\.queue/);
    expect(why(setBlockType(p, { id: TYPE.mode, name: 'Mode', kind: 'struct' }))).toMatch(/kind cannot change/);
    const more = done(addBlockType(p, { name: 'Box', kind: 'struct', members: [] }, from()));
    expect(done(removeBlockType(more.project, more.id!)).project.blockTypes).toEqual(p.blockTypes);
    expect('blockTypes' in done(removeBlockType({ ...p, blocks: undefined, blockTypes: [blockTypes()[0]] }, TYPE.navState)).project).toBe(false);
  });
});

/* Found in the review of this part (issue #455). */
describe('nothing is left behind, and nothing goes without a word', () => {
  const change = (id: string, to: (b: SoftwareBlock) => SoftwareBlock): Project => frozen({ ...p, blocks: p.blocks!.map((b) => (b.id === id ? to(b) : b)) });

  it('takes the actions of a chart out with the port that they set, and names them', () => {
    const units = { [PORT.mode]: 'm', [PORT.modesAlarm]: 's' };
    const q = change(BLOCK.modes, (b) => ({ ...b, chart: { ...b.chart!, transitions: b.chart!.transitions.map((t, i) => (i ? t : { ...t, units })) } }));
    const r = done(removePort(q, PORT.mode));
    const chart = block(r.project, BLOCK.modes).chart!;
    expect(chart.states[0]).not.toHaveProperty('entry');
    expect(chart.states[1]).not.toHaveProperty('during');
    expect(chart.transitions[0].units).toEqual({ [PORT.modesAlarm]: 's' });
    expect(chart.transitions[1]).toBe(block(q, BLOCK.modes).chart!.transitions[1]);
    expect(r.gone!.map((g) => g.text)).toEqual(['Port modes.mode.', 'State modes.Standby no longer sets mode.', 'State modes.Active no longer sets mode.', 'The transition from Standby to Active in modes loses the unit of mode.']);
    // Text stays as typed, so the chart is the same when no action sets the port.
    expect(block(done(removePort(p, PORT.modesAlarm)).project, BLOCK.modes).chart).toBe(block(p, BLOCK.modes).chart);
  });
  it('takes the line from a block to itself out when it becomes a root, whose in ports take no line', () => {
    const r = done(addPort(p, BLOCK.monitor, { name: 'last', direction: 'in' }, from()));
    const looped = done(joinPorts(r.project, PORT.alarm, r.id!, { delayed: true })).project;
    const out = done(moveBlock(looped, BLOCK.monitor, undefined));
    expect(port(out.project, r.id!)).toEqual({ id: r.id, name: 'last', place: 3, direction: 'in' });
    expect(out.gone!.map((g) => g.text)).toContain('The line from monitor.alarm to monitor.last.');
    // Into another parent it goes along.
    const other = done(addBlock(looped, { name: 'other', kind: 'parent' }, from()));
    expect(port(done(moveBlock(other.project, BLOCK.monitor, other.id)).project, r.id!).from).toBe(PORT.alarm);
  });
  it('does not remove a type while a first value names one of its values', () => {
    const r = done(addBlockType(p, { name: 'Reason', kind: 'enum', base: 'int8', values: [{ name: 'None', place: 1, number: '0' }] }, from()));
    const value = r.project.blockTypes!.find((t) => t.id === r.id)!.values![0].id;
    const typed = done(setPort(done(setPort(r.project, PORT.altitude, { type: { base: r.id! }, initial: value })).project, PORT.altitude, { type: { base: 'double' } })).project;
    expect(why(removeBlockType(typed, r.id!))).toMatch(/port nav_filter\.baro_alt/);
  });
  it('makes no call port of one whose value is used inside the block', () => {
    const bare = done(removeLine(p, PORT.value)).project;
    expect(why(setPort(bare, PORT.value, { type: undefined, call: { parameters: [] } }))).not.toBe('not refused');
    const untyped = done(setPort(bare, PORT.value, { type: undefined })).project;
    expect(why(setPort(untyped, PORT.value, { call: { parameters: [] } }))).toMatch(/uses the value of port value inside/);
  });
  it('keeps the fields of a type that are not handed over, and takes away those that are undefined', () => {
    const q = done(setBlockType(p, { id: TYPE.queue, name: 'Handle', kind: 'opaque' })).project;
    expect(q.blockTypes![2]).toEqual({ ...blockTypes()[2], name: 'Handle' });
    expect(done(setBlockType(p, { id: TYPE.queue, name: 'Queue', kind: 'opaque', initial: undefined })).project.blockTypes![2]).not.toHaveProperty('initial');
  });
  it('gives a new ID to a member or a parameter with an ID that is not in the record', () => {
    const member = (id: string) => ({ id, name: 'more', place: 3, type: { base: 'bool' } });
    const navState = blockTypes()[0] as ChangedType;
    for (const id of [`${TYPE.navState}-Mx`, `${TYPE.navState}-M777777`]) {
      const q = done(setBlockType(p, { ...navState, members: [...navState.members!, member(id)] }, from())).project;
      const made = q.blockTypes![0].members!.find((m) => m.name === 'more')!.id;
      expect(made).toMatch(/-M\d{6}$/);
      expect(made).not.toBe(id);
    }
    const q = done(setPort(p, PORT.clock, { call: { parameters: [{ ...member(`${PORT.clock}-Ax`), direction: 'in' }] } }, from())).project;
    expect(port(q, PORT.clock).call!.parameters[0].id).toMatch(/-A\d{6}$/);
  });
  it('makes no line from a port to itself, and no second line, in a damaged project', () => {
    const round = change(BLOCK.exec, (b) => ({ ...b, parent: BLOCK.exec, ports: b.ports.map(({ from: _from, ...x }) => x) }));
    expect(why(joinPorts(round, PORT.execAlarm, PORT.execAlarm))).toMatch(/two ports of one block/);
    const both = change(BLOCK.modes, (b) => ({ ...b, ports: b.ports.map(({ from: _from, ...x }) => (x.id === PORT.modesAlarm ? { ...x, calls: PORT.clock } : x)) }));
    expect(why(joinPorts(both, PORT.alarm, PORT.modesAlarm))).toMatch(/has a call line already/);
  });
  it('changes no kind while a line that comes from nothing lies inside', () => {
    const q = change(BLOCK.exec, (b) => ({ ...b, ports: b.ports.map((x) => (x.from ? { ...x, from: 'ICD-BLK-999999-P999999' } : x)) }));
    const alone = frozen({ ...q, blocks: q.blocks!.slice(0, 1) });
    expect(why(setBlockKind(alone, BLOCK.exec, 'code'))).toMatch(/lines inside/);
  });
});

describe('places', () => {
  it('sets and takes away places, and keeps the others', () => {
    const q = done(setPlaces(p, BLOCK.exec, { [BLOCK.modes]: { x: 1, y: 2 }, [BLOCK.filter]: undefined })).project;
    expect(q.blockPlaces![0].at).toEqual({ [BLOCK.monitor]: { x: 360, y: 40 }, [BLOCK.modes]: { x: 1, y: 2 } });
    expect(q.blockPlaces![1]).toBe(p.blockPlaces![1]);
    expect(q.blocks).toBe(p.blocks);
    const one = done(setPlaces(p, BLOCK.monitor, { [`${BLOCK.monitor}-E100001`]: undefined })).project;
    expect('blockPlaces' in done(setPlaces(one, BLOCK.exec, { [BLOCK.filter]: undefined, [BLOCK.monitor]: undefined })).project).toBe(false);
    const added = done(setPlaces({ ...p, blockPlaces: [blockPlaces()[1]] }, BLOCK.exec, { [BLOCK.filter]: { x: 0, y: 0 } })).project;
    isSorted(added.blockPlaces);
    expect(why(setPlaces(p, BLOCK.exec, { [BLOCK.filter]: { x: NaN, y: 0 } }))).toMatch(/two numbers/);
  });
  it('takes places only for what is drawn inside the block', () => {
    const at = { x: 1, y: 1 };
    for (const key of [BLOCK.exec, 'ICD-BLK-999999', `${BLOCK.monitor}-E100001`, 'nonsense', PORT.value]) expect(done(setPlaces(p, BLOCK.exec, { [key]: at })).project, key).toBe(p);
    for (const [parent, key] of [[BLOCK.exec, BLOCK.modes], [BLOCK.exec, PORT.execPitch], [BLOCK.monitor, `${BLOCK.monitor}-E100002`], [BLOCK.modes, `${BLOCK.modes}-S100001`]]) {
      expect(done(setPlaces(p, parent, { [key]: at })).project.blockPlaces!.find((d) => d.id === parent)!.at[key], key).toEqual(at);
    }
  });
});

describe('speed', () => {
  it('makes one edit of 2,000 blocks and 10,000 lines in under 50 ms', () => {
    const id = (n: number) => `ICD-BLK-${200000 + n}`;
    const big: SoftwareBlock[] = [{ id: id(0), name: 'top', kind: 'parent', ports: [] }];
    for (let n = 1; n <= 2000; n++) {
      const ports: SoftwareBlock['ports'] = [{ id: `${id(n)}-P100000`, name: 'out', place: 1, direction: 'out', type: { base: 'bool' } }];
      // Five lines into each block, from blocks before it.
      for (let i = 1; i <= 5; i++) ports.push({ id: `${id(n)}-P${100000 + i}`, name: `in${i}`, place: i + 1, direction: 'in', type: { base: 'bool' }, from: `${id(Math.max(1, n - i))}-P100000` });
      big.push({ id: id(n), name: `b${n}`, kind: 'code', parent: id(0), ports });
    }
    const edits: ((q: Project) => Result)[] = [
      (q) => renameBlock(q, id(1000), 'x'), (q) => removeBlock(q, id(1000)), (q) => renamePort(q, `${id(1000)}-P100001`, 'y'),
      (q) => addBlock(q, { name: 'z', kind: 'code', parent: id(0) }), (q) => removeLine(q, `${id(1000)}-P100001`),
    ];
    for (const edit of edits) {
      // The index of a list of blocks is kept, so each try gets a new list, as after an edit. The best of three, as other work runs beside it.
      const times = [0, 1, 2].map(() => { const q: Project = { ...emptyProject(), blocks: [...big] }; const start = performance.now(); done(edit(q)); return performance.now() - start; });
      expect(Math.min(...times)).toBeLessThan(50);
    }
  });
});
