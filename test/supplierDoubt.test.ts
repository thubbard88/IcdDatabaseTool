import { describe, expect, it } from 'vitest';
import { asProject } from '../src/core/instances/sharedEdit';
import type { InstanceDesign } from '../src/core/instances/types';
import type { PortType } from '../src/core/model/types';
import { readFile } from '../src/core/sheets/files';
import { designOfStored, keptToShow } from '../src/core/stored/records';
import { compare, idsBefore, NEW, noDecisions, OUT, type Decisions, type FileRow } from '../src/core/supplier/compare';
import { heldOn, type Cells, type Held } from '../src/core/supplier/held';
import type { Source } from '../src/core/supplier/source';
import { makeDraft } from '../src/webview/lib/supplier/draft';
import { changesToo, leftBehind } from '../src/webview/lib/supplier/ports';
import { oneUnit } from '../src/webview/lib/descriptions/table/paste';
import { likelySheet, readSheet } from '../src/webview/lib/supplier/read';
import { giver } from './instances/fixtures';
import { large } from './largeDescriptionFixture';
import { fuel, takingAll } from './supplierFixture';

/** Matches and values that look certain and are not: each of them put a wrong encoding into a draft, or left one out, without a word (issue 407). */

const source: Source = { document: '', revision: '', file: 'x.csv', sheet: 'x', sum: 'a'.repeat(64), date: '2026-12-27' };
const f = fuel(4);
const can = f.design();
const words = designOfStored(keptToShow(large(2)));

async function look(d: InstanceDesign, text: string, x: Partial<Decisions> = {}, port: PortType = d.deviceTypes![0].ports[0], change: (h: Held[]) => Held[] = (h) => h) {
  const grid = (await readFile('x.csv', new TextEncoder().encode(text))).grids[0];
  const project = asProject(d);
  const r = d.interfaces[0].revisions.at(-1)!;
  const held = change(heldOn(project, d, r, port));
  const read = readSheet(grid, port, {}, undefined, held)!;
  const comparison = takingAll((y) => compare(project, port, held, read.rows, y), { ...noDecisions(), scope: 'partial', ...x });
  return { read, held, comparison, draft: () => makeDraft(d, { project, revisionId: r.id, type: d.deviceTypes![0], port, held, comparison, output: held[0].output, bytes: '8', source }, giver(9000)) };
}
const CAN = 'Parameter ID,Signal name,CAN ID,Start bit,Length (bits),Scale,Offset,Unit,Rate (Hz)';
const probe = (n: number, x: Partial<Record<'id' | 'name' | 'can' | 'start' | 'length' | 'scale' | 'offset' | 'unit' | 'rate', string | number>> = {}) => { const l = { ...f.lines[n], ...x }; return [l.id, l.name, l.can, l.start, l.length, l.scale, l.offset, l.unit, l.rate].join(','); };

const p = large(2);
const tx1 = words.deviceTypes![0].ports[0];
const held = heldOn(p, words, words.interfaces[0].revisions[0], tx1);
const row = (n: number, name: string, cells: Cells = {}, more: Partial<FileRow> = {}): FileRow => ({ key: `r${n}`, n, id: '', name, doc: '', read: () => ({ cells, doubts: {}, notes: [] }), ...more });
const by = (rows: FileRow[], x: Partial<Decisions> = {}, before?: Map<string, string>, of: Held[] = held) => takingAll((y) => compare(p, tx1, of, rows, y, before), { ...noDecisions(), scope: 'partial', ...x });
const at = (n: number, more: Cells = {}): Cells => ({ label: (n + 1).toString(8).padStart(3, '0'), first: '11', last: '28', scale: '0.5', rate: '20', ...more });

