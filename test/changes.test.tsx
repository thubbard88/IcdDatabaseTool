import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { named, stored } from '../src/core/stored/names';
import { commitChanges, coupled, designAt, discardChanges, historyOf, natureOf, pendingChanges, pendingItems } from '../src/core/changes';
import { applyChanges, changeId, diff, merge, revertChanges } from '../src/core/diff';
import { impactOf, impactSummary } from '../src/core/impact';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/core/model/types';
import { designOf } from '../src/core/stored/migrate';
import { Changes } from '../src/webview/screens/Changes';
import { fromFiles, toFiles, byHand } from './present';
import { openScreen } from './bar';

/** The sample with nothing pending. */
const clean = (): Project => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)) }; };
const reopen = (p: Project) => named(fromFiles(toFiles(p)));
const info = { message: 'Why\n\nIn detail', author: 'reviewer', date: '2026-01-02T03:04:05Z', request: 'CR-7' };
const editSignal = (p: Project, id: string, change: object): Project => ({ ...p, signals: p.signals.map((s) => (s.id === id ? { ...s, ...change } : s)) });
const CAS = 'ICD-SIG-0611';
const ALT = 'ICD-SIG-0612';

describe('pending changes', () => {
  it('come from the data: a signal, a routing role and a mapping', () => {
    let p = clean();
    expect(pendingChanges(p)).toEqual([]);
    p = editSignal(p, CAS, { description: 'New words' });
    p = { ...byHand(p), roles: { ...p.roles, 'ICD-MSG-0143': { ...p.roles['ICD-MSG-0143'], DCU: 'S' } }, mappings: [...p.mappings, { device: 'DCU', signalId: CAS, variable: 'cas', type: 'float', requirement: 'R-1' }] };
    expect(pendingItems(p).map((i) => [i.collection, i.id, i.kind]).sort()).toEqual([['mappings', `ICD-DEV-0002|${CAS}`, 'added'], ['roles', 'ICD-MSG-0143', 'modified'], ['signals', CAS, 'modified']]);
    // Putting the values back removes the differences.
    expect(pendingChanges({ ...clean(), committed: clean().committed })).toEqual([]);
    expect(pendingChanges(editSignal(editSignal(clean(), CAS, { min: 5 }), CAS, { min: clean().signals.find((s) => s.id === CAS)!.min }))).toEqual([]);
  });

  it('commits one of two edits, and after a restart discards the other', () => {
    let p = editSignal(editSignal(clean(), CAS, { description: 'one' }), ALT, { description: 'two' });
    const [one] = pendingItems(p).filter((i) => i.id === CAS);
    p = reopen(commitChanges(p, one.changes.map(changeId), info));
    expect(pendingItems(p).map((i) => i.id)).toEqual([ALT]);
    expect(p.history[0]).toMatchObject({ rev: 'r119', message: info.message, author: 'reviewer', date: info.date, request: 'CR-7' });
    expect(p.history[0].changes).toEqual([{ path: ['signals', CAS, 'description'], before: one.changes[0].before, after: 'one' }].map((c) => (c.before === undefined ? { path: c.path, after: c.after } : c)));
    p = reopen(discardChanges(p, pendingChanges(p).map(changeId)));
    expect(pendingChanges(p)).toEqual([]);
    expect(p.signals.find((s) => s.id === CAS)!.description).toBe('one');
    expect(p.signals.find((s) => s.id === ALT)!.description).toBe(clean().signals.find((s) => s.id === ALT)!.description);
  });

  it('refuses a commit with no message or author', () => {
    const p = editSignal(clean(), CAS, { description: 'x' });
    const ids = pendingChanges(p).map(changeId);
    expect(commitChanges(p, ids, { ...info, message: ' ' })).toBe(p);
    expect(commitChanges(p, ids, { ...info, author: '' })).toBe(p);
  });

  it('names what a change cannot be separated from', () => {
    const p = sampleProject();
    // The message refers to the new signal, so committing the message alone would leave it dangling.
    const message = pendingItems(p).find((i) => i.key === 'messages/ICD-MSG-0142')!.changes.map(changeId);
    const c = coupled(p, message, 'commit');
    expect(c.extra).toContain('signals/ICD-SIG-0618');
    expect(c.reasons.join()).toMatch(/ICD-SIG-0618, which does not exist/);
    // Discarding the new signal alone would break the message the same way.
    expect(coupled(p, ['signals/ICD-SIG-0618'], 'discard').extra).toContain(message[0]);
    // Moving one field over another is caught too.
    expect(coupled(p, pendingChanges(p).map(changeId).filter((x) => x.endsWith('SAT/len')), 'commit').extra.length).toBeGreaterThan(0);
  });

  it('commits any part and still lines up, whatever the order in the lists', () => {
    const p = clean();
    const s = p.signals[0];
    const q = { ...p, signals: [{ ...s, id: 'A', name: 'A' }, { ...s, id: 'B', name: 'B' }, ...p.signals] };
    const r = commitChanges(q, ['signals/B'], info);
    expect(pendingChanges(r).map(changeId)).toEqual(['signals/A']);
    expect(pendingChanges(commitChanges(r, ['signals/A'], info))).toEqual([]);
  });

  it('finds history by item and rebuilds past versions', () => {
    let p = editSignal(clean(), CAS, { min: 1 });
    p = commitChanges(p, pendingChanges(p).map(changeId), info);
    p = editSignal(p, ALT, { min: 2 });
    p = commitChanges(p, pendingChanges(p).map(changeId), info);
    expect(p.history.slice(0, 2).map((h) => h.rev)).toEqual(['r120', 'r119']);
    expect(historyOf(p, CAS).map((h) => h.rev)).toEqual(['r119']);
    expect(historyOf(p, 'baro altitude').map((h) => h.rev)).toEqual(['r120']);
    expect(designAt(p, 'r119')!.signals.find((s) => s.id === ALT)!.min).toBe(clean().signals.find((s) => s.id === ALT)!.min);
    expect(designAt(p, 'r118')).toEqual(clean().committed);
    // The commits before r118 did not record what they changed.
    expect(designAt(p, p.history[3].rev)).toBeUndefined();
  });
});

