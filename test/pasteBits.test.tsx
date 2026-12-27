import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { pastedRows, readPaste } from '../src/webview/lib/descriptions/table/paste';
import { saveType } from '../src/webview/lib/interfaces';
import { navigate } from '../src/webview/lib/router';
import { emptyProject } from '../src/webview/model/empty';
import { ProjectProvider } from '../src/webview/model/store';
import type { DeviceType } from '../src/webview/model/types';

/* Issue 385: a column "Bits" is a count at one supplier and a position at another. */

const TYPE: DeviceType = { id: 'T-1', name: 'AHRS', ports: [{ id: 'A1', protocol: 'ARINC 429', direction: 'Transmit' }, { id: 'C1', protocol: 'CAN', direction: 'Transmit' }] };
const SUPPLIER = readFileSync('samples/puffin-p212/supplier/borealis-ah3-labels.csv', 'utf8').split(/\r?\n/).slice(1, 6).join('\n');
const kindsOf = (text: string, words = true, mapped = {}) => readPaste(text, words, mapped).columns;
const rowsOf = (text: string, words = true) => { const read = readPaste(text, words); return pastedRows(emptyProject(), read, [], ''); };

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('a column "Bits"', () => {
  it('is a count beside the first bit, as in the sheet of the supplier', () => {
    expect(kindsOf(SUPPLIER).slice(8, 10)).toEqual(['first', 'width']);
    expect(rowsOf(SUPPLIER).map((r) => [r.given!.first, r.given!.width, r.given!.last, r.doubts])).toEqual([['14', '15', undefined, undefined], ['14', '15', undefined, undefined], ['15', '14', undefined, undefined], ['14', '15', undefined, undefined]]);
    expect(kindsOf('ID\tName\tStart bit\tBits\n0x100\tMach\t0\t16', false)).toEqual(['address', 'name', 'first', 'width']);
    expect(kindsOf('Label\tName\tBits\tLSB\tMSB\n203\tA\t18\t11\t28')).toEqual(['label', 'name', 'width', 'first', 'last']);
  });

  it('is a place where it says from where to where, or stands beside the length', () => {
    expect(kindsOf('Label\tName\tBits\n203\tA\t11-29')).toEqual(['label', 'name', 'bits']);
    // One flag among ranges is at one bit.
    expect(kindsOf('Label\tName\tBits\n270\tA\t11\n270\tB\t12-14')).toEqual(['label', 'name', 'bits']);
    expect(kindsOf('Label\tName\tBit position\n270\tA\t11')).toEqual(['label', 'name', 'bits']);
    expect(kindsOf('Label\tName\tBit\n270\tA\t11')).toEqual(['label', 'name', 'bits']);
    expect(kindsOf('ID\tName\tBits\tLength\n0x100\tA\t8\t16', false)).toEqual(['address', 'name', 'bits', 'width']);
  });

  it('says itself what it is where the cells have the word', () => {
    expect(kindsOf('Label\tName\tBits\n203\tA\t18 bits')).toEqual(['label', 'name', 'width']);
    expect(kindsOf('Label\tName\tBits\n270\tA\tbit 11')).toEqual(['label', 'name', 'bits']);
  });

  it('is a count as "No. bits" and "# bits", and "Range min" is no range', () => {
    expect(kindsOf('Label\tName\tNo. bits\tRange min\tRange max\n203\tA\t15\t0\t10')).toEqual(['label', 'name', 'width', 'min', 'max']);
    expect(kindsOf('Label\tName\t# bits\n203\tA\t15')[2]).toBe('width');
  });

  it('is asked about where the table ends at the sign and does not say whether that counts', () => {
    const rows = rowsOf('Label\tName\tMSB\tBits\n203\tA\t28\t15\n204\tB\t29\t15');
    expect(rows.map((r) => [r.given!.first, r.doubts?.first])).toEqual([['14', undefined], ['15', expect.stringMatching(/begins at bit 15 if .* count the sign, and at 14 if not/)]]);
  });

  it('is asked about where nothing tells, and no row is taken before', () => {
    const text = 'Label\tName\tBits\tScale\tRate\n203\tA\t15\t1\t10';
    expect(kindsOf(text)).toEqual(['label', 'name', 'ask', 'scale', 'rate']);
    const [row] = rowsOf(text);
    expect(row.given!.first).toBeUndefined();
    expect(row.doubts!.row).toMatch(/“Bits” says 15.*number of bits.*position/);
    // Another column that a person says is the first bit answers it, and so does the choice itself.
    expect(kindsOf('Label\tName\tBits\tFrom\n203\tA\t15\t14', true, { 3: 'first' })).toEqual(['label', 'name', 'width', 'first']);
    expect(kindsOf(text, true, { 2: 'width' })[2]).toBe('width');
    expect(kindsOf(text, true, { 2: 'bits' })[2]).toBe('bits');
  });
});

describe('the preview of pasted rows', () => {
  const open = (port: string) => {
    act(() => navigate('descriptions', undefined, { type: TYPE.id, tab: 'sends' }));
    render(<ProjectProvider initial={saveType(emptyProject(), TYPE)}><Shell /></ProjectProvider>);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`Paste rows.*${port}`) }));
  };
  const paste = (text: string) => fireEvent.change(screen.getByRole('textbox', { name: /^Paste rows from/ }), { target: { value: text } });
  const bits = (table: string) => within(screen.getByRole('table', { name: table })).getAllByRole('row').slice(1).map((r) => r.querySelector('[data-col="bits"]')!.textContent);

  it('says the bits of every row of the supplier', () => {
    open('A1');
    paste(SUPPLIER);
    expect(bits('Words on A1')).toEqual(['14 to 28, sign 29', '14 to 28, sign 29', '15 to 28, sign 29', '14 to 28, sign 29']);
  });

  it('asks what the column is, and then says the bits', () => {
    open('A1');
    paste('Label\tName\tBits\tScale\tRate\tMin\tMax\n203\tAltitude\t15\t1\t10\t0\t1000');
    const choice = screen.getByRole('combobox', { name: 'Column 3, Bits' }) as HTMLSelectElement;
    expect(choice.selectedOptions[0].textContent).toBe('Choose: a number of bits, or a position');
    expect(choice.getAttribute('aria-invalid')).toBe('true');
    expect(bits('Words on A1')).toEqual(['Not known yet']);
    fireEvent.change(choice, { target: { value: 'width' } });
    expect(bits('Words on A1')).toEqual(['14 to 28, sign 29']);
  });

  it('counts a frame from 0', () => {
    open('C1');
    paste('ID\tName\tStart bit\tBits\tScale\tRate\tMin\tMax\n0x100\tMach\t0\t16\t0.001\t10\t0\t2\n0x100\tAlt\t16\t24\t1\t10\t0\t60000');
    expect(bits('Frames on C1')).toEqual(['0 to 15', '16 to 39']);
  });
});
