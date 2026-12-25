import { describe, expect, it } from 'vitest';
import { named } from '../src/storage/names';
import { audienceImpact, freshId, lookalikes, messageProblems, readCodes, signalOf, signalProblems, valueCount, withLogical, type SignalForm } from '../src/webview/lib/addSignal';
import { assignmentProblems, buildAssignment, candidateOf, framesProblems, frameChoices, nextFrameId, proposeField, spareCodes, withProposals, type Assignment, type Draft } from '../src/webview/lib/addSignalFrames';
import { applyDraft, confirm, existingMessage, loadText, newlyOpen, rebase, reviewOf, stepStates } from '../src/webview/lib/addSignalReview';
import { checkRoutes, routeProblems } from '../src/webview/lib/addSignalRoutes';
import { typeEvidence, unstage, withStaged, readPins, type StagedEdit } from '../src/webview/lib/addSignalSetup';
import { proposeAssignment } from '../src/webview/lib/autoAssign';
import { setBusSetting } from '../src/webview/lib/busEdit';
import { runChecks } from '../src/webview/lib/checks';
import { decodeRaw } from '../src/webview/lib/encoding';
import { installType, saveType } from '../src/webview/lib/interfaces';
import { setDeviceSampling } from '../src/webview/lib/sampling';
import { sampleProject } from '../src/webview/model/sample';
import type { CodeField, Project } from '../src/webview/model/types';
import { ADC, complete, FCC, hardware, logical, wired } from './addSignalFixture';
import { fromFiles, toFiles } from './present';

const signal = (d: Draft, change: Partial<SignalForm>): Draft => ({ ...d, signal: { ...d.signal, ...change } });
const fields = (p: Project, d: Draft) => signalProblems(p, d).map((x) => x.field);
const result = (p: Project, d: Draft) => Object.fromEntries(checkRoutes(p, d).routes.map((r) => [r.receiver, r.result]));
const route = (p: Project, d: Draft, receiver: string) => checkRoutes(p, d).routes.find((r) => r.receiver === receiver)!;
const field = (d: Draft, change: Partial<Assignment>): Draft => ({ ...d, assignments: { ...d.assignments, 'CAN-B': { ...d.assignments['CAN-B'], ...change } } });
const texts = (p: Project, d: Draft) => framesProblems(p, d).map((x) => `${x.field}: ${x.text}`).join('\n');

describe('the signal', () => {
  const p = hardware();
  it('needs 251 values and is stored with what was typed, blanks left out', () => {
    const d = logical(p);
    expect(signalProblems(p, d)).toEqual([]);
    const s = signalOf(p, d)!;
    expect(valueCount(s)!.count).toBe(251);
    expect(s).toMatchObject({ id: expect.stringMatching(/^ICD-SIG-1\d{5}$/), min: 0, max: 25, rateHz: 20, latencyMs: 80, endToEndMs: 100, staleAfter: '150 ms', requirements: [{ id: 'AD-REQ-018', title: '' }] });
    expect(signalOf(p, signal(d, { bandwidthHz: '' }))).not.toHaveProperty('bandwidthHz');
    expect(signalOf(p, signal(d, { bandwidthHz: '0' }))!.bandwidthHz).toBe(0);
    expect(signalProblems(p, signal(d, { bandwidthHz: '0' }))).toEqual([]);
    expect(fields(p, signal(d, { bandwidthHz: '-1' }))).toEqual(['bandwidthHz']);
  });
  it.each<[string, Partial<SignalForm>, string]>([
    ['bounds in the wrong order', { min: '30' }, 'max'], ['no resolution', { resolution: '' }, 'resolution'], ['zero resolution', { resolution: '0' }, 'resolution'],
    ['a bound that is not a number', { max: 'lots' }, 'max'], ['no rate', { rateHz: '' }, 'rateHz'], ['a zero specified delay', { latencyMs: '0' }, 'latencyMs'], ['a zero limit', { endToEndMs: '0' }, 'endToEndMs'], ['no name', { name: ' ' }, 'name'],
  ])('refuses %s', (_n, change, at) => expect(fields(p, signal(logical(p), change))).toEqual([at]));
  it('sent on change has no rate, even one typed before', () => {
    const d = signal(logical(p), { update: 'change' });
    expect(signalProblems(p, d)).toEqual([]);
    expect(signalOf(p, d)).toMatchObject({ onChange: true });
    expect(signalOf(p, d)).not.toHaveProperty('rateHz');
  });
  it('a list of values needs distinct codes, and a Boolean needs both meanings', () => {
    const row = (value: string, name: string, reserved = false) => ({ value, name, meaning: '', reserved });
    const d = signal(logical(p), { type: 'enum', enumValues: [row('0', 'Off'), row('0', 'On')] });
    expect(signalProblems(p, d)[0].text).toBe('Raw value 0 is used more than once.');
    const ok = signal(d, { enumValues: [row('0', 'Off'), row('1', 'On'), row('3', 'Spare', true)] });
    expect(signalProblems(p, ok)).toEqual([]);
    expect(valueCount(signalOf(p, ok))!.count).toBe(2);
    expect(signalOf(p, ok)!.enumValues![2]).toMatchObject({ value: 3, reserved: true });
    expect(fields(p, signal(d, { type: 'bool' }))).toEqual(['falseMeaning', 'trueMeaning']);
  });
  it('finds an existing name whatever its case and brackets, and will not define it twice', () => {
    expect(lookalikes(p, 'calibrated  airspeed')[0]).toMatchObject({ same: true, signal: { id: 'ICD-SIG-0611' } });
    expect(signalProblems(p, signal(logical(p), { name: 'baro altitude' }))[0].text).toMatch(/already exists as ICD-SIG-0612/);
  });
  it('reuses a definition without touching it, but not a retired one', () => {
    const d = signal(logical(p), { mode: 'reuse', reuse: 'ICD-SIG-0621' });
    expect(signalProblems(p, d)).toEqual([]);
    expect(withLogical(p, d).signals).toBe(p.signals);
    expect(signalProblems(p, signal(d, { reuse: 'ICD-SIG-0614' }))[0].text).toMatch(/replaced by ICD-SIG-0618/);
  });
  it('never gives out an ID that was used before, even by a record since deleted', () => {
    const id = freshId(p, 'signals');
    const q: Project = { ...p, signals: p.signals.slice(0, 3), history: [{ rev: 'r1', message: '', changes: [{ path: ['signals', id], before: {} }] }] };
    expect(freshId(q, 'signals')).not.toBe(id);
    expect(freshId({ ...q, history: [] }, 'signals')).toBe(id);
  });
});

