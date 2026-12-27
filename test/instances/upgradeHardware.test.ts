// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { commitChanges, pendingChanges } from '../../src/core/changes';
import { changeId } from '../../src/core/diff';
import { editRecords } from '../../src/core/editRecords';
import { hardwareFindings } from '../../src/core/instances/hardwareChecks';
import { placesOf, wholeDiffers, wholeHardware } from '../../src/core/instances/hardwareUse';
import { compareRevisions } from '../../src/core/instances/revisionCompare';
import { editInterface, releaseAll, reviseFrom } from '../../src/core/instances/revisions';
import { shareHardware, type Sharing } from '../../src/core/instances/shareHardware';
import type { Edited, HardwareContent, InstanceDesign, NewId } from '../../src/core/instances/types';
import { otherEnds } from '../../src/core/instances/upgradeEnds';
import { changesOf, changesTogether, upgradeWith, type Picks } from '../../src/core/instances/upgrade';
import type { Project } from '../../src/core/model/types';
import { designOfStored, kept } from '../../src/core/stored/records';
import { instanceShapeProblems } from '../../src/core/stored/validate';
import { EMPTY } from '../../src/storage/repository';
import { readFolder } from '../folder';
import { checked, jsonRepository } from '../present';
import { copy, dice, done } from './fixtures';
import { J1, NARROW, OUT, sharedHardware, VALID, VALID_MODE, WIDE, type Shared } from './hardwareFixture';
import { CONNECTOR, ENABLE, ownHardware } from './ownHardware';

/* Issue 408: some LRUs move to a revision with other hardware, and the others do not notice. */

const design = (p: Project): InstanceDesign => designOfStored(kept(p));
const BELOW = 'Reads ground below';

/** The shared design with its description released, and a next revision of that with other hardware. */
function next(change: (h: HardwareContent) => void, prepare: (d: InstanceDesign) => void = () => {}): Shared & { to: string; from: string } {
  const s = sharedHardware({ released: true });
  prepare(s.d);
  const from = s.d.interfaces[0].revisions[0].id;
  const d = done(reviseFrom(s.d, from, '2.0', s.newId));
  const to = d.interfaces[0].revisions.at(-1)!.id;
  // As a revision that came with a package or a merge can be, past the edit that asks for parts in use.
  // As another object: what is worked out of one is remembered.
  const revision = d.interfaces[0].revisions.at(-1)!;
  revision.hardware = copy(revision.hardware!);
  change(revision.hardware);
  return { ...s, d, from, to };
}
const go = (s: Shared & { to: string }, picks: Picks = {}, devices = s.adcs.slice(0, 1)) => upgradeWith(s.d, devices, s.to, picks, s.newId);
const valid = 'discreteLinks/ICD-BUS-0201/source';
const altitude = 'realizations/ICD-PHY-0710/ICD-PHY-0710-A1/source';
/** All that is of one LRU, as it is stored. */
const recordsOf = (d: InstanceDesign, device: string) => JSON.stringify([d.devices.find((x) => x.id === device), placesOf(d, new Set([device])).map((x) => [x.at, x.record])]);

