import { describe, expect, it } from 'vitest';
import { pathByKey, pathKey, pathsOfLru, pathsOfProject, pathsOfValue, placeOf, placeRecords, type NameRecord, type SignalPath } from '../src/webview/lib/bindings/paths';
import { valuesOf } from '../src/webview/lib/bindings/resolve/values';
import { sampleProject } from '../src/webview/model/sample';
import type { Project, SoftwareMapping } from '../src/webview/model/types';
import { named, namedDesign, stored } from '../src/storage/names';
import { recordsBehind } from '../src/storage/records';
import { analogProject, surfaceSignal } from './analogFixture';
import { ADL, airData, bind, CAS, FCCA, FCCB, HIL, SAT, sub } from './bindingsResolverFixture';

const F = (n: number) => `ICD-PHY-000${n}-F1`;
const variable = (device: string, signalId: string, more: Partial<SoftwareMapping> = {}): SoftwareMapping => ({ device, signalId, variable: 'v', type: 'float', requirement: '', ...more });
const brief = (paths: SignalPath[]) => paths.map((x) => [x.frameId, x.port ?? '', x.bus].join(' ').trim());

/** FCC-A with a second port on CAN-A. */
const twoPorts = (p: Project): Project => ({ ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: [...d.ports, { id: 'P2', name: 'CAN2', bus: 'CAN-A' }] } : d)) });
/** FCC-A takes the message only by this port. */
const chosen = (p: Project, port: string): Project => {
  const id = sub(p);
  return { ...p, records: { ...p.records!, subscriptions: p.records!.subscriptions.map((s) => (s.id === id ? { ...s, bindings: [{ realizationId: 'ICD-PHY-0001', port }] } : s)) } };
};
const at = (p: Project, more: Partial<NameRecord> = {}) => placeOf(p, { device: FCCA, signalId: CAS, subscriptionId: sub(p), target: HIL, ...more });

describe('paths', () => {
  it('gives one sent path for a frame that two LRUs receive', () => {
    const p = airData();
    expect(brief(pathsOfValue(p, { device: ADL, signalId: CAS }))).toEqual([`${F(1)}  CAN-A`]);
    for (const [lru, name] of [[FCCA, 'FCC-A'], [FCCB, 'FCC-B']]) expect(brief(pathsOfValue(p, { device: lru, signalId: CAS, subscriptionId: sub(p, name) }))).toEqual([`${F(1)} P1 CAN-A`]);
    // One row for each signal that is sent, and one for each that each receiver gets.
    expect(pathsOfProject(p).flatMap((x) => x.paths)).toHaveLength(6);
  });

  it('has every value of the resolver, and an LRU by name or ID', () => {
    const p = airData({ sources: 3 });
    expect(pathsOfProject(p).map((x) => x.value.key)).toEqual(valuesOf(p).map((v) => v.key));
    expect(pathsOfLru(p, 'FCC-A')).toBe(pathsOfLru(p, FCCA));
    expect(pathsOfLru(p, 'nobody')).toEqual([]);
    expect(pathsOfProject(p)).toBe(pathsOfProject(p));
  });

  it('gives two ports on one bus two paths', () => {
    const p = twoPorts(airData());
    const paths = pathsOfValue(p, { device: FCCA, signalId: CAS, subscriptionId: sub(p) });
    expect(brief(paths)).toEqual([`${F(1)} P1 CAN-A`, `${F(1)} P2 CAN-A`]);
    expect(paths.map((x) => x.portName)).toEqual(['CAN1', 'CAN2']);
    expect(new Set(paths.map((x) => x.key)).size).toBe(2);
    expect(paths.map((x) => pathByKey(p, x.key))).toEqual(paths);
  });

  it('leaves out the paths that are not chosen', () => {
    const p = chosen(twoPorts(airData()), 'P2');
    expect(brief(pathsOfValue(p, { device: FCCA, signalId: CAS, subscriptionId: sub(p) }))).toEqual([`${F(1)} P2 CAN-A`]);
    expect(at(p, { frameId: F(1), port: 'P1' })).toEqual({ at: 'gone' });
  });

  it('calls a port without an ID by its name', () => {
    const p = airData();
    const q = { ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: [{ name: 'CAN1', bus: 'CAN-A' }] } : d)) };
    expect(pathsOfValue(q, { device: FCCA, signalId: CAS, subscriptionId: sub(q) })[0].port).toBe('CAN1');
  });

  it('keeps the sources of a value apart', () => {
    const p = airData({ sources: 3 });
    for (const n of [1, 2, 3]) expect(brief(pathsOfValue(p, { device: FCCA, signalId: CAS, subscriptionId: sub(p, 'FCC-A', n) }))).toEqual([`${F(n)} P1 CAN-A`]);
  });

  it('has the analog channels, without and with a port', () => {
    const p = analogProject();
    const paths = pathsOfProject(p).filter((x) => x.value.signal.id === surfaceSignal.id).flatMap((x) => x.paths);
    expect(paths.map((x) => [x.channel, x.frameId, !!x.port])).toEqual([[true, 'ICD-PHY-0308-A1', true], [true, 'ICD-PHY-0308-A1', false]]);
  });

  it('has keys that are equal exactly when the path is', () => {
    const one = { device: FCCA, signalId: CAS, subscriptionId: 's', frameId: F(1), port: 'P1' };
    const other: Partial<typeof one>[] = [{ device: FCCB }, { signalId: SAT }, { subscriptionId: 't' }, { frameId: F(2) }, { port: 'P2' }];
    expect(new Set([one, ...other.map((x) => ({ ...one, ...x }))].map(pathKey)).size).toBe(6);
    expect(pathKey({ ...one })).toBe(pathKey(one));
    // A port says nothing of a value that is sent.
    const sent = { device: ADL, signalId: CAS, frameId: F(1) };
    expect(pathKey({ ...sent, port: 'P1' })).toBe(pathKey(sent));
    expect(pathKey({ ...sent, subscriptionId: 's' })).not.toBe(pathKey(sent));
  });
});

