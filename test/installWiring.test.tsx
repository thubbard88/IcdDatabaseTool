// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { designOfStored, kept, withDesign } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { Readers } from '../src/webview/components/installLru/TrafficStep';
import { busGuide } from '../src/webview/lib/addBusSession';
import { connected, newBus } from '../src/webview/lib/addBus';
import { addBus } from '../src/webview/lib/busEdit';
import { alike, another, installProblems, lookUp, newInstall, portsUsed, readersFor, rebaseInstall, reviewInstall, ruledOut, sentBy, wiringOf, withNewBus, withPort, type InstallDraft } from '../src/webview/lib/installLru';
import { typeEvidence } from '../src/webview/lib/guided/hardware';
import { installGuide } from '../src/webview/lib/installLruSession';
import { removeDevice, wire } from '../src/webview/lib/instances/installations';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { PortType, Project } from '../src/webview/model/types';
import { done } from './instances/fixtures';
import { ADAHRS, installed } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

const saved = (p: Project) => named(fromFiles(toFiles(p)));

/** Four FCCs that wait for air data, no ADAHRS and no bus. `second` gives the ADAHRS a CAN2 that its messages may go through as well as CAN1. */
function alone({ second = false, change = (x: PortType) => x }: { second?: boolean; change?: (x: PortType) => PortType } = {}): Project {
  const p = installed();
  let d = designOfStored(kept(p));
  for (const x of d.devices.filter((y) => y.name!.startsWith('ADAHRS'))) d = done(removeDevice(d, x.id));
  for (const x of d.devices) for (const port of x.ports) d = done(wire(d, x.id, port.id, ''));
  return saved(withDesign(p, {
    ...d, buses: [], connectors: [],
    deviceTypes: d.deviceTypes!.map((t) => (t.id === ADAHRS ? { ...t, ports: [...t.ports.map(change), ...(second ? [{ ...t.ports[2], id: 'CAN2' }] : [])] } : t)),
    interfaces: d.interfaces.map((x, i) => (i || !second ? x : { ...x, revisions: x.revisions.map((r) => ({ ...r, outputs: r.outputs.map((o) => ({ ...o, ports: [...o.ports, 'CAN2'] })) })) })),
  }));
}
const port = (p: Project, id: string) => p.deviceTypes!.find((t) => t.id === ADAHRS)!.ports.find((q) => q.id === id)!;
const draftOf = (p: Project) => newInstall(p, { revision: designOfStored(kept(p)).interfaces[0].revisions[0].id, name: 'ADAHRS-L', title: 'Air data' });
const onNew = (p: Project, x: InstallDraft, id: string, lru = 0) => withNewBus(lookUp(p, x), x, x.lrus[lru].id, port(p, id));
const wired = (x: InstallDraft, wires: Record<string, string>): InstallDraft => ({ ...x, lrus: x.lrus.map((l) => ({ ...l, wires })) });

describe('two ports of one protocol that a message may go through', () => {
  it('sends once on one bus, and the port can be changed', () => {
    const p = alone({ second: true });
    let x = onNew(p, draftOf(p), 'CAN1');
    const bus = x.lrus[0].wires.CAN1;
    x = wired(x, { CAN1: bus, CAN2: bus });
    const at = lookUp(p, x);
    const output = at.own!.outputs[0];
    expect(portsUsed(at, x.lrus[0], output)).toEqual(['CAN1']);
    expect(withPort(at, x.lrus[0], output, 'CAN2', true)).toEqual(['CAN2']);
    expect(withPort(at, x.lrus[0], output, 'CAN1', false)).toEqual([]);
    expect(reviewInstall(p, x).candidate.realizations).toHaveLength(1);
  });
  it('sends on each of two buses', () => {
    const p = alone({ second: true });
    const x = onNew(p, onNew(p, draftOf(p), 'CAN1'), 'CAN2');
    expect(sentBy(lookUp(p, x), x).map((s) => [s.port, s.bus.name])).toEqual([['CAN1', 'CAN-A'], ['CAN2', 'CAN-B']]);
    expect(reviewInstall(p, x).candidate.realizations.map((r) => r.bus)).toEqual(['CAN-A', 'CAN-B']);
  });
  it('offers it once in the bus wizard, and only for the ports that it wires', () => {
    const p = alone({ second: true });
    const q = saved(reviewInstall(p, draftOf(p)).candidate);
    const both = connected(q, newBus(q, { protocol: 'CAN', wires: [{ device: 'ADAHRS-L', port: 'CAN1' }, { device: 'ADAHRS-L', port: 'CAN2' }] }));
    expect(both.offers.map((o) => o.text)).toEqual(['ADAHRS-L CAN1 is described with 1 frame of AirData']);
    expect(both.project.realizations).toHaveLength(1);
  });
});

