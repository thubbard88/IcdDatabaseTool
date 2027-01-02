// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { bindChoices, rateWord, variableOf } from '../../src/core/blocks/binding';
import { acceptWarning, sortFindings } from '../../src/core/dispositions';
import { judge } from '../../src/core/checks';
import { analyse } from '../../src/core/checks/analysis';
import { blockSignalRules } from '../../src/core/checks/blockSignals';
import type { Finding } from '../../src/core/checks/types';
import type { BlockPort, PortBinding, Project, SoftwareBlock } from '../../src/core/model/types';
import { subscriptionOf } from '../../src/core/sources';
import { redundantExample } from '../../src/webview/model/sampleRedundant';

/* Issue #452: what a port reads where an LRU gets one signal from several LRUs, by several buses, and what nobody reads. */

const base = redundantExample();
const CAS = 'ICD-SIG-0611';
const [LEFT, CENTRE] = ['ICD-MSG-0201', 'ICD-MSG-0202'];
const uid = (name: string) => base.devices.find((d) => d.id === name)!.uid!;
const [FCC2, FCC3] = [uid('FCC-2'), uid('FCC-3')];

const EXEC = 'ICD-BLK-200001';
const LEAF = 'ICD-BLK-200002';
const IN = `${EXEC}-P200001`;
type Bound = Omit<PortBinding, 'id'>;
/** exec on FCC-2, which gets the airspeed from ADC-L on CAN-A and from ADC-C on CAN-B, with one in port for each binding. */
function program(bound: Bound[] = [{ signal: CAS }], exec: Partial<SoftwareBlock> = {}, port: Partial<BlockPort> = {}, p: Project = base): Project {
  const type = { base: 'double', unit: 'kt' };
  const ids = bound.map((_, i) => `${EXEC}-P20000${i + 1}`);
  return {
    ...p,
    blocks: [
      { id: EXEC, name: 'exec', kind: 'parent', rateHz: 50, lrus: [FCC2], ports: bound.map((b, i) => ({ id: ids[i], name: `cas_${i + 1}`, place: i + 1, direction: 'in', type, icd: [{ id: `${ids[i]}-B200001`, ...b }], ...port })), ...exec },
      { id: LEAF, name: 'filter', kind: 'code', parent: EXEC, source: { form: 'function', path: 'a.cpp' }, ports: ids.map((from, i) => ({ id: `${LEAF}-P20000${i + 1}`, name: `cas_${i + 1}`, place: i + 1, direction: 'in', type, from })) },
    ],
  };
}
const judged = (p: Project) => judge(analyse(p), blockSignalRules);
const ending = (p: Project, end: string): Finding[] => judged(p).findings.filter((f) => f.id.endsWith(end));
/** The frames of one message at another rate. */
const at = (message: string, rateHz: number): Project => ({ ...base, realizations: base.realizations.map((r) => (r.messageId === message ? { ...r, frames: r.frames.map((f) => ({ ...f, rateHz })) } : r)) });

describe('a signal that an LRU gets from several LRUs', () => {
  it('warns where the binding does not say which of them is read', () => {
    expect(ending(program(), ':source').map((f) => [f.level, f.text])).toEqual([
      ['Warning', 'exec.cas_1 is bound to [Calibrated Airspeed], which FCC-2 receives from ADC-L and ADC-C. Nothing says which of them it reads. Choose the message.'],
    ]);
    expect(ending(program([{ signal: CAS, message: LEFT }]), ':source')).toEqual([]);
  });

  it('names the one that no block reads, where another one is read', () => {
    const unread = (p: Project) => ending(p, ':unread').map((f) => f.text).join();
    expect(unread(program([{ signal: CAS, message: LEFT }]))).toMatch(/\[Calibrated Airspeed\] in \S+ from ADC-C/);
    expect(unread(program([{ signal: CAS, message: LEFT }, { signal: CAS, message: CENTRE }]))).not.toContain('Airspeed');
    expect(unread(program())).not.toContain('Airspeed');
  });

  it('has the software variable of the message that is bound', () => {
    const mapped = {
      ...program([{ signal: CAS, message: CENTRE }]),
      mappings: [LEFT, CENTRE].map((m, i) => ({ device: 'FCC-2', signalId: CAS, subscriptionId: subscriptionOf(base, m, 'FCC-2'), variable: ['left.cas', 'centre.cas'][i], simulation: '' })),
    } as Project;
    expect(variableOf(mapped, IN, FCC2, CAS, CENTRE)?.variable).toBe('centre.cas');
    expect(variableOf(mapped, IN, FCC2, CAS, LEFT)?.variable).toBe('left.cas');
  });
});

describe('a signal that arrives by two ways with two rates', () => {
  it('is compared by the slowest and by the fastest', () => {
    const slow = program(undefined, {}, {}, at(CENTRE, 10));
    expect(ending(slow, ':rate').map((f) => f.text)).toEqual([expect.stringContaining('is read at 50 Hz by exec.filter, and [Calibrated Airspeed] arrives at FCC-2 at 10 to 50 Hz.')]);
    expect(ending(program([{ signal: CAS, message: LEFT }], {}, {}, at(CENTRE, 10)), ':rate')).toEqual([]);
    const marked = (rateHz: number) => program(undefined, { rateHz }, { rateChange: true }, at(CENTRE, 10));
    expect(ending(marked(50), ':mark')).toEqual([]);
    expect([rateWord(marked(50), IN), rateWord(marked(10), IN)]).toEqual(['hold', 'sample']);
  });

  it('is unassessed where the rate of one way is not known', () => {
    const p = program(undefined, {}, {}, at(CENTRE, 0));
    expect(ending(p, ':rate')).toEqual([]);
    expect(judged(p).unassessed.map((x) => x.text)).toEqual(['How often [Calibrated Airspeed] arrives at FCC-2 is not known for each way, so the rate of exec.cas_1 is not judged.']);
  });

  it('does not say that a mark is not needed where one LRU has no known rate', () => {
    // FCC-2 reads at the rate of its message. That of FCC-3 is not known.
    const p = program([{ signal: CAS, lru: FCC2, message: LEFT }], { lrus: [FCC2, FCC3] }, {}, at('ICD-MSG-0203', 0));
    p.blocks![0].ports[0] = { ...p.blocks![0].ports[0], rateChange: true, icd: [...p.blocks![0].ports[0].icd!, { id: `${IN}-B200002`, lru: FCC3, signal: CAS, message: 'ICD-MSG-0203' }] };
    expect(ending(p, ':mark')).toEqual([]);
  });
});

