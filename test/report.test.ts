// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { designOf } from '../src/storage/migrate';
import { MARGIN, PAPER } from '../src/webview/lib/report/flow';
import { fixed, keyList, signed, stamp } from '../src/webview/lib/report/format';
import { textWidth } from '../src/webview/lib/report/pdf';
import { reportCsv } from '../src/webview/lib/report/reportCsv';
import { buildReport, marginOf, reportFileName, resultText, type Report, type ReportInput } from '../src/webview/lib/report/reportModel';
import { reportPdf } from '../src/webview/lib/report/reportPdf';
import { setDeviceSampling } from '../src/webview/lib/sampling';
import { checksum } from '../src/webview/lib/sha256';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { readCsv, readPdf } from './pdfReader';
import { inputFor, issueInput, issueProject } from './reportFixture';
import { fixture, overloaded, prioritised, REF, withSignal } from './timingFixture';
import { stored } from '../src/storage/names';

const build = (input: ReportInput): Report => { const b = buildReport(input); if ('problem' in b) throw new Error(b.problem); return b.report; };
const receiver = (r: Report, id: string) => r.receivers.find((x) => x.receiver === id)!;

/** The CSV as records, with the facts above its header. */
function csv(r: Report) {
  const all = readCsv(reportCsv(r));
  const at = all.findIndex((x) => x[0] === 'path_key');
  const head = all[at];
  expect(all.slice(at + 1).every((x) => x.length === head.length)).toBe(true);
  return { facts: Object.fromEntries(all.slice(0, at).map(([k, ...v]) => [k, v.join(',')])), notes: all.slice(0, at), rows: all.slice(at + 1).map((x) => Object.fromEntries(head.map((h, i) => [h, x[i]]))) };
}

/** Every place a count is given has to give the same one. */
function agrees(r: Report) {
  const { facts, notes, rows } = csv(r);
  const pdf = readPdf(reportPdf(r));
  const t = r.tally;
  expect(rows).toHaveLength(t.paths);
  expect(facts['# Paths']).toBe(String(t.paths));
  expect(rows.filter((x) => x.over_limit === 'yes')).toHaveLength(t.over);
  expect(facts['# Over the end-to-end limit']).toBe(String(t.over));
  for (const [status, n] of [['overloaded', t.overloaded], ['incomplete', t.incomplete], ['estimated', t.estimated], ['bounded', t.bounded]] as const) expect(rows.filter((x) => x.status === status)).toHaveLength(n);
  expect(new Set(rows.map((x) => x.signal_id)).size).toBe(t.signals);
  for (const k of ['paths', 'over', 'overloaded', 'incomplete'] as const) expect(r.receivers.reduce((n, x) => n + x.tally[k], 0)).toBe(t[k]);
  expect(r.receivers.reduce((n, x) => n + x.uncovered, 0)).toBe(r.omissions.length);
  expect(notes.filter((x) => x[0] === '# Not modelled')).toHaveLength(r.omissions.length);
  expect(r.subscriptions.requested).toBe(r.subscriptions.modelled + r.subscriptions.uncovered);
  // The tiles on the first page: a number above each label.
  const tile = (label: string) => { const l = pdf.texts.find((x) => x.page === 0 && x.text === label && x.size === 7.5 && !x.bold)!; return pdf.texts.find((x) => x.page === 0 && x.x === l.x && Math.abs(l.y - x.y - 14) < 0.1)!.text; };
  expect(['Unique signals', 'Receiver paths', 'Over the limit', 'Incomplete', 'Overloaded', 'Not modelled'].map(tile)).toEqual([t.signals, t.paths, t.over, t.incomplete, t.overloaded, r.subscriptions.uncovered].map(String));
  // Every path has its own row in the details, once and in order.
  const from = pdf.texts.findIndex((x) => x.text === 'Receiver details');
  const to = pdf.texts.findIndex((x) => x.text === 'Subscriptions not modelled');
  expect(pdf.texts.slice(from, to).filter((x) => x.bold && /^P\d+$/.test(x.text)).map((x) => x.text)).toEqual(r.rows.map((x) => x.key));
  return pdf;
}

