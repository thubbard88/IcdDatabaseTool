import { describe, expect, it } from 'vitest';
import { editConnectors, editDiscreteLinks, editHardwareUse, editTransmission, putDiscreteLink, removeConnectors, setConnectors, withOwnHardware } from '../../src/core/designEdits';
import type { Say } from '../../src/core/instances/hardwareWrite';
import { EditRefused } from '../../src/core/instances/refused';
import type { AnalogChannel, Project } from '../../src/core/model/types';
import { named } from '../../src/core/stored/names';
import { designOfStored, kept, opened } from '../../src/core/stored/records';
import type { HardwareContent, InstanceDesign } from '../../src/core/instances/types';
import { J1, NARROW, OUT, sharedHardware, sharedProject, VALID, VALID_MODE, WIDE } from './hardwareFixture';
import { projectOf } from './project';

/* Issue 408: a value that the description says is changed for all LRUs or only here, and never without a word. */

const HERE: Say = { for: 'here', reason: 'Measured on this unit' };
const ALL: Say = { for: 'all' };
const channels = (p: Project) => p.realizations.flatMap((r) => r.channels ?? []);
const editChannel = (p: Project, id: string, change: (c: AnalogChannel) => AnalogChannel, say?: Say) =>
  editTransmission(p, (r) => !!r.channels?.some((c) => c.id === id), (r) => ({ ...r, channels: r.channels!.map((c) => (c.id === id ? change(c) : c)) }), say);
const hardware = (p: Project) => p.records!.interfaces[0].revisions[0].hardware!;
const refused = (f: () => unknown) => { try { f(); } catch (e) { expect(e).toBeInstanceOf(EditRefused); return (e as Error).message; } return expect.unreachable('It was not refused.'); };
/** It can be saved, and what is stored of it reads the same. */
const holds = (p: Project) => { const d = designOfStored(kept(p)); expect(JSON.stringify(d.connectors)).not.toContain('DE-9'); return d; };
const offset = { value: 9, unit: 'LSB', basis: 'measured' } as const;

