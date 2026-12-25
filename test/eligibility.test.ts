import { describe, expect, it } from 'vitest';
import { availability, definitionState, missingText, packingsOf, type DefinitionState, type PackingRef } from '../src/webview/lib/eligibility';
import type { DefinitionRevision, Encoding, InterfaceRevision, Records } from '../src/webview/lib/instances/types';
import { withBusTypes } from '../src/webview/lib/protocols';
import { sampleProject } from '../src/webview/model/sample';
import type { BusType, DeviceType, Frame, Project, Signal } from '../src/webview/model/types';
import { analogProject, editChannel, A } from './analogFixture';
import { CAS, described, installed, NEEDED_HZ, twoPaths } from './lruFirstFixture';
import { byHand } from './present';
import { COUNT, FLAG, M, NUMBER, own, sent, signals, STATE } from './sentFixture';

/** "Defined" and "available" of issue 307: one place decides both. */

const message = (p: Project) => p.messages.find((m) => m.id === M)!;
const on = (p: Project) => definitionState(p, message(p), { realization: own(p).id });
const said = (d: DefinitionState) => d.missing.map((x) => [x.layer, x.field, x.about]);
const withSignal = (p: Project, id: string, change: Partial<Signal>): Project => ({ ...p, signals: p.signals.map((s) => (s.id === id ? { ...s, ...change } : s)) });
const withFrames = (p: Project, change: (f: Frame) => Frame): Project => ({ ...p, realizations: p.realizations.map((r) => (r.messageId === M ? { ...r, frames: r.frames.map(change) } : r)) });
const withoutField = (tag: string) => (f: Frame): Frame => ({ ...f, layout: f.layout && { ...f.layout, fields: f.layout.fields.filter((x) => x.tag !== tag) } });

describe('the logical layer', () => {
  const by = (id: string, change: Partial<Signal>) => {
    const p = withSignal(sent('CAN'), id, change);
    return on(p).missing.filter((x) => x.layer === 'logical').map((x) => x.field);
  };
  it('is complete for each kind of signal with what it needs', () => {
    for (const s of signals) expect(by(s.id, {}), s.name).toEqual([]);
  });
  it.each<[string, string, Partial<Signal>, string]>([
    ['a type', NUMBER, { type: undefined }, 'type'],
    ['a range, for a float', NUMBER, { min: undefined, max: undefined, range: undefined }, 'range'],
    ['a range, for an integer', COUNT, { min: undefined, max: undefined, range: ' ' }, 'range'],
    ['a resolution above zero', COUNT, { resolution: '0' }, 'resolution'],
    ['the values of an enumeration', STATE, { enumValues: undefined }, 'values'],
    ['a value that is not reserved', STATE, { enumValues: [{ value: 0, name: 'Spare', meaning: '', reserved: true }] }, 'values'],
    ['a rate above zero', NUMBER, { rateHz: 0 }, 'rate'],
  ])('needs %s', (_what, id, change, field) => { expect(by(id, change)).toEqual([field]); });
  // Before issue 361 each of these was missing, also where the frame said it.
  it.each<[string, string, Partial<Signal>, string]>([
    ['a resolution, for a float', NUMBER, { resolution: undefined }, 'resolution'],
    ['a rate, for a number', NUMBER, { rateHz: undefined }, 'rate'],
    ['a rate, for a bool', FLAG, { rateHz: undefined }, 'rate'],
    ['a rate, for an enumeration', STATE, { onChange: undefined }, 'rate'],
  ])('takes %s from its frame, and needs it where there is no packing', (_what, id, change, field) => {
    expect(by(id, change)).toEqual([]);
    const p = withSignal(sent('CAN'), id, change);
    expect(on(p).notApplicable).toContainEqual(expect.objectContaining({ layer: 'logical', field }));
    expect(definitionState(p, message(p)).missing.filter((x) => x.layer === 'logical').map((x) => x.field)).toEqual([field]);
  });
  it('takes "on change" as a rate and a range in words, and asks for no unit', () => {
    expect(by(NUMBER, { rateHz: undefined, onChange: true })).toEqual([]);
    expect(by(NUMBER, { min: undefined, max: undefined, range: 'as the sensor' })).toEqual([]);
    expect(by(NUMBER, { unit: undefined })).toEqual([]);
    const d = on(withSignal(sent('CAN'), NUMBER, { unit: undefined }));
    expect(d.notApplicable).toContainEqual(expect.objectContaining({ field: 'unit', about: '[Speed]' }));
  });
  it('tells a field that does not apply apart from one that is unknown', () => {
    const d = on(sent('CAN'));
    expect(d.missing).toEqual([]);
    expect(d.notApplicable.filter((x) => x.about === '[Flag]').map((x) => x.field)).toEqual(['unit', 'range', 'resolution', 'scaling']);
  });
  it('opens the signal at the field, and tells signals that lack the same together', () => {
    let p = sent('CAN');
    for (const id of [NUMBER, COUNT]) p = withSignal(p, id, { min: undefined, max: undefined, range: undefined });
    expect(on(p).missing[0].at).toEqual({ screen: 'signals', param: NUMBER, target: { field: 'range' } });
    expect(missingText(on(p).missing)).toBe('Logical: [Speed] and [Count] have no range.');
  });
  it('needs signals, and every one of them in the project', () => {
    const p = sent('CAN');
    expect(definitionState(p, { ...message(p), signalIds: [] }, { realization: own(p).id }).missing[0]).toMatchObject({ field: 'signals' });
    expect(definitionState(p, { ...message(p), signalIds: [FLAG, 'GONE'] }, { realization: own(p).id }).missing[0]).toMatchObject({ about: 'GONE', lacks: 'has no definition' });
  });
});