const nothingClipped = (pdf: ReturnType<typeof readPdf>) => {
  for (const t of pdf.texts) {
    expect(t.x).toBeGreaterThanOrEqual(MARGIN - 0.01);
    expect(t.x + textWidth(t.text, t.size, t.bold ? 'bold' : 'regular'), t.text).toBeLessThanOrEqual(PAPER.width - MARGIN + 0.02);
  }
};

describe('the case in issue #23', () => {
  const r = build(issueInput());

  it('gives every figure in its table', () => {
    expect([r.tally.paths, r.comparison!.tally.paths]).toEqual([16, 16]);
    expect([r.tally.over, r.comparison!.tally.over]).toEqual([6, 3]);
    expect(r.tally.estimated).toBe(16);
    const pair = (id: string) => [receiver(r, id).minMarginMs!, receiver(r, id).candidate!.minMarginMs!].map(signed);
    expect(pair('FCC-A')).toEqual(['−6.27', '+8.73']);
    expect(pair('FCC-B')).toEqual(['+13.73', '+13.73']);
    expect(pair('EICAS')).toEqual(['−21.44', '−21.44']);
    expect(r.comparison!.loads).toEqual([{ bus: 'CAN-A', before: '9.83%', after: '11.18%', ceiling: '50%' }]);
  });

  it('shows the arithmetic for airspeed at FCC-A', () => {
    const pdf = agrees(r);
    nothingClipped(pdf);
    expect(pdf.text).toContain('Current: nominal 20 + 0.27 + 12.5 + 0 = 32.77 ms. Slowest 20 + 1.27 + 25 + 0 = 46.27 ms.');
    expect(pdf.text).toContain('Margin for P001 to P003: 40 − 46.27 = −6.27 ms, candidate 40 − 31.27 = +8.73 ms.');
    expect(pdf.text.replaceAll('\n', ' ')).toContain('4 of 5 frames on CAN-A have no frame ID');
    expect(pdf.text).toContain('6 of 16 modelled paths are over the end-to-end limit');
    const cas = r.rows.find((x) => x.signalId === 'ICD-SIG-0611' && x.receiver === 'FCC-A')!;
    expect(cas).toMatchObject({ frame: '0x18F', publisher: 'ADC-1', limitMs: 40, limiting: true, realizationId: 'ICD-PHY-0301' });
    expect(cas.worstMs! - cas.candidate!.worstMs!).toBeCloseTo(15, 9);
  });

  it('names every tie, the unchanged limiting paths and the omissions with reasons', () => {
    expect(receiver(r, 'EICAS').limiting).toHaveLength(2);
    expect(r.comparison!.unchangedLimiting).toEqual([...receiver(r, 'FCC-B').limiting, ...receiver(r, 'EICAS').limiting]);
    expect(r.comparison!.noLongerLate).toEqual(receiver(r, 'FCC-A').limiting);
    expect(r.comparison!.newlyLate).toEqual([]);
    expect(r.omissions.map((o) => [o.signalId, o.receiver, o.reasons])).toEqual([['ICD-SIG-0615', 'EICAS', ['No frame on A429-TX3 carries it']], ['ICD-SIG-0616', 'EICAS', ['No frame on A429-TX3 carries it']]]);
    expect(r.subscriptions).toMatchObject({ requested: 18, modelled: 16, uncovered: 2 });
  });

  it('identifies the snapshot and the time, and gives equal bytes for equal input', () => {
    const { facts } = csv(r);
    expect(r.generated).toBe('2026-12-23 14:05:09 America/Los_Angeles (UTC−08:00)');
    expect(facts['# Generated']).toBe(r.generated);
    expect(facts['# Snapshot checksum']).toBe(checksum(designOf(stored(issueProject()))));
    expect(facts['# State']).toContain('not saved');
    expect(Buffer.compare(Buffer.from(reportPdf(r)), Buffer.from(reportPdf(build(issueInput()))))).toBe(0);
    expect(reportCsv(build(issueInput()))).toBe(reportCsv(r));
    expect(build(issueInput({ now: new Date(0) })).generated).toBe('1969-12-31 16:00:00 America/Los_Angeles (UTC−08:00)');
  });

  it('cannot be changed, and changes nothing in the project', () => {
    const project = issueProject();
    const before = JSON.stringify(project);
    const own = build(issueInput({ project }));
    expect(JSON.stringify(project)).toBe(before);
    expect(() => { (own.rows[0] as { limitMs: number }).limitMs = 1; }).toThrow();
    expect(() => { (own.rows as unknown[]).pop(); }).toThrow();
    project.signals.forEach((s) => { s.name = 'changed later'; });
    expect(own.rows.some((x) => x.signal === 'changed later')).toBe(false);
  });
});

