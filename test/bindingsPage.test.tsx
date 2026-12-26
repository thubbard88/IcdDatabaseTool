import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { recordsBehind } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { BindingsGrid } from '../src/webview/components/bindings/BindingsGrid';
import { RecorderNames } from '../src/webview/components/bindings/RecorderNames';
import { bindingsAt } from '../src/webview/lib/bindings/bound';
import { cellsOf, runOf } from '../src/webview/lib/bindings/cells';
import { choosePaths, receiverPaths } from '../src/webview/lib/bindings/choosePaths';
import { columnsOf } from '../src/webview/lib/bindings/columns';
import { setAside, variablesAside } from '../src/webview/lib/bindings/follow';
import { moveNames, together } from '../src/webview/lib/bindings/moveNames';
import { pathsOfLru } from '../src/webview/lib/bindings/paths';
import { resolve } from '../src/webview/lib/bindings/resolve';
import { pathRows } from '../src/webview/lib/bindings/rows';
import { nameText, waitingNames } from '../src/webview/lib/bindings/waiting';
import { belongTo, navigate, travel, useHistory } from '../src/webview/lib/router';
import { mappingFor } from '../src/webview/lib/sources';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project, SoftwareMapping } from '../src/webview/model/types';
import { ADL, airData, bind, CAS, FCCA, FCCB, FTI, HIL, SAT, sub, TARGETS } from './bindingsResolverFixture';
import { big } from './manySignals';

/* Issue #276, step 7: the page goes by path (docs/design/signal-bindings.md, sections 4 and 11). */

const F1 = 'ICD-PHY-0001-F1';
const CASN = '[Calibrated Airspeed]';
const redo = (p: Project): Project => { const { records: _, ...rest } = p; return { ...rest, records: recordsBehind(rest as Project) } as Project; };
/** A second port of FCC-A on the same bus, with or without an ID of its own. */
const wired = (p: Project, port: { id?: string; name: string; bus: string } = { id: 'P2', name: 'CAN2', bus: 'CAN-A' }) =>
  redo({ ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: [...d.ports, port] } : d)) });
const variable = (name: string, more: Partial<SoftwareMapping> = {}): SoftwareMapping => ({ device: 'FCC-A', signalId: CAS, variable: name, type: 'float32', requirement: '', ...more });
const at = (p: Project, port = 'P1') => ({ subscriptionId: sub(p), frameId: F1, port });
const path = (p: Project, port = 'P1', signalId = CAS) => ({ device: FCCA, signalId, ...at(p, port) });
/** The same name of the same target on both paths. */
const twins = (): Project => {
  const p = wired(airData());
  return { ...p, targets: TARGETS, mappings: [variable('same', at(p, 'P1')), variable('same', at(p, 'P2'))], signalBindings: ['P1', 'P2'].flatMap((x) => [bind(HIL, FCCA, CAS, 'SAME', at(p, x)), bind(FTI, FCCA, CAS, `REC_${x}`, { ...at(p, x), point: 'wire', sample: 'update' })]) };
};
/** Names from before there were paths: two of flight software and one of a target. */
const old = (): Project => {
  const p = wired(airData());
  return { ...p, targets: TARGETS, mappings: [variable('cas_old'), variable('sat_old', { signalId: SAT })], signalBindings: [bind(HIL, FCCA, CAS, 'CAS_OLD', { subscriptionId: sub(p) })] };
};

