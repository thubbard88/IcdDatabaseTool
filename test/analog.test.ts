import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fromFiles, toFiles } from '../src/storage/jsonFiles';
import { named } from '../src/storage/names';
import { referenceProblems, shapeProblems } from '../src/storage/validate';
import { attenuation, codesOf, commandCode, compliance, conversionOf, filterPoints, loading, noiseFreeStep, readings, scalingLine } from '../src/webview/lib/analog';
import { errorBudget } from '../src/webview/lib/analogBudget';
import { analogDelay, analogPaths, type AnalogDelay } from '../src/webview/lib/analogDelay';
import { analogItems } from '../src/webview/lib/analog';
import { outcomeTone } from '../src/webview/lib/timing';
import type { AnalogChannel, AnalogReceiverEnd, Project, StatedSpan } from '../src/webview/model/types';
import { A, analogProject, B, channelA, channelB, channelOf, editChannel, editReceiver, editSignal, editSource, strip, surfaceSignal, trimSignal } from './analogFixture';

describe('storage', () => {
  const dir = join(__dirname, 'fixtures/before-analog');
  const files = Object.fromEntries(readdirSync(dir).map((n) => [n, readFileSync(join(dir, n), 'utf8')]));
  it('loads a folder written before analog links, and writes it the same way every time', () => {
    const p = named(fromFiles(files));
    expect(p.realizations.length).toBeGreaterThan(0);
    // The first save brings the references to IDs. Files without any stay byte for byte the same.
    const written = toFiles(p);
    for (const n of ['signals.json', 'mechanical.json'].filter((x) => x in files)) expect(written[n]).toBe(files[n]);
    expect(toFiles(named(fromFiles(written)))).toEqual(written);
    expect(named(fromFiles(written))).toEqual(p);
  });
  it('round-trips a project with analog links', () => {
    const p = analogProject();
    expect(named(fromFiles(toFiles(p)))).toEqual(p);
  });
  it('refuses a shape the screens could not handle, and names the field', () => {
    const bad = (change: (c: AnalogChannel) => void) => { const p = analogProject(); change(channelOf(p, A)); return shapeProblems('realizations', p.realizations).map((x) => x.path.replace(/^\[\d+\]\./, '')); };
    expect(bad((c) => { (c.source.responseMs as { basis: string }).basis = 'guess'; })).toEqual(['channels[0].source.responseMs.basis']);
    expect(bad((c) => { (c.receivers[0].errors!.gain as { unit: string }).unit = '%'; })).toEqual(['channels[0].receivers[0].errors.gain.unit']);
    expect(bad((c) => { delete (c.receivers[0].muxMs as Partial<StatedSpan>).worst; })).toEqual(['channels[0].receivers[0].muxMs.worst']);
    expect(bad((c) => { (c as { quantity: string }).quantity = 'power'; })).toEqual(['channels[0].quantity']);
  });
  it('reports missing records and channel IDs used twice', () => {
    expect(referenceProblems(analogProject())).toEqual([]);
    const lost = editReceiver(editChannel(analogProject(), A, (c) => ({ ...c, id: B, signalId: 'ICD-SIG-9999' })), B, { device: 'GONE' });
    const text = referenceProblems(lost).filter((x) => x.where === 'analog').map((x) => `${x.item}: ${x.text}`);
    expect(text).toContain(`${B}: More than one analog channel has this ID.`);
    expect(text).toContain(`${B}: Refers to signal ICD-SIG-9999, which does not exist.`);
    expect(text).toContain(`${B}: Refers to device GONE, which does not exist.`);
  });
});

