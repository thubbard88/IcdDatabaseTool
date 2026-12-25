import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { publishOnPage, receiverOnPage, setOnPage, valuesOnPage } from '../src/webview/lib/editPlaces';
import { editRecords } from '../src/webview/lib/editRecords';
import { edit } from '../src/webview/lib/instances/edit';
import { publishOutput, setValue } from '../src/webview/lib/instances/installations';
import { stepFor } from '../src/webview/lib/instances/roles';
import type { Edited, InstanceDesign } from '../src/webview/lib/instances/types';
import { receiveRows } from '../src/webview/lib/receives';
import type { ScreenId } from '../src/webview/lib/checks';
import { navigate, type Target } from '../src/webview/lib/router';
import { calledWithSource } from '../src/webview/lib/sources';
import { whyNot } from '../src/webview/lib/subscribeGuard';
import { useInstances } from '../src/webview/model/instances';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { giver, threeAdcs } from './instances/fixtures';
import { withInputs } from './instances/withInputs';
import { inStore } from './instances/withView';
import { twoPaths } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/* Task T14 of issue 307 (#322): each edit that Signals, Messages and Routing offered is offered in exactly one place,
   record by record, and none is out of reach. */

let store: ReturnType<typeof useProject>;
let view: ReturnType<typeof useInstances>;
const Grab = () => { store = useProject(); view = useInstances(); return null; };
const opened = (p: Project) => named(fromFiles(toFiles(p)));
function open(p: Project, at: ScreenId, param?: string, target?: Target) {
  cleanup();
  act(() => navigate(at, param, target));
  render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
}
const click = (role: 'button' | 'link' | 'checkbox', name: string | RegExp) => act(() => { fireEvent.click(screen.getAllByRole(role, { name })[0]); });
const has = (role: 'button' | 'link' | 'checkbox' | 'textbox', name: string | RegExp) => screen.queryAllByRole(role, { name }).length > 0;
const main = () => within(screen.getByRole('main'));

function edited(p: Project, edit: (d: InstanceDesign) => Edited): Project {
  const { project, result } = editRecords(p, edit);
  expect(result.problems).toEqual([]);
  return opened(project);
}

/** The sample, with what only older projects have: a message that nobody sends and one with two senders. */
function older(): Project {
  const p = opened(sampleProject());
  const [first, second] = p.records!.messages;
  const dcu = p.devices.find((x) => x.id === 'DCU')!.uid!;
  return edited(p, (d) => edit(d, (next) => {
    const at = (id: string) => next.messages.findIndex((x) => x.id === id);
    const { publisher: _a, output: _b, ...unsent } = next.messages[at(first.id)];
    next.messages[at(first.id)] = unsent;
    const { publisher, output: _c, ...two } = next.messages[at(second.id)];
    next.messages[at(second.id)] = { ...two, publishersToSettle: [publisher!, dcu] };
    return [];
  }));
}

const PROJECTS: [string, () => Project][] = [['the main sample', () => opened(sampleProject())], ['a project with descriptions', () => opened(twoPaths())], ['an older project without descriptions', older]];

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.location.hash = ''; });