let now: ReturnType<typeof useProject>;
let steps: ReturnType<typeof useHistory>;
const Grab = () => { now = useProject(); steps = useHistory(); return null; };
const open = (p: Project, lru = 'FCC-A', target?: Parameters<typeof navigate>[2]) => {
  act(() => navigate('software', lru, target));
  return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (el: HTMLElement, value: string, key = 'Enter') => { act(() => el.focus()); fireEvent.change(el, { target: { value } }); fireEvent.keyDown(el, { key }); };
const cell = (column: string, port = 'CAN1', signal = CASN) => screen.getByLabelText((l) => l.startsWith(`${column} for ${signal} from `) && l.includes(` by ${port} · `));
const enter = (el: HTMLElement, value: string) => { fireEvent.keyDown(el, { key: 'Enter' }); type(document.querySelector<HTMLElement>('tbody input')!, value); };
const rowsShown = () => [...document.querySelectorAll<HTMLElement>('tbody tr[data-row]')];
const aside = () => screen.getByRole('region', { name: 'Set aside' });
const project = () => now.project;
const variables = () => project().mappings.map((m) => [m.variable, m.frameId, m.port]);
const again = () => { cleanup(); belongTo({}); };

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); vi.spyOn(document, 'hasFocus').mockReturnValue(true); belongTo({}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('a row for each path', () => {
  it('shows port, bus and frame in every row, also of a signal with one path, grouped and not', () => {
    const shown = () => rowsShown().map((r) => r.querySelector('.bd-where')!.textContent);
    open(old());
    for (const grouped of [true, false]) {
      expect(shown().sort()).toEqual(['CAN1 · CAN-A · 0x100', 'CAN1 · CAN-A · 0x100', 'CAN2 · CAN-A · 0x100', 'CAN2 · CAN-A · 0x100']);
      // The head of a group takes no name.
      for (const h of document.querySelectorAll('.bd-head')) expect(h.querySelector('[data-col]')).toBeNull();
      if (grouped) fireEvent.click(screen.getByLabelText('Group by signal'));
    }
    again();
    open(airData());
    expect(shown()).toEqual(['CAN1 · CAN-A · 0x100', 'CAN1 · CAN-A · 0x100']);
    again();
    open(named(sampleProject()), 'ADC-1');
    expect(shown()).toContainEqual(expect.stringMatching(/A429-TX3 · label \d+$/));
  });

  it('goes with the arrows from path to path, over the heads of the signals', () => {
    open(old());
    act(() => cell('Flight software', 'CAN2').focus());
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(cell('Flight software', 'CAN1', '[Static Air Temp]'));
  });

  it('filters by bus, and by what is not assigned', () => {
    open(named(sampleProject()), 'ADC-1');
    const all = rowsShown().length;
    fireEvent.change(screen.getByRole('combobox', { name: 'Bus' }), { target: { value: 'CAN-A' } });
    expect(rowsShown().length).toBeLessThan(all);
    expect(rowsShown().every((r) => r.textContent!.includes('CAN-A'))).toBe(true);
    again();
    const q = old();
    open({ ...q, mappings: q.mappings.slice(0, 1) });
    fireEvent.click(screen.getByLabelText('Not assigned only'));
    expect(new Set(rowsShown().map((r) => r.dataset.signal))).toEqual(new Set([CAS]));
  });
});

describe('an edit names its path', () => {
  it('changes the name of its own row alone, where both paths have the same', () => {
    for (const [port, other, id, left] of [['CAN1', 'CAN2', 'P1', 'P2'], ['CAN2', 'CAN1', 'P2', 'P1']]) {
      open(twins());
      enter(cell('Flight software', port), 'new');
      expect([id, left].map((x) => mappingFor(project(), path(project(), x))!.variable)).toEqual(['new', 'same']);
      enter(cell('Bench HIL', port), 'NEW');
      expect([id, left].map((x) => bindingsAt(project(), HIL, path(project(), x)).map((b) => b.path))).toEqual([['NEW'], ['SAME']]);
      expect(cell('Bench HIL', other).textContent).toContain('SAME');
      again();
    }
  });

  it('does so in the inspector, for every field and for what a recorder has', () => {
    open(twins());
    act(() => cell('Flight software', 'CAN2').focus());
    type(screen.getByLabelText(/^Software type of .* by CAN2 /), 'float64');
    expect(['P1', 'P2'].map((x) => mappingFor(project(), path(project(), x))!.type)).toEqual(['float32', 'float64']);
    act(() => cell('Recorder', 'CAN2').focus());
    fireEvent.change(screen.getByLabelText(/^Records from, of .* by CAN2 /), { target: { value: 'variable' } });
    fireEvent.change(screen.getByLabelText(/^Another earlier name of /), { target: { value: 'REC_OLD' } });
    press('Add');
    expect(document.querySelector('[role="alert"]')?.textContent).toBeUndefined();
    press('Remove binding');
    expect(bindingsAt(project(), FTI, path(project(), 'P1'))).toMatchObject([{ path: 'REC_P1', point: 'wire' }]);
    expect(bindingsAt(project(), FTI, path(project(), 'P2'))).toEqual([]);
    act(() => now.undo());
    expect(bindingsAt(project(), FTI, path(project(), 'P2'))).toMatchObject([{ path: 'REC_P2', point: 'variable', alternates: ['REC_OLD'] }]);
  });

  it('writes the path into a name that had none, and gives a new port its ID', () => {
    const p = wired(airData(), { name: 'CAN2', bus: 'CAN-A' });
    open(p);
    enter(cell('Flight software', 'CAN2'), 'second');
    const port = project().devices.find((d) => d.id === 'FCC-A')!.ports.find((x) => x.name === 'CAN2')!.id;
    expect(port).toBeTruthy();
    expect(variables()).toEqual([['second', F1, port]]);
    // The row is the same, though its port has an ID now.
    expect(document.activeElement).toBe(cell('Flight software', 'CAN2'));
    again();
    open({ ...airData(), mappings: [variable('only')] });
    enter(screen.getByLabelText(/^Flight software for \[Calibrated Airspeed\]/), 'renamed');
    expect(variables()).toEqual([['renamed', F1, 'P1']]);
  });

  it('lists two variables of one path, as after a merge, and removes the one that is pressed', () => {
    const p = twins();
    open({ ...p, mappings: [...p.mappings, variable('merged', at(p, 'P1'))] });
    expect(cell('Flight software', 'CAN1').textContent).toContain('bound more than once');
    act(() => cell('Flight software', 'CAN1').focus());
    press('Remove the variable merged');
    expect(variables().map((x) => x[0])).toEqual(['same', 'same']);
  });
});

/** Nothing carries the signals yet. */
const unrouted = (): Project => redo({ ...airData(), targets: TARGETS, realizations: [], mappings: [variable('waits')] });

describe('a signal without a path', () => {
  it('refuses an entry with the way to Routing, and coming back keeps filter, selection and focus', async () => {
    open(unrouted());
    fireEvent.click(screen.getByRole('button', { name: 'Receives' }));
    const target = () => screen.getByLabelText('Bench HIL for [Static Air Temp] from ADAHRS-L: no path yet');
    act(() => target().focus());
    for (const key of ['Enter', 'x', 'F2']) {
      fireEvent.keyDown(target(), { key });
      expect(document.querySelector('tbody input')).toBeNull();
      expect(screen.getByRole('alert').textContent).toMatch(/^Nothing carries this signal here yet.*Make a path on Routing$/);
    }
    const link = within(screen.getByRole('alert')).getByRole('link', { name: 'Make a path on Routing' });
    act(() => link.focus());
    fireEvent.click(link);
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/^Routing/));
    act(() => travel(steps.back!));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Signal bindings'));
    expect(screen.getByRole('button', { name: 'Receives' }).getAttribute('aria-pressed')).toBe('true');
    expect(target().getAttribute('aria-selected')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(target()));
    expect(project().signalBindings).toBeUndefined();
  });

  it('is one line, with the name that is there in grey, which can be removed', () => {
    open(unrouted());
    expect(rowsShown()).toHaveLength(2);
    expect(rowsShown()[0].textContent).toContain('No path yet');
    expect(screen.getByLabelText('Flight software for [Calibrated Airspeed] from ADAHRS-L: waits, no path yet')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove waits' })[0]);
    expect(project().mappings).toEqual([]);
    act(() => { now.undo(); });
    expect(variables()).toEqual([['waits', undefined, undefined]]);
  });
});

