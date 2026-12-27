// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/core/stored/names';
import { Shell } from '../src/webview/App';
import { pathRows, withMapping } from '../src/core/bindings/rows';
import { designSum } from '../src/core/commits';
import { editRecords } from '../src/core/editRecords';
import { wire } from '../src/core/instances/installations';
import { comparedOf } from '../src/core/endToEndCompare';
import { choicesOf, signalsOfLru, targetOf } from '../src/core/endToEndPath';
import { takesPart } from '../src/core/endToEndTakesPart';
import { href } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { Configuration, Project, Target } from '../src/core/model/types';
import { CAS, installed, twoPaths } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/* Compare paths and what takes part under a configuration, on End to end (issue 327). */

let store: ReturnType<typeof useProject>;
const Grab = () => { store = useProject(); return null; };
const opened = (p: Project) => named(fromFiles(toFiles(p)));
const open = (hash: string, p: Project) => { window.location.hash = hash; return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); };
beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.location.hash = ''; window.localStorage.clear(); });

const uidOf = (p: Project, name: string) => p.devices.find((d) => d.id === name)!.uid!;
/** With the wire from ADAHRS-C to its bus taken off. */
function disconnected(): Project {
  const p = opened(installed());
  const d = p.devices.find((x) => x.id === 'ADAHRS-C')!;
  const port = p.records && d.ports.find((x) => x.name === 'A429-TX1') as { id?: string };
  return opened(editRecords(p, (design) => wire(design, d.uid!, (port as { id: string }).id, '')).project);
}
const compare = () => screen.getByRole('table', { name: 'Paths of [Calibrated Airspeed] to FCC-A' });
const sources = () => within(compare()).getAllByRole('rowheader').map((h) => h.querySelector('a')!.textContent);
const cellsOf = (row: HTMLElement) => Object.fromEntries([...row.querySelectorAll<HTMLElement>('td[data-label]')].map((c) => [c.dataset.label!, c.textContent!]));
const panel = (name: string) => within(screen.getByRole('heading', { name }).closest('section')!);

/** The figures of the path that the page shows below the comparison, in the words of the comparison. */
function shownBelow() {
  const total = within(screen.queryByRole('region', { name: 'Parts of the delay' }) ?? document.body).queryByRole('row', { name: /^End to end/ });
  const table = within(screen.getByRole('region', { name: 'Characteristics' }));
  const calculated = (name: string) => table.queryByRole('row', { name: new RegExp(`^${name}`) })?.querySelectorAll('td')[2].textContent;
  return {
    delay: total?.querySelectorAll('td')[0].textContent,
    margin: [...(total?.querySelectorAll('td')[2].querySelectorAll('div') ?? [])].at(-1)?.textContent?.replace('Margin: ', ''),
    rate: calculated('Rate'), resolution: calculated('Resolution'),
    result: panel('Result').getAllByText(/./, { selector: '.badge' })[0].textContent,
  };
}

/** Holds each row of the comparison against the view of its own path. */
function holds(p: Project, receiver: string, signal: string): number {
  const s = p.signals.find((x) => x.id === signal)!;
  const rows = comparedOf(p, receiver, s);
  if (!rows.length) return 0;
  open(href('endtoend', receiver, targetOf(rows[0].choice)), p);
  const table = screen.getByRole('table', { name: `Paths of ${s.name} to ${receiver}` });
  const shown = [...table.querySelectorAll<HTMLElement>('tbody > tr:first-child')].map((r) => ({ cells: cellsOf(r), to: r.querySelector('a')!.getAttribute('href')! }));
  cleanup();
  expect(shown).toHaveLength(rows.length);
  for (const { cells, to } of shown) {
    open(to, p);
    expect(screen.queryByText(/path of this link is no longer there/)).toBeNull();
    const one = shownBelow();
    const bare = (x: string | undefined) => x?.replace(/^[✓✕?≈–]\s*/, '').replace(/ Calculated$/, '');
    expect(cells['Slowest delay']).toBe(one.delay ?? 'Not known');
    expect(cells.Margin).toBe(one.margin ?? 'Not known');
    for (const [label, mine] of [['Rate', one.rate], ['Resolution', one.resolution]] as const) {
      if (mine === undefined || mine === 'Not known') continue;
      expect(bare(cells[label])!.startsWith(bare(mine)!)).toBe(true);
    }
    expect(cells.Result).toBe(one.result);
    cleanup();
  }
  return rows.length;
}