describe('the message', () => {
  const p = hardware();
  const shared = (receivers = ['FCC-A', 'FCC-B']): Draft => { const d = logical(p); return { ...d, message: { ...d.message, ...existingMessage(p, 'ICD-MSG-0142'), receivers } }; };
  it('takes one publisher and at least one receiver', () => {
    const d = logical(p);
    expect(messageProblems(p, d)).toEqual([]);
    expect(messageProblems(p, { ...d, message: { ...d.message, publisher: '', receivers: [] } }).map((x) => x.field)).toEqual(['publisher', 'receivers']);
    expect(messageProblems(p, { ...d, message: { ...d.message, receivers: ['ADC-1'] } })[0].text).toMatch(/cannot also receive/);
    expect(messageProblems(p, { ...d, message: { ...d.message, name: 'airdata_status' } })[0].text).toMatch(/already exists/);
  });
  it('an existing one keeps EICAS, says so, and asks before going on', () => {
    const d = shared();
    const impact = audienceImpact(p, d)!;
    expect(impact.extra).toEqual(['EICAS']);
    expect(messageProblems(p, d).map((x) => x.field)).toEqual(['accepted']);
    const accepted = { ...d, message: { ...d.message, accepted: impact.evidence } };
    expect(messageProblems(p, accepted)).toEqual([]);
    expect(withLogical(p, accepted).roles['ICD-MSG-0142']).toEqual(p.roles['ICD-MSG-0142']);
    // A yes to one effect is not a yes to another.
    expect(messageProblems(p, { ...accepted, message: { ...accepted.message, receivers: ['FCC-A'] } }).map((x) => x.field)).toEqual(['accepted']);
  });
  it('a new receiver of an existing message gets everything in it, which has to be accepted', () => {
    expect(audienceImpact(p, shared(['FCC-A', 'FCC-B', 'EICAS', 'DCU']))).toMatchObject({ extra: [], added: ['DCU'] });
  });
  it('adding to a message with several realizations gives no other frame the signal', () => {
    const d = shared(['FCC-A', 'FCC-B', 'EICAS']);
    const q = withLogical(p, d);
    const carried = (x: Project) => x.realizations.filter((r) => r.messageId === 'ICD-MSG-0142').flatMap((r) => r.frames.map((f) => f.signalIds));
    expect(carried(p)[0]).toBeUndefined();
    expect(carried(q)[0]).toEqual(p.messages[0].signalIds);
    expect(carried(q).flat()).not.toContain(d.ids.signal);
    expect(q.messages[0].signalIds).toContain(d.ids.signal);
  });
});

describe('routes', () => {
  it('existing hardware is compatible at both receivers with nothing staged', () => {
    const p = hardware();
    const c = checkRoutes(p, logical(p));
    expect(result(p, logical(p))).toEqual({ 'FCC-A': 'Compatible', 'FCC-B': 'Compatible' });
    // CAN-A and CAN-B both work; one bus is proposed for both.
    expect(c.buses).toHaveLength(1);
    expect(route(p, logical(p), 'FCC-A').options.map((o) => o.bus)).toEqual(['CAN-A', 'CAN-B']);
  });
  it('hardware nobody has defined is never called compatible', () => {
    const p = sampleProject();
    const r = route(p, logical(p), 'FCC-A');
    expect(r).toMatchObject({ result: 'Definition missing', setup: { screen: 'lru', device: 'ADC-1' } });
    const partly = hardware({ fcc: { ...FCC, ports: FCC.ports.map(({ rates: _r, ...x }) => x) } });
    expect(route(partly, logical(partly), 'FCC-B')).toMatchObject({ result: 'Definition missing', reasons: expect.arrayContaining(['FCC-B CAN2: supported rates not defined.']), setup: { screen: 'lru', device: 'FCC-B' } });
  });
});

