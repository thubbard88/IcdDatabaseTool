import { describe, expect, it } from 'vitest';
import { fromFiles, toFiles } from '../src/storage/jsonFiles';
import { named } from '../src/storage/names';
import { applyAssignment, emptyRealization, openBuses, proposeAssignment } from '../src/webview/lib/autoAssign';
import { overlaps } from '../src/webview/lib/layout';
import { setDeviceSampling } from '../src/webview/lib/sampling';
import { sampleProject } from '../src/webview/model/sample';
import type { CodeField, Layout, Project, Signal } from '../src/webview/model/types';

const FCC = 'ICD-MSG-0150';
const AIR = 'ICD-MSG-0142';

/** Every signal field with a numeric range holds it at its scale. */
function holdsRanges(p: Project, layout: Layout) {
  for (const f of layout.fields) {
    const s = p.signals.find((x) => x.id === f.signalId);
    const code = f.code as CodeField | undefined;
    if (!s || s.min === undefined || s.max === undefined || !code?.scale) continue;
    if (code.raw === 'i32') {
      // BNR: signed about zero, with the sign outside the field.
      expect(s.max / code.scale, `${s.name} fits ${f.len} bits`).toBeLessThanOrEqual(2 ** f.len - 1);
      expect(-s.min / code.scale, `${s.name} fits ${f.len} bits`).toBeLessThanOrEqual(2 ** f.len);
      continue;
    }
    expect((s.max - s.min) / code.scale, `${s.name} fits ${f.len} bits`).toBeLessThanOrEqual(2 ** f.len - 1);
  }
}

