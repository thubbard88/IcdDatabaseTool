import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { emptyProject } from '../../src/webview/model/empty';
import { editRecords } from '../../src/webview/lib/editRecords';
import { useInstances } from '../../src/webview/model/instances';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import type { Project } from '../../src/webview/model/types';
import { named } from '../../src/storage/names';
import { opened } from '../../src/storage/records';
import type { StoredProject } from '../../src/storage/storedProject';
import { commitChanges, designAt, discardChanges, pendingChanges, pendingItems } from '../../src/webview/lib/changes';
import { historyProblems, identityOf } from '../../src/webview/lib/commits';
import { changeId } from '../../src/webview/lib/diff';
import { editDefinition, reviseFrom } from '../../src/webview/lib/instances/revisions';
import { removeDevice } from '../../src/webview/lib/instances/installations';
import { fromFiles, toFiles } from '../present';
import { editDefinition as editDefinitionRead } from '../../src/webview/lib/designEdits';
import { threeAdcs } from './fixtures';
import { projectOf } from './project';

/** The records in the store of the app: what a screen of steps 5 to 9 is given. */

const s = threeAdcs();
const { history: _h, baselines: _b, committed: _c, ...rest } = emptyProject();
const project = (): Project => named(opened({ ...rest, ...s.d, history: [], baselines: [], committed: { ...s.d, requirementIds: rest.requirementIds } } as unknown as StoredProject));
const start = (p = project()) => renderHook(() => ({ store: useProject(), view: useInstances() }), { wrapper: ({ children }: { children: ReactNode }) => <ProjectProvider initial={p}>{children}</ProjectProvider> });
const setSignals = (p: Project): Project => ({ ...p, signals: p.signals.map((x, i) => (i ? x : { ...x, description: 'other' })) });
const reopen = (p: Project) => named(fromFiles(toFiles(p)));