describe('diff and merge', () => {
  const base = { signals: [{ id: 'a', n: 1 }, { id: 'b', n: 1 }, { id: 'c', n: 1 }] };
  it('applies and reverts', () => {
    const after = { signals: [{ id: 'x', n: 0 }, { id: 'a', n: 2 }, { id: 'c', n: 1 }] };
    expect(applyChanges(base, diff(base, after))).toEqual(after);
    expect(revertChanges(after, diff(base, after))).toEqual(base);
  });
  it('merges separate edits and reports overlapping ones', () => {
    const mine = { signals: [{ id: 'a', n: 2 }, { id: 'b', n: 1 }, { id: 'c', n: 5 }] };
    const theirs = { signals: [{ id: 'a', n: 1 }, { id: 'b', n: 9 }, { id: 'c', n: 6 }] };
    const m = merge(base, mine, theirs);
    expect(m.conflicts).toEqual([{ path: ['signals', 'c', 'n'], base: 1, local: 5, disk: 6 }]);
    expect(merge(base, mine, theirs, { 'signals/c/n': 'local' }).merged).toEqual({ signals: [{ id: 'a', n: 2 }, { id: 'b', n: 9 }, { id: 'c', n: 5 }] });
    expect(merge(base, mine, theirs, { 'signals/c/n': 'disk' }).merged).toEqual({ signals: [{ id: 'a', n: 2 }, { id: 'b', n: 9 }, { id: 'c', n: 6 }] });
  });
  it('an edit to something the other side removed is a conflict', () => {
    const m = merge(base, { signals: [{ id: 'a', n: 2 }, ...base.signals.slice(1)] }, { signals: base.signals.slice(1) });
    expect(m.conflicts).toEqual([{ path: ['signals', 'a'], base: { id: 'a', n: 1 }, local: { id: 'a', n: 2 }, disk: undefined }]);
  });
});

