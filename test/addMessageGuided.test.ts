import { devicesWith } from '../src/webview/lib/lookup';
import { describe, expect, it } from 'vitest';
import { named } from '../src/storage/names';
import {
  applyMessage, asSignalDraft, checkMessage, confirmMessage, isCarried, mappingOf, mappingText, messageStates, newMessage, problemsByStep, rebaseMessage, reviewMessage, takeBack, takeMade, withPlans, type MessageDraft,
} from '../src/webview/lib/addMessage';
import { addFrame, buildPlan, moveSignal, proposePlan, removeFrame, type Plan } from '../src/webview/lib/addMessagePlan';
import type { StagedEdit } from '../src/webview/lib/guided/hardware';
import { joins } from '../src/webview/lib/ports';
import { canTransmit, messageById, realizationsOf, signalById } from '../src/webview/lib/routing';
import type { Project, Signal } from '../src/webview/model/types';
import { hardware } from './addSignalFixture';
import { fromFiles, toFiles } from './present';

/* Issue #137: a message with its signals, on buses the publisher and the receivers are wired to. */

const [CAS, ALT, MACH, VALID] = ['ICD-SIG-0611', 'ICD-SIG-0612', 'ICD-SIG-0613', 'ICD-SIG-0615'];
const draft = (p: Project, change: Partial<MessageDraft> = {}): MessageDraft => ({
  ...newMessage(p, { bus: 'CAN-B', publisher: 'ADC-1' }), name: 'Probe_Health', subsystem: 'air', signals: [CAS, ALT, MACH, VALID], receivers: ['FCC-A', 'FCC-B'], ...change,
});
const plan = (d: MessageDraft, change: (x: Plan) => Plan): MessageDraft => ({ ...d, plans: { ...d.plans, 'CAN-B': change(d.plans['CAN-B']) } });
/** With an ID for each frame, which the workflow leaves to be chosen. */
const full = (p: Project, d = draft(p)) => plan(withPlans(p, d), (x) => ({ ...x, frames: x.frames.map((f, i) => ({ ...f, address: `0x19${i}` })) }));
const edit = (d: MessageDraft, signalId: string, part: Partial<Plan['fields'][number]>) => plan(d, (x) => ({ ...x, fields: x.fields.map((f) => (f.signalId === signalId ? { ...f, ...part } : f)) }));
const wrong = (p: Project, d: MessageDraft, step: 1 | 2 | 3 = 3) => problemsByStep(p, d)[step].map((x) => x.text);
const apply = (p: Project, d: MessageDraft): Project => {
  const got = applyMessage(true, p, d, reviewMessage(p, d).evidence);
  if (!got.ok) throw new Error(got.text);
  return got.project;
};
const reopened = (p: Project) => named(fromFiles(JSON.parse(JSON.stringify(toFiles(p)))));
const NEW: Signal = { id: 'ICD-SIG-9001', name: 'Probe Heater On', type: 'bool', rateHz: 20 };