describe('scope and filters', () => {
  it('choose what is shown, never how it is worked out', () => {
    const p = issueProject();
    const all = build(inputFor(p));
    for (const scope of [{ kind: 'bus', id: 'CAN-A' }, { kind: 'receiver', id: 'FCC-A' }, { kind: 'signal', id: 'ICD-SIG-0611' }, { kind: 'message', id: 'ICD-MSG-0142' }] as const) {
      const r = build(inputFor(p, { scope }));
      agrees(r);
      expect(r.rows.length).toBeGreaterThan(0);
      expect(r.rows.length + r.excluded).toBe(all.rows.length);
      expect(r.subscriptions.requested + r.subscriptions.excluded).toBe(all.subscriptions.requested);
      // Same keys and same figures as in the report on everything.
      for (const row of r.rows) expect({ ...row, limiting: true }).toEqual({ ...all.rows.find((x) => x.key === row.key)!, limiting: true });
      for (const b of r.buses) expect(b.loadPct).toBe(all.buses.find((x) => x.bus === b.bus)!.loadPct);
    }
  });
  it('the filters of the delay list count what they leave out, and keep what could not be modelled', () => {
    const r = build(issueInput({ filter: { search: 'eicas airdata', status: 'late', estimated: false } }));
    const { text } = agrees(r);
    expect([r.tally.paths, r.excluded, r.omissions.length]).toEqual([3, 15, 2]);
    expect(r.filters).toBe('search "eicas airdata", late');
    expect(text.replaceAll('\n', ' ')).toContain('15 paths of 18 are left out, so the finding is about the rest only.');
    // The candidate still reaches paths that are not shown.
    expect(r.comparison).toMatchObject({ affected: [], affectedOutside: 12, newlyLateOutside: 0 });
    expect(text.replaceAll('\n', ' ')).toContain('Outside the scope of this report, 12 more paths are affected, and none of them would become late.');
    // Paths within the limit leave nothing late to show, and that is said to be a part only.
    expect(build(issueInput({ filter: { search: '', status: 'within', estimated: false } })).tone).toBe('open');
  });
  it('an unknown or missing choice is a problem, not another record', () => {
    expect(buildReport(issueInput({ scope: { kind: 'bus' } }))).toEqual({ problem: 'Choose a bus for the report.' });
    expect(buildReport(issueInput({ scope: { kind: 'receiver', id: 'GONE' } }))).toMatchObject({ problem: expect.stringContaining('GONE') });
  });
  it('an empty result never reads as a pass', () => {
    const r = build(issueInput({ filter: { search: 'no such thing', status: 'all', estimated: false }, candidate: undefined }));
    const { text } = agrees(r);
    expect(r.tone).toBe('open');
    expect(r.headline).toContain('not a pass');
    expect(text.replaceAll('\n', ' ')).toContain('No path to show. This is not a pass.');
    const bare = build(inputFor({ ...sampleProject(), realizations: [] }));
    agrees(bare);
    expect(bare.tone).toBe('open');
    expect(bare.omissions.length).toBeGreaterThan(0);
    expect(bare.omissions.every((o) => o.reasons.includes('The message is not put on any bus'))).toBe(true);
  });
});

