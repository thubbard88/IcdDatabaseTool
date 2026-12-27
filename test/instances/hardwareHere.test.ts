import { describe, expect, it } from 'vitest';
import { hardwareFindings } from '../../src/core/instances/hardwareChecks';
import { chooseMode, fieldsHere, hardwareUsers, keepAsOwn, setHere, takeBack, wholeDiffers, wholeHardware } from '../../src/core/instances/hardwareUse';
import { shownFindings } from '../../src/core/instances/shown';
import type { InstanceDesign } from '../../src/core/instances/types';
import { copy, done } from './fixtures';
import { J1, NARROW, OUT, sharedHardware, VALID, WIDE } from './hardwareFixture';
import { projectOf } from './project';

/* Issue 408: what one LRU sets for itself, where the description allows that. */

const VALID_AT = 'discreteLinks/ICD-BUS-0201/source';
const ALTITUDE_AT = 'realizations/ICD-PHY-0710/ICD-PHY-0710-A1/source';
const field = (d: InstanceDesign, at: string, name: string) => fieldsHere(d, at)!.fields.find((f) => f.field === name)!;

describe('a value for one LRU', () => {
  const s = sharedHardware({ released: true });

  it('is set with a reason, shown beside the shared one, and taken back', () => {
    expect(field(s.d, VALID_AT, 'Maximum current')).toEqual({ field: 'Maximum current', label: 'Maximum current', value: '100 mA', text: '100 mA', shared: '100 mA', sharedText: '100 mA', allowed: true });
    const set = done(setHere(s.d, VALID_AT, 'Maximum current', '200 mA', 'Stronger card'));
    expect(field(set, VALID_AT, 'Maximum current')).toMatchObject({ value: '200 mA', shared: '100 mA', here: { reason: 'Stronger card', same: false } });
    expect(wholeDiffers(wholeHardware(set), wholeHardware(s.d))).toEqual(['ICD-BUS-0201']);
    // It is text, and stays as it was typed.
    expect(set.discreteLinks[0].sourceUse!.own).toEqual([{ field: 'Maximum current', value: '200 mA', reason: 'Stronger card' }]);
    expect(done(takeBack(set, VALID_AT, 'Maximum current'))).toEqual(s.d);
    expect(done(setHere(set, VALID_AT, 'Maximum current', '100 mA', 'Same again')).discreteLinks).toEqual(s.d.discreteLinks);
  });

  it('is refused without a reason, and where the description does not allow it, also with one', () => {
    for (const [name, value, reason] of [['Maximum current', '200 mA', ' '], ['Output', 'Push-pull', 'Another card'], ['Nothing', '1', 'Because']]) {
      const r = setHere(s.d, VALID_AT, name, value, reason);
      expect(r.problems, name).toHaveLength(1);
      expect(r.design).toBe(s.d);
    }
    expect(setHere(s.d, VALID_AT, 'Output', 'Push-pull', 'Another card').problems[0]).toMatch(/Output/);
  });

  it('can say that something is not stated, and can be taken back when it is not allowed any more', () => {
    const none = done(setHere(s.d, ALTITUDE_AT, 'errors.offset', null, 'Not known of this unit'));
    expect(field(none, ALTITUDE_AT, 'errors.offset')).toMatchObject({ text: 'not stated', here: { same: false } });
    const barred = copy(none);
    barred.interfaces[0].revisions[0].hardware!.analog![0].configurable = [];
    expect(field(barred, ALTITUDE_AT, 'errors.offset')).toMatchObject({ allowed: false, here: { problem: expect.any(String) } });
    expect(hardwareFindings(done(takeBack(barred, ALTITUDE_AT, 'errors.offset')))).toEqual([]);
  });

  it('is another mode, which has to be one of the part', () => {
    const narrow = done(chooseMode(s.d, ALTITUDE_AT, NARROW));
    expect(fieldsHere(narrow, ALTITUDE_AT)).toMatchObject({ mode: NARROW, modes: [{ id: WIDE, name: '10 V' }, { id: NARROW, name: '5 V' }] });
    expect(chooseMode(s.d, ALTITUDE_AT, 'none').problems).toHaveLength(1);
  });
});

describe('who uses what', () => {
  it('names each LRU with its mode and what it sets, and those with data of their own', () => {
    const s = sharedHardware();
    let d = done(setHere(done(chooseMode(s.d, ALTITUDE_AT, NARROW)), VALID_AT, 'Maximum current', '200 mA', 'Stronger card'));
    d = done(keepAsOwn(d, 'discreteLinks/ICD-BUS-0202/source'));
    const { parts, ownData } = hardwareUsers(d, d.interfaces[0].revisions[0].id);
    expect(parts.map((x) => [x.part.id, x.users.length])).toEqual([[J1, 3], [VALID, 2], [OUT, 3]]);
    expect(ownData.map((x) => x.name)).toContain('ADC-C');
    expect(wholeDiffers(wholeHardware(d), wholeHardware(s.d))).toEqual(expect.arrayContaining(['ICD-BUS-0201']));
    expect(wholeDiffers(wholeHardware(d), wholeHardware(s.d))).not.toContain('ICD-BUS-0202');
    expect(hardwareUsers(s.d, 'none')).toEqual({ parts: [], ownData: [] });
  });
});