describe('names that are not assigned', () => {
  it('are seen at the head of their signal, counted by column and above the grid, and not in Set aside', () => {
    open(old());
    expect(screen.getByRole('region', { name: 'Names that are not assigned' }).textContent).toContain('3 names of FCC-A are not assigned to a path');
    expect(document.querySelector('[data-head="fsw"]')!.textContent).toContain('2 not assigned');
    expect(screen.getByRole('columnheader', { name: /Bench HIL/ }).textContent).toContain('1 not assigned');
    expect(document.querySelector('.bd-head')!.textContent).toContain('cas_old of Flight software is not assigned: could be for CAN1 · CAN-A · 0x100 or CAN2 · CAN-A · 0x100');
    expect(screen.queryByRole('region', { name: 'Set aside' })).toBeNull();
    // They are on no row.
    expect(cell('Flight software', 'CAN1').textContent).toBe('+ Bind');
  });

  it('are assigned one by one, each as one step of Undo, and the focus goes to the row', () => {
    open(old());
    fireEvent.click(screen.getAllByRole('button', { name: 'Assign cas_old to CAN2 · CAN-A · 0x100' })[0]);
    expect(['P1', 'P2'].map((x) => mappingFor(project(), path(project(), x))?.variable)).toEqual([undefined, 'cas_old']);
    expect(document.activeElement).toBe(cell('Flight software', 'CAN2'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Assign CAS_OLD to CAN1 · CAN-A · 0x100' })[0]);
    expect(bindingsAt(project(), HIL, path(project(), 'P1')).map((b) => b.path)).toEqual(['CAS_OLD']);
    act(() => { now.undo(); });
    act(() => { now.undo(); });
    expect(waitingNames(project())).toHaveLength(3);
  });

  it('are assigned from the inspector by the keyboard, which passes over them in the grid', () => {
    open(old());
    expect(document.querySelector('.bd-waiting button')!.getAttribute('tabindex')).toBe('-1');
    act(() => cell('Bench HIL', 'CAN1').focus());
    const inspector = screen.getByRole('region', { name: 'Not assigned to a path' });
    expect(within(inspector).getAllByRole('button').every((b) => b.getAttribute('tabindex') === null)).toBe(true);
    fireEvent.click(within(inspector).getByRole('button', { name: 'Assign CAS_OLD to CAN2 · CAN-A · 0x100' }));
    expect(bindingsAt(project(), HIL, path(project(), 'P2'))).toHaveLength(1);
  });

  it('are where the link of Requirements to an LRU and a signal arrives', () => {
    open(old(), `FCC-A~${SAT}`);
    expect(document.activeElement).toBe(cell('Flight software', 'CAN1', '[Static Air Temp]'));
    expect(within(screen.getByRole('region', { name: 'Not assigned to a path' })).getByRole('button', { name: /^Assign sat_old to CAN1 / })).toBeTruthy();
  });

  /** Every receiver has a second port, on a bus of its own that carries the message too. */
  const twoBuses = (): Project => {
    const p = airData();
    const [r] = p.realizations;
    const q = redo({
      ...p, targets: TARGETS, buses: [...p.buses, { ...p.buses[0], id: 'ICD-BUS-0099', name: 'CAN-B', code: 'CAN-B' }],
      devices: p.devices.map((d) => ({ ...d, ports: [...d.ports, { id: 'P2', name: 'CAN2', bus: 'CAN-B' }] })),
      realizations: [r, { ...r, id: 'ICD-PHY-0002', bus: 'CAN-B', frames: r.frames.map((f) => ({ ...f, id: 'ICD-PHY-0002-F1' })) }],
    });
    const names = ['FCC-A', 'FCC-B'].flatMap((device) => [CAS, SAT].map((signalId, i) => variable(`${device}.${i}`, { device, signalId })));
    return { ...q, mappings: names, signalBindings: [bind(HIL, FCCB, CAS, 'B_CAS', { subscriptionId: sub(q, 'FCC-B') })] };
  };

  it('are assigned for all of one LRU, and for a bus at every LRU, each as one step', () => {
    open(twoBuses());
    press('Assign these names…');
    press('Assign 2 to the path on CAN-B');
    expect(variables()).toEqual([['FCC-A.0', 'ICD-PHY-0002-F1', 'P2'], ['FCC-A.1', 'ICD-PHY-0002-F1', 'P2'], ['FCC-B.0', undefined, undefined], ['FCC-B.1', undefined, undefined]]);
    act(() => { now.undo(); });
    expect(waitingNames(project())).toHaveLength(5);
    press('All LRUs');
    press('Assign 5 to the path on CAN-A');
    expect(waitingNames(project())).toEqual([]);
    expect(new Set(variables().map((x) => x[1]))).toEqual(new Set([F1]));
    expect(project().signalBindings![0]).toMatchObject({ frameId: F1, port: 'P1' });
    expect(screen.queryByRole('region', { name: 'Names that are not assigned' })).toBeNull();
    act(() => { now.undo(); });
    expect(waitingNames(project())).toHaveLength(5);
  });

  it('never take the place of a name that is there, and those with a choice left stay and are counted', () => {
    const p = twoBuses();
    const q = { ...p, mappings: [...p.mappings, variable('there', { subscriptionId: sub(p), frameId: 'ICD-PHY-0002-F1', port: 'P2' })] };
    const onB = together(q, waitingNames(q).filter((x) => x.lru === 'FCC-A')).find((x) => x.name === 'CAN-B')!;
    expect([onB.moves.map((m) => nameText(m.name)), onB.left]).toEqual([['FCC-A.1'], 1]);
    const forced = moveNames(q, [{ name: q.mappings[0], to: { device: FCCA, signalId: CAS, subscriptionId: sub(q), frameId: 'ICD-PHY-0002-F1', port: 'P2' } }]);
    expect(forced).toMatchObject({ done: 0, refused: 'Another name of its endpoint is there already.' });
    expect(forced.project).toBe(q);
    // Two ports on one bus: nobody can say for the reader which.
    expect(together(old(), waitingNames(old()))).toEqual([]);
  });

  it('are seen where a variable names no source and every source has one of its own by now', () => {
    const p = airData({ sources: 2 });
    const own = pathsOfLru(p, 'FCC-A').filter((v) => v.value.signal.id === CAS).map((v, i) => variable(`own_${i}`, { subscriptionId: v.value.subscription, frameId: v.paths[0].frameId, port: 'P1' }));
    expect(own).toHaveLength(2);
    const q = { ...p, mappings: [...own, variable('open')] };
    // It is in one place, and not lost.
    expect([waitingNames(q).map((x) => nameText(x.record)), variablesAside(q)]).toEqual([['open'], []]);
    expect(waitingNames(q)[0].choices).toHaveLength(2);
  });

  it('are used on every path only by a press, and only where the LRU sends', () => {
    open({ ...twoBuses(), mappings: [variable('out', { device: 'ADAHRS-L' })], signalBindings: [bind(FTI, ADL, CAS, 'REC_OUT')] }, 'ADAHRS-L');
    // A recorder needs a name for each path.
    expect(screen.queryByRole('button', { name: 'Use REC_OUT on every path' })).toBeNull();
    press('Use out on every path');
    expect(variables().map((x) => x.slice(0, 2))).toEqual([['out', F1], ['out', 'ICD-PHY-0002-F1']]);
    again();
    open(old());
    expect(screen.queryByRole('button', { name: /on every path$/ })).toBeNull();
  });
});

describe('a recorder with a name that is not assigned', () => {
  const p = twins();
  const q: Project = { ...p, signalBindings: [bind(FTI, FCCA, CAS, 'REC_1', { ...at(p), point: 'wire' }), bind(FTI, FCCA, CAS, 'REC_OPEN', { subscriptionId: sub(p), unassigned: true, point: 'wire' })], configurations: [{ id: 'ICD-CFG-9', name: 'Bench', default: 'hardware', lrus: {}, observers: [FTI] }] };
  it('keeps the cells of its paths free of that finding, and has it at the head of the signal', () => {
    const [rows, columns] = [pathRows(q, 'FCC-A'), columnsOf(q)];
    const resolved = resolve(q, q, 'ICD-CFG-9');
    expect(resolved.diagnostics.map((d) => d.code)).toContain('path-not-assigned');
    const cell = cellsOf(q, 'FCC-A', rows, columns, runOf(resolved, FCCA)).get(rows.find((x) => x.signal.id === CAS && x.path?.port === 'P1')!.key)![columns.findIndex((c) => c.target === FTI)];
    expect(cell).toMatchObject({ path: 'REC_1' });
    expect(cell.note).not.toBe('not assigned to a path');
    expect(waitingNames(q).map((x) => nameText(x.record))).toEqual(['REC_OPEN']);
  });
  it('leads from the check to where it is assigned, and to Set aside where it names no source', () => {
    for (const more of [{ subscriptionId: sub(p) }, {}]) {
      open({ ...q, signalBindings: [bind(FTI, FCCA, CAS, 'REC_OPEN', { ...more, unassigned: true, point: 'wire' })] }, 'FCC-B');
      fireEvent.change(screen.getByRole('combobox', { name: 'Configuration' }), { target: { value: 'ICD-CFG-9' } });
      press('Check connections');
      fireEvent.click(screen.getAllByRole('button', { name: /^Resolve: .*REC_OPEN/ })[0]);
      if (more.subscriptionId) {
        expect(document.activeElement).toBe(cell('Recorder', 'CAN1'));
        expect(within(screen.getByRole('region', { name: 'Not assigned to a path' })).getByRole('button', { name: 'Assign REC_OPEN to CAN2 · CAN-A · 0x100' })).toBeTruthy();
      } else {
        expect(document.activeElement).toBe(aside());
        expect(aside().textContent).toContain('REC_OPEN');
      }
      again();
    }
  });
  it('is said to be left out of the catalogue', () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<ProjectProvider initial={q}><RecorderNames target={q.targets!.find((t) => t.id === FTI)!} /></ProjectProvider>);
    press('Export catalogue of Recorder');
    expect(screen.getByRole('status').textContent).toContain('1 name. 1 name is not assigned to a path and is left out.');
  });
});

