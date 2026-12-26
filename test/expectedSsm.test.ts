import { describe, expect, it } from 'vitest';
import { runChecks } from '../src/webview/lib/checks';
import { editRecords } from '../src/webview/lib/editRecords';
import { asBus, availability } from '../src/webview/lib/eligibility';
import { compareOnWire, differsText } from '../src/webview/lib/expected/compare';
import { acceptsDefinition, verdictOn } from '../src/webview/lib/expected/source';
import { designOfStored, kept } from '../src/storage/records';
import { edit } from '../src/webview/lib/instances/edit';
import type { Frame, Project } from '../src/webview/model/types';
import { aircraft, GEAR, HEIGHT, unit, type Made } from './expectedFixture';

/* What the status bits of an ARINC 429 word mean, for the sender and for the receiver (issue #374). */

const word = (ssm: string, signal = HEIGHT, note = ''): Frame => ({
  id: 'W', label: '164', address: '0164', rateHz: 20,
  layout: { unit: 'bit', total: 32, perRow: 32, major: 8, reversed: true, origin: 1, colLeft: '', colRight: '', tickNote: '', fields: [
    { tag: 'SDI', name: 'SDI', start: 8, len: 2, color: '', detail: 'bits 9–10 · 01 = unit 1' },
    { tag: 'VAL', name: 'Value', start: 12, len: 17, color: '', detail: note, signalId: signal.id, code: { name: 'v', value: signal.type === 'bool' ? 'bool' : 'float', raw: signal.type === 'bool' ? 'u8' : 'i32', ...(signal.type === 'bool' ? {} : { scale: 0.125 }) } },
    ...(ssm ? [{ tag: 'SSM', name: 'SSM', start: 29, len: 2, color: '', detail: `bits 30–31 · ${ssm}` }] : []),
  ] },
});
const at = { bus: asBus('ARINC 429'), signals: [HEIGHT, GEAR] };
const BNR = '00 = failure warning, 01 = no computed data, 10 = functional test, 11 = normal operation';
const SWAPPED = '00 = normal operation, 01 = no computed data, 10 = functional test, 11 = failure warning';
const compare = (sent: string, expected: string, signal = HEIGHT, note = '') => compareOnWire([word(sent, signal, note)], [word(expected, signal, note)], at);
const status = (c: ReturnType<typeof compare>) => c.rows.filter((x) => x.field === 'ssm').map((x) => [x.label, x.sent, x.expected, x.same ? 'match' : x.unassessed === undefined ? 'mismatch' : 'unassessed']);

describe('the meaning of the SSM', () => {
  it('conflicts code by code where two complete matrices are swapped', () => {
    const c = compare(BNR, SWAPPED);
    expect(c.equal).toBe(false);
    expect(status(c)).toEqual([
      ['SSM 00', 'failure warning', 'normal operation', 'mismatch'],
      ['SSM 01', 'no computed data', 'no computed data', 'match'],
      ['SSM 10', 'functional test', 'functional test', 'match'],
      ['SSM 11', 'normal operation', 'failure warning', 'mismatch'],
    ]);
    expect(differsText(c)).toBe('SSM 00 failure warning, expected normal operation. SSM 11 normal operation, expected failure warning.');
  });
  it('is the same under other words and in another order, and the words of the supplier stay', () => {
    const c = compare('11 = Valid, 10 = Func. Test, 01 = NCD, 00 = FAIL', BNR);
    expect(c.equal).toBe(true);
    expect(c.rows.find((x) => x.label === 'SSM 01')).toMatchObject({ sent: 'NCD', expected: 'no computed data' });
    expect(compare('00 = Verified data / normal operation', '00 = valid', GEAR).equal).toBe(true);
  });
  it('is not known where the sender leaves a code out', () => {
    const c = compare('11 = normal operation', BNR);
    expect(c.equal).toBe(false);
    expect(status(c).map((x) => x[3])).toEqual(['unassessed', 'unassessed', 'unassessed', 'match']);
    expect(differsText(c)).toContain('SSM 00 not stated, expected failure warning.');
    expect(status(compare('', '11 = valid'))).toEqual([['SSM 11', 'not stated', 'valid', 'unassessed']]);
  });
  it.each([
    ['11 = degraded', '11 = degraded', '“degraded” is not a known meaning in a BNR word.'],
    ['11 = normal operation', '11 = see note 4', '“see note 4” is not a known meaning'],
    ['11 = failure warning / no computed data', '11 = failure warning', 'has several meanings'],
    ['11 = normal operation, 11 = failure warning', '11 = normal operation', 'has several meanings'],
  ])('is not known, and neither a match nor a mismatch, where %s meets %s', (sent, expected, why) => {
    const c = compare(sent, expected);
    expect(c.equal).toBe(false);
    expect(status(c)[0][3]).toBe('unassessed');
    expect(c.rows.find((x) => x.field === 'ssm')!.unassessed).toContain(why);
    expect(differsText(c)).toContain('Not assessed: ');
  });
  it('has a term that only one encoding knows read in that one', () => {
    expect(status(compare('11 = normal operation', '11 = plus'))[0][3]).toBe('unassessed');
  });
  it('is the sign in a BCD word, where valid does not say enough', () => {
    expect(compare('00 = plus, 11 = minus', '00 = North, 11 = South').equal).toBe(true);
    expect(status(compare('00 = plus, 11 = minus', '00 = minus, 11 = plus')).map((x) => x[3])).toEqual(['mismatch', 'mismatch']);
    expect(status(compare('00 = valid', '00 = valid', HEIGHT, 'BCD, 4 digits'))[0][3]).toBe('unassessed');
    expect(status(compare('00 = plus', '00 = normal operation'))[0][3]).toBe('unassessed');
  });
  it('is not asked about where the receiver says nothing of it', () => {
    expect(compare(BNR, '').equal).toBe(true);
    expect(status(compare('11 = degraded', ''))).toEqual([]);
    // More codes than the receiver names do no harm.
    expect(compare(BNR, '11 = normal operation').equal).toBe(true);
  });
});