describe('a shared value', () => {
  const { p, channels: [a, b], adcs } = sharedProject();
  const setOffset = (say?: Say) => editChannel(p, a, (c) => ({ ...c, source: { ...c.source, errors: { ...c.source.errors, offset } } }), say);

  it('is not changed without a word of whom it is for', () => {
    expect(refused(() => setOffset())).toMatch(/^"Errors › Offset" of ICD-PHY-0710-A1 at ADC-L is said by the description ADC-500 air data 1\.2, for every LRU/);
    expect(refused(() => editConnectors(p, (c) => ({ ...c, gender: 'socket' })))).toContain('"Contacts" of J1');
    expect(refused(() => editDiscreteLinks(p, (l) => ({ ...l, discretes: l.discretes.map((d) => ({ ...d, activeState: 'Open' })) })))).toContain('"Active when the wire is"');
    expect(refused(() => editConnectors(p, (c) => ({ ...c, pins: { ...c.pins, 5: ['28V', 'Ground', 'In', '', ''] } })))).toContain('"Pin 5 › Interface"');
  });

  it('is changed for each LRU that has it', () => {
    const q = setOffset(ALL);
    expect(channels(q).map((c) => c.source.errors!.offset)).toEqual([offset, offset, offset]);
    expect(hardware(q).analog![0].modes[0].end.errors!.offset).toEqual(offset);
    expect(hardware(q).analog![0].modes[1].end.errors!.offset).not.toEqual(offset);
    expect(holds(q).realizations).toEqual(holds(p).realizations);
    expect(channels(p)[0].source.errors!.offset).not.toEqual(offset);
  });

  it('is set here, with the reason, and is taken back by the shared value', () => {
    const q = setOffset(HERE);
    expect(channels(q).map((c) => c.source.errors!.offset?.value === 9)).toEqual([true, false, false]);
    expect(channels(q)[0].source.use).toEqual({ of: OUT, mode: WIDE, own: [{ field: 'errors.offset', value: offset, reason: 'Measured on this unit' }] });
    holds(q);
    const back = editChannel(q, a, () => channels(p)[0], HERE);
    expect(channels(back)[0].source.use).toEqual({ of: OUT, mode: WIDE });
    expect(kept(back).realizations).toEqual(kept(p).realizations);
    // For all: the LRU does without its own.
    const all = editChannel(q, a, (c) => ({ ...c, source: { ...c.source, errors: { ...c.source.errors, offset: { ...offset, value: 11 } } } }), ALL);
    expect(channels(all).map((c) => c.source.errors!.offset!.value)).toEqual([11, 11, 11]);
    expect(channels(all)[0].source.use!.own).toBeUndefined();
  });

  it('is not set here without a reason, or where the description does not allow it', () => {
    expect(refused(() => setOffset({ for: 'here', reason: ' ' }))).toContain('Say why.');
    expect(refused(() => editChannel(p, a, (c) => ({ ...c, source: { ...c.source, range: { low: 0, high: 1 } } }), HERE))).toContain('does not allow an LRU to have its own value of "Range at the pins"');
    expect(refused(() => editHardwareUse(p, `connectors/ADC-L|J1`, (u) => ({ ...u, own: [{ field: 'type', value: 'DA-15', reason: 'x' }] })))).toContain('does not allow');
  });

  it('is not changed for all once the description is released', () => {
    const s = sharedProject({ released: true });
    expect(refused(() => editChannel(s.p, s.channels[0], (c) => ({ ...c, source: { ...c.source, errors: {} } }), ALL))).toContain('is released and cannot be changed. Make a new revision.');
    expect(channels(editChannel(s.p, s.channels[0], (c) => ({ ...c, source: { ...c.source, errors: { ...c.source.errors, offset } } }), HERE))[0].source.errors!.offset).toEqual(offset);
  });

  it('can be said not to be stated here', () => {
    const q = editChannel(p, a, (c) => { const { offset: _o, ...errors } = c.source.errors!; return { ...c, source: { ...c.source, errors } }; }, HERE);
    expect(channels(q)[0].source.errors).not.toHaveProperty('offset');
    expect(channels(q)[0].source.use!.own).toMatchObject([{ value: null }]);
    holds(q);
  });

  it('of a scaling is for the signal of the description', () => {
    const other = p.signals[1].id;
    const q = editChannel(p, b, (c) => ({ ...c, signalId: other, scaling: { engLow: 1, engHigh: 2, elecLow: 0, elecHigh: 5 } }));
    expect(channels(q)[1]).toMatchObject({ signalId: other, scaling: { engHigh: 2 } });
    expect(channels(q)[1].source.use!.own).toBeUndefined();
    holds(q);
    expect(refused(() => editChannel(p, b, (c) => ({ ...c, scaling: { ...c.scaling!, engHigh: 2 } })))).toContain('"Scaling"');
  });

  it('is what each discrete and contact shows after an edit for all', () => {
    const q = editDiscreteLinks(p, (l) => (l.from === adcs[0] || l.from === 'ADC-L' ? { ...l, source: [['Output', 'Driven'], ['Maximum current', '100 mA'], ['Leakage', '1 uA']], discretes: l.discretes.map((d) => ({ ...d, activeState: 'Open' as const })) } : l), ALL);
    expect(q.discreteLinks.map((l) => [l.source, l.discretes[0].activeState])).toEqual([1, 2, 3].map(() => [[['Output', 'Driven'], ['Maximum current', '100 mA'], ['Leakage', '1 uA']], 'Open']));
    const r = editConnectors(q, (c) => (c.dev === 'ADC-L' ? { ...c, pins: { ...c.pins, 5: ['28V', 'ANA-1', 'In', '', ''] } } : c), ALL);
    expect(hardware(r).connectors![0].pins[5]).toEqual({ name: '28V', port: 'AN1', direction: 'In' });
    expect(r.connectors.map((c) => c.pins[5][1])).toEqual(['ANA-1', 'ANA-2', 'ANA-3']);
    holds(r);
  });
});

