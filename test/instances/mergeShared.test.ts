// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { named, stored } from '../../src/core/stored/names';
import { asRead, designOfStored, kept, opened, withDesign } from '../../src/core/stored/records';
import { commitChanges, designAt, pendingChanges, withWords } from '../../src/core/changes';
import { runChecks } from '../../src/core/checks';
import { historyProblems, identityOf, mergeProjects } from '../../src/core/commits';
import { changeId, conflictId } from '../../src/core/diff';
import { separate } from '../../src/core/instances/consolidate';
import { dropInterface } from '../../src/core/instances/fromExisting';
import { removeDevice, setValue } from '../../src/core/instances/installations';
import { editDefinition, release, removeRevision, reviseFrom } from '../../src/core/instances/revisions';
import { shownFindings } from '../../src/core/instances/shown';
import { changeSource, subscribe } from '../../src/core/instances/subscriptions';
import type { DefinitionContent, Edited, InstanceDesign, NewId } from '../../src/core/instances/types';
import { sampleProject } from '../../src/webview/model/sample';
import type { Project } from '../../src/core/model/types';
import { editRecords } from '../../src/core/editRecords';
import { byHand } from '../present';
import { threeAdcs, withConfiguration } from './fixtures';
import { projectOf } from './project';

/** Two people with one project, who change the same shared records before either sees the other's work. */

const design = (p: Project) => designOfStored(kept(p));
const made = (p: Project, ...edits: ((d: InstanceDesign, newId: NewId) => Edited)[]) => edits.reduce((q, e) => {
  const { project, result } = editRecords(q, e);
  expect(result.problems).toEqual([]);
  return project;
}, p);
const committed = (p: Project, author: string) => commitChanges(p, pendingChanges(p).map(changeId), { author, message: `${author} did it`, date: '2026-12-24T10:00:00Z' });
const content = (change: (c: DefinitionContent) => void) => (c: DefinitionContent) => { change(c); return c; };
const rate = (id: string, hz: number) => (d: InstanceDesign, n: NewId) => editDefinition(d, id, content((c) => { c.encodings[0].frames[0].rateHz = hz; }), n);
const released = (id: string, by: string) => (d: InstanceDesign) => release(d, id, by, '2026-12-24');
const rateOf = (p: Project, revision: string) => design(p).definitions.flatMap((x) => x.revisions).find((r) => r.id === revision)?.encodings[0].frames[0].rateHz;
const errors = (p: Project) => shownFindings(p, design(p)).filter((f) => f.level === 'Error').map((f) => f.text);
const labels = (p: Project) => design(p).definitions[0].revisions.map((r) => `${r.label} ${r.state}`);
const both = (base: Project, mine: Project, disk: Project, pick?: 'local' | 'disk') => {
  const first = mergeProjects(base, mine, disk);
  return pick ? mergeProjects(base, mine, disk, Object.fromEntries(first.conflicts.map((c) => [conflictId(c), pick]))) : first;
};
const start = (o = {}) => { const s = threeAdcs({ released: false, ...o }); return { ...s, p: projectOf(s.d) }; };

