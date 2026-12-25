import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keptDesign } from '../../src/storage/records';
import { Shell } from '../../src/webview/App';
import { editRecords } from '../../src/webview/lib/editRecords';
import { release } from '../../src/webview/lib/instances/revisions';
import { subscribe } from '../../src/webview/lib/instances/subscriptions';
import type { Edited } from '../../src/webview/lib/instances/types';
import { runChecks } from '../../src/webview/lib/checks';
import { navigate } from '../../src/webview/lib/router';
import { carrierBuses } from '../../src/webview/lib/routing';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import type { Project } from '../../src/webview/model/types';
import { FCC, GPWC, trial, type Trial } from './fixture';

/* The form of one message between LRUs, done as a person does it, with each click and choice counted (issue 370). */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project, ...to: Parameters<typeof navigate>) => { act(() => navigate(...to)); return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); };

let clicks = 0;
const click = (name: string | RegExp, inside: HTMLElement = document.body) => { clicks += 1; fireEvent.click(within(inside).getByRole('button', { name })); };
const form = () => screen.getByRole('region', { name: 'Message between LRUs' });
const box = (label: string) => within(form()).getByLabelText<HTMLSelectElement>(label);
/** A choice in a list. */
const choose = (label: string, text: string) => {
  clicks += 1;
  const option = [...box(label).options].find((o) => o.textContent!.startsWith(text))!;
  expect(option.disabled).toBe(false);
  fireEvent.change(box(label), { target: { value: option.value } });
};
/** A figure or a name that only the user can know. It is not counted. */
const type = (label: string, value: string) => fireEvent.change(box(label), { target: { value } });
const chosen = (label: string) => box(label).selectedOptions[0]?.textContent;
const follows = () => [...within(form()).getByRole('region', { name: 'What follows' }).querySelectorAll(':scope > ul li, :scope > div:not(.inst-open) li')].map((x) => x.textContent);
const design = () => keptDesign(now.project);
/** Both flight control computers read RA-1, and FCC-A also a second altimeter where there is one. `released`: their specification is. */
function reading(t: Trial, released = false): Project {
  return editRecords(t.p, (d) => {
    let next = d;
    const run = (x: Edited) => { expect(x.problems).toEqual([]); next = x.design; };
    for (const m of next.messages.filter((x) => x.definition === t.height)) for (const name of m.publisher === t.id('RA-1') ? ['FCC-A', 'FCC-B'] : ['FCC-A']) run(subscribe(next, { messageId: m.id, device: t.id(name) }));
    const own = next.interfaces.find((x) => x.revisions[0].name === 'Flight control computer')!.revisions[0];
    if (released) for (const id of [own.outputs[0].definition, own.id]) run(release(next, id, 'A. Reviewer', '2026-12-25'));
    return { design: next, problems: [], notes: [] };
  }).project;
}
const sentBy = (t: Trial, name: string) => design().messages.filter((m) => m.publisher === t.id(name));

