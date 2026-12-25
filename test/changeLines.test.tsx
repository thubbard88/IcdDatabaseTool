import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { designOf } from '../src/storage/migrate';
import { stored } from '../src/storage/names';
import { ComparedItems } from '../src/webview/components/ComparedItems';
import { EditsPanel } from '../src/webview/components/guided/ReviewParts';
import { clashWords, linesOf, namesFrom } from '../src/webview/lib/changeLines';
import { compareDesigns, countRows, pendingItems } from '../src/webview/lib/changes';
import { changeId } from '../src/webview/lib/diff';
import { pendingCount, pendingOf } from '../src/webview/lib/shared';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { Changes } from '../src/webview/screens/Changes';

const clean = (): Project => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)) }; };
const CAS = 'ICD-SIG-0611';
const signal = (p: Project, change: object): Project => ({ ...p, signals: p.signals.map((s) => (s.id === CAS ? { ...s, ...change } : s)) });
const lines = (p: Project) => { const nameOf = namesFrom(p.committed, p); return pendingOf(p).flatMap((i) => i.rows.flatMap((r) => linesOf(r, nameOf)).map((l) => ({ item: i.name, ...l }))); };
const show = (p?: Project) => render(<ProjectProvider initial={p}><Changes /></ProjectProvider>);
const nothing = (): Project => { const p = sampleProject(); return { ...p, history: [], committed: emptyProject().committed }; };

