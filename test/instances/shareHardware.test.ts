import { describe, expect, it } from 'vitest';
import { hardwareFindings } from '../../src/core/instances/hardwareChecks';
import { hardwareUsers, placesOf, wholeDiffers, wholeHardware } from '../../src/core/instances/hardwareUse';
import { lrusToShare, sharePlan, shareHardware, unchosen, type PartSaid, type Sharing, type ValueSaid } from '../../src/core/instances/shareHardware';
import { trialIds } from '../../src/core/instances/sharedEdit';
import type { InstanceDesign, StoredChannel } from '../../src/core/instances/types';
import type { AnalogChannel, Connector } from '../../src/core/model/types';
import { instanceShapeProblems } from '../../src/core/stored/validate';
import { copy, dice, type Dice } from './fixtures';
import { ALTITUDE, CONNECTOR, ENABLE, ownHardware, VALID, type Own } from './ownHardware';

/* Issue 408: LRUs with values of their own get those that are the same from their description. Nothing is chosen for the person, and no other value changes. */

const SPARE: Record<string, PartSaid> = { [CONNECTOR]: { values: { 'pins.9': { each: {} } } } };
const share = (s: Own, parts: Record<string, PartSaid> = {}, more: Partial<Sharing> = {}): Sharing => ({ revision: s.revision, devices: s.adcs, ...more, parts: { ...SPARE, ...parts } });
const enable = (values: Record<string, ValueSaid>, more: PartSaid = {}): Record<string, PartSaid> => ({ [ENABLE]: { ...more, values } });
const row = (s: Own, x: Sharing, group: string, key: string) => sharePlan(s.d, x).groups.find((g) => g.key === group)!.rows.find((r) => r.key === key)!;
/** Sets a level of the enable input of one LRU. */
const level = (d: InstanceDesign, i: number, label: string, value: string | undefined) => {
  const l = d.discreteLinks.find((x) => x.bus === `ICD-BUS-022${i}`)!;
  l.receiver = value === undefined ? l.receiver.filter(([k]) => k !== label) : l.receiver.map((r) => (r[0] === label ? [label, value] : r));
};
const channel = (d: InstanceDesign, i: number) => d.realizations.find((r) => r.id === `ICD-PHY-071${i}`)!.channels![0] as unknown as AnalogChannel;
const BELOW = '0/Reads ground below';

