// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { candidateOf, exportProblem } from '../src/core/baselines';
import { runChecks } from '../src/core/checks';
import { renamePort } from '../src/core/busEdit';
import { commitChanges, pendingChanges, withWords } from '../src/core/changes';
import { historyProblems, mergeProjects } from '../src/core/commits';
import { editHardwareUse, editTransmission, setDiscreteLinks } from '../src/core/designEdits';
import { beforeReplacing, deleteSignal, editSignal, formOf as signalForm, replacementOf, replaceSignal, signalReferences } from '../src/core/editSignal';
import { changeId, conflictId } from '../src/core/diff';
import { formOf, removeDiscrete, saveDiscrete } from '../src/core/discreteEdit';
import { editRecords } from '../src/core/editRecords';
import { hardwareFindings, scalingFindings } from '../src/core/instances/hardwareChecks';
import { removeDevice, upgrade } from '../src/core/instances/installations';
import { instanceFindings } from '../src/core/instances/findings';
import { editInterface, release, releaseProblems, reviseFrom } from '../src/core/instances/revisions';
import { dropInterface } from '../src/core/instances/fromExisting';
import type { Edited, HardwareContent, InstanceDesign, NewId } from '../src/core/instances/types';
import { aroundOf, importPackage } from '../src/core/library/import';
import { exportPackage, readPackage } from '../src/core/library/package';
import type { Project } from '../src/core/model/types';
import { rename } from '../src/core/rename';
import { checksum } from '../src/core/sha256';
import { named } from '../src/core/stored/names';
import { designOfStored, kept } from '../src/core/stored/records';
import { instanceShapeProblems, recordProblems } from '../src/core/stored/validate';
import * as copyOf from '../src/webview/model/workingCopy';
import { needsOf } from '../src/storage/newerForms';
import { setUpTables } from '../src/storage/postgresRepository';
import { SCHEMA } from '../src/storage/postgresTables';
import { EMPTY } from '../src/storage/repository';
import { readFolder } from './folder';
import { copy, threeAdcs } from './instances/fixtures';
import { J1, OUT, sharedHardware, sharedProject, WIDE } from './instances/hardwareFixture';
import { projectOf } from './instances/project';
import { servers, type Server } from './postgresServer';
import { checked, fromFiles, jsonRepository, postgresRepository, toFiles } from './present';
import { planCsv } from './sheetFixture';

/* Issue 408: hardware that a description says once, in all that is done with a project. */

const DATE = '2026-12-24T10:00:00Z';
const design = (p: Project): InstanceDesign => designOfStored(kept(p));
const made = (p: Project, ...edits: ((d: InstanceDesign, newId: NewId) => Edited)[]) => edits.reduce((q, e) => { const { project, result } = editRecords(q, e); expect(result.problems.join()).toBe(''); return project; }, p);
const committed = (p: Project, author = 'Ann') => commitChanges(p, pendingChanges(p).map(changeId), { author, message: `${author} did it`, date: DATE });
const id = (p: Project, name: string) => p.devices.find((x) => x.id === name)!.uid!;
const source = (p: Project, i = 0) => p.realizations.flatMap((r) => r.channels ?? [])[i].source;
const I = sharedHardware().d.interfaces[0].revisions[0].id;
/** What the shape of a project and its references say of it. */
const wrongIn = (d: InstanceDesign) => [...(['interfaces', 'realizations', 'discreteLinks', 'connectors'] as const).flatMap((k) => instanceShapeProblems(k, d[k]).map((x) => JSON.stringify([k, x]))), ...recordProblems(d).map((x) => x.text)];
const hardwareOf = (d: InstanceDesign, at = 0, revision = 0) => d.interfaces[at].revisions[revision].hardware!;
const changeHardware = (change: (h: HardwareContent) => void, revision = I) => (d: InstanceDesign, n: NewId) => editInterface(d, revision, (c) => { change(c.hardware!); return c; }, n);
/** The description, and before it what it sends. */
const released = [sharedHardware().definition, I].map((x) => (d: InstanceDesign) => release(d, x, 'A. Reviewer', '2026-12-24'));
const wider = (high: number) => changeHardware((h) => { h.analog![0].modes[0].end.range = { ...h.analog![0].modes[0].end.range!, high }; });
const OWN = [{ field: 'errors.offset', value: { value: 9, unit: 'LSB', basis: 'measured' }, reason: 'Measured on this unit' }];
const ownOffset = (p: Project) => editHardwareUse(p, 'realizations/ICD-PHY-0710/ICD-PHY-0710-A1/source', (u) => ({ ...u, own: copy(OWN) }));
const lost = (d: InstanceDesign) => hardwareFindings(d).filter((x) => x.rule === 'reference').map((x) => x.text);
/** The whole values of everything an LRU has, whichever way they are stored. */
const whole = (p: Project) => { const bare = (x: unknown) => JSON.parse(JSON.stringify(x, (k, v) => (['use', 'sourceUse', 'receiverUse', 'fromWire', 'toWire'].includes(k) ? undefined : v)) as string); return bare([p.connectors, p.discreteLinks, p.realizations.map((r) => r.channels)]); };

