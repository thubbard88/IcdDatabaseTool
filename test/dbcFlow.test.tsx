import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { dbcGuide } from '../src/webview/lib/dbc/session';
import { keptText, restoreDrafts } from '../src/webview/lib/guided';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { canProject, dbcText } from './dbcFixture';

/* Issue #185 through the whole app: from Buses, over the comparison, to one edit that Undo takes back; and the export. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project) => { act(() => navigate('buses')); return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const choose = async (text: string, name = 'engine.dbc') => {
  const bytes = new TextEncoder().encode(text);
  fireEvent.change(screen.getByLabelText('DBC file to import'), { target: { files: [Object.assign(new File([bytes], name), { arrayBuffer: () => Promise.resolve(bytes.buffer) })] } });
  await screen.findByText(name);
};
const row = (name: string) => within(screen.getByRole('table', { name: 'Messages and nodes of the file' })).getByRole('rowheader', { name }).closest('tr')!;

beforeEach(() => { dbcGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); dbcGuide.end(); vi.restoreAllMocks(); });

describe('import', () => {
  it('shows everything first, asks about conflicts, and is one edit', async () => {
    const p = canProject();
    open(p);
    press('Import DBC');
    expect(title()).toBe('Choose the DBC file and the bus');
    press('Continue');
    expect(screen.getByRole('alert').textContent).toContain('Choose a DBC file.');
    await choose(dbcText('classic.dbc'));
    expect(screen.getByText('5 messages, 13 signals and 3 nodes, read as UTF-8.')).toBeTruthy();
    press('Continue');

    expect(title()).toBe('Compare it with the project');
    expect(row('Engine_Speeds').textContent).toContain('In conflict');
    expect(screen.getByText(/^Attribute GenMsgSendType/)).toBeTruthy();
    press('Continue to review');
    expect(title()).toBe('Compare it with the project');
    expect(screen.getByRole('alert').textContent).toContain('Pump_State: decide what to do.');
    fireEvent.change(screen.getByLabelText(/^Pump_State has different named values/), { target: { value: 'apart' } });
    expect(row('Engine_Speeds').textContent).toContain('New');
    fireEvent.click(screen.getByRole('checkbox', { name: /^Take Orphan/ }));
    expect(row('Orphan').textContent).toContain('Left out');
    expect(now.project).toBe(p);
    press('Continue to review');

    expect(title()).toBe('Review and apply');
    const box = screen.queryByRole('checkbox', { name: /^Apply with th/ });
    if (box) fireEvent.click(box);
    press('Apply to working copy, with 3 new receivers');
    expect(title()).toBe('engine.dbc is in the working copy');
    expect(now.project.messages.map((m) => m.name)).toEqual(['Engine_Speeds', 'Fuel_Data', 'Vibration', 'Display_Alive']);
    press('Undo this import');
    await waitFor(() => expect(now.project).toBe(p));
  });

  it('does not apply a file that changes nothing', async () => {
    open(canProject());
    press('Import DBC');
    await choose('BU_: \nBO_ 1 M: 9 A\n');
    press('Continue');
    press('Continue to review');
    expect(screen.getByText(/^Nothing would change/)).toBeTruthy();
    expect(row('M').textContent).toMatch(/Left out.*Line 2/);
  });

  it('keeps the draft while the workbench is closed', async () => {
    const p = canProject();
    open(p);
    press('Import DBC');
    await choose(dbcText('fd.dbc'), 'nav.dbc');
    const text = keptText(p)!;
    act(() => dbcGuide.end());
    act(() => expect(restoreDrafts(text, p, { opening: now.opening })).toEqual([]));
    expect(dbcGuide.current()!.draft.file!.name).toBe('nav.dbc');
  });
});

it('exports a bus, and says what the file does not hold', () => {
  open(sampleProject());
  fireEvent.click(within(screen.getByRole('group', { name: 'Buses' })).getByRole('button', { name: /^CAN-A/ }));
  press('Export DBC');
  expect(screen.getByRole('heading', { name: 'Export CAN-A as a DBC file' })).toBeTruthy();
  expect(screen.getByText('1 message will be in the file.')).toBeTruthy();
  expect(screen.getByText(/The byte order of its layout is not recorded/)).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Save DBC file' }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.change(screen.getByLabelText('Version'), { target: { value: '2.3' } });
  expect(screen.getByText(/will be in the file|nothing to export|has no CAN bus/)).toBeTruthy();
});