beforeEach(() => { clicks = 0; vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('J1: an LRU receives a new message on a port that only sends', () => {
  it('takes one form and 4 clicks and choices', async () => {
    const t = trial({ released: true });
    open(t.p, 'devices', 'RA-1');
    click('Receive a new message');
    choose('From LRU', 'FCC-A');
    expect([chosen('Bus'), chosen('Message')]).toEqual(['CAN-B', 'New frame']);
    // What follows is told before a figure is typed.
    expect(follows()).toEqual([
      'FCC-A sends the new message on CAN-B, through CAN2.', 'RA-1 receives it at CAN1.',
      'Port CAN2 of Flight control computer: from Receive to Bidirectional. FCC-B is of this hardware too.',
      'Port CAN1 of Radio altimeter: from Transmit to Bidirectional. Radio altimeter 1.0 is released for it.',
      'Radio altimeter 1.0 is released and stays. Revision 1.1 is made from it, and RA-1 moves to it.',
      'Radio altimeter 1.1 needs the new message at CAN1.',
    ]);
    type('Frame ID', '0x331'); type('Rate (Hz)', '5');
    type('Name of the new signal', 'Radio Altimeter Test Command');
    choose('Type', 'On or off');
    type('Start bit, from 0', '0');
    type('Name of the new message', 'RA_Test');
    // The subsystem is the only one, so nothing is asked.
    expect(follows()[0]).toBe('FCC-A sends RA_Test 1.0 on CAN-B, through CAN2.');
    expect(follows()).toContain('[Radio Altimeter Test Command] is a new signal.');
    await waitFor(() => expect(within(form()).getByText('Open after this')).toBeTruthy());
    click('Apply', form());
    expect(clicks).toBe(4);
    expect(screen.getByText('FCC-A sends RA_Test 1.0 to RA-1 on CAN-B. Undo takes it back.')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Message between LRUs' })).toBeNull();

    const [m] = sentBy(t, 'FCC-A');
    expect(carrierBuses(now.project, m.id, 'RA-1')).toEqual(['CAN-B']);
    expect(design().subscriptions).toMatchObject([{ messageId: m.id, device: t.id('RA-1') }]);
    // The form of a frame makes a specification for the hardware. Here it is not asked for, so it is not made.
    expect(design().interfaces).toHaveLength(t.d.interfaces.length);
    act(() => now.undo());
    expect(now.project).toBe(t.p);
  });
  it('waits for a pause in typing to say what follows, and applies what is typed', async () => {
    const t = trial();
    open(t.p, 'devices', 'RA-1');
    click('Receive a new message');
    choose('From LRU', 'FCC-A');
    type('Frame ID', '0x331'); type('Rate (Hz)', '5'); type('Name of the new signal', 'Test'); choose('Type', 'On or off'); type('Start bit, from 0', '0'); type('Name of the new message', 'RA_T');
    type('Name of the new message', 'RA_Test');
    expect(follows()[0]).toContain('RA_T 1.0');
    await waitFor(() => expect(follows()[0]).toContain('RA_Test 1.0'));
    type('Name of the new message', 'RA_Test_2');
    click('Apply', form());
    expect(screen.getByText(/^FCC-A sends RA_Test_2 1\.0 to RA-1/)).toBeTruthy();
  });
  it('says before Apply that the ID is used on the bus', () => {
    const t = trial();
    open(t.p, 'devices', 'RA-1');
    click('Receive a new message');
    choose('From LRU', 'FCC-A');
    type('Frame ID', '0x320'); type('Rate (Hz)', '5'); type('Name of the new signal', 'Test'); choose('Type', 'On or off'); type('Start bit, from 0', '0'); type('Name of the new message', 'RA_Test');
    expect(within(form()).getByRole('alert').textContent).toMatch(/0x320 of FCC-A\.RA_Test is already used on CAN-B, by RA-1\.RA_Height/);
    expect(within(form()).getByRole<HTMLButtonElement>('button', { name: 'Apply' }).disabled).toBe(true);
    expect(now.project).toBe(t.p);
  });
});

describe('J3: a sender for what a bought LRU waits for', () => {
  it('takes 3 from the receiver', () => {
    const t = trial();
    open(t.p, 'devices', 'GPWC-1');
    click('Receive a new message');
    choose('From LRU', 'RA-1');
    expect([chosen('Bus'), chosen('Message')]).toEqual(['A429-RA', 'GPWC_RadioHeightIn 1.0, for Radio height']);
    click('Apply', form());
    expect(clicks).toBe(3);
    expect(carrierBuses(now.project, sentBy(t, 'RA-1').at(-1)!.id, 'GPWC-1')).toEqual(['A429-RA']);
    act(() => now.undo());
    expect(now.project).toBe(t.p);
  });
  it('takes 3 from the sender', () => {
    const t = trial();
    open(t.p, 'devices', 'RA-1');
    click('Send a new message');
    choose('To LRU', 'GPWC-1');
    expect(chosen('Message')).toBe('GPWC_RadioHeightIn 1.0, for Radio height');
    click('Apply', form());
    expect(clicks).toBe(3);
    expect(design().subscriptions).toMatchObject([{ device: t.id('GPWC-1') }]);
  });
  /** The specification of the bought LRU, entered with "Enter what it expects". Its clicks are those of J2. */
  const enter = (port: string, figures: [string | RegExp, string][]) => {
    fireEvent.click(screen.getByRole('button', { name: 'Add an input' }));
    const at = () => within(screen.getByRole('form', { name: /^Enter what it expects on/ }));
    fireEvent.change(at().getByLabelText('Port'), { target: { value: port } });
    for (const [label, value] of [...figures, ['Name of the new signal', 'Height expected'], ['Unit, if it has one', 'ft'], ['Minimum', '0'], ['Maximum', '2000'], ['Rate (Hz)', '20'], ['Name of the new message', 'HeightIn']] as const) fireEvent.change(at().getByLabelText(label), { target: { value } });
    fireEvent.click(at().getByRole('button', { name: /^Save (word|frame)$/ }));
  };
  it.each([
    ['ARINC 429', 'A429 RX1', 'A429-RA', [['Label, octal', '164'], ['First data bit', '11'], ['Scale, per count', '0.125']]],
    ['CAN', 'CAN1', 'CAN-B', [['Frame ID', '0x321'], ['Start bit, from 0', '0'], ['Length in bits', '16'], ['Scale, per count', '0.125']]],
  ] as [string, string, string, [string, string][]][])('takes 3 for what was entered as expected on %s and nobody sends', (_protocol, port, bus, figures) => {
    const t = trial({ bought: true });
    open(t.p, 'descriptions', undefined, { type: GPWC, tab: 'needs' });
    enter(port, figures);
    const before = now.project;
    const expected = design().definitions.find((x) => x.revisions[0].name === 'HeightIn')!.revisions[0].id;
    act(() => navigate('devices', 'GPWC-1'));
    click('Receive a new message');
    choose('From LRU', 'RA-1');
    expect([chosen('Bus'), chosen('Message')]).toEqual([bus, 'HeightIn 1.0']);
    click('Apply', form());
    expect(clicks).toBe(3);
    const sent = sentBy(t, 'RA-1').find((m) => m.definition === expected)!;
    expect(carrierBuses(now.project, sent.id, 'GPWC-1')).toEqual([bus]);
    // The unit has the specification now, with the one input that was entered.
    const own = design().interfaces.flatMap((x) => x.revisions).find((r) => r.id === design().devices.find((x) => x.name === 'GPWC-1')!.interfaceRevision)!;
    expect(own.inputs.map((i) => i.accepts)).toEqual([[expected]]);
    act(() => now.undo());
    expect(now.project).toBe(before);
  });
  it('proposes what the sender has already, where that is the same on the wire', () => {
    const t = trial({ alike: true });
    open(t.p, 'devices', 'GPWC-1');
    click('Receive a new message');
    choose('From LRU', 'RA-1');
    expect(chosen('Message')).toBe('RA_HeightWord 1.0, the same on the wire as Radio height expects');
    click('Apply', form());
    expect(clicks).toBe(3);
    // The input stays as its supplier wrote it, and nothing is said to be wrong.
    expect(design().interfaces.flatMap((x) => x.revisions).flatMap((r) => r.inputs.map((i) => i.accepts))).toEqual([[t.expected]]);
    expect(design().subscriptions).toMatchObject([{ device: t.id('GPWC-1'), messageId: sentBy(t, 'RA-1').find((m) => m.definition !== t.height)!.id }]);
    expect(runChecks(now.project).findings.filter((f) => f.devices.includes('GPWC-1') && f.level === 'Error')).toEqual([]);
  });
  it('says of any other message that it is only expected', () => {
    const t = trial();
    open(t.p, 'devices', 'RA-1');
    click('Send a new message');
    choose('Bus', 'A429-RA');
    expect([...box('Message').options].map((o) => o.textContent)).toContain('GPWC_RadioHeightIn 1.0, expected by Ground proximity warning computer, nobody sends it yet');
  });
  it('enters a new word where another is wanted', () => {
    const t = trial();
    open(t.p, 'devices', 'RA-1');
    click('Send a new message');
    choose('To LRU', 'GPWC-1');
    choose('Message', 'New word');
    expect(box('Label, octal')).toBeTruthy();
    expect(within(form()).queryByRole('button', { name: 'Save and add another' })).toBeNull();
  });
});

it('sends to several LRUs, also from one without a specification', () => {
  const t = trial({ altimeters: 2 });
  open(t.p, 'devices', 'FCC-A');
  click('Send a new message');
  choose('To LRU', 'RA-1'); choose('Another receiver', 'RA-2');
  choose('Message', 'FCC_RA_Cmd 1.0');
  click('Take out RA-2', form());
  choose('Another receiver', 'RA-2');
  click('Apply', form());
  expect(design().subscriptions.map((s) => s.device)).toEqual([t.id('RA-1'), t.id('RA-2')]);
});

it('sends one message on CAN and on ARINC 429 in one go, with one more choice', () => {
  const t = trial({ both: true });
  open(t.p, 'devices', 'RA-1');
  click('Send a new message');
  choose('To LRU', 'FCC-A');
  // The receiver expects nothing, so what it gets is for a person to say.
  expect([chosen('Bus'), chosen('Message')]).toEqual(['CAN-B', 'Choose a message']);
  expect(within(form()).getByRole<HTMLButtonElement>('button', { name: 'Apply' }).disabled).toBe(true);
  choose('Message', 'RA_Height 1.0');
  choose('Another bus', 'A429-RA');
  expect(within(form()).queryByLabelText('Another bus')).toBeNull();
  click('Take out A429-RA', form());
  choose('Another bus', 'A429-RA');
  click('Apply', form());
  expect(screen.getByText('RA-1 sends RA_Height 1.0 to FCC-A on CAN-B and A429-RA. Undo takes it back.')).toBeTruthy();
  expect(design().realizations.map((r) => r.bus)).toEqual([t.bus('CAN-B'), t.bus('A429-RA')]);
  act(() => now.undo());
  expect(now.project).toBe(t.p);
});

it('lets another sender be chosen, also one that cannot send on the bus of the first', () => {
  const t = trial();
  open(t.p, 'devices', 'GPWC-1');
  click('Receive a new message');
  choose('From LRU', 'RA-1');
  choose('From LRU', 'FCC-A');
  expect(box('Bus').value).toBe('');
  expect([...box('Bus').options].map((o) => o.textContent)).toContain('A429-RA: FCC-A is not on it. A429-RA already has a transmitter, RA-1 A429 TX1. An ARINC 429 bus takes one.');
});

it('says that two LRUs share no bus, and which one connects them', () => {
  const t = trial({ alone: true });
  open(t.p, 'devices', 'GPWC-1');
  click('Receive a new message');
  choose('From LRU', 'FCC-A');
  expect(chosen('Bus')).toBe('Choose a bus');
  expect(within(form()).getByText('FCC-A and GPWC-1 share no bus. Choose CAN-B to connect GPWC-1 to it.')).toBeTruthy();
  choose('Bus', 'CAN-B');
  expect(within(form()).queryByText(/share no bus/)).toBeNull();
});

describe('J8: LRUs that are installed without the specification of their hardware', () => {
  const page = (t: Trial) => ({ interface: t.d.interfaces.find((x) => x.revisions[0].name === 'Flight control computer')!.id });
  it('takes 2 clicks for all of them, and one Undo', async () => {
    const t = trial({ fccDescribed: true });
    open(t.p, 'descriptions', undefined, page(t));
    click('Use this specification for…');
    const apply = screen.getByRole<HTMLButtonElement>('button', { name: 'Use it for 2 LRUs' });
    await waitFor(() => expect(apply.disabled).toBe(false));
    expect(now.project).toBe(t.p);
    click('Use it for 2 LRUs');
    expect(clicks).toBe(2);
    expect(screen.getByText('FCC-A and FCC-B have Flight control computer 1.0 now. Undo takes it back.')).toBeTruthy();
    expect(screen.queryByText(/installed without this specification/)).toBeNull();
    const own = page(t).interface;
    expect(design().devices.filter((x) => design().interfaces.find((y) => y.id === own)!.revisions[0].id === x.interfaceRevision).map((x) => x.name)).toEqual(['FCC-A', 'FCC-B']);
    act(() => now.undo());
    expect(now.project).toBe(t.p);
  });
  it('leaves an LRU without its tick as it is, and says what does not fit', async () => {
    const t = trial({ fccDescribed: true, fccSends: true });
    open(t.p, 'descriptions', undefined, page(t));
    click('Use this specification for…');
    expect(screen.getByRole('region', { name: 'Use Flight control computer 1.0 for' }).textContent).toMatch(/FCC_Status|FCC-A\.\S+/);
    fireEvent.click(screen.getByRole('checkbox', { name: /^Add to 1\.0 what FCC-A and FCC-B send and read now$/ }));
    expect(screen.getByRole('region', { name: 'Use Flight control computer 1.0 for' }).textContent).toMatch(/FCC-A\.FCC_Status is not an output of Flight control computer 1\.0/);
    fireEvent.click(screen.getByRole('checkbox', { name: 'FCC-A' }));
    const apply = screen.getByRole<HTMLButtonElement>('button', { name: 'Use it for FCC-B' });
    await waitFor(() => expect(apply.disabled).toBe(false));
    fireEvent.click(apply);
    expect(design().devices.filter((x) => x.typeId === FCC && x.interfaceRevision).map((x) => x.name)).toEqual(['FCC-B']);
  });
  it('puts what they send and read now into it, so that none of that is an error', async () => {
    const t = trial({ fccDescribed: true, fccSends: true, altimeters: 2 });
    const p = reading(t);
    open(p, 'descriptions', undefined, page(t));
    click('Use this specification for…');
    const added = within(screen.getByRole('list', { name: 'Added to Flight control computer 1.0' })).getAllByRole('listitem').map((x) => x.textContent);
    expect(added).toEqual(['Sends FCC_Status 1.0', 'Needs RA_Height 1.0', 'Needs RA_Height 1.0, as RA_Height 2']);
    const apply = screen.getByRole<HTMLButtonElement>('button', { name: 'Use it for 2 LRUs' });
    await waitFor(() => expect(apply.disabled).toBe(false));
    click('Use it for 2 LRUs');
    expect(clicks).toBe(2);
    const r = design().interfaces.find((x) => x.id === page(t).interface)!.revisions[0];
    // Only FCC-A sends the status, and both read the first altimeter.
    expect(r.outputs.map((o) => o.required)).toEqual([true, false]);
    expect(r.inputs.map((i) => [i.name, i.required])).toEqual([['RA_Height', true], ['RA_Height 2', false]]);
    const mine = design().subscriptions.filter((s) => s.device === t.id('FCC-A'));
    expect(new Set(mine.map((s) => s.input))).toEqual(new Set(r.inputs.map((i) => i.id)));
    const texts = runChecks(now.project).findings.map((f) => f.text).join(' ');
    expect(texts).not.toMatch(/is not an output of|without an input for it/);
    act(() => now.undo());
    expect(now.project).toBe(p);
  });
  it('leaves a released revision as it is, and makes the next one', async () => {
    const t = trial({ fccDescribed: true, fccSends: true });
    const p = reading(t, true);
    const was = keptDesign(p).interfaces.find((x) => x.id === page(t).interface)!.revisions[0];
    open(p, 'descriptions', undefined, page(t));
    click('Use this specification for…');
    expect(screen.getByRole('checkbox', { name: /in a new revision 1\.1\. 1\.0 is released and stays$/ })).toBeTruthy();
    const apply = screen.getByRole<HTMLButtonElement>('button', { name: 'Use it for 2 LRUs' });
    await waitFor(() => expect(apply.disabled).toBe(false));
    click('Use it for 2 LRUs');
    expect(screen.getByText('FCC-A and FCC-B have Flight control computer 1.1 now. Undo takes it back.')).toBeTruthy();
    const { revisions } = design().interfaces.find((x) => x.id === page(t).interface)!;
    expect(revisions[0]).toEqual(was);
    expect(design().devices.filter((x) => x.typeId === FCC).map((x) => x.interfaceRevision)).toEqual([revisions[1].id, revisions[1].id]);
  });
});