describe('a new bus for a port', () => {
  const made = (x: InstallDraft) => { const e = x.staged![0]; return e.kind === 'bus' ? [e.protocol, Object.values(e.settings)[0]] : []; };
  it.each([
    ['CAN FD', undefined, undefined, 'CAN FD', '500 kbit/s'], ['CAN', 'CAN FD', undefined, 'CAN FD', '500 kbit/s'], ['CAN', undefined, [250_000], 'CAN', '250 kbit/s'],
    ['Ethernet', undefined, undefined, 'Ethernet', '100BASE-TX'], ['RS-422', undefined, undefined, 'RS-422', '115200'], ['FlexRay', undefined, undefined, 'FlexRay', '10 Mbit/s'],
    ['FlexRay', undefined, [1_000_000, 5_000_000], 'FlexRay', '5 Mbit/s'], ['ARINC 429', undefined, [12_500], 'ARINC 429', 'Low, 12.5 kbit/s'],
  ])('fits a %s port, variant %s, rates %s', (protocol, variant, rates, bus, rate) => {
    const p = alone({ change: (t) => (t.id === 'CAN1' ? { id: 'CAN1', protocol, ...(variant ? { variant } : {}), ...(rates ? { rates } : {}) } : t) });
    const x = onNew(p, draftOf(p), 'CAN1');
    expect(made(x)).toEqual([bus, rate]);
    expect(installProblems(p, x)[2]).toEqual([]);
  });
  it.each(['Analog', 'Discrete'])('is not offered for %s, whose ports go on no bus', (protocol) => {
    const p = alone({ change: (t) => (t.id === 'CAN1' ? { id: 'CAN1', protocol } : t) });
    const x = draftOf(p);
    expect(wiringOf(lookUp(p, x), x, x.lrus[0]).map((w) => w.port.id)).not.toContain('CAN1');
  });
  it('takes a second LRU of the draft, and both send there', () => {
    const p = alone();
    let x = another(p, draftOf(p));
    x = { ...x, lrus: x.lrus.map((l, i) => ({ ...l, name: `ADAHRS-${i + 1}` })) };
    x = onNew(p, x, 'CAN1');
    x = wired(x, { CAN1: x.lrus[0].wires.CAN1 });
    const r = reviewInstall(p, x);
    expect(r.blocking).toEqual([]);
    expect(r.candidate.buses.map((b) => b.name)).toEqual(['CAN-A']);
    expect(r.candidate.realizations.map((y) => y.bus)).toEqual(['CAN-A', 'CAN-A']);
  });
});

