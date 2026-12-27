import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named, stored } from '../src/core/stored/names';
import { Shell } from '../src/webview/App';
import { fits } from '../src/core/units';
import { fillPlan } from '../src/core/bindings/fillMany';
import { patternProblem, softwareType, variableProblem } from '../src/core/bindings/namePattern';
import { FLIGHT_SOFTWARE } from '../src/core/bindings/columns';
import { revisionWithId } from '../src/core/instances/values';
import { sourceLabel } from '../src/core/instances/installed';
import type { InstanceDesign } from '../src/core/instances/types';
import { discreteRows } from '../src/core/bindings/discretes';
import { pathRows } from '../src/core/bindings/rows';
import { generateHeader } from '../src/core/codegen';
import { runChecks } from '../src/core/checks';
import { withMapping } from '../src/core/bindings/rows';
import { forNeed, receiveRows } from '../src/core/receives';
import { navigate } from '../src/webview/lib/router';
import { CAS, twoPaths } from './lruFirstFixture';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { Project, Signal } from '../src/core/model/types';
import { toMessages } from '../src/core/instances/form';
import { collect } from '../src/core/simulink/collect';
import { fromFiles, toFiles } from './present';

/* Issue #370: names for many paths at once (9, J6), a pasted column, Tab, and header faults on Checks (18). */

let store: ReturnType<typeof useProject>;
const Grab = () => { store = useProject(); return null; };
beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); localStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.location.hash = ''; });

/** No path of any LRU has a name. */
const unnamed = (): Project => ({ ...named(fromFiles(toFiles(sampleProject()))), mappings: [] });
const open = (p: Project, lru: string) => {
  window.location.hash = `#/software/${lru}`;
  render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
};
const lru = () => {
  const p = unnamed();
  return p.devices.map((d) => d.id).sort((a, b) => pathRows(p, b).length - pathRows(p, a).length)[0];
};
const namesOf = (device: string) => pathRows(store.project, device).map((r) => r.mapping?.variable ?? '');
const cell = (i: number) => screen.getByRole('grid').querySelectorAll<HTMLElement>('tbody tr[data-row] [data-col="fsw"]')[i];
const paste = (on: Element, text: string) => act(() => { fireEvent.paste(on, { clipboardData: { getData: () => text } }); });

/** What was pasted onto cells is shown before it is written (issue 411). */
const applyPaste = () => act(() => { fireEvent.click(screen.getByRole('button', { name: /^Paste into/ })); });

describe('Name by a pattern', () => {
  it('names every listed path, with type and unit, in two clicks and one pattern', () => {
    const device = lru();
    open(unnamed(), device);
    const paths = pathRows(store.project, device).filter((r) => r.path);
    expect(paths.length).toBeGreaterThan(3);
    // The discretes of the LRU are named with them, and have no type (#338).
    const discretes = discreteRows(store.project, device).length;
    let clicks = 0;
    const click = (name: string | RegExp) => { clicks += 1; act(() => { fireEvent.click(screen.getByRole('button', { name })); }); };
    click('Fill many...');
    act(() => { fireEvent.change(screen.getByRole('textbox', { name: 'Pattern' }), { target: { value: 'eicas_{signal}_{port}_{bus}' } }); });
    const preview = screen.getByRole('table', { name: 'Names to make' });
    expect(within(preview).getAllByRole('row').length - 1).toBe(paths.length + discretes);
    click(/^Apply \d+ variables$/);
    expect(clicks).toBe(2);
    const all = store.project.mappings.filter((m) => m.device === device);
    const made = all.filter((m) => m.discreteId === undefined);
    expect([made.length, all.length]).toEqual([paths.length, paths.length + discretes]);
    expect(all.every((m) => m.variable.startsWith('eicas_'))).toBe(true);
    expect(made.every((m) => m.variable.startsWith('eicas_') && ['float32', 'boolean', 'uint8', 'uint16'].includes(m.type))).toBe(true);
    act(() => { store.undo(); });
    expect(store.project.mappings).toHaveLength(0);
  });

  it('leaves a path that has a name, and keeps what was changed in the preview', () => {
    const device = lru();
    open(unnamed(), device);
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Fill many...' })); });
    const boxes = () => within(screen.getByRole('table', { name: 'Names to make' })).getAllByRole<HTMLInputElement>('textbox', { name: /^Name for / });
    const all = boxes().length;
    paste(boxes()[0], 'first_one\nsecond_one\n');
    expect(boxes()[1].value).toBe('second_one');
    act(() => { fireEvent.click(screen.getByRole('button', { name: /^Apply / })); });
    expect(namesOf(device)).toEqual(expect.arrayContaining(['first_one', 'second_one']));
    expect(fillPlan(store.project, FLIGHT_SOFTWARE, device, { from: 'pattern', pattern: '{signal}' }, { onlyOpen: true, oneName: false }).rows.length).toBe(0);
    expect(all).toBeGreaterThan(1);
  });

  it('says what is wrong with a pattern', () => {
    expect(patternProblem('')).toBe('Type a pattern.');
    expect(patternProblem('a_{speed}')).toContain('{speed} is not known');
    expect(patternProblem('a_{signal}')).toBeUndefined();
  });
});

