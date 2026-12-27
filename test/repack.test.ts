import { describe, expect, it } from 'vitest';
import { designOfStored, keptToShow } from '../src/storage/records';
import type { WordDraft } from '../src/webview/lib/descriptions/entry';
import type { FrameDraft } from '../src/webview/lib/descriptions/frameEntry';
import { draftOf, repack, type Packed } from '../src/webview/lib/descriptions/repack';
import { trialIds } from '../src/webview/lib/instances/sharedEdit';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import type { Frame, LayoutField, Project } from '../src/webview/model/types';
import { described, installed } from './lruFirstFixture';

/** A word or frame that exists is changed by the form that enters one, and keeps what the form does not show (issue 370). */

const designOf = (p: Project) => designOfStored(keptToShow(p));
const PICK = { output: '', name: '', subsystem: '', newSubsystem: '' };

function at(p: Project, d: InstanceDesign, address: string): Packed {
  const type = p.deviceTypes![0];
  const m = d.definitions[0].revisions[0];
  const e = m.encodings.find((x) => x.frames.some((f) => f.address === address))!;
  return { definition: m.id, encoding: e.id, frame: e.frames.find((f) => f.address === address)!.id, type, port: type.ports.find((x) => x.protocol === e.name)!, revisionId: d.interfaces[0].revisions[0].id };
}
const frameIn = (d: InstanceDesign, id: string, revision = 0) => d.definitions[0].revisions[revision].encodings.flatMap((e) => e.frames).find((f) => f.id === id) as Frame;
const field = (f: Frame, name: string) => f.layout!.fields.find((x) => x.name === name)!;
const codeOf = (f: LayoutField) => (Array.isArray(f.code) ? f.code[0] : f.code)!;

function word(p: Project, address: string, change: Partial<WordDraft>, d = designOf(p)) {
  const where = at(p, d, address);
  const begun = draftOf(p, d, where);
  if (!('word' in begun)) throw new Error(JSON.stringify(begun));
  const x = { ...begun.word, message: PICK, ...change } as WordDraft;
  return { d, where, begun: begun.word, done: repack(p, d, where, { word: x }, trialIds()) };
}
function canFrame(p: Project, change: (x: FrameDraft) => Partial<FrameDraft>, d = designOf(p)) {
  const where = at(p, d, '0x18F');
  const begun = draftOf(p, d, where);
  if (!('frame' in begun)) throw new Error(JSON.stringify(begun));
  const x = { ...begun.frame, message: PICK } as FrameDraft;
  return { d, where, x, done: repack(p, d, where, { frame: { ...x, ...change(x) } }, trialIds()) };
}

describe('a word that exists', () => {
  it('opens filled with what is there, and saved as it is stays the same record', () => {
    const { d, where, begun, done } = word(described(), '0206', {});
    expect(begun).toMatchObject({ label: '206', rate: '50', first: '11', scale: '0.0625' });
    expect(done.problems).toEqual({});
    expect(frameIn(done.result.design, where.frame)).toEqual(frameIn(d, where.frame));
  });
  it('takes another scale, first bit and SDI, and keeps its ID and the names in code', () => {
    const { d, where, done } = word(described(), '0206', { scale: '0.125', first: '12', sdi: '01 = unit 1' });
    expect(done.problems).toEqual({});
    const [was, now] = [frameIn(d, where.frame), frameIn(done.result.design, where.frame)];
    expect(now.code).toEqual(was.code);
    expect(codeOf(field(now, 'Calibrated Airspeed'))).toMatchObject({ name: 'calibrated_airspeed', scale: 0.125 });
    expect(field(now, 'Calibrated Airspeed').start).toBe(11);
    expect(now.layout!.fields.find((f) => f.tag === 'SDI')?.detail).toContain('01 = unit 1');
    expect(done.result.design.definitions[0].revisions).toHaveLength(1);
  });
  it('moves one flag of a word that two share, and refuses two in one place', () => {
    const p = described();
    const { begun } = word(p, '0270', {});
    expect(begun.others).toHaveLength(1);
    const moved = word(p, '0270', { others: [{ ...begun.others![0], first: '14', last: '14' }] });
    expect(moved.done.problems).toEqual({});
    expect(field(frameIn(moved.done.result.design, moved.where.frame), 'Pitot Heat On').start).toBe(13);
    expect(Object.keys(word(p, '0270', { others: [{ ...begun.others![0], first: '11', last: '11' }] }).done.problems)).toEqual(['other0.first']);
  });
  it('refuses the label of another word that the unit sends there', () => {
    expect(word(described(), '0206', { label: '205' }).done.problems.label).toBeTruthy();
  });
});

describe('a frame that exists', () => {
  it('saved as it is stays the same record', () => {
    const { d, where, done } = canFrame(described(), () => ({}));
    expect(done.problems).toEqual({});
    expect(frameIn(done.result.design, where.frame)).toEqual(frameIn(d, where.frame));
  });
  it('takes another scale for one signal, and the others stay as they were', () => {
    const { d, where, done } = canFrame(described(), (x) => ({ rows: x.rows.map((r, i) => (i ? r : { ...r, scale: '0.125' })) }));
    expect(done.problems).toEqual({});
    const [was, now] = [frameIn(d, where.frame), frameIn(done.result.design, where.frame)];
    expect(codeOf(field(now, 'Calibrated Airspeed')).scale).toBe(0.125);
    expect(field(now, 'Mach')).toEqual(field(was, 'Mach'));
  });
  it('takes a signal out of the frame, which stays in the message while a word has it', () => {
    const { where, done } = canFrame(described(), (x) => ({ rows: x.rows.slice(1) }));
    expect(done.problems).toEqual({});
    const r = done.result.design.definitions[0].revisions[0];
    expect(frameIn(done.result.design, where.frame).signalIds).toHaveLength(5);
    expect(r.signalIds).toHaveLength(6);
  });
  it('refuses two signals in one place', () => {
    const { done } = canFrame(described(), (x) => ({ rows: x.rows.map((r, i) => (i ? r : { ...r, start: '3' })) }));
    expect(Object.keys(done.problems).some((k) => /^row\d\.start$/.test(k))).toBe(true);
  });
});

describe('what is released', () => {
  const released = () => {
    const d = structuredClone(designOf(installed()));
    for (const o of [...d.definitions, ...d.interfaces]) for (const r of o.revisions) r.state = 'released';
    return d;
  };
  it('stays as it is: the message and the description each get a new revision', () => {
    const d = released();
    const { where, done } = word(installed(), '0206', { scale: '0.125' }, d);
    expect(done.result.problems).toEqual([]);
    const after = done.result.design;
    expect(after.definitions[0].revisions[0]).toEqual(d.definitions[0].revisions[0]);
    expect(after.interfaces[0].revisions[0]).toEqual(d.interfaces[0].revisions[0]);
    expect(codeOf(field(frameIn(after, where.frame, 1), 'Calibrated Airspeed')).scale).toBe(0.125);
    expect(after.interfaces[0].revisions[1].outputs[0].definition).toBe(after.definitions[0].revisions[1].id);
    expect(after.devices).toEqual(d.devices);
  });
});