describe('A match that is not certain', () => {
  it('is asked about where one name is that of two signals', () => {
    // The supplier calls signal 1 as the project calls signal 5.
    const of = held.map((h, i) => (i === 1 ? { ...h, called: 'Sensor 5 of group 0' } : h));
    const [x] = by([row(2, 'Sensor 5 of group 0', { label: '002', scale: '0.25' })], {}, undefined, of).rows;
    expect(x.state).toBe('open');
    expect(x.question!.options.map((o) => o.value)).toEqual([held[1].key, held[5].key, NEW, OUT]);
    // With the same label and bits it is certain.
    expect(by([row(2, 'Sensor 5 of group 0', at(5))], {}, undefined, of).rows[0]).toMatchObject({ how: 'name', held: { key: held[5].key } });
  });
  it('is asked about where the supplier calls the signal something else by now', () => {
    const of = held.map((h, i) => (i === 1 ? { ...h, called: 'Pitot probe' } : h));
    expect(by([row(2, 'Sensor 1 of group 0', at(40))], {}, undefined, of).rows[0]).toMatchObject({ state: 'open' });
    expect(by([row(2, 'Sensor 1 of group 0', at(1, { scale: '1' }))], {}, undefined, of).rows[0].state).toBe('changed');
  });
  it('is asked about where only a running number leads to it', () => {
    const before = idsBefore(held, [row(2, 'Sensor 1 of group 0', {}, { id: '3' })]);
    expect(by([row(9, 'Oil pressure', at(77), { id: '3' })], {}, before).rows[0]).toMatchObject({ state: 'open' });
    expect(by([row(9, 'Oil pressure', at(1), { id: '3' })], {}, before).rows[0]).toMatchObject({ how: 'before' });
  });
  it('is asked about where the name has another supplier ID and another place than before', () => {
    const before = idsBefore(held, [row(2, 'Sensor 1 of group 0', {}, { id: 'P-17' })]);
    expect(by([row(9, 'Sensor 1 of group 0', at(77), { id: 'P-90' })], {}, before).rows[0]).toMatchObject({ state: 'open' });
    expect(by([row(9, 'Sensor 1 of group 0', at(1), { id: 'P-90' })], {}, before).rows[0]).toMatchObject({ how: 'name' });
  });
  it('is not made by an ID that is in the workbook before twice, whichever row comes first', () => {
    expect([...idsBefore(held, [row(2, 'Nobody knows it', {}, { id: 'P-18' }), row(3, 'Sensor 3 of group 0', {}, { id: 'P-18' })])]).toEqual([]);
  });
  it('is not made by the number in a library package alone', () => {
    const of = held.map((h, i) => (i === 1 ? { ...h, signal: { ...h.signal, libraryIds: ['acme/SIG-7'] } } : h));
    expect(by([row(2, 'Oil pressure', at(77), { id: 'SIG-7' })], {}, undefined, of).rows[0].state).toBe('open');
    expect(by([row(2, 'Oil pressure', at(77), { id: 'acme/SIG-7' })], {}, undefined, of).rows[0].how).toBe('id');
  });
  it('can be taken back where an ID made it', () => {
    const before = idsBefore(held, [row(2, 'Sensor 1 of group 0', {}, { id: 'P-17' })]);
    const rows = [row(9, 'Oil pressure', at(77), { id: 'P-17' })];
    const [x] = by(rows, {}, before).rows;
    expect(x).toMatchObject({ how: 'before', state: 'changed' });
    expect(x.instead!.map((o) => o.value)).toEqual([held[1].key, NEW, OUT]);
    expect(by(rows, { answers: { r9: NEW } }, before).rows[0]).toMatchObject({ state: 'new', instead: x.instead });
  });
  it('does not drop a second row for having another name or ID', () => {
    const of = held.map((h, i) => (i === 1 ? { ...h, called: 'Pitot probe' } : h));
    expect(by([row(2, 'Pitot probe', at(1)), row(3, 'Sensor 1 of group 0', at(1))], {}, undefined, of).open).toBe(2);
    expect(by([row(2, 'Sensor 1 of group 0', at(1), { id: 'A' }), row(3, 'Sensor 1 of group 0', at(1), { id: 'B' })]).open).toBe(2);
  });
  it('follows two names that changed places', async () => {
    const { comparison, draft, held: was } = await look(can, [CAN, probe(0, { name: 'Probe 1 of tank 0' }), probe(1, { name: 'Probe 0 of tank 0' })].join('\n'));
    expect(comparison.rows.map((r) => r.differences.map((d) => [d.field, d.before, d.after]))).toEqual([[['start', '16', '0']], [['start', '0', '16']]]);
    const made = draft();
    expect(made.problems).toEqual([]);
    const now = heldOn(asProject(made.design), made.design, made.design.interfaces[0].revisions[1], made.design.deviceTypes![0].ports[0]);
    expect([0, 1].map((n) => now.find((h) => h.key === was[n].key)!.cells.start)).toEqual(['16', '0']);
  });
  it('follows two labels that changed places', async () => {
    const { draft, held: was } = await look(words, ['Label,Parameter,Rate (Hz)', '002,Sensor 0 of group 0,20', '1,sensor 1 OF  group 0,20'].join('\n'));
    const d = draft();
    expect(d.problems).toEqual([]);
    const now = heldOn(asProject(d.design), d.design, d.design.interfaces[0].revisions.at(-1)!, tx1);
    expect([0, 1].map((n) => now.find((h) => h.key === was[n].key)!.cells.label)).toEqual(['002', '001']);
  });
});

