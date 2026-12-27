import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/core/stored/names';
import { designOfStored, kept } from '../src/core/stored/records';
import { Shell } from '../src/webview/App';
import { projectWith } from '../src/core/editRecords';
import { enterRows, fill, type TableRow } from '../src/webview/lib/descriptions/table/rows';
import { frameAddress } from '../src/core/frames';
import { asBus } from '../src/core/eligibility';
import { fromFiles, toFiles } from './present';
import { install } from '../src/core/instances/installations';
import { saveType } from '../src/core/interfaces';
import { navigate } from '../src/webview/lib/router';
import { emptyProject } from '../src/core/model/empty';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { DeviceType, Project } from '../src/core/model/types';

/* The same signals on a second port, their requirements, and a supplier's table pasted, each in one table (#370: J4, J7). */

const TYPE: DeviceType = { id: 'T-1', name: 'Fuel computer', ports: [{ id: 'CAN1', protocol: 'CAN', direction: 'Transmit' }, { id: 'A1', protocol: 'ARINC 429', direction: 'Transmit' }] };
const NAMES = ['Left', 'Right', 'Centre', 'Total', 'Flow left', 'Flow right', 'Temp left', 'Temp right', 'Density', 'Mass'];

let made = 100;

/** A description that sends ten signals on CAN and none on ARINC 429. */
function tenOnCan(): Project {
  const p = saveType(emptyProject(), TYPE);
  const d = designOfStored(kept(p));
  const at = { type: TYPE, port: TYPE.ports[0] };
  const rows: TableRow[] = NAMES.map((name, i) => ({ key: name, output: '', signalId: '', kind: 'add', given: { type: 'float', name, unit: 'kg', min: '0', max: '1000', scale: '0.5', rate: '10', address: `0x10${Math.floor(i / 4)}` } }));
  const got = enterRows(p, d, at, rows, fill(p, d, at, rows, {}, () => true), { bytes: '8', message: { output: '', name: 'Fuel_status', subsystem: '+', newSubsystem: 'Fuel' } }, () => true, (kind, within) => `${within ? `${within}-` : 'ICD-'}${kind}-${++made}`);
  expect(got.problems).toEqual({});
  return projectWith(p, got.result.design);
}

/** Two LRUs of the description, so that they share its message. */
function sentByTwo(d: ReturnType<typeof designOfStored>) {
  return ['A', 'B'].reduce((x, channel) => {
    const got = install(x, { name: `FC-${channel}`, title: 'Fuel computer', typeId: TYPE.id, interfaceRevision: x.interfaces[0].revisions.at(-1)!.id, diagram: { x: 0, y: 0 } }, (kind, within) => `${within ? `${within}-` : 'ICD-'}${kind}-${++made}`);
    expect(got.problems).toEqual([]);
    return got.design;
  }, d);
}

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
let clicks = 0;
/** A click or a choice. What is typed is not counted. */
const click = (el: Element, init?: object) => { clicks += 1; fireEvent.click(el, init); };
const press = (name: string | RegExp) => click(screen.getByRole('button', { name }));
const type = (name: string, value: string) => fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });
const design = () => designOfStored(kept(store.project));
const open = (p: Project) => {
  act(() => navigate('descriptions', undefined, { type: TYPE.id, tab: 'sends' }));
  render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>);
};

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; clicks = 0; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('J4: ten signals on a second port', () => {
  it('takes one button, ten labels and Save, and one Undo takes them back', () => {
    open(tenOnCan());
    const before = store.project;
    press('Add from another port on A1');
    const table = screen.getByRole('table', { name: 'Words on A1' });
    expect(within(table).getAllByRole('row')).toHaveLength(11);
    // Nothing is complained of before anything is typed.
    expect(within(table).queryAllByRole('alert')).toEqual([]);
    NAMES.forEach((_, i) => type(`Label of [${NAMES[i]}]`, (0o201 + i).toString(8)));
    press('Apply 10 signals');
    expect(clicks).toBe(2);
    expect(screen.queryByRole('table', { name: 'Words on A1' })).toBeNull();
    const words = design().definitions[0].revisions.at(-1)!.encodings.find((e) => e.name === 'ARINC 429')!.frames;
    expect(words).toHaveLength(10);
    expect(words.map((f) => frameAddress(asBus('ARINC 429'), f))).toHaveLength(10);
    act(() => { store.undo(); });
    expect(store.project.signals).toEqual(before.signals);
    expect(design().definitions[0].revisions.at(-1)!.encodings).toHaveLength(1);
  }, 60_000);

  it('moves to the next row after a label of three digits and on Enter, and keeps a refused row in sight', () => {
    open(tenOnCan());
    press('Add from another port on A1');
    const label = (n: string) => screen.getByRole('textbox', { name: `Label of [${n}]` });
    expect(document.activeElement).toBe(label('Left'));
    type('Label of [Left]', '20');
    type('Label of [Left]', '203');
    expect(document.activeElement).toBe(label('Right'));
    fireEvent.keyDown(label('Right'), { key: 'Enter' });
    expect(document.activeElement).toBe(label('Centre'));
    type('Label of [Right]', '203');
    press('Apply 10 signals');
    expect(screen.getByText(/Not applied\. 9 rows have a problem/)).toBeTruthy();
    expect(label('Right').getAttribute('aria-invalid')).toBe('true');
    press('Leave these rows out');
    press('Apply 1 signal');
    expect(design().definitions[0].revisions.at(-1)!.encodings[1].frames).toHaveLength(1);
  }, 60_000);
});