describe('a complete message', () => {
  const p = hardware();
  it('is laid out on several frames, and is the same after saving and opening', () => {
    const d = full(p);
    expect(problemsByStep(p, d)).toEqual({ 1: [], 2: [], 3: [] });
    expect(d.plans['CAN-B'].frames.map((f) => f.rateHz)).toEqual(['50', '25']);
    const q = apply(p, d);
    const m = messageById(q, d.id)!;
    expect(m).toMatchObject({ name: 'Probe_Health', subsystemId: 'air', signalIds: d.signals });
    expect(q.roles[d.id]).toEqual({ 'ADC-1': 'P', 'FCC-A': 'S', 'FCC-B': 'S' });
    const [r] = realizationsOf(q, d.id);
    expect(r.frames.map((f) => [f.address, f.rateHz, f.signalIds])).toEqual([['0x190', 50, [CAS, ALT, VALID]], ['0x191', 25, [MACH]]]);
    const back = reopened(q);
    expect(messageById(back, d.id)).toEqual(m);
    expect(realizationsOf(back, d.id)).toEqual(realizationsOf(q, d.id));
    expect(mappingOf(back, d.id)).toMatchObject({ state: 'complete', carried: 8, verdict: 'Verified' });
  });
  it('never changes the project it is given', () => {
    const before = JSON.stringify(p);
    apply(p, full(p));
    expect(JSON.stringify(p)).toBe(before);
  });
  it('takes a signal that is in another message, and leaves that message and its frames alone', () => {
    const q = apply(p, full(p));
    expect(q.messages.filter((m) => m.signalIds.includes(CAS)).map((m) => m.name)).toEqual(['AirData_Status', 'Probe_Health']);
    expect(realizationsOf(q, 'ICD-MSG-0142')).toEqual(realizationsOf(p, 'ICD-MSG-0142'));
    expect(q.signals).toEqual(p.signals);
  });
  it('shows load, spare payload and the header for each frame before it is applied', () => {
    const r = reviewMessage(p, full(p));
    expect(r.impact.loads.map((l) => [l.bus.name, l.before.pct, l.after.pct > 0])).toEqual([['CAN-B', 0, true]]);
    expect(r.frames.map((f) => f.header?.state)).toEqual(['included', 'included']);
    expect(r.impact.paths.every((x) => x.label.includes('CAN-B'))).toBe(true);
  });
});

