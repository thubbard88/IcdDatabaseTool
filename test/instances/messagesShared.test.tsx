import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { opened } from '../../src/storage/records';
import { named } from '../../src/storage/names';
import type { StoredProject } from '../../src/storage/storedProject';
import { Shell } from '../../src/webview/App';
import { moveInstances, moveWith } from '../../src/webview/lib/instances/move';
import { editDefinition, reviseFrom } from '../../src/webview/lib/instances/revisions';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { ask } from '../../src/webview/lib/askedActions';
import { currentRoute, navigate } from '../../src/webview/lib/router';
import { emptyProject } from '../../src/webview/model/empty';
import { useInstances } from '../../src/webview/model/instances';
import { sampleProject } from '../../src/webview/model/sample';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import type { Project } from '../../src/webview/model/types';
import { fromFiles, toFiles } from '../present';
import { copy, done, giver, threeAdcs, type Scenario } from './fixtures';

/* Messages with the real records: the page of a shared definition, today's editors below it, saving and Undo. */

const projectOf = (d: InstanceDesign): Project => {
  const { history: _h, baselines: _b, committed: _c, ...rest } = emptyProject();
  return named(opened({ ...rest, ...d, history: [], baselines: [], committed: { ...d, requirementIds: rest.requirementIds } } as unknown as StoredProject));
};
let store: ReturnType<typeof useProject>;
let view: ReturnType<typeof useInstances>;
function Probe() { store = useProject(); view = useInstances(); return null; }
const open = (p: Project) => render(<ProjectProvider initial={p}><Shell /><Probe /></ProjectProvider>);
const go = (...to: Parameters<typeof navigate>) => act(() => navigate(...to));
const press = (name: string | RegExp, box: HTMLElement = document.body) => fireEvent.click(within(box).getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const tree = () => within(screen.getByRole('navigation', { name: 'Project tree' }));
const rates = () => store.project.realizations.map((r) => r.frames[0].rateHz);
/** The ADCs without their interface: nothing but the definition says what they send. */
function withoutInterface(released = false): Scenario {
  const s = threeAdcs({ released });
  for (const x of s.d.devices) delete x.interfaceRevision;
  for (const m of s.d.messages) delete m.output;
  s.d.interfaces = [];
  return s;
}
/** Revision 1.3, working, at 100 Hz. */
function revised(s: Scenario, change: Parameters<typeof editDefinition>[2] = (c) => { c.encodings[0].frames[0].rateHz = 100; return c; }) {
  const d = done(reviseFrom(s.d, s.definition, '1.3', s.newId));
  const to = d.definitions[0].revisions[1].id;
  return { d: done(editDefinition(d, to, change, s.newId)), to };
}
beforeEach(() => navigate('messages'));
afterEach(cleanup);

describe('the page of a definition on Messages', () => {
  it('has one entry in the tree, and an address with the revision', () => {
    const s = threeAdcs();
    const { d, to } = revised(s);
    open(projectOf(d));
    const owner = d.definitions[0].id;
    fireEvent.click(tree().getByRole('button', { name: /^AirData_Status ?· 3 LRUs$/ }));
    expect(currentRoute().target).toEqual({ definition: owner });
    // The newest, which nobody sends yet.
    expect(screen.getByRole('heading', { name: 'What AirData_Status 1.3 is' })).toBeTruthy();
    press('1.2');
    expect(currentRoute().target).toEqual({ definition: owner, revision: s.definition });
    expect(screen.getByRole('heading', { name: 'What AirData_Status 1.2 is' })).toBeTruthy();
    go('messages', undefined, { definition: owner, revision: to });
    expect(screen.getByRole('heading', { name: 'What AirData_Status 1.3 is' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /Physical layer/ })).toBeNull();
  });
  it('shows the editors of today for the LRU that is chosen', () => {
    const s = threeAdcs();
    open(projectOf(s.d));
    go('messages', undefined, { definition: s.d.definitions[0].id });
    press('Show below: ADC-C');
    expect(currentRoute().param).toBe(s.messages[1]);
    expect(screen.getAllByRole('heading', { level: 1 }).map((x) => x.textContent)).toEqual(['AirData_Status']);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'ADC-C.AirData_Status' }));
    expect(screen.getByRole('heading', { name: /Physical layer/ })).toBeTruthy();
  });
  it('says at each button whose record it changes', () => {
    const s = revised(threeAdcs());
    const one = s.d.messages[2];
    one.definition = s.to;
    open(projectOf(s.d));
    const bar = () => [...document.querySelectorAll('.edit-bar [role=group] button')].map((x) => x.textContent);
    go('messages', s.d.messages[0].id);
    expect(bar()).toEqual(['Edit message for all 2 LRUs', 'Change signals for all 2 LRUs', 'Delete message of ADC-L']);
    expect(screen.getByText('AirData_Status 1.2 is released. A change to it goes into a new revision.')).toBeTruthy();
    expect(screen.getByText(/^From here down: the message as ADC-L sends it/).textContent).toContain('those of AirData_Status 1.2, so a change of them is for ADC-L and ADC-C.');
    press('Edit message for all 2 LRUs');
    expect(screen.getByRole('form', { name: 'Edit AirData_Status 1.2 for all 2 LRUs' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Set ID or rate on ADC-C' })).toBeTruthy();
    // The only one on a working revision.
    go('messages', one.id);
    expect(bar()).toEqual(['Edit message for ADC-R', 'Change signals for ADC-R', 'Delete message of ADC-R']);
    expect(screen.queryByText(/A change to it goes into a new revision/)).toBeNull();
    press('Change signals for ADC-R');
    expect(screen.getByRole('heading', { name: 'Signals in AirData_Status 1.3 for ADC-R' })).toBeTruthy();
  });
  it('opens the form that the side bar asks for, also with the LRUs in the name of the button', async () => {
    const s = threeAdcs();
    open(projectOf(s.d));
    act(() => ask({ action: 'delete', kind: 'message', param: s.messages[1] }, store.project, () => undefined));
    await waitFor(() => expect(screen.getByRole('heading', { name: /^ADC-C\.AirData_Status cannot be deleted/ })).toBeTruthy());
  });
  it('says so when the definition is gone', () => {
    open(projectOf(threeAdcs().d));
    go('messages', undefined, { definition: 'ICD-DEF-9999' });
    expect(screen.getByText(/ICD-DEF-9999 is no longer in this project/)).toBeTruthy();
  });
  it('is nowhere in a project that shares nothing', () => {
    const p = sampleProject();
    open(p);
    const [m] = p.messages;
    expect(tree().getAllByRole('button', { name: m.name })).toHaveLength(1);
    expect(document.querySelector('.definition-page')).toBeNull();
    expect([...document.querySelectorAll('.edit-bar [role=group] button')].map((x) => x.textContent)).toEqual(['Edit message', 'Change signals', 'Delete message']);
    go('messages', undefined, { definition: view.design.definitions[1].revisions[0].id.replace(/-R.*$/, '') });
    expect(document.querySelector('.definition-page')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: p.messages[1].name })).toBeTruthy();
  });
});