/** CAN1 cannot be used, so everything rests on CAN2. */
const only = (change = {}): { adc: typeof ADC; fcc: typeof FCC } => ({ adc: { ...ADC, ports: [{ ...ADC.ports[1], ...change }] }, fcc: { ...FCC, ports: [FCC.ports[1]] } });
const strip = (p: Project): Project => ({ ...p, devices: p.devices.map((d) => ({ ...d, ports: d.ports.filter((x) => x.name === 'CAN2' && d.id !== 'DCU') })) });

/** ADC-1 has CAN2 and nothing else. */
const narrow = (p: Project): Project => ({ ...p, devices: p.devices.map((d) => (d.id === 'ADC-1' ? { ...d, ports: d.ports.filter((x) => x.name === 'CAN2') } : d)) });

describe('incompatible hardware', () => {
  it('a publisher that can only receive', () => {
    const p = strip(hardware(only({ direction: 'Receive' })));
    const r = route(p, logical(p), 'FCC-A');
    expect(r.result).toBe('Incompatible');
    expect(r.reasons.join(' ')).toContain('ADC-1 CAN2 can only receive.');
  });
  it('a rate the port does not support', () => {
    const h = only();
    const p = strip(hardware({ ...h, fcc: { ...h.fcc, ports: [{ ...h.fcc.ports[0], rates: [250_000] }] }, without: ['FCC-B'] }));
    expect(route(p, logical(p), 'FCC-B').reasons.join(' ')).toMatch(/CAN-B runs at 500 kbit\/s, but FCC-B CAN2 supports only 250 kbit\/s/);
    expect(result(p, logical(p))['FCC-B']).toBe('Incompatible');
  });
  it('a port whose shared resource is in use', () => {
    const fcc = { ...FCC, ports: FCC.ports.map((x) => ({ ...x, resource: 'CAN controller' })) };
    const p = narrow(hardware({ adc: only().adc, fcc, without: ['FCC-B'] }));
    const r = route(p, logical(p), 'FCC-B');
    expect(r.result).toBe('Incompatible');
    expect(r.reasons.join(' ')).toMatch(/FCC-B CAN2 shares CAN controller with CAN1/);
  });
  it('a port whose connector pins are in use', () => {
    const fcc = { ...FCC, ports: [{ ...FCC.ports[0], connectorPins: 'J1 / 1-2' }, { ...FCC.ports[1], connectorPins: 'J1-2, J1-3' }] };
    expect([...readPins('J1-2, J1-3')!]).toEqual(['J1 2', 'J1 3']);
    const p = narrow(hardware({ adc: only().adc, fcc, without: ['FCC-B'] }));
    const d = logical(p);
    expect(route(p, d, 'FCC-B').result).toBe('Incompatible');
    expect(withStaged(p, [{ kind: 'wire', device: 'FCC-B', port: 'CAN2', bus: 'CAN-B' }]).problems[0].text).toMatch(/pin J1 2, which CAN1 already uses/);
  });
  it('ends wired to separate buses, which are left as they are', () => {
    const h = only();
    let p = strip(hardware({ ...h, without: ['FCC-B'] }));
    p = wired(p, 'FCC-B', 'CAN2', 'CAN-A');
    const r = route(p, logical(p), 'FCC-B');
    expect(r).toMatchObject({ result: 'Incompatible', connections: [] });
    expect(r.reasons[0]).toBe('CAN-B and CAN-A are separate buses, and no path between them is modelled.');
    const forced = withStaged(p, [{ kind: 'wire', device: 'FCC-B', port: 'CAN2', bus: 'CAN-B' }]);
    expect(forced.project).toBe(p);
    expect(forced.problems[0].text).toMatch(/already wired to CAN-A. This workflow does not rewire/);
  });
});

