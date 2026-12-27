import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { keptDesign, withDesign } from '../../src/storage/records';
import { Shell } from '../../src/webview/App';
import { editDefinition, editInterface, reviseFrom } from '../../src/webview/lib/instances/revisions';
import { upgrade } from '../../src/webview/lib/instances/installations';
import type { Edited, InstanceDesign, NewId } from '../../src/webview/lib/instances/types';
import { navigate } from '../../src/webview/lib/router';
import { checksOf } from '../../src/webview/lib/shared';
import { redundantExample } from '../../src/webview/model/sampleRedundant';
import { ProjectProvider } from '../../src/webview/model/store';
import { done, giver } from './fixtures';

/* AirData_Status from 50 to 100 Hz for all ADCs, by what the screens say comes next. */

afterEach(cleanup);
const p = redundantExample();
const newId = giver(50000);
const start = keptDesign(p);
const [adc, fcc] = ['ADC-500 air data', 'FCC-700 air data'].map((n) => start.interfaces.find((x) => x.revisions[0].name === n)!);
const owner = start.definitions[0];
const run = (d: InstanceDesign, ...edits: ((d: InstanceDesign, newId: NewId) => Edited)[]) => edits.reduce((x, e) => done(e(x, newId)), d);
const last = (d: InstanceDesign, id: string) => [...d.interfaces, ...d.definitions].find((x) => x.id === id)!.revisions.at(-1)!.id;
const revise = (id: string, label: string) => (d: InstanceDesign, n: NewId) => reviseFrom(d, last(d, id), label, n);
const lrus = (d: InstanceDesign, id: string) => d.devices.filter((x) => d.interfaces.find((i) => i.id === id)!.revisions.some((r) => r.id === x.interfaceRevision)).map((x) => x.id);

const made = run(start, revise(owner.id, '1.3'), (d, n) => editDefinition(d, last(d, owner.id), (c) => { c.encodings[0].frames[0].rateHz = 100; return c; }, n));
const accepts = run(made, revise(fcc.id, '1.1'), (d, n) => editInterface(d, last(d, fcc.id), (c) => { for (const i of c.inputs) i.accepts.push(last(d, owner.id)); return c; }, n));
const sends = run(accepts, revise(adc.id, '1.3'), (d, n) => editInterface(d, last(d, adc.id), (c) => { c.outputs[0].definition = last(d, owner.id); return c; }, n));
const received = run(sends, (d, n) => upgrade(d, lrus(d, fcc.id), last(d, fcc.id), n));
const all = run(received, (d, n) => upgrade(d, lrus(d, adc.id), last(d, adc.id), n));

