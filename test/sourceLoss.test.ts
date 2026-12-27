// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { emptyProject } from '../src/core/model/empty';
import type { Bus, Device, Project, Realization, Role } from '../src/core/model/types';
import { lossKey, sourceLoss, type Loss, type NeedResult, type SourceNeed } from '../src/core/sourceLoss';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { sampleProject } from '../src/webview/model/sample';
import { big } from './manySignals';

/* Issue #406. docs/design/source-loss.md says what the words mean. */

/** One message: who sends it to whom, and on which buses. The signal is SIG unless another is named. */
interface Sent { from: string | string[]; to: string[]; on: string[]; signal?: string }
/** Every LRU has one port for each bus it needs. */
function project(sent: Sent[]): Project {
  const can = sampleProject().buses.find((b) => b.name === 'CAN-A')!;
  const wired = new Map<string, Set<string>>();
  for (const s of sent) for (const d of [s.from, s.to].flat()) wired.set(d, new Set([...(wired.get(d) ?? []), ...s.on]));
  const names = [...new Set(sent.flatMap((s) => s.on))];
  return {
    ...emptyProject(),
    signals: [...new Set(sent.map((s) => s.signal ?? 'SIG'))].map((id) => ({ id, name: id, type: 'float' })),
    buses: names.map((name, i): Bus => ({ ...can, name, id: `ICD-BUS-${i + 1}` })),
    devices: [...wired].map(([id, on], i): Device => ({ id, uid: `ICD-DEV-${i + 1}`, title: id, ports: [...on].map((bus, k) => ({ id: `P${k + 1}`, name: `CAN${k + 1}`, bus })), diagram: { x: 0, y: 0 } })),
    messages: sent.map((s, i) => ({ id: `M${i + 1}`, name: `M${i + 1}`, subsystemId: '', signalIds: [s.signal ?? 'SIG'], requirements: [] })),
    realizations: sent.flatMap((s, i) => s.on.map((bus): Realization => ({ id: `R${i + 1}-${bus}`, messageId: `M${i + 1}`, bus, title: '', frames: [{ id: `R${i + 1}-${bus}-F1`, address: `0x${i + 1}`, rateHz: 50, payloadBytes: 8 }] }))),
    roles: Object.fromEntries(sent.map((s, i) => [`M${i + 1}`, Object.fromEntries([...[s.from].flat().map((d) => [d, 'P' as Role]), ...s.to.map((d) => [d, 'S' as Role])])])),
  } as Project;
}
const need = (receiver: string, more: Partial<SourceNeed> = {}): SourceNeed => ({ signalId: 'SIG', receiver, nominal: 3, minimum: 2, ...more });
const judge = (p: Project, n: SourceNeed): NeedResult => sourceLoss(p, [n])[0];
const at = (r: NeedResult, key: string) => r.losses.find((x) => lossKey(x.loss) === key);
const FCCS = ['FCC-1', 'FCC-2'];
const ADCS = ['ADC-1', 'ADC-2', 'ADC-3'];
const adcs = (buses: string[]) => project(ADCS.map((from, i) => ({ from, to: FCCS, on: [buses[i]] })));

