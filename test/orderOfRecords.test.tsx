import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { applyChanges, diff } from '../src/webview/lib/diff';
import { commitChanges, compareDesigns, pendingChanges, pendingItems } from '../src/webview/lib/changes';
import { changeId } from '../src/webview/lib/diff';
import { mergeProjects } from '../src/webview/lib/commits';
import { href } from '../src/webview/lib/router';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { designRead, keptDesign, withDesign } from '../src/storage/records';

/** After a Git merge the committed records and those worked on can stand in another order. That is no change to any of them. */

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });

const turned = <T extends object>(d: T): T => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, Array.isArray(v) ? [...v].reverse() : v])) as T;
/** All is committed, and the committed records stand the other way round. */
function other(): Project {
  const p = redundantExample();
  return { ...p, committed: designRead(turned(keptDesign(p))) };
}
const describeLru = (p: Project, title: string): Project => withDesign(p, { ...keptDesign(p), devices: keptDesign(p).devices.map((d) => (d.name === 'ADC-C' ? { ...d, title } : d)) });

describe('records in another order', () => {
  it('are nothing to commit, and nothing that two versions differ in', () => {
    expect(pendingChanges(other())).toEqual([]);
    expect(compareDesigns(turned(keptDesign(other())), other())).toEqual([]);
  });

  it('leave an edit to one LRU what it is, and it can be committed', () => {
    const p = describeLru(other(), 'Other title');
    expect(pendingItems(p).map((i) => [i.name, i.changes.map((c) => c.path.slice(2))])).toEqual([['ADC-C', [['title']]]]);
    const done = commitChanges(p, pendingChanges(p).map(changeId), { message: 'Title', author: 'me', date: '2026-12-24' });
    expect(done.history).toHaveLength(p.history.length + 1);
    expect(pendingChanges(done)).toEqual([]);
  });

  it('do not clash when somebody else has them in another order', () => {
    const base = redundantExample();
    const disk = withDesign(base, turned(keptDesign(describeLru(base, 'Theirs'))));
    const mine = withDesign(base, { ...keptDesign(base), devices: keptDesign(base).devices.map((d) => (d.name === 'FCC-1' ? { ...d, title: 'Mine' } : d)) });
    const { merged, conflicts } = mergeProjects(base, mine, disk);
    expect(conflicts).toEqual([]);
    const titles = Object.fromEntries((merged.devices as { id: string; name?: string; title: string }[]).map((d) => [d.name ?? d.id, d.title]));
    expect([titles['ADC-C'], titles['FCC-1']]).toEqual(['Theirs', 'Mine']);
  });

  it('are still compared as one value within a record, where the order can matter', () => {
    const list = (...ids: string[]) => ({ messages: [{ id: 'M', signalIds: ids, frames: ids.map((id) => ({ id })) }] });
    expect(diff(list('a', 'b'), list('b', 'a')).map((c) => c.path.join('/'))).toEqual(['messages/M/signalIds', 'messages/M/frames']);
    const [from, to] = [{ signals: [{ id: 'a' }, { id: 'b' }] }, { signals: [{ id: 'c' }, { id: 'b' }, { id: 'a', name: 'A' }] }];
    expect(applyChanges(from, diff(from, to), to).signals.map((s) => s.id).sort()).toEqual(['a', 'b', 'c']);
  });
});

it.each(['changes', 'messages', 'health', 'baselines'] as const)('%s opens with them', (at) => {
  window.location.hash = href(at);
  render(<ProjectProvider initial={describeLru(other(), 'Other title')}><Shell /></ProjectProvider>);
  expect(screen.queryByText(/stopped because of an error/)).toBeNull();
  expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
});
