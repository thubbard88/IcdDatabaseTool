import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOfStored, kept, keptDesign, keptToShow } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { planBetween } from '../src/webview/lib/between/plan';
import { runChecks } from '../src/webview/lib/checks';
import { frameNames } from '../src/webview/lib/codegen';
import { draftOf, repack, type Packed } from '../src/webview/lib/descriptions/repack';
import type { FrameDraft } from '../src/webview/lib/descriptions/frameEntry';
import type { WordDraft } from '../src/webview/lib/descriptions/entry';
import { sameBits, wireBits } from '../src/webview/lib/dbc/bits';
import { editRecords } from '../src/webview/lib/editRecords';
import { describedIn } from '../src/webview/lib/expected/ownCopy';
import { receiversAfter, wireChanges } from '../src/webview/lib/expected/wireChanges';
import { edit } from '../src/webview/lib/instances/edit';
import { setValue } from '../src/webview/lib/instances/installations';
import { addInterface, editDefinition } from '../src/webview/lib/instances/revisions';
import { sharedPreview, trialIds } from '../src/webview/lib/instances/sharedEdit';
import { changeSource } from '../src/webview/lib/instances/subscriptions';
import type { Edited, InstanceDesign, NewId } from '../src/webview/lib/instances/types';
import { emptyForm } from '../src/webview/lib/newSignal';
import { codeEntries } from '../src/webview/lib/onWire';
import { removeMessage } from '../src/webview/lib/designEdits';
import { remove } from '../src/webview/lib/removeRealization';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Frame, Project } from '../src/webview/model/types';
import { ADAHRS, described, twoPaths } from './lruFirstFixture';

/* What an edit of a word or frame that exists must not lose, and what a person is told of it (issue #370). */

const PICK = { output: '', name: '', subsystem: '', newSubsystem: '' };
const CAN = 1, LABELS = 0;
const airOf = (d: InstanceDesign) => d.definitions.find((x) => x.revisions[0].name === 'AirData')!.revisions[0];
const frameOf = (d: InstanceDesign, e = CAN, i = 0) => airOf(d).encodings[e].frames[i] as Frame;
/** Numbers that fill whole bytes, and two flags. */
function whole(f: Frame) {
  const l = f.layout!;
  l.fields = l.fields.filter((_, i) => i !== 1 && i !== 3);
  l.fields.slice(0, 2).forEach((x, i) => { Object.assign(x, { start: i * 16, len: 16 }); delete codeEntries(x)[0].bitLength; });
  f.signalIds = l.fields.map((x) => x.signalId!);
}
/** The frame changed in the project, as if it had been so from the start. */
function having(p: Project, change: (f: Frame, d: InstanceDesign) => void, e = CAN): Project {
  const x = editRecords(p, (d) => edit(d, (next) => change(frameOf(next, e), next)));
  expect(x.result.problems).toEqual([]);
  return x.project;
}
function changed(p: Project, change: (x: FrameDraft & WordDraft) => object, e = CAN, i = 0) {
  const d = designOfStored(keptToShow(p));
  const type = p.deviceTypes![0];
  const at: Packed = { definition: airOf(d).id, encoding: airOf(d).encodings[e].id, frame: frameOf(d, e, i).id, type, port: type.ports.find((x) => x.protocol === airOf(d).encodings[e].name)!, revisionId: d.interfaces[0].revisions[0].id };
  const begun = draftOf(p, d, at);
  if ('why' in begun) return { why: begun.why, was: frameOf(d, e, i) };
  const typed = { ...('word' in begun ? begun.word : begun.frame), message: PICK } as FrameDraft & WordDraft;
  const x = { ...typed, ...change(typed) };
  const done = repack(p, d, at, 'word' in begun ? { word: x } : { frame: x }, trialIds());
  return { problems: done.problems, was: frameOf(d, e, i), now: frameOf(done.result.design, e, i), after: done.result.design };
}
const scaled = (x: FrameDraft) => ({ rows: x.rows.map((r, i) => (i ? r : { ...r, scale: '0.125' })) });

