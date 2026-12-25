import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { fits } from '../src/webview/lib/units';
import { patternNames, patternProblem } from '../src/webview/lib/bindings/namePattern';
import { FLIGHT_SOFTWARE } from '../src/webview/lib/bindings/columns';
import { revisionWithId } from '../src/webview/lib/instances/values';
import { sourceLabel } from '../src/webview/lib/instances/installed';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import { pathRows } from '../src/webview/lib/bindings/rows';
import { generateHeader } from '../src/webview/lib/codegen';
import { runChecks } from '../src/webview/lib/checks';
import { withMapping } from '../src/webview/lib/bindings/rows';
import { receiveRows } from '../src/webview/lib/receives';
import { navigate } from '../src/webview/lib/router';
import { CAS, twoPaths } from './lruFirstFixture';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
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

describe('Name these paths', () => {
  it('names every listed path, with type and unit, in two clicks and one pattern', () => {
    const device = lru();
    open(unnamed(), device);
    const paths = pathRows(store.project, device).filter((r) => r.path);
    expect(paths.length).toBeGreaterThan(3);
    let clicks = 0;
    const click = (name: string | RegExp) => { clicks += 1; act(() => { fireEvent.click(screen.getByRole('button', { name })); }); };
    click('Name these paths...');
    act(() => { fireEvent.change(screen.getByRole('textbox', { name: 'Pattern' }), { target: { value: 'eicas_{signal}_{port}_{bus}' } }); });
    const preview = screen.getByRole('table', { name: 'Names to make' });
    expect(within(preview).getAllByRole('row').length - 1).toBe(paths.length);
    click(/^Apply \d+ bindings$/);
    expect(clicks).toBe(2);
    const made = store.project.mappings.filter((m) => m.device === device);
    expect(made).toHaveLength(paths.length);
    expect(made.every((m) => m.variable.startsWith('eicas_') && ['float32', 'bool', 'uint8', 'uint16'].includes(m.type))).toBe(true);
    act(() => { store.undo(); });
    expect(store.project.mappings).toHaveLength(0);
  });

  it('leaves a path that has a name, and keeps what was changed in the preview', () => {
    const device = lru();
    open(unnamed(), device);
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Name these paths...' })); });
    const boxes = () => within(screen.getByRole('table', { name: 'Names to make' })).getAllByRole<HTMLInputElement>('textbox', { name: /^Name for / });
    const all = boxes().length;
    paste(boxes()[0], 'first_one\nsecond_one\n');
    expect(boxes()[1].value).toBe('second_one');
    act(() => { fireEvent.click(screen.getByRole('button', { name: /^Apply / })); });
    expect(namesOf(device)).toEqual(expect.arrayContaining(['first_one', 'second_one']));
    expect(patternNames(store.project, FLIGHT_SOFTWARE, device, '{signal}').rows.length).toBe(0);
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
    expect(namesOf(device)).toEqual(expect.arrayContaining(['alpha', 'bravo', 'charlie']));
    expect(store.project.mappings).toHaveLength(3);
    act(() => { store.undo(); });
    expect(store.project.mappings).toHaveLength(0);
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
