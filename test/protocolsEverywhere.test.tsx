import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sidebarTree } from '../src/extension/sidebarTree';
import { named, settled } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { applyAssignment, proposeAssignment } from '../src/webview/lib/autoAssign';
import { busBounds } from '../src/webview/lib/busBound';
import { addBus, setBusSetting } from '../src/webview/lib/busEdit';
import { busLoad } from '../src/webview/lib/busLoad';
import { assumptions, runChecks } from '../src/webview/lib/checks';
import { compareDesigns, pendingItems } from '../src/webview/lib/changes';
import { generateHeader } from '../src/webview/lib/codegen';
import { defaultTemplate } from '../src/webview/lib/codeTemplates';
import { setFrameAddress } from '../src/webview/lib/frames';
import { priorityMeaning } from '../src/webview/lib/frameSettings';
import { evaluateRoute } from '../src/webview/lib/interfaces';
import { renderTemplate } from '../src/webview/lib/jinja';
import { carriesChannels, carriesFrames, known, registerProtocol, type ProtocolEntry } from '../src/webview/lib/protocols';
import { bitLayout } from '../src/webview/lib/protocols/read';
import { buildReport } from '../src/webview/lib/report/reportModel';
import { reportPdf } from '../src/webview/lib/report/reportPdf';
import { projectRequirements } from '../src/webview/lib/requirements';
import { SCREENS } from '../src/webview/lib/router';
import { timingPaths, untimed } from '../src/webview/lib/timing';
import { topology } from '../src/webview/lib/topology';
import { NO_FILTER } from '../src/webview/lib/report/scope';
import { candidateOf, framesProblems, withProposals, type Assignment } from '../src/webview/lib/addSignalFrames';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { ADC, FCC, hardware, logical, wired as hook } from './addSignalFixture';
import { setFrame } from './setFrame';
import { format3 } from './folder';
import { asRead } from '../src/storage/records';
import { fromFiles, toFiles, byHand } from './present';

/** A bus of each new protocol, and of a made-up one, taken through the whole program (#46). */

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const open = (hash: string, project: Project) => {
  window.location.hash = hash;
  return render(<ProjectProvider initial={project}><Spy /><Shell /></ProjectProvider>);
};
let undo = () => {};
afterEach(() => { undo(); undo = () => {}; });

const reload = (p: Project) => named(fromFiles(toFiles(p)));
const busOf = (p: Project, name = 'NEW-1') => p.buses.find((b) => b.name === name)!;
const M = 'ICD-MSG-NEW';

/** Two LRUs on the bus, and a message of three numbers and a flag between them. */
function wired(p: Project): Project {
  const at = (id: string, role: 'Transmitter' | 'Receiver') => ({ id, uid: role === 'Receiver' ? 'ICD-DEV-0902' : 'ICD-DEV-0901', code: id, title: id, diagram: { x: 0, y: 0 }, ports: [{ name: 'P1', bus: 'NEW-1', role }], ...(role === 'Receiver' ? { sampling: { method: 'zoh', rateHz: 200 } } : {}) });
  const number = (n: number) => ({ id: `ICD-SIG-9${n}`, name: `[Value ${n}]`, type: 'uint' as const, min: 0, max: 65535, range: '0 to 65535', resolution: '1', rateHz: 50, latencyMs: 60 });
  return {
    ...byHand(p), devices: [...p.devices, at('TX-9', 'Transmitter'), at('RX-9', 'Receiver')],
    signals: [...p.signals, number(1), number(2), number(3), { id: 'ICD-SIG-94', name: '[Flag]', type: 'bool', rateHz: 50, latencyMs: 60 }],
    messages: [...p.messages, { id: M, name: 'New_Message', subsystemId: p.subsystems[0].id, signalIds: ['ICD-SIG-91', 'ICD-SIG-92', 'ICD-SIG-93', 'ICD-SIG-94'], requirements: [] }],
    roles: { ...p.roles, [M]: { 'TX-9': 'P', 'RX-9': 'S' } },
  };
}
const own = (p: Project) => p.realizations.find((r) => r.messageId === M)!;
function assigned(p: Project, address?: string): Project {
  const q = applyAssignment(p, proposeAssignment(p, M));
  return address ? setFrameAddress(q, own(q).frames[0].id, address) : q;
}
const headerFor = (p: Project, bus: string, lang: 'c' | 'cpp') => {
  const header = generateHeader(p, bus, lang, 'values');
  return { header, text: renderTemplate(defaultTemplate(lang).text, { ...header.context }) };
};
const report = (project: Project) => {
  const out = buildReport({ project, scope: { kind: 'message', id: M }, source: { kind: 'working', unsaved: false }, filter: NO_FILTER, breakdown: 'every', now: new Date(0), timeZone: 'UTC' });
  if ('problem' in out) throw new Error(out.problem);
  return out.report;
};

