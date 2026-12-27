import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keptDesign } from '../../src/core/stored/records';
import { Shell } from '../../src/webview/App';
import { endDraft } from '../../src/webview/lib/addSignalSession';
import { navigate } from '../../src/webview/lib/router';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import type { Project } from '../../src/core/model/types';
import { can, hardware } from '../addSignalFixture';
import { threeAdcs } from './fixtures';
import { projectOf } from './project';

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project) => { act(() => navigate('signals')); return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

/** The scenario with hardware for the FCCs, which the physical check asks for. */
const working = () => {
  const s = threeAdcs({ released: false });
  s.d.deviceTypes!.push({ id: 'ICD-LRU-0501', name: 'FCC-200', ports: [can('CAN1'), can('CAN2')] });
  s.d.deviceTypes![0].ports = [can('CAN1')];
  s.d.devices = s.d.devices.map((x) => (s.fccs.includes(x.id) ? { ...x, typeId: 'ICD-LRU-0501', ports: x.ports.map((q) => ({ ...q, portId: q.name })) } : x));
  return s;
};
const toMessage = () => {
  press('Add signal');
  type('Name', 'Probe Heater Current'); press('Float'); type('Unit, optional', 'A');
  type(/^Lowest value/, '0'); type(/^Highest value/, '25'); type(/^Resolution/, '0.1');
  type('Required rate, Hz', '20');
  press('Continue');
  press('Use an existing message');
};
const pick = (id: string) => type('Existing message', id);

beforeEach(() => { endDraft(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); endDraft(); vi.restoreAllMocks(); });

describe('Add signal to a message whose definition others send', () => {
  it('says how many it reaches, shows the preview, and gives the signal to each of them in one edit', () => {
    const s = working();
    const p = projectOf(s.d);
    open(p);
    toMessage();
    pick(s.messages[0]);
    expect(screen.getByText(/The signal is added to the definition, so it reaches 3 installations, 3 messages on a bus and 6 received messages/)).toBeTruthy();
    // Chosen as they are listed, so that only the shared definition is left to confirm.
    fireEvent.click(screen.getByRole('checkbox', { name: /^FCC-1/ })); fireEvent.click(screen.getByRole('checkbox', { name: /^FCC-2/ }));
    expect(screen.getByText(/The signal is added to the definition/)).toBeTruthy();
    press('Continue');
    fireEvent.click(screen.getByRole('checkbox', { name: 'I have reviewed this effect' }));
    press('Continue');
    press('Continue');
    type(/^Frame ID/, '0x190');
    press('Set 255 as invalid and 251 to 254 as reserved');
    press('Continue to review');
    expect(screen.getByRole('heading', { name: 'Changes AirData_Status 1.2 for everyone who sends it' })).toBeTruthy();
    expect(screen.getByText('This changes 3 installations, 3 messages on a bus and 6 received messages.')).toBeTruthy();
    expect(within(screen.getByRole('table', { name: 'What changes' })).getAllByRole('row')).toHaveLength(4);
    const box = screen.queryByRole('checkbox', { name: /^Apply with th/ }); if (box) fireEvent.click(box);
    press('Apply to working copy');
    // Nobody is asked a second time after the review.
    expect(screen.queryByRole('dialog')).toBeNull();
    const d = keptDesign(now.project);
    const added = d.signals.find((x) => x.name.includes('Probe Heater Current'))!;
    expect(d.definitions[0].revisions[0].signalIds).toContain(added.id);
    expect(now.project.realizations.map((r) => r.frames.filter((f) => f.address === '0x190' && f.signalIds?.includes(added.id)).length)).toEqual([1, 1, 1]);
    expect([d.messages, d.subscriptions, d.interfaces]).toEqual([s.d.messages, s.d.subscriptions, s.d.interfaces]);
    act(() => now.undo());
    expect(now.project).toBe(p);
  });
  it('names the LRU in the list, as the names of the messages are the same', () => {
    const s = threeAdcs({ released: false });
    open(projectOf(s.d));
    toMessage();
    expect([...(screen.getByLabelText('Existing message') as HTMLSelectElement).options].slice(1).map((o) => o.textContent)).toEqual(['ADC-L', 'ADC-C', 'ADC-R'].map((x, i) => `${x}, AirData_Status, ${s.messages[i]}`));
  });
  it('is said to be impossible in the step where the message is chosen, when the definition is released', () => {
    const s = threeAdcs();
    open(projectOf(s.d));
    toMessage();
    pick(s.messages[0]);
    expect(screen.getByText(/^AirData_Status 1.2 is released, so no signal can be added to it/)).toBeTruthy();
    expect(screen.queryByText(/The signal is added to the definition/)).toBeNull();
    press('Continue');
    expect(screen.getAllByText(/^AirData_Status 1.2 is released, so no signal can be added to it. Make a new revision/).length).toBeGreaterThan(0);
  });
  it('is as before in a project that has only messages of its own', () => {
    const p = hardware();
    open(p);
    toMessage();
    const m = p.messages[0];
    expect([...(screen.getByLabelText('Existing message') as HTMLSelectElement).options].find((o) => o.value === m.id)!.textContent).toBe(`${m.name}, ${m.id}`);
    pick(m.id);
    expect(screen.queryByText(/added to the definition/)).toBeNull();
  });
});
