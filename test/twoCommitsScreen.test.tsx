import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOf } from '../src/core/stored/migrate';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { historyProblems, identityOf } from '../src/core/commits';
import { changeId } from '../src/core/diff';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/core/model/types';
import { stored as inStoredForm } from '../src/core/stored/names';
import { received } from '../src/core/stored/records';
import { wholeOf } from './handedOver';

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

/** Opens Changes with the given edit made, and commits it by hand as B. Gives the save that carries it. */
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
  return press(/^Commit \d+ changes?$/);
}
const press = (name: string | RegExp) => {
  const before = saves().length;
  fireEvent.click(screen.getByRole('button', { name }));
  const m = saves()[before];
  if (m?.type !== 'save') throw new Error('nothing was saved');
  return m;
};
const notice = () => screen.getAllByRole('alert').map((x) => x.textContent).join(' ');

describe('a commit after someone else saved theirs', () => {
  it('is not made of what nobody has looked at: both are kept, it says so, and the next one is made on theirs', async () => {
    const first = await commitAsB((p) => words(p, 'B words', 2));
    expect([first.act, wholeOf(first, base).history[0].rev]).toEqual(['commit', 'r119']);
    post({ type: 'conflict', session: 1, version: first.version, revision: 'd1', project: theirs });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(notice()).toMatch(/Nothing was committed\. The stored files changed meanwhile\..*Those changes were added to yours/);
    expect(screen.getByRole('button', { name: 'r119' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'r120' })).toBeNull();
    const second = press(/^Commit 1 change$/);
    expect(second.base).toBe('d1');
    expect(wholeOf(second, theirs).history.slice(0, 2).map((h) => [h.rev, h.author])).toEqual([['r120', 'B'], ['r119', 'A']]);
    expect(historyProblems(received(wholeOf(second, theirs)))).toEqual([]);
  });

  it('asks about the value both changed, and commits nothing before that is settled', async () => {
    const { version } = await commitAsB((p) => words(p, 'B words'));
    post({ type: 'conflict', session: 1, version, revision: 'd1', project: theirs });
    expect(notice()).toMatch(/Nothing was committed\. Someone else changed the same values meanwhile/);
    const before = saves().length;
    fireEvent.click(screen.getByRole('button', { name: /^Commit \d+ changes?$/ }));
    expect(saves()).toHaveLength(before);
    expect(notice()).toMatch(/Settle the conflicts/);
    const ask = screen.getByRole('alertdialog');
    expect(within(ask).getAllByRole('radiogroup')).toHaveLength(1);
    fireEvent.click(within(ask).getByRole('radio', { name: 'Mine' }));
    fireEvent.click(within(ask).getByRole('button', { name: 'Combine' }));
    expect(wholeOf(press(/^Commit 1 change$/), theirs).history.slice(0, 2).map((h) => h.author)).toEqual(['B', 'A']);
  });

  it('says so when the stored history has lost a commit', async () => {
    post({ type: 'saved', session: 1, version: (await commitAsB((p) => words(p, 'B words', 2))).version, revision: 'd1' });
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
