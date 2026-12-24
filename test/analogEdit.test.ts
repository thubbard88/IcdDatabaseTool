import { describe, expect, it } from 'vitest';
import { fromFiles, toFiles } from '../src/storage/jsonFiles';
import { named } from '../src/storage/names';
import { shapeProblems } from '../src/storage/validate';
import { openBuses, proposeAssignment } from '../src/webview/lib/autoAssign';
import { runChecks } from '../src/webview/lib/checks';
import { errorBudget } from '../src/webview/lib/analogBudget';
import { accuracyFixed, addAnalogLink, addChannel, addReceiver, channelFields, endAt, endFields, fromText, linkable, linkProblem, openReceivers, openSignals, receiverSide, removeAnalogLink, removeChannel, removeReceiver, setAccuracy, setAnalogField, toText, valueOf, type AnalogField, type NewLink } from '../src/webview/lib/analogEdit';
import { A, analogProject, B, channelOf, surfaceSignal } from './analogFixture';

const p = analogProject();
const a = channelOf(p, A);
const DCU = receiverSide('DCU');
const all = (id: string) => {
  const c = channelOf(p, id);
  return [{ side: 'channel' as const, node: c as unknown, groups: channelFields(c, 'deg') }, { side: 'source' as const, node: c.source as unknown, groups: endFields('source', c, c.source, []) }, ...c.receivers.map((r) => ({ side: receiverSide(r.device), node: r as unknown, groups: endFields('receiver', c, r, []) }))];
};
const field = (key: string): AnalogField => endFields('receiver', a, a.receivers[0], ['AIN3']).flatMap((g) => g.fields).find((f) => f.key === key)!;
const read = (key: string, text: Record<string, string>, old?: unknown) => fromText(field(key), text, old);

describe('analog fields', () => {
  it('every stated value has a field, and its text reads back to the same value', () => {
    for (const id of [A, B]) for (const { node, groups } of all(id)) {
      const fields = groups.flatMap((g) => g.fields);
      expect(new Set(fields.map((f) => f.key)).size).toBe(fields.length);
      for (const f of fields) {
        const v = valueOf(node, f.key);
        if (v !== undefined) expect(fromText(f, toText(f, v), v), f.key).toEqual({ value: v });
      }
      // Nothing in the data is out of reach of the form.
      const reached = (key: string) => fields.some((f) => f.key === key || f.key.startsWith(`${key}.`));
      for (const key of Object.keys(node as object)) if (!['id', 'signalId', 'source', 'receivers', 'device'].includes(key)) expect(reached(key), key).toBe(true);
      const errors = (node as { errors?: object }).errors;
      for (const key of Object.keys(errors ?? {})) expect(reached(`errors.${key}`), key).toBe(true);
    }
  });
  it('says what is wrong, and never takes an empty box for zero', () => {
    expect(read('impedanceOhm', { value: '', basis: 'datasheet' })).toMatchObject({ part: 'value' });
    expect(read('impedanceOhm', { value: '0', basis: 'datasheet' })).toEqual({ value: { value: 0, basis: 'datasheet' } });
    expect(read('impedanceOhm', { value: '5', basis: '' })).toMatchObject({ part: 'basis' });
    expect(read('impedanceOhm', { value: '-5', basis: 'measured' })).toMatchObject({ part: 'value' });
    expect(read('range', { low: '5', high: '0' })).toMatchObject({ part: 'high' });
    expect(read('range', { low: '−10', high: '10' })).toEqual({ value: { low: -10, high: 10 } });
    expect(read('converter', { bits: '12.5', coding: 'unsigned' })).toMatchObject({ part: 'bits' });
    expect(read('converter', { bits: '40', coding: 'unsigned' })).toMatchObject({ part: 'bits' });
    expect(read('sampleRateHz', { '': '0' })).toMatchObject({ part: '' });
    expect(read('convertMs', { nominal: '2', worst: '1', basis: 'datasheet' })).toMatchObject({ part: 'nominal' });
    expect(read('errors.tempC', { min: '50', max: '10', statedAt: '25' })).toMatchObject({ part: 'max' });
  });
  it('keeps the cutoff when the order changes, and drops it with the filter', () => {
    const old = a.receivers[0].filter!;
    expect(read('filter', { response: 'butterworth', order: '4' }, old)).toEqual({ value: { ...old, order: 4 } });
    expect(read('filter', { response: 'none', order: '' }, old)).toEqual({ value: { response: 'none' } });
  });
  it('sets and clears one value and leaves the rest, with no empty parent behind', () => {
    const set = setAnalogField(p, A, DCU, 'errors.gain', { value: 0, basis: 'datasheet', unit: '%FS' });
    expect(channelOf(set, A).receivers[0].errors!.gain!.value).toBe(0);
    expect(channelOf(set, A).source).toEqual(a.source);
    expect(channelOf(set, B)).toBe(channelOf(p, B));
    const cleared = setAnalogField(p, A, DCU, 'errors.gain', undefined);
    expect('gain' in channelOf(cleared, A).receivers[0].errors!).toBe(false);
    expect(errorBudget(channelOf(cleared, A), channelOf(cleared, A).receivers[0], surfaceSignal).missing).toContain('gain of DCU');
    let q = p;
    for (const key of Object.keys(a.source.errors!)) q = setAnalogField(q, A, 'source', `errors.${key}`, undefined);
    expect('errors' in channelOf(q, A).source).toBe(false);
    expect(endAt(channelOf(p, A), receiverSide('nobody'))).toBeUndefined();
  });
  it('fills in an accuracy, and leaves one that is committed to the signal', () => {
    const open = setAccuracy(p, surfaceSignal.id, undefined);
    expect('accuracy' in open.signals.find((s) => s.id === surfaceSignal.id)!).toBe(false);
    expect(accuracyFixed(p, surfaceSignal.id)).toBe(true);
    expect(accuracyFixed(p, 'ICD-SIG-0611')).toBe(false);
  });
});

