// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { runChecks } from '../src/core/checks';
import { candidateOf } from '../src/core/baselines';
import { historyProblems, mergeProjects } from '../src/core/commits';
import { changeId, conflictId } from '../src/core/diff';
import { release } from '../src/core/instances/revisions';
import type { InstanceDesign, MessageDefinition } from '../src/core/instances/types';
import type { Project } from '../src/core/model/types';
import { designOf } from '../src/core/stored/migrate';
import { named, stored } from '../src/core/stored/names';
import { designOfStored, kept, keptToShow, withDesign } from '../src/core/stored/records';
import { checksum as sumOf } from '../src/core/sha256';
import { sampleProject } from '../src/webview/model/sample';

/** Two people add something each, and both get one ID: hardly ever with random numbers, but an earlier version or a script gives the next free one. */

const clean = (): Project => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)), commitDraft: '' }; };
const design = (p: Project) => designOfStored(kept(p));
const edit = (p: Project, change: (d: InstanceDesign) => Partial<InstanceDesign>): Project => { const d = design(p); return withDesign(p, { ...d, ...change(d) }); };
const commit = (p: Project) => commitChanges(p, pendingChanges(p).map(changeId), { author: 'Ann', message: 'x', date: '2026-12-26T10:00:00Z' });
const errors = (p: Project) => runChecks(named(p)).findings.filter((f) => f.level === 'Error').map((f) => f.id);

const SIGNAL = 'ICD-SIG-777771';
const signal = (name: string, words = '') => (p: Project): Project => {
  const q = edit(p, (d) => ({ signals: [...d.signals, { id: SIGNAL, name, type: 'float', ...(words ? { description: words } : {}) }], mappings: [...d.mappings, { device: 'ICD-DEV-0004', signalId: SIGNAL, variable: `${name}_var`, type: 'float32', requirement: '' }] }));
  return { ...q, targets: [{ id: 'ICD-TGT-700001', key: 'sil', name: 'SIL', kind: 'software', names: 'lru' }], signalBindings: [{ id: `ICD-BND-70000${name.length}`, target: 'ICD-TGT-700001', device: 'ICD-DEV-0004', signalId: SIGNAL, path: name }] } as unknown as Project;
};

/** A message with all its records, on one bus and with one receiver. */
const message = (name: string, publisher: string, more: Partial<{ state: 'released' }> = {}) => (p: Project): Project => edit(p, (d) => {
  const like = d.definitions[0].revisions[0];
  const definition = { id: 'ICD-DEF-888881', revisions: [{ ...structuredClone(like), id: 'ICD-DEF-888881-R1', label: '1', name, encodings: [{ id: 'ICD-DEF-888881-E1', frames: [{ ...structuredClone(like.encodings[0].frames[0]), id: 'ICD-DEF-888881-E1-F1' }] }] }] } as MessageDefinition;
  const next = {
    ...d, definitions: [...d.definitions, definition], messages: [...d.messages, { id: 'ICD-MSG-888881', definition: 'ICD-DEF-888881-R1', publisher }],
    realizations: [...d.realizations, { id: 'ICD-PHY-888881', messageId: 'ICD-MSG-888881', bus: 'ICD-BUS-0001', title: '', encodingId: 'ICD-DEF-888881-E1', frames: [{ id: 'ICD-PHY-888881-F1', of: 'ICD-DEF-888881-E1-F1' }] } as InstanceDesign['realizations'][number]],
    subscriptions: [...d.subscriptions, { id: 'ICD-SUB-888881-0005', messageId: 'ICD-MSG-888881', device: 'ICD-DEV-0005' }],
  };
  return more.state ? release(next, 'ICD-DEF-888881-R1', 'Ann', '2026-12-26').design : next;
});

