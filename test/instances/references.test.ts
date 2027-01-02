// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { keptDesign, withDesign } from '../../src/core/stored/records';
import { combine, newCombination, withPairs, withPorts, withSetting } from '../../src/webview/lib/combine';
import { commitChanges, coupled, discardChanges, pendingChanges, pendingItems } from '../../src/core/changes';
import { applyChanges, changeId, keyOf } from '../../src/core/diff';
import { editRecords } from '../../src/core/editRecords';
import { toInstances } from '../../src/core/instances/form';
import { upgrade } from '../../src/core/instances/installations';
import { kindsOfReference, newlyDangling, referencesOf } from '../../src/core/instances/references';
import { editInterface, reviseFrom } from '../../src/core/instances/revisions';
import type { InstanceDesign } from '../../src/core/instances/types';
import { sourceNeedId } from '../../src/core/sourceNeeds';
import { emptyProject } from '../../src/core/model/empty';
import { sampleProject } from '../../src/webview/model/sample';
import { redundantExample } from '../../src/webview/model/sampleRedundant';
import type { Project } from '../../src/core/model/types';
import { BLOCK, blocks, blockTypes, PORT, TYPE } from '../blocks/fixture';
import { ADC1, ADC2, ADC3, STATUS, threeCopies } from './threeCopies';
import { copy, dice, done, giver, sampleDesign, withConfiguration } from './fixtures';
import { projectOf } from './project';
import { starts, step } from './randomEdits';

/** What refers to what, and that no choice of changes takes the two apart. */

const INFO = { author: 'A', message: 'Part', date: '2026-12-24T10:00:00Z' };
const HOW = ['commit', 'discard'] as const;
type How = (typeof HOW)[number];
const committedOf = (p: Project) => keptDesign(p.committed);
/** The two designs there are after a choice. */
const after = (p: Project, ids: string[], how: How) => (how === 'commit' ? commitChanges(p, ids, INFO) : discardChanges(p, ids));
/** The design that the choice makes, without a look at what is broken by it. */
const apart = (p: Project, ids: string[], how: How): InstanceDesign => {
  const all = pendingChanges(p);
  return applyChanges(committedOf(p), all.filter((c) => ids.includes(changeId(c)) === (how === 'commit')), keptDesign(p));
};
/** What a choice, with what was asked to go with it, leaves leading nowhere. */
function broken(p: Project, ids: string[], how: How) {
  const { extra } = coupled(p, ids, how);
  const q = after(p, [...ids, ...extra], how);
  expect(q, 'nothing was done').not.toBe(p);
  return [committedOf(q), keptDesign(q)].flatMap((d) => newlyDangling(d, committedOf(p), keptDesign(p)).map((x) => x.key));
}

