import { describe, expect, it } from 'vitest';
import {
  at, combine, combineStates, confirmCombination, extras, KEEP_ENCODING, newCombination, NONE, OWN, planOf, rebaseCombination, remedyFor, slotsOf, withModel, withPairs, withPorts, withSetting, type CombineDraft, type Plan,
} from '../src/webview/lib/combine';
import { instanceFindings } from '../src/webview/lib/instances/findings';
import { toInstances, toMessages } from '../src/webview/lib/instances/form';
import { dropInterface, makeHardware, makeInterface, setHardware } from '../src/webview/lib/instances/fromExisting';
import { reachOf } from '../src/webview/lib/instances/preview';
import { release } from '../src/webview/lib/instances/revisions';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import type { Design, Project } from '../src/webview/model/types';
import { coverage, deviceMessages } from '../src/webview/lib/coverage';
import { checksum } from '../src/model/keys';
import { separate } from '../src/webview/lib/instances/consolidate';
import { setValue } from '../src/webview/lib/instances/installations';
import { deviceOf } from '../src/webview/lib/instances/values';
import { copy, done, giver, threeAdcs } from './instances/fixtures';
import { inStore } from './instances/withView';
import { ADC1, ADC2, ADC3, RATES, results, STATUS, threeCopies } from './instances/threeCopies';

const start = () => toInstances(threeCopies());
/** The draft as somebody has it who takes what is proposed. */
const draft = (d: InstanceDesign, more: Partial<CombineDraft> = {}): CombineDraft =>
  withPairs(d, withPorts(d, { ...newCombination({ model: ADC1 }), others: [ADC2, ADC3], typeName: 'ADC-500', name: 'Air data', ...more }));
const plan = (d: InstanceDesign, x: CombineDraft): Plan => planOf(d, x, giver());
const texts = (p: Plan) => Object.fromEntries(Object.entries(p.problems).flatMap(([k, v]) => (v.length ? [[k, v.map((y) => y.text)]] : [])));
const permitted = (d: InstanceDesign) => withSetting(draft(d), STATUS[0], 'address', true);
const revisionOf = (d: InstanceDesign, id: string) => d.definitions.flatMap((x) => x.revisions).find((r) => r.id === d.messages.find((m) => m.id === id)!.definition)!;