describe('J4 where an LRU is installed', () => {
  it('shows what it does to the LRU once, and applies it in one step', () => {
    const p = tenOnCan();
    const before = designOfStored(kept(p));
    const got = install(before, { name: 'FQC-1', title: 'Fuel computer', typeId: TYPE.id, interfaceRevision: before.interfaces[0].revisions[0].id, subsystemId: before.subsystems[0].id, diagram: { x: 0, y: 0 } }, (kind) => `ICD-${kind}-${++made}`);
    expect(got.problems).toEqual([]);
    // As it is when opened from its files.
    open(named(fromFiles(toFiles(projectWith(p, got.design)))));
    press('Add from another port on A1');
    NAMES.forEach((n, i) => type(`Label of [${n}]`, (0o201 + i).toString(8)));
    press('Apply 10 signals');
    press('Change');
    expect(clicks).toBe(3);
    expect(design().definitions[0].revisions.at(-1)!.encodings).toHaveLength(2);
  }, 60_000);
});

describe('J4 the other way round', () => {
  it('puts ten words into frames of CAN: an ID for each, and Save', () => {
    const p0 = saveType(emptyProject(), TYPE);
    const d0 = designOfStored(kept(p0));
    const at = { type: TYPE, port: TYPE.ports[1] };
    const words: TableRow[] = NAMES.map((name, i) => ({ key: name, output: '', signalId: '', kind: 'add', given: { type: 'float', name, unit: 'kg', min: '-1000', max: '1000', scale: '0.5', rate: '10', label: (0o201 + i).toString(8) } }));
    const got = enterRows(p0, d0, at, words, fill(p0, d0, at, words, {}, () => true), { bytes: '8', message: { output: '', name: 'Fuel_status', subsystem: '+', newSubsystem: 'Fuel' } }, () => true, (kind, within) => `${within ? `${within}-` : 'ICD-'}${kind}-${++made}`);
    expect(got.problems).toEqual({});
    open(projectWith(p0, got.result.design));
    const before = design();
    press('Add from another port on CAN1');
    NAMES.forEach((n, i) => type(`ID of [${n}]`, `0x20${Math.floor(i / 4)}`));
    // Twelve bits and the sign, one behind the other.
    expect(NAMES.slice(0, 5).map((n) => ['Start bit', 'Length'].map((c) => (screen.getByRole('textbox', { name: `${c} of [${n}]` }) as HTMLInputElement).value))).toEqual([['0', '16'], ['16', '16'], ['32', '16'], ['48', '16'], ['0', '16']]);
    press('Apply 10 signals');
    expect(clicks).toBe(2);
    const frames = design().definitions[0].revisions.at(-1)!.encodings.find((e) => e.name === 'CAN')!.frames;
    expect(frames.map((f) => [f.address, f.payloadBytes, f.signalIds!.length])).toEqual([['0x200', 8, 4], ['0x201', 8, 4], ['0x202', 8, 2]]);
    act(() => { store.undo(); });
    expect(design().definitions).toEqual(before.definitions);
  }, 60_000);
});