describe('two new signals with one ID', () => {
  const base = clean();
  it.each([['Mine', 'Theirs'], ['Theirs', 'Mine']])('are both kept, and the one that is saved later (%s) has another ID everywhere', (mine, theirs) => {
    const { merged, conflicts, notes } = mergeProjects(base, signal(mine)(base), signal(theirs)(base));
    expect(conflicts.filter((c) => c.path[0] !== 'targets')).toEqual([]);
    const d = design(merged);
    const [a, b] = [theirs, mine].map((n) => d.signals.find((s) => s.name === n)!);
    expect(a.id).toBe(SIGNAL);
    expect(b.id).toMatch(/^ICD-SIG-\d{6}$/);
    expect(b.id).not.toBe(SIGNAL);
    for (const [s, n] of [[a, theirs], [b, mine]] as const) {
      expect(d.mappings.filter((m) => m.signalId === s.id).map((m) => m.variable)).toEqual([`${n}_var`]);
      expect(merged.signalBindings!.filter((x) => x.signalId === s.id).map((x) => x.path)).toContain(n);
    }
    expect(notes).toEqual([`Your new signal ${mine} now has the ID ${b.id}, because someone else stored another signal with ${SIGNAL}. All that uses it follows.`]);
    // Asked again, as when a question is answered, it is given the same one.
    expect(design(mergeProjects(base, signal(mine)(base), signal(theirs)(base)).merged).signals.find((s) => s.name === mine)!.id).toBe(b.id);
  });

  it('are one thing when they have one name, and a different value is asked about', () => {
    const { conflicts } = mergeProjects(base, signal('Same', 'one')(base), signal('Same', 'two')(base));
    expect(conflicts.map(conflictId).filter((x) => x.startsWith('signals/'))).toEqual([`signals/${SIGNAL}`]);
  });

  it('are both kept when ours is in a commit that is not stored yet: the commit says the new ID, and the history holds', () => {
    const mine = commit(signal('Mine')(base));
    const { merged, conflicts, notes } = mergeProjects(base, mine, signal('Theirs')(base));
    expect(conflicts.filter((c) => c.path[0] !== 'targets')).toEqual([]);
    const d = design(merged);
    const own = d.signals.find((s) => s.name === 'Mine')!;
    expect(d.signals.find((s) => s.id === SIGNAL)!.name).toBe('Theirs');
    expect(own.id).not.toBe(SIGNAL);
    expect(merged.committed.signals.some((s) => s.id === own.id)).toBe(true);
    expect(JSON.stringify(merged.history[0].changes)).toContain(own.id);
    expect(JSON.stringify(merged.history[0].changes)).not.toContain(SIGNAL);
    expect(d.mappings.filter((m) => m.signalId === own.id).map((m) => m.variable)).toEqual(['Mine_var']);
    expect(notes.join()).toContain(`Your new signal Mine now has the ID ${own.id}`);
    expect(historyProblems(merged)).toEqual([]);
  });

  it('keep the ID in a release, which stays as it is: it is asked, and what was made for the other signal is named', () => {
    const made = commit(signal('Mine')(base));
    const { revision, checksum } = candidateOf(made);
    const snapshot = structuredClone(keptToShow(made).committed);
    const mine: Project = { ...made, baselines: [{ label: '9.9', format: 4, state: 'Released', date: '2026-12-26', id: '9.9', revision, checksum, actor: 'Ann', snapshot }, ...made.baselines] };
    const theirs = signal('Other')(base);
    const { conflicts } = mergeProjects(base, mine, theirs);
    expect(conflicts.map(conflictId)).toContain(`signals/${SIGNAL}`);
    const r = mergeProjects(base, mine, theirs, Object.fromEntries(conflicts.map((c) => [conflictId(c), 'local' as const])));
    expect(r.merged.baselines[0]).toEqual(mine.baselines[0]);
    expect(sumOf(r.merged.baselines[0].snapshot)).toBe(checksum);
    expect(design(r.merged).signals.find((s) => s.id === SIGNAL)!.name).toBe('Mine');
    // Their name at the endpoint says our signal now. Nobody can see that later, so it is said.
    expect(r.notes.join(' ')).toMatch(/Two things had the ID .*, and only Mine is kept\. This was made for Other, and says Mine now\. Look at each: .*the name Other at SIL/);
    expect(historyProblems(r.merged)).toEqual([]);
  });

  it('leave a list of names and what was typed as a name in software as they are, and follow at each kind of endpoint', () => {
    const targets = [['ICD-TGT-700001', 'sil', 'software'], ['ICD-TGT-700002', 'hil', 'hardware'], ['ICD-TGT-700003', 'rec', 'recorder']].map(([id, key, kind]) => ({ id, key, name: key.toUpperCase(), kind, names: 'lru' }));
    const symbolLists = [{ id: 'ICD-TGT-700001', file: 'a.csv', read: '2026-12-26', symbols: [{ name: `bus/${SIGNAL}` }] }];
    const start = { ...base, targets, symbolLists } as unknown as Project;
    const plain = edit(start, (d) => ({ signals: [...d.signals, { id: SIGNAL, name: 'Mine', type: 'float' }] }));
    const mine = { ...plain, signalBindings: targets.map((t, i) => ({ id: `ICD-BND-71000${i}`, target: t.id, device: 'ICD-DEV-0004', signalId: SIGNAL, path: `bus/${SIGNAL}` })) } as unknown as Project;
    const { merged, conflicts } = mergeProjects(start, mine, edit(start, (d) => ({ signals: [...d.signals, { id: SIGNAL, name: 'Theirs', type: 'float' }] })));
    expect(conflicts).toEqual([]);
    const own = design(merged).signals.find((s) => s.name === 'Mine')!.id;
    expect(own).not.toBe(SIGNAL);
    expect(merged.signalBindings!.map((x) => [x.signalId, x.path])).toEqual(targets.map(() => [own, `bus/${SIGNAL}`]));
    expect(merged.symbolLists).toEqual(symbolLists);
  });

  it('move the one that is not committed when the other was, and leave the commit as it is', () => {
    const theirs = commit(signal('Theirs')(base));
    const { merged } = mergeProjects(base, signal('Mine')(base), theirs);
    expect(design(merged).signals.filter((s) => s.id === SIGNAL).map((s) => s.name)).toEqual(['Theirs']);
    expect(design(merged).signals.some((s) => s.name === 'Mine')).toBe(true);
    expect(merged.history).toEqual(theirs.history);
    expect(historyProblems(merged)).toEqual([]);
  });
});

