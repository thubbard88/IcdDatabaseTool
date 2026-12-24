import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOf } from '../src/storage/migrate';
import { settled, stored } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { pagesOf, pageWith, rangeOf } from '../src/webview/lib/pages';
import { fixRequirementIds, idRows } from '../src/webview/lib/requirementIds';
import { projectRequirements, requirementsCsv } from '../src/webview/lib/requirements';
import { markChanges, standingOf, standingsIn } from '../src/webview/lib/people';
import { navigate } from '../src/webview/lib/router';
import * as saving from '../src/webview/lib/saveFile';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { largeProject } from './largeProject';

/* Long lists come a page at a time (#142): nothing is lost on the way, and links, Back, search and exports are about all of it. */

describe('pages', () => {
  it.each([[[]], [[0, 0]], [[1]], [[200]], [[201]], [[30, 180, 5]], [[1000]], [[10, 0, 730, 49, 51, 60, 200, 1]]])('hold every row of %j once, in order', (groups) => {
    const pages = pagesOf(groups);
    expect(pages.length).toBeGreaterThan(0);
    const rows = pages.flat().flatMap((s) => Array.from({ length: s.to - s.from }, (_, i) => `${s.group}/${s.from + i}`));
    expect(rows).toEqual(groups.flatMap((n, g) => Array.from({ length: n }, (_, i) => `${g}/${i}`)));
    expect(new Set(pages.flat().map((s) => s.group)).size).toBe(groups.length);
    for (const page of pages) expect(page.reduce((n, s) => n + s.to - s.from, 0)).toBeLessThanOrEqual(200);
    groups.forEach((n, g) => { for (const i of [0, n - 1]) if (n > 0) expect(pages[pageWith(pages, g, i)].some((s) => s.group === g && s.from <= i && i < s.to)).toBe(true); });
    expect(rangeOf(pages, pages.length - 1).last).toBe(rows.length);
  });
  it('keep a small group whole', () => {
    expect(pagesOf([190, 20])).toEqual([[{ group: 0, from: 0, to: 190 }], [{ group: 1, from: 0, to: 20 }]]);
  });
});