describe('J7: what ten signals require', () => {
  it('is one row typed, filled down and applied, in one step that Undo takes back', () => {
    open(tenOnCan());
    press('Edit requirements');
    const box = (column: string, n: string) => screen.getByRole('textbox', { name: `${column} of [${n}]` });
    // The cursor is there already, and Tab goes on to the next box.
    expect(document.activeElement).toBe(box('Required rate (Hz)', 'Left'));
    fireEvent.change(box('Required rate (Hz)', 'Left'), { target: { value: '5' } });
    fireEvent.change(box('Specified delay (ms)', 'Left'), { target: { value: '200' } });
    fireEvent.change(box('End-to-end limit (ms)', 'Left'), { target: { value: '500' } });
    act(() => box('End-to-end limit (ms)', 'Left').focus());
    // Back to the first box, and with Shift to the last one.
    clicks += 2;
    act(() => box('Required rate (Hz)', 'Left').focus());
    fireEvent.mouseDown(box('End-to-end limit (ms)', 'Mass'), { shiftKey: true });
    press('Fill down');
    press('Apply to 10 signals');
    expect(clicks).toBe(5);
    for (const s of store.project.signals) expect(s).toMatchObject({ rateHz: 5, latencyMs: 200, endToEndMs: 500 });
    act(() => { store.undo(); });
    expect(store.project.signals.some((s) => s.latencyMs)).toBe(false);
  }, 60_000);
});

describe('a pasted table', () => {
  it('shows what was pasted and what is wrong with it before Save', () => {
    open(tenOnCan());
    press('Paste rows on A1');
    fireEvent.change(screen.getByRole('textbox', { name: /Paste rows/ }), {
      target: { value: 'Label\tName\tSDI\tBits\tResolution\tRate\n203\tLeft\t01\t11-28\t0.5\t10\n204\tRight\tany\t11-20\t0,5 lb\t10' },
    });
    const box = (n: string) => screen.getByRole('textbox', { name: n }) as HTMLInputElement;
    expect(box('SDI of [Left]').value).toBe('01 = unit 1');
    expect([box('SDI of [Right]').value, box('Scale of [Right]').value]).toEqual(['any', '0.5']);
    expect(['SDI', 'First bit', 'Scale'].map((c) => box(`${c} of [Right]`).getAttribute('aria-invalid'))).toEqual(['true', 'true', 'true']);
    // Typing settles it.
    type('Scale of [Right]', '0.25');
    expect(box('Scale of [Right]').getAttribute('aria-invalid')).toBe('false');
    // Every box and list of the table has a name of its own.
    const names = [...screen.getByRole('table', { name: 'Words on A1' }).querySelectorAll('input, select')].map((x) => x.getAttribute('aria-label'));
    expect(names.every(Boolean)).toBe(true);
    expect(new Set(names).size).toBe(names.length);
  }, 60_000);

  it('is read, shows its columns, and makes known and new signals on Save', () => {
    open(tenOnCan());
    press('Paste rows on A1');
    clicks += 1;
    fireEvent.change(screen.getByRole('textbox', { name: /Paste rows/ }), {
      target: { value: 'Label\tParameter\tRate (Hz)\tResolution\tRange\tUnits\n203\tLeft\t10\t0.5\t\t\n204\tFuel used\t5\t1\t0 to 5000\tkg' },
    });
    expect((screen.getByRole('combobox', { name: 'Column 2, Parameter' }) as HTMLSelectElement).value).toBe('name');
    expect(store.project.signals).toHaveLength(10);
    press('Apply 2 signals');
    expect(clicks).toBe(3);
    expect(store.project.signals.map((s) => s.name)).toContain('[Fuel used]');
    expect(design().definitions[0].revisions.at(-1)!.encodings[1].frames).toHaveLength(2);
  }, 60_000);
});