describe('compare paths', () => {
  it('has the three sources of one signal at one FCC, with their figures, and none named best', () => {
    open(`#/endtoend/FCC-A?signal=${CAS}`, opened(installed()));
    expect(sources()).toEqual(['ADAHRS-L', 'ADAHRS-C', 'ADAHRS-R']);
    const rows = [...compare().querySelectorAll<HTMLElement>('tbody > tr:first-child')].map(cellsOf);
    expect(rows.map((r) => [r.Ports, r.Bus, r.Evidence])).toEqual([1, 2, 3].map((k) => [`A429-TX1 → RX${k}`, `A429-TX${k + 2}`, 'Estimated']));
    for (const r of rows) for (const label of ['Identifier', 'Rate', 'Resolution', 'Slowest delay', 'Limit', 'Margin']) expect(r[label]).not.toMatch(/Not known|Not set/);
    expect(panel('Compare paths to FCC-A').queryByText(/best|recommended/i)).toBeNull();
  });

  it('a row has the figures of the view of its own path', () => {
    expect(holds(opened(installed()), 'FCC-A', CAS)).toBe(3);
    cleanup();
    expect(holds(opened(twoPaths()), 'FCC-A', CAS)).toBe(4);
  });

  it('a row opens its path and says which is shown', () => {
    open(`#/endtoend/FCC-A?signal=${CAS}`, opened(installed()));
    expect(within(compare()).getByRole('link', { name: /^Open the path from ADAHRS-L/ }).getAttribute('aria-current')).toBe('true');
    act(() => { fireEvent.click(within(compare()).getByRole('link', { name: /^Open the path from ADAHRS-R/ })); });
    expect(window.location.hash).toContain('publisher=ADAHRS-R');
    expect(within(compare()).getByRole('link', { name: /^Open the path from ADAHRS-R/ }).getAttribute('aria-current')).toBe('true');
    expect((screen.getByLabelText('Receiver and path') as HTMLSelectElement).selectedOptions[0].textContent).toContain('From ADAHRS-R');
  });

  it('keeps a disconnected source in the list, with its reason and the way to mend it', () => {
    open(`#/endtoend/FCC-A?signal=${CAS}`, disconnected());
    expect(sources()).toEqual(['ADAHRS-L', 'ADAHRS-C', 'ADAHRS-R']);
    const gone = within(compare()).getByRole('link', { name: /^Open the path from ADAHRS-C/ }).closest('tbody')!;
    expect(cellsOf(gone.querySelector('tr')!)).toMatchObject({ Bus: 'No bus', Identifier: 'Not known', Rate: 'Not known', 'Slowest delay': 'Not known', Margin: 'Not known', Evidence: 'Missing' });
    expect(gone.querySelector('.e2e-cmp-why')!.textContent).toMatch(/ADAHRS-C/);
    expect(within(gone).getByRole('link', { name: /^Connect ports/ })).toBeTruthy();
    // And it opens.
    act(() => { fireEvent.click(within(gone).getByRole('link', { name: /Open the path/ })); });
    expect(screen.queryByText(/path of this link is no longer there/)).toBeNull();
    expect(screen.getByRole('list', { name: 'What is missing' }).textContent).toContain('No bus brings it from ADAHRS-C to FCC-A');
  });

  it('is not there for a signal with one source', () => {
    const p = opened(sampleProject());
    const [d, s] = p.devices.flatMap((x) => signalsOfLru(p, x.id).filter((y) => y.role === 'receives').map((y) => [x.id, y.signal] as const))
      .find(([x, y]) => new Set(choicesOf(p, x, y.id).filter((c) => c.receiver === x).map((c) => c.sender)).size === 1)!;
    open(`#/endtoend/${d}?signal=${s.id}`, p);
    expect(screen.getByRole('heading', { name: 'The path' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /^Compare paths/ })).toBeNull();
  });
});

const TARGETS: Target[] = [{ id: 'ICD-TGT-100001', key: 'sil', name: 'SIL', kind: 'software', names: 'lru', place: 3 }, { id: 'ICD-TGT-100003', key: 'fti', name: 'FTI', kind: 'observer', names: 'target', place: 4 }];
const CONFIGURATIONS: Configuration[] = [
  { id: 'ICD-CFG-1', name: 'Aircraft', default: 'ICD-TGT-0001', lrus: {}, observers: ['ICD-TGT-100003'] },
  { id: 'ICD-CFG-2', name: 'SIL', default: 'ICD-TGT-100001', lrus: {} },
  { id: 'ICD-CFG-3', name: 'HIL', default: 'hardware', lrus: {} },
];
/** The installed fixture with flight software named at both ends of the path from ADAHRS-L. */
function configured(): Project {
  let p = opened(installed());
  const lru = uidOf(p, 'ADAHRS-L');
  const hil: Configuration = { ...CONFIGURATIONS[2], lrus: { [uidOf(p, 'FCC-A')]: 'ICD-TGT-0001', [lru]: 'hardware' } };
  p = { ...p, targets: TARGETS, configurations: [CONFIGURATIONS[0], CONFIGURATIONS[1], hil] };
  for (const [device, name] of [['ADAHRS-L', 'adahrs.cas_out'], ['FCC-A', 'fcc.cas_l']] as const) {
    const row = pathRows(p, device).find((r) => r.signal.id === CAS && (device !== 'FCC-A' || r.path?.bus === 'A429-TX3'))!;
    p = withMapping(p, row, 'variable', name);
  }
  return p;
}
/** What takes part is worked out after the page is painted, which takes as long as the computer needs. */
const painted = async () => {
  await act(() => new Promise((done) => setTimeout(done, 50)));
  await waitFor(() => expect(screen.queryByText(/^Working out what takes part/)).toBeNull(), { timeout: 20_000 });
};
async function choose(name: string) {
  act(() => {
    const select = screen.getByLabelText<HTMLSelectElement>('Configuration');
    fireEvent.change(select, { target: { value: [...select.options].find((o) => o.textContent === name)!.value } });
  });
  await painted();
}