describe('impact', () => {
  const only = (p: Project, key: string) => pendingItems(p).filter((i) => i.key === key);

  it('follows a signal shared by two messages, counting each LRU once', () => {
    let p = clean();
    // AirData_Status and AirData_Rates both go from ADC-1 to FCC-A.
    p = { ...p, messages: p.messages.map((m) => (m.id === 'ICD-MSG-0143' ? { ...m, signalIds: [...m.signalIds, CAS] } : m)) };
    p = { ...p, committed: designOf(stored(p)) };
    p = editSignal(p, CAS, { max: 600 });
    const i = impactOf(p, pendingItems(p));
    expect(new Set(i.rows.map((r) => r.messageId))).toEqual(new Set(['ICD-MSG-0142', 'ICD-MSG-0143']));
    expect(i.devices.filter((d) => d.id === 'ADC-1')).toHaveLength(1);
    expect(i.rows.filter((r) => r.device === 'ADC-1' && r.messageId === 'ICD-MSG-0142').map((r) => r.bus).sort()).toEqual(['A429-TX3', 'CAN-A']);
    expect(i.rows.every((r) => r.route === 'Retained' && r.natures.join() === 'Encoding')).toBe(true);
  });

  it('still shows a subscriber that was removed', () => {
    const p = clean();
    const { EICAS: _gone, ...row } = p.roles['ICD-MSG-0142'];
    const q = { ...p, roles: { ...p.roles, 'ICD-MSG-0142': row } };
    const i = impactOf(q, pendingItems(q));
    const gone = i.rows.filter((r) => r.device === 'EICAS');
    expect(gone.length).toBeGreaterThan(0);
    expect(gone.every((r) => r.route === 'Removed' && r.action !== 'None')).toBe(true);
    expect(i.rows.filter((r) => r.device === 'FCC-A').every((r) => r.route === 'Retained' && r.natures.length === 0)).toBe(true);
  });

  it('calls an unmapped receiver and an unreachable one unknown, never unaffected', () => {
    const p = editSignal(clean(), CAS, { max: 600 });
    const i = impactOf(p, pendingItems(p));
    const fccB = i.rows.find((r) => r.device === 'FCC-B')!;
    expect(fccB).toMatchObject({ action: 'Unknown', variable: undefined });
    expect(fccB.unknown).toMatch(/Not mapped/);
    const q = sampleProject();
    const eicas = impactOf(q, only(q, 'roles/ICD-MSG-0150')).rows.filter((r) => r.device === 'EICAS');
    expect(eicas.length).toBeGreaterThan(0);
    expect(eicas.every((r) => r.route === 'Added' && r.bus === undefined && /No bus joins/.test(r.unknown!))).toBe(true);
  });

  it('follows a retired signal to its replacement', () => {
    const p = sampleProject();
    const i = impactOf(p, only(p, 'signals/ICD-SIG-0614'));
    expect(new Set(i.rows.filter((r) => r.route === 'Removed').map((r) => r.signalId))).toEqual(new Set(['ICD-SIG-0614']));
    expect(new Set(i.rows.filter((r) => r.route === 'Added').map((r) => r.signalId))).toEqual(new Set(['ICD-SIG-0618']));
  });

  it('tells a documentation edit from one that needs work, and writes a summary', () => {
    const p = editSignal(clean(), CAS, { description: 'words' });
    const items = pendingItems(p);
    expect(items[0].changes.map(natureOf)).toEqual(['Documentation']);
    const i = impactOf(p, items);
    expect(i.rows.some((r) => r.action === 'Read only')).toBe(true);
    expect(i.rows.some((r) => r.action === 'Update')).toBe(false);
    const text = impactSummary(p, items, i, 'abc on r118');
    expect(text).toContain('Candidate abc on r118');
    expect(text).toContain('Documentation only.');
  });
});

