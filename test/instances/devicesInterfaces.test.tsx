import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Installation } from '../../src/webview/components/instances/Installation';
import { Shell } from '../../src/webview/App';
import { navigate } from '../../src/webview/lib/router';
import { useInstances } from '../../src/webview/model/instances';
import { instanceFindings } from '../../src/core/instances/findings';
import { setEncoding, setInput, setRedundancy } from '../../src/core/instances/installed';
import { setValue, transmit } from '../../src/core/instances/installations';
import { editDefinition, editInterface, release, reviseFrom } from '../../src/core/instances/revisions';
import type { InstanceDesign } from '../../src/core/instances/types';
import { changesOf, changesTogether, upgradeWith } from '../../src/core/instances/upgrade';
import type { InstanceView } from '../../src/webview/lib/instances/view';
import { checksOf } from '../../src/core/shared';
import { outcomeOf } from '../../src/webview/lib/guided/review';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import { done, threeAdcs, view as present, withConfiguration, type Scenario, onEveryBus } from './fixtures';
import { useLocalView } from './localView';
import { inStore } from './withView';

/* Step 6 of docs/design/redundancy.md on Devices: interfaces, one installed LRU, and upgrades. */

let shown: InstanceView;
let runs = 0;
function useCounted(d: InstanceDesign): InstanceView {
  const local = useLocalView(d);
  shown = { ...local, run: (edit) => { runs++; return local.run(edit); }, release: (edit, done) => { runs++; local.release(edit, done); } };
  return shown;
}
function OneLru({ d, device }: { d: InstanceDesign; device: string }) {
  const v = useCounted(d);
  return <Installation view={v} project={present(v.design)} device={device} />;
}
function Spy() {
  const store = useProject();
  shown = useInstances();
  runs = store.edits;
  return null;
}
const openLru = (d: InstanceDesign, device: string) => { runs = 0; return render(<ProjectProvider initial={present(d)}><OneLru d={d} device={device} /></ProjectProvider>); };
/** The description of the first interface, at its revisions. */
const openList = (d: InstanceDesign) => {
  act(() => navigate('descriptions', undefined, { interface: d.interfaces[0].id }));
  return render(<ProjectProvider initial={inStore(d)}><Spy /><Shell /></ProjectProvider>);
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const set = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const tick = (label: string | RegExp, within_: HTMLElement = document.body) => fireEvent.click(within(within_).getByRole('checkbox', { name: label }));
const row = (table: string, text: string) => within(screen.getByRole('table', { name: table })).getByText(text).closest('tr')!;
const pins = (s: Scenario) => s.adcs.map((id) => shown.design.devices.find((x) => x.id === id)!.interfaceRevision);
afterEach(cleanup);

/** Definition and interface 1.3, still working: 100 Hz, and what `also` changes in the interface. */
function next(s: Scenario, also: Parameters<typeof editInterface>[2] = (c) => c): { d: InstanceDesign; to: string; definition: string } {
  let d = done(reviseFrom(s.d, s.definition, '1.3', s.newId));
  const definition = d.definitions[0].revisions[1].id;
  d = done(editDefinition(d, definition, (c) => { c.encodings[0].frames[0].rateHz = 100; return c; }, s.newId));
  d = done(reviseFrom(d, s.interface, '1.3', s.newId));
  const to = d.interfaces[0].revisions[1].id;
  d = done(editInterface(d, to, (c) => also({ ...c, outputs: c.outputs.map((o) => (o.definition === s.definition ? { ...o, definition } : o)) }), s.newId));
  return { d, to, definition };
}
function releasedConfiguration() {
  const s = withConfiguration();
  for (const id of [s.definition, s.configuration, s.interface]) s.d = done(release(s.d, id, 'A', '2026-12-24'));
  return s;
}

describe('one installed LRU', () => {
  it('shows what it sends, with where each value is from, and takes one back', () => {
    const s = threeAdcs();
    const frame = s.d.realizations[1].frames[0].id;
    openLru(done(setValue(s.d, frame, 'address', { address: '0x190' })), s.adcs[1]);
    expect(screen.getByText('Redundancy group ADC, channel C')).toBeTruthy();
    expect(row('Sends', 'AirData_Status').textContent).toMatch(/CAN1.*CAN-B.*0x190 set here.*50 Hz.*FCC-2 and FCC-3/);
    press(`Use specified 0x18F for ${frame}`);
    expect(shown.design).toEqual(s.d);
    expect(row('Sends', 'AirData_Status').textContent).toMatch(/0x18F/);
  });
  it('marks a value that is not permitted, and keeps it', () => {
    const s = threeAdcs();
    const d = structuredClone(s.d);
    d.realizations[0].frames[0].rateHz = 10;
    openLru(d, s.adcs[0]);
    expect(row('Sends', 'AirData_Status').textContent).toContain('10 Hz set here, not permitted');
  });
  it('names a receiver that a cut wire leaves without it', () => {
    const s = threeAdcs();
    const d = structuredClone(s.d);
    d.devices.find((x) => x.id === s.fccs[2])!.ports[0].bus = '';
    openLru(d, s.adcs[1]);
    expect(row('Sends', 'AirData_Status').textContent).toContain('Not reached: FCC-3');
  });
  it('names the receivers of each transmission, when a message is sent on two buses', () => {
    const s = threeAdcs();
    let d = structuredClone(s.d);
    d.deviceTypes![0].ports.push({ id: 'CAN2', protocol: 'CAN' });
    d.devices.find((x) => x.id === s.adcs[0])!.ports.push({ id: 'P2', name: 'CAN2', bus: s.buses[1], portId: 'CAN2' });
    d = done(transmit(d, s.messages[0], { bus: s.buses[1] }, s.newId));
    openLru(d, s.adcs[0]);
    const [, first, second] = within(screen.getByRole('table', { name: 'Sends' })).getAllByRole('row');
    expect(first.textContent).toMatch(/CAN-A.*FCC-1 and FCC-2$/);
    expect(second.textContent).toMatch(/CAN2.*CAN-B.*FCC-2$/);
  });
  it('assigns a source to an input, changes it and takes it off, one source at a time', () => {
    const s = withConfiguration();
    openLru(s.d, s.adcs[2]);
    expect(row('Needs', 'Configuration').textContent).toContain('No source yet');
    expect(row('Needs', 'Maintenance').textContent).toContain('Not used');
    press('Assign Configuration');
    set('Source for Configuration', s.sources[1]);
    press('Use this source');
    const mine = () => shown.design.subscriptions.filter((x) => x.device === s.adcs[2]).map((x) => [x.messageId, x.input]);
    expect(mine()).toEqual([[s.sources[1], s.inputs[0]]]);
    // CFG-2 is on CAN-B and ADC-R on CAN-C, so it is assigned and does not arrive.
    expect(row('Needs', 'Configuration').textContent).toContain('Not delivered');
    expect(screen.queryByRole('button', { name: 'Assign Configuration' })).toBeNull();
    press('Change source of Configuration');
    expect(within(screen.getByLabelText('Source for Configuration')).queryByText(/CFG-2/)).toBeNull();
    set('Source for Configuration', s.sources[0]);
    press('Use this source');
    expect(mine()).toEqual([[s.sources[0], s.inputs[0]]]);
    press('Remove source CFG-1.Aircraft_Configuration');
    expect(mine()).toEqual([]);
  });
  it('shows on which bus a source arrives', () => {
    const s = withConfiguration();
    openLru(s.d, s.adcs[1]);
    expect(row('Needs', 'Configuration').textContent).toMatch(/CFG-2\.Aircraft_Configuration.*Delivered on CAN-B/);
  });
  it('sets its group as plain labels, and refuses half of one', () => {
    const s = threeAdcs();
    openLru(s.d, s.adcs[0]);
    press('Change group');
    set('Group', '');
    press('Set');
    expect(screen.getByRole('alert').textContent).toContain('Give the group a name');
    set('Group', 'AIR');
    press('Set');
    expect(shown.design.devices.find((x) => x.id === s.adcs[0])!.redundancy).toEqual({ group: 'AIR', channel: 'L' });
    expect(done(setRedundancy(shown.design, s.adcs[0], undefined)).devices.find((x) => x.id === s.adcs[0])).not.toHaveProperty('redundancy');
  });
  it('shows nothing for an LRU without an interface', () => {
    const s = threeAdcs();
    expect(openLru(s.d, s.fccs[0]).container.textContent).toBe('');
  });
});

it('keeps Release, which is final, apart from the edits of a revision', () => {
  const { d } = next(threeAdcs());
  openList(d);
  const row = screen.getByRole('button', { name: 'Release revision 1.3' }).closest('tr')!;
  expect(within(row.cells[1]).getByRole('button').textContent).toBe('Release revision 1.3');
  expect(within(row.cells[3]).getAllByRole('button').map((x) => x.textContent)).toEqual(['Edit', 'Upgrade LRUs to 1.3', 'Remove']);
});

describe('an upgrade', () => {
  it('moves one of three, says what changes, and is one edit', () => {
    const s = threeAdcs();
    const { d, to, definition } = next(s);
    openLru(d, s.adcs[1]);
    press('Upgrade LRUs');
    const review = screen.getByRole('region', { name: 'ADC-C' });
    expect(review.textContent).toContain('Description 1.2 becomes 1.3.');
    expect(review.textContent).toContain('AirData_Status on CAN-B: rate 50 Hz becomes 100 Hz.');
    expect(screen.queryByRole('region', { name: 'ADC-L' })).toBeNull();
    expect(runs).toBe(0);
    press('Upgrade 1 LRU');
    expect(runs).toBe(1);
    expect(pins(s)).toEqual([s.interface, to, s.interface]);
    expect(shown.design.messages.map((m) => m.definition)).toEqual([s.definition, definition, s.definition]);
    expect(shown.design.subscriptions).toEqual(d.subscriptions);
    expect(shown.design.realizations).toEqual(d.realizations);
  });
  it('moves several or all, as ticked', () => {
    const s = threeAdcs();
    const { d, to } = next(s);
    openList(d);
    press('Upgrade LRUs to 1.3');
    press('Select all');
    expect(screen.getByRole('button', { name: 'Upgrade 3 LRUs' })).toBeTruthy();
    tick(/ADC-R/);
    press('Upgrade 2 LRUs');
    expect(runs).toBe(1);
    expect(pins(s)).toEqual([to, to, s.interface]);
  });
  const parts = () => screen.getAllByRole('region').map((x) => x.getAttribute('aria-label')).filter((x) => /^(ADC|FCC)-[A-Z0-9]\b/.test(x!));
  const review = (d: InstanceDesign) => { openList(d); press('Upgrade LRUs to 1.3'); press('Select all'); };
  it('tells a change that is the same for several LRUs once, with their names', () => {
    const s = threeAdcs();
    const { d } = next(s);
    review(d);
    expect(parts()).toEqual(['ADC-L, ADC-C and ADC-R']);
    const lines = () => within(screen.getByRole('region', { name: /^ADC-L/ })).getAllByRole('listitem').map((x) => x.textContent);
    expect(lines()).toEqual(['Description 1.2 becomes 1.3.', 'AirData_Status 1.2 becomes AirData_Status 1.3.', 'AirData_Status: rate 50 Hz becomes 100 Hz.']);
    tick(/ADC-C/);
    expect(parts()).toEqual(['ADC-L and ADC-R']);
    tick(/ADC-R/);
    expect(lines()[2]).toBe('AirData_Status on CAN-A: rate 50 Hz becomes 100 Hz.');
  });
  it('shows an LRU whose changes differ on its own', () => {
    const s = threeAdcs({ configurable: ['address', 'rate'] });
    const { d } = next(s);
    review(done(setValue(d, s.d.realizations[1].frames[0].id, 'rate', { rateHz: 20 })));
    expect(parts()).toEqual(['ADC-L and ADC-R', 'ADC-C']);
    expect(screen.getByRole('region', { name: 'ADC-C' }).textContent).not.toContain('rate');
  });
  it('shows an LRU that needs a choice on its own, also once it is made', () => {
    const s = threeAdcs();
    const { d } = next(s, (c) => ({ ...c, outputs: c.outputs.map((o) => ({ ...o, configurable: [] })) }));
    review(done(setValue(d, s.d.realizations[2].frames[0].id, 'address', { address: '0x190' })));
    expect(parts()).toEqual(['ADC-L and ADC-C', 'ADC-R']);
    const own = within(screen.getByRole('region', { name: 'ADC-R' }));
    fireEvent.change(own.getByLabelText(/sets its own address/), { target: { value: 'off' } });
    expect(parts()).toEqual(['ADC-L and ADC-C', 'ADC-R']);
    expect(screen.getByRole('region', { name: 'ADC-R' }).textContent).toContain('ID 0x190 becomes 0x18F.');
  });
  it('keeps the way to apply it in the bar at the bottom, with the number of errors that come', () => {
    const s = threeAdcs();
    const { d } = next(s, (c) => ({ ...c, outputs: c.outputs.map((o) => ({ ...o, configurable: [] })) }));
    review(done(setValue(d, s.d.realizations[2].frames[0].id, 'address', { address: '0x190' })));
    const bar = () => screen.getByRole('button', { name: /^Upgrade \d LRUs$/ }).closest<HTMLElement>('.as-bar')!;
    expect(within(bar()).getByText('1 new error')).toBeTruthy();
    expect(within(bar()).getByRole('button', { name: 'Cancel' })).toBeTruthy();
    // It comes after everything it could hide, and in the review itself, so that it leaves with it.
    expect(bar().nextElementSibling).toBeNull();
    expect(bar().parentElement!.getAttribute('aria-label')).toBe('Upgrade LRUs: ADC-500 air data');
    set(/sets its own address/, 'off');
    expect(bar().textContent).toBe('Upgrade 3 LRUsCancel');
  });
  it('tells of all that Checks finds, not only of what the interfaces say', () => {
    const s = threeAdcs();
    const { d, definition } = next(s);
    review(done(editDefinition(d, definition, (c) => { c.encodings[0].frames[0].rateHz = 3000; return c; }, s.newId)));
    expect(screen.queryByText('No new findings.')).toBeNull();
    for (const bus of ['CAN-A', 'CAN-B', 'CAN-C']) expect(screen.getByText(new RegExp(`${bus}: Load is .* over the 50% limit`))).toBeTruthy();
    expect(screen.getByText(/new errors/)).toBeTruthy();
    press('Upgrade 3 LRUs');
    press('Move LRUs to 1.2');
    press('Select all');
    const settled = within(screen.getByRole('heading', { name: 'Settled by this' }).parentElement!);
    expect(settled.getAllByText(/Load is .* over the 50% limit/)).toHaveLength(3);
  });
  it('asks before edits of an interface are dropped', () => {
    const s = threeAdcs();
    const { d } = next(s);
    d.interfaces.push({ id: 'ICD-IFC-0900', revisions: [{ ...structuredClone(d.interfaces[0].revisions[0]), id: 'ICD-IFC-0900-R1', name: 'FCC-700 air data', inputs: [], outputs: [] }] });
    openList(d);
    press('Edit 1.3');
    // Another description, or the first again, at its revisions.
    const listed = (what: RegExp) => within(screen.getByRole('navigation', { name: 'LRU descriptions' })).getByRole('button', { name: what });
    const pick = (what: RegExp) => { fireEvent.click(listed(what)); press(/^Revisions ·/); };
    const name = () => screen.queryByRole<HTMLInputElement>('textbox', { name: 'Name' });
    // Nothing is entered yet, so nothing is asked.
    pick(/FCC-700/);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    pick(/ADC-500 air data/);
    press('Edit 1.3');
    fireEvent.change(name()!, { target: { value: 'Another name' } });
    for (const leave of [() => fireEvent.click(listed(/FCC-700/)), () => fireEvent.click(listed(/ADC-500 air data/)), () => press('1.2'), () => press('Upgrade LRUs to 1.3')]) {
      leave();
      expect(screen.getByRole('alertdialog', { name: 'Discard the edits?' })).toBeTruthy();
      press('Keep editing');
      expect(name()!.value).toBe('Another name');
    }
    fireEvent.click(listed(/FCC-700/));
    press('Discard the edits');
    press(/^Revisions ·/);
    expect(name()).toBeNull();
    expect(screen.getByRole('region', { name: /^FCC-700/ })).toBeTruthy();
    expect(runs).toBe(0);
  });
  it('waits with the button in a large project, until the findings are worked out', () => {
    vi.useFakeTimers();
    try {
      const s = threeAdcs();
      const { d } = next(s);
      const one = present(d).signals[0];
      review({ ...d, signals: [...d.signals, ...Array.from({ length: 1000 }, (_, i) => ({ ...one, id: `ICD-SIG-9${1000 + i}`, name: `[Filler ${i}]` }))] });
      const button = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Upgrade 3 LRUs' });
      expect(button().disabled).toBe(true);
      expect(screen.getByText('Working out the findings…')).toBeTruthy();
      expect(screen.queryByText(/^No new findings/)).toBeNull();
      act(() => { vi.runAllTimers(); });
      expect(button().disabled).toBe(false);
      expect(screen.queryByText('Working out the findings…')).toBeNull();
    } finally { vi.useRealTimers(); }
  });
  it('does not take an LRU that sends on two buses for one that sends on one', () => {
    const s = threeAdcs();
    const { d, to } = next(s);
    const r = d.realizations[0];
    d.realizations.push({ ...r, id: 'ICD-PHY-9001', bus: s.buses[1], frames: r.frames.map((f) => ({ ...f, id: 'ICD-PHY-9001-F1', rateHz: 20 })) });
    const { design } = upgradeWith(d, s.adcs, to, {}, s.newId);
    // One line each, as the rate on the second bus is its own and stays.
    expect(s.adcs.map((x) => changesOf(d, design, x).filter((y) => y.includes('rate')).length)).toEqual([1, 1, 1]);
    expect(changesTogether(d, design, s.adcs, new Set()).map((g) => g.devices)).toEqual([[s.adcs[0]], [s.adcs[1], s.adcs[2]]]);
  });
  it('does not take two changes of one kind for the same', () => {
    const s = threeAdcs();
    const own = ['0x190', '0x191', '0x190'].reduce((d, address, i) => done(setValue(d, s.d.realizations[i].frames[0].id, 'address', { address })), s.d);
    expect(changesTogether(own, s.d, s.adcs, new Set())).toEqual([
      { devices: [s.adcs[0], s.adcs[2]], changes: ['AirData_Status: ID 0x190 becomes 0x18F.'] },
      { devices: [s.adcs[1]], changes: ['AirData_Status on CAN-B: ID 0x191 becomes 0x18F.'] },
    ]);
  });
  it('does not call a finding new and settled when it is there before and after', () => {
    const s = threeAdcs();
    const { d, to } = next(s);
    const one = done(upgradeWith(d, [s.adcs[0]], to, {}, s.newId));
    const mixed = (x: InstanceDesign) => instanceFindings(x).filter((f) => f.rule === 'group').length;
    const two = done(upgradeWith(one, [s.adcs[1]], to, {}, s.newId));
    expect([d, one, two].map(mixed)).toEqual([0, 1, 1]);
    const rules = (a: InstanceDesign, b: InstanceDesign) => { const { comes, goes } = outcomeOf(checksOf(inStore(a)), checksOf(inStore(b))); return [comes, goes].map((x) => x.filter((f) => f.rule === 'instance-group').length); };
    expect(rules(d, one)).toEqual([1, 0]);
    expect(rules(one, two)).toEqual([0, 0]);
    expect(rules(two, done(upgradeWith(two, [s.adcs[2]], to, {}, s.newId)))).toEqual([0, 1]);
  });
  it('lets the person settle a value that is no longer permitted, in the same edit', () => {
    const s = threeAdcs();
    const { d: later, to } = next(s, (c) => ({ ...c, outputs: c.outputs.map((o) => ({ ...o, configurable: [] })) }));
    const frame = s.d.realizations[0].frames[0].id;
    const d = done(setValue(later, frame, 'address', { address: '0x190' }));
    const kept = upgradeWith(d, [s.adcs[0]], to, {}, s.newId);
    expect(kept.choices.map((c) => c.key)).toEqual([`value:${frame}:address`]);
    expect(kept.design.realizations[0].frames[0].address).toBe('0x190');
    expect(instanceFindings(kept.design).map((f) => f.rule)).toContain('value');

    openLru(d, s.adcs[0]);
    press('Upgrade LRUs');
    expect(screen.getByText(/is not permitted/)).toBeTruthy();
    set(/sets its own address/, 'off');
    expect(screen.queryByText(/is not permitted/)).toBeNull();
    press('Upgrade 1 LRU');
    expect(runs).toBe(1);
    expect(shown.design.realizations[0].frames[0]).not.toHaveProperty('address');
  });
  it('asks for the source of a new required input, and leaves it open when none is chosen', () => {
    const s = onEveryBus(releasedConfiguration());
    const { d, to } = next(s, (c) => ({ ...c, inputs: [...c.inputs, { id: '', name: 'Second configuration', accepts: [s.configuration], required: true, ports: ['CAN1'] }] }));
    const input = d.interfaces[0].revisions[1].inputs[2].id;
    const key = `needs:${s.adcs[0]}:${input}`;
    const open = upgradeWith(d, [s.adcs[0]], to, {}, s.newId);
    expect(open.choices.find((c) => c.key === key)!.options.map((o) => o.value)).toEqual([s.sources[1]]);
    expect(instanceFindings(open.design).map((f) => f.text)).toContain('ADC-L needs Second configuration, and no source is assigned.');
    const settled = done(upgradeWith(d, [s.adcs[0]], to, { [key]: s.sources[1] }, s.newId));
    expect(settled.subscriptions.filter((x) => x.device === s.adcs[0]).map((x) => [x.messageId, x.input])).toEqual([[s.sources[0], s.inputs[0]], [s.sources[1], input]]);
    expect(changesOf(d, settled, s.adcs[0])).toContain('Reads CFG-2.Aircraft_Configuration from now on.');
  });
  it('offers another input or the way out when an input is gone', () => {
    const s = releasedConfiguration();
    const { d, to } = next(s, (c) => ({ ...c, inputs: c.inputs.slice(1) }));
    const sub = d.subscriptions.find((x) => x.device === s.adcs[0])!;
    const { choices } = upgradeWith(d, [s.adcs[0]], to, {}, s.newId);
    expect(choices.map((c) => [c.key, c.options.map((o) => o.value)])).toEqual([[`input:${sub.id}`, [s.inputs[1], 'off']]]);
    const settle = (to_: string) => done(upgradeWith(d, [s.adcs[0]], to, { [`input:${sub.id}`]: to_ }, s.newId)).subscriptions.find((x) => x.id === sub.id);
    expect(settle(s.inputs[1])!.input).toBe(s.inputs[1]);
    expect(settle('off')).toBeUndefined();
    expect(setInput(d, sub.id, 'nowhere').problems).toHaveLength(1);
  });
  it('offers the encodings there are when the one in use is gone', () => {
    const s = threeAdcs();
    const { d, to, definition } = next(s);
    let e = done(editInterface(d, to, (c) => ({ ...c, outputs: c.outputs.map((o) => ({ ...o, encodings: [] })) }), s.newId));
    e = done(editDefinition(e, definition, (c) => ({ ...c, encodings: [{ id: '', frames: [{ id: '', address: '0x300', rateHz: 5 }] }] }), s.newId));
    const other = e.definitions[0].revisions[1].encodings[0].id;
    e = done(editInterface(e, to, (c) => ({ ...c, outputs: c.outputs.map((o) => ({ ...o, encodings: [other] })) }), s.newId));
    const r = s.d.realizations[0].id;
    const moved = done(upgradeWith(e, [s.adcs[0]], to, { [`encoding:${r}`]: other }, s.newId)).realizations.find((x) => x.id === r)!;
    expect(moved).toMatchObject({ encodingId: other, bus: s.buses[0], frames: [{ of: e.definitions[0].revisions[1].encodings[0].frames[0].id }] });
    expect(setEncoding(e, r, other, s.newId).problems).toHaveLength(1);
  });
});

describe('interfaces', () => {
  it('are made by hand, with hardware, an output and an input', () => {
    const s = withConfiguration();
    openList(s.d);
    press('Add a description');
    press('Start with what it sends and needs');
    press('Make description');
    expect(screen.getByRole('alert').textContent).toMatch(/name.*LRU types/s);
    const form = screen.getByRole('form', { name: 'New description' });
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'ADC, small' } });
    tick('ADC-500', form);
    press('Add a message to send');
    set('Message 1 that it sends', s.definition);
    const output = screen.getByRole('group', { name: 'Sent message 1' });
    tick(/CAN1/, output);
    tick('Rate and jitter', output);
    press('Add a need');
    set('Name of need 1', 'Configuration');
    set('Accepts at need 1', s.configuration);
    tick(/CAN1/, screen.getByRole('group', { name: 'Need 1' }));
    press('Make description');
    const made = shown.design.interfaces[1].revisions[0];
    expect(made).toMatchObject({
      label: '1.0', state: 'working', name: 'ADC, small', typeIds: ['ICD-LRU-0500'],
      outputs: [{ definition: s.definition, required: true, ports: ['CAN1'], encodings: s.d.definitions[0].revisions[0].encodings.map((e) => e.id), configurable: ['rate'] }],
      inputs: [{ name: 'Configuration', accepts: [s.configuration], required: true, ports: ['CAN1'] }],
    });
    expect(made.outputs[0].id).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Messages that 1.0 sends' })).toBeTruthy();
  });
  it('are edited with a preview of what it reaches, as one edit', () => {
    const s = threeAdcs({ released: false });
    openList(s.d);
    expect(within(screen.getByRole('navigation', { name: 'LRU descriptions' })).getByText(/installed as .*ADC-C/)).toBeTruthy();
    press('Edit 1.2');
    tick('Rate and jitter');
    press('Preview changes');
    // Nothing that is sent differs, so no message is listed and none is counted (review point 10).
    expect(screen.getByText('3 LRUs use this revision. No frame, bus load or source changes.')).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'What changes' })).toBeNull();
    expect(runs).toBe(0);
    press('Change all 3');
    expect(runs).toBe(1);
    expect(shown.design.interfaces[0].revisions[0].outputs[0].configurable).toEqual(['address', 'rate']);
  });
  it('are released together with the working definitions they name', () => {
    const s = threeAdcs({ released: false });
    openList(s.d);
    press('Release revision 1.2');
    expect(screen.getByText('This also releases 1 message definition: AirData_Status 1.2.')).toBeTruthy();
    const by = screen.getByLabelText('Released by') as HTMLInputElement;
    if (!by.readOnly) set('Released by', 'A. Reviewer');
    fireEvent.submit(by.closest('form')!);
    expect([shown.design.definitions[0], shown.design.interfaces[0]].map((x) => x.revisions[0].state)).toEqual(['released', 'released']);
    expect(instanceFindings(shown.design).filter((f) => f.rule === 'released')).toEqual([]);
  });
});
