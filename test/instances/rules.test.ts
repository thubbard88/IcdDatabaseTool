import { describe, expect, it } from 'vitest';
import { judgedTogether } from '../../src/webview/lib/instances/decisions';
import { instanceFindings } from '../../src/webview/lib/instances/findings';
import { toInstances } from '../../src/webview/lib/instances/form';
import { choosePublisher, pinInterface, publishDefinition, publishOutput, setValue, transmit, upgrade } from '../../src/webview/lib/instances/installations';
import { addInterface, editDefinition, editInterface, release, removeRevision, reviseFrom } from '../../src/webview/lib/instances/revisions';
import { bindPaths, changeSource, subscribe } from '../../src/webview/lib/instances/subscriptions';
import { effective, effectiveFrame } from '../../src/webview/lib/instances/values';
import { done, giver, sampleDesign, threeAdcs, withConfiguration, withHardware } from './fixtures';

describe('values of one installation', () => {
  const s = threeAdcs();
  const [r] = s.d.realizations;
  it('come from the definition until they are set, and say so', () => {
    expect(effective(s.d, r, r.frames[0], 'address')).toMatchObject({ value: '0x18F', from: 'definition' });
    const d = done(setValue(s.d, r.frames[0].id, 'address', { address: '0x190', priority: 3 }));
    expect(effective(d, d.realizations[0], d.realizations[0].frames[0], 'address')).toEqual({ value: '0x190', inherited: '0x18F', from: 'installation' });
    expect(done(setValue(d, r.frames[0].id, 'address', undefined))).toEqual(s.d);
  });
  it('are refused when the interface does not permit them, or when they belong to another setting', () => {
    expect(setValue(s.d, r.frames[0].id, 'rate', { rateHz: 10 }).problems).toHaveLength(1);
    expect(setValue(s.d, r.frames[0].id, 'address', { rateHz: 10 }).problems).toHaveLength(1);
  });
  it('count and are an error when they are in the data all the same, and can be taken back', () => {
    const d = structuredClone(s.d);
    d.realizations[0].frames[0].rateHz = 10;
    expect(effectiveFrame(d, d.realizations[0], d.realizations[0].frames[0])!.rateHz).toBe(10);
    expect(instanceFindings(d).map((f) => f.rule)).toEqual(['value']);
    expect(instanceFindings(done(setValue(d, r.frames[0].id, 'rate', undefined)))).toEqual([]);
  });
});

describe('revisions', () => {
  it('are final once released', () => {
    const s = threeAdcs();
    expect(editDefinition(s.d, s.definition, (c) => ({ ...c, name: 'Other' }), s.newId)).toMatchObject({ design: s.d, problems: [expect.stringContaining('is released')] });
    expect(removeRevision(s.d, s.definition).problems).toHaveLength(1);
    const d = structuredClone(s.d);
    d.definitions[0].revisions[0].name = 'Other';
    expect(instanceFindings(d).map((f) => f.rule)).toEqual(['released']);
  });
  it('are released only with signals that exist, and an interface only after its definitions', () => {
    const s = threeAdcs({ released: false });
    expect(release(s.d, s.interface, 'A', '2026-12-24').problems).toEqual(['AirData_Status 1.2 is not released yet.']);
    s.d.signals[0].retiredBy = s.d.signals[1].id;
    expect(release(s.d, s.definition, 'A', '2026-12-24').problems).toEqual([expect.stringContaining('is retired')]);
  });
  it('keep the IDs of their parts, and can be deleted while nothing uses them', () => {
    const s = threeAdcs();
    const d = done(reviseFrom(s.d, s.definition, '1.3', s.newId));
    const [a, b] = d.definitions[0].revisions;
    expect(b).toMatchObject({ basedOn: a.id, state: 'working', encodings: a.encodings });
    expect(reviseFrom(d, a.id, '1.3', s.newId).problems).toHaveLength(1);
    expect(done(removeRevision(d, b.id))).toEqual(s.d);
  });
  it('give every transmission an entry for a new frame, and keep a frame that somebody has set a value on', () => {
    const s = threeAdcs({ released: false });
    const more = done(editDefinition(s.d, s.definition, (c) => { c.encodings[0].frames.push({ id: '', address: '0x300', rateHz: 5 }); return c; }, s.newId));
    expect(more.realizations.map((r) => r.frames.length)).toEqual([2, 2, 2]);
    const less = (d: typeof more) => editDefinition(d, s.definition, (c) => { c.encodings[0].frames.pop(); return c; }, s.newId);
    expect(done(less(more))).toEqual(s.d);
    const set = done(setValue(more, more.realizations[1].frames[1].id, 'address', { address: '0x301' }));
    expect(less(set).problems).toHaveLength(1);
  });
  it('refuse an ID that somebody made up for a part', () => {
    const s = threeAdcs({ released: false });
    expect(editDefinition(s.d, s.definition, (c) => { c.encodings[0].frames[0].id = 'mine'; return c; }, s.newId).problems.length).toBeGreaterThan(0);
  });
  it('refuse an edit when the giver of IDs gives one that is in use', () => {
    const s = threeAdcs();
    expect(transmit(s.d, s.messages[0], { bus: s.buses[0] }, (kind) => (kind === 'realization' ? s.d.realizations[0].id : 'F')).problems.length).toBeGreaterThan(0);
  });
});