describe('source selection and Checks', () => {
  const made = (sent: string, expected: string): Made => aircraft({ sent: { frames: { 'ARINC 429': [word(sent)] } }, accepts: [{ name: 'Expected', frames: { 'ARINC 429': [word(expected)] } }] });
  const free = (p: Project) => editRecords(p, (d) => edit(d, (next) => { next.subscriptions = []; })).project;
  const said = ({ project }: Made) => runChecks(project).findings.filter((f) => /^instance-input:.*\/revision$/.test(f.id));
  it.each(['11 = valid', BNR.replace('normal operation', 'valid')])('accept what means the same: %s', (expected) => {
    const m = made(BNR, expected);
    expect(verdictOn(m.design, m.input, unit(m), m.message).accepted).toBe(true);
    expect(acceptsDefinition(m.design, m.input, undefined, m.definition)).toBe(true);
    expect(said(m)).toEqual([]);
    expect(availability(free(m.project), 'READER', m.message).available).toBe(true);
  });
  it.each([
    ['a conflict', BNR, SWAPPED, 'SSM 00 failure warning, expected normal operation. SSM 11 normal operation, expected failure warning.', 'it differs from what Need expects'],
    ['what is not known', '11 = degraded', '11 = degraded', 'Not assessed: “degraded” is not a known meaning', 'it cannot be compared with all of what Need expects'],
  ])('refuse %s alike', (_what, sent, expected, text, reason) => {
    const m = made(sent, expected);
    expect(verdictOn(m.design, m.input, unit(m), m.message).accepted).toBe(false);
    expect(acceptsDefinition(m.design, m.input, undefined, m.definition)).toBe(false);
    const p = free(m.project);
    const [r] = availability(p, 'READER', m.message).reasons;
    expect(r.text).toContain(reason);
    // What is not known is no error in Checks: it is not assessed (issue 381).
    const open = runChecks(m.project).unassessed.filter((x) => x.text.includes(text));
    if (sent === SWAPPED || expected === SWAPPED) {
      expect(said(m)).toHaveLength(1);
      expect(said(m)[0].level).toBe('Error');
      expect(said(m)[0].text).toContain(text);
      expect(open).toEqual([]);
      // The very rows of Checks.
      expect(r.wire!.rows).toEqual(said(m)[0].wire!.rows);
    } else {
      expect(said(m)).toEqual([]);
      expect(open).toHaveLength(1);
    }
    expect(designOfStored(kept(p)).subscriptions).toEqual([]);
  });
  it('do not call an own SSM of the sender a mismatch where nobody knows it, and call a swapped one so', () => {
    const own = (sent: string) => {
      const m = aircraft({ sent: { frames: { 'ARINC 429': [word(BNR)] } }, accepts: 'sent' });
      const p = editRecords(m.project, (d) => edit(d, (next) => { next.realizations[0].frames[0].layout = word(sent).layout; })).project;
      return runChecks(p).findings.filter((f) => f.id.endsWith('/wire'));
    };
    expect(own(BNR)).toEqual([]);
    expect(own(SWAPPED)[0].text).toMatch(/^SENDER\.Sent does not come as READER expects it at Need\./);
    expect(own(BNR.replace('normal operation', 'degraded'))).toEqual([]);
    const m = aircraft({ sent: { frames: { 'ARINC 429': [word(BNR)] } }, accepts: 'sent' });
    const p = editRecords(m.project, (d) => edit(d, (next) => { next.realizations[0].frames[0].layout = word(BNR.replace('normal operation', 'degraded')).layout; })).project;
    expect(runChecks(p).unassessed.map((x) => x.text)).toContainEqual(expect.stringMatching(/^It is not known whether SENDER\.Sent comes as READER expects it at Need\./));
  });
});
