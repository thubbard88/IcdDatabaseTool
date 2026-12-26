import { describe, expect, it } from 'vitest';
import { keptDesign } from '../src/storage/records';
import { applyMessage, newMessage, reviewMessage, withPlans } from '../src/webview/lib/addMessage';
import { planBetween } from '../src/webview/lib/between/plan';
import { newCombination, withPairs, withPorts, withSetting } from '../src/webview/lib/combine';
import { reviewCombination } from '../src/webview/lib/combineReview';
import { unavailableSubscriptions } from '../src/webview/lib/eligibility';
import { toInstances } from '../src/webview/lib/instances/form';
import { removeDevice } from '../src/webview/lib/instances/installations';
import { unsubscribe } from '../src/webview/lib/instances/subscriptions';
import { upgradeWith } from '../src/webview/lib/instances/upgrade';
import { reviseFrom } from '../src/webview/lib/instances/revisions';
import { connectionsOf, LEAVE, newReplacement, replaced, withType } from '../src/webview/lib/replaceLru';
import { NOT_SUBSCRIBED, subscribeRefused } from '../src/webview/lib/subscribeGuard';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { FCC, hardware } from './addSignalFixture';
import { copy, done, threeAdcs, withConfiguration } from './instances/fixtures';
import { projectOf } from './instances/project';
import { ADC1, ADC2, ADC3, STATUS, threeCopies } from './instances/threeCopies';
import { planCsv } from './sheetFixture';

/* The hard block of issue #307 on the ways that make or move several things at once: what is there stays, and what is left out is told. */

const RATES = 'ICD-MSG-0143';
const said = (p: Project) => unavailableSubscriptions(p).map((x) => [x.message.id, x.receivers]);

describe('what is there and not available', () => {
  it.each(['keep', 'new'] as const)('goes along when the LRU is replaced (%s)', (identity) => {
    const p = hardware();
    const fcc = p.devices.find((d) => d.id === 'FCC-A')!;
    const d = { ...withType(newReplacement(p, { device: fcc.uid }), FCC.id), identity, device: { name: identity === 'new' ? 'FCC-9' : '', title: '' } };
    const q = replaced(p, { ...d, map: Object.fromEntries(connectionsOf(p, fcc).map((c) => [c.key, LEAVE])) });
    const name = identity === 'new' ? 'FCC-9' : 'FCC-A';
    expect(q.devices.some((x) => x.id === name)).toBe(true);
    expect(q.roles[RATES][name]).toBe('S');
    expect(unavailableSubscriptions(q).some((x) => x.message.id === RATES && x.receivers.includes(name))).toBe(true);
    expect(subscribeRefused(p, q)).toBeUndefined();
  });

  it('stays when LRUs are combined', () => {
    // Nobody has said how fast one of the signals comes.
    const old = threeCopies();
    old.signals = old.signals.map((s) => ({ ...s, rateHz: undefined, onChange: undefined }));
    const p = projectOf(toInstances(old));
    const d = keptDesign(p);
    const got = reviewCombination(p, withSetting(withPairs(d, withPorts(d, { ...newCombination({ model: ADC1 }), others: [ADC2, ADC3], typeName: 'ADC-500', name: 'Air data' })), STATUS[0], 'address', true));
    expect(got.blocking).toEqual([]);
    expect(got.candidate).not.toBe(p);
    expect(said(p).length).toBeGreaterThan(2);
    expect(said(got.candidate)).toEqual(said(p));
    expect(subscribeRefused(p, got.candidate)).toBeUndefined();
  });
});