describe('three ADCs that feed two FCCs, with a minimum of two', () => {
  it('survives each single loss on separate buses', () => {
    const p = adcs(['A', 'B', 'C']);
    const before = structuredClone(p);
    const results = sourceLoss(p, FCCS.map((x) => need(x)));
    expect(p).toEqual(before);
    for (const [i, r] of results.entries()) {
      expect(r.state).toBe('met');
      expect(r.nominal).toMatchObject({ state: 'met', surviving: ADCS, sure: 3, possible: 3 });
      expect(r.losses.map((x) => lossKey(x.loss))).toEqual([
        'lru ADC-1', 'lru ADC-2', 'lru ADC-3', 'bus A', 'bus B', 'bus C',
        'connection ADC-1 P1', 'connection ' + FCCS[i] + ' P1', 'connection ADC-2 P1', 'connection ' + FCCS[i] + ' P2', 'connection ADC-3 P1', 'connection ' + FCCS[i] + ' P3',
      ]);
      expect(at(r, 'bus B')).toMatchObject({ state: 'met', surviving: ['ADC-1', 'ADC-3'], lost: ['ADC-2'], sure: 2 });
      expect(r.shared).toEqual([]);
    }
  });
  it('is left with one source when the bus of two ADCs fails, and names the bus as what they share', () => {
    const r = judge(adcs(['A', 'A', 'B']), need('FCC-1'));
    expect(r.state).toBe('not met');
    expect(at(r, 'bus A')).toMatchObject({ state: 'not met', surviving: ['ADC-3'], lost: ['ADC-1', 'ADC-2'], sure: 1, possible: 1 });
    expect(at(r, 'bus B')!.state).toBe('met');
    expect(at(r, 'lru ADC-1')!.state).toBe('met');
    // The port of the receiver is the end of both ways as well.
    expect(r.shared.map((x) => [lossKey(x.loss), x.lost])).toEqual([['bus A', ['ADC-1', 'ADC-2']], ['connection FCC-1 P1', ['ADC-1', 'ADC-2']]]);
  });
  it('counts the routes of one ADC once', () => {
    const two = project([{ from: 'ADC-1', to: FCCS, on: ['A', 'B'] }, { from: 'ADC-1', to: FCCS, on: ['C'] }, { from: 'ADC-2', to: FCCS, on: ['B'] }]);
    const r = judge(two, need('FCC-1'));
    expect(r.nominal).toMatchObject({ state: 'not met', surviving: ['ADC-1', 'ADC-2'], sure: 2, possible: 2 });
    // Either bus can go: the other brings ADC-1 still.
    expect(at(r, 'bus A')).toMatchObject({ surviving: ['ADC-1', 'ADC-2'], lost: [] });
    expect(at(r, 'lru ADC-1')).toMatchObject({ surviving: ['ADC-2'], lost: ['ADC-1'], state: 'not met' });
  });
});

describe('what a need can ask', () => {
  it('looks only at the kinds of loss that are chosen, and still says what is shared', () => {
    const p = adcs(['A', 'A', 'B']);
    const r = judge(p, need('FCC-1', { losses: ['lru'] }));
    expect(r.state).toBe('met');
    expect(new Set(r.losses.map((x) => x.loss.kind))).toEqual(new Set(['lru']));
    expect(r.shared.map((x) => lossKey(x.loss))).toContain('bus A');
    expect(judge(p, need('FCC-1', { losses: [] }))).toMatchObject({ state: 'met', losses: [] });
  });
  it('asks for a bus of its own for each source', () => {
    expect(judge(adcs(['A', 'B', 'C']), need('FCC-1', { separateBuses: true })).nominal.state).toBe('met');
    expect(judge(adcs(['A', 'A', 'B']), need('FCC-1', { separateBuses: true })).nominal).toMatchObject({ state: 'not met', sure: 2, possible: 2 });
    // ADC-1 is on A and B, ADC-2 on A only. Taking A for ADC-1 first must not hide that B is free.
    const p = project([{ from: 'ADC-1', to: FCCS, on: ['A', 'B'] }, { from: 'ADC-2', to: FCCS, on: ['A'] }]);
    expect(judge(p, need('FCC-1', { nominal: 2, minimum: 1, separateBuses: true })).nominal).toMatchObject({ state: 'met', sure: 2 });
  });
  it('takes a receiver by its permanent ID', () => {
    expect(judge(adcs(['A', 'B', 'C']), need('ICD-DEV-2')).state).toBe('met');
  });
  it('does not judge a need that cannot be read', () => {
    const p = adcs(['A', 'B', 'C']);
    const problems = (n: SourceNeed) => { const r = judge(p, n); expect(r).toMatchObject({ state: 'unknown', losses: [] }); return r.problems; };
    expect(problems(need('FCC-9'))).toEqual(['receiver']);
    expect(problems(need('FCC-1', { signalId: 'GONE' }))).toEqual(['signal']);
    for (const counts of [{ minimum: 4 }, { minimum: 0 }, { nominal: 2.5 }, { nominal: NaN }]) expect(problems(need('FCC-1', counts))).toEqual(['counts']);
    // By name and by ID it is the same receiver.
    expect(sourceLoss(p, [need('FCC-1'), need('ICD-DEV-2'), need('FCC-2')]).map((r) => r.problems)).toEqual([['twice'], ['twice'], []]);
  });
  it('is not met without any source, and names those that do not arrive', () => {
    const p = adcs(['A', 'B', 'C']);
    p.devices = p.devices.map((d) => (d.id === 'ADC-2' ? { ...d, ports: [{ ...d.ports[0], bus: '' }] } : d));
    expect(judge(p, need('FCC-1'))).toMatchObject({ state: 'not met', undelivered: ['ADC-2'], nominal: { surviving: ['ADC-1', 'ADC-3'] } });
    expect(judge(p, need('ADC-1')).nominal).toMatchObject({ state: 'not met', sure: 0, possible: 0 });
  });
});

