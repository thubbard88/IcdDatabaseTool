import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { valueOf } from '../src/webview/lib/bindings/bound';
import { columnsOf, FLIGHT_SOFTWARE } from '../src/webview/lib/bindings/columns';
import { addBinding, addTarget } from '../src/webview/lib/bindings/edit';
import { spotsOf, written } from '../src/webview/lib/bindings/fill';
import { copied, copyPlan, likeLrus, type CopyAsked } from '../src/webview/lib/bindings/like';
import { valueRows } from '../src/webview/lib/bindings/rows';
import { refusedNames, suggestions } from '../src/webview/lib/bindings/suggest';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { withDesign } from '../src/storage/records';
import type { Project, SignalBinding } from '../src/webview/model/types';
import { Software } from '../src/webview/screens/Software';
import { sampleProject } from '../src/webview/model/sample';
import { withConfiguration } from './instances/fixtures';

/* Issue #294: copy bindings from a like LRU, and suggestions for a target. */

afterEach(cleanup);
beforeEach(() => { location.hash = ''; localStorage.clear(); });

/** ADC-L, ADC-C and ADC-R share an interface. ADC-L and ADC-C read a configuration from CFG-1 and CFG-2, at one input. */
const base = withDesign(sampleProject(), withConfiguration().d);
const target = (p: Project, names: 'lru' | 'target' = 'target') => {
  const made = addTarget(p, { key: 'hil', name: 'Bench HIL', kind: 'software', names });
  return { p: made.project!, id: made.id! };
};
const column = (p: Project, id: string) => columnsOf(p).find((c) => c.target === id)!;
const sent = (p: Project, lru: string) => valueRows(p, lru).filter((r) => r.role === 'Sends');
const received = (p: Project, lru: string) => valueRows(p, lru).filter((r) => r.role === 'Receives');
const bind = (p: Project, t: string, row: ReturnType<typeof sent>[number], path: string, more: Partial<SignalBinding> = {}) =>
  addBinding(p, { target: t, ...valueOf(p, row), path, ...more }).project!;
const asked = (more: Partial<CopyAsked> = {}): CopyAsked => ({ device: 'ADC-C', like: 'ADC-L', find: '_L_', replace: '_C_', otherSource: false, ...more });

/** Two sent values and the received one of ADC-L, bound. */
function bound(names: 'lru' | 'target' = 'target') {
  const { p: start, id } = target(base, names);
  const [a, b] = sent(start, 'ADC-L');
  let p = bind(start, id, a, 'ADC_L_ONE', { type: 'float32', unit: 'm/s', conversion: { scale: 2, offset: 1 }, requirement: 'BR-1', note: 'mine' });
  p = bind(p, id, b, 'ADC_L_TWO', { type: 'float32' });
  p = bind(p, id, received(p, 'ADC-L')[0], 'ADC_L_CFG');
  return { p, id, a, b };
}