describe('scaling and codes', () => {
  it('example A: an input', () => {
    const c = channelA();
    const { codes, scale, offset, step } = conversionOf(c, c.receivers[0])!;
    expect(codes.lsb * 1000).toBeCloseTo(1.220703, 6);
    expect(scalingLine(c)!.slope * 1000).toBeCloseTo(66.6667, 4);
    expect(scale).toBeCloseTo(0.018311, 6);
    expect(step).toBe(scale);
    expect(offset).toBeCloseTo(-37.5, 9);
    const read = (deg: number) => codes.code(scalingLine(c)!.toElec(deg));
    expect([-30, 0, 30].map(read)).toEqual([410, 2048, 3686]);
    expect([410, 2048, 3686].map((n) => (scale * n + offset).toFixed(4))).toEqual(['-29.9927', '0.0000', '29.9927']);
    expect(scale * 4095 + offset).toBeCloseTo(37.4817, 4);
    expect([0.25, 4.75].map(codes.rawCode)).toEqual([205, 3891]);
    expect([-1, 9].map(codes.code)).toEqual([0, 4095]);
  });
  it('example B: an output, with and without the clamp', () => {
    const c = channelB();
    const { codes, scale, offset } = conversionOf(c, c.source)!;
    expect(codes.lsb * 1000).toBeCloseTo(4.882813, 6);
    expect(scale).toBeCloseTo(0.0012207, 8);
    expect(offset).toBe(0);
    expect([2, 0.5, 0, -0.5, -2].map((x) => commandCode(c, trimSignal, x))).toEqual([1638, 410, 0, -410, -1638]);
    expect(codes.elec(1638)).toBeCloseTo(7.998047, 6);
    expect(scale * 1638).toBeCloseTo(1.999512, 6);
    expect(commandCode(c, trimSignal, 2.5)).toBe(1638);
    expect(commandCode({ ...c, source: { ...c.source, clamp: false } }, trimSignal, 2.5)).toBe(2047);
  });
  it('a falling line has a negative scale and a positive step', () => {
    const c = { ...channelA(), scaling: { engLow: -30, engHigh: 30, elecLow: 4.5, elecHigh: 0.5 } };
    const x = conversionOf(c, c.receivers[0])!;
    expect(x.scale).toBeLessThan(0);
    expect(x.step).toBeCloseTo(0.018311, 6);
    expect(x.scale * 3686 + x.offset).toBeCloseTo(-29.9927, 4);
  });
  it('gives nothing, rather than zero, when an input is missing or impossible', () => {
    const c = channelA();
    expect(codesOf({ ...c.receivers[0], range: undefined })).toBeUndefined();
    expect(codesOf({ ...c.receivers[0], range: { low: 5, high: 0 } })).toBeUndefined();
    expect(codesOf({ ...c.receivers[0], converter: { bits: 12.5, coding: 'unsigned' } })).toBeUndefined();
    expect(scalingLine({ scaling: { engLow: 1, engHigh: 1, elecLow: 0, elecHigh: 5 } })).toBeUndefined();
    expect(conversionOf({ ...c, scaling: undefined }, c.receivers[0])).toBeUndefined();
  });
  it('the noise-free step is separate from the resolution, and no smaller', () => {
    const c = channelA();
    const [r] = c.receivers;
    expect(noiseFreeStep(c, r)!.elec * 1000).toBeCloseTo(4.028, 3);
    expect(noiseFreeStep(c, r)!.eng).toBeCloseTo(0.0604, 4);
    expect(noiseFreeStep(c, { ...r, errors: { ...r.errors, noise: { value: 0, unit: 'LSB', basis: 'datasheet' } } })!.eng).toBeCloseTo(0.0183, 4);
    expect(noiseFreeStep(c, { ...r, errors: {} })).toBeUndefined();
  });
});

describe('error budget', () => {
  const mv = (b: ReturnType<typeof errorBudget>) => b.terms.map((t) => (t.elec! * 1000).toFixed(4));
  it('example A: over at the worst case, within by RSS', () => {
    const c = channelA();
    const b = errorBudget(c, c.receivers[0], surfaceSignal);
    expect(mv(b)).toEqual(['10.0000', '10.0000', '4.0000', '0.6000', '5.2000', '7.8000', '0.4590', '2.4414', '5.0000', '1.2207', '2.5000', '1.8311', '0.6104', '1.6250', '3.2500', '3.2500']);
    expect([b.worst.elec * 1000, b.rss.elec * 1000].map((x) => x.toFixed(4))).toEqual(['59.7875', '19.2521']);
    expect([b.worst.eng!, b.rss.eng!].map((x) => x.toFixed(4))).toEqual(['0.8968', '0.2888']);
    expect([b.complete, b.result]).toEqual([true, 'over']);
    expect(b.terms.every((t) => t.basis)).toBe(true);
  });
  it('example B: a load adds no terms, and stated zeros count as stated', () => {
    const c = channelB();
    const b = errorBudget(c, c.receivers[0], trimSignal);
    expect(mv(b)).toEqual(['4.8828', '10.0000', '4.8828', '0.0000', '1.4648', '2.4414', '2.6000', '6.5000', '0.0000', '1.1998']);
    expect([b.worst.elec * 1000, b.rss.elec * 1000].map((x) => x.toFixed(4))).toEqual(['33.9717', '14.3610']);
    expect([b.worst.eng!, b.rss.eng!].map((x) => x.toFixed(5))).toEqual(['0.00849', '0.00359']);
    expect(b.result).toBe('pass');
  });
  it('is incomplete, with its known part and no pass, when a term is missing', () => {
    const c = channelB();
    delete c.source.errors!.gain;
    const b = errorBudget(c, c.receivers[0], trimSignal);
    expect([b.complete, b.result, b.missing]).toEqual([false, 'incomplete', ['gain of FCC-A']]);
    expect(b.worst.elec * 1000).toBeCloseTo(23.9717, 4);
    expect(b.terms.find((t) => t.key === 'gain')).toMatchObject({ missing: 'Not stated' });
    // The known part alone is already over: more terms cannot bring it back.
    expect(errorBudget(c, c.receivers[0], { ...trimSignal, accuracy: 0.001 }).result).toBe('fails');
    expect(errorBudget(c, c.receivers[0], strip({ ...trimSignal, accuracy: undefined })).result).toBe('no-limit');
  });
  it('needs the operating temperature', () => {
    const c = channelB();
    delete c.source.errors!.tempC;
    expect(errorBudget(c, c.receivers[0], trimSignal).missing).toContain('operating temperature of FCC-A');
  });
});

