import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keptDesign } from '../../src/storage/records';
import { Shell } from '../../src/webview/App';
import { ADD_MESSAGE, messageGuide } from '../../src/webview/lib/addMessageSession';
import { removeDevice } from '../../src/webview/lib/instances/installations';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { deviceName, messageLabel } from '../../src/webview/lib/instances/values';
import { navigate } from '../../src/webview/lib/router';
import { lookUp, newSend, reviewSend, sendProblems } from '../../src/webview/lib/sendDefinition';
import { sendGuide } from '../../src/webview/lib/sendDefinitionSession';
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
const acceptErrors = () => { const box = screen.queryByRole('checkbox', { name: /^Apply with th/ }); if (box) fireEvent.click(box); };
const labels = (d: InstanceDesign) => d.messages.map((m) => messageLabel(d, m));

/** The scenario with ADC-R there and wired, but sending nothing. */
function silent() {
  const s = threeAdcs();
  const right = s.d.devices.find((x) => x.name === 'ADC-R')!;
  const gone = done(removeDevice(s.d, right.id));
  return { ...s, right: right.id, full: s.d, d: { ...gone, devices: s.d.devices } };
}

beforeEach(() => { messageGuide.end(); sendGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); messageGuide.end(); sendGuide.end(); vi.restoreAllMocks(); });

describe('Add message with a definition that is there', () => {
  it('gives the LRU a message of its own, in one edit that Undo takes back', () => {
    const s = silent();
    const p = projectOf(s.d);
    open(p);
    press('Send an existing definition');
    choose('Definition', 'AirData_Status 1.2'); choose('LRU that sends it', 'ADC-R');
    press('Continue');
    expect((screen.getByRole('checkbox', { name: 'CAN1 on CAN-C' }) as HTMLInputElement).checked).toBe(true);
    for (const f of ['FCC-3', 'FCC-4']) fireEvent.click(screen.getByRole('checkbox', { name: f }));
    press('Continue to review');
    expect(screen.getByText('ADC-L and ADC-C send the same definition and do not change.')).toBeTruthy();
    expect(now.project).toBe(p);
    acceptErrors();
    press('Apply to working copy');
    expect(screen.getByRole('heading', { name: 'ADC-R.AirData_Status is in the working copy' })).toBeTruthy();
    const d = keptDesign(now.project);
    expect(d.definitions).toEqual(keptDesign(p).definitions);
    expect(renumbered([d.messages, d.realizations, d.subscriptions])).toEqual(renumbered([s.full.messages, s.full.realizations, s.full.subscriptions]));
    press('Undo this message');
    expect(now.project).toBe(p);
  });
  it('refuses an LRU that sends it already, and one whose interface does not have it', () => {
    const s = silent();
    const p = projectOf(s.d);
    const left = s.d.devices.find((x) => x.name === 'ADC-L')!.id;
    const with_ = (publisher: string, revision = s.definition) => sendProblems(p, { ...newSend(p), revision, publisher })[1].map((x) => x.text);
    expect(with_(left)).toEqual(['ADC-L sends AirData_Status 1.2 already. Choose another LRU.']);
    const c = withConfiguration();
    const q = projectOf(c.d);
    expect(sendProblems(q, { ...newSend(q), revision: c.configuration, publisher: c.adcs[2] })[1].map((x) => x.text))
      .toEqual(['ADC-R sends what its interface says, and ADC-500 air data 1.2 does not have Aircraft_Configuration 1. Add it to a revision of the interface first, or choose another LRU.']);
    expect(with_(s.right)).toEqual([]);
  });
  it('sends from an LRU without an interface as well', () => {
    const s = silent();
    const p = projectOf(s.d);
    const plain = s.d.devices.find((x) => !x.interfaceRevision && !s.d.messages.some((m) => m.publisher === x.id && m.definition === s.definition) && lookUp(p, { ...newSend(p), revision: s.definition, publisher: x.id }).outs.length)!;
    const x = { ...newSend(p), revision: s.definition, publisher: plain.id };
    const r = reviewSend(p, x);
    expect(r.blocking).toEqual([]);
    const d = keptDesign(r.candidate);
    expect(d.messages.find((m) => m.id === x.id)).toMatchObject({ publisher: plain.id, definition: s.definition });
    expect(labels(d)).toContain(`${deviceName(d, plain.id)}.AirData_Status`);
    expect(d.realizations.filter((y) => y.messageId === x.id)).toHaveLength(1);
  });
  it('takes another ID when its own was taken, and leaves out a receiver that is gone', () => {
    const s = silent();
    const p = projectOf(s.d);
    const x = { ...newSend(p), id: s.d.messages[0].id, revision: s.definition, publisher: s.right, readers: ['ICD-DEV-gone'] };
    const { draft, notes } = sendGuide.rules.rebase(p, x);
    expect(draft.id).not.toBe(x.id);
    expect(draft.readers).toEqual([]);
    expect(notes).toHaveLength(2);
  });
  it('is not offered in a project that has only messages of its own', () => {
    open(copy(sampleProject()));
    expect(screen.getByLabelText('Message name')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send an existing definition' })).toBeNull();
    expect(within(document.body).queryByText(/Is the message defined already/)).toBeNull();
  });
});
