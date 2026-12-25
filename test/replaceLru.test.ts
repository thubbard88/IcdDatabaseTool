import { describe, expect, it } from 'vitest';
import { named, stored } from '../src/storage/names';
import { referenceProblems } from '../src/storage/validate';
import { NEW_TYPE } from '../src/webview/lib/addLru';
import { runChecks } from '../src/webview/lib/checks';
import { subscribe } from '../src/webview/lib/designEdits';
import { addTarget } from '../src/webview/lib/bindings/edit';
import { changedNames, setAside, variablesAside } from '../src/webview/lib/bindings/follow';
import { pathsOfLru } from '../src/webview/lib/bindings/paths';
import { saveType, wirePort } from '../src/webview/lib/interfaces';
import { endpointsOf } from '../src/webview/lib/ports';
import {
  applyReplacement, checkedText, connectionsOf, leftOpen, LEAVE, mappingsOf, newReplacement, problemsByStep, rebaseReplacement, recordNotes, reviewReplacement, suggestions, TAKE_OFF, withSuggestions, withType, withTypeCopy,
  type ReplaceDraft,
} from '../src/webview/lib/replaceLru';
import { projectRequirements } from '../src/webview/lib/requirements';
import { setDeviceSampling } from '../src/webview/lib/sampling';
import type { DeviceType, PortType, Project } from '../src/webview/model/types';
import { ADC, FCC, hardware } from './addSignalFixture';
import { fromFiles, toFiles } from './present';

/* Issue #138: other hardware in the place of an LRU, with every connection accounted for. */

const can = (id: string, change: Partial<PortType> = {}): PortType => ({ id, protocol: 'CAN', variant: 'CAN 2.0B', direction: 'Bidirectional', rates: [250_000, 500_000], ...change });
const tx: PortType = { id: 'OUT-7', protocol: 'ARINC 429', direction: 'Transmit', rates: [100_000] };
const typeWith = (...ports: PortType[]): DeviceType => ({ id: 'ICD-LRU-0090', name: 'ADC mark two', partNumber: 'ADC-900', ports });
const FULL = typeWith(can('X1'), can('X2'), tx);

/** ADC-1 on CAN-A, CAN-B and A429-TX3, with a type to replace it. */
const base = (type: DeviceType = FULL): Project => saveType(hardware(), type);
const adc = (p: Project) => p.devices.find((d) => d.id === 'ADC-1')!;
const start = (p: Project, change: Partial<ReplaceDraft> = {}): ReplaceDraft => ({ ...withType(newReplacement(p, { device: adc(p).uid }), 'ICD-LRU-0090'), identity: 'keep', ...change });
const keyOf = (p: Project, port: string) => connectionsOf(p, adc(p)).find((c) => c.end.name === port)!.key;
const placed = (p: Project, d: ReplaceDraft, to: Record<string, string>): ReplaceDraft => {
  const s = withSuggestions(p, d);
  const m = { ...s, map: { ...s.map, ...Object.fromEntries(Object.entries(to).map(([port, x]) => [keyOf(p, port), x])) } };
  const o = { ...m, openOk: leftOpen(p, m) };
  return { ...o, checkedFor: checkedText(p, o) };
};
const BOTH = { CAN1: 'X1', CAN2: 'X2' };
const texts = (p: Project, d: ReplaceDraft) => Object.values(problemsByStep(p, d)).flat().map((x) => x.text);
const apply = (p: Project, d: ReplaceDraft): Project => {
  expect(texts(p, d)).toEqual([]);
  const got = applyReplacement(true, p, d, reviewReplacement(p, d).evidence);
  if (!got.ok) throw new Error(got.text);
  return got.project;
};
const reopened = (p: Project) => named(fromFiles(toFiles(p)));
const wires = (p: Project, uid: string) => p.devices.find((x) => x.uid === uid)!.ports.map((x) => [x.name, x.bus, x.portId]);
const state = (p: Project, d: ReplaceDraft, port: string) => mappingsOf(p, d).find((m) => m.connection.end.name === port)!;

