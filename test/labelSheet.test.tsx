import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOfStored, kept } from '../src/core/stored/records';
import { Shell } from '../src/webview/App';
import { pastedRows, readPaste } from '../src/webview/lib/descriptions/table/paste';
import { emptyProject } from '../src/core/model/empty';
import { FILES } from '../src/webview/lib/files';
import { saveType } from '../src/core/interfaces';
import { navigate } from '../src/webview/lib/router';
import { editRecords } from '../src/core/editRecords';
import { releaseTogether } from '../src/core/instances/interfaceEdit';
import { propose } from '../src/core/sheets/mapping';
import { labelSheetsOf } from '../src/webview/lib/sheets/labelSheet';
import { sheetGuide } from '../src/webview/lib/sheets/session';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { DeviceType, Project } from '../src/core/model/types';
import { puffin } from './puffin';
import { csvOf } from './sheetFixture';

/* Issue 385: the label sheet of a supplier was read as "Frames", with 2 of its 11 columns. */

const FILE = 'samples/puffin-p212/supplier/borealis-ah3-labels.csv';
const TYPE: DeviceType = { id: 'ICD-LRU-900001', name: 'AH-4 Standby Attitude Unit', ports: [{ id: 'A429-TX1', protocol: 'ARINC 429', direction: 'Transmit' }] };
let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const open = async (p: Project) => {
  act(() => navigate('baselines', FILES));
  render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>);
  press('Import spreadsheet');
  const bytes = readFileSync(FILE);
  fireEvent.change(screen.getByLabelText('Spreadsheet to import'), { target: { files: [Object.assign(new File([bytes as unknown as BlobPart], 'borealis-ah3-labels.csv'), { arrayBuffer: () => Promise.resolve(new Uint8Array(bytes).slice().buffer) })] } });
  await waitFor(() => expect(screen.queryByText('Reading…')).toBeNull());
};

beforeEach(() => { sheetGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); sheetGuide.end(); vi.restoreAllMocks(); });

