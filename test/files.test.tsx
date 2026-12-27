import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { candidateOf, release } from '../src/core/baselines';
import type { ScreenId } from '../src/core/places';
import { addBus } from '../src/core/busEdit';
import { dbcGuide } from '../src/webview/lib/dbc/session';
import { FILES } from '../src/webview/lib/files';
import { navigate } from '../src/webview/lib/router';
import { sheetGuide } from '../src/webview/lib/sheets/session';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/core/model/types';
import { releasable } from './releaseFixture';

/* Issue #269: every way in and out from one page. */

const open = (p: Project = sampleProject(), to: ScreenId = 'baselines', param: string | undefined = to === 'baselines' ? FILES : undefined) => { act(() => navigate(to, param)); render(<ProjectProvider initial={p}><Shell /></ProjectProvider>); };
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const way = (panel: string, name: string) => within(within(screen.getByRole('heading', { name: panel }).closest('section')!).getByRole('listitem', { name }));
const quit = () => { sheetGuide.end(); dbcGuide.end(); };

beforeEach(() => { quit(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); vi.spyOn(document, 'hasFocus').mockReturnValue(true); });
afterEach(() => { quit(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each<ScreenId>(['baselines', 'signals', 'messages', 'devices', 'buses'])('is one link away from %s', (from) => {
  open(sampleProject(), from, undefined);
  act(() => navigate(from));
  fireEvent.click(screen.getByRole('link', { name: 'Import and export' }));
  expect(title()).toBe('Import and export');
  expect(within(screen.getByRole('group', { name: 'Place in the workbench' })).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Baselines', 'Import and export']);
});

it('starts both imports, and a cancelled one comes back here', () => {
  open();
  fireEvent.click(way('Import', 'Spreadsheet').getByRole('button', { name: 'Import spreadsheet' }));
  expect(title()).toBe('Choose a workbook or CSV files');
  fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
  expect(title()).toBe('Import and export');
  fireEvent.click(way('Import', 'CAN database').getByRole('button', { name: 'Import DBC' }));
  expect(title()).toMatch(/DBC/);
  fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
  expect(title()).toBe('Import and export');
});

it('exports the DBC file of the bus that is chosen, without another screen', () => {
  open(addBus(sampleProject(), 'CAN-Z', 'CAN'));
  const row = way('Export', 'CAN database');
  fireEvent.click(row.getByRole('button', { name: 'Export DBC' }));
  expect(screen.getByRole('heading', { name: 'Export CAN-A as a DBC file' })).toBeTruthy();
  fireEvent.change(row.getByLabelText('CAN bus'), { target: { value: 'CAN-Z' } });
  expect(screen.getByRole('heading', { name: 'Export CAN-Z as a DBC file' })).toBeTruthy();
});

it('exports pin lists from a baseline that has them, and says why not from another', () => {
  const p = releasable();
  const { project, error } = release(p, candidateOf(p), '9.9', 'someone', '2026-01-01T00:00:00.000Z');
  expect(error).toBeUndefined();
  open(project);
  const row = way('Export', 'Pin lists');
  const button = row.getByRole('button', { name: 'Export pin lists' }) as HTMLButtonElement;
  const old = row.getByLabelText('Baseline') as HTMLSelectElement;
  expect([old.value, button.disabled]).toEqual(['9.9', false]);
  fireEvent.change(old, { target: { value: p.baselines[0].label } });
  expect(button.disabled).toBe(true);
  expect(row.getByText(/before baselines kept/)).toBeTruthy();
});

it.each([
  ['Import', 'Software variables of one LRU', 'Signal bindings'], ['Export', 'Software variables of one LRU', 'Signal bindings'], ['Export', 'Generated requirements', 'Generated requirements'],
  ['Export', 'Latency report', '^Timing$'], ['Export', 'Checks report', 'Checks'], ['Export', 'C and C++ headers', 'Code generation'], ['Export', 'MATLAB files', 'Code generation'],
  ['Export', 'Simulation file', 'Code generation'], ['Import', 'Description package', 'LRU descriptions'], ['Export', 'Description package', 'LRU descriptions'], ['Export', 'Connection plan', 'Signal bindings'], ['Export', 'Catalogue of names', 'Software endpoints'], ['Export', 'Variables of one endpoint', 'Software endpoints'],
])('%s, %s: leads to its place', (panel, name, to) => {
  open();
  fireEvent.click(way(panel, name).getByRole('link'));
  expect(title()).toMatch(new RegExp(to, 'i'));
  if (name === 'Latency report') expect(screen.getByRole('button', { name: 'Save PDF' })).toBeTruthy();
  if (/Software/.test(name)) expect(document.activeElement!.textContent).toMatch(/^Bulk edit/);
  if (/Simulation/.test(name)) expect(document.activeElement!.textContent).toMatch(/^Simulation, SIL and HIL/);
  // The sample has no description, so both lead to where one is added or imported.
  if (/package/.test(name)) expect(document.activeElement!.textContent).toMatch(/LRU descriptions.*Import package/);
  if (/MATLAB/.test(name)) expect(document.activeElement!.textContent).toMatch(/^MATLAB and Simulink/);
});

/** Where files are written, and the entry of the page for it. A new place has to be put on the page and here. */
const PLACES: Record<string, string> = {
  'components/files/Files.tsx': 'Pin lists', 'components/sheets/SheetExport.tsx': 'Spreadsheet', 'components/dbc/ExportDbc.tsx': 'CAN database', 'components/report/ReportPanel.tsx': 'Latency report',
  'screens/Requirements.tsx': 'Generated requirements', 'screens/Checks.tsx': 'Checks report', 'screens/Software.tsx': 'Software variables of one LRU', 'components/SimulinkExport.tsx': 'MATLAB files',
  'components/WireCodecs.tsx': 'C and C++ headers', 'components/SimulationExport.tsx': 'Simulation file', 'components/library/ExportPackage.tsx': 'Description package', 'components/bindings/ExportPlan.tsx': 'Connection plan', 'components/bindings/RecorderNames.tsx': 'Catalogue of names',
  'components/endpoints/EndpointPage.tsx': 'Variables of one endpoint',
  // Lists about a change that is being made, saved where it is made.
  'components/combine/NamesStep.tsx': '', 'components/requirements/RequirementIds.tsx': '', 'components/supplier/SupplierReview.tsx': '',
  // Only a governed project has it: see governedScreens.test.tsx.
  'components/governed/Protection.tsx': '',
  // The edits that cannot be saved without the right to edit.
  'components/readOnly/ReadOnlyBar.tsx': '',
};
it('has every place that saves a file', () => {
  const dir = 'src/webview/';
  const found = readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.tsx') && /\bsave(File|Bytes)\(/.test(readFileSync(dir + f, 'utf8')));
  expect(found.sort()).toEqual(Object.keys(PLACES).sort());
  open();
  for (const name of new Set(Object.values(PLACES))) if (name) expect(way('Export', name)).toBeTruthy();
});
