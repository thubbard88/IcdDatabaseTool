import { describe, expect, it } from 'vitest';
import { named, stored } from '../src/storage/names';
import { designOf } from '../src/storage/migrate';
import { applyAssignment, emptyRealization, proposeAssignment } from '../src/webview/lib/autoAssign';
import { addBus, removeBus } from '../src/webview/lib/busEdit';
import { commitChanges, discardChanges, pendingChanges } from '../src/webview/lib/changes';
import { changeId } from '../src/webview/lib/diff';
import { deleteType, nextTypeId, saveType } from '../src/webview/lib/interfaces';
import { remove } from '../src/webview/lib/removeRealization';
import { idSource, keepRemoved, nextId, usedIds, type NumberedKind } from '../src/webview/lib/usedIds';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { fromFiles, toFiles } from './present';

const clean = (): Project => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)) }; };
const reopen = (p: Project) => named(fromFiles(toFiles(p)));
const commit = (p: Project) => commitChanges(p, pendingChanges(p).map(changeId), { message: 'why', author: 'reviewer', date: '2026-01-02T03:04:05Z' });
const discard = (p: Project) => discardChanges(p, pendingChanges(p).map(changeId));

/** How each kind of record is made and removed, with the ID it got. Signals and messages have no removal of their own yet. */
type Shown = Exclude<NumberedKind, 'definitions' | 'interfaces'>;
const KINDS: { kind: Shown; add: (p: Project) => Project; drop: (p: Project, id: string) => Project }[] = [
  { kind: 'signals', add: (p) => ({ ...p, signals: [...p.signals, { id: nextId(p, 'signals'), name: '[New]', type: 'float' }] }),
    drop: (p, id) => keepRemoved(p, { ...p, signals: p.signals.filter((s) => s.id !== id) }) },
  { kind: 'messages', add: (p) => ({ ...p, messages: [...p.messages, { id: nextId(p, 'messages'), name: 'New', subsystemId: 'air', signalIds: [], requirements: [] }] }),
    drop: (p, id) => keepRemoved(p, { ...p, messages: p.messages.filter((m) => m.id !== id) }) },
  { kind: 'buses', add: (p) => addBus(p, `CAN-X${p.buses.length}`, 'CAN'), drop: (p, id) => removeBus(p, p.buses.find((b) => b.id === id)!.name) },
  { kind: 'realizations', add: (p) => ({ ...p, realizations: [...p.realizations, emptyRealization(p, 'ICD-MSG-0143', 'A429-TX3', 100)] }), drop: remove },
  { kind: 'deviceTypes', add: (p) => saveType(p, { id: nextTypeId(p), name: 'New', ports: [] }), drop: deleteType },
];
const last = (p: Project, kind: Shown) => p[kind]!.at(-1)!.id;

describe.each(KINDS)('IDs of $kind', ({ kind, add, drop }) => {
  it('are new after create, commit, delete, commit and create again, also through a save', () => {
    const made = commit(add(clean()));
    const id = last(made, kind);
    const gone = reopen(commit(drop(made, id)));
    expect(JSON.stringify(designOf(gone))).not.toContain(`"${id}"`);
    const next = last(add(gone), kind);
    expect(next).not.toBe(id);
    // Not one that anything holds: the working copy, the committed design, history or a baseline.
    expect(JSON.stringify(gone)).not.toContain(next);
  });

  it('are new when the first record was never committed: removed, or discarded in Changes', () => {
    const p = add(clean());
    const id = last(p, kind);
    for (const gone of [drop(p, id), discard(p)]) {
      expect(gone[kind]?.some((x) => x.id === id) ?? false).toBe(false);
      expect(last(add(reopen(gone)), kind)).not.toBe(id);
      // Only a note of the ID is left: nothing is pending.
      expect(pendingChanges(gone)).toEqual([]);
    }
  });

  it.each(['history', 'baselines'] as const)('are new when only the %s remembers the first one', (where) => {
    const made = commit(add(clean()));
    const id = last(made, kind);
    const released = { ...made, baselines: [{ label: '9', state: 'Released' as const, snapshot: made.committed }] };
    const { removedIds: _none, ...gone } = commit(drop(released, id));
    const only: Project = where === 'history' ? { ...gone, baselines: [] } : { ...gone, history: [] };
    expect(last(add(only), kind)).not.toBe(id);
    expect(last(add({ ...only, history: [], baselines: [] }), kind)).toBe(id); // so it was that place that remembered
  });
});

describe('the allocator', () => {
  it('gives two buses different IDs when the first is deleted before the second is made', () => {
    const a = addBus(sampleProject(), 'CAN-X', 'CAN');
    const b = addBus(removeBus(a, 'CAN-X'), 'ETH-X', 'Ethernet');
    expect([last(a, 'buses'), last(b, 'buses')]).toEqual(['ICD-BUS-100000', 'ICD-BUS-100001']);
  });

  it('gives different IDs to several records made in one edit', () => {
    const next = idSource(sampleProject(), 'messages');
    expect([next(), next()]).toEqual(['ICD-MSG-100000', 'ICD-MSG-100001']);
  });

  it('passes over an ID that something still refers to, though its record is gone', () => {
    const p = sampleProject();
    expect(nextId({ ...p, roles: { ...p.roles, 'ICD-MSG-100000': { EICAS: 'P' } } }, 'messages')).toBe('ICD-MSG-100001');
    expect(nextId({ ...p, mappings: [...p.mappings, { device: 'DCU', signalId: 'ICD-SIG-100000', variable: 'x', type: 'float', requirement: '' }] }, 'signals')).toBe('ICD-SIG-100001');
  });

  it('is not led astray by a requirement that looks like one of its own IDs', () => {
    const p = clean();
    const q = commit({ ...p, messages: p.messages.map((m, i) => (i ? m : { ...m, requirements: [...m.requirements, { id: 'ICD-MSG-900000', title: 'Of another project' }] })) });
    expect(nextId(q, 'messages')).toBe('ICD-MSG-100000');
  });

  it('remembers the realizations and frames that auto-assign puts one realization in place of', () => {
    const MSG = 'ICD-MSG-0142';
    const p = clean();
    // Two on CAN-A for the same message: replacing keeps the first ID and drops the second.
    const q: Project = { ...p, realizations: [...p.realizations, { ...emptyRealization(p, MSG, 'CAN-A', 50) }] };
    const extra = last(q, 'realizations');
    const r = applyAssignment(q, proposeAssignment(q, MSG, { buses: ['CAN-A'], replace: true }));
    expect(r.realizations.some((x) => x.id === extra)).toBe(false);
    expect(Object.keys(r.removedIds!)).toEqual(expect.arrayContaining([extra, `${extra}-F1`]));
    expect(nextId(reopen(r), 'realizations')).not.toBe(extra);
  });

  it('leaves the project as it is when nothing was removed', () => {
    const p = clean();
    const q = addBus(p, 'CAN-X', 'CAN');
    expect(keepRemoved(p, q)).toBe(q);
    expect(usedIds(q).size).toBe(usedIds(p).size + 1);
  });
});
