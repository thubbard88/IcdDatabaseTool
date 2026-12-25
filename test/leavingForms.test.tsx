import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { opened } from '../src/storage/records';
import type { StoredProject } from '../src/storage/storedProject';
import { Shell } from '../src/webview/App';
import { ask } from '../src/webview/lib/askedActions';
import { QUICK_ADD } from '../src/webview/lib/addWords';
import type { ScreenId } from '../src/webview/lib/checks';
import { combineGuide } from '../src/webview/lib/combineSession';
import { MIN_WIDTH, setPanel } from '../src/webview/lib/panel';
import { currentRoute, href, navigate, type Target } from '../src/webview/lib/router';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { threeAdcs } from './instances/fixtures';
import { analogProject } from './analogFixture';
import { releasable } from './releaseFixture';
import { groupOf } from '../src/webview/lib/screens';
import { openScreen } from './bar';

/* Leaving a form with values that are not applied asks first, whichever form and whichever way out (#262). */

let store: ReturnType<typeof useProject>;
const Grab = () => { store = useProject(); return null; };
const main = () => within(screen.getByRole('main'));
const press = (name: string | RegExp) => fireEvent.click(main().getAllByRole('button', { name })[0]);
const question = () => screen.queryByRole('alertdialog', { name: 'Discard the edits?' });
const answer = (name: string) => fireEvent.click(within(question()!).getByRole('button', { name }));
const step = (name: 'Back' | 'Forward') => fireEvent.click(document.querySelector(`.place-bar [aria-label="Go ${name.toLowerCase()}"]`)!);
const menu = openScreen;
const boxes = () => [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('main input, main textarea, main select')];

type At = [ScreenId, string?, Target?];
interface Form { name: string; at: At; of?: () => Project; open: () => void; /** The label of a box in it. */ box: string | RegExp; value?: string }
const sample = sampleProject;
/** Three LRUs with one interface, which can still be edited, as can the message they send. */
const ADC = threeAdcs({ released: false });
const { history: _h, baselines: _b, committed: _c, ...rest } = emptyProject();
const holding = (d: typeof ADC.d) => named(opened({ ...rest, ...d, history: [], baselines: [], committed: { ...d, requirementIds: rest.requirementIds } } as unknown as StoredProject));
const shared = () => holding(ADC.d);
const finished = () => holding(threeAdcs().d);
const INTERFACE: At = ['devices', undefined, { interface: ADC.d.interfaces[0].id }];
/** The first signal states no fastest change, so that it can be filled in. */
const slow = () => { const p = sample(); const signals = p.signals.map((s) => { const { maxRate: _m, ...other } = s; return s.id === 'ICD-SIG-0611' ? other : s; }); return { ...p, signals, committed: { ...p.committed, signals } }; };
/** The first message is on no bus yet. */
const unsent = () => { const p = sample(); return { ...p, realizations: p.realizations.filter((x) => x.messageId !== p.messages[0].id) }; };