describe('copy from a like LRU', () => {
  it('offers the LRUs of the same interface only', () => {
    expect(likeLrus(base, 'ADC-C').lrus).toEqual(['ADC-L', 'ADC-R']);
    expect(likeLrus(base, 'FCC-1').why).toContain('no description');
  });

  it('lists what would be made with type, unit and conversion, and leaves another source out', () => {
    const { p, id } = bound();
    const plan = copyPlan(p, column(p, id), asked());
    expect(plan.made.map((x) => [x.was, x.path, x.type, x.unit, x.conversion])).toEqual([
      ['ADC_L_ONE', 'ADC_C_ONE', 'float32', 'm/s', { scale: 2, offset: 1 }],
      ['ADC_L_TWO', 'ADC_C_TWO', 'float32', undefined, undefined],
    ]);
    expect(plan.left.map((x) => [x.path, x.why])).toEqual([['ADC_L_CFG', 'Another source: ADC-L has it from CFG-1, ADC-C from CFG-2.']]);
    const all = copyPlan(p, column(p, id), asked({ otherSource: true }));
    expect(all.made.map((x) => x.path)).toContain('ADC_C_CFG');
    // ADC-R reads no configuration.
    expect(copyPlan(p, column(p, id), asked({ device: 'ADC-R', otherSource: true })).left[0].why).toBe('ADC-R does not receive it.');
  });

  it('copies no requirement or note, and writes nothing over what is there', () => {
    const { p: start, id } = bound();
    const p = bind(start, id, sent(start, 'ADC-C')[1], 'KEPT', { type: 'int32' });
    const before = p.signalBindings!;
    const plan = copyPlan(p, column(p, id), asked());
    expect(plan.left.map((x) => x.why)).toContain('ADC-C has KEPT already. It is left as it is.');
    const next = copied(p, column(p, id), asked());
    expect(next.done).toBe(1);
    expect(next.project.signalBindings).toEqual(expect.arrayContaining(before));
    const made = next.project.signalBindings!.find((x) => x.path === 'ADC_C_ONE')!;
    expect([made.requirement, made.note, made.unit]).toEqual([undefined, undefined, 'm/s']);
    // Nothing of the design moved.
    expect(next.project.mappings).toBe(p.mappings);
  });

  it('refuses the whole copy where one program would have a received value written into a path twice', () => {
    const { p, id } = bound();
    const plain = asked({ find: '', replace: '', otherSource: true });
    expect(copyPlan(p, column(p, id), plain).twice.map((t) => t.path)).toEqual(['ADC_L_CFG']);
    expect(copied(p, column(p, id), plain).project).toBe(p);
    // Values that are sent are read from their path, which the resolver allows.
    expect(copyPlan(p, column(p, id), plain).shared.map((t) => t.path)).toEqual(['ADC_L_ONE', 'ADC_L_TWO']);
    expect(copyPlan(p, column(p, id), asked({ find: 'ONE', replace: 'TWO' })).twice).toEqual([]);
  });

  it('lets two LRUs use one path where each is its own program', () => {
    const { p, id } = bound('lru');
    const plain = asked({ find: '', replace: '' });
    expect(copyPlan(p, column(p, id), plain).twice).toEqual([]);
    expect(copied(p, column(p, id), plain).done).toBe(2);
  });

  it('copies flight software variables into the design, without the requirement', () => {
    // Each path of the value has a variable of its own record.
    const [a] = sent(base, 'ADC-L');
    const paths = (p: Project, lru: string) => spotsOf(p, lru).filter((x) => x.row.role === 'Sends' && x.on.signalId === a.signal.id);
    const filled = written(base, FLIGHT_SOFTWARE, paths(base, 'ADC-L').map((x) => ({ row: x.row, on: x.on, path: 'adc_out.x', type: 'float32' }))).project;
    const p = { ...filled, mappings: filled.mappings.map((m) => (m.variable === 'adc_out.x' ? { ...m, requirement: 'SRS-1' } : m)) };
    const next = copied(p, FLIGHT_SOFTWARE, asked({ find: '', replace: '' })).project;
    const made = next.mappings.filter((m) => m.device === 'ADC-C');
    expect(made.map((m) => [m.variable, m.type, m.requirement, m.frameId])).toEqual(paths(next, 'ADC-C').map((x) => ['adc_out.x', 'float32', '', x.on.frameId]));
    expect(made.length).toBeGreaterThan(0);
  });
});