describe('what is stored', () => {
  it('has the shape of a project, and wrong ones are refused', () => {
    const { d } = sharedHardware();
    expect(wrongIn(d)).toEqual([]);
    const wrong = (change: (d: any) => void) => { const x = copy(d) as any; change(x); return wrongIn(x).join('\n'); };
    expect(wrong((x) => { delete x.connectors[0].use; })).toMatch(/connectors/);
    expect(wrong((x) => { delete x.discreteLinks[0].discretes[0].fromWire; })).toMatch(/activeState/);
    expect(wrong((x) => { x.realizations.at(-1).channels[0].source.use.own = [{ field: 'range', value: 1 }]; })).toMatch(/reason/);
    expect(wrong((x) => { delete x.realizations.at(-1).channels[0].source.use; })).not.toBe('');
    expect(wrong((x) => { x.interfaces[0].revisions[0].hardware.discretes[0].side = 'both'; })).toMatch(/side/);
  });

  it('needs its name in the list, for each of the three kinds, and in what is committed or was once', () => {
    const { d } = sharedHardware();
    const plain = { ...threeAdcs().d, committed: {}, history: [], baselines: [] };
    expect(needsOf(plain)).toEqual([]);
    for (const k of ['interfaces', 'realizations', 'discreteLinks', 'connectors'] as const) {
      expect(needsOf({ ...plain, [k]: d[k] }), k).toEqual(['shared-hardware']);
      expect(needsOf({ ...plain, committed: { [k]: d[k] } }), k).toEqual(['shared-hardware']);
      expect(needsOf({ ...plain, baselines: [{ snapshot: { [k]: d[k] } }] }), k).toEqual(['shared-hardware']);
    }
    const change = (path: string[], after: unknown) => needsOf({ ...plain, history: [{ changes: [{ path, after }] }] });
    expect(change(['connectors', 'x', 'use', 'mode'], 'a')).toEqual(['shared-hardware']);
    expect(change(['connectors', 'x'], d.connectors[0])).toEqual(['shared-hardware']);
    expect(change(['realizations', 'x', 'channels', 'a', 'source', 'use', 'mode'], 'a')).toEqual(['shared-hardware']);
    expect(change(['connectors', 'x', 'pins', 'use'], ['a'])).toEqual([]);
  });

  it('is in the checksum, and a project without any has the one it had', () => {
    const { p } = sharedProject();
    expect(checksum(design(ownOffset(p)))).not.toBe(checksum(design(p)));
    expect(JSON.stringify(kept(projectOf(threeAdcs().d)))).not.toMatch(/"(hardware|use|sourceUse|receiverUse|fromWire|toWire)":/);
  });
});

