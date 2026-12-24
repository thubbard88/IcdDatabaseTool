import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { lruGuide } from '../src/webview/lib/addLruSession';
import { endDraft } from '../src/webview/lib/addSignalSession';
import { keptText, restoreDrafts } from '../src/webview/lib/guided';
import { saveType } from '../src/webview/lib/interfaces';
import { rename } from '../src/webview/lib/rename';
import { REPLACE_LRU, replaceGuide } from '../src/webview/lib/replaceLruSession';
import { navigate, parseHash } from '../src/webview/lib/router';
import { setDeviceSampling } from '../src/webview/lib/sampling';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { DeviceType, PortType, Project } from '../src/webview/model/types';
import { ADC, hardware } from './addSignalFixture';

/* Issue #138 through the whole app: from a device to one undoable edit. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project, at: [Parameters<typeof navigate>[0], string?] = ['devices', 'ADC-1']) => {
  act(() => navigate(...at));
  return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const tick = (role: 'checkbox' | 'radio', name: RegExp) => fireEvent.click(screen.getByRole(role, { name }));
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const next = () => press('Continue');
const applyButton = () => screen.getByRole('button', { name: 'Apply to working copy' }) as HTMLButtonElement;
const acceptErrors = () => { const box = screen.queryByRole('checkbox', { name: /^Apply with th/ }); if (box) fireEvent.click(box); };

const can = (id: string): PortType => ({ id, protocol: 'CAN', variant: 'CAN 2.0B', direction: 'Bidirectional', rates: [250_000, 500_000] });
const NEXT: DeviceType = { id: 'ICD-LRU-0090', name: 'ADC mark two', ports: [can('X1'), can('X2'), { id: 'OUT-7', protocol: 'ARINC 429', direction: 'Transmit', rates: [100_000] }] };
const project = () => saveType(hardware(), NEXT);

const choose = () => { press('Replace ADC-1'); type('Replacement hardware', NEXT.id); tick('radio', /ADC-1 gets other hardware/); next(); next(); };
const place = (second = 'X2') => { type('New port for CAN1 on CAN-A', 'X1'); type('New port for CAN2 on CAN-B', second); };
const look = () => { tick('checkbox', /I have looked these values/); press('Continue to review'); };

const endAll = () => { endDraft(); lruGuide.end(); replaceGuide.end(); };
beforeEach(() => { endAll(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); endAll(); vi.restoreAllMocks(); });

describe('replacing the hardware of a device', () => {
  it('goes from the device to one edit, and Undo restores all of it', () => {
    const p = project();
    open(p);
    choose();
    expect(title()).toBe('Place every connection');
    expect((screen.getByLabelText('New port for A429 TX3 on A429-TX3') as HTMLSelectElement).value).toBe('OUT-7');
    expect(within(screen.getByRole('region', { name: 'CAN1 on CAN-A' })).getByText(/2 ports fit equally: X1 and X2/)).toBeTruthy();
    place(); next(); look();
    expect(title()).toBe('Review and apply');
    const rows = within(screen.getByRole('table', { name: 'Old and new ports' })).getAllByText('Mapped');
    expect(rows).toHaveLength(3);
    expect(now.project).toBe(p);
    acceptErrors();
    fireEvent.click(applyButton());
    expect(title()).toBe('ADC-1 has its new hardware in the working copy');
    expect(now.edits).toBe(1);
    expect(now.project.devices[0].ports.map((x) => x.name)).toEqual(['X1', 'OUT-7', 'X2']);
    press('Undo this replacement');
    expect(now.project).toBe(p);
    acceptErrors();
    fireEvent.click(applyButton());
    press('Open ADC-1');
    expect(title()).toBe('ADC-1');
    expect(replaceGuide.current()).toBeUndefined();
  });
  it('does not go on without a decision, and takes the focus to what is missing', async () => {
    open(project());
    press('Replace ADC-1');
    type('Replacement hardware', NEXT.id); next();
    expect(title()).toBe('Choose the replacement');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('radio', { name: /ADC-1 gets other hardware/ })));
    tick('radio', /ADC-1 gets other hardware/); next(); next(); next();
    expect(title()).toBe('Place every connection');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('New port for CAN1 on CAN-A')));
    place('+leave'); next();
    expect(title()).toBe('Place every connection');
    tick('checkbox', /The design is incomplete/); next();
    expect(title()).toBe('Check sampling and records');
    press('Continue to review');
    expect(title()).toBe('Check sampling and records');
    look();
    expect(applyButton().disabled).toBe(true);
    acceptErrors();
    expect(applyButton().disabled).toBe(false);
  });
  it('puts a new device in its place, and closes to that one', () => {
    open(project());
    press('Replace ADC-1');
    type('Replacement hardware', NEXT.id); tick('radio', /a new device takes its place/); type('Name of the new device', 'ADC-9');
    next(); next(); place(); next(); look();
    expect(screen.getByRole('heading', { name: 'ADC-1 becomes ADC-9' })).toBeTruthy();
    acceptErrors();
    fireEvent.click(applyButton());
    expect(now.edits).toBe(1);
    press('Close');
    expect(title()).toBe('ADC-9');
  });
  it('leaves the project alone when it is cancelled, and goes back to the device', () => {
    const p = project();
    open(p);
    choose(); place();
    press('Cancel draft'); press('Discard the draft');
    expect([now.project === p, now.edits, replaceGuide.current()]).toEqual([true, 0, undefined]);
    expect(title()).toBe('ADC-1');
  });
  it('is checked again when the project changes during the review', () => {
    open(project());
    choose(); place(); next(); look();
    act(() => now.update((p) => setDeviceSampling(p, 'ADC-1', { rateHz: 40 })));
    expect(applyButton().disabled).toBe(true);
    press('Check against the project now');
    expect(applyButton().disabled).toBe(true);
    press('Go to step 4');
    expect((screen.getByLabelText('Reads its inputs at, Hz') as HTMLInputElement).value).toBe('40');
    look(); acceptErrors();
    fireEvent.click(applyButton());
    expect(now.project.devices[0]).toMatchObject({ typeId: NEXT.id, sampling: { rateHz: 40 } });
  });
  it('defines hardware that is not in the project yet, on the way and in the same edit', () => {
    const p = hardware();
    open(p);
    press('Replace ADC-1');
    type('Replacement hardware', '+'); press(`Start from ${ADC.name}`); type('Revision, optional', 'B'); tick('radio', /ADC-1 gets other hardware/); next();
    expect(screen.getAllByLabelText('Port ID').map((x) => (x as HTMLInputElement).value)).toEqual(['CAN1', 'CAN2', 'A429 TX3']);
    press('Remove CAN2'); next();
    // Two connections and one port for them: neither is filled in.
    type('New port for CAN1 on CAN-A', '#1'); type('New port for CAN2 on CAN-B', '+off'); next(); look(); acceptErrors();
    fireEvent.click(applyButton());
    expect(now.edits).toBe(1);
    expect(now.project.deviceTypes!.find((t) => t.id === ADC.id)).toEqual(ADC);
    press('Undo this replacement');
    expect(now.project).toBe(p);
  });
  it('keeps the draft while something else is looked up, and when the workbench is closed', () => {
    const p = project();
    open(p);
    choose(); place();
    act(() => navigate('signals'));
    expect(screen.getByRole('region', { name: 'Replacement draft' }).textContent).toMatch(/Replacing an LRU: ADC-1/);
    press('Back to the draft');
    expect((screen.getByLabelText('New port for CAN1 on CAN-A') as HTMLSelectElement).value).toBe('X1');
    const kept = keptText(p)!;
    const { map } = replaceGuide.current()!.draft;
    act(() => replaceGuide.end());
    act(() => expect(restoreDrafts(kept, p, { opening: now.opening, folder: now.source.folder })).toEqual([]));
    expect(replaceGuide.current()!.draft.map).toEqual(map);
  });
  it('starts on the device a command names, and never replaces a draft unasked', () => {
    const p = project();
    open(p, ['signals']);
    const ask = (id: string) => act(() => navigate('devices', REPLACE_LRU, { show: 'new', device: p.devices.find((d) => d.id === id)!.uid }));
    ask('ADC-1');
    expect(screen.getByRole('heading', { name: 'What ADC-1 has now' })).toBeTruthy();
    type('Replacement hardware', NEXT.id);
    ask('FCC-A');
    expect(screen.getByRole('heading', { name: 'What ADC-1 has now' })).toBeTruthy();
    press('Discard it and start new');
    expect(screen.getByRole('heading', { name: 'What FCC-A has now' })).toBeTruthy();
    expect([now.project === p, now.edits]).toEqual([true, 0]);
  });
  it('finds the device of a link after it was renamed, by its permanent ID and by its old name', () => {
    const uid = project().devices.find((d) => d.id === 'ADC-1')!.uid!;
    for (const device of [uid, 'ADC-1']) {
      open(project(), ['signals']);
      act(() => now.update((p) => rename(p, 'devices', 'ADC-1', 'ADC-X')));
      act(() => navigate('devices', REPLACE_LRU, { show: 'new', device }));
      expect(screen.getByRole('heading', { name: 'What ADC-X has now' })).toBeTruthy();
      act(() => replaceGuide.end());
      cleanup();
    }
  });
  it('opens by its address and asks for the device', () => {
    open(project(), ['devices', REPLACE_LRU]);
    expect(title()).toBe('Choose the replacement');
    next();
    expect(screen.getAllByText('Choose the device to replace.').length).toBeGreaterThan(0);
    type('Device to replace', now.project.devices[0].uid!);
    expect(screen.getByRole('heading', { name: 'What ADC-1 has now' })).toBeTruthy();
    expect(parseHash(window.location.hash)).toMatchObject({ screen: 'devices', param: REPLACE_LRU });
  });
});