describe('what Changes says of a field', () => {
  it('has no name of the file format, for any record of the samples, whether it is new, gone or changed', () => {
    for (const [a, b] of [[nothing(), nothing()], [clean(), sampleProject()], [redundantExample(), sampleProject()]]) {
      const items = [...compareDesigns(a.committed, b), ...compareDesigns(b, a.committed), ...pendingItems(b)];
      expect(items.length).toBeGreaterThan(5);
      const nameOf = namesFrom(a.committed, b);
      for (const l of items.flatMap((i) => i.rows.flatMap((r) => linesOf(r, nameOf)))) {
        for (const part of l.label.split(' › ')) expect(part, l.key).not.toMatch(/^[a-z]+([A-Z][a-z]*)*$/);
        // Neither in the values, where a record within a record has labels of its own.
        for (const text of [l.before, l.after]) for (const row of (text ?? '').split('\n')) expect(row, l.key).not.toMatch(/^\s*([a-z]+[A-Z]\w*|id|bus|port|name|unit|value|label|role|start|len|tag)(:| \d)|^\s*[{}[\]]+,?$|"\w+":/);
      }
    }
  });

  it('says a new signal with a line for each value, ticked as one', () => {
    const p = clean();
    const twin = { ...p.signals.find((s) => s.id === CAS)!, id: 'ICD-SIG-9001', name: '[New one]' };
    const own = lines({ ...p, signals: [...p.signals, twin] });
    expect(own.map((l) => [l.label, l.after]).filter(([l]) => /rate|delay|Type|^Name/.test(l!))).toEqual([['Name', '[New one]'], ['Type', 'Float'], ['Required rate', '50 Hz'], ['Specified delay', expect.stringMatching(/ ms$/)]]);
    expect(new Set(own.map((l) => l.kind))).toEqual(new Set(['Added']));
    expect(own.map((l) => l.span ?? 0)).toEqual([own.length, ...own.slice(1).map(() => 0)]);
    expect(lines({ ...p, signals: p.signals.map((s) => ({ ...s, rateHz: s.id === CAS ? 100 : s.rateHz })) })).toMatchObject([{ label: 'Required rate', before: '50 Hz', after: '100 Hz', kind: 'Rate and timing' }]);
  });

  it('says which of added and removed it is', () => {
    const p = clean();
    const without = { ...p, mappings: p.mappings.slice(1) };
    expect(new Set(lines(without).map((l) => l.kind))).toEqual(new Set(['Removed']));
    expect(lines(without).every((l) => l.after === undefined && l.before !== undefined)).toBe(true);
    expect(lines(signal(p, { retiredBy: 'ICD-SIG-0612' }))).toMatchObject([{ label: 'Replaced by', kind: 'Replacement', after: expect.stringContaining('(ICD-SIG-0612)') }]);
  });

  it('says the first LRUs of a project one by one, and nothing of another order', () => {
    const p = clean();
    expect(lines({ ...p, devices: [...p.devices].reverse() })).toEqual([]);
    const first = pendingOf(nothing()).filter((i) => i.collection === 'devices');
    expect(first.map((i) => [i.name, i.kind])).toEqual(p.devices.map((d) => [d.id, 'added']));
  });

  it('names each LRU type of the first that a project gets, and ticks them together', () => {
    const p = clean();
    const base = { ...p, deviceTypes: undefined } as Project;
    const q: Project = { ...base, committed: designOf(stored(base)), deviceTypes: [{ id: 'ICD-LRU-0001', name: 'ADC-500', ports: [] }, { id: 'ICD-LRU-0002', name: 'FCC-700', ports: [] }] };
    expect(pendingItems(q).map((i) => i.key)).toEqual(['deviceTypes']);
    expect(pendingOf(q).map((i) => [i.name, i.kind, i.changes.map(changeId)])).toEqual([['ADC-500', 'added', ['deviceTypes']], ['FCC-700', 'added', ['deviceTypes']]]);
    expect(pendingCount(q)).toBe(2);
    show(q);
    const list = within(screen.getByRole('group', { name: 'Changed items' }));
    fireEvent.click(list.getByRole('checkbox', { name: 'Include LRU type ADC-500' }));
    expect((list.getByRole('checkbox', { name: 'Include LRU type FCC-700' }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText('0 of 2 changes selected.')).toBeTruthy();
  });
});

describe('the Changes screen', () => {
  it('counts what is selected in one number', () => {
    show();
    const all = countRows(pendingOf(sampleProject()));
    expect(screen.getByText(`All ${all} changes selected.`)).toBeTruthy();
    fireEvent.click(within(screen.getByRole('group', { name: 'Changed items' })).getAllByRole('checkbox')[0]);
    expect(screen.getByText(new RegExp(`^\\d+ of ${all} changes selected\\.$`))).toBeTruthy();
  });

  it('shows the names and values of the files when asked', () => {
    show(signal(clean(), { rateHz: 100 }));
    const main = () => screen.getAllByRole('table')[0];
    expect(within(main()).getByRole('rowheader', { name: 'Required rate' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show as stored' }));
    expect(within(main()).getByRole('rowheader', { name: 'rateHz' }).closest('tr')!.textContent).toBe('rateHzRate and timing50100');
  });

  it('says what the changes are on, and does not say that something was added or removed when it was one of them', () => {
    const { container } = show();
    expect(container.textContent).toContain('Changes since r118.');
    expect(container.textContent).not.toMatch(/Added or removed|Candidate|no revision/);
    expect(screen.getByText('Checksum of what is reviewed')).toBeTruthy();
  });

  it('says that nothing is committed yet', () => {
    expect(show(nothing()).container.textContent).toContain('Not committed yet.');
  });
});

describe('the other lists of changes', () => {
  it('names what two people changed as the forms do', () => {
    const p = clean();
    const words = (path: string[], v: unknown) => { const x = clashWords(path, namesFrom(p.committed, p)); return [x.label, x.text(v)]; };
    expect(words(['signals', '[Calibrated Airspeed]', 'rateHz'], 100)).toEqual(['Signal › [Calibrated Airspeed] › Required rate', '100 Hz']);
    // With the kind in words already, and a part of the design as it was committed.
    expect(words(['Signal', '[Calibrated Airspeed]', 'rateHz'], 100)).toEqual(['Signal › [Calibrated Airspeed] › Required rate', '100 Hz']);
    expect(words(['Committed', 'Signal', CAS, 'retiredBy'], 'ICD-SIG-0612')).toEqual([`Committed › Signal › ${CAS} › Replaced by`, '[Baro Altitude] (ICD-SIG-0612)']);
    expect(words(['Message definition', 'AirData_Status', '1.2 · Rate, for ADC-L'], '50 Hz')).toEqual(['Message definition › AirData_Status › 1.2 · Rate, for ADC-L', '50 Hz']);
    expect(words(['nextRelease'], '9.9')).toEqual(['Next release', '9.9']);
    expect(words(['something newer', 'x'], 1)).toEqual(['something newer › x', '1']);
  });

  it('has the words of the forms in a review and in a comparison', () => {
    const q = signal(clean(), { rateHz: 100 });
    const items = pendingItems(q);
    expect(render(<EditsPanel of={{ items, nameOf: namesFrom(q.committed, q) }} />).container.textContent).toContain('Required rate: 50 Hz becomes 100 Hz');
    expect(render(<ComparedItems items={items} />).container.textContent).toMatch(/modifiedRequired rate$/);
    expect(render(<ComparedItems items={compareDesigns({ ...q, signals: q.signals.slice(1) }, q)} />).container.textContent).toMatch(/addedAll of it$/);
  });
});