/** Two LRUs with one description that says what their hardware is, an input or output of each kind and a connector (#408). */
function withSharedHardware(d: InstanceDesign) {
  const channel = d.realizations.flatMap((r) => r.channels ?? [])[1];
  const [link] = d.discreteLinks;
  const own = 'ICD-IFC-0800';
  const id = (n: number, more = '') => `${own}-H${n}${more}`;
  d.deviceTypes!.push({ id: 'ICD-LRU-0800', name: 'With hardware', ports: [{ id: 'OUT8', protocol: 'Analog' }] });
  const part = (n: number) => ({ id: id(n), name: `Part ${n}`, configurable: [], port: 'OUT8' });
  const end = { kind: 'direct', wiring: 'single-ended', pins: { connector: id(1), high: '1' } } as const;
  const discrete = (n: number) => ({ ...part(n), modes: [{ id: id(n, '-M1'), name: '', rows: [] }], wires: [{ id: id(n, '-W1'), name: '', contact: { connector: id(1), pin: '1' } }] });
  d.interfaces.push({ id: own, revisions: [{ id: `${own}-R1`, label: '1', state: 'working', name: 'Hardware', typeIds: ['ICD-LRU-0800'], outputs: [], inputs: [], hardware: {
    // Nothing else of the description names the second, so it can come and go for itself.
    connectors: [1, 6].map((n) => ({ id: id(n), name: '', configurable: [], ref: `J${n}`, type: 'own-9', gender: 'pin', pins: { 1: { name: 'A', port: 'OUT8', direction: '' } } })),
    discretes: [{ ...discrete(2), side: 'source' }, { ...discrete(3), side: 'receiver' }],
    analog: [{ ...part(4), side: 'source', modes: [{ id: id(4, '-M1'), name: '', quantity: 'voltage', end, scaling: { signalId: channel.signalId, engLow: 0, engHigh: 1, elecLow: 0, elecHigh: 1 } }] }, { ...part(5), side: 'receiver', modes: [{ id: id(5, '-M1'), name: '', quantity: 'voltage', end }] }],
  } }] });
  for (const of of [channel.source.device, channel.receivers[0].device, link.from, link.to]) Object.assign(d.devices.find((x) => x.id === of)!, { typeId: 'ICD-LRU-0800', interfaceRevision: `${own}-R1` });
  const use = (n: number) => ({ of: id(n), mode: id(n, '-M1') });
  channel.source = { device: channel.source.device, use: use(4) };
  channel.receivers[0] = { device: channel.receivers[0].device, use: use(5) };
  Object.assign(link, { source: [], receiver: [], sourceUse: use(2), receiverUse: use(3) });
  Object.assign(link.discretes[0], { fromWire: id(2, '-W1'), toWire: id(3, '-W1') });
  d.connectors.push({ dev: link.from, ref: 'J6', use: { of: id(6) }, pins: {} });
}

/** Blocks that refer to each other, to their types and to the ICD in every way there is (#428). */
function withSoftware(d: InstanceDesign, lru: string) {
  const [exec, filter, monitor, modes] = blocks();
  const signal = d.signals[0].id;
  exec.lrus = [lru];
  exec.ports[0].icd = [{ id: `${PORT.execPitch}-B100001`, lru, signal, message: d.messages[0].id }, { id: `${PORT.execPitch}-B100002`, discrete: d.discreteLinks[0].discretes[0].id }];
  const call = filter.ports.find((x) => x.id === PORT.clock)!;
  Object.assign(call.call!, { parameters: [{ ...call.call!.parameters[0], type: { base: TYPE.navState } }], returns: { base: TYPE.mode } });
  call.calls = `${PORT.execAlarm.slice(0, -1)}9`;
  exec.ports.push({ id: call.calls, name: 'read_clock', place: 3, direction: 'in', call: call.call });
  const value = `${TYPE.mode}-V100001`;
  monitor.logic!.elements.push({ id: `${BLOCK.monitor}-E100003`, kind: 'constant', value: [value], type: { base: TYPE.mode } }, { id: `${BLOCK.monitor}-E100004`, kind: 'unit-delay', start: value, type: { base: TYPE.mode } });
  const [standby, active] = modes.chart!.states;
  Object.assign(standby, { start: active.id, exit: [{ id: `${standby.id}-A100002`, port: PORT.mode, value: 'Mode::Standby' }] });
  active.outer = standby.id;
  const [struct, ...types] = blockTypes();
  struct.members!.push({ id: `${TYPE.navState}-M100003`, name: 'mode', place: 3, type: { base: TYPE.mode }, initial: value });
  Object.assign(d, { blocks: [exec, filter, monitor, modes], blockTypes: [struct, ...types] });
}

