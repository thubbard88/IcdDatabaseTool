import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/core/stored/names';
import { opened } from '../src/core/stored/records';
import type { StoredProject } from '../src/core/stored/storedProject';
import { Shell } from '../src/webview/App';
import { ask } from '../src/webview/lib/askedActions';
import { QUICK_ADD } from '../src/webview/lib/addWords';
import type { ScreenId, Target } from '../src/core/places';
import { combineGuide } from '../src/webview/lib/combineSession';
import { MIN_WIDTH, setPanel } from '../src/webview/lib/panel';
import { currentRoute, href, navigate } from '../src/webview/lib/router';
import { setSourceNeed } from '../src/core/sourceNeeds';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { fromFiles, toFiles } from './present';
import { emptyProject } from '../src/core/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/core/model/types';
import { threeAdcs, withConfiguration } from './instances/fixtures';
import { sharedHardware } from './instances/hardwareFixture';
import { analogProject } from './analogFixture';
import { releasable } from './releaseFixture';
import { groupOf } from '../src/webview/lib/screens';
import { openScreen } from './bar';
import { BLOCK, PORT, withBlocks } from './blocks/fixture';

/* Leaving a form with values that are not applied asks first, whichever form and whichever way out (#262). */

let store: ReturnType<typeof useProject>;
const Grab = () => { store = useProject(); return null; };
const main = () => within(screen.getByRole('main'));
/** The button pressed last: for a form that is open, the one that opened it. */
let opener: HTMLElement | undefined;
const press = (name: string | RegExp) => { opener = main().getAllByRole('button', { name })[0]; fireEvent.click(opener); };
const question = () => screen.queryByRole('alertdialog', { name: 'Discard the edits?' });
const answer = (name: string) => fireEvent.click(within(question()!).getByRole('button', { name }));
const step = (name: 'Back' | 'Forward') => fireEvent.click(document.querySelector(`.place-bar [aria-label="Go ${name.toLowerCase()}"]`)!);
const menu = openScreen;
const boxes = () => [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('main input, main textarea, main select')];

type At = [ScreenId, string?, Target?];
interface Form { name: string; at: At; of?: () => Project; open: () => void; /** The label of a box in it. */ box: string | RegExp; value?: string; /** The button that closes it, where that is not the one that opened it. */ around?: string | RegExp }
const sample = sampleProject;
/** Three LRUs with one interface, which can still be edited, as can the message they send. */
const ADC = threeAdcs({ released: false });
const { history: _h, baselines: _b, committed: _c, ...rest } = emptyProject();
const holding = (d: typeof ADC.d) => named(opened({ ...rest, ...d, history: [], baselines: [], committed: { ...d, requirementIds: rest.requirementIds } } as unknown as StoredProject));
const shared = () => holding(ADC.d);
const finished = () => holding(threeAdcs().d);
const INTERFACE: At = ['descriptions', undefined, { interface: ADC.d.interfaces[0].id }];
/** The first signal states no fastest change, so that it can be filled in. */
const slow = () => { const p = sample(); const signals = p.signals.map((s) => { const { maxRate: _m, ...other } = s; return s.id === 'ICD-SIG-0611' ? other : s; }); return { ...p, signals, committed: { ...p.committed, signals } }; };
/** The first message is on no bus yet. */
const unsent = () => { const p = sample(); return { ...p, realizations: p.realizations.filter((x) => x.messageId !== p.messages[0].id) }; };

/** The redundant example with a need of FCC-2. */
const needed = (p = named(fromFiles(toFiles(redundantExample())))) => setSourceNeed(p, { signalId: 'ICD-SIG-0611', receiver: 'FCC-2', nominal: 2, minimum: 2 }).project!;
/** The same, where ADC-C also receives what ADC-L sends, so that it may only pass it on. */
const passedOn = () => {
  const p = named(fromFiles(toFiles(redundantExample())));
  const devices = p.devices.map((d) => (d.id === 'ADC-C' ? { ...d, ports: [...d.ports, { id: 'P9', name: 'CAN2', bus: 'CAN-A' }] } : d));
  return needed({ ...p, devices, roles: { ...p.roles, 'ICD-MSG-0201': { ...p.roles['ICD-MSG-0201'], 'ADC-C': 'S' } } });
};