describe('what must be read is kept and shown (#370)', () => {
  const paste = (text: string) => fireEvent.change(screen.getByRole('textbox', { name: /Paste rows/ }), { target: { value: text } });
  const into = () => (screen.getByRole('combobox', { name: 'New signals go into' }) as HTMLSelectElement);

  it('keeps a unit with a slash, and whatever else stands behind a figure', () => {
    open(tenOnCan());
    press('Paste rows on CAN1');
    paste('ID\tName\tStart bit\tLength\tScale\tRate\n0x2A0\tDensity left\t0\t16\t0,001 kg/l\t10\n0x2A0\tFuel flow\t16\t16\t0,5 kg/h\t10\n0x2A0\tMass left\t32\t16\t0.5 kg per count\t10');
    expect(['Density left', 'Fuel flow', 'Mass left'].map((n) => (screen.getByRole('textbox', { name: `Unit of ${n}` }) as HTMLInputElement).value)).toEqual(['kg/l', 'kg/h', 'kg']);
  }, 60_000);

  it('begins a new message for an ID that none of the port has, and takes the one that has it', () => {
    open(tenOnCan());
    press('Paste rows on CAN1');
    paste('ID\tName\tStart bit\tLength\tScale\tRate\n0x2A0\tSpare\t0\t16\t1\t10');
    expect(into().value).toBe('');
    // The new message is in the subsystem of the others.
    expect((screen.getByRole('combobox', { name: 'Subsystem' }) as HTMLSelectElement).value).not.toBe('');
    paste('ID\tName\tStart bit\tLength\tScale\tRate\n0x100\tSpare\t48\t8\t1\t10');
    expect(into().value).not.toBe('');
  }, 60_000);

  it('takes a block of cells from a spreadsheet, and refuses another unit (issue 411)', () => {
    open(tenOnCan());
    press('Edit requirements');
    const box = (column: string, n: string) => screen.getByRole('textbox', { name: `${column} of [${n}]` }) as HTMLInputElement;
    const cells = (on: Element, text: string) => fireEvent.paste(on, { clipboardData: { getData: () => text } });
    const [first, second] = store.project.signals.map((s) => s.name.slice(1, -1));
    const { edits } = store;
    cells(box('Specified delay (ms)', first), '20 ms\t100\n0.03 s\t\n');
    expect(box('End-to-end limit (ms)', first).value).toBe('100');
    expect(document.body.textContent).toContain('It is in s, and this value is in ms. Nothing is converted.');
    expect(document.body.textContent).toContain('was empty');
    expect((screen.getByRole('button', { name: /^Apply to/ }) as HTMLButtonElement).disabled).toBe(true);
    press('Leave this row as it was');
    expect(box('Specified delay (ms)', second).value).toBe('');
    press('Apply to 1 signal');
    expect(store.edits).toBe(edits + 1);
    expect(store.project.signals[0]).toMatchObject({ latencyMs: 20, endToEndMs: 100 });
    expect(store.project.signals[1].latencyMs).toBeUndefined();
  }, 60_000);

  it('names a shared revision above Apply, which is then the one confirmation (issue 411)', () => {
    const p = tenOnCan();
    const committed = { ...p, committed: { ...p.committed, signals: p.signals } };
    open(projectWith(committed, sentByTwo(designOfStored(kept(committed)))));
    press('Edit requirements');
    const { edits } = store;
    type(`Specified delay (ms) of [${NAMES[0]}]`, '20');
    expect(document.body.textContent).toMatch(/This changes 1 shared revision, for every LRU that has it/);
    press('Apply to 1 signal');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store.edits).toBe(edits + 1);
  }, 60_000);

  it('shows how to fill down before rows are selected', () => {
    open(tenOnCan());
    press('Edit requirements');
    expect((screen.getByRole('button', { name: 'Fill down' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Shift\+↓, then Ctrl\+D/)).toBeTruthy();
  }, 60_000);
});
