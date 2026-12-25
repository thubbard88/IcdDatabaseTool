import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DefinitionPage } from '../../src/webview/components/instances/DefinitionPage';
import { InstallationValues } from '../../src/webview/components/instances/InstallationValues';
import { useState } from 'react';
import { toInstances } from '../../src/webview/lib/instances/form';
import { release } from '../../src/webview/lib/instances/revisions';
import { isShared } from '../../src/webview/lib/instances/sharedChange';
import { asProject } from '../../src/webview/lib/instances/sharedEdit';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import type { InstanceView } from '../../src/webview/lib/instances/view';
import { busLoad } from '../../src/webview/lib/busLoad';
import { sampleProject } from '../../src/webview/model/sample';
import { ProjectProvider } from '../../src/webview/model/store';
import { done, sampleDesign, threeAdcs } from './fixtures';
import { useLocalView } from './localView';

/* Acceptance of docs/design/redundancy.md: a shared edit has a preview that counts 3 installations, 3 messages on a bus and
   6 subscriptions, is applied to all, and leaves wiring and what one LRU has set alone. */

let view: InstanceView;
let steps: InstanceDesign[] = [];
function Host({ d, messageId }: { d: InstanceDesign; messageId?: string }) {
  const local = useLocalView(d);
  // Each run is one step that Undo takes back.
  view = { ...local, run: (edit) => { const x = local.run(edit); if (!x.problems.length) steps.push(x.design); return x; } };
  // The values of one LRU are set on its page (issue 307), with the same form. The buttons stand in for that page.
  const [own, setOwn] = useState<string>();
  return (
    <>
      <DefinitionPage view={view} definition={view.design.definitions[0]} messageId={messageId} />
      {view.design.messages.map((m) => <button key={m.id} type="button" onClick={() => setOwn(m.id)}>Values of {view.design.devices.find((x) => x.id === m.publisher)?.name} on its page</button>)}
      {own && <InstallationValues view={view} messageId={own} onClose={() => setOwn(undefined)} />}
    </>
  );
}
const open = (d: InstanceDesign, messageId?: string) => { steps = []; return render(<ProjectProvider initial={sampleProject()}><Host d={d} messageId={messageId} /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const cells = (table: string) => within(screen.getByRole('table', { name: table })).getAllByRole('row').slice(1).map((r) => [...r.querySelectorAll('th,td')].map((c) => c.textContent));
const working = () => threeAdcs({ released: false });
/** ADC-L with an address of its own. */
function withOwn() {
  const s = working();
  open(s.d);
  press('Values of ADC-L on its page');
  type('Frame ID', '0x190');
  fireEvent.click(within(screen.getByRole('form', { name: 'Set for ADC-L' })).getByRole('button', { name: 'Set for ADC-L' }));
  return s;
}
afterEach(cleanup);

describe('an edit for all', () => {
  it('counts 3 installations, 3 messages on a bus and 6 subscriptions, and lists each with its load before and after', () => {
    const s = working();
    open(s.d);
    press('Edit for all 3');
    type('Rate (Hz)', '100');
    press('Preview the change');
    expect(screen.getByText('This changes 3 installations, 3 messages on a bus and 6 subscriptions.')).toBeTruthy();
    const rows = cells('What changes');
    expect(rows.map((r) => [r[0], r[2], r[3]])).toEqual([['ADC-L', 'CAN-A', 'FCC-1 and FCC-2'], ['ADC-C', 'CAN-B', 'FCC-2 and FCC-3'], ['ADC-R', 'CAN-C', 'FCC-3 and FCC-4']]);
    const [before] = asProject(s.d).buses.map((b) => busLoad(asProject(s.d), b).text);
    // Nothing is changed by looking.
    expect(view.design).toBe(s.d);
    press('Change all 3');
    const after = asProject(view.design).buses.map((b) => busLoad(asProject(view.design), b).text);
    expect(rows.map((r) => r[4])).toEqual(after.map((x) => `${before} → ${x}`));
    expect(after[0]).not.toBe(before);
    expect(steps).toHaveLength(1);
    expect(asProject(view.design).realizations.map((r) => r.frames[0].rateHz)).toEqual([100, 100, 100]);
    for (const k of ['devices', 'subscriptions', 'messages', 'realizations', 'buses'] as const) expect(view.design[k]).toEqual(s.d[k]);
  });
  it('says which findings come and which go, of all that Checks shows', () => {
    open(working().d);
    const preview = (rate: string) => { press('Edit for all 3'); type('Rate (Hz)', rate); press('Preview the change'); };
    const under = (heading: string) => screen.getByRole('heading', { name: heading }).parentElement!.textContent;
    preview('3000');
    expect(under('Open after this')).toMatch(/CAN-A: Load is .* over the 50% limit/);
    press('Change all 3');
    preview('50');
    expect(under('Settled by this')).toMatch(/CAN-A: Load is .* over the 50% limit/);
  });
  it('keeps an ID that one LRU has set', () => {
    withOwn();
    press('Close');
    press('Edit for all 3');
    type('Frame ID', '0x18E');
    press('Preview the change');
    press('Change all 3');
    expect(asProject(view.design).realizations.map((r) => r.frames[0].address)).toEqual(['0x190', '0x18E', '0x18E']);
  });
  it('refuses values that cannot be, before there is a preview', () => {
    open(working().d);
    press('Edit for all 3');
    type('Rate (Hz)', '0');
    type('Frame ID', '0xFFFFF');
    type('Payload, bytes', '99');
    expect(screen.getByLabelText('Rate (Hz)').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('Frame ID').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('Payload, bytes').getAttribute('aria-invalid')).toBe('true');
    expect((screen.getByRole('button', { name: 'Preview the change' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('is not offered for a released revision', () => {
    open(threeAdcs().d);
    expect(screen.queryByRole('button', { name: /^Edit/ })).toBeNull();
    press('New revision from 1.2');
    press('Make revision');
    // Nobody sends the new one yet.
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
    expect(screen.getByText('No LRU sends this revision.')).toBeTruthy();
  });
});

describe('a value set for one LRU', () => {
  it('is set on the page of the LRU, and the definition page only leads there', () => {
    open(working().d);
    expect(screen.getByRole('link', { name: 'Set ID or rate on ADC-L' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Set ID or rate for/ })).toBeNull();
  });
  it('stays on the definition page, with the reason, where the page of the LRU has no button for it', () => {
    open(threeAdcs({ released: false, configurable: [] }).d);
    expect(screen.getByRole('button', { name: 'Set ID or rate for ADC-L only' })).toBeTruthy();
    expect(screen.getAllByText('Here, as its own page has no button for it: its interface does not let it set values of its own.')).toHaveLength(3);
  });
  it('changes that one, says where each value is from, and has a way back', () => {
    withOwn();
    expect(cells('Installations').map((r) => r[3])).toEqual(['0x190 set here', '0x18F from 1.2', '0x18F from 1.2']);
    expect(steps).toHaveLength(1);
    expect(screen.getByText(/AirData_Status 1.2 has 0x18F/)).toBeTruthy();
    press('Use 0x18F');
    expect(cells('Installations').map((r) => r[3])).toEqual(['0x18F from 1.2', '0x18F from 1.2', '0x18F from 1.2']);
    expect(steps).toHaveLength(2);
  });
  it('says before it is applied that the ID is used on that bus', () => {
    const s = threeAdcs({ released: false, shared: true });
    s.d.realizations[1].frames[0].address = '0x190';
    open(s.d);
    press('Values of ADC-L on its page');
    type('Frame ID', '0x190');
    expect(screen.getByText(/^0x190 of ADC-L.AirData_Status is already used on CAN-A, by ADC-C.AirData_Status/)).toBeTruthy();
    type('Frame ID', '0x192');
    expect(screen.queryByText(/is already used/)).toBeNull();
    expect(steps).toHaveLength(0);
  });
  it('shows the load of its bus before and after another rate', () => {
    open(threeAdcs({ released: false, configurable: ['rate'] }).d);
    press('Values of ADC-C on its page');
    type('Rate (Hz)', '100');
    expect(screen.getByText('The load of CAN-B goes from 1.4% to 2.7%.')).toBeTruthy();
    expect(screen.queryByText(/The load of CAN-A/)).toBeNull();
  });
  it('is not offered where the interface does not permit it', () => {
    open(working().d);
    press('Values of ADC-L on its page');
    const form = within(screen.getByRole('form', { name: 'Set for ADC-L' }));
    expect(form.getByRole('group', { name: 'AirData_Status on CAN-A' })).toBeTruthy();
    expect(form.queryByLabelText('Rate (Hz)')).toBeNull();
    expect(form.getByText(/does not let it set its own rate/)).toBeTruthy();
  });
  it('that is not permitted is shown as an error and can be taken back', () => {
    const s = threeAdcs({ released: false, configurable: [] });
    s.d.realizations[0].frames[0].rateHz = 10;
    open(s.d);
    expect(cells('Installations')[0][4]).toBe('10 Hz set here, not permitted');
    press('Set ID or rate for ADC-L only');
    press('Use 50 Hz');
    expect(view.design.realizations[0].frames[0].rateHz).toBeUndefined();
  });
});

describe('which page a message gets', () => {
  it('is the one of today while nothing is shared', () => {
    const d = toInstances(sampleDesign());
    expect(d.definitions.some((x) => isShared(d, x))).toBe(false);
    expect(isShared(threeAdcs().d, threeAdcs().d.definitions[0])).toBe(true);
    const one = done(release(d, d.definitions[0].revisions[0].id, 'A', '2026-12-24'));
    expect(isShared(one, one.definitions[0])).toBe(true);
  });
  it('shows the revision of the instance that was asked for', () => {
    const s = threeAdcs();
    open(s.d, s.messages[1]);
    expect(screen.getByRole('heading', { level: 2, name: 'What AirData_Status 1.2 is' })).toBeTruthy();
  });
});