describe('what the form does not show', () => {
  it('stays with a number that gets another scale: words of a person, counts set aside, jitter and bits that are not used', () => {
    const { was, now, problems } = changed(having(described(), (f) => {
      Object.assign(f, { jitterMs: 2, code: { ...f.code, icdId: 'KEEP' } });
      const [cas] = f.layout!.fields;
      cas.detail = 'bits 0–13 · unsigned · 0.0625 kt/LSB · offset 0 kt · see note 4';
      Object.assign(codeEntries(cas)[0], { invalid: [16383], reserved: [{ from: 16000, to: 16100 }] });
      f.layout!.fields.push({ tag: 'PAD', name: 'Pad', start: 58, len: 6, color: '#111', detail: 'bits 58–63 · always 1' });
    }), scaled);
    expect(problems).toEqual({});
    expect({ ...now, layout: undefined }).toEqual({ ...was, layout: undefined });
    expect(now!.layout!.fields.slice(1)).toEqual(was.layout!.fields.slice(1));
    expect(now!.layout!.fields[0].detail).toBe('bits 0–13 · unsigned · 0.125 kt/LSB · offset 0 kt · see note 4');
    expect(codeEntries(now!.layout!.fields[0])[0]).toMatchObject({ scale: 0.125, invalid: [16383], reserved: [{ from: 16000, to: 16100 }] });
  });
  it('stays with a flag that is moved, also how it is held', () => {
    const { now } = changed(having(described(), (f) => { f.layout!.fields[4].detail = 'bit 56 · 1 = valid'; codeEntries(f.layout!.fields[4])[0].raw = 'u32'; }), (x) => ({ rows: x.rows.map((r) => (r.start === '56' ? { ...r, start: '60' } : r)) }));
    const flag = now!.layout!.fields.find((f) => f.start === 60)!;
    expect(flag.detail).toBe('bit 60 · 1 = valid');
    expect(codeEntries(flag)[0]).toMatchObject({ value: 'bool', raw: 'u32' });
  });
  it('stays with a word, and counts that no longer fit are refused', () => {
    const p = having(described(), (f) => { codeEntries(f.layout!.fields[1])[0].invalid = [-200000]; }, LABELS);
    expect(codeEntries(changed(p, () => ({ scale: '0.125' }), LABELS).now!.layout!.fields.find((f) => f.signalId)!)[0].invalid).toEqual([-200000]);
    expect(changed(p, () => ({ first: '13', scale: '0.125' }), LABELS).problems).toEqual({ first: 'Count -200000 is set aside, and does not fit in these bits.' });
  });
  it('does not go over to another signal', () => {
    const { now, problems } = changed(having(described(), (f) => { codeEntries(f.layout!.fields[4])[0].invalid = [2]; }), (x) => ({ rows: x.rows.map((r) => (r.start === '56' ? { ...r, signal: { id: '', values: '', form: { ...emptyForm(), name: 'Side Slip Valid', type: 'bool' } } } : r)) }));
    expect(problems).toEqual({});
    expect(codeEntries(now!.layout!.fields.find((f) => f.start === 56)!)[0]).toEqual({ name: 'side_slip_valid', value: 'bool', raw: 'u8' });
  });
  it('is said where it would be lost: a signal that is not there, or that only the layout has', () => {
    const extra = (id: string) => (f: Frame) => { f.layout!.fields.push({ tag: 'X', name: 'X', start: 60, len: 1, color: '#111', detail: 'bit 60', signalId: id }); };
    expect(changed(having(described(), extra('ICD-SIG-0008')), scaled).why).toBe('Its layout has [Roll Angle], which the message does not carry.');
    const p = described();
    p.signals = p.signals.filter((s) => s.id !== 'ICD-SIG-0002');
    expect(changed(p, scaled).why).toBe('It carries ICD-SIG-0002, which is not in the project.');
  });
  it('is the same bits where the layout counts from the highest bit', () => {
    const { was, now, problems } = changed(having(described(), (f) => { whole(f); Object.assign(f.layout!, { byteOrder: 'little', bitNumbering: 'msb0' }); }), scaled);
    expect(problems).toEqual({});
    for (const x of was.layout!.fields) {
      const y = now!.layout!.fields.find((f) => f.signalId === x.signalId)!;
      expect(sameBits(wireBits(was.layout!, x.start, x.len), wireBits(now!.layout!, y.start, y.len))).toBe(true);
    }
  });
  it('an ID of 29 bits and the lengths of CAN FD', () => {
    expect(changed(described(), () => ({ address: '0x18FF1234' })).now!.address).toBe('0x18FF1234');
    expect(changed(described(), () => ({ address: '0x3FFFFFFF' })).problems!.address).toContain('0x1FFFFFFF');
    expect(changed(described(), () => ({ bytes: '12' })).problems!.bytes).toBeTruthy();
  });
});

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const design = (p = store.project) => designOfStored(kept(p));
const show = (p: Project, ...to: Parameters<typeof navigate>) => { cleanup(); act(() => navigate(...to)); return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
const change = (p: Project, f: (d: InstanceDesign, newId: NewId) => Edited): Project => { const x = editRecords(p, f); expect(x.result.problems).toEqual([]); return x.project; };
const form = () => within(screen.getByRole('form', { name: /^Edit / }));
const type = (label: string, value: string) => fireEvent.change(form().getByLabelText(label), { target: { value } });
const SENDS = ['descriptions', undefined, { type: ADAHRS, tab: 'sends' }] as const;
const open = (p: Project, what: string) => { show(p, ...SENDS); fireEvent.click(screen.getByRole('button', { name: `Edit ${what}` })); };
const starts = () => form().getAllByLabelText(/^Start bit \(|^Start bit, from 0/).map((x) => (x as HTMLInputElement).value);
beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('another byte order', () => {
  it('leaves each value in its bytes, and says so in the numbers of that order', () => {
    open(having(described(), (f) => { whole(f); Object.assign(f.layout!, { byteOrder: 'little', bitNumbering: 'lsb0' }); }), 'frame 0x18F');
    expect(starts()).toEqual(['0', '16', '56', '57']);
    type('Byte order', 'big');
    expect(starts()).toEqual(['7', '23', '56', '57']);
    type('Start bit counts', 'top');
    expect(starts()).toEqual(['0', '16', '63', '62']);
    fireEvent.click(form().getByRole('button', { name: 'Apply' }));
    const l = frameOf(design()).layout!;
    expect(l).toMatchObject({ byteOrder: 'big', bitNumbering: 'msb0' });
    expect(l.fields.map((f) => [f.start, f.len])).toEqual([[0, 16], [16, 16], [62, 1], [63, 1]]);
  });
  it('asks for a place that it does not have, saves nothing without it, and gives it back', () => {
    open(described(), 'frame 0x18F');
    expect((form().getByLabelText('Byte order') as HTMLSelectElement).selectedOptions[0].text).toBe('Not stated');
    type('Byte order', 'big');
    expect(starts()).toEqual(['', '', '', '', '56', '57']);
    expect(form().getByText('It was 14. These bits have no place in this byte order.')).toBeTruthy();
    const before = design();
    fireEvent.click(form().getByRole('button', { name: 'Apply' }));
    expect(design()).toEqual(before);
    type('Byte order', '');
    expect(starts()).toEqual(['0', '14', '28', '42', '56', '57']);
    fireEvent.click(form().getByRole('button', { name: 'Apply' }));
    expect(screen.queryByRole('form', { name: /^Edit / })).toBeNull();
    expect(design()).toEqual(before);
  });
});

describe('who is concerned', () => {
  const apply = async () => { const b = () => screen.getByRole('button', { name: /^Change( all \d+)?$/ }) as HTMLButtonElement; await waitFor(() => expect(b().disabled).toBe(false)); fireEvent.click(b()); };
  it('another description that sends the message is named first, also with nothing installed', async () => {
    const p = change(described(), (d, newId) => addInterface(d, { name: 'ADAHRS Mk 2', typeIds: [], inputs: [], outputs: [{ ...structuredClone(d.interfaces[0].revisions[0].outputs[0]), id: '' }] }, '1.0', newId));
    open(p, 'label 206');
    type('Scale, per count', '0.125');
    fireEvent.click(form().getByRole('button', { name: 'Apply' }));
    expect(design()).toEqual(design(p));
    expect(screen.getByText('AirData 1.0 is described for ADAHRS and ADAHRS Mk 2.')).toBeTruthy();
    await apply();
    expect(design()).not.toEqual(design(p));
    act(() => store.undo());
    expect(design()).toEqual(design(p));
  });
  it('a description that expects what nobody sends is named', () => {
    const p = twoPaths();
    const id = p.records!.definitions.find((x) => x.revisions[0].name === 'BaroSetting')!.revisions[0].id;
    const after = editRecords(p, (d, newId) => editDefinition(d, id, (c) => ({ ...c, encodings: c.encodings.map((e) => ({ ...e, frames: e.frames.map((f) => ({ ...f, address: '0x202' })) })) }), newId)).result.design;
    expect(describedIn(design(p), after)).toEqual([{ name: 'BaroSetting 1.0', by: ['ADAHRS'] }]);
  });
  it('LRUs keep their own ID and rate, their receivers and the names in software, with a signal more and one less', async () => {
    const p = change(change(twoPaths(), (d) => setValue(d, d.realizations.find((r) => r.frames.length === 1)!.frames[0].id, 'address', { address: '0x2A0' })), (d) => edit(d, (next) => {
      const s = next.subscriptions[0];
      next.mappings.push({ device: s.device, signalId: 'ICD-SIG-0001', variable: 'cas_l', type: 'float', requirement: '', subscriptionId: s.id });
    }));
    const before = design(p);
    open(p, 'frame 0x18F');
    fireEvent.click(form().getByRole('button', { name: 'Remove signal 6' }));
    fireEvent.click(form().getByRole('button', { name: 'Add another signal to this frame' }));
    const row = within(form().getByRole('group', { name: 'Signal 6' }));
    fireEvent.change(row.getByLabelText('Name of the new signal'), { target: { value: 'Side Slip Valid' } });
    fireEvent.change(row.getByLabelText('Type'), { target: { value: 'bool' } });
    fireEvent.change(form().getAllByLabelText('Start bit, from 0')[5], { target: { value: '60' } });
    fireEvent.click(form().getByRole('button', { name: 'Apply' }));
    await apply();
    const after = design();
    expect(after.realizations).toEqual(before.realizations);
    expect([after.subscriptions, after.mappings, after.devices]).toEqual([before.subscriptions, before.mappings, before.devices]);
    expect(frameOf(after).layout!.fields.map((f) => f.start)).toEqual([0, 14, 28, 42, 56, 60]);
    act(() => store.undo());
    expect(design()).toEqual(before);
  });
  it('a released message gets a new revision on Messages, and nobody sends that yet', () => {
    const p = change(twoPaths(), (d) => edit(d, (next) => { for (const r of next.definitions[0].revisions) r.state = 'released'; }));
    show(p, 'messages', undefined, { definition: design(p).definitions[0].id });
    fireEvent.click(within(screen.getByRole('table', { name: 'Frames' })).getByRole('button', { name: 'Edit label 206 of ARINC 429' }));
    type('Scale, per count', '0.125');
    fireEvent.click(form().getByRole('button', { name: 'Apply as a new revision' }));
    const [was, now] = [design(p), design()];
    expect(now.definitions[0].revisions).toHaveLength(2);
    expect({ ...now, definitions: [] }).toEqual({ ...was, definitions: [] });
    expect(now.definitions[0].revisions[0]).toEqual(was.definitions[0].revisions[0]);
    expect(screen.getByText(/It is in the new revision 1\.1, which no LRU sends yet\./)).toBeTruthy();
  });
});

describe('before and after', () => {
  const word = (p: Project, f: (x: Frame) => void) => editRecords(p, (d, newId) => editDefinition(d, airOf(d).id, (c) => { const next = structuredClone(c); f(next.encodings[LABELS].frames[0] as Frame); return next; }, newId)).result.design;
  const sdi = (code: string) => ({ tag: 'SDI', name: 'SDI', start: 8, len: 2, color: '#888', detail: `bits 9–10 · ${code}` });
  const ssm = (code: string) => ({ tag: 'SSM', name: 'SSM', start: 29, len: 2, color: '#888', detail: `bits 30–31 · ${code}` });
  it('tells a value that was not stated before, and a status that means something else', () => {
    const p = twoPaths();
    const once = word(p, (f) => f.layout!.fields.push(sdi('01 = unit 1'), ssm('11 = normal operation')));
    expect(wireChanges(design(p), once)).toEqual([
      { what: 'AirData · label 206 · SDI', before: 'not stated', after: '01' }, { what: 'AirData · label 206 · SSM 11', before: 'not stated', after: 'normal operation' },
    ]);
    const q = change(p, (d, newId) => editDefinition(d, airOf(d).id, (c) => { const next = structuredClone(c); (next.encodings[LABELS].frames[0] as Frame).layout!.fields.push(ssm('11 = normal operation')); return next; }, newId));
    expect(wireChanges(design(q), word(q, (f) => { f.layout!.fields.at(-1)!.detail = 'bits 30–31 · 11 = valid'; }))).toEqual([{ what: 'AirData · label 206 · SSM 11', before: 'normal operation', after: 'valid' }]);
  });
  it('is one line for 60 receivers', () => {
    const p = change(twoPaths(), (d) => edit(d, (next) => {
      const fcc = next.devices.find((x) => x.name === 'FCC-A')!;
      const own = next.subscriptions.filter((s) => s.device === fcc.id);
      for (let i = 0; i < 60; i++) {
        next.devices.push({ ...structuredClone(fcc), id: `ICD-DEV-9${i}`, name: `FCC-X${i}` });
        next.subscriptions.push(...own.map((s) => ({ ...s, id: `${s.id}-${i}`, device: `ICD-DEV-9${i}` })));
      }
      // They expect what is sent now, by a definition of their own.
      const stated = structuredClone(next.definitions[0]);
      stated.id = 'ICD-DEF-900'; Object.assign(stated.revisions[0], { id: 'ICD-DEF-900-R1', name: 'AirDataIn' });
      for (const e of stated.revisions[0].encodings) { e.id += '-IN'; for (const f of e.frames) f.id += '-IN'; }
      next.definitions.push(stated);
      for (const x of next.interfaces.flatMap((y) => y.revisions)) for (const i of x.inputs) if (i.name.startsWith('Air data')) i.accepts = ['ICD-DEF-900-R1'];
    }));
    const after = word(p, (f) => { codeEntries(f.layout!.fields[1])[0].scale = 0.125; });
    expect(wireChanges(design(p), after)).toHaveLength(1);
    expect(receiversAfter(design(p), after).refuse).toEqual(['64 LRUs will not accept it: [Calibrated Airspeed]: Scale 0.125 kt per count, expected 0.0625 kt per count.']);
  });
});

describe('two words of one label', () => {
  const twice = (turned: boolean): Project => change(twoPaths(), (d, newId) => edit(d, (next) => {
    const e = airOf(next).encodings[LABELS];
    const words = e.frames;
    const sdi = (code: string) => ({ tag: 'SDI', name: 'SDI', start: 8, len: 2, color: '#888', detail: `bits 9–10 · ${code}` });
    const second = { ...structuredClone(words[0]), id: newId('encodingFrame', airOf(next).id) };
    words[0].layout!.fields.push(sdi('01 = unit 1'));
    second.layout!.fields.push(sdi('10 = unit 2'));
    words.push(second);
    for (const r of next.realizations) if (r.encodingId === e.id) { r.frames.push({ id: newId('frame', r.id), of: second.id }); if (turned) r.frames.reverse(); }
  }));
  it('have the same names in code, whatever their order', () => {
    const names = (p: Project) => { const all = frameNames(p, 'A429-TX3'); return p.realizations.filter((r) => r.bus === 'A429-TX3').flatMap((r) => r.frames).filter((f) => f.label === '206').map((f) => `${f.layout!.fields.find((x) => x.tag === 'SDI')!.detail.slice(-6)} ${all.get(f.id)!.name}`).sort(); };
    expect(names(twice(false))).toEqual(['unit 1 Label_206_ADAHRS_L', 'unit 2 Label_206_SDI_10_ADAHRS_L']);
    expect(names(twice(true))).toEqual(names(twice(false)));
  });
});

describe('a second sending under the ID of one receiver', () => {
  it('is on the load of the bus, adds no finding, and can be taken back', () => {
    const p = change(twoPaths(), (d) => edit(d, (next) => {
      const input = next.interfaces.find((x) => x.revisions[0].name.startsWith('FCC'))!.revisions[0].inputs[0];
      input.configurable = ['address'];
      const fcc = next.devices.find((x) => x.name === 'FCC-A')!;
      fcc.strapped = [{ input: input.id, address: '0x2A8' }];
      // FCC-B goes on reading the first one there.
      const can = (n: string) => next.devices.find((x) => x.name === n)!.ports.find((x) => x.name === 'CAN1')!;
      can('FCC-B').bus = can('FCC-A').bus;
    }));
    const d = keptDesign(p);
    const id = (n: string) => d.devices.find((x) => x.name === n)!.id;
    const bus = p.buses.find((b) => b.name === 'CAN-A')!.id!;
    const plan = planBetween(p, d, { from: id('ADAHRS-L'), to: [id('FCC-A')], bus, what: { definition: d.definitions[0].revisions[0].id } });
    expect(plan.problems).toEqual([]);
    const after = design(plan.project);
    const [load] = sharedPreview(design(p), after, [d.definitions[0].revisions[0].id]).rows.filter((x) => x.bus === bus).map((x) => x.load);
    expect(parseFloat(load.after)).toBeGreaterThan(parseFloat(load.before));
    const texts = (q: Project) => new Set(runChecks(q).findings.filter((f) => f.level !== 'Info').map((f) => f.text));
    expect([...texts(plan.project)].filter((t) => !texts(p).has(t))).toEqual([]);
    expect(after.subscriptions.filter((s) => s.device !== id('FCC-A'))).toEqual(design(p).subscriptions.filter((s) => s.device !== id('FCC-A')));
    expect(after.realizations.slice(0, -1)).toEqual(design(p).realizations);
    // Back to the first one: the second is read by nobody and its LRU can stop sending it.
    const first = design(p).subscriptions.find((s) => s.device === id('FCC-A'))!;
    const now = after.subscriptions.find((s) => s.device === id('FCC-A') && s.input === first.input)!;
    const back = change(plan.project, (x) => changeSource(x, now.id, first.messageId));
    expect(design(back).subscriptions.map((s) => s.messageId).sort()).toEqual(design(p).subscriptions.map((s) => s.messageId).sort());
    const gone = removeMessage(remove(back, after.realizations.at(-1)!.id), after.messages.at(-1)!.id);
    expect([design(gone).realizations, design(gone).messages]).toEqual([design(p).realizations, design(p).messages]);
    expect([...texts(gone)].filter((t) => !texts(p).has(t))).toEqual([]);
  });
});