describe('a draft with a new bus, when the project changes', () => {
  const reader = (p: Project, x: InstallDraft) => { const at = lookUp(p, x); return readersFor(at, x, sentBy(at, x), x.lrus[0], at.own!.outputs[0])[0]; };
  const drafted = (p: Project) => {
    const x = onNew(p, draftOf(p), 'CAN1');
    const at = lookUp(p, x);
    const { key } = reader(p, x);
    return { ...x, lrus: [{ ...x.lrus[0], sends: { [at.own!.outputs[0].id]: { addresses: {}, readers: [key] } } }] };
  };
  it('gives the bus another name when that is taken, and keeps the port and the receiver on it', () => {
    const p = alone();
    const x = drafted(p);
    const live = addBus(p, 'can-a', 'CAN');
    const { draft, notes } = rebaseInstall(live, x);
    expect(notes).toContain('The name CAN-A was taken in the meantime. The new bus is now called CAN-B.');
    expect(notes.join()).not.toMatch(/left out/);
    const r = reviewInstall(live, draft);
    expect(r.blocking).toEqual([]);
    expect(r.candidate.realizations.map((y) => y.bus)).toEqual(['CAN-B']);
    expect(r.candidate.devices.find((d) => d.id === 'FCC-A')!.ports.find((q) => q.name === 'CAN1')!.bus).toBe('CAN-B');
  });
  it('gives the bus another ID when that is taken, with what was said of a receiver\'s port', () => {
    const p = alone();
    const x = drafted(p);
    const old = x.lrus[0].wires.CAN1;
    const [wireIt] = reader(p, x).wires;
    const said = { ...x, also: { [`${wireIt.device} ${wireIt.port}`]: `!${old}` } };
    const { draft } = rebaseInstall(addBus(p, 'OTHER', 'CAN', old), said);
    const now = draft.lrus[0].wires.CAN1;
    expect(now).not.toBe(old);
    expect(Object.values(draft.also!)).toEqual([`!${now}`]);
  });
});

describe('buses ruled out', () => {
  it('makes one line of the ports and buses with the same reason', () => {
    const p0 = alone();
    const p = saved(['X1', 'X2', 'X3'].reduce((q, name) => addBus(q, name, 'CAN FD'), p0));
    const x = draftOf(p);
    const at = lookUp(p, x);
    expect(ruledOut(at, wiringOf(at, x, x.lrus[0]))).toEqual([{ ports: ['CAN1'], buses: ['X1', 'X2', 'X3'], why: 'CAN FD, the port is CAN' }]);
    const taken = installed();
    const y = { ...draftOf(taken), lrus: draftOf(taken).lrus.map((l) => ({ ...l, name: 'ADAHRS-X' })) };
    const there = lookUp(taken, y);
    expect(ruledOut(there, wiringOf(there, y, y.lrus[0]))).toEqual([{ ports: ['A429-TX1', 'A429-TX2'], buses: ['A429-TX3', 'A429-TX4', 'A429-TX5'], why: 'another LRU transmits there already' }]);
  });
});