describe('the case of the issue', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-upgrade-')); });
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const repo = () => checked(jsonRepository(dir));

  it('six LRUs share, one keeps its own, two get a new threshold, and four stay the same to the byte, saved and read again', async () => {
    const s = ownHardware({ released: true, edit: (d) => { const l = d.discreteLinks.find((x) => x.bus === 'ICD-BUS-0223')!; l.receiver = l.receiver.map((r) => (r[0] === BELOW ? [BELOW, '1.2 V'] : r)); } });
    const apply = (p: Project, e: (d: InstanceDesign, n: NewId) => Edited) => { const { project, result } = editRecords(p, e); expect(result.problems).toEqual([]); return project; };
    const commit = (p: Project) => commitChanges(p, pendingChanges(p).map(changeId), { author: 'Ann', message: 'Share', date: '2026-12-24T10:00:00Z' });
    await repo().save(s.p, EMPTY);

    // They share, and ADC-4 keeps its threshold.
    const x: Sharing = { revision: s.revision, devices: s.adcs, parts: { [CONNECTOR]: { values: { 'pins.9': { each: {} } } }, [ENABLE]: { values: { [`0/${BELOW}`]: { value: '1.5 V', keep: { [s.adcs[3]]: 'Older card' } } } } } };
    let p = apply((await repo().load())!.project, (d, n) => shareHardware(d, x, n));
    expect(wholeDiffers(wholeHardware(design(p)), wholeHardware(s.d))).toEqual([]);
    const shared = design(p).interfaces[0].revisions.at(-1)!.id;
    p = apply(p, (d) => releaseAll(d, [shared], 'A. Reviewer', '2026-12-24'));

    // A new revision with another threshold.
    p = apply(p, (d, n) => reviseFrom(d, shared, '2.0', n));
    const to = design(p).interfaces[0].revisions.at(-1)!.id;
    p = apply(p, (d, n) => editInterface(d, to, (c) => { c.hardware!.discretes!.find((y) => y.side === 'receiver')!.modes[0].rows.find(([k]) => k === BELOW)![1] = '1.3 V'; return c; }, n));
    p = commit(p);
    await repo().save(p, (await repo().load())!.revision);
    const opened = (await repo().load())!;
    const [before, files] = [design(opened.project), readFolder(dir)];

    // Two of them take it: one plain, and the one with a threshold of its own.
    const [two, four] = [[s.adcs[0], s.adcs[3]], [1, 2, 4, 5].map((i) => s.adcs[i])];
    p = apply(opened.project, (d, n) => upgradeWith(d, two, to, {}, n));
    await repo().save(p, opened.revision);
    const after = design((await repo().load())!.project);
    const reads = wholeHardware(after).discreteLinks.filter((_, i) => i % 2).map((l) => l.receiver.find(([k]) => k === BELOW)![1]);
    expect(reads).toEqual(['1.3 V', '1.5 V', '1.5 V', '1.2 V', '1.5 V', '1.5 V']);
    for (const id of four) { expect(recordsOf(after, id)).toBe(recordsOf(before, id)); expect(changesOf(before, after, id)).toEqual([]); }
    expect(wholeDiffers(wholeHardware(after), wholeHardware(before))).toEqual(['ICD-BUS-0220']);
    // The files say which revision two LRUs are on, and nothing else is written.
    const now = readFolder(dir);
    expect(Object.keys(now).filter((f) => now[f] !== files[f] && f !== 'people.json')).toEqual(two.map((id) => `devices/${id}.json`).sort());
    expect(changesOf(before, after, two[0])).toEqual(['Description 1.3 becomes 2.0.', `[ADC 0 ENABLE], ${BELOW}: 1.5 V becomes 1.3 V.`]);
    expect(changesOf(before, after, two[1])).toEqual(['Description 1.3 becomes 2.0.', `[ADC 3 ENABLE], ${BELOW}: 1.2 V stays, as it is set here. Reason: Older card. The description said 1.5 V, and says 1.3 V now.`]);
    expect(hardwareFindings(after)).toEqual([]);
  });
});