describe('independence that the project does not show', () => {
  /** Two concentrators that read ADC-1 and send the same signal on. */
  const forwarded = project([
    { from: 'ADC-1', to: ['RDC-1', 'RDC-2'], on: ['A'] },
    { from: 'RDC-1', to: FCCS, on: ['B'] },
    { from: 'RDC-2', to: FCCS, on: ['C'] },
  ]);
  const two = { nominal: 2, minimum: 1 };
  it('does not take two LRUs that read the signal from one other for two sources', () => {
    const r = judge(forwarded, need('FCC-1', two));
    expect(r.state).toBe('unknown');
    expect(r.nominal).toMatchObject({ state: 'unknown', surviving: ['RDC-1', 'RDC-2'], sure: 1, possible: 2 });
    expect(r.unknown).toEqual([{ kind: 'forwards', source: 'RDC-1', from: ['ADC-1'] }, { kind: 'forwards', source: 'RDC-2', from: ['ADC-1'] }]);
    for (const key of ['lru ADC-1', 'bus A', 'connection ADC-1 P1']) expect(at(r, key)).toMatchObject({ state: 'unknown', surviving: [], doubtful: ['RDC-1', 'RDC-2'], sure: 0, possible: 2 });
    expect(at(r, 'connection RDC-1 P1')).toMatchObject({ state: 'met', surviving: ['RDC-2'], doubtful: ['RDC-1'] });
    expect(r.shared.map((x) => lossKey(x.loss))).toEqual(['lru ADC-1', 'bus A', 'connection ADC-1 P1']);
  });
  it('is settled by the statement that an LRU makes the value itself', () => {
    const own = (...devices: string[]) => need('FCC-1', { ...two, own: devices.map((device) => ({ device, reason: 'Has a sensor of its own' })) });
    // One of them is enough: then the two cannot be the same value.
    expect(judge(forwarded, own('RDC-1')).state).toBe('met');
    expect(judge(forwarded, own('RDC-1', 'RDC-2'))).toMatchObject({ state: 'met', unknown: [], shared: [] });
  });
  it('is sure of two that read from two different LRUs', () => {
    const p = project([{ from: 'ADC-1', to: ['RDC-1'], on: ['A'] }, { from: 'ADC-2', to: ['RDC-2'], on: ['D'] }, { from: 'RDC-1', to: FCCS, on: ['B'] }, { from: 'RDC-2', to: FCCS, on: ['C'] }]);
    expect(judge(p, need('FCC-1', two))).toMatchObject({ state: 'met', nominal: { sure: 2 } });
  });
  it('follows the signal through several LRUs, and through LRUs that read each other', () => {
    const chain = project([{ from: 'ADC-1', to: ['X'], on: ['A'] }, { from: 'X', to: ['Y'], on: ['B'] }, { from: 'Y', to: FCCS, on: ['C'] }, { from: 'ADC-1', to: FCCS, on: ['D'] }]);
    const r = judge(chain, need('FCC-1', two));
    expect(r.nominal).toMatchObject({ sure: 1, possible: 2 });
    expect(at(r, 'bus A')).toMatchObject({ surviving: ['ADC-1'], doubtful: ['Y'] });
    const ring = project([{ from: 'ADC-1', to: ['ADC-2', 'FCC-1'], on: ['A'] }, { from: 'ADC-2', to: ['ADC-1', 'FCC-1'], on: ['B'] }]);
    expect(judge(ring, need('FCC-1', two)).nominal).toMatchObject({ state: 'unknown', sure: 1, possible: 2 });
  });
  it('does not count on a frame that does not say what it holds', () => {
    const p = adcs(['A', 'B', 'C']);
    p.realizations = p.realizations.map((r) => (r.id === 'R3-C' ? { ...r, frames: [r.frames[0], { ...r.frames[0], id: 'other' }] } : r));
    const r = judge(p, need('FCC-1'));
    expect(r.nominal).toMatchObject({ state: 'unknown', surviving: ['ADC-1', 'ADC-2'], doubtful: ['ADC-3'], sure: 2, possible: 3 });
    expect(r.unknown).toEqual([{ kind: 'frame', source: 'ADC-3', realizations: ['R3-C'] }]);
    expect(at(r, 'bus A')).toMatchObject({ state: 'unknown', sure: 1, possible: 2 });
    expect(at(r, 'bus C')).toMatchObject({ state: 'met', lost: ['ADC-3'] });
  });
  it('does not count on a message that several LRUs publish', () => {
    const r = judge(project([{ from: ['ADC-1', 'ADC-2'], to: FCCS, on: ['A'] }]), need('FCC-1', two));
    expect(r.nominal).toMatchObject({ state: 'unknown', surviving: [], doubtful: ['ADC-1', 'ADC-2'], sure: 0, possible: 2 });
    expect(r.unknown).toEqual([{ kind: 'publishers', source: 'ADC-1', messages: ['M1'] }, { kind: 'publishers', source: 'ADC-2', messages: ['M1'] }]);
  });
});