const open = (d: InstanceDesign, ...to: Parameters<typeof navigate>) => { cleanup(); act(() => navigate(...to)); render(<ProjectProvider initial={withDesign(p, d)}><Shell /></ProjectProvider>); };
const steps = (d: InstanceDesign) => {
  open(d, 'messages', undefined, { definition: owner.id, revision: last(d, owner.id) });
  const box = screen.queryByRole('region', { name: 'Next steps' });
  return box && within(box).getAllByRole('listitem').map((x) => x.textContent);
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const errors = (d: InstanceDesign) => checksOf(withDesign(p, d)).findings.filter((f) => f.level === 'Error').map((f) => f.text);

it('lists what is left for a new revision, receivers first, and each step goes once it is done', () => {
  const edit = 'Edit AirData_Status 1.3 until it says what is new.';
  expect(steps(start)).toBeNull();
  expect(steps(made)).toEqual([
    edit,
    'Receivers: Let the description of FCC-1, FCC-2, FCC-3 and FCC-4 accept 1.3 besides what it accepts now. Make a new revision of FCC-700 air data 1.0, and edit it.',
    'Senders: Let the description of ADC-L, ADC-C and ADC-R send 1.3. Make a new revision of ADC-500 air data 1.2, and edit it.',
  ]);
  expect(steps(run(made, revise(fcc.id, '1.1')))![1]).toContain('Edit FCC-700 air data 1.1.');
  expect(steps(sends)).toEqual([
    edit,
    'Receivers: Upgrade FCC-1, FCC-2, FCC-3 and FCC-4 to FCC-700 air data 1.1, which accepts it.',
    'Senders: Upgrade ADC-L, ADC-C and ADC-R to ADC-500 air data 1.3, which sends it.',
  ]);
  expect(steps(received)).toEqual([edit, 'Senders: Upgrade ADC-L, ADC-C and ADC-R to ADC-500 air data 1.3, which sends it.']);
  // One LRU that tries it is a choice of its own, and nothing that is left over.
  expect(steps(run(received, (d, n) => upgrade(d, [lrus(d, adc.id)[0]], last(d, adc.id), n)))).toBeNull();
  expect(steps(all)).toBeNull();
});

it('says of LRUs that they can be upgraded only while a revision of their interface sends a newer revision', () => {
  const said = (d: InstanceDesign, revision: number) => { open(d, 'messages', undefined, { definition: owner.id, revision: d.definitions.find((x) => x.id === owner.id)!.revisions[revision].id }); return screen.queryByText(/can send a newer revision/)?.textContent; };
  const [first, ...others] = lrus(received, adc.id);
  const one = run(received, (d, n) => upgrade(d, [first], last(d, adc.id), n));
  expect(others).toHaveLength(2);
  expect(said(start, 0)).toBeUndefined();
  expect(said(made, 0)).toBeUndefined();
  expect(said(received, 0)).toBe('ADC-L, ADC-C and ADC-R can send a newer revision, by a revision of their descriptions. Upgrade them on Installed LRUs.');
  expect(said(one, 0)).toBe('ADC-C and ADC-R can send a newer revision, by a revision of their descriptions. Upgrade them on Installed LRUs.');
  expect(said(one, 1)).toBeUndefined();
  expect(said(all, 1)).toBeUndefined();
});

it('gives an order without an error in Checks at any step', () => {
  const before = errors(start);
  for (const d of [made, accepts, sends, received, all]) expect(errors(d)).toEqual(before);
});

it('leads to the interface and back', () => {
  steps(sends);
  const link = within(screen.getByRole('region', { name: 'Next steps' })).getByRole('link', { name: 'FCC-700 air data 1.1' });
  act(() => { window.location.hash = link.getAttribute('href')!; window.dispatchEvent(new HashChangeEvent('hashchange')); });
  expect(screen.getByRole('heading', { name: 'FCC-700 air data' })).toBeTruthy();
  expect(screen.getByText(/^No LRU has 1\.1 yet/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'AirData_Status 1.3' }).getAttribute('href')).toContain(`revision=${last(sends, owner.id)}`);
  open(all, 'devices', undefined, { interface: fcc.id });
  expect(screen.queryByText(/which nobody sends yet/)).toBeNull();
  expect(screen.queryByText(/^No LRU has/)).toBeNull();
});

it('warns before senders move while a receiver does not accept the revision, and lets them', () => {
  const at = (d: InstanceDesign) => { open(d, 'devices', undefined, { interface: adc.id }); press('Upgrade LRUs to 1.3'); press('Select all'); };
  const warning = () => screen.queryByText(/not accept\. Upgrade the receivers first/)?.parentElement?.textContent;
  at(sends);
  expect(warning()).toBe('FCC-1, FCC-2, FCC-3 and FCC-4 would get a revision that they do not accept. Upgrade the receivers first.FCC-1, FCC-2, FCC-3 and FCC-4: FCC-700 air data 1.1 accepts it.');
  // FCC-1 reads ADC-L alone, and FCC-4 reads ADC-R alone.
  for (const x of [/^ADC-C/, /^ADC-R/]) fireEvent.click(screen.getByRole('checkbox', { name: x }));
  expect(warning()).toContain('FCC-1 and FCC-2 would get');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Upgrade 1 LRU' })).toBeTruthy();
  at(run(made, revise(adc.id, '1.3'), (d, n) => editInterface(d, last(d, adc.id), (c) => { c.outputs[0].definition = last(d, owner.id); return c; }, n)));
  expect(warning()).toContain('no revision of this description accepts it yet. Make one from FCC-700 air data 1.0.');
  at(received);
  expect(warning()).toBeUndefined();
  open(sends, 'devices', undefined, { interface: fcc.id });
  press('Upgrade LRUs to 1.1');
  expect(warning()).toBeUndefined();
});

it('names LRUs without an interface, which move on the page of the message', () => {
  const d = structuredClone(made);
  for (const x of d.devices) if (lrus(made, adc.id).includes(x.id)) delete x.interfaceRevision;
  for (const m of d.messages) delete m.output;
  expect(steps(d)!.at(-1)).toBe('Senders: move ADC-L, ADC-C and ADC-R with Move to another revision, under Sent by.');
  press('Move to another revision');
  press('Select all');
  expect(screen.getByText(/Upgrade the receivers first/)).toBeTruthy();
});
