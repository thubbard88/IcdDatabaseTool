import { describe, expect, it } from 'vitest';
import { designOfStored, kept } from '../src/storage/records';
import { DEFAULT_CODEC } from '../src/webview/lib/codec/cCodec';
import { decodeModel, encodeModel, type Values } from '../src/webview/lib/codec/vectors';
import { wireFrames } from '../src/webview/lib/codec/wireFrames';
import { benchBus, type Place } from '../src/webview/lib/descriptions/entry';
import { countsFrom, figure, pastedRows, readPaste } from '../src/webview/lib/descriptions/table/paste';
import { enterRows, fill, fromOtherPorts, type Cells, type TableRow, type TableSettings } from '../src/webview/lib/descriptions/table/rows';
import { projectWith } from '../src/webview/lib/editRecords';
import { saveType } from '../src/webview/lib/interfaces';
import { trialIds } from '../src/webview/lib/instances/sharedEdit';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import { emptyProject } from '../src/webview/model/empty';
import type { DeviceType, Frame, Project } from '../src/webview/model/types';

/* What the table of a port proposes is right on the wire, and what is pasted is never replaced by a proposal (#370). */

const TYPE: DeviceType = { id: 'T-1', name: 'Air data computer', ports: [{ id: 'CAN1', protocol: 'CAN', direction: 'Transmit' }, { id: 'A1', protocol: 'ARINC 429', direction: 'Transmit' }] };
const settings: TableSettings = { bytes: '8', byteOrder: 'little', message: { output: '', name: 'Air_data', subsystem: '+', newSubsystem: 'Air' } };
const all = () => true;
const start = () => { const p = saveType(emptyProject(), TYPE); return { p, d: designOfStored(kept(p)) }; };
const place = (id: string, revisionId?: string): Place => ({ type: TYPE, port: TYPE.ports.find((x) => x.id === id)!, ...(revisionId ? { revisionId } : {}) });
const make = (p: Project, d: InstanceDesign, at: Place, rows: TableRow[], typed: Record<string, Cells> = {}, more: Partial<TableSettings> = {}) => {
  const filled = fill(p, d, at, rows, typed, all);
  return { cells: filled.map((x) => x.cells), ...enterRows(p, d, at, rows, filled, { ...settings, ...more }, all, trialIds()) };
};
const paste = (id: string, text: string, typed?: Record<string, Cells>, from?: 0 | 1, more?: Partial<TableSettings>) => {
  const { p, d } = start();
  const read = readPaste(text, id === 'A1');
  const rows = pastedRows(p, read, [], '', from);
  return { p, read, rows, ...make(p, d, place(id), rows, typed, more) };
};

/** The words or frames that were made, as the codec has them. */
function wire(p: Project, d: InstanceDesign, id: string) {
  const bus = { ...benchBus(place(id).port), ...(id === 'A1' ? { settings: [['Parity', 'Odd'] as [string, string]] } : {}) };
  const m = d.definitions[0].revisions.at(-1)!;
  const e = m.encodings.find((x) => x.name === bus.protocol)!;
  const q: Project = { ...emptyProject(), signals: d.signals, buses: [bus], messages: [{ id: 'M', name: m.name, subsystemId: '', signalIds: m.signalIds, requirements: [] }], realizations: [{ id: 'R', messageId: 'M', bus: bus.name, title: '', frames: e.frames as Frame[] }] };
  const got = wireFrames(q, bus.name);
  expect(got.refused).toEqual([]);
  return got.frames;
}
/** Every number at both ends of its range, every flag set and clear, there and back. */
function roundTrip(d: InstanceDesign, id: string) {
  const frames = wire(emptyProject(), d, id);
  expect(frames.length).toBeGreaterThan(0);
  for (const f of frames) {
    const bits = f.fields.flatMap((x) => x.bits);
    expect(new Set(bits).size, `${f.name} overlaps`).toBe(bits.length);
    if (id === 'CAN1') expect(f.bytes).toBeLessThanOrEqual(8);
    for (const end of ['min', 'max'] as const) {
      const values: Values = Object.fromEntries(f.fields.map((x) => {
        if (x.name === 'sdi' || x.name === 'ssm') return [x.name, end === 'max' ? 3n : 0n];
        const s = d.signals.find((y) => y.name.toLowerCase().replace(/[[\]]/g, '').replace(/ /g, '_') === x.name)!;
        expect(s, x.name).toBeTruthy();
        const n = s.type === 'bool' ? end === 'max' : s.type === 'enum' ? BigInt(end === 'min' ? 0 : s.enumValues!.at(-1)!.value) : x.value.kind === 'real' ? s[end]! : BigInt(s[end]!);
        return [x.name, n];
      }));
      const sent = encodeModel(f, values, DEFAULT_CODEC);
      expect(sent.status, `${f.name} ${end}`).toBe('OK');
      const got = decodeModel(f, sent.data!, DEFAULT_CODEC);
      expect(got.status, `${f.name} ${end}`).toBe('OK');
      for (const x of f.fields) if (typeof values[x.name] === 'number') expect(Math.abs((got.values![x.name] as number) - (values[x.name] as number))).toBeLessThanOrEqual(x.scale / 2 + 1e-3); else expect(got.values![x.name]).toBe(values[x.name]);
    }
  }
}

