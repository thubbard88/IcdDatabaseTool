import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { designOf } from '../src/storage/migrate';
import { stored } from '../src/storage/names';
import { commitChanges, pendingChanges } from '../src/webview/lib/changes';
import { changeId } from '../src/webview/lib/diff';
import { fixRequirementIds } from '../src/webview/lib/requirementIds';
import { exampleProject, sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';

const saveFile = vi.hoisted(() => vi.fn());
vi.mock('../src/webview/lib/saveFile', async (original) => ({ ...(await original<object>()), saveFile }));

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const open = (hash: string, project: Project) => {
  window.location.hash = hash;
  return render(<ProjectProvider initial={project}><Spy /><Shell /></ProjectProvider>);
};
const clean = (): Project => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)) }; };
const review = () => fireEvent.click(screen.getByRole('button', { name: 'Review the change' }));
beforeEach(() => saveFile.mockClear());

describe('the change to requirement IDs that keep their meaning', () => {
  it('changes nothing until it is asked for, and one Undo takes it back', () => {
    open('#/requirements/ICD-SIG-0611', clean());
    expect(store.dirty).toBe(false);
    expect(screen.getAllByText('HLR-0611-010').length > 0).toBeTruthy();
    review();
    expect(document.activeElement?.textContent).toMatch(/^This happens once/);
    expect(store.dirty).toBe(false);
    const table = screen.getByRole('region', { name: 'Old and new IDs' });
    expect(within(table).getAllByText('New ID').length).toBeGreaterThan(5);
    fireEvent.click(screen.getByRole('button', { name: 'Export old and new IDs as CSV' }));
    expect(saveFile.mock.calls[0][0]).toBe('requirement-ids-old-and-new.csv');
    expect(saveFile.mock.calls[0][1]).toMatch(/^HLR-0611-010,HLR-0611-M0142-010,New ID,until r\d+,ICD-SIG-0611,/m);
    fireEvent.click(screen.getByRole('button', { name: 'Change the IDs' }));
    expect([store.edits, store.project.requirementIds?.scheme]).toEqual([1, 2]);
    expect(screen.getAllByText('HLR-0611-M0142-010').length > 0).toBeTruthy();
    expect(document.activeElement?.textContent).toMatch(/^The IDs are changed. Undo takes this back/);
    // The same table can still be had.
    fireEvent.click(screen.getByRole('button', { name: 'Export old and new IDs as CSV' }));
    expect(saveFile.mock.calls[1][1]).toBe(saveFile.mock.calls[0][1]);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(store.dirty).toBe(false);
    expect(screen.getAllByText('HLR-0611-010').length > 0).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Review the change' })).toBeTruthy();
  });

  it('asks for a commit first, and can be put off', async () => {
    open('#/requirements', sampleProject());
    review();
    expect(screen.queryByRole('button', { name: 'Change the IDs' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Open Changes' }).getAttribute('href')).toBe('#/changes');
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Review the change' })));
  });

  it('shows on Changes in words', () => {
    open('#/changes', fixRequirementIds(clean()));
    expect(document.body.textContent).toContain('How requirement IDs are made');
    expect(document.body.textContent).toContain('Numbered by the order of messages');
    expect(document.body.textContent).toContain('Made of permanent IDs');
  });

  it('leads from an address or a search with an old ID to the requirement', () => {
    const fixed = fixRequirementIds(clean());
    const p = commitChanges(fixed, pendingChanges(fixed).map(changeId), { message: 'why', author: 'a', date: '2026-01-02T03:04:05Z' });
    open('#/requirements/ICD-SIG-0611?requirement=HLR-0611-010', p);
    expect(document.body.textContent).toMatch(/HLR-0611-010 was used until r\d+\. It is called HLR-0611-M0142-010 now\./);
    expect(document.activeElement?.textContent).toContain('HLR-0611-M0142-010');
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'llr-0611-can-a-010' } });
    expect(document.body.textContent).toMatch(/LLR-0611-CAN-A-010 was used until r\d+\. It is called LLR-0611-CAN-A_P0301-F1-010 now\./);
  });

  it('says nothing in a project that had these IDs from the start', () => {
    const p = { ...exampleProject(), baselines: [] };
    open('#/requirements', p);
    expect(screen.queryByRole('button', { name: 'Review the change' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Export old and new IDs as CSV' })).toBeNull();
  });
});
