import { describe, expect, it } from 'vitest';
import { applyAssignment, proposeAssignment } from '../src/webview/lib/autoAssign';
import { responseTime, busBounds } from '../src/webview/lib/busBound';
import { busLoad, frameBits } from '../src/webview/lib/busLoad';
import { runChecks } from '../src/webview/lib/checks';
import { assess, boundsProblems } from '../src/webview/lib/encoding';
import { frameSignals, rateNote } from '../src/webview/lib/frames';
import { carrierBuses, receiversOn, routingIssues } from '../src/webview/lib/routing';
import { timingPaths } from '../src/webview/lib/timing';
import { setDeviceSampling } from '../src/webview/lib/sampling';
import { whatIfFaster } from '../src/webview/lib/timingWhatIf';
import { sampleProject } from '../src/webview/model/sample';
import { migrateCanFd } from '../src/webview/lib/protocols/migrateCanFd';
import type { Bus, CodeField, Frame, Layout, Port, Project, Realization, Signal } from '../src/webview/model/types';
import { named } from '../src/storage/names';
import { format3 } from './folder';
import { fromFiles, toFiles } from './present';

const bus = (name: string, over: Partial<Bus> = {}): Bus => ({ ...sampleProject().buses[0], id: 'id-' + name, name, ...over });
const device = (id: string, ports: Port[]) => ({ ...sampleProject().devices[0], id, title: id, ports });
const port = (on: string, role?: Port['role']): Port => ({ ...sampleProject().devices[0].ports[0], name: 'P-' + on, bus: on, role });
const signal = (id: string, over: Partial<Signal> = {}): Signal => ({ id, name: `[${id}]`, type: 'float', rateHz: 10, latencyMs: 500, endToEndMs: 1000, ...over }) as Signal;
const real = (id: string, on: string, over: Partial<Realization> = {}): Realization => ({ id, messageId: 'M', bus: on, title: '', frames: [{ id: id + '-F1', rateHz: 10, payloadBytes: 8 }], ...over });

/** TX publishes M to RX, with ports and realizations to taste. */
function network(tx: Port[], rx: Port[], realizations: Realization[]): Project {
  return {
    ...sampleProject(), signals: [signal('S')], messages: [{ id: 'M', name: 'M', subsystemId: 'air', signalIds: ['S'] }] as Project['messages'],
    buses: [bus('A'), bus('B')], devices: [device('TX', tx), device('RX', rx)], roles: { M: { TX: 'P', RX: 'S' } },
    realizations, mappings: [], connectors: [], discreteLinks: [],
  };
}

describe('routes (#3)', () => {
  const both = [real('R1', 'A'), real('R2', 'B')];
  it('reports a subscriber that no bus joins to the publisher, and gives it no delay', () => {
    const p = network([port('A')], [port('B')], both);
    const found = routingIssues(p).filter((i) => i.level === 'Error');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ name: 'M' });
    expect(found[0].devices.sort()).toEqual(['RX', 'TX']);
    expect(found[0].detail).toMatch(/RX can receive on B, but TX sends it only on A/);
    expect(receiversOn(p, p.messages[0], 'B')).toEqual([]);
    expect(timingPaths(p).filter((t) => t.receivers.length)).toEqual([]);
  });
  it('a common bus clears it, and an orphan realization is still named', () => {
    const p = network([port('A')], [port('A'), port('B')], both);
    expect(routingIssues(p).filter((i) => i.level === 'Error')).toEqual([]);
    expect(routingIssues(p).map((i) => i.detail).join()).toMatch(/R2 puts it on B, where TX cannot transmit/);
  });
  it('honours port direction, and lets ports without a role do both', () => {
    const one = [real('R1', 'A')];
    expect(routingIssues(network([port('A', 'Receiver')], [port('A')], one)).map((i) => i.detail).join()).toMatch(/TX publishes but its port on A can only receive/);
    expect(routingIssues(network([port('A')], [port('A', 'Transmitter')], one)).map((i) => i.detail).join()).toMatch(/RX is a receiver of it, but its port on A can only transmit/);
    expect(routingIssues(network([port('A', 'Transmitter')], [port('A', 'Receiver')], one))).toEqual([]);
    expect(routingIssues(network([port('A')], [port('A')], one))).toEqual([]);
  });
  it('keeps redundant paths, and an example is not a path', () => {
    expect(carrierBuses(network([port('A'), port('B')], [port('A'), port('B')], both), 'M', 'RX')).toEqual(['A', 'B']);
    const p = network([port('A')], [port('A')], [real('X', 'A', { example: true })]);
    expect(carrierBuses(p, 'M', 'RX')).toEqual([]);
    expect(routingIssues(p).length).toBeGreaterThan(0);
  });
});