describe('three ADCs that were entered one by one become three installations', () => {
  const d = start();
  const x = permitted(d);
  const got = plan(d, x);
  const after = got.design!;

  it('says the same in every calculation, with the names that are listed', () => {
    expect(texts(got)).toEqual({});
    expect(got.names.length).toBe(4);
    expect(results(after, got.names)).toEqual(results(d, got.names));
    // Without them it would not: the list is no longer than it has to be.
    expect(results(after, [])).not.toEqual(results(d, []));
  });
  it('ends with one interface, one definition for each message, and every ID as it was', () => {
    expect(new Set(after.devices.filter((y) => [ADC1, ADC2, ADC3].includes(y.id)).map((y) => y.interfaceRevision))).toEqual(new Set([after.interfaces[0].revisions[0].id]));
    for (const m of [STATUS, RATES]) expect(reachOf(after, revisionOf(after, m[0]).id).installations).toEqual([ADC1, ADC2, ADC3]);
    const ids = (y: InstanceDesign) => [y.messages.map((m) => [m.id, m.publisher]), y.realizations.map((r) => [r.id, r.bus, r.frames.map((f) => f.id)]), y.subscriptions.map((s) => s.id)];
    expect(ids(after)).toEqual(ids(d));
    expect(instanceFindings(after).filter((f) => f.level === 'Error')).toEqual([]);
    expect(after.realizations.flatMap((r) => r.frames).filter((f) => f.address !== undefined && f.of).map((f) => f.id)).toEqual(['ICD-PHY-03012-F1']);
  });
  it('lists the names with whose they are and where', () => {
    expect(got.names.map((n) => [n.lru, n.where, n.bus, n.before, n.after])).toEqual(expect.arrayContaining([
      ['ADC-2', 'Message', undefined, 'AirData_Status_2', 'AirData_Status'], ['ADC-2', 'In code', 'CAN-A', 'AirData_Status_2', 'AirData_Status_ADC_2'],
    ]));
  });
  it('keeps every variable mapped, and generates the same code but for the names that are listed', () => {
    const old = threeCopies();
    // A receiver with one variable for each signal, whichever of the three messages brings it.
    const reader = Object.entries(old.roles[STATUS[0]]).find(([, role]) => role === 'S')![0];
    old.mappings = [...old.mappings.filter((m) => m.device !== reader), ...old.messages.find((m) => m.id === STATUS[0])!.signalIds.map((signalId, i) => ({ device: reader, signalId, variable: `air.x${i}`, type: 'float32', requirement: '' }))];
    const one = toInstances(old);
    const made = plan(one, permitted(one));
    expect(texts(made)).toEqual({});
    const [p, q] = [one, made.design!].map(inStore);
    const mapped = (y: Project) => y.devices.map((v) => [v.id, coverage(y, v.id), deviceMessages(y, v.id).flatMap((m) => m.signals.map((s) => s.mapping?.variable))]);
    expect(mapped(p).some(([, , names]) => (names as string[]).filter((n) => n === 'air.x0').length > 1)).toBe(true);
    expect(mapped(q)).toEqual(mapped(p));
    expect(instanceFindings(made.design!).filter((f) => f.rule === 'mapping')).toEqual([]);
    expect(results(made.design!, made.names)).toEqual(results(one, made.names));
  });
  describe('LRUs whose interface was taken off, one with an ID of its own', () => {
    /** The interface stays in the project, and permits the ID. */
    const off = (apart: boolean) => {
      const s = threeAdcs();
      let d = done(setValue(s.d, s.d.realizations[1].frames[0].id, 'address', { address: '0x190' }));
      for (const id of s.adcs) d = done(dropInterface(d, id));
      if (apart) for (const id of s.messages.slice(1)) d = done(separate(d, id, s.newId));
      const x = withPairs(d, withPorts(d, { ...newCombination({ model: s.adcs[0] }), others: s.adcs.slice(1), typeId: deviceOf(d, s.adcs[0])!.typeId!, name: 'ADC again' }));
      return { s, d, x };
    };
    it.each([['separated', true], ['with the definition still shared', false]])('are settled at the differences, %s', (_, apart) => {
      const { s, d, x } = off(apart);
      const got = plan(d, x);
      expect(Object.keys(texts(got))).toEqual(['4', '5']);
      const [{ slot, comparison }] = got.compared;
      const y = comparison.differences.find((z) => z.outcome === 'in the way')!;
      expect(y).toMatchObject({ what: 'address', own: '0x190', shared: '0x18F' });
      expect(remedyFor(d, x, slot, y).permit).toBe('address');
      const made = plan(d, withSetting(x, slot.key, 'address', true));
      expect(texts(made)).toEqual({});
      expect(made.design!.devices.filter((z) => s.adcs.includes(z.id)).map((z) => z.interfaceRevision).every((r, _i, all) => r !== undefined && r === all[0])).toBe(true);
      expect(results(made.design!, made.names)).toEqual(results(d, made.names));
    });
    it('are settled when the first has it, and when its message is not shared', () => {
      const { s, d, x } = off(false);
      const first = withPairs(d, withPorts(d, { ...x, model: s.adcs[1], others: [s.adcs[0], s.adcs[2]], messages: {}, reads: {} }));
      const [{ slot }] = plan(d, first).compared;
      expect(Object.keys(texts(plan(d, first)))).toEqual(['4', '5']);
      expect(texts(plan(d, withSetting(first, slot.key, 'address', true)))).toEqual({});
      const alone = { ...x, messages: { ...x.messages, [Object.keys(x.messages).find((k) => k.startsWith(s.adcs[1]))!]: NONE } };
      expect(texts(plan(d, alone))).toEqual({});
    });
  });
  it('is one edit, or none', () => {
    expect(combine(x)(d, giver()).problems).toEqual([]);
    const no = combine(draft(d))(d, giver());
    expect(no.design).toBe(d);
    expect(no.problems.join()).toContain('has its own address');
  });
  it('can add a fourth to the interface that is there', () => {
    const old = threeCopies();
    old.devices.push({ ...copy(old.devices.find((y) => y.id === ADC3)!), id: 'ICD-DEV-0104', name: 'ADC-4', code: 'ADC-4', ports: [] });
    const four = toInstances(old);
    const three = done(combine(permitted(four))(four, giver()));
    const next = withPairs(three, { ...newCombination({ model: ADC1 }), others: ['ICD-DEV-0104'] });
    // It publishes nothing yet, and the interface no longer asks for it.
    expect(Object.values(next.messages)).toEqual([NONE, NONE]);
    const made = plan(three, { ...next, ports: {} });
    expect(texts(made)).toEqual({});
    expect(made.design!.messages).toHaveLength(three.messages.length);
  });
});

