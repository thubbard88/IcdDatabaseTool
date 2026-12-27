import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keptDesign } from '../../src/storage/records';
import { Shell } from '../../src/webview/App';
import { lruGuide } from '../../src/webview/lib/addLruSession';
import { pathsTo } from '../../src/webview/lib/connections';
import { editRecords } from '../../src/webview/lib/editRecords';
import { newInstall, reviewInstall, type InstallDraft } from '../../src/webview/lib/installLru';
import { INSTALL_LRU, installGuide } from '../../src/webview/lib/installLruSession';
import { wire } from '../../src/webview/lib/instances/installations';
import { sourcesFor } from '../../src/webview/lib/instances/installed';
import { changeSource, subscribe } from '../../src/webview/lib/instances/subscriptions';
import type { Edited, InstanceDesign } from '../../src/webview/lib/instances/types';
import { inputsOf } from '../../src/webview/lib/instances/values';
import { SourceBar } from '../../src/webview/components/routing/SourceBar';
import { arrivalAt, wiresFor } from '../../src/webview/lib/routeCause';
import { navigate } from '../../src/webview/lib/router';
import { routingIssues } from '../../src/webview/lib/routing';
import { redundantExample } from '../../src/webview/model/sampleRedundant';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import type { Project } from '../../src/webview/model/types';
import { dice } from './fixtures';

/* Issue #265: the lists of sources and readers say which choices can be delivered, by the rule that delivers them. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project, param?: string) => { act(() => navigate('devices', param)); return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const options = (label: string | RegExp) => [...(screen.getByLabelText(label) as HTMLSelectElement).options];
const pick = (label: string | RegExp, text: string) => type(label, options(label).find((o) => o.textContent!.startsWith(text))!.value);
const idOf = (p: Project, name: string) => keptDesign(p).devices.find((x) => x.name === name)!.id;
const made = (p: Project, edit: (d: InstanceDesign) => Edited) => { const { project, result } = editRecords(p, edit); expect(result.problems).toEqual([]); return project; };
const readers = () => within(screen.getByRole('group', { name: 'Received by, AirData_Status from ADC-S' }));
const TICK = 'Wire CAN2 of FCC-1 to CAN-A as well';

/** As far as step 3, with ADC-S on CAN-A. */
const toTraffic = () => {
  pick('Install from', 'ADC-500 air data');
  type('Name', 'ADC-S'); type('What it is', 'Air data computer');
  press('Continue');
  pick('CAN1, CAN', 'CAN-A');
  press('Continue');
};

beforeEach(() => { installGuide.end(); lruGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); installGuide.end(); lruGuide.end(); vi.restoreAllMocks(); });

