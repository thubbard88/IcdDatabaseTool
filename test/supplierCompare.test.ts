import { describe, expect, it } from 'vitest';
import { compare, idsBefore, NEW, noDecisions, OUT, pointsAfter, type Decisions, type FileRow } from '../src/core/supplier/compare';
import { heldOn, type Cells, type Held } from '../src/core/supplier/held';
import { designOfStored, keptToShow } from '../src/core/stored/records';
import { takeAll, takenBack } from '../src/webview/lib/supplier/settle';
import { large } from './largeDescriptionFixture';

/** Matching and differences without a screen or a file (issue 407). */

const p = large(2);
const d = designOfStored(keptToShow(p));
const r = d.interfaces[0].revisions[0];
const ports = d.deviceTypes![0].ports;
const [tx1, , can] = ports;
const held = heldOn(p, d, r, tx1);
const label = (n: number) => (n + 1).toString(8).padStart(3, '0');
const row = (n: number, name: string, cells: Cells = {}, more: Partial<FileRow> = {}): FileRow =>
  ({ key: `r${n}`, n, id: '', name, doc: '', read: () => ({ cells, doubts: {}, notes: [] }), ...more });
const cellsAt = (n: number, more: Cells = {}): Cells => ({ label: label(n), first: '11', last: '28', scale: '0.5', rate: '20', ...more });
const all = () => Array.from({ length: 10 }, (_, i) => row(i + 2, `Sensor ${i} of group 0`, cellsAt(i)));
const by = (rows: FileRow[], x: Partial<Decisions> = {}, before?: Map<string, string>, of: Held[] = held) => compare(p, tx1, of, rows, { ...noDecisions(), scope: 'partial', ...x }, before);
const states = (c: ReturnType<typeof by>) => c.rows.map((x) => x.state);

describe('What a description sends through a port', () => {
  it('has each signal with its place, in the words of a table', () => {
    expect(held).toHaveLength(10);
    expect(held[3]).toMatchObject({ called: 'Sensor 3 of group 0', cells: { label: '004', first: '11', scale: '0.5', rate: '20', sdi: '00 = all receivers' }, doc: '', deviations: [] });
    expect(heldOn(p, d, r, can)[0].cells).toEqual({ address: '0x180', start: '0', width: '16', scale: '0.5', offset: '0', rate: '10' });
  });
});