describe('which port a connection gets', () => {
  it('fills in the only port that fits, and asks where two fit equally, also when a name matches', () => {
    const p = base(typeWith(can('CAN1'), can('CAN2'), tx));
    expect(suggestions(p, start(p))).toEqual({ [keyOf(p, 'A429 TX3')]: 'OUT-7' });
    const d = withSuggestions(p, start(p));
    expect(state(p, d, 'CAN1')).toMatchObject({ state: 'unresolved', chosen: '' });
    expect(texts(p, d).filter((x) => /has no place yet/.test(x))).toHaveLength(2);
  });
  it('does not depend on the order of the ports', () => {
    const [p, q] = [base(typeWith(tx, can('X1'))), base(typeWith(can('X1'), tx))];
    expect(suggestions(p, start(p))).toEqual(suggestions(q, start(q)));
  });
  it('fills in neither of two connections that only have the same port', () => {
    const p = base(typeWith(can('X1'), tx));
    expect(Object.values(suggestions(p, start(p)))).toEqual(['OUT-7']);
  });
  it('tells two CAN ports apart by what they can do, and not by their names', () => {
    // CAN-A runs at 500 kbit/s in the sample. The port called CAN1 cannot.
    const p = base(typeWith(can('CAN1', { rates: [125_000] }), can('ZZ')));
    const m = state(p, start(p), 'CAN1');
    expect(m.options.map((o) => [o.key, !!o.why])).toEqual([['CAN1', true], ['ZZ', false]]);
    expect(m.options[0].why).toMatch(/supports only 125 kbit\/s/);
  });
  it('leaves a port alone whose abilities are not defined, and says what is open once it is chosen', () => {
    const p = base(typeWith(can('X1', { rates: undefined, direction: undefined }), tx));
    expect(suggestions(p, start(p))[keyOf(p, 'CAN1')]).toBeUndefined();
    expect(state(p, placed(p, start(p), { CAN1: 'X1', CAN2: LEAVE }), 'CAN1').options[0].open).toEqual(['direction', 'supported rates']);
  });
  it('refuses a reversed direction, a wrong rate, a wrong protocol and a port used twice', () => {
    const p = base(typeWith(can('IN', { direction: 'Receive' }), can('SLOW', { rates: [125_000] }), can('X1'), tx));
    const on = (to: string) => state(p, placed(p, start(p), { CAN1: to, CAN2: LEAVE }), 'CAN1');
    expect(on('IN').problem).toMatch(/IN can only receive, but ADC-1 sends .* on CAN-A/);
    expect(on('SLOW').problem).toMatch(/runs at 500 kbit\/s/);
    expect(on('OUT-7').problem).toBeTruthy();
    const twice = placed(p, start(p), { CAN1: 'X1', CAN2: 'X1' });
    expect(texts(p, twice).filter((x) => /A port can be used once/.test(x))).toHaveLength(2);
    expect(applyReplacement(true, p, twice)).toMatchObject({ ok: false, why: 'blocked' });
  });
  it('reads what an untyped LRU needs from its messages', () => {
    const typed = base(typeWith(can('OUT', { direction: 'Transmit' }), tx));
    const p = { ...typed, devices: typed.devices.map((d) => (d.id === 'ADC-1' ? { ...d, typeId: undefined, ports: d.ports.map(({ portId: _p, ...x }) => x) } : d)) };
    expect(state(p, start(p), 'CAN1').options[0].why).toBeUndefined();
  });
});

