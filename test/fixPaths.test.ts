// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { designOf } from '../src/storage/migrate';
import { named, stored } from '../src/storage/names';
import { commitChanges, pendingChanges } from '../src/webview/lib/changes';
import { addDefinition, editDefinition, editEncoding, editTransmission, publish, stopTransmitting, subscribe, transmit, unsubscribe } from '../src/webview/lib/designEdits';
import { changeId } from '../src/webview/lib/diff';
import { fixPaths, openedPaths, pathsWritten } from '../src/webview/lib/bindings/fixPaths';
import { placeOf } from '../src/webview/lib/bindings/paths';
import { rename } from '../src/webview/lib/rename';
import type { Project, Realization, SignalBinding, SoftwareMapping } from '../src/webview/model/types';
import { ADL, airData, bind, CAS, FCCA, HIL, SAT, sub, TARGETS } from './bindingsResolverFixture';
import { big } from './manySignals';
import { fromFiles, toFiles } from './present';

/* Step 3 of docs/design/signal-bindings.md: a name without a path gets the path of before at the edit that would take it to another. */

const F = (n: number) => `ICD-PHY-000${n}-F1`;
const MSG = 'ICD-MSG-0001';
const variable = (device: string, signalId: string, name: string, more: Partial<SoftwareMapping> = {}): SoftwareMapping => ({ device, signalId, variable: name, type: 'float32', requirement: '', ...more });

/** Air data with a second bus that every LRU has a port on, and names without a path: at the sender, at FCC-A, and one that nothing carries. */
function air(): Project {
  const p = airData();
  const can = p.buses[0];
  return {
    ...p, buses: [can, { ...can, id: 'ICD-BUS-9002', name: 'CAN-B', code: 'CAN-B' }], targets: TARGETS,
    devices: p.devices.map((d) => ({ ...d, ports: [...d.ports, { id: 'P2', name: 'CAN2', bus: 'CAN-B' }] })),
    mappings: [variable('ADAHRS-L', CAS, 'air.cas'), variable('FCC-A', CAS, 'in.cas'), variable('FCC-A', SAT, 'in.sat', { subscriptionId: sub(p) })],
    signalBindings: [bind(HIL, ADL, CAS, 'OUT_CAS'), bind(HIL, FCCA, CAS, 'IN_CAS', { subscriptionId: sub(p) })],
  };
}
/** An edit as the store makes it. */
const edit = (p: Project, change: (p: Project) => Project): Project => fixPaths(change(p), p);
const again = (p: Project, n: number, bus: string): Realization => ({ ...p.realizations[0], id: `ICD-PHY-000${n}`, bus, frames: p.realizations[0].frames.map((f) => ({ ...f, id: F(n) })) });
const alsoOnB = (p: Project) => transmit(p, again(airData(), 8, 'CAN-B'));
const alsoTwice = (p: Project) => transmit(p, again(airData(), 9, 'CAN-B'));
const off = (id: string) => (p: Project) => stopTransmitting(p, `ICD-PHY-000${id}`);
const said = (p: Project) => [...p.mappings, ...(p.signalBindings ?? [])].map((x) => [(x as SoftwareMapping).variable ?? (x as SignalBinding).path, x.frameId ?? (x.unassigned ? 'unassigned' : ''), x.port ?? ''].join(' ').trim());
const NAMES = ['air.cas', 'in.cas', 'in.sat', 'OUT_CAS', 'IN_CAS'];
const ALL_AT_1 = [`air.cas ${F(1)}`, `in.cas ${F(1)} P1`, `in.sat ${F(1)} P1`, `OUT_CAS ${F(1)}`, `IN_CAS ${F(1)} P1`];
const WAITING = NAMES.map((n) => `${n} unassigned`);
const commit = (p: Project): Project => commitChanges(p, pendingChanges(p).map(changeId), { message: 'x', author: 'Ann', date: '2026-05-06T07:08:09.000Z' });
/** Saved, and opened in another window. */
const reopened = (p: Project): Project => openedPaths(named(fromFiles(toFiles(stored(p)))));
const committed = (p: Project): Project => ({ ...p, committed: designOf(stored(p)) });