describe('an upgrade', () => {
  it('adds a new required output, keeps what is gone, and says so', () => {
    const s = withConfiguration();
    const outputs = s.d.interfaces[0].revisions[0].outputs;
    const d = editInterface(s.d, s.interface, (c) => ({ ...c, outputs: [{ ...c.outputs[0], id: '', definition: s.configuration, encodings: [] }] }), s.newId);
    expect(d.problems).toEqual([]);
    expect(d.design.messages.filter((m) => s.adcs.includes(m.publisher!))).toHaveLength(6);
    expect(d.notes.filter((n) => n.kind === 'output gone').map((n) => n.record)).toEqual(s.messages);
    expect(outputs).toHaveLength(1);
  });
  it('reports readers that do not accept the new revision, at both ends', () => {
    const s = withConfiguration();
    let d = done(release(s.d, s.configuration, 'A', '2026-12-24'));
    d = done(reviseFrom(d, s.configuration, '2', s.newId));
    const next = d.definitions[1].revisions[1].id;
    d = done(editDefinition(d, next, (c) => { c.encodings[0].frames[0].rateHz = 2; return c; }, s.newId));
    // A unit of its own kind gets an interface, and then a revision of it that sends the new one.
    d.deviceTypes!.push({ id: 'ICD-LRU-0600', name: 'CFG', ports: [{ id: 'CAN1', protocol: 'CAN' }] });
    for (const u of s.units) Object.assign(d.devices.find((x) => x.id === u)!, { typeId: 'ICD-LRU-0600' });
    for (const u of s.units) d.devices.find((x) => x.id === u)!.ports[0].portId = 'CAN1';
    const encodings = d.definitions[1].revisions[0].encodings.map((e) => e.id);
    d = done(addInterface(d, { name: 'CFG', typeIds: ['ICD-LRU-0600'], inputs: [], outputs: [{ id: '', definition: s.configuration, required: true, ports: ['CAN1'], encodings, configurable: [] }] }, '1', s.newId));
    d = done(release(d, d.interfaces[1].revisions[0].id, 'A', '2026-12-24'));
    for (const u of s.units) d = done(pinInterface(d, u, d.interfaces[1].revisions[0].id, s.newId));
    expect(d.messages).toHaveLength(5);
    d = done(reviseFrom(d, d.interfaces[1].revisions[0].id, '2', s.newId));
    const own = d.interfaces[1].revisions[1].id;
    d = done(editInterface(d, own, (c) => { c.outputs[0].definition = next; return c; }, s.newId));
    const up = upgrade(d, [s.units[0]], own, s.newId);
    expect(up.notes).toEqual([expect.objectContaining({ kind: 'source not accepted', device: s.adcs[0] })]);
    expect(up.design.subscriptions).toEqual(d.subscriptions);
    expect(instanceFindings(up.design).filter((f) => f.rule === 'input' && f.level === 'Error').map((f) => f.item)).toHaveLength(2);
  });
  it('is not a way to another interface', () => {
    const s = threeAdcs();
    expect(upgrade(s.d, [s.fccs[0]], s.interface, s.newId).problems).toHaveLength(1);
  });
});

describe('giving a migrated LRU an interface', () => {
  const start = () => {
    const newId = giver();
    const old = withHardware(toInstances(sampleDesign()));
    const m = old.messages.find((x) => x.id === 'ICD-MSG-0142')!;
    const device = old.devices.find((x) => x.id === m.publisher)!;
    const r = old.definitions.find((x) => x.id === 'ICD-DEF-0142')!.revisions[0];
    const output = { id: '', definition: r.id, required: true, ports: [], encodings: r.encodings.map((e) => e.id), configurable: [] };
    const pin = (n: number) => {
      const d = done(addInterface(old, { name: 'ADC', typeIds: [device.typeId!], inputs: [], outputs: Array.from({ length: n }, () => ({ ...output })) }, '1', newId));
      return { d, own: d.interfaces[0].revisions[0], result: pinInterface(d, device.id, d.interfaces[0].revisions[0].id, newId) };
    };
    return { old, m, device, pin, newId };
  };
  it('matches the message it has, and keeps every ID', () => {
    const { old, m, pin } = start();
    const { own, result } = pin(1);
    expect(done(result).messages.find((x) => x.id === m.id)).toEqual({ ...m, output: own.outputs[0].id });
    expect(result.design.messages).toHaveLength(old.messages.length);
    expect(result.design.realizations).toEqual(old.realizations);
  });
  it('asks for the hardware first when none is stated', () => {
    const { device, pin, newId } = start();
    const { d, own } = pin(1);
    delete d.devices.find((x) => x.id === device.id)!.typeId;
    expect(pinInterface(d, device.id, own.id, newId).problems).toEqual(['ADC-1 has no LRU type yet. Choose its hardware first.']);
  });
  it('does not guess between two outputs, and makes nothing twice', () => {
    const { old, m, device, pin, newId } = start();
    const { own, result } = pin(2);
    expect(result.notes.filter((n) => n.kind === 'choose')).toHaveLength(2);
    expect(done(result).messages).toHaveLength(old.messages.length);
    const chosen = done(publishOutput(result.design, device.id, own.outputs[1].id, newId, m.id));
    expect(chosen.messages.find((x) => x.id === m.id)!.output).toBe(own.outputs[1].id);
  });
});

