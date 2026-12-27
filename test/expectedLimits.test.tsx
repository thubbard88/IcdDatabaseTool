import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { designOfStored, kept } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { runChecks } from '../src/webview/lib/checks';
import { editRecords } from '../src/webview/lib/editRecords';
import { choicesOf, valueRowsOf } from '../src/webview/lib/endToEndPath';
import { edit } from '../src/webview/lib/instances/edit';
import { releaseTogether } from '../src/webview/lib/instances/interfaceEdit';
import type { InstanceDesign, InterfaceInput } from '../src/webview/lib/instances/types';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { ADAHRS, CAS, installed, twoPaths } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/* What one unit needs by its own document, its strapped ID, and ports under a released specification (issue #370). */

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const design = (p: Project) => designOfStored(kept(p));
const show = (p: Project, ...to: Parameters<typeof navigate>) => { act(() => navigate(...to)); return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
const inputsOf = (d: InstanceDesign) => d.interfaces.find((x) => x.revisions[0].name.startsWith('FCC'))!.revisions[0].inputs;
/** Air data L of every FCC, with something of its own. */
const needing = (p: Project, more: Partial<InterfaceInput>) => editRecords(p, (d) => edit(d, (next) => { Object.assign(inputsOf(next)[0], more); })).project;
const of = (p: Project, rule: string) => runChecks(p).findings.filter((f) => f.rule === rule);

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('what one unit needs', () => {
  it('takes the place of the rate of the aircraft for it, stricter or not, and says so', () => {
    expect(of(installed(), 'rate')).toEqual([]);
    const strict = of(needing(installed(), { minRateHz: 100 }), 'rate');
    expect(strict.length).toBeGreaterThan(0);
    expect(strict[0].text).toMatch(/^Sent at 50 Hz in label .*, slower than the 100 Hz that FCC-A, FCC-B, FCC-C and FCC-D need by their own description\.$/);
    // The aircraft asks for 200 Hz, and every reader of ADAHRS-L says that 10 is enough for it.
    const p = installed();
    const fast = { ...p, signals: p.signals.map((s) => (s.id === CAS ? { ...s, rateHz: 200 } : s)) };
    expect(of(fast, 'rate')).toHaveLength(3);
    expect(of(needing(fast, { minRateHz: 10 }), 'rate')).toHaveLength(2);
  });
  it('is a step that is enough, and a time-out', () => {
    const [step] = of(needing(installed(), { resolution: [{ signalId: CAS, value: 0.01 }] }), 'encoding');
    expect(step.text).toMatch(/^AirData carries \[Calibrated Airspeed\] in steps of 0\.0625 kt; required is 0\.01 kt, a step that FCC-A, .* need by their own description\.$/);
    const late = of(needing(installed(), { timeoutMs: 15 }), 'input-timeout');
    expect(late[0]).toMatchObject({ level: 'Error', actual: '50 Hz', text: expect.stringMatching(/Sent every 20 ms, and FCC-A times out after 15 ms at Air data L\.$/) });
    expect(of(needing(installed(), { timeoutMs: 20 }), 'input-timeout')).toEqual([]);
  });
  it('is judged on End to end for the path to that receiver', () => {
    const p = needing(installed(), { minRateHz: 100, timeoutMs: 15 });
    const choice = choicesOf(p, 'FCC-A', CAS).find((c) => c.receiver === 'FCC-A' && c.route && c.sender === 'ADAHRS-L')!;
    expect(valueRowsOf(p, choice).find((r) => r.key === 'rate')).toMatchObject({ verdict: 'fails', text: expect.stringContaining('FCC-A times out after 15 ms') });
    show(p, 'endtoend', 'FCC-A', { signal: CAS, message: choice.message.id, receiver: 'FCC-A' });
    expect(document.body.textContent).toContain('100 Hz, FCC-A’s own');
  });
  it('is kept in the files, and a project without it is written as before', () => {
    const p = needing(installed(), { minRateHz: 10, timeoutMs: 150, resolution: [{ signalId: CAS, value: 1 }], configurable: ['address'] });
    expect(inputsOf(design(named(fromFiles(toFiles(p)))))).toEqual(inputsOf(design(p)));
    expect(JSON.stringify(toFiles(installed()))).not.toMatch(/minRateHz|timeoutMs|strapped|portChanges/);
  });
});

describe('the ID that a unit is strapped to', () => {
  it('is set on the installed LRU, and is refused where it is no ID', () => {
    show(needing(twoPaths(), { configurable: ['address'] }), 'devices', 'FCC-A', { show: 'receives' });
    const box = () => screen.getByLabelText('ID this unit is strapped to, for Air data L');
    const set = (value: string) => { fireEvent.change(box(), { target: { value } }); fireEvent.click(within(box().closest('form')!).getByRole('button', { name: 'Set' })); };
    set('not an ID');
    expect(design(store.project).devices.some((d) => d.strapped)).toBe(false);
    set('0x18F');
    const input = inputsOf(design(store.project))[0].id;
    expect(design(store.project).devices.find((d) => d.name === 'FCC-A')!.strapped).toEqual([{ input, address: '0x18F' }]);
    expect(design(named(fromFiles(toFiles(store.project)))).devices.find((d) => d.name === 'FCC-A')!.strapped).toEqual([{ input, address: '0x18F' }]);
    expect(runChecks(store.project).findings.some((f) => /^instance-input:.*wire$/.test(f.id))).toBe(false);
  });
});

describe('a port of hardware with a released specification', () => {
  const released = () => {
    const p = installed();
    const id = design(p).interfaces.find((x) => x.revisions[0].typeIds.includes(ADAHRS))!.revisions[0].id;
    const x = editRecords(p, (d) => releaseTogether(d, id, 'A', '2026-01-01'));
    expect(x.result.problems).toEqual([]);
    return x.project;
  };
  const open = (p: Project) => {
    show(p, 'descriptions', undefined, { type: ADAHRS, tab: 'ports' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit ports' }));
    const form = screen.getByRole('form', { name: 'Edit ADAHRS' });
    fireEvent.change(within(form).getAllByLabelText(/^Direction of/)[2], { target: { value: 'Receive' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Preview changes' }));
    return form;
  };
  it('is changed with a reason that is kept', () => {
    const form = open(released());
    expect(form.textContent).toContain('ADAHRS interface 1.0 is released for this hardware. This changes CAN1 from bidirectional to receive.');
    const apply = () => within(form).getByRole('button', { name: /^Apply/ }) as HTMLButtonElement;
    expect(apply().disabled).toBe(true);
    fireEvent.change(within(form).getByLabelText('Reason for the change'), { target: { value: 'The first drawing was wrong' } });
    fireEvent.click(apply());
    expect(store.project.deviceTypes!.find((t) => t.id === ADAHRS)!.portChanges).toEqual([{ text: 'CAN1 from bidirectional to receive, with ADAHRS interface 1.0 released', reason: 'The first drawing was wrong' }]);
  });
  it('or in a new revision of the hardware, and the old one stays', () => {
    const p = released();
    fireEvent.click(within(open(p)).getByRole('button', { name: 'Make hardware revision B instead' }));
    expect(store.project.deviceTypes!.find((t) => t.id === ADAHRS)).toEqual(p.deviceTypes!.find((t) => t.id === ADAHRS));
    expect(store.project.deviceTypes!.at(-1)).toMatchObject({ name: 'ADAHRS', revision: 'B' });
  });
  it('is asked for nothing where no specification is released', () => {
    expect(within(open(installed())).queryByLabelText('Reason for the change')).toBeNull();
  });
});
