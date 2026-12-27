// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { approve } from '../src/core/approvals';
import { candidateOf, release } from '../src/core/baselines';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { runChecks } from '../src/core/checks';
import { historyProblems, mergeProjects } from '../src/core/commits';
import { changeId, conflictId } from '../src/core/diff';
import { addDevice, removeDevice } from '../src/core/deviceEdit';
import type { InstanceDesign } from '../src/core/instances/types';
import type { Project } from '../src/core/model/types';
import { designOf } from '../src/core/stored/migrate';
import { named, stored } from '../src/core/stored/names';
import { designOfStored, kept, opened, withDesign } from '../src/core/stored/records';
import type { StoredProject } from '../src/core/stored/storedProject';
import { together } from '../src/core/together';
import { release as releaseRevision } from '../src/core/instances/revisions';
import { threeAdcs, withConfiguration } from './instances/fixtures';
import { projectOf } from './instances/project';
import { releasable } from './releaseFixture';

/** The table of "On top of somebody else's save" in docs/design/change-sets.md, row by row, each both ways round. */

const NOW = '2026-05-06T07:08:09Z';
const asCommitted = (p: Project): Project => ({ ...p, committed: designOf(stored(p)), commitDraft: '' });
const base = asCommitted(addDevice(releasable(), 'GONE-1', 'Spare', undefined, { uid: 'ICD-DEV-700000' }));
const [A, B, C] = base.signals.map((s) => s.id);
const M = base.messages[0].id;

const design = (p: Project) => designOfStored(kept(p));
const edit = (p: Project, change: (d: InstanceDesign) => Partial<InstanceDesign>): Project => { const d = design(p); return withDesign(p, { ...d, ...change(d) }); };
const signal = (id: string, x: object) => (p: Project): Project => ({ ...p, signals: p.signals.map((s) => (s.id === id ? { ...s, ...x } : s)) });
const device = (id: string, x: object) => (p: Project) => edit(p, (d) => ({ devices: d.devices.map((y) => (y.id === id ? { ...y, ...x } : y)) }));
const bus = (at: number, x: object) => (p: Project) => edit(p, (d) => ({ buses: d.buses.map((y, i) => (i === at ? { ...y, ...x } : y)) }));
const newSignal = (id: string, name: string) => (p: Project): Project => ({ ...p, signals: [...p.signals, { id, name, type: 'float' }] });
const newLru = (uid: string, name: string, title = 'New') => (p: Project): Project => addDevice(p, name, title, undefined, { uid });
const newBus = (id: string, name: string, kind = '') => (p: Project) => edit(p, (d) => ({ buses: [...d.buses, { ...d.buses[0], id, name, code: name, kind }] }));
const message = (x: object) => (p: Project) => edit(p, (d) => { const of = d.messages.find((m) => m.id === M)!.definition; return { definitions: d.definitions.map((y) => ({ ...y, revisions: y.revisions.map((r) => (r.id === of ? { ...r, ...x } : r)) })) }; });
const removed = (id: string) => (p: Project): Project => ({ ...p, signals: p.signals.filter((s) => s.id !== id) });
const receiver = (p: Project) => edit(p, (d) => ({ subscriptions: [...d.subscriptions, { id: 'ICD-SUB-777777-700000', messageId: M, device: 'ICD-DEV-700000' }] }));

const sends = (id: string) => (p: Project) => edit(p, (d) => ({ messages: [...d.messages, { id, definition: d.messages.find((m) => m.id === M)!.definition, publisher: 'ICD-DEV-700000' }] }));

type Edit = (p: Project) => Project;
const commit = (p: Project, author = 'Ben'): Project => (pendingChanges(p).length ? commitChanges(p, pendingChanges(p).map(changeId), { author, message: `${author} did it`, date: NOW }) : p);
const release9 = (p: Project): Project => { const q = commit(p); const { project, error } = release(q, candidateOf(q), '9.1', 'Ben', NOW); return error ? { ...q, baselines: [{ label: '9.1', state: 'Released', checksum: 'x' }, ...q.baselines] } : project; };
const approval = (p: Project): Project => { const { project, error } = approve(p, candidateOf(p), base.approvals[0], 'Ben', NOW); expect(error).toBeUndefined(); return project; };
/** What the other person can have done with the edit before we save. */
const THEN: [string, Edit][] = [['', (p) => p], [', then a commit', commit], [', then a release', release9], [', then an approval', (p) => approval(commit(p))]];