describe('where a record belongs', () => {
  it('finds the path of a record that names it', () => {
    const p = airData();
    expect(at(p, { frameId: F(1), port: 'P1' })).toMatchObject({ at: 'path', path: { frameId: F(1), port: 'P1' } });
    expect(at(p, { frameId: F(1), port: 'P2' })).toEqual({ at: 'gone' });
    expect(at(p, { frameId: F(2), port: 'P1' })).toEqual({ at: 'gone' });
    expect(placeOf(p, variable('ADAHRS-L', CAS, { frameId: F(1) } as Partial<SoftwareMapping>))).toMatchObject({ at: 'path' });
    expect(placeOf(p, { device: 'ICD-DEV-9999', signalId: CAS, frameId: F(1) })).toEqual({ at: 'gone' });
    expect(placeOf(p, { device: FCCA })).toEqual({ at: 'none' });
  });

  it('gives a name without a path the one path, none, or several', () => {
    expect(at(airData())).toMatchObject({ at: 'path', path: { port: 'P1' } });
    expect(at(airData(), { signalId: 'ICD-SIG-9999' })).toEqual({ at: 'none' });
    const several = at(twoPorts(airData()));
    expect(several.at === 'several' && brief(several.choices)).toEqual([`${F(1)} P1 CAN-A`, `${F(1)} P2 CAN-A`]);
  });

  it('gives an unassigned name no path by itself', () => {
    expect(at(airData(), { unassigned: true })).toMatchObject({ at: 'unassigned', choices: [{ port: 'P1' }] });
    expect(at(airData(), { unassigned: true, signalId: 'ICD-SIG-9999' })).toEqual({ at: 'unassigned', choices: [] });
  });

  it('takes a binding without a source for a sent value only', () => {
    const p = airData();
    expect(at(p, { subscriptionId: undefined })).toEqual({ at: 'none' });
    expect(placeOf(p, bind(HIL, ADL, CAS, 'x'))).toMatchObject({ at: 'path', path: { frameId: F(1) } });
  });

  it('gives a variable without a source to the values that show it today', () => {
    const one = airData({ mappings: [variable('FCC-A', CAS)] });
    expect(placeOf(one, one.mappings[0])).toMatchObject({ at: 'path', path: { subscriptionId: sub(one) } });
    // Three messages that share no definition, so the one variable is for all three.
    const three = airData({ sources: 3, mappings: [variable('FCC-A', CAS)] });
    const place = placeOf(three, three.mappings[0]);
    expect(place.at === 'several' && place.choices.map((x) => x.frameId)).toEqual([F(1), F(2), F(3)]);
  });

  it('gives a variable that names its source the paths of that source alone', () => {
    const p = airData({ sources: 3 });
    const q = { ...p, mappings: [variable('FCC-A', CAS, { subscriptionId: sub(p, 'FCC-A', 2) })] };
    expect(placeOf(q, q.mappings[0])).toMatchObject({ at: 'path', path: { frameId: F(2) } });
  });

  it('reads an old `via` as section 6 says', () => {
    const p = airData();
    expect(at(p, { via: 'ICD-PHY-0001' })).toMatchObject({ at: 'path' });
    expect(at(p, { via: 'ICD-PHY-0002' })).toMatchObject({ at: 'unassigned', choices: [{ port: 'P1' }] });
    expect(at(twoPorts(p), { via: 'ICD-PHY-0001' })).toMatchObject({ at: 'several' });
    // It picks one of two transmissions.
    const two = { ...p, realizations: [...p.realizations, { ...p.realizations[0], id: 'ICD-PHY-0009', frames: [{ ...p.realizations[0].frames[0], id: 'ICD-PHY-0009-F1' }] }] };
    const q = { ...two, records: undefined };
    const s = { device: FCCA, signalId: CAS, subscriptionId: sub(p), target: HIL };
    expect(placeOf(q, s)).toMatchObject({ at: 'several' });
    expect(placeOf(q, { ...s, via: 'ICD-PHY-0009' })).toMatchObject({ at: 'path', path: { frameId: 'ICD-PHY-0009-F1' } });
  });

  it('sorts a list of records by path, once', () => {
    const p = airData();
    const bindings = [bind(HIL, ADL, CAS, 'a'), bind(HIL, FCCA, CAS, 'b', { subscriptionId: sub(p) }), bind('other', ADL, CAS, 'c'), bind(HIL, ADL, 'ICD-SIG-9999', 'd')];
    const placed = placeRecords(p, bindings);
    expect(placed.on.get(pathsOfValue(p, { device: ADL, signalId: CAS })[0].key)).toEqual([bindings[0], bindings[2]]);
    expect(placed.on.size).toBe(2);
    expect(placed.off).toEqual([{ record: bindings[3], place: { at: 'none' } }]);
    expect(placeRecords(p, bindings)).toBe(placed);
    expect(placeRecords(p, [...bindings])).not.toBe(placed);
  });
});

