import { describe, expect, it } from 'vitest';
import { decode, encode, run, type Value } from '../examples/simulation/harness.mjs';
import { busBounds } from '../src/webview/lib/busBound';
import { estimateMs } from '../src/webview/lib/timing';
import { vectorsOf } from '../src/webview/lib/codec/vectors';
import { wireFrames } from '../src/webview/lib/codec/wireFrames';
import { simulationFile, simulationText } from '../src/webview/lib/simulation/build';
import type { SimulationFile, Source } from '../src/webview/lib/simulation/file';
import { readOnLoss, readTime } from '../src/webview/lib/simulation/words';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { exampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { design, kinds, words } from './codec/fixture';
import { faults } from './simulationSchema';

const SOURCE: Source = { kind: 'working copy', checksum: '0'.repeat(64) };
/** The three ADCs and four FCCs, with a change. */
function example(change: (p: Project) => void = () => {}): Project {
  const p = redundantExample();
  change(p);
  return p;
}
/** The same, where nobody has said what a receiver does without a value. */
const unsaid = () => example((p) => { for (const s of p.signals) { delete s.staleAfter; delete s.valueOnLoss; } });
/** Frames that only CAN FD can carry, with values across bytes, far from the start and in both byte orders. */
const long = () => design({ name: 'CANFD-T', protocol: 'CAN FD', settings: [['Identifier length', '29-bit']] }, [
  { name: 'Little', address: '0x18FF0001', bytes: 64, order: 'little', numbering: 'lsb0', fields: [
    { name: 'first', start: 0, len: 64, code: { value: 'i64', raw: 'i64' } }, { name: 'across', start: 250, len: 37, code: { value: 'u64', raw: 'u64' } }, { name: 'last', start: 501, len: 11, code: { value: 'double', raw: 'i16', scale: 0.125 } },
  ] },
  { name: 'Big', address: '0x18FF0002', bytes: 12, order: 'big', numbering: 'msb0', fields: [{ name: 'real', start: 32, len: 32, code: { value: 'float', raw: 'float' } }, { name: 'late', start: 83, len: 13, code: { value: 'float', raw: 'u16', scale: 0.0625 } }] },
]);
const system = (p: Project) => simulationFile(p, SOURCE);
const idOf = (f: SimulationFile, name: string) => [...f.lrus, ...f.buses, ...f.signals].find((x) => x.name === name)!.id;
const subscription = (f: SimulationFile, lru: string, source: string) => f.subscriptions.find((s) => s.lru === idOf(f, lru) && s.source === idOf(f, source))!;
const gap = (f: SimulationFile, code: string) => f.notModelled.find((g) => g.code === code);
const named = (f: SimulationFile, code: string) => gap(f, code)?.items.map((x) => x.id) ?? [];

/** Every null in a file with the ID of the record around it. */
function nulls(x: unknown, id = ''): string[] {
  if (x === null) return [id];
  if (Array.isArray(x)) return x.flatMap((y) => nulls(y, id));
  if (typeof x !== 'object') return [];
  const own = (x as { id?: string }).id ?? id;
  return Object.values(x!).flatMap((y) => nulls(y, own));
}
/** References that lead nowhere. */
function loose(f: SimulationFile): string[] {
  const has = (list: { id: string }[], id: string | null) => id === null || list.some((x) => x.id === id);
  const port = (r: { lru: string; port: string }) => !!f.lrus.find((l) => l.id === r.lru)?.ports.some((x) => x.id === r.port);
  return [
    ...f.lrus.flatMap((l) => l.ports.filter((x) => x.bus !== undefined && !has(f.buses, x.bus)).map((x) => `${l.id}/${x.id}`)),
    ...f.messages.flatMap((m) => [...(has(f.lrus, m.publisher) ? [] : [m.id]), ...m.signals.filter((s) => !has(f.signals, s))]),
    ...f.transmissions.filter((t) => !has(f.messages, t.message) || !has(f.buses, t.bus) || !t.from.every(port) || t.frames.some((x) => x.signals?.some((s) => !has(f.signals, s)))).map((t) => t.id),
    ...f.subscriptions.filter((s) => !has(f.lrus, s.lru) || !has(f.lrus, s.source) || !has(f.messages, s.message) || s.paths.some((x) => !has(f.transmissions, x.transmission) || ![...x.from, ...x.to].every(port))).map((s) => s.id),
  ];
}
/** Values that tell the ADCs apart: 100, 200 and 300. */
const apart = (f: SimulationFile) => ({ values: (e: { source: string }, s: { type: string }) => (s.type === 'bool' ? true : 100 * (1 + ['ADC-L', 'ADC-C', 'ADC-R'].findIndex((n) => idOf(f, n) === e.source))) });

describe('the file for simulation', () => {
  const p = example();
  const f = system(p);

  it('follows its schema, leads nowhere wrong, and names every null it has', () => {
    const files = [f, system(unsaid()), system(exampleProject()), ...[p, exampleProject()].flatMap((x) => x.devices.map((d) => simulationFile(x, SOURCE, d.id)))];
    for (const x of files) {
      expect(faults(JSON.parse(simulationText(x)))).toEqual([]);
      expect(loose(x)).toEqual([]);
      const items = new Set(x.notModelled.flatMap((g) => g.items.map((i) => i.id)));
      expect(nulls({ ...x, lrus: x.lrus.map((l) => ({ ...l, ports: l.ports.map((y) => ({ ...y, id: `${l.id}/${y.id}` })) })) }).filter((id) => !items.has(id))).toEqual([]);
    }
  });
  it('has each of three identical LRUs as a source of its own', () => {
    expect(new Set(f.messages.map((m) => m.name)).size).toBe(1);
    expect(f.messages.map((m) => m.publisher)).toEqual(['ADC-L', 'ADC-C', 'ADC-R'].map((n) => idOf(f, n)));
    expect(new Set(f.messages.map((m) => m.definition!.revisionId)).size).toBe(1);
    const fcc2 = f.subscriptions.filter((s) => s.lru === idOf(f, 'FCC-2'));
    expect(fcc2.map((s) => [s.source, s.input!.name, s.variables[0].variable])).toEqual([[idOf(f, 'ADC-L'), 'Air data 1', 'air_1.cas_kt'], [idOf(f, 'ADC-C'), 'Air data 2', 'air_2.cas_kt']]);
    expect(fcc2.map((s) => s.paths.map((x) => x.to[0].port))).toEqual([['P1'], ['P2']]);
    expect(f.lrus.find((l) => l.name === 'ADC-C')!.redundancy).toEqual({ group: 'ADC', channel: 'C' });
  });
  it('is the same to the byte for the same content, in whatever order it is stored', () => {
    const turned = example((x) => { for (const k of ['devices', 'buses', 'signals', 'messages', 'realizations'] as const) (x[k] as unknown[]).reverse(); });
    expect(simulationText(system(example()))).toBe(simulationText(f));
    expect(simulationText(system(turned))).toBe(simulationText(f));
  });
  it('says what the times rest on', () => {
    const [frame] = f.transmissions[0].frames;
    expect(frame).toMatchObject({ rateHz: 50, busTime: { basis: 'bounded' } });
    expect(f.lrus.find((l) => l.name === 'FCC-1')!.sampling).toMatchObject({ rateHz: 100, method: { id: 'zoh', basis: 'stated' } });
    expect(f.lrus.find((l) => l.name === 'ADC-L')!.sampling).toBeUndefined();
    const bare = system(example((x) => { delete x.devices.find((d) => d.id === 'FCC-1')!.sampling; }));
    expect(bare.lrus.find((l) => l.name === 'FCC-1')!.sampling).toMatchObject({ rateHz: null, method: { id: 'zoh', basis: 'assumed' } });
    expect([named(bare, 'sampling-rate'), named(bare, 'sampling-method')]).toEqual([[idOf(bare, 'FCC-1')], [idOf(bare, 'FCC-1')]]);
  });
  it('names what the ICD does not say, and passes words on without guessing', () => {
    const none = system(unsaid());
    expect(named(none, 'stale-after')).toEqual(none.signals.map((s) => s.id));
    expect(none.signals.every((s) => s.stale.afterMs === null && s.loss.use === null)).toBe(true);
    const words = system(example((x) => { Object.assign(x.signals[0], { staleAfter: '3 frames', valueOnLoss: 'the other ADC' }); }));
    const id = words.signals.find((s) => s.stale.text === '3 frames')!.id;
    expect(words.signals.find((s) => s.id === id)).toMatchObject({ stale: { text: '3 frames', afterMs: null }, loss: { text: 'the other ADC', use: null } });
    expect(gap(words, 'stale-after-words')!.items).toEqual([{ kind: 'signal', id, detail: '3 frames' }]);
    expect(named(words, 'stale-after')).toEqual([]);
    for (const code of ['source-selection', 'sender-values', 'phase', 'bus-behaviour', 'faults']) expect(gap(f, code)!.why).toBe('outside-icd');
    expect(gap(f, 'input-open')!.items.map((x) => x.detail)).toEqual(['Air data 2.', 'Air data 2.']);
  });
  it('passes on no number that cannot be right', () => {
    const odd = system(example((x) => {
      const [first, second] = x.realizations.map((r) => r.frames[0]);
      Object.assign(first, { rateHz: NaN, jitterMs: -1, payloadBytes: 9 });
      Object.assign(second, { rateHz: 0, address: 'none' });
      x.buses[2].bitRate = -5;
      Object.assign(x.devices.find((d) => d.id === 'FCC-1')!, { sampling: { method: 'gone', rateHz: 0 } });
      Object.assign(x.signals[0], { latencyMs: 0 });
    }));
    expect(faults(JSON.parse(simulationText(odd)))).toEqual([]);
    const [first, second, third] = odd.transmissions.map((t) => t.frames[0]);
    expect(first).toMatchObject({ rateHz: null, jitterMs: null, payloadBytes: null, busTime: null });
    expect(second).toMatchObject({ rateHz: null, address: null });
    expect(third.busTime).toBeNull();
    expect(odd.lrus.find((l) => l.name === 'FCC-1')!.sampling).toEqual({ method: null, rateHz: null });
    expect([named(odd, 'frame-rate'), named(odd, 'frame-size'), named(odd, 'bit-rate')]).toEqual([[first.id, second.id], [first.id], [idOf(odd, 'CAN-C')]]);
    expect(run(odd).assumptions.find((x) => x.startsWith('Not sent'))).toContain(first.id);
  });
  it('says why a frame has no encoding', () => {
    const s = system(exampleProject());
    const of = (code: string, id: string) => gap(s, code)?.items.find((x) => x.id === id);
    expect(of('encoding', 'ICD-PHY-0302-F2')!.detail).toBe('No field layout yet.');
    expect(of('encoding-protocol', 'ICD-PHY-0307-F1')).toBeTruthy();
    expect(of('encoding', 'ICD-PHY-0307-F1')).toBeUndefined();
    // Two buses that code would call the same are no reason.
    const twice = system(example((x) => { x.buses.push({ ...x.buses[0], id: 'ICD-BUS-0999', name: x.buses[0].name.replace('-', '_') }); }));
    expect(twice.transmissions.every((t) => t.frames[0].encoding)).toBe(true);
  });
  it('does not take the stored priorities for the order on the bus', () => {
    const p = kinds();
    Object.assign(p.realizations[0].frames[0], { address: '', priority: 1 });
    const [bus] = p.buses;
    const bounds = busBounds(p, bus);
    const [id, ms] = [...bounds].flatMap(([k, b]) => (b.status === 'unknown' && b.ms !== undefined ? [[k, b.ms] as const] : []))[0];
    expect(ms).not.toBe(estimateMs(p, bus));
    expect(system(p).transmissions.flatMap((t) => t.frames).find((x) => x.id === id)!.busTime).toMatchObject({ basis: 'estimated', worstMs: ms });
  });
  it('names a subscription that nothing brings', () => {
    const cut = system(example((x) => { x.devices.find((d) => d.id === 'ADC-C')!.ports[0].bus = ''; }));
    expect(cut.subscriptions.filter((s) => !s.paths.length).map((s) => s.id)).toEqual(named(cut, 'no-delivery'));
    expect(named(cut, 'no-delivery')).toHaveLength(2);
    expect(cut.lrus.find((l) => l.name === 'ADC-C')!.ports[0]).not.toHaveProperty('bus');
  });
  it('has for one LRU what it sends and reads, and the other ends', () => {
    const one = simulationFile(p, SOURCE, 'FCC-2');
    expect(one.scope).toEqual({ kind: 'lru', lru: idOf(f, 'FCC-2') });
    expect(one.lrus.map((l) => [l.name, !!l.peer]).sort()).toEqual([['ADC-C', true], ['ADC-L', true], ['FCC-2', false]]);
    expect(one.subscriptions.map((s) => s.source)).toEqual([idOf(f, 'ADC-L'), idOf(f, 'ADC-C')]);
    expect(simulationFile(p, SOURCE, 'ADC-C').subscriptions.map((s) => s.lru)).toEqual([idOf(f, 'FCC-2'), idOf(f, 'FCC-3')]);
    // FCC-3 reads ADC-R on another port, which is not what this file is about.
    expect(simulationFile(p, SOURCE, 'ADC-C').lrus.find((l) => l.name === 'FCC-3')!.ports.map((x) => x.id)).toEqual(['P1']);
    expect(() => simulationFile(p, SOURCE, 'ADC-X')).toThrow('There is no LRU ADC-X.');
    const sample = exampleProject();
    const part = simulationFile(sample, SOURCE, 'ADC-1');
    expect(named(part, 'other-frames').length).toBeGreaterThan(0);
    expect(named(system(sample), 'other-frames')).toEqual([]);
  });
  it('lists links that it has no place for', () => {
    const sample = exampleProject();
    const all = system(sample);
    expect(named(all, 'discrete').sort()).toEqual(sample.discreteLinks.flatMap((l) => l.discretes.map((d) => d.id)).sort());
    expect(named(all, 'analog-channel')).toEqual([]);
    expect(named(all, 'analog').sort()).toEqual(sample.realizations.filter((r) => !r.example).flatMap((r) => (r.channels ?? []).map((c) => c.id)).sort());
  });
});

describe('stale and lost in words', () => {
  it('reads a time only with its unit', () => {
    expect(['100 ms', '0.5 s', '250µs', '100', '0 ms', '3 frames', 'about 100 ms', ''].map(readTime)).toEqual([100, 500, 0.25, undefined, undefined, undefined, undefined, undefined]);
  });
  it('reads a value on loss only where it leaves no doubt', () => {
    const kt = { type: 'float' as const, unit: 'kt' };
    expect(readOnLoss('The last valid value.', kt)).toEqual({ action: 'hold' });
    expect(readOnLoss('mark invalid', kt)).toEqual({ action: 'invalid' });
    expect(['−5 kt', '0', '0 m/s', 'zero'].map((x) => readOnLoss(x, kt))).toEqual([{ action: 'value', value: -5 }, { action: 'value', value: 0 }, undefined, undefined]);
    expect([readOnLoss('False', { type: 'bool' }), readOnLoss('0', { type: 'bool' })]).toEqual([{ action: 'value', value: false }, undefined]);
    const mode = { type: 'enum' as const, enumValues: [{ value: 3, name: 'OFF', meaning: '' }] };
    expect([readOnLoss('OFF', mode), readOnLoss('3', mode)]).toEqual([{ action: 'value', value: 3 }, undefined]);
  });
});

describe('the example harness', () => {
  const p = example();
  const f = system(p);
  const before = JSON.stringify(p);
  const [cas, valid] = [idOf(f, '[Calibrated Airspeed]'), idOf(f, '[Air Data Valid]')];
  const [fromL, fromC] = [subscription(f, 'FCC-2', 'ADC-L').id, subscription(f, 'FCC-2', 'ADC-C').id];
  const readsOf = (r: ReturnType<typeof run>, id: string, signal = cas) => r.reads.filter((x) => x.subscription === id && x.signal === signal);
  const at = (r: ReturnType<typeof run>, id: string, tMs: number, signal = cas) => readsOf(r, id, signal).find((x) => x.tMs === tMs)!;

  it('delivers two identical LRUs as two sources', () => {
    const r = run(f, apart(f));
    expect(readsOf(r, fromL)).toHaveLength(101);
    expect([at(r, fromL, 10), at(r, fromC, 10)]).toMatchObject([{ state: 'ok', value: 100 }, { state: 'ok', value: 200 }]);
    expect(readsOf(r, fromL).filter((x) => x.state !== 'ok').map((x) => x.tMs)).toEqual([0]);
    expect(run(f, apart(f))).toEqual(r);
  });
  it('sends and reads the bytes of the wire codecs', () => {
    const [frame] = f.transmissions[0].frames;
    expect(frame.encoding!.fields.find((x) => x.signalId === cas)!.bits).toHaveLength(16);
    const { sent, assumptions } = run(f, apart(f));
    expect(sent.every((x) => x.bytes?.length === 8)).toBe(true);
    expect(assumptions.some((x) => x.startsWith('Values arrive as they were sent'))).toBe(false);
    const protocols = new Set<string>();
    const sizes = new Set<number>();
    let n = 0;
    const options = { outOfRange: 'refuse', label: 'sent' } as const;
    for (const q of [p, kinds(), long(), words(), words('Even')]) for (const frames of system(q).transmissions.map((t) => t.frames)) for (const x of frames.filter((y) => y.encoding)) {
      const wire = q.buses.flatMap((b) => wireFrames(q, b.name).frames).find((w) => w.frameId === x.id)!;
      const plain = (values: Record<string, unknown>) => Object.fromEntries(wire.fields.map((w) => [w.name, (values[`${w.name}_valid`] === false ? null : typeof values[w.name] === 'bigint' && Number.isSafeInteger(Number(values[w.name])) ? Number(values[w.name]) : values[w.name]) as Value]));
      for (const v of vectorsOf(wire, options)) {
        if (v.encode?.status === 'OK') { expect([...encode(x.encoding!, x.address!.number, plain(v.values!))], v.name).toEqual(v.encode.data); n++; } else if (v.encode) expect(() => encode(x.encoding!, x.address!.number, plain(v.values!)), v.name).toThrow();
        if (v.decode?.status === 'OK') {
          const got = decode(x.encoding!, Uint8Array.from(v.data!));
          for (const [name, value] of Object.entries(plain(v.decode.values!))) if (typeof value === 'number') expect(got[name], v.name).toBeCloseTo(value, 3); else expect(got[name], v.name).toBe(value);
        } else if (v.decode && v.decode.status !== 'LABEL') expect(() => decode(x.encoding!, Uint8Array.from(v.data!)), v.name).toThrow();
      }
      protocols.add(x.encoding!.protocol);
      sizes.add(x.encoding!.bytes);
    }
    const half = { ...frame.encoding!, fields: frame.encoding!.fields.filter((x) => x.signalId === cas) };
    const [{ name, scale, offset }] = half.fields;
    expect([...encode(half, undefined, { [name]: offset + 2.5 * scale })]).toEqual([...encode(half, undefined, { [name]: offset + 3 * scale })]);
    expect(n).toBeGreaterThan(50);
    expect([...protocols].sort()).toEqual(['ARINC 429', 'CAN', 'CAN FD']);
    expect([...sizes].sort((a, b) => a - b)).toEqual([4, 8, 12, 64]);
  });
  it('sends a value that is not valid, and uses the value on loss for it', () => {
    const g = system(example((x) => { for (const r of x.realizations) for (const y of r.frames[0].layout!.fields) if (y.signalId === cas && y.code && !Array.isArray(y.code)) y.code.invalid = [65535]; }));
    const r = run(g, { values: (e, s) => (s.type === 'bool' ? true : s.id === cas && e.tMs >= 500 ? null : 100) });
    expect([at(r, fromL, 490), at(r, fromL, 510)]).toMatchObject([{ state: 'ok', value: 100 }, { state: 'invalid', value: 100 }]);
  });
  it('shows with the example as it is that one source is stale when ADC-L is lost', () => {
    const g = system(redundantExample());
    expect(['stale-after', 'value-on-loss', 'value-on-loss-words', 'encoding'].flatMap((code) => named(g, code))).toEqual([]);
    const adc = idOf(g, 'ADC-L');
    const r = run(g, { ...apart(g), drop: (e) => e.source === adc && e.tMs >= 300 });
    expect([at(r, fromL, 370), at(r, fromL, 500)]).toMatchObject([{ state: 'ok', value: 100 }, { state: 'stale', value: 100 }]);
    expect(readsOf(r, fromC).filter((x) => x.tMs > 10 && x.state !== 'ok')).toEqual([]);
  });
  it('loses the frames that are dropped, from one source only', () => {
    const adc = idOf(f, 'ADC-C');
    const r = run(f, { ...apart(f), drop: (e) => e.source === adc && e.tMs >= 200 && e.tMs < 260 });
    expect(r.sent.filter((x) => x.lost).map((x) => x.tMs)).toEqual([200, 220, 240]);
    expect(at(r, fromC, 260)).toMatchObject({ state: 'ok', ageMs: 80 });
    expect(at(r, fromL, 260)).toMatchObject({ state: 'ok', ageMs: 20 });
  });
  it('makes a source stale after the time in the ICD, and uses the value on loss', () => {
    const adc = idOf(f, 'ADC-C');
    const r = run(f, { ...apart(f), drop: (e) => e.source === adc && e.tMs >= 200 && e.tMs < 600 });
    // The last frame arrives shortly after 180 ms.
    expect([at(r, fromC, 280).state, at(r, fromC, 290).state, at(r, fromC, 610).state]).toEqual(['ok', 'stale', 'ok']);
    expect([at(r, fromC, 290).value, at(r, fromC, 290, valid).value]).toEqual([200, false]);
    expect(readsOf(r, fromL).some((x) => x.state === 'stale')).toBe(false);
  });
  it('shows that data that is sent again and again is old, although it is not stale', () => {
    const r = run(f, { values: (e, s) => (s.type === 'bool' ? true : 100 + Math.round(e.tMs / 20)), freeze: (e) => e.source === idOf(f, 'ADC-L') && e.tMs >= 200 });
    expect(at(r, fromL, 900)).toMatchObject({ state: 'ok', value: 109, ageMs: 720 });
    expect(at(r, fromC, 900).ageMs).toBe(20);
  });
  it('sends later with jitter', () => {
    const r = run(f, { ...apart(f), jitterMs: (e) => (e.n % 2) * 5 });
    expect(r.sent.filter((x) => x.source === idOf(f, 'ADC-L')).slice(0, 4).map((x) => x.tMs)).toEqual([0, 25, 40, 65]);
  });
  it('cuts a wire at the sender, at one receiver, or a whole bus', () => {
    const states = (cuts: NonNullable<Parameters<typeof run>[1]>['cuts']) => {
      const r = run(f, { ...apart(f), cuts });
      return Object.fromEntries(f.subscriptions.map((s) => [`${f.lrus.find((l) => l.id === s.source)!.name}>${f.lrus.find((l) => l.id === s.lru)!.name}`, at(r, s.id, 1000).state]));
    };
    const ok = { 'ADC-L>FCC-1': 'ok', 'ADC-L>FCC-2': 'ok', 'ADC-C>FCC-2': 'ok', 'ADC-C>FCC-3': 'ok', 'ADC-R>FCC-3': 'ok', 'ADC-R>FCC-4': 'ok' };
    expect(states([])).toEqual(ok);
    expect(states([{ lru: idOf(f, 'ADC-C'), port: 'P1', fromMs: 500 }])).toEqual({ ...ok, 'ADC-C>FCC-2': 'stale', 'ADC-C>FCC-3': 'stale' });
    expect(states([{ lru: idOf(f, 'FCC-2'), port: 'P2', fromMs: 500 }])).toEqual({ ...ok, 'ADC-C>FCC-2': 'stale' });
    expect(states([{ bus: idOf(f, 'CAN-A') }])).toEqual({ ...ok, 'ADC-L>FCC-1': 'stale', 'ADC-L>FCC-2': 'stale' });
    const sent = run(f, { cuts: [{ lru: idOf(f, 'ADC-C'), port: 'P1', fromMs: 500 }] }).sent.filter((x) => x.lost);
    expect(sent.map((x) => [x.source, x.lost]).every(([source, lost]) => source === idOf(f, 'ADC-C') && lost === 'cut')).toBe(true);
    expect(sent[0].tMs).toBe(500);
    expect(() => run(f, { cuts: [{ lru: idOf(f, 'ADC-C'), port: 'P9' }] })).toThrow('no port P9');
  });
  it('changes neither the file nor the ICD, and says what it assumes', () => {
    expect(JSON.stringify(p)).toBe(before);
    expect(simulationText(system(p))).toBe(simulationText(f));
    const open = run(system(unsaid()));
    expect(open.assumptions.some((x) => x.startsWith('Never becomes stale') && x.includes('[Baro Altitude]'))).toBe(true);
    expect(open.assumptions.some((x) => x.startsWith('Frames do not wait'))).toBe(true);
    expect([...new Set(open.reads.map((x) => x.state))].sort()).toEqual(['none', 'unjudged']);
  });
});