const FORMS: Form[] = [
  { name: 'Define a signal', at: ['signals'], open: () => press(QUICK_ADD), box: /^Name/ },
  { name: 'Edit or replace a signal', at: ['signals', 'ICD-SIG-0611'], open: () => press(/^(Edit definition|Replace signal)$/), box: /^Unit/ },
  { name: 'Description', at: ['signals', 'ICD-SIG-0611'], open: () => press(/^(Edit|Add a description)$/), box: /^Description of/ },
  { name: 'Software names', at: ['signals', 'ICD-SIG-0611'], open: () => press('Map variables'), box: /variable/i },
  { name: 'Validity, loss and owner', at: ['signals', 'ICD-SIG-0611'], open: () => press('Edit validity, loss and owner'), box: 'Owner' },
  { name: 'Fastest change', at: ['signals', 'ICD-SIG-0611'], of: slow, open: () => press(/^Set the fastest change$/), box: /^Most it can change/ },
  { name: 'New message', at: ['messages'], open: () => press(QUICK_ADD), box: /^Name/ },
  { name: 'Edit message', at: ['messages'], open: () => press('Edit message'), box: /^Name/ },
  { name: 'Subsystems', at: ['messages'], open: () => press('Subsystems'), box: /New subsystem|Name of the new|Add a subsystem/i },
  { name: 'Link a requirement', at: ['messages'], open: () => press(/^Link a requirement|^Add link|^Add a link/), box: 'Requirement ID' },
  { name: 'Frame settings', at: ['messages'], open: () => undefined, box: /^Short name/ },
  { name: 'Add realization', at: ['messages'], of: unsent, open: () => press(/^Add realization|^Add by hand/), box: /^Transmit rate/ , value: '7' },
  { name: 'Change what is sent', at: ['messages'], open: () => { fireEvent.click(main().getAllByRole('row').find((r) => r.querySelector('button[aria-expanded]'))!.querySelector('button')!); press(/^Change what is sent|^Change (on|here)/); }, box: /^Send rate/, value: '7' },
  { name: 'Change several signals', at: ['messages'], open: () => press(/^Change several/), box: /^(New value|Value)/, value: '7' },
  { name: 'New device', at: ['devices'], open: () => press(QUICK_ADD), box: /^Name/ },
  { name: 'New LRU type', at: ['devices'], open: () => { press('LRU types'); press(/^(New|Define|Add).*type/); }, box: /^Name|^Type name/ },
  { name: 'Edit an interface', at: INTERFACE, of: shared, open: () => press(/^Edit \d/), box: 'Name' },
  { name: 'New revision', at: INTERFACE, of: finished, open: () => press(/^New revision from/), box: /^Label of the new revision/ },
  { name: 'Release a revision', at: INTERFACE, of: shared, open: () => press(/^Release 1/), box: 'Released by' },
  { name: 'Redundancy group', at: ['devices', ADC.adcs[0]], of: shared, open: () => press(/^(Change|Set) group$/), box: 'Group' },
  { name: 'Values of one LRU', at: ['devices', ADC.adcs[0]], of: shared, open: () => press(/^Set values/), box: /^(ID|Frame ID|CAN ID|Address)/i },
  { name: 'Edit a definition', at: ['messages'], of: shared, open: () => press(/^Edit(?! message)/), box: 'Name' },
  { name: 'Add a port', at: ['devices', 'EICAS'], open: () => press('Add port'), box: 'Port name' },
  { name: 'Rename a port', at: ['devices', 'EICAS'], open: () => press(/^Rename (?!EICAS$)/), box: /^New name of/ },
  { name: 'A figure of an analog link', at: ['analog', 'ANA-SPL'], of: analogProject, open: () => press(/: change description/), box: /^Description/ },
  { name: 'Accept a finding', at: ['checks'], open: () => press(/^Accept warning/), box: /reason/i },
  { name: 'Release', at: ['baselines'], of: releasable, open: () => press(/^Release /), box: 'Label' },
  { name: 'New interface', at: ['devices'], of: shared, open: () => press('New interface'), box: 'Name' },
  { name: 'Rename a device', at: ['devices', 'FCC-A'], open: () => press('Rename FCC-A'), box: /^New name for/ },
  { name: 'Bus type', at: ['buses'], open: () => { press('Bus types'); press('Define a bus type'); }, box: 'Bus type name' },
  { name: 'Add a bus', at: ['buses'], open: () => press(QUICK_ADD), box: 'Name' },
  { name: 'Attach device', at: ['buses'], open: () => press('Attach device'), box: /^Port/ },
  { name: 'Rename a bus', at: ['buses'], open: () => press(/^Rename/), box: /^New name for/ },
  { name: 'Add discrete', at: ['discretes'], open: () => press('Add discrete'), box: /^Name/ },
  { name: 'Add analog link', at: ['analog'], open: () => press('Add analog link'), box: /name/i },
  { name: 'New connector type', at: ['connectors'], open: () => undefined, box: /^Name/ },
  { name: 'Sampling method', at: ['timing'], open: () => { fireEvent.click(main().getAllByRole('tab').find((t) => /Sampling|Error/i.test(t.textContent!))!); press('Add method'); }, box: /^Name/ },
  { name: 'Approval', at: ['baselines'], open: () => undefined, box: 'Ask for another approval' },
  { name: 'Change request', at: ['changes'], open: () => act(() => store.update((p) => ({ ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, owner: 'x' })) }))), box: /^Change request/ },
];

function open(f: Form) {
  act(() => navigate('philosophy'));
  render(<ProjectProvider initial={(f.of ?? sample)()}><Grab /><Shell /></ProjectProvider>);
  // The page of the form has a page before it and one after it.
  act(() => navigate(...f.at));
  act(() => navigate('health'));
  step('Back');
  f.open();
}
const find = (f: Form) => { const all = main().queryAllByLabelText(f.box).filter((x): x is HTMLInputElement => x.matches('input:not([type=search],[type=checkbox],[readonly]), textarea') && !(x as HTMLInputElement).disabled); return all[all.length - 1]; };
const here = () => { const r = currentRoute(); return href(r.screen, r.param, r.target); };

