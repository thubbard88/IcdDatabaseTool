import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOfStored, kept } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { FILES } from '../src/webview/lib/files';
import { saveType } from '../src/webview/lib/interfaces';
import { navigate } from '../src/webview/lib/router';
import { propose } from '../src/webview/lib/sheets/mapping';
import { labelSheetsOf } from '../src/webview/lib/sheets/labelSheet';
import { sheetGuide } from '../src/webview/lib/sheets/session';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { DeviceType, Project } from '../src/webview/model/types';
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
    expect(screen.getByText(/this import reads .* as Signals.*It makes no words/)).toBeTruthy();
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
    press('Save 5 signals');
    const d = designOfStored(kept(store.project));
    const made = d.definitions.flatMap((x) => x.revisions).find((r) => r.name === 'AH4_ATTITUDE')!;
    const said = made.encodings[0].frames.map((f) => { const x = f.layout!.fields.find((y) => y.signalId)!; const code = Array.isArray(x.code) ? x.code[0] : x.code!; return [f.address, f.rateHz, x.start + 1, x.len, code.scale]; });
    expect(said).toEqual([['0324', 50, 14, 15, 0.01], ['0325', 50, 14, 15, 0.01], ['0320', 20, 15, 14, 0.05], ['0326', 50, 14, 15, 0.015], ['0333', 50, 15, 14, 0.001]]);
    const signal = store.project.signals.find((s) => s.id === made.signalIds[3])!;
    expect([signal.unit, signal.min, signal.max]).toEqual(['deg/s', -128, 128]);
  });

  it('makes no requirement of what the supplier states', async () => {
    const { emptyProject } = await import('../src/webview/model/empty');
    await open(saveType(emptyProject(), TYPE));
    // The only port is taken already.
    press('Open in Paste rows');
    await screen.findByRole('table', { name: 'Words on A429-TX1' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Name of the new message' }), { target: { value: 'AH4' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Name of the new subsystem' }), { target: { value: 'Navigation' } });
    press('Save 5 signals');
    expect(store.project.signals.map((s) => [s.rateHz, s.accuracy])).toEqual(Array(5).fill([undefined, undefined]));
  });

  it('sends the person to the descriptions where no port can send words', async () => {
    const { emptyProject } = await import('../src/webview/model/empty');
    await open(emptyProject());
    expect(screen.getByText(/No description has a port that sends ARINC 429 words yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open in Paste rows' })).toBeNull();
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