describe('the records in the store', () => {
  it('are changed by an edit as one step, which what is read follows, and which Undo takes back', () => {
    const { result } = start();
    const before = result.current.store.project;
    act(() => { expect(result.current.view.run((d, newId) => reviseFrom(d, s.definition, '1.3', newId)).problems).toEqual([]); });
    const working = result.current.view.design.definitions[0].revisions[1];
    expect(working).toMatchObject({ label: '1.3', state: 'working', basedOn: s.definition });
    // No LRU sends the new revision yet, so nothing that is read has changed.
    expect(result.current.store.project.messages).toEqual(before.messages);
    act(() => { result.current.view.run((d, newId) => editDefinition(d, working.id, (c) => ({ ...c, description: 'new' }), newId)); });
    expect(result.current.store.edits).toBe(2);
    // What an edit did not touch is still the same object, so nothing is worked out for it again.
    expect(result.current.store.project.messages[0]).toBe(before.messages[0]);
    expect(result.current.store.project.devices).toBe(before.devices);
    act(() => result.current.store.undo());
    act(() => result.current.store.undo());
    expect(result.current.store.project).toBe(before);
    expect(result.current.view.design.definitions[0].revisions).toHaveLength(1);
  });

  it('gives two edits of one click both, each on what the one before left', () => {
    const { result } = start();
    act(() => { for (const label of ['1.3', '1.4']) result.current.view.run((d, newId) => reviseFrom(d, s.definition, label, newId)); });
    expect(result.current.view.design.definitions[0].revisions.map((r) => r.label)).toEqual(['1.2', '1.3', '1.4']);
  });

  it('are left alone by an edit with a problem, which is given back', () => {
    const { result } = start();
    const before = result.current.store.project;
    act(() => { expect(result.current.view.run((d, newId) => editDefinition(d, s.definition, (c) => ({ ...c, name: 'X' }), newId)).problems.length).toBeGreaterThan(0); });
    expect(result.current.store.project).toBe(before);
    expect(result.current.store.edits).toBe(0);
  });

  it('refuse a change of a released definition through a screen of before, and say why', () => {
    const { result } = start();
    const before = result.current.store.project;
    act(() => { expect(result.current.store.update((p) => editDefinitionRead(p, s.messages[0], (m) => ({ ...m, description: 'other' })))).toBe(false); });
    expect(result.current.store.project).toBe(before);
    expect(result.current.store.notice).toBe('AirData_Status 1.2 is released and cannot be changed. Make a new revision.');
    act(() => { expect(result.current.store.update((p) => setSignals(p))).toBe(true); });
    expect(result.current.store.project.records).toBe(before.records);
  });

  it('say why the store does not take an edit, in its own words, and change nothing', () => {
    const { result } = start();
    const before = result.current.store.project;
    // Past `edit`, which would have refused it before the store saw it.
    const past = (change: (r: { description?: string }) => void) => (d: typeof s.d) => { const next = structuredClone(d); change(next.definitions[0].revisions[0]); return { design: next, problems: [], notes: [] }; };
    act(() => { expect(result.current.view.run(past((r) => { r.description = 'other'; })).problems).toEqual(['AirData_Status 1.2 is released and cannot be changed. Make a new revision.']); });
    expect(result.current.store.project).toBe(before);
    act(() => { expect(result.current.view.run((d) => ({ design: d, problems: [], notes: [] })).problems).toEqual([]); });
    expect(result.current.store.edits).toBe(0);
  });

  it('can be saved and committed after an LRU with a cleared role was removed', () => {
    const three = threeAdcs();
    const gone = three.d.devices.find((x) => !three.d.messages.some((m) => m.publisher === x.id))!.id;
    three.d.subscriptions = three.d.subscriptions.filter((x) => x.device !== gone);
    three.d.unplaced = [{ messageId: three.messages[0], device: gone, role: '' }];
    const cleared = projectOf(three.d);
    expect(cleared.records?.unplaced).toHaveLength(1);
    const { project, result: edited } = editRecords(cleared, (d) => removeDevice(d, gone));
    expect(edited.problems).toEqual([]);
    expect(project.records?.unplaced ?? []).toEqual([]);
    const done = commitChanges(project, pendingChanges(project).map(changeId), { message: 'Out', author: 'Zoe', date: '2026-05-05T05:05:05Z' });
    expect(pendingChanges(reopen(done))).toEqual([]);
  });

  it('refuse an edit after what is read was changed past them, and keep that change on screen', () => {
    const { result } = start();
    act(() => result.current.store.update((p) => ({ ...p, messages: p.messages.map((m, i) => (i ? m : { ...m, description: 'past the records' })) })));
    act(() => { expect(result.current.view.run((d, newId) => reviseFrom(d, s.definition, '1.3', newId)).problems.join()).toContain('This is a fault in ICD Workbench'); });
    expect(result.current.store.project.messages[0].description).toBe('past the records');
  });

  it('come back from storage as they were, pending, committed, discarded and rebuilt from the history', () => {
    const { result } = start();
    expect(pendingChanges(result.current.store.project)).toEqual([]);
    act(() => { result.current.view.run((d, newId) => reviseFrom(d, s.definition, '1.3', newId)); });
    const p = result.current.store.project;
    expect(pendingItems(p).map((i) => i.collection)).toEqual(['definitions']);
    expect(pendingItems(reopen(p))).toEqual(pendingItems(p));
    expect(discardChanges(p, pendingChanges(p).map(changeId)).records?.definitions).toEqual(s.d.definitions);
    const done = reopen(commitChanges(p, pendingChanges(p).map(changeId), { message: 'New revision', author: 'Zoe', date: '2026-05-05T05:05:05Z' }));
    expect(historyProblems(done)).toEqual([]);
    expect(pendingChanges(done)).toEqual([]);
    expect(designAt(done, identityOf(done.history[0]))?.records?.definitions).toEqual(done.records?.definitions);
  });
});
