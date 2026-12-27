import { describe, expect, it } from 'vitest';
import { withDesign } from '../../src/storage/records';
import { runChecks } from '../../src/webview/lib/checks';
import { instanceFindings } from '../../src/webview/lib/instances/findings';
import { changeSource, subscribe, unsubscribe } from '../../src/webview/lib/instances/subscriptions';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { mappingFor } from '../../src/webview/lib/sources';
import { sampleProject } from '../../src/webview/model/sample';
import { editDefinition, editInterface, release, reviseFrom } from '../../src/webview/lib/instances/revisions';
import { upgradeWith } from '../../src/webview/lib/instances/upgrade';
import { copy, done, threeAdcs, withConfiguration, onEveryBus } from './fixtures';

/** FCC-1 reads ADC-L alone, and has a variable that names no source, as in every project from before. */
const s = threeAdcs();
const [L, C] = s.messages;
const [fcc] = s.fccs;
const signal = s.d.signals[0].id;
const start = (() => { const d = copy(s.d); d.mappings.push({ device: fcc, signalId: signal, variable: 'cas', type: '', requirement: '' }); return d; })();
const sub = (d: InstanceDesign, m: string, device = fcc) => d.subscriptions.find((x) => x.messageId === m && x.device === device)!.id;
const checks = (d: InstanceDesign) => runChecks(withDesign(sampleProject(), d)).findings.filter((f) => f.rule.startsWith('instance-'));
const variable = (d: InstanceDesign, m: string) => mappingFor(withDesign(sampleProject(), d), 'FCC-1', signal, m)?.variable;

describe('the variable of a receiver', () => {
  const two = subscribe(start, { messageId: C, device: fcc });
  it('is written down as that of its source when a second one comes', () => {
    expect(done(two).mappings).toEqual([{ ...start.mappings[0], subscriptionId: sub(start, L) }]);
    expect(two.notes.map((n) => n.text)).toEqual([`FCC-1 keeps cas for ${s.d.signals[0].name} from ADC-L.AirData_Status. Give what comes from ADC-C.AirData_Status a variable of its own.`]);
    expect([variable(two.design, L), variable(two.design, C)]).toEqual(['cas', undefined]);
  });
  it('does not go to the second source when the first ends, and that is said and found', () => {
    const one = unsubscribe(two.design, sub(two.design, L));
    expect(done(one).mappings).toEqual(two.design.mappings);
    expect(one.notes).toEqual([expect.objectContaining({ kind: 'choose', device: fcc, text: `FCC-1 no longer reads ADC-L.AirData_Status. These variables stay without a source: cas for ${s.d.signals[0].name}.` })]);
    expect(variable(one.design, C)).toBeUndefined();
    expect(checks(one.design).map((f) => [f.level, f.where, f.item, f.text])).toEqual([['Error', 'software', 'FCC-1', 'The variable cas of FCC-1 is for a source that is gone.']]);
  });
  it('is said to stay when its only source ends', () => {
    expect(unsubscribe(start, sub(start, L)).notes).toHaveLength(1);
    expect(unsubscribe(s.d, sub(s.d, L)).notes).toEqual([]);
  });
  it('stays with the source it was for when another takes its place, named or not', () => {
    const plain = changeSource(start, sub(start, L), C);
    expect(done(plain).mappings).toEqual([{ ...start.mappings[0], subscriptionId: sub(start, L) }]);
    expect(variable(plain.design, C)).toBeUndefined();
    expect(plain.notes.map((n) => n.text)).toEqual([`FCC-1 takes ADC-C.AirData_Status in place of ADC-L.AirData_Status. These variables stay with the old source and are set aside: cas for ${s.d.signals[0].name}. Give them to the new one where they are for it.`]);
    const named = done(changeSource(two.design, sub(two.design, L), s.messages[2]));
    expect(named.mappings).toEqual(two.design.mappings);
    expect([variable(named, s.messages[2]), variable(named, C)]).toEqual([undefined, undefined]);
    expect(checks(named).map((f) => f.text)).toEqual(['The variable cas of FCC-1 is for a source that is gone.']);
  });
  it('that the new source does not bring is named', () => {
    const d = copy(start);
    d.definitions.push({ id: 'ICD-DEF-7000', revisions: [{ ...copy(d.definitions[0].revisions[0]), id: 'ICD-DEF-7000-R1', state: 'working', released: undefined, name: 'Other', signalIds: [s.d.signals[1].id], encodings: [] }] });
    d.messages.push({ id: 'ICD-MSG-7000', definition: 'ICD-DEF-7000-R1', publisher: s.adcs[2] });
    delete d.devices.find((x) => x.id === s.adcs[2])!.interfaceRevision;
    const moved = changeSource(d, sub(d, L), 'ICD-MSG-7000');
    expect(moved.problems).toEqual([]);
    expect(moved.notes.map((n) => n.text)).toEqual([expect.stringMatching(/^FCC-1 takes ADC-R\.Other in place of ADC-L\.AirData_Status\. These variables stay with the old source and are set aside: cas for /)]);
  });
  it('that two messages share is kept for each of them', () => {
    const d = copy(start);
    // A message of another definition with the same signal, as an old project can have it.
    const content = copy(d.definitions[0].revisions[0]);
    d.definitions.push({ id: 'ICD-DEF-7000', revisions: [{ ...content, id: 'ICD-DEF-7000-R1', state: 'working', released: undefined, name: 'Other', encodings: [] }] });
    d.messages.push({ id: 'ICD-MSG-7000', definition: 'ICD-DEF-7000-R1', publisher: s.fccs[3] });
    const both = done(subscribe(s.d === d ? d : { ...d, mappings: [] }, { messageId: 'ICD-MSG-7000', device: fcc }));
    const third = done(subscribe({ ...both, mappings: start.mappings }, { messageId: C, device: fcc }));
    expect(third.mappings.map((m) => [m.variable, m.subscriptionId])).toEqual([['cas', sub(third, L)], ['cas', sub(third, 'ICD-MSG-7000')]]);
  });
  it('that names none of two sources is a warning, which can be accepted', () => {
    const d = copy(two.design);
    delete d.mappings[0].subscriptionId;
    expect(checks(d).map((f) => [f.id, f.level, f.text])).toEqual([[`instance-mapping:${fcc}/${signal}`, 'Warning', 'The variable cas of FCC-1 does not say which source it is for: ADC-L.AirData_Status or ADC-C.AirData_Status.']]);
  });
});

