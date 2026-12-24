import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { keptText, restoreDrafts } from '../src/webview/lib/guided';
import { navigate } from '../src/webview/lib/router';
import { sheetGuide } from '../src/webview/lib/sheets/session';
import { sheetsOf, xlsxFile } from '../src/webview/lib/sheets/workbook';
import { emptyProject } from '../src/webview/model/empty';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import type { Project } from '../src/webview/model/types';
import { utf8 } from './sheetFixture';

/* Issue #184 through the whole app: from the button, over the preview, to one edit that Undo takes back; and the export. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project) => { act(() => navigate('baselines')); return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const choose = async (...files: [string, Uint8Array][]) => {
  fireEvent.change(screen.getByLabelText('Spreadsheet to import'), { target: { files: files.map(([name, bytes]) => Object.assign(new File([bytes as unknown as BlobPart], name), { arrayBuffer: () => Promise.resolve(bytes.slice().buffer) })) } });
  await waitFor(() => expect(screen.queryByText('Reading…')).toBeNull());
};
const alerts = () => screen.queryAllByRole('alert').map((x) => x.textContent).join(' ');
const accept = () => { const box = screen.queryByRole('checkbox', { name: /^Apply with th/ }); if (box) fireEvent.click(box); };
const SIGNALS = utf8('Name,Type,Unit,Rate\nPump speed,Float,rpm,50\nPump speed,Float,1/min,50\nPump on,Boolean,,\nOdd,BCD,,');

beforeEach(() => { sheetGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); sheetGuide.end(); vi.restoreAllMocks(); });

describe('import', () => {
  it('shows everything first, asks what is open, and is one edit', async () => {
    const p = emptyProject();
    open(p);
    press('Import spreadsheet');
    expect(title()).toBe('Choose a workbook or CSV files');
    press('Continue');
    expect(alerts()).toContain('Choose a workbook or CSV files.');
    await choose(['Signals.csv', SIGNALS]);
    expect(screen.getByText(/^Signals: 5 rows with something in them/)).toBeTruthy();
    press('Continue');

    expect(title()).toBe('Say what the sheets and columns are');
    press('Continue');
    expect(alerts()).toContain('say what the numbers of');
    fireEvent.change(screen.getByLabelText('Numbers of column D, Rate are'), { target: { value: 'ms' } });
    press('Continue');

    expect(title()).toBe('Compare it with the project');
    const rows = within(screen.getByRole('table', { name: 'Rows of the file' }));
    expect(rows.getByRole('rowheader', { name: '[Odd]' }).closest('tr')!.textContent).toContain('Left out');
    press('Continue to review');
    expect(alerts()).toContain('decide what to do');
    fireEvent.change(screen.getByLabelText(/^Pump speed is in 2 rows that differ in Unit/), { target: { value: '0/signals/2' } });
    expect(now.project).toBe(p);
    press('Continue to review');

    expect(title()).toBe('Review and apply');
    expect(now.project).toBe(p);
    accept();
    press('Apply to working copy');
    expect(title()).toBe('Signals.csv is in the working copy');
    expect(now.project.signals.map((s) => [s.name, s.unit, s.rateHz])).toEqual([['[Pump speed]', 'rpm', 20], ['[Pump on]', undefined, undefined]]);
    expect(now.project.history).toEqual(p.history);
    expect(now.project.baselines).toEqual(p.baselines);
    press('Undo this import');
    expect(now.project).toEqual(p);
  });

  it('leaves the project as it was when it is cancelled at any step', async () => {
    const p = sampleProject();
    open(p);
    press('Import spreadsheet');
    await choose(['Signals.csv', utf8('Name,Type\nNever seen,Float')]);
    press('Continue'); press('Continue');
    expect(title()).toBe('Compare it with the project');
    press('Continue to review');
    expect(title()).toBe('Review and apply');
    press('Cancel draft');
    press('Discard the draft');
    expect(sheetGuide.current()).toBeUndefined();
    expect(now.project).toBe(p);
    expect(now.dirty).toBe(false);
  });

  it('says that a file has to be chosen again after the workbench was closed, and keeps what was decided', async () => {
    const p = emptyProject();
    open(p);
    press('Import spreadsheet');
    await choose(['Signals.csv', SIGNALS]);
    press('Continue');
    fireEvent.change(screen.getByLabelText('Numbers of column D, Rate are'), { target: { value: 'ms' } });
    const kept = keptText(p)!;
    expect(kept).not.toContain('Pump speed');
    const { sum } = sheetGuide.current()!.draft.files[0];
    act(() => sheetGuide.end());
    // Another sum stands for a content that this run of the workbench never saw.
    act(() => expect(restoreDrafts(kept.replaceAll(sum, 'f'.repeat(64)), p, { opening: now.opening })).toEqual([]));
    expect(sheetGuide.current()!.draft.uses[0].units).toEqual({ rateHz: 'ms' });
    act(() => sheetGuide.go(1));
    press('Continue');
    expect(alerts()).toContain('Choose Signals.csv again.');
  });

  it('refuses a file it cannot read, and keeps the one before', async () => {
    open(emptyProject());
    press('Import spreadsheet');
    await choose(['Signals.csv', SIGNALS]);
    await choose(['broken.xlsx', utf8('no workbook')]);
    expect(screen.getByText('broken.xlsx is not an Excel workbook, or it is damaged.')).toBeTruthy();
    expect(screen.getByText('Signals.csv')).toBeTruthy();
    await choose(['a.xlsx', utf8('x')], ['b.csv', SIGNALS]);
    expect(screen.getByText('Choose one workbook, or one or more CSV files.')).toBeTruthy();
  });

  it('says that nothing would change for the export of the same project', async () => {
    const p = sampleProject();
    const f = await xlsxFile('mine', sheetsOf(p));
    open(p);
    press('Import spreadsheet');
    await choose(['mine.xlsx', f.bytes as Uint8Array]);
    expect(screen.getByText(/^Written by ICD Workbench/)).toBeTruthy();
    press('Continue'); press('Continue');
    press('Continue to review');
    expect(alerts()).toContain('Nothing would change.');
    expect(now.project).toBe(p);
  });
});

describe('a file of ICD Workbench with redundant LRUs', () => {
  const take = async (p: Project) => { const f = await xlsxFile('whole', sheetsOf(redundantExample())); open(p); press('Import spreadsheet'); await choose(['whole.xlsx', f.bytes as Uint8Array]); };
  it('has nothing to do in the second step, and says how many revisions come in as released', async () => {
    await take(emptyProject());
    // The box for an empty project offers the import, and is not in its way.
    expect(screen.queryByText('Nothing to release yet')).toBeNull();
    expect(screen.getByText('Message definitions: 1 row')).toBeTruthy();
    press('Continue');
    expect(screen.getByText(/There is nothing to do in this step/)).toBeTruthy();
    press('Continue');
    for (const next of ['Continue to review', undefined]) {
      const panel = screen.getByRole('heading', { name: 'Revisions that come in as released' }).closest('section')!;
      expect(panel.textContent).toContain('3 new revisions come in as released.');
      expect(panel.textContent).toContain('AirData_Status 1.2, released by Example');
      if (next) press(next);
    }
    expect(title()).toBe('Review and apply');
  });
  it('says nothing of that where the project has them', async () => {
    await take(redundantExample());
    press('Continue'); press('Continue');
    expect(screen.queryByText('Revisions that come in as released')).toBeNull();
    expect(screen.getByText('123 without a change.')).toBeTruthy();
  });
});

it('starts from the first screen of an empty project', () => {
  render(<ProjectProvider initial={emptyProject()}><Shell /></ProjectProvider>);
  act(() => navigate('signals'));
  press('Import a spreadsheet');
  expect(title()).toBe('Choose a workbook or CSV files');
});

describe('export', () => {
  it('hands over the workbook of the working copy', async () => {
    const got: Blob[] = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => { got.push(b); return 'blob:x'; }, revokeObjectURL: () => {} }));
    open(sampleProject());
    press('Export workbook');
    await screen.findByText(/^icd-working-copy-.*\.xlsx was/);
    expect(got).toHaveLength(1);
    expect(got[0].size).toBeGreaterThan(5000);
    press('Export CSV files');
    await screen.findByText(/^25 files handed to the browser/);
  });
});
