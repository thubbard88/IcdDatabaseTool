import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { helpPlan } from '../src/extension/helpTab';
import { designOfStored, kept } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { Closest } from '../src/webview/components/installed/Closest';
import { replacedWhat } from '../src/webview/lib/bindings/replacedNames';
import { formOf, replaceSignal } from '../src/webview/lib/editSignal';
import { editRecords } from '../src/webview/lib/editRecords';
import { alsoExpected } from '../src/webview/lib/expected/ownCopy';
import { receiversAfter, wireChanges } from '../src/webview/lib/expected/wireChanges';
import { FILES } from '../src/webview/lib/files';
import { HELP_PAGES } from '../src/webview/lib/help';
import { navigate } from '../src/webview/lib/router';
import { sheetGuide } from '../src/webview/lib/sheets/session';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { puffin, withSecondAhrs } from './puffin';
import { signalNamed } from './puffinSignal';

/* What a check in a real window found in the work on issue #385. */

const NEW = 'ICD-SIG-900001';
let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const show = (p: Project, ...to: Parameters<typeof navigate>) => { act(() => navigate(...to)); return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
const design = (p: Project) => designOfStored(kept(p));
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
beforeEach(() => { sheetGuide.end(); window.location.hash = ''; vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); sheetGuide.end(); vi.restoreAllMocks(); });

describe('help that is asked for again', () => {
  // As VS Code 1.85 and 1.151 report them.
  const help = (page = 'start.md') => ({ label: `Preview ${page}`, input: { viewType: 'mainThreadWebview-markdown.preview' } });
  const bench = { label: 'ICD Workbench', input: { viewType: 'mainThreadWebview-icdWorkbench' } };
  const text = { label: 'notes.md', input: {} };
  const plan = (...columns: { label: string; input: unknown }[][]) => helpPlan(columns.map((tabs, i) => ({ viewColumn: i + 1, tabs })), HELP_PAGES);
  const focus = (column: number, name: string) => ({ column, command: `workbench.action.focus${name}EditorGroup` });
  it('takes the preview there is, from the column before it', () => {
    expect(plan([bench], [help()])).toEqual({ close: [], first: focus(1, 'First'), show: 'markdown.showPreviewToSide' });
    expect(plan([bench], [help('check.md')])).toEqual({ close: [], first: focus(1, 'First'), show: 'markdown.showPreviewToSide' });
    expect(plan([text], [bench], [help()])).toEqual({ close: [], first: focus(2, 'Second'), show: 'markdown.showPreviewToSide' });
    expect(plan([help()], [bench])).toEqual({ close: [], first: focus(1, 'First'), show: 'markdown.showPreview' });
  });
  it('opens beside the workbench, whichever column has the focus', () => {
    expect(plan([bench])).toEqual({ close: [], first: focus(1, 'First'), show: 'markdown.showPreviewToSide' });
    expect(plan([text], [bench])).toEqual({ close: [], first: focus(2, 'Second'), show: 'markdown.showPreviewToSide' });
    expect(plan([bench], [{ ...help(), label: 'Preview README.md' }]).first).toEqual(focus(1, 'First'));
    expect(plan()).toEqual({ close: [], show: 'markdown.showPreview' });
  });
  it('does not stay over the workbench', () => {
    const over = help();
    expect(plan([bench, over], [help()])).toEqual({ close: [over], first: focus(1, 'First'), show: 'markdown.showPreviewToSide' });
    expect(plan([bench, over])).toEqual({ close: [over], first: focus(1, 'First'), show: 'markdown.showPreviewToSide' });
  });
});