describe('A value that is not what it looks like', () => {
  it.each([['mW', 'MW'], ['mV', 'MV'], ['mHz', 'MHz'], ['Mbar', 'mbar'], ['ft', 'm'], ['g', 'G']])('keeps %s and %s apart', (a, b) => {
    expect(oneUnit(a, b)).toBe(false);
    expect(oneUnit(b, a)).toBe(false);
  });
  it.each([['KTS', 'kt'], ['Knots', 'kt'], ['DEG', 'deg'], ['Degrees', 'deg'], ['Feet', 'feet'], ['HZ', 'Hz'], ['Percent', '%'], ['deg C', '°C'], ['MW', 'MW']])('takes %s and %s for one', (a, b) => {
    expect(oneUnit(a, b)).toBe(true);
  });
  it('has no scale or offset taken in another unit, and says which they are', async () => {
    const { comparison } = await look(can, [CAN, probe(0, { unit: 'lb', scale: '1.1', offset: '5' })].join('\n'));
    const [x] = comparison.rows;
    expect(x.differences.map((d) => d.field)).toEqual(['unit']);
    expect(x.read.notes.join(' ')).toContain('Not compared, as it is in lb: scale 1.1, offset 5.');
  });
  it('says the unit that a signal without one has in the sheet', async () => {
    const d = structuredClone(can);
    delete d.signals.find((s) => s.name === '[Probe 0 of tank 0]')!.unit;
    expect((await look(d, [CAN, probe(0)].join('\n'))).comparison.rows[0].read.notes.join(' ')).toContain('The sheet has the unit kg. The signal has none.');
  });
  it('counts the bits as the rows that are known do', async () => {
    // No signal of this partial sheet begins at bit 0, so its lowest bit is 1 less than nothing says.
    const d = structuredClone(can);
    const layout = d.definitions[0].revisions[0].encodings[0].frames[0].layout!;
    for (const x of layout.fields) { x.start += 1; x.len = 15; }
    layout.fields.splice(3);
    const sheet = [CAN, probe(0, { start: 1, length: 15 }), probe(1, { start: 17, length: 15 })].join('\n');
    const { read, comparison } = await look(d, sheet);
    expect(read.from).toBe(0);
    expect(comparison.rows.map((r) => r.state)).toEqual(['same', 'same']);
  });
  it('asks where the length of a word may count the sign', async () => {
    const sheet = ['Label,Parameter,Data bits,Rate (Hz)', '001,Sensor 0 of group 0,19,20', '002,Sensor 1 of group 0,18,20', '003,Sensor 2 of group 0,16,20'].join('\n');
    const { comparison } = await look(words, sheet);
    expect(comparison.rows.map((r) => r.state)).toEqual(['open', 'same', 'changed']);
    expect(comparison.rows[0].differences[0]).toMatchObject({ field: 'first', cannot: expect.stringContaining('sign') });
  });
  it('finds a flag again that a sheet gives a scale of 1 and an offset of 0', async () => {
    const d = structuredClone(can);
    const s = d.signals.find((x) => x.name === '[Probe 3 of tank 0]')!;
    s.type = 'bool';
    for (const k of ['unit', 'min', 'max', 'range', 'resolution'] as const) delete s[k];
    const field = d.definitions[0].revisions[0].encodings[0].frames[0].layout!.fields[3];
    field.len = 1;
    field.code = { name: 'probe_3', unit: '', value: 'bool', raw: 'u8' } as unknown as typeof field.code;
    expect((await look(d, [CAN, probe(3, { length: 1, scale: 1, unit: '' })].join('\n'))).comparison.rows[0]).toMatchObject({ state: 'same' });
    expect((await look(d, [CAN, probe(3, { length: 1, scale: '0.5', unit: '' })].join('\n'))).comparison.rows[0]).toMatchObject({ state: 'open' });
  });
  it('refuses a figure that can be read in two ways', async () => {
    const made = (await look(can, [CAN.replaceAll(',', ';'), probe(0, { scale: '1.000' }).replaceAll(',', ';').replace('1.000', '1,000')].join('\n'))).draft();
    expect(made.wrong).toHaveLength(1);
  });
  it('takes one rate that is written in two ways as one', async () => {
    const made = (await look(can, [CAN, ...[0, 1, 2, 3].map((n) => probe(n, { rate: n % 2 ? '20' : '20.0' }))].join('\n'))).draft();
    expect(made.problems).toEqual([]);
  });
  it('compares a period in ms with the rate', async () => {
    const { comparison } = await look(can, [CAN.replace('Rate (Hz)', 'Period (ms)'), probe(0, { rate: 100 }), probe(5, { rate: 50 })].join('\n'));
    expect(comparison.rows.map((r) => r.differences.map((d) => d.after))).toEqual([[], ['20']]);
  });
  it('does not leave half a frame behind where cells of a merged ID are empty', async () => {
    const made = (await look(can, [CAN, probe(0, { can: '0x2000' }), ...[1, 2, 3].map((n) => probe(n, { can: '' }))].join('\n'))).draft();
    expect(made.wrong.map((w) => w.text)).toEqual(Array(3).fill(expect.stringContaining('no ID in the sheet')));
  });
});