describe('a drop-in replacement', () => {
  it('keeps the LRU, its references and its requirement IDs, and is the same after saving and opening', () => {
    const p = base();
    const uid = adc(p).uid!;
    const q = apply(p, placed(p, start(p), BOTH));
    expect(wires(q, uid)).toEqual([['X1', 'CAN-A', 'X1'], ['OUT-7', 'A429-TX3', 'OUT-7'], ['X2', 'CAN-B', 'X2']]);
    expect(q.devices.find((d) => d.uid === uid)).toMatchObject({ id: 'ADC-1', code: adc(p).code, typeId: 'ICD-LRU-0090', title: adc(p).title });
    expect([q.roles, q.mappings, q.connectors, q.discreteLinks, q.deviceTypes, q.history]).toEqual([p.roles, p.mappings, p.connectors, p.discreteLinks, p.deviceTypes, p.history]);
    expect(q.devices.filter((d) => d.uid !== uid)).toEqual(p.devices.filter((d) => d.uid !== uid));
    expect(projectRequirements(q).map((r) => r.id)).toEqual(projectRequirements(p).map((r) => r.id));
    expect(reviewReplacement(p, placed(p, start(p), BOTH))).toMatchObject({ routes: [], delays: [] });
    expect(reopened(q)).toEqual({ ...named(stored(q)), committed: reopened(q).committed });
    expect(referenceProblems(reopened(q))).toEqual(referenceProblems(reopened(p)));
  });
  it('changes nothing in place', () => {
    const p = base();
    const before = structuredClone(p);
    apply(p, placed(p, start(p), BOTH));
    expect(p).toEqual(before);
  });
  it('does not touch another LRU of the old type', () => {
    const p = saveType(hardware(), { ...FULL, ports: [can('X1'), can('X2')] });
    const fcc = p.devices.find((d) => d.id === 'FCC-B')!;
    const d: ReplaceDraft = { ...withType(newReplacement(p, { device: fcc.uid }), 'ICD-LRU-0090'), identity: 'keep' };
    const map = Object.fromEntries(connectionsOf(p, fcc).map((c) => [c.key, c.bus === 'CAN-A' ? 'X1' : c.bus === 'CAN-B' ? 'X2' : LEAVE]));
    const o = { ...d, map, openOk: leftOpen(p, { ...d, map }) };
    const q = apply(p, { ...o, checkedFor: checkedText(p, o) });
    expect(q.devices.find((x) => x.id === 'FCC-A')).toBe(p.devices.find((x) => x.id === 'FCC-A'));
    expect(q.deviceTypes!.find((t) => t.id === FCC.id)).toEqual(FCC);
  });
  it('can be hardware that is defined on the way, and leaves the type it was copied from', () => {
    const p = hardware();
    let d = withTypeCopy({ ...newReplacement(p, { device: adc(p).uid }), identity: 'keep' }, ADC);
    d = { ...d, type: { ...d.type, revision: 'B' } };
    expect(d.typeId).toBe(NEW_TYPE);
    const q = apply(p, placed(p, d, { CAN1: '#2', CAN2: '#1' }));
    expect(q.deviceTypes!.map((t) => t.id)).toEqual([ADC.id, FCC.id, d.ids.type]);
    expect(wires(q, adc(p).uid!)[0]).toEqual(['CAN2', 'CAN-A', 'CAN2']);
  });
});

describe('hardware with fewer ports', () => {
  const p = base(typeWith(can('X1'), tx));
  it('does not go on before each connection has a place and what is open was accepted', () => {
    const d = placed(p, start(p), { CAN1: 'X1' });
    expect(texts(p, d).join()).toMatch(/CAN2 on CAN-B has no place yet/);
    const open = { ...placed(p, start(p), { CAN1: 'X1', CAN2: LEAVE }), openOk: undefined };
    expect(texts(p, open).join()).toMatch(/Confirm that the design is incomplete/);
  });
  it('keeps an open connection in sight, with nothing going through it', () => {
    const q = apply(p, placed(p, start(p), { CAN1: 'X1', CAN2: LEAVE }));
    expect(endpointsOf(q, adc(q)).find((e) => e.bus === 'CAN-B')).toMatchObject({ name: 'CAN2', missing: true });
    expect(runChecks(q).findings.some((f) => f.level === 'Error' && f.item === 'ADC-1 CAN2')).toBe(true);
    expect(wires(reopened(q), adc(p).uid!)).toEqual(wires(q, adc(p).uid!));
  });
  it('never takes a port of the new hardware for the one that was left open because they share a name', () => {
    const r = base(typeWith(can('X1'), { id: 'CAN2', protocol: 'RS-422' }, tx));
    const q = apply(r, placed(r, start(r), { CAN1: 'X1', CAN2: LEAVE }));
    expect(endpointsOf(q, adc(q)).filter((e) => e.name.startsWith('CAN2')).map((e) => [e.name, e.bus, !!e.missing])).toEqual([['CAN2 (old)', 'CAN-B', true], ['CAN2', '', false]]);
  });
  it('shows what is lost when the connection of a message is taken off', () => {
    const r = reviewReplacement(p, placed(p, start(p), { CAN1: TAKE_OFF, CAN2: 'X1' }));
    expect(r.routes.some((x) => x.lost.includes('CAN-A'))).toBe(true);
    expect(r.delays.some((x) => x.after === 'Not delivered')).toBe(true);
    expect(r.evidence).toBeTruthy();
    expect(r.candidate.roles).toEqual(p.roles);
  });
});