describe.each(['CAN', 'CAN FD', 'ARINC 429', 'Ethernet', 'RS-422', 'FlexRay'])('the physical layer on %s', (protocol) => {
  it('is complete with an ID and a place for every signal', () => {
    expect(on(sent(protocol))).toMatchObject({ complete: true, protocol, missing: [] });
  });
  it('needs the ID of each frame, and opens the frame', () => {
    const p = withFrames(sent(protocol), ({ address: _a, label: _l, ...f }) => f);
    const d = on(p);
    expect(d.missing.map((x) => x.field)).toEqual(own(p).frames.map(() => 'address'));
    expect(d.missing[0].at).toEqual({ screen: 'messages', param: M, target: { realization: own(p).id, frame: own(p).frames[0].id, box: 'address' } });
  });
  it('needs an ID that the bus can use', () => {
    expect(on(withFrames(sent(protocol), (f) => ({ ...f, address: 'nonsense', label: undefined }))).complete).toBe(false);
  });
  it('needs the bits of every signal', () => {
    const d = on(withFrames(sent(protocol), ({ layout: _l, ...f }) => f));
    expect(d.missing.filter((x) => x.field === 'position').map((x) => x.about)).toEqual(['[Speed]', '[Count]', '[State]', '[Flag]']);
  });
  it('needs the scaling of a number, and of nothing else', () => {
    const p = withFrames(sent(protocol), (f) => ({ ...f, layout: f.layout && { ...f.layout, fields: f.layout.fields.map(({ code, ...x }) => ({ ...x, signalId: x.signalId ?? (Array.isArray(code) ? code[0].signalId : code?.signalId) })) } }));
    expect(said(on(p))).toEqual([['physical', 'scaling', '[Speed]'], ['physical', 'scaling', '[Count]']]);
  });
  it('needs a frame', () => {
    const p = sent(protocol);
    expect(said(on({ ...p, realizations: p.realizations.map((r) => (r.messageId === M ? { ...r, frames: [] } : r)) }))).toEqual([['physical', 'frame', '']]);
  });
});

