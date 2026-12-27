import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keptDesign } from '../../src/storage/records';
import { Shell } from '../../src/webview/App';
import { changeId } from '../../src/webview/lib/diff';
import { commitChanges, pendingChanges } from '../../src/webview/lib/changes';
import { releaseAll, reviseFrom } from '../../src/webview/lib/instances/revisions';
import { workingRevisions } from '../../src/webview/lib/prepareRelease';
import { releaseGuide } from '../../src/webview/lib/prepareReleaseSession';
import { navigate } from '../../src/webview/lib/router';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import type { Project } from '../../src/webview/model/types';
import { releasable } from '../releaseFixture';
import { done, threeAdcs } from './fixtures';
import { projectOf } from './project';

/* Decision 2 of docs/design/redundancy.md: a baseline can hold working revisions, with a warning. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const open = (p: Project) => { act(() => navigate('baselines')); render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); press('Prepare a baseline release'); };

beforeEach(() => { releaseGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); releaseGuide.end(); vi.restoreAllMocks(); });

describe('working revisions in use', () => {
  it('are named, and can be released from there, an interface with the definitions it names', () => {
    const s = threeAdcs({ released: false });
    const p = projectOf(s.d);
    expect(workingRevisions(p).map((x) => [x.name, x.kind, x.installations])).toEqual([['ADC-500 air data 1.2', 'Description', 3], ['AirData_Status 1.2', 'Message definition', 3]]);
    open(p);
    expect(screen.getByRole('heading', { name: /^Working revisions in use/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /^ADC-500 air data 1\.2/ }));
    expect(screen.getByText('1 message definition that a selected description names goes with it.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Released by'), { target: { value: 'A. Reviewer' } });
    press('Release 2 revisions');
    expect([now.edits, now.dirty]).toEqual([0, false]);
    const d = keptDesign(now.project);
    expect([d.definitions[0].revisions[0], d.interfaces[0].revisions[0]].map((r) => [r.state, r.released?.by])).toEqual([['released', 'A. Reviewer'], ['released', 'A. Reviewer']]);
    expect(screen.getByText(/^Released .*AirData_Status 1\.2.*, and saved\. That changes the design, so commit it/)).toBeTruthy();
    expect(screen.queryByText(/The project has changed since this draft was checked/)).toBeNull();
    const released = now.project;
    act(() => now.undo());
    expect(now.project).toBe(released);
  });
  it('do not hold the release back, and are said again before it', () => {
    const s = threeAdcs({ released: false });
    for (const x of s.d.signals) { delete x.latencyMs; delete x.endToEndMs; }
    const plain = projectOf(s.d);
    const edited = { ...plain, signals: plain.signals.map((x, i) => (i ? x : { ...x, description: 'Now' })) };
    const p = commitChanges(edited, pendingChanges(edited).map(changeId), { message: 'First', author: 'A. Reviewer', date: '2026-12-24T00:00:00Z' });
    open(p);
    fireEvent.change(screen.getByLabelText('Released by'), { target: { value: 'A. Reviewer' } });
    press('Continue'); press('Continue'); press('Continue to review');
    expect(screen.getByText('2 revisions in use are not released. The baseline keeps an exact copy')).toBeTruthy();
    expect((screen.getByRole('button', { name: /^Release .* and save$/ }) as HTMLButtonElement).disabled).toBe(false);
  });
  it('are none once all in use are released, whatever else is being worked on', () => {
    const s = threeAdcs();
    expect(workingRevisions(projectOf(s.d))).toEqual([]);
    expect(workingRevisions(projectOf(done(reviseFrom(s.d, s.definition, '1.3', s.newId))))).toEqual([]);
  });
  it('are not spoken of in a project that has only messages of its own', () => {
    const p = releasable();
    expect(workingRevisions(p)).toEqual([]);
    open(p);
    expect(screen.queryByText(/Working revisions/)).toBeNull();
  });
  it('are released all or none', () => {
    const s = threeAdcs({ released: false });
    expect(releaseAll(s.d, [s.interface], 'A', '2026-12-24').problems).toEqual(['AirData_Status 1.2 is not released yet.']);
    const bad = structuredClone(s.d);
    bad.signals[0].retiredBy = 'ICD-SIG-0002';
    const got = releaseAll(bad, [s.interface, s.definition], 'A', '2026-12-24');
    expect([got.problems.length > 0, got.design === bad]).toEqual([true, true]);
  });
});