describe('Set aside', () => {
  const lost = (): Project => {
    const p = twins();
    return { ...p, mappings: [variable('gone_cas', { ...at(p), frameId: 'ICD-PHY-0009-F1', unit: 'm/s', requirement: 'SRS-7' })], signalBindings: [bind(HIL, FCCA, CAS, 'GONE_CAS', { ...at(p), frameId: 'ICD-PHY-0009-F1' })] };
  };

  it('has the variables of flight software beside the bindings, with what they say and the paths to choose from', () => {
    open(lost(), 'FCC-B');
    expect(aside().textContent).toContain('The frame is gone, or no longer carries the signal (2)');
    const line = within(aside()).getByText('gone_cas').closest('li')!;
    expect(line.textContent).toContain('float32 · m/s · SRS-7');
    expect(within(line).getAllByRole('button').map((b) => b.textContent)).toEqual([`Move to the path CAN1 · CAN-A · 0x100`, `Move to the path CAN2 · CAN-A · 0x100`, 'Remove']);
    fireEvent.click(within(line).getByRole('button', { name: /path CAN2 · / }));
    expect(variablesAside(project())).toEqual([]);
    expect(mappingFor(project(), path(project(), 'P2'))).toMatchObject({ variable: 'gone_cas', unit: 'm/s', requirement: 'SRS-7' });
    expect(setAside(project())).toHaveLength(1);
    act(() => { now.undo(); });
    expect(variablesAside(project())).toHaveLength(1);
  });

  it('swaps a variable with the one in its place, and loses neither', () => {
    const p = lost();
    open({ ...p, mappings: [...p.mappings, variable('one', at(p, 'P1')), variable('two', at(p, 'P2'))] });
    press(/^Use this one instead of one: /);
    expect(mappingFor(project(), path(project(), 'P1'))!.variable).toBe('gone_cas');
    expect(project().mappings.map((m) => m.variable).sort()).toEqual(['gone_cas', 'one', 'two']);
    expect(variablesAside(project()).map((x) => x.binding.variable)).toEqual(['one']);
  });

  it('chooses a path again that is not chosen in Routing', () => {
    open(choosePaths(twins(), 'ICD-MSG-0001', 'FCC-A', [{ realization: 'ICD-PHY-0001', port: 'P1' }]).project);
    expect(aside().textContent).toContain('The path is not chosen in Routing (3)');
    press(/^Choose its path again: .*Flight software/);
    expect([variablesAside(project()), setAside(project())]).toEqual([[], []]);
    expect(receiverPaths(project(), 'ICD-MSG-0001', 'FCC-A')!.paths.every((x) => x.chosen)).toBe(true);
  });

  it('is said under the save bar for variables too', () => {
    open(twins());
    act(() => now.update((p) => redo({ ...p, realizations: [] })));
    expect(document.body.textContent).toContain('4 signal bindings and 2 software variables were set aside.');
  });
});