describe('the layout', () => {
  const p = hardware();
  it('splits what one frame cannot hold, and refuses one frame for all of it', () => {
    const wide = ['ICD-SIG-0621', 'ICD-SIG-0622', 'ICD-SIG-0623'];
    const d = full(p, draft(p, { signals: wide }));
    expect(d.plans['CAN-B'].frames.map((f) => f.payloadBytes)).toEqual(['8', '1']);
    expect(wrong(p, d)).toEqual([]);
    const [one] = d.plans['CAN-B'].frames;
    const over = plan(d, (x) => ({ ...x, frames: [{ ...one, payloadBytes: '9' }], fields: x.fields.map((f) => ({ ...f, frameId: one.id, start: f.signalId === wide[2] ? '64' : f.start })) }));
    expect(wrong(p, over)).toEqual([expect.stringMatching(/^CAN-B, .*9 bytes is more than Classic CAN carries\. Use 8 or fewer\.$/)]);
    expect(applyMessage(true, p, over)).toMatchObject({ ok: false, why: 'blocked' });
    const past = plan(over, (x) => ({ ...x, frames: [one] }));
    expect(wrong(p, past)[0]).toMatch(/ends at bit 64, past the last one, 63/);
  });
  it('catches an ID used twice, in whatever form it is written', () => {
    const d = full(p);
    const twice = plan(d, (x) => ({ ...x, frames: x.frames.map((f, i) => ({ ...f, address: i ? '400' : '0x190' })) }));
    expect(wrong(p, twice)).toEqual([expect.stringContaining('already used by Probe_Health on CAN-B')]);
    const taken = apply(p, d);
    const other = full(taken, draft(taken, { name: 'Other' }));
    expect(wrong(taken, other)).toHaveLength(2);
  });
  it('catches fields that overlap, and an encoding that cannot hold the range', () => {
    const d = full(p);
    expect(wrong(p, edit(d, VALID, { start: '0' }))).toEqual([expect.stringContaining('It overlaps [Baro Altitude]')]);
    expect(wrong(p, edit(d, MACH, { width: '5' })).join()).toMatch(/The encoding does not work/);
    expect(problemsByStep(p, edit(d, MACH, { width: '5' }))[3][0].field).toBe(`CAN-B-${MACH}-width`);
  });
  it('says which rate a frame needs for all of its signals', () => {
    const d = plan(full(p), (x) => ({ ...x, frames: x.frames.map((f) => ({ ...f, rateHz: '5' })) }));
    expect(wrong(p, d)).toEqual([expect.stringContaining('Send at 50 Hz or faster'), expect.stringContaining('Send at 25 Hz or faster')]);
  });
  it('moves a signal to the first free place of another frame, and moves nothing else', () => {
    const d = full(p);
    const more = addFrame(p, 'CAN-B', d.plans['CAN-B']);
    const last = more.frames[2].id;
    expect(wrong(p, plan(d, () => more)).join()).toMatch(/carries nothing/);
    const { frames } = buildPlan(checkMessage(p, d).project, (id) => asSignalDraft(d, id), 'CAN-B', d.plans['CAN-B']);
    const moved = moveSignal(d.plans['CAN-B'], VALID, d.plans['CAN-B'].frames[1].id, frames[1].frame!.layout, false);
    expect(moved.fields.find((f) => f.signalId === VALID)).toMatchObject({ frameId: d.plans['CAN-B'].frames[1].id, start: '10' });
    expect(moved.fields.filter((f) => f.signalId !== VALID)).toEqual(d.plans['CAN-B'].fields.filter((f) => f.signalId !== VALID));
    // The rate of that frame is not raised for it, but said to be too slow.
    expect(wrong(p, plan(d, () => moved))).toEqual([expect.stringContaining('25 Hz is slower than [Air Data Valid] needs')]);
    expect(last).not.toBe(d.plans['CAN-B'].frames[1].id);
  });
  it('does not pass over a signal without a frame: it is placed, or left out on purpose', () => {
    const d = full(p);
    const cut = plan(d, (x) => removeFrame(x, x.frames[1].id));
    expect(wrong(p, cut)).toEqual([expect.stringMatching(/^Choose a frame on CAN-B for \[Mach\]/)]);
    // The ID of a frame that was taken away is not given to another while a signal still points at it.
    expect(addFrame(p, 'CAN-B', cut.plans['CAN-B']).frames[1].id).not.toBe(d.plans['CAN-B'].frames[1].id);
    const left = edit(cut, MACH, { frameId: '' });
    expect(wrong(p, left)).toEqual([]);
    const r = reviewMessage(p, left);
    expect(r.mapping).toMatchObject({ state: 'partial', carried: 6, verdict: 'Failed' });
    expect(r.mapping.deliveries.filter((x) => !isCarried(x)).map((x) => [x.signal.id, x.receiver, x.state])).toEqual([[MACH, 'FCC-A', 'not carried'], [MACH, 'FCC-B', 'not carried']]);
  });
  it('gives a signal that is added later a frame of its own, and keeps what was typed', () => {
    const d = full(p);
    const later = withPlans(p, { ...d, signals: [...d.signals, 'ICD-SIG-0650'] });
    expect(later.plans['CAN-B'].frames.slice(0, 2)).toEqual(d.plans['CAN-B'].frames);
    expect(later.plans['CAN-B'].fields.at(-1)).toMatchObject({ signalId: 'ICD-SIG-0650', frameId: later.plans['CAN-B'].frames[2].id });
    const fewer = withPlans(p, { ...later, signals: d.signals });
    expect(fewer.plans['CAN-B']).toEqual(d.plans['CAN-B']);
    expect(withPlans(p, d)).toBe(d);
  });

  const IDS: Record<string, string[]> = { CAN: ['0x190', '0x191', '0x192'], 'ARINC 429': [], Ethernet: ['0x100'], 'RS-422': ['0x71'] };
  it.each(['CAN-A', 'A429-TX3', 'ETH-AV1'])('is proposed on %s so that only the ID is left to choose', (name) => {
    const bus = p.buses.find((b) => b.name === name)!;
    const pair = p.devices.flatMap((a) => p.devices.filter((b) => a !== b && canTransmit(p, a, name) && joins(p, a, b, name).length).map((b) => [a.id, b.id]))[0];
    const m = 'ICD-MSG-0142';
    const q: Project = { ...p, realizations: p.realizations.filter((r) => r.messageId !== m), roles: { ...p.roles, [m]: { [pair[0]]: 'P', [pair[1]]: 'S' } } };
    const got = proposePlan(q, m, name, 'ICD-PHY-0999');
    const named = { ...got, frames: got.frames.map((f, i) => ({ ...f, address: IDS[bus.protocol][i] ?? '' })) };
    expect(buildPlan(q, (id) => asSignalDraft({ ...newMessage(q), id: m }, id), name, named).problems).toEqual([]);
  });
  it('starts with one frame in whole bytes where nothing can be proposed', () => {
    const q: Project = { ...p, roles: { ...p.roles, 'ICD-MSG-0142': {} } };
    const got = proposePlan(q, 'ICD-MSG-0142', 'RS422-M1', 'ICD-PHY-0999');
    expect(got.frames).toMatchObject([{ rateHz: '50', payloadBytes: '18' }]);
    expect(buildPlan(q, (id) => asSignalDraft({ ...newMessage(q), id: 'ICD-MSG-0142' }, id), 'RS422-M1', { ...got, frames: [{ ...got.frames[0], address: '0x71' }] }).problems).toEqual([]);
  });
});