describe('what an LRU says itself', () => {
  const { p, channels: [a] } = sharedProject();
  it('is changed without a word, and no shared value is written back with it', () => {
    let q = editConnectors(p, (c) => (c.dev === 'ADC-L' ? { ...c, ref: 'P1', pins: { ...c.pins, 3: [...c.pins[3].slice(0, 3), 'W9', 'FCC-1'] as never, 9: ['TEST', '', 'Out', '', ''] } } : c));
    q = editChannel(q, a, (c) => ({ ...c, description: 'Changed', source: { ...c.source, description: 'Here' } }));
    q = editDiscreteLinks(q, (l) => ({ ...l, discretes: l.discretes.map((d) => ({ ...d, trueLabel: 'Good' })) }));
    const d = holds(q);
    expect(d.connectors[0]).toEqual({ dev: d.devices.find((x) => x.name === 'ADC-L')!.id, ref: 'P1', use: { of: J1 }, pins: { 1: ['', '', '', 'W01', 'To the bus'], 3: ['', '', '', 'W9', expect.any(String)], 9: ['TEST', '', 'Out', '', ''] } });
    expect(d.realizations.flatMap((r) => r.channels ?? [])[0].source).toEqual({ device: d.connectors[0].dev, description: 'Here', use: { of: OUT, mode: WIDE } });
    expect(d.discreteLinks[0]).toMatchObject({ source: [], receiver: [] });
    expect(d.discreteLinks[0].discretes[0]).not.toHaveProperty('activeState');
    expect(d.interfaces).toEqual(kept(p).interfaces);
    // The end follows the name of the connector it is on.
    expect(channels(q)[0].source.pins!.connector).toBe('P1');
  });

  it('is which mode it is in', () => {
    const q = editHardwareUse(p, `realizations/ICD-PHY-0710/${a}/source`, (u) => ({ ...u, mode: NARROW }));
    expect(channels(q).map((c) => c.source.range!.high)).toEqual([5, 4.5, 4.5]);
    // That mode says no scaling.
    expect(channels(q)[0].scaling).toBeUndefined();
    holds(q);
    expect(refused(() => editHardwareUse(p, `realizations/ICD-PHY-0710/${a}/source`, (u) => ({ ...u, mode: VALID_MODE })))).toContain('does not have that hardware');
  });

  it('is not that it is no longer a part of the description, unless that is what is asked for', () => {
    const bare = <T extends { use?: unknown }>({ use: _use, ...x }: T) => x;
    expect(refused(() => editConnectors(p, (c) => bare(c)))).toContain('take it from there without a word');
    expect(refused(() => putDiscreteLink(p, p.discreteLinks[0], { ...p.discreteLinks[0], sourceUse: undefined }))).toContain('take it from there without a word');
    expect(refused(() => editConnectors(p, (c) => { const { 3: _gone, ...pins } = c.pins; return { ...c, pins }; }))).toContain('Pin 3 of J1 at ADC-L');
    const q = withOwnHardware(p, (x) => x === 'ADC-L');
    expect(q.connectors[0]).toEqual(bare(p.connectors[0]));
    expect(q.discreteLinks[0].sourceUse).toBeUndefined();
    expect(q.discreteLinks[0].source).toEqual(p.discreteLinks[0].source);
    expect(channels(q)[0]).toEqual({ ...channels(p)[0], source: bare(channels(p)[0].source) });
    expect(q.connectors[1]).toBe(p.connectors[1]);
    kept(q);
  });

  it('goes with the record', () => {
    const q = removeConnectors(p, (c) => c.dev === 'ADC-C');
    expect(q.connectors).toHaveLength(p.connectors.length - 1);
    // The description still says what the connector is called.
    expect(channels(q)[1].source.pins!.connector).toBe('J1');
    holds(q);
    const again = setConnectors(q, [...q.connectors, { dev: 'ADC-C', ref: 'J7', use: { of: J1 }, pins: {} } as never]);
    expect(again.connectors.at(-1)).toMatchObject({ type: 'DE-9', pins: { 1: ['CAN_H', 'CAN-B', 'Both', '', ''] } });
    expect(channels(again)[1].source.pins!.connector).toBe('J7');
    holds(again);
  });

  it('keeps every other record the same object', () => {
    const q = editConnectors(p, (c) => (c.dev === 'ADC-L' ? { ...c, pins: { ...c.pins, 9: ['X', '', '', '', ''] } } : c));
    expect(q.connectors.slice(1).every((c, i) => c === p.connectors[i + 1])).toBe(true);
    expect(q.discreteLinks).toBe(p.discreteLinks);
    expect(q.realizations.every((r, i) => r === p.realizations[i])).toBe(true);
    expect(q.records).toBe(p.records);
    expect(VALID).toBe(p.discreteLinks[0].sourceUse!.of);
  });
});