describe('sampling and what was recorded', () => {
  const fccType = typeWith(can('X1'), can('X2'));
  const p0 = saveType(hardware(), fccType);
  const p = { ...p0, devices: p0.devices.map((d) => (d.id === 'FCC-A' ? { ...d, hardwarePart: 'OLD-1', supplier: 'Acme', power: { typical: '18 W' } } : d)) };
  const fcc = p.devices.find((d) => d.id === 'FCC-A')!;
  const draft = (change: Partial<ReplaceDraft>): ReplaceDraft => {
    const d = { ...withType(newReplacement(p, { device: fcc.uid }), fccType.id), identity: 'keep' as const, ...change };
    const o = { ...d, map: Object.fromEntries(connectionsOf(p, fcc).map((c) => [c.key, c.bus === 'CAN-A' ? 'X1' : c.bus === 'CAN-B' ? 'X2' : LEAVE])) };
    const k = { ...o, openOk: leftOpen(p, o) };
    return { ...k, checkedFor: checkedText(p, k) };
  };
  it('shows the delays that another read rate changes', () => {
    const r = reviewReplacement(p, draft({ sampling: { rateHz: '20' } }));
    expect(r.candidate.devices.find((d) => d.id === 'FCC-A')!.sampling).toEqual({ method: 'zoh', rateHz: 20 });
    expect(r.delays.find((x) => x.signal === '[Mach]')).toMatchObject({ receiver: 'FCC-A', before: '+28.7 ms, by estimate', after: '−11.3 ms, over by estimate' });
    // Its analog output is left open here, so what that feeds is not delivered.
    expect(r.delays.filter((x) => x.receiver !== 'FCC-A').map((x) => [x.receiver, x.after])).toEqual([['PTA', 'Not delivered']]);
    const unknown = reviewReplacement(p, draft({ sampling: { rateHz: '' } }));
    expect(unknown.delays.some((x) => x.after === 'Incomplete')).toBe(true);
  });
  it('asks to look the values over again when one of them changes', () => {
    const d = { ...draft({}), sampling: { rateHz: '20' } };
    expect(texts(p, d)).toEqual(['Look over the values and records for the new hardware, then confirm it.']);
    expect(texts(p, { ...draft({}), sampling: { rateHz: '-1' } }).join()).toMatch(/must be a number above zero/);
  });
  it('clears the part number that the type now gives, and keeps what was looked over', () => {
    const q = apply(p, draft({ facts: { typical: '21 W' } }));
    const now = q.devices.find((d) => d.id === 'FCC-A')!;
    expect([now.hardwarePart, now.supplier, now.power]).toEqual([undefined, 'Acme', { typical: '21 W' }]);
  });
  it('says which pins, discretes, channels and mappings were made for the old hardware, and keeps them', () => {
    const notes = recordNotes(p, draft({})).join('\n');
    expect(notes).toMatch(/CAN-A is on J1 pins 1 and 2\. ADC mark two does not say which pins X1 uses/);
    expect(notes).toMatch(/Channel A Healthy/);
    expect(notes).toMatch(/5 software mappings/);
    const q = apply(p, draft({}));
    expect([q.mappings, q.connectors, q.discreteLinks]).toEqual([p.mappings, p.connectors, p.discreteLinks]);
  });
  it('keeps an analog end on the port it now has', () => {
    const analog: DeviceType = { ...fccType, ports: [...fccType.ports, { id: 'DAC-1', protocol: 'Analog', direction: 'Transmit' }] };
    const q0 = saveType(p, analog);
    const end = q0.realizations.flatMap((r) => r.channels ?? []).find((c) => c.source.device === 'FCC-A')!.source;
    expect(end.port).toBe('AOUT1');
    const protocol = q0.buses.find((b) => b.name === 'ANA-TRIM')!.protocol;
    const q1 = saveType(q0, { ...analog, ports: analog.ports.map((x) => (x.id === 'DAC-1' ? { ...x, protocol } : x)) });
    const d = draft({});
    const m = { ...d, map: { ...d.map, [connectionsOf(q1, fcc).find((c) => c.bus === 'ANA-TRIM')!.key]: 'DAC-1' } };
    const o = { ...m, openOk: leftOpen(q1, m) };
    const q = apply(q1, { ...o, checkedFor: checkedText(q1, o) });
    expect(q.realizations.flatMap((r) => r.channels ?? []).find((c) => c.source.device === 'FCC-A')!.source.port).toBe('DAC-1');
    expect(end.port).toBe('AOUT1');
  });
});