describe('what each protocol adds', () => {
  it.each(['CAN', 'CAN FD', 'Ethernet', 'RS-422'])('needs the payload length on %s', (protocol) => {
    const d = on(withFrames(sent(protocol), ({ payloadBytes: _p, ...f }) => f));
    expect(d.missing.map((x) => x.field)).toContain('payload');
  });
  it('needs the meaning of SDI and SSM where an ARINC 429 word has them', () => {
    const p = sent('ARINC 429');
    const silent = (tag: string) => withFrames(p, (f) => ({ ...f, layout: f.layout && { ...f.layout, fields: f.layout.fields.map((x) => (x.tag === tag ? { ...x, detail: '' } : x)) } }));
    expect(on(silent('SDI')).missing.map((x) => x.field)).toContain('sdi');
    expect(on(silent('SSM')).missing.map((x) => x.field)).toContain('ssm');
    const none = on(withFrames(p, withoutField('SDI')));
    expect([none.complete, none.notApplicable.some((x) => x.field === 'sdi')]).toEqual([true, true]);
    const data = withFrames(p, (f) => ({ ...f, layout: f.layout && { ...f.layout, fields: f.layout.fields.map((x) => (x.tag === 'SDI' ? { ...x, signalId: FLAG } : x)) } }));
    expect(on(data).notApplicable).toContainEqual(expect.objectContaining({ field: 'sdi' }));
  });
  it('needs the framing settings of a serial link to be readable', () => {
    const p = sent('RS-422');
    const q = { ...p, buses: p.buses.map((b) => (b.name === 'NEW-1' ? { ...b, settings: b.settings.map(([l, v]): [string, string] => [l, l === 'Parity' ? 'maybe' : v]) } : b)) };
    expect(said(on(q))).toEqual([['physical', 'framing', '']]);
  });
  it('is a channel with a scaling on an analog link, with no ID', () => {
    const p = analogProject();
    const r = p.realizations.find((x) => x.channels?.some((c) => c.id === A))!;
    const m = p.messages.find((x) => x.id === r.messageId)!;
    const of = (q: Project) => definitionState(q, m, { realization: r.id });
    expect(of(p).complete).toBe(true);
    expect(of(p).notApplicable).toContainEqual(expect.objectContaining({ field: 'address' }));
    expect(of(editChannel(p, A, ({ scaling: _s, ...c }) => c)).missing[0]).toMatchObject({ field: 'scaling', at: { screen: 'analog', param: r.bus, target: { realization: r.id, channel: A, field: 'channel/scaling' } } });
    expect(of({ ...p, realizations: p.realizations.map((x) => (x.id === r.id ? { ...x, channels: [] } : x)) }).missing[0]).toMatchObject({ field: 'channel' });
    const bool = { ...p, signals: p.signals.map((s) => (m.signalIds.includes(s.id) ? { ...s, type: 'bool' as const, rateHz: 1 } : s)) };
    expect(definitionState(editChannel(bool, A, ({ scaling: _s, ...c }) => c), m, { realization: r.id }).complete).toBe(true);
  });
  it('has no active state on a discrete line, which carries no messages', () => {
    const p = sent('CAN');
    const q = { ...p, realizations: p.realizations.map((r) => (r.messageId === M ? { ...r, bus: 'DISC-J4' } : r)) };
    expect(on(q).missing.map((x) => x.field)).toEqual(['activeState', 'activeState', 'activeState', 'activeState']);
  });
  it('asks for an ID on a bus type of the project unless that type has none', () => {
    const type = (address: BusType['address']): BusType => ({ name: 'OWN', base: 'shared', settings: [], color: '#fff', fill: '#000', ...(address ? { address } : {}) });
    const of = (t: BusType) => {
      const p = withFrames(sent('CAN'), ({ address: _a, ...f }) => f);
      return withBusTypes([t], () => on({ ...p, buses: p.buses.map((b) => (b.name === 'NEW-1' ? { ...b, protocol: 'OWN' } : b)) }).missing.map((x) => x.lacks));
    };
    expect(of(type({ kind: 'number', noun: 'slot' }))).toEqual(['it has no slot']);
    expect(of(type({ kind: 'none' }))).toEqual([]);
  });
});

