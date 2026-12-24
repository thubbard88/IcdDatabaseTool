import { describe, expect, it, vi } from 'vitest';
import { readFile } from '../src/webview/lib/sheets/files';
import { LIMITS, shown } from '../src/webview/lib/sheets/grid';
import { csvFiles } from '../src/webview/lib/sheets/workbook';
import { readXlsx, writeXlsx, type OutSheet } from '../src/webview/lib/sheets/xlsx';
import { unzip, zip } from '../src/webview/lib/sheets/zip';
import { sheetBytes, utf8 } from './sheetFixture';

/* The files themselves (#184): what comes from outside is not trusted, and what goes out is safe to open. */

const bookXml = '<workbook xmlns:r="r"><sheets><sheet name="Signals" sheetId="1" r:id="rId1"/></sheets></workbook>';
const link = (type: string, target: string, id = 'rId1') => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
const book = (sheet: string, more: [string, string][] = []) => zip([
  ['_rels/.rels', `<Relationships>${link('officeDocument', 'xl/workbook.xml')}</Relationships>`], ['xl/workbook.xml', bookXml],
  ['xl/_rels/workbook.xml.rels', `<Relationships>${link('worksheet', 'worksheets/sheet1.xml')}${link('sharedStrings', 'sharedStrings.xml', 'rId2')}</Relationships>`],
  ['xl/worksheets/sheet1.xml', sheet], ...more,
].map(([n, t]) => [n, utf8(t)] as [string, Uint8Array]));
const row = (cells: string) => `<worksheet><sheetData><row r="1">${cells}</row></sheetData></worksheet>`;
const one = (...values: (string | number)[]): OutSheet[] => [{ name: 'Signals', columns: values.map((_, i) => ({ heading: `H${i}`, width: 9, text: true })), rows: [values] }];
const cellsOf = async (bytes: Uint8Array) => (await readXlsx(bytes))[0].rows[0]?.cells;

describe('a zip from outside', () => {
  const at = (bytes: Uint8Array, sign: number) => { const v = new DataView(bytes.buffer); let i = 0; while (v.getUint32(i, true) !== sign) i++; return i; };

  it('reads what the writer packed, and gives the same bytes for the same content', async () => {
    const files: [string, Uint8Array][] = [['a.txt', utf8('one')], ['b/c.txt', utf8('zwei °')]];
    const bytes = await zip(files);
    expect(new TextDecoder().decode(await unzip(bytes).read('b/c.txt'))).toBe('zwei °');
    expect(await unzip(bytes).read('none')).toBeUndefined();
    expect(await zip(files)).toEqual(bytes);
  });

  it('counts what comes out, also when the file states less', async () => {
    const big = new Uint8Array(3_000_000);
    const bytes = await zip([['x', big]]);
    expect(bytes.length).toBeLessThan(10_000);
    await expect(unzip(bytes, 1_000_000).read('x')).rejects.toThrow(/unpacks to more than/);
    new DataView(bytes.buffer).setUint32(at(bytes, 0x02014b50) + 24, 10, true);
    await expect(unzip(bytes, 1_000_000).read('x')).rejects.toThrow(/unpacks to more than/);
  });
  it('stops unpacking at the limit, and not after it', async () => {
    const bytes = await zip([['x', new Uint8Array(20_000_000)]]);
    new DataView(bytes.buffer).setUint32(at(bytes, 0x02014b50) + 24, 10, true);
    let out = 0;
    const read = ReadableStreamDefaultReader.prototype.read;
    const spy = vi.spyOn(ReadableStreamDefaultReader.prototype, 'read').mockImplementation(async function (this: ReadableStreamDefaultReader) { const got = await read.call(this); out += got.value?.length ?? 0; return got; });
    await expect(unzip(bytes, 1_000_000).read('x')).rejects.toThrow(/unpacks to more than/);
    spy.mockRestore();
    expect(out).toBeGreaterThan(1_000_000);
    expect(out).toBeLessThan(3_000_000);
  });
  it('counts all parts together', async () => {
    const z = unzip(await zip([['x', new Uint8Array(700)], ['y', new Uint8Array(700)]]), 1000);
    await z.read('x');
    await expect(z.read('y')).rejects.toThrow(/unpacks to more than/);
  });

  it('refuses a part with a password, a name twice, a changed byte and a cut file', async () => {
    const bytes = await zip([['a', utf8('text')], ['b', utf8('text')]]);
    const locked = bytes.slice(); locked[at(locked, 0x02014b50) + 8] |= 1;
    await expect(unzip(locked).read('a')).rejects.toThrow(/password/);
    const twice = bytes.slice(); twice[at(twice, 0x02014b50) + 46 + 1 + 46] = 'A'.charCodeAt(0);
    expect(() => unzip(twice)).toThrow(/damaged/);
    const wrong = bytes.slice(); wrong[at(wrong, 0x02014b50) + 16] ^= 1;
    await expect(unzip(wrong).read('a')).rejects.toThrow(/damaged/);
    expect(() => unzip(bytes.slice(0, bytes.length - 30))).toThrow(/damaged/);
    expect(() => unzip(utf8('PK but nothing else'))).toThrow(/damaged/);
  });
});