describe.each([
  { protocol: 'CAN FD', address: '0x123', id: '0x123', bytes: 7, shown: '0x123', load: /frames\/s at 500 kbit\/s and 2 Mbit\/s/, noun: 'Frame ID' },
  { protocol: 'FlexRay', address: '12, 0/2, A', id: '12', bytes: 8, shown: '12, 0/2, A', load: /static slots a cycle/, noun: 'Slot, cycle and channel' },
])('a $protocol bus', ({ protocol, address, id, bytes, shown, load, noun }) => {
  it('is created on Buses, and its settings are checked there', () => {
    open('#/buses', sampleProject());
    fireEvent.click(screen.getByRole('button', { name: 'Quick add: basics only' }));
    fireEvent.change(screen.getByLabelText('Protocol'), { target: { value: protocol } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'NEW-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create bus' }));
    expect(busOf(store.project)).toMatchObject({ protocol, draft: true });
    expect(screen.getByRole('heading', { name: 'NEW-1 · settings' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Bit rate'), { target: { value: 'fast' } });
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    expect(busLoad(store.project, busOf(store.project)).text).toBe('Unassessed');
  });
  const made = () => settled(assigned(wired(addBus(sampleProject(), 'NEW-1', protocol)), address));
  it('is saved and read again without a change', () => {
    const p = made();
    expect(reload(p)).toEqual({ ...p, committed: reload(p).committed });
    expect(pendingItems(reload(p)).length).toBeGreaterThan(0);
  });
  it('carries a proposed realization, counted in load, delay and Checks', () => {
    const p = made();
    const [f] = own(p).frames;
    expect(own(p).frames).toHaveLength(1);
    expect(f).toMatchObject({ address: shown, payloadBytes: bytes });
    const l = busLoad(p, busOf(p));
    expect(l.pct).toBeGreaterThan(0);
    expect(l.understated).toBeUndefined();
    expect(l.detail).toMatch(load);
    expect(busBounds(p, busOf(p)).get(f.id)!.status).toBe('bounded');
    const paths = timingPaths(p).filter((t) => t.message.id === M);
    expect(paths).toHaveLength(4);
    expect(paths.every((t) => t.bound.status === 'bounded' && !t.late && t.frameMs > 0)).toBe(true);
    const checks = runChecks(p);
    expect(checks.findings.filter((x) => x.item.includes(own(p).id) || x.item === 'NEW-1')).toEqual([]);
    expect(checks.unassessed.filter((x) => x.item.includes('NEW-1'))).toEqual([]);
    expect(assumptions(p).some((x) => x.startsWith(protocol))).toBe(true);
    expect(evaluateRoute(p, M, 'RX-9').status).toBe('Realized');
    expect(report(p).tally).toMatchObject({ paths: 4, bounded: 4 });
    expect(reportPdf(report(p)).length).toBeGreaterThan(1000);
  });
  it('is judged: a frame too long, an ID that cannot be used and one used twice are errors', () => {
    const p = made();
    const [f] = own(p).frames;
    const texts = (q: Project) => runChecks(q).findings.filter((x) => x.level === 'Error').map((x) => x.text).join(' ');
    expect(texts(setFrame(p, f.id, { payloadBytes: 65 }))).toMatch(/carries at most/);
    expect(texts(setFrameAddress(p, f.id, 'nonsense'))).toMatch(/nonsense/);
    const twice = { ...p, realizations: p.realizations.map((r) => (r === own(p) ? { ...r, frames: [f, { ...f, id: 'TWIN', label: 'Twin', code: { name: 'Twin', bytes } }] } : r)) };
    expect(texts(twice)).toMatch(/already used by/);
  });
  it('is declared in the generated header', () => {
    const p = made();
    for (const lang of ['c', 'cpp'] as const) {
      const { header, text } = headerFor(p, 'NEW-1', lang);
      expect(header.definitions.map((d) => [d.state, d.notes])).toEqual([['included', []]]);
      expect(text).toMatch(lang === 'c' ? `New_Message`.toUpperCase() + `_ID ${id}u` : `kId = ${id};`);
      if (shown !== id) expect(text).toContain(shown);
    }
  });
  it('is drawn on Messages, and every screen shows it without an error', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const p = made();
    const { unmount } = open(`#/messages/${M}`, p);
    expect(document.body.textContent).toContain('Payload map');
    const facts = within(document.querySelector<HTMLElement>('.frame-head')!);
    expect(facts.getByText(noun).nextSibling!.textContent).toBe(shown);
    unmount();
    for (const s of SCREENS) {
      const { container, unmount: close } = open(`#/${s.id}${s.id === 'buses' ? '/NEW-1' : ''}`, p);
      expect(container.textContent).not.toMatch(/undefined|NaN/);
      close();
    }
    expect(errors.mock.calls).toEqual([]);
    errors.mockRestore();
    expect(sidebarTree(p).find((n) => n.id === 'physical')!.children!().find((n) => n.label === 'Buses')!.children!().some((n) => n.label === 'NEW-1')).toBe(true);
    expect(topology(p).lines.some((x) => x.bus === 'NEW-1')).toBe(true);
    expect(projectRequirements(p).some((r) => r.text.includes('NEW-1'))).toBe(true);
    expect(priorityMeaning(busOf(p), own(p).frames[0])).toContain(protocol);
  });
});

describe('Add Signal on the new protocols', () => {
  it.each([
    ['CAN FD', { protocol: 'CAN', variant: 'CAN 2.0B, CAN FD', rates: [500_000] }, '0x190', '9', '12', /not a CAN FD length/],
    ['FlexRay', { protocol: 'FlexRay', variant: undefined, rates: [10_000_000] }, '7, 0/1, A', '3', '4', /not a whole number of two-byte words/],
  ])('%s: ports fit, the frame is checked, and it is applied', (protocol, port, address, odd, even, why) => {
    const type = (t: typeof ADC) => ({ ...t, ports: t.ports.map((x) => (x.id === 'CAN2' ? { ...x, ...port } : x)) });
    const all = ['ADC-1', 'FCC-A', 'FCC-B'];
    const bare = hardware({ without: all, adc: type(ADC), fcc: type(FCC) });
    let p = addBus({ ...bare, buses: bare.buses.filter((b) => b.name !== 'CAN-B') }, 'CAN-B', protocol);
    for (const d of all) p = hook(p, d, 'CAN2', 'CAN-B');
    const d = withProposals(p, { ...logical(p), routes: { 'FCC-A': ['CAN-B'], 'FCC-B': ['CAN-B'] } });
    const at = (change: Partial<Assignment>) => ({ ...d, assignments: { ...d.assignments, 'CAN-B': { ...d.assignments['CAN-B'], ...change } } });
    const texts = (x: typeof d) => framesProblems(p, x).map((y) => y.text).join(' ');
    expect(texts(d)).toMatch(/^No (frame ID|slot) has been chosen\.$/);
    expect(texts(at({ address, payloadBytes: odd }))).toMatch(why);
    expect(texts(at({ address, payloadBytes: even }))).toBe('');
    const next = candidateOf(p, at({ address, payloadBytes: even }));
    const [f] = next.realizations.find((r) => r.bus === 'CAN-B')!.frames;
    expect(f).toMatchObject({ address, payloadBytes: Number(even), layout: { byteOrder: 'little' } });
    expect(busBounds(next, busOf(next, 'CAN-B')).get(f.id)!.status).toBe('bounded');
  });
});

describe('a made-up protocol, added to the registry and nowhere else', () => {
  const help = { text: 'A made-up setting.', affects: [], changes: 'Nothing.' };
  /** What anybody has said about it. The rest is left out, and has to come back as not assessed. */
  const madeUp: ProtocolEntry = {
    name: 'Made-up bus', carries: 'frames',
    defaults: { prefix: 'MU-', bitRate: 1_000_000, loadLimitPct: 50, color: '#8fd6e8', fill: '#1f3a42', rateLabel: 'Speed', settings: [{ label: 'Speed', initial: '1 Mbit/s', help }, { label: 'Load limit', initial: '50%', help }] },
    payload: { limit: () => known({ bytes: 20, why: 'a made-up frame' }) },
    wire: (bus, f) => known([{ what: 'All of it', bits: 100 + 8 * (f.payloadBytes ?? 0), bitRate: bus.bitRate }]),
    packing: { style: 'bits' }, drawing: { layout: bitLayout },
  };
  const everywhere = (p: Project) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const hash of [...SCREENS.map((s) => `#/${s.id}`), '#/buses/NEW-1', `#/messages/${M}`]) {
      const { container, unmount } = open(hash, p);
      expect(container.textContent, hash).not.toMatch(/undefined|NaN/);
      unmount();
    }
    expect(errors.mock.calls).toEqual([]);
    errors.mockRestore();
    projectRequirements(p); topology(p); sidebarTree(p); assumptions(p); reportPdf(report(p));
  };

  it('is offered, loads, and gets load, packing and payload from its entry', () => {
    undo = registerProtocol(madeUp);
    open('#/buses', sampleProject());
    fireEvent.click(screen.getByRole('button', { name: 'Quick add: basics only' }));
    fireEvent.change(screen.getByLabelText('Protocol'), { target: { value: 'Made-up bus' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'NEW-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create bus' }));
    const p = settled(assigned(wired(reload(store.project)), '0x1'));
    expect(reload(p)).toEqual({ ...p, committed: reload(p).committed });
    expect(own(p).frames[0].payloadBytes).toBe(7);
    // 156 bits, 50 times a second, at 1 Mbit/s.
    expect(busLoad(p, busOf(p)).pct).toBeCloseTo(0.78);
    expect(runChecks(setFrame(p, own(p).frames[0].id, { payloadBytes: 21 })).findings.some((x) => /a made-up frame carries at most 20/.test(x.text))).toBe(true);
  });
  it('says of every other rule that it is not assessed', () => {
    undo = registerProtocol(madeUp);
    const p = assigned(wired(addBus(sampleProject(), 'NEW-1', 'Made-up bus')), '0x1');
    const [f] = own(p).frames;
    expect(busBounds(p, busOf(p)).get(f.id)).toEqual({ status: 'unknown', reason: expect.stringMatching(/order.*Made-up bus/) });
    expect(timingPaths(p).filter((t) => t.message.id === M)).toEqual([]);
    expect(untimed(p).filter((x) => x.realization === own(p)).map((x) => x.reason)[0]).toMatch(/Made-up bus/);
    const checks = runChecks(p);
    const about = checks.unassessed.filter((x) => /Made-up bus/.test(x.text)).map((x) => x.text).join(' ');
    expect(about).toMatch(/IDs of its frames are not checked/);
    expect(about).toMatch(/delay .* is not checked/);
    expect(checks.passing).not.toContain('Every frame ID set is valid and used once');
    // Nobody checked the ID, so it is not declared.
    expect(headerFor(p, 'NEW-1', 'c').header.definitions[0]).toMatchObject({ state: 'blocked', notes: [expect.stringMatching(/addressed on Made-up bus/)] });
    everywhere(p);
  });
  it('known by name only, still opens, saves and shows, with nothing passed off as checked', () => {
    undo = registerProtocol({ name: 'Made-up bus' });
    const base = addBus(sampleProject(), 'NEW-1', 'CAN');
    const p = settled(wired({ ...base, buses: base.buses.map((b) => (b.name === 'NEW-1' ? { ...b, protocol: 'Made-up bus', kind: 'Made-up bus' } : b)) }));
    const plan = proposeAssignment(p, M);
    expect(plan.realizations).toEqual([]);
    expect(plan.empty).toMatch(/cannot be proposed for NEW-1.*Made-up bus/);
    const q: Project = { ...p, realizations: [...p.realizations, { id: 'ICD-PHY-9', messageId: M, bus: 'NEW-1', title: 'By hand', frames: [{ id: 'ICD-PHY-9-F1', rateHz: 50, payloadBytes: 8, address: '1' }] }] };
    expect(reload(q)).toEqual({ ...q, committed: reload(q).committed });
    expect(busLoad(q, busOf(q)).text).toBe('Unassessed');
    const { passing, unassessed } = runChecks(q);
    const about = unassessed.map((x) => x.text).filter((x) => x.includes('Made-up bus')).join(' ');
    for (const what of [/load is not judged/, /payload of its frames is not checked/, /IDs of its frames are not checked/, /delay .* is not checked/]) expect(about).toMatch(what);
    for (const rule of ['Every bus is under its load limit', 'Every frame and field fits its payload', 'Every frame ID set is valid and used once', 'Every signal with an end-to-end limit is proven to arrive in time']) expect(passing).not.toContain(rule);
    everywhere(q);
  });
  // Refused until #80, which asks that such a project still opens and loses nothing.
  it('is an unknown type once nobody registers it, and is kept as it was', () => {
    undo = registerProtocol(madeUp);
    const files = toFiles(addBus(sampleProject(), 'NEW-1', 'Made-up bus'));
    undo(); undo = () => {};
    const p = named(fromFiles(files));
    expect(toFiles(p)['buses.json']).toBe(files['buses.json']);
    expect(runChecks(p).findings.find((x) => x.item === 'NEW-1')).toMatchObject({ level: 'Error', text: expect.stringMatching(/Has the bus type Made-up bus, which this project does not define/) });
    expect(busLoad(p, busOf(p)).unassessed).toMatch(/Made-up bus is an unknown bus type/);
  });
});