/** The variant of a bus, and ports of a classic CAN type at the named LRUs. */
const classic = (p: Project, names: string[], variant = 'CAN FD'): Project => ({
  ...p, buses: p.buses.map((b) => (b.name === 'CAN-A' ? { ...b, settings: [...b.settings.filter(([l]) => l !== 'Variant'), ['Variant', variant] as [string, string]] } : b)),
  deviceTypes: [{ id: 'T', name: 'T', partNumber: 'T', revision: 'A', ports: ['CAN1', 'CAN2'].map((id) => ({ id, protocol: 'CAN', variant: 'CAN 2.0' })) }],
  devices: p.devices.map((d) => (names.includes(d.id) ? { ...d, typeId: 'T', ports: d.ports.map((x) => ({ ...x, portId: x.name })) } : d)),
});
/** FCC-A takes the airspeed by CAN-A and by a second bus. */
const andElsewhere = (p: Project): Project => {
  const q: Project = {
    ...p, records: undefined,
    buses: [...p.buses, { ...p.buses[0], id: 'ICD-BUS-0900', name: 'CAN-B', settings: [] }],
    devices: p.devices.map((d) => (d.id === 'FCC-A' || d.id === 'ADAHRS-L' ? { ...d, ports: [...d.ports, { id: 'P2', name: 'CAN2', bus: 'CAN-B' }] } : d)),
    realizations: [...p.realizations, { ...p.realizations[0], id: 'ICD-PHY-0009', bus: 'CAN-B', frames: [{ ...p.realizations[0].frames[0], id: 'ICD-PHY-0009-F1' }] }],
  };
  return { ...q, records: recordsBehind(q) };
};