describe('missing hardware', () => {
  // CAN1 is left out of the types, so CAN-A is no way around.
  const h = only();
  it('repairs FCC-B CAN2 and touches nothing else', () => {
    const p = strip(hardware({ ...h, without: ['FCC-B'] }));
    const d = logical(p);
    expect(result(p, d)).toEqual({ 'FCC-A': 'Compatible', 'FCC-B': 'Wiring missing' });
    expect(route(p, d, 'FCC-B').connections.map((c) => [c.to.name, c.bus])).toEqual([['CAN2', 'CAN-B']]);
    const next: Draft = { ...d, staged: [{ kind: 'wire', device: 'FCC-B', port: 'CAN2', bus: 'CAN-B' }] };
    const c = checkRoutes(p, next);
    expect(routeProblems(p, next)).toEqual([]);
    expect(c.project.devices.find((x) => x.id === 'FCC-A')).toBe(p.devices.find((x) => x.id === 'FCC-A'));
    expect(c.project.deviceTypes).toBe(p.deviceTypes);
  });
  it('a missing LRU, then its wiring, then taking it back', () => {
    const full = strip(hardware(h));
    const p: Project = { ...full, devices: full.devices.filter((x) => x.id !== 'FCC-B'), roles: Object.fromEntries(Object.entries(full.roles).map(([k, r]) => { const { 'FCC-B': _x, ...rest } = r; return [k, rest]; })) };
    const d = logical(p);
    expect(route(p, d, 'FCC-B')).toMatchObject({ result: 'Definition missing', setup: { screen: 'lru', device: 'FCC-B' } });
    expect(checkRoutes(p, d).project.roles[d.ids.message]).toEqual({ 'ADC-1': 'P', 'FCC-A': 'S' });
    const type = { ...FCC, id: 'ICD-LRU-0009', name: 'New computer', ports: [FCC.ports[1]] };
    const staged: StagedEdit[] = [{ kind: 'type', type }, { kind: 'device', id: 'FCC-B', title: 'Channel B', typeId: type.id }];
    expect(result(p, { ...d, staged })['FCC-B']).toBe('Wiring missing');
    const all: StagedEdit[] = [...staged, { kind: 'wire', device: 'FCC-B', port: 'CAN2', bus: 'CAN-B' }];
    expect(result(p, { ...d, staged: all })).toEqual({ 'FCC-A': 'Compatible', 'FCC-B': 'Compatible' });
    // No orphan type or wire is left behind.
    expect(unstage(p, all, 1)).toEqual([]);
  });
  it('a missing bus is defined, not assumed', () => {
    const whole = strip(hardware({ ...h, without: ['ADC-1', 'FCC-A', 'FCC-B'] }));
    const p = { ...whole, buses: whole.buses.filter((b) => b.protocol !== 'CAN') };
    const d = logical(p);
    expect(route(p, d, 'FCC-A')).toMatchObject({ result: 'Definition missing', setup: { screen: 'bus', receiver: 'FCC-A' } });
    const wires = ['ADC-1', 'FCC-A', 'FCC-B'].map((device): StagedEdit => ({ kind: 'wire', device, port: 'CAN2', bus: 'CAN-X' }));
    const staged: StagedEdit[] = [{ kind: 'bus', name: 'CAN-X', protocol: 'CAN', settings: { 'Bit rate': '250 kbit/s' } }, ...wires];
    const c = checkRoutes(p, { ...d, staged });
    expect(c.buses).toEqual(['CAN-X']);
    expect(c.project.buses.find((b) => b.name === 'CAN-X')!.bitRate).toBe(250_000);
    expect(unstage(p, staged, 0)).toEqual([]);
  });
  it('a type others use changes only after its effect was accepted', () => {
    const p = hardware();
    const type = { ...FCC, revision: 'C' };
    expect(withStaged(p, [{ kind: 'type', type }]).problems[0].text).toMatch(/Other LRUs use this type/);
    expect(withStaged(p, [{ kind: 'type', type, accepted: typeEvidence(p, type) }]).problems).toEqual([]);
  });
});

/** Both on CAN-B. */
const onB = (p: Project): Draft => ({ ...logical(p), routes: { 'FCC-A': ['CAN-B'], 'FCC-B': ['CAN-B'] } });

describe('the field', () => {
  const p = hardware();
  const d = complete(p, onB(p));
  it('is proposed with a width and scale that fit, and no frame ID made up', () => {
    const a = withProposals(p, onB(p)).assignments['CAN-B'];
    expect(a).toMatchObject({ newFrame: true, raw: 'u8', width: '8', scale: '0.1', payloadBytes: '1', rateHz: '20', address: '', invalid: '' });
    expect(texts(p, withProposals(p, onB(p)))).toBe('CAN-B-address: No frame ID has been chosen.');
    expect(spareCodes(signalOf(p, d)!, a, 8)).toEqual({ from: 251, to: 255 });
  });
  it('the fixture is accepted and stored so that code can read the codes', () => {
    expect(framesProblems(p, d)).toEqual([]);
    const f = candidateOf(p, d).realizations.find((r) => r.bus === 'CAN-B')!.frames[0];
    expect(f).toMatchObject({ address: '0x190', rateHz: 20, payloadBytes: 1, signalIds: [d.ids.signal] });
    expect(f.layout).toMatchObject({ byteOrder: 'little', bitNumbering: 'lsb0' });
    const code = f.layout!.fields[0].code as CodeField;
    expect(code).toEqual({ name: 'probe_heater_current', unit: 'A', value: 'float', raw: 'u8', scale: 0.1, invalid: [255], reserved: [{ from: 251, to: 254 }] });
    expect(decodeRaw(signalOf(p, d)!, code, 123).text).toBe('12.3 A');
  });
  it.each<[string, Partial<Assignment>, RegExp]>([
    ['too few bits', { width: '7' }, /needs 25 A but the highest it can hold is 12\.7 A/],
    ['a step that is too coarse', { scale: '0.2' }, /needs steps of 0\.1 A but each count is 0\.2 A/],
    ['a field past the payload', { start: '4' }, /ends at bit 11, past the last one, 7/],
    ['a rate that is too slow', { rateHz: '10' }, /10 Hz is slower than \[Probe Heater Current\] needs. Send at 20 Hz or faster/],
    ['an ID above 11 bits', { address: '0x800' }, /above the largest value, 0x7FF/],
    ['nine bytes on Classic CAN', { payloadBytes: '9' }, /9 bytes is more than Classic CAN carries/],
    ['an invalid code that is a value', { invalid: '250' }, /count 250 is set as invalid but also stands for a value/],
    ['a code the field cannot hold', { invalid: '256' }, /Code 256 is outside 0 to 255/],
    ['a code set twice', { reserved: '251-255' }, /Code 255 is set as both/],
    ['codes that cannot be read', { reserved: 'top four' }, /not understood/],
    ['codes on a float', { raw: 'float', width: '32', payloadBytes: '4' }, /not supported/],
    ['a zero scale', { scale: '0' }, /scale of zero/],
  ])('refuses %s and says how to mend it', (_n, change, why) => expect(texts(p, field(d, change))).toMatch(why));
  it('refuses a frame ID in use on the bus, but not one in use on another', () => {
    const first = applyDraft(p, p, d) as { project: Project };
    const again = signal({ ...complete(first.project, { ...onB(first.project) }) }, { name: 'Second' });
    again.message = { ...again.message, name: 'Other' };
    expect(texts(first.project, again)).toMatch(/0x190 is already used by Probe_Health on CAN-B/);
    expect(texts(p, field(d, { address: '0x18F' }))).toBe('');
  });
  it('reads codes in ranges, hexadecimal and negative', () => {
    expect(readCodes('251-254, 0xFF')).toEqual([{ from: 251, to: 254 }, { from: 255, to: 255 }]);
    expect(readCodes('-128 to -120')).toEqual([{ from: -128, to: -120 }]);
    expect(readCodes('9-1')).toBeUndefined();
  });
});

