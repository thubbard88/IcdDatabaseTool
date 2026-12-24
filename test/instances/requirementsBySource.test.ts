import { describe, expect, it } from 'vitest';
import { withDesign } from '../../src/storage/records';
import { toInstances } from '../../src/webview/lib/instances/form';
import { install, removeDevice, renameDevice, transmit, wire } from '../../src/webview/lib/instances/installations';
import { reviseFrom, editInterface } from '../../src/webview/lib/instances/revisions';
import { subscribe } from '../../src/webview/lib/instances/subscriptions';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { aboutSignal, formulaFor, projectRequirements, repeatedIds, signalRequirements, templateOf } from '../../src/webview/lib/requirements';
import { sampleProject } from '../../src/webview/model/sample';
import type { Project, SoftwareMapping } from '../../src/webview/model/types';
import { copy, done, sampleDesign, threeAdcs, type Scenario } from './fixtures';

/** With IDs made of permanent ones. A device gets its code when it is added to a project, so here it is given its first name. */
const codes = new Map<string, string>();
const open = (d: InstanceDesign): Project => withDesign(sampleProject(), {
  ...d, requirementIds: { scheme: 2 }, devices: d.devices.map((x) => { if (!codes.has(x.id)) codes.set(x.id, x.name ?? x.id); return { ...x, code: codes.get(x.id)! }; }),
});
const old = (p: Project): Project => { const { requirementIds: _ids, ...rest } = p; return rest as Project; };
const s = threeAdcs();
const cas = s.d.signals.find((x) => x.name === '[Calibrated Airspeed]')!.id;
const variable = (name: string, device: string, subscriptionId?: string): SoftwareMapping => ({ device, signalId: cas, variable: name, type: 'float', requirement: '', ...(subscriptionId ? { subscriptionId } : {}) });
const sub = (message: number, fcc: number) => s.d.subscriptions.find((x) => x.messageId === s.messages[message] && x.device === s.fccs[fcc])!.id;
/** Every subscription has a variable of its own. */
const mapped: InstanceDesign = { ...copy(s.d), mappings: s.d.subscriptions.map((x) => variable(`cas_${x.id.slice(8).replace('-', '_')}`, x.device, x.id)) };

const texts = (p: Project) => new Map(projectRequirements(p).map((r) => [r.id, r.text]));
const of = (d: InstanceDesign) => signalRequirements(open(d), cas).map((r) => r.text);
/** What differs in the requirements that both have. */
const changed = (a: Project, b: Project) => { const was = texts(a); return [...texts(b)].filter(([id, text]) => was.has(id) && was.get(id) !== text).map(([id]) => id); };
const lost = (a: Project, b: Project) => { const now = texts(b); return [...texts(a).keys()].filter((id) => !now.has(id)); };

describe('requirements of LRUs of one kind', () => {
  it('are common ones that name the interface, and one for each instance that names the LRU', () => {
    const all = of(mapped);
    expect(all.filter((t) => /with a resolution of/.test(t) && !/convert/.test(t))).toEqual([expect.stringMatching(/^Each LRU with the interface ADC-500 air data shall provide \[Calibrated Airspeed\] with a resolution of /)]);
    expect(all.filter((t) => / in logical message AirData_Status\.$/.test(t))).toEqual([
      'ADC-L shall provide [Calibrated Airspeed] to FCC-1 and FCC-2 in logical message AirData_Status.',
      'ADC-C shall provide [Calibrated Airspeed] to FCC-2 and FCC-3 in logical message AirData_Status.',
      'ADC-R shall provide [Calibrated Airspeed] to FCC-3 and FCC-4 in logical message AirData_Status.',
    ]);
    expect(signalRequirements(open(mapped), cas).find((r) => r.id.endsWith('-040'))!.allocatedTo).toBe('LRUs with the interface ADC-500 air data');
  });
  it('at a receiver are for each source, in software as well', () => {
    const all = of(mapped);
    expect(all.filter((t) => /^FCC-2 shall receive /.test(t)).map((t) => / on (CAN-.)/.exec(t)![1])).toEqual(['CAN-A', 'CAN-B']);
    expect(all.filter((t) => /^FCC-2 software shall store/.test(t))).toEqual([0, 1].map((i) =>
      `FCC-2 software shall store the value of [Calibrated Airspeed] received from ADC-${'LC'[i]} in software variable cas_${sub(i, 1).slice(8).replace('-', '_')} of type float.`));
    expect(all.filter((t) => / stale when /.test(t)).map((t) => / from (ADC-.) stale /.exec(t)?.[1])).toEqual(['ADC-L', 'ADC-C', 'ADC-R']);
    expect(new Set(all).size).toBe(all.length);
  });
  it('have IDs of their own in both ways, and follow a formula', () => {
    for (const p of [open(mapped), old(open(mapped))]) {
      const all = projectRequirements(p);
      expect(repeatedIds(all)).toEqual([]);
      for (const r of all) expect(formulaFor(r), r.id).toBeDefined();
    }
    // Numbered by order, there is one such requirement for all sources.
    expect(signalRequirements(old(open(mapped)), cas).filter((r) => / stale when /.test(r.text)).map((r) => r.text)).toEqual([expect.stringMatching(/ from any one source stale when /)]);
    const p = open(mapped);
    const stale = formulaFor(projectRequirements(p).find((r) => / stale when /.test(r.text))!)!;
    expect(templateOf(stale, p)).toContain('<signal> from <publisher> stale');
    expect(templateOf(stale, sampleProject())).toBe(stale.template);
  });
  it('are the same when only one signal is worked out', () => {
    const p = open(mapped);
    expect(signalRequirements(aboutSignal(p, cas), cas)).toEqual(signalRequirements(p, cas));
  });
});