describe('two people who change one shared definition', () => {
  it('are asked about the same value, by name, revision and LRU', () => {
    const { p, definition } = start();
    const [mine, disk] = [made(p, rate(definition, 20)), made(p, rate(definition, 10))];
    const { conflicts } = both(p, mine, disk);
    expect(conflicts).toHaveLength(1);
    expect(withWords(p, conflicts[0], [mine, disk]).said).toEqual([{ path: ['Message definition', 'AirData_Status', '1.2 · Rate, for ADC-L, ADC-C, ADC-R'], base: '50 Hz', local: '20 Hz', disk: '10 Hz' }]);
    expect(rateOf(both(p, mine, disk, 'local').merged, definition)).toBe(20);
    expect(rateOf(both(p, mine, disk, 'disk').merged, definition)).toBe(10);
  });

  it('keep both where they changed different values', () => {
    const { p, definition } = start();
    const { merged, conflicts, notes } = both(p, made(p, rate(definition, 20)), made(p, (d, n) => editDefinition(d, definition, content((c) => { c.description = 'Other words'; }), n)));
    expect([conflicts, notes, rateOf(merged, definition)]).toEqual([[], [], 20]);
    expect(design(merged).definitions[0].revisions[0].description).toBe('Other words');
  });

  it('do not change what the other released: the edits go into a new revision', () => {
    const { p, definition } = start();
    const disk = committed(made(p, released(definition, 'Ann')), 'Ann');
    for (const mine of [made(p, rate(definition, 20)), committed(made(p, rate(definition, 20)), 'Own')]) {
      const { merged, conflicts, notes } = both(p, mine, disk);
      expect(conflicts).toEqual([]);
      expect(labels(merged)).toEqual(['1.2 released', '1.3 working']);
      expect(rateOf(merged, definition)).toBe(50);
      expect(design(merged).definitions[0].revisions[1]).toMatchObject({ basedOn: definition, encodings: [{ frames: [{ rateHz: 20 }] }] });
      expect(notes.join()).toContain('AirData_Status 1.2 was released by Ann meanwhile, so it stays as it was released. Your edits of it are in AirData_Status 1.3, which no LRU uses yet.');
      expect(errors(merged)).toEqual([]);
      expect(historyProblems(merged)).toEqual([]);
      if (mine.history.length) expect(pendingChanges(merged)).toEqual([]);
      expect(errors(named(opened(kept(merged))))).toEqual([]);
    }
  });

  it('are asked once about a revision that is released here and was changed there', () => {
    const { p, definition } = start();
    const mine = committed(made(p, released(definition, 'Own')), 'Own');
    const disk = committed(made(p, rate(definition, 10)), 'Ann');
    const { conflicts } = both(p, mine, disk);
    expect(conflicts.map((c) => c.path.length)).toEqual([4]);
    const said = withWords(p, conflicts[0], [mine, disk]).said;
    expect(said.map((x) => [x.path.at(-1), x.base, x.local, x.disk])).toEqual([
      ['1.2 · state', 'working', 'released by Own, 2026-12-24', 'working'], ['1.2 · Rate, for ADC-L, ADC-C, ADC-R', '50 Hz', '50 Hz', '10 Hz'],
    ]);
    for (const [pick, state, hz] of [['local', '1.2 released', 50], ['disk', '1.2 working', 10]] as const) {
      const { merged } = both(p, mine, disk, pick);
      expect([labels(merged), rateOf(merged, definition), errors(merged), historyProblems(merged)]).toEqual([[state], hz, [], []]);
    }
  });

  it('do not lose a revision that the other released, when they removed it', () => {
    const { p, definition } = start();
    const base = made(p, released(definition, 'Ann'), (d, n) => reviseFrom(d, definition, '1.3', n));
    const next = design(base).definitions[0].revisions[1].id;
    const { merged, conflicts, notes } = both(base, made(base, (d) => removeRevision(d, next)), made(base, released(next, 'Ann')));
    expect([conflicts, labels(merged), errors(merged)]).toEqual([[], ['1.2 released', '1.3 released'], []]);
    expect(notes.join()).toContain('AirData_Status 1.3 was released by Ann meanwhile, so it stays, though you removed it.');
  });

  it('keep both new revisions, with an ID and a label of its own for each', () => {
    const { p, definition } = start({ released: true });
    const revised = (hz: number) => { const q = made(p, (d, n) => reviseFrom(d, definition, '1.3', n)); return committed(made(q, rate(design(q).definitions[0].revisions[1].id, hz)), `By ${hz}`); };
    const { merged, conflicts, notes } = both(p, revised(20), revised(10));
    expect(conflicts).toEqual([]);
    expect(labels(merged).sort()).toEqual(['1.2 released', '1.3 working', '1.4 working']);
    expect(Object.fromEntries(design(merged).definitions[0].revisions.map((r) => [r.label, r.encodings[0].frames[0].rateHz]))).toEqual({ 1.2: 50, 1.3: 10, 1.4: 20 });
    expect(notes.join()).toContain('Your AirData_Status 1.3 is 1.4 now');
    expect([errors(merged), historyProblems(merged), pendingChanges(merged)]).toEqual([[], [], []]);
  });

  it('keep both frames that they add, in the definition and for every LRU that sends it', () => {
    const { p, definition } = start();
    const more = (address: string) => made(p, (d, n) => editDefinition(d, definition, content((c) => { c.encodings[0].frames.push({ ...c.encodings[0].frames[0], id: '', address }); }), n));
    const { merged, conflicts } = both(p, more('0x301'), more('0x302'));
    expect(conflicts).toEqual([]);
    const d = design(merged), frames = d.definitions[0].revisions[0].encodings[0].frames;
    expect(frames.map((f) => f.address).sort()).toEqual([frames[0].address, '0x301', '0x302'].sort());
    for (const r of d.realizations) expect(r.frames.map((f) => f.of)).toEqual(frames.map((f) => f.id));
    expect(new Set(d.realizations.flatMap((r) => r.frames.map((f) => f.id))).size).toBe(3 * d.realizations.length);
  });
});

