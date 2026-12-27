import { act, cleanup, fireEvent, queries, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hardwareUsers, setHere, wholeDiffers, wholeHardware } from '../../src/core/instances/hardwareUse';
import { reviseFrom } from '../../src/core/instances/revisions';
import { shareHardware } from '../../src/core/instances/shareHardware';
import type { InstanceDesign, StoredLink } from '../../src/core/instances/types';
import type { Project } from '../../src/core/model/types';
import { Shell } from '../../src/webview/App';
import { RevisionChanges } from '../../src/webview/components/instances/Touched';
import { navigate } from '../../src/webview/lib/router';
import { useInstances } from '../../src/webview/model/instances';
import { Ctx, ProjectProvider, useProject } from '../../src/webview/model/store';
import { copy, done } from './fixtures';
import { sharedHardware } from './hardwareFixture';
import { ownHardware } from './ownHardware';
import { projectOf } from './project';

/* Issue 408, package 5: hardware data on a description, and sharing it. */

let store: ReturnType<typeof useProject>;
let design: InstanceDesign;
const Spy = () => { store = useProject(); ({ design } = useInstances()); return null; };
const show = (d: InstanceDesign, p: Project = projectOf(d)) => {
  act(() => navigate('descriptions', undefined, { type: d.interfaces[0].revisions[0].typeIds[0], interface: d.interfaces[0].id, tab: 'ports' }));
  return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>);
};
type At = ReturnType<typeof panel>;
const panel = () => within<typeof queries>(screen.getByRole('heading', { name: 'Hardware data' }).closest('section')!);
const press = (name: string | RegExp, at: At = panel()) => fireEvent.click(at.getByRole('button', { name }));
const type = (label: string | RegExp, value: string, at: At = panel()) => fireEvent.change(at.getByLabelText(label), { target: { value } });
const form = (name: string | RegExp) => within(panel().getByRole('form', { name }));
const region = (name: string) => within(panel().getByRole('region', { name }));
/** Opens what is closed under this line. */
const unfold = (line: RegExp, at: At = panel()) => {
  const box = at.getAllByText((_: string, x: Element | null) => x?.tagName === 'SUMMARY' && line.test(x.textContent!))[0].parentElement as HTMLDetailsElement;
  if (!box.open) { box.open = true; fireEvent(box, new Event('toggle')); }
  return within(box);
};
const tick = (name: RegExp) => fireEvent.click(panel().getByRole('checkbox', { name }));
const radio = (name: string | RegExp, at: At) => at.getByRole<HTMLInputElement>('radio', { name });
const marked = () => panel().queryAllByRole<HTMLInputElement>('radio').filter((x) => x.checked);
const level = (d: InstanceDesign, i: number, label: string, value: string) => { const l = d.discreteLinks.find((x) => x.bus === `ICD-BUS-022${i}`)!; l.receiver = l.receiver.map((r) => (r[0] === label ? [label, value] : r)); };
const hw = (d = design) => d.interfaces[0].revisions.at(-1)!.hardware!;
const look = () => panel().getByRole<HTMLButtonElement>('button', { name: 'Check my answers' });
const question = () => screen.queryByRole('alertdialog', { name: 'Discard the edits?' });
const applyAfter = async (name: string | RegExp) => { const b = await panel().findByRole<HTMLButtonElement>('button', { name }); await vi.waitFor(() => expect(b.disabled).toBe(false), 10_000); fireEvent.click(b); };

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the hardware of a description', () => {
  it('shows the values of each part, what an LRU may set, and who uses it with what of its own', () => {
    const s = sharedHardware();
    const d = done(setHere(s.d, `discreteLinks/ICD-BUS-0202/source`, 'Maximum current', '50 mA', 'Older part'));
    show(d);
    const valid = unfold(/^Valid output discrete output at D1, used by 3 LRUs, 1 own value$/);
    expect(within(valid.getByRole('table', { name: 'Values of Valid output' })).getAllByRole('row').map((r) => [...r.children].map((c) => c.textContent))).toEqual([
      ['Property', 'Usual', 'Each LRU may set its own'], ['Output', 'Switch to ground', 'No'], ['Maximum current', '100 mA', 'Yes'],
    ]);
    expect(within(valid.getByRole('table', { name: 'Wires of Valid output' })).getAllByRole('row')[1].textContent).toBe('ValidGroundOpenJ1-6');
    expect(valid.getByText(/^Used by/, { selector: 'p' }).textContent).toBe('Used by ADC-L, ADC-C, ADC-R');
    expect(valid.getByRole('list', { name: 'Own values at Valid output' }).textContent).toBe('ADC-C has its own Maximum current: 50 mA. The description says 100 mA. Reason: Older part');
    const out = unfold(/^Altitude output/);
    expect(within(out.getByRole('table', { name: 'Values of Altitude output' })).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Property', '10 V', '5 V', 'Each LRU may set its own']);
    expect(out.getByText(/In the mode 5 V/).textContent).toBe('In the mode 5 V: no LRU');
    // The unit is that of the mode, and the name of a part is said once (review point 24).
    expect(out.getByRole('table', { name: 'Values of Altitude output' }).textContent).not.toContain('V or mA');
    const j1 = unfold(/^Main connector used by 3 LRUs$/);
    expect(within(j1.getByRole('table', { name: 'Pins of Main connector' })).getAllByRole('row')[5].textContent).toBe('528VPowerIn');
    // It is used, so it stays, and it says so.
    const remove = j1.getByRole<HTMLButtonElement>('button', { name: 'Remove Main connector' });
    expect([remove.disabled, document.getElementById(remove.getAttribute('aria-describedby')!)!.textContent]).toEqual([true, 'It cannot be removed while LRUs use it.']);
  });

  it('says of a released revision that it cannot be changed, and how to go on', () => {
    show(sharedHardware({ released: true }).d);
    expect(panel().getByText(/is released, so its hardware data cannot be changed/).textContent).toContain('Make a new revision under Revisions');
    expect(panel().queryByRole('button', { name: /^(Edit|Remove|Add) / })).toBeNull();
    press('Revisions');
    expect(screen.getByRole('button', { name: 'Revisions · 1' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('has no way to change anything in a project that is read only', () => {
    const { d, p } = ownHardware({ count: 2 });
    const Reader = ({ children }: { children: ReactNode }) => { const x = useProject(); return <Ctx.Provider value={{ ...x, source: { ...x.source, readOnly: 'You can only read this project.' } }}>{children}</Ctx.Provider>; };
    act(() => navigate('descriptions', undefined, { type: d.interfaces[0].revisions[0].typeIds[0], interface: d.interfaces[0].id, tab: 'ports' }));
    render(<ProjectProvider initial={p}><Reader><Shell /></Reader></ProjectProvider>);
    for (const name of ['Share hardware data', 'Add a connector', 'Add a discrete end', 'Add an analog end']) expect(panel().getByRole('button', { name }).matches(':disabled'), name).toBe(true);
  });

  it('is for one LRU type only', () => {
    const { d } = ownHardware({ count: 2 });
    d.interfaces[0].revisions[0].typeIds.push(d.deviceTypes!.find((t) => t.id !== d.interfaces[0].revisions[0].typeIds[0])?.id ?? 'ICD-LRU-0900');
    show(d);
    expect(panel().getByText(/Only a description for exactly one LRU type/)).toBeTruthy();
    expect(panel().queryByRole('button', { name: 'Share hardware data' })).toBeNull();
  });
});

describe('entering a part', () => {
  it('takes a connector and a discrete end by keyboard, each as one edit, and marks what is wrong', () => {
    const s = ownHardware({ count: 2 });
    show(s.d);
    const before = store.edits;
    press('Add a connector');
    const c = form('Add a connector');
    expect(document.activeElement).toBe(c.getByLabelText('Connector'));
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    expect(c.getByLabelText('Connector').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(c.getByLabelText('Connector'));
    expect(store.edits).toBe(before);
    type('Connector', 'J1', c); type('Type', 'DE-9', c); type('Contacts', 'pin', c);
    type('Signal name of pin 7', 'ENABLE', c); type('Port or use of pin 7', 'port D2', c); type('Port or use of pin 5', 'use Power', c); type('Direction of pin 5', 'In', c);
    fireEvent.keyDown(c.getByLabelText('Connector'), { key: 'Enter' });
    expect(panel().queryByRole('form')).toBeNull();
    expect(panel().getByText('Added J1. Undo takes it back.')).toBe(document.activeElement);
    expect(hw().connectors![0]).toMatchObject({ name: 'J1', ref: 'J1', type: 'DE-9', gender: 'pin', pins: { 5: { name: '', use: 'Power', direction: 'In' }, 7: { name: 'ENABLE', port: 'D2', direction: '' } } });
    expect(Object.keys(hw().connectors![0].pins)).toEqual(['5', '7']);

    press('Add a discrete end');
    const x = form('Add a discrete end');
    type('Port', 'D2', x);
    // An empty box says what name it leads to (review point 31).
    expect(x.getAllByText('Left empty, it is called D2, as the port.')).toHaveLength(2);
    // The port can only receive.
    expect(x.getByText('A receiver')).toBeTruthy();
    expect(x.queryByLabelText('Without power it is')).toBeNull();
    type('Reads ground below', '1.5', x); type('Reads open above', '3.5 V', x); type('Name', 'Enable', x);
    press('Add it', x);
    expect(x.getAllByText(/Enter a voltage with its unit, for example 1.5 V/).length).toBeGreaterThan(0);
    expect(document.activeElement).toBe(x.getByLabelText('Reads ground below'));
    type('Reads ground below', '1.5 V', x);
    type('Connector', hw().connectors![0].id, x); type('Pin', '7', x); type('Active when the wire is', 'Ground', x);
    type('Let each LRU set', 'Debounce', x);
    press('Add it', x);
    expect(hw().discretes).toEqual([{
      id: expect.any(String), name: 'Enable', port: 'D2', side: 'receiver', configurable: ['Debounce'], modes: [{ id: expect.any(String), name: 'Usual', rows: [['Reads ground below', '1.5 V'], ['Reads open above', '3.5 V']] }],
      wires: [{ id: expect.any(String), name: 'D2', activeState: 'Ground', contact: { connector: hw().connectors![0].id, pin: '7' } }],
    }]);
    expect(store.edits).toBe(before + 2);
    act(() => store.undo());
    expect(hw()).not.toHaveProperty('discretes');
    act(() => store.undo());
    expect(design.interfaces[0].revisions[0]).toEqual(s.d.interfaces[0].revisions[0]);
  });

  it('takes an analog end with its figures and a second mode', () => {
    show(ownHardware({ count: 2 }).d);
    press('Add an analog end');
    const x = form('Add an analog end');
    type('Port', 'AN1', x);
    press('Add it', x);
    expect(x.getAllByText(/Say whether it is a voltage or a current/).length).toBeGreaterThan(0);
    const field = (open: RegExp, name: RegExp, values: [string, string][]) => { press(open, x); const f = within(x.getByRole('form', { name })); for (const [l, v] of values) type(new RegExp(`^${l}`), v, f); press('Apply', f); };
    field(/enter carried as/, /^Carried as/, [['Carried as', 'voltage']]);
    field(/enter kind/, /^Kind/, [['Kind', 'direct']]);
    field(/enter wiring/, /^Wiring/, [['Wiring', 'single-ended']]);
    field(/enter range at the pins/, /^Range at the pins/, [['Low', '0'], ['High', '10']]);
    type('Signal of the scaling', design.signals[0].id, x);
    field(/enter scaling/, /^Scaling/, [['Low value', '0'], ['High value', '100']]);
    // The two boxes for the wire have one label, so the form is still there and says which is empty.
    const line = within(x.getByRole('form', { name: /^Scaling/ }));
    line.getAllByLabelText(/^is/).forEach((b, i) => fireEvent.change(b, { target: { value: i ? '10' : '0' } }));
    press('Apply', line);
    type('Name of the mode', '10 V', x);
    press('Add a mode', x);
    type('Name of the mode', '5 V', x);
    field(/0 to 10 V: change range/, /^Range at the pins/, [['High', '5']]);
    press('Add it', x);
    const end = { kind: 'direct', wiring: 'single-ended' };
    const scaling = { signalId: design.signals[0].id, engLow: 0, elecLow: 0, engHigh: 100, elecHigh: 10 };
    expect(hw().analog).toEqual([{
      id: expect.any(String), name: 'AN1', port: 'AN1', side: 'source', configurable: [],
      modes: [{ id: expect.any(String), name: '10 V', quantity: 'voltage', end: { ...end, range: { low: 0, high: 10 } }, scaling }, { id: expect.any(String), name: '5 V', quantity: 'voltage', end: { ...end, range: { low: 0, high: 5 } }, scaling }],
    }]);
  });

  it('shows what a change does to the LRUs that use the part before it is applied', async () => {
    const s = sharedHardware();
    show(s.d);
    press('Edit Valid output');
    const x = form('Edit Valid output');
    // What it is stays as it was made.
    expect(x.queryByRole('combobox', { name: 'It is' })).toBeNull();
    type('Maximum current', '80 mA', x);
    const before = store.edits;
    press('Apply', x);
    const preview = region('Preview of the change');
    expect(preview.getByRole('heading', { name: 'What changes in Valid output' }).parentElement!.textContent).toContain('Valid output: Maximum current 100 mA becomes 80 mA.');
    expect(preview.getByText('3 LRUs use this revision. No frame, bus load or source changes.')).toBeTruthy();
    expect(preview.queryByRole('table', { name: 'What changes' })).toBeNull();
    expect(store.edits).toBe(before);
    await applyAfter('Change all 3');
    expect(hw().discretes![0].modes[0].rows).toContainEqual(['Maximum current', '80 mA']);
    expect(store.edits).toBe(before + 1);
    act(() => store.undo());
    expect(wholeDiffers(wholeHardware(design), wholeHardware(s.d))).toEqual([]);
  });

  it('asks before a form that is not applied is left', () => {
    show(ownHardware({ count: 2 }).d);
    press('Add a connector');
    type('Connector', 'J9');
    press('Add a discrete end');
    expect(question()).toBeTruthy();
    fireEvent.click(within(question()!).getByRole('button', { name: 'Keep editing' }));
    fireEvent.keyDown(panel().getByLabelText('Connector'), { key: 'Escape' });
    expect(question()).toBeTruthy();
    fireEvent.click(within(question()!).getByRole('button', { name: 'Discard the edits' }));
    expect(panel().queryByRole('form')).toBeNull();
  });
});

describe('sharing', () => {
  it('is the case of the issue: six LRUs, one deviation, and nothing chosen for the person', async () => {
    const s = ownHardware({ edit: (d) => { level(d, 3, 'Reads ground below', '1.2 V'); level(d, 4, 'Reads ground below', '1.2 V'); } });
    show(s.d);
    const before = store.edits;
    press('Share hardware data');
    expect(document.activeElement!.textContent).toBe('Share hardware data');
    expect(panel().getAllByRole<HTMLInputElement>('checkbox').map((c) => c.checked)).toEqual(Array(6).fill(false));
    expect(look().disabled).toBe(true);
    press('Select all');
    expect(marked()).toEqual([]);
    // Two things differ and are first. All else is closed.
    const ask = region('To answer');
    expect(ask.getAllByRole('region').map((x) => x.getAttribute('aria-label'))).toEqual(['J1', 'D2']);
    expect(panel().getByText('2 answers missing')).toBeTruthy();
    expect((panel().getByText(/^The same in all: 2 parts/).parentElement as HTMLDetailsElement).open).toBe(false);

    const j1 = region('J1');
    expect(j1.getAllByRole('radio').map((r) => r.closest('label')!.textContent)).toEqual(['SPARE ADC-C', 'Another value', 'Leave it with each LRU']);
    // "Not stated" as the shared value would do what the last answer does (review point 25).
    expect(j1.getByText('Not stated on ADC-L, ADC-R, ADC-4, ADC-5 and ADC-6.')).toBeTruthy();
    fireEvent.click(radio('Leave it with each LRU', j1));
    const d2 = region('D2');
    fireEvent.click(radio(/^1.5 V/, d2));
    expect(look().disabled).toBe(true);
    const four = within(d2.getByRole('group', { name: 'ADC-4, Reads ground below' }));
    expect(four.getAllByRole<HTMLInputElement>('radio').map((r) => [r.closest('label')!.textContent, r.checked])).toEqual([['takes 1.5 V', false], ['keeps 1.2 V', false]]);
    fireEvent.click(radio('takes 1.5 V', four));
    const five = within(d2.getByRole('group', { name: 'ADC-5, Reads ground below' }));
    fireEvent.click(radio('keeps 1.2 V', five));
    expect(look().disabled).toBe(true);
    type('Why ADC-5 keeps its own Reads ground below', 'Older part', d2);
    expect(look().disabled).toBe(false);
    // An answer stays in sight.
    expect(region('To answer').getAllByRole('region')).toHaveLength(2);

    fireEvent.click(look());
    const result = region('The result');
    expect(document.activeElement!.textContent).toBe('The result');
    expect(result.getByRole('region', { name: 'ADC-4' }).textContent).toContain('D2, Reads ground below: 1.2 V becomes 1.5 V.');
    expect(result.getByRole('region', { name: 'ADC-5' }).textContent).toContain('1.2 V stays, and the description says 1.5 V. Older part');
    expect(result.getByText(/every value stays as it is/).parentElement!.textContent).toContain('ADC-L, ADC-C, ADC-R and ADC-6');
    expect(store.edits).toBe(before);
    await applyAfter('Share for 6 LRUs');
    expect(store.edits).toBe(before + 1);
    expect(wholeDiffers(wholeHardware(design), wholeHardware(s.d))).toEqual(['ICD-BUS-0223']);
    expect(hardwareUsers(design, s.revision).parts.map((p) => p.users.length)).toEqual([6, 6, 6, 6]);
    expect(panel().getByText(/use 4 parts of 1.2 now/)).toBe(document.activeElement);
    act(() => store.undo());
    expect(design.interfaces).toEqual(s.d.interfaces);
    expect(design.discreteLinks).toEqual(s.d.discreteLinks);
    // Nothing is left that would ask on the way out.
    act(() => navigate('philosophy'));
    expect(question()).toBeNull();
  });

  it('takes five clicks where nothing differs', async () => {
    show(ownHardware({ count: 6, edit: (d) => { delete (d.connectors[1] as { pins: Record<string, unknown> }).pins[9]; } }).d);
    press('Share hardware data');
    press('Select all');
    expect(panel().queryByRole('region', { name: 'To answer' })).toBeNull();
    press('Check my answers');
    await applyAfter('Share for 6 LRUs');
    expect(hardwareUsers(design, design.interfaces[0].revisions[0].id).parts).toHaveLength(4);
  });

  it('stays clear with six LRUs of twenty-two parts', () => {
    const s = ownHardware({ edit: (d) => {
      level(d, 3, 'Debounce', '20 ms');
      for (let n = 0; n < 18; n++) {
        d.deviceTypes![0].ports.push({ id: `X${n}`, protocol: 'Discrete', direction: 'Receive' });
        for (let i = 0; i < 6; i++) {
          const like = d.discreteLinks.find((l) => l.bus === `ICD-BUS-022${i}`)!;
          const bus = `ICD-BUS-1${String(n).padStart(2, '0')}${i}`;
          d.buses.push({ ...copy(d.buses.find((b) => b.id === like.bus)!), id: bus, name: `X-${n}-${i}`, code: `X-${n}-${i}` });
          d.devices.find((x) => like.to === `ICD-DEV-${x.id.slice(8)}` || like.to.includes(x.id))!.ports.push({ id: `PX${n}`, name: `X${n}`, bus, portId: `X${n}` });
          d.devices.find((x) => like.from.includes(x.id))!.ports.push({ id: `PX${n}${i}`, name: `X${n}${i}`, bus });
          d.discreteLinks.push({ ...copy(like), bus, receiver: like.receiver.map(([k, v]): [string, string] => [k, k === 'Debounce' ? '10 ms' : v]), discretes: like.discretes.map((x) => ({ ...x, id: `ICD-DSC-1${String(n).padStart(2, '0')}${i}`, name: `[X ${n} ${i}]` })) } as StoredLink);
        }
      }
    } });
    show(s.d);
    press('Share hardware data');
    press('Select all');
    expect(region('To answer').getAllByRole('region')).toHaveLength(2);
    expect(panel().getByText(/^The same in all: 20 parts/)).toBeTruthy();
  });

  it('takes another value than those of the LRUs, for all with one click, and none that cannot be read', () => {
    show(ownHardware({ count: 3, edit: (d) => { delete (d.connectors[1] as { pins: Record<string, unknown> }).pins[9]; level(d, 1, 'Reads ground below', '1500 mV'); } }).d);
    press('Share hardware data');
    press('Select all');
    const d2 = region('D2');
    expect(d2.getByText(/These are the same amount/)).toBeTruthy();
    fireEvent.click(radio('Another value', d2));
    type('Shared Reads ground below', '1.4', d2);
    press(/take 1.4$/, d2);
    expect(d2.getByRole('alert').textContent).toContain('Enter a voltage with its unit');
    expect(look().disabled).toBe(true);
    type('Shared Reads ground below', '1.4 V', d2);
    expect(look().disabled).toBe(false);
  });

  it('lets a person change what is the same, leave a part out, and take that back', () => {
    show(ownHardware({ count: 3, edit: (d) => { delete (d.connectors[1] as { pins: Record<string, unknown> }).pins[9]; } }).d);
    press('Share hardware data');
    press('Select all');
    const d2 = unfold(/^D2 discrete input,/, unfold(/^The same in all: 4 parts/));
    press('Change Debounce of D2', d2);
    const card = region('D2');
    fireEvent.click(radio('Leave it with each LRU', card));
    expect(look().disabled).toBe(true);
    type('Why each LRU has its own Debounce', 'Set by a strap', card);
    expect(look().disabled).toBe(false);
    press('Do not share D2', unfold(/^The same in all: \d+ values/, card));
    expect(panel().getByRole('list', { name: 'Not shared' }).textContent).toContain('D2 is not shared');
    press('Share D2 after all');
    expect(region('D2')).toBeTruthy();
  });

  it('asks which belongs to which, and pairs by name only when a person says so', () => {
    show(ownHardware({ count: 3, edit: (d) => { delete (d.connectors[1] as { pins: Record<string, unknown> }).pins[9]; for (const c of [...d.connectors]) d.connectors.push({ ...copy(c), ref: 'J2', pins: {} } as never); } }).d);
    press('Share hardware data');
    press('Select all');
    const pairs = region('Which belongs to which');
    expect(pairs.getAllByRole<HTMLSelectElement>('combobox').map((b) => b.value)).toEqual(Array(6).fill(''));
    press('Those with the same name belong together', pairs);
    expect(region('Which belongs to which').getAllByRole<HTMLSelectElement>('combobox').map((b) => b.value)).toEqual(['J1', 'J1', 'J1', 'J2', 'J2', 'J2']);
    expect(look().disabled).toBe(false);
  });

  it('makes a new revision of a released one, and goes there', async () => {
    const s = ownHardware({ count: 3, released: true, edit: (d) => { delete (d.connectors[1] as { pins: Record<string, unknown> }).pins[9]; } });
    show(s.d);
    press('Share hardware data');
    tick(/^ADC-L/); tick(/^ADC-C/);
    type('Label of the new revision', '2.0');
    fireEvent.click(look());
    expect(region('The result').getByText(/is released, so 2.0 is made from it/)).toBeTruthy();
    await applyAfter('Share for 2 LRUs');
    expect(design.interfaces[0].revisions.map((r) => [r.label, !!r.hardware])).toEqual([['1.2', false], ['2.0', true]]);
    expect(panel().getByText(/What all units have in common, in 2.0/)).toBeTruthy();
    expect(panel().getByText(/2.0 is a new revision/)).toBeTruthy();
  });

  it('lets a late LRU join the parts that are there with one click', () => {
    const s = ownHardware({ count: 3, edit: (d) => { delete (d.connectors[1] as { pins: Record<string, unknown> }).pins[9]; } });
    const d = done(shareHardware(s.d, { revision: s.revision, devices: s.adcs.slice(0, 2) }, s.newId));
    show(d);
    expect(panel().getByText(/ADC-R does not use all of it, and has own entries instead. That is allowed/)).toBeTruthy();
    press('Share hardware data');
    expect(panel().getAllByRole('checkbox')).toHaveLength(1);
    tick(/^ADC-R/);
    expect(marked()).toEqual([]);
    press('Use the 4 parts that the description has already');
    expect(look().disabled).toBe(false);
  });

  it('keeps the answers when the person goes back, and asks before they are lost', () => {
    show(ownHardware({ count: 3, edit: (d) => { delete (d.connectors[1] as { pins: Record<string, unknown> }).pins[9]; level(d, 1, 'Debounce', '20 ms'); } }).d);
    press('Share hardware data');
    press('Select all');
    fireEvent.click(radio(/^10 ms/, region('D2')));
    fireEvent.click(radio('takes 10 ms', region('D2')));
    fireEvent.click(look());
    press('Back to the answers');
    expect(document.activeElement).toBe(look());
    expect(radio(/^10 ms/, region('D2')).checked).toBe(true);
    press('Share hardware data');
    expect(question()).toBeTruthy();
    fireEvent.click(within(question()!).getByRole('button', { name: 'Keep editing' }));
    fireEvent.click(screen.getByRole('button', { name: /^Sends/ }));
    act(() => navigate('philosophy'));
    expect(question()).toBeTruthy();
  });
});

describe('the comparison of revisions', () => {
  it('says what changed in hardware, and nothing where a project has none', () => {
    const s = sharedHardware({ released: true });
    const d = done(reviseFrom(s.d, s.interface, '1.3', s.newId));
    const next = d.interfaces[0].revisions[1];
    next.hardware!.discretes![0].modes[0].rows[1][1] = '80 mA';
    render(<RevisionChanges design={d} from={[s.interface]} to={next.id} />);
    expect(screen.getByRole('heading', { name: 'Hardware: 1' }).parentElement!.textContent).toContain('Valid output: Maximum current 100 mA becomes 80 mA.');
    cleanup();
    const o = ownHardware({ released: true });
    const e = done(reviseFrom(o.d, o.revision, '1.3', o.newId));
    render(<RevisionChanges design={e} from={[o.revision]} to={e.interfaces[0].revisions[1].id} />);
    expect(screen.queryByText(/Hardware/)).toBeNull();
  });
});