describe('what an upgrade shows', () => {
  it('is every value that changes, once for LRUs with the same change', () => {
    const s = next((h) => { h.discretes![0].modes[0].rows[1][1] = '200 mA'; h.analog![0].modes[0].end.range = { low: 0, high: 12 }; h.connectors![0].pins[5].name = '28V_IN'; });
    const r = go(s, {}, s.adcs.slice(0, 2));
    expect(r.problems).toEqual([]);
    expect(r.choices).toEqual([]);
    const together = changesTogether(s.d, r.design, s.adcs.slice(0, 2), new Set());
    expect(together).toHaveLength(1);
    expect(together[0].changes).toEqual(['Description 1.2 becomes 2.0.', expect.stringMatching(/^Altitude output, Range at the pins: .* becomes 0 to 12\.$/), 'Valid output, Maximum current: 100 mA becomes 200 mA.', 'Main connector, Pin 5 › Signal name: 28V becomes 28V_IN.']);
    expect(recordsOf(r.design, s.adcs[2])).toBe(recordsOf(s.d, s.adcs[2]));
  });

  it('names the receiver of an analog output that changes, and what of the channel does not fit', () => {
    const s = next((h) => { h.analog![0].modes[0].end.range = { low: 0, high: 12 }; });
    const r = go(s, {}, [s.adcs[0]]);
    const [end, ...more] = otherEnds(s.d, r.design, [s.adcs[0]]);
    expect(more).toEqual([]);
    expect(end).toMatchObject({ device: s.adcs[0], fits: false });
    expect(end.text).toMatch(/ of ADC-L goes to FCC-1\. It did not fit before either\. .*FCC-1/);
    // An LRU that does not move has no other end to tell of.
    expect(otherEnds(s.d, r.design, [s.adcs[1]])).toEqual([]);
  });

  it('lets one own value go that is not allowed any more, or that the description now says too', () => {
    const own = (d: InstanceDesign) => { d.discreteLinks[0].sourceUse!.own = [{ field: 'Maximum current', value: '200 mA', reason: 'Stronger card' }]; };
    const equal = next((h) => { h.discretes![0].modes[0].rows[1][1] = '200 mA'; }, own);
    const barred = next((h) => { h.discretes![0].configurable = []; }, own);
    const key = `own:${valid}:Maximum current`;
    expect(go(equal).choices).toEqual([expect.objectContaining({ key, otherwise: 'Keep it, set here', text: expect.stringContaining('says the same'), options: [{ value: 'off', label: 'Take it back: 200 mA' }] })]);
    const kept = go(barred);
    expect(kept.choices).toEqual([expect.objectContaining({ key, otherwise: 'Keep it, as an error', text: expect.stringContaining('does not allow') })]);
    expect(kept.problems).toEqual([]);
    expect(hardwareFindings(kept.design).map((f) => f.rule)).toEqual(['value']);
    expect(wholeDiffers(wholeHardware(kept.design), wholeHardware(s0(barred)))).toEqual([]);
    const back = go(barred, { [key]: 'off' });
    expect([back.problems, hardwareFindings(back.design)]).toEqual([[], []]);
    expect(back.design.discreteLinks[0].sourceUse).toEqual({ of: VALID, mode: VALID_MODE });
  });

  it('asks what becomes of a part that is gone, and does nothing before that is said', () => {
    const s = next((h) => { const [x] = h.discretes!; Object.assign(x, { id: `${VALID}9`, name: 'New valid', modes: [{ ...x.modes[0], id: `${VALID}9-M1` }], wires: [{ ...x.wires[0], id: `${VALID}9-W1` }] }); });
    const key = `part:${valid}`;
    const asked = go(s);
    expect(asked.design).toBe(s.d);
    expect(asked.choices).toEqual([{ key, device: s.adcs[0], text: '[ADC 0 VALID] of ADC-L is Valid output, which ADC-500 air data 2.0 does not have.', otherwise: 'Choose one', required: true, options: [{ value: `${VALID}9`, label: 'It is New valid' }, { value: 'own', label: 'Keep the values as its own data' }] }]);
    expect(asked.problems).toEqual([`${asked.choices[0].text} Choose what becomes of it.`]);
    const other = go(s, { [key]: `${VALID}9` });
    expect(other.problems).toEqual([]);
    expect(other.design.discreteLinks[0]).toMatchObject({ sourceUse: { of: `${VALID}9`, mode: `${VALID}9-M1` }, discretes: [{ fromWire: `${VALID}9-W1` }] });
    const own = go(s, { [key]: 'own' });
    expect(own.problems).toEqual([]);
    expect(own.design.discreteLinks[0].sourceUse).toBeUndefined();
    expect(own.design.discreteLinks[0]).toMatchObject({ source: [['Output', 'Switch to ground'], ['Maximum current', '100 mA']], discretes: [{ activeState: 'Ground', unpoweredSource: 'Open' }] });
    expect(wholeDiffers(wholeHardware(own.design), wholeHardware(s.d))).toEqual([]);
    // A pick that is no option is none.
    expect(go(s, { [key]: 'something' }).problems).toHaveLength(1);
  });

  it('asks for a mode where the one in use is gone, and takes none by itself', () => {
    const s = next((h) => { h.analog![0].modes = h.analog![0].modes.filter((m) => m.id !== WIDE); });
    const key = `mode:${altitude}`;
    const asked = go(s);
    expect(asked.choices.map((c) => [c.key, c.options.map((o) => o.label)])).toEqual([[key, ['The mode 5 V', 'Keep the values as its own data']]]);
    expect(asked.problems).toHaveLength(1);
    const to = go(s, { [key]: NARROW });
    expect(to.problems).toEqual([]);
    expect(placesOf(to.design).find((x) => x.at === altitude)!.use).toEqual({ of: OUT, mode: NARROW });
    const own = go(s, { [key]: 'own' });
    expect(own.problems).toEqual([]);
    expect(wholeDiffers(wholeHardware(own.design), wholeHardware(s.d))).toEqual([]);
  });

  it('asks for a wire that is gone, and what is set here goes along', () => {
    const s = next((h) => { h.discretes![0].configurable.push('W2.activeState'); h.discretes![0].wires = [{ ...h.discretes![0].wires[0], id: `${VALID}-W2`, name: 'Second' }]; }, (d) => { d.interfaces[0].revisions[0].hardware!.discretes![0].configurable.push('W1.activeState'); d.discreteLinks[0].sourceUse!.own = [{ field: 'W1.activeState', value: 'Open', reason: 'Inverted' }]; });
    const key = `wire:${valid}/${s.discretes[0]}`;
    expect(go(s).choices.map((c) => [c.key, c.options.map((o) => o.label)])).toEqual([[key, ['It is the wire Second', 'Keep its states as its own']]]);
    const to = go(s, { [key]: `${VALID}-W2` });
    expect(to.problems).toEqual([]);
    expect(to.design.discreteLinks[0].sourceUse!.own).toEqual([{ field: 'W2.activeState', value: 'Open', reason: 'Inverted' }]);
    expect(wholeDiffers(wholeHardware(to.design), wholeHardware(s.d))).toEqual([]);
    const own = go(s, { [key]: 'own' });
    expect(own.problems).toEqual([]);
    expect(own.design.discreteLinks[0].discretes[0]).toMatchObject({ activeState: 'Open' });
    expect(own.design.discreteLinks[0].discretes[0]).not.toHaveProperty('fromWire');
    expect(wholeDiffers(wholeHardware(own.design), wholeHardware(s.d))).toEqual([]);
  });

  it('names the contact, the wire and the far end where the harness no longer fits', () => {
    const texts = (change: (h: HardwareContent) => void) => { const s = next(change); const r = go(s); expect(r.problems).toEqual([]); expect(r.design.connectors[0].pins).toEqual(s.d.connectors[0].pins); return r.notes.filter((n) => n.kind === 'contact').map((n) => n.text); };
    expect(texts((h) => { const { pins } = h.connectors![0]; pins[7] = pins[1]; delete pins[1]; })).toEqual(['Contact 1 of J1 at ADC-L (CAN_H, wire W01 to To the bus) is contact 7 in ADC-500 air data 2.0. The harness is not changed.']);
    expect(texts((h) => { delete h.connectors![0].pins[2]; })).toEqual(['Contact 2 of J1 at ADC-L (CAN_L) is gone in ADC-500 air data 2.0. The harness is not changed.']);
    expect(texts((h) => { h.connectors![0].type = 'DA-15'; })).toEqual([expect.stringMatching(/^J1 of ADC-L: Type DE-9 becomes DA-15 in .* In use there: contact 1 \(CAN_H, wire W01/)]);
    expect(texts((h) => { h.discretes![0].wires[0].contact = { connector: J1, pin: '8' }; })).toEqual(['[ADC 0 VALID] of ADC-L was on contact 6 of J1, and is on contact 8 of J1 in ADC-500 air data 2.0. The harness is not changed.']);
    expect(texts((h) => { for (const m of h.analog![0].modes) m.end.pins!.high = '8'; })).toEqual([expect.stringMatching(/was on J1-3, J1-4, and is on J1-8, J1-4 in/)]);
    // A contact with nothing on it is of no harness.
    expect(texts((h) => { h.connectors![0].pins[5].use = 'Ground'; })).toEqual([]);
  });

  it('says that the levels no longer fit the other LRU, with both values, and not what was so before', () => {
    const rows = (v: string) => (h: HardwareContent) => { h.discretes![0].modes[0].rows.push(['Voltage when closed', v]); };
    const levels = (v: string) => go(next(rows(v))).notes.filter((n) => n.kind === 'levels').map((n) => n.text);
    expect(levels('0.4 V')).toEqual([]);
    const [text, ...more] = levels('1.8 V');
    expect(more).toEqual([]);
    for (const x of ['ADC-L', 'FCC-1', '1.8 V', '1.5 V']) expect(text).toContain(x);
    const known = next(rows('1.8 V'), (d) => { rows('1.8 V')(d.interfaces[0].revisions[0].hardware!); d.interfaces[0].revisions[0].hardware!.discretes![0].modes[0].rows.length = 3; });
    expect(go({ ...known, d: { ...known.d } }).notes.filter((n) => n.kind === 'levels')).toEqual([]);
  });

  it('says nothing at all of hardware that nobody uses', () => {
    const s = ownHardware({ count: 2, released: true });
    const d = done(reviseFrom(s.d, s.revision, '2.0', s.newId));
    const to = d.interfaces[0].revisions.at(-1)!.id;
    const r = upgradeWith(d, [s.adcs[0]], to, {}, s.newId);
    expect([r.problems, r.choices, r.notes.filter((n) => n.kind === 'contact' || n.kind === 'levels')]).toEqual([[], [], []]);
    expect(changesOf(d, r.design, s.adcs[0])).toEqual(['Description 1.2 becomes 2.0.']);
  });
});
/** The design an upgrade began with. */
const s0 = (s: { d: InstanceDesign }) => s.d;

describe('any upgrade', () => {
  it('leaves those that are not chosen as they are, and keeps every value of what is kept', () => {
    let [applied, asked] = [0, 0];
    for (let seed = 1; seed <= 200; seed++) {
      const r = dice(seed);
      const s = next((h) => {
        if (r.chance(0.3)) h.discretes = r.chance(0.5) ? [] : [{ ...copy(h.discretes![0]), id: `${VALID}8` }];
        if (r.chance(0.3)) h.analog![0].modes = [h.analog![0].modes[r.below(2)]];
        if (r.chance(0.2)) h.analog = [];
        if (r.chance(0.3)) { h.connectors![0].pins[1 + r.below(8)] = { name: 'NEW', use: 'Ground', direction: 'In' }; }
        if (r.chance(0.3)) for (const x of [...h.discretes!, ...h.analog!, ...h.connectors!]) x.configurable = [];
        if (r.chance(0.2) && h.discretes![0]) h.discretes![0].wires = [{ ...h.discretes![0].wires[0], id: `${h.discretes![0].id}-W3` }];
        if (r.chance(0.2) && !h.analog!.length && !h.discretes!.length) h.connectors = [];
      }, (d) => {
        for (const l of d.discreteLinks) if (r.chance(0.5)) l.sourceUse!.own = [{ field: 'Maximum current', value: '50 mA', reason: 'Set' }];
        for (const x of d.realizations.flatMap((y) => y.channels ?? [])) if (r.chance(0.5) && x.source.use) x.source.use.own = [{ field: 'errors.offset', value: { value: 9, unit: 'LSB', basis: 'measured' }, reason: 'Measured' }];
      });
      const devices = s.adcs.filter(() => r.chance(0.6));
      if (!devices.length) continue;
      const before = JSON.stringify(s.d);
      const first = go(s, {}, devices);
      const must = first.choices.filter((c) => c.required);
      expect(first.problems.length, `seed ${seed}`).toBe(must.length);
      if (must.length) { asked++; expect(first.design).toBe(s.d); expect(first.trial).toBeDefined(); }
      // Everything that is lost is kept as own data. A question can follow from an answer.
      let picks: Picks = {};
      let last = first;
      for (let i = 0; i < 5 && last.problems.length; i++) { picks = { ...picks, ...Object.fromEntries(last.choices.filter((c) => c.required).map((c) => [c.key, 'own'])) }; last = go(s, picks, devices); }
      expect(last.problems, `seed ${seed}`).toEqual([]);
      applied++;
      expect(JSON.stringify(s.d)).toBe(before);
      for (const id of s.adcs.filter((x) => !devices.includes(x))) expect(recordsOf(last.design, id), `seed ${seed}`).toBe(recordsOf(s.d, id));
      const kept = must.map((c) => c.key.slice(c.key.indexOf(':') + 1).split('/')[1]);
      const differs = wholeDiffers(wholeHardware(last.design), wholeHardware(s.d));
      for (const k of kept.filter((x) => x.startsWith('ICD-BUS'))) expect(differs, `seed ${seed}`).not.toContain(k);
      expect(hardwareFindings(last.design).filter((f) => f.rule === 'reference'), `seed ${seed}`).toEqual([]);
      for (const k of ['realizations', 'discreteLinks', 'connectors'] as const) expect(instanceShapeProblems(k, last.design[k]), `seed ${seed}`).toEqual([]);
    }
    expect(applied).toBeGreaterThan(150);
    expect(asked).toBeGreaterThan(50);
  });
});

describe('two revisions side by side', () => {
  it('say what differs in the hardware, and nothing where it is the same', () => {
    const s = next((h) => {
      Object.assign(h.connectors![0], { type: 'DA-15' });
      h.connectors![0].pins[5].name = '28V_IN';
      h.discretes![0].modes[0].rows[1][1] = '200 mA';
      h.discretes![0].configurable = ['Output'];
      h.discretes![0].wires[0].contact!.pin = '8';
      h.analog![0].modes = [h.analog![0].modes[0], { ...copy(h.analog![0].modes[1]), id: `${OUT}-M3`, name: '3 V' }];
      h.discretes!.push({ ...copy(h.discretes![0]), id: `${VALID}9`, name: 'Spare output' });
    });
    const [a, b] = s.d.interfaces[0].revisions;
    expect(compareRevisions(s.d, a, a).hardware).toEqual([]);
    expect(compareRevisions(s.d, a, b)).toEqual({ revisions: [], meaning: [], packing: [], hardware: [
      'A new discrete output Spare output at D1.',
      'Main connector: Type DE-9 becomes DA-15.', 'Main connector: Pin 5 28V, Power, In becomes 28V_IN, Power, In.',
      'Valid output: Maximum current 100 mA becomes 200 mA.', 'Valid output: contact J1-6 becomes J1-8.', 'Valid output: an LRU may now set "Output" for itself.', 'Valid output: an LRU may no longer set "Maximum current" for itself.',
      'Altitude output: the mode 5 V is gone.', 'Altitude output: a new mode 3 V.',
    ] });
  });
});