describe('what does not fit once it is put together', () => {
  it('is said by name when one removed the LRU that the other listens to', () => {
    const { p, adcs, fccs, messages } = start();
    const mine = made(p, (d) => subscribe(d, { messageId: messages[2], device: fccs[0] }));
    const { merged, conflicts, notes } = both(p, mine, made(p, (d) => removeDevice(d, adcs[2])));
    expect(conflicts).toEqual([]);
    expect(notes.join()).toMatch(/do not fit yet, see Checks: .*ADC-R\.AirData_Status to FCC-1 names ADC-R\.AirData_Status, which does not exist/);
    // Checks says it by its rule for references.
    expect(runChecks(named(merged)).findings.filter((x) => x.rule === 'reference' && x.level === 'Error')).toHaveLength(1);
  });

  it('is asked when one set a value for one LRU in a frame that the other took out', () => {
    const { p, definition } = start();
    const base = made(p, (d, n) => editDefinition(d, definition, content((c) => { c.encodings[0].frames.push({ ...c.encodings[0].frames[0], id: '', address: '0x301' }); }), n));
    const frame = design(base).realizations[0].frames[1].id;
    const [mine, disk] = [made(base, (d) => setValue(d, frame, 'address', { address: '0x3FF' })), made(base, (d, n) => editDefinition(d, definition, content((c) => { c.encodings[0].frames.pop(); }), n))];
    const { conflicts } = both(base, mine, disk);
    expect(conflicts).toHaveLength(1);
    const [said] = withWords(base, conflicts[0], [mine, disk]).said;
    expect([said.path.join(' '), said.local, said.disk]).toEqual([expect.stringMatching(/ADC-L\.AirData_Status on CAN-A .*Frame ID, set here/), '0x3FF', undefined]);
    // Kept, the frame that the value is for comes back with it, in the definition and for every LRU that sends it.
    const kept = both(base, mine, disk, 'local');
    expect(design(kept.merged).realizations.map((r) => r.frames.length)).toEqual(design(base).realizations.map((r) => r.frames.length));
    expect(design(kept.merged).realizations[0].frames[1].address).toBe('0x3FF');
    expect(design(kept.merged).definitions).toEqual(design(base).definitions);
    const without = both(base, mine, disk, 'disk');
    expect(design(without.merged).realizations.map((r) => r.frames.length)).toEqual(design(disk).realizations.map((r) => r.frames.length));
  });

  it.each([['here', false], ['there', true]])('one took the description off an LRU (%s), and the other published by it: the message stays, without the output', (_where, turned) => {
    const { p, adcs, definition } = start();
    const output = design(p).interfaces[0].revisions[0].outputs[0].id;
    const off = made(p, (d) => dropInterface(d, adcs[0]));
    const more = withDesign(p, { ...design(p), messages: [...design(p).messages, { id: 'ICD-MSG-900001', definition, publisher: adcs[0], output }] });
    const r = turned ? both(p, more, off) : both(p, off, more);
    expect(r.conflicts).toEqual([]);
    const m = design(r.merged).messages.find((x) => x.id === 'ICD-MSG-900001')!;
    expect(m).toEqual({ id: 'ICD-MSG-900001', definition, publisher: adcs[0] });
    expect(r.notes.join(' ')).toMatch(/stays, but not as an output of a description, because ADC-L has none any more/);
  });

  it('is said when an LRU went on to its own definition and misses an edit of the shared one', () => {
    const { p, definition, messages } = start();
    const q = projectOf({ ...design(p), interfaces: [], devices: design(p).devices.map(({ interfaceRevision: _i, ...x }) => x), messages: design(p).messages.map(({ output: _o, ...m }) => m) });
    const mine = made(q, (d, n) => separate(d, messages[0], n));
    const { notes, conflicts } = both(q, mine, made(q, rate(definition, 10)));
    expect(conflicts).toEqual([]);
    expect(notes.join()).toMatch(/ADC-L sends AirData_Status 1 now, which does not have what was changed in AirData_Status 1\.2 at the same time/);
  });
});