describe('an edit that changes the paths of a name without one', () => {
  it('writes the path of before where one becomes another', () => {
    const p = edit(air(), (x) => off('1')(alsoOnB(x)));
    expect(said(p)).toEqual(ALL_AT_1);
    // Set aside: the path it says is not there, and it does not go to the new one.
    for (const x of [...p.mappings, ...p.signalBindings!]) expect(placeOf(p, x)).toEqual({ at: 'gone' });
    // The variable that did not name its source does now, as a received path has one.
    expect(p.mappings[1].subscriptionId).toBe(sub(air()));
  });

  it('leaves the name at the first where one becomes two', () => {
    const p = edit(air(), alsoOnB);
    expect(said(p)).toEqual(ALL_AT_1);
    for (const x of [...p.mappings, ...p.signalBindings!]) expect(placeOf(p, x)).toMatchObject({ at: 'path', path: { frameId: F(1) } });
  });

  it('hands out nothing where none becomes one', () => {
    const none = off('1')(air());
    expect(said(edit(none, alsoOnB))).toEqual(WAITING);
  });

  it('hands out nothing where two become one', () => {
    const two = alsoOnB(air());
    expect(said(edit(two, off('1')))).toEqual(WAITING);
  });

  it('writes the path where the only one goes, and attaches again when it comes back', () => {
    const p = edit(air(), off('1'));
    expect(said(p)).toEqual(ALL_AT_1);
    const back = edit(p, (x) => transmit(x, airData().realizations[0]));
    for (const x of [...back.mappings, ...back.signalBindings!]) expect(placeOf(back, x)).toMatchObject({ at: 'path', path: { frameId: F(1) } });
  });

  it('counts a signal that leaves its frame, a receiver that is taken off, and an LRU that is wired elsewhere', () => {
    const moved = edit(air(), (p) => editDefinition(p, MSG, (m) => ({ ...m, signalIds: [SAT] })));
    expect(said(moved)).toEqual([ALL_AT_1[0], ALL_AT_1[1], 'in.sat', ALL_AT_1[3], ALL_AT_1[4]]);
    expect(said(edit(air(), (p) => unsubscribe(p, [{ messageId: MSG, device: 'FCC-A' }])))).toEqual(['air.cas', ALL_AT_1[1], ALL_AT_1[2], 'OUT_CAS', ALL_AT_1[4]]);
    const wired = edit(air(), (p) => ({ ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: [{ ...d.ports[0], bus: '' }, { ...d.ports[1], bus: 'CAN-A' }] } : d)) }));
    expect(said(wired)).toEqual(['air.cas', ALL_AT_1[1], ALL_AT_1[2], 'OUT_CAS', ALL_AT_1[4]]);
  });
});

describe('the chain none, several, one', () => {
  const steps = [off('1'), (p: Project) => alsoTwice(alsoOnB(p)), off('8')];
  const start = () => committed({ ...off('1')(air()) });
  it('hands out no name at the end, with each edit on its own', () => {
    let p = start();
    for (const step of steps.slice(1)) p = edit(p, step);
    expect(p.realizations).toHaveLength(1);
    expect(said(p)).toEqual(WAITING);
  });

  it('and neither with a commit and a new opening after each', () => {
    let p = start();
    const seen: string[][] = [];
    for (const step of steps.slice(1)) { p = reopened(commit(edit(p, step))); seen.push(said(p)); }
    // None and several hand out nothing, so nothing is written yet.
    expect(seen).toEqual([NAMES, WAITING].map((x) => expect.arrayContaining(x)));
  });
});

