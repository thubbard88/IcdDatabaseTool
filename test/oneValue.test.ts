// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { commitChanges, pendingChanges, withWords } from '../src/core/changes';
import { historyProblems, mergeProjects } from '../src/core/commits';
import { editHardwareUse } from '../src/core/designEdits';
import { changeId, conflictId } from '../src/core/diff';
import { editRecords } from '../src/core/editRecords';
import { editInterface } from '../src/core/instances/revisions';
import type { HardwareContent, HardwareUse, InstanceDesign, SharedAnalog } from '../src/core/instances/types';
import type { Project } from '../src/core/model/types';
import { setReleasePolicy } from '../src/core/releasePolicy';
import { setSourceNeed, type SourceNeedFields } from '../src/core/sourceNeeds';
import { designOfStored, kept } from '../src/core/stored/records';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { NARROW, OUT, sharedProject } from './instances/hardwareFixture';

/* Two people who change two halves of one statement are asked which of the two holds: nobody entered half of each (issues #406 and #408). */

const commit = (p: Project, author: string) => (pendingChanges(p).length ? commitChanges(p, pendingChanges(p).map(changeId), { author, message: `${author} did it`, date: '2026-05-06T07:08:09.000Z' }) : p);
const paths = (base: Project, a: Project, b: Project) => mergeProjects(base, a, b).conflicts.map((c) => c.path.join('/'));
/** What is left when every question gets this answer. */
const answered = (base: Project, a: Project, b: Project, side: 'local' | 'disk') => mergeProjects(base, a, b, Object.fromEntries(mergeProjects(base, a, b).conflicts.map((c) => [conflictId(c), side])));

describe('a need for sources', () => {
  const start = commit(redundantExample(), 'Start');
  const [signal, other] = start.signals.filter((s) => !s.retiredBy).map((s) => s.id);
  const receiver = start.devices[0].uid!;
  const put = (p: Project, f: Partial<SourceNeedFields>): Project => { const r = setSourceNeed(p, { signalId: signal, receiver, nominal: 3, minimum: 1, ...f }); if (r.refused !== undefined) throw new Error(r.refused); return r.project; };
  const base = commit(put(start, {}), 'Start');
  const ID = base.sourceNeeds![0].id;
  const cases: [string, Partial<SourceNeedFields>, Partial<SourceNeedFields>][] = [
    ['the number while nothing is lost, and the number after a loss', { nominal: 1 }, { minimum: 3 }],
    ['the numbers, and the kinds of loss', { nominal: 2, minimum: 2 }, { losses: ['lru'] }],
    ['buses of their own, and who makes the value itself', { separateBuses: true }, { own: [{ device: start.devices[1].uid!, reason: 'x' }] }],
  ];
  it.each(cases)('is one question where they changed %s', (_what, one, two) => {
    const [a, b] = [put(base, one), put(base, two)];
    expect(paths(base, a, b)).toEqual([`sourceNeeds/${ID}`]);
    expect(answered(base, a, b, 'local').merged.sourceNeeds).toEqual(a.sourceNeeds);
    expect(answered(base, a, b, 'disk').merged.sourceNeeds).toEqual(b.sourceNeeds);
  });
  it.each(cases)('is not mixed in a commit on top of another one either: %s', (_what, one, two) => {
    const [a, b] = [commit(put(base, one), 'Ann'), commit(put(base, two), 'Ben')];
    for (const side of ['local', 'disk'] as const) {
      const { merged } = answered(base, a, b, side);
      expect(merged.committed.sourceNeeds).toEqual(a.committed.sourceNeeds);
      expect(merged.sourceNeeds).toEqual((side === 'local' ? a : b).sourceNeeds);
      expect(historyProblems(merged)).toEqual([]);
    }
  });
  it('is said in words, with all of both', () => {
    const [a, b] = [put(base, { nominal: 1 }), put(base, { minimum: 3 })];
    const said = JSON.stringify(withWords(base, mergeProjects(base, a, b).conflicts[0], [a, b]).said);
    expect(said).toContain('nominal');
    expect(said).toContain('minimum');
  });
  it('is none where they changed two needs, or did the same', () => {
    const two = commit(put(base, { signalId: other }), 'Start');
    expect(paths(two, put(two, { nominal: 2 }), put(two, { signalId: other, nominal: 2 }))).toEqual([]);
    expect(paths(base, put(base, { nominal: 2 }), put(base, { nominal: 2 }))).toEqual([]);
  });
});

