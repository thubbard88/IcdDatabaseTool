import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { withDesign } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { RecorderNames } from '../src/webview/components/bindings/RecorderNames';
import { valueOf } from '../src/webview/lib/bindings/bound';
import { columnsOf, FLIGHT_SOFTWARE, SIMULATION } from '../src/webview/lib/bindings/columns';
import { readCsv } from '../src/webview/lib/bindings/csv';
import { addBinding, addTarget, changeBinding } from '../src/webview/lib/bindings/edit';
import { copied, copyPlan } from '../src/webview/lib/bindings/like';
import { catalogueOf } from '../src/webview/lib/bindings/names';
import { valueRows } from '../src/webview/lib/bindings/rows';
import { searchAll } from '../src/webview/lib/bindings/search';
import { suggestions } from '../src/webview/lib/bindings/suggest';
import { toCsv } from '../src/webview/lib/csv';
import { navigate } from '../src/webview/lib/router';
import { subscriptionOf } from '../src/webview/lib/sources';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project, SoftwareMapping } from '../src/webview/model/types';
import { Software } from '../src/webview/screens/Software';
import { made, seeded } from './integrationFixture';
import { threeAdcs, withConfiguration } from './instances/fixtures';

/* Faults that a second hands-on trial found on the page Signal bindings. */

const scrolled: Element[] = [];
beforeEach(() => {
  location.hash = '';
  localStorage.clear();
  scrolled.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (Element.prototype as Partial<Element>).scrollIntoView;
  window.innerWidth = 1024;
});

const base = withDesign(sampleProject(), threeAdcs().d);
const cas = base.signals.find((x) => x.name === '[Calibrated Airspeed]')!.id;
const source = base.messages.find((m) => m.signalIds.includes(cas) && subscriptionOf(base, m.id, 'FCC-2') !== undefined)!;
const map = (more: Partial<SoftwareMapping>): SoftwareMapping => ({ device: 'FCC-2', signalId: cas, variable: 'air.cas_kt', type: 'float32', requirement: '', subscriptionId: subscriptionOf(base, source.id, 'FCC-2'), ...more });
/** A signal that FCC-2 neither sends nor receives. */
const notThere = 'ICD-SIG-9999';
const withUnrouted: Project = { ...base, signals: [...base.signals, { ...base.signals[0], id: notThere, name: '[Unrouted]' }] };
const casOf = (p: Project, device = 'FCC-2') => valueRows(p, device).find((r) => r.signal.id === cas)!;

/** Flight software, simulation and two targets, each with a name of its own for one value. */
function everyTarget() {
  const n = seeded();
  let p: Project = { ...base, mappings: [map({ simulation: 'sim.fcc_2.cas' })] };
  const ids = ['hil', 'sil'].map((key) => {
    const t = made(addTarget(p, { key, name: key.toUpperCase(), kind: 'software', names: 'target' }, n));
    p = made(addBinding(t.project, { target: t.id, ...valueOf(t.project, casOf(t.project)), path: `${key}_cas` }, n)).project;
    return t.id;
  });
  return { p, hil: ids[0], sil: ids[1] };
}

const open = (p: Project, device = 'ADC-L') => {
  act(() => navigate('software', device));
  return render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
};
const find = (text: string) => fireEvent.change(screen.getByRole('searchbox', { name: 'Find in all LRUs' }), { target: { value: text } });
const result = (name: string) => within(screen.getByRole('table', { name: 'Found in all LRUs' })).getByRole('button', { name });
const focused = () => document.activeElement as HTMLElement;

describe('a result of the search', () => {
  it('selects, focuses and scrolls to the cell of the target that matched, for every target, each time', async () => {
    const { p, hil, sil } = everyTarget();
    open(p);
    for (const [text, col] of [['sim.fcc_2.cas', 'simulation'], ['air.cas_kt', 'fsw'], ['hil_cas', hil], ['sil_cas', sil], ['sim.fcc_2.cas', 'simulation'], ['sim.fcc_2.cas', 'simulation']]) {
      find(text);
      act(() => focused().blur());
      scrolled.length = 0;
      fireEvent.click(result(text));
      await waitFor(() => expect(focused().getAttribute('data-col')).toBe(col));
      expect(scrolled).toContain(focused());
      expect(focused().getAttribute('aria-selected')).toBe('true');
    }
  });

  it('of a name whose value is gone leads to the names that are set aside', async () => {
    const p: Project = { ...withUnrouted, mappings: [map({ variable: 'old.cas', signalId: notThere, subscriptionId: undefined })] };
    expect(searchAll(p, 'old.cas')[0]).toMatchObject({ handled: false, screen: 'software', param: 'FCC-2', target: { show: 'lost' } });
    open(p);
    for (let i = 0; i < 2; i++) {
      find('old.cas');
      act(() => focused().blur());
      fireEvent.click(result('old.cas'));
      await waitFor(() => expect(focused()).toBe(screen.getByRole('region', { name: 'Set aside' })));
    }
    // One that no list has, as its LRU is not there, leads where it did.
    expect(searchAll({ ...withUnrouted, mappings: [map({ device: 'FCC-9', variable: 'old.cas', signalId: notThere })] }, 'old.cas')[0]).toMatchObject({ handled: false, screen: 'signals' });
  });
});