/** The types of Blocks, where one is chosen. Whether they are shown is kept from one test to the next. */
const showTypes = (name?: string) => {
  const types = main().getByRole('button', { name: 'Types' });
  if (types.getAttribute('aria-pressed') !== 'true') fireEvent.click(types);
  if (name) fireEvent.click(within(main().getByRole('table', { name: 'Types' })).getByRole('button', { name }));
};
const blocksAt = (item?: string, block = item && BLOCK.exec): At => ['blocks', undefined, { ...(block && { block }), ...(item && { item }) }];
/** The diagram of blocks, and not their types. */
const showBlocks = () => { const types = main().getByRole('button', { name: 'Types' }); if (types.getAttribute('aria-pressed') === 'true') fireEvent.click(types); };
const CHART: At = ['blocks', undefined, { block: BLOCK.modes }];
/** A logic block with one comparison. */
const monitor = (): Project => ({ ...sample(), blocks: [{
  id: 'ICD-BLK-900001', name: 'monitor', kind: 'logic', ports: [{ id: 'ICD-BLK-900001-P1', name: 'height', place: 1, direction: 'in', type: { base: 'double', unit: 'ft' } }],
  logic: { elements: [{ id: 'ICD-BLK-900001-E1', kind: 'compare', op: '>', value: ['50'], type: { base: 'double', unit: 'ft' }, from: { 1: 'ICD-BLK-900001-P1' } }] },
}] });
const LIMIT: At = ['blocks', undefined, { block: 'ICD-BLK-900001', item: 'ICD-BLK-900001-E1' }];