describe('what is proposed', () => {
  it('is all that is the same, and nothing is chosen where it differs', () => {
    const s = ownHardware({ edit: (d) => { level(d, 3, 'Reads ground below', '1.2 V'); } });
    const plan = sharePlan(s.d, { revision: s.revision, devices: s.adcs });
    expect(plan.groups.map((g) => [g.key, g.members.length])).toEqual([[CONNECTOR, 6], [ALTITUDE, 6], [VALID, 6], [ENABLE, 6]]);
    expect(plan.ask).toEqual([]);
    expect(plan.open).toEqual([
      '"Pin 9" of J1 differs. Choose the value that is shared, or leave it with each LRU.',
      '"Reads ground below" of D2 differs. Choose the value that is shared, or leave it with each LRU.',
    ]);
    const below = plan.groups[3].rows.find((r) => r.key === BELOW)!;
    expect(below).toMatchObject({ equal: false, canStay: true });
    expect(below.shared).toBeUndefined();
    expect(below.cells.map((c) => c.text)).toEqual(['1.5 V', '1.5 V', '1.5 V', '1.2 V', '1.5 V', '1.5 V']);
    expect(plan.groups[1].rows.find((r) => r.field === 'range')).toMatchObject({ equal: true, shared: { value: { low: 0.5, high: 4.5 }, text: '0.5 to 4.5' } });
    const done = shareHardware(s.d, { revision: s.revision, devices: s.adcs }, s.newId);
    expect(done.problems).toEqual(plan.open);
    expect(done.design).toBe(s.d);
  });

  it('counts "not stated" as another value, and marks the same amount and what was measured', () => {
    const s = ownHardware({ count: 3, edit: (d) => {
      level(d, 0, 'Reads ground below', '1500 mV');
      level(d, 1, 'Debounce', undefined);
      channel(d, 2).source.errors!.offset = { value: 0.02, unit: 'abs', basis: 'measured' };
    } });
    expect(row(s, share(s), ENABLE, BELOW)).toMatchObject({ equal: false, sameAmount: true });
    const debounce = row(s, share(s), ENABLE, '0/Debounce');
    expect(debounce).toMatchObject({ equal: false, cells: [{}, { text: 'not stated' }, {}] });
    expect(debounce).not.toHaveProperty('sameAmount');
    expect(row(s, share(s), ALTITUDE, '0/errors.offset').cells.map((c) => c.measured)).toEqual([undefined, undefined, true]);
  });

  it('asks which belongs to which where an LRU has several or none, and a name never decides', () => {
    const s = ownHardware({ count: 3, edit: (d) => { d.connectors.push({ ...copy(d.connectors[0]), ref: 'J2', pins: {} } as never); d.discreteLinks[1].discretes.push({ ...d.discreteLinks[1].discretes[0], id: 'ICD-DSC-0799', name: '[SECOND]' }); } });
    const plan = sharePlan(s.d, share(s));
    expect(plan.ask.map((a) => [a.key, a.items.map((i) => `${i.name} ${i.title}`)])).toEqual([
      [CONNECTOR, ['ADC-L J1', 'ADC-C J1', 'ADC-R J1', 'ADC-L J2']],
      [`${ENABLE}/wires`, ['ADC-L [ADC 0 ENABLE]', 'ADC-L [SECOND]', 'ADC-C [ADC 1 ENABLE]', 'ADC-R [ADC 2 ENABLE]']],
    ]);
    expect(plan.groups.map((g) => g.key)).toEqual([ALTITUDE, VALID, ENABLE]);
    // The analog ends are on a connector that is not shared yet.
    expect(plan.open.join()).toContain('Share that connector as well.');
    const together = Object.fromEntries([0, 1, 2].map((i) => [s.at.connector(i), 'Main']));
    const x = share(s, { [`${CONNECTOR}/Main`]: SPARE[CONNECTOR] }, { together: { ...together, [`${s.at.enable(0)}/${s.discretes.enable[0]}`]: 'A', [`${s.at.enable(1)}/${s.discretes.enable[1]}`]: 'A' } });
    const done = shareHardware(s.d, x, s.newId);
    expect(done.problems).toEqual([]);
    expect(done.design.discreteLinks[1].discretes.map((y) => y.toWire !== undefined)).toEqual([true, false]);
    expect(done.design.connectors.map((c) => !!c.use)).toEqual([true, true, true, false]);
    expect(wholeHardware(done.design)).toEqual(wholeHardware(s.d));
    expect(sharePlan(s.d, { ...x, together: { ...x.together, 'connectors/x|J2': 'Main', [`connectors/${s.adcs[0]}|J2`]: 'Main' } }).problems.join()).toContain('ADC-L has two records for one connector: J1 and J2');
  });

  it('is nothing for LRUs that are on another revision, or for several types', () => {
    const s = ownHardware({ count: 3 });
    const other = copy(s.d);
    delete other.devices.find((x) => x.id === s.adcs[1])!.interfaceRevision;
    expect(sharePlan(other, share(s)).problems).toEqual(['ADC-C is not on ADC-500 air data 1.2. All LRUs that share have to be on one revision.']);
    const two = copy(s.d);
    two.interfaces[0].revisions[0].typeIds.push('ICD-LRU-0900');
    expect(sharePlan(two, share(s)).problems[0]).toContain('Only a description for exactly one');
    expect(lrusToShare(s.d, s.revision)).toEqual({ lrus: s.adcs.map((id, i) => ({ id, name: `ADC-${'LCR'[i]}`, own: 4, shared: 0 })), elsewhere: [], problems: [] });
    expect(sharePlan(s.d, share(s, {}, { devices: [] })).open).toEqual(['Choose the LRUs.']);
  });

  it('leaves what is at no port of the type, and says so', () => {
    const s = ownHardware({ count: 3, edit: (d) => { delete channel(d, 1).source.port; } });
    const plan = sharePlan(s.d, share(s));
    expect(plan.left.map((x) => x.text)).toEqual([expect.stringContaining('at ADC-C names no port of its LRU type.')]);
    expect(plan.groups.some((g) => g.key === ALTITUDE)).toBe(false);
    expect(plan.ask[0].key).toBe(ALTITUDE);
  });
});

