import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keptDesign } from '../../src/storage/records';
import { Shell } from '../../src/webview/App';
import { ADD_MESSAGE, messageGuide } from '../../src/webview/lib/addMessageSession';
import { planBetween } from '../../src/webview/lib/between/plan';
import { removeDevice } from '../../src/webview/lib/instances/installations';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { deviceName, messageLabel } from '../../src/webview/lib/instances/values';
import { navigate } from '../../src/webview/lib/router';
import { sampleProject } from '../../src/webview/model/sample';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import type { Project } from '../../src/webview/model/types';
import { copy, done, threeAdcs, withConfiguration } from './fixtures';
import { projectOf, renumbered } from './project';

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project) => { act(() => navigate('messages', ADD_MESSAGE)); return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const choose = (label: string, text: string) => {
  const select = screen.getByLabelText(label) as HTMLSelectElement;
  fireEvent.change(select, { target: { value: [...select.options].find((o) => o.textContent!.startsWith(text))!.value } });
};
const shown = (label: string) => screen.getByLabelText<HTMLSelectElement>(label).selectedOptions[0]?.textContent;
const labels = (d: InstanceDesign) => d.messages.map((m) => messageLabel(d, m));

/** The scenario with ADC-R there and wired, but sending nothing. */
function silent() {
  const s = threeAdcs();
  const right = s.d.devices.find((x) => x.name === 'ADC-R')!;
  const gone = done(removeDevice(s.d, right.id));
  return { ...s, right: right.id, full: s.d, d: { ...gone, devices: s.d.devices } };
}

beforeEach(() => { messageGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); messageGuide.end(); vi.restoreAllMocks(); });

describe('Add message with a definition that is there', () => {
  it('opens the form of one message between LRUs, and gives the LRU a message of its own that Undo takes back', () => {
    const s = silent();
    const p = projectOf(s.d);
    open(p);
    press('Send an existing definition');
    choose('From LRU', 'ADC-R'); choose('To LRU', 'FCC-3'); choose('Another receiver', 'FCC-4');
    // The bus that all of them are on. The receivers have no specification that expects something, so the message is chosen.
    expect(shown('Bus')).toBe('CAN-C');
    expect(shown('Message')).toBe('Choose a message');
    choose('Message', 'AirData_Status 1.2');
    expect(now.project).toBe(p);
    press('Apply');
    expect(screen.getByRole('heading', { name: /AirData_Status/, level: 1 })).toBeTruthy();
    const d = keptDesign(now.project);
    expect(d.definitions).toEqual(keptDesign(p).definitions);
    expect(renumbered([d.messages, d.realizations, d.subscriptions])).toEqual(renumbered([s.full.messages, s.full.realizations, s.full.subscriptions]));
    act(() => now.undo());
    expect(now.project).toBe(p);
  });
  it('says that an LRU sends it already, and extends the specification of one that does not have it', () => {
    const s = silent();
    const p = projectOf(s.d);
    const d = keptDesign(p);
    const left = s.d.devices.find((x) => x.name === 'ADC-L')!.id;
    const on = d.realizations.find((r) => d.messages.find((m) => m.id === r.messageId)?.publisher === left)!.bus;
    const again = planBetween(p, d, { from: left, to: [], bus: on, what: { definition: s.definition } });
    expect(again.does[0]).toBe('ADC-L sends AirData_Status 1.2 on CAN-A already.');
    expect(again.also).toEqual([]);

    const c = withConfiguration();
    const q = projectOf(c.d);
    const bus = q.buses.find((b) => b.name === 'CAN-C')!.id;
    const plan = planBetween(q, keptDesign(q), { from: c.adcs[2], to: [], bus, what: { definition: c.configuration } });
    expect(plan.problems).toEqual([]);
    expect(plan.also.some((x) => /sends Aircraft_Configuration 1 through CAN1\./.test(x))).toBe(true);
  });
  it('sends from an LRU without an interface as well', () => {
    const s = silent();
    const p = projectOf(s.d);
    const d = keptDesign(p);
    const can = p.buses.filter((b) => b.name.startsWith('CAN-'));
    const at = s.d.devices.flatMap((x) => (x.interfaceRevision || d.messages.some((m) => m.publisher === x.id && m.definition === s.definition) ? [] : can.flatMap((b) => (x.ports.some((y) => y.bus === b.id) ? [{ from: x.id, bus: b.id }] : []))));
    const plan = at.map((x) => planBetween(p, d, { ...x, to: [], what: { definition: s.definition } })).find((x) => !x.problems.length)!;
    const after = keptDesign(plan.project);
    const made = after.messages.find((m) => !d.messages.some((y) => y.id === m.id))!;
    expect(labels(after)).toContain(`${deviceName(after, made.publisher!)}.AirData_Status`);
    expect(after.realizations.filter((y) => y.messageId === made.id)).toHaveLength(1);
  });
  it('is not offered in a project that has only messages of its own', () => {
    open(copy(sampleProject()));
    expect(screen.getByLabelText('Message name')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send an existing definition' })).toBeNull();
    expect(within(document.body).queryByText(/Is the message defined already/)).toBeNull();
  });
});