describe('a message with frames already', () => {
  // EICAS leaves, so that CAN-A alone is enough.
  const base = (): Project => { const p = hardware(); return { ...p, roles: { ...p.roles, 'ICD-MSG-0142': { 'ADC-1': 'P', 'FCC-A': 'S', 'FCC-B': 'S' } } }; };
  const p = base();
  const start = (): Draft => { const d = logical(p); return withProposals(p, { ...d, message: { ...d.message, ...existingMessage(p, 'ICD-MSG-0142') } }); };
  const at = (d: Draft, change: Partial<Assignment>): Draft => ({ ...d, assignments: { 'CAN-A': { ...d.assignments['CAN-A'], ...change } } });
  it('its bus is proposed first; the frame has five spare bits in one piece, so a new frame is', () => {
    const d = start();
    expect(checkRoutes(p, d).buses).toEqual(['CAN-A']);
    expect(d.assignments['CAN-A']).toMatchObject({ newFrame: true, realizationId: 'ICD-PHY-0301', frameId: 'ICD-PHY-0301-F2' });
    const next = candidateOf(p, at(d, { address: '0x190' })).realizations.find((r) => r.id === 'ICD-PHY-0301')!;
    expect(next.frames[0].signalIds).toEqual(p.messages[0].signalIds);
    expect(next.frames[1]).toMatchObject({ label: 'Frame 2', signalIds: [d.ids.signal] });
    expect(next.frames[0].layout).toBe(p.realizations[0].frames[0].layout);
  });
  it('an overlap names the field, and the field stays where it is', () => {
    const begun = start();
    const check = checkRoutes(p, begun);
    const own = proposeField(check.project, begun, 'CAN-A', 'ICD-PHY-0301-F1')!;
    const d = { ...begun, assignments: { 'CAN-A': { ...own, start: '55' } } };
    expect(texts(p, d)).toMatch(/It overlaps RollingCounter \(protocol\) at bits 60–63\. RollingCounter \(protocol\) is not moved/);
  });
  it('changing the rate of a shared frame has to be accepted', () => {
    const d = signal(start(), { type: 'bool', falseMeaning: 'Off', trueMeaning: 'On' });
    const check = checkRoutes(p, d);
    const own = proposeField(check.project, d, 'CAN-A')!;
    expect(own).toMatchObject({ newFrame: false, frameId: 'ICD-PHY-0301-F1', start: '55', width: '1' });
    expect(assignmentProblems(check.project, d, own)).toEqual([]);
    expect(assignmentProblems(check.project, d, { ...own, rateHz: '100' }).map((x) => x.field)).toEqual(['CAN-A-accepted']);
    expect(assignmentProblems(check.project, d, { ...own, rateHz: '25' })[0].text).toMatch(/slower than \[Calibrated Airspeed\] needs/);
  });
  it('a value that spans bytes needs an order; one that is missing is asked for, and changing it for others is accepted knowingly', () => {
    const q: Project = { ...p, realizations: p.realizations.map((r) => (r.id !== 'ICD-PHY-0301' ? r : { ...r, frames: r.frames.map((f) => {
      const { byteOrder: _o, bitNumbering: _n, ...layout } = f.layout!;
      return { ...f, layout: { ...layout, fields: layout.fields.slice(0, 2) } };
    }) })) };
    const d = signal(logical(q), { max: '1000' });
    const full = { ...d, message: { ...d.message, ...existingMessage(q, 'ICD-MSG-0142') } };
    const check = checkRoutes(q, full);
    const own = proposeField(check.project, full, 'CAN-A', 'ICD-PHY-0301-F1')!;
    expect(own).toMatchObject({ newFrame: false, width: '14', byteOrder: '' });
    expect(assignmentProblems(check.project, full, own).map((x) => x.field)).toEqual(['CAN-A-byteOrder']);
    const chosen = { ...own, byteOrder: 'little' as const };
    expect(assignmentProblems(check.project, full, chosen).map((x) => x.field)).toEqual(['CAN-A-accepted']);
    expect(buildAssignment(check.project, full, chosen)!.frame.layout).toMatchObject({ byteOrder: 'little', bitNumbering: 'lsb0' });
  });
  it('never gives a new frame the ID of one that was removed', () => {
    const q: Project = { ...p, removedIds: { 'ICD-PHY-0301-F2': 'frame', 'ICD-PHY-100000': 'realization' } };
    expect(nextFrameId(q, 'ICD-PHY-0301')).toBe('ICD-PHY-0301-F3');
    expect(freshId(q, 'realizations')).toBe('ICD-PHY-100001');
    expect(freshId(q, 'realizations', ['ICD-PHY-100001'])).toBe('ICD-PHY-100002');
  });
  it('renews a draft ID that was given out and removed again in the meantime', () => {
    const d = logical(p);
    const { draft, notes } = rebase({ ...p, removedIds: { [d.ids.signal]: 'Other' } }, d);
    expect(draft.ids.signal).not.toBe(d.ids.signal);
    expect(notes).toHaveLength(1);
  });
  it('a frame without a layout cannot take it', () => {
    expect(frameChoices(p, 'ICD-MSG-0143', 'CAN-A')[0].blocked).toMatch(/no bit layout/);
  });
});

