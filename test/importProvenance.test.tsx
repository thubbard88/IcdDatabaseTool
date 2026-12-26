import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { valueRowsOf, choicesOf } from '../src/webview/lib/endToEndPath';
import { FILES } from '../src/webview/lib/files';
import { navigate } from '../src/webview/lib/router';
import { importProblems, newImport, planOf, withFiles, withUses } from '../src/webview/lib/sheets/draft';
import { openColumns, propose, SKIP, sourcesOf, withColumn, type Use } from '../src/webview/lib/sheets/mapping';
import { sheetGuide } from '../src/webview/lib/sheets/session';
import { sheetsOf, xlsxFile } from '../src/webview/lib/sheets/workbook';
import { readFile } from '../src/webview/lib/sheets/files';
import { emptyProject } from '../src/webview/model/empty';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { fromFiles, toFiles } from './present';
import { csvOf, plan, planCsv, utf8 } from './sheetFixture';

/* Issue 374, import provenance: what a supplier sheet says is sent never becomes what the aircraft requires. */

const saved = (p: Project) => named(fromFiles(toFiles(p)));
beforeEach(() => { sheetGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); sheetGuide.end(); vi.restoreAllMocks(); });

/** An aircraft with an ADC that sends Airspeed to an FCC on ARINC 429, with what it requires of it or without. */
const aircraft = async (need: boolean) => (await planCsv(emptyProject(), {
  Subsystems: 'Name\nAir data',
  Signals: `Name,Type,Unit,Minimum,Maximum,Required rate,Required resolution\nAirspeed,Float,kt,0,500,${need ? '25 Hz,0.25' : ','}`,
  Buses: 'Name,Bus type,Bit rate (bit/s)\nA429,ARINC 429,100000',
  LRUs: 'Name\nADC\nFCC',
  Ports: 'LRU,Port,Bus,Role\nADC,TX1,A429,Transmitter\nFCC,RX1,A429,Receiver',
  Messages: 'Name,Subsystem\nAirData,Air data',
  Message_signals: 'Message,Signal\nAirData,Airspeed',
})).project;
const SUPPLIER = 'Signal name,Data type,Msg Name,Label,Update rate,Start bit,Length,Raw type,Resolution\nAirspeed,Float,AirData,206,50,11,18,u32,0.125';
/** The supplier's one table, read as it is proposed, and then the routing of the aircraft. */
const supplied = async (p: Project) => {
  const files = await csvOf({ supplier: SUPPLIER });
  const proposed = propose(files);
  // The person gives the bus, says how labels and rates are written, and reads the table as transmissions too.
  const uses: Use[] = [
    ...proposed.slice(0, 2), { ...proposed[0], to: 'transmissions', columns: { '2': 'message' }, same: { bus: 'A429' } },
    ...proposed.slice(2).map((u) => ({ ...u, same: { ...u.same, bus: 'A429' }, units: { ...u.units, address: 'label', ...(u.to === 'frames' ? { rateHz: 'Hz' } : {}) } })),
  ];
  const got = plan(p, files, {}, uses);
  const routed = await planCsv(got.project, { Routing: 'Message,LRU,Role\nAirData,ADC,Publishes\nAirData,FCC,Receives' });
  return { files, uses, got, p: routed.project };
};
const verdicts = (p: Project) => {
  const s = p.signals[0];
  const rows = valueRowsOf(p, choicesOf(p, 'FCC', s.id)[0]);
  return ['rate', 'resolution'].map((k) => rows.find((r) => r.key === k)!.verdict);
};

describe('a supplier table with an update rate and a resolution', () => {
  it('is proposed as what is sent, not as what is required', async () => {
    const files = await csvOf({ supplier: SUPPLIER });
    const uses = propose(files);
    const at = (to: string, key: string) => Object.entries(uses.find((u) => u.to === to)!.columns).find(([, k]) => k === key)?.[0];
    expect([at('frames', 'rateHz'), at('fields', 'code.scale')]).toEqual(['4', '8']);
    expect([at('signals', 'rateHz'), at('signals', 'resolution')]).toEqual([undefined, undefined]);
    expect(openColumns(uses, uses.find((u) => u.to === 'signals')!, sourcesOf(files)[0].grid, false)).toEqual([]);
  });

  it.each([[true, ['meets', 'meets']], [false, ['unknown', 'unknown']]])('keeps sent and required apart after a save, with requirements %s', async (need, say) => {
    const { p } = await supplied(await aircraft(need));
    const q = saved(p);
    const s = q.signals[0];
    const frame = q.realizations[0].frames[0];
    expect(frame.rateHz).toBe(50);
    expect(frame.layout!.fields[0].code).toMatchObject({ scale: 0.125 });
    expect([s.rateHz, s.resolution]).toEqual(need ? [25, '0.25'] : [undefined, undefined]);
    expect(verdicts(q)).toEqual(say);
  });
});

