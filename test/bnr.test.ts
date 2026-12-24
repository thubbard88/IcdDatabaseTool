import { describe, expect, it } from 'vitest';
import { applyAssignment, proposeAssignment } from '../src/webview/lib/autoAssign';
import { runChecks } from '../src/webview/lib/checks';
import { generateHeader } from '../src/webview/lib/codegen';
import { assess, boundsProblems, codeSpan } from '../src/webview/lib/encoding';
import { overlaps, usage } from '../src/webview/lib/layout';
import { signalRequirements } from '../src/webview/lib/requirements';
import { sampleProject } from '../src/webview/model/sample';
import type { CodeField, Signal } from '../src/webview/model/types';
import { decodeBnr, encodeWord } from './bnrWord';

const AIR = 'ICD-MSG-0142';
const TX3 = 'A429-TX3';
const SAT = 'ICD-SIG-0618';

/** The sample's air data message on A429-TX3, with one signal changed. */
function propose(change: Partial<Signal> = {}, id = SAT) {
  const p = sampleProject();
  p.signals = p.signals.map((s) => (s.id === id ? { ...s, ...change } : s));
  const proposal = proposeAssignment(p, AIR, { replace: true, buses: [TX3] });
  const realization = proposal.realizations[0].realization;
  const frame = realization.frames.find((f) => f.signalIds!.includes(id))!;
  const layout = frame.layout!;
  const field = layout.fields.find((f) => f.signalId === id)!;
  return { p, proposal, realization, frame, layout, field, code: field.code as CodeField, signal: p.signals.find((s) => s.id === id)!, after: applyAssignment(p, proposal) };
}
const verdict = (x: ReturnType<typeof propose>) => assess(x.signal, x.layout, x.field, x.code);