describe('suggested bindings', () => {
  it('gives each value candidates with reasons, and refuses a taken name without numbering it', () => {
    const { p: start, id } = target(base);
    const p = bind(start, id, sent(start, 'ADC-L')[0], 'x');
    const first = suggestions(p, column(p, id), 'ADC-C');
    expect(first.rows.length).toBe(valueRows(p, 'ADC-C').length);
    const name = first.rows[0].candidates[0];
    expect(name.why).toMatch(/usual pattern/);
    const taken = bind(p, id, sent(p, 'ADC-L')[1], name.path);
    const s = suggestions(taken, column(taken, id), 'ADC-C');
    const again = s.rows[0].candidates[0];
    expect(again.path).toBe(name.path);
    expect(refusedNames(s, [again]).get(again.row.key)).toContain(`${name.path} is the name of ADC-L`);
    // One name for two values is refused for both.
    const two = [s.rows[1].candidates[0], { ...s.rows[2].candidates[0], path: s.rows[1].candidates[0].path }];
    expect(refusedNames(s, two).size).toBe(2);
  });

  it('names a received value as received, also where the LRU sends the signal too', () => {
    const { p, id } = target(base);
    const names = suggestions(p, column(p, id), 'ADC-C').rows.map((r) => [r.row.role, r.candidates[0].path.split('.')[0]]);
    expect(names.filter(([role]) => role === 'Receives')).toEqual([['Receives', 'cfg_in']]);
    // Flight software has a variable for each path, so what is sent and what is received have one each.
    const fsw = suggestions(base, FLIGHT_SOFTWARE, 'ADC-C');
    expect(fsw.rows.length).toBe(spotsOf(base, 'ADC-C').length);
    expect(fsw.none).toEqual([]);
  });

  it('puts what the target calls the signal at another LRU first, where each LRU is its own program', () => {
    const { p: start, id } = target(base, 'lru');
    const p = bind(start, id, sent(start, 'ADC-L')[0], 'plant.one', { unit: 'm/s' });
    const [one] = suggestions(p, column(p, id), 'ADC-C').rows;
    expect(one.candidates[0]).toMatchObject({ path: 'plant.one', unit: 'm/s', why: 'Bench HIL calls it this at ADC-L.' });
    expect(one.candidates.length).toBeGreaterThan(1);
    // A name that holds the name of that LRU comes after its own pattern.
    const named = bound('lru');
    const [other] = suggestions(named.p, column(named.p, named.id), 'ADC-C').rows;
    expect(other.candidates[0].path).not.toBe('ADC_L_ONE');
    expect(other.candidates.map((x) => x.path)).toContain('ADC_L_ONE');
  });
});

let now: Project;
let undo: () => void;
function Probe() {
  const store = useProject();
  now = store.project;
  undo = store.undo;
  return null;
}
const show = (p: Project, lru: string) => {
  navigate('software', lru);
  render(<ProjectProvider initial={p}><Probe /><Software param={lru} /></ProjectProvider>);
};