describe('evidence', () => {
  it('without a candidate has no comparison anywhere', () => {
    const r = build(issueInput({ candidate: undefined }));
    const { text } = agrees(r);
    expect(r.comparison).toBeUndefined();
    expect(text).not.toMatch(/candidate/i);
    expect(csv(r).rows.every((x) => x.candidate_margin_ms === '')).toBe(true);
    expect(build(issueInput({ candidate: { ...issueInput().candidate!, values: { frameHz: 50 } } })).notices).toEqual([expect.stringContaining('The candidate was left out')]);
  });
  it('missing receiver settings leave a path incomplete, with no margin', () => {
    const r = build(inputFor(['FCC-A', 'EICAS'].reduce((p, id) => setDeviceSampling(p, id, { rateHz: null }), sampleProject()), { scope: { kind: 'message', id: 'ICD-MSG-0142' } }));
    const { text } = agrees(r);
    expect(r.tally).toMatchObject({ paths: 16, incomplete: 16, within: 0 });
    expect(r.rows.every((x) => x.marginMs === undefined && x.reasons.length > 0)).toBe(true);
    expect(r.receivers.every((x) => x.minMarginMs === undefined)).toBe(true);
    expect(text.replaceAll('\n', ' ')).toContain('None finite');
    expect(text.replaceAll('\n', ' ')).toContain('at least 21.27');
    expect(csv(r).rows[0]).toMatchObject({ receiver_wait_slowest_ms: 'not configured', reconstruction_slowest_ms: '0', margin_ms: '', slowest_ms: '' });
  });
  it('an overloaded bus gives no finite margin and stays in view', () => {
    const r = build(inputFor(overloaded(fixture())));
    const { text } = agrees(r);
    expect(r.tally).toMatchObject({ overloaded: 1, over: 0, within: 0 });
    expect(r.tone).toBe('bad');
    expect(r.rows[0].marginMs ?? r.rows[0].knownMarginMs ?? r.rows[0].worstMs).toBeUndefined();
    expect(marginOf(r.rows[0])).toBe('None');
    expect(text).toContain('No finite sum, because the wait for the bus has no limit.');
    expect(text).not.toContain('..');
    // The section heading is not left behind on the page before its first explanation.
    const { texts } = readPdf(reportPdf(build(inputFor(overloaded(fixture()), { candidate: { ref: REF, values: { frameHz: 10 } } }))));
    expect(texts.find((x) => x.text.startsWith('E1. '))!.page).toBe(texts.find((x) => x.text === 'Delay breakdown')!.page);
    expect(csv(r).rows[0]).toMatchObject({ margin_ms: '', slowest_ms: '', bus_access_slowest_ms: 'no limit' });
  });
  it('an estimate is never a pass, and a proven bound is', () => {
    const fast = { 'RX-1': { method: 'zoh', rateHz: 1000 } };
    const roomy = (p: Project) => withSignal(p, { endToEndMs: 100 });
    const guess = build(inputFor(roomy(fixture(fast))));
    expect(guess.tone).toBe('open');
    expect(guess.headline).toBe('None of 1 modelled path is over its limit, but every result is only an estimate');
    expect(resultText(guess.rows[0])).toBe('Estimated: within the limit by estimate only');
    const proven = build(inputFor(roomy(prioritised(fixture(fast)))));
    expect([proven.tone, resultText(proven.rows[0])]).toEqual(['good', 'Verified: within the limit, proven']);
    agrees(proven);
  });
  it('several routes stay apart', () => {
    const base = fixture({ 'RX-1': { method: 'zoh', rateHz: 200 }, 'RX-2': { method: 'zoh', rateHz: 100 } });
    const p: Project = {
      ...base, buses: [...base.buses, { ...base.buses[0], name: 'CAN-B', id: 'B2' }], devices: base.devices.map((d) => ({ ...d, ports: [...d.ports, { name: 'CAN2', bus: 'CAN-B' }] })),
      realizations: [...base.realizations, { id: 'R-CAS2', messageId: 'M-CAS', bus: 'CAN-B', title: '', frames: [{ id: 'R-CAS2-F1', payloadBytes: 8, rateHz: 50 }] }],
    };
    const r = build(inputFor(p));
    agrees(r);
    expect(r.rows.map((x) => `${x.receiver} ${x.bus}`).sort()).toEqual(['RX-1 CAN-A', 'RX-1 CAN-B', 'RX-2 CAN-A', 'RX-2 CAN-B']);
    expect(new Set(r.rows.map((x) => x.id)).size).toBe(4);
    // Two routes, one subscription.
    expect(r.subscriptions).toMatchObject({ requested: 2, modelled: 2, uncovered: 0 });
    // One route that cannot be timed is said so, although the other can.
    const half = build(inputFor({ ...p, buses: p.buses.map((b) => (b.name === 'CAN-B' ? { ...b, bitRate: undefined } : b)) }));
    expect(half.leftOutRoutes.map((s) => s.routesLeftOut)).toEqual([['CAN-B has no bit rate'], ['CAN-B has no bit rate']]);
    expect(readPdf(reportPdf(half)).text).toContain('CAN-B has no bit rate');
  });
  it('gives each reason for a subscription without a path', () => {
    const p = fixture();
    const reasons = (q: Project) => build(inputFor(q)).omissions.flatMap((o) => o.reasons).join('; ');
    expect(reasons(withSignal(p, { latencyMs: undefined, endToEndMs: undefined }))).toBe('Neither a specified delay nor an end-to-end limit is set');
    expect(reasons({ ...p, devices: p.devices.map((d) => (d.id === 'RX-1' ? { ...d, ports: [] } : d)) })).toMatch(/^No route\. RX-1 is on no bus that carries this message\. Route status: /);
    expect(reasons({ ...p, realizations: p.realizations.map((r, i) => (i ? r : { ...r, frames: [{ id: 'a', rateHz: 1 }, { id: 'b', rateHz: 1 }] })) })).toContain('does not say which signals it carries');
    expect(reasons({ ...p, realizations: p.realizations.map((r, i) => (i ? r : { ...r, frames: [{ ...r.frames[0], rateHz: 0 }] })) })).toContain('has no valid rate');
    expect(reasons({ ...p, roles: { ...p.roles, 'M-CAS': { 'RX-1': 'S' } } })).toContain('No LRU publishes the message');
  });
  it('compares before rounding and keeps the sign near zero', () => {
    const p = fixture();
    const worst = build(inputFor(p)).rows[0].worstMs!;
    const at = (endToEndMs: number) => build(inputFor(withSignal(p, { endToEndMs }))).rows[0];
    expect([marginOf(at(worst - 0.0004)), at(worst - 0.0004).late]).toEqual(['−0.0004', true]);
    expect([marginOf(at(worst + 0.0004)), at(worst + 0.0004).late]).toEqual(['+0.0004', false]);
    expect([marginOf(at(worst)), resultText(at(worst))]).toEqual(['0.00', 'Estimated: exactly at the limit, estimated']);
  });
});