describe('on screen', () => {
  let store: ReturnType<typeof useProject>;
  function Spy() { store = useProject(); return null; }
  beforeEach(() => { installGuide.end(); busGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
  afterEach(() => { cleanup(); installGuide.end(); busGuide.end(); vi.restoreAllMocks(); });
  const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
  const choose = (label: string, text: string) => {
    const select = screen.getByLabelText(label) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: [...select.options].find((o) => o.textContent === text)!.value } });
  };
  const start = (p: Project) => {
    act(() => navigate('descriptions', undefined, { type: ADAHRS }));
    const view = render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>);
    press('Install it');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'ADAHRS-L' } });
    fireEvent.change(screen.getByLabelText('What it is'), { target: { value: 'Air data' } });
    press('Continue');
    return view;
  };
  const readers = () => within(screen.getByRole('group', { name: 'Received by, AirData from ADAHRS-L' }));
  const apply = () => {
    press('Continue to review');
    const accept = screen.queryByRole('checkbox', { name: /^Apply with th/ });
    if (accept) fireEvent.click(accept);
    press('Apply to working copy');
  };

  it('keeps the port on a new bus while its name is empty', () => {
    start(alone());
    choose('CAN1, CAN', 'New bus for this port');
    const { value } = screen.getByLabelText('CAN1, CAN') as HTMLSelectElement;
    fireEvent.change(screen.getByLabelText(/^Name of the new CAN bus/), { target: { value: '' } });
    expect((screen.getByLabelText('CAN1, CAN') as HTMLSelectElement).value).toBe(value);
    expect(screen.getByText('500 kbit/s')).toBeTruthy();
  });

  it('takes the same input of the other LRUs of a kind in one click, each ticked', () => {
    start(alone());
    choose('CAN1, CAN', 'New bus for this port');
    press('Continue');
    expect(screen.queryByRole('button', { name: /^Also / })).toBeNull();
    fireEvent.click(readers().getByRole('checkbox', { name: /^FCC-B, Air data L/ }));
    press('Also Air data L of FCC-A, FCC-C and FCC-D');
    expect(readers().getAllByRole('checkbox', { name: /, Air data L/ }).every((x) => (x as HTMLInputElement).checked)).toBe(true);
    expect(readers().getAllByRole('checkbox', { name: /, Air data [CR]/ }).some((x) => (x as HTMLInputElement).checked)).toBe(false);
    expect(readers().getAllByRole('checkbox', { name: /^Wire CAN1 of FCC-/ })).toHaveLength(4);
    expect(screen.queryByRole('button', { name: /^Also / })).toBeNull();
  });

  it('says in one line why no port can be added, and what to do', () => {
    start(alone());
    choose('CAN1, CAN', 'New bus for this port');
    press('Continue');
    fireEvent.click(readers().getByRole('checkbox', { name: /^FCC-A, Air data C/ }));
    expect(screen.queryByRole('button', { name: 'Add a port to FCC-A' })).toBeNull();
    expect(readers().getByText('FCC-A has no free port for CAN-A. Air data C arrives at RX2 only, and RX2 is ARINC 429. To let it arrive elsewhere, change its ports under Needs in the description.')).toBeTruthy();
  });

  it('goes on after a restart, with the new bus and one Undo', () => {
    const p = alone();
    start(p);
    choose('CAN1, CAN', 'New bus for this port');
    press('Continue');
    fireEvent.click(readers().getByRole('checkbox', { name: /^FCC-A, Air data L/ }));
    const s = installGuide.current()!;
    const text = JSON.parse(JSON.stringify(installGuide.kept(s)));
    act(() => installGuide.end());
    act(() => { expect(installGuide.restore(text, store.project, { opening: store.opening, folder: s.folder })).toBe(true); });
    expect((readers().getByRole('checkbox', { name: /^Wire CAN1 of FCC-A/ }) as HTMLInputElement).checked).toBe(true);
    apply();
    expect(store.edits).toBe(1);
    expect(store.project.buses.map((b) => b.name)).toEqual(['CAN-A']);
    act(() => store.undo());
    expect(store.project).toBe(p);
  });

  it('is checked again after the project changed, and applies with the bus renamed', () => {
    start(alone());
    choose('CAN1, CAN', 'New bus for this port');
    press('Continue');
    act(() => store.update((p) => addBus(p, 'CAN-A', 'CAN')));
    press('Check against the project now');
    expect(screen.getByText(/The new bus is now called CAN-B\.$/)).toBeTruthy();
    press('Back');
    press('Continue');
    apply();
    expect(store.project.buses.map((b) => b.name)).toEqual(['CAN-A', 'CAN-B']);
    expect(store.project.realizations.map((r) => r.bus)).toEqual(['CAN-B']);
  });

  it('asks in the place of the buttons before a draft is given up', () => {
    start(alone());
    press('Cancel draft');
    const question = screen.getByRole('alertdialog', { name: 'Discard the draft' });
    expect(question.className).toBe('as-bar');
    expect(document.querySelectorAll('.as-bar')).toHaveLength(1);
    fireEvent.keyDown(question, { key: 'Escape' });
    expect(installGuide.current()).toBeTruthy();
    press('Cancel draft');
    press('Discard the draft');
    expect(installGuide.current()).toBeUndefined();
  });
});

it('offers no more LRUs where one of them is chosen at another input', () => {
  const c = (device: string, input: string) => ({ key: `${device} ${input}`, label: '', reached: true, place: 'reached' as const, text: '', wires: [], reader: { lru: device, input } });
  const all = ['A', 'B', 'C'].flatMap((x) => [c(x, 'I1'), c(x, 'I2')]);
  expect(alike(all, ['A I1'])).toEqual([{ input: 'I1', keys: ['B I1', 'C I1'], lrus: ['B', 'C'] }]);
  expect(alike(all, ['A I1', 'B I2'])).toEqual([]);
  expect(alike(all, [])).toEqual([]);
});

