import { describe, expect, it } from 'vitest';
import { runChecks } from '../src/webview/lib/checks';
import { editRecords } from '../src/webview/lib/editRecords';
import { availability } from '../src/webview/lib/eligibility';
import { differsText } from '../src/webview/lib/expected/compare';
import { wireAt } from '../src/webview/lib/expected/shown';
import { definitionVerdict, verdictOn, type Verdict } from '../src/webview/lib/expected/source';
import { edit } from '../src/webview/lib/instances/edit';
import type { Frame, LayoutField } from '../src/webview/model/types';
import { aircraft, HEIGHT, unit, type Made, type Written } from './expectedFixture';

/* Which of several revisions a receiver is taken to read, whatever their order (issue #374). */

interface Values { scale?: number; rate?: number; id?: string; bare?: boolean; uncoded?: boolean }
const value = ({ scale = 0.5, bare, uncoded }: Values, start: number, len: number): LayoutField[] => (bare ? [] : [
  { tag: 'VAL', name: 'Height', start, len, color: '', detail: '', signalId: HEIGHT.id, ...(uncoded ? {} : { code: { name: 'h', value: 'float' as const, raw: 'u16' as const, scale } }) },
]);
const word = (v: Values = {}): Frame => ({
  id: 'W', label: '164', address: '0164', rateHz: v.rate ?? 20, signalIds: [HEIGHT.id],
  layout: { unit: 'bit', total: 32, perRow: 32, major: 8, reversed: true, origin: 1, colLeft: '', colRight: '', tickNote: '', fields: [{ tag: 'SDI', name: 'SDI', start: 8, len: 2, color: '', detail: 'bits 9–10 · 01 = unit 1' }, ...value(v, 12, 16)] },
});
const frame = (v: Values = {}): Frame => ({
  id: 'F', address: v.id ?? '0x320', rateHz: v.rate ?? 20, payloadBytes: 8, signalIds: [HEIGHT.id],
  layout: { unit: 'bit', total: 64, perRow: 8, major: 8, reversed: true, origin: 0, byteOrder: 'little', bitNumbering: 'lsb0', colLeft: '', colRight: '', tickNote: '', fields: value(v, 0, 16) },
});
const revision = (name: string, v: Values = {}): Written => ({ name, frames: { 'ARINC 429': [word(v)] } });
const orders = <T,>(all: T[]): T[][] => (all.length < 2 ? [all] : all.flatMap((x, i) => orders([...all.slice(0, i), ...all.slice(i + 1)]).map((rest) => [x, ...rest])));

const sent = { frames: { 'ARINC 429': [word()] } };
/** Installed, and as a description that nobody has installed yet. */
const both = (m: Made): [string, Verdict][] => [['installed', verdictOn(m.design, m.input, unit(m), m.message)], ['not installed', definitionVerdict(m.design, m.input, undefined, m.definition)]];
const said = (m: Made) => runChecks(m.project).findings.filter((f) => /^instance-input:.*\/revision$/.test(f.id));