/** A design in which every kind of reference occurs. */
function everything(): InstanceDesign {
  const s = withConfiguration();
  const old = toInstances(sampleDesign());
  const d = copy(s.d);
  for (const [k, xs] of Object.entries(old) as [keyof InstanceDesign, { id?: string }[]][]) {
    if (!Array.isArray(xs)) continue;
    const own = ((d as unknown as Record<string, { id?: string }[]>)[k] ??= []);
    own.push(...copy(xs).filter((x) => x.id === undefined || !own.some((y) => y.id === x.id)));
  }
  d.signals[0].retiredBy = d.signals[1].id;
  d.signals[1].replaces = d.signals[0].id;
  d.interfaces[0].revisions[0].inputs[0].resolution = [{ signalId: d.signals[0].id, value: 1 }];
  const [subscription] = d.subscriptions;
  subscription.bindings = [{ realizationId: d.realizations.find((r) => r.messageId === subscription.messageId)!.id, port: d.devices.find((x) => x.id === subscription.device)!.ports[0].id }];
  d.mappings.push({ device: subscription.device, signalId: d.signals[0].id, variable: 'air.speed', type: 'real', requirement: '', subscriptionId: subscription.id });
  d.sourceNeeds = [{ id: sourceNeedId(d.signals[0].id, subscription.device), signalId: d.signals[0].id, receiver: subscription.device, nominal: 2, minimum: 1, own: [{ device: d.devices.find((x) => x.id !== subscription.device)!.id, reason: 'Its own sensor' }] }];
  d.messages.push({ id: 'ICD-MSG-0900', definition: d.definitions[0].revisions[0].id, publishersToSettle: [s.fccs[0], s.fccs[1]] });
  d.subsystems.push({ id: 'cockpit', name: 'Cockpit' });
  d.devices[0].subsystemId = 'cockpit';
  d.samplingMethods = [{ id: 'own', label: 'Own', summary: '', delay: { nominal: 0, worst: 0 }, error: { order: 1, nominal: 1, worst: 1 } }];
  d.devices[0].sampling = { method: 'own' };
  d.connectorTypes.push({ id: 'own-9', label: 'Own', family: 'Custom', standard: '', shape: 'D', rows: [5, 4], labels: 'numbers' });
  d.connectors.push({ dev: s.fccs[0], ref: 'J9', type: 'own-9', gender: 'pin', pins: { 1: ['CAN1_H', s.buses[0], 'In / out', '', ''] } });
  d.busTypes = [{ name: 'Own bus', base: 'CAN', settings: [], color: '#000', fill: '#fff' }];
  d.buses.push({ ...copy(d.buses[0]), id: 'ICD-BUS-0900', name: 'Own', code: 'Own', protocol: 'Own bus' });
  d.deviceTypes![0].ports.push({ id: 'OWN1', protocol: 'Own bus' });
  const channel = d.realizations.flatMap((r) => r.channels ?? [])[0];
  channel.source.port = d.devices.find((x) => x.id === channel.source.device)!.ports[0].name;
  channel.receivers[0].port = d.devices.find((x) => x.id === channel.receivers[0].device)!.ports[0].name;
  for (const end of [channel.source, channel.receivers[0]]) {
    end.pins = { connector: 'JX', high: '1' };
    d.connectors.push({ dev: end.device, ref: 'JX', type: 'DE-9', gender: 'pin', pins: {} });
  }
  withSharedHardware(d);
  withSoftware(d, subscription.device);
  // One frame field that packs a signal in its code, in each place that has fields.
  const frame = d.definitions[0].revisions[0].encodings[0].frames[0];
  const field = { ...frame.layout!.fields[0], tag: 'X9', signalId: d.signals[0].id, code: [{ name: 'x', value: 'real', raw: 'uint8_T', signalId: d.signals[0].id }] };
  frame.layout!.fields.push(copy(field));
  frame.signalIds = [d.signals[0].id];
  const [sent] = d.realizations;
  Object.assign(sent.frames[0], { layout: { ...copy(frame.layout!), fields: [copy(field)] }, signalIds: [d.signals[0].id] });
  sent.unassignedLayout = { ...copy(frame.layout!), fields: [copy(field)] };
  for (const owner of [d.definitions[0], d.interfaces[0]] as { revisions: { id: string; label: string; basedOn?: string }[] }[]) {
    const [r] = owner.revisions;
    owner.revisions.push({ ...copy(r), id: `${r.id}9`, label: '9', basedOn: r.id });
  }
  return d;
}

