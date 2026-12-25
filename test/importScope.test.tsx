import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { planImport } from '../src/webview/lib/dbc/import';
import { parseDbc } from '../src/webview/lib/dbc/parse';
import { dbcBuses } from '../src/webview/lib/dbc/draft';
import { dbcGuide } from '../src/webview/lib/dbc/session';
import { exportPackage } from '../src/webview/lib/library/package';
import { navigate } from '../src/webview/lib/router';
import { sheetGuide } from '../src/webview/lib/sheets/session';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { canProject, CHOICES, dbcText } from './dbcFixture';
import { done, threeAdcs } from './instances/fixtures';
import { editDefinition, editInterface, release, reviseFrom } from '../src/webview/lib/instances/revisions';
import { planCsv, utf8 } from './sheetFixture';

/* Issue #325: each way of importing says what it brings and needs, and none invents a bus. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project, ...to: Parameters<typeof navigate>) => { act(() => navigate(...to)); return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const NEEDS_BUS = 'Import DBC needs a CAN or CAN FD bus to compare the file with.';

beforeEach(() => { sheetGuide.end(); dbcGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); sheetGuide.end(); dbcGuide.end(); vi.restoreAllMocks(); });

describe('Add a description', () => {
  const described = (name: string) => {
    const button = screen.getByRole('button', { name });
    return document.getElementById(button.getAttribute('aria-describedby')!)!.textContent;
  };
  it('says for each way in what it brings and needs, and that nothing reads a PDF', () => {
    open(emptyProject(), 'descriptions');
    expect(described('Start with the part and its ports')).toMatch(/PDF or a paper ICD, which nothing reads automatically.*Add word.*Add frame/);
    expect(described('Start with what it sends and needs')).toMatch(/brings the messages it sends and the inputs it needs/);
    expect(described('Import package')).toMatch(/Brings one released revision.*needs a library package \(\.icdlib\.json\)/);
    expect(described('Import spreadsheet')).toMatch(/Brings the rows.*needs an \.xlsx workbook or CSV files/);
    const dbc = screen.getByRole('link', { name: 'Import it under Connections' });
    expect(dbc.getAttribute('href')).toBe('#/buses');
    expect(dbc.parentElement!.textContent).toMatch(/needs a CAN or CAN FD bus.*the project has none yet/);
    expect(screen.queryByRole('button', { name: /PDF|DBC/ })).toBeNull();
  });
  it('starts the spreadsheet import and changes nothing by it', () => {
    const p = emptyProject();
    open(p, 'descriptions');
    press('Import spreadsheet');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Choose a workbook or CSV files');
    expect(now.project).toBe(p);
  });
});

describe('the line about the bus of a DBC file', () => {
  it('is said only where there is no CAN or CAN FD bus', () => {
    const p = sampleProject();
    expect(dbcBuses(p).length).toBeGreaterThan(0);
    open(p, 'buses');
    expect(screen.queryByText(NEEDS_BUS)).toBeNull();
    cleanup();
    open({ ...p, buses: p.buses.filter((b) => !dbcBuses(p).includes(b)) }, 'buses');
    expect(screen.getByText(NEEDS_BUS)).toBeTruthy();
  });
});

describe('a supplier package', () => {
  it('names its revision and what it depends on before Import, and makes no bus or LRU', async () => {
    const s = threeAdcs();
    let d = done(reviseFrom(s.d, s.definition, '1.3', s.newId));
    const definition = d.definitions[0].revisions[1].id;
    d = done(editDefinition(d, definition, (c) => { c.encodings[0].frames[0].rateHz = 100; return c; }, s.newId));
    d = done(reviseFrom(d, s.interface, '1.3', s.newId));
    const r3 = d.interfaces[0].revisions[1].id;
    d = done(editInterface(d, r3, (c) => ({ ...c, outputs: c.outputs.map((o) => ({ ...o, definition })) }), s.newId));
    for (const id of [definition, r3]) d = done(release(d, id, 'A. Reviewer', '2026-12-24'));
    const { text, pack } = exportPackage(d, r3, { namespace: 'example-avionics-482137', supplier: 'Example Avionics' });
    const p = emptyProject();
    open(p, 'descriptions', undefined, { show: 'package' });
    await act(async () => { fireEvent.change(screen.getByLabelText('Library package to import'), { target: { files: [new File([text], 'a.icdlib.json')] } }); await new Promise((r) => setTimeout(r, 30)); });
    const form = screen.getByRole('region', { name: 'Import a library package' });
    expect(form.textContent).toMatch(/Revision 1\.3 of ADC-500 air data, released 2026-12-24, made from 1\.2\. It sends 1 message and needs \d inputs?\./);
    const on = within(form).getByRole('group', { name: 'What it depends on' });
    const groups = [...on.querySelectorAll('summary')].map((x) => x.textContent);
    expect(groups).toContain(`${pack!.content.signals.length} signals`);
    expect(groups).toContain('2 message definition revisions');
    expect(groups).toContain('1 earlier revision of the interface');
    expect(groups.join()).not.toMatch(/not in the file/);
    expect([...on.querySelectorAll('li')]).toHaveLength(pack!.dependencies.length);
    expect(now.project).toBe(p);
    press('Import');
    expect([now.project.buses, now.project.devices]).toEqual([[], []]);
  });
});

describe('a spreadsheet', () => {
  it('says which column is read as what and which rows are left out, where it is applied', async () => {
    const p = emptyProject();
    open(p, 'baselines', 'import:spreadsheet');
    const bytes = utf8('Name,Type,Remark\nPump on,Boolean,x\nOdd,BCD,y');
    fireEvent.change(screen.getByLabelText('Spreadsheet to import'), { target: { files: [Object.assign(new File([bytes as unknown as BlobPart], 'Signals.csv'), { arrayBuffer: () => Promise.resolve(bytes.slice().buffer) })] } });
    await waitFor(() => expect(screen.queryByText('Reading…')).toBeNull());
    press('Continue'); press('Continue'); press('Continue to review');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Review and apply');
    expect(screen.getByText('Signals, read as Signals: 2 columns')).toBeTruthy();
    expect(screen.getByText('Column B, Type: Type')).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Rows left out' }).textContent).toMatch(/Signals, row 3: .*Odd.*Type is missing/);
    // The column that is not read is still told, and the row left out is not told twice.
    expect(screen.getByText('Columns that are not read: 1')).toBeTruthy();
    expect(screen.queryByText(/^Rows that are left out/)).toBeNull();
    expect(now.project).toBe(p);
  });
});

describe('no import makes a bus that was not asked for', () => {
  it('a spreadsheet without a sheet of buses makes none, also where a row names one', async () => {
    const p = emptyProject();
    const plan = await planCsv(p, { Signals: 'Name,Type\nPump on,Boolean', Transmissions: 'Message,Bus\nPump state,CAN-X' });
    expect(plan.project.buses).toEqual([]);
  });
  it('a DBC file changes no list of buses, and does nothing without the one it is for', () => {
    const dbc = parseDbc(dbcText('classic.dbc'));
    const p = canProject();
    const plan = planImport(p, p.buses[0].name, dbc, CHOICES);
    expect(plan.project.messages.length).toBeGreaterThan(p.messages.length);
    expect(plan.project.buses.map((b) => b.name)).toEqual(p.buses.map((b) => b.name));
    const none = emptyProject();
    expect(planImport(none, 'CAN-X', dbc, CHOICES).project).toBe(none);
  });
});