describe('one input takes one source', () => {
  /** ADC-L reads its configuration from one unit and has a variable for it. ADC-R has no source for it yet. */
  const inputs = (named = true) => {
    const s = withConfiguration();
    // One that the ADC does not publish itself, or a variable that names no source would be for its own.
    const signal = 'ICD-SIG-9001';
    s.d.signals.push({ ...s.d.signals[0], id: signal, name: 'Aircraft Type' });
    s.d.definitions.flatMap((x) => x.revisions).find((r) => r.id === s.configuration)!.signalIds = [signal];
    const was = s.d.subscriptions.find((x) => x.device === s.adcs[0] && x.input)!.id;
    s.d.messages.push({ ...s.d.messages.find((m) => m.id === s.sources[0])!, id: 'ICD-MSG-0303', code: 'CFG_3' });
    s.d.mappings = [{ device: s.adcs[0], signalId: signal, variable: 'speed', type: 'real', requirement: '', ...(named ? { subscriptionId: was } : {}) }];
    const variable = (text: string) => (d: InstanceDesign): Edited => ({ design: { ...d, mappings: d.mappings.map((x) => ({ ...x, variable: text })) }, problems: [], notes: [] });
    const source = (m: string) => (d: InstanceDesign) => changeSource(d, d.subscriptions.find((x) => x.device === s.adcs[0] && x.input)!.id, m);
    return { ...s, p: projectOf(s.d), variable, source, third: 'ICD-MSG-0303' };
  };
  const heard = (p: Project, device: string) => design(p).subscriptions.filter((x) => x.device === device && x.input);

  it('so two people who fill the same empty input are asked which source stays', () => {
    const s = inputs();
    const fill = (messageId: string) => (d: InstanceDesign) => subscribe(d, { messageId, device: s.adcs[2], input: s.inputs[0] });
    for (const done of [(p: Project) => p, (p: Project) => committed(p, 'One')]) {
      const [mine, disk] = [done(made(s.p, fill(s.sources[0]))), done(made(s.p, fill(s.sources[1])))];
      const { conflicts } = both(s.p, mine, disk);
      expect(conflicts).toHaveLength(1);
      expect(withWords(s.p, conflicts[0], [mine, disk]).said).toEqual([{ path: ['Receiver', 'ADC-R: Configuration', 'source'], base: undefined, local: 'CFG-1.Aircraft_Configuration', disk: 'CFG-2.Aircraft_Configuration' }]);
      for (const [pick, source] of [['local', s.sources[0]], ['disk', s.sources[1]]] as const) {
        const { merged } = both(s.p, mine, disk, pick);
        expect(heard(merged, s.adcs[2]).map((x) => x.messageId)).toEqual([source]);
        expect(errors(merged).filter((x) => x.includes('sources'))).toEqual([]);
        expect(historyProblems(merged)).toEqual([]);
      }
    }
  });

  it('and nobody is asked where both chose the same one, or filled different inputs', () => {
    const s = inputs();
    const fill = (device: string) => (d: InstanceDesign) => subscribe(d, { messageId: s.sources[0], device, input: s.inputs[0] });
    expect(both(s.p, made(s.p, fill(s.adcs[2])), made(s.p, fill(s.adcs[2]))).conflicts).toEqual([]);
    const { merged, conflicts } = both(s.p, made(s.p, fill(s.adcs[2])), made(s.p, s.source(s.third)));
    expect(conflicts).toEqual([]);
    expect([heard(merged, s.adcs[2])[0].messageId, heard(merged, s.adcs[0])[0].messageId]).toEqual([s.sources[0], s.third]);
  });

  it.each([['that name their source', true], ['that name none', false]])('and the variables %s go along with the choice', (_n, named) => {
    const s = inputs(named);
    const [mine, disk] = [made(s.p, s.source(s.sources[1]), s.variable('mine')), made(s.p, s.source(s.third), s.variable('theirs'))];
    const { conflicts } = both(s.p, mine, disk);
    expect(conflicts).toHaveLength(1);
    expect(withWords(s.p, conflicts[0], [mine, disk]).said.map((x) => [x.path.at(-1), x.base, x.local, x.disk])).toEqual([
      ['source', 'CFG-1.Aircraft_Configuration', 'CFG-2.Aircraft_Configuration', 'CFG-1.Aircraft_Configuration'], ['variable', 'speed', 'mine', 'theirs'],
    ]);
    for (const [pick, from] of [['local', mine], ['disk', disk]] as const) {
      const { merged } = both(s.p, mine, disk, pick);
      expect(heard(merged, s.adcs[0])).toEqual(heard(from, s.adcs[0]));
      expect(design(merged).mappings).toEqual(design(from).mappings);
    }
  });

  it('and two inputs are one choice where a source went from one to the other', () => {
    const s = inputs();
    const [first, second] = s.inputs;
    const own = (d: InstanceDesign, input: string) => d.subscriptions.find((x) => x.device === s.adcs[0] && x.input === input)!.id;
    const mine = made(s.p, (d) => subscribe(d, { messageId: s.sources[1], device: s.adcs[0], input: second }));
    const disk = made(s.p, s.source(s.third), (d) => subscribe(d, { messageId: s.sources[0], device: s.adcs[0], input: second }));
    expect(own(design(disk), first)).not.toBe(own(design(mine), first));
    expect(both(s.p, mine, disk).conflicts).toHaveLength(1);
    for (const [pick, from] of [['local', mine], ['disk', disk]] as const) {
      const byInput = (p: Project) => Object.fromEntries(heard(p, s.adcs[0]).map((x) => [x.input, x.messageId]));
      const { merged } = both(s.p, mine, disk, pick);
      expect(byInput(merged)).toEqual(byInput(from));
      expect(heard(merged, s.adcs[0])).toHaveLength(2);
    }
  });

  it('and a variable that was changed for the source that the other replaced is part of the choice', () => {
    const s = inputs();
    for (const [mine, disk] of [[made(s.p, s.source(s.third)), made(s.p, s.variable('theirs'))], [made(s.p, s.variable('mine')), made(s.p, s.source(s.third))]]) {
      expect(both(s.p, mine, disk).conflicts).toHaveLength(1);
      for (const [pick, from] of [['local', mine], ['disk', disk]] as const) {
        const { merged } = both(s.p, mine, disk, pick);
        expect([heard(merged, s.adcs[0]), design(merged).mappings]).toEqual([heard(from, s.adcs[0]), design(from).mappings]);
      }
    }
  });
});