describe('every kind of reference', () => {
  const full = everything();
  const kinds = kindsOfReference();
  it('is found, and leads somewhere, in one design', () => {
    const found = referencesOf(full);
    expect(kinds.filter((k) => !found.some((x) => x.kind === k)), 'a kind that this test has no example of: add one to `everything`').toEqual([]);
    expect(found.filter((x) => !x.leads).map((x) => `${x.kind} ${x.id}`)).toEqual([]);
  });
  it('is found in the examples as well, none of which has one that leads nowhere', () => {
    for (const p of [sampleProject(), redundantExample()]) expect(referencesOf(keptDesign(p), 'dangling')).toEqual([]);
  });

  /** The design before there was one part, and with nothing that needs it. */
  const before = (part: string): InstanceDesign => {
    const drop = <T,>(x: T): T => (Array.isArray(x) ? x.filter((y) => ![y?.id, y?.name, y?.ref].includes(part)).map(drop) : typeof x === 'object' && x !== null ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, drop(y)])) : x) as T;
    let d = drop(full);
    for (let lost = referencesOf(d, 'dangling'); lost.length; lost = referencesOf(d, 'dangling')) {
      const gone = new Set(lost.map((x) => x.record.join('/')));
      d = Object.fromEntries(Object.entries(d).map(([k, xs]) => [k, Array.isArray(xs) ? xs.filter((x) => !gone.has(`${k}/${keyOf(k, x)}`)) : xs])) as unknown as InstanceDesign;
    }
    return d;
  };
  // These lead from a record to a part of the same one, so no choice of records comes between.
  const WITHIN = ['definitions.revisions.basedOn', 'interfaces.revisions.basedOn', 'interfaces.revisions.hardware.discretes.wires.contact.connector', 'interfaces.revisions.hardware.analog.modes.end.pins.connector',
    'blocks.ports.passesOn', 'blocks.chart.start', 'blocks.chart.states.outer', 'blocks.chart.states.start', 'blocks.chart.states.entry.port', 'blocks.chart.states.during.port', 'blocks.chart.states.exit.port', 'blocks.chart.transitions.from', 'blocks.chart.transitions.to', 'blocks.logic.elements.from'];

  it.each(kinds.filter((k) => !WITHIN.includes(k)).flatMap((k) => HOW.map((how) => [k, how] as const)))('%s: a choice to %s that breaks it is refused, and is not broken with what is asked to go with it', (kind, how) => {
    // All of it pending, or only what came with the part that is referred to. Without the latter there may be nothing yet of what holds the part.
    const parts = [...new Set(referencesOf(full).filter((x) => x.kind === kind).map((x) => x.id))];
    for (const start of [() => withDesign(emptyProject(), full), ...parts.map((id) => () => withDesign(projectOf(before(id)), full))]) {
      const p = start();
      const ids = pendingItems(p).map((i) => [...new Set(i.changes.map(changeId))]).find((x) => newlyDangling(apart(p, x, how), committedOf(p), full).some((y) => y.kind === kind));
      if (!ids) continue;
      expect(after(p, ids, how), 'done without asking').toBe(p);
      expect(coupled(p, ids, how).reasons.length).toBeGreaterThan(0);
      expect(broken(p, ids, how)).toEqual([]);
      return;
    }
    expect.unreachable('No choice breaks it, so this test says nothing about it.');
  }, 60_000);
});