describe('what is not written', () => {
  it('is anything at all by an edit that leaves the paths alone', () => {
    const p = air();
    const edits: ((p: Project) => Project)[] = [
      (x) => ({ ...x, signals: x.signals.map((s) => ({ ...s, description: 'new', name: `${s.name}!` })) }),
      (x) => ({ ...x, devices: x.devices.map((d) => ({ ...d, diagram: { x: 5, y: 5 }, title: 'T' })) }),
      (x) => editTransmission(x, 'ICD-PHY-0001', (r) => ({ ...r, title: 'T' })),
      (x) => editEncoding(x, 'ICD-PHY-0001', 'undecided', (fs) => fs.map((f) => ({ ...f, address: '0x555', rateHz: 10 }))),
      (x) => rename(rename(x, 'devices', 'FCC-A', 'FCM-A'), 'buses', 'CAN-A', 'CAN-X'),
      (x) => ({ ...x, mappings: x.mappings.map((m) => ({ ...m, variable: `${m.variable}2` })) }),
    ];
    for (const change of edits) { const next = change(p); expect(next).not.toBe(p); expect(fixPaths(next, p)).toBe(next); }
  });

  it('is what is new: it is read by the paths there are', () => {
    const p = air();
    const next = alsoOnB({ ...p, mappings: [...p.mappings, variable('FCC-B', CAS, 'b.cas')] });
    expect(said(fixPaths(next, p))).toContain('b.cas');
  });

  it('is a second time, nor a name that has its path or waits for one', () => {
    for (const change of [alsoOnB, off('1'), (p: Project) => off('1')(alsoOnB(p))]) {
      const p = air();
      const once = edit(p, change);
      expect(fixPaths(once, p)).toBe(once);
      expect(fixPaths(once, once)).toBe(once);
    }
    const waits = edit(off('1')(air()), alsoOnB);
    expect(edit(waits, off('8')).mappings).toBe(waits.mappings);
  });
});

describe('the record', () => {
  it('keeps everything else, and says the path in place of a transmission', () => {
    const p = air();
    const q = { ...p, signalBindings: [{ ...p.signalBindings![1], via: 'ICD-PHY-0001', note: 'n', alternates: ['OLD'] }] };
    const [b] = edit(q, off('1')).signalBindings!;
    const { via: _via, ...rest } = q.signalBindings[0];
    expect(b).toEqual({ ...rest, frameId: F(1), port: 'P1' });
  });

  it('gets the ID of a port that has none yet, and the port gets it too', () => {
    const p = air();
    const fresh = { ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: [{ name: 'CAN1', bus: 'CAN-A' }, { id: 'P7', name: 'CAN2', bus: 'CAN-B' }] } : d)) };
    const next = edit(fresh, alsoOnB);
    const at = next.devices.find((d) => d.id === 'FCC-A')!.ports;
    expect(at.map((x) => x.id)).toEqual(['P8', 'P7']);
    expect(said(next).slice(1, 3)).toEqual([`in.cas ${F(1)} P8`, `in.sat ${F(1)} P8`]);
    expect(placeOf(next, next.mappings[1])).toMatchObject({ at: 'path', path: { port: 'P8' } });
    expect(said(reopened(next))).toEqual(expect.arrayContaining(said(next)));
    // Taken away before it was ever saved: the name has the ID it would have been stored with, and goes to no other port.
    const gone = edit(fresh, (x) => ({ ...x, devices: x.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: d.ports.slice(1) } : d)) }));
    expect(said(gone)[1]).toBe(`in.cas ${F(1)} P8`);
    expect(placeOf(gone, gone.mappings[1])).toEqual({ at: 'gone' });
  });

  it('never gives the ID of a port that is gone to another port without one, also when both change in one edit', () => {
    const bare = (names: [string, string][]) => (p: Project): Project => ({ ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: names.map(([name, bus]) => ({ name, bus })) } : d)) });
    const fresh = bare([['CAN1', 'CAN-A'], ['CAN2', 'CAN-B']])(air());
    for (const left of [[['CAN2', 'CAN-B']], [['CAN2', 'CAN-A']], [['NEW', 'CAN-A']], [['CAN2', 'CAN-B'], ['NEW', 'CAN-A']]] as [string, string][][]) {
      const p = edit(fresh, bare(left));
      const names = (x: Project) => [...x.mappings, ...x.signalBindings!].filter((m) => m.device === 'FCC-A' || m.device === FCCA);
      const back = reopened(p);
      const ports = back.devices.find((d) => d.id === 'FCC-A')!.ports.map((x) => x.id);
      expect(new Set(ports).size).toBe(left.length);
      expect(names(back)).toHaveLength(3);
      for (const m of names(back)) {
        expect(m.port).toBeDefined();
        expect(ports).not.toContain(m.port);
        expect(placeOf(back, m)).toEqual({ at: 'gone' });
      }
    }
  });

  it('waits where the path has a variable already, so that neither is lost', () => {
    const p = air();
    const both = { ...p, mappings: [...p.mappings, variable('FCC-A', SAT, 'other', { subscriptionId: sub(p), frameId: F(1), port: 'P1' })] };
    expect(said(edit(both, alsoOnB)).slice(2, 4)).toEqual(['in.sat unassigned', `other ${F(1)} P1`]);
  });

  it('follows an LRU to its new name, and to other hardware in its place', () => {
    const renamed = edit(air(), (p) => alsoOnB(rename(p, 'devices', 'FCC-A', 'FCM-A')));
    expect(said(renamed)).toEqual(ALL_AT_1);
    expect(renamed.mappings[1].device).toBe('FCM-A');
    const other = (p: Project): Project => ({ ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, typeId: 'ICD-LRU-0001', ports: [{ id: 'P5', name: 'X1', bus: 'CAN-A' }] } : d)) });
    const replaced = other(air());
    expect(fixPaths(replaced, air()).mappings.map((m) => m.frameId)).toEqual([undefined, undefined, undefined]);
  });

  it('is read by the source that somebody gives it', () => {
    const three = airData({ sources: 3 });
    const p = { ...three, mappings: [variable('FCC-A', CAS, 'in.cas')] };
    expect(placeOf(p, p.mappings[0]).at).toBe('several');
    const next = { ...p, mappings: [{ ...p.mappings[0], subscriptionId: sub(three, 'FCC-A', 2) }] };
    expect(fixPaths(next, p)).toBe(next);
  });

  it('gets its path back where only the record is taken back to the commit, and stays bare where the design is too', () => {
    const start = committed(air());
    const p = edit(start, (x) => off('1')(alsoOnB(x)));
    const record = edit(p, (x) => ({ ...x, mappings: start.mappings }));
    expect(said(record).slice(0, 3)).toEqual(ALL_AT_1.slice(0, 3));
    expect(edit(p, (x) => ({ ...start, signalBindings: x.signalBindings })).mappings).toBe(start.mappings);
  });
});

