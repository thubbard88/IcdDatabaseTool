import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { designOf } from '../src/storage/migrate';
import { stored } from '../src/storage/names';
import { commitChanges, compareDesigns, discardChanges, pendingItems } from '../src/webview/lib/changes';
import { changeId } from '../src/webview/lib/diff';
import { formOf, replacementOf, replaceSignal } from '../src/webview/lib/editSignal';
import { buildReport } from '../src/webview/lib/report/reportModel';
import { impactOf } from '../src/webview/lib/impact';
import { joinPaths, joinReplaced, replacedBetween } from '../src/webview/lib/replacedSignals';
import { ComparedItems } from '../src/webview/components/ComparedItems';
import { EditsPanel } from '../src/webview/components/guided/ReviewParts';
import { effectOf } from '../src/webview/lib/guided/review';
import { comparedOf, pendingOf } from '../src/webview/lib/shared';
import type { SignalForm } from '../src/webview/lib/newSignal';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import { inputFor } from './reportFixture';
import type { Project } from '../src/webview/model/types';
import { Changes } from '../src/webview/screens/Changes';

afterEach(cleanup);
const CAS = 'ICD-SIG-0611';
const settled = (p: Project): Project => ({ ...p, committed: designOf(stored(p)) });
const clean = settled(sampleProject());
const formFor = (p: Project, id: string, change: Partial<SignalForm>) => ({ ...formOf(p.signals.find((s) => s.id === id)!), ...change });
const replace = (p: Project, change: Partial<SignalForm> = { max: '600', rateHz: '100' }, id = CAS) => replaceSignal(p, id, formFor(p, id, change));
const p = replace(clean);
const NEW = p.signals.at(-1)!.id;
const itemOf = (q: Project, id = CAS) => pendingOf(q).find((i) => i.key === `signals/${id}`)!;
const info = { message: 'x', author: 'A', request: '', date: '2026-01-01T00:00:00Z' };

