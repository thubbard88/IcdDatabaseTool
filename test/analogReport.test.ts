// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { designOf } from '../src/storage/migrate';
import { analogDelays, analogPaths } from '../src/webview/lib/analogDelay';
import { MARGIN, PAPER } from '../src/webview/lib/report/flow';
import { textWidth } from '../src/webview/lib/report/pdf';
import { reportCsv } from '../src/webview/lib/report/reportCsv';
import { buildReport, sumText, type Report, type ReportInput } from '../src/webview/lib/report/reportModel';
import { reportPdf } from '../src/webview/lib/report/reportPdf';
import { setDeviceSampling } from '../src/webview/lib/sampling';
import { checksum } from '../src/webview/lib/sha256';
import type { Project } from '../src/webview/model/types';
import { A, analogProject, B, channelOf, editChannel, editReceiver, editSignal, editSource, surfaceSignal, trimSignal } from './analogFixture';
import { readCsv, readPdf } from './pdfReader';
import { CANDIDATE, inputFor } from './reportFixture';

const LEFT = 'ICD-MSG-0163';
const TRIM = 'ICD-MSG-0164';
const build = (p: Project, change: Partial<ReportInput> = {}): Report => { const b = buildReport(inputFor(p, change)); if ('problem' in b) throw new Error(b.problem); return b.report; };
const of = (id: string) => ({ scope: { kind: 'message' as const, id } });
/** The DCU reads its inputs at a stated rate, so nothing is left open. */
const base = setDeviceSampling(analogProject(), 'DCU', { method: 'zoh', rateHz: 100 });
const delay = (p: Project, id: string) => analogDelays(analogPaths(p)).find((r) => r.channel.id === id)!;
function csv(r: Report) {
  const all = readCsv(reportCsv(r));
  const at = all.findIndex((x) => x[0] === 'path_key');
  return all.slice(at + 1).map((x) => Object.fromEntries(all[at].map((h, i) => [h, x[i]])));
}
const pdfOf = (r: Report) => {
  const pdf = readPdf(reportPdf(r));
  for (const t of pdf.texts) {
    expect(t.x).toBeGreaterThanOrEqual(MARGIN - 0.01);
    expect(t.x + textWidth(t.text, t.size, t.bold ? 'bold' : 'regular'), t.text).toBeLessThanOrEqual(PAPER.width - MARGIN + 0.02);
  }
  return { ...pdf, flat: pdf.texts.map((t) => t.text).join(' ').replace(/\s+/g, ' ') };
};