describe('the grid', () => {
  it('takes a pasted column down from the chosen cell as one edit', () => {
    const device = lru();
    open(unnamed(), device);
    act(() => cell(0).focus());
    paste(cell(0), 'alpha\nbravo\ncharlie\n');
    // Valid names for empty cells need no look first.
    expect(screen.queryByRole('region', { name: 'Preview of the change' })).toBeNull();
    expect(document.activeElement).toBe(cell(0));
    expect(namesOf(device)).toEqual(expect.arrayContaining(['alpha', 'bravo', 'charlie']));
    expect(store.project.mappings).toHaveLength(3);
    expect(store.edits).toBe(1);
    act(() => { store.undo(); });
    expect(store.project.mappings).toHaveLength(0);
  });

  it('shows a paste that replaces a name before it is written, and Cancel leaves the names and the cell with the keyboard (issue 411)', async () => {
    const device = lru();
    open(unnamed(), device);
    paste(cell(2), 'old');
    const { edits } = store;
    act(() => cell(1).focus());
    paste(cell(1), 'alpha\nbravo');
    const shown = within(screen.getByRole('region', { name: 'Preview of the change' }));
    expect(document.activeElement?.textContent).toBe('Preview: 2 rows');
    expect(shown.getByRole('cell', { name: 'alpha' })).toBeTruthy();
    act(() => { fireEvent.keyDown(document.activeElement!, { key: 'Escape' }); });
    expect(store.edits).toBe(edits);
    await act(() => new Promise((r) => { setTimeout(r, 40); }));
    expect(document.activeElement).toBe(cell(1));
  });

  it('asks for a look where a filter hides a row between those that are filled, and not elsewhere (issue 411)', () => {
    const device = lru();
    open(unnamed(), device);
    paste(cell(1), 'old');
    act(() => { fireEvent.click(screen.getByRole('checkbox', { name: 'Unbound only' })); });
    const { edits } = store;
    paste(cell(0), 'alpha\nbravo');
    expect(document.body.textContent).toContain('1 row between them that the filters hide is left out');
    expect(store.edits).toBe(edits);
    applyPaste();
    expect(namesOf(device).slice(0, 3)).toEqual(['alpha', 'old', 'bravo']);
    paste(cell(1), 'charlie');
    expect(store.edits).toBe(edits + 2);
  });

  it('goes with Tab to the next cell without a name, also from the box of a cell', () => {
    const device = lru();
    open(unnamed(), device);
    act(() => cell(0).focus());
    paste(cell(0), '\nbravo\n');
    act(() => cell(0).focus());
    act(() => { fireEvent.keyDown(cell(0), { key: 'Enter' }); });
    const input = cell(0).querySelector('input')!;
    act(() => { fireEvent.change(input, { target: { value: 'alpha' } }); });
    act(() => { fireEvent.keyDown(input, { key: 'Tab' }); });
    expect(document.activeElement).toBe(cell(2));
    expect(namesOf(device)).toContain('alpha');
  });
});

it('holds bool to be a software type', () => {
  expect(fits('bool', 0, 1)).toBe('fits');
});