describe('copy from a like LRU and one path for several values', () => {
  const like = withDesign(sampleProject(), withConfiguration().d);
  const made1 = addTarget(like, { key: 'hil', name: 'Bench HIL', kind: 'software', names: 'target' });
  const id = made1.id!;
  const column = (p: Project) => columnsOf(p).find((c) => c.target === id)!;
  const rows = (p: Project, lru: string, role: 'Sends' | 'Receives') => valueRows(p, lru).filter((r) => r.role === role);
  const bind = (p: Project, lru: string, role: 'Sends' | 'Receives', i: number, path: string) => addBinding(p, { target: id, ...valueOf(p, rows(p, lru, role)[i]), path }).project!;
  const asked = { device: 'ADC-C', like: 'ADC-L', find: '', replace: '', otherSource: true };

  it('allows it for values that are sent, which are read, and says so', () => {
    const p = bind(made1.project!, 'ADC-L', 'Sends', 0, 'ONE');
    const plan = copyPlan(p, column(p), asked);
    expect(plan.twice).toEqual([]);
    expect(plan.shared).toMatchObject([{ path: 'ONE', both: false }]);
    expect(plan.shared[0].who).toHaveLength(2);
    expect(copied(p, column(p), asked).done).toBe(1);
  });

  it('refuses it where two received values would be written into the path', () => {
    const p = bind(made1.project!, 'ADC-L', 'Receives', 0, 'CFG');
    expect(copyPlan(p, column(p), asked).twice.map((x) => x.path)).toEqual(['CFG']);
    expect(copied(p, column(p), asked).project).toBe(p);
  });

  it('says where a path would be read and written, and copies', () => {
    let p = bind(made1.project!, 'ADC-L', 'Sends', 0, 'BOTH');
    p = bind(p, 'ADC-L', 'Receives', 0, 'CFG');
    const both = { ...asked, find: 'CFG', replace: 'BOTH' };
    const plan = copyPlan(p, column(p), both);
    expect(plan.twice).toEqual([]);
    expect(plan.shared).toMatchObject([{ path: 'BOTH', both: true }]);
    act(() => navigate('software', 'ADC-C'));
    render(<ProjectProvider initial={p}><Software param="ADC-C" /></ProjectProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Fill many...' }));
    fireEvent.click(screen.getByRole('button', { name: 'A like LRU' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Copy from' }), { target: { value: 'ADC-L' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /another source/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'In the names, replace' }), { target: { value: 'CFG' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'with' }), { target: { value: 'BOTH' } });
    expect(within(screen.getByRole('list', { name: 'Names for several values' })).getByText(/both read and written, which Check connections warns of/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Apply 2 variables' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

/** Bench HIL names a value of FCC-1; FCC-2 asks for suggestions for the same signal and side. */
it('suggests its own pattern before a name that holds the name of the other LRU', () => {
  const n = seeded();
  const t = made(addTarget(named(sampleProject()), { key: 'hil', name: 'Bench HIL', kind: 'software', names: 'lru' }, n));
  const c = columnsOf(t.project).find((x) => x.target === t.id)!;
  const all = t.project.devices.flatMap((d) => valueRows(t.project, d.id));
  const other = all.find((r) => r.device === 'FCC-A' && r.role === 'Receives' && all.some((x) => x.device !== 'FCC-A' && x.role === 'Receives' && x.signal.id === r.signal.id))!;
  const mine = all.find((x) => x.device !== 'FCC-A' && x.role === 'Receives' && x.signal.id === other.signal.id)!.device;
  const first = (path: string) => {
    const p = made(addBinding(t.project, { target: t.id, ...valueOf(t.project, other), path }, n)).project;
    return suggestions(p, c, mine).rows.find((r) => r.row.signal.id === other.signal.id)!.candidates.map((x) => x.path);
  };
  const theirs = first('plant.fcc_a.mode_cmd');
  expect(theirs[0]).not.toBe('plant.fcc_a.mode_cmd');
  expect(theirs).toContain('plant.fcc_a.mode_cmd');
  expect(first('plant.mode_cmd')[0]).toBe('plant.mode_cmd');
});

it('names the LRU and the signal of each name that an import of names changes', async () => {
  const n = seeded();
  const rec = made(addTarget(named(sampleProject()), { key: 'fti', name: 'FTI', kind: 'observer', names: 'target' }, n));
  const row = valueRows(rec.project, 'FCC-A').find((r) => r.signal.name === '[Calibrated Airspeed]')!;
  const b = made(addBinding(rec.project, { target: rec.id, ...valueOf(rec.project, row), path: 'NEW', point: 'wire', sample: 'update' }, n));
  const file = catalogueOf(b.project, rec.id).text;
  const p = made(changeBinding(b.project, b.id, { path: 'OLD' })).project;
  render(<ProjectProvider initial={p}><RecorderNames target={p.targets!.find((x) => x.id === rec.id)!} /></ProjectProvider>);
  fireEvent.change(screen.getByLabelText('Catalogue to import for FTI'), { target: { files: [new File([file], 'names.json')] } });
  const table = await screen.findByRole('table', { name: 'Changes of the names' });
  const cells = [...table.querySelectorAll('tbody tr > *')].map((x) => x.textContent);
  expect(cells).toEqual(['FCC-A', '[Calibrated Airspeed]', 'OLD', 'NEW']);
});

it('names the target Simulation for a change of the simulation name by a file of an earlier version', () => {
  const p: Project = { ...base, mappings: [map({ simulation: 'sim.old' })] };
  const file = (...rows: string[][]) => toCsv([['signal_id', 'variable', 'simulation', 'subscription'], ...rows]);
  const at = subscriptionOf(base, source.id, 'FCC-2')!;
  const only = readCsv(p, 'FCC-2', file([cas, 'air.cas_kt', 'sim.new', at]));
  expect(only.changes.map((c) => [c.target, c.fields.map((f) => f.field)])).toEqual([[SIMULATION.name, ['simulation']]]);
  const both = readCsv(p, 'FCC-2', file([cas, 'air.new', 'sim.new', at]));
  expect(both.changes.map((c) => c.target)).toEqual([FLIGHT_SOFTWARE.name, SIMULATION.name]);
});

describe('the keyboard and the inspector', () => {
  const stops = () => [...document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')].filter((x) => x.tabIndex >= 0 && !(x as HTMLButtonElement).disabled);

  it('goes on from the grid to the inspector by the order in the document', () => {
    render(<ProjectProvider initial={base}><Software param="FCC-2" /></ProjectProvider>);
    const cell = casOfCell();
    act(() => cell.focus());
    const next = stops()[stops().indexOf(cell) + 1];
    expect(next.closest('aside')?.textContent).toContain('Binding');
  });

  it('has a way to the drawer at the chosen cell of a narrow window, and Escape comes back', () => {
    window.innerWidth = 800;
    render(<ProjectProvider initial={base}><Software param="FCC-2" /></ProjectProvider>);
    const cell = casOfCell();
    expect(within(cell).queryByRole('button', { name: 'Properties' })).toBeNull();
    act(() => cell.focus());
    const button = within(cell).getByRole('button', { name: 'Properties' });
    expect(stops()[stops().indexOf(cell) + 1]).toBe(button);
    // Enter on it presses it, and opens no editor.
    expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true);
    expect(cell.querySelector('input')).toBeNull();
    fireEvent.click(button);
    expect(cell.querySelector('input')).toBeNull();
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Binding' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Binding' })).toBeNull();
    expect(focused()).toBe(cell);
  });

  const casOfCell = () => document.querySelector<HTMLElement>(`tr[data-signal="${cas}"] [data-col="fsw"]`)!;
});

it('leaves no gap before the column that stays while the others scroll', () => {
  const css = readFileSync('src/webview/components/bindings/bindings.css', 'utf8');
  expect(css).toMatch(/\.bd-grid \.bd-signal \{ left: 0;[^}]*box-shadow: -2px 0 0 var\(--panel\)/);
});