describe('a port added to a receiver in the draft, when the project changes', () => {
  const FCC = 'ICD-LRU-0002';
  const typeOfFcc = (p: Project) => p.deviceTypes!.find((t) => t.id === FCC)!;
  const nine: PortType = { id: 'CAN9', protocol: 'CAN', direction: 'Receive' };
  /** The FCC takes air data at any port, and has none for CAN. */
  const noCan = () => {
    const p = alone();
    const d = designOfStored(kept(p));
    return saved(withDesign(p, {
      ...d, deviceTypes: d.deviceTypes!.map((t) => (t.id === FCC ? { ...t, ports: t.ports.filter((q) => q.id !== 'CAN1') } : t)),
      devices: d.devices.map((x) => ({ ...x, ports: x.ports.filter((q) => q.portId !== 'CAN1') })),
      interfaces: d.interfaces.map((x, i) => (i ? { ...x, revisions: x.revisions.map((r) => ({ ...r, inputs: r.inputs.map((input) => ({ ...input, ports: [] })) })) } : x)),
    }));
  };
  const withPortAdded = (p: Project): InstallDraft => {
    let x = onNew(p, draftOf(p), 'CAN1');
    const at = lookUp(p, x);
    const [first] = readersFor(at, x, sentBy(at, x), x.lrus[0], at.own!.outputs[0]);
    x = { ...x, lrus: [{ ...x.lrus[0], sends: { [at.own!.outputs[0].id]: { addresses: {}, readers: [first.key] } } }] };
    const type = { ...typeOfFcc(p), ports: [...typeOfFcc(p).ports, nine] };
    return { ...x, staged: [...x.staged!, { kind: 'type', type, accepted: typeEvidence(p, type) }] };
  };
  const ports = (p: Project, id: string) => p.devices.find((d) => d.id === id)!.ports.map((q) => `${q.portId} ${q.bus}`);

  it('is wired on the receiver, and the other LRUs of the type stay as they are', () => {
    const p = noCan();
    const r = reviewInstall(p, withPortAdded(p));
    expect(r.blocking).toEqual([]);
    expect(ports(r.candidate, 'FCC-A')).toContain('CAN9 CAN-A');
    for (const id of ['FCC-B', 'FCC-C', 'FCC-D']) expect(ports(r.candidate, id)).toEqual(ports(p, id));
  });
  it('is kept when something else changed', () => {
    const p = noCan();
    const live = addBus(p, 'OTHER', 'CAN');
    const { draft, notes } = rebaseInstall(live, withPortAdded(p));
    expect(notes.join()).not.toMatch(/left out/);
    expect(ports(reviewInstall(live, draft).candidate, 'FCC-A')).toContain('CAN9 CAN-A');
  });
  it('does not take away a port that the type got in the meantime', () => {
    const p = noCan();
    const live = { ...p, deviceTypes: p.deviceTypes!.map((t) => (t.id === FCC ? { ...t, ports: [...t.ports, { ...nine, id: 'CAN8' }] } : t)) };
    const { draft } = rebaseInstall(live, withPortAdded(p));
    const r = reviewInstall(live, draft);
    expect(r.blocking).toEqual([]);
    expect(typeOfFcc(r.candidate).ports.map((q) => q.id)).toContain('CAN8');
  });
});

describe('a list of 60 receivers', () => {
  afterEach(cleanup);
  const choices = Array.from({ length: 60 }, (_, i) => ({ key: `D${i}`, label: `LRU-${i}`, reached: false, why: 'not on CAN-A', place: 'away' as const, text: '', wires: [] }));
  it('can be searched, and one that is chosen stays in view', () => {
    render(<Readers choices={choices} chosen={['D7']} title="AirData" name="ADAHRS-L" field={(k) => k} onChange={() => {}} />);
    expect(screen.getAllByRole('checkbox')).toHaveLength(60);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a receiver of AirData from ADAHRS-L' }), { target: { value: 'lru-42' } });
    expect(screen.getAllByRole('checkbox').map((x) => x.closest('label')!.textContent)).toEqual(['LRU-7: not on CAN-A', 'LRU-42: not on CAN-A']);
  });
  it('has no search when it is short', () => {
    render(<Readers choices={choices.slice(0, 5)} chosen={[]} title="AirData" name="ADAHRS-L" field={(k) => k} onChange={() => {}} />);
    expect(screen.queryByRole('searchbox')).toBeNull();
  });
});