const p: Project = settled(largeProject(12));
const all = projectRequirements(p);
const show = (hash: Parameters<typeof navigate>, project = p) => { act(() => navigate(...hash)); return render(<ProjectProvider initial={project}><Shell /></ProjectProvider>); };
const bar = (what: string, where = 'above') => within(screen.getByRole('navigation', { name: `Pages of ${what}, ${where} the list` }));
const ids = () => [...document.querySelectorAll('main tbody tr:not(.sig-group) > th[scope="row"] > .mono')].map((x) => x.textContent!).filter((x) => /^(HLR|LLR)-\d/.test(x));
const box = (name: string | RegExp) => screen.getByLabelText(name) as HTMLInputElement;
beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('Requirements', () => {
  it('shows every requirement once, over all pages, numbered as one table', () => {
    show(['requirements']);
    const seen: string[] = [];
    const numbers: number[] = [];
    for (;;) {
      seen.push(...ids());
      numbers.push(...[...document.querySelectorAll('table[aria-rowcount] tbody tr')].map((x) => Number(x.getAttribute('aria-rowindex'))));
      const next = bar('requirements').getByRole('button', { name: 'Next page of requirements' });
      if (next.getAttribute('aria-disabled') === 'true') break;
      fireEvent.click(next);
      expect(document.activeElement).toBe(bar('requirements').getByRole('button', { name: 'Next page of requirements' }));
    }
    expect([...seen].sort()).toEqual(all.map((r) => r.id).sort());
    expect(numbers).toEqual(numbers.map((_, i) => i + 2));
    expect(Number(document.querySelector('table[aria-rowcount]')!.getAttribute('aria-rowcount'))).toBe(numbers.at(-1));
    expect(all.length).toBeGreaterThan(1000);
  });

  it('opens the page of a requirement far down by the ID it had before the project changed its IDs', () => {
    const old = { ...p, requirementIds: undefined };
    const changed = fixRequirementIds({ ...old, committed: designOf(stored(old)) });
    expect(changed.requirementIds?.scheme).toBe(2);
    const { was, now } = idRows(changed).filter((r) => r.change === 'New ID').at(-1)!;
    show(['requirements', undefined, { requirement: was }], changed);
    expect(bar('requirements').getByRole('status').textContent).not.toMatch(/^1 to /);
    expect(document.querySelector('main tr.selected')!.textContent).toContain(now);
    fireEvent.change(box('Search'), { target: { value: was } });
    expect(screen.getAllByText(new RegExp(`${was} was used .* It is called ${now.replace(/[()]/g, '.')} now`)).length).toBeGreaterThan(0);
  });

  it('opens the page of a requirement far down that a link asks for, and Back brings page, search and filters back', async () => {
    const last = all[all.length - 5];
    show(['requirements']);
    fireEvent.change(box('Search'), { target: { value: 'shall' } });
    fireEvent.click(within(screen.getByRole('group', { name: 'Level' })).getByRole('button', { name: /^LLR/ }));
    fireEvent.click(bar('requirements', 'below').getByRole('button', { name: 'Next page of requirements' }));
    fireEvent.click(bar('requirements').getByRole('button', { name: 'Next page of requirements' }));
    const before = ids();
    const at = bar('requirements').getByRole('status').textContent;
    expect(at).toMatch(/^3\d\d to /);

    act(() => navigate('requirements', undefined, { requirement: last.id }));
    expect(ids()).toContain(last.id);
    expect(box('Search').value).toBe('');
    const row = document.querySelector<HTMLElement>('main tr.selected')!;
    expect(row.textContent).toContain(last.id);
    await waitFor(() => expect(document.activeElement).toBe(row));

    fireEvent.click(screen.getByRole('button', { name: /^Go back/ }));
    expect(ids()).toEqual(before);
    expect(box('Search').value).toBe('shall');
    expect(bar('requirements').getByRole('status').textContent).toBe(at);

    // From another screen as well.
    act(() => navigate('health'));
    fireEvent.click(screen.getByRole('button', { name: /^Go back/ }));
    expect(ids()).toEqual(before);
  });

  it('searches all pages for all that a row shows, and exports all that match', () => {
    const save = vi.spyOn(saving, 'saveFile').mockImplementation(() => undefined as never);
    show(['requirements']);
    fireEvent.click(screen.getByRole('button', { name: 'Export all as CSV' }));
    expect(save.mock.lastCall![1]).toBe(requirementsCsv(p, all));
    const r = all[all.length - 3];
    const signal = p.signals.find((s) => s.id === r.signalId)!;
    for (const text of [r.id, signal.id, `${signal.id} ${r.verification}`]) {
      fireEvent.change(box('Search'), { target: { value: text } });
      expect(ids(), text).toContain(r.id);
    }
    fireEvent.change(box('Search'), { target: { value: 'ADC-1 shall' } });
    const found = all.filter((x) => /adc-1/i.test(`${x.id} ${x.text} ${x.allocatedTo} ${x.traces}`));
    fireEvent.click(screen.getByRole('button', { name: /^Export \d+ as CSV$/ }));
    expect(found.length).toBeGreaterThan(200);
    expect(save.mock.lastCall![1]).toBe(requirementsCsv(p, found));
  });

  it('goes to a page by its number, and stays within them', () => {
    show(['requirements']);
    const number = () => screen.getAllByLabelText(/^Page of requirements/)[0] as HTMLInputElement;
    const go = (x: string) => { fireEvent.change(number(), { target: { value: x } }); fireEvent.keyDown(number(), { key: 'Enter' }); return number().value; };
    expect(go('3')).toBe('3');
    expect(go('nothing')).toBe('3');
    expect(go('0')).toBe('1');
    expect(Number(go('99999'))).toBeGreaterThan(3);
    expect(bar('requirements').getByRole('status').textContent).toContain(`to ${all.length.toLocaleString('en-US')} of`);
  });
});

