import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { named, stored } from '../src/storage/names';
import { designOf } from '../src/storage/migrate';
import { pendingItems } from '../src/webview/lib/changes';
import { runChecks } from '../src/webview/lib/checks';
import { deliveriesOf, frameRows, summaryOf } from '../src/webview/lib/delivered';
import { editSent, sentOf, shapeOf, type SentDraft } from '../src/webview/lib/deliveredEdit';
import { boundsProblems, codeSpan, representable } from '../src/webview/lib/encoding';
import { changeMany } from '../src/webview/lib/editSignals';
import { codeEntries, placeOf } from '../src/webview/lib/frames';
import { overlaps } from '../src/webview/lib/layout';
import { busByName } from '../src/webview/lib/routing';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project, Signal } from '../src/webview/model/types';
import { Messages } from '../src/webview/screens/Messages';
import { fromFiles, toFiles } from './present';

const RATE = 'ICD-SIG-0621';
const CAS = 'ICD-SIG-0611';
const RATES_FRAME = 'ICD-PHY-0303-F1';
const CAN = 'ICD-PHY-0301-F1';
const WORD = 'ICD-PHY-0302-F1';

/** Everything committed. */
const committed = (): Project => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)) }; };
/** The same, but the signal is new since the last commit. */
const uncommitted = (id = RATE): Project => { const p = committed(); return { ...p, committed: { ...p.committed, signals: p.committed.signals.filter((s) => s.id !== id) } }; };
const sig = (p: Project, id: string) => p.signals.find((s) => s.id === id)!;
const frame = (p: Project, id: string) => p.realizations.flatMap((r) => r.frames).find((f) => f.id === id)!;
const need = (p: Project, id: string, change: Partial<Signal>): Project => ({ ...p, signals: p.signals.map((s) => (s.id === id ? { ...s, ...change } : s)) });
const send = (p: Project, f: string, s: string, change: Partial<SentDraft>) => editSent(p, f, s, { ...sentOf(p, f, s)!, ...change });
const row = (p: Project, f: string, s: string, key: string) => frameRows(sig(p, s), frame(p, f)).find((x) => x.key === key)!;
const code = (p: Project, f: string, s: string) => placeOf(frame(p, f).layout, s)!.code!;

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const open = (p: Project, message = 'ICD-MSG-0143') => render(<ProjectProvider initial={p}><Spy /><Messages param={message} /></ProjectProvider>);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const needed = () => within(screen.getByRole('group', { name: 'Needed, logical layer' }));
const sent = (at: string) => within(screen.getByRole('group', { name: `Sent on ${at}` }));