describe('the label sheet of a supplier', () => {
  it('says at the first step where each of its 11 columns goes, and what is left out', async () => {
    await open(saveType(await puffin(), TYPE));
    const table = screen.getByRole('table', { name: /^Where the columns of borealis/ });
    expect(within(table).getAllByRole('row').slice(1).map((r) => [...r.children].map((c) => c.textContent!.replace(/\..*/s, '')))).toEqual([
      ['Parameter', 'Name of the signal'], ['Label', 'Label'], ['Units', 'Unit'], ['Min', 'Minimum'], ['Max', 'Maximum'], ['Update rate', 'Rate, as it is sent'],
      ['Resolution', 'Scale of the word, as it is sent'], ['Accuracy', 'Left out'], ['First bit', 'First data bit'], ['Bits', 'Number of data bits'], ['Sign', 'Left out'],
    ]);
    expect(screen.getByText(/reads 4 columns as Signals\. It makes no words, and leaves out Label, /)).toBeTruthy();
  });

  it('comes in whole through Paste rows, with a port and a subsystem to choose', async () => {
    await open(saveType(await puffin(), TYPE));
    fireEvent.change(screen.getByRole('combobox', { name: 'Port that sends these labels' }), { target: { value: `${TYPE.id} A429-TX1` } });
    press('Open in Paste rows');
    const rows = within(await screen.findByRole('table', { name: 'Words on A429-TX1' })).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.querySelector('[data-col="bits"]')!.textContent)).toEqual(['14 to 28, sign 29', '14 to 28, sign 29', '15 to 28, sign 29', '14 to 28, sign 29', '15 to 28, sign 29']);
    fireEvent.change(screen.getByRole('textbox', { name: 'Name of the new message' }), { target: { value: 'AH4_ATTITUDE' } });
    const subsystem = screen.getByRole('combobox', { name: 'Subsystem' }) as HTMLSelectElement;
    fireEvent.change(subsystem, { target: { value: [...subsystem.options].find((o) => o.textContent === 'Navigation')!.value } });
    press('Apply 5 signals');
    const d = designOfStored(kept(store.project));
    const made = d.definitions.flatMap((x) => x.revisions).find((r) => r.name === 'AH4_ATTITUDE')!;
    const said = made.encodings[0].frames.map((f) => { const x = f.layout!.fields.find((y) => y.signalId)!; const code = Array.isArray(x.code) ? x.code[0] : x.code!; return [f.address, f.rateHz, x.start + 1, x.len, code.scale]; });
    expect(said).toEqual([['0324', 50, 14, 15, 0.01], ['0325', 50, 14, 15, 0.01], ['0320', 20, 15, 14, 0.05], ['0326', 50, 14, 15, 0.015], ['0333', 50, 15, 14, 0.001]]);
    const signal = store.project.signals.find((s) => s.id === made.signalIds[3])!;
    expect([signal.unit, signal.min, signal.max]).toEqual(['deg/s', -128, 128]);
  });

  it('makes no requirement of what the supplier states', async () => {
    await open(saveType(emptyProject(), TYPE));
    // The only port is taken already.
    press('Open in Paste rows');
    await screen.findByRole('table', { name: 'Words on A429-TX1' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Name of the new message' }), { target: { value: 'AH4' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Name of the new subsystem' }), { target: { value: 'Navigation' } });
    press('Apply 5 signals');
    expect(store.project.signals.map((s) => [s.rateHz, s.accuracy])).toEqual(Array(5).fill([undefined, undefined]));
  });

  it('is compared with a released description, which stays as it is (issue 407)', async () => {
    // The unit that sends these labels, with its description released.
    const p = await puffin();
    const released = editRecords(p, (d) => { const next = structuredClone(d); const x = next.interfaces.find((y) => /AH-3/.test(y.revisions[0].name))!; const r = x.revisions.at(-1)!; return releaseTogether(next, r.id, 'A. Reviewer', '2026-01-10'); }).project;
    await open(released);
    const ports = screen.getByRole('combobox', { name: 'Port that sends these labels' }) as HTMLSelectElement;
    const mine = [...ports.options].find((o) => /AH-3/.test(o.textContent!))!;
    expect(mine.textContent).toContain('(released)');
    fireEvent.change(ports, { target: { value: mine.value } });
    expect(screen.queryByRole('button', { name: 'Open in Paste rows' })).toBeNull();
    press('Compare with the description');
    const review = await screen.findByRole('region', { name: 'Compare with a supplier workbook' });
    expect(within(review).getByText('borealis-ah3-labels.csv')).toBeTruthy();
    expect(within(review).getByRole('table', { name: 'The sheet and the project' })).toBeTruthy();
    expect(within(review).getByText('Choose what the sheet lists')).toBeTruthy();
    expect(store.project.records).toBe(released.records);
  });

  it('sends the person to the descriptions where no port can send words', async () => {
    await open(emptyProject());
    expect(screen.getByText(/No description has a port that sends ARINC 429 words yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open in Paste rows' })).toBeNull();
  });

  it('is known by other headings, on a later sheet, and loses no row', async () => {
    const files = await csvOf({
      notes: 'About,This file\nRevision,B',
      labels: 'Rev B\nSignal,Octal label,SDI,Engineering unit,Range min,Range max,Update rate (ms),LSB value,MSB,Sig. bits,Remarks\nAltitude,203,00,ft,-1000,50000,62.5,1,28,17,x\nAltitude,203,01,ft,-1000,50000,62.5,1,28,17,\nSignal,Octal label,SDI,Engineering unit,Range min,Range max,Update rate (ms),LSB value,MSB,Sig. bits,Remarks\nBaro,012,00,hPa,900,1100,125,0.1,28,14,\nSpare,8,,,,,,,,,',
    });
    const [sheet, ...more] = labelSheetsOf(files);
    expect([more.length, sheet.heading, sheet.labels]).toEqual([0, 2, 3]);
    expect(sheet.columns.map((c) => c.kind)).toEqual(['name', 'label', 'sdi', 'unit', 'min', 'max', 'period', 'scale', 'last', 'width', 'skip']);
    const rows = pastedRows(emptyProject(), readPaste(sheet.text, true), [], '');
    expect(rows.map((r) => [r.given!.label, r.given!.rate, r.given!.min, r.given!.max, r.given!.first])).toEqual([
      ['203', '16', '-1000', '50000', '12'], ['203', '16', '-1000', '50000', '12'], ['012', '8', '900', '1100', '15'], ['8', undefined, undefined, undefined, undefined]]);
  });

  it('is not proposed as frames, and other tables are not taken for one', async () => {
    const files = await csvOf({ labels: readFileSync(FILE, 'utf8') });
    expect(propose(files).map((u) => u.to)).toEqual(['signals']);
    expect(labelSheetsOf(files)).toMatchObject([{ heading: 2, labels: 5 }]);
    expect(labelSheetsOf(await csvOf({ a: 'Signal name,Msg Name,Label,Update rate,Start bit,Length\nA,M,206,50,11,18' }))).toEqual([]);
    expect(labelSheetsOf(await csvOf({ a: 'Signal name,CAN ID,Rate,Start bit,Length\nA,0x100,50,11,18' }))).toEqual([]);
    expect(labelSheetsOf(await csvOf({ a: 'Name,Label,Min,Max\nMain,Text,1,2' }))).toEqual([]);
  });
});
