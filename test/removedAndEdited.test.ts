// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { commitChanges, pendingChanges, withWords } from '../src/core/changes';
import { runChecks } from '../src/core/checks';
import { historyProblems, mergeProjects } from '../src/core/commits';
import { stopTransmitting } from '../src/core/designEdits';
import { changeId, conflictId, diff } from '../src/core/diff';
import { deleteMessage, messageReferences } from '../src/core/editMessage';
import type { InstanceDesign } from '../src/core/instances/types';
import type { Project } from '../src/core/model/types';
import { designOf } from '../src/core/stored/migrate';
import { named, stored } from '../src/core/stored/names';
import { designOfStored, kept, withDesign } from '../src/core/stored/records';
import { sampleProject } from '../src/webview/model/sample';
import { threeAdcs, withConfiguration } from './instances/fixtures';
import { projectOf } from './instances/project';

/** One person removes a record with all that belongs to it, and the other edits it: the answer brings back all of it, or removes all of it. Each tried with either of the two as the one who saves second. */

const clean = (): Project => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)), commitDraft: '' }; };
const design = (p: Project) => designOfStored(kept(p));
/** The records themselves, so that a test says which ones go. */
const edit = (p: Project, change: (d: InstanceDesign) => Partial<InstanceDesign>): Project => { const d = design(p); return withDesign(p, { ...d, ...change(d) }); };
const errors = (p: Project) => runChecks(named(p)).findings.filter((f) => f.level === 'Error').map((f) => f.id);
const KEYS = ['signals', 'definitions', 'interfaces', 'messages', 'realizations', 'subscriptions', 'devices', 'buses', 'mappings', 'discreteLinks', 'connectors', 'deviceTypes'] as const;
/** What differs, whatever order the records are in. */
const between = (a: Project, b: Project): string[] => {
  const [x, y] = [a, b].map((p) => ({ ...design(p), targets: p.targets, signalBindings: p.signalBindings, symbolLists: p.symbolLists, configurations: p.configurations }) as unknown as Record<string, { id?: string }[] | undefined>);
  const sorted = (l: { id?: string }[] = []) => [...l].sort((p, q) => (JSON.stringify(p) < JSON.stringify(q) ? -1 : 1));
  return [...KEYS, 'targets', 'signalBindings', 'symbolLists', 'configurations'].flatMap((k) => diff(sorted(x[k]), sorted(y[k]), [k]).map((c) => c.path.join('/')));
};

/** Asks once, and gives what each answer makes of it: `kept` for the edit, `gone` for the removal. */
function settle(base: Project, removed: Project, edited: Project, turned: boolean) {
  const [mine, theirs] = turned ? [edited, removed] : [removed, edited];
  const { conflicts } = mergeProjects(base, mine, theirs);
  const answer = (side: 'local' | 'disk') => mergeProjects(base, mine, theirs, Object.fromEntries(conflicts.map((c) => [conflictId(c), side])));
  const said = conflicts.map((c) => withWords(base, c, [mine, theirs]).said);
  return { conflicts, said, kept: answer(turned ? 'local' : 'disk'), gone: answer(turned ? 'disk' : 'local') };
}
const ways = [['the one who saves second removed it', false], ['the one who saves second edited it', true]] as const;

const MESSAGE = 'ICD-MSG-0142';
/** As a person does it: off the buses, no sender or receiver any more, and then the message. */
const withoutMessage = (p: Project): Project => {
  const off = stopTransmitting(p, (r) => r.messageId === MESSAGE);
  const bare = { ...off, roles: { ...off.roles, [MESSAGE]: {} } };
  expect(messageReferences(bare, MESSAGE)).toEqual([]);
  return deleteMessage(bare, MESSAGE);
};
const words = (p: Project): Project => edit(p, (d) => ({ definitions: d.definitions.map((x) => (x.id === 'ICD-DEF-0142' ? { ...x, revisions: x.revisions.map((r) => ({ ...r, description: 'Edited meanwhile' })) } : x)) }));

