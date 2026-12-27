import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { unsubscribe } from '../src/webview/lib/instances/subscriptions';
import { editRecords } from '../src/webview/lib/editRecords';
import { navigate } from '../src/webview/lib/router';
import { useInstances } from '../src/webview/model/instances';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { withInputs } from './instances/withInputs';
import { inStore } from './instances/withView';
import { A429_BUSES, FCC_NAMES, installed } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/** Receivers of several LRUs, set under Edit on Routing as Receives of each LRU would set them. */

let store: ReturnType<typeof useProject>;
let view: ReturnType<typeof useInstances>;
const Grab = () => { store = useProject(); view = useInstances(); return null; };
const opened = (p: Project) => named(fromFiles(toFiles(p)));
/** Every LRU without a source, and nothing else changed. */
const unread = (p: Project) => opened(p.records!.subscriptions.reduce((q, s) => editRecords(q, (d) => unsubscribe(d, s.id)).project, p));
const open = (p: Project) => {
  cleanup();
  act(() => navigate('routing'));
  render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
};
let clicks = 0;
const click = (element: Element, more = {}) => { clicks += 1; act(() => { fireEvent.click(element, more); }); };
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const cell = (name: RegExp) => within(screen.getByRole('grid')).getByRole('button', { name });
const bar = () => within(screen.getByRole('group', { name: 'Change several roles' }));
const at = (lru: string) => new RegExp(`^${lru} no role ADAHRS-L\\.AirData`);
const read = () => view.design.subscriptions.map(({ device, messageId, input }) => [device, messageId, input]).sort();

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); clicks = 0; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.location.hash = ''; });

/** The same, one LRU after the other on its Receives page. */
function onReceives(p: Project, names: string[], box: RegExp, input?: RegExp): unknown {
  open(p);
  for (const name of names) {
    act(() => navigate('devices', view.design.devices.find((x) => x.name === name)!.id));
    click(screen.getByRole('checkbox', { name: box }));
    if (input && screen.queryByRole('radio', { name: input })) {
      click(screen.getByRole('radio', { name: input }));
      click(button('Assign'));
    }
  }
  return read();
}

describe('receivers of several LRUs on Routing', () => {
  it('sets four in seven clicks, each at the input that the message arrives at, as Receives does, and one Undo takes it back', () => {
    const p = unread(opened(installed()));
    open(p);
    click(button('Edit'));
    for (const fcc of FCC_NAMES) click(cell(at(fcc)), { ctrlKey: true });
    click(bar().getByRole('button', { name: 'Receive' }));
    expect(bar().getAllByRole<HTMLSelectElement>('combobox').map((x) => x.selectedOptions[0].textContent)).toEqual(Array(4).fill('Air data L'));
    expect(store.dirty).toBe(false);
    click(bar().getByRole('button', { name: 'Set 4 cells to Receive' }));
    expect(clicks).toBe(7);
    expect(store.edits).toBe(1);
    const here = read();
    expect(here).toHaveLength(4);
    act(() => store.undo());
    expect(store.dirty).toBe(false);
    expect(onReceives(p, FCC_NAMES, new RegExp(`^Subscribe to AirData from ADAHRS-L on ${A429_BUSES[0]}$`), /^Air data L/)).toEqual(here);
  });

  it('asks for the input where several would do, and lists what is refused while the others are applied', () => {
    const s = withInputs(3);
    const wired = { ...s.d, devices: s.d.devices.map((x) => (x.name !== 'FCC-1' && x.name !== 'FCC-2' ? x : { ...x, ports: [...x.ports, ...['CAN-B', 'CAN-C'].map((bus, i) => ({ ...x.ports[0], id: `P${i + 2}`, name: `CAN${i + 2}`, bus }))] })) };
    const p = inStore(wired);
    open(p);
    click(button('Edit'));
    for (const name of [/^FCC-1 no role ADC-R\./, /^FCC-2 no role ADC-R\./, /^FCC-3 no role ADC-L\./]) click(cell(name), { ctrlKey: true });
    click(bar().getByRole('button', { name: 'Receive' }));
    // FCC-2 has one input free, which it gets. FCC-1 has two. FCC-3 is on no bus of ADC-L.
    expect(bar().getByText(/^1 cell changes.*2 refused/)).toBeTruthy();
    expect(bar().getByText(/has several inputs for it/)).toBeTruthy();
    expect(bar().getAllByRole('row').some((r) => r.textContent!.includes(', for Air data 3'))).toBe(true);
    expect(bar().getByText(/FCC-3 is not connected to|FCC-3 has no/)).toBeTruthy();
    act(() => { fireEvent.change(bar().getByRole('combobox', { name: /^Input of FCC-1 / }), { target: { value: 'ICD-IFC-0600-I3' } }); });
    click(bar().getByRole('button', { name: 'Set 2 cells to Receive' }));
    expect(store.edits).toBe(1);
    const here = read();
    expect(onReceives(p, ['FCC-1', 'FCC-2'], /^Subscribe to .*ADC-R.* on CAN-C$/, /^Air data 3/)).toEqual(here);
  });

  it('removes several receivers in one step', () => {
    const p = opened(installed());
    open(p);
    const before = read().length;
    click(button('Edit'));
    for (const fcc of FCC_NAMES) click(cell(new RegExp(`^${fcc} receives ADAHRS-L\\.AirData`)), { ctrlKey: true });
    click(bar().getByRole('button', { name: 'None' }));
    click(bar().getByRole('button', { name: 'Remove 4 roles' }));
    expect([store.edits, read().length]).toEqual([1, before - 4]);
  });
});