describe('Matching', () => {
  it('finds no difference in the same table, in any order', () => {
    const c = by(all().reverse(), { scope: 'full' });
    expect(new Set(states(c))).toEqual(new Set(['same']));
    expect(c).toMatchObject({ open: 0, differs: false, gone: [] });
  });
  it('takes the ID before the name, and asks where they disagree', () => {
    const own = held[2].signal.id;
    const [known] = by([row(2, 'Sensor 2 of group 0', {}, { id: own })]).rows;
    expect(known).toMatchObject({ how: 'id', held: { key: held[2].key } });
    const c = by([row(2, 'Sensor 5 of group 0', {}, { id: own })]);
    expect(c.open).toBe(1);
    expect(c.rows[0].question!.options.map((o) => o.value)).toEqual([held[2].key, held[5].key, NEW, OUT]);
  });
  it('does not trust a number that is the ID of an unrelated signal here', () => {
    expect(by([row(2, 'Oil pressure', cellsAt(100), { id: held[2].signal.id })]).rows[0]).toMatchObject({ state: 'open', question: { text: expect.stringContaining('The name and the place are others') } });
  });
  it('follows the ID of the supplier through the workbook before, whatever else changed', () => {
    const before = idsBefore(held, [row(2, 'Sensor 1 of group 0', {}, { id: 'P-17' }), row(3, 'Sensor 2 of group 0', {}, { id: 'P-18' }), row(4, 'Sensor 3 of group 0', {}, { id: 'P-18' })]);
    expect([...before]).toEqual([['P-17', held[1].key]]);
    const c = by([row(9, 'Pitot probe', cellsAt(77), { id: 'P-17' })], {}, before);
    expect(c.rows[0]).toMatchObject({ how: 'before', state: 'open' });
    expect(c.rows[0].differences.map((x) => [x.field, x.is])).toEqual([['name', 'open'], ['label', 'open']]);
  });
  it('asks whether another name at the same place is a rename', () => {
    const c = by([row(2, 'Pitot probe', cellsAt(4))]);
    expect(c).toMatchObject({ open: 1, differs: false });
    const yes = by([row(2, 'Pitot probe', cellsAt(4))], { answers: { r2: held[4].key } });
    expect(yes.rows[0]).toMatchObject({ state: 'changed', how: 'person', differences: [{ field: 'name', before: 'Sensor 4 of group 0', after: 'Pitot probe', is: 'take' }] });
    expect(by([row(2, 'Pitot probe', cellsAt(4))], { answers: { r2: NEW } }).rows[0].state).toBe('new');
  });
  it('finds a signal by the name that the supplier gave it before', () => {
    const renamed = held.map((h, i) => (i === 4 ? { ...h, called: 'Pitot probe' } : h));
    expect(by([row(2, 'Pitot probe', cellsAt(4))], {}, undefined, renamed).rows[0]).toMatchObject({ how: 'name', state: 'same' });
  });
  it('counts rows that say the same once, and asks which of two that differ', () => {
    expect(states(by([all()[0], { ...all()[0], key: 'r9', n: 9 }]))).toEqual(['same', 'repeat']);
    const two = [all()[0], row(9, 'Sensor 0 of group 0', cellsAt(0, { rate: '50' }))];
    expect(by(two)).toMatchObject({ open: 2 });
    const c = by(two, { answers: { r2: OUT, r9: held[0].key } });
    expect(states(c)).toEqual(['out', 'open']);
    expect(states(by(two, { answers: { r2: OUT, r9: held[0].key }, keep: { [`${held[0].key} rate`]: null } }))).toEqual(['out', 'changed']);
    expect(by(two, { answers: { r2: held[0].key, r9: held[0].key } }).open).toBe(2);
  });
  it('shows a new row with the signals that it may be', () => {
    const [x] = by([row(2, 'Sensor 4 of cabin', cellsAt(90))]).rows;
    expect(x).toMatchObject({ state: 'open', fresh: true });
    expect(by([row(2, 'Sensor 4 of cabin', cellsAt(90))], { answers: { r2: NEW } }).rows[0].state).toBe('new');
    expect(x.maybe!.map((o) => o.value)).toContain(held[4].key);
  });
});

describe('Partial and full', () => {
  it('counts what a partial sheet does not list, and removes nothing', () => {
    expect(by(all().slice(0, 7))).toMatchObject({ unlisted: 3, gone: [], open: 0, differs: false });
  });
  it('asks for each signal that a full replacement does not list', () => {
    const c = by(all().slice(0, 8), { scope: 'full' });
    expect(c.gone.map((x) => x.is)).toEqual(['open', 'open']);
    const said = by(all().slice(0, 8), { scope: 'full', gone: { [held[8].key]: { how: 'remove', reason: '' }, [held[9].key]: { how: 'keep', reason: 'Still wired' } } });
    expect(said).toMatchObject({ open: 0, differs: true });
    expect(pointsAfter(held[9], [], said.gone[1])).toEqual(['Supplier does not list it, kept: Still wired']);
  });
  it('does not call a signal removed while a row that may be it waits', () => {
    const rows = all();
    rows[4] = row(6, 'Pitot probe', cellsAt(4));
    expect(by(rows, { scope: 'full' }).gone).toEqual([]);
  });
});