describe('what belongs together is proposed by content', () => {
  it('not by a name: with the names exchanged the proposal is the same', () => {
    const d = start();
    const [a, b] = [revisionOf(d, STATUS[2]), revisionOf(d, RATES[2])];
    [a.name, b.name] = [b.name, a.name];
    expect(draft(d).messages).toMatchObject({ [at(ADC3, STATUS[0])]: STATUS[2], [at(ADC3, RATES[0])]: RATES[2] });
  });
  it('and not when the name is all they share, or when two fit', () => {
    const d = start();
    revisionOf(d, STATUS[2]).signalIds.pop();
    const x = draft(d);
    expect(x.messages[at(ADC3, STATUS[0])]).toBeUndefined();
    expect(texts(plan(d, x))[3]).toEqual(['Say which message of ADC-3 is AirData_Status, or that it has none.']);
    const old = threeCopies();
    old.messages.push({ ...copy(old.messages.find((m) => m.id === STATUS[2])!), id: 'ICD-MSG-1499' });
    old.roles['ICD-MSG-1499'] = { [ADC3]: 'P' };
    const two = toInstances(old);
    expect(draft(two).messages[at(ADC3, STATUS[0])]).toBe(STATUS[2]);
    old.realizations.push(...copy(old.realizations.filter((r) => r.messageId === STATUS[2])).map((r) => ({ ...r, id: `${r.id}9`, messageId: 'ICD-MSG-1499', frames: r.frames.map((f) => ({ ...f, id: f.id.replace(r.id, `${r.id}9`) })) })));
    expect(draft(toInstances(old)).messages[at(ADC3, STATUS[0])]).toBeUndefined();
  });
  it('keeps what the person chose', () => {
    const d = start();
    expect(draft(d, { messages: { [at(ADC2, STATUS[0])]: NONE } }).messages[at(ADC2, STATUS[0])]).toBe(NONE);
    expect(texts(plan(d, draft(d, { messages: { [at(ADC2, STATUS[0])]: STATUS[1], [at(ADC2, RATES[0])]: STATUS[1] } })))[3]).toHaveLength(2);
  });
});

/** The three, with something changed in the version of today. */
const changed = (change: (d: Design) => void) => { const old = threeCopies(); change(old); return toInstances(old); };
const isSame = (d: InstanceDesign, got: Plan) => { expect(texts(got)).toEqual({}); expect(results(got.design!, got.names)).toEqual(results(d, got.names)); };