describe('a signal that has no unit', () => {
  it('is said for a variable and a binding that state one, and the stated unit is lost nowhere', () => {
    for (const kind of ['float', 'bool'] as const) {
      const [p, type] = [twins(), kind === 'bool' ? 'bool' : 'float32'];
      open(redo({ ...p, signals: p.signals.map((s) => (s.id === CAS ? { ...s, type: kind, unit: '' } : s)), mappings: [variable('v', { ...at(p), unit: 'kt', type })], signalBindings: [bind(HIL, FCCA, CAS, 'H', { ...at(p), type })] }));
      for (const column of ['Flight software', 'Bench HIL']) {
        act(() => cell(column).focus());
        expect(cell(column).textContent).toContain('the signal has no unit');
        expect(screen.getAllByRole('status').some((x) => x.textContent!.includes('the signal has no unit'))).toBe(true);
      }
      expect([project().mappings[0].unit, project().signalBindings![0].unit]).toEqual(['kt', 'kt']);
      again();
    }
  });
});

describe('what is typed', () => {
  it('stays when it was refused and the row or the LRU changes, until it is applied or discarded', () => {
    open({ ...twins(), signalBindings: [] });
    act(() => cell('Bench HIL').focus());
    // A type before there is a name is refused.
    type(screen.getByLabelText(/^Type of .* by CAN1 /), 'float64');
    expect(screen.getByRole('alert').textContent).toContain('Give a name');
    act(() => cell('Bench HIL', 'CAN2').focus());
    const line = () => screen.getByRole('region', { name: 'Not applied' });
    expect(line().textContent).toContain('float64');
    press('FCC-B');
    expect(line().textContent).toContain('float64');
    fireEvent.click(within(line()).getByRole('button', { name: /^Go to Type of / }));
    expect((screen.getByLabelText(/^Type of .* by CAN1 /) as HTMLInputElement).value).toBe('float64');
    enter(cell('Bench HIL'), 'NAMED');
    // Now there is a name, and Enter takes what was kept.
    const box = screen.getByLabelText(/^Type of .* by CAN1 /);
    act(() => box.focus());
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(project().signalBindings).toMatchObject([{ path: 'NAMED', type: 'float64', frameId: F1, port: 'P1' }]);
    act(() => cell('Bench HIL', 'CAN2').focus());
    expect(screen.queryByRole('region', { name: 'Not applied' })).toBeNull();
  });

  it('is kept when the box goes before it is left', () => {
    open(twins());
    fireEvent.keyDown(cell('Flight software'), { key: 'Enter' });
    fireEvent.change(document.querySelector('tbody input')!, { target: { value: 'half_typed' } });
    // The row goes, as by an edit of somebody else that is taken in.
    act(() => now.update((p) => redo({ ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: d.ports.slice(1) } : d)) })));
    expect(screen.getByRole('region', { name: 'Not applied' }).textContent).toContain('half_typed');
    press('Discard half_typed');
    expect(screen.queryByRole('region', { name: 'Not applied' })).toBeNull();
  });
});