describe('sharing', () => {
  it('puts what is the same into the description, and each LRU keeps its wiring and reads as before', () => {
    const s = ownHardware();
    const done = shareHardware(s.d, share(s, { [ENABLE]: { name: 'Enable input' } }), s.newId);
    expect(done.problems).toEqual([]);
    const { hardware } = done.design.interfaces[0].revisions[0];
    expect(hardware!.connectors![0]).toMatchObject({ ref: 'J1', type: 'DE-9', gender: 'pin', configurable: [], pins: { 1: { name: 'CAN_H', port: 'CAN1', direction: 'Both' }, 5: { name: '28V', use: 'Power', direction: 'In' } } });
    expect(hardware!.connectors![0].pins).not.toHaveProperty('9');
    expect(hardware!.discretes!.map((x) => [x.name, x.port, x.side, x.modes.map((m) => m.name)])).toEqual([['D1', 'D1', 'source', ['Usual']], ['Enable input', 'D2', 'receiver', ['Usual']]]);
    expect(hardware!.analog![0].modes[0]).toMatchObject({ scaling: { signalId: s.signal }, end: { pins: { connector: hardware!.connectors![0].id, high: '3' } } });
    const c = done.design.connectors[1];
    expect(c).toEqual({ dev: s.adcs[1], ref: 'J1', use: { of: hardware!.connectors![0].id }, pins: { 1: ['', '', '', 'W11', 'To the bus'], 3: ['', '', '', 'W13', 'FCC-1'], 5: ['', '', '', 'W15', 'CB-1'], 9: ['SPARE', '', '', 'W19', 'Capped'] } });
    expect(done.design.discreteLinks[0].source).toEqual([]);
    expect(done.design.discreteLinks[0].discretes[0]).not.toHaveProperty('activeState');
    expect(channel(done.design, 0).source).toEqual({ device: s.adcs[0], description: 'Altitude of 0', use: expect.any(Object) });
    expect(channel(done.design, 0)).not.toHaveProperty('scaling');
    expect(wholeHardware(done.design)).toEqual(wholeHardware(s.d));
    expect(hardwareFindings(done.design)).toEqual([]);
    expect(done.review).toMatchObject({ revision: { made: false, label: '1.2' }, others: [], each: ['J1, Pin 9.'], lrus: s.adcs.map(() => ({ changes: [], keeps: [] })) });
    expect(done.review!.says).toContain('Approvals end, because the design has changed.');
    for (const k of ['interfaces', 'realizations', 'discreteLinks', 'connectors'] as const) expect(instanceShapeProblems(k, done.design[k])).toEqual([]);
  });

  it('makes a new revision of one that is released, and moves only the LRUs that are chosen', () => {
    const s = ownHardware({ released: true });
    const devices = s.adcs.slice(0, 4);
    const done = shareHardware(s.d, share(s, {}, { devices }), s.newId);
    expect(done.problems).toEqual([]);
    expect(done.design.interfaces[0].revisions[0]).toEqual(s.d.interfaces[0].revisions[0]);
    expect(done.design.interfaces[0].revisions[1]).toMatchObject({ label: '1.3', state: 'working', basedOn: s.revision });
    expect(done.design.devices.filter((x) => s.adcs.includes(x.id)).map((x) => x.interfaceRevision === done.review!.revision.id)).toEqual([true, true, true, true, false, false]);
    expect(done.review).toMatchObject({ others: ['ADC-5', 'ADC-6'], revision: { made: true } });
    expect(done.review!.says.join(' ')).toContain('ADC-5 and ADC-6 keep their data. That is no error.');
    for (const k of ['connectors', 'discreteLinks', 'realizations'] as const) expect(JSON.stringify(done.design[k].slice(k === 'discreteLinks' ? 8 : -2))).toBe(JSON.stringify(s.d[k].slice(k === 'discreteLinks' ? 8 : -2)));
  });

  it('lets an LRU take the shared value or keep its own with a reason, and asks for each', () => {
    const s = ownHardware({ count: 4, edit: (d) => { level(d, 1, 'Reads ground below', '1.2 V'); level(d, 2, 'Reads ground below', '1.3 V'); channel(d, 3).source.errors!.offset = { value: 0.05, unit: 'abs', basis: 'measured' }; } });
    const said = (values: Record<string, ValueSaid>) => share(s, { ...enable(values), [ALTITUDE]: { values: { '0/errors.offset': { value: channel(s.d, 0).source.errors!.offset, keep: { [s.adcs[3]]: 'Measured on this unit' } } } } });
    expect(sharePlan(s.d, said({ [BELOW]: { value: '1.5 V' } })).open).toEqual(['ADC-C and ADC-R have another value for "Reads ground below" of D2. Say for each whether it takes the shared one or keeps its own.']);
    expect(sharePlan(s.d, said({ [BELOW]: { value: '1.5 V', take: [s.adcs[1]], keep: { [s.adcs[2]]: ' ' } } })).open).toEqual(['Say why ADC-R keeps its own "Reads ground below" of D2.']);
    const done = shareHardware(s.d, said({ [BELOW]: { value: '1.5 V', take: [s.adcs[1]], keep: { [s.adcs[2]]: 'Older part' } } }), s.newId);
    expect(done.problems).toEqual([]);
    const whole = wholeHardware(done.design);
    expect(whole.discreteLinks.filter((_, i) => i % 2).map((l) => l.receiver.find(([k]) => k === 'Reads ground below')![1])).toEqual(['1.5 V', '1.5 V', '1.3 V', '1.5 V']);
    expect(wholeDiffers(whole, wholeHardware(s.d))).toEqual(['ICD-BUS-0221']);
    const part = done.design.interfaces[0].revisions[0].hardware!;
    expect(part.discretes![1].configurable).toEqual(['Reads ground below']);
    expect(part.analog![0].configurable).toEqual(['errors.offset']);
    expect(done.design.discreteLinks[5].receiverUse!.own).toEqual([{ field: 'Reads ground below', value: '1.3 V', reason: 'Older part' }]);
    expect(done.review!.lrus.map((x) => [x.name, x.changes, x.keeps])).toEqual([
      ['ADC-L', [], []], ['ADC-C', ['D2, Reads ground below: 1.2 V becomes 1.5 V.'], []], ['ADC-R', [], ['D2, Reads ground below: 1.3 V stays, and the description says 1.5 V. Older part']],
      ['ADC-4', [], ['AN1, Errors › Offset: 0.05 V or mA (measured) stays, and the description says 0.01 V or mA (datasheet). Measured on this unit']],
    ]);
    expect(hardwareFindings(done.design)).toEqual([]);
  });

  it('takes a value that nobody has, and leaves a field with each LRU', () => {
    const s = ownHardware({ count: 3, edit: (d) => { level(d, 1, 'Reads ground below', '1.2 V'); level(d, 2, 'Debounce', undefined); } });
    const done = shareHardware(s.d, share(s, enable({ [BELOW]: { value: '1.4 V', take: s.adcs }, '0/Debounce': { each: { reason: 'Set by a strap' } } })), s.newId);
    expect(done.problems).toEqual([]);
    const receivers = wholeHardware(done.design).discreteLinks.filter((_, i) => i % 2).map((l) => Object.fromEntries(l.receiver));
    expect(receivers.map((r) => [r['Reads ground below'], r.Debounce])).toEqual([['1.4 V', '10 ms'], ['1.4 V', '10 ms'], ['1.4 V', undefined]]);
    const [, input] = done.design.interfaces[0].revisions[0].hardware!.discretes!;
    expect(input.configurable).toEqual(['Debounce']);
    expect(input.modes[0].rows.map(([k]) => k)).not.toContain('Debounce');
    expect(sharePlan(s.d, share(s, enable({ [BELOW]: { value: '1.4 V', take: s.adcs }, '0/Debounce': { each: {} } }))).open).toEqual(['Say why each LRU has its own "Debounce" of D2.']);
  });

  it('makes two modes only where the person says so, and asks for their names', () => {
    const s = ownHardware({ count: 4, edit: (d) => { for (const i of [2, 3]) channel(d, i).source.range = { low: 0, high: 5 }; } });
    const [a, b] = [s.adcs.slice(0, 2), s.adcs.slice(2)];
    expect(sharePlan(s.d, share(s)).open).toHaveLength(1);
    expect(sharePlan(s.d, share(s, { [ALTITUDE]: { modes: [{ name: 'Low', devices: a }, { name: '', devices: b }] } })).open).toEqual(['Give each mode of AN1 a name.']);
    expect(sharePlan(s.d, share(s, { [ALTITUDE]: { modes: [{ name: 'Low', devices: a }] } })).open).toEqual(['Choose the mode of AN1 for ADC-R and ADC-4.']);
    const done = shareHardware(s.d, share(s, { [ALTITUDE]: { modes: [{ name: 'Low', devices: a }, { name: 'Wide', devices: b }] } }), s.newId);
    expect(done.problems).toEqual([]);
    expect(done.design.interfaces[0].revisions[0].hardware!.analog![0].modes.map((m) => [m.name, m.end.range!.high])).toEqual([['Low', 4.5], ['Wide', 5]]);
    expect(wholeHardware(done.design)).toEqual(wholeHardware(s.d));
  });

  it('shares a scaling only for one signal', () => {
    const other = (d: InstanceDesign) => { channel(d, 1).signalId = d.signals[1].id; };
    const s = ownHardware({ count: 3, edit: other });
    expect(row(s, share(s), ALTITUDE, '0/scaling').each).toEqual({ why: 'A scaling can be shared only for one signal, and these carry different ones.' });
    const done = shareHardware(s.d, share(s), s.newId);
    expect(done.problems).toEqual([]);
    expect(done.design.interfaces[0].revisions[0].hardware!.analog![0].modes[0]).not.toHaveProperty('scaling');
    expect((done.design.realizations.at(-1)!.channels![0] as StoredChannel).scaling).toBeDefined();
    expect(wholeHardware(done.design)).toEqual(wholeHardware(s.d));
    // The same signal with another scaling: one keeps its own, or it stays with each without a reason.
    const t = ownHardware({ count: 3, edit: (d) => { channel(d, 1).scaling = { engLow: 0, engHigh: 1, elecLow: 0, elecHigh: 2 }; } });
    const { scaling } = channel(t.d, 0);
    const kept = shareHardware(t.d, share(t, { [ALTITUDE]: { values: { '0/scaling': { value: scaling, keep: { [t.adcs[1]]: 'Another card' } } } } }), t.newId);
    expect([kept.problems, wholeDiffers(wholeHardware(kept.design), wholeHardware(t.d))]).toEqual([[], []]);
    expect(kept.design.interfaces[0].revisions[0].hardware!.analog![0].configurable).toEqual(['scaling']);
    const each = shareHardware(t.d, share(t, { [ALTITUDE]: { values: { '0/scaling': { each: {} } } } }), t.newId);
    expect([each.problems, wholeDiffers(wholeHardware(each.design), wholeHardware(t.d))]).toEqual([[], []]);
  });

  it('takes, keeps or leaves a contact as a whole', () => {
    const s = ownHardware({ count: 3, edit: (d) => { const { pins } = d.connectors[2] as Connector; pins[5] = ['28V_B', 'Battery', 'In', 'W25', 'CB-2']; delete (pins as Record<string, unknown>)[7]; } });
    const pins = (five: ValueSaid, seven: ValueSaid) => share(s, { [CONNECTOR]: { values: { 'pins.9': { each: {} }, 'pins.5': five, 'pins.7': seven } } });
    const [five, seven] = [{ name: '28V', use: 'Power', direction: 'In' }, { name: 'ENABLE', port: 'D2', direction: 'In' }];
    expect(sharePlan(s.d, pins({ value: five, keep: { [s.adcs[2]]: 'Second supply' } }, { value: seven, keep: { [s.adcs[2]]: 'Not fitted' } })).open).toEqual(['ADC-R does not have Pin 7 at all, so it cannot keep that. Take the shared value, or leave the contact with each LRU.']);
    const done = shareHardware(s.d, pins({ value: five, keep: { [s.adcs[2]]: 'Second supply' } }, { value: seven, take: [s.adcs[2]] }), s.newId);
    expect(done.problems).toEqual([]);
    const c = wholeHardware(done.design).connectors[2];
    expect([c.pins[5], c.pins[7]]).toEqual([['28V_B', 'Battery', 'In', 'W25', 'CB-2'], ['ENABLE', 'ICD-BUS-0222', 'In', '', '']]);
    expect(done.design.connectors[2].use!.own).toEqual([{ field: 'pins.5.name', value: '28V_B', reason: 'Second supply' }, { field: 'pins.5.use', value: 'Battery', reason: 'Second supply' }]);
  });

  it('asks which port a contact is for where two are on its bus', () => {
    const s = ownHardware({ count: 3, edit: (d) => { d.deviceTypes![0].ports.push({ id: 'CAN2', protocol: 'CAN', direction: 'Bidirectional' }); const x = d.devices.find((y) => y.name === 'ADC-C')!; x.ports.push({ id: 'P9', name: 'CAN2', bus: x.ports[0].bus, portId: 'CAN2' }); } });
    const r = row(s, share(s), CONNECTOR, 'pins.1');
    expect(r.equal && r.shared).toMatchObject({ value: { port: 'CAN1' } });
    const t = ownHardware({ count: 1, edit: (d) => { d.deviceTypes![0].ports.push({ id: 'CAN2', protocol: 'CAN', direction: 'Bidirectional' }); const x = d.devices.find((y) => y.name === 'ADC-L')!; x.ports.push({ id: 'P9', name: 'CAN2', bus: x.ports[0].bus, portId: 'CAN2' }); } });
    expect(row(t, share(t), CONNECTOR, 'pins.1').open).toContain('Say which port it is.');
    const value = (n: string) => ({ value: { name: n, port: 'CAN2', direction: 'Both' } });
    const done = shareHardware(t.d, share(t, { [CONNECTOR]: { values: { 'pins.1': value('CAN_H'), 'pins.2': value('CAN_L') } } }), t.newId);
    expect(done.problems).toEqual([]);
    expect(wholeHardware(done.design)).toEqual(wholeHardware(t.d));
  });

  it('lets another LRU join a part that is there, also of a released description, by its rules', () => {
    const s = ownHardware({ count: 4, edit: (d) => { level(d, 3, 'Reads ground below', '1.2 V'); } });
    const first = shareHardware(s.d, share(s, enable({}, { name: 'Enable input' }), { devices: s.adcs.slice(0, 3) }), s.newId);
    expect(first.problems).toEqual([]);
    const d = first.design;
    Object.assign(d.interfaces[0].revisions[0], { state: 'released' });
    const users = hardwareUsers(d, s.revision);
    expect(users.ownData.map((x) => [x.name, x.places.length])).toEqual([['ADC-4', 4]]);
    const ids = Object.fromEntries(users.parts.map(({ part }) => [part.kind === 'connector' ? CONNECTOR : `${part.kind}/${part.side}/${part.port}`, part.id]));
    const alone: Sharing = { revision: s.revision, devices: [s.adcs[3]] };
    expect(sharePlan(d, alone).open[0]).toBe('The description has J1 for this connector already. Say whether ADC-4 uses that, or whether this is another one.');
    const into = (values: Record<string, ValueSaid>): Sharing => ({ ...alone, parts: Object.fromEntries(Object.entries(ids).map(([k, part]) => [k, { into: { part }, ...(k === ENABLE ? { values } : {}) }])) });
    expect(sharePlan(d, into({ [BELOW]: { keep: { [s.adcs[3]]: 'Older part' } } })).open).toEqual(['The description does not allow an LRU to have its own value of "Reads ground below" of Enable input.']);
    const done = shareHardware(d, into({ [BELOW]: { take: [s.adcs[3]] } }), s.newId);
    expect(done.problems).toEqual([]);
    expect(done.design.interfaces).toEqual(d.interfaces);
    expect(wholeDiffers(wholeHardware(done.design), wholeHardware(s.d))).toEqual(['ICD-BUS-0223']);
    expect(hardwareUsers(done.design, s.revision).parts.map((p) => p.users.length)).toEqual([4, 4, 4, 4]);
  });
});