describe('publishers', () => {
  it('a message takes one, and another LRU gets an instance of its own', () => {
    const old = sampleDesign();
    const [first] = Object.entries(old.roles['ICD-MSG-0142']).find(([, role]) => role === 'P')!;
    old.roles['ICD-MSG-0142'] = { [first]: 'P', 'ICD-DEV-0004': 'P' };
    const several = toInstances(old);
    let d = done(choosePublisher(several, 'ICD-MSG-0142', first));
    expect(d.messages.find((m) => m.id === 'ICD-MSG-0142')).toEqual({ id: 'ICD-MSG-0142', definition: 'ICD-DEF-0142-R1', publisher: first });
    expect(choosePublisher(d, 'ICD-MSG-0142', 'ICD-DEV-0004').problems).toEqual([expect.stringContaining('has a publisher already')]);
    d = done(publishDefinition(d, 'ICD-DEV-0004', 'ICD-DEF-0142-R1', giver()));
    expect(d.messages.at(-1)).toMatchObject({ definition: 'ICD-DEF-0142-R1', publisher: 'ICD-DEV-0004', code: 'FCC_A' });
  });
  it('are not chosen by hand for an LRU with an interface', () => {
    const s = threeAdcs();
    expect(publishDefinition(s.d, s.adcs[0], s.definition, s.newId).problems).toHaveLength(1);
  });
});

describe('inputs', () => {
  const s = withConfiguration();
  it('are bound to different sources, reported when a required one is not, and only mentioned when an optional one is not', () => {
    const inputs = instanceFindings(s.d).filter((f) => f.rule === 'input');
    expect(inputs.filter((f) => f.level === 'Error').map((f) => f.text)).toEqual(['ADC-R needs Configuration, and no source is assigned.']);
    expect(inputs.filter((f) => f.level === 'Information').map((f) => f.item)).toEqual(s.adcs);
    expect(instanceFindings(s.d)).toHaveLength(4);
  });
  it('take one source', () => {
    expect(subscribe(s.d, { messageId: s.sources[1], device: s.adcs[0], input: s.inputs[0] }).problems).toEqual(['Configuration of ADC-L has a source already.']);
  });
  it('take only what they accept, and have to be named', () => {
    expect(subscribe(s.d, { messageId: s.messages[1], device: s.adcs[2], input: s.inputs[0] }).problems).toHaveLength(1);
    expect(subscribe(s.d, { messageId: s.sources[1], device: s.adcs[2] }).problems).toHaveLength(1);
  });
  it('change their source, and the variable stays with the old one', () => {
    const d = structuredClone(s.d);
    const old = d.subscriptions.at(-2)!;
    d.mappings.push({ device: old.device, signalId: d.signals[0].id, variable: 'cfg', type: 'float32', requirement: '', subscriptionId: old.id });
    const now = done(changeSource(d, old.id, s.sources[1]));
    expect(now.subscriptions.filter((x) => x.device === old.device)).toEqual([{ ...old, id: expect.not.stringMatching(old.id), messageId: s.sources[1] }]);
    expect(now.mappings).toEqual(d.mappings);
    expect(instanceFindings(now).filter((f) => f.rule === 'reference')).toHaveLength(1);
  });
  it('can name their paths, and only ones that are wired', () => {
    const sub = s.d.subscriptions[0];
    const r = s.d.realizations.find((x) => x.messageId === sub.messageId)!;
    const d = done(bindPaths(s.d, sub.id, [{ realizationId: r.id, port: 'P1' }]));
    expect(done(bindPaths(d, sub.id, []))).toEqual(s.d);
    expect(bindPaths(s.d, sub.id, [{ realizationId: r.id, port: 'P9' }]).problems).toHaveLength(1);
  });
});

it('judges stale and lost for each source by itself', () => {
  const s = threeAdcs();
  const signal = s.d.signals[0].id;
  expect(judgedTogether(s.d, s.fccs[1], signal).map((g) => g.map((x) => x.messageId))).toEqual([[s.messages[0]], [s.messages[1]]]);
});
