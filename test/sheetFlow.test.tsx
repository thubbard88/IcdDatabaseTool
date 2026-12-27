import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { FILES } from '../src/webview/lib/files';
import { keptText, restoreDrafts } from '../src/webview/lib/guided';
import { navigate } from '../src/webview/lib/router';
import { sheetGuide } from '../src/webview/lib/sheets/session';
import { sheetsOf, xlsxFile } from '../src/core/sheets/workbook';
import { emptyProject } from '../src/core/model/empty';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import type { Project } from '../src/core/model/types';
import { planCsv, utf8 } from './sheetFixture';

/* Issue #184 through the whole app: from the button, over the preview, to one edit that Undo takes back; and the export. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project) => { act(() => navigate('baselines', FILES)); return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const choose = async (...files: [string, Uint8Array][]) => {
  fireEvent.change(screen.getByLabelText('Spreadsheet to import'), { target: { files: files.map(([name, bytes]) => Object.assign(new File([bytes as unknown as BlobPart], name), { arrayBuffer: () => Promise.resolve(bytes.slice().buffer) })) } });
  await waitFor(() => expect(screen.queryByText('Reading…')).toBeNull());
};
const alerts = () => screen.queryAllByRole('alert').map((x) => x.textContent).join(' ');
const accept = () => { const box = screen.queryByRole('checkbox', { name: /^Apply with th/ }); if (box) fireEvent.click(box); };
const SIGNALS = utf8('Name,Type,Unit,Required rate\nPump speed,Float,rpm,50\nPump speed,Float,1/min,50\nPump on,Boolean,,\nOdd,BCD,,');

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
    fireEvent.change(screen.getByLabelText('Numbers of column D, Required rate are'), { target: { value: 'ms' } });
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
    press('Discard draft');
    press('Discard draft');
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
    fireEvent.change(screen.getByLabelText('Numbers of column D, Required rate are'), { target: { value: 'ms' } });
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
  it('shows a cell that is refused and a signal in conflict, and hides what stays as it is', async () => {
    const p = sampleProject();
    const sheets = structuredClone(sheetsOf(p));
    const s = sheets.find((x) => x.name === 'Signals')!;
    const put = (name: string, heading: string, v: string | number) => { s.rows.find((r) => r.includes(name))![s.columns.findIndex((c) => c.heading === heading)] = v; };
    put('[Calibrated Airspeed]', 'Maximum', 600);
    put('[Baro Altitude]', 'Update rate (Hz)', -5);
    const f = await xlsxFile('x', sheets);
    open(p);
    press('Import spreadsheet');
    await choose(['x.xlsx', f.bytes as Uint8Array]);
    press('Continue'); press('Continue');
    const summary = screen.getByRole('table', { name: 'What the import does' });
    expect([...summary.querySelectorAll('tr')].map((r) => [...r.children].map((c) => c.textContent))).toEqual([['In the file', 'In conflict', 'Not taken', 'No change'], ['Signals', '1', '1', String(p.signals.length - 2)]]);
    expect(summary.closest('section')!.textContent).toMatch(/1 in conflict, 1 with a cell that is not taken and \d+ without a change\./);
    expect(summary.closest('section')!.textContent).toMatch(/No change in \d+ other sheets\./);
    const rows = screen.getByRole('table', { name: 'Rows of the file' });
    expect(within(rows).getAllByRole('rowheader').map((x) => x.textContent)).toEqual(['[Calibrated Airspeed]', '[Baro Altitude]']);
    const baro = within(rows).getByRole('rowheader', { name: '[Baro Altitude]' }).closest('tr')!.textContent;
    expect(baro).toContain('Not taken: 1 cell');
    expect(baro).toContain('Update rate (Hz): “-5”');
    expect(baro).not.toContain('No change');
    // Above the rows, and open, as it is all there is.
    const notes = screen.getByRole('heading', { name: 'Not taken over from the file' });
    expect(notes.compareDocumentPosition(rows) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('button', { name: 'All but No change 2' }).getAttribute('aria-pressed')).toBe('true');
    press(/^All \d+$/);
    expect(within(screen.getByRole('table', { name: 'Rows of the file' })).getAllByRole('rowheader').length).toBeGreaterThan(50);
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
  let got: Blob[];
  beforeEach(() => {
    got = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => { got.push(b); return 'blob:x'; }, revokeObjectURL: () => {} }));
  });
  const preview = () => screen.findByRole('dialog', { name: /will not hold all of this project/ });
  const inDialog = (box: HTMLElement, name: string | RegExp) => fireEvent.click(within(box).getByRole('button', { name }));

  it('shows what would be lost before it writes, and then hands over the workbook and the CSV files', async () => {
    const p = sampleProject();
    open(p);
    press('Export workbook');
    const box = await preview();
    expect(got).toHaveLength(0);
    expect(box.textContent).toContain('Commits, releases, approvals and accepted warnings');
    expect(box.textContent).toContain('Into an empty project:');
    expect(box.textContent).toContain('Updating this project: The project keeps it.');
    expect(box.textContent).toContain('The project’s own files keep everything');
    expect(box.textContent).toMatch(/Nothing of these:.*Flight software variables of discretes/);
    inDialog(box, 'Export workbook');
    await screen.findByText(/^icd-working-copy-.*\.xlsx was/);
    expect(got).toHaveLength(1);
    expect(got[0].size).toBeGreaterThan(5000);
    expect(screen.queryByRole('dialog')).toBeNull();
    press('Export CSV files');
    inDialog(await preview(), 'Export CSV files');
    await screen.findByText(/^25 files handed to the browser/);
    expect(now.project).toBe(p);
  });

  it('writes nothing and changes nothing on Cancel', async () => {
    const p = sampleProject();
    open(p);
    press('Export workbook');
    inDialog(await preview(), 'Cancel');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(got).toHaveLength(0);
    expect(now.project).toBe(p);
    expect(now.dirty).toBe(false);
  });

  it('saves the list by itself, and stays open', async () => {
    open(sampleProject());
    press('Export workbook');
    const box = await preview();
    inDialog(box, 'Save this list');
    await within(box).findByText(/not-held\.csv was/);
    expect(got).toHaveLength(1);
    expect(await got[0].text()).toContain('Category,Record,ID');
    expect(screen.getByRole('dialog')).toBe(box);
  });

  it('asks nothing when nothing would be lost', async () => {
    open((await planCsv(emptyProject(), { Signals: 'Name,Type\nSpeed,Float' })).project);
    press('Export workbook');
    await screen.findByText(/^icd-working-copy-.*\.xlsx was/);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(got).toHaveLength(1);
  });
});