describe('what takes part under a configuration', () => {
  it('shows implementation, variables, boundary and observers of the path', async () => {
    open(`#/endtoend/FCC-A?signal=${CAS}`, configured());
    expect(screen.queryByText(/measurement of a bench/)).toBeNull();
    const part = () => panel('What takes part');
    await choose('Aircraft');
    expect(part().getByText('Sender: ADAHRS-L runs as Flight software')).toBeTruthy();
    expect(part().getByText('adahrs.cas_out')).toBeTruthy();
    expect(part().getByText('fcc.cas_l')).toBeTruthy();
    expect(part().getByText('None: both ends are software.')).toBeTruthy();
    expect(part().getByText(/FTI is on, and records nothing of this path/)).toBeTruthy();
    await choose('HIL');
    expect(part().getByText('Sender: ADAHRS-L is real hardware')).toBeTruthy();
    expect(part().getByText(/ADAHRS-L is real hardware and FCC-A is software: what FCC-A receives comes off the wire of A429-TX3, at RX1 of FCC-A/)).toBeTruthy();
    expect(part().getByText(/No observer is on/)).toBeTruthy();
    expect(part().getByText(/None is a measurement of a bench/)).toBeTruthy();
  });

  it('says nothing of another source of the signal', () => {
    let p = disconnected();
    p = { ...p, targets: TARGETS, configurations: CONFIGURATIONS };
    const of = (sender: string) => takesPart(p, p.configurations![0], choicesOf(p, 'FCC-A', CAS).find((c) => c.sender === sender)!).diagnostics.map((d) => d.message).join(' ');
    expect(of('ADAHRS-C')).toMatch(/ADAHRS-C/);
    expect(of('ADAHRS-L')).not.toMatch(/ADAHRS-C/);
  });

  it('follows the path chosen', async () => {
    open(`#/endtoend/FCC-A?signal=${CAS}`, configured());
    await choose('Aircraft');
    act(() => { fireEvent.click(within(compare()).getByRole('link', { name: /^Open the path from ADAHRS-C/ })); });
    expect(panel('What takes part').getByText('Sender: ADAHRS-C runs as Flight software')).toBeTruthy();
    expect(panel('What takes part').queryByText('fcc.cas_l')).toBeNull();
  });

  it('switching configuration changes nothing in the project', async () => {
    open(`#/endtoend/FCC-A?signal=${CAS}`, configured());
    const before = store.project;
    const sums = () => [designSum(store.project.committed), designSum(store.project.records ? { ...store.project.committed, ...store.project } : store.project)];
    const were = sums();
    for (const name of ['Aircraft', 'SIL', 'HIL', 'None chosen', 'Aircraft']) {
      await choose(name);
      expect([store.edits, store.dirty, store.project === before]).toEqual([0, false, true]);
      expect(sums()).toEqual(were);
    }
    // Nothing on this page edits a configuration.
    expect(screen.queryByRole('button', { name: 'Edit configurations' })).toBeNull();
  });

  it('an observer that reads the path is named', () => {
    const p = configured();
    const row = choicesOf(p, 'FCC-A', CAS)[0];
    const data = { ...p, signalBindings: [{ id: 'ICD-BND-1', target: 'ICD-TGT-100003', device: uidOf(p, 'ADAHRS-L'), signalId: CAS, frameId: row.tx!.frameId, path: 'fti.cas', point: 'wire' as const }] };
    expect(takesPart(data, p.configurations![0], row).observed.map((o) => [o.text, o.name])).toEqual([['FTI records at ADAHRS-L, from the wire', 'fti.cas']]);
  });
});

describe('the way from Receives', () => {
  it('a subscribed row links to its own path', () => {
    const p = opened(twoPaths());
    open(`#/devices/${uidOf(p, 'FCC-A')}`, p);
    const links = screen.getAllByRole('link', { name: /^End to end: ADAHRS-L|^End to end: .* on CAN-A/ });
    const can = screen.getByRole('link', { name: /^End to end: .*on CAN-A$/ });
    expect(links.length).toBeGreaterThan(0);
    act(() => { fireEvent.click(can); });
    expect(window.location.hash).toContain('#/endtoend/FCC-A?');
    expect(screen.queryByText(/path of this link is no longer there/)).toBeNull();
    expect((screen.getByLabelText('Receiver and path') as HTMLSelectElement).selectedOptions[0].textContent).toContain('CAN-A');
  });
});