describe('frames through Apply and reload (#4)', () => {
  const p = sampleProject();
  const proposal = proposeAssignment(p, 'ICD-MSG-0142', { replace: true });
  const after = named(fromFiles(toFiles(applyAssignment(p, proposal))));
  it('keeps every layout exactly as proposed', () => {
    for (const pr of proposal.realizations) {
      const stored = after.realizations.find((r) => r.id === pr.realization.id)!;
      expect(stored.frames.map((f) => f.layout)).toEqual(pr.frames.map((f) => f.layout));
      expect(new Set(stored.frames.map((f) => f.id)).size).toBe(pr.frames.length);
    }
    expect(proposal.realizations.map((r) => r.frames.length)).toEqual([3, 5]);
  });
  it('finds an overlap in the last frame', () => {
    const q = structuredClone(after);
    const last = q.realizations.find((r) => r.id === 'ICD-PHY-0302')!.frames.at(-1)!;
    const fields = last.layout!.fields.filter((f) => f.signalId);
    fields[1].start = fields[0].start;
    expect(runChecks(q).findings.some((f) => f.record === 'ICD-PHY-0302' && /^Label 270: .* overlap/.test(f.text))).toBe(true);
  });
  it('moves an older layout to the frame it describes and guesses nothing else', () => {
    const files = format3(p);
    const old = JSON.parse(files['realizations.json']) as Record<string, unknown>[];
    for (const r of old) {
      const frames = r.frames as Record<string, any>[];
      const at = frames.find((f) => f.layout);
      if (at) {
        r.layout = { ...at.layout, ...(frames.length > 1 ? { frame: at.label } : {}) };
        r.code = { ...at.code, id: r.id === 'ICD-PHY-0301' ? '[FRAME ID]' : at.address };
      }
      r.frames = frames.map(({ id: _i, layout: _l, code: _c, address: _a, ...f }) => f);
    }
    const back = named(fromFiles({ ...files, 'realizations.json': JSON.stringify(old) })).realizations;
    expect(back.find((r) => r.id === 'ICD-PHY-0302')!.frames.map((f) => !!f.layout)).toEqual([true, false, false, false]);
    const can = back.find((r) => r.id === 'ICD-PHY-0301')!.frames[0];
    expect(can).toMatchObject({ id: 'ICD-PHY-0301-F1', code: { bytes: 8 } });
    expect(can.address).toBeUndefined();
    // A label that matches no frame is set aside and reported, not attached to the first one.
    old.find((r) => r.id === 'ICD-PHY-0302')!.layout = { ...(old.find((r) => r.id === 'ICD-PHY-0302')!.layout as object), frame: '777' };
    const lost = named(fromFiles({ ...files, 'realizations.json': JSON.stringify(old) }));
    expect(lost.realizations.find((r) => r.id === 'ICD-PHY-0302')!.frames.every((f) => !f.layout)).toBe(true);
    expect(runChecks(lost).findings.some((f) => /matches none of its frames/.test(f.text))).toBe(true);
  });
});

