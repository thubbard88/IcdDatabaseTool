import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { columnOfTarget } from '../src/webview/lib/bindings/columns';
import { endpointCounts } from '../src/webview/lib/bindings/counts';
import { endpointToCsv, readCsv } from '../src/webview/lib/bindings/csv';
import { addConfiguration, addTarget } from '../src/webview/lib/bindings/edit';
import { rowsOfLru } from '../src/webview/lib/bindings/cells';
import { pathRows } from '../src/webview/lib/bindings/rows';
import { designSum } from '../src/webview/lib/commits';
import { navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { largeProject } from './largeProject';
import { fromFiles, toFiles } from './present';

/* The page of one software endpoint across the aircraft (issue 373, B2), and the ways between it and an LRU (B3). */

let store: ReturnType<typeof useProject>;
function Watch() { store = useProject(); return null; }
let faults: ReturnType<typeof vi.spyOn>;
beforeEach(() => { window.location.hash = ''; localStorage.clear(); sessionStorage.clear(); faults = vi.spyOn(console, 'error'); });
// Two rows with one key are such a fault.
afterEach(() => { expect(faults.mock.calls.filter((x: unknown[]) => /key/.test(String(x[0])))).toEqual([]); faults.mockRestore(); cleanup(); });

const reopened = (p: Project) => named(fromFiles(toFiles(p)));
const uid = (p: Project, name: string) => p.devices.find((d) => d.id === name)!.uid!;
/** SIL runs every LRU but EICAS, and the recorder is on. */
function start(base = sampleProject()) {
  const p = reopened(base);
  const sil = addTarget(p, { key: 'sil', name: 'SIL', kind: 'software', names: 'lru' });
  const fti = addTarget(sil.project!, { key: 'fti', name: 'Recorder', kind: 'observer', names: 'target' });
  const c = addConfiguration(fti.project!, { name: 'Desktop SIL', default: sil.id!, lrus: { [uid(p, 'EICAS')]: 'hardware' }, observers: [fti.id!] });
  return { p: c.project!, sil: sil.id!, fti: fti.id!, desktop: c.id! };
}
/** The names of one signal at one LRU. */
const name = (p: Project, target: string, device: string, signal: string, path: string, field?: [string, string]) => {
  const c = columnOfTarget(p, target)!;
  return pathRows(p, device).filter((r) => r.signal.name === signal).reduce((q, r) => {
    const one = c.write(q, r, c.fields[0].key, path).project!;
    return field ? c.write(one, r, ...field).project! : one;
  }, p);
};
const open = (p: Project, hash: string) => { window.location.hash = hash; return render(<ProjectProvider initial={p}><Watch /><Shell /></ProjectProvider>); };
const table = (of = 'SIL') => screen.getByRole('table', { name: `Variables of ${of}` });
const lines = (kind = '') => [...table().querySelectorAll<HTMLElement>(`tbody tr[data-line^="ep ${kind}"]`)];
const heads = () => lines('head').map((x) => x.querySelector('a')!.textContent);
const press = (label: string | RegExp) => act(() => { const b = screen.getByRole('button', { name: label }); b.focus(); fireEvent.click(b); });
const pick = (label: string, value: string) => act(() => { const s = screen.getByLabelText(label) as HTMLSelectElement; fireEvent.change(s, { target: { value: [...s.options].find((o) => o.textContent === value)!.value } }); });
const status = (label: string) => [...document.querySelectorAll('.aside dt')].find((x) => x.textContent === label)?.nextElementSibling?.textContent;
const find = (text: string) => act(() => { fireEvent.change(screen.getByLabelText('Find a variable or a signal'), { target: { value: text } }); });

describe('one endpoint across the aircraft', () => {
  it('says what there is, with the numbers of counts.ts, and puts LRUs without a variable in one line', () => {
    const { p, sil, desktop } = start();
    const q = name(p, sil, 'ADC-1', '[Mach]', 'sil.mach', ['type', 'float32']);
    open(q, `#/endpoints/${sil}`);
    const { totals, lrus } = endpointCounts(q, sil, desktop);
    // The first configuration that runs it is taken before one is chosen.
    expect((screen.getByLabelText('Count what is open for') as HTMLSelectElement).value).toBe(desktop);
    expect(document.querySelector('.ep-what')!.textContent).toBe(`1 variable at 1 LRU. ${totals.open} signals are open in Desktop SIL.`);
    expect(status('Open in Desktop SIL')).toBe(String(totals.open));
    expect(screen.getByRole('button', { name: `Open, ${totals.open}` })).toBeTruthy();
    expect(heads()).toEqual(['ADC-1']);
    expect(lines('head')[0].textContent).toContain('sends 9 signals1 of 9 signals has a variable · Open ADC-1');
    const here = [...lrus.values()].filter((x) => x.runs === 'here' && !x.variables && rowsOfLru(q, x.name).length);
    expect(lines('pile').map((x) => x.textContent)).toEqual([
      expect.stringMatching(new RegExp(`^${here.length} more LRUs that Desktop SIL runs as SILNone has a variable · ${totals.open - 8} open · Show them`)),
      expect.stringMatching(/^1 more LRU that Desktop SIL does not run as SILNo variable · Show them/),
    ]);
    press(/^Show them: 1 more LRU /);
    expect(heads()).toEqual(['ADC-1', 'EICAS']);
    expect(lines('head')[1].textContent).toContain('hardware in Desktop SIL');
    press(/^Hide them/);
    expect(heads()).toEqual(['ADC-1']);
  });

  it('takes a name in the same cell, which is there on the page of the LRU, and changes no ICD', () => {
    const { p, sil } = start();
    open(name(p, sil, 'ADC-1', '[Mach]', 'sil.mach'), `#/endpoints/${sil}`);
    const before = designSum(store.project);
    press('Open, ' + endpointCounts(store.project, sil, store.project.configurations![0].id).totals.open);
    press('+ Add variable, SIL for [Baro Altitude]');
    const box = document.activeElement as HTMLInputElement;
    act(() => { fireEvent.change(box, { target: { value: 'sil.alt' } }); });
    act(() => { fireEvent.keyDown(box, { key: 'Enter' }); });
    expect(document.querySelector('.ep-said')!.textContent).toMatch(/sil\.alt is the variable of \[Baro Altitude\] in SIL .*Nothing in the ICD changed\./);
    // A row for each path now, and the next thing to do has the focus. It stays listed under Open.
    const own = lines().filter((x) => x.querySelector('.ep-signal')?.textContent?.startsWith('[Baro Altitude]'));
    expect(own).toHaveLength(2);
    expect(document.activeElement!.textContent).toMatch(/^Use sil\.alt here too/);
    act(() => { fireEvent.click(document.activeElement!); });
    expect(designSum(store.project)).toBe(before);
    act(() => { fireEvent.click(within(lines('head')[0]).getByRole('link', { name: 'Open ADC-1' })); });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('ADC-1');
    expect(screen.getByRole('table', { name: 'Software variables of ADC-1' }).textContent).toContain('sil.alt');
    // The head of the column and the row in Status lead back, to the group of this LRU.
    const there = `#/endpoints/${sil}?device=${uid(p, 'ADC-1')}`;
    expect(within(screen.getByRole('table', { name: 'Software variables of ADC-1' })).getByRole('link', { name: 'SIL' }).getAttribute('href')).toBe(there);
    expect(screen.getByRole('link', { name: /^SIL: \d+ of 9 signals$/ }).getAttribute('href')).toBe(there);
    act(() => store.undo());
    act(() => store.undo());
    expect(store.project.signalBindings!.some((b) => b.path === 'sil.alt')).toBe(false);
  });

  it('opens the group of the LRU that a link names, also one without a variable', () => {
    const { p, sil } = start();
    const q = name(p, sil, 'ADC-1', '[Mach]', 'sil.mach');
    open(q, `#/endpoints/${sil}`);
    pick('Group by', 'None');
    act(() => navigate('endpoints', sil, { device: uid(q, 'EICAS') }));
    expect((screen.getByLabelText('Group by') as HTMLSelectElement).value).toBe('LRU');
    expect(heads()).toContain('EICAS');
    expect(document.activeElement!.textContent).toBe('Rows of EICAS');
    expect(document.activeElement!.getAttribute('aria-expanded')).toBe('true');
    act(() => { fireEvent.click(document.activeElement!); });
    expect(lines('head').map((x) => x.querySelector('button')!.getAttribute('aria-expanded'))).toContain('false');
  });

  it('lists every row once by LRU, by message and in one list, and finds by variable and by signal', () => {
    const { p, sil } = start();
    open(name(p, sil, 'ADC-1', '[Mach]', 'sil.mach'), `#/endpoints/${sil}`);
    const all = p.devices.flatMap((d) => rowsOfLru(p, d.id));
    pick('Group by', 'None');
    const units = new Set(all.map((x) => (x.role === 'Sends' ? x.value : x.key)));
    expect(lines()).toHaveLength(units.size);
    for (const by of ['LRU', 'Message', 'None']) {
      pick('Group by', by);
      find('SIL.MACH');
      expect(lines().filter((x) => x.querySelector('.ep-signal')).map((x) => x.querySelector('.ep-signal a')!.textContent)).toEqual(['[Mach]']);
      find('airspeed');
      const of = lines().filter((x) => x.querySelector('.ep-signal'));
      expect(of.length).toBeGreaterThan(1);
      expect(of.every((x) => /airspeed/i.test(x.querySelector('.ep-signal')!.textContent!))).toBe(true);
      find('nothing like it');
      expect(screen.getByText(/No variable or signal matches/)).toBeTruthy();
      find('');
    }
  });

  it('shortens a long group, and shows all of it', () => {
    const { p, sil } = start(largeProject(4));
    open(name(p, sil, 'ADC-1', '[Mach]', 'sil.mach'), `#/endpoints/${sil}`);
    const drawn = () => lines().filter((x) => x.querySelector('.ep-signal')).length;
    expect(drawn()).toBe(10);
    const n = Number(/Show all (\d+)/.exec(lines('more')[0].textContent!)![1]);
    expect(lines('more')[0].textContent).toMatch(new RegExp(`^${n - 10} more open signals of ADC-1, in `));
    press(`Show all ${n} of ADC-1`);
    expect(drawn()).toBe(n);
    expect(document.activeElement!.textContent).toBe('Show fewer of ADC-1');
    press('Show fewer of ADC-1');
    expect(drawn()).toBe(10);
  });

  it('opens Fill many for the LRU of a group, and one Undo takes it back', () => {
    const { p, sil } = start();
    open(name(p, sil, 'ADC-1', '[Mach]', 'sil.mach'), `#/endpoints/${sil}`);
    press('Fill many at ADC-1…');
    expect((screen.getByLabelText('At the LRU') as HTMLSelectElement).value).toBe('ADC-1');
    const had = store.project.signalBindings!.length;
    press(/^Apply \d+ variables$/);
    expect(store.project.signalBindings!.length).toBeGreaterThan(had);
    expect(screen.queryByLabelText('At the LRU')).toBeNull();
    expect(document.activeElement?.tagName).toBe('BUTTON');
    act(() => store.undo());
    expect(store.project.signalBindings!.length).toBe(had);
  });

  it('counts what is wrong by the findings of the resolver, and shows the rows', () => {
    const { p, sil } = start();
    let q = name(p, sil, 'FCC-A', '[Mach]', 'same');
    q = name(q, sil, 'FCC-A', '[Baro Altitude]', 'same');
    q = name(q, sil, 'ADC-1', '[Air Data Valid]', 'sil.valid', ['type', 'float32']);
    q = { ...q, signalBindings: [...q.signalBindings!, { id: 'ICD-BND-999999', target: sil, device: uid(p, 'ADC-1'), signalId: 'ICD-SIG-999999', frameId: 'ICD-PHY-0301-F1', path: 'sil.gone' }] };
    open(q, `#/endpoints/${sil}`);
    expect([status('Type differs from the signal'), status('Signal no longer in the ICD')]).toEqual(['1', '1']);
    expect(Number(status('Name used twice in one LRU'))).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole('link', { name: /^Signal no longer in the ICD: 1/ }).getAttribute('href')).toBe('#/software?show=aside');
    press(/^Type differs from the signal: 1/);
    expect(lines().filter((x) => x.querySelector('.ep-signal')).map((x) => x.textContent)).toEqual([expect.stringContaining('sil.valid')]);
    press(/^Name used twice in one LRU: /);
    expect(lines().filter((x) => x.querySelector('.ep-signal')).every((x) => x.textContent!.includes('same'))).toBe(true);
    press('All');
    expect(screen.queryByRole('button', { name: /^Name used twice, / })).toBeNull();
  });

  it('counts nothing as open for a recorder, or where the configuration does not run it, and says so', () => {
    const { p, sil, fti } = start();
    const q = addConfiguration(name(p, sil, 'ADC-1', '[Mach]', 'sil.mach'), { name: 'Bench', default: 'hardware', lrus: {} }).project!;
    open(q, `#/endpoints/${sil}`);
    pick('Count what is open for', 'Bench');
    expect(document.querySelector('.ep-what')!.textContent).toContain('Bench runs no LRU as SIL, so nothing is counted as open.');
    expect(status('Name used twice in one LRU')).toBe('Not checked');
    press('Count for Desktop SIL');
    expect(document.querySelector('.ep-what')!.textContent).toContain('are open in Desktop SIL.');
    // To another endpoint, without going back. What was open of the first one goes with it.
    press('Details of SIL');
    expect(screen.getAllByRole('button', { name: /^Retire/ })).toHaveLength(1);
    pick('Endpoint', 'Recorder');
    expect(screen.queryByRole('button', { name: /^Retire/ })).toBeNull();
    expect(screen.getAllByRole('table')).toHaveLength(1);
    expect(window.location.hash).toBe(`#/endpoints/${fti}`);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Recorder');
    expect(document.querySelector('.ep-what')!.textContent).toContain('nothing is counted as open');
    expect(screen.queryByRole('button', { name: 'Fill many…' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Open, / })).toBeNull();
    pick('Endpoint', 'Flight software');
    expect(document.querySelector('.ep-foot')!.textContent).toContain('a change waits for a commit');
  });

  it('draws only what is in view of a long list', () => {
    const { p, sil } = start(largeProject(12));
    open(p, `#/endpoints/${sil}`);
    pick('Group by', 'None');
    expect(Number(table().getAttribute('aria-rowcount'))).toBeGreaterThan(300);
    expect(lines().length).toBeLessThan(80);
  });
});

it('exports the names of one endpoint at every LRU, and each LRU reads its own again', () => {
  const { p, sil } = start();
  const q = name(name(p, sil, 'ADC-1', '[Mach]', 'sil.mach'), sil, 'FCC-A', '[Mach]', 'sil.fcc.mach');
  const text = endpointToCsv(q, sil);
  const rows = text.trim().split('\n').slice(1);
  expect(rows).toHaveLength(q.signalBindings!.length);
  expect(new Set(rows.map((x) => x.split(',')[0]))).toEqual(new Set(['ADC-1', 'FCC-A']));
  for (const d of ['ADC-1', 'FCC-A']) {
    expect(readCsv(q, d, text, sil).project).toBe(q);
    expect(readCsv(p, d, text, sil).project.signalBindings!.map((b) => b.path)).toEqual(q.signalBindings!.filter((b) => b.device === uid(q, d)).map((b) => b.path));
  }
});