describe('an edit of the description', () => {
  it('reaches every LRU, and numbers what is new', () => {
    const { p } = sharedProject();
    const q = made(p, wider(8));
    expect([0, 1, 2].map((i) => source(q, i).range!.high)).toEqual([8, 8, 8]);
    expect(pendingChanges(q).map((c) => c.path[0])).toEqual(['interfaces']);
    const r = made(p, changeHardware((h) => {
      h.connectors!.push({ id: '', name: 'Test', configurable: [], ref: 'J2', type: 'DE-9', gender: 'socket', pins: {} });
      h.discretes!.push({ ...copy(h.discretes![0]), id: '', name: 'Second', modes: [{ id: '', name: 'Usual', rows: [] }], wires: [{ id: '', name: 'Second', contact: { connector: 'J2', pin: '1' } }] });
    }));
    const h = hardwareOf(design(r));
    expect([h.connectors![1].id, h.discretes![1].id, h.discretes![1].modes[0].id, h.discretes![1].wires[0].id]).toEqual(['H4', 'H5', 'H5-M1', 'H5-W1'].map((x) => J1.replace('H1', x)));
    expect(h.discretes![1].wires[0].contact!.connector).toBe(J1.replace('H1', 'H4'));
  });

  it('is refused where it names what is not there', () => {
    const { p } = sharedProject();
    const problems = (change: (h: HardwareContent) => void) => editRecords(p, changeHardware(change)).result.problems.join('\n');
    expect(problems((h) => { h.analog![0].port = 'AN9'; })).toContain('at the port AN9');
    expect(problems((h) => { h.connectors![0].type = 'none'; })).toContain('connector type none, which does not exist');
    expect(problems((h) => { h.discretes![0].wires[0].contact!.pin = '77'; })).toContain('contact 77');
    expect(problems((h) => { h.analog![0].modes = []; })).toContain('has no mode');
    expect(problems((h) => { h.analog![0].modes[0].scaling!.signalId = 'ICD-SIG-9999'; })).toContain('ICD-SIG-9999');
  });

  it('that takes a used part away is refused', () => {
    const { p } = sharedProject();
    expect(editRecords(p, changeHardware((h) => { h.discretes = []; })).result.problems.join()).toContain('Valid output');
  });

  it('of a new revision reaches only who moves to it, and own values go along', () => {
    let { p } = sharedProject();
    p = made(ownOffset(p), ...released, (d, n) => reviseFrom(d, I, '1.3', n));
    const next = design(p).interfaces[0].revisions[1].id;
    p = made(p, changeHardware((h) => { h.analog![0].modes[0].end.range = { low: 0, high: 8 }; }, next));
    expect(source(p).range!.high).not.toBe(8);
    const q = made(p, (d, n) => upgrade(d, [id(p, 'ADC-L')], next, n));
    expect([source(q).range!.high, source(q).errors!.offset!.value, source(q, 1).range!.high === 8]).toEqual([8, 9, false]);
    expect(source(q).use).toEqual({ of: OUT, mode: WIDE, own: OWN });
    expect(hardwareFindings(design(q))).toEqual([]);
  });
});

describe('what is done with an LRU', () => {
  it('that gets another name keeps its hardware', () => {
    const { p } = sharedProject();
    const q = rename(p, 'devices', 'ADC-L', 'ADC-LEFT');
    expect(q.connectors[0]).toEqual({ ...p.connectors[0], dev: 'ADC-LEFT' });
    expect(design(q).connectors).toEqual(design(p).connectors);
    const r = renamePort(p, { device: 'ADC-L', name: 'ALT', bus: 'ANA-1', index: p.devices.find((x) => x.id === 'ADC-L')!.ports.findIndex((x) => x.name === 'ALT') } as never, 'ALTITUDE');
    expect(source(r).port).toBe('ALTITUDE');
    expect(design(r).realizations).toEqual(design(p).realizations);
    const s = rename(p, 'buses', 'ANA-1', 'ANALOG-1');
    expect(s.connectors[0].pins[3][1]).toBe('ANALOG-1');
    expect(design(s).connectors).toEqual(design(p).connectors);
  });

  it('that no longer has a description keeps the values as its own', () => {
    const { p } = sharedProject();
    const q = made(p, (d) => dropInterface(d, id(p, 'ADC-L')));
    const mine = (x: Project) => whole({ ...x, connectors: x.connectors.filter((c) => c.dev === 'ADC-L') });
    expect(mine(q)[0]).toEqual(mine(p)[0]);
    expect(q.connectors[0].use).toBeUndefined();
    expect(q.connectors[1].use).toEqual({ of: J1 });
    expect(source(q).use).toBeUndefined();
    expect(source(q).range).toEqual(source(p).range);
    expect(lost(design(q))).toEqual([]);
  });

  it('that is removed takes its own along and leaves the description and the others', () => {
    const at = sharedProject().p;
    // Its wire goes first, as for any other LRU.
    const p = setDiscreteLinks(at, at.discreteLinks.slice(1));
    const d = design(made(p, (x) => removeDevice(x, id(p, 'ADC-L'))));
    expect(d.connectors).toEqual(design(p).connectors.slice(1));
    expect(d.discreteLinks).toEqual(design(p).discreteLinks);
    expect(hardwareOf(d)).toEqual(hardwareOf(design(p)));
    expect(lost(d)).toEqual([]);
  });
});