describe('range and resolution (#5)', () => {
  const layout = (start: number, len: number, unit: Layout['unit'] = 'bit'): Layout => ({ unit, total: unit === 'bit' ? 64 : 8, perRow: 8, major: 8, reversed: false, origin: 0, colLeft: '', colRight: '', tickNote: '', fields: [{ tag: 'X', name: 'X', start, len, color: '', detail: '' }] });
  const judge = (s: Partial<Signal>, c: Partial<CodeField>, len = 16, unit: Layout['unit'] = 'bit') => { const l = layout(0, len, unit); return assess(signal('S', s), l, l.fields[0], { name: 'x', value: 'float', raw: 'u16', ...c }); };
  const alter = (name: string, change: Partial<CodeField>) => { const p = sampleProject(); Object.assign(p.realizations[0].frames[0].layout!.fields.find((f) => f.name === name)!.code as CodeField, change); return runChecks(p); };

  it('catches the two false passes from the issue', () => {
    const alt = alter('[Baro Altitude]', { offset: 0 });
    expect(alt.findings.find((f) => f.item === '[Baro Altitude] on CAN-A')!.text).toMatch(/needs −2000 ft but the lowest it can hold is 0 ft/);
    const cas = alter('[Calibrated Airspeed]', { scale: 1 });
    expect(cas.findings.find((f) => f.item === '[Calibrated Airspeed] on CAN-A')!.text).toMatch(/carries \[Calibrated Airspeed\] in steps of 1 kt; required is 0\.0625 kt\./);
    for (const r of [alt, cas]) expect(r.passing.some((x) => x.startsWith('Every field assessed'))).toBe(false);
  });
  it('is exact at the end of the range and fails one count past it', () => {
    expect(judge({ min: 0, max: 65535, resolution: '1' }, {}).status).toBe('fits');
    expect(judge({ min: 0, max: 65536, resolution: '1' }, {}).status).toBe('fails');
    expect(judge({ min: -32768, max: 32767, resolution: '1' }, { raw: 'i16' }).status).toBe('fits');
    expect(judge({ min: -32769, max: 0, resolution: '1' }, { raw: 'i16' }).status).toBe('fails');
    expect(judge({ min: 0, max: 200, resolution: '1' }, { raw: 'i16', bitLength: 8 }).status).toBe('fails');
  });
  it('is not upset by decimals binary cannot hold', () => {
    expect(judge({ min: 0, max: 1.023, resolution: '0.001' }, { scale: 0.001 }, 10).status).toBe('fits');
    expect(judge({ min: 0, max: 1.024, resolution: '0.001' }, { scale: 0.001 }, 10).status).toBe('fails');
  });
  it('handles bytes, floats and what it cannot judge', () => {
    expect(judge({ min: 0, max: 65535, resolution: '1' }, {}, 2, 'byte').status).toBe('fits');
    expect(judge({ min: 0, max: 1000, resolution: '0.001' }, { raw: 'float' }, 32).status).toBe('fits');
    expect(judge({ min: 0, max: 1e6, resolution: '0.001' }, { raw: 'float' }, 32).status).toBe('fails');
    expect(judge({ min: 0, max: 1, resolution: '1' }, { raw: 'mystery' }).status).toBe('unassessed');
    expect(judge({ min: 0, max: 1, resolution: undefined }, {}).status).toBe('unassessed');
  });
});

describe('rates (#6)', () => {
  const at = (rateHz: number, over: (p: Project) => void = () => {}) => { const p = sampleProject(); over(p); p.realizations.find((r) => r.id === 'ICD-PHY-0303')!.frames[0].rateHz = rateHz; return p; };
  const about = (p: Project, level: string) => runChecks(p).findings.filter((f) => f.level === level && /ICD-PHY-0303|AirData_Rates|Rate|Rates/.test(f.item + f.text) && f.where === 'messages');
  it('catches a slow frame with no specified delay and no layout', () => {
    const found = about(at(1), 'Error');
    expect(found).toHaveLength(3);
    expect(found[0].text).toBe('Sent at 1 Hz in AirData_Rates on CAN-A, slower than the 100 Hz it needs. FCC-A and FCC-B receive it.');
    expect(rateNote(at(1), at(1).realizations.find((r) => r.id === 'ICD-PHY-0303')!)!.ok).toBe(false);
  });
  it('equal is fine, faster is information', () => {
    expect(about(at(100), 'Error')).toEqual([]);
    expect(about(at(200), 'Error')).toEqual([]);
    expect(about(at(200), 'Info')[0].text).toMatch(/at 200 Hz, needs 100 Hz/);
  });
  it('a generous specified delay does not excuse a slow rate', () => {
    const p = at(50, (q) => q.signals.forEach((s) => { s.latencyMs = 10_000; }));
    expect(about(p, 'Error')).toHaveLength(3);
  });
  it('checks each label, keeps on-change signals apart, and flags frames that do not say what they carry', () => {
    const p = sampleProject();
    const a429 = p.realizations.find((r) => r.id === 'ICD-PHY-0302')!;
    a429.frames[2].rateHz = 1;
    expect(runChecks(p).findings.find((f) => /Sent at 1 Hz in label 205/.test(f.text))).toBeTruthy();
    expect(runChecks(p).unassessed.some((u) => /\[Source Select\]/.test(u.text) && u.item === 'Signals sent on change')).toBe(true);
    delete a429.frames[2].signalIds;
    expect(frameSignals(p, a429, a429.frames[2]).ambiguous).toBe(true);
    expect(runChecks(p).findings.some((f) => f.level === 'Warning' && /does not say which signals/i.test(f.text))).toBe(true);
  });
});