describe('on the page', () => {
  it('previews every binding, changes nothing before Apply, and one Undo takes all back', () => {
    const { p } = bound();
    show(p, 'ADC-C');
    fireEvent.click(screen.getByRole('button', { name: 'Fill many...' }));
    fireEvent.click(screen.getByRole('button', { name: 'A like LRU' }));
    const panel = within(screen.getByRole('region', { name: 'Copy from a like LRU' }));
    // Without a replacement, the received value of the other source would be written into a path that is taken.
    const other = panel.getByRole('checkbox', { name: /another source/ });
    fireEvent.click(other);
    expect(panel.getByRole('alert').textContent).toContain('ADC_L_CFG');
    expect((panel.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(panel.getByLabelText('In the names, replace'), { target: { value: '_L_' } });
    fireEvent.change(panel.getByLabelText('with'), { target: { value: '_C_' } });
    fireEvent.click(other);
    expect(within(panel.getByRole('table', { name: 'Variables to make' })).getAllByRole('row')).toHaveLength(3);
    expect(within(panel.getByRole('table', { name: 'Left out' })).getAllByRole('row')).toHaveLength(2);
    expect(now.signalBindings).toHaveLength(3);
    fireEvent.click(panel.getByRole('button', { name: 'Apply 2 variables' }));
    expect(now.signalBindings).toHaveLength(5);
    expect(screen.getByText(/Copied 2 variables of Bench HIL from ADC-L to ADC-C/)).toBeTruthy();
    act(() => undo());
    expect(now.signalBindings).toEqual(p.signalBindings);
  });

  it('suggests, leaves out what is unticked, and one Undo takes all back', () => {
    const { p } = target(base);
    show(p, 'ADC-C');
    fireEvent.click(screen.getByRole('button', { name: 'Fill many...' }));
    fireEvent.click(screen.getByRole('button', { name: 'Suggestions' }));
    const panel = within(screen.getByRole('region', { name: 'Suggested bindings' }));
    const n = valueRows(p, 'ADC-C').length;
    expect(within(panel.getByRole('table', { name: 'Suggested names' })).getAllByRole('row')).toHaveLength(n + 1);
    expect(now.signalBindings).toBeUndefined();
    fireEvent.click(panel.getAllByRole('checkbox')[0]);
    fireEvent.click(panel.getByRole('button', { name: `Apply ${n - 1} variables` }));
    expect(now.signalBindings).toHaveLength(n - 1);
    act(() => undo());
    expect(now.signalBindings).toBeUndefined();
  });
});

/* Step 8 of docs/design/signal-bindings.md: a path is like another by its frame of the shared encoding and its port. */
describe('copy from a like LRU, by path', () => {
  /** A second port on the bus of the configuration input of ADC-L and ADC-C, so that each gets it by two paths. */
  const twice = (p: Project): Project => {
    const bus = (lru: string) => spotsOf(p, lru).find((x) => x.row.role === 'Receives')!.on.bus;
    return { ...p, devices: p.devices.map((d) => (d.id === 'ADC-L' || d.id === 'ADC-C' ? { ...d, ports: [...d.ports, { id: 'P9', name: 'SECOND', bus: bus(d.id) }] } : d)) };
  };
  const inputs = (p: Project, lru: string) => spotsOf(p, lru).filter((x) => x.row.role === 'Receives');
  const asIs = asked({ find: '', replace: '', otherSource: true });

  it('takes the same port, and never the sibling path', () => {
    const start = twice(base);
    expect(inputs(start, 'ADC-C').length).toBe(2 * received(base, 'ADC-C').length);
    const { p, id } = target(start, 'lru');
    const second = inputs(p, 'ADC-L').find((x) => x.on.port === 'P9')!;
    const filled = written(p, column(p, id), [{ row: second.row, on: second.on, path: 'SECOND_ONLY' }]).project;
    expect(copyPlan(filled, column(filled, id), asIs).made.map((x) => [x.path, x.on!.port])).toEqual([['SECOND_ONLY', 'P9']]);
    // Without that port the other one gets nothing.
    const one: Project = { ...filled, devices: filled.devices.map((d) => (d.id === 'ADC-C' ? { ...d, ports: d.ports.filter((x) => x.id !== 'P9') } : d)) };
    const plan = copyPlan(one, column(one, id), asIs);
    expect(plan.made).toEqual([]);
    expect(plan.left.map((x) => x.why)).toEqual(['ADC-C has no path like this one: none in the same frame with a port of the same kind.']);
  });

  it('proposes nothing where two paths fit', () => {
    const start = twice(base);
    // Two ports of one name are of one kind.
    const alike: Project = { ...start, devices: start.devices.map((d) => (d.id === 'ADC-C' ? { ...d, ports: d.ports.map((x) => (x.id === 'P9' ? { ...x, name: inputs(start, 'ADC-L')[0].on.portName! } : x)) } : d)) };
    const { p, id } = target(alike, 'lru');
    const first = inputs(p, 'ADC-L').find((x) => x.on.port !== 'P9')!;
    const filled = written(p, column(p, id), [{ row: first.row, on: first.on, path: 'ONE' }]).project;
    const plan = copyPlan(filled, column(filled, id), asIs);
    expect(plan.made).toEqual([]);
    expect(plan.left[0].why).toMatch(/^Several fit/);
  });
});

describe('a suggestion for a path beside another', () => {
  it('shows the name of the sibling as an example, and never fills it in', () => {
    const bus = spotsOf(base, 'ADC-C').find((x) => x.row.role === 'Receives')!.on.bus;
    const start: Project = { ...base, devices: base.devices.map((d) => (d.id === 'ADC-C' ? { ...d, ports: [...d.ports, { id: 'P9', name: 'SECOND', bus }] } : d)) };
    const { p, id } = target(start);
    const [one, two] = spotsOf(p, 'ADC-C').filter((x) => x.row.role === 'Receives');
    const named = written(p, column(p, id), [{ row: one.row, on: one.on, path: 'SIBLING' }]).project;
    const row = suggestions(named, column(named, id), 'ADC-C').rows.find((r) => r.row.key === two.row.key)!;
    expect(row.example).toBe(`SIBLING is its name by ${one.where}.`);
    expect(row.candidates.map((c) => c.path)).not.toContain('SIBLING');
    // Both paths are on one bus, so the port tells their names apart.
    expect(row.candidates[0].path).toMatch(/_second$/);
  });
});
