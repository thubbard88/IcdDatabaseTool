import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fromFiles, toFiles } from '../src/storage/jsonFiles';
import { designOf } from '../src/storage/migrate';
import { approvalBlocker, approvalStates, approve, removeApproval } from '../src/webview/lib/approvals';
import { candidateOf, release } from '../src/webview/lib/baselines';
import { commitChanges, pendingChanges } from '../src/webview/lib/changes';
import { changeId, merge } from '../src/webview/lib/diff';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { Baselines } from '../src/webview/screens/Baselines';
import { Changes } from '../src/webview/screens/Changes';

const ROLE = 'Systems approval';
const NOW = '2026-05-06T07:08:09Z';
/** The sample with its errors mended and everything committed, so that it can be released. */
function start(): Project {
  const p = sampleProject();
  delete p.roles['ICD-MSG-0150'].EICAS;
  p.signals.forEach((s) => delete s.latencyMs);
  return { ...p, committed: designOf(p) };
}
const describeFirst = (p: Project, description: string): Project => ({ ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, description })) });
const commit = (p: Project) => commitChanges(p, pendingChanges(p).map(changeId), { message: 'why', author: 'a', date: NOW });
const approved = (p = start()) => approve(p, candidateOf(p), ROLE, ' R. Viewer ', NOW).project;
const state = (p: Project) => approvalStates(p).find((s) => s.role === ROLE)!;