describe('a path that a fault in the wiring takes away', () => {
  it('leaves a name with one path unassigned, and says what is missing', () => {
    const p = andElsewhere(airData());
    const q = classic(p, ['FCC-A', 'ADAHRS-L']);
    const record = { device: FCCA, signalId: CAS, subscriptionId: sub(p), target: HIL };
    const place = placeOf(q, record);
    expect(place).toMatchObject({ at: 'several', choices: [{ frameId: 'ICD-PHY-0009-F1' }], missing: [{ frameId: F(1), bus: 'CAN-A', port: 'P1', portName: 'CAN1' }] });
    expect(place.at === 'several' && place.missing![0].reason).toBe('FCC-A CAN1 is CAN 2.0, but CAN-A is CAN FD. ADAHRS-L CAN1 is CAN 2.0, but CAN-A is CAN FD.');
    // What is sent is read the same way.
    expect(placeOf(q, { device: ADL, signalId: CAS, target: HIL })).toMatchObject({ at: 'several', missing: [{ frameId: F(1) }] });
    // A record that says where it belongs, or that it belongs nowhere, is read as before.
    expect(placeOf(q, { ...record, frameId: 'ICD-PHY-0009-F1', port: 'P2' })).toMatchObject({ at: 'path' });
    expect(placeOf(q, { ...record, unassigned: true })).toMatchObject({ at: 'unassigned' });
    // The transmission that an observer names decides between them.
    expect(placeOf(q, { ...record, via: 'ICD-PHY-0009' })).toMatchObject({ at: 'path' });
    expect(placeOf(q, { ...record, via: 'ICD-PHY-0001' })).toMatchObject({ at: 'none', missing: [{ bus: 'CAN-A' }] });
  });

  it('counts a path that only the port of the publisher takes away', () => {
    const p = andElsewhere(airData());
    const q = classic(p, ['ADAHRS-L']);
    const place = placeOf(q, { device: FCCA, signalId: CAS, subscriptionId: sub(p), target: HIL });
    expect(place).toMatchObject({ at: 'several', choices: [{ bus: 'CAN-B' }], missing: [{ bus: 'CAN-A', portName: 'CAN1' }] });
    expect(place.at === 'several' && place.missing![0].reason).toBe('ADAHRS-L CAN1 is CAN 2.0, but CAN-A is CAN FD.');
  });

  it('leaves the name of a sender in its place when only a port of a receiver is wrong', () => {
    const q = classic(airData(), ['FCC-A']);
    expect(placeOf(q, { device: ADL, signalId: CAS, target: HIL })).toMatchObject({ at: 'path', path: { bus: 'CAN-A' } });
  });

  it('counts a second port that does not fit', () => {
    const p = airData();
    const q = classic(twoPorts(p), [], 'CAN 2.0');
    const wrong = { ...q, deviceTypes: [{ ...q.deviceTypes![0], ports: [{ id: 'CAN1', protocol: 'CAN' }, { id: 'CAN2', protocol: 'ARINC 429' }] }], devices: q.devices.map((d) => (d.id === 'FCC-A' ? { ...d, typeId: 'T', ports: d.ports.map((x, i) => ({ ...x, portId: `CAN${i + 1}` })) } : d)) };
    expect(at(wrong)).toMatchObject({ at: 'several', choices: [{ port: 'P1' }], missing: [{ port: 'P2', frameId: F(1) }] });
  });

  it('misses nothing where another port takes the same frame out', () => {
    const p = airData();
    const two: Project = {
      ...p, deviceTypes: [{ id: 'T', name: 'T', partNumber: 'T', revision: 'A', ports: [{ id: 'CAN1', protocol: 'CAN' }, { id: 'TX', protocol: 'ARINC 429' }] }],
      devices: p.devices.map((d) => (d.id === 'ADAHRS-L' ? { ...d, typeId: 'T', ports: [{ ...d.ports[0], portId: 'CAN1' }, { id: 'P2', name: 'TX', bus: 'CAN-A', portId: 'TX' }] } : d)),
    };
    expect(placeOf(two, { device: ADL, signalId: CAS, target: HIL })).toMatchObject({ at: 'path' });
  });

  it('counts no path that was not chosen, and no port that may not take it', () => {
    const p = andElsewhere(airData());
    const id = sub(p);
    const only = { ...p, records: { ...p.records!, subscriptions: p.records!.subscriptions.map((x) => (x.id === id ? { ...x, bindings: [{ realizationId: 'ICD-PHY-0009', port: 'P2' }] } : x)) } };
    expect(placeOf(classic(only, ['FCC-A']), { device: FCCA, signalId: CAS, subscriptionId: id, target: HIL })).toMatchObject({ at: 'path', path: { port: 'P2' } });
    const q = classic(p, ['FCC-A']);
    const sendsOnly = { ...q, devices: q.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: d.ports.map((x, i) => (i ? x : { ...x, role: 'Transmitter' as const })) } : d)) };
    expect(at(sendsOnly)).toMatchObject({ at: 'path' });
  });

  it('keeps 12 names of the sample off A429-TX3 when CAN-A becomes CAN FD', () => {
    // The sample, with all six air data on A429 as well, and EICAS on both buses: two paths for 12 names.
    const sample = sampleProject();
    const more = sample.messages.find((m) => m.id === 'ICD-MSG-0142')!.signalIds.slice(4);
    const p: Project = {
      ...sample, records: undefined,
      realizations: sample.realizations.map((r) => (r.id === 'ICD-PHY-0302' ? { ...r, frames: [...r.frames, ...more.map((id, i) => ({ id: `ICD-PHY-0302-F${5 + i}`, label: `27${i}`, rateHz: 10, signalIds: [id] }))] } : r)),
      devices: sample.devices.map((d) => (d.id === 'EICAS' ? { ...d, ports: [...d.ports, { name: 'CAN1', bus: 'CAN-A' }] } : d)),
    };
    // A name for every value, as a folder from before has them: none says which path it is for.
    const names = valuesOf(p).map((v) => bind(HIL, v.lru, v.signal.id, 'x', v.subscription ? { subscriptionId: v.subscription } : {}));
    const two = names.filter((n) => pathsOfValue(p, n).length === 2);
    expect(two).toHaveLength(12);
    // The bus is made CAN FD, and the ports wired to it are for classic CAN.
    const q: Project = {
      ...p, buses: p.buses.map((b) => (b.name === 'CAN-A' ? { ...b, protocol: 'CAN FD' } : b)),
      deviceTypes: p.devices.map((d) => ({ id: `T-${d.id}`, name: d.id, partNumber: d.id, revision: 'A', ports: d.ports.filter((x) => x.bus === 'CAN-A').map((x) => ({ id: x.name, protocol: 'CAN' })) })),
      devices: p.devices.map((d) => ({ ...d, typeId: `T-${d.id}`, ports: d.ports.map((x) => (x.bus === 'CAN-A' ? { ...x, portId: x.name } : x)) })),
    };
    const held = names.map((n) => ({ n, place: placeOf(q, n) })).filter((x) => x.place.at === 'several');
    expect(held.map((x) => x.n)).toEqual(two);
    for (const { place } of held) {
      expect(place.at === 'several' && place.choices.map((x) => x.bus)).toEqual(['A429-TX3']);
      expect(place.at === 'several' && place.missing!.map((x) => x.bus)).toEqual(['CAN-A']);
    }
    expect(placeRecords(q, names).off.filter((x) => x.place.at === 'several')).toHaveLength(12);
  });
});