describe('Differences', () => {
  it('compares figures as numbers, labels in any form, and only what the file states', () => {
    expect(by([row(2, 'Sensor 3 of group 0', { label: '4', rate: '20.0', scale: '.5' })]).rows[0].state).toBe('same');
    expect(by([row(2, 'Sensor 3 of group 0', { label: '4', rate: '50', scale: '0.25' }, { doc: 'Filtered · 2 Hz' })]).rows[0].differences).toEqual([
      { field: 'scale', before: '0.5', after: '0.25', is: 'open' }, { field: 'rate', before: '20', after: '50', is: 'open' }, { field: 'doc', before: '', after: 'Filtered - 2 Hz', is: 'open' },
    ]);
  });
  it('decides nothing for the person: each changed value and each new row waits, and counts as one row', () => {
    const rows = [row(2, 'Sensor 3 of group 0', { label: '4', rate: '50', scale: '0.25' }), row(3, 'Oil pressure', cellsAt(90))];
    const c = by(rows);
    expect(c).toMatchObject({ open: 2, differs: false });
    const [rate, scale] = ['rate', 'scale'].map((x) => `${held[3].key} ${x}`);
    expect(by(rows, { keep: { [rate]: null } }).open).toBe(2);
    expect(by(rows, { keep: { [rate]: null, [scale]: 'Bus load' }, answers: { r3: NEW } })).toMatchObject({ open: 0, differs: true, rows: [{ state: 'changed' }, { state: 'new' }] });
  });
  it('gives one answer for all that are left, and takes only that one back', () => {
    const rows = [row(2, 'Sensor 3 of group 0', { label: '4', rate: '50', scale: '0.25' }), row(3, 'Oil pressure', cellsAt(90)), row(4, 'Fuel flow', cellsAt(91)), row(5, 'Sensor 5 of group 0', { rate: '50' }, { read: () => ({ cells: { rate: '50' }, doubts: {}, notes: [], unit: 'm/s' }) })];
    const rate = `${held[3].key} rate`;
    const before = { ...noDecisions(), scope: 'partial' as const, keep: { [rate]: 'Bus load' } };
    const after = takeAll(before, by(rows, before));
    // What was answered stays, and a unit is never taken.
    expect(after.keep).toEqual({ [rate]: 'Bus load', [`${held[3].key} scale`]: null, [`${held[5].key} rate`]: null });
    expect(after.answers).toEqual({ r3: NEW, r4: NEW });
    expect(by(rows, after).open).toBe(1);
    const later = { ...after, answers: { ...after.answers, r4: OUT } };
    expect(takenBack(later, before, after)).toEqual({ ...before, answers: { r4: OUT } });
    expect(takenBack(before, before, after)).toBe(before);
  });
  it('keeps a value only with a reason, and knows the deviation again', () => {
    const rows = [row(2, 'Sensor 0 of group 0', cellsAt(0, { rate: '50' }))];
    const key = `${held[0].key} rate`;
    expect(by(rows, { keep: { [key]: ' ' } })).toMatchObject({ open: 1 });
    const c = by(rows, { keep: { [key]: 'Bus load' } });
    expect(c).toMatchObject({ open: 0, differs: true, rows: [{ state: 'kept' }] });
    const points = pointsAfter(held[0], c.rows[0].differences);
    expect(points).toEqual(['Supplier states rate 50, kept 20: Bus load']);
    const after = [{ ...held[0], deviations: points }];
    expect(by(rows, {}, undefined, after)).toMatchObject({ differs: false, open: 0, rows: [{ state: 'kept', differences: [{ earlier: true, reason: 'Bus load' }] }] });
    // Another figure of the supplier is a new question, and the old sentence goes.
    const next = by([row(2, 'Sensor 0 of group 0', cellsAt(0, { rate: '25' }))], {}, undefined, after);
    expect(next.rows[0].differences.map((x) => [x.field, x.is])).toEqual([['rate', 'open'], ['deviation', 'take']]);
    expect(pointsAfter(after[0], next.rows[0].differences)).toEqual([]);
  });
  it('never takes another unit, and a cell that cannot be read has to be settled', () => {
    const file = (x: object): FileRow => row(2, 'Sensor 0 of group 0', {}, { read: () => ({ cells: { scale: '0.1' }, doubts: {}, notes: [], ...x }) });
    expect(by([file({ unit: 'm/s' })])).toMatchObject({ open: 1, rows: [{ differences: [{ field: 'unit', before: 'kt', after: 'm/s', is: 'open' }] }] });
    expect(by([file({ doubts: { first: 'Enter the first bit.' } })]).rows[0].differences[0]).toMatchObject({ field: 'first', is: 'open', cannot: 'Enter the first bit.' });
  });
});