describe('a receiver that can read several revisions', () => {
  it('reads the one that fits, and not one that leaves out where the signal is', () => {
    for (const accepts of orders([revision('A', { bare: true }), revision('B')])) {
      const m = aircraft({ sent, accepts });
      for (const [where, v] of both(m)) expect([where, v.accepted, v.by, v.paths.map((x) => x.expected.name)]).toEqual([where, true, 'wire', ['B']]);
      expect(said(m)).toEqual([]);
    }
  });
  it.each<[string, Values, string]>([
    ['where the signal is', { bare: true }, '[Height]: bits 13–28, expected not stated.'],
    ['how it is coded', { uncoded: true }, '[Height]: Raw value unsigned, expected not stated. [Height]: Scale 0.5 ft per count, expected not stated.'],
  ])('says what is missing where the only one does not say %s', (_what, v, text) => {
    const m = aircraft({ sent, accepts: [revision('A', v)] });
    for (const [where, x] of both(m)) {
      expect([where, x.accepted, x.paths.map((y) => differsText(y.compared))]).toEqual([where, false, [text]]);
      expect(x.paths[0].compared.rows.filter((r) => !r.same).every((r) => r.unassessed === 'What is expected does not state it.')).toBe(true);
    }
    expect(said(m)[0].text).toContain(text);
    const free = editRecords(m.project, (d) => edit(d, (next) => { next.subscriptions = []; })).project;
    expect(availability(free, 'READER', m.message).reasons[0]).toMatchObject({ text: expect.stringContaining('it cannot be compared with all of what Need expects.'), wire: { rows: said(m)[0].wire!.rows } });
  });
  it('says that neither side has a code, where both leave it out', () => {
    const m = aircraft({ sent: { frames: { 'ARINC 429': [word({ uncoded: true })] } }, accepts: [revision('A', { uncoded: true })] });
    for (const [, x] of both(m)) expect([x.accepted, differsText(x.paths[0].compared)]).toEqual([false, '[Height]: Scale not stated on either side.']);
  });
  it('says that a signal is not sent, also where the frames that are expected leave it out', () => {
    const m = aircraft({ sent, accepts: [{ ...revision('A'), signalIds: ['S1', 'S2'] }] });
    for (const [, x] of both(m)) expect([x.accepted, differsText(x.paths[0].compared)]).toEqual([false, '[Gear Down] is expected and not sent.']);
  });
  it('is told by the complete one with the fewest differences, and then by an incomplete one', () => {
    for (const accepts of orders([revision('Bare', { bare: true }), revision('One', { scale: 1 }), revision('Two', { scale: 1, rate: 50 })])) {
      for (const [where, v] of both(aircraft({ sent, accepts }))) expect([where, v.accepted, v.paths.map((x) => x.expected.name)]).toEqual([where, false, ['One']]);
    }
    for (const accepts of orders([revision('Bare', { bare: true }), revision('Two', { scale: 1, rate: 50 })])) {
      for (const [where, v] of both(aircraft({ sent, accepts }))) expect([where, v.paths[0].expected.name]).toEqual([where, 'Two']);
    }
  });
  it('is told by the same one of two that are as near, whatever their order', () => {
    const near = [revision('Scale', { scale: 1 }), revision('Rate', { rate: 50 })];
    const chosen = (m: Made, turned: boolean) => { const input = { ...m.input, accepts: turned ? [...m.input.accepts].reverse() : m.input.accepts }; return [verdictOn(m.design, input, unit(m), m.message), definitionVerdict(m.design, input, undefined, m.definition)].map((v) => v.paths[0].expected.name); };
    const m = aircraft({ sent, accepts: near });
    expect(chosen(m, true)).toEqual(chosen(m, false));
  });
});

describe('two physical paths', () => {
  const two = { frames: { 'ARINC 429': [word()], CAN: [frame()] } };
  const reads = (name: string, a: Values, c: Values): Written => ({ name, frames: { 'ARINC 429': [word(a)], CAN: [frame(c)] } });
  it('are both accepted where another revision fits each', () => {
    for (const accepts of orders([reads('A', {}, { bare: true }), reads('B', { bare: true }, {})])) {
      for (const [where, v] of both(aircraft({ sent: two, accepts }))) expect([where, v.accepted, v.paths.map((x) => x.expected.name).sort()]).toEqual([where, true, ['A', 'B']]);
    }
  });
  it('do not hide a known conflict on one behind a match on the other, nor behind what is only unknown', () => {
    for (const accepts of orders([reads('A', {}, { id: '0x321' }), reads('B', { bare: true }, { bare: true })])) {
      const m = aircraft({ sent: two, accepts });
      for (const [where, v] of both(m)) {
        expect([where, v.accepted]).toEqual([where, false]);
        expect(v.paths.map((x) => [x.bus.protocol, x.compared.equal, differsText(x.compared)]).sort()).toEqual([['ARINC 429', true, ''], ['CAN', false, 'ID 0x320, expected 0x321.']]);
      }
      expect(said(m)[0].text).toContain('ID 0x320, expected 0x321.');
      expect(said(m)[0].wire!.rows.filter((x) => !x.same).map((x) => x.label)).toEqual(['ID']);
      const a429 = m.design.realizations.find((r) => r.bus === 'ICD-BUS-1')!.id;
      expect(wireAt(m.project, 'READER', m.message, undefined, a429)).toMatchObject({ accepted: false, on: 'CAN-X' });
    }
    const m = aircraft({ sent: two, accepts: [reads('A', { bare: true, rate: 20 }, { id: '0x321' })] });
    expect(said(m)[0].wire!.rows.filter((x) => !x.same).map((x) => x.label)).toEqual(['ID']);
  });
});