describe('what an LRU has for itself', () => {
  const at = 'realizations/ICD-PHY-0710/ICD-PHY-0710-A1/source';
  const use = (p: Project, f: (u: HardwareUse) => HardwareUse) => editHardwareUse(p, at, f);
  const offset = (value: number, reason: string) => ({ field: 'errors.offset', value: { value, unit: 'LSB', basis: 'measured' }, reason });
  const scaling = (elecHigh: number) => ({ field: 'scaling', value: { engLow: 0, engHigh: 50000, elecLow: 0, elecHigh }, reason: 'Set for this unit' });
  const base = commit(use(sharedProject().p, (u) => ({ ...u, own: [offset(9, 'Measured in May'), scaling(9)] })), 'Start');
  const own = (p: Project) => p.realizations.flatMap((r) => r.channels ?? [])[0].source.use!.own;
  it('is one question with its reason', () => {
    const [a, b] = [use(base, (u) => ({ ...u, own: [offset(7, 'Measured in May'), scaling(9)] })), use(base, (u) => ({ ...u, own: [offset(9, 'Read from the data sheet'), scaling(9)] }))];
    expect(paths(base, a, b)).toEqual(['realizations/ICD-PHY-0710/channels/ICD-PHY-0710-A1/source/use/own/errors.offset']);
    expect(own(answered(base, a, b, 'local').merged)).toEqual(own(a));
    expect(own(answered(base, a, b, 'disk').merged)).toEqual(own(b));
  });
  it('is one question with the mode that it was said for', () => {
    const [a, b] = [use(base, (u) => ({ ...u, mode: NARROW })), use(base, (u) => ({ ...u, own: [offset(7, 'Measured again'), scaling(9)] }))];
    expect(paths(base, a, b)).toEqual(['realizations/ICD-PHY-0710/channels/ICD-PHY-0710-A1/source/use']);
  });
  it('is combined where they changed two values of it', () => {
    const [a, b] = [use(base, (u) => ({ ...u, own: [offset(7, 'Measured again'), scaling(9)] })), use(base, (u) => ({ ...u, own: [offset(9, 'Measured in May'), scaling(8)] }))];
    const { merged, conflicts } = mergeProjects(base, a, b);
    expect(conflicts).toEqual([]);
    expect(own(merged)).toEqual([offset(7, 'Measured again'), scaling(8)]);
  });
});

describe('the hardware of a description', () => {
  const design = (q: Project): InstanceDesign => designOfStored(kept(q));
  const plain = sharedProject().p;
  const I = design(plain).interfaces[0];
  const edited = (q: Project, change: (h: HardwareContent) => void) => { const { project, result } = editRecords(q, (d, n) => editInterface(d, I.revisions[0].id, (c) => { change(c.hardware!); return c; }, n)); expect(result.problems.join()).toBe(''); return project; };
  const p = edited(plain, (h) => { h.connectors!.push({ ...structuredClone(h.connectors![0]), id: '', ref: 'J2', pins: {} }); });
  const hardware = (change: (h: HardwareContent) => void) => edited(p, change);
  type Mode = SharedAnalog['modes'][number];
  const mode = (change: (m: Mode) => void) => hardware((h) => change(h.analog![0].modes[0]));
  const inside = (a: Project, b: Project) => mergeProjects(p, a, b).conflicts.map((c) => c.path.slice(5).join('/'));
  const J1 = design(p).interfaces[0].revisions[0].hardware!.connectors![0].id;
  const [discrete] = design(p).interfaces[0].revisions[0].hardware!.discretes!;
  const M1 = `analog/${OUT}/modes/${OUT}-M1`;
  it.each<[string, Project, Project, string]>([
    ['one contact', hardware((h) => { h.connectors![0].pins[5].name = '28V_A'; }), hardware((h) => { h.connectors![0].pins[5].use = 'Spare'; }), `connectors/${J1}/pins/5`],
    ['the contact of a wire', hardware((h) => { h.discretes![0].wires[0].contact!.pin = '7'; }), hardware((h) => { h.discretes![0].wires[0].contact!.connector = h.connectors![1].id; }), `discretes/${discrete.id}/wires/${discrete.wires[0].id}/contact`],
    ['a range', mode((m) => { m.end.range!.low = -10; }), mode((m) => { m.end.range!.high = 8; }), `${M1}/end/range`],
    ['a figure and its unit', mode((m) => { m.end.errors!.offset!.value = 77; }), mode((m) => { m.end.errors!.offset!.unit = 'mV' as never; }), `${M1}/end/errors/offset`],
    ['a scaling', mode((m) => { m.scaling!.engHigh = 40000; }), mode((m) => { m.scaling!.elecHigh = 9; }), `${M1}/scaling`],
    ['volts or milliamperes, and a figure', mode((m) => { m.quantity = 'current'; }), mode((m) => { m.end.range!.high = 8; }), M1],
  ])('is one question for %s', (_what, a, b, path) => {
    expect(inside(a, b)).toEqual([path]);
    for (const [side, q] of [['local', a], ['disk', b]] as const) {
      const of = (x: Project) => path.split('/').reduce<any>((v, k) => (Array.isArray(v) ? v.find((y) => y.id === k) : v[k]), design(x).interfaces[0].revisions[0].hardware);
      expect(of(answered(p, a, b, side).merged)).toEqual(of(q));
    }
  });
  it('is combined where they changed two values of one part', () => {
    expect(inside(mode((m) => { m.end.range!.high = 8; }), mode((m) => { m.end.errors!.offset!.value = 77; }))).toEqual([]);
    expect(inside(hardware((h) => { h.connectors![0].pins[5].name = '28V_A'; }), hardware((h) => { h.connectors![0].pins[1].name = 'CAN_HIGH'; }))).toEqual([]);
  });
});

it('the second check goes with the rest of the release policy', () => {
  const base = setReleasePolicy(redundantExample(), 'integration');
  const strict = setReleasePolicy(base, 'controlled');
  const checked: Project = { ...base, releasePolicy: { ...(base.releasePolicy as object), number: 2, recheck: { version: '1.0.0', sha256: 'a'.repeat(64) } } };
  expect(paths(base, strict, checked)).toEqual(['releasePolicy']);
  expect(answered(base, strict, checked, 'disk').merged.releasePolicy).toEqual(checked.releasePolicy);
});