describe('the two questions of the user, on AirData_Rates', () => {
  it('sends at 200 Hz and 0.01 kt/s without touching the need, as one step', () => {
    const p = committed();
    open(p);
    press('Edit [Airspeed Rate]');
    press('Change what is sent on CAN-A');
    type('Send rate (Hz)', '200');
    fireEvent.click(screen.getByRole('checkbox', { name: /Set how it is encoded/ }));
    type('Resolution, one count (kt/s)', '0.01');
    const result = within(screen.getByRole('group', { name: 'Result of the change' }));
    expect(result.getByText('Meets the need: faster than 100 Hz.')).toBeTruthy();
    expect(result.getByText('−327.68 to 327.67 kt/s')).toBeTruthy();
    expect(result.getByText(/\[Altitude Rate\] and \[Air Data Rates Valid\] are sent at 200 Hz too/)).toBeTruthy();
    expect(result.getByText(/Bus load goes from/)).toBeTruthy();
    expect(store.edits).toBe(0);
    press('Apply to CAN-A');
    expect(store.edits).toBe(1);
    expect(store.project.signals).toBe(p.signals);
    const back = named(fromFiles(toFiles(store.project)));
    expect(frame(back, RATES_FRAME).rateHz).toBe(200);
    expect(code(back, RATES_FRAME, RATE)).toMatchObject({ raw: 'i16', scale: 0.01 });
    expect(pendingItems(back).map((i) => [i.collection, i.id])).toEqual([['realizations', 'ICD-PHY-0303']]);
    expect(sent('CAN-A').getByText('200 Hz')).toBeTruthy();
  });

  it('edits the need in place while the signal is not committed', () => {
    open(uncommitted());
    press('Edit [Airspeed Rate]');
    expect(needed().getByText(/Not committed yet/)).toBeTruthy();
    press('Change what is needed');
    type('Required rate (Hz)', '200');
    type('Resolution', '0.01');
    press('Apply');
    expect(store.edits).toBe(1);
    expect(sig(store.project, RATE)).toMatchObject({ rateHz: 200, resolution: '0.01' });
    expect(store.project.signals).toHaveLength(committed().signals.length);
    expect(sent('CAN-A').getByText('Does not meet the need: slower than 200 Hz.')).toBeTruthy();
    expect(frame(store.project, RATES_FRAME).rateHz).toBe(100);
  });

  it('makes a new signal when it is committed, says so first, and stays on the message', () => {
    const p = committed();
    open(p);
    press('Edit [Airspeed Rate]');
    expect(needed().getByText(/fixed, because it is in the committed design. A change makes a new signal and retires this one/)).toBeTruthy();
    press('Change what is needed');
    type('Required rate (Hz)', '200');
    type('Resolution', '0.01');
    press('Review replacement');
    expect(store.edits).toBe(0);
    press(/^Create ICD-SIG-100000/);
    expect(store.edits).toBe(1);
    expect(sig(store.project, RATE)).toEqual({ ...sig(p, RATE), retiredBy: 'ICD-SIG-100000' });
    expect(sig(store.project, 'ICD-SIG-100000')).toMatchObject({ rateHz: 200, resolution: '0.01', replaces: RATE });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('AirData_Rates');
    expect(needed().getByText('200 Hz')).toBeTruthy();
    expect(screen.getByText(/ICD-SIG-100000 now stands in for ICD-SIG-0621/)).toBeTruthy();
  });

  it('carries a value typed for the bus over into the replacement, and applies nothing on the way', () => {
    open(committed());
    press('Edit [Airspeed Rate]');
    press('Change what is sent on CAN-A');
    type('Send rate (Hz)', '200');
    fireEvent.click(screen.getByRole('checkbox', { name: /Set how it is encoded/ }));
    type('Resolution, one count (kt/s)', '0.01');
    press('Change the need to this instead');
    expect(store.edits).toBe(0);
    expect((screen.getByLabelText('Required rate (Hz)') as HTMLInputElement).value).toBe('200');
    expect((screen.getByLabelText('Resolution') as HTMLInputElement).value).toBe('0.01');
    press('Review replacement');
    press(/^Create ICD-SIG-100000/);
    expect(sig(store.project, 'ICD-SIG-100000')).toMatchObject({ rateHz: 200, resolution: '0.01' });
    expect(frame(store.project, RATES_FRAME).rateHz).toBe(100);
  });
});

describe('the message page', () => {
  it('opens a signal from the frame inspector, and gives the focus back on closing', () => {
    open(committed(), 'ICD-MSG-0142');
    fireEvent.click(within(screen.getByRole('group', { name: 'Fields' })).getByRole('button', { name: /\[Mach\]/ }));
    press('Change rate, resolution or range');
    expect(document.activeElement).toBe(screen.getByRole('region', { name: '[Mach]: needed and sent' }));
    press('Close');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit [Mach]' }));
  });

  it('sets one value on several signals as one step, each by its own rule', () => {
    const p = uncommitted();
    open(p);
    press('Set rate or delay of several signals');
    type('New value (Hz)', '200');
    expect(screen.getByText('Edited in place')).toBeTruthy();
    press('Review the change');
    expect(store.edits).toBe(0);
    press('Change 3 signals');
    expect(store.edits).toBe(1);
    const ids = store.project.messages.find((m) => m.id === 'ICD-MSG-0143')!.signalIds;
    expect(ids).toEqual([RATE, 'ICD-SIG-100000', 'ICD-SIG-100001']);
    expect(ids.map((id) => sig(store.project, id).rateHz)).toEqual([200, 200, 200]);
    expect(sig(store.project, 'ICD-SIG-0622')).toMatchObject({ rateHz: 100, retiredBy: 'ICD-SIG-100000' });
  });

  it('leaves out of a shared change what it cannot apply to, and refuses a bad value', () => {
    const p = committed();
    const got = changeMany(p, ['ICD-SIG-0616', CAS], 'rateHz', '50');
    expect(got.rows.map((r) => r.why)).toEqual(['It is sent on change, so it has no rate.', 'It has this value already.']);
    expect(got.project).toBe(p);
    expect(changeMany(p, [CAS], 'rateHz', '-1')).toMatchObject({ project: p, problem: expect.stringMatching(/above zero/) });
  });
});

