import { describe, expect, it } from 'vitest';
import { sampleProject } from '../src/webview/model/sample';
import type { Layout, LayoutField } from '../src/webview/model/types';
import { columnNumbers, fieldAt, layoutRows, overlaps, position, usage } from '../src/webview/lib/layout';

const real = (id: string) => sampleProject().realizations.find((r) => r.id === id)!.frames[0].layout!;
const can = real('ICD-PHY-0301');
const a429 = real('ICD-PHY-0302');
const eth = real('EXAMPLE-ETH');
const ser = real('EXAMPLE-SER');

const f = (tag: string, start: number, len: number): LayoutField => ({ tag, name: tag + '-name', start, len, color: '#000', detail: 'd' });
const mk = (over: Partial<Layout>): Layout => ({
  unit: 'bit', total: 8, perRow: 8, major: 8, reversed: false, origin: 0, colLeft: '', colRight: '', tickNote: '', fields: [], ...over,
});
const shape = (l: Layout) => layoutRows(l).map((r) => r.segments.map((s) => `${s.kind === 'field' ? s.field!.tag : s.kind}:${s.span}`));

describe('layoutRows, reversed CAN layout', () => {
  it('has one row per byte, labelled Byte n', () => {
    const rows = layoutRows(can);
    expect(rows.map((r) => r.label)).toEqual(['Byte 0', 'Byte 1', 'Byte 2', 'Byte 3', 'Byte 4', 'Byte 5', 'Byte 6', 'Byte 7']);
  });
  it('segments are in display order (bit 7 on the left)', () => {
    expect(shape(can)).toEqual([
      ['CAS:8'], ['CAS:8'], ['ALT:8'], ['ALT:8'], ['MACH:8'],
      ['SAT:6', 'MACH:2'],
      ['spare:1', 'SRC:2', 'VLD:1', 'SAT:4'],
      ['CTR:4', 'spare:4'],
    ]);
  });
  it('spans in every row sum to perRow', () => {
    for (const r of layoutRows(can)) expect(r.segments.reduce((n, s) => n + s.span, 0)).toBe(8);
  });
  it('labels: name when wide, tag when narrow, blank when tiny', () => {
    const rows = layoutRows(can);
    expect(rows[0].segments[0].label).toBe('[Calibrated Airspeed]');
    expect(rows[6].segments[2].label).toBe('VLD');
    expect(rows[6].segments[0].label).toBe('spare');
    expect(rows[0].segments[0].title).toBe('[Calibrated Airspeed] · bits 0–15 · unsigned · 0.0625 kt/LSB · offset 0');
  });
});

describe('layoutRows, origin 1 and single row (ARINC 429)', () => {
  it('one row labelled Bits 32–1', () => {
    const rows = layoutRows(a429);
    expect(rows).toHaveLength(1);
    expect(rows[0].label).toBe('Bits 32–1');
  });
  it('reversed so PAR (bit 32) is first', () => {
    expect(shape(a429)).toEqual([['PAR:1', 'SSM:2', 'SGN:1', 'CAS:18', 'SDI:2', 'LBL:8']]);
  });
});

describe('layoutRows, byte layouts', () => {
  it('Ethernet rows', () => {
    expect(layoutRows(eth).map((r) => r.label)).toEqual(['Bytes 0–7', 'Bytes 8–15', 'Bytes 16–23']);
    expect(shape(eth)[0]).toEqual(['ID:2', 'SEQ:2', 'CAS:4']);
  });
  it('partial last row: serial has 15 bytes, the last cell is none and the label stops at 14', () => {
    const rows = layoutRows(ser);
    expect(rows.map((r) => r.label)).toEqual(['Bytes 0–7', 'Bytes 8–14']);
    expect(shape(ser)[1]).toEqual(['MACH:2', 'SAT:2', 'STS:1', 'CRC:2', 'none:1']);
    expect(rows[1].segments[4]).toMatchObject({ kind: 'none', label: '', title: '' });
  });
});

describe('layoutRows, synthetic', () => {
  it('empty layout has no rows', () => {
    expect(layoutRows(mk({ total: 0 }))).toEqual([]);
  });
  it('no fields: all spare, merged into one segment', () => {
    expect(shape(mk({}))).toEqual([['spare:8']]);
  });
  it('reversed partial last row puts none on the left', () => {
    const l = mk({ total: 12, reversed: true, fields: [f('A', 0, 4), f('B', 8, 4)] });
    expect(shape(l)).toEqual([['spare:4', 'A:4'], ['none:4', 'B:4']]);
  });
  it('origin 1 bit rows with perRow != 8 use Bits hi–lo', () => {
    const l = mk({ total: 20, perRow: 10, origin: 1 });
    expect(layoutRows(l).map((r) => r.label)).toEqual(['Bits 10–1', 'Bits 20–11']);
  });
  it('bit rows with perRow 8 use Byte n even with origin 1', () => {
    expect(layoutRows(mk({ total: 16, origin: 1 })).map((r) => r.label)).toEqual(['Byte 0', 'Byte 1']);
  });
  it('byte unit with origin 1', () => {
    expect(layoutRows(mk({ unit: 'byte', total: 10, origin: 1 })).map((r) => r.label)).toEqual(['Bytes 1–8', 'Bytes 9–10']);
  });
  it('overlapping fields: the shared units are drawn as an overlap of both', () => {
    const l = mk({ fields: [f('A', 0, 5), f('B', 3, 5)] });
    expect(shape(l)).toEqual([['A:3', 'overlap:2', 'B:3']]);
    expect(layoutRows(l)[0].segments[1].fields.map((x) => x.tag)).toEqual(['A', 'B']);
  });
  it('narrow single-unit field gets no label when the tag does not fit', () => {
    const l = mk({ total: 64, perRow: 64, fields: [{ ...f('LONGTAG', 0, 1), name: 'Long name' }] });
    expect(layoutRows(l)[0].segments[0].label).toBe('');
  });
});