const FORMS: Form[] = [
  { name: 'New block', at: ['blocks'], of: withBlocks, open: () => { showBlocks(); press('Add block'); }, box: 'Name' },
  { name: 'New parent around blocks', at: blocksAt(BLOCK.filter), of: withBlocks, open: () => { showBlocks(); press('Put into a new parent'); }, box: 'Name of the new parent block' },
  { name: 'Rename a block', at: blocksAt(BLOCK.filter), of: withBlocks, open: () => { showBlocks(); fireEvent.keyDown(main().getByRole('button', { name: /^nav_filter, code block/ }), { key: 'F2' }); }, box: 'Name' },
  { name: 'Name of a block', at: blocksAt(BLOCK.filter), of: withBlocks, open: showBlocks, box: 'Name' },
  { name: 'New port', at: blocksAt(BLOCK.filter), of: withBlocks, open: showBlocks, box: 'Port name' },
  { name: 'New parameter', at: blocksAt(PORT.clock), of: withBlocks, open: showBlocks, box: 'Name of the new parameter' },
  { name: 'New type', at: ['blocks'], of: withBlocks, open: () => showTypes(), box: 'Name of the new type' },
  { name: 'The type in code', at: ['blocks'], of: withBlocks, open: () => showTypes('Queue'), box: 'Header to include' },
  { name: 'New member', at: ['blocks'], of: withBlocks, open: () => showTypes('NavState'), box: 'Name of the new member' },
  { name: 'Folders of the code', at: ['requirements', undefined, { tab: 'blocks' }], of: withBlocks, open: () => undefined, box: 'Source folder' },
  { name: 'Requirement files', at: ['requirements', undefined, { tab: 'blocks' }], of: withBlocks, open: () => undefined, box: /^Statuses of a retired requirement/ },
  { name: 'New value', at: ['blocks'], of: withBlocks, open: () => showTypes('Mode'), box: 'Name of the new value' },
  { name: 'Need for sources', at: ['signals', 'ICD-SIG-0611'], of: () => needed(), open: () => press('Change the need for FCC-2'), box: 'Sources left after any one loss', value: '7' },
  { name: 'Why a source makes the value', at: ['signals', 'ICD-SIG-0611'], of: passedOn, open: () => { press('Every loss for FCC-2'); press('ADC-C makes the value itself'); }, box: 'Why ADC-C makes the value itself' },
  { name: 'Define a signal', at: ['signals'], open: () => press(QUICK_ADD), box: /^Name/ },
  { name: 'Edit or replace a signal', at: ['signals', 'ICD-SIG-0611'], open: () => press(/^(Edit definition|Replace signal)$/), box: /^Unit/ },
  { name: 'Description', at: ['signals', 'ICD-SIG-0611'], open: () => press(/^(Edit|Add a description)$/), box: /^Description of/ },
  { name: 'Validity, loss and owner', at: ['signals', 'ICD-SIG-0611'], open: () => press('Edit validity, loss and owner'), box: 'Owner' },
  { name: 'Fastest change', at: ['signals', 'ICD-SIG-0611'], of: slow, open: () => press(/^Set the fastest change$/), box: /^Most it can change/ },
  { name: 'New message', at: ['messages'], open: () => press(QUICK_ADD), box: /^Name/ },
  { name: 'Edit message', at: ['messages'], open: () => press('Edit message'), box: /^Name/ },
  { name: 'Subsystems', at: ['messages'], open: () => press('Subsystems'), box: /New subsystem|Name of the new|Add a subsystem/i },
  { name: 'Link a requirement', at: ['messages'], open: () => press(/^Link a requirement|^Add link|^Add a link/), box: 'Requirement ID' },
  { name: 'Frame settings', at: ['messages'], open: () => undefined, box: /^Short name/ },
  { name: 'Frame ID', at: ['messages'], open: () => undefined, box: /^Frame ID of/, value: 'zzz' },
  { name: 'Put on a bus', at: ['messages'], of: unsent, open: () => press(/^Put on a bus|^Add by hand/), box: /^Transmit rate/ , value: '7' },
  { name: 'Change what is sent', at: ['messages'], open: () => { fireEvent.click(main().getAllByRole('row').find((r) => r.querySelector('button[aria-expanded]'))!.querySelector('button')!); press(/^Change what is sent|^Change (on|here)/); }, box: /^Send rate/, value: '7' },
  { name: 'Change what is required', at: ['messages'], open: () => { fireEvent.click(main().getAllByRole('row').find((r) => r.querySelector('button[aria-expanded]'))!.querySelector('button')!); press('Change what is required'); }, box: /^Unit/ },
  { name: 'Set rate or delay of several signals', at: ['messages'], open: () => press(/^Set rate or delay/), box: /^(New value|Value)/, value: '7' },
  { name: 'New LRU', at: ['devices'], open: () => press(QUICK_ADD), box: /^Name/ },
  { name: 'New LRU type', at: ['descriptions'], open: () => { press('Add a description'); press('Start with the part and its ports'); }, box: /^Name|^Type name/, around: 'Add a description' },
  { name: 'Edit an interface', at: INTERFACE, of: shared, open: () => press(/^Edit \d/), box: 'Name' },
  { name: 'Hardware of a description', at: INTERFACE, of: shared, open: () => { press('Physical ports'); press('Add a connector'); }, box: 'Connector' },
  { name: 'New need', at: INTERFACE, of: shared, open: () => { press('Needs'); press('Add a need'); press('Choose a message that is described already'); }, box: /^Name of need/, around: 'Add a need' },
  { name: 'New revision', at: INTERFACE, of: finished, open: () => press(/^New revision from/), box: /^Label of the new revision/ },
  { name: 'Release a revision', at: INTERFACE, of: shared, open: () => press(/^Release revision 1/), box: 'Released by' },
  { name: 'Redundancy group', at: ['devices', ADC.adcs[0]], of: shared, open: () => press(/^(Change|Set) group$/), box: 'Group' },
  { name: 'Values of one LRU', at: ['devices', ADC.adcs[0]], of: shared, open: () => press(/^Set values/), box: /^(ID|Frame ID|CAN ID|Address)/i },
  { name: 'Edit a definition', at: ['messages'], of: shared, open: () => press(/^Edit(?! message)/), box: 'Name' },
  { name: 'Add a port', at: ['devices', 'EICAS'], open: () => press('Add port'), box: 'Port name' },
  { name: 'Rename a port', at: ['devices', 'EICAS'], open: () => press(/^Rename (?!EICAS$)/), box: /^New name of/ },
  { name: 'A figure of an analog link', at: ['analog', 'ANA-SPL'], of: analogProject, open: () => press(/: change description/), box: /^Description/, around: /^Wire and scaling of / },
  { name: 'A discrete value of a description', at: ['discretes', 'ICD-DSC-0700'], of: () => holding(sharedHardware().d), open: () => press(/: change maximum current of ADC-L$/), box: 'Maximum current' },
  { name: 'A contact of a description', at: ['connectors', 'ADC-L'], of: () => holding(sharedHardware().d), open: () => { press('Edit pin 5'); press(/: change signal name of pin 5 of J1$/); }, box: 'Signal name' },
  { name: 'Accept a finding', at: ['checks'], open: () => press(/^Accept warning/), box: /reason/i },
  { name: 'Release', at: ['baselines'], of: releasable, open: () => press(/^Release baseline /), box: 'Label' },
  { name: 'New interface', at: ['descriptions'], of: shared, open: () => { press('Add a description'); press('Start with what it sends and needs'); }, box: 'Name', around: 'Add a description' },
  { name: 'Rename an LRU', at: ['devices', 'FCC-A'], open: () => press('Rename FCC-A'), box: /^New name for/ },
  { name: 'Bus type', at: ['buses'], open: () => { press('Bus types'); press('Define a bus type'); }, box: 'Bus type name', around: 'Bus types' },
  { name: 'Add a bus', at: ['buses'], open: () => press(QUICK_ADD), box: 'Name' },
  { name: 'Attach LRU', at: ['buses'], open: () => press('Attach LRU'), box: /^Port/ },
  { name: 'Rename a bus', at: ['buses'], open: () => press(/^Rename/), box: /^New name for/ },
  { name: 'Add discrete', at: ['discretes'], open: () => press('Add discrete'), box: /^Name/ },
  { name: 'Edit a discrete', at: ['discretes'], open: () => press('Edit discrete'), box: /^Name/ },
  { name: 'Rename a discrete link', at: ['discretes'], open: () => press(/^Rename link/), box: /^New name for/ },
  { name: 'Rename an analog link', at: ['analog', 'ANA-SPL'], of: analogProject, open: () => press(/^Rename link/), box: /^New name for/ },
  { name: 'Add analog link', at: ['analog'], open: () => press('Add analog link'), box: /name/i },
  { name: 'New connector type', at: ['connectors'], open: () => undefined, box: /^Name/ },
  { name: 'Sampling method', at: ['timing'], open: () => { fireEvent.click(main().getAllByRole('tab').find((t) => /Sampling|Error/i.test(t.textContent!))!); press('Add method'); }, box: /^Name/ },
  { name: 'Approval', at: ['baselines'], open: () => undefined, box: 'Ask for another approval' },
  { name: 'Record an approval', at: ['baselines'], of: releasable, open: () => press(/^Record /), box: /name|by/i },
  { name: 'Add a state to a chart', at: ['blocks', undefined, { block: BLOCK.modes, item: `${BLOCK.modes}-S100001` }], of: () => withBlocks(), open: () => press('Add state'), box: 'Name' },
  { name: 'Add a transition to a chart', at: CHART, of: () => withBlocks(), open: () => press('Add transition'), box: /^Condition/ },
  { name: 'Condition of a transition', at: ['blocks', undefined, { block: BLOCK.modes, item: `${BLOCK.modes}-T100001` }], of: () => withBlocks(), open: () => undefined, box: /^Condition/ },
  { name: 'New action of a state', at: ['blocks', undefined, { block: BLOCK.modes, item: `${BLOCK.modes}-S100001` }], of: () => withBlocks(), open: () => undefined, box: 'Value of a new exit action' },
  { name: 'Change request', at: ['changes'], open: () => act(() => store.update((p) => ({ ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, owner: 'x' })) }))), box: /^Change request/ },
  { name: 'Value of a logic element', at: LIMIT, of: monitor, open: () => undefined, box: /^Compare with/ },
  { name: 'Port of a logic block', at: ['blocks', undefined, { block: 'ICD-BLK-900001' }], of: monitor, open: () => undefined, box: 'Port name' },
];

