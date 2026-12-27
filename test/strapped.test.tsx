import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOfStored, kept, keptDesign } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { planBetween } from '../src/webview/lib/between/plan';
import { runChecks } from '../src/webview/lib/checks';
import { editRecords } from '../src/webview/lib/editRecords';
import { installProblems, newInstall, reviewInstall, lookUp } from '../src/webview/lib/installLru';
import { edit } from '../src/webview/lib/instances/edit';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { twoPaths } from './lruFirstFixture';

/* Two units of one type, each strapped to an ID of its own (issue #370). */

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const design = (p: Project) => designOfStored(kept(p));
const fccOf = (d: InstanceDesign) => d.interfaces.find((x) => x.revisions[0].name.startsWith('FCC'))!.revisions[0];
/** FCC-A waits for 0x2A8 at Air data L, and ADAHRS-L sends AirData under 0x18F. */
function start(released = false): Project {
  const { project, result } = editRecords(twoPaths(), (d) => edit(d, (next) => {
    const input = fccOf(next).inputs[0];
    input.configurable = ['address'];
    next.devices.find((x) => x.name === 'FCC-A')!.strapped = [{ input: input.id, address: '0x2A8' }];
    if (released) for (const o of [next.interfaces[0], next.definitions[0]]) for (const r of o.revisions) r.state = 'released';
  }));
  expect(result.problems).toEqual([]);
  return project;
}
const wrong = (p: Project) => runChecks(p).findings.filter((f) => /^instance-input:.*\/(revision|wire)$/.test(f.id)).map((f) => f.text);
const wanted = (p: Project) => { const d = keptDesign(p); const id = (n: string) => d.devices.find((x) => x.name === n)!.id; return { d, x: { from: id('ADAHRS-L'), to: [id('FCC-A')], bus: p.buses.find((b) => b.name === 'CAN-A')!.id!, what: { definition: d.definitions[0].revisions[0].id } } }; };

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('a message under the ID of one receiver', () => {
  it.each([[false], [true]])('is sent a second time, and that receiver reads it (released: %s)', (released) => {
    const p = start(released);
    expect(wrong(p)).toEqual([expect.stringContaining('which is strapped to 0x2A8. ID 0x18F, expected 0x2A8.')]);
    const { d, x } = wanted(p);
    const plan = planBetween(p, d, x);
    expect(plan.problems).toEqual([]);
    expect(plan.does).toEqual([
      'ADAHRS-L sends AirData 1.0 a second time on CAN-A, through CAN1, under 0x2A8 for FCC-A.',
      'FCC-A receives it at CAN1, for Air data L, in place of the one it reads now.',
    ]);
    expect(wrong(plan.project)).toEqual([]);
    const after = design(plan.project);
    expect(after.subscriptions).toHaveLength(design(p).subscriptions.length);
    expect(after.realizations.filter((r) => r.frames.some((f) => f.address === '0x2A8'))).toHaveLength(1);
    // The others read what they read before.
    expect(after.subscriptions.filter((s) => s.device !== x.to[0])).toEqual(design(p).subscriptions.filter((s) => s.device !== x.to[0]));
    // Once it is there, there is nothing more to do.
    const again = planBetween(plan.project, keptDesign(plan.project), x);
    expect(again.problems).toEqual([expect.stringMatching(/^FCC-A receives .* already\.$/)]);
  });
  it('goes on a further bus with labels as it is, and to no receiver that waits for another ID', () => {
    const p = start();
    const { d, x } = wanted(p);
    const label = p.buses.find((b) => b.name === 'A429-TX3')!.id!;
    const plan = planBetween(p, d, { ...x, more: [label] });
    expect(plan.problems).toEqual([]);
    expect(plan.design.realizations.filter((r) => r.bus === label).flatMap((r) => r.frames).some((f) => f.address !== undefined)).toBe(false);
    const other = d.devices.find((y) => y.name === 'FCC-B')!.id;
    expect(planBetween(p, d, { ...x, to: [...x.to, other] }).problems).toEqual(['FCC-A and FCC-B do not wait for the same ID. Send it to them one after the other.']);
  });
  it('is offered by the form, and the Needs row says what Checks says', async () => {
    const p = start();
    act(() => navigate('devices', 'FCC-A', { show: 'receives' }));
    render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>);
    const row = () => within(screen.getByRole('table', { name: 'Needs' })).getAllByRole('row').find((r) => r.textContent!.includes('Air data L'))!;
    expect(row().textContent).toContain('but not as expected: ID 0x18F, expected 0x2A8.');
    expect(row().textContent).not.toContain('Delivered on');
    let clicks = 0;
    const click = (name: string) => { clicks++; fireEvent.click(screen.getByRole('button', { name })); };
    click('Receive a new message');
    const form = within(screen.getByRole('region', { name: 'Message between LRUs' }));
    clicks++; fireEvent.change(form.getByLabelText('From LRU'), { target: { value: wanted(p).x.from } });
    if ((form.getByLabelText('Bus') as HTMLSelectElement).value !== wanted(p).x.bus) { clicks++; fireEvent.change(form.getByLabelText('Bus'), { target: { value: wanted(p).x.bus } }); }
    expect((form.getByLabelText('Message') as HTMLSelectElement).value).toBe(wanted(p).x.what.definition);
    expect(form.getByRole('region', { name: 'What follows' }).textContent).toContain('a second time on CAN-A, through CAN1, under 0x2A8 for FCC-A');
    await waitFor(() => expect((form.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled).toBe(false));
    click('Apply');
    expect(wrong(store.project)).toEqual([]);
    expect(clicks).toBeLessThanOrEqual(4);
    act(() => store.undo());
    expect(design(store.project)).toEqual(design(p));
  });
});

describe('the ID of a unit in step 3 of the installation', () => {
  it('is set with the rest, and one that is no ID is refused at its box', () => {
    const p = start();
    const input = fccOf(design(p)).inputs[0];
    const x = newInstall(p, { revision: fccOf(design(p)).id, name: 'FCC-E', title: 'One more' });
    const draft = (address: string) => ({ ...x, lrus: x.lrus.map((l) => ({ ...l, wires: { CAN1: p.buses.find((b) => b.name === 'CAN-A')!.id! }, strapped: { [input.id]: address } })) });
    expect(lookUp(p, x).own!.inputs[0].configurable).toEqual(['address']);
    expect(installProblems(p, draft('0xZZ'))[3]).toMatchObject([{ field: expect.stringContaining('strap-') }]);
    const r = reviewInstall(p, draft('0x2B0'));
    expect(r.blocking).toEqual([]);
    expect(design(r.candidate).devices.find((y) => y.name === 'FCC-E')!.strapped).toEqual([{ input: input.id, address: '0x2B0' }]);
  });
});