describe('a receiver that cannot be reached', () => {
  /** Without a wire to FCC-B, on any bus. */
  const cut = hardware({ without: ['FCC-B'] });
  const p: Project = { ...cut, devices: cut.devices.map((x) => (x.id === 'FCC-B' ? { ...x, ports: x.ports.map((y) => ({ ...y, bus: '' })) } : x)) };
  it('stops the draft until it is left open on purpose, and is then never shown as mapped or verified', () => {
    const d = full(p);
    expect(wrong(p, d, 2)).toEqual([expect.stringMatching(/^FCC-B: wiring missing/)]);
    expect(applyMessage(true, p, d)).toMatchObject({ ok: false, why: 'blocked' });
    const open = { ...d, later: ['FCC-B'] };
    expect(problemsByStep(p, open)).toEqual({ 1: [], 2: [], 3: [] });
    const r = reviewMessage(p, open);
    expect(r.mapping).toMatchObject({ state: 'partial', carried: 4, verdict: 'Failed' });
    expect(mappingText(r.mapping)).toBe('Mapping incomplete');
    // Nobody is made a receiver that the message cannot reach, and the review says so (#311).
    expect(r.left).toMatchObject([{ device: 'FCC-B', messageId: d.id }]);
    expect(applyMessage(true, p, open)).toMatchObject({ ok: true });
    expect(devicesWith(reopened(apply(p, open)), d.id, 'S').map((x) => x.id)).not.toContain('FCC-B');
  });
  it('can be all of them: the message is then a logical draft, without a frame', () => {
    const q = hardware({ without: ['ADC-1', 'FCC-A', 'FCC-B'] });
    const d = withPlans(q, draft(q, { later: ['FCC-A', 'FCC-B'], routes: { 'FCC-A': [], 'FCC-B': [] } }));
    expect(problemsByStep(q, d)).toEqual({ 1: [], 2: [], 3: [] });
    const r = reviewMessage(q, d);
    expect([mappingText(r.mapping), r.mapping.verdict, r.frames]).toEqual(['Without a frame yet', 'Failed', []]);
    const after = apply(q, d);
    expect(messageById(after, d.id)!.signalIds).toEqual(d.signals);
    expect(realizationsOf(after, d.id)).toEqual([]);
  });
  it('is reached as soon as its port is wired, whatever was ticked before', () => {
    const wire: StagedEdit = { kind: 'wire', device: 'FCC-B', port: 'CAN2', bus: 'CAN-B' };
    const d = full(p, draft(p, { later: ['FCC-B'], staged: [wire] }));
    expect(reviewMessage(p, d).mapping.state).toBe('complete');
  });
  it('cannot be left open when it does not exist', () => {
    const d = full(p, draft(p, { receivers: ['FCC-A', 'FCC-Z'], later: ['FCC-Z'] }));
    expect(wrong(p, d, 2)).toEqual([expect.stringMatching(/^FCC-Z: definition missing/)]);
  });
});

