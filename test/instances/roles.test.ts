import { describe, expect, it } from 'vitest';
import { giveAddresses, sharedAddresses } from '../../src/webview/lib/instances/addresses';
import { membersOf } from '../../src/webview/lib/instances/families';
import { toInstances } from '../../src/webview/lib/instances/form';
import { inputsFor, publishOwn, roleProblems, setRolesAt, stepFor } from '../../src/webview/lib/instances/roles';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { effective, messageLabel } from '../../src/webview/lib/instances/values';
import { requiredDeliveries } from '../../src/webview/lib/deliveries';
import { runChecks } from '../../src/webview/lib/checks';
import { done, sampleDesign, threeAdcs, view, withConfiguration } from './fixtures';
import { withInputs } from './withInputs';

const inputOf = (d: InstanceDesign, messageId: string, device: string) => d.subscriptions.find((s) => s.messageId === messageId && s.device === device)?.input;

describe('the messages of one definition', () => {
  it('are found by definition, and one that stands alone is in none', () => {
    const s = threeAdcs();
    const members = membersOf(s.d);
    expect(s.messages.map((id) => members.get(id)?.label)).toEqual(['ADC-L.AirData_Status', 'ADC-C.AirData_Status', 'ADC-R.AirData_Status']);
    expect(members.get(s.messages[0])!.family).toMatchObject({ name: 'AirData_Status', revisions: '1.2', messages: s.messages });
    expect(membersOf(toInstances(sampleDesign())).size).toBe(0);
    expect(membersOf(undefined).size).toBe(0);
  });
});

describe('a subscription of an LRU with an interface', () => {
  it('goes to the one input that is free', () => {
    const s = withInputs();
    const at = { messageId: s.messages[2], device: s.fccs[0] };
    expect(stepFor(s.d, at, 'S')).toEqual({ kind: 'set' });
    expect(inputOf(done(setRolesAt(s.d, [at], 'S')), at.messageId, at.device)).toBe('ICD-IFC-0600-I2');
  });
  it('asks when several are free, and takes the one that is chosen', () => {
    const s = withInputs(3);
    const at = { messageId: s.messages[2], device: s.fccs[0] };
    expect(stepFor(s.d, at, 'S')).toMatchObject({ kind: 'choose', inputs: [{ name: 'Air data 2' }, { name: 'Air data 3' }] });
    expect(setRolesAt(s.d, [at], 'S').problems).toEqual(['FCC-1 has several needs for it. Set this one by itself and choose.']);
    expect(inputOf(done(setRolesAt(s.d, [at], 'S', 'ICD-IFC-0600-I3')), at.messageId, at.device)).toBe('ICD-IFC-0600-I3');
  });
  it('says why when no input is free, and when none accepts the message', () => {
    const s = withInputs();
    const full = { messageId: s.messages[2], device: s.fccs[1] };
    expect(inputsFor(s.d, full).why).toBe('Every need of FCC-2 for it has a source: Air data 1 reads ADC-L.AirData_Status; Air data 2 reads ADC-C.AirData_Status. A need takes one source, so end that subscription first.');
    const c = withConfiguration();
    expect(stepFor(c.d, { messageId: c.messages[0], device: c.adcs[1] }, 'S')).toEqual({ kind: 'refused', why: 'ADC-C has no need for AirData_Status 1.2. Its description is ADC-500 air data 1.2.' });
  });
  it('does not give one input to two messages of the same change', () => {
    const s = withInputs();
    const cells = [1, 2].map((i) => ({ messageId: s.messages[i], device: s.fccs[0] }));
    const problems = roleProblems(s.d, cells, 'S');
    expect(problems[0]).toBeUndefined();
    expect(problems[1]).toContain('Air data 2 reads ADC-C.AirData_Status');
    expect(setRolesAt(s.d, cells, 'S').design).toBe(s.d);
  });
  it('ends without touching another source', () => {
    const s = withInputs();
    const d = done(setRolesAt(s.d, [{ messageId: s.messages[0], device: s.fccs[1] }], ''));
    expect(d.subscriptions).toEqual(s.d.subscriptions.filter((x) => x.id !== s.d.subscriptions[1].id));
  });
});

describe('a second publisher', () => {
  it('is refused, and can publish a message of its own', () => {
    const s = threeAdcs();
    const at = { messageId: s.messages[0], device: s.fccs[2] };
    expect(stepFor(s.d, at, 'P')).toEqual({ kind: 'own', publisher: 'ADC-L' });
    expect(setRolesAt(s.d, [at], 'P').problems).toEqual(['ADC-L.AirData_Status has a publisher already, and takes one.']);
    const d = done(publishOwn(s.d, at, s.newId));
    expect(messageLabel(d, d.messages.at(-1)!)).toBe('FCC-3.AirData_Status');
    expect(d.messages.slice(0, 3)).toEqual(s.d.messages);
    expect(stepFor(d, at, 'P')).toMatchObject({ kind: 'refused', why: expect.stringContaining('FCC-3 publishes its own already') });
  });
  it('gets none when its interface has no such output', () => {
    const s = withInputs();
    expect(stepFor(s.d, { messageId: s.messages[0], device: s.fccs[2] }, 'P')).toMatchObject({ kind: 'refused', why: expect.stringContaining('FCC-700 inputs 2.0 has no output AirData_Status 1.2') });
  });
  it('is not needed where nobody publishes, and a required output stays', () => {
    const s = threeAdcs();
    expect(stepFor(s.d, { messageId: s.messages[0], device: s.adcs[0] }, '')).toEqual({ kind: 'refused', why: 'The description of ADC-L requires that it publishes this.' });
    const old = toInstances(sampleDesign());
    const [m] = old.messages;
    const none = done(setRolesAt(old, [{ messageId: m.id, device: m.publisher! }], ''));
    expect(none.messages[0].publisher).toBeUndefined();
    expect(done(setRolesAt(none, [{ messageId: m.id, device: m.publisher! }], 'P'))).toEqual(old);
  });
});

describe('one address for several LRUs on one bus', () => {
  it('is replaced for all but the first, where the interface permits it', () => {
    const s = threeAdcs({ shared: true });
    const [x] = sharedAddresses(s.d, s.buses[0]);
    expect(x).toMatchObject({ address: '0x18F', keeps: 'ADC-L.AirData_Status', changes: [{ label: 'ADC-C.AirData_Status', to: '0x190' }, { label: 'ADC-R.AirData_Status', to: '0x191' }] });
    const d = done(giveAddresses(s.d, x.changes));
    expect(d.realizations.map((r) => effective(d, r, r.frames[0], 'address').value)).toEqual(['0x18F', '0x190', '0x191']);
    expect(d.definitions).toEqual(s.d.definitions);
    expect(sharedAddresses(d, s.buses[0])).toEqual([]);
    const p = view(d);
    expect(runChecks(p, requiredDeliveries(p)).findings.filter((f) => /already used by/.test(f.text))).toEqual([]);
  });
  it('is explained where it does not, and is no matter on three buses', () => {
    const s = threeAdcs({ shared: true, configurable: [] });
    const [x] = sharedAddresses(s.d, s.buses[0]);
    expect(x.changes.map((c) => c.to)).toEqual([undefined, undefined]);
    expect(x.changes[0].why).toContain('The description of ADC-C does not let an LRU set its own');
    const three = threeAdcs();
    expect(three.buses.flatMap((b) => sharedAddresses(three.d, b))).toEqual([]);
  });
});