describe('two new descriptions, or LRU types, with one ID', () => {
  const base = clean();
  const own = (name: string, device: string) => edit(base, (d) => ({
    deviceTypes: [...(d.deviceTypes ?? []), { id: 'ICD-LRU-999991', name: `${name} type`, ports: [] }],
    interfaces: [...d.interfaces, { id: 'ICD-IFC-999991', revisions: [{ id: 'ICD-IFC-999991-R1', label: '1', state: 'working', name, typeIds: ['ICD-LRU-999991'], outputs: [], inputs: [] }] }] as InstanceDesign['interfaces'],
    devices: d.devices.map((x) => (x.id === device ? { ...x, typeId: 'ICD-LRU-999991', interfaceRevision: 'ICD-IFC-999991-R1' } : x)),
  }));
  it.each([['not committed', (p: Project) => p], ['committed', commit]] as const)('are both kept, each with its own LRU (%s)', (_name, as) => {
    const { merged, conflicts, notes } = mergeProjects(base, as(own('Mine', 'ICD-DEV-0004')), own('Theirs', 'ICD-DEV-0002'));
    expect(conflicts).toEqual([]);
    const d = design(merged);
    const of = (device: string) => { const x = d.devices.find((y) => y.id === device)!; return [d.interfaces.find((y) => y.revisions.some((r) => r.id === x.interfaceRevision))?.revisions[0].name, d.deviceTypes!.find((t) => t.id === x.typeId)?.name]; };
    expect([of('ICD-DEV-0004'), of('ICD-DEV-0002')]).toEqual([['Mine', 'Mine type'], ['Theirs', 'Theirs type']]);
    expect(notes.join()).toMatch(/Your new LRU type Mine type now has the ID .*Your new description Mine now has the ID /);
    expect(historyProblems(merged)).toEqual([]);
  });
});

describe('two new messages with one ID', () => {
  const base = clean();
  it.each([['Mine', 'Theirs'], ['Theirs', 'Mine']])('are both kept with all their records, and the later one (%s) is renumbered', (mine, theirs) => {
    const [own, disk] = [message(mine, 'ICD-DEV-0004')(base), message(theirs, 'ICD-DEV-0002')(base)];
    const { merged, conflicts } = mergeProjects(base, own, disk);
    expect(conflicts).toEqual([]);
    const d = design(merged);
    const parts = (name: string) => {
      const definition = d.definitions.find((x) => x.revisions[0].name === name)!;
      const m = d.messages.find((x) => x.definition === definition.revisions[0].id)!;
      return { definition, m, sent: d.realizations.filter((r) => r.messageId === m.id), read: d.subscriptions.filter((s) => s.messageId === m.id) };
    };
    const [a, b] = [parts(theirs), parts(mine)];
    expect([a.definition.id, a.m.id, a.sent[0].id, a.read[0].id]).toEqual(['ICD-DEF-888881', 'ICD-MSG-888881', 'ICD-PHY-888881', 'ICD-SUB-888881-0005']);
    const number = b.m.id.slice('ICD-MSG-'.length);
    expect(b.definition.revisions[0].encodings[0].frames[0].id).toBe(`${b.definition.id}-E1-F1`);
    expect(b.sent).toHaveLength(1);
    expect(b.sent[0]).toMatchObject({ encodingId: `${b.definition.id}-E1`, frames: [{ id: `${b.sent[0].id}-F1`, of: `${b.definition.id}-E1-F1` }] });
    expect(b.read.map((s) => s.id)).toEqual([`ICD-SUB-${number}-0005`]);
    expect(new Set([a.definition.id, b.definition.id, a.m.id, b.m.id, a.sent[0].id, b.sent[0].id]).size).toBe(6);
    expect(errors(merged).filter((x) => /^(reference|repeated|id)/.test(x) && !errors(base).includes(x))).toEqual([]);
  });

  it('keep the ID of a definition that was released: the question says which one holds', () => {
    const own = message('Mine', 'ICD-DEV-0004', { state: 'released' })(base);
    expect(design(own).definitions.at(-1)!.revisions[0].state).toBe('released');
    const { conflicts } = mergeProjects(base, own, message('Theirs', 'ICD-DEV-0002')(base));
    expect(conflicts.map((c) => c.path[1])).toContain('ICD-DEF-888881');
  });
});