describe('a message that one removed and the other edited', () => {
  it.each(ways)('comes back as a whole with the edit, or goes as a whole: %s', (_name, turned) => {
    const base = clean();
    const [removed, edited] = [withoutMessage(base), words(base)];
    const r = settle(base, removed, edited, turned);
    expect(r.conflicts).toHaveLength(1);
    // One question, with what was edited and not with the whole message.
    expect(r.said[0]).toHaveLength(1);
    expect(r.said[0][0]).toMatchObject(turned ? { local: 'Edited meanwhile', disk: undefined } : { local: undefined, disk: 'Edited meanwhile' });
    expect(between(r.kept.merged, edited)).toEqual([]);
    expect(r.kept.notes.join()).toMatch(/AirData_Status is kept, with what was removed with it: 1 message, 4 messages on a bus and 3 receivers\./);
    expect(between(r.gone.merged, removed)).toEqual([]);
    expect(errors(r.kept.merged)).toEqual(errors(edited));
    expect(errors(r.gone.merged)).toEqual(errors(removed));
  });

  it.each(ways)('takes along what was added for it meanwhile when the removal is kept: %s', (_name, turned) => {
    const base = clean();
    const added = edit(words(base), (d) => ({ subscriptions: [...d.subscriptions, { id: 'ICD-SUB-0142-0008', messageId: MESSAGE, device: 'ICD-DEV-0008' }] }));
    const removed = withoutMessage(base);
    const r = settle(base, removed, added, turned);
    expect(between(r.kept.merged, added)).toEqual([]);
    expect(between(r.gone.merged, removed)).toEqual([]);
    expect(r.gone.notes.join()).toMatch(/stays removed, and what was added for it meanwhile goes too: the receiver /);
  });

  it.each(ways)('comes back without the receiver whose LRU was removed too, and that is said: %s', (_name, turned) => {
    const { d, fccs, messages } = threeAdcs({ released: false });
    const base = projectOf(d);
    const ours = d.subscriptions.filter((s) => s.messageId === messages[0]).map((s) => s.device);
    expect(ours).toContain(fccs[0]);
    const removed = edit(base, (x) => ({ messages: [], realizations: [], subscriptions: [], definitions: [], interfaces: [], devices: x.devices.filter((y) => y.id !== fccs[0]).map(({ interfaceRevision: _r, ...y }) => y) }));
    const edited = edit(base, (x) => ({ definitions: x.definitions.map((y) => ({ ...y, revisions: y.revisions.map((z) => ({ ...z, description: 'Edited meanwhile' })) })) }));
    const r = settle(base, removed, edited, turned);
    const now = design(r.kept.merged);
    expect(now.messages.map((m) => m.id)).toEqual(messages);
    expect(now.realizations).toHaveLength(3);
    expect(now.devices.some((x) => x.id === fccs[0])).toBe(false);
    expect(now.subscriptions.map((s) => s.device).sort()).toEqual(d.subscriptions.map((s) => s.device).filter((x) => x !== fccs[0]).sort());
    expect(r.kept.notes.join(' ')).toMatch(/does not come back with AirData_Status[^.]*, because something else was removed too: the receiver [^;]*FCC-1[^;]*removed/);
    expect(between(r.gone.merged, removed)).toEqual([]);
  });

  it.each(ways)('also when both had committed, and the history holds: %s', (_name, turned) => {
    const base = clean();
    const commit = (p: Project, author: string) => commitChanges(p, pendingChanges(p).map(changeId), { author, message: 'x', date: '2026-12-26T10:00:00Z' });
    const [removed, edited] = [commit(withoutMessage(base), 'Ann'), commit(words(base), 'Ben')];
    const r = settle(base, removed, edited, turned);
    expect(between(r.kept.merged, edited)).toEqual([]);
    expect(between(r.gone.merged, removed)).toEqual([]);
    for (const x of [r.kept, r.gone]) expect(historyProblems(x.merged)).toEqual([]);
  });

  it.each(ways)('brings its names in software back: %s', (_name, turned) => {
    const { d, fccs, messages } = threeAdcs({ released: false });
    const signalId = d.definitions[0].revisions[0].signalIds[0];
    const sub = d.subscriptions.find((s) => s.messageId === messages[0] && s.device === fccs[0])!;
    const mapping = { device: fccs[0], signalId, variable: 'adc.cas', type: 'real', requirement: '', subscriptionId: sub.id };
    const start: Project = { ...projectOf({ ...d, mappings: [mapping] }), targets: [{ id: 'ICD-TGT-700001', key: 'sil', name: 'SIL', kind: 'software', names: 'lru' }] as Project['targets'], signalBindings: [{ id: 'ICD-BND-700001', target: 'ICD-TGT-700001', device: fccs[0], signalId, subscriptionId: sub.id, path: 'sil/cas' }] as Project['signalBindings'] };
    const removed: Project = { ...edit(start, (x) => ({ messages: x.messages.filter((m) => m.id !== messages[0]), realizations: x.realizations.filter((y) => y.messageId !== messages[0]), subscriptions: x.subscriptions.filter((y) => y.messageId !== messages[0]), mappings: [] })) };
    delete removed.signalBindings;
    const edited = edit(start, (x) => ({ messages: x.messages.map((m) => (m.id === messages[0] ? { ...m, code: 'EDITED' } : m)) }));
    const r = settle(start, removed, edited, turned);
    expect(r.conflicts).toHaveLength(1);
    expect(between(r.kept.merged, edited)).toEqual([]);
    expect(r.kept.notes.join()).toMatch(/1 software variable and 1 name at a software endpoint/);
    expect(between(r.gone.merged, removed)).toEqual([]);
  });
});