describe('a path that a fault in the wiring hides', () => {
  const type = (variant: string) => ({ id: 'ICD-LRU-0001', name: 'T', ports: ['CAN1', 'CAN2'].map((id) => ({ id, protocol: 'CAN', variant, direction: 'Bidirectional' as const })) });
  const typed = (): Project => { const p = air(); return { ...p, deviceTypes: [type('CAN 2.0B')], devices: p.devices.map((d) => ({ ...d, typeId: 'ICD-LRU-0001', ports: d.ports.map((x) => ({ ...x, portId: x.name })) })) }; };
  const variant = (name: string, to: string) => (p: Project): Project => ({ ...p, buses: p.buses.map((b) => (b.name === name ? { ...b, settings: [...b.settings.filter(([k]) => k !== 'Variant'), ['Variant', to]] } : b)) });
  const classic = (p: Project) => variant('CAN-B', 'CAN 2.0B')(variant('CAN-A', 'CAN 2.0B')(p));

  it('is written into the name that had it, which attaches again once the fault is mended', () => {
    const p = edit(classic(typed()), variant('CAN-A', 'CAN FD'));
    expect(said(p)).toEqual(ALL_AT_1);
    expect(placeOf(p, p.mappings[1])).toEqual({ at: 'gone' });
    expect(placeOf(variant('CAN-A', 'CAN 2.0B')(p), p.mappings[1])).toMatchObject({ at: 'path' });
  });

  it('keeps a name from the one path that is left, also when the hidden one goes', () => {
    const hidden = variant('CAN-A', 'CAN FD')(alsoOnB(classic(typed())));
    expect(placeOf(hidden, hidden.mappings[1])).toMatchObject({ at: 'several', choices: [{ frameId: F(8) }] });
    expect(said(edit(hidden, off('1')))).toEqual(WAITING);
  });
});