describe('LRUs that are not quite alike', () => {
  it('one without a counterpart: the output becomes optional, and nothing is made for it', () => {
    const d = changed((o) => { o.messages = o.messages.filter((m) => m.id !== RATES[2]); delete o.roles[RATES[2]]; o.realizations = o.realizations.filter((r) => r.messageId !== RATES[2]); });
    const x = { ...permitted(d) };
    expect(texts(plan(d, x))[3]).toEqual([expect.stringContaining('or that it has none')]);
    const got = plan(d, { ...x, messages: { ...x.messages, [at(ADC3, RATES[0])]: NONE } });
    isSame(d, got);
    expect(got.design!.interfaces[0].revisions[0].outputs.map((o) => o.required)).toEqual([true, false]);
    expect(got.design!.messages).toHaveLength(d.messages.length);
  });
  it('one with a message more: an optional output with a definition of its own', () => {
    const d = changed((o) => {
      o.messages.push({ ...copy(o.messages.find((m) => m.id === 'ICD-MSG-0143')!), id: 'ICD-MSG-1500', name: 'Self_Test', signalIds: [o.signals[0].id], requirements: [] });
      o.roles['ICD-MSG-1500'] = { [ADC3]: 'P', 'ICD-DEV-0005': 'S' };
      o.realizations.push({ id: 'ICD-PHY-1500', messageId: 'ICD-MSG-1500', bus: 'ICD-BUS-0013', title: '', frames: [{ id: 'ICD-PHY-1500-F1', address: '0x300', rateHz: 1, payloadBytes: 8 }] });
    });
    const x = permitted(d);
    expect(extras(d, x, ADC3).map((m) => m.id)).toEqual(['ICD-MSG-1500']);
    const got = plan(d, x);
    isSame(d, got);
    expect(got.design!.interfaces[0].revisions[0].outputs.at(-1)).toMatchObject({ required: false, definition: revisionOf(d, 'ICD-MSG-1500').id, ports: ['CAN1'] });
  });
  it('what they read: the same source, another one, and one that only one of them has', () => {
    const d = changed((o) => {
      o.messages.push(...['1', '2', '3'].map((n) => ({ ...copy(o.messages.find((m) => m.id === 'ICD-MSG-0143')!), id: `ICD-MSG-160${n}`, name: `Config_${n}`, signalIds: [o.signals[n === '3' ? 1 : 0].id], requirements: [] })));
      o.roles['ICD-MSG-1601'] = { 'ICD-DEV-0004': 'P', [ADC1]: 'S', [ADC2]: 'S' };
      o.roles['ICD-MSG-1602'] = { 'ICD-DEV-0005': 'P', [ADC3]: 'S' };
      o.roles['ICD-MSG-1603'] = { 'ICD-DEV-0005': 'P', [ADC3]: 'S' };
    });
    const x = permitted(d);
    const [one, two] = [ADC1, ADC2].map((id) => d.subscriptions.find((s) => s.device === id && s.messageId === 'ICD-MSG-1601')!.id);
    const [other, more] = ['ICD-MSG-1602', 'ICD-MSG-1603'].map((id) => d.subscriptions.find((s) => s.messageId === id)!.id);
    expect(x.reads).toEqual({ [two]: one, [other]: one });
    expect(texts(plan(d, x))[3]).toEqual([expect.stringContaining('reads FCC-B.Config_3 at')]);
    expect(texts(plan(d, { ...x, reads: { ...x.reads, [more]: one } }))[3]).toHaveLength(2);
    const got = plan(d, { ...x, reads: { ...x.reads, [more]: OWN } });
    isSame(d, got);
    const { inputs } = got.design!.interfaces[0].revisions[0];
    expect(inputs.map((i) => [i.required, i.accepts.length])).toEqual([[true, 2], [false, 1]]);
  });
  it('other requirements stand in the way, and only an edit of the message helps', () => {
    const d = changed((o) => { o.messages.find((m) => m.id === STATUS[2])!.requirements = []; });
    const x = permitted(d);
    const got = plan(d, x);
    expect(texts(got)[4]).toEqual([expect.stringContaining('differ in requirements')]);
    const { slot, comparison } = got.compared[0];
    expect(comparison.differences.filter((y) => y.outcome === 'in the way').map((y) => remedyFor(d, x, slot, y))).toEqual([{ edit: true }]);
    expect(got.design).toBeUndefined();
  });
  it('another layout can be permitted, or kept as an encoding, and both calculate as before', () => {
    const d = changed((o) => { o.realizations.find((r) => r.id === 'ICD-PHY-03013')!.frames[0].layout!.fields[0].start += 1; });
    const x = permitted(d);
    const first = plan(d, x);
    const difference = first.compared[0].comparison.differences.find((y) => y.what === 'layout')!;
    expect(remedyFor(d, x, first.compared[0].slot, difference)).toEqual({ keep: true, permit: 'layout' });
    isSame(d, plan(d, withSetting(x, STATUS[0], 'layout', true)));
    const kept = plan(d, { ...x, encodings: { 'ICD-PHY-03013': KEEP_ENCODING } });
    isSame(d, kept);
    expect(kept.design!.interfaces[0].revisions[0].outputs[0].encodings).toHaveLength(revisionOf(d, STATUS[0]).encodings.length + 1);
  });
  it('two buses of one kind: the person says which encoding', () => {
    const d = changed((o) => {
      const r = copy(o.realizations.find((y) => y.id === 'ICD-PHY-0301')!);
      o.realizations.push({ ...r, id: 'ICD-PHY-0399', bus: 'ICD-BUS-0013', frames: r.frames.map((f) => ({ ...f, id: 'ICD-PHY-0399-F1', rateHz: 10 })) });
      o.devices.find((y) => y.id === ADC1)!.ports.push({ name: 'CAN2', bus: 'ICD-BUS-0013' });
      // Fits neither exactly, so that it is a choice.
      o.realizations.find((y) => y.id === 'ICD-PHY-03013')!.frames[0].rateHz = 20;
    });
    const x = withSetting(permitted(d), STATUS[0], 'rate', true);
    const got = plan(d, x);
    expect(texts(got)[4]).toEqual([expect.stringContaining('Choose which'), expect.stringContaining('Choose which')]);
    const choices = remedyFor(d, x, got.compared[0].slot, got.compared[0].comparison.differences.find((y) => y.record === 'ICD-PHY-03013')!).choose!;
    isSame(d, plan(d, { ...x, encodings: { 'ICD-PHY-03013': choices[0], 'ICD-PHY-03012': choices[0] } }));
  });
});