describe('Checks', () => {
  const { d } = sharedHardware();
  const found = (change: (d: any) => void) => { const x = copy(d) as any; change(x); return instanceFindings(x).filter((f) => ['hardware', 'reference', 'value'].includes(f.rule)).map((f) => `${f.level} ${f.rule}: ${f.text}`).join('\n'); };
  const use = (x: any) => x.realizations.find((r: any) => r.id === 'ICD-PHY-0710').channels[0].source.use;
  it('says nothing of hardware that fits', () => expect(hardwareFindings(d)).toEqual([]));
  it('names a part that is gone, and an own value that cannot be', () => {
    expect(found((x) => { x.connectors[0].use.of = 'ICD-IFC-1-H99'; })).toMatch(/Error reference: .*J1 at ADC-L/);
    expect(found((x) => { use(x).own = [{ field: 'range', value: { low: 0, high: 1 }, reason: 'x' }]; })).toMatch(/Error value: .*does not allow/);
    expect(found((x) => { use(x).own = [{ ...OWN[0], reason: ' ' }]; })).toMatch(/Error value: .*why/i);
    expect(found((x) => { use(x).own = [{ ...OWN[0], value: 'much' }]; })).toMatch(/Error value: .*"much" cannot be/);
    expect(found((x) => { use(x).own = [OWN[0], OWN[0]]; })).toMatch(/Error value: .*twice/);
  });
  it('does not work with a value that cannot be', () => {
    const x = copy(d) as any;
    use(x).own = [{ ...OWN[0], value: 'much' }];
    expect(source(projectOf(x)).errors!.offset).toEqual(hardwareOf(d).analog![0].modes[0].end.errors!.offset);
  });
  it('holds the receiver against the source, which counts', () => {
    expect(found((x) => { x.interfaces[1].revisions[0].hardware.discretes[0].wires[0].activeState = 'Open'; })).toMatch(/Error hardware: .*the other way round/);
    expect(found((x) => { x.discreteLinks[1].discretes[0].pins = 'J1-8'; })).toMatch(/Warning hardware: .*contact 6 of J1/);
  });
});

describe('Undo and the gate of the window', () => {
  const start = () => copyOf.open(sharedProject().p, { session: 1, base: 'v0' }).state;
  it('takes back an own value, and refuses a shared one that says nothing', () => {
    const s = start();
    const step = copyOf.edit(s, ownOffset, {}) as { state: copyOf.State };
    expect(source(step.state.working!).use!.own).toHaveLength(1);
    expect(design((copyOf.undo(step.state, {}) as { state: copyOf.State }).state.working!)).toEqual(design(s.working!));
    const refused = copyOf.edit(s, (p) => editTransmission(p, (r) => r.id === 'ICD-PHY-0710', (r) => ({ ...r, channels: r.channels!.map((c) => ({ ...c, source: { ...c.source, range: { low: 0, high: 1 } } })) })), {});
    expect(refused).toHaveProperty('refused', expect.stringContaining('"Range at the pins"'));
    expect(copyOf.edit(s, ownOffset, { readOnly: 'Reading only' })).toEqual({ refused: 'Reading only' });
  });
});

describe('the form of a discrete', () => {
  const { p, discretes: [one] } = sharedProject();
  const form = formOf(p, one)!;
  it('saves what is of this wire, and leaves the values of the description there', () => {
    const q = saveDiscrete(p, { ...form, trueLabel: 'Good' });
    expect(q.discreteLinks[0].discretes[0]).toMatchObject({ trueLabel: 'Good', activeState: 'Ground' });
    const [was, now] = [design(p), design(q)];
    expect(now.discreteLinks[0]).toEqual({ ...was.discreteLinks[0], discretes: [{ ...was.discreteLinks[0].discretes[0], trueLabel: 'Good' }] });
    expect(now.connectors).toEqual(was.connectors);
    expect(now.interfaces).toEqual(was.interfaces);
  });
  it('does not change one of them without a word', () => {
    expect(() => saveDiscrete(p, { ...form, activeState: 'Open' })).toThrow(/"Active when the wire is"/);
  });
  it('removes it, and the contact stays what the description says', () => {
    const q = removeDiscrete(p, 'DISC-1', one);
    // The port of the contact is wired to nothing now.
    expect(q.connectors[0].pins[6]?.slice(0, 3)).toEqual(['VALID', '', 'Out']);
    expect(lost(design(q))).toEqual([]);
  });
});

