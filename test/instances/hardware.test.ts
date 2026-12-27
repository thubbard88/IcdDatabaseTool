import { describe, expect, it } from 'vitest';
import { hardwareOf, linkRead, lostOf, ownEverything, usesOf, valuesOfUse } from '../../src/core/instances/hardware';
import { toMessages } from '../../src/core/instances/form';
import { designOfStored, designRead, instancesOf, kept, opened } from '../../src/core/stored/records';
import type { InstanceDesign } from '../../src/core/instances/types';
import { copy } from './fixtures';
import { INPUT, J1, NARROW, OUT, sharedHardware, sharedProject, VALID, VALID_MODE, VALID_WIRE, WIDE } from './hardwareFixture';

/* Issue 408: what a description says of the hardware is worked out for each LRU, and only which part it is is stored. */

const channel = (d: InstanceDesign, id: string) => d.realizations.flatMap((r) => r.channels ?? []).find((c) => c.id === id)!;

describe('the whole values of a use', () => {
  it('has the values of the mode, and then those that are set here', () => {
    const s = sharedHardware();
    const h = hardwareOf(s.d);
    const own = [{ field: 'errors.offset', value: { value: 9, unit: 'LSB', basis: 'measured' }, reason: 'Measured' }, { field: 'range', value: null, reason: 'Not known' }];
    const at = valuesOfUse(h, s.adcs[0], { of: OUT, mode: NARROW, own }, 'analog', 'source')!;
    expect(at.shared.get('range')).toEqual({ low: 0, high: 5 });
    expect(at.values.has('range')).toBe(false);
    expect(at.values.get('errors.offset')).toEqual(own[0].value);
    expect(at.values.get('errors.gain')).toEqual(at.shared.get('errors.gain'));
    expect(valuesOfUse(h, s.adcs[0], { of: OUT, mode: 'none' }, 'analog', 'source')).toBeUndefined();
    expect(valuesOfUse(h, s.adcs[0], { of: OUT, mode: WIDE }, 'analog', 'receiver')).toBeUndefined();
    expect(valuesOfUse(h, s.adcs[0], { of: J1 }, 'connector')!.values.get('pins.5.use')).toBe('Power');
  });

  it('gives whole records, with the port, the bus and the connector of each LRU', () => {
    const s = sharedHardware();
    s.d.connectors[1].ref = 'P7';
    const read = designRead(s.d);
    const c = read.realizations.flatMap((r) => r.channels ?? [])[1];
    expect(c.quantity).toBe('voltage');
    expect(c.scaling).toEqual({ engLow: 0, engHigh: 50000, elecLow: 0, elecHigh: 10 });
    expect(c.source).toMatchObject({ device: s.adcs[1], port: 'ALT', description: 'Altitude', kind: 'direct', range: { low: 0.5, high: 4.5 }, pins: { connector: 'P7', high: '3', low: '4' } });
    expect(read.connectors[1]).toMatchObject({ type: 'dsub-9', gender: 'pin', pins: { 1: ['CAN_H', s.buses[1], 'Both', 'W11', 'To the bus'], 3: ['ALT_P', 'ICD-BUS-0212', 'Out', '', ''], 5: ['28V', 'Power', 'In', '', ''], 9: ['SPARE', '', '', '', ''] } });
    const [first, second] = read.discreteLinks;
    expect(first.source).toEqual([['Output', 'Switch to ground'], ['Maximum current', '100 mA']]);
    expect(first.receiver).toEqual([['Reads ground below', '1.5 V'], ['Reads open above', '4 V']]);
    expect(second.receiver).toEqual([['Reads ground below', '2 V']]);
    expect(first.discretes[0]).toMatchObject({ activeState: 'Ground', unpoweredSource: 'Open' });
  });

  it('is the same way back, to the byte, and the same in every form it is read in', () => {
    const s = sharedHardware();
    const { records: _r, ...read } = designRead(s.d);
    const afresh = instancesOf({ ...copy(read), records: designRead(s.d).records } as never);
    expect(JSON.stringify(afresh.connectors)).toBe(JSON.stringify(s.d.connectors));
    expect(JSON.stringify(afresh.discreteLinks)).toBe(JSON.stringify(s.d.discreteLinks));
    expect(afresh.realizations).toEqual(s.d.realizations);
    const other = toMessages(s.d);
    expect(other.realizations).toEqual(read.realizations);
    expect(other.connectors).toEqual(read.connectors);
    expect(other.discreteLinks).toEqual(read.discreteLinks);
  });

  it('gives a project what is stored of it again, by name and by ID', () => {
    const { p, d } = sharedProject();
    const s = kept(p);
    expect(s.connectors).toEqual(d.connectors);
    expect(s.discreteLinks).toEqual(d.discreteLinks);
    expect(channel(designOfStored(s), 'ICD-PHY-0710-A1')).toEqual(channel(d, 'ICD-PHY-0710-A1'));
    expect(kept(opened(copy(s)))).toEqual(s);
    expect(p.connectors[0].pins[1][1]).toBe('CAN-A');
  });

  it('leaves a design without any the same objects', () => {
    const s = sharedHardware();
    const plain = ownEverything(designRead(s.d));
    const h = hardwareOf(s.d);
    expect(ownEverything(plain)).toBe(plain);
    expect(plain.discreteLinks.map((l) => linkRead(h, l))).toEqual(plain.discreteLinks);
    expect(linkRead(h, plain.discreteLinks[0])).toBe(plain.discreteLinks[0]);
    expect(JSON.stringify(plain.discreteLinks)).not.toContain('H2');
    expect(usesOf(plain)).toEqual([]);
  });

  it('shows a record whose part is gone, and says what it is', () => {
    const s = sharedHardware();
    s.d.interfaces[0].revisions[0].hardware!.discretes = [];
    delete s.d.interfaces[0].revisions[0].hardware!.connectors;
    const h = hardwareOf(s.d);
    const lost = usesOf(s.d).flatMap((x) => lostOf(h, x) ?? []);
    expect(lost).toEqual([VALID, VALID, VALID, J1, J1, J1]);
    const read = designRead(s.d);
    expect(read.connectors[0]).toMatchObject({ type: '', gender: 'pin' });
    expect(read.discreteLinks[0].source).toEqual([]);
    expect(JSON.stringify(instancesOf({ ...copy(read) } as never).discreteLinks)).toBe(JSON.stringify(s.d.discreteLinks));
  });

  it('names every place where a part is used', () => {
    const s = sharedHardware();
    const all = usesOf(s.d);
    expect(all).toHaveLength(10);
    expect(all.find((x) => x.use.of === INPUT)).toMatchObject({ device: s.fccs[0], side: 'receiver', wires: [`${INPUT}-W1`] });
    expect(all.find((x) => x.use.mode === VALID_MODE)!.wires).toEqual([VALID_WIRE]);
  });
});