describe('installing ADC-S on CAN-A in the example', () => {
  it('wires the free port of FCC-1 when it is ticked, says why without it, and the review has no error', () => {
    const p = redundantExample();
    open(p, INSTALL_LRU);
    toTraffic();
    const box = () => readers().getByRole('checkbox', { name: /^FCC-1, Air data 2/ }) as HTMLInputElement;
    expect(box().closest('label')!.textContent).toBe('FCC-1, Air data 2: would arrive at port CAN1, and its port CAN2 is not wired');
    expect(box().closest('details')).toBeNull();
    expect(screen.queryByRole('checkbox', { name: TICK })).toBeNull();
    fireEvent.click(box());
    const tick = screen.getByRole('checkbox', { name: TICK }) as HTMLInputElement;
    expect(tick.checked).toBe(true);
    fireEvent.click(tick);
    expect(readers().getByText(/FCC-1 takes it for Air data 2 at CAN2 only, and it would arrive at CAN1, on CAN-A\. Wire CAN2 of FCC-1 to CAN-A\./)).toBeTruthy();
    fireEvent.click(tick);
    // The same element, so that the keyboard stays where it is.
    expect(screen.getByRole('checkbox', { name: TICK })).toBe(tick);
    expect(box().closest('label')!.textContent).toBe('FCC-1, Air data 2');
    expect(readers().queryByText(/cannot be delivered|reaches no LRU/)).toBeNull();
    press(/^Use 0x\w+ for AirData_Status from ADC-S/);
    press('Continue to review');
    expect(screen.getByText('CAN2 of FCC-1, to CAN-A')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /^Apply with th/ })).toBeNull();
    press('Apply to working copy');
    expect(now.edits).toBe(1);
    const m = keptDesign(now.project).messages.find((x) => x.publisher === idOf(now.project, 'ADC-S'))!;
    expect(pathsTo(now.project, m.id, 'FCC-1').map((x) => x.to.map((e) => `${e.name} ${e.bus}`))).toEqual([['CAN2 CAN-A']]);
    expect(routingIssues(now.project)).toEqual(routingIssues(p));
    press('Undo this LRU');
    expect(now.project).toBe(p);
  });

  it('wires nothing for a reader that is taken out again, and follows ADC-S to another bus', () => {
    const p = redundantExample();
    open(p, INSTALL_LRU);
    toTraffic();
    fireEvent.click(readers().getByRole('checkbox', { name: /^FCC-1, Air data 2/ }));
    const x = installGuide.current()!.draft;
    const port = (d: InstallDraft) => keptDesign(reviewInstall(p, d).candidate).devices.find((y) => y.name === 'FCC-1')!.ports.find((q) => q.portId === 'CAN2')!.bus;
    const can = (name: string) => p.buses.find((b) => b.name === name)!.id;
    expect(port(x)).toBe(can('CAN-A'));
    const output = Object.keys(x.lrus[0].sends)[0];
    expect(port({ ...x, lrus: [{ ...x.lrus[0], sends: { [output]: { ...x.lrus[0].sends[output], readers: [] } } }] })).toBe('');
    // The port follows the receiver to the bus that ADC-S is on.
    expect(port({ ...x, lrus: [{ ...x.lrus[0], wires: { CAN1: can('CAN-B') } }] })).toBe(can('CAN-B'));
  });

  it('leaves out a port that somebody wired in the meantime, and says so', () => {
    const p = redundantExample();
    open(p, INSTALL_LRU);
    toTraffic();
    fireEvent.click(readers().getByRole('checkbox', { name: /^FCC-1, Air data 2/ }));
    // Unticked and ticked again, so that the draft holds the wire itself.
    fireEvent.click(screen.getByRole('checkbox', { name: TICK }));
    fireEvent.click(screen.getByRole('checkbox', { name: TICK }));
    const d = keptDesign(p);
    act(() => now.update(() => made(p, (y) => wire(y, idOf(p, 'FCC-1'), d.devices.find((z) => z.name === 'FCC-1')!.ports.find((q) => q.portId === 'CAN2')!.id, p.buses.find((b) => b.name === 'CAN-C')!.id))));
    press('Check against the project now');
    expect(screen.getByText(/A port of FCC-1 that was to be wired as well is no longer free/)).toBeTruthy();
    expect(installGuide.current()!.draft.also).toEqual({});
    expect(readers().getByRole('checkbox', { name: /^FCC-1, Air data 2/ }).closest('label')!.textContent).toBe('FCC-1, Air data 2: would arrive at port CAN1, and its port CAN2 is wired to CAN-C');
  });
});

describe('Change source', () => {
  it('says the bus and the result with each choice, those that can be delivered first', () => {
    const p = redundantExample();
    open(p, INSTALL_LRU);
    toTraffic();
    press(/^Use 0x\w+ for AirData_Status from ADC-S/);
    press('Continue to review');
    const { evidence } = reviewInstall(p, installGuide.current()!.draft);
    expect(evidence).toBeUndefined();
    press('Apply to working copy');
    act(() => { installGuide.end(); navigate('devices', 'FCC-1'); });
    press('Change source of Air data 1');
    expect(options('Source for Air data 1').map((o) => o.textContent)).toEqual([
      'Choose…', 'ADC-S.AirData_Status 1.2, on CAN-A: can be delivered', 'ADC-C.AirData_Status 1.2, on CAN-B: not on a bus of FCC-1', 'ADC-R.AirData_Status 1.2, on CAN-C: not on a bus of FCC-1',
    ]);
    // What does not arrive cannot be chosen, and why is said under the list (#311).
    expect(options('Source for Air data 1').map((o) => (o as HTMLOptionElement).disabled)).toEqual([false, false, true, true]);
    expect(screen.getByText(/^ADC-C\.AirData_Status 1\.2 cannot be chosen\. FCC-1/)).toBeTruthy();
  });
});