type Outcome = 'goes through' | 'with a note' | 'asks';
interface Row { what: string; a: Edit; b: Edit; is: Outcome; says?: RegExp; asks?: string; holds?: (p: Project) => void }
const text = (p: Project, id: string) => p.signals.find((s) => s.id === id);

const ROWS: Row[] = [
  { what: 'different records', a: signal(A, { description: 'a' }), b: signal(B, { description: 'b' }), is: 'goes through', holds: (p) => expect([text(p, A)!.description, text(p, B)!.description]).toEqual(['a', 'b']) },
  { what: 'different fields of one record', a: signal(A, { description: 'a' }), b: signal(A, { rateHz: 77 }), is: 'with a note', says: /^You and someone else both edited the signal .*\. Both edits are stored: yours of (description|required rate), and the one by someone else of (required rate|description)\.$/, holds: (p) => expect(text(p, A)).toMatchObject({ description: 'a', rateHz: 77 }) },
  { what: 'the same field, another value', a: signal(A, { description: 'a' }), b: signal(A, { description: 'b' }), is: 'asks', asks: `signals/${A}/description` },
  { what: 'the same field, the same value', a: signal(A, { description: 'a' }), b: signal(A, { description: 'a' }), is: 'goes through' },
  { what: 'the same field and another one', a: signal(A, { description: 'a', rateHz: 5 }), b: signal(A, { description: 'a' }), is: 'goes through' },
  { what: 'a new name, and an edit of the same signal', a: signal(A, { name: '[Fresh Name]' }), b: signal(A, { description: 'b' }), is: 'with a note', says: /both edited the signal/, holds: (p) => expect(text(p, A)).toMatchObject({ name: '[Fresh Name]', description: 'b' }) },
  { what: 'a new name of a message, and an edit of it', a: message({ name: 'Fresh_Name' }), b: message({ description: 'b' }), is: 'with a note', says: /both edited the message (?!ICD)\S+\. Both edits are stored: yours of (name|description), and the one by someone else of (description|name)\./ },
  { what: 'a new name of an LRU, and an edit of it', a: device('ICD-DEV-700000', { name: 'FRESH-1' }), b: device('ICD-DEV-700000', { title: 'b' }), is: 'with a note', says: /both edited the LRU / },
  { what: 'a new name of an LRU, and a new receiver there', a: device('ICD-DEV-700000', { name: 'FRESH-1' }), b: receiver, is: 'goes through' },
  { what: 'two names for one signal', a: signal(A, { name: '[One]' }), b: signal(A, { name: '[Two]' }), is: 'asks', asks: `signals/${A}/name` },
  { what: 'removed, and edited', a: removed(C), b: signal(C, { description: 'b' }), is: 'asks', asks: `signals/${C}` },
  { what: 'an LRU removed, and edited', a: (p) => removeDevice(p, 'GONE-1'), b: device('ICD-DEV-700000', { title: 'b' }), is: 'asks', asks: 'devices/ICD-DEV-700000' },
  { what: 'both removed it', a: (p) => removeDevice(p, 'GONE-1'), b: (p) => removeDevice(p, 'GONE-1'), is: 'goes through', holds: (p) => expect(p.devices.some((d) => d.id === 'ICD-DEV-700000')).toBe(false) },
  { what: 'two new signals with one ID', a: newSignal('ICD-SIG-777777', '[One]'), b: newSignal('ICD-SIG-777777', '[Two]'), is: 'with a note', says: /^Your new signal \[(One|Two)\] now has the ID ICD-SIG-\d+, because someone else stored another signal with ICD-SIG-777777\./, holds: (p) => expect(p.signals.filter((s) => /^\[(One|Two)\]$/.test(s.name))).toHaveLength(2) },
  { what: 'two new LRUs with one ID', a: newLru('ICD-DEV-777777', 'ONE-1'), b: newLru('ICD-DEV-777777', 'TWO-1'), is: 'with a note', says: /^Your new LRU (ONE|TWO)-1 now has the ID ICD-DEV-\d+, because someone else stored another LRU with ICD-DEV-777777\./, holds: (p) => expect(design(p).devices.filter((d) => /^(ONE|TWO)-1$/.test(d.name!))).toHaveLength(2) },
  { what: 'two new buses with one ID', a: newBus('ICD-BUS-777777', 'CAN-ONE'), b: newBus('ICD-BUS-777777', 'CAN-TWO'), is: 'with a note', says: /^Your new bus CAN-(ONE|TWO) now has the ID ICD-BUS-\d+/ },
  { what: 'two new signals with one name', a: newSignal('ICD-SIG-777771', '[Same Name]'), b: newSignal('ICD-SIG-777772', '[Same Name]'), is: 'asks', says: /^Two signals are called \[Same Name\] now: one is yours, and one was stored by someone else\. If they are the same signal, keep one of them\. If not, give one another name\.$/ },
  { what: 'two new signals with names that only look different', a: newSignal('ICD-SIG-777771', '[Same Name]'), b: newSignal('ICD-SIG-777772', '[same_name]'), is: 'asks', says: /^Two signals are called/ },
  { what: 'two signals renamed to one name', a: signal(A, { name: '[Same Name]' }), b: signal(B, { name: '[Same Name]' }), is: 'asks', says: /^Two signals are called \[Same Name\] now/ },
  { what: 'a new signal, and one renamed to its name', a: newSignal('ICD-SIG-777771', '[Same Name]'), b: signal(B, { name: '[Same Name]' }), is: 'asks', says: /^Two signals are called \[Same Name\] now/ },
  { what: 'a new LRU, and one renamed to its name', a: newLru('ICD-DEV-777771', 'SAME-1'), b: device('ICD-DEV-700000', { name: 'SAME-1' }), is: 'asks', says: /^Two LRUs are called SAME-1 now/ },
  { what: 'two new LRUs with one name that are not equal', a: newLru('ICD-DEV-777771', 'SAME-1', 'One'), b: newLru('ICD-DEV-777772', 'SAME-1', 'Two'), is: 'asks' },
  { what: 'two new LRUs with one name that are equal', a: newLru('ICD-DEV-777771', 'SAME-1'), b: newLru('ICD-DEV-777772', 'SAME-1'), is: 'goes through', holds: (p) => expect(design(p).devices.filter((d) => d.name === 'SAME-1')).toHaveLength(1) },
  { what: 'one message, made to be sent by one LRU by each', a: sends('ICD-MSG-777771'), b: sends('ICD-MSG-777772'), is: 'asks', says: /^Two messages are called GONE-1\.\S+ now/ },
  { what: 'two new buses with one name that are not equal', a: newBus('ICD-BUS-777771', 'CAN-S', 'One'), b: newBus('ICD-BUS-777772', 'CAN-S', 'Two'), is: 'asks' },
  { what: 'two new buses with one name that are equal', a: newBus('ICD-BUS-777771', 'CAN-S'), b: newBus('ICD-BUS-777772', 'CAN-S'), is: 'goes through' },
  { what: 'two buses renamed to one name', a: bus(0, { name: 'CAN-S' }), b: bus(1, { name: 'CAN-S' }), is: 'asks', says: /^Two buses are called CAN-S now/ },
  { what: 'an LRU removed, and made a receiver', a: (p) => removeDevice(p, 'GONE-1'), b: receiver, is: 'asks', says: /GONE-1.*which does not exist\./ },
  { what: 'another order of the signals', a: (p) => ({ ...p, signals: [p.signals[1], p.signals[0], ...p.signals.slice(2)] }), b: (p) => ({ ...p, signals: [p.signals[2], p.signals[0], p.signals[1], ...p.signals.slice(3)] }), is: 'goes through' },
];

