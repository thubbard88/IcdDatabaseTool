// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { formulaFor, projectRequirements, repeatedIds, signalRequirements } from '../src/webview/lib/requirements';
import { buildReport } from '../src/webview/lib/report/reportModel';
import { reportPdf } from '../src/webview/lib/report/reportPdf';
import { fillMappings, heldBack, missingMappings, suggestFor } from '../src/webview/lib/suggestMappings';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { readPdf } from './pdfReader';
import { inputFor } from './reportFixture';

/** #98: ADC-1 sends the signal in AirData_Status and DCU sends it in SurfacePos_Left. Each message has one publisher. */
const [CAS, MACH, MODE, SURFACE] = ['ICD-SIG-0611', 'ICD-SIG-0613', 'ICD-MSG-0150', 'ICD-MSG-0161'];
const carriedBy = (p: Project, messageId: string, signalId: string): Project =>
  ({ ...p, messages: p.messages.map((m) => (m.id === messageId ? { ...m, signalIds: [...m.signalIds, signalId] } : m)) });
const HLRS = ['020', '030', '040', '050', '060', '065', '070', '100'];

describe('requirements of a signal that messages with different publishers carry', () => {
  const [before, after] = [sampleProject(), carriedBy(sampleProject(), SURFACE, CAS)].map((p) => new Map(signalRequirements(p, CAS).map((r) => [r.id, r])));
  const text = (seq: string) => after.get(`HLR-0611-${seq}`)!.text;

  it('are allocated to every publisher and name them all', () => {
    for (const seq of HLRS) expect(after.get(`HLR-0611-${seq}`)!.allocatedTo, seq).toBe('ADC-1 and DCU');
    expect(text('030')).toBe('Each of ADC-1 and DCU shall provide [Calibrated Airspeed] over the functional range 0 to 512 kt.');
    expect(text('050')).toBe('Each of ADC-1 and DCU shall update [Calibrated Airspeed] at a rate of not less than 50 Hz.');
    expect(text('070')).toMatch(/^Each of ADC-1 and DCU shall indicate /);
  });

  it('ask each publisher for the specified delay, and count the end-to-end limit from the publisher of the message received', () => {
    expect(text('060')).toBe('Each of ADC-1 and DCU shall have each new value of [Calibrated Airspeed] ready to transmit not later than 20 ms after it determines that value.');
    expect(text('065')).toBe('[Calibrated Airspeed] shall be available to each receiving LRU not later than 40 ms after the publisher of the logical message received determines its value: ADC-1 for AirData_Status and DCU for SurfacePos_Left.');
  });

  it('keep every ID, each for the same statement, and add only those of the new message', () => {
    for (const [id, r] of before) {
      const now = after.get(id)!;
      expect(formulaFor(now), id).toBe(formulaFor(r));
      if (!HLRS.includes(id.replace('HLR-0611-', ''))) expect(now.text, id).toBe(r.text);
    }
    const added = [...after.keys()].filter((id) => !before.has(id));
    expect(added.filter((id) => id.startsWith('HLR'))).toEqual(['HLR-0611-011']);
    expect(text('011')).toMatch(/^DCU shall provide .* in logical message SurfacePos_Left\.$/);
    for (const id of added.filter((x) => x.startsWith('LLR'))) expect(id).toMatch(/MSG-0161|-DCU-0/);
  });

  it('have the same IDs whatever order the messages are listed in, one shall, and a formula', () => {
    const p = carriedBy(sampleProject(), SURFACE, CAS);
    const flipped = signalRequirements({ ...p, messages: [...p.messages].reverse() }, CAS);
    expect(flipped.map((r) => r.id).sort()).toEqual([...after.keys()].sort());
    const all = projectRequirements(p);
    expect(repeatedIds(all)).toEqual([]);
    for (const r of all) { expect(r.text.match(/\bshall\b/g), r.id).toHaveLength(1); expect(formulaFor(r)?.verification, r.id).toBe(r.verification); }
  });

  it('do not change when both messages have the same publisher', () => {
    const same = signalRequirements(carriedBy(sampleProject(), 'ICD-MSG-0143', CAS), CAS);
    for (const seq of HLRS) expect(same.find((r) => r.id === `HLR-0611-${seq}`), seq).toEqual(before.get(`HLR-0611-${seq}`));
  });
});

describe('proposed software names of such a signal', () => {
  it('name the publishers an LRU receives it from, and all of them in the shared simulation signal', () => {
    const p = carriedBy(sampleProject(), SURFACE, MACH);
    expect(Object.fromEntries(suggestFor(p, MACH).map((s) => [s.device, s.variable]))).toEqual({
      'ADC-1': 'adc_out.mach', DCU: 'dcu_out.mach', 'FCC-A': 'adc_dcu_in.mach', 'FCC-B': 'adc_dcu_in.mach', EICAS: 'adc_in.mach',
    });
    expect(new Set(suggestFor(p, MACH).map((s) => s.simulation))).toEqual(new Set(['sim/adc1_dcu/mach']));
    const q = fillMappings(p);
    expect([missingMappings(q), heldBack(p)]).toEqual([0, undefined]);
  });

  it('leave names that were filled in before as they are', () => {
    const filled = fillMappings(sampleProject());
    const later = fillMappings(carriedBy(filled, SURFACE, MACH));
    for (const m of filled.mappings) expect(later.mappings).toContainEqual(m);
  });
});

describe('the delay breakdown in the PDF', () => {
  it('names each publisher with its own frames where paths share an explanation', () => {
    // FCC_ModeCmd is sent just as AirData_Status is, so both take equally long to reach FCC-B.
    const p = carriedBy(sampleProject(), MODE, CAS);
    const air = p.realizations.find((r) => r.id === 'ICD-PHY-0301')!.frames[0];
    p.realizations = p.realizations.map((r) => (r.messageId === MODE ? { ...r, frames: r.frames.map((f) => ({ ...f, rateHz: air.rateHz, payloadBytes: air.payloadBytes, signalIds: [...(f.signalIds ?? p.messages.find((m) => m.id === MODE)!.signalIds)] })) } : r));
    const built = buildReport(inputFor(p, { breakdown: 'every' }));
    if ('problem' in built) throw new Error(built.problem);
    const { report } = built;
    const shared = report.explanations.filter((e) => new Set(e.rows.map((k) => report.rows.find((r) => r.key === k)!.publisher)).size > 1);
    expect(shared.length).toBeGreaterThan(0);
    const pdf = readPdf(reportPdf(report)).texts.map((t) => t.text).join(' ');
    for (const e of shared) {
      const rows = e.rows.map((k) => report.rows.find((r) => r.key === k)!);
      for (const r of rows) expect(pdf).toContain(`${r.publisher} to ${e.receiver} on ${e.bus}, ${r.frame}`);
    }
    expect(new Set(shared.flatMap((e) => e.rows.map((k) => report.rows.find((r) => r.key === k)!.publisher)))).toEqual(new Set(['ADC-1', 'FCC-A']));
  });
});