describe('loading', () => {
  const k = (value: number) => ({ value, basis: 'datasheet' as const });
  it('puts voltage receivers in parallel', () => {
    const c = channelB();
    const two = { ...c, receivers: [c.receivers[0], { ...c.receivers[0], device: 'X' }] };
    expect(loading(c).fraction! * 100).toBeCloseTo(0.015, 4);
    expect(loading(two)).toMatchObject({ loadOhm: 5000 });
    expect(loading(two).fraction).toBeCloseTo(1.5 / 5001.5, 12);
  });
  it('puts current receivers in series, and checks the compliance', () => {
    const c: AnalogChannel = { ...channelB(), quantity: 'current', scaling: { engLow: -2, engHigh: 2, elecLow: 4, elecHigh: 20 }, cable: { resistanceOhm: k(20) } };
    c.source = { ...c.source, impedanceOhm: k(1e6), complianceV: k(5.4) };
    c.receivers = [{ ...c.receivers[0], senseOhm: k(250) }];
    expect(loading(c).fraction).toBeCloseTo(270 / 1000270, 12);
    expect(compliance(c)).toMatchObject({ ok: true });
    expect(compliance(c)!.neededV).toBeCloseTo(5.4, 9);
    c.receivers.push({ ...c.receivers[0], device: 'X' });
    expect(compliance(c)).toMatchObject({ ok: false });
    expect(compliance(c)!.neededV).toBeCloseTo(10.4, 9);
    delete c.source.complianceV;
    expect(compliance(c)!.ok).toBeUndefined();
    expect(compliance(channelB())).toBeUndefined();
  });
  it('names what is missing', () => expect(loading({ ...channelB(), cable: undefined })).toEqual({ missing: ['cable resistance'] }));
});

describe('what the receiver reads', () => {
  const rows = (c: AnalogChannel, s = surfaceSignal) => Object.fromEntries(readings(c, c.receivers[0], s).map((r) => [r.key, r]));
  it('example A: every fault reads code 0 and is detected', () => {
    const r = rows(channelA());
    expect([r.low.code, r.high.code]).toEqual([410, 3686]);
    for (const key of ['unpowered', 'open', 'short']) expect(r[key]).toMatchObject({ elec: 0, code: 0, eng: -37.5, detected: true, state: 'ok' });
  });
  it('a fault that reads as a valid value is unsafe', () => {
    const r = rows(channelB(), trimSignal);
    expect(r.short).toMatchObject({ elec: 0, state: 'unsafe', verdict: 'No, reads as a valid value' });
    expect(r.open.state).toBe('unassessed');
    const high = channelA();
    high.receivers[0].openInput = 'floating';
    expect(rows(high).open.state).toBe('unsafe');
  });
  it('without thresholds a value outside the span is not called safe', () => {
    const c = channelA();
    delete c.receivers[0].invalidBelow;
    delete c.receivers[0].invalidAbove;
    expect(rows(c).short.state).toBe('unassessed');
  });
  it('a threshold the converter cannot reach detects nothing', () => {
    const c = channelA();
    c.receivers[0] = { ...c.receivers[0], openInput: 'high', invalidAbove: 5.5 };
    expect(rows(c).open).toMatchObject({ code: 4095, detected: false, state: 'unsafe' });
  });
  it('a threshold inside the valid span is called out', () => {
    const c = channelA();
    c.receivers[0].invalidBelow = 1;
    expect(rows(c).low).toMatchObject({ detected: true, state: 'unsafe' });
  });
});