describe('the preview, links and a narrow window', () => {
  it('shows the selected path, and its switch selects the row of another', () => {
    open(twins());
    act(() => cell('Bench HIL').focus());
    const paths = screen.getByRole('combobox', { name: 'Path' }) as HTMLSelectElement;
    expect([...paths.options].map((o) => o.textContent)).toEqual(['CAN1 · CAN-A · 0x100', 'CAN2 · CAN-A · 0x100']);
    fireEvent.change(paths, { target: { value: paths.options[1].value } });
    expect(document.querySelector('tr.selected .bd-where')!.textContent).toBe('CAN2 · CAN-A · 0x100');
    expect(cell('Bench HIL', 'CAN2').getAttribute('aria-selected')).toBe('true');
  });

  it('arrives at the row of a frame and port', () => {
    open(twins(), `FCC-A~${CAS}`, { message: 'ICD-MSG-0001', frame: F1, port: 'P2' });
    expect(document.activeElement).toBe(cell('Flight software', 'CAN2'));
  });

  it('opens the inspector by Properties, and has the role in words for readers', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(480);
    open(twins());
    act(() => cell('Bench HIL', 'CAN2').focus());
    expect(rowsShown()[0].querySelector('.bd-role')!.textContent).toContain('Receives');
    fireEvent.click(within(cell('Bench HIL', 'CAN2')).getByRole('button', { name: 'Properties' }));
    expect(screen.getByRole('dialog', { name: 'Binding' }).textContent).toContain('CAN2');
    press('Close');
    expect(document.activeElement).toBe(cell('Bench HIL', 'CAN2'));
  });
});