const hit = (loss: Loss, d: Device, port: Device['ports'][number]) =>
  (loss.kind === 'connection' ? d.id === loss.device && port.id === loss.port : loss.kind === 'bus' ? port.bus === loss.id : d.id === loss.id);
/** The project after a loss, made by taking the wires off: what the evaluator has to agree with, and never does itself. */
const without = (p: Project, loss: Loss): Project => ({ ...p, devices: p.devices.map((d) => ({ ...d, ports: d.ports.map((port) => (hit(loss, d, port) ? { ...port, bus: '' } : port)) })) });

describe('against the project with the wires taken off', () => {
  it('finds the same sources for each loss in made-up networks', () => {
    let seed = 7;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    let compared = 0;
    for (let run = 0; run < 60; run++) {
      const buses = ['A', 'B', 'C', 'D'];
      const p = project(Array.from({ length: 2 + next(4) }, () => ({ from: `ADC-${1 + next(4)}`, to: FCCS, on: buses.filter(() => next(3) === 0).concat(buses[next(4)]).filter((x, i, all) => all.indexOf(x) === i) })));
      const n = need('FCC-1', { nominal: 2, minimum: 1 });
      const r = judge(p, n);
      const whole = r.nominal.surviving;
      const all: Loss[] = [
        ...p.devices.filter((d) => d.id !== 'FCC-1').map((d): Loss => ({ kind: 'lru', id: d.id })), ...p.buses.map((b): Loss => ({ kind: 'bus', id: b.name })),
        ...p.devices.flatMap((d) => d.ports.map((x): Loss => ({ kind: 'connection', device: d.id, port: x.id!, name: x.name, bus: x.bus }))),
      ];
      for (const loss of all) {
        const now = judge(without(p, loss), n).nominal.surviving;
        // A loss that is not listed touches nothing.
        expect(at(r, lossKey(loss))?.surviving ?? whole, `${run} ${lossKey(loss)}`).toEqual(now);
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(500);
  });
  it('reads the example with redundant LRUs, inputs and records included', () => {
    const p = redundantExample();
    const signalId = p.signals[0].id;
    const results = sourceLoss(p, ['FCC-1', 'FCC-2'].map((receiver) => ({ signalId, receiver, nominal: 2, minimum: 1 })));
    expect(results.map((r) => [r.state, r.nominal.surviving])).toEqual([['not met', ['ADC-L']], ['met', ['ADC-L', 'ADC-C']]]);
    expect(at(results[1], 'bus CAN-A')).toMatchObject({ surviving: ['ADC-C'], lost: ['ADC-L'] });
  });
});

describe('a large project', () => {
  it('judges 200 receivers of 10,000 signals against every loss in under a second', () => {
    const p = big();
    // Three more messages for each of 200 signals, so that each has several sources to lose.
    const needs = Array.from({ length: 200 }, (_, i): SourceNeed => {
      const message = p.messages[i * 5];
      const receiver = Object.entries(p.roles[message.id]).find(([, role]) => role === 'S')![0];
      return { signalId: message.signalIds[0], receiver, nominal: 3, minimum: 2 };
    });
    const device = new Map(p.devices.map((d, i) => [d.id, i]));
    const devices = p.devices.map((d) => ({ ...d, ports: [...d.ports] }));
    const added = needs.flatMap((n, i) => [1, 2, 3].map((k) => {
      const from = devices[(device.get(n.receiver)! + k * 7) % devices.length];
      const to = devices[device.get(n.receiver)!];
      const bus = from.ports[0].bus;
      if (!to.ports.some((x) => x.bus === bus)) to.ports.push({ id: `P${to.ports.length + 1}`, name: `CAN${to.ports.length + 1}`, bus });
      return { id: `X-${i}-${k}`, from: from.id, to: to.id, bus, signalId: n.signalId };
    }));
    const { records: _records, ...plain } = p;
    // Ports with a type and a capacity are the slow ones: what they handle has to be counted.
    const types = [...new Set(devices.map((d) => d.ports.length))].map((n) => ({ id: `T${n}`, name: `T${n}`, ports: Array.from({ length: n }, (_, k) => ({ id: `CAN${k + 1}`, protocol: 'CAN', direction: 'Bidirectional' as const, capacity: 5000 })) }));
    const large = {
      ...plain, deviceTypes: types, devices: devices.map((d) => ({ ...d, typeId: `T${d.ports.length}`, ports: d.ports.map((x) => ({ ...x, portId: x.name })) })),
      messages: [...p.messages, ...added.map((x) => ({ id: x.id, name: x.id, subsystemId: 'air', signalIds: [x.signalId], requirements: [] }))],
      realizations: [...p.realizations, ...added.map((x) => ({ ...p.realizations[0], id: `${x.id}-R`, messageId: x.id, bus: x.bus, frames: [{ id: `${x.id}-F`, rateHz: 50, payloadBytes: 8 }] }))],
      roles: { ...p.roles, ...Object.fromEntries(added.map((x) => [x.id, { [x.from]: 'P', [x.to]: 'S' }])) },
    } as Project;
    const start = performance.now();
    const results = sourceLoss(large, needs);
    const ms = performance.now() - start;
    expect(results.every((r) => r.problems.length === 0 && r.nominal.possible >= 3 && r.losses.length >= 9)).toBe(true);
    expect(ms).toBeLessThan(1000);
  });
});