describe('an edit made below the page', () => {
  it('waits, reaches all three, and comes back from the files and by Undo', () => {
    const s = threeAdcs({ released: false });
    open(projectOf(s.d));
    go('messages', s.messages[0]);
    const before = store.project;
    const box = screen.getByLabelText(/^Frame ID of/) as HTMLInputElement;
    const old = box.value;
    fireEvent.change(box, { target: { value: '0x199' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(store.project).toBe(before);
    press('Back', screen.getByRole('dialog'));
    expect(box.value).toBe(old);
    fireEvent.change(box, { target: { value: '0x199' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    press('Change all 3', screen.getByRole('dialog'));
    expect(store.project.realizations.map((r) => r.frames[0].address)).toEqual(['0x199', '0x199', '0x199']);
    act(() => store.save());
    const again = named(fromFiles(toFiles(store.project)));
    expect(again.realizations.map((r) => r.frames[0].address)).toEqual(['0x199', '0x199', '0x199']);
    expect(again.records).toEqual(store.project.records);
    // Opened again, the next edit is taken back alone.
    cleanup();
    open(again);
    go('messages', s.messages[0]);
    const now = store.project;
    type(/^Jitter/, '2');
    fireEvent.submit(screen.getByRole('form', { name: 'Frame settings' }));
    press('Change all 3', screen.getByRole('dialog'));
    expect(store.project.realizations.map((r) => r.frames[0].jitterMs)).toEqual([2, 2, 2]);
    expect(store.edits).toBe(1);
    act(() => store.undo());
    expect(store.project).toBe(now);
  });
  it('says what it did only when it was done', () => {
    const s = threeAdcs({ released: false });
    s.d.signals.push({ ...copy(s.d.signals[0]), id: 'ICD-SIG-7001', name: 'Extra_Signal' });
    open(projectOf(s.d));
    go('messages', s.messages[0]);
    press('Change signals for all 3 LRUs');
    press('Add Extra_Signal');
    expect(screen.queryByText(/^Added Extra_Signal/)).toBeNull();
    press('Back', screen.getByRole('dialog'));
    expect(screen.queryByText(/^Added Extra_Signal/)).toBeNull();
    press('Add Extra_Signal');
    press('Change all 3', screen.getByRole('dialog'));
    expect(document.activeElement).toBe(screen.getByText(/^Added Extra_Signal/));
    expect(store.project.messages.every((m) => m.signalIds.includes('ICD-SIG-7001'))).toBe(true);
  });
  it('goes into a new revision when the one in use is released, and shows it', () => {
    const s = threeAdcs();
    open(projectOf(s.d));
    go('messages', s.messages[0]);
    const box = screen.getByLabelText(/^Frame ID of/) as HTMLInputElement;
    const old = box.value;
    fireEvent.change(box, { target: { value: '0x199' } });
    fireEvent.blur(box);
    expect(box.value).toBe(old);
    press('Make revision 1.3 with this change', screen.getByRole('dialog'));
    const [was, made] = view.design.definitions[0].revisions;
    expect([was.encodings[0].frames[0].address, made.encodings[0].frames[0].address]).toEqual([old, '0x199']);
    expect(currentRoute().target).toEqual({ definition: s.d.definitions[0].id, revision: made.id });
    expect(screen.getByRole('heading', { name: 'What AirData_Status 1.3 is' })).toBeTruthy();
  });
});

describe('putting a shared message on a bus', () => {
  it('uses the encoding that is defined already, also when it is released', () => {
    const s = threeAdcs();
    s.d.realizations = s.d.realizations.filter((r) => r.messageId !== s.messages[2]);
    open(projectOf(s.d));
    const { definitions } = view.design;
    go('messages', s.messages[2]);
    press('Put on a bus');
    press('Create');
    expect(screen.queryByRole('dialog')).toBeNull();
    const added = view.design.realizations.at(-1)!;
    expect(added).toMatchObject({ messageId: s.messages[2], bus: s.buses[2], port: 'P1', encodingId: definitions[0].revisions[0].encodings[0].id });
    expect(view.design.definitions).toEqual(definitions);
    expect(screen.getByText(`Added ${added.id}.`)).toBeTruthy();
    expect(new Set(rates()).size).toBe(1);
    act(() => store.undo());
    expect(view.design.realizations).toHaveLength(2);
  });
});

describe('moving an LRU without an interface', () => {
  it('moves those that are ticked, with their IDs, as one step', () => {
    const s = withoutInterface(true);
    const { d, to } = revised(s);
    open(projectOf(d));
    go('messages', undefined, { definition: d.definitions[0].id });
    const before = store.project;
    press('Move to another revision');
    const review = screen.getByRole('region', { name: 'Move to another revision of AirData_Status' });
    // Nobody is ticked at first, and each says who receives what it sends.
    expect(within(review).getAllByRole<HTMLInputElement>('checkbox').map((x) => x.checked)).toEqual([false, false, false]);
    expect(within(review).getByRole<HTMLButtonElement>('button', { name: 'Move 0 LRUs' }).disabled).toBe(true);
    expect(within(review).getAllByRole('row').slice(1).map((r) => [...r.children].slice(0, 4).map((c) => c.textContent))).toEqual([
      ['ADC-L', '1.2', '1.3', 'FCC-1 and FCC-2'], ['ADC-C', '1.2', '1.3', 'FCC-2 and FCC-3'], ['ADC-R', '1.2', '1.3', 'FCC-3 and FCC-4'],
    ]);
    fireEvent.click(within(review).getByRole('button', { name: 'Select all' }));
    fireEvent.click(within(review).getByRole('checkbox', { name: /^ADC-C/ }));
    // The same for both, so it is said once.
    const both = within(review).getByRole('region', { name: 'ADC-L and ADC-R' });
    expect(within(both).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['AirData_Status 1.2 becomes AirData_Status 1.3.', expect.stringMatching(/^AirData_Status: rate \d+ Hz becomes 100 Hz\.$/)]);
    expect(within(review).queryByRole('region', { name: 'ADC-C' })).toBeNull();
    expect(within(review).getByRole('button', { name: 'Move 2 LRUs' }).closest('.as-bar')).toBeTruthy();
    press('Move 2 LRUs');
    expect(view.design.messages.map((m) => m.definition)).toEqual([to, s.definition, to]);
    expect(view.design.realizations.map((r) => [r.id, r.frames[0].id])).toEqual(d.realizations.map((r) => [r.id, r.frames[0].id]));
    expect(screen.getByText(/^2 LRUs are now on AirData_Status 1.3/)).toBeTruthy();
    expect(named(fromFiles(toFiles(store.project))).records).toEqual(store.project.records);
    act(() => store.undo());
    expect(store.project).toBe(before);
  });
  it('shows an LRU that needs a choice on its own, and a message that no LRU sends too', () => {
    const s = withoutInterface(true);
    // ADC-L and the message without an LRU use an encoding that 1.3 does not have.
    const { d } = revised(s, (c) => ({ ...c, encodings: [{ ...c.encodings[0], frames: [{ ...c.encodings[0].frames[0], rateHz: 100 }] }, { id: '', name: 'Slow', frames: [{ ...c.encodings[0].frames[0], id: '', rateHz: 5 }] }] }));
    const old = { ...copy(d.definitions[0].revisions[0].encodings[0]), id: 'ICD-DEF-GONE', name: 'Old' };
    d.definitions[0].revisions[0].encodings.push(old);
    d.messages.push({ id: 'ICD-MSG-9009', definition: s.definition });
    d.realizations.push({ ...copy(d.realizations[1]), id: 'ICD-PHY-9009', messageId: 'ICD-MSG-9009', port: undefined, frames: [{ id: 'ICD-PHY-9009-F1', of: old.frames[0].id }] });
    for (const r of [d.realizations[0], d.realizations[3]]) r.encodingId = old.id;
    open(projectOf(d));
    go('messages', undefined, { definition: d.definitions[0].id });
    press('Move to another revision');
    press('Select all');
    const review = within(screen.getByRole('region', { name: 'Move to another revision of AirData_Status' }));
    expect(review.getAllByRole('region').map((x) => x.getAttribute('aria-label'))).toEqual(['Installed LRUs touched', 'ADC-L', 'ADC-C and ADC-R', 'ICD-MSG-9009']);
    for (const name of ['ADC-L', 'ICD-MSG-9009']) expect(within(review.getByRole('region', { name })).getByRole('combobox').textContent).toContain('Slow');
    expect(within(review.getByRole('region', { name: 'ADC-C and ADC-R' })).queryByRole('combobox')).toBeNull();
  });
  it('tells of all that Checks finds before it is made', () => {
    const s = withoutInterface(true);
    const { d } = revised(s, (c) => { c.encodings[0].frames[0].rateHz = 3000; return c; });
    open(projectOf(d));
    go('messages', undefined, { definition: d.definitions[0].id });
    press('Move to another revision');
    press('Select all');
    const review = within(screen.getByRole('region', { name: 'Move to another revision of AirData_Status' }));
    expect(review.queryByText('No new findings.')).toBeNull();
    expect(review.getByText(/CAN-B: Load is .* over the 50% limit/)).toBeTruthy();
    expect(review.getByText(/errors open after this/)).toBeTruthy();
  });
  it('is not offered where an interface says which revision it is', () => {
    const s = threeAdcs();
    const { d, to } = revised(s);
    open(projectOf(d));
    go('messages', s.messages[0]);
    expect(screen.queryByRole('button', { name: 'Move to another revision' })).toBeNull();
    // No interface sends the newer one yet, so there is nothing to upgrade to.
    expect(screen.queryByText(/can send a newer revision/)).toBeNull();
    expect(moveInstances(d, [s.messages[0]], to, giver(70000)).problems).toEqual(['ADC-L publishes what its description says. Upgrade its description.']);
  });
  it('asks for an encoding when the revision does not have the one in use', () => {
    const s = withoutInterface(true);
    const { d, to } = revised(s, (c) => ({ ...c, encodings: [{ id: '', name: 'Fast', frames: [{ ...c.encodings[0].frames[0], id: '', rateHz: 100 }] }] }));
    const [r] = d.realizations;
    const first = moveWith(d, [s.messages[0]], to, {}, giver(70000));
    expect(first.problems).toEqual([]);
    expect(first.choices.map((c) => [c.key, c.options.map((o) => o.label)])).toEqual([[`encoding:${r.id}`, ['Fast']]]);
    const settled = moveWith(d, [s.messages[0]], to, { [first.choices[0].key]: first.choices[0].options[0].value }, giver(70000));
    expect(settled.design.realizations[0]).toMatchObject({ id: r.id, encodingId: first.choices[0].options[0].value });
    expect(settled.design.realizations.slice(1)).toEqual(d.realizations.slice(1));
  });
});