describe('analog links', () => {
  const link: NewLink = { name: 'ANA-NEW', messageId: 'ICD-MSG-0161', quantity: 'voltage', wiring: 'differential', source: 'converter', receivers: [{ device: 'FCC-A', kind: 'converter' }, { device: 'FCC-B', kind: 'direct' }] };
  it('adds a draft link with ports and channels and nothing made up, which saves and loads', () => {
    expect(linkable(p).map((m) => m.id)).toContain('ICD-MSG-0161');
    const q = addAnalogLink(p, link);
    const r = q.realizations.at(-1)!;
    expect(r).toMatchObject({ id: 'ICD-PHY-100000', bus: 'ANA-NEW', frames: [] });
    expect(r.channels!.map((c) => c.id)).toEqual(r.channels!.map((_, i) => `ICD-PHY-100000-A${i + 1}`));
    expect(r.channels![0]).toMatchObject({ source: { device: 'DCU', kind: 'converter', port: 'AOUT1' }, receivers: [{ device: 'FCC-A', kind: 'converter', port: 'AIN1' }, { device: 'FCC-B', kind: 'direct', port: 'IN1' }] });
    expect(r.channels![0].scaling).toBeUndefined();
    expect(q.buses.at(-1)).toMatchObject({ protocol: 'Analog', draft: true });
    expect(q.buses.at(-1)!.bitRate).toBeUndefined();
    expect(shapeProblems('realizations', q.realizations)).toEqual([]);
    expect(named(fromFiles(toFiles(q)))).toEqual(q);
    const about = runChecks(q).findings.filter((f) => f.level === 'Error' && f.id.includes('ICD-PHY-100000'));
    expect(about).toEqual([]);
  });
  it('says why a link cannot be made', () => {
    expect(linkProblem(p, link)).toBeUndefined();
    expect(linkProblem(p, { ...link, messageId: '' })).toBe('Choose a message.');
    expect(linkProblem(p, { ...link, receivers: [] })).toBe('Choose at least one receiver.');
    expect(linkProblem(p, { ...link, name: 'ANA-SPL' })).toMatch(/already exists/);
    expect(linkProblem(p, { ...link, messageId: 'ICD-MSG-0170' })).toMatch(/no signal of type|exactly one/);
    expect(addAnalogLink(p, { ...link, receivers: [] })).toBe(p);
  });
  it('adds and removes channels and receivers, and never reuses an ID', () => {
    const q = addAnalogLink(p, { ...link, messageId: 'ICD-MSG-0142', receivers: [link.receivers[0]] });
    const r = () => q.realizations.at(-1)!;
    const first = r().channels![0];
    const last = r().channels!.at(-1)!;
    const n = r().channels!.length;
    expect(openReceivers(q, r(), first)).toEqual(['FCC-B', 'EICAS']);
    const more = addReceiver(q, first.id, 'FCC-B', 'converter');
    expect(channelOf(more, first.id).receivers.map((x) => x.device)).toEqual(['FCC-A', 'FCC-B']);
    expect(more.devices.find((d) => d.id === 'FCC-B')!.ports.at(-1)).toMatchObject({ bus: 'ANA-NEW', role: 'Receiver' });
    expect(addReceiver(more, first.id, 'FCC-B', 'converter')).toBe(more);
    expect(channelOf(removeReceiver(more, first.id, 'FCC-B'), first.id)).toEqual(first);
    const committed = { ...q, committed: { ...q.committed, realizations: q.realizations } };
    const less = removeChannel(committed, last.id);
    expect(openSignals(less, less.realizations.at(-1)!).map((s) => s.id)).toEqual([last.signalId]);
    expect(addChannel(less, r().id, last.signalId).realizations.at(-1)!.channels!.at(-1)!.id).toBe(`ICD-PHY-100000-A${n + 1}`);
  });
  it('removes a link only once it carries nothing', () => {
    expect(removeAnalogLink(p, 'ANA-SPL')).toBe(p);
    const q = removeAnalogLink(removeChannel(p, A), 'ANA-SPL');
    expect(q.buses.some((b) => b.name === 'ANA-SPL')).toBe(false);
    expect(q.devices.some((d) => d.ports.some((x) => x.bus === 'ANA-SPL'))).toBe(false);
    expect(removeAnalogLink(p, 'CAN-A')).toBe(p);
  });
  it('auto-assign and Add realization never offer an analog link', () => {
    for (const m of ['ICD-MSG-0163', 'ICD-MSG-0164']) {
      expect(openBuses(p, m).every((b) => b.protocol !== 'Analog')).toBe(true);
      expect(proposeAssignment(p, m, { replace: true }).realizations.filter((r) => /^ANA/.test(r.realization.bus))).toEqual([]);
    }
  });
});