describe('a new delay on a committed signal that receivers expect', () => {
  const replaced = async () => { const p = await puffin(); const s = signalNamed(p, '[Pitch Angle]'); return { p, s, q: replaceSignal(p, s.id, { ...formOf(s), latencyMs: '25' }, NEW) }; };
  it('offers no copy that the receivers would refuse', async () => {
    const { p, q } = await replaced();
    expect(alsoExpected(design(p), design(q))).toEqual([]);
    expect(receiversAfter(design(p), design(q)).refuse).toEqual([]);
  });
  it('says which row is the old signal and which the new', async () => {
    const { p, s, q } = await replaced();
    const rows = wireChanges(design(p), design(q)).filter((x) => x.what.startsWith('AH3_ATTITUDE'));
    expect(rows).toEqual([
      { what: `AH3_ATTITUDE · [Pitch Angle], old (${s.id}) · Signal`, before: 'sent', after: 'not sent' },
      { what: `AH3_ATTITUDE · [Pitch Angle], new (${NEW}) · Signal`, before: 'not sent', after: 'sent' },
    ]);
  });
  it('has one way to go on, and all receivers keep it', async () => {
    const p = await puffin();
    const s = signalNamed(p, '[Pitch Angle]');
    show(p, 'signals', s.id);
    press('Replace signal');
    fireEvent.change(screen.getByRole('textbox', { name: /^Specified delay/ }), { target: { value: '25' } });
    press('Review replacement');
    const review = screen.getByRole('group', { name: 'Review of the replacement' });
    expect(review.textContent).toContain('21 names in software and recorders: 5 in the ICD and 16 signal bindings beside it');
    press(/^Create ICD-SIG-/);
    const ask = within(screen.getByRole('dialog'));
    expect(ask.queryByRole('button', { name: 'Give the sender its own copy' })).toBeNull();
    expect(ask.getByText(/^The new signal takes the place of the old one at the sender and in what the receivers expect/)).toBeTruthy();
    const go = ask.getByRole('button', { name: /^Change/ }) as HTMLButtonElement;
    expect(go.className).toContain('primary');
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    const fresh = store.project.signals.find((x) => x.replaces === s.id)!;
    expect(receiversAfter(design(p), design(store.project)).refuse).toEqual([]);
    expect(design(store.project).definitions.filter((x) => x.revisions.some((r) => r.signalIds.includes(fresh.id)))).toHaveLength(2);
  });
});

/** PFD-1 has a second need for an attitude, and reads it from AHRS-2. */
const standby = async () => editRecords(await withSecondAhrs(true), (d) => {
  const next = structuredClone(d);
  const pfd = next.devices.find((x) => x.name === 'PFD-1')!;
  const inputs = next.interfaces.flatMap((x) => x.revisions).find((r) => r.id === pfd.interfaceRevision)!.inputs;
  const attitude = inputs.find((i) => i.name === 'Attitude')!;
  inputs.push({ ...structuredClone(attitude), id: attitude.id.replace(/\d+$/, '9'), name: 'Standby attitude', ports: ['A429-RX2'] });
  next.subscriptions.push({ id: 'ICD-SUB-900001', messageId: 'ICD-MSG-900001', device: pfd.id, input: inputs.at(-1)!.id });
  return { design: next, problems: [], notes: [] };
}).project;

describe('what is said of senders', () => {
  it('names the one that fits and is used for another need', async () => {
    show(await standby(), 'devices', 'PFD-1', { show: 'receives' });
    press('Change source of Standby attitude');
    const table = screen.getByRole('table', { name: 'Needs' });
    expect(within(table).getByText('AHRS-1.AH3_ATTITUDE fits, but PFD-1 takes it for Attitude already. An LRU takes a message once.')).toBeTruthy();
    expect(table.textContent).toContain('No other source is free for Standby attitude.');
    expect(table.textContent).not.toMatch(/No (other )?LRU (sends|publishes)/);
  });
  it('does not count the source it has as nobody', async () => {
    const p = await standby();
    const input = design(p).interfaces.flatMap((x) => x.revisions).flatMap((r) => r.inputs).find((i) => i.name === 'Standby attitude')!;
    render(<ProjectProvider initial={p}><Closest project={{ ...p, messages: p.messages.filter((m) => m.id === 'ICD-MSG-900001') }} device="PFD-1" input={input} not="ICD-MSG-900001" back={{ label: '' }} /></ProjectProvider>);
    expect(screen.getByText('No other LRU sends any signal of what it accepts.')).toBeTruthy();
  });
  it('names who sends a message that is the only one of its name', async () => {
    const p = await puffin();
    show(p, 'messages', p.messages.find((m) => m.name === 'AH3_ATTITUDE')!.id);
    expect(document.body.textContent).toContain('the message as AHRS-1 sends it');
    expect(document.body.textContent).not.toContain('as nobody sends it');
  });
});