/* A Git merge or an edit by hand can take a part, a mode or a wire from the description and leave what uses it. */
describe('an edit of what the description does not have any more', () => {
  const lost = (without: (h: HardwareContent) => void, before: (d: InstanceDesign) => void = () => undefined) => {
    const { d } = sharedHardware();
    before(d);
    without(d.interfaces[0].revisions[0].hardware!);
    return { d, p: projectOf(d) };
  };
  const label = (p: Project) => editDiscreteLinks(p, (l) => ({ ...l, discretes: l.discretes.map((x) => ({ ...x, trueLabel: 'Fine' })) }));
  /** The wire states nothing, so the first discrete says both states itself. The second has none. */
  const states = (d: InstanceDesign) => {
    const [wire] = d.interfaces[0].revisions[0].hardware!.discretes![0].wires;
    delete wire.activeState;
    delete wire.unpowered;
    Object.assign(d.discreteLinks[0].discretes[0], { activeState: 'Ground', unpoweredSource: 'Ground' });
    Object.assign(d.discreteLinks[2].discretes[0], { activeState: 'Open', unpoweredSource: 'Ground' });
  };

  it.each<[string, (h: HardwareContent) => void]>([
    ['part', (h) => { h.discretes = []; }], ['mode', (h) => { h.discretes![0].modes[0].id = `${VALID}-M9`; }], ['wire', (h) => { h.discretes![0].wires = []; }],
  ])('keeps the states that a discrete says itself, and makes none up, without the %s', (_what, without) => {
    const { d, p } = lost(without, states);
    // Each edit builds on the one before, and a copy goes to the host in between.
    const q = label(named(opened(structuredClone(kept(label(p))))));
    expect(designOfStored(kept(q)).discreteLinks).toEqual(d.discreteLinks.map((l) => ({ ...l, discretes: l.discretes.map((x) => ({ ...x, trueLabel: 'Fine' })) })));
    expect(q.discreteLinks[2].discretes[0]).toMatchObject({ activeState: 'Open', unpoweredSource: 'Ground' });
  });

  it.each<[string, (h: HardwareContent) => void]>([
    ['part', (h) => { h.analog = []; }], ['mode', (h) => { h.analog![0].modes = [h.analog![0].modes[1]]; }],
  ])('keeps all that a channel says itself without the %s', (_what, without) => {
    const { d, p } = lost(without, (x) => { x.realizations.at(-1)!.channels![0].scaling = { engLow: 0, engHigh: 1, elecLow: 0, elecHigh: 2 }; });
    const q = editTransmission(p, (r) => !!r.channels, (r) => ({ ...r, channels: r.channels!.map((c) => ({ ...c, description: 'Changed' })) }));
    const stored = (x: InstanceDesign) => x.realizations.flatMap((r) => r.channels ?? []);
    expect(stored(designOfStored(kept(q)))).toEqual(stored(d).map((c) => ({ ...c, description: 'Changed' })));
  });

  it.each<[string, (h: HardwareContent) => void]>([
    ['part', (h) => { h.connectors = []; }], ['contact', (h) => { delete h.connectors![0].pins[1]; }],
  ])('keeps all that a connector says itself without the %s', (_what, without) => {
    const { d, p } = lost(without);
    const q = editConnectors(p, (c) => ({ ...c, pins: { ...c.pins, 9: ['TEST', '', '', '', ''] } }));
    expect(designOfStored(kept(q)).connectors).toEqual(d.connectors.map((c) => ({ ...c, pins: { ...c.pins, 9: ['TEST', '', '', '', ''] } })));
  });
});