describe('a description without a bus', () => {
  const port = (id: string, protocol: string) => ({ id, protocol, direction: 'Transmit' as const });
  const type: DeviceType = { id: 'T1', name: 'Air data computer', ports: [port('OUT1', 'CAN'), port('OUT2', 'ARINC 429'), port('AO1', 'Analog')] };
  const revision = (encodings: Encoding[]): DefinitionRevision => ({ id: 'D1-R1', label: '1', state: 'working', name: 'New_Message', subsystemId: 's', signalIds: signals.map((s) => s.id), requirements: [], encodings });
  const frames = (protocol: string) => own(sent(protocol)).frames;
  function project(r: DefinitionRevision, ports: string[], configurable: InterfaceRevision['outputs'][number]['configurable'] = []): Project {
    const records: Records = {
      definitions: [{ id: 'D1', revisions: [r] }], messages: [], subscriptions: [], realizations: [],
      interfaces: [{ id: 'I1', revisions: [{ id: 'I1-R1', label: '1', state: 'working', name: 'ADC', typeIds: ['T1'], inputs: [], outputs: [{ id: 'O1', definition: r.id, required: true, ports, encodings: r.encodings.map((e) => e.id), configurable }] }] }],
    };
    return { ...byHand(sampleProject()), signals, buses: [], devices: [], messages: [], realizations: [], roles: {}, deviceTypes: [type], records };
  }
  const all = (p: Project, r: DefinitionRevision) => packingsOf(p, r).map((x) => definitionState(p, r, x));

  it('judges each packing of an output with two ports by its own protocol, in either order', () => {
    const r = revision([{ id: 'E1', name: 'ARINC 429', frames: frames('ARINC 429') }, { id: 'E2', name: 'CAN', frames: frames('CAN') }]);
    for (const ports of [['OUT1', 'OUT2'], ['OUT2', 'OUT1']]) expect(all(project(r, ports), r)).toMatchObject([{ protocol: 'ARINC 429', complete: true }, { protocol: 'CAN', complete: true }]);
    // Without a name, one of the ports it is offered on has to take it.
    const unnamed = revision(r.encodings.map(({ name: _n, ...e }) => e));
    expect(all(project(unnamed, ['OUT1', 'OUT2']), unnamed).map((x) => x.complete)).toEqual([true, true]);
  });
  it('says what is missing in the words of the protocol, and opens the revision at the frame', () => {
    const r = revision([{ id: 'E1', frames: frames('ARINC 429').map(({ address: _a, label: _l, ...f }) => f) }]);
    const [d] = all(project(r, ['OUT2']), r);
    expect(d.missing[0].lacks).toMatch(/no label$/);
    expect(d.missing[0].at).toEqual({ screen: 'messages', target: { definition: 'D1', revision: 'D1-R1', box: 'address', packing: r.encodings[0].frames[0].id } });
    expect(all(project(r, ['OUT2'], ['address']), r)[0].complete).toBe(true);
  });
  it('needs a packing, unless it is offered on analog ports only', () => {
    const none = revision([]);
    expect(said(definitionState(project(none, ['OUT1']), none))).toEqual([['physical', 'frame', '']]);
    const analog = definitionState(project(none, ['AO1']), none);
    expect(analog.complete).toBe(true);
    expect(analog.notApplicable).toContainEqual(expect.objectContaining({ field: 'channel' }));
  });
  it('is complete for the ADAHRS of the fixture, with no bus, no installed LRU and no limit', () => {
    const p = described();
    for (const x of p.records!.definitions.flatMap((d) => d.revisions)) {
      for (const packing of packingsOf(p, x) as PackingRef[]) expect(definitionState(p, x, packing).missing, x.name).toEqual([]);
    }
  });
});