describe('a name that is declared twice', () => {
  /** CAN-A with the frames of one realization once more, under another message and ID. */
  function doubled(): { p: Project; bus: string } {
    const p = named(fromFiles(toFiles(sampleProject())));
    const r = p.realizations.find((x) => x.bus.startsWith("CAN") && !x.example && x.frames.some((f) => f.layout && f.code && f.address))!;
    const m = p.messages.find((x) => x.id === r.messageId)!;
    const copy = { ...r, id: `${r.id}-B`, messageId: `${m.id}-B`, frames: r.frames.map((f) => ({ ...f, id: `${f.id}-B`, address: f.address && '0x7A0' })) };
    return { p: { ...p, messages: [...p.messages, { ...m, id: `${m.id}-B` }], realizations: [...p.realizations, copy] }, bus: r.bus };
  }

  it('is on Checks, with the way to Code', () => {
    const { p, bus } = doubled();
    const found = runChecks(p).findings.filter((f) => f.rule === 'header');
    expect(found.length).toBeGreaterThan(0);
    expect(found[0].text).toContain('is already declared by');
    expect(found[0].targets[0]).toMatchObject({ action: 'Open in Code', screen: 'code', param: bus });
    expect(runChecks(sampleProject()).findings.filter((f) => f.rule === 'header')).toEqual([]);
  });

  it('gets the ID in the later name where both are of one definition', () => {
    const { p, bus } = doubled();
    const before = generateHeader(sampleProject(), bus, 'c', 'values').context.messages.map((m) => m.name);
    const [a, b] = [p.realizations.find((x) => x.id.endsWith('-B'))!.messageId.replace(/-B$/, ''), 'ICD-DEF-X'];
    const records = { definitions: [{ id: b, revisions: [{ id: `${b}-R1` }] }], interfaces: [], realizations: [], subscriptions: [], devices: [], mappings: [], messages: [a, `${a}-B`].map((id) => ({ id, definition: `${b}-R1` })) };
    const header = generateHeader({ ...p, records } as unknown as Project, bus, 'c', 'values');
    const names = header.context.messages.map((m) => m.name);
    expect(names).toEqual(expect.arrayContaining(before));
    expect(names.some((n) => n.endsWith('_0x7A0'))).toBe(true);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('what is read on a screen', () => {
  it('tells two sources of one name apart by their ID', () => {
    const d = {
      definitions: [{ id: 'D', revisions: [{ id: 'R', label: '1.1', name: 'Alt', encodings: [{ frames: [{ address: '0x2A8' }] }] }] }],
      interfaces: [], devices: [{ id: 'U', name: 'DCU' }], realizations: [], buses: [],
      messages: [{ id: 'A', definition: 'R', publisher: 'U' }, { id: 'B', definition: 'R', publisher: 'U' }],
    } as unknown as InstanceDesign;
    expect(sourceLabel(d, d.messages[0])).toBe('DCU.Alt 1.1, ID 0x2A8');
    expect(sourceLabel({ ...d, messages: [d.messages[0]] }, d.messages[0])).toBe('DCU.Alt 1.1');
    expect(revisionWithId(d, 'R')).toBe('revision 1.1 (ID 0x2A8)');
  });
});

describe('a path that the LRU has no port for', () => {
  const opened = (p: Project) => named(fromFiles(toFiles(p)));
  /** FCC-A loses its port on A429-TX3, and gets AirData by CAN-A. */
  const cut = (p: Project) => opened({ ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: d.ports.map((x) => (x.bus === 'A429-TX3' ? { ...x, bus: '' } : x)) } : d)) });
  const rowOn = (p: Project) => receiveRows(p, 'FCC-A').find((r) => r.from.includes('ADAHRS-L') && r.bus === 'A429-TX3')!;

  it('is not used there, unless a record says that it was to receive there', () => {
    expect(rowOn(cut(opened(twoPaths()))).unused).toBe(true);
    const base = opened(twoPaths());
    const name = withMapping(base, pathRows(base, 'FCC-A').find((r) => r.signal.id === CAS && r.path?.bus === 'A429-TX3')!, 'variable', 'a429.cas');
    expect(rowOn(cut(opened(name))).unused).toBeUndefined();
    // Nor where the subscription names the path.
    const chosen = structuredClone(base) as Project & { records: InstanceDesign };
    const { message, realization } = rowOn(chosen);
    const s = chosen.records.subscriptions.find((x) => x.messageId === message.id && chosen.devices.find((d) => (d.uid ?? d.id) === x.device)?.id === 'FCC-A')!;
    const ports = chosen.devices.find((d) => d.id === 'FCC-A')!.ports;
    const can = chosen.realizations.find((r) => r.messageId === message.id && r.bus === 'CAN-A')!;
    s.bindings = [{ realizationId: realization!.id, port: ports.find((x) => x.bus === 'A429-TX3')!.id! }, { realizationId: can.id, port: ports.find((x) => x.bus === 'CAN-A')!.id! }];
    const lost = rowOn({ ...chosen, devices: chosen.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: d.ports.map((x) => (x.bus === 'A429-TX3' ? { ...x, bus: '' } : x)) } : d)) });
    expect(lost.reasons.length).toBeGreaterThan(0);
    expect(lost.unused).toBeUndefined();
  });
});