describe('other snapshots and views', () => {
  it('a released baseline is reported as released, whatever was edited since', () => {
    const p = issueProject();
    const snapshot = structuredClone(designOf(p));
    const later: Project = {
      ...withSignal(p, { endToEndMs: 1 }), baselines: [{ label: '9.0', state: 'Released', revision: 'r118', checksum: checksum(snapshot), snapshot }],
      samplingMethods: [{ id: 'zoh2', label: 'Later', summary: '', delay: { nominal: 0, worst: 0 }, error: { order: 1, nominal: 0, worst: 0 } }],
    };
    const input = inputFor(later, { source: { kind: 'baseline', label: '9.0' } });
    const r = build(input);
    expect(r.snapshot).toMatchObject({ kind: 'baseline', title: 'Baseline 9.0, revision r118', checksum: checksum(snapshot) });
    expect(r.rows.map((x) => x.marginMs)).toEqual(build(inputFor(p)).rows.map((x) => x.marginMs));
    expect(reportFileName(input, r, 'pdf')).toBe(`latency-report-baseline-9.0-${checksum(snapshot).slice(0, 8)}.pdf`);
    // Tampered with, or kept without its content: no report.
    expect(buildReport({ ...input, project: { ...later, baselines: [{ ...later.baselines[0], checksum: 'x' }] } })).toMatchObject({ problem: expect.stringContaining('altered') });
    expect(buildReport(inputFor(sampleProject(), { source: { kind: 'baseline', label: '2.3' } }))).toMatchObject({ problem: expect.stringContaining('recorded before') });
  });
  it('explains every path when asked, and each path only once', () => {
    const every = build(issueInput({ breakdown: 'every' }));
    expect(every.explanations.flatMap((e) => e.rows).sort()).toEqual(every.rows.map((x) => x.key).sort());
  });
});