describe('where a finding is mended', () => {
  it('offers no step for the route of another message, and one for its own', () => {
    const p = strip(hardware({ ...only(), without: ['FCC-B'] }));
    const d = logical(p);
    const wired: Draft = { ...d, staged: [{ kind: 'wire', device: 'FCC-B', port: 'CAN2', bus: 'CAN-B' }] };
    const routes = reviewOf(p, wired).added.filter((x) => x.finding.rule.startsWith('routing-') && x.finding.item !== 'Probe_Health');
    expect(routes.length).toBeGreaterThan(0);
    expect(routes.every((x) => x.step === undefined && x.target)).toBe(true);
    const own = reviewOf(p, d).added.filter((x) => x.finding.rule.startsWith('routing-') && x.finding.item === 'Probe_Health');
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((x) => x.step)).toBe(true);
  });
});

describe('other protocols', () => {
  it('ARINC 429 gets a label, protocol bits and no CAN settings', () => {
    let p = hardware();
    p = installType(saveType(p, { id: 'ICD-LRU-0003', name: 'Display', ports: [{ id: 'A429 RX1', protocol: 'ARINC 429', direction: 'Receive', rates: [100_000] }] }), 'EICAS', 'ICD-LRU-0003');
    const d0 = logical(p);
    const d = withProposals(p, { ...d0, message: { ...d0.message, receivers: ['EICAS'] } });
    expect(framesProblems(p, d)).toEqual([]);
    const f = candidateOf(p, d).realizations.find((r) => r.messageId === d.ids.message)!.frames[0];
    expect(f).toMatchObject({ label: '300', address: '0300' });
    expect(f).not.toHaveProperty('payloadBytes');
    expect(f.layout!.fields.map((x) => x.tag)).toEqual(['LBL', 'SDI', 'PAD', 'PHC', 'SGN', 'SSM', 'PAR']);
    const a = d.assignments['A429-TX3'];
    const bad = (change: Partial<Assignment>) => texts(p, { ...d, assignments: { 'A429-TX3': { ...a, ...change } } });
    expect(bad({ label: '389' })).toMatch(/389 is not a label. Labels are octal/);
    expect(bad({ label: '206' })).toMatch(/already used by AirData_Status/);
    expect(bad({ width: '8' })).toMatch(/needs 25 A but the highest it can hold is 12\.7 A/);
    expect(bad({ width: '20' })).toMatch(/width is 2 to 19/);
  });
  it.each([['float', '-40', '60', '0.25'], ['float', '0', '25', '0.1'], ['uint', '0', '1000', '1']] as const)('a BNR %s from %s to %s has the bits, scale and sign that auto-assign gives it', (type, min, max, resolution) => {
    let p = hardware();
    p = installType(saveType(p, { id: 'ICD-LRU-0003', name: 'Display', ports: [{ id: 'A429 RX1', protocol: 'ARINC 429', direction: 'Receive', rates: [100_000] }] }), 'EICAS', 'ICD-LRU-0003');
    const d0 = signal(logical(p), { type, min, max, resolution });
    const d = withProposals(p, { ...d0, message: { ...d0.message, receivers: ['EICAS'] } });
    const mine = candidateOf(p, d).realizations.find((r) => r.messageId === d.ids.message)!.frames[0].layout!.fields;
    const auto = proposeAssignment(withLogical(p, d), d.ids.message, { buses: ['A429-TX3'] }).realizations[0].frames[0].layout.fields;
    expect(mine).toEqual(auto);
    expect(mine.some((f) => f.tag === 'SGN')).toBe(true);
    expect(framesProblems(p, d)).toEqual([]);
  });
});