describe('what is sent against what is needed', () => {
  it('agrees with Checks on every field of the sample, also once the needs get stricter', () => {
    const strict = need(need(committed(), CAS, { resolution: '0.01', rateHz: 60 }), 'ICD-SIG-0612', { max: 90000 });
    for (const p of [committed(), strict]) {
      const failing = runChecks(p).findings.filter((f) => f.rule === 'encoding' || f.rule === 'rate').map((f) => f.id.replace(/^encoding:([^/]+)\/.*\/([^/]+)$/, '$1 $2').replace(/^rate:([^/]+)\/(.*)$/, '$1 $2'));
      const mine = p.messages.flatMap((m) => m.signalIds.flatMap((id) => deliveriesOf(p, m.id, sig(p, id)).filter((d) => d.frame && d.rows.some((x) => x.verdict === 'fails' && (x.key !== 'rate' || !d.realization.example))).map((d) => `${d.frame!.id} ${id}`)));
      expect([...new Set(mine)].sort()).toEqual([...new Set(failing)].sort());
    }
  });

  it('allows coarser and slower on purpose, and says that it falls short', () => {
    const got = send(committed(), CAN, CAS, { step: '0.5', rateHz: '20' });
    expect(got.problems).toEqual({});
    expect(row(got.project, CAN, CAS, 'resolution').text).toBe('Does not meet the need: coarser than 0.0625 kt.');
    expect(row(got.project, CAN, CAS, 'rate').text).toBe('Does not meet the need: slower than 50 Hz.');
    expect(got.warnings.join(' ')).toContain('[Baro Altitude] needs 50 Hz and would be sent at 20 Hz.');
    expect(summaryOf(deliveriesOf(got.project, 'ICD-MSG-0142', sig(got.project, CAS))).verdict).toBe('fails');
  });

  it('judges rounding against the accuracy', () => {
    expect(row(need(committed(), CAS, { accuracy: 0.05 }), CAN, CAS, 'error').verdict).toBe('meets');
    expect(row(need(committed(), CAS, { accuracy: 0.03 }), CAN, CAS, 'error').verdict).toBe('fails');
  });
});

