import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOf } from '../src/storage/migrate';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { commitChanges, pendingChanges } from '../src/webview/lib/changes';
import { historyProblems, identityOf } from '../src/webview/lib/commits';
import { changeId } from '../src/webview/lib/diff';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { stored as inStoredForm } from '../src/storage/names';
import { received } from '../src/storage/records';

/** Two people commit; the second one sees it happen on screen. */

const base = (() => { const p = sampleProject(); return { ...p, committed: designOf(inStoredForm(p)), commitDraft: '' }; })();
const words = (p: Project, text: string, i = 1): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });
const commit = (p: Project, author: string) => commitChanges(p, pendingChanges(p).map(changeId), { author, message: `${author} did it`, date: '2026-01-02T03:04:05Z' });
const theirs = commit(words(base, 'A words'), 'A');

const posted: ToHost[] = [];
const post = (message: ToWebview) => act(() => { window.dispatchEvent(new MessageEvent('message', { data: message })); });
const stored = (project: Project, revision: string, reason: 'load' | 'external' = 'load') => post({ type: 'project', reason, session: 1, revision, project, folder: '/data/icd' });
const saves = () => posted.filter((m) => m.type === 'save');
beforeEach(() => { posted.length = 0; vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => posted.push(m) })); });
afterEach(() => vi.unstubAllGlobals());

/** Opens Changes with the given edit made, and commits it by hand as B. */
async function commitAsB(edit: (p: Project) => Project) {
  vi.resetModules();
  const { ProjectProvider, useProject } = await import('../src/webview/model/store');
  const { Changes } = await import('../src/webview/screens/Changes');
  const { SaveBar } = await import('../src/webview/components/SaveBar');
  function Edit() { const { update } = useProject(); return <button onClick={() => update(edit)}>make the edit</button>; }
  render(<ProjectProvider><SaveBar /><Changes /><Edit /></ProjectProvider>);
  stored(base, 'd0');
  fireEvent.click(screen.getByRole('button', { name: 'make the edit' }));
  fireEvent.change(screen.getByLabelText(/Change message/), { target: { value: 'B did it' } });
  fireEvent.change(screen.getByLabelText(/Author/), { target: { value: 'B' } });
  fireEvent.click(screen.getByRole('button', { name: /^Commit \d+ changes?$/ }));
}
const save = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const m = saves()[saves().length - 1];
  if (m?.type !== 'save') throw new Error('nothing was saved');
  return m;
};
const notice = () => screen.getAllByRole('alert').map((x) => x.textContent).join(' ');

describe('saving a commit after someone else saved theirs', () => {
  it('keeps both without a question, says what the commit is called now, and saves on', async () => {
    await commitAsB((p) => words(p, 'B words', 2));
    const first = save();
    post({ type: 'conflict', session: 1, version: first.version, revision: 'd1', project: theirs });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(notice()).toContain('Your commit r119 is now r120, because someone else stored theirs first.');
    expect(screen.getByRole('button', { name: 'r119' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'r120' }));
    expect(screen.getAllByText('B did it').length).toBeGreaterThan(0);
    const second = save();
    expect(second.base).toBe('d1');
    expect(second.project.history.slice(0, 2).map((h) => [h.rev, h.author])).toEqual([['r120', 'B'], ['r119', 'A']]);
    expect(historyProblems(received(second.project))).toEqual([]);
  });

  it('asks about the value both changed, not about the records', async () => {
    await commitAsB((p) => words(p, 'B words'));
    post({ type: 'conflict', session: 1, version: save().version, revision: 'd1', project: theirs });
    const ask = screen.getByRole('alertdialog');
    expect(within(ask).getAllByRole('radiogroup')).toHaveLength(1);
    fireEvent.click(within(ask).getByRole('radio', { name: 'Stored' }));
    fireEvent.click(within(ask).getByRole('button', { name: 'Combine' }));
    expect(notice()).toMatch(/It is now a pending change/);
    expect(save().project.history.slice(0, 2).map((h) => h.author)).toEqual(['B', 'A']);
  });

  it('says so when the stored history has lost a commit', async () => {
    await commitAsB((p) => words(p, 'B words', 2));
    post({ type: 'saved', session: 1, version: save().version, revision: 'd1' });
    stored(theirs, 'd2', 'external');
    expect(notice()).toMatch(/no longer holds r119/);
  });
});

it('two commits with one label are listed, opened and compared apart', async () => {
  const { ProjectProvider } = await import('../src/webview/model/store');
  const { Changes } = await import('../src/webview/screens/Changes');
  const [a, b] = [theirs.history[0], commit(words(base, 'B words', 2), 'B').history[0]];
  const both = words(words(base, 'A words'), 'B words', 2);
  const initial = { ...both, committed: designOf(inStoredForm(both)), history: [b, a, ...base.history] };
  render(<ProjectProvider initial={initial}><Changes /></ProjectProvider>);
  const name = (r: typeof a) => `r119 (${identityOf(r).slice(0, 6)})`;
  fireEvent.click(screen.getByRole('button', { name: name(a) }));
  expect(screen.getAllByText('A words').length).toBeGreaterThan(0);
  expect(screen.queryByText('B words')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: name(a) }));
  // The two newest are chosen to begin with: from A's version to B's. Neither was made on the other, so B's is without A's words.
  fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
  expect(screen.getAllByRole('columnheader', { name: name(b) })).toHaveLength(2);
  expect(screen.getAllByText('B words').length).toBeGreaterThan(0);
  expect(screen.getAllByText('A words').length).toBeGreaterThan(0);
});