describe('review', () => {
  it('gives the figures of the fixture', () => {
    const p = hardware();
    const r = reviewOf(p, complete(p, onB(p)));
    expect(r.blocking).toEqual([]);
    expect(r.loads).toEqual([{ bus: 'CAN-B', before: 0, after: expect.closeTo(0.26, 9), limit: 50 }]);
    expect(r.delays.map((x) => [x.receiver, x.result!.status])).toEqual([['FCC-A', 'bounded'], ['FCC-B', 'bounded']]);
    for (const { result: x } of r.delays) {
      expect(x!.frameMs).toBeCloseTo(0.13, 9);
      expect(x!.worstMs).toBeCloseTo(80 + 0.13 + 10, 9);
      expect(x!.marginMs).toBeCloseTo(9.87, 9);
    }
    expect(r.affected).toEqual([]);
    expect(r.unmapped).toEqual(['ADC-1', 'FCC-A', 'FCC-B']);
    expect(r.evidence).toBeUndefined();
    expect(r.items.map((i) => [i.collection, i.kind])).toEqual([['signals', 'added'], ['messages', 'added'], ['realizations', 'added'], ['roles', 'added']]);
    expect(r.existing).toBeGreaterThan(0);
  });
  it('a receiver with no rate is incomplete, never a pass', () => {
    const p = setDeviceSampling(hardware(), 'FCC-B', { rateHz: null });
    const x = reviewOf(p, complete(p, onB(p))).delays.find((y) => y.receiver === 'FCC-B')!.result!;
    expect(x.status).toBe('incomplete');
    expect(x.marginMs).toBeUndefined();
    const staged = { ...onB(p), staged: [{ kind: 'sampling', device: 'FCC-B', method: 'zoh', rateHz: 100 }] as StagedEdit[] };
    expect(reviewOf(p, complete(p, staged)).delays[1].result!.marginMs).toBeCloseTo(9.87, 9);
  });
  it('a missed limit and an overloaded bus are errors to accept, with existing signals listed', () => {
    const p = hardware();
    const late = reviewOf(p, complete(p, signal(onB(p), { endToEndMs: '85' })));
    expect(late.delays[0].result!.marginMs).toBeCloseTo(-5.13, 9);
    expect(late.added.find((x) => x.finding.rule === 'latency')).toMatchObject({ step: 4 });
    const d = complete(p, signal(onB(p), { endToEndMs: '85' }));
    expect(applyDraft(p, p, d)).toMatchObject({ ok: false, why: 'unaccepted' });
    expect(applyDraft(p, p, d, late.evidence).ok).toBe(true);

    // On CAN-A, next to the airspeed frame and frames with no ID.
    const slow = setBusSetting(p, 'CAN-A', 'Bit rate', '125 kbit/s');
    const q = { ...slow, deviceTypes: slow.deviceTypes!.map((t) => ({ ...t, ports: t.ports.map((x) => ({ ...x, ...(x.rates ? { rates: [100_000, 125_000, 500_000] } : {}) })) })) };
    const here: Draft = { ...logical(q), routes: { 'FCC-A': ['CAN-A'], 'FCC-B': ['CAN-A'] } };
    const made = withProposals(q, here);
    const full = { ...made, assignments: { 'CAN-A': { ...made.assignments['CAN-A'], address: '0x100', rateHz: '1000' } } };
    const r = reviewOf(q, full);
    expect(r.loads[0].after).toBeGreaterThan(50);
    expect(r.added.some((x) => x.finding.rule === 'bus-load' && x.target?.param === 'CAN-A')).toBe(true);
    expect(r.affected.some((x) => /Calibrated Airspeed/.test(x.label))).toBe(true);
  });
  it('a bus with frames of unknown priority gives an estimate, and says so', () => {
    const p = hardware();
    const made = withProposals(p, { ...logical(p), routes: { 'FCC-A': ['CAN-A'], 'FCC-B': ['CAN-A'] } });
    const r = reviewOf(p, { ...made, assignments: { 'CAN-A': { ...made.assignments['CAN-A'], address: '0x190' } } });
    expect(r.delays[0].result!.status).toBe('estimated');
    expect(r.unassessed.some((u) => /by estimate, not proven/.test(u.text))).toBe(true);
  });
});