describe('a thousand paths', () => {
  const base = fixture(Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`RX-${i + 1}`, i === 9 ? undefined : { method: 'zoh', rateHz: 50 * (i + 1) }])));
  const signals = Array.from({ length: 100 }, (_, i) => ({ ...base.signals[0], id: `S-${i}`, name: `[A rather long signal name for measurement channel number ${i} with_a_long_suffix_that_must_wrap]`, endToEndMs: 20 + i }));
  const p: Project = { ...base, signals, messages: base.messages.map((m, i) => (i ? m : { ...m, signalIds: signals.map((s) => s.id) })) };

  it('agree in the model, the CSV and the PDF, with headings on every page and nothing clipped', () => {
    const started = performance.now();
    const r = build(inputFor(p));
    const bytes = reportPdf(r);
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(r.tally.paths).toBe(1000);
    expect(r.tally.incomplete).toBe(100);
    const pdf = agrees(r);
    nothingClipped(pdf);
    expect(pdf.pages).toBe(pdf.declared);
    expect(bytes.length).toBeLessThan(5_000_000);
    for (let n = 0; n < pdf.pages; n++) expect(pdf.texts.some((x) => x.page === n && x.text === `Page ${n + 1} of ${pdf.pages}`)).toBe(true);
    // Any page with a path on it says what the columns are and which receiver it is about.
    const from = pdf.texts.findIndex((x) => x.text === 'Receiver details');
    const to = pdf.texts.findIndex((x) => x.text === 'Subscriptions not modelled');
    const detail = pdf.texts.slice(from, to);
    const pages = [...new Set(detail.map((x) => x.page))];
    expect(pages.length).toBeGreaterThan(20);
    for (const n of pages) {
      const own = detail.filter((x) => x.page === n);
      const first = own.findIndex((x) => /^P\d{4}$/.test(x.text));
      if (first < 0) continue;
      expect(own.slice(0, first).some((x) => /^RX-\d+: /.test(x.text))).toBe(true);
      expect(own.slice(0, first).some((x) => x.text === 'Margin')).toBe(true);
    }
  });
});

describe('wording', () => {
  it('formats figures, keys and times', () => {
    expect([signed(0), signed(-0.00001), signed(3.726), fixed(12)]).toEqual(['0.00', '−0.00001', '+3.73', '12.00']);
    expect(keyList(['P003', 'P001', 'P002', 'P010', 'P011'])).toBe('P001 to P003, P010, P011');
    expect(stamp(new Date('2026-07-01T00:00:00Z'), 'UTC')).toBe('2026-07-01 00:00:00 UTC (UTC+00:00)');
    expect(stamp(new Date('2026-07-01T00:00:00Z'), 'Asia/Kolkata')).toBe('2026-07-01 05:30:00 Asia/Kolkata (UTC+05:30)');
  });
});