describe('what the lists say', () => {
  it('is what becomes of the choice once it is made, and a wire that is offered brings it there', () => {
    let [arrives, not, wires] = [0, 0, 0];
    for (let seed = 1; seed <= 40; seed++) {
      const r = dice(seed * 4219);
      let p = redundantExample();
      for (let i = 0; i < 6; i++) p = editRecords(p, (d) => { const x = r.pick(d.devices); return wire(d, x.id, r.pick(x.ports).id, r.chance(0.5) ? '' : r.pick(d.buses).id); }).project;
      const d = keptDesign(p);
      for (const x of d.devices) for (const input of inputsOf(d, x.id)) {
        const had = d.subscriptions.find((s) => s.device === x.id && s.input === input.id);
        for (const m of sourcesFor(d, x.id, input.id, had?.id)) {
          const at = `seed ${seed}, ${m.id} at ${x.name} ${input.name}`;
          const said = arrivalAt(p, m.id, x.name!, input);
          const choose = (q: Project) => made(q, (y) => (had ? changeSource(y, had.id, m.id) : subscribe(y, { messageId: m.id, device: x.id, input: input.id })));
          const after = choose(p);
          expect([...new Set(pathsTo(after, m.id, x.name!).map((y) => y.bus))].sort(), at).toEqual([...said.by].sort());
          expect(!said.why, at).toBe(said.by.length > 0);
          const issue = routingIssues(after).find((y) => y.kind === 'undelivered' && y.messageId === m.id && y.about === x.name);
          expect(!!issue, at).toBe(!said.by.length);
          if (said.detail) expect(issue!.detail, at).toBe(said.detail);
          if (said.by.length) arrives += 1; else not += 1;
          for (const w of wiresFor(p, m.id, x.name!, input)) {
            wires += 1;
            expect(pathsTo(choose(made(p, (y) => wire(y, w.device, w.port, w.bus))), m.id, x.name!).length, `${at}: ${w.text}`).toBeGreaterThan(0);
          }
        }
      }
    }
    expect(Math.min(arrives, not, wires)).toBeGreaterThan(10);
  }, 60_000);
});

it('the question on Routing which input reads a message gives the same reason', () => {
  const p = redundantExample();
  const d = keptDesign(p);
  const both = inputsOf(d, idOf(p, 'FCC-1'));
  const m = d.messages.find((x) => x.publisher === idOf(p, 'ADC-L'))!;
  render(<SourceBar step={{ kind: 'choose', inputs: both, far: [both[1].id] }} device="FCC-1" messageId={m.id} message="AirData_Status" label="ADC-L.AirData_Status" whyNot={(i) => arrivalAt(p, m.id, 'FCC-1', i).why} onInput={() => {}} onOwn={() => {}} onCancel={() => {}} />);
  expect(screen.getAllByRole('radio').map((x) => x.closest('label')!.textContent!.trim())).toEqual(['Air data 1', 'Air data 2 (optional) would arrive at port CAN1, and port CAN2 of FCC-1 is not wired']);
});

describe('step 1 of Add LRU', () => {
  it('says what is lost without the interface of the type, and leads to it with what was typed', () => {
    open(redundantExample());
    press('Add LRU');
    type('Name', 'ADC-S');
    expect(screen.queryByText(/sends nothing until/)).toBeNull();
    pick('Hardware it is', 'ADC-500');
    expect(screen.getByText('ADC-500 has the interface ADC-500 air data. Without it this LRU sends nothing until you add messages by hand.')).toBeTruthy();
    press('Install from ADC-500 air data');
    expect(installGuide.current()!.draft).toMatchObject({ revision: newInstall(now.project, { revision: installGuide.current()!.draft.revision }).revision, lrus: [{ name: 'ADC-S' }] });
    expect((screen.getByLabelText('Install from') as HTMLSelectElement).selectedOptions[0].textContent).toContain('ADC-500 air data');
  });
});