describe('changing the resolution that is sent', () => {
  it('changes nothing when nothing was typed, for every signal in every frame', () => {
    const p = sampleProject();
    for (const r of p.realizations) for (const f of r.frames) for (const s of p.signals) {
      const draft = sentOf(p, f.id, s.id);
      if (draft) expect(editSent(p, f.id, s.id, draft).project).toBe(p);
    }
  });

  it('keeps scale, description and code together at 0.01 kt, which still fits 16 bits', () => {
    const { project } = send(committed(), CAN, CAS, { step: '0.01' });
    expect(code(project, CAN, CAS)).toEqual({ name: 'calibrated_airspeed', unit: 'kt', value: 'float', raw: 'u16', scale: 0.01 });
    expect(placeOf(frame(project, CAN).layout, CAS)!.field.detail).toBe('bits 0–15 · unsigned · 0.01 kt/LSB · offset 0 kt');
    expect(row(project, CAN, CAS, 'range').sent).toBe('0 to 655.35 kt');
  });

  it('refuses too few bits, says how many it takes, and offers what fits', () => {
    const p = committed();
    const got = send(p, CAN, CAS, { step: '0.005' });
    expect(got.project).toBe(p);
    expect(got.problems.width).toMatch(/hold 0 to 327.675 kt. \[Calibrated Airspeed\] needs 0 to 512 kt. That takes 17 bits. No stretch of 17 free bits/);
    expect(got.problems.width).toMatch(/cannot grow on this bus/);
    expect(got.offers).toHaveLength(1);
    const fixed = send(p, CAN, CAS, { step: '0.005', ...got.offers[0].patch });
    expect(fixed.problems).toEqual({});
    expect(row(fixed.project, CAN, CAS, 'range').verdict).toBe('meets');
    // Where there is room, more bits are offered, and taking them works.
    const wide = need(p, RATE, { min: -1000, max: 1000, resolution: '0.01' });
    const room = send(wide, RATES_FRAME, RATE, { place: true, width: '16' });
    expect(room.project).toBe(wide);
    expect(room.offers[0]).toEqual({ label: 'Use 18 bits', patch: { width: '18', start: '0' } });
    const taken = send(wide, RATES_FRAME, RATE, { place: true, width: '16', ...room.offers[0].patch });
    expect(frameRows(sig(wide, RATE), frame(taken.project, RATES_FRAME)).slice(0, 3).map((x) => x.verdict)).toEqual(['meets', 'meets', 'meets']);
  });

  it('never moves a neighbour, and offers free bits when there are some', () => {
    const p = committed();
    const got = send(p, CAN, 'ICD-SIG-0615', { start: '53' });
    expect(got.project).toBe(p);
    expect(got.problems.start).toMatch(/overlap \[Source Select\].*Nothing is moved/);
    expect(got.offers[0]).toMatchObject({ patch: { start: '52' } });
  });

  it('holds an ARINC 429 number to its word, and keeps the sign with it', () => {
    const p = committed();
    expect(shapeOf(p, WORD, CAS)).toMatchObject({ kind: 'word', placed: true });
    const { project } = send(p, WORD, CAS, { step: '0.01', width: '16' });
    const f = frame(project, WORD);
    expect(code(project, WORD, CAS)).toMatchObject({ raw: 'i32', scale: 0.01, bitLength: 17 });
    expect(f.layout!.fields.map((x) => x.tag)).toEqual(['LBL', 'SDI', 'PAD', 'CAS', 'SGN', 'SSM', 'PAR']);
    const tooFine = send(p, WORD, CAS, { step: '0.001' });
    expect(tooFine.project).toBe(p);
    expect(tooFine.problems.width).toMatch(/takes 19 data bits, and an ARINC 429 word has 18/);
    // A label without a layout gets its word.
    const alt = send(p, 'ICD-PHY-0302-F2', 'ICD-SIG-0612', { place: true });
    expect(alt.problems).toEqual({});
    expect(row(alt.project, 'ICD-PHY-0302-F2', 'ICD-SIG-0612', 'range').verdict).toBe('meets');
    expect(frame(alt.project, 'ICD-PHY-0302-F2').code).toEqual({ name: 'Label_203', bytes: 4 });
  });

  it('changes a float into a scaled integer in a byte layout', () => {
    const { project, problems } = send(committed(), 'EXAMPLE-ETH-F1', CAS, { format: 'unsigned', step: '0.01', width: '2' });
    expect(problems).toEqual({});
    expect(code(project, 'EXAMPLE-ETH-F1', CAS)).toMatchObject({ raw: 'u16', scale: 0.01 });
    expect(boundsProblems(busByName(project, 'ETH-AV1')!, frame(project, 'EXAMPLE-ETH-F1'))).toEqual([]);
  });

  it('asks for a payload, and for a byte order where the bus sets none', () => {
    const p = committed();
    const empty: Project = { ...p, realizations: p.realizations.map((r) => (r.id === 'ICD-PHY-0303' ? { ...r, frames: [{ id: RATES_FRAME, rateHz: 100, payloadBytes: 0 }] } : r)) };
    expect(send(empty, RATES_FRAME, RATE, { place: true, step: '0.01' }).problems.place).toMatch(/no payload yet/);
    const eth: Project = { ...p, realizations: p.realizations.map((r) => (r.id === 'ICD-PHY-0303' ? { ...r, bus: 'ETH-AV1' } : r)) };
    expect(send(eth, RATES_FRAME, RATE, { place: true, step: '0.01' }).problems.byteOrder).toMatch(/Choose the byte order/);
    expect(frame(send(eth, RATES_FRAME, RATE, { place: true, step: '0.01', byteOrder: 'big' }).project, RATES_FRAME).layout!.byteOrder).toBe('big');
  });

  it('does not let the counts set aside come to mean a value', () => {
    const p = committed();
    const f = frame(p, CAN);
    const marked: Project = { ...p, realizations: p.realizations.map((r) => ({ ...r, frames: r.frames.map((x) => (x === f ? { ...f, layout: { ...f.layout!, fields: f.layout!.fields.map((y) => (y.tag === 'CAS' ? { ...y, code: { ...codeEntries(y)[0], invalid: [50000] } } : y)) } } : x)) })) };
    expect(send(marked, CAN, CAS, { step: '0.02' }).problems).toEqual({});
    expect(send(marked, CAN, CAS, { step: '0.01' }).problems.step).toMatch(/50000 is set as invalid but also stands for a value/);
    expect(send(marked, CAN, CAS, { width: '14' }).problems.step).toMatch(/50000 is set aside, but 14 bits stop at 16383/);
  });

  it('never applies an encoding that cannot hold the range, overlaps or leaves the frame, whatever is typed', () => {
    const p = committed();
    let applied = 0;
    for (const [f, ids] of [[CAN, [CAS, 'ICD-SIG-0612', 'ICD-SIG-0613', 'ICD-SIG-0618']], [WORD, [CAS]]] as const) for (const id of ids) {
      for (const step of ['0.0001', '0.004', '0.01', '0.3', '2']) for (const width of ['1', '9', '10', '16', '18', '40']) for (const format of ['unsigned', 'signed'] as const) for (const start of ['0', '42', '60']) {
        const { project } = send(p, f, id, { step, width, format, start });
        if (project === p) continue;
        applied += 1;
        const l = frame(project, f).layout!;
        const { field, code: c } = placeOf(l, id)!;
        const holds = representable(c!, codeSpan(l, field, c!).width)!;
        const s = sig(project, id);
        expect(holds.min).toBeLessThanOrEqual(s.min! + 1e-6);
        expect(holds.max).toBeGreaterThanOrEqual(s.max! - 1e-6);
        expect(overlaps(l)).toEqual([]);
        expect(boundsProblems(busByName(project, f === CAN ? 'CAN-A' : 'A429-TX3')!, frame(project, f))).toEqual([]);
      }
    }
    expect(applied).toBeGreaterThan(20);
  });
});