const SIGNALS = 'Name\tType\tMin\tMax\tScale\tValues\tRate\tID\nAltitude\tfloat\t-2000\t60000\t1\t\t20\t0x100\nHeading\tfloat\t-180\t180\t0.01\t\t20\t0x100\nCount\tuint\t0\t1000\t1\t\t20\t0x100\nValid\tbool\t\t\t\t\t20\t0x101\nMode\tenum\t\t\t\t0=OFF, 1=ON, 5=TEST\t20\t0x101\nTemp\tfloat\t-40\t215\t1\t\t20\t0x101\nEdge\tfloat\t-128\t128\t1\t\t20\t0x101\nPercent\tfloat\t0\t100\t0.5\t\t20\t0x102\n';

describe('what is proposed, on the wire', () => {
  it('CAN frames hold both ends of every range, and give them back', () => {
    const got = paste('CAN1', SIGNALS);
    expect(got.problems).toEqual({});
    expect(got.cells.map((c) => [c.start, c.width])).toEqual([['0', '32'], ['32', '16'], ['48', '16'], ['0', '1'], ['1', '3'], ['4', '16'], ['20', '16'], ['0', '8']]);
    roundTrip(got.result.design, 'CAN1');
  });

  it('the same on ARINC 429 from CAN, and on CAN from ARINC 429', () => {
    const can = paste('CAN1', SIGNALS);
    const cross = (d0: InstanceDesign, p0: Project, id: string, col: 'label' | 'address', name: (i: number) => string) => {
      const p = projectWith(p0, d0), d = designOfStored(kept(p));
      const r = d.interfaces[0].revisions[0];
      const rows = fromOtherPorts(p, d, r, place(id).port);
      expect(rows).toHaveLength(8);
      const made = make(p, d, place(id, r.id), rows, Object.fromEntries(rows.map((x, i) => [x.key, { [col]: name(i) }])));
      expect(made.problems).toEqual({});
      roundTrip(made.result.design, id);
    };
    cross(can.result.design, can.p, 'A1', 'label', (i) => (0o201 + i).toString(8));
    const words = paste('A1', SIGNALS.replace('ID', 'Label').replace(/0x10\d/g, (_, i) => (0o201 + (i % 100)).toString(8)).split('\n').map((x, i) => (i ? x.replace(/\d+$/, (0o300 + i).toString(8)) : x)).join('\n'));
    expect(words.problems).toEqual({});
    roundTrip(words.result.design, 'A1');
    cross(words.result.design, words.p, 'CAN1', 'address', (i) => `0x20${Math.floor(i / 2)}`);
  });

  it('offsets are kept, and nothing is put beyond 8 bytes of CAN', () => {
    const text = 'ID\tName\tMin\tMax\tScale\tOffset\tRate\n0x100\tTemp\t-40\t215\t1\t-40\t10';
    const got = paste('CAN1', text);
    expect(got.problems).toEqual({});
    expect(got.cells[0].width).toBe('8');
    roundTrip(got.result.design, 'CAN1');
    const long = paste('CAN1', `ID\tName\tMin\tMax\tScale\tRate\n${['A1', 'B1', 'C1'].map((n) => `0x100\t${n}\t0\t4000000000\t1\t10`).join('\n')}`);
    expect(Object.keys(long.problems)).toEqual(['paste c1']);
    expect(paste('CAN1', text, {}, 0, { bytes: '12' }).result.problems).not.toEqual([]);
  });
});

const HEAD = 'Label\tName\tSDI\tSSM\tBits\tScale\tRange\tRate (Hz)\tUnit\n';
const word = (row: string) => { const x = paste('A1', HEAD + row); return { cells: x.cells[0], problems: Object.values(x.problems)[0] ?? {}, note: x.rows[0].note }; };