describe('what a merge can put together', () => {
  const faults = (work: (d: InstanceDesign) => void) => { const d = copy(s.d); work(d); return checks(d).map((f) => f.text); };
  it('one receiver twice at one message', () => {
    expect(faults((d) => { d.subscriptions.push({ ...d.subscriptions[0], id: 'ICD-SUB-9' }); })).toEqual(['FCC-1 is a receiver of ADC-L.AirData_Status twice.']);
  });
  it('several publishers, which stay an error of the routing', () => {
    const d = copy(s.d);
    Object.assign(d.messages[0], { publisher: undefined, publishersToSettle: s.adcs.slice(0, 2) });
    const { findings } = runChecks(withDesign(sampleProject(), d));
    expect(findings.filter((f) => f.rule === 'routing-publishers').map((f) => f.id)).toEqual([`routing-publishers:${L}`]);
    expect(instanceFindings(d).filter((f) => f.rule === 'publisher')).toHaveLength(1);
    expect(findings.filter((f) => f.rule === 'instance-publisher')).toEqual([]);
  });
  it('two revisions of one message at an LRU that cannot say what it reads', () => {
    const texts = faults((d) => {
      d.definitions[0].revisions.push({ ...copy(d.definitions[0].revisions[0]), id: 'ICD-DEF-R9', label: '1.3', state: 'working', released: undefined });
      d.messages[1].definition = 'ICD-DEF-R9';
    });
    expect(texts).toContain('FCC-2 reads different revisions of one message: ADC-L.AirData_Status 1.2, ADC-C.AirData_Status 1.3. It has no description that says which it can read.');
    expect(texts).toContain('ADC-C.AirData_Status uses another definition revision than the description of its LRU.');
  });
});

describe('an upgrade that gives an input another source', () => {
  it.each([['with its path', { frameId: 'ICD-PHY-0001-F1', port: 'P1' }], ['without a path', {}]])('leaves a variable %s with the old one', (_what, path) => {
    const c = onEveryBus(withConfiguration());
    const [adc] = c.adcs;
    // The second unit sends the next revision, which is all that the next interface accepts.
    let d = c.d;
    for (const id of [c.definition, c.configuration, c.interface]) d = done(release(d, id, 'A. Reviewer', '2026-12-24'));
    d = done(reviseFrom(d, c.configuration, '2', c.newId));
    const second = d.definitions[1].revisions[1].id;
    d = done(editDefinition(d, second, (x) => { x.encodings[0].frames[0].rateHz = 2; return x; }, c.newId));
    d = { ...d, messages: d.messages.map((m) => (m.id === c.sources[1] ? { ...m, definition: second } : m)) };
    d = done(reviseFrom(d, c.interface, '1.3', c.newId));
    const next = d.interfaces[0].revisions[1].id;
    d = done(editInterface(d, next, (x) => ({ ...x, inputs: x.inputs.map((i) => ({ ...i, accepts: [second] })) }), c.newId));
    const old = sub(d, c.sources[0], adc);
    d = { ...d, mappings: [{ device: adc, signalId: 'ICD-SIG-9001', subscriptionId: old, ...path, variable: 'cfg', type: '', requirement: '' }] };
    const now = done(upgradeWith(d, [adc], next, { [`source:${old}`]: c.sources[1] }, c.newId));
    expect(now.subscriptions.filter((x) => x.device === adc).map((x) => x.messageId)).toEqual([c.sources[1]]);
    expect(now.mappings).toEqual(d.mappings);
  });
});