describe('a workbook from outside', () => {
  it('takes the saved result of a formula and never works one out', async () => {
    const cells = await cellsOf(await book(row('<c r="A1"><f>1+1</f><v>2</v></c><c r="B1"><f>HYPERLINK("http://x")</f></c><c r="C1" t="e"><f>1/0</f><v>#DIV/0!</v></c><c r="D1" t="b"><v>1</v></c>')));
    expect(cells?.[0]).toMatchObject({ value: 2, formula: true });
    expect(cells?.slice(1, 3).map((c) => c?.kind)).toEqual(['error', 'error']);
    expect(cells?.[3]).toEqual({ kind: 'yesno', value: true });
  });
  it('reads shared strings, runs of text and escapes', async () => {
    const strings = '<sst><si><t>a &amp; b</t></si><si><r><t>two </t></r><r><t xml:space="preserve">runs</t></r></si></sst>';
    const cells = await cellsOf(await book(row('<c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c>'), [['xl/sharedStrings.xml', strings]]));
    expect([0, 1, 2].map((i) => shown(cells?.[i]))).toEqual(['a & b', '', 'two runs']);
  });
  it('refuses a document type, which could unfold without end', async () => {
    await expect(readXlsx(await book(`<!DOCTYPE x [<!ENTITY a "b">]>${row('<c r="A1"><v>1</v></c>')}`))).rejects.toThrow();
  });
  it('stops at its limits', async () => {
    const bytes = await book('<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>1</v></c></row><row r="2"><c r="A2"><v>1</v></c></row></sheetData></worksheet>');
    await expect(readXlsx(bytes, { ...LIMITS, rows: 1 })).rejects.toThrow();
    await expect(readXlsx(bytes, { ...LIMITS, cells: 2 })).rejects.toThrow();
    await expect(readXlsx(bytes, { ...LIMITS, sheets: 0 })).rejects.toThrow(/sheets/);
    await expect(readXlsx(bytes, { ...LIMITS, unpacked: 100 })).rejects.toThrow(/unpacks/);
    expect(await readXlsx(bytes)).toHaveLength(1);
  });
  it('reads a file that openpyxl wrote', async () => {
    const [first, log] = await readXlsx(sheetBytes('legacy.xlsx'));
    expect(first.rows.find((r) => r.n === 5)?.cells.slice(0, 5).map(shown)).toEqual(['Fuel Quantity Left', 'float', 'kg', '0', '4000']);
    expect(first.rows.find((r) => r.n === 5)?.cells[14]?.kind).toBe('date');
    expect(log).toMatchObject({ name: 'Revision log', hidden: true });
  });
  it('names a file that is no workbook', async () => {
    await expect(readFile('a.xlsx', utf8('hello'))).rejects.toThrow('a.xlsx is not an Excel workbook, or it is damaged.');
    await expect(readFile('a.xls', Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0))).rejects.toThrow(/old Excel format/);
    await expect(readFile('a.csv', new Uint8Array())).rejects.toThrow('a.csv is empty.');
    await expect(readFile('a.csv', new Uint8Array(LIMITS.file + 1))).rejects.toThrow(/larger than 40 MB/);
    const other = await zip([['readme.txt', utf8('x')]]);
    await expect(readFile('a.xlsx', other)).rejects.toThrow(/not an Excel workbook/);
  });
});

const TRICKY = ['=1+1', '+cmd', '-3 V', '@SUM(A1)', "'=x", "'quoted", ' =blank', '＝wide', 'line\nbreak', ' both ends ', 'a, "b"; c', '<b>&amp;', '\u0001', '_x000D_', '007', 'TRUE', '0x1F', '(none)', '__proto__', '°µΩ'];
describe('text a spreadsheet could run or change', () => {
  it('comes back from a workbook as it was, and is no formula there', async () => {
    const bytes = await writeXlsx(one(...TRICKY));
    expect((await readXlsx(bytes))[0].rows[1].cells.map(shown)).toEqual(TRICKY);
    const xml = new TextDecoder().decode(await unzip(bytes).read('xl/worksheets/sheet1.xml'));
    expect(xml).not.toMatch(/<f[ >]/);
    expect(xml.match(/t="(?:inlineStr|s)"/g)!.length).toBeGreaterThanOrEqual(TRICKY.length);
  });
  it('comes back from CSV as it was, and starts with an apostrophe there', async () => {
    const [f] = csvFiles(one(...TRICKY));
    const { grids } = await readFile(f.name, utf8(f.bytes as string));
    expect(grids[0].rows[1].cells.map(shown)).toEqual(TRICKY);
    for (const x of ['=1+1', '+cmd', '-3 V', '@SUM(A1)']) expect(f.bytes).toContain(`'${x}`);
  });
});

describe('a CSV file from outside', () => {
  const read = async (bytes: Uint8Array) => { const f = await readFile('a.csv', bytes); return { as: f.as, cells: f.grids[0].rows.map((r) => r.cells.map(shown)) }; };
  it('says which encoding it was read in', async () => {
    expect(await read(utf8('\uFEFFName,Unit\nT,°C'))).toEqual({ as: 'UTF-8, with commas between the cells', cells: [['Name', 'Unit'], ['T', '°C']] });
    const old = await read(Uint8Array.from([...utf8('Name;Unit\nT;'), 0xb0, 0x43]));
    expect(old.as).toMatch(/^Windows-1252, as it is not UTF-8/);
    expect(old.cells[1]).toEqual(['T', '°C']);
    const wide = await read(Uint8Array.from([0xff, 0xfe, ...[...'A\tB'].flatMap((c) => [c.charCodeAt(0), 0])]));
    expect(wide).toEqual({ as: 'UTF-16, with tabs between the cells', cells: [['A', 'B']] });
  });
  it('keeps the row numbers of the file over empty rows', async () => {
    expect((await readFile('a.csv', utf8('A,B\n\n\n1,2'))).grids[0].rows.map((r) => r.n)).toEqual([1, 4]);
  });
  it('refuses a quotation mark that is never closed, and bytes that are no text', async () => {
    await expect(readFile('a.csv', utf8('A,B\n"1,2\n3,4'))).rejects.toThrow(/never closed/);
    await expect(readFile('a.csv', Uint8Array.of(65, 0, 0, 66))).rejects.toThrow(/not a text file/);
  });
});