describe('an edit elsewhere on the bus', () => {
  const port = (more: object) => ({ id: 'CAN1', protocol: 'CAN', ...more });
  const onA = (p: Project, ports: object[]): Project => ({ ...p, deviceTypes: [{ id: 'ICD-LRU-0001', name: 'T', ports } as never], devices: p.devices.map((d) => (d.id === 'ADAHRS-L' ? { ...d, typeId: 'ICD-LRU-0001', ports: [{ ...d.ports[0], portId: 'CAN1' }, d.ports[1]] } : d)) });

  it('takes the path of a receiver when the publisher gets one message too many for its port, sent to nobody', () => {
    const p = onA(air(), [port({ capacity: 1 })]);
    const more = { ...p.messages[0], id: 'ICD-MSG-0007', name: 'More' };
    const next = edit(p, (x) => publish(transmit(addDefinition(x, more), { ...again(airData(), 7, 'CAN-A'), messageId: more.id }), [{ messageId: more.id, device: 'ADAHRS-L' }]));
    expect(placeOf(next, next.mappings[1])).toEqual({ at: 'gone' });
    expect(said(next)).toEqual(ALL_AT_1);
  });

  it('takes the path of all when an LRU with nothing to say there is wired as a second transmitter', () => {
    const q = onA(air(), [{ id: 'CAN1', protocol: 'ARINC 429', direction: 'Transmit' }]);
    const p: Project = {
      ...q, buses: q.buses.map((b, i) => (i ? b : { ...b, protocol: 'ARINC 429', settings: [] })),
      devices: [...q.devices, { ...q.devices[1], id: 'IDLE', uid: 'ICD-DEV-0009', code: 'IDLE', ports: [{ id: 'P1', name: 'T1', bus: '', role: 'Transmitter' as const }] }],
    };
    expect(placeOf(p, p.mappings[1])).toMatchObject({ at: 'path' });
    const next = edit(p, (x) => ({ ...x, devices: x.devices.map((d) => (d.id === 'IDLE' ? { ...d, ports: [{ ...d.ports[0], bus: 'CAN-A' }] } : d)) }));
    expect(said(next)).toEqual(ALL_AT_1);
  });
});

/** Every name that the rule reads otherwise than before, found by looking up each. */
function wrong(before: Project, after: Project): string[] {
  const read = (p: Project, x: SoftwareMapping | SignalBinding) => { const at = placeOf(p, x); return at.at === 'path' ? `${at.path.frameId} ${at.path.port}` : 'none'; };
  const was = [...before.mappings, ...before.signalBindings!];
  return [...after.mappings, ...after.signalBindings!].flatMap((x, i) => {
    const [a, b] = [read(before, was[i]), read(after, x)];
    if (was[i].frameId !== undefined || was[i].unassigned) return x === was[i] ? [] : [`${i} was touched`];
    if (x === was[i]) return a === b ? [] : [`${i} went from ${a} to ${b}`];
    return x.unassigned ? (a === 'none' ? [] : [`${i} lost ${a}`]) : `${x.frameId} ${x.port}` === a && read(after, was[i]) !== a ? [] : [`${i} was written for nothing`];
  });
}