it('a spreadsheet does not change a shared value, and says why', async () => {
  const { p } = sharedProject();
  const got = await planCsv(p, { Connectors: 'LRU,Connector,Connector type,Contacts\nADC-L,J1,DA-15,Male\n' });
  expect(design(got.project).connectors).toEqual(design(p).connectors);
  expect(JSON.stringify(got)).toContain('is said by the description');
});

describe('commits and releases', () => {
  it('hold what was changed, by value, and can be read again', () => {
    const { p } = sharedProject();
    const q = ownOffset(p);
    const [change, ...more] = pendingChanges(q);
    expect([more, change.path.slice(0, 1)]).toEqual([[], ['realizations']]);
    expect(JSON.stringify(withWords(p, change as never, [q]))).toContain('Measured on this unit');
    const done = committed(q);
    expect([pendingChanges(done), historyProblems(done)]).toEqual([[], []]);
    expect((done.committed.realizations as Project['realizations']).flatMap((x) => x.channels ?? [])[0].source.errors).toEqual(source(q).errors);
    const c = candidateOf(done);
    const label: Project = { ...done, baselines: [{ label: '1.0', format: 4, state: 'Released', date: DATE, checksum: c.checksum, revision: c.revision, snapshot: copy(kept(done).committed) } as never] };
    const b = label.baselines[0];
    expect(exportProblem(b)).toBeUndefined();
    // Later edits of the description do not reach into it.
    const later = committed(made(label, wider(8)));
    expect(later.baselines[0]).toEqual(b);
    expect(exportProblem(later.baselines[0])).toBeUndefined();
    const back = fromFiles(toFiles(later));
    expect([back.baselines[0].checksum, historyProblems(back)]).toEqual([b.checksum, []]);
  });
});

describe('two people', () => {
  const both = (base: Project, mine: Project, disk: Project, pick?: 'local' | 'disk') => {
    const first = mergeProjects(base, mine, disk);
    return pick ? mergeProjects(base, mine, disk, Object.fromEntries(first.conflicts.map((c) => [conflictId(c), pick]))) : first;
  };
  it('who change the description and one LRU both get through', () => {
    const { p } = sharedProject();
    const { merged, conflicts } = both(p, made(p, wider(8)), ownOffset(p));
    expect(conflicts).toEqual([]);
    expect([source(merged).range!.high, source(merged).errors!.offset!.value, source(merged, 1).range!.high]).toEqual([8, 9, 8]);
  });
  it('who change the same shared value are asked once, not for each LRU', () => {
    const { p } = sharedProject();
    const [mine, disk] = [made(p, wider(8)), made(p, wider(7))];
    expect(both(p, mine, disk).conflicts).toHaveLength(1);
    expect(source(both(p, mine, disk, 'disk').merged, 2).range!.high).toBe(7);
  });
  it('who add a part each get both, with an ID each', () => {
    const { p } = sharedProject();
    const plug = (ref: string) => changeHardware((h) => { h.connectors!.push({ id: '', name: ref, configurable: [], ref, type: 'DE-9', gender: 'pin', pins: {} }); });
    const { merged } = both(p, made(p, plug('J2')), made(p, plug('J3')));
    const all = hardwareOf(design(merged)).connectors!;
    expect(all.map((c) => c.ref).sort()).toEqual(['J1', 'J2', 'J3']);
    expect(new Set(all.map((c) => c.id)).size).toBe(3);
  });
  it('of whom one takes the description away lose no value', () => {
    const { p } = sharedProject();
    const without = made(p, (d) => dropInterface(d, id(p, 'ADC-L')));
    for (const [mine, disk] of [[without, ownOffset(p)], [ownOffset(p), without]]) for (const pick of ['local', 'disk'] as const) {
      const { merged } = both(p, mine, disk, pick);
      expect(lost(design(merged))).toEqual([]);
      expect(source(merged).range).toEqual(source(p).range);
      expect(wrongIn(design(merged))).toEqual([]);
    }
  });
});