describe('What a sheet does not say', () => {
  it('is told where a partial sheet moves one signal out of its frame', async () => {
    const { comparison, held: was } = await look(can, [CAN, probe(0, { can: '0x2000' })].join('\n'));
    expect(leftBehind(comparison, was)).toEqual(['[Probe 0 of tank 0]']);
    const all = await look(can, [CAN, ...[0, 1, 2, 3].map((n) => probe(n, { can: '0x2000' }))].join('\n'));
    expect(leftBehind(all.comparison, all.held)).toEqual([]);
    expect(changesToo(can.interfaces[0].revisions[0], can.deviceTypes![0].ports, can.deviceTypes![0].ports[0], comparison, was)).toEqual([]);
  });
  it('is not taken from a hidden sheet while another can be meant', async () => {
    const grids = await Promise.all([[0, 1, 2, 3], [0, 1]].map(async (ns) => (await readFile('x.csv', new TextEncoder().encode([CAN, ...ns.map((n) => probe(n))].join('\n')))).grids[0]));
    const port = can.deviceTypes![0].ports[0];
    expect(likelySheet(grids, port, [])).toBe(0);
    expect(likelySheet([{ ...grids[0], hidden: true }, grids[1]], port, [])).toBe(1);
    expect(likelySheet([{ ...grids[0], hidden: true }], port, [])).toBe(0);
  });
});

describe('Rows that are not compared', () => {
  it('are named where they say something and have no name', async () => {
    const { read } = await look(can, [CAN, probe(0), probe(1, { name: '' }), 'Tank 1,,,,,,,,'].join('\n'));
    expect(read.nameless).toEqual([3]);
    // A heading in the column of the IDs does not move the cells of the rows below it.
    const { comparison } = await look(can, [CAN, 'Tank 0,,,,,,,,', probe(0), 'Tank 1,,,,,,,,', probe(5), probe(6)].join('\n'));
    expect(comparison.rows.map((r) => r.state)).toEqual(['same', 'same', 'same']);
  });
});