describe('Changes screen', () => {
  it('keeps the item and the selection while another screen is open', async () => {
    const { Shell } = await import('../src/webview/App');
    window.location.hash = '#/changes';
    render(<ProjectProvider><Shell /></ProjectProvider>);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Include Routing Crew_Alerts' }));
    const list = () => screen.getByRole('group', { name: 'Changed items' });
    fireEvent.click(within(list()).getByRole('button', { name: /FCC_ModeCmd/ }));
    fireEvent.click(screen.getAllByRole('link', { name: 'EICAS' })[0]);
    expect(screen.queryByRole('group', { name: 'Changed items' })).toBeNull();
    openScreen('Changes');
    expect(within(list()).getByRole('button', { name: /FCC_ModeCmd/ }).getAttribute('aria-pressed')).toBe('true');
    expect((screen.getByRole('checkbox', { name: 'Include Routing Crew_Alerts' }) as HTMLInputElement).checked).toBe(false);
  });


  const setup = (initial?: Project) => render(<ProjectProvider initial={initial}><Changes /></ProjectProvider>);
  const message = (text: string) => fireEvent.change(screen.getByLabelText(/Change message/), { target: { value: text } });
  const author = () => fireEvent.change(screen.getByLabelText(/Author/), { target: { value: 'me' } });

  it('counts items and changes apart, and the button counts what the heading does (#381)', () => {
    setup(editSignal(clean(), CAS, { desc: 'Another', unit: 'm/s' }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Review 1 changed item, with 2 changes');
    expect(screen.getByRole('button', { name: 'Commit 2 changes' })).toBeTruthy();
  });

  it('needs a message and an author', () => {
    setup();
    message('  ');
    fireEvent.click(screen.getByRole('button', { name: /^Commit \d+ changes$/ }));
    expect(screen.getByRole('alert').textContent).toMatch(/change message/i);
    message('Because');
    fireEvent.click(screen.getByRole('button', { name: /^Commit \d+ changes$/ }));
    expect(screen.getByRole('alert').textContent).toMatch(/who is committing/);
  });

  it('commits everything into history, with its full message and values', () => {
    setup();
    message('First line\nmore');
    author();
    fireEvent.click(screen.getByRole('button', { name: /^Commit \d+ changes$/ }));
    expect(screen.getByText('No pending changes')).toBeTruthy();
    // It leads on to the baselines (#381).
    expect(screen.getByRole('link', { name: 'Baselines' }).getAttribute('href')).toBe('#/baselines');
    fireEvent.click(screen.getByRole('button', { name: 'r119' }));
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === 'First line\nmore')).toBeTruthy();
    expect(screen.getAllByText(/ICD-SIG-0618/).length).toBeGreaterThan(0);
  });

  it('shows coupled items before going on', () => {
    setup();
    for (const box of screen.getAllByRole('checkbox', { name: /^Include (Signal|Routing|Realization|Message) / })) if (!/Message AirData_Status/.test(box.getAttribute('aria-label')!)) fireEvent.click(box);
    message('Partly');
    author();
    fireEvent.click(screen.getByRole('button', { name: /^Commit \d+ changes?$/ }));
    const ask = screen.getByRole('alertdialog', { name: 'Confirm commit' });
    expect(within(ask).getByText(/Signal \[Static Air Temp\]/)).toBeTruthy();
    fireEvent.click(within(ask).getByRole('button', { name: 'Keep as they are' }));
    expect(screen.queryByText('r119')).toBeNull();
  });

  it('discards after asking, and really restores the values', () => {
    function Probe() { return <p data-testid="max">{useProject().project.signals.find((s) => s.id === CAS)!.max}</p>; }
    render(<ProjectProvider initial={editSignal(clean(), CAS, { max: 777 })}><Changes /><Probe /></ProjectProvider>);
    expect(screen.getByTestId('max').textContent).toBe('777');
    fireEvent.click(screen.getByRole('button', { name: 'Discard selected' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm discard' }));
    expect(screen.getByText('No pending changes')).toBeTruthy();
    expect(screen.getByTestId('max').textContent).toBe(String(clean().signals.find((s) => s.id === CAS)!.max));
    expect(document.activeElement!.textContent).toBe('Discarded 1 change.');
  });

  it('has the discard with the items, away from the commit, and moves the focus along', () => {
    setup();
    const button = (name: string | RegExp) => screen.getByRole('button', { name });
    const discard = button('Discard selected');
    expect(discard.closest('section')!.contains(screen.getByRole('group', { name: 'Changed items' }))).toBe(true);
    expect(button(/^Commit \d+ changes?$/).closest('section')!.contains(discard)).toBe(false);
    fireEvent.click(discard);
    const ask = screen.getByRole('alertdialog', { name: 'Confirm discard' });
    expect(ask.textContent).toMatch(/Put all \d+ changes back/);
    expect(document.activeElement).toBe(within(ask).getByRole('button', { name: 'Keep as they are' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(discard);
    // What is missing for a commit gets the focus, and then what was done.
    message('');
    fireEvent.click(button(/^Commit \d+ changes?$/));
    expect(document.activeElement).toBe(screen.getByLabelText(/^Change message/));
    message('Why');
    fireEvent.click(button(/^Commit \d+ changes?$/));
    expect(document.activeElement).toBe(screen.getByLabelText(/Author/));
    author();
    fireEvent.click(button(/^Commit \d+ changes?$/));
    expect(document.activeElement!.textContent).toMatch(/^Committed \d+ changes? as r119, and saved\./);
  });
});