it('lists a port that only receives under what a description sends', () => {
  const p = named(fromFiles(toFiles(twoPaths())));
  const type = p.deviceTypes!.find((t) => t.ports.some((x) => x.direction === 'Receive'))!;
  window.location.hash = `#/descriptions?type=${type.id}&tab=sends`;
  render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
  act(() => navigate('descriptions', undefined, { type: type.id, tab: 'sends' }));
  const port = type.ports.find((x) => x.direction === 'Receive')!;
  expect(document.body.textContent).toContain(`${port.id} only receives. Edit ports to send through it.`);
});

/** ADAHRS-L sends AirData twice on A429-TX3 and CAN-A, the second time as another message with an ID of its own. */
function sentTwice({ first = {}, second = {} }: { first?: object; second?: object } = {}, id = 'ICD-MSG-900001'): Project {
  const p = structuredClone(twoPaths()) as Project & { records: InstanceDesign };
  const d = p.records;
  const r = d.realizations.find((x) => x.frames.length === 1)!;
  Object.assign(r.frames[0], first);
  const m = d.messages.find((x) => x.id === r.messageId)!;
  d.messages.push({ ...m, id });
  d.realizations.push({ ...structuredClone(r), id: 'ICD-PHY-900001', messageId: id, frames: [{ ...structuredClone(r.frames[0]), id: 'ICD-PHY-900001-F1', address: '0x2A8', ...second }] });
  return withRecords(p);
}
const withRecords = (p: Project & { records: InstanceDesign }): Project => {
  const { records, ...rest } = stored(p) as Project & { records: InstanceDesign };
  const design = { ...toMessages({ ...rest, ...records } as unknown as InstanceDesign), devices: rest.devices, mappings: rest.mappings, records };
  return named(structuredClone({ ...rest, ...design, committed: design }) as unknown as Project);
};
const codeNames = (p: Project) => Object.fromEntries(generateHeader(p, 'CAN-A', 'c', 'values').context.messages.map((m) => [m.id, m.name]));