describe('counts say what they count', () => {
  it('in Fill many, with a discrete among them', async () => {
    const p = await puffin();
    show({ ...p, mappings: p.mappings.filter((m) => m.device !== 'PFD-1') }, 'software', 'PFD-1', { show: 'fill' });
    const form = within(screen.getByRole('region', { name: 'Names to fill in' }));
    expect(form.getByRole('status').textContent).toMatch(/^\d+ variables to make: \d+ paths and 1 discrete\./);
  });
  it('among the names of a replaced signal', async () => {
    const p = await puffin();
    const s = signalNamed(p, '[Pitch Angle]');
    const x = replacedWhat(p, replaceSignal(p, s.id, { ...formOf(s), latencyMs: '25' }, NEW));
    expect([x.names.length, x.inIcd]).toEqual([21, 5]);
  });
  it('in an upgrade, where only Flight software is meant', async () => {
    const p = await puffin();
    const d = design(p);
    const adu = d.interfaces.find((x) => x.revisions.length > 1)!;
    show(p, 'descriptions', undefined, { interface: adu.id, tab: 'revisions' });
    fireEvent.click(screen.getAllByRole('button', { name: /^Upgrade LRUs to / })[0]);
    fireEvent.click(within(screen.getByRole('table', { name: 'LRUs to upgrade' })).getAllByRole('checkbox')[0]);
    const box = await screen.findByRole('region', { name: /^Upgrade LRUs: / });
    await waitFor(() => expect(box.textContent).toMatch(/Flight software variables: \d+/));
    expect(box.textContent).toMatch(/\d+ paths · \d+ names on these paths/);
    // One word for a word of ARINC 429, as everywhere else.
    expect(box.textContent).toMatch(/ADU_AIR_DATA_429, label 213: rate/);
    expect(box.textContent).not.toMatch(/word \d{3}/);
  });
});

describe('a table of labels in the import', () => {
  it('has Open in Paste rows as its main button, and says what the import leaves out', async () => {
    show(await puffin(), 'baselines', FILES);
    press('Import spreadsheet');
    const bytes = readFileSync('samples/puffin-p212/supplier/borealis-ah3-labels.csv');
    fireEvent.change(screen.getByLabelText('Spreadsheet to import'), { target: { files: [Object.assign(new File([bytes as unknown as BlobPart], 'borealis-ah3-labels.csv'), { arrayBuffer: () => Promise.resolve(new Uint8Array(bytes).slice().buffer) })] } });
    const paste = await screen.findByRole('button', { name: 'Open in Paste rows' });
    expect(paste.className).toContain('primary');
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    const other = screen.getByRole('button', { name: 'Continue without the words' });
    expect(other.className).not.toContain('primary');
    expect(screen.getByText(/leaves out Label, Update rate, Resolution, Accuracy, First bit, Bits and Sign\.$/)).toBeTruthy();
    // The step after it is the import as it is for any file.
    fireEvent.click(other);
    expect(screen.getByRole('button', { name: 'Continue' }).className).toContain('primary');
  });
});

it('a long source does not make the table of needs wider than its card', () => {
  // The browser asks a list for the width of its longest option, unless the width is given.
  expect(readFileSync('src/webview/components/installed/receives.css', 'utf8')).toMatch(/\.rcv-table select \{ width: 0; min-width: 100%;/);
});