describe('available to a receiver', () => {
  const air = (p: Project) => p.messages.find((m) => m.name === 'AirData' && p.roles[m.id]?.['ADAHRS-L'] === 'P')!.id;
  const paths = (p: Project, ...path: string[]) => availability(p, 'FCC-A', air(p), ...path);
  const unsubscribed = (p: Project): Project => ({ ...p, roles: Object.fromEntries(Object.entries(p.roles).map(([m, row]) => [m, Object.fromEntries(Object.entries(row).filter(([, r]) => r !== 'S'))])), records: { ...p.records!, subscriptions: [] } });
  const bare = (p: Project, ids: (r: Project['realizations'][number]) => boolean): Project => ({ ...p, realizations: p.realizations.map((r) => (ids(r) ? { ...r, frames: r.frames.map(({ address: _a, label: _l, ...f }) => f) } : r)) });

  it('is on each path that brings it, and can be asked of one', () => {
    const p = unsubscribed(twoPaths());
    const got = paths(p);
    expect(got.reasons).toEqual([]);
    expect(got.paths).toHaveLength(2);
    expect(paths(p, got.paths[0]).paths).toEqual([got.paths[0]]);
    // One path that is not defined leaves the other.
    const half = bare(p, (r) => r.id === got.paths[0]);
    expect(paths(half).paths).toEqual([got.paths[1]]);
    expect(paths(half, got.paths[0]).reasons.map((x) => x.kind)).toEqual(['incomplete']);
  });
  it('gives an incomplete definition with what is missing and where', () => {
    const p = withSignal(unsubscribed(installed()), CAS, { range: undefined, min: undefined, max: undefined });
    expect(paths(p)).toMatchObject({ available: false, paths: [] });
    const [reason] = paths(p).reasons;
    expect(reason).toMatchObject({ kind: 'incomplete', at: { screen: 'signals', param: CAS, target: { field: 'range' } } });
    expect(reason.text).toBe('Logical: [Calibrated Airspeed] has no range.');
  });
  it('needs a connection', () => {
    const p = unsubscribed(installed());
    const q = { ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: d.ports.map((x) => ({ ...x, bus: '' })) } : d)) };
    expect(paths(q).available).toBe(false);
    expect(paths(q).reasons).toMatchObject([{ kind: 'connection', at: { screen: 'buses', param: 'A429-TX3' } }]);
    expect(paths({ ...p, realizations: [] }).reasons.map((x) => x.kind)).toContain('connection');
    expect(availability({ ...p, roles: {} }, 'FCC-A', air(p)).reasons).toMatchObject([{ kind: 'connection', at: { screen: 'routing' } }]);
  });
  it('says why ports cannot pass it on', () => {
    const p = unsubscribed(installed());
    // The receiving port is made one that sends, on a bus that takes one transmitter.
    const q = { ...p, deviceTypes: p.deviceTypes!.map((t) => ({ ...t, ports: t.ports.map((x) => (t.name === 'Flight Control Computer' && x.id === 'RX1' ? { ...x, direction: 'Transmit' as const } : x)) })) };
    const [reason] = paths(q).reasons;
    expect(reason).toMatchObject({ kind: 'ports', text: expect.stringContaining('already has a transmitter') });
    const slow = { ...p, deviceTypes: p.deviceTypes!.map((t) => ({ ...t, ports: t.ports.map((x) => (t.name === 'Flight Control Computer' ? { ...x, rates: [12_500] } : x)) })) };
    expect(paths(slow).reasons[0]).toMatchObject({ kind: 'ports', text: expect.stringContaining('supports only'), at: { screen: 'devices', param: 'FCC-A' } });
  });
  it('refuses a revision that no input accepts', () => {
    const p = unsubscribed(installed());
    const records = p.records!;
    const q = { ...p, records: { ...records, interfaces: records.interfaces.map((x) => ({ ...x, revisions: x.revisions.map((r) => ({ ...r, inputs: r.inputs.map((i) => ({ ...i, accepts: ['OTHER'] })) })) })) } };
    expect(paths(q).reasons.map((x) => x.kind)).toContain('revision');
  });
  it('takes it only at the ports that an input names, and says which and where it arrives', () => {
    const p = unsubscribed(installed());
    // Every input takes it at RX2 only, and ADAHRS-L arrives at RX1.
    const records = p.records!;
    const port = p.deviceTypes!.find((t) => t.name === 'Flight Control Computer')!.ports.find((x) => x.id === 'RX2')!.id;
    const q = { ...p, records: { ...records, interfaces: records.interfaces.map((x) => ({ ...x, revisions: x.revisions.map((r) => ({ ...r, inputs: r.inputs.map((i) => ({ ...i, ports: [port] })) })) })) } };
    const got = paths(q);
    expect(got.available).toBe(false);
    expect(got.reasons).toMatchObject([{ kind: 'ports', at: { screen: 'devices', param: 'FCC-A', target: { port: 'RX2' } } }]);
    expect(got.reasons[0].text).toMatch(/at RX2 only, and it would arrive at RX1/);
  });
  it('does not mind that a requirement is not met', () => {
    const p = unsubscribed(installed());
    const slow = { ...p, realizations: p.realizations.map((r) => ({ ...r, frames: r.frames.map((f) => ({ ...f, rateHz: NEEDED_HZ - 15 })) })) };
    expect(paths(slow).available).toBe(true);
  });
});