describe('two messages of one definition from one LRU', () => {
  it('have names that follow from the records and not from their order', () => {
    const p = sentTwice() as Project & { records: InstanceDesign };
    const plain = Object.values(codeNames(twoPaths()))[0];
    expect(codeNames(p)).toEqual({ '0x18F': plain, '0x2A8': `${plain}_0x2A8` });
    const turned = structuredClone(p);
    turned.records.messages.reverse();
    turned.records.realizations.reverse();
    expect(codeNames(withRecords(turned))).toEqual(codeNames(p));
    // A new message can have a lower ID than the one that was there.
    expect(codeNames(sentTwice({}, 'ICD-MSG-000001'))).toEqual(codeNames(p));
  });
  it('are said on Checks, as something to know, and both can be exported to Simulink', () => {
    const p = sentTwice();
    const found = runChecks(p).findings.filter((f) => f.rule === 'header');
    expect(found.map((f) => f.level)).toEqual(['Info']);
    expect(found[0].text).toContain('_0x2A8 and ');
    const names = collect(p, 'test').filter((x) => x.bus.name === 'CAN-A').map((x) => x.values?.name);
    expect(new Set(names).size).toBe(2);
    expect(collect(p, 'test').flatMap((x) => x.notes).filter((n) => n.includes('would'))).toEqual([]);
  });
  it('are one finding where the ID is not what the receivers expect', () => {
    const found = runChecks(sentTwice({ first: { address: '0x111' } })).findings.filter((f) => f.rule === 'header' || f.id.endsWith('/wire'));
    expect(found.map((f) => f.text)).toEqual(['ADAHRS-L.AirData does not come as FCC-A expects it at Air data L. ID 0x111, expected 0x18F.']);
  });
  it('are told apart by the ID that is on the bus, also where the LRU has one of its own', () => {
    const { records, devices, buses } = sentTwice({ first: { address: '0x111' } }) as Project & { records: InstanceDesign };
    const d = { ...records, devices, buses } as unknown as InstanceDesign;
    const [a, b] = ['0x111', '0x2A8'].map((x) => d.messages.find((m) => d.realizations.some((r) => r.messageId === m.id && r.frames[0].address === x))!);
    expect(sourceLabel(d, a)).toContain('0x111');
    expect(sourceLabel(d, a)).not.toContain('0x18F');
    expect(sourceLabel(d, b)).toContain('0x2A8');
    expect(revisionWithId(d, a.definition, a.id)).toContain('0x111');
    expect(revisionWithId(d, a.definition)).not.toContain('0x111');
  });
});

describe('header faults', () => {
  it('say once that two buses have one name in code', () => {
    const p = named(fromFiles(toFiles(sampleProject())));
    const can = p.buses.find((b) => b.name === 'CAN-A')!;
    const r = p.realizations.find((x) => x.bus === 'CAN-A')!;
    const twin = { ...p, buses: [...p.buses, { ...can, id: 'ICD-BUS-9999', name: 'CAN_A' }], realizations: [...p.realizations, { ...r, id: 'ICD-PHY-9999', bus: 'CAN_A', frames: r.frames.map((f) => ({ ...f, id: `${f.id}-X` })) }] };
    expect(runChecks(twin).findings.filter((f) => f.rule === 'header').map((f) => f.text)).toEqual(['CAN-A and CAN_A both become CAN_A in code. Rename one of them.']);
  });
});

describe('an enumeration that no header can have', () => {
  it('is one finding, however many frames use it', () => {
    const p = named(fromFiles(toFiles(sampleProject())));
    const r = p.realizations.find((x) => x.bus.startsWith('CAN') && !x.example && x.frames.some((f) => f.layout && f.code))!;
    const e = { id: 'ICD-SIG-9999', name: '[Twin Mode]', type: 'enum' as const, enumValues: [{ value: 0, name: 'OFF', meaning: '' }, { value: 1, name: 'OFF', meaning: '' }] };
    const using = (n: number) => ({ ...r, id: `ICD-PHY-999${n}`, frames: r.frames.map((f) => ({ ...f, id: `ICD-PHY-999${n}-${f.id}`, address: `0x7A${n}`, code: { ...f.code!, name: `Twin${n}` }, layout: { ...f.layout!, fields: f.layout!.fields.map((x, i) => (i ? x : { ...x, signalId: e.id, code: { name: 'mode', value: 'TwinMode', raw: 'u8' } })) } })) });
    const found = runChecks({ ...p, signals: [...p.signals, e], realizations: [...p.realizations, using(1), using(2)] }).findings.filter((f) => f.rule === 'header');
    expect(found.map((f) => [f.item, f.level])).toEqual([['TwinMode', 'Error']]);
  });
});