describe('what is entered first', () => {
  const p = hardware();
  it('asks for a name, a subsystem and a signal, and refuses a name in use', () => {
    expect(problemsByStep(p, newMessage(p))[1].map((x) => x.field)).toEqual(['name', 'subsystem', 'signals']);
    expect(wrong(p, draft(p, { name: 'AirData_Status' }), 1)[0]).toMatch(/already exists/);
    expect(wrong(p, draft(p, { signals: ['ICD-SIG-0614'] }), 1)[0]).toMatch(/is retired/);
    expect(problemsByStep(p, newMessage(p))[2].map((x) => x.field)).toEqual(['publisher', 'receivers']);
  });
  it('keeps the requirements', () => {
    const d = full(p, draft(p, { requirements: 'AD-REQ-018 Probe heater\nAD-REQ-019' }));
    expect(messageById(apply(p, d), d.id)!.requirements).toEqual([{ id: 'AD-REQ-018', title: 'Probe heater' }, { id: 'AD-REQ-019', title: '' }]);
  });
  it('takes a signal defined for it, once, and lets go of it when that is taken back', () => {
    const d = takeMade(draft(p), 'signal', { id: NEW.id, edits: [{ kind: 'signal', signal: NEW }] });
    expect(d.signals).toEqual([CAS, ALT, MACH, VALID, NEW.id]);
    const q = apply(p, full(p, d));
    expect(q.messages.filter((m) => m.name === 'Probe_Health')).toHaveLength(1);
    expect(q.signals.at(-1)).toEqual(NEW);
    expect(takeBack(p, d, 0)).toMatchObject({ signals: [CAS, ALT, MACH, VALID], staged: [] });
    expect(takeMade(draft(p), 'signal', { id: CAS, edits: [] }).signals).toEqual([CAS, ALT, MACH, VALID]);
  });
});

describe('a project that changes meanwhile', () => {
  const p = hardware();
  it('is not written to, and the draft moves to IDs that are free', () => {
    const d = full(p, takeMade(draft(p), 'signal', { id: 'ICD-SIG-100000', edits: [{ kind: 'signal', signal: { ...NEW, id: 'ICD-SIG-100000' } }] }));
    const live = apply(p, { ...full(p, draft(p, { name: 'First' })), id: d.id });
    const taken: Project = { ...live, signals: [...live.signals, { id: 'ICD-SIG-100000', name: 'Someone else', type: 'bool' }] };
    expect(applyMessage(false, taken, d)).toMatchObject({ ok: false, why: 'changed' });
    const { draft: next, notes } = rebaseMessage(taken, d);
    expect(notes).toHaveLength(3);
    expect(next.id).not.toBe(d.id);
    expect(next.signals.at(-1)).not.toBe('ICD-SIG-100000');
    expect(signalById(taken, next.signals.at(-1)!)).toBeUndefined();
    expect(next.plans['CAN-B'].fields.map((f) => f.start)).toEqual(d.plans['CAN-B'].fields.map((f) => f.start));
    // The IDs on the bus were given to the other message, which only a person can settle.
    expect(wrong(taken, next).every((x) => /already used by First/.test(x))).toBe(true);
    const mended = plan(next, (x) => ({ ...x, frames: x.frames.map((f, i) => ({ ...f, address: `0x20${i}` })) }));
    const q = apply(taken, mended);
    expect(q.messages.filter((m) => ['First', 'Probe_Health'].includes(m.name))).toHaveLength(2);
    expect(mappingOf(q, next.id).state).toBe('complete');
  });
  it('asks to confirm the frames again when a signal has another range', () => {
    const d = full(p);
    const so = ([1, 2, 3] as const).reduce((x, step) => confirmMessage(p, d, step, x), {});
    expect(messageStates(p, d, so)[4].open).toBe(true);
    const other = { ...p, signals: p.signals.map((s) => (s.id === MACH ? { ...s, max: 0.9 } : s)) };
    expect(messageStates(other, d, so)[3]).toMatchObject({ done: false, changed: ['the type, range or resolution of a signal'] });
  });
});