describe('a new revision that one LRU is upgraded to', () => {
  const p = redundantExample();
  const g = giver();
  const adc = keptDesign(p).devices.find((x) => x.name === 'ADC-C')!.id;
  const change = (q: Project, f: (d: InstanceDesign) => ReturnType<typeof upgrade>) => withDesign(q, done(f(keptDesign(q))));
  let q = change(p, (d) => reviseFrom(d, 'ICD-IFC-0001-R1', '1.3', g));
  const sends = keptDesign(q).interfaces[0].revisions[1].id;
  q = change(q, (d) => editInterface(d, sends, (c) => ({ ...c, description: 'Next' }), g));
  q = change(q, (d) => upgrade(d, [adc], sends, g));
  const only = (kind: string, name: string) => [...new Set(pendingItems(q).filter((i) => i.collection === kind && i.name === name).flatMap((i) => i.changes.map(changeId)))];
  it('is not discarded without the LRU', () => {
    const ids = only('interfaces', 'ADC-500 air data');
    expect(ids.length).toBeGreaterThan(0);
    const { extra, reasons } = coupled(q, ids, 'discard');
    expect(extra.sort()).toEqual(only('devices', 'ADC-C').sort());
    expect(reasons.join()).toContain(`ADC-C: Refers to description revision ${sends}, which does not exist.`);
    expect(discardChanges(q, ids)).toBe(q);
    const made = keptDesign(discardChanges(q, [...ids, ...extra]));
    expect(made.devices.find((x) => x.id === adc)!.interfaceRevision).toBe('ICD-IFC-0001-R1');
  });
  it('is committed with the LRU', () => {
    const ids = only('devices', 'ADC-C');
    const { extra } = coupled(q, ids, 'commit');
    expect(extra.sort()).toEqual(only('interfaces', 'ADC-500 air data').sort());
    expect(commitChanges(q, ids, INFO)).toBe(q);
    expect(committedOf(commitChanges(q, [...ids, ...extra], INFO)).interfaces[0].revisions.map((x) => x.id)).toContain(sends);
  });
});

describe('LRUs that were added and combined since the last commit', () => {
  /** Without the table: each ID that a record holds and no record has. */
  const lost = (d: InstanceDesign) => {
    const [own, used] = [new Set<string>(), new Map<string, string>()];
    const walk = (x: unknown, key: string): void => {
      if (typeof x === 'string') { if (key === 'id') own.add(x); else if (/^ICD-(DEF|IFC|MSG|SIG|DEV|BUS|SUB|PHY|LRU)-[\w.|-]+$/.test(x)) used.set(`${key} ${x}`, x); }
      else if (typeof x === 'object' && x !== null) for (const [k, y] of Object.entries(x)) walk(y, Array.isArray(x) ? key : k);
    };
    walk(d, '');
    return [...used].filter(([, x]) => !own.has(x)).map(([at]) => at);
  };
  const three = toInstances(threeCopies());
  const x = withSetting(withPairs(three, withPorts(three, { ...newCombination({ model: ADC1 }), others: [ADC2, ADC3], typeName: 'ADC-500', name: 'Air data' })), STATUS[0], 'address', true);
  const p = withDesign(projectOf(toInstances(sampleDesign())), done(combine(x)(three, giver())));
  const known = new Set([committedOf(p), keptDesign(p)].flatMap(lost));
  it.each(HOW)('leave nothing that leads nowhere when only one of the changes is taken to %s', (how) => {
    const items = pendingItems(p);
    expect(items.map((i) => i.collection)).toEqual(expect.arrayContaining(['interfaces', 'devices', 'messages', 'deviceTypes', 'realizations']));
    for (const i of items) {
      const ids = i.changes.map(changeId);
      const q = after(p, [...ids, ...coupled(p, ids, how).extra], how);
      expect(q, i.name).not.toBe(p);
      expect([committedOf(q), keptDesign(q)].flatMap(lost).filter((y) => !known.has(y)), i.name).toEqual([]);
    }
  }, 60_000);
});

describe('any choice of the changes of random edits', () => {
  it.each(starts)('of %s leaves nothing that leads nowhere', (_name, make) => {
    let asked = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const r = dice(seed * 6151);
      let p = projectOf(make(r));
      for (let i = 1; i <= 14; i++) p = editRecords(p, (d, newId) => step(d, r, newId, i).result).project;
      const all = [...new Set(pendingChanges(p).map(changeId))];
      if (!all.length) continue;
      for (const how of HOW) for (const share of [0.1, 0.5]) {
        const ids = all.filter(() => r.chance(share));
        if (!ids.length) ids.push(r.pick(all));
        if (newlyDangling(apart(p, ids, how), committedOf(p), keptDesign(p)).length) { asked += 1; expect(after(p, ids, how), 'done without asking').toBe(p); }
        expect(broken(p, ids, how), `seed ${seed}, ${how}`).toEqual([]);
      }
    }
    expect(asked).toBeGreaterThan(0);
  }, 60_000);
});