describe('what Name by a pattern gives', () => {
  const signal = (x: object) => ({ id: 'S', name: 'S', ...x }) as Signal;
  it('is a type that holds the signal', () => {
    expect(softwareType(signal({ type: 'uint', min: 0, max: 100 }))).toBe('uint16');
    expect(softwareType(signal({ type: 'uint', min: 0, max: 70000 }))).toBe('uint32');
    expect(softwareType(signal({ type: 'uint' }))).toBe('uint16');
    expect(softwareType(signal({ type: 'enum', enumValues: [{ value: -1 }, { value: 300 }] }))).toBe('int16');
    expect(softwareType(signal({ type: 'enum', enumValues: [{ value: 0 }, { value: 3 }] }))).toBe('uint8');
    expect(softwareType(signal({ type: 'bool' }))).toBe('boolean');
  });
  it('is a name that C can use', () => {
    expect(variableProblem('adc_in.cas_kt')).toBeUndefined();
    expect(variableProblem('in.cas[2]')).toBeUndefined();
    expect(variableProblem('2fast')).toContain('starts with a digit');
    expect(variableProblem('a b')).toBeDefined();
    expect(variableProblem('in.float')).toContain('reserved word');
  });
  it('marks what cannot be used before Apply, and says which pasted lines have no row', () => {
    const device = lru();
    open(unnamed(), device);
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Fill many...' })); });
    const pattern = (value: string) => act(() => { fireEvent.change(screen.getByRole('textbox', { name: 'Pattern' }), { target: { value } }); });
    const apply = () => screen.getByRole<HTMLButtonElement>('button', { name: /^Apply/ });
    pattern('one');
    expect(apply().disabled).toBe(true);
    expect(document.body.textContent).toContain('one would also be the name of');
    pattern('2_{signal}_{port}_{bus}');
    expect(apply().disabled).toBe(true);
    expect(document.body.textContent).toContain('it starts with a digit');
    pattern('x_{signal}_{port}_{bus}');
    const boxes = screen.getAllByRole<HTMLInputElement>('textbox', { name: /^Name for / });
    paste(boxes[boxes.length - 1], 'last\ntoo_many\nmore');
    expect(document.body.textContent).toContain('2 pasted lines without a row');
    act(() => { fireEvent.change(boxes[0], { target: { value: '' } }); fireEvent.change(boxes[1], { target: { value: '' } }); });
    expect(screen.getAllByRole('status').map((x) => x.textContent).filter((x) => x?.includes('refused'))).toEqual([]);
    expect(apply().textContent).toContain(String(boxes.length - 2));
  });
  it('never changes a name that is there, and the grid says when a paste does or is too long', () => {
    const device = lru();
    open(unnamed(), device);
    paste(cell(0), 'kept\n\n');
    const [had] = store.project.mappings;
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Fill many...' })); });
    act(() => { fireEvent.click(screen.getByRole('button', { name: /^Apply/ })); });
    expect(store.project.mappings.find((m) => m.variable === 'kept')).toEqual(had);
    const count = screen.getByRole('grid').querySelectorAll('tbody tr[data-row]').length;
    const before = store.project;
    paste(cell(0), Array.from({ length: count + 3 }, (_, i) => `n${i}`).join('\n'));
    expect(document.body.textContent).toContain('3 pasted lines without a row');
    expect(store.project).toBe(before);
    applyPaste();
    expect(document.body.textContent).toContain('in place of another');
    act(() => { store.undo(); });
    expect(store.project.mappings).toEqual(before.mappings);
  });
});

it('says why no path works for a need, though the LRU gets the message by one that the need does not take', () => {
  const base = structuredClone(twoPaths()) as Project & { records: InstanceDesign };
  const row = receiveRows(base, 'FCC-A').find((r) => r.from.includes('ADAHRS-L') && r.bus === 'A429-TX3')!;
  const other = receiveRows(base, 'FCC-A').find((r) => r.message === row.message && r !== row)!;
  const input = { id: 'none', name: 'None', accepts: [], required: false, ports: [] };
  const id = base.records.messages.find((m) => m.id === row.message.id)!.definition;
  const revision = { id: `${id}-X` };
  base.records.definitions.find((x) => x.revisions.some((r) => r.id === id))!.revisions.push({ ...base.records.definitions[0].revisions[0], ...revision });
  const rows = [{ ...row, subscribed: false, unused: true as const }, { ...other, subscribed: false, reasons: [] }];
  const seen = forNeed(base, { ...base.records, devices: base.devices } as unknown as InstanceDesign, 'FCC-A', { ...input, accepts: [revision.id] }, rows);
  expect(seen).toHaveLength(2);
  expect(seen.every((x) => x.row.reasons.length && !x.row.unused)).toBe(true);
});