describe('the proof', () => {
  it('refuses a design in which anything else has changed', () => {
    const s = ownHardware({ count: 3 });
    const devices = s.adcs.slice(0, 2);
    const done = shareHardware(s.d, share(s, {}, { devices }), s.newId);
    const moves = { from: s.revision, to: s.revision, devices };
    const wanted = wholeHardware(s.d);
    const after = (change: (d: InstanceDesign) => void) => { const d = copy(done.design); change(d); return unchosen(s.d, d, wanted, moves).join(); };
    expect(after(() => {})).toBe('');
    expect(after((d) => { d.interfaces[0].revisions[0].hardware!.discretes![1].modes[0].rows[1][1] = '1.6 V'; })).toContain('ICD-BUS-0220');
    expect(after((d) => { d.interfaces[0].revisions[0].hardware!.analog![0].modes[0].end.range!.high = 5; })).toContain(s.channels[0]);
    expect(after((d) => { d.connectors[2].pins[1][3] = 'W9'; })).toContain('J1');
    expect(after((d) => { d.connectors[0].pins[1][3] = 'W9'; })).toContain('J1');
    expect(after((d) => { d.signals[0].unit = 'x'; })).toContain('signals');
    expect(after((d) => { d.devices.find((x) => x.id === s.adcs[2])!.title = 'x'; })).toContain('devices');
    expect(after((d) => { d.interfaces[0].revisions[0].name = 'x'; })).toContain('nobody chose that. Nothing was done.');
  });

  it('holds on random projects, whatever is said', () => {
    let [applied, refused, joined] = [0, 0, 0];
    for (let seed = 1; seed <= 250; seed++) {
      const r = dice(seed);
      const s = ownHardware({ count: 1 + r.below(6), released: r.chance(0.4), edit: (d) => scatter(r, d) });
      const devices = s.adcs.filter(() => r.chance(0.8));
      if (!devices.length) continue;
      const before = JSON.stringify(s.d);
      const { x, chosen } = answered(r, s, devices);
      const done = shareHardware(s.d, x, s.newId);
      expect(JSON.stringify(s.d), `seed ${seed}`).toBe(before);
      if (done.problems.length) { refused++; expect(done.design).toBe(s.d); expect(done.problems.join(), `seed ${seed}`).not.toMatch(/nobody chose|not be whole/); continue; }
      applied++;
      // Worked out here once more, from the answers alone.
      const differs = wholeDiffers(wholeHardware(done.design), wholeHardware(s.d));
      expect(differs.filter((id) => !chosen.has(id)), `seed ${seed}`).toEqual([]);
      const mine = (d: InstanceDesign) => JSON.stringify(placesOf(d).filter((p) => !devices.includes(p.device) && p.kind === 'connector'));
      expect(mine(done.design)).toBe(mine(s.d));
      expect(hardwareFindings(done.design).filter((f) => f.level === 'Error'), `seed ${seed}`).toEqual([]);
      for (const k of ['interfaces', 'realizations', 'discreteLinks', 'connectors'] as const) expect(instanceShapeProblems(k, done.design[k]), `seed ${seed}`).toEqual([]);
      // The same words give the same result when they are tried.
      expect(shareHardware(s.d, x, trialIds()).problems).toEqual([]);

      // Those that were left out join what is there now, and take all that it says.
      const rest = s.adcs.filter((id) => !devices.includes(id));
      const now = done.design.devices.find((y) => y.id === devices[0])!.interfaceRevision!;
      if (!rest.length) continue;
      const later: Sharing = { revision: now, devices: rest, together: x.together, parts: {} };
      const d = copy(done.design);
      for (const y of d.devices) if (rest.includes(y.id)) y.interfaceRevision = now;
      for (const g of sharePlan(d, later).groups) later.parts![g.key] = g.there.length ? { into: { part: g.there[0].id, modes: Object.fromEntries(rest.map((id) => [id, g.there[0].modes[0]?.id])) } } : { out: true };
      for (const g of sharePlan(d, later).groups) if (!g.out) later.parts![g.key].values = Object.fromEntries(g.rows.map((w) => [w.key, { take: rest }]));
      const wired = wholeHardware(d);
      const second = shareHardware(d, later, s.newId);
      if (second.problems.length) { expect(second.problems.join(), `seed ${seed}`).not.toMatch(/nobody chose|not be whole/); continue; }
      joined++;
      const others = new Set(d.connectors.flatMap((c, i) => (rest.includes(c.dev) ? [] : [i])));
      expect(wholeHardware(second.design).connectors.filter((_, i) => others.has(i))).toEqual(wired.connectors.filter((_, i) => others.has(i)));
      expect(second.design.interfaces).toEqual(d.interfaces);
      expect(hardwareFindings(second.design).filter((f) => f.level === 'Error'), `seed ${seed}`).toEqual([]);
    }
    expect(joined).toBeGreaterThan(40);
    expect(applied).toBeGreaterThan(150);
    expect(refused).toBeLessThan(60);
  });
});