describe('hardware', () => {
  it('matches a port by its name and protocol, or as the only one for its bus, and asks for the rest', () => {
    const d = changed((o) => { const [a, b] = [ADC2, ADC3].map((id) => o.devices.find((y) => y.id === id)!); a.ports[0].name = 'CAN-1'; b.ports[0].name = 'X'; b.ports.push({ name: 'Y', bus: '' }); });
    const x = permitted(d);
    expect(x.ports[at(ADC2, 'P1')]).toBe('CAN1');
    expect(texts(plan(d, x))).toEqual({ 2: ['Say which port of the type Y of ADC-3 is.'] });
  });
  it('asks for the protocol of a port that is not wired', () => {
    const d = changed((o) => { for (const id of [ADC1, ADC2, ADC3]) o.devices.find((y) => y.id === id)!.ports.push({ name: 'SPARE', bus: '' }); });
    const x = permitted(d);
    expect(texts(plan(d, x))).toEqual({ 2: ['SPARE of ADC-1 is not wired. State its protocol.'] });
    isSame(d, plan(d, { ...x, protocols: { P3: 'CAN' } }));
  });
  it('uses the type that one has, and refuses two', () => {
    const d = done(makeHardware(start(), ADC2, 'ADC-500', giver(7000)));
    const got = plan(d, permitted(d));
    isSame(d, got);
    expect(got.design!.deviceTypes).toHaveLength(d.deviceTypes!.length);
    const two = done(makeHardware(d, ADC3, 'Other', giver(8000)));
    expect(texts(plan(two, permitted(two)))[1]).toEqual([expect.stringContaining('Use Replace on')]);
  });
});

