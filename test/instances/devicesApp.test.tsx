import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { named } from '../../src/storage/names';
import { opened } from '../../src/storage/records';
import type { StoredProject } from '../../src/storage/storedProject';
import { Shell } from '../../src/webview/App';
import { editDefinition, editInterface, reviseFrom } from '../../src/webview/lib/instances/revisions';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import type { InstanceView } from '../../src/webview/lib/instances/view';
import { currentRoute, navigate, type Target } from '../../src/webview/lib/router';
import { emptyProject } from '../../src/webview/model/empty';
import { useInstances } from '../../src/webview/model/instances';
import { sampleProject } from '../../src/webview/model/sample';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import type { Project } from '../../src/webview/model/types';
import { fromFiles, toFiles } from '../present';
import { done, threeAdcs, withConfiguration, type Scenario, onEveryBus } from './fixtures';

/* Interfaces and installed LRUs in the workbench itself: each edit is made by hand, saved, opened again and undone. */

const { history: _h, baselines: _b, committed: _c, ...rest } = emptyProject();
const project = (d: InstanceDesign): Project => named(opened({ ...rest, ...d, history: [], baselines: [], committed: { ...d, requirementIds: rest.requirementIds } } as unknown as StoredProject));

let now: { store: ReturnType<typeof useProject>; view: InstanceView };
function Spy() { now = { store: useProject(), view: useInstances() }; return null; }
const open = (p: Project, param?: string, target?: Target) => { act(() => navigate('devices', param, target)); return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const set = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const table = (name: string) => screen.getByRole('table', { name });
const device = (id: string) => now.view.design.devices.find((x) => x.id === id)!;
const reopened = (p: Project) => named(fromFiles(toFiles(p)));

/** Makes one edit on screen. It is one step, comes back from storage as it is on screen, and Undo takes it back whole. */
function edited(work: () => void, check: () => void) {
  const before = { project: now.store.project, design: now.view.design, edits: now.store.edits };
  work();
  expect(screen.queryByRole('alert')?.textContent).toBeUndefined();
  expect(now.store.edits).toBe(before.edits + 1);
  check();
  const after = now.store.project;
  const again = reopened(after);
  expect(again.records).toEqual(after.records);
  expect(again.devices).toEqual(after.devices);
  expect(again.roles).toEqual(after.roles);
  expect(again.realizations).toEqual(after.realizations);
  act(() => now.store.undo());
  expect(now.store.project).toBe(before.project);
  expect(now.view.design).toEqual(before.design);
}

/** Interface 1.3 beside 1.2, with a message of 100 Hz. */
function withNext(s: Scenario) {
  let d = done(reviseFrom(s.d, s.definition, '1.3', s.newId));
  const definition = d.definitions[0].revisions[1].id;
  d = done(editDefinition(d, definition, (c) => { c.encodings[0].frames[0].rateHz = 100; return c; }, s.newId));
  d = done(reviseFrom(d, s.interface, '1.3', s.newId));
  const to = d.interfaces[0].revisions[1].id;
  return { d: done(editInterface(d, to, (c) => ({ ...c, outputs: c.outputs.map((o) => ({ ...o, definition })) }), s.newId)), to };
}
afterEach(cleanup);

describe('a project without interfaces', () => {
  it('has the pages of before, and a button to begin with', () => {
    open(sampleProject());
    expect(screen.getByRole('button', { name: 'Interfaces' }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('table', { name: 'Interfaces' })).toBeNull();
    press('Interfaces');
    expect(screen.getByText(/No interfaces yet/)).toBeTruthy();
    cleanup();
    open(sampleProject(), 'FCC-A');
    expect(screen.getByRole('heading', { name: 'Messages' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Needs' })).toBeNull();
  });
  it('gets its first interface by hand', () => {
    const type = { id: 'ICD-LRU-0900', name: 'ADC 3000', ports: [{ id: 'CAN1', protocol: 'CAN' as const }] };
    open(reopened({ ...sampleProject(), deviceTypes: [type] }));
    press('Interfaces');
    edited(() => {
      press('New interface');
      const form = screen.getByRole('form', { name: 'New interface' });
      fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Air data' } });
      fireEvent.click(within(form).getByLabelText('ADC 3000'));
      press('Add output');
      set('Message of output 1', now.view.design.definitions[0].revisions[0].id);
      press('Make interface');
    }, () => {
      const [made] = now.view.design.interfaces;
      expect(made.revisions[0]).toMatchObject({ name: 'Air data', typeIds: [type.id], state: 'working' });
      expect(currentRoute().target).toEqual({ interface: made.id });
      expect(table('Outputs of 1.0')).toBeTruthy();
    });
  });
});

describe('an interface has an address', () => {
  it('that opens it at a revision, and follows what is chosen', () => {
    const s = threeAdcs();
    const { d, to } = withNext(s);
    const id = d.interfaces[0].id;
    open(project(d), undefined, { interface: id, revision: s.interface });
    expect(table('Outputs of 1.2')).toBeTruthy();
    press('1.3');
    expect(table('Outputs of 1.3')).toBeTruthy();
    expect(currentRoute()).toMatchObject({ screen: 'devices', target: { interface: id, revision: to } });
  });
  it('that the page of an LRU links to', () => {
    const s = threeAdcs();
    const { d } = withNext(s);
    open(project(d), 'ADC-C');
    fireEvent.click(screen.getByRole('link', { name: 'Interface ADC-500 air data 1.2' }));
    expect(currentRoute()).toMatchObject({ screen: 'devices', target: { interface: d.interfaces[0].id, revision: s.interface } });
    expect(currentRoute().param).toBeUndefined();
    expect(table('Outputs of 1.2')).toBeTruthy();
    // Below a long list it would be out of sight.
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'ADC-500 air data' }));
    // Another revision of it does not move the page.
    const next = screen.getByRole('button', { name: '1.3' });
    next.focus();
    fireEvent.click(next);
    expect(table('Outputs of 1.3')).toBeTruthy();
    expect(document.activeElement).toBe(next);
  });
  it('that opens it also after the list was closed', () => {
    const s = threeAdcs();
    open(project(s.d));
    press('Interfaces');
    expect(screen.queryByRole('table', { name: 'Interfaces' })).toBeNull();
    act(() => navigate('devices', undefined, { interface: s.d.interfaces[0].id }));
    expect(table('Outputs of 1.2')).toBeTruthy();
    press('Interfaces');
    expect(currentRoute().target?.interface).toBeUndefined();
    expect(screen.queryByRole('table', { name: 'Interfaces' })).toBeNull();
  });
  it('that says so when the interface is gone', () => {
    open(project(threeAdcs().d), undefined, { interface: 'ICD-IFC-1' });
    expect(screen.getByText('There is no interface ICD-IFC-1 in this project.')).toBeTruthy();
  });
});

describe('edits of shared records on LRUs', () => {
  it('release an interface with its definitions, and make a new revision', () => {
    const s = threeAdcs({ released: false });
    open(project(s.d), undefined, { interface: s.d.interfaces[0].id });
    press('Release 1.2');
    const by = screen.getByLabelText('Released by') as HTMLInputElement;
    if (!by.readOnly) set('Released by', 'A. Reviewer');
    fireEvent.submit(by.closest('form')!);
    expect([now.view.design.definitions[0], now.view.design.interfaces[0]].map((x) => x.revisions[0].state)).toEqual(['released', 'released']);
    // Saved, and no edit.
    expect([now.store.edits, now.store.dirty]).toEqual([0, false]);
    expect(screen.getByText(/^Released ADC-500 air data 1\.2 and AirData_Status 1\.2, and saved\.$|^Released AirData_Status 1\.2 and ADC-500 air data 1\.2, and saved\.$/)).toBeTruthy();
    cleanup();
    open(project(threeAdcs().d), undefined, { interface: s.d.interfaces[0].id });
    edited(() => { press('New revision from 1.2'); press('Make revision'); }, () => expect(now.view.design.interfaces[0].revisions.map((r) => r.label)).toEqual(['1.2', '1.3']));
  });
  it('change a working interface for all its LRUs, after a preview', () => {
    const s = threeAdcs({ released: false });
    open(project(s.d), undefined, { interface: s.d.interfaces[0].id });
    edited(() => { press('Edit 1.2'); fireEvent.click(screen.getByLabelText('Rate and jitter')); press('Preview changes'); press('Change all 3'); },
      () => expect(now.view.design.interfaces[0].revisions[0].outputs[0].configurable).toEqual(['address', 'rate']));
  });
  it('move one LRU, or all, to another revision', () => {
    const s = threeAdcs();
    const { d, to } = withNext(s);
    const pins = () => s.adcs.map((id) => device(id).interfaceRevision);
    const rates = () => s.messages.map((m) => now.store.project.realizations.find((r) => r.messageId === m)!.frames[0].rateHz);
    open(project(d), 'ADC-C');
    edited(() => { press('Upgrade LRUs'); press('Upgrade ADC-C'); }, () => { expect(pins()).toEqual([s.interface, to, s.interface]); expect(rates()).toEqual([50, 100, 50]); });
    cleanup();
    open(project(d), undefined, { interface: d.interfaces[0].id });
    edited(() => { press('Upgrade LRUs to 1.3'); press('Upgrade 3 LRUs'); }, () => { expect(pins()).toEqual([to, to, to]); expect(rates()).toEqual([100, 100, 100]); });
  });
});

describe('edits of one installed LRU', () => {
  it('opens at what it sends, when a link asks for that', () => {
    open(project(threeAdcs().d), 'ADC-C', { show: 'published' });
    expect(document.activeElement?.contains(table('Sends'))).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.queryByRole('heading', { name: /^Messages/ })).toBeNull();
  });
  it('set an ID for it alone, and take it back', () => {
    const s = threeAdcs();
    open(project(s.d), 'ADC-C');
    const ids = () => s.messages.map((m) => now.store.project.realizations.find((r) => r.messageId === m)!.frames[0].address);
    press('Set values of AirData_Status');
    const own = () => { set(/^(CAN|Frame) ID/i, '0x190'); press('Set for ADC-C'); };
    edited(own, () => expect(ids()).toEqual(['0x18F', '0x190', '0x18F']));
    own();
    fireEvent.click(screen.getByRole('button', { name: /^Use 0x18F for/ }));
    expect(ids()).toEqual(['0x18F', '0x18F', '0x18F']);
  });
  it('assign, change and take off a source, which routing follows', () => {
    const s = onEveryBus(withConfiguration());
    open(project(s.d), 'ADC-R');
    const reads = () => s.sources.map((m) => now.store.project.roles[m]?.['ADC-R']);
    const assign = (n: number) => { set('Source for Configuration', s.sources[n]); press('Use this source'); };
    const first = () => { press('Assign Configuration'); assign(0); };
    edited(first, () => expect(reads()).toEqual(['S', undefined]));
    first();
    edited(() => { press('Change source of Configuration'); assign(1); }, () => expect(reads()).toEqual([undefined, 'S']));
    edited(() => press('Take CFG-1.Aircraft_Configuration off'), () => expect(reads()).toEqual([undefined, undefined]));
  });
  it('set its redundancy group', () => {
    const s = threeAdcs();
    open(project(s.d), 'ADC-L');
    edited(() => { press('Change group'); set('Group', 'AIR'); press('Set'); }, () => expect(device(s.adcs[0]).redundancy).toEqual({ group: 'AIR', channel: 'L' }));
  });
  it('publish an optional output', () => {
    const s = withConfiguration();
    const own = s.d.interfaces[0].revisions[0].id;
    const d = done(editInterface(s.d, own, (c) => ({ ...c, outputs: [...c.outputs, { id: '', definition: s.configuration, required: false, ports: ['CAN1'], encodings: s.d.definitions[1].revisions[0].encodings.map((e) => e.id), configurable: [] }] }), s.newId));
    open(project(d), 'ADC-R');
    edited(() => press('Publish Aircraft_Configuration'), () => expect(now.view.design.messages.filter((m) => m.publisher === s.adcs[2])).toHaveLength(2));
  });
});