const WAYS: [string, () => void][] = [
  ['the menu', () => menu('Code')],
  ['Back', () => step('Back')],
  ['Forward', () => step('Forward')],
  ['a record opened in the side bar', () => act(() => navigate('signals', 'ICD-SIG-0613'))],
  ['a command of the side bar', () => act(() => ask({ action: 'edit', kind: 'signal', param: store.project.signals[1].id }, store.project, () => undefined))],
];

beforeEach(() => { setPanel({ width: MIN_WIDTH, collapsed: false }); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });

describe('a form with values that are not applied', () => {
  it.each(FORMS)('$name asks on each way out', (f) => {
    open(f);
    const at = here();
    if (!find(f)) throw new Error(`${f.name}: ${main().getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent).join(' | ').slice(0, 1500)} ## ${boxes().map((b) => b.labels?.[0]?.textContent ?? b.getAttribute('aria-label')).join(' | ')}`);
    const typed = f.value ?? 'Typed by hand';
    fireEvent.change(find(f), { target: { value: typed } });
    for (const [way, go] of WAYS) {
      go();
      expect(question(), way).toBeTruthy();
      answer('Keep editing');
      expect(here(), way).toBe(at);
      expect(find(f).value, way).toBe(typed);
    }
    menu('Code');
    // Asked at the group already, which then opens.
    answer('Discard the edits');
    expect(groupOf(currentRoute().screen)?.label).toBe('Software');
    expect(question()).toBeNull();
  });
  it.each(FORMS)('$name closes unasked while nothing is typed', (f) => {
    open(f);
    menu('Code');
    expect(question()).toBeNull();
    expect(currentRoute().screen).toBe('code');
  });
});