describe('a new LRU in the same place', () => {
  const p = base();
  const old = adc(p);
  const d = placed(p, start(p, { identity: 'new', device: { name: 'ADC-9', title: 'Mark two' } }), BOTH);
  it('takes over every reference under its own ID, and the old one stays in what was released', () => {
    const q = apply(p, d);
    const now = q.devices.find((x) => x.id === 'ADC-9')!;
    expect(now).toMatchObject({ uid: d.ids.device, code: 'ADC-9', title: 'Mark two' });
    expect(q.devices.some((x) => x.uid === old.uid)).toBe(false);
    expect(q.devices).toHaveLength(p.devices.length);
    expect(Object.values(q.roles).some((row) => 'ADC-1' in row)).toBe(false);
    for (const [m, row] of Object.entries(p.roles)) if (row['ADC-1']) expect(q.roles[m]['ADC-9']).toBe(row['ADC-1']);
    expect(q.committed).toEqual(p.committed);
    expect(q.removedIds![old.uid!]).toBe('ADC-1');
    const again = reopened(q);
    expect(again.devices.find((x) => x.id === 'ADC-9')).toMatchObject({ uid: d.ids.device, code: 'ADC-9' });
    expect(again.roles).toEqual(q.roles);
    expect(referenceProblems(again)).toEqual(referenceProblems(reopened(p)));
  });
  it('has requirement IDs of its own, and those of other LRUs stay', () => {
    const [was, now] = [p, apply(p, d)].map((x) => projectRequirements(x).map((r) => r.id));
    expect(now.some((id) => id.includes('ADC-1'))).toBe(false);
    expect(was.filter((id) => !id.includes('ADC-1')).every((id) => now.includes(id))).toBe(true);
  });
  it('does not call the errors that were there before new', () => {
    expect(reviewReplacement(p, d).added.filter((x) => x.finding.level === 'Error')).toEqual([]);
  });
  it('needs a name that is free, and not that of the old one', () => {
    expect(texts(p, { ...d, device: { name: 'adc-1', title: '' } }).join()).toMatch(/Give the new one a name of its own/);
    expect(texts(p, { ...d, device: { name: 'FCC-A', title: '' } }).join()).toMatch(/already exists/);
  });
});