/** Differences of every kind that people make. */
function scatter(r: Dice, d: InstanceDesign): void {
  const levels = ['1.5 V', '1500 mV', '1.2 V', '', '0.9V'];
  for (const c of d.connectors as Connector[]) {
    if (r.chance(0.2)) c.type = 'DA-15';
    if (r.chance(0.2)) c.gender = 'socket';
    for (const k of Object.keys(c.pins)) if (r.chance(0.1)) { if (r.chance(0.3)) delete c.pins[k]; else c.pins[k] = [r.pick(['A', 'B', '']), r.pick(['Power', '', c.pins[k][1]]), r.pick(['In', '']), c.pins[k][3], c.pins[k][4]]; }
    if (r.chance(0.2)) c.ref = 'P1';
  }
  for (const l of d.discreteLinks) {
    for (const end of [l.source, l.receiver]) for (const x of end) if (r.chance(0.2)) x[1] = r.pick(levels);
    if (r.chance(0.1)) l.receiver.push(['Remark', 'Seen']);
    if (r.chance(0.1)) l.receiver.reverse();
    for (const x of l.discretes) { if (r.chance(0.2)) x.activeState = 'Open'; if (r.chance(0.2)) x.unpoweredSource = 'Ground'; }
    if (r.chance(0.1)) l.discretes.push({ ...l.discretes[0], id: `${l.discretes[0].id}9`, name: '[MORE]' });
  }
  for (const c of d.realizations.flatMap((x) => x.channels ?? []) as AnalogChannel[]) {
    const e = c.source;
    const ref = (d.connectors as Connector[]).find((x) => x.dev === e.device)?.ref;
    if (e.pins && ref) e.pins.connector = ref;
    if (r.chance(0.2)) c.signalId = d.signals[1].id;
    if (r.chance(0.2)) c.scaling = { engLow: 0, engHigh: r.below(3) + 1, elecLow: 0, elecHigh: 5 }; else if (r.chance(0.1)) delete c.scaling;
    if (r.chance(0.2)) e.range = { low: 0, high: r.below(3) + 3 }; else if (r.chance(0.1)) delete e.range;
    if (r.chance(0.2)) e.errors = r.chance(0.5) ? {} : { offset: { value: r.below(3), unit: 'LSB', basis: 'measured' } };
    if (r.chance(0.2)) e.wiring = 'single-ended';
    if (r.chance(0.2)) e.filter = { response: r.pick(['none', 'butterworth'] as const), order: 1 };
    if (r.chance(0.1)) delete e.pins; else if (r.chance(0.1)) e.pins = { connector: e.pins!.connector, high: '8' };
    if (r.chance(0.1)) c.quantity = 'current';
    if (r.chance(0.05)) delete e.port;
  }
}

