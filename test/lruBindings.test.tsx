import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { named } from '../src/storage/names';
import { wire } from '../src/webview/lib/instances/installations';
import { useInstances } from '../src/webview/model/instances';
import { pathRows } from '../src/webview/lib/bindings/rows';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { Devices } from '../src/webview/screens/Devices';
import { Software } from '../src/webview/screens/Software';
import { CAS, twoPaths } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/* Signal bindings on the installed LRU (issue 320): the rows, cells and edits of the Signal bindings grid, one row for each physical path. */

afterEach(() => { cleanup(); window.location.hash = ''; });

const opened = (p: Project) => named(fromFiles(toFiles(p)));

let store: ReturnType<typeof useProject>;
let instances: ReturnType<typeof useInstances>;
function Watch() {
  store = useProject();
  instances = useInstances();
  return null;
}
const uidOf = (p: Project, name: string) => p.devices.find((d) => d.id === name)!.uid!;

/** The page of an installed LRU, with the table of its software variables. */
function installedPage(p: Project, name: string) {
  render(<ProjectProvider initial={p}><Watch /><Devices param={uidOf(p, name)} target={undefined} /></ProjectProvider>);
}
function softwarePage(p: Project, name: string) {
  render(<ProjectProvider initial={p}><Watch /><Software param={name} target={undefined} /></ProjectProvider>);
}

const casRows = (device: string) => pathRows(store.project, device).filter((r) => r.signal.id === CAS && r.path && (device !== 'FCC-A' || r.from === 'ADAHRS-L'));
const byPath = (device: string) => {
  const all = casRows(device);
  return { can: all.find((r) => r.path!.bus === 'CAN-A')!, a429: all.find((r) => r.path!.bus === 'A429-TX3')! };
};
type Where = 'can' | 'a429';
const cell = (device: string, at: Where, col = 'fsw') => document.querySelector<HTMLElement>(`tr[data-row="${CSS.escape(byPath(device)[at].key)}"] > [data-col="${col}"]`)!;
function type(el: HTMLElement, text: string) {
  act(() => { el.focus(); fireEvent.keyDown(el, { key: 'Enter' }); });
  const box = el.querySelector('input')!;
  act(() => { fireEvent.change(box, { target: { value: text } }); });
  act(() => { fireEvent.keyDown(box, { key: 'Enter' }); });
}
/** The cell of that path on the page of the LRU. A signal that is sent has one for both paths until one of them has a name: that of the first, ARINC 429. */
const here = (device: string, at: Where, col = 'fsw') => document.querySelector<HTMLElement>(`#lru-variables td[data-row="${CSS.escape(byPath(device)[at].key)}"][data-col="${col}"]`)!;
function typeHere(device: string, at: Where, text: string, col?: string) {
  act(() => { fireEvent.click(here(device, at, col).querySelector('button:not([data-too])')!); });
  const box = here(device, at, col).querySelector('input')!;
  act(() => { fireEvent.change(box, { target: { value: text } }); });
  act(() => { fireEvent.keyDown(box, { key: 'Enter' }); });
}
/** What the project holds, by bus: the variable and the name for FTI of each path. */
const held = (device: string) => Object.fromEntries((['can', 'a429'] as const).map((at) => {
  const { path, mapping } = byPath(device)[at];
  const fti = (store.project.signalBindings ?? []).filter((b) => b.device === uidOf(store.project, device) && b.signalId === CAS && b.frameId === path!.frameId && b.port === path!.port && b.target === 'fti');
  return [at, [mapping?.variable ?? '', ...fti.map((b) => b.path)].join(' ')];
}));

