import { describe, expect, it } from 'vitest';
import { pathByKey, pathKey, pathsOfLru, pathsOfProject, pathsOfValue, placeOf, placeRecords, type NameRecord, type SignalPath } from '../src/webview/lib/bindings/paths';
import { valuesOf } from '../src/webview/lib/bindings/resolve/values';
import type { Project, SoftwareMapping } from '../src/webview/model/types';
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