describe('analog paths in the latency report', () => {
  it('are in the whole project, with the figures of the timing model', () => {
    const r = build(base);
    const analog = r.rows.filter((x) => x.protocol === 'Analog');
    expect(analog.map((x) => x.frameId).sort()).toEqual([A, B]);
    for (const x of analog) {
      const d = delay(base, x.frameId);
      expect(x).toMatchObject({ status: d.status, late: d.late, nominalMs: d.nominalMs, worstMs: d.worstMs, marginMs: d.marginMs, limitMs: d.limitMs });
    }
    expect(csv(r)).toHaveLength(r.tally.paths);
    expect(r.omissions.filter((o) => [LEFT, TRIM].includes(o.messageId))).toEqual([]);
    expect(r.buses.find((b) => b.bus === 'ANA-SPL')).not.toHaveProperty('loadPct');
    pdfOf(r);
  });

  it.each([[LEFT, A], [TRIM, B]])('add up for %s, by part and by term', (message, id) => {
    const r = build(base, of(message));
    expect(r.rows).toHaveLength(1);
    const [x] = r.rows;
    expect(x.analog!.terms.length).toBeGreaterThan(5);
    for (const which of ['nominal', 'worst'] as const) {
      const total = which === 'nominal' ? x.nominalMs! : x.worstMs!;
      const parts = Object.values(x.parts).reduce((n, p) => n + ('none' in p! ? 0 : p![which]), 0);
      expect(parts).toBeCloseTo(total, 9);
      expect(x.analog!.terms.reduce((n, t) => n + t.ms![which], 0)).toBeCloseTo(total, 9);
      expect(sumText(x, which)).toMatch(/ms$/);
    }
    expect(x.parts.access).toEqual({ none: 'Not applicable' });
  });

  it('print every term with its basis and reference', () => {
    const r = build(base, { ...of(TRIM), breakdown: 'every' });
    const { flat } = pdfOf(r);
    for (const t of r.rows[0].analog!.terms) {
      expect(flat).toContain(`${t.label}, ${t.device}`);
      for (const word of (t.ref ?? '').split(' ').filter(Boolean)) expect(flat).toContain(word);
    }
    expect(flat).toContain('Analog conversion + filters');
    expect(flat).toContain('Time each converter needs');
    expect(flat).toContain('No load');
    // PTA has no converter, so its sampling setting is neither used nor missing.
    expect(flat).toContain('PTA: does not sample');
    expect(flat).not.toContain('not configured');
    expect(csv(r)[0].receiver_rate_hz).toBe('not sampled');
    expect(flat).not.toMatch(/undefined|NaN|bus is overloaded/);
    const [row] = csv(r);
    expect(row).toMatchObject({ bus_access_slowest_ms: 'not applicable', transmission_nominal_ms: 'not applicable', frame_id: B });
    expect(Number(row.conversion_slowest_ms)).toBeGreaterThan(0);
    expect(row.analog_terms.split('; ')).toHaveLength(r.rows[0].analog!.terms.length);
  });

  it('leave the report of a bus message without a word on analog', () => {
    const r = build(base, { ...of('ICD-MSG-0142'), breakdown: 'every' });
    expect(pdfOf(r).flat).not.toMatch(/analog/i);
    expect(csv(r)[0]).toMatchObject({ conversion_slowest_ms: 'not applicable', analog_terms: 'not applicable' });
  });

  it('say what is missing, and never count it as zero', () => {
    const p = editSource(base, B, { settleMs: undefined });
    const r = build(p, of(TRIM));
    expect(r.rows[0]).toMatchObject({ status: 'incomplete', worstMs: undefined, parts: { conversion: { atLeast: true } } });
    expect(r.tone).not.toBe('good');
    expect(r.rows[0].reasons.join()).toMatch(/settling of FCC-A is not stated/);
    expect(r.priorities.map((x) => x.text).join()).toContain('settling of FCC-A is not stated');
    const { flat } = pdfOf(r);
    expect(flat).toContain('Needed: settling of FCC-A is not stated');
    expect(flat).toContain('Not known');
    expect(csv(r)[0].slowest_ms).toBe('');
  });

  it('give no finite delay when a converter cannot keep up, and do not blame a bus', () => {
    const p = editReceiver(base, A, { convertMs: { worst: 1000, basis: 'datasheet' } });
    const r = build(p, of(LEFT));
    expect(r.rows[0]).toMatchObject({ status: 'overloaded', worstMs: undefined });
    expect(r.headline).toContain('because a converter cannot keep up');
    expect(r.priorities[0].text).toContain('Give the converters on ANA-SPL more time');
    const { flat } = pdfOf(r);
    expect(flat).toContain('No finite sum, because a converter cannot keep up');
    expect(flat).not.toContain('Reduce the load');
  });

  it('call a delay that rests on a measurement an estimate, and say how to settle it', () => {
    const c = channelOf(base, B);
    const p = editSource(base, B, { settleMs: { ...c.source.settleMs!, basis: 'measured' } });
    const r = build(p, of(TRIM));
    expect(r.rows[0].status).toBe('estimated');
    expect(r.rows[0].busBasis).toContain('settling of FCC-A (measured)');
    expect(r.priorities.some((x) => x.text.includes('datasheet limits'))).toBe(true);
    expect(r.priorities.some((x) => x.text.includes('frame priorities'))).toBe(false);
  });

  it('list a subscription that cannot be timed, with the reason', () => {
    const why = (p: Project, id = LEFT) => build(p, of(id)).omissions.map((o) => o.reasons.join('; ')).join();
    expect(why(editSignal(base, surfaceSignal.id, { latencyMs: undefined, endToEndMs: undefined }))).toBe('Neither a specified delay nor an end-to-end limit is set');
    expect(why({ ...base, realizations: base.realizations.map((r) => (r.channels ? { ...r, channels: [] } : r)) }, TRIM)).toContain('has no channels');
    expect(why(editChannel(base, A, (c) => ({ ...c, receivers: [] })))).toBe(`${A} on ANA-SPL has no input at DCU`);
    expect(why(editChannel(base, A, (c) => ({ ...c, signalId: trimSignal.id })))).toBe('No channel on ANA-SPL carries it');
  });

  it('follow a candidate that changes how often their receiver reads', () => {
    const ref = { ...CANDIDATE.ref, receiver: 'FCC-A' };
    const same = build(base, { candidate: { ref, values: { frameHz: 100 } } });
    const analog = (r: Report) => r.rows.find((x) => x.frameId === A)!;
    expect(analog(same).candidate!.worstMs).toBe(analog(same).worstMs);
    expect(same.comparison!.affected).not.toContain(analog(same).key);
    expect(same.comparison!.tally.paths).toBe(same.tally.paths);
    // A path on a bus to the DCU, with a new sampling rate for it.
    const toDcu = build(base).rows.find((x) => x.receiver === 'DCU' && !x.analog);
    const project = toDcu ? base : { ...base, roles: { ...base.roles, 'ICD-MSG-0142': { ...base.roles['ICD-MSG-0142'], DCU: 'S' as const } }, devices: base.devices.map((d) => (d.id === 'DCU' ? { ...d, ports: [...d.ports, { name: 'CANX', bus: 'CAN-A' }] } : d)) };
    const path = build(project).rows.find((x) => x.receiver === 'DCU' && !x.analog)!;
    const r = build(project, { candidate: { ref: { realization: path.realizationId, frame: path.frameId, signal: path.signalId, receiver: 'DCU' }, values: { receiverHz: 10 } } });
    const x = analog(r);
    expect(x.candidate!.worstMs! - x.worstMs!).toBeCloseTo(90, 6);
    expect(r.comparison!.affected).toContain(x.key);
    expect(r.comparison!.cautions.join()).toContain(`${surfaceSignal.name} on ANA-SPL to DCU, an analog path, changes as well`);
    pdfOf(r);
  });

  it('come from the baseline when that is what is reported', () => {
    const snapshot = designOf(base);
    const later = editSource({ ...base, baselines: [{ label: '9.0', state: 'Released' as const, snapshot, checksum: checksum(snapshot) }] }, B, { settleMs: undefined });
    expect(build(later, of(TRIM)).rows[0].status).toBe('incomplete');
    expect(build(later, { ...of(TRIM), source: { kind: 'baseline', label: '9.0' } }).rows[0].worstMs).toBe(delay(base, B).worstMs);
  });
});