describe('display order', () => {
  const units = (l: Layout, reversed: boolean) => layoutRows(l, reversed).map((r) => r.segments.flatMap((s) => Array<string>(s.span).fill(s.field?.tag ?? s.kind)));
  it('LSB first draws B5 to B7 of 0x18F exactly as the issue shows them', () => {
    expect(columnNumbers(can, false)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(units(can, false).slice(5)).toEqual([
      ['MACH', 'MACH', 'SAT', 'SAT', 'SAT', 'SAT', 'SAT', 'SAT'],
      ['SAT', 'SAT', 'SAT', 'SAT', 'VLD', 'SRC', 'SRC', 'spare'],
      ['spare', 'spare', 'spare', 'spare', 'CTR', 'CTR', 'CTR', 'CTR'],
    ]);
  });
  it('MSB first mirrors each byte and leaves the byte order alone', () => {
    expect(units(can, true)).toEqual(units(can, false).map((r) => [...r].reverse()));
    expect(columnNumbers(can, true)[0]).toBe(7);
  });
  it('gives each segment its own lowest unit, whichever way it is drawn', () => {
    const starts = (rev: boolean) => layoutRows(can, rev)[6].segments.map((s) => s.start).sort();
    expect(starts(true)).toEqual([48, 52, 53, 55]);
    expect(starts(false)).toEqual(starts(true));
  });
  it('numbers an ARINC 429 word from 1 to 32', () => {
    expect(columnNumbers(a429, false)).toEqual(Array.from({ length: 32 }, (_, i) => i + 1));
    expect(columnNumbers(a429)[0]).toBe(32);
  });
});

describe('usage', () => {
  it('counts 59 of 64 bits, with one spare run crossing bytes 6 and 7', () => {
    expect(usage(can)).toEqual({ assigned: 59, spare: 5, overlap: 0, outside: 0, gaps: [{ start: 55, len: 5 }] });
  });
  it('counts shared bits once, and overlap and overflow apart from them', () => {
    expect(usage(mk({ fields: [f('A', 0, 4), f('B', 2, 3), f('C', 6, 5)] }))).toEqual({ assigned: 7, spare: 1, overlap: 2, outside: 3, gaps: [{ start: 5, len: 1 }] });
  });
  it('ignores fields without a usable length and copes with an empty layout', () => {
    expect(usage(mk({ fields: [f('A', 0, 0), f('B', NaN, 2)] }))).toMatchObject({ assigned: 0, spare: 8 });
    expect(usage(mk({ total: 0 }))).toEqual({ assigned: 0, spare: 0, overlap: 0, outside: 0, gaps: [] });
  });
});

describe('fieldAt', () => {
  it('finds the field covering an index', () => {
    expect(fieldAt(can, 0)?.tag).toBe('CAS');
    expect(fieldAt(can, 15)?.tag).toBe('CAS');
    expect(fieldAt(can, 16)?.tag).toBe('ALT');
    expect(fieldAt(can, 52)?.tag).toBe('VLD');
    expect(fieldAt(can, 55)).toBeUndefined();
    expect(fieldAt(can, -1)).toBeUndefined();
  });
});

describe('overlaps', () => {
  it('sample layouts are consistent', () => {
    for (const l of [can, a429, eth, ser]) expect(overlaps(l)).toEqual([]);
  });
  it('adjacent fields do not overlap', () => {
    expect(overlaps(mk({ fields: [f('A', 0, 4), f('B', 4, 4)] }))).toEqual([]);
  });
  it('reports each overlapping pair once', () => {
    const [a, b, c] = [f('A', 0, 5), f('B', 4, 4), f('C', 7, 1)];
    expect(overlaps(mk({ fields: [a, b, c] }))).toEqual([[a, b], [b, c]]);
  });
  it('a contained field overlaps', () => {
    const [a, b] = [f('A', 0, 8), f('B', 2, 1)];
    expect(overlaps(mk({ fields: [a, b] }))).toEqual([[a, b]]);
  });
  it('no fields', () => {
    expect(overlaps(mk({}))).toEqual([]);
  });
});

describe('position', () => {
  it('bit layouts with origin 0', () => {
    expect(position(can, can.fields[0])).toBe('bits 0–15');
    expect(position(can, can.fields[4])).toBe('bit 52');
  });
  it('origin 1 shifts numbering', () => {
    expect(position(a429, a429.fields[0])).toBe('bits 1–8');
    expect(position(a429, a429.fields[5])).toBe('bit 32');
  });
  it('byte layouts', () => {
    expect(position(eth, eth.fields[0])).toBe('bytes 0–1');
    expect(position(eth, eth.fields[6])).toBe('byte 20');
  });
});