describe.each(PROJECTS)('%s', (_, make) => {
  it('gives each subscription of each LRU to exactly one of Routing and Receives', () => {
    const p = make();
    open(p, 'routing');
    const d = view.design;
    let moved = 0;
    for (const { id, uid } of p.devices) {
      const listed = receiveRows(p, id);
      for (const m of p.messages) {
        const rows = listed.filter((r) => r.message.id === m.id);
        const role = p.roles[m.id]?.[id] ?? '';
        const change = role === 'S' ? '' : 'S';
        // Offered on Receives exactly where the matrix hands it over.
        expect([m.id, id, setOnPage(p, d, m.id, id, change) !== undefined]).toEqual([m.id, id, rows.length > 0]);
        expect([m.id, id, receiverOnPage(p, d, m.id, id)]).toEqual([m.id, id, rows.length > 0]);
        if (!rows.length) continue;
        moved += 1;
        // And nothing that the matrix could have made is refused there.
        if (role !== 'S' && whyNot(p, m.id, id) === undefined && stepFor(d, { messageId: m.id, device: uid! }, 'S').kind !== 'refused') {
          expect([m.id, id, rows.some((r) => !r.reasons.length)]).toEqual([m.id, id, true]);
        }
      }
    }
    expect(moved).toBeGreaterThan(0);
  });

  it('removes a subscription on Receives, and Routing only leads there', () => {
    const p = make();
    const [messageId, receiver] = Object.entries(p.roles).flatMap(([m, row]) => Object.entries(row).filter(([, r]) => r === 'S').map(([x]) => [m, x]))
      .find(([m, x]) => receiveRows(p, x).some((r) => r.message.id === m))!;
    open(p, 'routing', undefined, { message: messageId, device: receiver });
    click('button', /^Edit$/);
    const called = calledWithSource(p, p.messages.find((x) => x.id === messageId)!);
    act(() => { fireEvent.click(within(screen.getByRole('grid')).getByRole('button', { name: new RegExp(`^${receiver} receives ${called}\\b`) })); });
    click('button', /^None$/);
    expect(screen.getByRole('group', { name: 'The role was not set' }).textContent).toContain(`Receivers are chosen on Receives of ${receiver}.`);
    expect(store.dirty).toBe(false);
    click('link', `Open ${receiver} › Receives`);
    expect(screen.getByRole('region', { name: 'Receives' })).toBeTruthy();
    const box = screen.getAllByRole<HTMLInputElement>('checkbox', { name: /^Subscribe to / }).filter((x) => x.checked && !x.disabled);
    expect(box.length).toBeGreaterThan(0);
    click('button', 'Back to Routing');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Routing');
  });

  it('keeps on Messages and Signals what no other place can change', () => {
    const p = make();
    const sent = p.realizations.find((r) => r.frames.some((f) => f.layout) && !r.example)!;
    open(p, 'messages', sent.messageId);
    for (const name of [/^Edit message/, /^Change signals/, /^Delete message/, /^Put on a bus$/, /^Take off /]) expect([String(name), has('button', name)]).toEqual([String(name), true]);
    expect(main().getByText('A frame that exists is changed here, as an LRU description shows it but cannot change it.')).toBeTruthy();
    expect(has('textbox', /^ID on the bus of /)).toBe(true);
    const signal = p.messages.find((m) => m.id === sent.messageId)!.signalIds[0];
    open(p, 'signals');
    expect(has('button', /^Quick add/)).toBe(true);
    open(p, 'signals', signal);
    for (const name of [/^(Edit definition|Replace signal)$/, /^Delete signal$/, /^Change rate step by step$/]) expect([String(name), has('button', name)]).toEqual([String(name), true]);
  });

  it('offers the values of one LRU on its page, where its page has a button for them', () => {
    const p = make();
    open(p, 'routing');
    const d = view.design;
    for (const m of d.messages.filter((x) => x.publisher)) {
      const lru = valuesOnPage(d, m.id);
      const name = p.devices.find((x) => x.uid === m.publisher)!.id;
      open(p, 'devices', name);
      const said = view.design.definitions.flatMap((x) => x.revisions).find((r) => r.id === m.definition)!.name;
      expect([name, said, has('button', `Set values of ${said}`)]).toEqual([name, said, lru !== undefined]);
    }
  });
});

describe('what an older project has and no other place can change', () => {
  it('is set on Routing: the receiver of a message that nobody sends, which Receives does not list', () => {
    const p = older();
    const m = p.messages[0];
    const receiver = Object.entries(p.roles[m.id]).find(([, r]) => r === 'S')![0];
    expect(receiveRows(p, receiver).filter((r) => r.message.id === m.id && !r.subscribed)).toEqual([]);
    const other = p.devices.find((x) => !p.roles[m.id][x.id])!.id;
    open(p, 'routing');
    expect(setOnPage(p, view.design, m.id, other, 'S')).toBeUndefined();
    expect(setOnPage(p, view.design, m.id, other, 'P')).toBeUndefined();
    open(p, 'routing', undefined, { message: m.id, device: other });
    expect(main().getByText(new RegExp(`^Its receiver is chosen here, as no LRU sends`))).toBeTruthy();
  });
});

