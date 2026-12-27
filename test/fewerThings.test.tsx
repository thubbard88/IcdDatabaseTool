// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { named } from '../src/core/stored/names';
import { Shell } from '../src/webview/App';
import { Said } from '../src/webview/components/endToEnd/Characteristics';
import type { Figure } from '../src/core/origin';
import { navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { installed } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/* Fewer things on the screen (issue 370, second round). */

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const show = (...to: Parameters<typeof navigate>) => { act(() => navigate(...to)); render(<ProjectProvider initial={sampleProject()}><Spy /><Shell /></ProjectProvider>); };
let clicks = 0;
const click = (name: string | RegExp, within_: ReturnType<typeof within> | typeof screen = screen) => { clicks += 1; fireEvent.click(within_.getByRole('button', { name })); };
const type = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => { localStorage.clear(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; clicks = 0; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('takes the line about what was done away with Undo, and with the next edit', () => {
  act(() => navigate('devices', 'ADAHRS-L'));
  render(<ProjectProvider initial={named(fromFiles(toFiles(installed())))}><Spy /><Shell /></ProjectProvider>);
  const set = () => {
    click(/^(Set|Change) group$/);
    type('Group', 'ADC');
    type('Channel', 'L');
    click('Set');
    expect(screen.getByText('Group changed.')).toBeTruthy();
  };
  set();
  act(() => store.undo());
  expect(screen.queryByText('Group changed.')).toBeNull();
  set();
  act(() => store.update((p) => ({ ...p, signals: [...p.signals] })));
  expect(screen.queryByText('Group changed.')).toBeNull();
});

it('adds a new part with one Apply and no preview', () => {
  show('descriptions');
  click('Add a description');
  click('Start with the part and its ports');
  expect(screen.queryByRole('button', { name: 'Import package' })).toBeNull();
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Probe unit' } });
  click('Add port');
  type(/^ID of port 1/, 'CAN1');
  // Nothing chooses the protocol for a person (review point 14).
  type('Protocol of CAN1', 'CAN');
  click('Apply');
  expect(clicks).toBe(4);
  expect(store.project.deviceTypes!.some((t) => t.name === 'Probe unit')).toBe(true);
  // A list this short has no search box.
  expect(screen.queryByRole('searchbox', { name: 'Search descriptions' })).toBeNull();
});

it('searches a long list of descriptions, and shows only those with the words', () => {
  const p = sampleProject();
  p.deviceTypes = [...p.deviceTypes ?? [], ...Array.from({ length: 12 }, (_, i) => ({ id: `ICD-LRU-90${10 + i}`, name: `Probe unit ${i}`, partNumber: `P-${i}`, ports: [] }))];
  act(() => navigate('descriptions'));
  render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
  const list = within(screen.getByRole('navigation', { name: 'LRU descriptions' }));
  fireEvent.change(list.getByRole('searchbox', { name: 'Search descriptions' }), { target: { value: 'unit p-11' } });
  expect(list.getAllByRole('listitem').map((x) => x.textContent)).toEqual([expect.stringContaining('Probe unit 11')]);
});

it('says what was created, also when the new message is opened', () => {
  show('messages', sampleProject().messages[2].id);
  click('Quick add: basics only');
  type('Name', 'Probe_Msg');
  type('Subsystem', sampleProject().subsystems[0].id);
  click('Create message');
  expect(screen.getByText('Created Probe_Msg. Next, use Change signals to fill it.')).toBeTruthy();
  act(() => navigate('messages', sampleProject().messages[1].id));
  expect(screen.queryByText(/^Created Probe_Msg/)).toBeNull();
});

it('says of each figure on End to end whether it is specified or set on the LRU', () => {
  const spec: Figure = { origin: 'Specified', text: '50 Hz' };
  expect(render(<Said figure={spec} />).container.textContent).toBe('50 Hz specified');
  expect(render(<Said figure={{ origin: 'Configured', text: '25 Hz', here: true }} />).container.textContent).toBe('25 Hz set here');
  expect(render(<Said figure={{ origin: 'Configured', text: '25 Hz', here: false }} />).container.textContent).toBe('25 Hz configured');
  expect(render(<Said figure={{ origin: 'Specified' }} />).container.textContent).toBe('Not stated');
});