describe('proposeAssignment', () => {
  it('FCC_ModeCmd with replace: one 2-byte CAN-A frame at 20 Hz, EICAS unreachable', () => {
    const p = sampleProject();
    const pr = proposeAssignment(p, FCC, { replace: true });
    expect(pr.empty).toBeUndefined();
    expect(pr.realizations).toHaveLength(1);
    const r = pr.realizations[0];
    expect(r.realization.bus).toBe('CAN-A');
    expect(r.replaces).toEqual(['ICD-PHY-0304']);
    expect(r.realization.id).toBe('ICD-PHY-0304');
    // Enum with no values: 8 bits; bool: 1 bit. 9 bits → 2 bytes.
    expect(r.realization.frames).toMatchObject([{ id: 'ICD-PHY-0304-F1', rateHz: 20, payloadBytes: 2, code: { bytes: 2 } }]);
    expect(r.realization.frames[0].address).toBeUndefined();
    expect(r.realization.frames[0].layout!.fields.map((f) => [f.name, f.start, f.len])).toEqual([
      ['[Mode Command]', 0, 8],
      ['[Mode Valid]', 8, 1],
    ]);
    expect(r.bitsUsed).toBe(9);
    expect(r.bitsSpare).toBe(7);
    expect(r.realization.title).toContain('frame ID not set');
    expect(pr.warnings.some((w) => w.startsWith('EICAS') && w.includes('no bus'))).toBe(true);
    expect(pr.warnings.some((w) => w.includes('[Mode Command] has no enumeration values'))).toBe(true);
    expect(r.load.afterPct).toBeLessThan(r.load.beforePct); // DLC 4 → 2
  });

  it('FCC_ModeCmd without replace: CAN-A kept, nothing left to assign', () => {
    const pr = proposeAssignment(sampleProject(), FCC);
    expect(pr.realizations).toEqual([]);
    expect(pr.skipped).toEqual([{ bus: 'CAN-A', realizationIds: ['ICD-PHY-0304'] }]);
    expect(pr.empty).toMatch(/reaches EICAS/);
  });

  it('AirData_Status with replace: CAN-A split by rate, A429-TX3 for EICAS', () => {
    const p = sampleProject();
    const pr = proposeAssignment(p, AIR, { replace: true, meetLatency: false });
    expect(pr.realizations.map((r) => r.realization.bus)).toEqual(['CAN-A', 'A429-TX3']);
    const can = pr.realizations[0];
    expect(can.replaces).toEqual(['ICD-PHY-0301']);
    expect(can.realization.frames.map((f) => [f.label, f.rateHz, f.payloadBytes])).toEqual([
      ['Frame 1', 50, 5],
      ['Frame 2', 25, 2],
      ['Frame 3', 5, 2],
    ]);
    const sizes = Object.fromEntries(can.frames.flatMap((f) => f.layout.fields.map((x) => [x.name, x.len])));
    expect(sizes).toEqual({
      '[Calibrated Airspeed]': 14,
      '[Baro Altitude]': 16,
      '[Mach]': 10,
      '[Static Air Temp]': 10,
      '[Air Data Valid]': 1,
      '[Source Select]': 2,
    });
    // On-change [Source Select] rides in the 50 Hz frame; widest first.
    expect(can.realization.frames[0].signalIds).toEqual(['ICD-SIG-0612', 'ICD-SIG-0611', 'ICD-SIG-0616', 'ICD-SIG-0615']);
    expect(can.realization.frames.map((f) => f.layout)).toEqual(can.frames.map((f) => f.layout));
    expect(can.bitsUsed).toBe(53);
    for (const f of can.frames) {
      expect(overlaps(f.layout)).toEqual([]);
      holdsRanges(p, f.layout);
      expect(new Set(f.layout.fields.map((x) => x.tag)).size).toBe(f.layout.fields.length);
    }
    const alt = can.frames[0].layout.fields.find((f) => f.name === '[Baro Altitude]')!;
    expect(alt.detail).toBe('bits 0–15 · unsigned · 1 ft/LSB · offset −2000 ft');
    expect(alt.code).toEqual({ name: 'baro_altitude', unit: 'ft', value: 'float', raw: 'u16', offset: -2000 });

    const a429 = pr.realizations[1];
    expect(a429.reason).toMatch(/EICAS, which CAN-A does not/);
    expect(a429.realization.frames.map((f) => [f.label, f.rateHz, f.signalIds])).toEqual([
      ['300', 50, ['ICD-SIG-0611']],
      ['301', 50, ['ICD-SIG-0612']],
      ['302', 25, ['ICD-SIG-0613']],
      ['303', 5, ['ICD-SIG-0618']],
      ['270', 50, ['ICD-SIG-0615', 'ICD-SIG-0616']],
    ]);
    for (const f of a429.frames) {
      expect(overlaps(f.layout)).toEqual([]);
      holdsRanges(p, f.layout);
      expect(f.layout.fields.find((x) => x.tag === 'LBL')).toMatchObject({ start: 0, len: 8 });
      expect(f.layout.fields.find((x) => x.tag === 'SSM')).toMatchObject({ start: 29, len: 2 });
      expect(f.layout.fields.find((x) => x.tag === 'PAR')).toMatchObject({ start: 31, len: 1 });
    }
    // Every end-to-end result is reported; the signals with a 40 ms limit are late at a receiver reading at 50 Hz.
    expect(can.margins.map((m) => m.name)).toContain('[Calibrated Airspeed]');
    expect(pr.warnings.some((w) => /^CAN-A: \[Calibrated Airspeed\].* past their end-to-end limit .*let the receiver read more often/.test(w))).toBe(true);
    expect(can.load.limitPct).toBe(50);
    expect(can.load.over).toBe(false);
  });

  it('Crew_Alerts has no signals: nothing to assign', () => {
    const pr = proposeAssignment(sampleProject(), 'ICD-MSG-0170', { replace: true });
    expect(pr.realizations).toEqual([]);
    expect(pr.empty).toMatch(/no signals, so there is nothing to assign/);
  });

  it('chooses both buses when the publisher reaches different subscribers on each, and skips an existing one', () => {
    const p = sampleProject();
    // SurfacePos_Left from DCU: FCC-A on CAN-A, EICAS on ETH-AV1.
    p.roles['ICD-MSG-0161'] = { DCU: 'P', 'FCC-A': 'S', EICAS: 'S' };
    const both = proposeAssignment(p, 'ICD-MSG-0161', { replace: true });
    expect(both.realizations.map((r) => r.realization.bus).sort()).toEqual(['CAN-A', 'ETH-AV1']);
    const eth = both.realizations.find((r) => r.realization.bus === 'ETH-AV1')!;
    expect(eth.realization.id).toBe('ICD-PHY-100000');
    expect(eth.realization.frames[0].layout!.unit).toBe('byte');
    expect(eth.realization.frames).toMatchObject([{ rateHz: 100, payloadBytes: 5 }]);

    const kept = proposeAssignment(p, 'ICD-MSG-0161');
    expect(kept.skipped).toEqual([{ bus: 'CAN-A', realizationIds: ['ICD-PHY-0305'] }]);
    expect(kept.realizations.map((r) => [r.realization.bus, r.replaces])).toEqual([['ETH-AV1', []]]);
  });

  it('never reuses an A429 label already on the bus', () => {
    const p = sampleProject();
    p.realizations.push({ id: 'ICD-PHY-0399', messageId: 'ICD-MSG-0143', bus: 'A429-TX3', title: 'x', frames: [{ id: 'a', label: '300', rateHz: 10 }, { id: 'b', label: '270', rateHz: 10 }] });
    const pr = proposeAssignment(p, AIR, { replace: true });
    const labels = pr.realizations.find((r) => r.realization.bus === 'A429-TX3')!.realization.frames.map((f) => f.label!);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).not.toContain('300');
    expect(labels).not.toContain('270');
    expect(labels).toEqual(['301', '302', '303', '304', '271']);
  });

  it('ignores example realizations', () => {
    const p = sampleProject();
    const pr = proposeAssignment(p, AIR, { replace: true });
    const ids = pr.realizations.flatMap((r) => r.replaces);
    expect(ids).not.toContain('EXAMPLE-ETH');
    const after = applyAssignment(p, pr);
    expect(after.realizations.filter((r) => r.example).map((r) => r.id)).toEqual(['EXAMPLE-ETH', 'EXAMPLE-SER']);
  });
});