describe.each([['FCC-A', 'receives'], ['ADAHRS-L', 'sends']])('%s %s Calibrated Airspeed on two paths', (device) => {
  const start = () => opened(twoPaths());

  it('has a row for each, edited independently on the installed LRU and on Signal bindings, in both directions', () => {
    installedPage(start(), device);
    typeHere(device, 'a429', 'a429.cas');
    typeHere(device, 'can', 'can.cas');
    expect(held(device)).toEqual({ can: 'can.cas', a429: 'a429.cas' });
    let project = store.project;
    cleanup();

    // What was entered there is in the same rows here, and an edit here shows there.
    softwarePage(project, device);
    expect(cell(device, 'can').textContent).toContain('can.cas');
    expect(cell(device, 'a429').textContent).toContain('a429.cas');
    type(cell(device, 'can'), 'can.ias');
    expect(held(device)).toEqual({ can: 'can.ias', a429: 'a429.cas' });
    act(() => { store.undo(); });
    expect(held(device)).toEqual({ can: 'can.cas', a429: 'a429.cas' });
    type(cell(device, 'a429'), 'a429.ias');
    project = store.project;
    cleanup();

    installedPage(project, device);
    expect(here(device, 'can').textContent).toContain('can.cas');
    expect(here(device, 'a429').textContent).toContain('a429.ias');
    typeHere(device, 'can', 'can.tas');
    expect(held(device)).toEqual({ can: 'can.tas', a429: 'a429.ias' });
    act(() => { store.undo(); });
    expect(held(device)).toEqual({ can: 'can.cas', a429: 'a429.ias' });
  });

  it('keeps alternates of FTI apart, over save and reopen', () => {
    installedPage(start(), device);
    act(() => { fireEvent.click(screen.getByRole('button', { name: '+ Add endpoint' })); });
    act(() => { fireEvent.change(screen.getByLabelText('Name of the new target'), { target: { value: 'FTI recorder' } }); });
    act(() => { fireEvent.change(screen.getByLabelText('Its key'), { target: { value: 'fti' } }); });
    act(() => { fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'observer' } }); });
    act(() => { fireEvent.submit(screen.getByLabelText('Name of the new target').closest('form')!); });
    const column = store.project.targets!.find((t) => t.key === 'fti')!.id;
    typeHere(device, 'a429', 'A429_CAS', column);
    typeHere(device, 'can', 'CAN_CAS', column);
    const of = (at: Where) => (store.project.signalBindings ?? []).filter((b) => b.target === column && b.frameId === byPath(device)[at].path!.frameId && b.port === byPath(device)[at].path!.port);
    expect([of('can').map((b) => b.path), of('a429').map((b) => b.path)]).toEqual([['CAN_CAS'], ['A429_CAS']]);
    // The other names of a channel are in the inspector of Signal bindings.
    const entered = store.project;
    cleanup();
    softwarePage(entered, device);
    act(() => { cell(device, 'can', column).focus(); });
    act(() => { fireEvent.change(screen.getByLabelText(/^Another earlier name of /), { target: { value: 'CAN_CAS_OLD' } }); });
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Add' })); });
    expect([of('can')[0].alternates, of('a429')[0].alternates]).toEqual([['CAN_CAS_OLD'], undefined]);
    const project = opened(store.project);
    cleanup();
    installedPage(project, device);
    // At first only software endpoints are shown.
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Choose endpoints' })); });
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'FTI recorder' })); });
    expect(here(device, 'can', column).textContent).toContain('CAN_CAS');
    expect(here(device, 'a429', column).textContent).toContain('A429_CAS');
  });

  it('does not move the name of a path that is removed to the other', () => {
    installedPage(start(), device);
    typeHere(device, 'a429', 'a429.cas');
    typeHere(device, 'can', 'can.cas');
    const { can } = byPath(device);
    // The CAN port is taken off its bus, which ends that path.
    const lru = instances.design.devices.find((d) => d.id === uidOf(store.project, device))!;
    act(() => { instances.run((d) => wire(d, lru.id, lru.ports.find((x) => x.name === 'CAN1')!.id, '')); });
    expect(can.path!.bus).toBe('CAN-A');
    const rows = casRows(device);
    expect(rows.map((r) => [r.path!.bus, r.mapping?.variable])).toEqual([['A429-TX3', 'a429.cas']]);
    // It is not lost: the page says it is set aside.
    expect(screen.getByRole('region', { name: `Names of ${device} to see to` }).textContent).toContain('set aside');
  });
});

describe('the names on the page of an installed LRU', () => {
  it('stand in one table below the messages, say how many have a name, and ask about a key as Signal bindings does', () => {
    const p = opened(twoPaths());
    installedPage(p, 'ADAHRS-L');
    const panel = document.getElementById('lru-variables')!;
    expect(within(panel).getByRole('table', { name: 'Software variables of ADAHRS-L' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Names in software/ })).toBeNull();
    expect(panel.textContent).toContain('Flight software: 0 of 6 signals have a variable.');
    expect([...panel.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toContain('#/software/ADAHRS-L');
    typeHere('ADAHRS-L', 'a429', 'a429.cas');
    // One of its two paths has none.
    expect(panel.textContent).toContain('Flight software: 0 of 6 signals have a variable.');
    typeHere('ADAHRS-L', 'can', 'zz:cas');
    expect(screen.getByRole('dialog', { name: 'Which target' }).textContent).toContain('zz');
    typeHere('ADAHRS-L', 'can', 'can.cas');
    expect(panel.textContent).toContain('Flight software: 1 of 6 signals has a variable.');
  });
});