describe('payload and bounds (#7)', () => {
  const can = sampleProject().buses.find((b) => b.protocol === 'CAN')!;
  const a429 = sampleProject().buses.find((b) => b.protocol === 'ARINC 429')!;
  const layout = (total: number, start: number, len: number, unit: Layout['unit'] = 'bit', origin = 0): Layout => ({ unit, total, perRow: 8, major: 8, reversed: false, origin, colLeft: '', colRight: '', tickNote: '', fields: [{ tag: 'X', name: 'X', start, len, color: '', detail: '' }] });
  const f = (over: Partial<Frame>): Frame => ({ id: 'f', rateHz: 1, ...over });
  it('refuses nine bytes on Classic CAN, naming the frame', () => {
    const p = sampleProject();
    p.realizations.find((r) => r.id === 'ICD-PHY-0303')!.frames[0].payloadBytes = 9;
    expect(runChecks(p).findings.find((x) => x.item === 'AirData_Rates on CAN-A' && x.level === 'Error')!.text).toMatch(/9 bytes, but Classic CAN carries at most 8/);
    expect(boundsProblems(can, f({ payloadBytes: 8 }))).toEqual([]);
    const fd = migrateCanFd({ ...can, settings: can.settings.map(([k, v]) => [k, k === 'Variant' ? 'CAN FD' : v]) as Bus['settings'] });
    expect(boundsProblems(fd, f({ payloadBytes: 12 }))).toEqual([]);
    expect(boundsProblems(fd, f({ payloadBytes: 9 }))[0]).toMatch(/not a CAN FD length/);
  });
  it('checks starts, lengths and ends, whatever number the display counts from', () => {
    expect(boundsProblems(can, f({ payloadBytes: 8, layout: layout(64, 48, 16) }))).toEqual([]);
    expect(boundsProblems(can, f({ payloadBytes: 8, layout: layout(64, 48, 16, 'bit', 1) }))).toEqual([]);
    expect(boundsProblems(can, f({ payloadBytes: 8, layout: layout(64, 48, 17) }))[0]).toMatch(/past the 64 bits/);
    expect(boundsProblems(can, f({ payloadBytes: 8, layout: layout(64, -1, 4) }))[0]).toMatch(/before the frame/);
    expect(boundsProblems(can, f({ payloadBytes: 8, layout: layout(64, 0, 0) }))[0]).toMatch(/0 bits long/);
    expect(boundsProblems(can, f({ payloadBytes: 4, layout: layout(8, 0, 1, 'byte') }))[0]).toMatch(/64 bits, but the frame carries 32/);
    expect(boundsProblems(can, f({ payloadBytes: 8, code: { bytes: 7 } }))[0]).toMatch(/declares 7 bytes, but the frame carries 8/);
    const sub = layout(8, 0, 1, 'byte');
    sub.fields[0].code = [{ name: 'a', value: 'bool', raw: 'u8', startBit: 63, bitLength: 2 }];
    expect(boundsProblems(can, f({ payloadBytes: 8, layout: sub }))[0]).toMatch(/ends at bit 65, past the 64/);
  });
  it('holds an ARINC 429 word to 32 bits', () => {
    expect(boundsProblems(a429, f({ label: '206', layout: layout(32, 0, 32) }))).toEqual([]);
    expect(boundsProblems(a429, f({ label: '206', layout: layout(33, 0, 32) }))[0]).toMatch(/33 bits, but the frame carries 32/);
    expect(boundsProblems(a429, f({ payloadBytes: 3 }))[0]).toMatch(/always 4/);
  });
});