describe('applyAssignment', () => {
  it('is immutable, replaces in place and round-trips through the JSON files', () => {
    const p = sampleProject();
    const before = JSON.stringify(p);
    const pr = proposeAssignment(p, AIR, { replace: true });
    const after = applyAssignment(p, pr);
    expect(JSON.stringify(p)).toBe(before);
    expect(after).not.toBe(p);
    expect(after.realizations).toHaveLength(p.realizations.length);
    expect(after.realizations[0].frames).toHaveLength(3);
    expect(after.realizations[1].frames).toHaveLength(5);
    expect(named(fromFiles(toFiles(after)))).toEqual(after);
    expect(JSON.parse(JSON.stringify(after))).toStrictEqual(after);
  });

  it('adds a new realization when nothing is replaced', () => {
    const p = sampleProject();
    p.roles['ICD-MSG-0161'] = { DCU: 'P', 'FCC-A': 'S', EICAS: 'S' };
    const after = applyAssignment(p, proposeAssignment(p, 'ICD-MSG-0161'));
    expect(after.realizations.at(-1)!.id).toBe('ICD-PHY-100000');
    expect(named(fromFiles(toFiles(after)))).toEqual(after);
  });
});

describe('add realization helpers', () => {
  it('offers buses the publisher transmits on without this message yet', () => {
    const p = sampleProject();
    expect(openBuses(p, 'ICD-MSG-0161').map((b) => b.name)).toEqual(['ETH-AV1', 'RS422-M1']);
    expect(openBuses(p, AIR).map((b) => b.name)).toEqual([]);
    const r = emptyRealization(p, 'ICD-MSG-0161', 'ETH-AV1', 50);
    expect(r).toMatchObject({ id: 'ICD-PHY-100000', bus: 'ETH-AV1', frames: [{ rateHz: 50, payloadBytes: 0 }] });
    expect(r.frames[0].layout).toBeUndefined();
  });

  /** The sample with another specification of the airspeed. */
  const withCas = (change: Partial<Signal>) => { const p = sampleProject(); return { ...p, signals: p.signals.map((s) => (s.id === 'ICD-SIG-0611' ? { ...s, ...change } : s)) }; };

  it('sends a signal faster when that is what it takes to meet its specified delay', () => {
    const p = withCas({ latencyMs: 15 });
    const plain = proposeAssignment(p, AIR, { replace: true, meetLatency: false });
    expect(plain.raised).toEqual([]);
    expect(plain.warnings).toContain('CAN-A, [Calibrated Airspeed]: A value can wait 20 ms, one period at 50 Hz, before it is sent. That is longer than the specified delay of 15 ms, which needs 66.67 Hz or faster.');

    const pr = proposeAssignment(p, AIR, { replace: true });
    expect(pr.raised.map((x) => [x.bus, x.signalId, x.neededHz, x.sentHz])).toEqual([['CAN-A', 'ICD-SIG-0611', 50, 100], ['A429-TX3', 'ICD-SIG-0611', 50, 100]]);
    for (const r of pr.realizations) expect(r.margins.some((m) => m.slow)).toBe(false);
    const can = pr.realizations.find((r) => r.realization.bus === 'CAN-A')!;
    // The slowest standard rate that is often enough, not simply the fastest.
    expect(can.frames.map((f) => f.frame.rateHz)).toEqual([100, 50, 25, 5]);
    expect(can.realization.rateNote).toContain('[Calibrated Airspeed] is sent at 100 Hz, faster than the 50 Hz it needs, so that it waits no longer than its specified delay of 15 ms.');
    // The cost shows up as bus load, still under the limit.
    expect(can.load.afterPct).toBeGreaterThan(plain.realizations.find((r) => r.realization.bus === 'CAN-A')!.load.afterPct);
    expect(can.load.over).toBe(false);
  });

  it('does not send faster for an end-to-end limit that no rate can keep', () => {
    const pr = proposeAssignment(withCas({ endToEndMs: 10 }), AIR, { replace: true });
    expect(pr.raised).toEqual([]);
    expect(pr.warnings.some((w) => /\[Calibrated Airspeed\].*end-to-end limit/.test(w))).toBe(true);
  });

  it('sends faster for an end-to-end limit when the sampling method makes the delay depend on the rate', () => {
    // Interpolation holds one spacing back: 20 + 1.3 + 10 + max(Tf, 10) ms.
    const p = setDeviceSampling(withCas({ endToEndMs: 45 }), 'FCC-A', { method: 'interp', rateHz: 100 });
    const cas = proposeAssignment(p, AIR, { replace: true }).raised.find((x) => x.bus === 'CAN-A' && x.signalId === 'ICD-SIG-0611');
    expect(cas).toMatchObject({ neededHz: 50, sentHz: 100, why: expect.stringContaining('end-to-end limit of 45 ms') });
  });

  it('leaves rates alone when no signal has a specified delay or a limit', () => {
    const pr = proposeAssignment(sampleProject(), 'ICD-MSG-0150', { replace: true });
    expect(pr.raised).toEqual([]);
    expect(pr.realizations[0].frames[0].frame.rateHz).toBe(20);
  });

  it('says so when no standard rate is often enough for the specified delay', () => {
    const pr = proposeAssignment(withCas({ latencyMs: 0.5 }), AIR, { replace: true });
    expect(pr.raised).toEqual([]);
    expect(pr.warnings.some((w) => /\[Calibrated Airspeed\].*longer than the specified delay of 0\.5 ms, which needs 2000 Hz or faster/.test(w))).toBe(true);
  });
});