describe('one LRU more or less', () => {
  /** A fourth, which FCC-1 reads as its second source. */
  const fourth = (x: Scenario, d: InstanceDesign) => {
    let next = done(install(d, { name: 'ADC-X', title: '', typeId: 'ICD-LRU-0500', interfaceRevision: x.interface, diagram: { x: 0, y: 0 } }, x.newId));
    next = done(wire(next, next.devices.at(-1)!.id, 'P1', x.buses[0]));
    const message = next.messages.at(-1)!.id;
    next = done(transmit(next, message, { bus: x.buses[0], port: 'P1' }, x.newId));
    return done(subscribe(next, { messageId: message, device: x.fccs[0] }));
  };
  it('changes no ID and no text of the others', () => {
    const [before, after] = [open(mapped), open(fourth(s, mapped))];
    expect([changed(before, after), lost(before, after)]).toEqual([[], []]);
    expect(texts(after).size).toBeGreaterThan(texts(before).size);
  });
  it('taken out takes only its own away', () => {
    const [before, after] = [open(mapped), open(removeDevice(mapped, s.adcs[1]).design)];
    expect(changed(before, after)).toEqual([]);
    const own = projectRequirements(before).filter((r) => r.of?.message === s.messages[1]).map((r) => r.id);
    expect(new Set(lost(before, after))).toEqual(new Set(own));
  });
  it('taken out until one is left changes nothing about that one', () => {
    const one = removeDevice(removeDevice(mapped, s.adcs[1]).design, s.adcs[2]).design;
    expect(changed(open(mapped), open(one))).toEqual([]);
  });
  it('renamed changes the texts that name it, and no ID', () => {
    const [before, after] = [open(mapped), open(done(renameDevice(mapped, s.adcs[0], 'ADC-LEFT')))];
    expect([...texts(after).keys()]).toEqual([...texts(before).keys()]);
    for (const id of changed(before, after)) expect(texts(before).get(id)).toContain('ADC-L');
  });
  it('at a new revision with another name changes nothing about the others either', () => {
    let d = done(reviseFrom(mapped, s.interface, '1.3', s.newId));
    const own = d.interfaces[0].revisions[1].id;
    d = done(editInterface(d, own, (c) => ({ ...c, name: 'Air data, new' }), s.newId));
    const up = copy(d);
    up.devices.find((x) => x.id === s.adcs[1])!.interfaceRevision = own;
    expect(changed(open(d), open(up))).toEqual([]);
    expect(of(up).filter((t) => /with a resolution of/.test(t))).toEqual([expect.stringMatching(/^Each LRU with the interface Air data, new shall /)]);
  });
  it('that another one listens to changes nothing about what that one sends', () => {
    const d = done(subscribe(mapped, { messageId: s.messages[1], device: s.fccs[0] }));
    // ADC-L compares its value with that of ADC-C. Its interface has no input for that, so the record is put there by hand.
    const cross = copy(d);
    cross.subscriptions.push({ id: 'ICD-SUB-CROSS', messageId: s.messages[1], device: s.adcs[0] });
    const own = (x: InstanceDesign) => of(x).filter((t) => /^ADC-L software shall source/.test(t));
    expect(own(cross)).toEqual(own(d));
    expect(own(d)).toHaveLength(1);
  });
});

describe('an LRU without an interface', () => {
  const p = sampleProject();
  it('has the texts it always had, in both ways of making IDs', () => {
    for (const q of [p, old(p)]) {
      const { records: _records, ...bare } = q;
      expect(projectRequirements(withDesign(q, toInstances(sampleDesign())))).toEqual(projectRequirements(bare as Project));
    }
  });
  it('is named beside those that have one, and its own message stays as it was', () => {
    const d = copy(mapped);
    const other = { ...copy(d.definitions[0]), id: 'ICD-DEF-0777' };
    other.revisions = [{ ...other.revisions[0], id: 'ICD-DEF-0777-R1', name: 'Standby', encodings: [] }];
    d.definitions.push(other);
    d.messages.push({ id: 'ICD-MSG-0777', definition: 'ICD-DEF-0777-R1', publisher: s.fccs[3] });
    d.subscriptions.push({ id: 'ICD-SUB-0777-1011', messageId: 'ICD-MSG-0777', device: s.fccs[0] });
    const all = of(d);
    expect(all.find((t) => / with a resolution of /.test(t))).toMatch(/^Each of FCC-4 and the LRUs with the interface ADC-500 air data shall provide /);
    expect(all.filter((t) => / stale when /.test(t)).at(-1)).toContain(' in logical message Standby stale when ');
    expect(changed(open(d), open(removeDevice(d, s.adcs[1]).design))).toEqual([]);
  });
});