describe('folders from before CAN FD was a protocol', () => {
  /** CAN-A as such a folder has it, in the design being worked on, the committed one and a baseline. */
  const old = () => {
    const p = structuredClone(sampleProject());
    const fd = <T extends { buses: Project['buses'] }>(d: T): T => ({ ...d, buses: d.buses.map((b) => (b.name === 'CAN-A' ? { ...b, settings: b.settings.map(([l, v]): [string, string] => [l, l === 'Variant' ? 'CAN FD' : v]) } : b)) });
    const q = fd(p);
    const committed = fd(asRead(reload(p).committed!));
    return { ...q, committed, baselines: [{ ...p.baselines[0], label: 'OLD', snapshot: structuredClone(committed) }, ...p.baselines] } as Project;
  };
  const upgraded = () => named(fromFiles(format3(old())));
  it('open with a CAN FD bus, nothing pending and nothing lost', () => {
    const was = old();
    const now = upgraded();
    const bus = busOf(now, 'CAN-A');
    expect(bus.protocol).toBe('CAN FD');
    const { protocol: _p, settings: _s, kind: _k, ...rest } = busOf(was, 'CAN-A');
    expect(bus).toMatchObject(rest);
    for (const [l, v] of busOf(was, 'CAN-A').settings) if (l !== 'Variant') expect(bus.settings).toContainEqual([l, v]);
    expect({ ...now, buses: [], committed: undefined }).toEqual({ ...was, buses: [], committed: undefined });
    expect(pendingItems(now)).toEqual(pendingItems(was));
    expect(reload(now)).toEqual(now);
  });
  it('keep their baselines as released, and compare with them without a change nobody made', () => {
    const now = upgraded();
    const kept = now.baselines.find((b) => b.label === 'OLD')!.snapshot!;
    expect(busOf(kept as Project, 'CAN-A')).toMatchObject({ protocol: 'CAN' });
    expect(compareDesigns(kept, now.committed!)).toEqual([]);
  });
  it('say that the data bit rate is missing, and work once it is there', () => {
    const now = upgraded();
    expect(runChecks(now).unassessed.some((x) => /Data bit rate of CAN-A is not set/.test(x.text))).toBe(true);
    expect(busLoad(setBusSetting(now, 'CAN-A', 'Data bit rate', '2 Mbit/s'), busOf(setBusSetting(now, 'CAN-A', 'Data bit rate', '2 Mbit/s'), 'CAN-A')).pct).toBeGreaterThan(0);
  });
});

it('the entry for analog links carries channels and no frames', () => {
  const link = { name: 'NEW-1', id: 'ICD-BUS-9', protocol: 'Analog', kind: 'Analog, voltage', settings: [], color: '#c9b79c', fill: '#1f2126', diagram: { kind: 'link', route: 'straight' } } as Project['buses'][number];
  const p = reload({ ...sampleProject(), buses: [...sampleProject().buses, link] });
  expect([carriesFrames(link), carriesChannels(link)]).toEqual([false, true]);
  expect(busOf(p)).toEqual({ ...link, code: 'NEW-1' });
  expect(busLoad(p, link).unassessed).toBeUndefined();
  expect(runChecks(p).unassessed.filter((x) => x.item === 'NEW-1')).toEqual([]);
});