describe('what an LRU receives and no block reads', () => {
  const unread = (p: Project) => ending(p, ':unread');

  it('is one warning for a root, which names the signals', () => {
    const found = unread(program([], { lrus: [FCC2] }));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ level: 'Warning', item: 'exec', devices: ['FCC-2'] });
    for (const name of ['[Calibrated Airspeed]', '[Baro Altitude]', '[Air Data Valid]']) expect(found[0].text).toContain(name);
  });

  it('is one for a root on redundant LRUs, and says what each of them receives where that differs', () => {
    const both = unread(program([], { lrus: [FCC2, FCC3] }));
    expect(both).toHaveLength(1);
    expect(both[0].devices).toEqual(['FCC-2', 'FCC-3']);
    const differ = unread(program([{ signal: CAS, lru: FCC2 }], { lrus: [FCC2, FCC3] }));
    expect(differ).toHaveLength(1);
    expect(differ[0].text).toMatch(/FCC-2 receives [^.]*\. FCC-3 receives [^.]*Airspeed/);
  });

  it('counts a port that leads to no block as read by none', () => {
    const p = program();
    expect(unread(p)[0].text).not.toContain('Airspeed');
    expect(unread({ ...p, blocks: p.blocks!.slice(0, 1) })[0].text).toContain('[Calibrated Airspeed]');
  });

  it('opens an accepted warning again when one more signal comes, and not when one is renamed', () => {
    const p = program([{ signal: CAS }]);
    const accepted = acceptWarning(p, unread(p)[0], 'The display shows them.', 'A reviewer', '2027-01-01');
    const sorted = (q: Project) => sortFindings({ findings: unread(q) }, q.dispositions);
    expect(sorted(accepted).accepted).toHaveLength(1);
    const renamed = { ...accepted, signals: accepted.signals.map((s) => (s.id === 'ICD-SIG-0612' ? { ...s, name: 'Pressure Altitude' } : s)) };
    expect(sorted(renamed).accepted).toHaveLength(1);
    expect(sorted({ ...accepted, blocks: program([]).blocks })).toMatchObject({ accepted: [], stale: [{}] });
  });
});

describe('a type that is not stated at the port itself', () => {
  it('is that of the port that is handed on', () => {
    const p = program([]);
    const sends = { ...p, blocks: [{ id: EXEC, name: 'exec', kind: 'code' as const, rateHz: 50, lrus: [uid('ADC-L')], ports: [
      { id: IN, name: 'raw', place: 1, direction: 'in' as const, type: { base: 'double', unit: 'm' } },
      { id: `${EXEC}-P200002`, name: 'cas', place: 2, direction: 'out' as const, passesOn: IN, icd: [{ id: `${EXEC}-P200002-B200001`, signal: CAS }] },
    ] }] };
    expect(ending(sends, ':unit').map((f) => f.text)).toEqual(['exec.cas is in m, and signal [Calibrated Airspeed] is in kt. Nothing is converted.']);
  });
});

describe('a float that is coarser than the signal', () => {
  const withStep = (resolution: string, base32: string) => {
    const p = program([{ signal: CAS, message: LEFT }], {}, { type: { base: base32, unit: 'kt' } });
    return { ...p, signals: p.signals.map((s) => (s.id === CAS ? { ...s, resolution, min: -512, max: 180 } : s)) };
  };
  it('is a warning, by the step of a float at the largest value', () => {
    // From 256 to 512 a float32 has steps of 2^-15.
    expect(ending(withStep('0.00001', 'float'), ':step').map((f) => [f.level, f.text])).toEqual([['Warning', expect.stringContaining('exec.cas_1 is a float, which has steps of 0.0000305')]]);
    expect(ending(withStep('0.0001', 'float'), ':step')).toEqual([]);
    expect(ending(withStep('0.00001', 'double'), ':step')).toEqual([]);
  });
});

describe('the work for a large program', () => {
  it('does not go through all messages for each port', () => {
    const p = program(Array.from({ length: 9 }, () => ({ signal: CAS })));
    let reads = 0;
    const counted = { ...p, messages: new Proxy(p.messages, { get: (t, k, r) => { if (typeof k === 'string' && /^\d+$/.test(k)) reads++; return Reflect.get(t, k, r) as unknown; } }) };
    const work = (ports: number) => { reads = 0; judged({ ...counted, messages: new Proxy(counted.messages, {}), blocks: program(Array.from({ length: ports }, () => ({ signal: CAS }))).blocks }); return reads; };
    work(1);
    expect(work(9) - work(1)).toBeLessThan(p.messages.length);
    expect(bindChoices(p, IN, FCC2).length).toBeGreaterThan(0);
  });
});