describe('new and existing findings', () => {
  describe('what is not judged', () => {
    const unread = (p: Project, ...ids: string[]): Project => ({ ...p, devices: p.devices.map((d) => { const { sampling: _, ...rest } = d; return ids.includes(d.id) ? rest : d; }) });
    /** With an ID on CAN-A, which is the bus that is chosen: without one nobody receives the message (#307). */
    const onA = (d: Draft): Draft => ({ ...d, assignments: { ...d.assignments, 'CAN-A': { ...d.assignments['CAN-A'], address: '0x190' } } });
    const viaA = (p: Project, d = logical(p)) => {
      const made = withProposals(p, { ...d, routes: { 'FCC-A': ['CAN-A'], 'FCC-B': ['CAN-A'] } });
      return { ...made, assignments: { 'CAN-A': { ...made.assignments['CAN-A'], address: '0x190' } } };
    };
    it('is not new when its text only names the new signal too', () => {
      const p = unread(hardware(), 'FCC-A');
      const about = (q: Project) => runChecks(q).unassessed.find((u) => u.where === 'devices' && u.item === 'FCC-A')!.text;
      const r = reviewOf(p, onA(complete(p)));
      expect(about(p)).toMatch(/The delay of .* is incomplete/);
      expect(about(p)).not.toContain('Probe Heater Current');
      expect(about(r.candidate)).toContain('[Probe Heater Current]');
      expect(r.unassessed.filter((u) => u.where === 'devices')).toEqual([]);
    });
    it('is not new when signals sent on change, or the load of a bus with no limit, were not judged before', () => {
      const h = hardware();
      const p = { ...h, buses: h.buses.map(({ loadLimitPct: _, ...b }) => b) };
      const r = reviewOf(p, viaA(p, signal(logical(p), { update: 'change' })));
      const text = (q: Project, item: string) => runChecks(q).unassessed.filter((u) => u.item === item).map((u) => u.text).join(' ');
      for (const item of ['Signals sent on change', 'CAN-A']) {
        expect(text(r.candidate, item), item).not.toBe(text(p, item));
        expect(r.unassessed.filter((u) => u.item === item && /no fixed rate|no load limit/.test(u.text)), item).toEqual([]);
      }
    });
    it('is new when nothing about it was open before', () => {
      const h = unread(hardware(), 'FCC-B');
      // Nothing else is sent to FCC-B, so only the new signal waits for its read rate.
      const p = { ...h, roles: Object.fromEntries(Object.entries(h.roles).map(([m, row]) => [m, { ...row, 'FCC-B': row['FCC-B'] === 'S' ? '' as const : row['FCC-B'] }])) };
      expect(reviewOf(p, onA(complete(p))).unassessed.filter((u) => u.where === 'devices').map((u) => u.item)).toEqual(['FCC-B']);
    });
    it('is new when another signal joins one that was open', () => {
      const open = (...covers: string[]) => [{ item: 'Air on CAN-A', where: 'timing' as const, text: `${covers.length} by estimate`, gap: 'R1 estimate', covers }];
      expect(newlyOpen(open('[A]'), open('[A]', '[New]'), '[New]')).toEqual([]);
      expect(newlyOpen(open('[A]'), open('[A]', '[B]'), '[New]')).toHaveLength(1);
      expect(newlyOpen(open('[A]', '[B]'), open('[A]'), '[New]')).toEqual([]);
      expect(newlyOpen([], open('[New]'), '[New]')).toHaveLength(1);
    });
  });
  it('an undelivered message that is only described differently is not a new error', () => {
    const p = strip(hardware({ ...only(), without: ['FCC-B'] }));
    const r = reviewOf(p, complete(p, { ...onB(p), staged: [{ kind: 'wire', device: 'FCC-B', port: 'CAN2', bus: 'CAN-B' }] }));
    const about = r.added.filter((x) => x.finding.item === 'AirData_Status' && x.finding.level === 'Error');
    expect(about.length).toBeGreaterThan(0);
    expect(about.every((x) => x.was)).toBe(true);
    expect(r.evidence).toBeUndefined();
  });
});

describe('steps', () => {
  it('a change to an earlier step reopens those that rest on it and says what changed', () => {
    const p = hardware();
    const d = complete(p, onB(p));
    let so = {};
    for (const step of [1, 2, 3, 4] as const) so = confirm(p, d, step, so);
    expect(Object.values(stepStates(p, d, so)).map((s) => s.done)).toEqual([true, true, true, true, false]);
    const wider = stepStates(p, signal(d, { max: '24' }), so);
    expect(wider[3].done).toBe(true);
    expect(wider[4]).toEqual({ done: false, open: true, changed: ['the signal’s type, range or resolution'] });
    expect(wider[5].open).toBe(false);
    const fewer = { ...d, message: { ...d.message, receivers: ['FCC-A'] } };
    expect(stepStates(p, fewer, so)[3].changed).toEqual(['the receivers']);
    // A better description matters to nobody later on.
    expect(stepStates(p, signal(d, { description: 'x' }), so)[4].done).toBe(true);
  });
});

describe('apply', () => {
  it('leaves the project it was given alone, and what it returns survives a save', () => {
    const p = strip(hardware({ ...only(), without: ['FCC-B'] }));
    const before = JSON.stringify(p);
    const d = complete(p, { ...onB(p), staged: [{ kind: 'wire', device: 'FCC-B', port: 'CAN2', bus: 'CAN-B' }] });
    const got = applyDraft(p, p, d);
    expect(JSON.stringify(p)).toBe(before);
    if (!got.ok) throw new Error(got.text);
    expect(named(fromFiles(toFiles(got.project)))).toEqual(got.project);
    expect(got.project.devices).toHaveLength(p.devices.length);
    expect(got.project.buses).toBe(p.buses);
    expect(got.project.mappings).toBe(p.mappings);
  });
  it('refuses a project that changed, and carries on after a recheck with new IDs', () => {
    const p = hardware();
    const d = complete(p, onB(p));
    const first = applyDraft(p, p, d) as { project: Project };
    const live = first.project;
    expect(applyDraft(live, p, d)).toMatchObject({ ok: false, why: 'changed' });
    const { draft, notes } = rebase(live, d);
    for (const [now, was] of [[draft.ids.signal, d.ids.signal], [draft.ids.message, d.ids.message], [draft.assignments['CAN-B'].realizationId, d.assignments['CAN-B'].realizationId]]) { expect(now).toMatch(/-\d{6}$/); expect(now).not.toBe(was); }
    expect(notes).toHaveLength(3);
    expect(draft.signal).toEqual(d.signal);
    // Same name, message and frame ID as the one just applied: each is said, none is overwritten.
    const r = reviewOf(live, draft);
    expect(r.blocking.map((x) => x.step)).toEqual([1, 2, 4]);
    expect(applyDraft(live, live, draft)).toMatchObject({ ok: false, why: 'blocked' });
  });
  it('blocks a structurally invalid mapping whatever is accepted', () => {
    const p = hardware();
    expect(applyDraft(p, p, field(complete(p, onB(p)), { width: '7' }), 'anything')).toMatchObject({ ok: false, why: 'blocked' });
  });
  it('shows load to two decimals', () => expect(loadText(0.26)).toBe('0.26%'));
});