describe('Checks', () => {
  const found = (change: (d: InstanceDesign) => void) => { const d = copy(sharedHardware().d); change(d); return hardwareFindings(d).map((f) => f.text); };
  const scaling = (d: InstanceDesign, signalId: string) => { d.interfaces[0].revisions[0].hardware!.analog![0].modes[0].scaling!.signalId = signalId; };
  /** As Checks shows them, with the screen that each opens. */
  const shown = (change: (d: InstanceDesign) => void, given = sharedHardware()) => {
    const d = copy(given.d);
    change(d);
    return shownFindings(projectOf(d), d).filter((f) => f.where === 'descriptions').map((f) => [f.level, f.text, f.targets[0].target]);
  };
  const adc = (d: InstanceDesign) => d.devices.find((x) => x.name === 'ADC-L')!;

  it('finds a part whose port is not wired to it', () => {
    expect(found((d) => { adc(d).ports.find((x) => x.portId === 'D1')!.bus = ''; })).toEqual([expect.stringMatching(/at ADC-L is Valid output, which is at the port VALID\. That port is not wired to it\.$/)]);
  });
  it('finds a scaling for a signal that is not there', () => {
    const at = { interface: sharedHardware().d.interfaces[0].id, revision: sharedHardware().d.interfaces[0].revisions[0].id, tab: 'ports' };
    expect(shown(() => undefined)).toEqual([]);
    expect(shown((d) => scaling(d, 'ICD-SIG-777777'))).toEqual([['Error', expect.stringMatching(/^The scaling of Altitude output, 10 V, in the description .* is for the signal ICD-SIG-777777, which does not exist\.$/), at]]);
    expect(shown((d) => scaling(d, 'ICD-SIG-777777'), sharedHardware({ released: true }))[0][1]).toContain('so this takes a new revision of it');
  });
  it('says nothing of a scaling in an old revision that no LRU is on', () => {
    const next = (d: InstanceDesign, on: string) => {
      scaling(d, 'ICD-SIG-777777');
      const [x] = d.interfaces;
      x.revisions.push({ ...copy(x.revisions[0]), id: `${x.id}-R9`, label: '9', state: 'working' });
      x.revisions[1].hardware!.analog![0].modes[0].scaling!.signalId = d.signals[0].id;
      for (const y of d.devices) if (y.interfaceRevision === x.revisions[0].id) y.interfaceRevision = on || y.interfaceRevision;
    };
    const old = sharedHardware({ released: true });
    expect(shown((d) => next(d, `${d.interfaces[0].id}-R9`), old)).toEqual([]);
    expect(shown((d) => next(d, ''), old)).toHaveLength(1);
  });
  it('finds a port that goes the other way', () => {
    expect(found((d) => { d.deviceTypes![0].ports.find((x) => x.id === 'AN1')!.direction = 'Receive'; })).toEqual(expect.arrayContaining([expect.stringMatching(/is Altitude output, an output, and its port ALT can only receive\.$/)]));
    expect(found((d) => { d.deviceTypes!.find((x) => x.id === 'ICD-LRU-0700')!.ports[0].direction = 'Transmit'; })).toEqual([expect.stringMatching(/is Valid input, an input, and its port DISC0 can only transmit\.$/)]);
  });
  it('finds a wire on a contact that the connector says nothing of, so that two pages do not disagree in silence (review point 32)', () => {
    const text = (i: number, lru: string, why: string) => `[ADC ${i} VALID] is on contact 6 of J1 by the description of ${lru}, and ${why}. State the port of the contact.`;
    const main = (d: InstanceDesign) => d.interfaces[0].revisions[0].hardware!.connectors![0];
    expect(found((d) => { delete main(d).pins[6]; })).toEqual([['ADC-L'], ['ADC-C'], ['ADC-R']].map(([lru], i) => text(i, lru, 'J1 has nothing there')));
    expect(found((d) => { main(d).pins[6] = { name: 'SPARE', direction: '' }; })[0]).toBe(text(0, 'ADC-L', 'J1 has "SPARE" there without a port'));
    // A connector that is not entered yet is no contradiction.
    expect(found((d) => { d.connectors = []; })).toEqual([]);
  });
  it('finds two connectors of an LRU that are the same one', () => {
    expect(found((d) => { d.connectors.push({ ...copy(d.connectors[0]), ref: 'J2', pins: {} }); })).toEqual(['J1 and J2 at ADC-L are both J1 of its description.']);
  });
});