describe('auto-assigned ARINC 429 numeric labels are BNR (#33)', () => {
  it('−100 to 60 °C at 0.25 °C: data ends at bit 28, sign in bit 29, signed, no offset, the rest pad', () => {
    const { layout, field, code } = propose();
    expect(layout.fields.map((f) => [f.tag, f.start + 1, f.start + f.len])).toEqual([
      ['LBL', 1, 8], ['SDI', 9, 10], ['PAD', 11, 19], ['SAT', 20, 28], ['SGN', 29, 29], ['SSM', 30, 31], ['PAR', 32, 32],
    ]);
    expect(code).toEqual({ name: 'static_air_temp', unit: 'degC', value: 'float', raw: 'i32', scale: 0.25, bitLength: 10 });
    expect(field.detail).toBe('bits 20–28 · BNR · 0.25 °C/LSB · sign in bit 29');
    expect(usage(layout)).toMatchObject({ spare: 0, overlap: 0, outside: 0 });
  });

  it('a plain BNR decoder gets the engineering value back from every numeric label', () => {
    const { p, realization } = propose();
    const numeric = realization.frames.filter((f) => f.layout!.fields.some((x) => x.tag === 'SGN'));
    expect(numeric).toHaveLength(4);
    for (const f of numeric) {
      const s = p.signals.find((x) => x.id === f.signalIds![0])!;
      const field = f.layout!.fields.find((x) => x.signalId === s.id)!;
      const code = field.code as CodeField;
      const step = code.scale!;
      const fullScale = step * 2 ** field.len;
      for (const v of [s.min!, s.max!, 0, step, s.min! + step, s.max! - step, ...(s.min! < 0 ? [-step] : [])]) {
        const word = encodeWord(f, field, v);
        expect(decodeBnr(word, fullScale), `${s.name} ${v}`).toBeCloseTo(v, 6);
        expect((word >>> 28) & 1).toBe(v < 0 ? 1 : 0);
      }
    }
  });

  it('passes the encoding checks and leaves no gap or overlap', () => {
    const { p, realization, after } = propose();
    for (const f of realization.frames) {
      expect(overlaps(f.layout!)).toEqual([]);
      expect(boundsProblems(p.buses.find((b) => b.name === TX3)!, f)).toEqual([]);
      for (const x of f.layout!.fields.filter((y) => y.signalId)) expect(assess(p.signals.find((s) => s.id === x.signalId)!, f.layout!, x, x.code as CodeField)).toEqual({ status: 'fits', reasons: [] });
    }
    expect(runChecks(after).findings.filter((f) => f.rule === 'encoding' && f.item.includes(TX3))).toEqual([]);
  });

  it.each([
    // An end on a power of two: two's complement reaches it below zero but not above.
    [-512, 511, '1', 9], [-512, 512, '1', 10], [-513, 0, '1', 10], [0, 512, '0.0625', 14], [-180, 180, '0.1', 11],
    [0, 1, '0.001', 10], [5, 6, '1', 3], [-262144, 262143, '1', 18], [-0.3, 0.3, '0.1', 2],
  ])('%d to %d at %s takes %d data bits', (min, max, resolution, bits) => {
    const x = propose({ min, max, resolution });
    expect(x.field).toMatchObject({ len: bits, start: 28 - bits });
    expect(x.code).toMatchObject({ raw: 'i32', scale: Number(resolution), bitLength: bits + 1 });
    expect(verdict(x)).toEqual({ status: 'fits', reasons: [] });
    expect(x.proposal.warnings.filter((w) => w.includes('BNR'))).toEqual([]);
  });

  it('says so when 18 data bits cannot hold the range at the resolution, and keeps the range', () => {
    const x = propose({ min: -1000, max: 1000, resolution: '0.001' });
    expect(x.proposal.warnings).toContain('[Static Air Temp] needs 20 data bits at 0.001 °C, but an ARINC 429 BNR word holds 18. On A429-TX3 it is sent at 0.004 °C per count, which holds its range but misses its resolution. Coarsen the resolution or split the signal.');
    expect(x.field).toMatchObject({ start: 10, len: 18 });
    expect(x.layout.fields.some((f) => f.tag === 'PAD')).toBe(false);
    expect(verdict(x)).toEqual({ status: 'fails', reasons: ['it needs steps of 0.001 °C but each count is 0.004 °C'] });
    // One count more than 18 bits hold.
    expect(propose({ min: 0, max: 262144, resolution: '1' }).proposal.warnings.join()).toMatch(/needs 19 data bits at 1 °C/);
  });

  it('a signal with no range fills the word, and the scale is said to be missing', () => {
    const x = propose({ min: undefined, max: undefined, resolution: undefined });
    expect(x.field).toMatchObject({ start: 10, len: 18, detail: 'bits 11–28 · BNR · scale not set · sign in bit 29' });
    expect(x.code).toMatchObject({ raw: 'i32', bitLength: 19 });
    expect(x.code.scale).toBeUndefined();
    expect(x.proposal.warnings).toContain('[Static Air Temp] has no range and resolution; on A429-TX3 it gets all 18 BNR data bits with its scale not set.');
    expect(verdict(x).status).toBe('unassessed');
  });

  it('an unsigned count is BNR too', () => {
    const x = propose({ type: 'uint', min: undefined, max: undefined, resolution: undefined });
    expect(x.field).toMatchObject({ start: 12, len: 16 });
    expect(x.code).toMatchObject({ raw: 'i32', scale: 1, bitLength: 17 });
  });

  it('Booleans and enumerations go in a discrete word with the discrete status coding, not BNR', () => {
    const { realization } = propose();
    const ssm = (label: string) => realization.frames.find((f) => f.label === label)!.layout!.fields.find((f) => f.tag === 'SSM')!.detail;
    const discrete = realization.frames.find((f) => f.label === '270')!.layout!;
    expect(discrete.fields.map((f) => f.tag)).toEqual(['LBL', 'SDI', 'ADV', 'SS', 'SSM', 'PAR']);
    expect(ssm('270')).toBe('bits 30–31 · 00 = normal operation');
    expect(ssm('303')).toBe('bits 30–31 · 11 = normal operation');
  });

  it('warns when an enumeration does not fit the 19 bits of a discrete word', () => {
    const x = propose({ enumValues: [{ value: 0, name: 'A', meaning: '' }, { value: 2 ** 19, name: 'B', meaning: '' }] }, 'ICD-SIG-0616');
    expect(x.proposal.warnings).toContain('[Source Select] needs 20 bits, but an ARINC 429 discrete word on A429-TX3 holds 19. Use smaller values.');
  });

  it('field detail, header comment and requirements describe the same bits and scaling', () => {
    const { after, layout, field, code } = propose();
    const { start, width } = codeSpan(layout, field, code);
    expect([start + 1, start + width]).toEqual([20, 29]);
    const made = generateHeader(after, TX3, 'c', 'values').context.messages.flatMap((m) => m.fields).find((f) => f.name === 'static_air_temp')!;
    expect(made.note).toBe('degC, bits 20-29, 0.25 per count');
    const text = (id: string, seq: string) => signalRequirements(after, id).find((r) => r.id === `LLR-${id.slice(-4)}-${TX3}-${seq}`)!;
    expect(text(SAT, '020').text).toMatch(/in bits 20–29 of ARINC 429 label 303, occupying 10 bits\.$/);
    expect(text(SAT, '030').text).toMatch(/type i32 .* the scaling is 0\.25 °C per count\.$/);
    // One foot per count and no offset is a complete scaling, not a missing one.
    expect(text('ICD-SIG-0612', '030')).toMatchObject({ tbd: false, text: expect.stringMatching(/type i32 .* the scaling is 1 ft per count\.$/) });
  });
});