it('finds every name that an edit touches, and no other, whatever the edit is', () => {
  let seed = 7;
  const pick = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  let next = 100;
  const base = airData({ sources: 3 });
  const lrus = base.devices.map((d) => d.id);
  const can = base.buses[0];
  const all = (p: Project): Project => ({
    ...p, targets: TARGETS,
    mappings: lrus.flatMap((d) => [CAS, SAT].map((s) => variable(d, s, `${d}.${s}`))),
    signalBindings: base.devices.flatMap((d) => [CAS, SAT].flatMap((s) => [undefined, 1, 2, 3].flatMap((n) => (n === undefined ? [bind(HIL, d.uid!, s, 'x')] : [bind(HIL, d.uid!, s, 'x', { subscriptionId: `ICD-SUB-000${n}-${d.uid!.slice(-4)}` })])))),
  });
  const port = (x: { name: string }) => ({ id: x.name, protocol: 'CAN', variant: 'CAN 2.0B', direction: 'Bidirectional' as const, capacity: 2 });
  const start = all({
    ...base, buses: [can, { ...can, id: 'ICD-BUS-9002', name: 'CAN-B', code: 'CAN-B' }], deviceTypes: [{ id: 'ICD-LRU-0001', name: 'T', ports: [{ name: 'CAN1' }, { name: 'CAN2' }].map(port) }],
    devices: base.devices.map((d, i) => ({ ...d, ...(i % 2 ? { typeId: 'ICD-LRU-0001' } : {}), ports: [{ ...d.ports[0], portId: 'CAN1' }, { id: 'P2', name: 'CAN2', portId: 'CAN2', bus: 'CAN-B' }] })),
  });
  const message = () => `ICD-MSG-000${1 + pick(3)}`;
  const bus = () => ['CAN-A', 'CAN-B'][pick(2)];
  const edits: ((p: Project) => Project)[] = [
    (p) => transmit(p, { ...again(base, 1, bus()), id: `ICD-PHY-${next}`, messageId: message(), frames: base.realizations[pick(3)].frames.map((f) => ({ ...f, id: `ICD-PHY-${next++}-F1` })) }),
    (p) => (p.realizations.length ? stopTransmitting(p, p.realizations[pick(p.realizations.length)]) : p),
    (p) => (p.realizations.length ? editTransmission(p, p.realizations[pick(p.realizations.length)], (r) => ({ ...r, bus: bus() })) : p),
    (p) => subscribe(p, [{ messageId: message(), device: lrus[pick(lrus.length)] }]),
    (p) => unsubscribe(p, [{ messageId: message(), device: lrus[pick(lrus.length)] }]),
    (p) => publish(p, [{ messageId: message(), device: lrus[pick(lrus.length)] }]),
    (p) => { const [d, i, to] = [pick(lrus.length), pick(2), ['CAN-A', 'CAN-B', ''][pick(3)]]; return { ...p, devices: p.devices.map((x, k) => (k === d ? { ...x, ports: x.ports.map((y, j) => (j === i ? { ...y, bus: to } : y)) } : x)) }; },
    (p) => { const [k, v] = [pick(2), ['CAN FD', 'CAN 2.0B'][pick(2)]]; return { ...p, buses: p.buses.map((b, i) => (i === k ? { ...b, settings: [...b.settings.filter(([x]) => x !== 'Variant'), ['Variant', v]] } : b)) }; },
    (p) => { const n = 1 + pick(4); return { ...p, deviceTypes: p.deviceTypes!.map((t) => ({ ...t, ports: t.ports.map((x) => ({ ...x, capacity: n })) })) }; },
    (p) => (pick(2) ? { ...p, signals: p.signals.filter((s) => s.id !== SAT) } : { ...p, signals: start.signals }),
  ];
  let written = 0;
  for (let round = 0; round < 60; round += 1) {
    let p = start;
    for (let step = 0; step < 12; step += 1) {
      const raw = edits[pick(edits.length)](p);
      const fixed = fixPaths(raw, p);
      expect(wrong(p, fixed), `round ${round}, step ${step}`).toEqual([]);
      expect(fixPaths(fixed, p)).toBe(fixed);
      written += fixed === raw ? 0 : 1;
      // The names are asked anew from time to time, as all are soon written.
      p = pick(3) ? fixed : all(raw);
    }
  }
  expect(written).toBeGreaterThan(60);
}, 60_000);