describe('Ethernet padding (#8)', () => {
  const eth = sampleProject().buses.find((b) => b.protocol === 'Ethernet')!;
  it.each([[0, 672], [1, 672], [17, 672], [18, 672], [19, 680], [64, 1040]])('%i bytes takes %i bit times', (payloadBytes, bits) => {
    expect(frameBits(eth, { id: 'f', rateHz: 1000, payloadBytes })).toBe(bits);
  });
  it('load, limit and transfer time all use it', () => {
    const e = { ...eth, name: 'A', bitRate: 1_000_000, loadLimitPct: 60 };
    const p = { ...network([port('A')], [port('A')], [real('R', 'A', { frames: [{ id: 'R-F1', rateHz: 1000, payloadBytes: 1 }] })]), buses: [e] };
    expect(busLoad(p, e).pct).toBeCloseTo(67.2);
    expect(runChecks(p).findings.some((f) => f.item === 'A' && /over the 60% limit/.test(f.text))).toBe(true);
    expect(timingPaths(p)[0].busMs).toBeCloseTo(0.672);
  });
});

describe('timing bounds (#13)', () => {
  const H = { id: 'H', priority: 1, sendMs: 1, periodMs: 2 };
  const M = { id: 'M', priority: 2, sendMs: 1, periodMs: 10 };
  const L = { id: 'L', priority: 3, sendMs: 1, periodMs: 10 };
  it('counts a high-priority frame each time it recurs', () => {
    expect(responseTime([H, M, L], 'L', 0.001)).toMatchObject({ status: 'bounded' });
    expect((responseTime([H, M, L], 'L', 0.001) as { ms: number }).ms).toBeCloseTo(4);
    // Blocked by one frame already sending.
    expect((responseTime([H, M, L], 'H', 0.001) as { ms: number }).ms).toBeCloseTo(2);
    expect((responseTime([{ ...H, jitterMs: 0.5 }, M, { ...L, jitterMs: 0.25 }], 'L', 0.001) as { ms: number }).ms).toBeGreaterThanOrEqual(4.25);
  });
  it('gives no figure when higher priorities fill the bus', () => {
    expect(responseTime([{ ...H, periodMs: 1 }, L], 'L', 0.001).status).toBe('overload');
  });
  it('a frame alone on its bus is bounded; an overloaded bus is not; unknown priorities are an estimate', () => {
    const bare = network([port('A')], [port('A')], [real('R', 'A')]);
    // Not a pass until the receiver's sampling is known (#21).
    expect(timingPaths(bare)[0].status).toBe('incomplete');
    expect(runChecks(bare).passing).not.toContain('Every signal with an end-to-end limit is proven to arrive in time');
    const p = setDeviceSampling(bare, 'RX', { rateHz: 100 });
    expect(timingPaths(p)[0]).toMatchObject({ status: 'bounded', late: false });
    expect(runChecks(p).passing).toContain('Every signal with an end-to-end limit is proven to arrive in time');
    const full = { ...p, buses: [{ ...p.buses[0], bitRate: 1000 }] };
    expect(timingPaths(full)[0]).toMatchObject({ status: 'overloaded', late: true });
    expect(timingPaths(full)[0].marginMs).toBeUndefined();
    expect(runChecks(full).findings.some((f) => /No limit can be put on the delay/.test(f.text))).toBe(true);
    const two = { ...p, realizations: [real('R', 'A'), real('Q', 'A')] };
    expect(timingPaths(two)[0].status).toBe('estimated');
    expect(runChecks(two).unassessed.some((u) => /by estimate, not proven/.test(u.text))).toBe(true);
    two.realizations.forEach((r, i) => { r.frames[0].address = `0x10${i}`; });
    expect([...busBounds(two, two.buses[0]).values()].every((b) => b.status === 'bounded')).toBe(true);
  });
  it('does not recommend a rate that breaks the load limit', () => {
    const p = network([port('A')], [port('A')], [real('R', 'A')]);
    p.signals[0].latencyMs = 12;
    const roomy = whatIfFaster(p, timingPaths(p)[0])!;
    expect(roomy.conflicts).toEqual([]);
    p.buses[0].loadLimitPct = 0.5;
    const tight = whatIfFaster(p, timingPaths(p)[0])!;
    expect([tight.path.slow, tight.path.late]).toEqual([false, false]);
    expect(tight.conflicts[0]).toMatch(/over its 0\.5% load limit/);
  });
});