describe('when the project changes', () => {
  const p = base();
  it('drops what no longer holds and says so', () => {
    const d = placed(p, start(p), BOTH);
    const rewired = wirePort(p, endpointsOf(p, adc(p)).find((e) => e.name === 'CAN2')!, '');
    const got = rebaseReplacement(saveType(rewired, { ...FULL, ports: [can('X2'), tx] }), d);
    expect(got.notes).toHaveLength(2);
    expect(got.draft.map).toEqual({ [keyOf(p, 'A429 TX3')]: 'OUT-7' });
  });
  it('takes the value it was not asked about from the project as it is', () => {
    const d = placed(p, start(p), BOTH);
    const q = setDeviceSampling(p, 'ADC-1', { rateHz: 40 });
    expect(texts(q, rebaseReplacement(q, d).draft)).toEqual(['Look over the values and records for the new hardware, then confirm it.']);
  });
  it('does not fall over when the LRU is gone', () => {
    const d = placed(p, start(p), BOTH);
    const q = { ...p, devices: p.devices.filter((x) => x.id !== 'ADC-1') };
    expect(texts(q, rebaseReplacement(q, d).draft)).toEqual(['The LRU to replace is no longer in the project. Choose another.']);
    expect(applyReplacement(true, q, d)).toMatchObject({ ok: false });
  });
});

it('refuses the type the LRU has already, unless a new LRU comes', () => {
  const p = hardware();
  const d = { ...withType(newReplacement(p, { device: adc(p).uid }), ADC.id), identity: 'keep' as const };
  expect(texts(p, d)[0]).toMatch(/is of that type already/);
  expect(texts(p, { ...d, identity: 'new', device: { name: 'ADC-9', title: '' } }).join()).not.toMatch(/already/);
});

/* Issue #276: every name belongs to a path, and a replaced LRU is the one thing that takes its names along. */
describe('the names of a replaced LRU', () => {
  it.each(['keep', 'new'] as const)('stay at their paths, with the IDs of the ports (%s)', (identity) => {
    // Only a value that is received names a port, so it reads all that its two CAN buses bring.
    const sending = reopened(base());
    const uid = adc(sending).uid!;
    const reads = sending.realizations.filter((r) => ['CAN-A', 'CAN-B'].includes(r.bus) && !r.example && !sending.roles[r.messageId]?.['ADC-1']).map((r) => ({ messageId: r.messageId, device: 'ADC-1' }));
    const start0 = subscribe(sending, reads);
    const target = addTarget(start0, { key: 'hil', name: 'Bench HIL', kind: 'software', names: 'target' });
    const all = pathsOfLru(start0, uid).flatMap((x) => x.paths);
    expect(all.some((x) => x.port !== undefined)).toBe(true);
    const at = (x: (typeof all)[number]) => ({ signalId: x.signalId, ...(x.subscriptionId ? { subscriptionId: x.subscriptionId } : {}), frameId: x.frameId, ...(x.port ? { port: x.port } : {}) });
    const p: Project = {
      ...target.project!, mappings: all.map((x, i) => ({ device: 'ADC-1', ...at(x), variable: `v${i}`, type: '', requirement: '' })),
      signalBindings: all.map((x, i) => ({ id: `ICD-BND-${100000 + i}`, target: target.id!, device: uid, ...at(x), path: `b${i}` })),
    };
    expect([setAside(p), variablesAside(p)]).toEqual([[], []]);
    const fresh = newReplacement(p, { device: uid });
    const d = placed(p, { ...start(p), ids: fresh.ids, ...(identity === 'new' ? { identity, device: { ...fresh.device, name: 'ADC-9' } } : {}) }, BOTH);
    const q = apply(p, d);
    expect([setAside(q), variablesAside(q)]).toEqual([[], []]);
    expect(q.mappings.map((m) => [m.variable, m.frameId, m.port])).toEqual(p.mappings.map((m) => [m.variable, m.frameId, m.port]));
    expect(q.signalBindings!.map((b) => [b.path, b.frameId, b.port])).toEqual(p.signalBindings!.map((b) => [b.path, b.frameId, b.port]));
    expect(changedNames(p, q)).toMatchObject({ aside: [], variables: [] });
  });
});