/** The forms that no button closes again, and why. */
const GOES = 'its button gives way to the form';
const STAYS = 'it is always there';
const NOT_CLOSED: Record<string, string> = {
  'Rename a block': 'a key or the menu opens it', 'Name of a block': STAYS, 'New port': STAYS, 'New parameter': STAYS, 'New type': STAYS, 'The type in code': STAYS, 'New member': STAYS, 'New value': STAYS,
  'Description': GOES, 'Software names': GOES, 'Validity, loss and owner': GOES, 'Fastest change': GOES, 'Edit a definition': 'its button only opens it',
  'Value of a logic element': STAYS, 'Port of a logic block': STAYS, 'Folders of the code': STAYS, 'Requirement files': STAYS, 'Frame settings': STAYS, 'Frame ID': STAYS, 'New connector type': STAYS, 'Approval': STAYS, 'Change request': STAYS, 'Condition of a transition': STAYS, 'New action of a state': STAYS,
  'Add a state to a chart': 'its button only opens it', 'Add a transition to a chart': 'its button only opens it',
  'Why a source makes the value': GOES, 'Rename a port': 'its button only opens it', 'Edit an interface': 'its button only opens it', 'Accept a finding': GOES, 'A discrete value of a description': GOES, 'A contact of a description': GOES, 'Release': 'its button is off while it is open',
};
const closer = (f: Form) => (f.around ? main().getAllByRole('button', { name: f.around })[0] : opener);