describe('a pasted figure is kept or marked, never replaced', () => {
  it('SDI and SSM', () => {
    expect(word('203\tAlt\t01\t11\t14-28\t1\t0 to 100\t20\tft')).toMatchObject({ cells: { sdi: '01 = unit 1', ssm: '11 = normal operation' }, problems: {} });
    // A spreadsheet drops the 0 of 01.
    expect(word('203\tAlt\t1\t3\t14-28\t1\t0 to 100\t20\tft').cells).toMatchObject({ sdi: '01 = unit 1', ssm: '11 = normal operation' });
    expect(word('203\tAlt\t10 - Right\t00\t14-28\t1\t0 to 100\t20\tft').cells).toMatchObject({ sdi: '10 = Right', ssm: '00 = failure warning' });
    expect(word('203\tAlt\tany\tBNR\t14-28\t1\t0 to 100\t20\tft')).toMatchObject({ cells: { sdi: 'any', ssm: 'BNR' }, problems: { sdi: /two bits/, ssm: /two bits/ } });
    const merged = paste('A1', `${HEAD}203\tAlt\t01\t11\t14-28\t1\t0 to 100\t20\tft\n204\tSpeed\t\t\t14-28\t1\t0 to 100\t\tkt`);
    expect(merged.problems['paste speed']).toMatchObject({ sdi: 'Empty in the pasted table.', ssm: 'Empty in the pasted table.', rate: 'Empty in the pasted table.' });
  });

  it('SDI and SSM of flags that share a word are read once', () => {
    const rows = 'Label\tName\tType\tSDI\tSSM\tBit\tRate\n271\tHeater\tbool\t01\t00\t11\t10\n271\tTest\tbool\t01\t00\t12\t10';
    expect(paste('A1', rows).problems).toEqual({});
    expect(Object.keys(paste('A1', rows.replace('Test\tbool\t01', 'Test\tbool\t10')).problems)).toEqual(['paste test']);
  });

  it('numbers, with decimal comma, exponent or unit', () => {
    expect(['0.25 ft', '0,25', '12,5', '1e-3', '-2.5', '−7', '+3', '1,234.5', '.5'].map((x) => figure(x)?.n)).toEqual(['0.25', '0.25', '12.5', '0.001', '-2.5', '-7', '3', '1234.5', '.5']);
    expect(['60,000', '1/32', '2^-5', '1 000', '0x10', '0x1', '10-20', '≥5', 'TBD'].map(figure)).toEqual(Array(9).fill(undefined));
    for (const x of ['60,000', '1/32', '2^-5', 'TBD']) expect(word(`203\tAlt\t00\t11\t14-28\t${x}\t0 to 100\t20\tft`)).toMatchObject({ cells: { scale: x }, problems: { scale: expect.any(String) } });
    expect(word('203\tAlt\t00\t11\t14-28\t1\t−100…100 ft\t20\tft').cells).toMatchObject({ min: '-100', max: '100' });
    expect(word('203\tAlt\t00\t11\t14-28\t1\t-180° / +180°\t20\tdeg').cells).toMatchObject({ min: '-180', max: '180' });
    expect(word('203\tAlt\t00\t11\t14-28\t1\t0 up\t20\tft').problems.min).toBeTruthy();
    expect(word('203\tAlt\t00\t11\t14-28\t0.25 m\t0 to 100\t20\tft').problems.scale).toBe('The table has m, the signal ft.');
  });

  it('rates and periods in the unit they are in', () => {
    const rate = (head: string, x: string) => paste('A1', `Label\tName\tMin\tMax\tScale\t${head}\n203\tAlt\t0\t100\t1\t${x}`);
    expect([['Rate', '20 ms'], ['Period (ms)', '50'], ['Period (s)', '0.05'], ['Period', '0.1 s'], ['Rate', '12,5 Hz']].map(([h, x]) => rate(h, x).cells[0].rate)).toEqual(['50', '20', '20', '10', '12.5']);
    for (const x of ['async', '10-20', '0']) expect(rate('Period (ms)', x)).toMatchObject({ cells: [{ rate: x }], problems: { 'paste alt': { rate: 'Enter the rate in Hz.' } } });
  });

  it('bits of a word, in either order, and counted from 1 or 0', () => {
    for (const x of ['14-28', '28-14', '14-29', 'bits 14 to 28']) expect(word(`203\tAlt\t00\t11\t${x}\t1\t0 to 100\t20\tft`)).toMatchObject({ cells: { first: '14' }, problems: {} });
    expect(word('203\tAlt\t00\t11\t14-20\t1\t0 to 100\t20\tft').problems.first).toMatch(/ends the value at bit 20/);
    // Counted from 0, the same bits are 13 to 27.
    expect(word('203\tAlt\t00\t11\t13-27\t1\t0 to 100\t20\tft')).toMatchObject({ cells: { first: '14' }, problems: {} });
    const ends = paste('A1', 'Label\tName\tMSB\tLSB\tResolution\tRange\tRate\n203\tAlt\t28\t14\t1\t0 to 1000\t10');
    expect(ends).toMatchObject({ problems: {}, cells: [{ first: '14', scale: '1' }] });
    const wide = paste('A1', 'Label\tName\tBits\tSig bits\tResolution\tRange\tRate\n203\tAlt\t11-28\t15\t1\t0 to 1000\t10');
    expect(wide.problems['paste alt'].first).toBe('15 data bits begin at bit 14, and the table says 11.');
  });

  it('labels in octal, whatever the table has them in', () => {
    const label = (head: string, x: string) => paste('A1', `${head}\tName\tMin\tMax\tScale\tRate\n${x}\tAlt\t0\t100\t1\t10`);
    expect([['Label', '0o203'], ['Label (octal)', '203'], ['Label (hex)', '43'], ['Label (dec)', '131']].map(([h, x]) => label(h, x).cells[0].label)).toEqual(['203', '203', '103', '203']);
    expect(label('Label', '289').problems['paste alt'].label).toBeTruthy();
  });

  it('IDs and places of a frame', () => {
    const can = (head: string, row: string, from?: 0 | 1) => paste('CAN1', `${head}\tSignal\tRange\tScale\tRate\n${row}\tA1\t0 to 100\t1\t10`, {}, from);
    expect(can('CAN ID\tStart bit\tLength', '0x100\t16\t16')).toMatchObject({ cells: [{ address: '0x100', start: '16', width: '16' }], problems: {} });
    expect(can('CAN ID\tBits', '0x100\t23-8').cells[0]).toMatchObject({ start: '8', width: '16' });
    expect(can('CAN ID (hex)\tStart bit\tLength (bytes)', '100\t0\t2').cells[0]).toMatchObject({ address: '0x100', width: '16' });
    expect(can('CAN ID (dec)', '256').cells[0].address).toBe('0x100');
    expect(can('CAN ID', '1A0h').cells[0].address).toBe('0x1A0');
    expect(can('CAN ID', '100').problems['paste a1'].address).toMatch(/Hex or decimal/);
    // Counted from 1.
    const one = can('CAN ID\tBits', '0x100\t1-16');
    expect([countsFrom(one.read), one.cells[0].start, one.cells[0].width]).toEqual([1, '0', '16']);
    expect(can('CAN ID\tBits', '0x100\t1-16', 0).cells[0].start).toBe('1');
    expect(can('CAN ID\tStart byte\tStart bit', '0x100\t2\t0').problems['paste a1'].start).toMatch(/by byte/);
    for (const [h, x] of [['Byte order', 'Motorola'], ['Endianness', 'big-endian']]) expect(can(`CAN ID\t${h}`, `0x100\t${x}`).problems['paste a1'].row).toMatch(/Motorola/);
    expect(can('CAN ID\tByte order', '0x100\tIntel').problems).toEqual({});
  });

  it('what the table cannot make is said', () => {
    const type = (x: string) => paste('A1', `Label\tName\tType\tMin\tMax\tScale\tRate\n203\tAlt\t${x}\t0\t100\t0.5\t10`);
    expect(type('BCD').problems['paste alt'].row).toMatch(/BCD/);
    expect(type('uint16')).toMatchObject({ problems: {}, cells: [{ type: 'float' }] });
    // An empty cell moves the others where only blanks part them.
    const loose = paste('A1', 'Label   Name   Min   Max   Scale   Rate\n203   Alt   0   100   1   10\n204   Speed   0   100   10');
    expect(loose.problems['paste speed'].row).toMatch(/fewer cells/);
  });

  it('a signal that exists keeps its range, and the row says so', () => {
    const first = paste('CAN1', 'ID\tName\tMin\tMax\tScale\tRate\tUnit\n0x100\tAltitude\t0\t50000\t1\t10\tft');
    const p = projectWith(first.p, first.result.design);
    const read = readPaste('Label\tName\tRange\tScale\tRate\tUnit\n203\tAltitude\t0 to 60000\t1\t10\tm', true);
    const [row] = pastedRows(p, read, [], '');
    expect(row.note).toBe('Range in the table: 0 to 60000. The signal keeps 0 to 50000.');
    expect(row.doubts).toEqual({ scale: 'The table has m, the signal ft.' });
  });
});