describe('a column that can mean two things', () => {
  const file = () => csvOf({ Signals: 'Name,Type,Unit,Update rate,Resolution\nSpeed,Float,kt,50,0.125' });

  it('waits until somebody maps it or skips it', async () => {
    const d = withFiles(newImport(), await file());
    expect(importProblems(emptyProject(), d)[2].map((x) => x.text)).toEqual(['Signals, column D, Update rate: say what it is, or skip it.', 'Signals, column E, Resolution: say what it is, or skip it.']);
    expect(planOf(emptyProject(), d)).toBeUndefined();
    const grid = sourcesOf(await file())[0].grid;
    const said = withUses(d, ([u]) => { const x = withColumn(withColumn(u, grid, '3', 'rateHz'), grid, '4', SKIP); return [{ ...x, units: { rateHz: 'Hz' } }]; });
    expect(importProblems(emptyProject(), said)[2]).toEqual([]);
    const s = planOf(emptyProject(), said)!.project.signals[0];
    expect([s.rateHz, s.resolution]).toEqual([50, undefined]);
  });

  it('is shown with an example, a destination and its meaning, and can be skipped', async () => {
    act(() => navigate('baselines', FILES));
    render(<ProjectProvider initial={emptyProject()}><Shell /></ProjectProvider>);
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    press('Import spreadsheet');
    const bytes = utf8('Name,Type,Update rate\nSpeed,Float,50');
    fireEvent.change(screen.getByLabelText('Spreadsheet to import'), { target: { files: [Object.assign(new File([bytes as unknown as BlobPart], 'Signals.csv'), { arrayBuffer: () => Promise.resolve(bytes.slice().buffer) })] } });
    await waitFor(() => expect(screen.queryByText('Reading…')).toBeNull());
    press('Continue');
    const table = screen.getByRole('table', { name: /^Columns of/ });
    expect(within(table).getAllByRole('columnheader').map((x) => x.textContent)).toEqual(['Column', 'Heading', 'Example value', 'Read as', 'Meaning', 'Numbers are']);
    const row = () => within(table).getByRole('rowheader', { name: 'Update rate' }).closest('tr')!;
    expect(row().textContent).toMatch(/50.*Choose.*Not classified\. A supplier usually means the rate it sends\./);
    press('Continue');
    expect(screen.getByRole('alert').textContent).toContain('column C, Update rate: say what it is, or skip it.');
    fireEvent.change(within(table).getByLabelText('Column C, Update rate is'), { target: { value: 'skip' } });
    expect(row().textContent).toContain('Nothing is taken from it.');
    press('Continue');
    press('Continue to review');
    expect(screen.getByRole('list', { name: /^Where the columns of/ }).textContent).toMatch(/Column C, Update rate: skippedExample: 50/);
  });
});

describe('a round trip of the workbench', () => {
  it('keeps the requirements, from a workbook, from all CSV files and from the one sheet of signals', async () => {
    const p = await aircraft(true);
    const f = await xlsxFile('x', sheetsOf(p));
    const book = await readFile(f.name, f.bytes as Uint8Array);
    const sheet = sheetsOf(p).find((s) => s.name === 'Signals')!;
    const alone = await csvOf({ Signals: [sheet.columns.map((c) => c.heading), ...sheet.rows].map((r) => r.map((v) => v ?? '').join(',')).join('\n') });
    for (const files of [[book], alone]) {
      const s = plan(emptyProject(), files).project.signals[0];
      expect([s.rateHz, s.resolution]).toEqual([25, '0.25']);
    }
  });
});