describe('other records that belong together', () => {
  /** What one removed, with what it needs or has, and an edit of it. */
  const cases: [name: string, base: () => Project, removed: (p: Project) => Project, edited: (p: Project) => Project][] = [
    ['a bus, and the ports on it', clean, (p) => edit(p, (d) => ({
      buses: d.buses.filter((b) => b.id !== 'ICD-BUS-0002'), realizations: d.realizations.filter((r) => r.bus !== 'ICD-BUS-0002'),
      devices: d.devices.map((x) => ({ ...x, ports: x.ports.map((y) => (y.bus === 'ICD-BUS-0002' ? { ...y, bus: '' } : y)) })),
    })), (p) => edit(p, (d) => ({ buses: d.buses.map((b) => (b.id === 'ICD-BUS-0002' ? { ...b, title: 'Edited meanwhile' } : b)) }))],
    ['a signal, and what it replaced', clean, (p) => edit(p, (d) => ({ signals: d.signals.filter((s) => s.id !== 'ICD-SIG-0618').map(({ retiredBy, ...s }) => (retiredBy === 'ICD-SIG-0618' ? s : { ...s, ...(retiredBy ? { retiredBy } : {}) })) })),
      (p) => edit(p, (d) => ({ signals: d.signals.map((s) => (s.id === 'ICD-SIG-0618' ? { ...s, description: 'Edited meanwhile' } : s)) }))],
    ['a description, and the LRUs that have it', () => projectOf(threeAdcs({ released: false }).d), (p) => edit(p, (d) => ({ interfaces: [], devices: d.devices.map(({ interfaceRevision: _r, ...x }) => x), messages: d.messages.map(({ output: _o, ...x }) => x) })),
      (p) => edit(p, (d) => ({ interfaces: d.interfaces.map((x) => ({ ...x, revisions: x.revisions.map((r) => ({ ...r, name: 'Edited meanwhile' })) })) }))],
    ['a description, and the needs that its LRUs fill', () => projectOf(withConfiguration().d), (p) => edit(p, (d) => ({ interfaces: [], devices: d.devices.map(({ interfaceRevision: _r, ...x }) => x), messages: d.messages.map(({ output: _o, ...x }) => x), subscriptions: d.subscriptions.map(({ input: _i, ...x }) => x) })),
      (p) => edit(p, (d) => ({ interfaces: d.interfaces.map((x) => ({ ...x, revisions: x.revisions.map((r) => ({ ...r, name: 'Edited meanwhile' })) })) }))],
    ['a software endpoint, and its names', () => ({
      ...clean(), targets: [{ id: 'ICD-TGT-700001', key: 'sil', name: 'SIL', kind: 'software', names: 'lru' }], signalBindings: [{ id: 'ICD-BND-700001', target: 'ICD-TGT-700001', device: 'ICD-DEV-0004', signalId: 'ICD-SIG-0611', path: 'sil/cas' }],
      symbolLists: [{ id: 'ICD-TGT-700001', file: 'a.csv', read: '2026-12-26', symbols: [{ name: 'sil/cas' }] }], configurations: [{ id: 'ICD-CFG-700001', name: 'Bench', default: 'real', lrus: { 'ICD-DEV-0004': 'ICD-TGT-700001' }, observers: ['ICD-TGT-700001'] }],
    } as unknown as Project), (p) => { const { targets: _t, signalBindings: _b, symbolLists: _s, ...q } = p; return { ...q, configurations: p.configurations!.map(({ observers: _o, ...c }) => ({ ...c, lrus: {} })) } as Project; },
      (p) => ({ ...p, targets: p.targets!.map((t) => ({ ...t, name: 'Edited meanwhile' })) })],
  ];
  it.each(cases.flatMap(([name, ...c]) => ways.map(([way, turned]) => [name, way, turned, ...c] as const)))('%s: %s', (_name, _way, turned, make, remove, change) => {
    const base = make();
    const [removed, edited] = [remove(base), change(base)];
    const r = settle(base, removed, edited, turned);
    expect(r.conflicts).toHaveLength(1);
    expect(r.said[0]).toHaveLength(1);
    expect(between(r.kept.merged, edited)).toEqual([]);
    expect(between(r.gone.merged, removed)).toEqual([]);
  });

  it.each(ways)('a definition of which one removed a revision, with the LRUs that send it: %s', (_name, turned) => {
    const { d, definition, messages } = threeAdcs({ released: false });
    const second = { ...structuredClone(d.definitions[0].revisions[0]), id: `${d.definitions[0].id}-R9001`, label: '1.3', encodings: [] };
    const base = projectOf({ ...d, interfaces: [], devices: d.devices.map(({ interfaceRevision: _r, ...x }) => x), definitions: [{ ...d.definitions[0], revisions: [...d.definitions[0].revisions, second] }], messages: d.messages.map(({ output: _o, ...m }, i) => (i ? { ...m, definition: second.id } : m)), realizations: d.realizations.filter((r) => r.messageId === messages[0]) });
    const removed = edit(base, (x) => ({ definitions: x.definitions.map((y) => ({ ...y, revisions: y.revisions.filter((r) => r.id !== definition) })), messages: x.messages.filter((m) => m.id !== messages[0]), realizations: [], subscriptions: x.subscriptions.filter((s) => s.messageId !== messages[0]) }));
    const edited = edit(base, (x) => ({ definitions: x.definitions.map((y) => ({ ...y, revisions: y.revisions.map((r) => (r.id === definition ? { ...r, description: 'Edited meanwhile' } : r)) })) }));
    const r = settle(base, removed, edited, turned);
    expect(r.conflicts).toHaveLength(1);
    expect(between(r.kept.merged, edited)).toEqual([]);
    expect(design(r.kept.merged).definitions[0].revisions.map((x) => x.id)).toEqual([definition, second.id]);
    expect(between(r.gone.merged, removed)).toEqual([]);
  });
});