let now: ReturnType<typeof useProject>;
function Spy() {
  now = useProject();
  return null;
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('an approval', () => {
  it('records name, role, date, revision and checksum, and is not a change to the design', () => {
    const p = fromFiles(toFiles(approved()));
    expect(p.approvalRecords).toEqual([{ role: ROLE, name: 'R. Viewer', date: NOW, revision: 'r118', checksum: candidateOf(p).checksum }]);
    expect(state(p).current).toEqual(p.approvalRecords![0]);
    expect(pendingChanges(p)).toEqual([]);
    expect(approvalStates(p).filter((s) => s.current)).toHaveLength(1);
  });

  it('counts only for the content it was given for', () => {
    const p = approved();
    const edited = describeFirst(p, 'other words');
    expect(state(edited).current).toBeUndefined();
    expect(state(edited).earlier).toHaveLength(1);
    // Putting the content back makes it the content that was approved.
    expect(state({ ...edited, signals: p.signals }).current).toBeTruthy();
    const next = commit(edited);
    expect(next.history[0].rev).toBe('r119');
    expect(state(next).current).toBeUndefined();
    const again = approve(next, candidateOf(next), ROLE, 'S. Econd', NOW).project;
    expect(state(again)).toMatchObject({ current: { revision: 'r119' }, earlier: [{ revision: 'r118' }] });
  });

  it('is refused without a name, twice, for an unknown role, with changes pending, or for something else than was seen', () => {
    const p = start();
    const seen = candidateOf(p);
    const refused = (q: Project, why: RegExp, role = ROLE, name = 'x') => {
      const r = approve(q, seen, role, name, NOW);
      expect(r.error).toMatch(why);
      expect(r.project).toBe(q);
    };
    refused(p, /who approved/, ROLE, ' ');
    refused(p, /not asked for/, 'Someone else');
    refused(approved(p), /already recorded/);
    refused(describeFirst(p, 'x'), /1 uncommitted change/);
    refused(commit(describeFirst(p, 'x')), /changed since you opened/);
    expect(approvalBlocker({ ...p, history: [] })).toMatch(/nothing has been committed/);
  });

  it('is kept from both sides when two people record different ones', () => {
    const p = start();
    const other = approve(p, candidateOf(p), 'Air data supplier approval', 'T. Hird', NOW).project;
    const { merged, conflicts } = merge(p, approved(p), other);
    expect(conflicts).toEqual([]);
    expect(merged.approvalRecords).toHaveLength(2);
  });

  it('goes into the release, together with the roles that had none', () => {
    const p = approved();
    const b = fromFiles(toFiles(release(p, candidateOf(p), '2.4', 'someone', NOW).project)).baselines[0];
    expect(b.approvals).toEqual({ given: p.approvalRecords, missing: ['Flight control software approval', 'Air data supplier approval'] });
    expect(removeApproval(p, p.approvalRecords![0]).approvalRecords).toEqual([]);
  });
});

describe('Approvals on the Baselines page', () => {
  it('records one as one Undo step, never filling in a name, and says when it stops counting', () => {
    render(<ProjectProvider initial={start()}><Spy /><Baselines /></ProjectProvider>);
    expect(screen.getByText(/not a signature/)).toBeTruthy();
    click(`Record ${ROLE}`);
    const box = screen.getByLabelText('Approved by') as HTMLInputElement;
    expect(box.value).toBe('');
    click('Record approval');
    expect(screen.getByRole('alert').textContent).toMatch(/who approved/);
    expect(now.edits).toBe(0);
    fireEvent.change(box, { target: { value: 'R. Viewer' } });
    click('Record approval');
    expect(now.edits).toBe(1);
    const row = () => within(screen.getByRole('rowheader', { name: ROLE }).closest('tr')!);
    expect(row().getByText('Approved')).toBeTruthy();
    act(() => now.update((p) => describeFirst(p, 'other words')));
    expect(row().queryByText('Approved')).toBeNull();
    expect(row().getByText(/No longer counts/)).toBeTruthy();
    act(() => { now.undo(); });
    act(() => { now.undo(); });
    expect(now.project.approvalRecords).toEqual([]);
    expect(row().getByText(/Not approved/)).toBeTruthy();
  });

  it('says in the release form which approvals are missing', () => {
    render(<ProjectProvider initial={approved()}><Baselines /></ProjectProvider>);
    click('Release 2.4');
    expect(within(screen.getByRole('form', { name: 'Release' })).getByText(/Not approved for this content: Flight control software approval and Air data supplier approval/)).toBeTruthy();
  });

  it('changes which approvals are asked for', () => {
    render(<ProjectProvider initial={start()}><Spy /><Baselines /></ProjectProvider>);
    fireEvent.change(screen.getByRole('textbox', { name: 'Ask for another approval' }), { target: { value: 'Safety approval' } });
    click('Add');
    click(`Stop asking for ${ROLE}`);
    expect(now.project.approvals).toEqual(['Flight control software approval', 'Air data supplier approval', 'Safety approval']);
  });
});

describe('the draft commit message', () => {
  it('is kept in the project as it is typed, without a pending change, and is cleared by the commit', () => {
    const p = sampleProject();
    const before = pendingChanges(p).length;
    const { unmount } = render(<ProjectProvider initial={p}><Spy /><Changes /></ProjectProvider>);
    const box = () => screen.getByLabelText(/Change message, required/) as HTMLTextAreaElement;
    box().focus();
    fireEvent.change(box(), { target: { value: 'Half' } });
    fireEvent.change(box(), { target: { value: 'Half a thought' } });
    expect(now.dirty).toBe(true);
    expect(now.edits).toBe(1);
    act(() => now.save());
    const stored = fromFiles(toFiles(now.saved));
    expect(stored.commitDraft).toBe('Half a thought');
    expect(pendingChanges(stored)).toHaveLength(before);
    unmount();
    render(<ProjectProvider initial={stored}><Spy /><Changes /></ProjectProvider>);
    expect(box().value).toBe('Half a thought');
    fireEvent.change(screen.getByLabelText('Author, required'), { target: { value: 'someone' } });
    fireEvent.click(screen.getByRole('button', { name: /^Commit \d+ changes$/ }));
    expect(now.project.commitDraft).toBe('');
    expect(now.project.history[0].message).toBe('Half a thought');
    expect(now.edits).toBe(1);
  });
});