describe('a library package', () => {
  const library = { namespace: 'example-avionics-482137', supplier: 'Example Avionics' };
  const packed = () => {
    const { d } = sharedHardware();
    d.connectorTypes = [{ id: 'own-1', label: 'Own plug', family: 'Custom', standard: '', shape: 'D', rows: [5, 4], labels: 'numbers' }, { id: 'own-2', label: 'Not used', family: 'Custom', standard: '', shape: 'D', rows: [5], labels: 'numbers' }];
    hardwareOf(d).connectors![0].type = 'own-1';
    const x = exportPackage(design(made(projectOf(d), ...released)), I, library, 'ICD-500 rev C');
    expect(x.problems.join('; ')).toBe('');
    return x;
  };
  it('brings the hardware to another project, and the same one again adds nothing', () => {
    const read = readPackage(packed().text);
    expect(read.problems).toEqual([]);
    const { d } = threeAdcs();
    const empty = projectOf({ ...d, signals: [], deviceTypes: [], definitions: [], interfaces: [], messages: [], subscriptions: [], realizations: [], mappings: [], devices: d.devices.filter((x) => x.name!.startsWith('FCC')) });
    const take = (p: Project) => { let states: string[] = []; const { project } = editRecords(p, (y, n) => { const r = importPackage(y, read.pack!, aroundOf(p), n, { asRequired: true }); states = [...new Set(r.rows.map((x) => x.state))]; expect(r.problems.join('; ')).toBe(''); return r; }); return { project, states }; };
    const first = take(empty);
    const got = design(first.project);
    const h = hardwareOf(got);
    expect(h.connectors![0].pins).toEqual(hardwareOf(sharedHardware().d).connectors![0].pins);
    expect(h.discretes![0].wires[0].contact!.connector).toBe(h.connectors![0].id);
    expect(h.analog![0].modes[0].end.pins!.connector).toBe(h.connectors![0].id);
    expect([h.connectors![0].type, got.connectorTypes.map((t) => t.id)]).toEqual(['own-1', ['own-1']]);
    expect(got.signals.map((s) => s.id)).toContain(h.analog![0].modes[0].scaling!.signalId);
    expect(wrongIn(got)).toEqual([]);
    const again = take(first.project);
    expect([again.states, design(again.project)]).toEqual([['same'], got]);
  });
});

describe('a folder', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-hardware-')); });
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const repo = () => checked(jsonRepository(dir));
  const head = () => { const { formatVersion, needs } = JSON.parse(readFolder(dir)['project.json']) as { formatVersion: number; needs?: string[] }; return [formatVersion, needs]; };

  it('without any stays as it is, byte for byte, and one with it says so and asks first', async () => {
    const plain = projectOf(threeAdcs({ released: false }).d);
    await repo().save(plain, EMPTY);
    const before = readFolder(dir);
    expect(head()).toEqual([5, undefined]);
    const { project, revision } = (await repo().load())!;
    expect(await repo().conversion!(project)).toBeUndefined();
    await repo().save(project, revision);
    expect(readFolder(dir)).toEqual(before);
    const p = { ...sharedProject().p, history: project.history, baselines: project.baselines };
    expect(await repo().conversion!(p)).toMatch(/hardware that a description says for several LRUs/);
    await repo().save(p, revision);
    expect(head()).toEqual([7, ['shared-hardware']]);
    const back = (await repo().load())!;
    expect(design(back.project)).toEqual(design(p));
    expect(whole(named(back.project))).toEqual(whole(p));
    const files = readFolder(dir);
    await repo().save(back.project, back.revision);
    expect(readFolder(dir)).toEqual(files);
    expect(JSON.stringify(files['connectors.json'] ?? '')).not.toContain('CAN_H');
  });

  it('takes an edit for one LRU without touching the others', async () => {
    const { p } = sharedProject();
    await repo().save(p, EMPTY);
    const before = readFolder(dir);
    const r = repo();
    const known = (await r.load())!;
    await r.change!(({ project }) => ownOffset(named(project)), { base: known.revision, known: known.project });
    const after = readFolder(dir);
    expect(Object.keys(after).filter((f) => after[f] !== before[f] && f !== 'people.json')).toHaveLength(1);
    expect(source(named((await repo().load())!.project)).use!.own).toEqual(OWN);
  });
});

describe.each(servers)('a database, on %s', (_name, start) => {
  let server: Server;
  const open = (n: string) => checked(postgresRepository(n, { connect: () => server.connect(), user: 'me' }));
  beforeAll(async () => { server = await start(); const c = await server.connect(); await setUpTables(c); c.close(); }, 60_000);
  afterAll(async () => { await server?.stop(); });

  it('holds the same, and says by name what it needs', async () => {
    const { p } = sharedProject();
    await open('p').save(p, EMPTY);
    await open('plain').save(projectOf(threeAdcs().d), EMPTY);
    const needs = await server.sql(`select p.name, p.format, x.value::text as needs from ${SCHEMA}.projects p left join ${SCHEMA}.project_parts x on x.project_id = p.id and x.name = 'needs' order by p.name`);
    expect(needs.map((x) => [x.name, Number(x.format) === 7, x.needs])).toEqual([['p', true, '["shared-hardware"]'], ['plain', false, null]]);
    const r = open('p');
    const known = (await r.load())!;
    expect(design(known.project)).toEqual(design(p));
    expect(whole(named(known.project))).toEqual(whole(p));
    await r.change!(({ project }) => ownOffset(named(project)), { base: known.revision, known: known.project });
    const back = (await open('p').load())!.project;
    expect([source(back).use!.own, source(back, 1).use!.own]).toEqual([OWN, undefined]);
  });
});