describe('what is made with other things', () => {
  it('says in the review of a new message who does not receive it, and makes the rest', () => {
    const p = hardware();
    // The altitude rate has no range. Its resolution is answered by the frame (issue 361).
    const [bad] = p.messages.find((m) => m.id === RATES)!.signalIds;
    let d = withPlans(p, { ...newMessage(p, { bus: 'CAN-B', publisher: 'ADC-1' }), name: 'Probe_Health', subsystem: 'air', signals: [bad], receivers: ['FCC-A', 'FCC-B'] });
    d = { ...d, plans: Object.fromEntries(Object.entries(d.plans).map(([bus, x]) => [bus, { ...x, frames: x.frames.map((f) => ({ ...f, address: '0x190' })) }])) };
    const r = reviewMessage(p, d);
    expect(r.left!.map((x) => [x.device, x.name])).toEqual([['FCC-A', 'Probe_Health'], ['FCC-B', 'Probe_Health']]);
    expect(r.left![0].why).toMatch(/Logical: .* no range\./);
    const got = applyMessage(true, p, d, r.evidence);
    if (!got.ok) throw new Error(got.text);
    expect(got.project.roles[d.id]).toEqual({ 'ADC-1': 'P' });
    expect(subscribeRefused(p, got.project)).toBeUndefined();
  });

  it('says so before a definition that another LRU sends is applied', () => {
    const s = threeAdcs();
    const right = s.d.devices.find((x) => x.name === 'ADC-R')!;
    const gone = done(removeDevice(s.d, right.id));
    // ADC-R is there and wired, and sends nothing. One signal has a resolution of zero.
    const [first] = gone.definitions.flatMap((x) => x.revisions).find((r) => r.id === s.definition)!.signalIds;
    const p = projectOf({ ...gone, devices: s.d.devices, signals: s.d.signals.map((x) => (x.id === first ? { ...x, resolution: '0' } : x)) });
    const design = keptDesign(p);
    const at = { from: right.id, bus: p.buses.find((b) => b.name === 'CAN-C')!.id, what: { definition: s.definition } };
    const reader = design.devices.find((x) => x.name === 'FCC-3')!.id;
    const plan = planBetween(p, design, { ...at, to: [reader] });
    expect(plan.problems).toHaveLength(1);
    expect(plan.problems[0]).toContain('no resolution');
    expect(plan.project).toBe(p);
    // It can be sent while nobody receives it.
    const alone = planBetween(p, design, { ...at, to: [] });
    expect(alone.problems).toEqual([]);
    expect(subscribeRefused(p, alone.project)).toBeUndefined();
  });

  it('refuses an upgrade that picks such a message for an input, and says why in the choice', () => {
    const s = withConfiguration();
    // Without its bits, and with an input that has no source.
    const d = copy(done(unsubscribe(s.d, s.d.subscriptions.find((x) => x.device === s.adcs[0] && x.input === s.inputs[0])!.id)));
    for (const f of d.definitions.flatMap((x) => x.revisions).find((r) => r.id === s.configuration)!.encodings.flatMap((e) => e.frames)) f.layout!.fields = [];
    const to = d.devices.find((x) => x.id === s.adcs[0])!.interfaceRevision!;
    // A new revision is made from one that is released.
    d.interfaces.flatMap((x) => x.revisions).find((r) => r.id === to)!.state = 'released';
    const made = reviseFrom(d, to, '2', s.newId);
    expect(made.problems).toEqual([]);
    const next = made.design.interfaces[0].revisions.at(-1)!.id;
    const got = upgradeWith(made.design, [s.adcs[0]], next, {}, s.newId);
    const choice = got.choices.find((c) => c.key.startsWith('needs:'))!;
    const option = choice.options.find((o) => o.value === s.sources[0])!;
    expect(option.label).toMatch(/cannot be chosen\. It is not completely defined\. Physical: .* no bits/);
    const picked = upgradeWith(made.design, [s.adcs[0]], next, { [choice.key]: s.sources[0] }, s.newId);
    expect(picked.problems[0]).toMatch(/cannot be a receiver of .*no bits/);
    expect(picked.design).toBe(made.design);
  });

  it('takes the LRUs and messages of a sheet, and notes the receiver of one that is not defined', async () => {
    const got = await planCsv(emptyProject(), { LRUs: 'Name\nA-1\nB-1', Subsystems: 'Name\nAir', Signals: 'Name,Type\nSpeed,Float', Messages: 'Name,Subsystem\nMSG,Air', Message_signals: 'Message,Signal\nMSG,Speed', Routing: 'Message,LRU,Role\nMSG,A-1,Publishes\nMSG,B-1,Receives' });
    expect(Object.values(got.project.roles)).toEqual([{ 'A-1': 'P' }]);
    const notes = got.notes.filter((n) => n.what === NOT_SUBSCRIBED);
    expect(notes.map((n) => [n.place, n.text])).toEqual([['Routing, row 3', expect.stringMatching(/^B-1 cannot be a receiver of MSG\. It is not completely defined\. Logical: \[Speed\] has no range, resolution or rate\. A-1 does not send MSG on any bus\.$/)]]);
  });
});

it('the sample keeps every old subscription when it is opened, and nothing is refused', () => {
  const p = sampleProject();
  expect(said(p).length).toBeGreaterThan(3);
  expect(subscribeRefused(p, { ...p, roles: structuredClone(p.roles) })).toBeUndefined();
});