describe('the stored form of a project', () => {
  it('is refused, by every way in', () => {
    const p = sampleProject();
    const kept = stored(p);
    const committed = { ...p, ...p.committed, records: undefined } as Project;
    for (const q of [kept, committed]) {
      expect(() => pathsOfProject(q)).toThrow(/named\(\) or namedDesign\(\)/);
      expect(() => pathsOfLru(q, q.devices[0].id)).toThrow(/stored form/);
      expect(() => pathsOfValue(q, { device: q.devices[0].id, signalId: CAS })).toThrow(/stored form/);
      expect(() => placeOf(q, q.mappings[0])).toThrow(/stored form/);
      expect(() => placeRecords(q, q.mappings)).toThrow(/stored form/);
      expect(() => pathByKey(q, pathKey({ device: q.devices[0].id, signalId: CAS, frameId: F(1) }))).toThrow(/stored form/);
    }
  });

  it('is read once it has names, the last commit among it', () => {
    const p = sampleProject();
    const rows = (q: Project) => pathsOfProject(q).flatMap((x) => x.paths).map((x) => x.key);
    expect(rows(named(stored(p)))).toEqual(rows(p));
    const commit = { ...p, ...namedDesign(p.committed, undefined, stored(p)), records: undefined } as Project;
    expect(rows(commit).length).toBeGreaterThan(0);
  });
});