describe('Paths on Routing', () => {
  const routing = (p: Project) => { act(() => navigate('routing', 'ICD-MSG-0001', { message: 'ICD-MSG-0001', device: 'FCC-A' })); return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); };
  const section = () => screen.getByRole('region', { name: 'Paths' });
  const edit = () => fireEvent.click(within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name: /Edit/ }));
  const chosen = () => project().records!.subscriptions.find((s) => s.id === sub(project()))!.bindings ?? [];

  it('chooses which count, says before what it sets aside, and lets the wiring decide again', () => {
    routing(twins());
    expect(section().textContent).toContain('None is chosen, so every path that the wiring gives counts.');
    expect(within(section()).queryByRole('checkbox')).toBeNull();
    edit();
    fireEvent.click(within(section()).getAllByRole('checkbox')[1]);
    expect(section().textContent).toMatch(/2 signal bindings in 2 endpoints will be set aside: .*They are kept\./);
    expect(section().textContent).toContain('1 software variable will be set aside: same of FCC-A.');
    press('Use 1 path');
    expect(chosen()).toEqual([{ realizationId: 'ICD-PHY-0001', port: 'P1' }]);
    expect(pathsOfLru(project(), 'FCC-A').map((x) => x.paths.length)).toEqual([1, 1]);
    expect(variablesAside(project())).toHaveLength(1);
    press('Let the wiring decide');
    expect(chosen()).toEqual([]);
    expect(variablesAside(project())).toEqual([]);
  });

  it('does not take none, and says why', () => {
    routing(twins());
    edit();
    for (const x of within(section()).getAllByRole('checkbox')) fireEvent.click(x);
    expect(section().textContent).toContain('Tick at least one path.');
    expect((within(section()).getByRole('button', { name: 'Use these paths' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('is not there for a receiver with one path', () => {
    routing(airData());
    expect(screen.queryByRole('region', { name: 'Paths' })).toBeNull();
  });
});

describe('2,000 rows', () => {
  it('draw what is in view, and the arrows, End and the window reach all of them', () => {
    const p = big({ signals: 20_000, lrus: 20, buses: 2 });
    const rows = pathRows(p, 'LRU-0');
    expect(rows.length).toBeGreaterThanOrEqual(2_000);
    const columns = columnsOf(p);
    const cells = cellsOf(p, 'LRU-0', rows, columns);
    let chosen: { row: string; col: string } | undefined;
    let draw = () => {};
    const view = () => (
      <BindingsGrid
        device="LRU-0" rows={rows} grouped columns={columns} cellOf={(r, c) => cells.get(r.key)![columns.indexOf(c)]} openCount={() => ({ waiting: 0 })} read={() => ''} notice={() => undefined}
        chosen={chosen} onChoose={(x) => { chosen = x; draw(); }} onCommit={() => {}} refusalOf={() => undefined} onNoPath={() => {}}
      />
    );
    const { rerender } = render(view());
    draw = () => rerender(view());
    const focused = () => (document.activeElement!.parentElement as HTMLElement).dataset.row;
    expect(rowsShown().length).toBeLessThan(100);
    expect(screen.getByRole('grid').getAttribute('aria-rowcount')).toBe(String(rows.length + 1));
    const first = rowsShown()[0].querySelector<HTMLElement>('[data-col="fsw"]')!;
    act(() => first.focus());
    act(() => { fireEvent.keyDown(first, { key: 'End', ctrlKey: true }); });
    expect(focused()).toBe(rows.at(-1)!.key);
    act(() => { fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' }); });
    expect(focused()).toBe(rows.at(-2)!.key);
    expect(rowsShown().length).toBeLessThan(100);
    // The page is scrolled by 40,000 pixels: other rows are drawn, and the one with the focus stays.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: -40_000, width: 900, height: 0 } as DOMRect);
    act(() => { window.dispatchEvent(new Event('scroll')); });
    const shown = rowsShown().map((r) => rows.findIndex((x) => x.key === r.dataset.row));
    expect(shown.some((i) => i > 300 && i < 600)).toBe(true);
    expect(shown).not.toContain(5);
    expect(focused()).toBe(rows.at(-2)!.key);
    // Heights that never come to rest, and a page that runs away with them, end in a page and not in an error.
    let n = 0;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top: -40_000 - 400 * (n += 1), width: 900, height: 40 + (n % 7) } as DOMRect));
    act(() => { window.dispatchEvent(new Event('scroll')); });
    expect(rowsShown().length).toBeGreaterThan(0);
  });
});