describe('opening', () => {
  const start = () => committed(air());

  it('writes nothing into a project that is as it was committed, or that has no commit', () => {
    const p = named(fromFiles(toFiles(stored(start()))));
    expect(openedPaths(p)).toBe(p);
    const none = { ...alsoOnB(air()), committed: airData().committed };
    expect(openedPaths(none)).toBe(none);
    expect(pathsWritten(p, p)).toBeUndefined();
  });

  it('finds what a merge outside the workbench changed since the last commit', () => {
    // Another branch moved the message to CAN-B, and nobody's program wrote the paths.
    const merged = { ...off('1')(alsoOnB(start())), committed: start().committed };
    const p = reopened(merged);
    expect(said(p).sort()).toEqual([...ALL_AT_1].sort());
    expect(pathsWritten(named(fromFiles(toFiles(stored(merged)))), p)).toContain('5 names of signals were given the path they had until then');
    // Saved, and opened again.
    const twice = named(fromFiles(toFiles(stored(p))));
    expect(openedPaths(twice)).toBe(twice);
  });

  it('marks a name for which the commit had no path, and says how many and why', () => {
    const merged = { ...alsoOnB(committed(off('1')(air()))) };
    const p = openedPaths(merged);
    expect(said(p)).toEqual(WAITING);
    expect(pathsWritten(merged, p)).toContain('5 names of signals were marked as not assigned, because the last commit had no path for them or more than one, and now there is just one.');
  });

  it('reads the commit by names: a bus that its ports do not fit is no path there either', () => {
    // In the stored form the bus is not found, the port would pass, and the commit would seem to have had one path.
    const p = start();
    expect(p.committed.realizations[0].bus).toBe(p.buses[0].id);
    const type = { id: 'ICD-LRU-0001', name: 'T', ports: [{ id: 'CAN1', protocol: 'CAN', variant: 'CAN 2.0B', direction: 'Bidirectional' as const }] };
    const fd = (x: Project): Project => ({ ...x, deviceTypes: [type], buses: x.buses.map((b) => ({ ...b, settings: [['Variant', 'CAN FD']] })), devices: x.devices.map((d) => ({ ...d, typeId: type.id, ports: [{ ...d.ports[0], portId: 'CAN1' }, d.ports[1]] })) });
    const old = committed(fd(air()));
    const mended = { ...old, buses: old.buses.map((b) => ({ ...b, settings: [['Variant', 'CAN 2.0B']] as [string, string][] })) };
    expect(said(openedPaths(mended))).toEqual(WAITING);
  });

  it('changes neither the commit nor a baseline', () => {
    const merged = { ...off('1')(alsoOnB(start())), committed: start().committed };
    const p = openedPaths(merged);
    expect(p).not.toBe(merged);
    for (const k of ['committed', 'history', 'baselines', 'realizations', 'devices', 'records'] as const) expect(p[k]).toBe(merged[k]);
  });

  it('knows an LRU of the commit by its ID', () => {
    const merged = { ...off('1')(alsoOnB(rename(start(), 'devices', 'FCC-A', 'FCM-A'))), committed: start().committed };
    expect(said(openedPaths(merged))).toEqual(ALL_AT_1);
  });
});

it('takes 10,000 signals with 30,000 names without a delay that is felt', () => {
  const p = big();
  const fastest = <T,>(work: () => T): [number, T] => {
    let [best, out] = [Infinity, undefined as T];
    for (let i = 0; i < 5; i += 1) { const t = performance.now(); out = work(); best = Math.min(best, performance.now() - t); }
    return [best, out];
  };
  // Held against something done with the same project in the same run, as the computers of CI are several times slower
  // than others and busy. Each of these takes about ten times as long as this, or less.
  const [unit] = fastest(() => JSON.parse(JSON.stringify(p)) as unknown);
  const time = (what: string, work: () => Project): Project => {
    const [best, out] = fastest(work);
    if (process.env.MEASURE) process.stderr.write(`${what}: ${best.toFixed(1)} ms\n`);
    expect(best / unit, `${what}: ${best.toFixed(0)} ms, against ${unit.toFixed(0)} ms to copy the project`).toBeLessThan(50);
    return out;
  };
  const text = { ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, description: 'x' })) };
  expect(time('a text', () => fixPaths({ ...text }, { ...p }))).toMatchObject({ mappings: p.mappings });
  const r = { ...p.realizations[0], id: 'ICD-PHY-999999', frames: p.realizations[0].frames.map((f) => ({ ...f, id: 'ICD-PHY-999999-F1' })) };
  const raw = transmit(p, r);
  const more = time('a second transmission', () => fixPaths({ ...raw }, { ...p }));
  expect(more.mappings.filter((m) => m.frameId)).toHaveLength(30);
  const moved = { ...p, buses: p.buses.map((b) => ({ ...b, settings: [...b.settings, ['Note', 'x'] as [string, string]] })) };
  expect(time('every bus', () => fixPaths({ ...moved }, { ...p })).mappings).toBe(p.mappings);
  const c = committed(p);
  time('opening, as committed', () => openedPaths({ ...c, mappings: c.mappings.map((m) => ({ ...m })) }));
  time('the edit itself, for comparison', () => transmit({ ...p }, r));
}, 60_000);