describe('the rule', () => {
  const show = (p: Project, ...at: At) => { act(() => navigate('philosophy')); render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); act(() => navigate(...at)); };
  const type = (label: string | RegExp, value: string) => fireEvent.change(main().getAllByLabelText(label)[0], { target: { value } });

  it('is followed by every form of its own', () => {
    const src = join(__dirname, '../src/webview');
    // Steps of a guided workflow, which keep a draft.
    const guided = ['components/addSignal/Setup.tsx', 'components/guided/LruSetup.tsx'];
    const files = readdirSync(src, { recursive: true }).map(String).filter((f) => f.endsWith('.tsx') && !guided.includes(f));
    const forms = files.filter((f) => /<form|onSubmit=\{/.test(readFileSync(join(src, f), 'utf8')));
    expect(forms.length).toBeGreaterThan(25);
    expect(forms.filter((f) => !/useUnapplied\('/.test(readFileSync(join(src, f), 'utf8')) && !/useUnapplied\(key/.test(readFileSync(join(src, f), 'utf8')))).toEqual([]);
  });
  it('asks no more once the values are applied, also where that opens another page', () => {
    show(sampleProject(), 'devices');
    press(QUICK_ADD);
    type(/^Name/, 'NEW-1');
    press('Create device');
    expect(question()).toBeNull();
    expect(currentRoute().screen).toBe('devices');
    expect(store.project.devices.some((d) => d.id === 'NEW-1')).toBe(true);
    expect(screen.getByRole('heading', { name: /NEW-1/, level: 1 })).toBeTruthy();
    act(() => navigate('devices', 'NEW-1', { show: 'ports' }));
    press('Rename NEW-1');
    type(/^New name for/, 'NEW-2');
    press(/^Rename$|^Apply/);
    expect(question()).toBeNull();
    expect(screen.getByRole('heading', { name: /NEW-2/, level: 1 })).toBeTruthy();
    expect(currentRoute().target).toBeUndefined();
    menu('Messages');
    press(QUICK_ADD);
    type(/^Name/, 'Fresh_Status');
    type('Subsystem', store.project.subsystems[0].id);
    press('Create message');
    expect(question()).toBeNull();
    expect(currentRoute().param).toBe(store.project.messages.find((m) => m.name === 'Fresh_Status')!.id);
  });
  it('takes a new revision made with the values of a form for applying them', () => {
    show(finished(), 'messages', ADC.d.messages[0].id);
    press(/^Edit message/);
    type(/^Name/, 'AirData_Other');
    press('Apply');
    const box = within(screen.getByRole('dialog', { name: /cannot be changed$/ }));
    fireEvent.click(box.getByRole('button', { name: /with this change$/ }));
    expect(question()).toBeNull();
    expect(currentRoute().target?.revision).toBeTruthy();
  });
  it('asks for the other form when one of two is applied', () => {
    show(shared(), 'devices');
    press('New interface');
    type('Name', 'Half done');
    press(QUICK_ADD);
    type(/^Name/, 'NEW-1');
    press('Create device');
    expect(store.project.devices.some((d) => d.id === 'NEW-1')).toBe(true);
    expect(question()!.textContent).toContain('New interface');
    expect(question()!.textContent).not.toContain('basics only');
    answer('Keep editing');
    expect(main().getByLabelText<HTMLInputElement>('Name').value).toBe('Half done');
  });
  it('asks before a guided workflow is opened, and starts none when the form is kept', () => {
    show(sampleProject(), 'devices');
    press(QUICK_ADD);
    type(/^Name/, 'NEW-1');
    for (const workflow of ['Add LRU', 'Combine LRUs']) {
      press(workflow);
      expect(question()).toBeTruthy();
      answer('Keep editing');
      expect(currentRoute()).toMatchObject({ screen: 'devices', param: undefined });
      expect(main().getByLabelText<HTMLInputElement>(/^Name/).value).toBe('NEW-1');
      expect(combineGuide.current()).toBeUndefined();
    }
  });
  it('does what the side bar asked for once the edits are given up', async () => {
    show(sampleProject(), 'messages');
    press('Edit message');
    type(/^Name/, 'Typed by hand');
    act(() => ask({ action: 'delete', kind: 'signal', param: 'ICD-SIG-0613' }, store.project, () => undefined));
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
    answer('Discard the edits');
    await act(async () => { await new Promise((done) => setTimeout(done, 120)); });
    expect(main().getByRole('button', { name: 'Delete signal' }).getAttribute('aria-expanded')).toBe('true');
  });
  it('asks before Interfaces is closed, or another record takes the place of the open interface', () => {
    show(shared(), ...INTERFACE);
    press(/^Edit 1/);
    type('Name', 'Another');
    for (const go of [() => press('Interfaces'), () => fireEvent.click(document.querySelectorAll('main [data-record] td')[1])]) {
      go();
      expect(question()).toBeTruthy();
      answer('Keep editing');
      expect(main().getByLabelText<HTMLInputElement>('Name').value).toBe('Another');
    }
  });
  it('asks for an address that was typed or gone back to in a browser, and keeps that of the form', async () => {
    show(sampleProject(), 'messages');
    press('Edit message');
    type(/^Name/, 'Typed by hand');
    const at = window.location.hash;
    await act(async () => { window.location.hash = '#/devices/FCC-A'; window.dispatchEvent(new HashChangeEvent('hashchange')); await Promise.resolve(); });
    expect(question()).toBeTruthy();
    expect(window.location.hash).toBe(at);
    answer('Discard the edits');
    expect(currentRoute()).toMatchObject({ screen: 'devices', param: 'FCC-A' });
    expect(window.location.hash).toBe('#/devices/FCC-A');
  });
  it('asks nothing for an editor in the properties panel, which is kept', () => {
    show(sampleProject(), 'signals');
    fireEvent.click(document.querySelector<HTMLElement>('main [data-record="ICD-SIG-0611"]')!.querySelectorAll('td')[1]);
    const panel = () => within(document.querySelector<HTMLElement>('.inspector-record')!);
    fireEvent.click(panel().getByRole('button', { name: 'Edit validity, loss and owner' }));
    fireEvent.change(panel().getByLabelText('Owner'), { target: { value: 'Somebody' } });
    menu('Messages');
    expect(question()).toBeNull();
    menu('Signals');
    expect(document.querySelector<HTMLInputElement>('.inspector-record [aria-describedby="validity-owner"]')!.value).toBe('Somebody');
  });
  it('goes away with the form, and the newest way out counts', () => {
    show(sampleProject(), 'messages');
    press('Edit message');
    type(/^Name/, 'Typed by hand');
    menu('Devices');
    act(() => navigate('buses'));
    answer('Discard the edits');
    expect(currentRoute().screen).toBe('buses');
    act(() => navigate('messages'));
    press('Edit message');
    type(/^Name/, 'Typed by hand');
    menu('Devices');
    fireEvent.click(main().getAllByRole('button', { name: 'Cancel' })[0]);
    expect(question()).toBeNull();
    expect(currentRoute().screen).toBe('messages');
  });
});