describe('Timing', () => {
  it('opens the page of a path far down that a link asks for, and Back brings the page back', () => {
    show(['timing'], settled(largeProject(30)));
    const rows = () => [...document.querySelectorAll('.dl-table tr[data-place]')].map((x) => x.getAttribute('data-place')!);
    const turn = (name: string) => fireEvent.click(bar('paths').getByRole('button', { name: `${name} page of paths` }));
    turn('Last');
    const last = rows();
    const far = last.filter((x) => x.includes('|')).at(-1)!;
    turn('Previous');
    const [at, before] = [bar('paths').getByRole('status').textContent, rows()];
    expect(at).not.toMatch(/^1 to/);
    expect(before).not.toContain(far);
    const [realization, frame, signal, receiver] = far.split('|');
    act(() => navigate('timing', signal, { realization, frame, receiver }));
    expect(document.querySelector('.dl-table tr.selected')!.getAttribute('data-place')).toBe(far);
    expect(rows()).toEqual(last);
    fireEvent.click(screen.getByRole('button', { name: /^Go back/ }));
    expect(bar('paths').getByRole('status').textContent).toBe(at);
    expect(rows()).toEqual(before);
  });
});

describe('standings of many records', () => {
  it('are those of each record by itself, also with a repeated ID, a mark on the whole list and a record that is gone', () => {
    const base = settled(largeProject(3));
    const [a, b, c] = base.signals;
    const before: Project = { ...base, signals: [a, b, { ...a, name: 'Same ID' }, c] };
    const saved = markChanges(before, { ...before, signals: before.signals.map((s) => (s.id === b.id ? { ...s, name: 'Renamed' } : s)) }, 'Someone', '2026-05-06T07:08:09Z');
    const shown: Project = { ...saved, signals: saved.signals.filter((s) => s.id !== c.id) };
    const other: Project = { ...saved, signals: saved.signals.map((s) => ({ ...s, name: `${s.name} by a script` })) };
    const paths = [['signals'], ['nextRelease'], ['signals', 'none'], ...saved.signals.map((s) => ['signals', s.id]), ...saved.messages.map((m) => ['messages', m.id]), ...saved.devices.map((d) => ['devices', d.uid ?? d.id])];
    for (const [x, y] of [[saved, saved], [shown, saved], [saved, other]]) {
      const many = standingsIn(x, y);
      for (const path of paths) expect(many(path), path.join('/')).toEqual(standingOf(x, y, path));
    }
    expect(paths.some((path) => standingOf(saved, saved, path).mark)).toBe(true);
    expect(standingsIn(shown, saved)(['signals', c.id]).unsaved).toBe(true);
  });
});

describe('Changes', () => {
  /** Every signal is new. */
  const fresh = (): Project => { const q = settled(largeProject(20)); return { ...q, committed: { ...q.committed, signals: [] } }; };
  it('lists all that changed, finds what is on another page, and commits all of it', () => {
    show(['changes'], fresh());
    const count = Number(/Review (\d+) changed/.exec(screen.getByRole('heading', { level: 1 }).textContent!)![1]);
    expect(count).toBeGreaterThan(200);
    const boxes = () => within(screen.getByRole('group', { name: 'Changed items' })).getAllByRole('checkbox');
    expect(boxes()).toHaveLength(200);
    fireEvent.click(bar('changed items').getByRole('button', { name: 'Last page of changed items' }));
    const name = boxes().at(-1)!.getAttribute('aria-label')!;
    fireEvent.click(boxes().at(-1)!);
    // Leaving one out does not turn the page.
    expect(boxes().at(-1)!.getAttribute('aria-label')).toBe(name);
    expect((boxes().at(-1) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(bar('changed items').getByRole('button', { name: 'First page of changed items' }));
    fireEvent.change(box('Find a changed item'), { target: { value: name.split(' ').at(-1) } });
    expect(boxes().map((b) => b.getAttribute('aria-label'))).toContain(name);
    expect(screen.getByText(new RegExp(`^\\d+ values selected in ${count - 1} items, of \\d+ in ${count}\\.`))).toBeTruthy();
  });
});