describe('interfaces that are there', () => {
  it('receivers with an interface go on reading, with the shared definition', () => {
    const FCC = 'ICD-DEV-0005';
    let d = done(makeHardware(start(), FCC, 'FCC', giver(7000)));
    d = done(makeInterface(d, FCC, { name: 'FCC', label: '1' }, giver(8000)));
    const got = plan(d, permitted(d));
    isSame(d, got);
    expect(got.design!.definitions).toHaveLength(d.definitions.length - 4);
    const revision = d.interfaces[0].revisions[0].id;
    // Released, it names definitions that are not. That cannot be entered, but it can be in the data.
    const fixed = copy(d);
    for (const r of fixed.definitions.flatMap((y) => y.revisions).filter((r) => d.interfaces[0].revisions[0].inputs.some((i) => i.accepts.includes(r.id)))) Object.assign(fixed, done(release(fixed, r.id, 'A', '2026-12-24')));
    const released = done(release(fixed, revision, 'A', '2026-12-24'));
    expect(texts(plan(released, permitted(released)))[3]).toEqual([expect.stringContaining('FCC 1 is released')]);
  });
  it('an LRU with an interface of its own has to give it up first', () => {
    let d = done(makeHardware(start(), ADC2, 'ADC-500', giver(7000)));
    d = done(makeInterface(d, ADC2, { name: 'Mine', label: '1' }, giver(8000)));
    expect(texts(plan(d, permitted(d)))[1]).toEqual(['ADC-2 has a description already. Take it off first, or start from ADC-2.']);
    const off = done(dropInterface(d, ADC2));
    expect(texts(plan(off, permitted(off)))).toEqual({});
  });
  it('another LRU joins the interface that the model has, with nothing said twice', () => {
    const d = start();
    const two = done(combine({ ...permitted(d), others: [ADC2] })(d, giver()));
    const x = draft(two, { others: [ADC3] });
    const got = planOf(two, x, giver(9000));
    isSame(two, got);
    expect(got.design!.interfaces).toHaveLength(1);
    expect(slotsOf(two, x).map((s) => s.name)).toEqual(['AirData_Status', 'AirData_Rates']);
    expect(setHardware(two, ADC1, 'x').problems).toHaveLength(1);
  });
});

describe('the draft', () => {
  it('asks again for a step whose ground has changed, and for nothing else', () => {
    const d = start();
    const x = permitted(d);
    const got = plan(d, x);
    let so = {};
    for (const step of [1, 2, 3, 4, 5, 6] as const) so = confirmCombination(d, x, got, step, so);
    expect(Object.values(combineStates(d, x, got, so)).map((s) => s.done)).toEqual([true, true, true, true, true, true, false]);
    const other = changed((o) => { o.realizations.find((r) => r.id === 'ICD-PHY-03013')!.frames[0].address = '0x191'; });
    const states = combineStates(other, x, plan(other, x), so);
    expect(states[3].done).toBe(true);
    expect(states[4].changed).toEqual(['the list of differences']);
  });
  it('leaves out what leads nowhere, and says so', () => {
    const d = start();
    const x = permitted(d);
    expect(rebaseCombination(d, x)).toEqual({ draft: x, notes: [] });
    const less = changed((o) => { o.devices = o.devices.filter((y) => y.id !== ADC3); });
    const got = rebaseCombination(less, x);
    expect(got.draft.others).toEqual([ADC2]);
    expect(Object.keys(got.draft.messages).every((k) => k.startsWith(ADC2))).toBe(true);
    expect(got.notes).toEqual([`${ADC3} is no longer in the project, and left out.`]);
    expect(withModel(x, ADC2)).toMatchObject({ model: ADC2, others: [ADC3], messages: {} });
  });
});

it('does not change what it is given', () => {
  const d = start();
  const was = checksum(d);
  plan(d, permitted(d));
  expect(checksum(d)).toBe(was);
  expect(checksum(toMessages(d))).toBe(checksum(threeCopies()));
});