const outcomeOf = (r: ReturnType<typeof together>): Outcome => ('asks' in r ? 'asks' : r.notes.length ? 'with a note' : 'goes through');

describe('a save on top of somebody else’s', () => {
  const cases = ROWS.flatMap((row) => ([['', row.a, row.b], [', turned round', row.b, row.a]] as const).flatMap(([way, a, b]) => THEN.map(([then, after]) => [`${row.what}${way}${then}`, row, a, (p: Project) => after(b(p)), !!then, then.includes('release')] as const)));
  it.each(cases)('%s', (_what, row, a, b, committed, released) => {
    const [mine, theirs] = [a(base), b(base)];
    const r = together(base, mine, theirs);
    expect([outcomeOf(r), 'asks' in r ? r.why : r.notes]).toEqual([row.is, expect.anything()]);
    if ('asks' in r) {
      // Whoever asks says something: a question, or a reason.
      expect(r.asks.length + r.why.length).toBeGreaterThan(0);
      if (row.says) { expect(r.asks).toEqual([]); expect(r.why.join(' ')).toMatch(row.says); }
      if (row.asks) expect(r.asks.map(conflictId)).toContain(row.asks);
      expect(r.why.join(' ')).not.toMatch(/ICD-(?!SIG-)/);
      return;
    }
    if (row.says) expect(r.notes.join(' ')).toMatch(row.says);
    row.holds?.(r.project);
    if (committed) { expect(r.project.history[0]).toEqual(theirs.history[0]); expect(historyProblems(r.project)).toEqual([]); }
    if (released) expect(r.project.baselines[0]).toEqual(theirs.baselines[0]);
    expect(r.project.approvalRecords ?? []).toEqual(theirs.approvalRecords ?? []);
  });

  it('a release, a commit and an approval in these tests are real ones', () => {
    const p = release9(signal(A, { description: 'x' })(base));
    expect(p.baselines[0]).toMatchObject({ label: '9.1', actor: 'Ben', checksum: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(p.history.length).toBe(base.history.length + 1);
    expect(approval(base).approvalRecords).toHaveLength((base.approvalRecords?.length ?? 0) + 1);
  });

  it('asks of two software endpoints with one key, once where the name is the same as well', () => {
    const endpoint = (id: string, name: string, key: string) => (p: Project): Project => ({ ...p, targets: [{ id, name, key, kind: 'software' }] });
    const of = (name: string, key: string) => { const r = together(base, endpoint('ICD-TGT-777771', 'Rig', 'rig')(base), endpoint('ICD-TGT-777772', name, key)(base)); return 'asks' in r ? r.why : r.notes; };
    expect(of('Bench', 'RIG')).toEqual([expect.stringMatching(/^Two software endpoints have the key (rig|RIG) now: .* give one another key\.$/)]);
    expect(of('Rig', 'rig')).toEqual([expect.stringMatching(/^Two software endpoints are called Rig now/)]);
    expect(of('Bench', 'bench')).toEqual([]);
  });

  it('says when a new signal was committed without our edit of what it is, as that cannot be edited in place any more', () => {
    const start = newSignal('ICD-SIG-777777', '[Fresh]')(base);
    for (const x of [{ unit: 'kt' }, { max: 5 }]) {
      const r = together(start, signal('ICD-SIG-777777', x)(start), commit(start));
      expect('notes' in r && r.notes).toEqual([expect.stringMatching(/^The signal \[Fresh\] was committed meanwhile, without your edit of (unit|maximum)\. /)]);
    }
    const words = together(start, signal('ICD-SIG-777777', { description: 'a' })(start), commit(start));
    expect('notes' in words && words.notes).toEqual([]);
  });

  it('two drafts of a commit message ask, and one goes through', () => {
    const draft = (x: string): Project => ({ ...base, commitDraft: x });
    expect(together(base, draft('a'), draft('b'))).toMatchObject({ asks: [{ path: ['commitDraft'] }] });
    for (const [mine, theirs] of [[draft('a'), commit(signal(A, { description: 'b' })(base))], [signal(A, { description: 'b' })(base), draft('a')]]) {
      const r = together(base, mine, theirs);
      expect(outcomeOf(r)).toBe('goes through');
      expect('project' in r && r.project.commitDraft).toBe('a');
    }
  });

  it('names whoever stored the other edit, where a mark says it', () => {
    const theirs = { ...signal(A, { rateHz: 77 })(base), lastChanged: { [`signals/${A}`]: { by: 'Ben', at: NOW } } };
    const r = together(base, signal(A, { description: 'a' })(base), theirs);
    expect('notes' in r && r.notes).toEqual([`You and Ben both edited the signal ${text(base, A)!.name}. Both edits are stored: yours of description, and the one by Ben of required rate.`]);
  });

  it('says of our own commit what the merge says of it, and stores it', () => {
    const r = together(base, commit(signal(A, { description: 'a' })(base), 'Ann'), commit(signal(B, { description: 'b' })(base)));
    expect(r).toMatchObject({ notes: [expect.stringMatching(/^Your commit r\d+ is now r\d+/)] });
    expect('project' in r && historyProblems(r.project)).toEqual([]);
  });

  it('asks when the stored integration data is of a newer version, as our edits of it would be gone', () => {
    const target = (p: Project): Project => ({ ...p, targets: [{ id: 'ICD-TGT-777777', name: 'Rig', kind: 'software' }] });
    expect(together(base, target(base), { ...base, integrationNewer: 9 })).toMatchObject({ asks: [], why: [expect.stringMatching(/from a newer version/)] });
    expect(outcomeOf(together(base, signal(A, { description: 'a' })(base), { ...base, integrationNewer: 9 }))).toBe('goes through');
  });

  it('asks when one deleted an endpoint and the other gave it a list of names', () => {
    const with1: Project = { ...base, targets: [{ id: 'ICD-TGT-777777', name: 'Rig', kind: 'software' }] };
    const gone: Project = { ...with1, targets: undefined };
    const listed: Project = { ...with1, symbolLists: [{ id: 'ICD-TGT-777777', file: 'a.csv', read: NOW, symbols: [{ name: 'x' }] }] };
    for (const [a, b] of [[gone, listed], [listed, gone]]) expect(together(with1, a, b)).toMatchObject({ asks: [], why: [expect.stringMatching(/list of names of Rig is not kept/)] });
  });
});

describe('a revision that the other person released meanwhile', () => {
  const start = projectOf(threeAdcs({ released: false }).d);
  const def = design(start).messages.find((m) => m.publisher)!.definition;
  const released = (p: Project, by: string) => edit(p, (d) => { const r = releaseRevision(d, def, by, NOW); expect(r.problems).toEqual([]); return r.design; });
  const changed = (p: Project, x: object) => edit(p, (d) => ({ definitions: d.definitions.map((y) => ({ ...y, revisions: y.revisions.map((r) => (r.id === def ? { ...r, ...x } : r)) })) }));

  it('stays as it was released, and our edits go through in a new one', () => {
    const r = together(start, changed(start, { description: 'mine' }), released(start, 'Ben'));
    expect(r).toMatchObject({ notes: [expect.stringMatching(/was released by Ben meanwhile, .* Your edits of it are in /)] });
    const all = 'project' in r ? design(r.project).definitions.flatMap((x) => x.revisions) : [];
    expect(all.filter((x) => x.description === 'mine').map((x) => x.state)).toEqual(['working']);
  });

  it('asks when both released it and it is not the same, and not when it is', () => {
    const by = (who: string, words?: string) => released(words === undefined ? start : changed(start, { description: words }), who);
    // Our release is in no version then: our edits would be a working revision, or gone.
    expect(together(start, by('Ann', 'two'), by('Ben', 'one'))).toMatchObject({ asks: [], why: [expect.stringMatching(/was released by Ben meanwhile, .* Your edits of it are in /)] });
    expect(together(start, by('Ann'), by('Ben', 'one'))).toMatchObject({ asks: [], why: [expect.stringMatching(/^You and someone else both released /)] });
    expect(together(start, by('Ann', 'one'), by('Ben', 'one'))).toMatchObject({ notes: [] });
  });

  it('asks when we removed it', () => {
    const without = edit(start, (d) => { const gone = new Set(d.messages.filter((m) => m.definition === def).map((m) => m.id)); return {
      definitions: d.definitions.filter((x) => !x.revisions.some((r) => r.id === def)), messages: d.messages.filter((m) => !gone.has(m.id)), realizations: d.realizations.filter((x) => !gone.has(x.messageId)), subscriptions: d.subscriptions.filter((x) => !gone.has(x.messageId)), mappings: [],
      interfaces: d.interfaces.map((x) => ({ ...x, revisions: x.revisions.map((r) => ({ ...r, outputs: r.outputs.filter((o) => o.definition !== def), inputs: r.inputs.filter((i) => !i.accepts.includes(def)) })) })),
    }; });
    expect(together(start, without, released(start, 'Ben'))).toMatchObject({ asks: expect.anything() });
  });
});

describe('what was wrong already', () => {
  const raw = (p: Project, change: (s: StoredProject) => Partial<StoredProject>): Project => { const s = kept(p); return opened({ ...s, ...change(s) }); };
  const errors = (p: Project) => runChecks(named(p)).findings.filter((f) => f.level === 'Error').length;
  /** A receiver of no message, a twin of a signal, and an LRU pinned to a description that is not there. */
  const damage = (p: Project) => raw(p, (s) => ({
    subscriptions: [...s.subscriptions, { id: 'ICD-SUB-999999-700000', messageId: 'ICD-MSG-999999', device: s.devices[0].id }],
    signals: [...s.signals, { ...s.signals[0], id: 'ICD-SIG-888888' }],
    devices: s.devices.map((d, i) => (i === 1 ? { ...d, interfaceRevision: 'ICD-IFC-999999-R1' } : d)),
  }));
  const [one, two] = [(p: Project) => raw(p, (s) => ({ signals: s.signals.map((x, i) => (i === 2 ? { ...x, owner: 'a' } : x)) })), (p: Project) => raw(p, (s) => ({ devices: s.devices.map((x, i) => (i === 2 ? { ...x, name: 'OTHER-9' } : x)) }))];
  const configured = (() => { const p = projectOf(withConfiguration().d); return p; })();

  it.each([['the sample', base], ['a project with descriptions', configured]])('never holds up a save, in whichever version it is: %s', (_name, start) => {
    const bad = damage(start);
    expect(errors(bad)).toBeGreaterThan(errors(start));
    for (const [b, mine, theirs] of [[bad, one(bad), two(bad)], [bad, two(bad), one(bad)], [start, damage(one(start)), two(start)], [start, one(start), damage(two(start))], [start, damage(two(start)), one(start)], [start, two(start), damage(one(start))]]) {
      const r = together(b, mine, theirs);
      expect('asks' in r ? [r.asks.map(conflictId), r.why] : r.notes).toEqual([]);
    }
  });

  it('is no new fault when both gave another name to something in its words', () => {
    const s = kept(configured);
    const reader = s.devices.find((d) => d.interfaceRevision && s.interfaces.some((x) => x.revisions.some((r) => r.id === d.interfaceRevision && r.inputs.length)))!;
    const source = s.messages.find((m) => m.publisher && m.publisher !== reader.id)!;
    // Reads something that it has no need for.
    const bad = raw(configured, (x) => ({ subscriptions: [...x.subscriptions.filter((y) => y.device !== reader.id || y.messageId !== source.id), { id: 'ICD-SUB-999999-1', messageId: source.id, device: reader.id }] }));
    const call = (id: string, name: string) => (p: Project) => raw(p, (x) => ({ devices: x.devices.map((d) => (d.id === id ? { ...d, name } : d)) }));
    const [mine, theirs] = [call(reader.id, 'READER-9')(bad), call(source.publisher!, 'SOURCE-9')(bad)];
    expect(mergeProjects(bad, mine, theirs).notes.join()).toMatch(/do not fit yet/);
    for (const r of [together(bad, mine, theirs), together(bad, theirs, mine)]) expect(r).toMatchObject({ notes: [] });
  });

  it('is no new fault when the record has another ID now', () => {
    const lost = (name: string) => (p: Project) => raw(p, (s) => ({ devices: [...s.devices, { id: 'ICD-DEV-777777', name, code: name, title: '', diagram: { x: 0, y: 0 }, ports: [], typeId: 'ICD-LRU-999999' }] }));
    const r = together(base, lost('ONE-1')(base), newLru('ICD-DEV-777777', 'TWO-1')(base));
    expect(r).toMatchObject({ notes: [expect.stringMatching(/^Your new LRU ONE-1 now has the ID/)] });
  });

  it('does not hide a new fault beside it', () => {
    const bad = named(damage(base));
    for (const [a, b] of [[removeDevice(bad, 'GONE-1'), receiver(bad)], [receiver(bad), removeDevice(bad, 'GONE-1')]]) {
      const r = together(bad, a, b);
      expect(r).toMatchObject({ asks: [] });
      expect('why' in r && r.why.join(' ')).toMatch(/GONE-1/);
      expect('why' in r && r.why.join(' ')).not.toMatch(/999999/);
    }
  });
});