describe('across the change to format 4', () => {
  const old = () => { const p = sampleProject(); return committed(p, 'Start'); };
  it('an edit in the old form meets one of the records', () => {
    const base = old();
    const [a, b] = design(base).messages.filter((m) => design(base).definitions.find((x) => x.revisions[0].id === m.definition)!.revisions[0].signalIds.length);
    const owner = design(base).definitions.find((x) => x.revisions[0].id === b.definition)!;
    const { committed: _c, ...plain } = asRead(stored(base));
    const theirs = named(opened(kept(byHand({ ...plain, committed: asRead(stored(base).committed), messages: plain.messages.map((m) => (m.id === b.id ? { ...m, description: 'By an old version' } : m)) } as Project))));
    const mine = made(base, (d) => { const next = structuredClone(d); next.messages.find((m) => m.id === b.id)!.definition = a.definition; next.definitions = next.definitions.filter((x) => x.id !== owner.id); next.realizations = next.realizations.filter((r) => r.messageId !== b.id); return { design: next, problems: [], notes: [] }; });
    const { conflicts } = both(base, mine, theirs);
    expect(conflicts.map((c) => c.path)).toEqual([['definitions', owner.id]]);
    const said = withWords(base, conflicts[0], [mine, theirs]).said;
    expect(said).toHaveLength(1);
    expect([said[0].path.includes(owner.revisions[0].name), said[0].local, said[0].disk]).toEqual([true, undefined, 'By an old version']);
    const { merged } = both(base, mine, theirs, 'disk');
    expect(design(merged).definitions.find((x) => x.id === owner.id)?.revisions[0].description).toBe('By an old version');
    expect(historyProblems(merged)).toEqual([]);
    expect(designAt(merged, identityOf(base.history[0]))).toEqual(designAt(base, identityOf(base.history[0])));
  });
});