/** Says something for every question, at random, and which records that may change. */
function answered(r: Dice, s: Own, devices: string[]): { x: Sharing; chosen: Set<string> } {
  const x: Sharing = { revision: s.revision, devices, together: {}, parts: {} };
  for (const a of sharePlan(s.d, x).ask) if (a.kind !== 'wire') for (const i of a.items) if (r.chance(0.8)) x.together![i.key] = 'A';
  for (const g of sharePlan(s.d, x).groups) {
    if (r.chance(0.05)) x.parts![g.key] = { out: true };
    else x.parts![g.key] = { ref: 'J1', values: {}, ...(g.kind !== 'connector' && g.members.length > 1 && r.chance(0.3) ? { modes: [{ name: 'One', devices: g.members.slice(0, 1).map((p) => p.device) }, { name: 'Two', devices: g.members.slice(1).map((p) => p.device) }] } : {}) };
  }
  for (const a of sharePlan(s.d, x).ask) if (a.kind === 'wire') { const seen = new Map<string, number>(); for (const i of a.items) { const n = seen.get(i.device) ?? 0; seen.set(i.device, n + 1); if (r.chance(0.8)) x.together![i.key] = `W${n}`; } }
  const plan = sharePlan(s.d, x);
  const chosen = new Set<string>();
  const about = (at: string, title: string, device: string) => (at.startsWith('connectors/') ? `${title} of ${device}` : at.startsWith('discreteLinks/') ? at.split('/')[1] : at.split('/')[2]);
  for (const g of plan.groups.filter((y) => !y.out)) for (const w of g.rows) {
    if (w.each?.why || (w.equal && w.shared && r.chance(0.9))) continue;
    if (w.canStay && r.chance(0.3)) { x.parts![g.key].values![w.key] = { each: { reason: 'So it is' } }; continue; }
    const from = r.pick(w.cells);
    const value = from.value ?? null;
    const say: Required<Pick<ValueSaid, 'take' | 'keep'>> & ValueSaid = { value, take: [], keep: {} };
    for (const c of w.cells) {
      const p = g.members.find((y) => y.device === c.device)!;
      if (r.chance(0.5) && !(w.field.startsWith('pins.') && c.value === undefined)) say.keep[c.device] = 'It is another card';
      else { say.take.push(c.device); chosen.add(about(p.at, p.title, c.device)); }
    }
    x.parts![g.key].values![w.key] = say;
  }
  return { x, chosen };
}