describe('with descriptions', () => {
  const rows = (p: Project) => { open(p, 'routing'); return view.design; };

  it('publishes an output of the description on the page of the LRU only', () => {
    let p = opened(twoPaths());
    let d = rows(p);
    const lru = (name: string) => d.devices.find((x) => x.name === name)!;
    const output = d.interfaces.flatMap((i) => i.revisions).find((r) => r.name === 'ADAHRS interface')!.outputs[1];
    p = edited(p, (x) => publishOutput(x, lru('ADAHRS-L').id, output.id, giver(900)));
    d = rows(p);
    const m = d.messages.find((x) => x.publisher === lru('ADAHRS-L').id && x.definition === output.definition)!;
    expect(publishOnPage(d, m.id, lru('ADAHRS-C').id)).toBe(true);
    expect(setOnPage(p, d, m.id, 'ADAHRS-C', 'P')).toBe('ADAHRS-C publishes it on its own page, as its description has the output.');
    open(p, 'devices', 'ADAHRS-C');
    expect(has('button', 'Publish Attitude')).toBe(true);
  });

  it('sets an ID that one LRU has of its own on its page, and Messages only shows it', () => {
    let p = opened(twoPaths());
    const d = rows(p);
    const r = d.realizations.find((x) => d.messages.find((m) => m.id === x.messageId)?.publisher === d.devices.find((y) => y.name === 'ADAHRS-L')!.id)!;
    p = edited(p, (x) => setValue(x, r.frames[0].id, 'rate', { rateHz: 25 }));
    open(p, 'messages', r.messageId, { message: r.messageId, realization: r.id, frame: r.frames[0].id });
    expect(has('button', /^Set ID or rate for /)).toBe(false);
    click('button', /^Edit \[?Calibrated Airspeed/);
    click('button', /^Change what is sent on A429-TX3/);
    const rate = screen.getByRole<HTMLInputElement>('textbox', { name: 'Send rate (Hz)' });
    expect([rate.disabled, rate.value]).toEqual([true, '25']);
    click('link', 'on ADAHRS-L');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('ADAHRS-L');
    expect(has('button', /^Set values of /)).toBe(true);
  });

  it('asks on Receives which input reads a message, and stores it', () => {
    const s = withInputs(3);
    const wired = { ...s.d, devices: s.d.devices.map((x) => (x.name !== 'FCC-1' ? x : { ...x, ports: [...x.ports, ...['CAN-B', 'CAN-C'].map((bus, i) => ({ ...x.ports[0], id: `P${i + 2}`, name: `CAN${i + 2}`, bus }))] })) };
    open(inStore(wired), 'devices', 'FCC-1');
    click('checkbox', /^Subscribe to .*ADC-R.* on CAN-C$/);
    act(() => { fireEvent.click(screen.getByRole('radio', { name: /^Air data 3/ })); });
    click('button', /^Assign$/);
    expect(store.edits).toBe(1);
    expect(view.design.subscriptions.find((x) => x.device === s.fccs[0] && x.messageId === s.messages[2])!.input).toBe('ICD-IFC-0600-I3');
    // Saved and opened again, it is still there.
    const next = opened(store.project);
    expect(next.records!.subscriptions.find((x) => x.device === s.fccs[0] && x.messageId === s.messages[2])!.input).toBe('ICD-IFC-0600-I3');
  });

  it('gives a subscription made on Receives to the input that fits', () => {
    const s = withInputs();
    const wired = { ...s.d, devices: s.d.devices.map((x) => (x.name !== 'FCC-1' ? x : { ...x, ports: [...x.ports, { ...x.ports[0], id: 'P3', name: 'CAN3', bus: 'CAN-C' }] })) };
    open(inStore(wired), 'devices', 'FCC-1');
    click('checkbox', /^Subscribe to .*ADC-R.* on CAN-C$/);
    expect(view.design.subscriptions.at(-1)).toMatchObject({ messageId: s.messages[2], device: s.fccs[0], input: 'ICD-IFC-0600-I2' });
  });

  it('leads from a row of the signal catalogue to the sender and its description, and back', () => {
    open(opened(twoPaths()), 'signals');
    expect(has('link', 'Description of ADAHRS-L')).toBe(true);
    click('link', 'ADAHRS-L');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('ADAHRS-L');
    click('button', 'Back to Signal catalogue');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Signal catalogue');
  });

  it('has no page for a value that the interface does not let an LRU set', () => {
    const s = threeAdcs({ released: false, configurable: [] });
    open(inStore(s.d), 'messages', s.messages[0]);
    expect(has('link', /^Set ID or rate on/)).toBe(false);
    expect(has('button', 'Set ID or rate for ADC-L only')).toBe(true);
  });
});