describe('a replaced signal on Changes', () => {
  it('is one item with the old and the new value of each field that differs', () => {
    const items = pendingOf(p);
    expect(items.filter((i) => i.collection === 'signals')).toHaveLength(1);
    const item = itemOf(p);
    expect(item).toMatchObject({ kind: 'modified', replacedBy: NEW, name: '[Calibrated Airspeed]' });
    const rows = Object.fromEntries(item.rows.map((r) => [r.field, [r.before, r.after]]));
    expect(rows).toMatchObject({ max: [512, 600], rateHz: [50, 100] });
    expect(Object.keys(rows).filter((k) => ['id', 'replaces', 'retiredBy', 'name'].includes(k))).toEqual([]);
    // Both stored changes are ticked together, and none is lost.
    for (const r of item.rows) expect(r.ids.length).toBe(2);
    expect(new Set(items.flatMap((i) => i.changes.map(changeId)))).toEqual(new Set(pendingItems(p).flatMap((i) => i.changes.map(changeId))));
  });

  it('takes the software mappings with it, each as one that changed', () => {
    const maps = pendingOf(p).filter((i) => i.collection === 'mappings');
    const own = clean.mappings.filter((m) => m.signalId === CAS);
    expect(own.length).toBeGreaterThan(0);
    expect(maps.map((i) => [i.kind, i.rows.map((r) => [r.field, r.before, r.after])])).toEqual(own.map(() => ['modified', [['signalId', CAS, NEW]]]));
  });

  it('lists each LRU once for each path, with what was and what is', () => {
    const item = itemOf(p);
    const raw = impactOf(p, [item]);
    const { rows, devices } = joinPaths(raw, p.committed, p);
    expect(raw.rows).toHaveLength(2 * rows.length);
    expect(rows.length).toBeGreaterThan(3);
    const place = (r: (typeof rows)[number]) => [r.role, r.device, r.messageId, r.realizationId].join('|');
    expect(new Set(rows.map(place)).size).toBe(rows.length);
    for (const r of rows) {
      expect(r).toMatchObject({ route: 'Retained', signalId: NEW, before: { signalId: CAS }, after: { signalId: NEW } });
      expect(r.why).toMatch(new RegExp(`^${CAS} is replaced by ${NEW}\\. .*Rate and timing.* changed\\.`));
      expect(r.why).not.toContain('Added or removed');
    }
    expect(new Set(devices.map((d) => d.id))).toEqual(new Set(raw.devices.map((d) => d.id)));
    expect(rows.some((r) => r.before?.loadText && r.after?.loadText)).toBe(true);
  });

  it('commits and discards both parts', () => {
    const ids = pendingOf(p).flatMap((i) => i.changes.map(changeId));
    expect(pendingOf(commitChanges(p, ids, info))).toEqual([]);
    expect(designOf(stored(discardChanges(p, ids)))).toEqual(designOf(stored(clean)));
  });

  it('is one also over several replacements, and not when the new signal was there before', () => {
    const again = replace(settled(p), { max: '700' }, NEW);
    const last = again.signals.at(-1)!.id;
    const [item] = joinReplaced(compareDesigns(clean.committed, again), clean.committed, again).filter((i) => i.collection === 'signals');
    expect(item).toMatchObject({ id: CAS, replacedBy: last });
    expect(item.rows.find((r) => r.field === 'max')).toMatchObject({ before: 512, after: 700 });
    // Only the second replacement is pending, and it is not said of the first.
    expect(pendingOf(again).filter((i) => i.collection === 'signals').map((i) => [i.id, i.replacedBy])).toEqual([[NEW, last]]);
    expect(replacedBetween(p, p).size).toBe(0);
  });

  it('does not run in circles, and shows another new signal by itself', () => {
    const twin = { ...clean.signals.find((s) => s.id === CAS)!, id: 'ICD-SIG-9001', name: '[Other]' };
    const other = pendingOf({ ...p, signals: [...p.signals, twin] }).filter((i) => i.collection === 'signals');
    expect(other.map((i) => [i.id, i.kind, i.replacedBy])).toEqual([[CAS, 'modified', NEW], ['ICD-SIG-9001', 'added', undefined]]);
    const loop = { ...clean, signals: [...clean.signals.map((s) => (s.id === CAS ? { ...s, retiredBy: 'A' } : s)), { ...twin, id: 'A', replaces: CAS, retiredBy: 'B' }, { ...twin, id: 'B', replaces: 'A', retiredBy: 'A' }] };
    expect(replacedBetween(clean, loop).size).toBe(0);
  });

  it('shows range and rate as old and new in one table, and what needs attention', async () => {
    const form = formFor(clean, CAS, { max: '600', rateHz: '100' });
    const review = replacementOf(clean, CAS, form)!;
    expect(review.attention.length).toBeGreaterThan(0);
    const { container } = render(<ProjectProvider initial={p}><Changes param={NEW} /></ProjectProvider>);
    expect(screen.getByRole('heading', { name: `[Calibrated Airspeed] replaced: ${CAS} by ${NEW}` })).toBeTruthy();
    const [table] = screen.getAllByRole('table');
    const row = (name: string) => within(table).getByRole('rowheader', { name }).closest('tr')!.textContent;
    expect(row('Maximum')).toMatch(/512.*600/);
    expect(row('Required rate')).toMatch(/50 Hz100 Hz$/);
    const list = (await screen.findByRole('heading', { name: 'Needs attention afterwards' })).parentElement!;
    await within(list).findAllByRole('listitem');
    // The same list as the review had before the signal was replaced.
    expect(within(list).getAllByRole('listitem').map((x) => x.textContent)).toEqual(review.attention);
    expect(container.textContent).not.toContain('This path is new.');
    fireEvent.click(screen.getByRole('button', { name: 'Show as stored' }));
    expect(within(screen.getAllByRole('table')[0]).getAllByRole('rowheader').map((x) => x.textContent)).toEqual(['retiredBy', 'Whole record']);
  });

  it('counts once in a report too, as on the screens', () => {
    const built = buildReport(inputFor(p, {}));
    if ('problem' in built) throw new Error(built.problem);
    expect(built.report.snapshot.state).toContain(`${pendingOf(p).length} items changed since the last commit`);
    expect(pendingItems(p).length).toBeGreaterThan(pendingOf(p).length);
  });

  it('is found by the ID of either signal', () => {
    const two = replace(p, { rateHz: '100' }, 'ICD-SIG-0612');
    expect(two).not.toBe(p);
    for (const id of ['ICD-SIG-0612', two.signals.at(-1)!.id]) {
      render(<ProjectProvider initial={two}><Changes param={id} /></ProjectProvider>);
      expect(screen.getByRole('heading', { name: /replaced: ICD-SIG-0612 by/ })).toBeTruthy();
      cleanup();
    }
  });

  it('is ticked and left out as one', () => {
    render(<ProjectProvider initial={p}><Changes /></ProjectProvider>);
    const [table] = screen.getAllByRole('table');
    fireEvent.click(within(table).getAllByRole('checkbox')[0]);
    for (const b of within(table).getAllByRole('checkbox')) expect((b as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole('checkbox', { name: 'Include Signal [Calibrated Airspeed]' }) as HTMLInputElement).checked).toBe(false);
  });
});

describe('a replaced signal in the other lists', () => {
  it('is one item in a comparison with a baseline, as on Changes', () => {
    render(<ComparedItems items={comparedOf(clean.committed, p)} />);
    const rows = screen.getAllByRole('row').map((x) => x.textContent!).filter((x) => x.startsWith('[Calibrated Airspeed]Signal'));
    expect(rows).toEqual([expect.stringMatching(new RegExp(`Signal ${CAS} by ${NEW}replaced.*Required rate`))]);
    expect(comparedOf(clean.committed, p)).toEqual(pendingOf(p));
    // In a narrow editor the rows are blocks, which are a table only by their roles.
    expect([...screen.getByRole('table').querySelectorAll('thead, tbody, tr, th, td')].filter((x) => !x.getAttribute('role'))).toEqual([]);
  });

  it('is named with its ID in the review of a guided workflow', () => {
    const { container } = render(<EditsPanel of={effectOf(clean, p, () => undefined)} />);
    expect(container.textContent).toContain(`Replaced by: not set becomes [Calibrated Airspeed] (${NEW})`);
  });
});
