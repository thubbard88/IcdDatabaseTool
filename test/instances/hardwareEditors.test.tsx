import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../../src/core/stored/names';
import { designOfStored, kept } from '../../src/core/stored/records';
import { fieldsHere } from '../../src/core/instances/hardwareUse';
import type { HardwareContent } from '../../src/core/instances/types';
import type { Project } from '../../src/core/model/types';
import { Shell } from '../../src/webview/App';
import { currentRoute, navigate } from '../../src/webview/lib/router';
import { Ctx, ProjectProvider, useProject } from '../../src/webview/model/store';
import { openScreen } from '../bar';
import { NARROW, OUT, sharedHardware } from './hardwareFixture';
import { projectOf } from './project';

/* Issue 408: the editors of discretes, analog channels and connectors where a description says the values. */

const VALID_AT = 'discreteLinks/ICD-BUS-0201/source';
const ALTITUDE_AT = 'realizations/ICD-PHY-0710/ICD-PHY-0710-A1/source';
let store: ReturnType<typeof useProject>;
const Grab = () => { store = useProject(); return null; };
function Rights({ readOnly, children }: { readOnly?: string; children: ReactNode }) {
  const s = useProject();
  return readOnly ? <Ctx.Provider value={{ ...s, source: { ...s.source, readOnly } }}>{children}</Ctx.Provider> : children;
}
function open(at: Parameters<typeof navigate>, { released = false, change = () => {}, readOnly }: { released?: boolean; change?: (h: HardwareContent) => void; readOnly?: string } = {}): Project {
  const s = sharedHardware({ released });
  change(s.d.interfaces[0].revisions[0].hardware!);
  const p = named(projectOf(s.d));
  act(() => navigate(...at));
  render(<ProjectProvider initial={p}><Grab /><Rights readOnly={readOnly}><Shell /></Rights></ProjectProvider>);
  return p;
}
const DISCRETE: Parameters<typeof navigate> = ['discretes', 'ICD-DSC-0700'];
const ANALOG: Parameters<typeof navigate> = ['analog', 'ANA-1'];
const PINS: Parameters<typeof navigate> = ['connectors', 'ADC-L'];
const main = () => within(screen.getByRole('main'));
const button = (name: string | RegExp) => main().getByRole<HTMLButtonElement>('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const form = (name: string | RegExp) => within(main().getByRole('form', { name }));
const field = (at: string, name: string) => fieldsHere(designOfStored(kept(store.project)), at)!.fields.find((f) => f.field === name)!;
const question = () => screen.queryByRole('alertdialog', { name: 'Discard the edits?' });
beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('a value of the description', () => {
  it('is shown as that, with the description as a link', () => {
    open(DISCRETE);
    const row = button('100 mA: change maximum current of ADC-L').closest('.an-field')!;
    expect(row.textContent).toContain('In the description');
    fireEvent.click(main().getAllByRole('link', { name: 'ADC-500 air data 1.2' })[0]);
    expect(currentRoute()).toMatchObject({ screen: 'descriptions', target: { interface: expect.any(String), revision: expect.any(String) } });
  });

  it('asks for whom it changes, chooses nothing, and names and counts all', () => {
    const p = open(DISCRETE);
    press('100 mA: change maximum current of ADC-L');
    const f = form('Maximum current of ADC-L');
    expect(f.getAllByRole<HTMLInputElement>('radio').map((x) => x.checked)).toEqual([false, false]);
    expect(f.getByText('3 LRUs: ADC-L, ADC-C and ADC-R.')).toBeTruthy();
    fireEvent.change(f.getByLabelText('Maximum current'), { target: { value: '200 mA' } });
    fireEvent.click(f.getByRole('button', { name: 'Apply' }));
    expect(f.getByRole('alert').textContent).toBe('Choose who it is for.');
    expect(store.project).toBe(p);
  });

  it('is set here with a reason as one edit, shown beside the shared one, and taken back', () => {
    open(DISCRETE);
    press('100 mA: change maximum current of ADC-L');
    const f = form('Maximum current of ADC-L');
    fireEvent.change(f.getByLabelText('Maximum current'), { target: { value: '200 mA' } });
    fireEvent.click(f.getByRole('radio', { name: 'Only ADC-L' }));
    fireEvent.click(f.getByRole('button', { name: 'Apply' }));
    expect(f.getByRole('alert').textContent).toBe('Say why it is different here.');
    fireEvent.change(f.getByLabelText('Reason'), { target: { value: 'Stronger card' } });
    fireEvent.click(f.getByRole('button', { name: 'Apply' }));
    expect(store.edits).toBe(1);
    expect(store.project.discreteLinks.map((l) => l.source.find(([k]) => k === 'Maximum current')![1])).toEqual(['200 mA', '100 mA', '100 mA']);
    const row = button('200 mA: change maximum current of ADC-L');
    expect(document.activeElement).toBe(row);
    expect(row.closest('.an-field')!.textContent).toContain('Set here: Stronger cardIn the description: 100 mA');
  });

  it('gets another reason, goes back, and comes back with one Undo', () => {
    const p = open(DISCRETE);
    const set = (value: string, reason: string) => {
      press(/: change maximum current of ADC-L$/);
      const f = form('Maximum current of ADC-L');
      fireEvent.change(f.getByLabelText('Maximum current'), { target: { value } });
      fireEvent.click(f.getByRole('radio', { name: 'Only ADC-L' }));
      fireEvent.change(f.getByLabelText('Reason'), { target: { value: reason } });
      fireEvent.click(f.getByRole('button', { name: 'Apply' }));
    };
    set('200 mA', 'Stronger card');
    set('200 mA', 'Card B');
    expect(field(VALID_AT, 'Maximum current')).toMatchObject({ value: '200 mA', here: { reason: 'Card B' } });
    press('Take back maximum current of ADC-L: 100 mA');
    expect(field(VALID_AT, 'Maximum current').here).toBeUndefined();
    expect(document.activeElement).toBe(button('100 mA: change maximum current of ADC-L'));
    act(() => store.undo()); act(() => store.undo()); act(() => store.undo());
    expect(store.project).toBe(p);
  });

  it('changes for all by way of the description, and leaves one that is set elsewhere', () => {
    open(DISCRETE);
    const apply = (value: string, who: RegExp, reason?: string) => {
      const f = form(/^Maximum current of/);
      fireEvent.change(f.getByLabelText('Maximum current'), { target: { value } });
      fireEvent.click(f.getByRole('radio', { name: who }));
      if (reason) fireEvent.change(f.getByLabelText('Reason'), { target: { value: reason } });
      fireEvent.click(f.getByRole('button', { name: 'Apply' }));
    };
    press(/: change maximum current of ADC-L$/);
    apply('200 mA', /^Only/, 'Stronger card');
    press('[ADC 1 VALID]');
    press(/: change maximum current of ADC-C$/);
    expect(form(/^Maximum current of/).getByText('2 LRUs: ADC-C and ADC-R. ADC-L keeps what is set there.')).toBeTruthy();
    apply('150 mA', /^All LRUs/);
    expect(store.edits).toBe(2);
    expect(store.project.discreteLinks.map((l) => l.source.find(([k]) => k === 'Maximum current')![1])).toEqual(['200 mA', '150 mA', '150 mA']);
    // The value that was set here can become the one of all.
    press('[ADC 0 VALID]');
    press(/: change maximum current of ADC-L$/);
    apply('200 mA', /^All LRUs/);
    expect(field(VALID_AT, 'Maximum current')).toMatchObject({ value: '200 mA', shared: '200 mA' });
    expect(field(VALID_AT, 'Maximum current').here).toBeUndefined();
  });

  it('cannot be different here where the description does not allow it, and says so', () => {
    open(DISCRETE);
    press('Switch to ground: change output of ADC-L');
    const f = form('Output of ADC-L');
    const only = f.getByRole<HTMLInputElement>('radio', { name: 'Only ADC-L' });
    expect(only.disabled).toBe(true);
    expect(document.getElementById(only.getAttribute('aria-describedby')!)!.textContent).toBe('ADC-500 air data 1.2 does not let an LRU set "Output" for itself. Allow it there first.');
    expect(f.getByRole('link', { name: 'ADC-500 air data 1.2' })).toBeTruthy();
    expect(f.getByRole<HTMLInputElement>('radio', { name: /^All LRUs/ }).disabled).toBe(false);
  });

  const goAndAllow = async (text: string, back: string) => {
    fireEvent.click(main().getAllByRole('link', { name: 'ADC-500 air data 1.2' }).at(-1)!);
    expect(question()).toBeNull();
    expect(currentRoute()).toMatchObject({ screen: 'descriptions', target: { tab: 'ports' } });
    expect(document.activeElement!.textContent).toBe(`${text} is added here and not stored yet. Choose Apply, then Change all 3. Then go back.`);
    press('Apply');
    await waitFor(() => expect(button('Change all 3').disabled).toBe(false));
    press('Change all 3');
    fireEvent.click(screen.getByRole('button', { name: `Back to ${back}` }));
  };
  const reopened = (name: RegExp) => { const f = form(name); fireEvent.click(f.getByRole('radio', { name: /^Only/ })); return f; };

  it('is allowed in the form of its part, with the way back to what was typed (review point 12)', async () => {
    open(DISCRETE);
    press('[ADC 1 VALID]');
    press('Switch to ground: change output of ADC-C');
    fireEvent.change(form('Output of ADC-C').getByLabelText('Output'), { target: { value: 'Relay' } });
    await goAndAllow('Output', 'Discretes');
    const f = reopened(/^Output of ADC-C/);
    expect(f.getByLabelText<HTMLInputElement>('Output').value).toBe('Relay');
    // It is still not applied, so leaving asks.
    openScreen('Code');
    fireEvent.click(within(question()!).getByRole('button', { name: 'Keep editing' }));
    fireEvent.change(f.getByLabelText('Reason'), { target: { value: 'Other card' } });
    fireEvent.click(f.getByRole('button', { name: 'Apply' }));
    expect(store.project.discreteLinks.map((l) => l.source.find(([k]) => k === 'Output')![1])).toEqual(['Switch to ground', 'Relay', 'Switch to ground']);
    // Closed, it does not open again by itself.
    press('[ADC 0 VALID]');
    press('[ADC 1 VALID]');
    expect(main().queryByRole('form', { name: /^Output/ })).toBeNull();
  });

  it('is not lost without a word on the way back (review 2, point C)', async () => {
    open(DISCRETE);
    press('[ADC 1 VALID]');
    press('Switch to ground: change output of ADC-C');
    fireEvent.change(form('Output of ADC-C').getByLabelText('Output'), { target: { value: 'Relay' } });
    fireEvent.click(main().getAllByRole('link', { name: 'ADC-500 air data 1.2' }).at(-1)!);
    const back = () => fireEvent.click(screen.getByRole('button', { name: 'Back to Discretes' }));
    back();
    fireEvent.click(within(question()!).getByRole('button', { name: 'Keep editing' }));
    // The same while the change is shown and not made.
    press('Apply');
    await waitFor(() => expect(button('Change all 3').disabled).toBe(false));
    back();
    fireEvent.click(within(question()!).getByRole('button', { name: 'Discard the edits' }));
    expect(currentRoute()).toMatchObject({ screen: 'discretes' });
    expect(store.edits).toBe(0);
  });

  it('opens the pin again whose value was being changed', async () => {
    open(PINS);
    const pin = main().getAllByRole('button', { name: /^.*: change signal name of pin/ })[0].getAttribute('aria-label')!;
    press(pin);
    const name = main().getByRole('form', { name: /^Signal name of pin/ }).getAttribute('aria-label')!;
    fireEvent.change(form(name).getByLabelText('Signal name'), { target: { value: 'OTHER' } });
    await goAndAllow('Pin 1 › Signal name', 'Connections');
    expect(reopened(/^Signal name of pin/).getByLabelText<HTMLInputElement>('Signal name').value).toBe('OTHER');
  });

  it('leads to its part where only the description is asked for', () => {
    open(DISCRETE, { released: true });
    fireEvent.click(main().getAllByRole('link', { name: 'ADC-500 air data 1.2' })[0]);
    expect(document.activeElement!.tagName).toBe('SUMMARY');
    expect(document.activeElement!.closest('details')!.open).toBe(true);
    expect(main().queryByRole('form', { name: /^Edit / })).toBeNull();
    expect(screen.getByRole('button', { name: 'Back to Discretes' })).toBeTruthy();
  });

  it('has no form at all where it can be changed neither here nor for all', () => {
    open(DISCRETE, { released: true });
    press('Switch to ground: change output of ADC-L');
    const box = within(main().getByRole('group', { name: 'Output of ADC-L' }));
    expect(box.getByText(/is released and cannot be changed\. Make a new revision/)).toBeTruthy();
    expect(box.getByText(/does not let an LRU set "Output" for itself\. A new revision can allow it\./)).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(button('Switch to ground: change output of ADC-L'));
    // One that is allowed can still be set here.
    press(/: change maximum current of ADC-L$/);
    expect(form(/^Maximum current/).getAllByRole<HTMLInputElement>('radio').map((x) => x.disabled)).toEqual([true, false]);
  });

  it('needs a unit where it is a figure', () => {
    open(DISCRETE);
    press('1.5 V: change reads ground below of FCC-1');
    const f = form('Reads ground below of FCC-1');
    fireEvent.change(f.getByLabelText('Reads ground below'), { target: { value: '1.2' } });
    fireEvent.click(f.getByRole('radio', { name: /^All LRUs/ }));
    fireEvent.click(f.getByRole('button', { name: 'Apply' }));
    expect(f.getByRole('alert').textContent).toBe('Enter a voltage with its unit, for example 1.5 V.');
  });

  it('asks before what was typed is lost', () => {
    open(DISCRETE);
    press(/: change maximum current of ADC-L$/);
    fireEvent.change(form(/^Maximum current/).getByLabelText('Maximum current'), { target: { value: '200 mA' } });
    press('[ADC 1 VALID]');
    expect(question()).toBeTruthy();
    fireEvent.click(within(question()!).getByRole('button', { name: 'Keep editing' }));
    expect(form(/^Maximum current/).getByLabelText<HTMLInputElement>('Maximum current').value).toBe('200 mA');
    press('1.5 V: change reads ground below of FCC-1');
    fireEvent.click(within(question()!).getByRole('button', { name: 'Discard the edits' }));
    expect(main().queryByRole('form', { name: /^Maximum current/ })).toBeNull();
    expect(main().getByRole('form', { name: 'Reads ground below of FCC-1' })).toBeTruthy();
    openScreen('Code');
    expect(question()).toBeNull();
  });
});

describe('a project that can only be read', () => {
  it.each([DISCRETE, ANALOG, PINS])('shows on %s where the values are from, and changes none', (...at) => {
    open(at as Parameters<typeof navigate>, { readOnly: 'Nobody can edit it.' });
    expect(main().getAllByText('In the description').length).toBeGreaterThan(1);
    expect(main().getAllByRole('link', { name: 'ADC-500 air data 1.2' }).length).toBeGreaterThan(0);
    const mine = main().getAllByRole<HTMLButtonElement>('button', { name: /: change |^Change mode|^Keep the values/ });
    expect(mine.length).toBeGreaterThan(2);
    for (const b of mine) expect(b.matches(':disabled'), b.textContent!).toBe(true);
  });
});

describe('the form of a discrete', () => {
  it('shows what the description says without a box, and saves the rest', () => {
    open(DISCRETE);
    press('Edit discrete');
    const f = form('Edit discrete');
    expect(f.queryByLabelText('Maximum current')).toBeNull();
    expect(f.queryByLabelText('Active when the wire is')).toBeNull();
    expect(f.getAllByText('In the description').length).toBeGreaterThan(3);
    fireEvent.change(f.getByLabelText('Active means'), { target: { value: 'Good' } });
    fireEvent.click(f.getByRole('button', { name: 'Apply' }));
    expect(store.project.discreteLinks[0].discretes[0].trueLabel).toBe('Good');
    expect(store.project.discreteLinks[0].sourceUse).toBeDefined();
  });

  it('is as before at an end that has its own data', () => {
    open(['discretes', 'ICD-DSC-0701']);
    expect(main().queryByRole('button', { name: /of FCC-1$/ })).toBeNull();
    press('Edit discrete');
    expect(form('Edit discrete').getByLabelText<HTMLInputElement>('Reads ground below').value).toBe('2 V');
  });
});

describe('an analog channel', () => {
  it('has a figure set here, with the scaling of the source', () => {
    open(ANALOG);
    press('Errors of ADC-L');
    press(/: change offset of ADC-L$|^Not stated: enter offset of ADC-L$/);
    const f = form('Offset of ADC-L');
    fireEvent.change(f.getByLabelText('Value'), { target: { value: '9' } });
    fireEvent.change(f.getByLabelText('Unit'), { target: { value: 'LSB' } });
    fireEvent.change(f.getByLabelText('Basis'), { target: { value: 'measured' } });
    fireEvent.click(f.getByRole('radio', { name: 'Only ADC-L' }));
    fireEvent.change(f.getByLabelText('Reason'), { target: { value: 'Measured on this unit' } });
    fireEvent.click(f.getByRole('button', { name: 'Apply' }));
    expect(field(ALTITUDE_AT, 'errors.offset')).toMatchObject({ value: { value: 9, unit: 'LSB', basis: 'measured' }, here: { reason: 'Measured on this unit' } });
    expect(main().getByText('Set here: Measured on this unit')).toBeTruthy();
    press(/: change scaling of/);
    expect(form(/^Scaling of/).getByText(/^3 LRUs: ADC-L, ADC-C and ADC-R\. It is for the mode 10 V only\.$/)).toBeTruthy();
  });

  it('says why its port cannot be changed, and has its own description as before', () => {
    open(ANALOG);
    press('ALT: change port of ADC-L');
    expect(within(main().getByRole('group', { name: 'Port of ADC-L' })).getByText(/^The description says that Altitude output is at the port AN1/)).toBeTruthy();
    press('Altitude: change description of ADC-L');
    expect(form('Description of ADC-L').queryByRole('radio')).toBeNull();
  });

  it('goes to another mode after it has shown what changes', () => {
    const p = open(ANALOG);
    press('Change mode of the source of [Calibrated Airspeed] at ADC-L');
    const f = form(/^Mode of the source/);
    expect(f.getByLabelText<HTMLSelectElement>('Mode').value).toBe('');
    fireEvent.click(f.getByRole('button', { name: 'Apply' }));
    expect(f.getByRole('alert').textContent).toBe('Choose a mode.');
    fireEvent.change(f.getByLabelText('Mode'), { target: { value: NARROW } });
    expect(f.getByRole('list', { name: 'What changes' }).textContent).toContain('becomes 0 to 5');
    expect(store.project).toBe(p);
    fireEvent.click(f.getByRole('button', { name: 'Apply' }));
    expect(store.project.realizations.find((r) => r.id === 'ICD-PHY-0710')!.channels![0].source.use).toEqual({ of: OUT, mode: NARROW });
    act(() => store.undo());
    expect(store.project).toBe(p);
  });

  it('asks before a mode that was chosen and not applied is lost', () => {
    open(ANALOG);
    const by = button('Change mode of the source of [Calibrated Airspeed] at ADC-L');
    fireEvent.click(by);
    fireEvent.click(by);
    expect([question(), by.getAttribute('aria-expanded')]).toEqual([null, 'false']);
    fireEvent.click(by);
    fireEvent.change(form(/^Mode of the source/).getByLabelText('Mode'), { target: { value: NARROW } });
    openScreen('Code');
    fireEvent.click(within(question()!).getByRole('button', { name: 'Keep editing' }));
    expect(form(/^Mode of the source/).getByLabelText<HTMLSelectElement>('Mode').value).toBe(NARROW);
    fireEvent.click(by);
    fireEvent.click(within(question()!).getByRole('button', { name: 'Discard the edits' }));
    expect(main().queryByRole('form', { name: /^Mode of the source/ })).toBeNull();
  });

  it('can keep the values as its own data, and then has the form of before', () => {
    open(ANALOG);
    const range = store.project.realizations.find((r) => r.id === 'ICD-PHY-0710')!.channels![0].source.range;
    press(/^Keep the values of the source of .* as own data of ADC-L$/);
    press('Keep as own data');
    const { source } = store.project.realizations.find((r) => r.id === 'ICD-PHY-0710')!.channels![0];
    expect([source.use, source.range]).toEqual([undefined, range]);
    expect(main().queryByText('In the description')).toBeNull();
    press(/: change range at the pins of ADC-L$/);
    expect(form('Range at the pins of ADC-L').queryByRole('radio')).toBeNull();
  });
});

describe('a connector', () => {
  it('has the contacts of the description, and the wires of the LRU', () => {
    open(PINS);
    expect(main().queryByLabelText('Type')).toBeNull();
    press('Edit pin 5');
    fireEvent.change(main().getByLabelText('Wire'), { target: { value: 'W55' } });
    expect(store.project.connectors[0].pins[5]).toEqual(['28V', 'Power', 'In', 'W55', '']);
    press('28V: change signal name of pin 5 of J1');
    const f = form('Signal name of pin 5 of J1');
    fireEvent.change(f.getByLabelText('Signal name'), { target: { value: '28V_ESS' } });
    fireEvent.click(f.getByRole('radio', { name: 'Only ADC-L' }));
    fireEvent.change(f.getByLabelText('Reason'), { target: { value: 'On the essential bus' } });
    fireEvent.click(f.getByRole('button', { name: 'Apply' }));
    expect(store.project.connectors.map((c) => c.pins[5][0])).toEqual(['28V_ESS', '28V', '28V']);
    expect(store.project.connectors[0].pins[5][3]).toBe('W55');
    press('Clear wire');
    expect(store.project.connectors[0].pins[5]).toEqual(['28V_ESS', 'Power', 'In', '', '']);
  });

  it('changes a contact for all, and one that the description lacks at once', () => {
    open(PINS);
    press('Edit pin 5');
    press('Power: change bus, power or shield of pin 5 of J1');
    const f = form('Bus, power or shield of pin 5 of J1');
    expect(f.getByRole<HTMLInputElement>('radio', { name: 'Only ADC-L' }).disabled).toBe(true);
    fireEvent.change(f.getByLabelText('Bus, power or shield'), { target: { value: 'Shield' } });
    fireEvent.click(f.getByRole('radio', { name: /^All LRUs/ }));
    fireEvent.click(f.getByRole('button', { name: 'Apply' }));
    expect(store.project.connectors.map((c) => c.pins[5][1])).toEqual(['Shield', 'Shield', 'Shield']);
    press('Edit pin 9');
    fireEvent.change(main().getByLabelText('Signal name'), { target: { value: 'TEST' } });
    expect(store.project.connectors.map((c) => c.pins[9][0])).toEqual(['TEST', 'SPARE', 'SPARE']);
  });

  const file = (...rows: string[]) => fireEvent.change(main().getByLabelText('Import pins from CSV'), { target: { files: [new File([rows.join('\n')], 'pins.csv')] } });
  const told = () => within(main().getByRole('list', { name: 'Not taken from the file' })).getAllByRole('listitem').map((x) => x.textContent);

  it('takes the wires and its own contacts from a file, and says which values of the description it left, and what to do', async () => {
    const p = open(PINS);
    file('5,OTHER,Shield,In,W55,CB1', '9,TEST,Ground,In,W99,TB1', '1,CAN_H,CAN-A,Both,W01,To the bus');
    expect(await main().findByText(/^3 pins imported, 1 of them only in part\.$/)).toBeTruthy();
    expect(told()).toEqual(['Pin 5, Signal name: 28V stays. The file has OTHER.', 'Pin 5, Bus, power or shield: Power stays. The file has Shield.']);
    expect(main().getByText(/^To change one, choose its pin below and press the value\./)).toBeTruthy();
    expect(store.project.connectors[0].pins[5]).toEqual(['28V', 'Power', 'In', 'W55', 'CB1']);
    expect(store.project.connectors[0].pins[9]).toEqual(['TEST', 'Ground', 'In', 'W99', 'TB1']);
    expect(store.project.connectors.slice(1)).toEqual(p.connectors.slice(1));
    expect(store.edits).toBe(1);
    act(() => store.undo());
    expect(store.project).toBe(p);
  });

  it('takes a value from a file where one is set here already, and keeps its reason', async () => {
    open(PINS, { change: (h) => { h.connectors![0].configurable = ['pins.5.name', 'pins.5.direction']; } });
    press('Edit pin 5');
    press('28V: change signal name of pin 5 of J1');
    const f = form('Signal name of pin 5 of J1');
    fireEvent.change(f.getByLabelText('Signal name'), { target: { value: '28V_ESS' } });
    fireEvent.click(f.getByRole('radio', { name: 'Only ADC-L' }));
    fireEvent.change(f.getByLabelText('Reason'), { target: { value: 'On the essential bus' } });
    fireEvent.click(f.getByRole('button', { name: 'Apply' }));
    file('5,28V_BAT,Power,Out,W5,CB1');
    await main().findByText(/^1 pins imported, 1 of them only in part\.$/);
    expect(told()).toEqual(['Pin 5, Direction: In stays. The file has Out.']);
    expect(field('connectors/ICD-DEV-5008|J1', 'pins.5.name')).toMatchObject({ value: '28V_BAT', here: { reason: 'On the essential bus' } });
    expect(store.project.connectors.map((c) => c.pins[5][0])).toEqual(['28V_BAT', '28V', '28V']);
  });

  it('says nothing more where a file has what the description says', async () => {
    open(PINS);
    file('5,28V,Power,In,W55,CB1');
    expect(await main().findByText('1 pins imported.')).toBeTruthy();
    expect(main().queryByRole('list', { name: 'Not taken from the file' })).toBeNull();
  });
});