describe('anti-aliasing', () => {
  it('example A', () => {
    const c = channelA();
    const db = filterPoints('receiver', c.receivers[0], 5).map((x) => x.db as number);
    expect(db[0]).toBeCloseTo(0.043, 3);
    expect(db[1]).toBeCloseTo(25.99, 2);
    expect(db[2]).toBeCloseTo(20.04, 2);
  });
  it('example B: the first image', () => expect(filterPoints('source', channelB().source, 2)).toMatchObject([{ hz: 98, db: expect.closeTo(0.93, 2) }]));
  it('does not guess', () => {
    expect(attenuation(undefined, 5)).toBe('the filter is not stated');
    expect(typeof attenuation({ response: 'other' }, 5)).toBe('string');
    expect(attenuation({ response: 'none' }, 5)).toBe(0);
  });
});

describe('delay', () => {
  const delays = (p: Project, id: string): AnalogDelay => { const item = analogItems(p).find((x) => x.channel.id === id)!; return analogDelay(p, item, item.channel.receivers[0]); };
  const fixed = (d: AnalogDelay) => d.terms.map((t) => `${t.key} ${t.ms!.nominal.toFixed(4)} ${t.ms!.worst.toFixed(4)}`);
  it('example A, with the response of the sensor inside the specified delay', () => {
    const d = delays(analogProject(), A);
    expect(fixed(d)).toEqual(['specified 20.0000 20.0000', 'filter 3.1831 3.1831', 'mux 0.0100 0.0100', 'acquire 0.0020 0.0020', 'sample 0.5000 1.0000', 'convert 0.0100 0.0100', 'transfer 0.0500 0.0500', 'read 2.5000 5.0000', 'method 0.0000 0.0000']);
    expect([d.nominalMs!, d.worstMs!, d.marginMs!].map((x) => x.toFixed(4))).toEqual(['26.2551', '29.2551', '10.7449']);
    expect(d).toMatchObject({ status: 'bounded', byEstimate: false, late: false, estimates: [] });
    expect(d.schedules[0].needMs).toBeCloseTo(0.176, 9);
    // 60 deg/s over the 1 ms of the converter and the 5 ms of the task.
    expect([d.error!.nominal, d.error!.worst].map((x) => x.toFixed(3))).toEqual(['0.180', '0.360']);
  });
  it('example A with interpolation', () => {
    const p = analogProject();
    p.devices.find((d) => d.id === 'DCU')!.sampling!.method = 'interp';
    expect(delays(p, A).worstMs!.toFixed(4)).toBe('35.2551');
  });
  it('example B, with the hold shown as zero', () => {
    const d = delays(analogProject(), B);
    expect(fixed(d)).toEqual(['specified 30.0000 30.0000', 'sourceTransfer 0.0200 0.0200', 'sourceConvert 0.0010 0.0010', 'settle 0.0500 0.0500', 'sourceFilter 0.7958 0.7958', 'hold 0.0000 0.0000', 'response 0.5000 1.0000']);
    expect([d.nominalMs!, d.worstMs!, d.marginMs!].map((x) => x.toFixed(4))).toEqual(['31.3668', '31.8668', '28.1332']);
    expect([d.error!.nominal, d.error!.worst].map((x) => x.toFixed(4))).toEqual(['0.0500', '0.1000']);
  });
  it('example C: an output into an input, each wait counted once', () => {
    const c: AnalogChannel = { ...channelA(), source: channelB().source };
    const p = editSignal(editChannel(analogProject(), A, () => c), surfaceSignal.id, { latencyMs: 30, endToEndMs: 45 });
    const d = delays(p, A);
    expect([d.nominalMs!, d.worstMs!, d.marginMs!].map((x) => x.toFixed(4))).toEqual(['37.1219', '40.1219', '4.8781']);
    expect(d.spacingMs).toEqual({ nominal: 10, worst: 10 + 1 + 5 });
    // Every figure is a datasheet limit here.
    expect(d.status).toBe('bounded');
    expect(outcomeTone(d)).toBe('ok');
  });
  it('a measured figure stays an estimate', () => {
    const p = editReceiver(analogProject(), A, { transferMs: { worst: 0.05, basis: 'measured' } });
    expect(delays(p, A)).toMatchObject({ status: 'estimated', estimates: ['transfer to software of DCU (measured)'] });
    expect(delays(editReceiver(p, A, { transferMs: { worst: 0.05, basis: 'datasheet' } }), A).status).toBe('bounded');
  });
  it('says when a source cannot meet the specified delay, with both numbers', () => {
    const at = (latencyMs: number, id: string) => delays(editSignal(editSignal(analogProject(), surfaceSignal.id, { latencyMs }), trimSignal.id, { latencyMs }), id).slow;
    expect(at(2, A)).toBeUndefined();
    expect(at(1, A)).toBe('SPT-L takes up to 2 ms to respond. That is longer than the specified delay of 1 ms.');
    expect(at(10, B)).toBeUndefined();
    expect(at(5, B)).toBe('A value can wait 10 ms, one period at 100 Hz, before it is sent. That is longer than the specified delay of 5 ms, which needs 200 Hz or faster.');
  });
  it('without a specified delay it is incomplete, and without a limit it has no verdict', () => {
    expect(delays(editSignal(analogProject(), surfaceSignal.id, { latencyMs: undefined }), A)).toMatchObject({ status: 'incomplete', worstMs: undefined, missing: ['Specified delay not set'] });
    const free = delays(editSignal(analogProject(), surfaceSignal.id, { endToEndMs: undefined }), A);
    expect(free).toMatchObject({ status: 'bounded', late: false, limitMs: undefined, marginMs: undefined });
    expect(free.worstMs!.toFixed(4)).toBe('29.2551');
    expect(outcomeTone(free)).toBeUndefined();
  });
  it('software-triggered conversion has no second wait', () => {
    const d = delays(editReceiver(analogProject(), A, { trigger: 'software', sampleRateHz: 200 }), A);
    expect(d.terms.find((t) => t.key === 'read')!.ms).toEqual({ nominal: 0, worst: 0 });
    expect(d.terms.find((t) => t.key === 'sample')!.ms).toEqual({ nominal: 2.5, worst: 5 });
  });
  it('is incomplete with a known part when a term is missing, and late when that part alone is over', () => {
    const p = editReceiver(analogProject(), A, { convertMs: undefined });
    expect(delays(p, A)).toMatchObject({ status: 'incomplete', worstMs: undefined, marginMs: undefined, late: false, missing: ['conversion of DCU is not stated'] });
    expect(delays(p, A).knownMs!.worst).toBeCloseTo(29.2451, 4);
    expect(delays(editSignal(p, surfaceSignal.id, { endToEndMs: 25 }), A)).toMatchObject({ status: 'incomplete', late: true });
    const negative = delays(editReceiver(p, A, { convertMs: { worst: -5, basis: 'datasheet' } }), A);
    expect(negative.missing).toEqual([expect.stringMatching(/^Invalid input: the worst conversion time of DCU is −.* ms, and must be zero or more$/)]);
  });
  it('an output or input that cannot keep its schedule is overloaded, with no finite figure', () => {
    for (const p of [editReceiver(analogProject(), A, { channelsInScan: 50 }), editReceiver(analogProject(), A, { channelsInScan: 50, transferMs: undefined })]) {
      const d = delays(p, A);
      expect(d).toMatchObject({ status: 'overloaded', late: true, worstMs: undefined, marginMs: undefined });
      expect(d.knownMs).toBeUndefined();
    }
    expect(delays(editSource(analogProject(), B, { convertMs: { worst: 11, basis: 'datasheet' } }), B).status).toBe('overloaded');
  });
  it('a channel takes the result of its slowest receiver', () => {
    let p = editChannel(analogProject(), A, (c) => ({ ...c, receivers: [...c.receivers, { ...(c.receivers[0] as AnalogReceiverEnd), device: 'FCC-B', trigger: 'software' }] }));
    p = { ...p, devices: p.devices.map((d) => (d.id === 'FCC-B' ? { ...d, ports: [...d.ports, { name: 'AIN1', bus: 'ANA-SPL', role: 'Receiver' as const }] } : d)), roles: { ...p.roles, 'ICD-MSG-0163': { ...p.roles['ICD-MSG-0163'], 'FCC-B': 'S' } } };
    const path = analogPaths(p).find((x) => x.channel.id === A)!;
    expect(path.results.map((r) => r.receiver)).toEqual(['DCU', 'FCC-B']);
    expect(path.governing!.receiver).toBe('DCU');
    expect(path.marginMs).toBe(path.governing!.marginMs);
    // The faster one with a gap leaves the channel open.
    const open = analogPaths(editReceiver(p, A, { transferMs: undefined }, 1)).find((x) => x.channel.id === A)!;
    expect(open).toMatchObject({ status: 'incomplete', marginMs: undefined });
  });
});