describe('the signal of a scaling', () => {
  const LONE = 'ICD-SIG-777777';
  /** A signal that no message has, for which the second mode of the altitude output has a scaling. */
  const withLone = () => {
    const { d } = sharedHardware();
    d.signals.push({ ...copy(d.signals[0]), id: LONE, name: '[Lone]' });
    hardwareOf(d).analog![0].modes[1].scaling = { signalId: LONE, engLow: 0, engHigh: 1, elecLow: 0, elecHigh: 5 };
    return d;
  };

  it('is not deleted, and the description is named', () => {
    const p = projectOf(withLone());
    const [x] = p.records!.interfaces;
    expect(signalReferences(p, LONE)).toEqual([{ text: `The description ${x.revisions[0].name} ${x.revisions[0].label} has a scaling for it, at Altitude output`, screen: 'descriptions', target: { interface: x.id, revision: I, tab: 'ports' } }]);
    expect(deleteSignal(p, LONE)).toBe(p);
    const without = made(p, changeHardware((h) => { delete h.analog![0].modes[1].scaling; }));
    expect(design(deleteSignal(without, LONE)).signals.map((s) => s.id)).not.toContain(LONE);
  });

  it('is not deleted where only the step that a need takes, or a message that no LRU sends, names it', () => {
    const { d } = sharedHardware();
    d.signals.push({ ...copy(d.signals[0]), id: LONE, name: '[Lone]' });
    d.interfaces[1].revisions[0].inputs.push({ id: 'ICD-IFC-0700-I1', name: 'Air data', accepts: ['ICD-DEF-0799-R1'], required: false, ports: [], resolution: [{ signalId: LONE, value: 2 }] });
    d.definitions.push({ id: 'ICD-DEF-0799', revisions: [{ ...copy(d.definitions[0].revisions[0]), id: 'ICD-DEF-0799-R1', name: 'Other', signalIds: [LONE], encodings: [] }] });
    const p = projectOf(d);
    expect(signalReferences(p, LONE).map((x) => x.text)).toEqual([expect.stringMatching(/^Other \S+, which no LRU sends now, holds it$/), expect.stringMatching(/^The description FCC-700 inputs 1 says which step of it is enough, at Air data$/)]);
    expect(deleteSignal(p, LONE)).toBe(p);
  });

  it('is asked about and found by Checks when one person deletes it and another one needs it', () => {
    const base = committed(made(projectOf(withLone()), changeHardware((h) => { delete h.analog![0].modes[1].scaling; })));
    const ann = committed(deleteSignal(base, LONE));
    const ben = committed(made(base, changeHardware((h) => { h.analog![0].modes[1].scaling = { signalId: LONE, engLow: 0, engHigh: 1, elecLow: 0, elecHigh: 5 }; })), 'Ben');
    const { merged, conflicts, notes } = mergeProjects(base, ann, ben);
    expect(conflicts).toEqual([]);
    expect(notes.join()).toContain('ADC-500 air data names [Lone], which does not exist.');
    expect(scalingFindings(design(merged))).toEqual([expect.objectContaining({ level: 'Error', text: expect.stringContaining(`5 V, in the description`), revision: I })]);
    expect(runChecks(named(merged)).findings.filter((f) => f.where === 'descriptions').map((f) => f.text)).toEqual([expect.stringContaining(LONE)]);
  });

  const faster = (p: Project, signal: string) => replaceSignal(p, signal, { ...signalForm(p.signals.find((s) => s.id === signal)!), rateHz: '3' });
  const scalings = (p: Project) => p.realizations.flatMap((r) => r.channels ?? []).map((c) => c.scaling);

  it('follows a replaced signal in a description in work, and the channels keep it from there', () => {
    const { p, signal } = sharedProject();
    const q = faster(p, signal);
    const by = q.signals.at(-1)!.id;
    expect(by).not.toBe(signal);
    expect(hardwareOf(design(q)).analog![0].modes[0].scaling).toEqual({ ...hardwareOf(design(p)).analog![0].modes[0].scaling, signalId: by });
    const stored = design(q).realizations.flatMap((r) => r.channels ?? []);
    expect(stored.map((c) => [c.signalId, c.scaling])).toEqual([[by, undefined], [by, undefined], [by, undefined]]);
    expect(scalings(q)).toEqual(scalings(p));
    expect(scalings(fromFiles(toFiles(q)))).toEqual(scalings(p));
    expect(scalingFindings(design(q))).toEqual([]);
    expect(replacementOf(p, signal, { ...signalForm(p.signals.find((s) => s.id === signal)!), rateHz: '3' })!.follows.filter((x) => x.includes('description'))).toEqual(['What the description ADC-500 air data 1.2 says of it']);
    // As it was before, for what is compared with it.
    expect(design(beforeReplacing(q, q.signals.find((s) => s.id === signal)!, by)).interfaces).toEqual(design(p).interfaces);
  });

  it('stays in a released description, which Checks then says, and no value is lost', () => {
    const { p, signal } = sharedProject({ released: true });
    const q = faster(p, signal);
    expect(design(q).interfaces).toEqual(design(p).interfaces);
    expect(scalings(q)).toEqual(scalings(p));
    expect(scalingFindings(design(q))).toEqual([expect.objectContaining({ level: 'Warning', text: expect.stringMatching(new RegExp(`\\(${signal}\\), which was replaced by ${q.signals.at(-1)!.id}\\. .* takes a new revision of it\\.$`)) })]);
    expect(replacementOf(p, signal, { ...signalForm(p.signals.find((s) => s.id === signal)!), rateHz: '3' })!.attention.join()).toContain('A channel with the new signal does not have it from the description.');
  });

  it('is found by Checks when one person replaces it while another one enters it', () => {
    const start = sharedProject();
    const base = committed(made(start.p, changeHardware((h) => { delete h.analog![0].modes[0].scaling; })));
    const ann = committed(faster(base, start.signal));
    const ben = committed(made(base, changeHardware((h) => { h.analog![0].modes[1].scaling = { signalId: start.signal, engLow: 0, engHigh: 1, elecLow: 0, elecHigh: 5 }; })), 'Ben');
    const { merged, conflicts } = mergeProjects(base, ann, ben);
    expect(conflicts).toEqual([]);
    expect(scalingFindings(design(merged)).map((f) => f.level)).toEqual(['Warning']);
    expect(releaseProblems(design(merged), I).join()).toContain('which is retired');
  });

  it('keeps its name out of it: a rename changes no description', () => {
    const { p, signal } = sharedProject();
    const q = { ...p, committed: { ...p.committed, signals: [] } };
    const next = editSignal(q, signal, { ...signalForm(q.signals.find((s) => s.id === signal)!), name: 'Other name' });
    expect(next.signals.find((s) => s.id === signal)!.name).toBe('[Other name]');
    expect(design(next).interfaces).toEqual(design(p).interfaces);
    expect(scalings(next)).toEqual(scalings(p));
  });

  it('goes with the step that a need takes, beside that of a released message', () => {
    const { d, signal } = sharedHardware();
    const [old] = d.definitions.filter((x) => x.revisions[0].signalIds.includes(signal));
    const frozen = { ...copy(old.revisions[0]), id: 'ICD-DEF-0799-R1', state: 'released' as const };
    d.definitions.push({ id: 'ICD-DEF-0799', revisions: [frozen] });
    const need = (n: number, accepts: string[]) => ({ id: `ICD-IFC-0700-I${n}`, name: `Air data ${n}`, accepts, required: false, ports: [], resolution: [{ signalId: signal, value: 2 }] });
    d.interfaces[1].revisions[0].inputs.push(need(1, [old.revisions[0].id]), need(2, [old.revisions[0].id, frozen.id]), need(3, [frozen.id]));
    const p = projectOf(d);
    const q = faster(p, signal);
    const by = q.signals.at(-1)!.id;
    expect(design(q).interfaces[1].revisions[0].inputs.map((i) => i.resolution!.map((x) => [x.signalId, x.value]))).toEqual([[[by, 2]], [[signal, 2], [by, 2]], [[signal, 2]]]);
  });
});