function open(f: Form) {
  act(() => navigate('philosophy'));
  render(<ProjectProvider initial={(f.of ?? sample)()}><Grab /><Shell /></ProjectProvider>);
  // The page of the form has a page before it and one after it.
  act(() => navigate(...f.at));
  act(() => navigate('health'));
  step('Back');
  opener = undefined;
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
    expect(groupOf(currentRoute())?.label).toBe('Software');
    expect(question()).toBeNull();
  });
  it.each(FORMS)('$name asks before the button that opened it closes it', (f) => {
    open(f);
    const typed = f.value ?? 'Typed by hand';
    fireEvent.change(find(f), { target: { value: typed } });
    const by = closer(f);
    const again = by?.isConnected && !(by as HTMLButtonElement).disabled ? by : undefined;
    expect(again?.getAttribute('aria-expanded') !== 'true').toBe(f.name in NOT_CLOSED);
    if (!again) return;
    fireEvent.click(again);
    // Pressed again, the others do nothing to the form.
    if (f.name in NOT_CLOSED) return void [expect(question()).toBeNull(), expect(find(f).value).toBe(typed)];
    expect(question()).toBeTruthy();
    answer('Keep editing');
    expect(question()).toBeNull();
    expect(find(f).value).toBe(typed);
    const from = currentRoute().screen;
    fireEvent.click(again);
    answer('Discard the edits');
    expect(question()).toBeNull();
    expect(find(f)?.value).not.toBe(typed);
    expect(again.getAttribute('aria-expanded')).toBe('false');
    expect(currentRoute().screen).toBe(from);
    // Nothing is left behind that would ask on the way out.
    menu('Code');
    expect(question()).toBeNull();
  });
  it.each(FORMS.filter((f) => !(f.name in NOT_CLOSED)))('$name is closed unasked by that button while nothing is typed', (f) => {
    open(f);
    const by = closer(f)!;
    fireEvent.click(by);
    expect(question()).toBeNull();
    expect(by.getAttribute('aria-expanded')).toBe('false');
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
    // Nothing of the project is typed there: a search for an element, and values to try a diagram with.
    const nothing = ['components/logic/Palette.tsx', 'components/logic/TryIt.tsx'];
    const files = readdirSync(src, { recursive: true }).map((f) => String(f).replaceAll('\\', '/')).filter((f) => f.endsWith('.tsx') && !guided.includes(f) && !nothing.includes(f));
    const forms = files.filter((f) => /<form|onSubmit=\{/.test(readFileSync(join(src, f), 'utf8')));
    expect(forms.length).toBeGreaterThan(25);
    expect(forms.filter((f) => !/useUnapplied\('/.test(readFileSync(join(src, f), 'utf8')) && !/useUnapplied\(key/.test(readFileSync(join(src, f), 'utf8')))).toEqual([]);
  });
  it('asks before the list of losses is closed over a reason that is typed', () => {
    show(passedOn(), 'signals', 'ICD-SIG-0611');
    press('Every loss for FCC-2');
    press('ADC-C makes the value itself');
    type('Why ADC-C makes the value itself', 'Its own probe');
    press('Every loss for FCC-2');
    answer('Keep editing');
    expect(main().getByLabelText<HTMLInputElement>('Why ADC-C makes the value itself').value).toBe('Its own probe');
    press('Enter the reason');
    expect(store.project.sourceNeeds![0].own).toHaveLength(1);
    menu('Code');
    expect(question()).toBeNull();
  });
  it('asks before another new need takes the place of one that is filled in', () => {
    show(needed(), 'signals', 'ICD-SIG-0611');
    press('Add a need for FCC-3');
    type('Sources while nothing is lost', '2');
    press('Add a need for FCC-1');
    answer('Keep editing');
    expect(main().getByLabelText<HTMLInputElement>('Sources while nothing is lost').value).toBe('2');
    press('Add a need for FCC-1');
    answer('Discard the edits');
    expect(main().getByRole('form', { name: 'Need for sources: FCC-1' })).toBeTruthy();
    expect(main().getByLabelText<HTMLInputElement>('Sources while nothing is lost').value).toBe('');
  });
  it('asks no more once the values are applied, also where that opens another page', () => {
    show(sampleProject(), 'devices');
    press(QUICK_ADD);
    type(/^Name/, 'NEW-1');
    press('Create LRU');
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
    show(shared(), 'descriptions');
    press('Copy the part and ports');
    type('Revision', 'B');
    press('Needs');
    press('Add a need');
    press('Choose a message that is described already');
    type(/^Name of need/, 'Half done');
    press(/^Apply/);
    expect(store.project.deviceTypes!.some((t) => t.revision === 'B')).toBe(true);
    expect(question()!.textContent).toContain('New need');
    expect(question()!.textContent).not.toContain('LRU type');
    answer('Keep editing');
    expect(main().getByLabelText<HTMLInputElement>(/^Name of need/).value).toBe('Half done');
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
  it('asks before another description takes the place of the open one, or one is added', () => {
    const d = structuredClone(ADC.d);
    d.interfaces.push({ id: 'ICD-IFC-0900', revisions: [{ ...structuredClone(d.interfaces[0].revisions[0]), id: 'ICD-IFC-0900-R1', name: 'Another interface', inputs: [], outputs: [] }] });
    show(holding(d), ...INTERFACE);
    press(/^Edit 1/);
    type('Name', 'Another');
    for (const go of [() => press('Add a description'), () => fireEvent.click(main().getAllByRole('button').filter((x) => x.classList.contains('desc-item'))[1])]) {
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
  /** Keeps the edits, tries again and gives them up. */
  const asksFor = (go: () => void, label: string | RegExp, value: string) => {
    const boxOf = () => main().queryAllByLabelText<HTMLInputElement>(label)[0]?.value;
    go();
    expect(question()).toBeTruthy();
    answer('Keep editing');
    expect(boxOf()).toBe(value);
    go();
    answer('Discard the edits');
    expect(question()).toBeNull();
    expect(boxOf()).not.toBe(value);
  };
  it('asks before another form takes the place of the open one', () => {
    show(sampleProject(), 'messages');
    press('Edit message');
    type(/^Name/, 'Typed by hand');
    asksFor(() => press('Subsystems'), /^Name/, 'Typed by hand');
    act(() => navigate('discretes'));
    press('Add discrete');
    type(/^Name/, 'Typed by hand');
    asksFor(() => press('Edit discrete'), /^Name/, 'Typed by hand');
    act(() => navigate('devices', 'EICAS'));
    press('Add port');
    type('Port name', 'X9');
    asksFor(() => press(/^Rename (?!EICAS$)/), 'Port name', 'X9');
    act(() => navigate('checks'));
    press(/^Accept warning/);
    type(/^Reason/, 'Known');
    asksFor(() => press(/^Accept warning/), /^Reason/, 'Known');
  });
  it('asks before another figure of an analog link is opened', () => {
    show(analogProject(), 'analog', 'ANA-SPL');
    press(/: change description/);
    type(/^Description/, 'Typed by hand');
    asksFor(() => press(/^Not stated: enter|: change (?!description)/), /^Description/, 'Typed by hand');
  });
  it('asks before Edit or Set rate or delay of several signals closes a form about one signal', () => {
    show(sampleProject(), 'messages');
    for (const go of [() => press(/^Edit \[/), () => press('Set rate or delay of several signals'), () => press('Close')]) {
      press(/^Edit \[/);
      press(/^Change what is sent/);
      type(/^Send rate/, '7');
      asksFor(go, /^Send rate/, '7');
      if (main().queryByRole('button', { name: 'Set rate or delay of several signals', expanded: true })) press('Set rate or delay of several signals');
      if (main().queryByRole('button', { name: 'Close' })) press('Close');
    }
  });
  const ID = /^(ID|Frame ID|CAN ID|Address)/i;
  it('asks before the page of a shared message puts another form or revision in the place of the open one', () => {
    // One LRU follows no interface, so it can be moved to another revision by itself.
    const { d } = threeAdcs();
    show(holding({ ...d, devices: d.devices.map((x) => { if (x.name !== ADC.adcs[0] && x.id !== ADC.adcs[0]) return x; const { interfaceRevision: _i, ...free } = x; return free; }) }), 'messages');
    press(/^New revision from/);
    press(/^(Make|Create|Add).*revision|^New revision$/);
    const shown = (label: string) => press(new RegExp(`^${label}$`));
    // Those who send the released one, whose values can be set for one LRU alone.
    const start = () => { if (!main().queryByRole('button', { name: /^Set ID or rate for/, expanded: true })) { shown('1.2'); press(/^Set ID or rate for/); } type(ID, '0x3AB'); };
    for (const go of [() => press(/^Set ID or rate for/), () => press(/^Move to another/), () => shown('1.3'), () => press('Edit 1.3')]) {
      start();
      asksFor(go, ID, '0x3AB');
    }
  });
  it('asks before the way to the values of one LRU leaves the form for all', () => {
    show(shared(), 'messages');
    press(/^Edit for all/);
    type(ID, '0x3AB');
    asksFor(() => fireEvent.click(main().getAllByRole('link', { name: /^Set ID or rate on/ })[0]), ID, '0x3AB');
  });
  it('asks before another type, method or bus type takes the place of the open one', () => {
    show({ ...shared(), samplingMethods: [{ id: 'mine', label: 'Mine', summary: '', delay: { nominal: 1, worst: 1 }, error: { order: 1, nominal: 1, worst: 1 } }] }, 'descriptions');
    press('Add a description');
    press('Start with the part and its ports');
    type(/^Name|^Type name/, 'Typed by hand');
    asksFor(() => press('Add a description'), /^Name|^Type name/, 'Typed by hand');
    act(() => navigate('timing'));
    fireEvent.click(main().getAllByRole('tab').find((t) => /Sampling|Error/i.test(t.textContent!))!);
    press('Add method');
    type(/^Name/, 'Typed by hand');
    asksFor(() => press(/^Change/), /^Name/, 'Typed by hand');
    act(() => navigate('buses'));
    press('Bus types');
    press('Define a bus type');
    type('Bus type name', 'Typed by hand');
    press(QUICK_ADD);
    asksFor(() => press('Define a bus type'), 'Bus type name', 'Typed by hand');
    type('Bus type name', 'Typed by hand');
    asksFor(() => press('Define a bus type'), 'Bus type name', 'Typed by hand');
  });
  it('asks on Blocks before another form, block, type or view takes the place of what is typed, and not once it is done', () => {
    show(withBlocks(), ...blocksAt(BLOCK.filter));
    showBlocks();
    const pick = (name: RegExp) => fireEvent.click(main().getByRole('button', { name }));
    press('Put into a new parent');
    type('Name of the new parent block', 'nav');
    for (const go of [() => pick(/^monitor, logic block/), () => press('Move to'), () => press('Add block'), () => press('Duplicate'), () => press('Types')]) {
      const edits = store.edits;
      go();
      expect(question()).toBeTruthy();
      answer('Keep editing');
      expect(store.edits).toBe(edits);
      expect(main().getByLabelText<HTMLInputElement>('Name of the new parent block').value).toBe('nav');
    }
    pick(/^monitor, logic block/);
    answer('Discard the edits');
    expect(main().queryByLabelText('Name of the new parent block')).toBeNull();
    press('Put into a new parent');
    type('Name of the new parent block', 'watch');
    press('OK');
    expect(question()).toBeNull();
    expect(store.project.blocks!.some((b) => b.name === 'watch')).toBe(true);
    press('Move to');
    fireEvent.change(main().getByRole('combobox', { name: 'To' }), { target: { value: '' } });
    press('Move');
    expect(question()).toBeNull();
    showTypes('Mode');
    type('Name of the new value', 'Failed');
    asksFor(() => press('Queue'), 'Name of the new value', 'Failed');
    showTypes('Mode');
    // Refused, so it is only in the field.
    type('Type name', 'class');
    fireEvent.blur(main().getByLabelText('Type name'));
    expect(question()).toBeNull();
    asksFor(() => press('NavState'), 'Type name', 'class');
  });
  it('asks before another channel is chosen', () => {
    const p = analogProject();
    const a = p.realizations.find((x) => x.bus === 'ANA-SPL')!;
    const b = p.realizations.find((x) => x !== a && x.channels?.length)!;
    show({ ...p, realizations: p.realizations.map((x) => (x === a ? { ...a, channels: [...a.channels!, { ...b.channels![0], id: 'ICD-PHY-0999-A1' }] } : x)) }, 'analog', 'ANA-SPL');
    const row = (n: number) => fireEvent.click(document.querySelectorAll('main .an-pick')[n]);
    row(0);
    press(/: change description/);
    type(/^Description/, 'Typed by hand');
    // The one on show stays, and so does its form.
    row(0);
    expect(question()).toBeNull();
    expect(main().getAllByLabelText<HTMLInputElement>(/^Description/)[0].value).toBe('Typed by hand');
    asksFor(() => row(1), /^Description/, 'Typed by hand');
  });
  it('asks only for its own row where each has a form', () => {
    const { d, adcs } = withConfiguration();
    show(holding(d), 'devices', adcs[0]);
    const rows = () => main().getAllByRole('button', { name: /^(Change source of|Assign) / });
    expect(rows().length).toBeGreaterThan(0);
    fireEvent.click(rows()[0]);
    const select = () => boxes().filter((b): b is HTMLSelectElement => b.matches('table[aria-label="Needs"] select'))[0];
    fireEvent.change(select(), { target: { value: [...select().options].find((o) => o.value)!.value } });
    const typed = select().value;
    fireEvent.click(rows()[0]);
    expect(question()).toBeTruthy();
    answer('Keep editing');
    expect(select().value).toBe(typed);
    fireEvent.click(rows()[1]);
    expect(question()).toBeNull();
    expect(rows()[1].getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(rows()[0]);
    answer('Discard the edits');
    expect(rows()[0].getAttribute('aria-expanded')).toBe('false');
  });
  it('asks in the properties panel only for the button that closes the form there', () => {
    show(sampleProject(), 'signals');
    const panel = () => within(document.querySelector<HTMLElement>('.inspector-record:not([hidden])')!);
    const button = () => panel().getAllByRole('button', { name: 'Change what is sent' })[0];
    const rate = () => panel().queryAllByLabelText<HTMLInputElement>(/^Send rate/)[0];
    const choose = () => fireEvent.click(document.querySelector('main [data-record="ICD-SIG-0611"]')!.querySelectorAll('td')[1]);
    choose();
    const place = () => fireEvent.click(panel().getByRole('button', { name: /^CAN-A ICD-PHY-0301-F1/ }));
    place();
    fireEvent.click(button());
    fireEvent.change(rate(), { target: { value: '7' } });
    menu('Messages');
    expect(question()).toBeNull();
    menu('Signals');
    choose();
    place();
    fireEvent.click(button());
    expect(question()).toBeTruthy();
    answer('Keep editing');
    expect(rate().value).toBe('7');
    fireEvent.click(button());
    answer('Discard the edits');
    expect(rate()).toBeUndefined();
    fireEvent.click(button());
    fireEvent.click(button());
    expect(question()).toBeNull();
  });
  it('goes away with the form, and the newest way out counts', () => {
    show(sampleProject(), 'messages');
    press('Edit message');
    type(/^Name/, 'Typed by hand');
    menu('Installed LRUs');
    act(() => navigate('buses'));
    answer('Discard the edits');
    expect(currentRoute().screen).toBe('buses');
    act(() => navigate('messages'));
    press('Edit message');
    type(/^Name/, 'Typed by hand');
    menu('Installed LRUs');
    fireEvent.click(main().getAllByRole('button', { name: 'Cancel' })[0]);
    expect(question()).toBeNull();
    expect(currentRoute().screen).toBe('messages');
  });
});

describe('a form on Buses or Baselines that was given up', () => {
  const show = (p: Project, ...at: At) => { act(() => navigate('philosophy')); render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); act(() => navigate(...at)); };
  const box = (label: string | RegExp) => main().getByLabelText<HTMLInputElement>(label);

  it('opens blank after Cancel and after Discard the edits (#297)', () => {
    show(sampleProject(), 'buses');
    press('Attach LRU');
    fireEvent.change(box(/^Port/), { target: { value: 'CAN9' } });
    press('Cancel');
    press('Attach LRU');
    expect(box(/^Port/).value).toBe('');
    fireEvent.change(box(/^Port/), { target: { value: 'CAN9' } });
    press('Attach LRU');
    answer('Discard the edits');
    press('Attach LRU');
    expect(box(/^Port/).value).toBe('');
  });
  it('asks for the name of who releases anew (#297)', () => {
    show(releasable(), 'baselines');
    press(/^Release baseline /);
    fireEvent.change(box('Released by'), { target: { value: 'Somebody' } });
    press('Cancel');
    press(/^Release baseline /);
    expect(box('Released by').value).toBe('');
  });
});
