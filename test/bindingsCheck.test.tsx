// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { SaveBar } from '../src/webview/components/SaveBar';
import { LEADS, leadOf } from '../src/webview/lib/bindings/findings';
import { connectionPlan } from '../src/webview/lib/bindings/plan/build';
import * as resolver from '../src/webview/lib/bindings/resolve';
import { pendingChanges } from '../src/webview/lib/changes';
import { navigate, travel } from '../src/webview/lib/router';
import * as saveFiles from '../src/webview/lib/saveFile';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { Software } from '../src/webview/screens/Software';
import { ExportPlan } from '../src/webview/components/bindings/ExportPlan';
import { Ctx } from '../src/webview/model/store';
import { ADL, airData, BENCH, bind, CAS, DESKTOP, FCCA, HIL, reference, SAT, sub } from './bindingsResolverFixture';
import { fromFiles, toFiles } from './present';

/* Issue #287: the connection check, the preview and the export on the page. */

vi.mock('../src/webview/lib/bindings/resolve', async (original) => {
  const real = await original<typeof import('../src/webview/lib/bindings/resolve')>();
  return { ...real, resolve: vi.fn(real.resolve) };
});

let now: Project;
let at: ReturnType<typeof useProject>;
const Spy = () => { at = useProject(); now = at.project; return null; };

/** The case of the mockup: HIL bench 01 is complete but for the static air temp of ADAHRS-L. */
function mockup(change: (p: Project) => Project = (p) => p): Project {
  const { project, data } = reference(airData());
  return named(fromFiles(toFiles(change({ ...project, ...data }))));
}
const setup = (p: Project = mockup(), param?: string) => render(<ProjectProvider initial={p}><Spy /><SaveBar /><Software param={param} /></ProjectProvider>);

beforeEach(() => { act(() => navigate('software')); window.location.hash = ''; vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const result = () => within(screen.getByRole('region', { name: 'Result' })).getByRole('status');
const press = (name: string | RegExp) => { const b = screen.getByRole('button', { name }); b.focus(); fireEvent.click(b); };
const choose = (id = BENCH) => fireEvent.change(screen.getByRole('combobox', { name: 'Configuration' }), { target: { value: id } });
const cell = (signal: string, column: string) => screen.getByLabelText(new RegExp(`^${column} for \\[${signal}\\]( from [^:]+)?: `));
const head = (column: string) => screen.getByRole('columnheader', { name: new RegExp(`^${column}`) }).textContent!;
const enter = (signal: string, column: string, value: string) => {
  fireEvent.keyDown(cell(signal, column), { key: 'Enter' });
  const box = document.querySelector('tbody input') as HTMLInputElement;
  box.focus();
  fireEvent.change(box, { target: { value } });
  fireEvent.keyDown(box, { key: 'Enter' });
};
const preview = () => screen.getByRole('heading', { name: 'Connection preview' }).closest<HTMLElement>('.panel, section')!;
const nodes = () => [...document.querySelectorAll('.bd-node')].map((n) => [...n.children].map((c) => c.textContent).join(' | '));

describe('the case of the mockup, through the page', () => {
  it('is not ready for one value, Resolve focuses its cell, and binding it makes it ready without a change of the design', () => {
    setup();
    expect(result().textContent).toBe('Choose or make a configuration');
    expect(screen.queryByRole('button', { name: 'Resolve' })).toBeNull();
    const design = pendingChanges(now);
    choose();
    expect(result().textContent).toBe('⚠ Not ready. ADAHRS-L sends [Static Air Temp] in ICD-PHY-0001-F1 on CAN-A, and Bench HIL has no name for it there. Enter one.');
    expect(head('Bench HIL')).toContain('Runs here');
    expect(head('Bench HIL')).toContain('1 unbound');
    // Only what runs here asks for a name.
    expect(head('Flight software')).not.toContain('unbound');
    expect(head('Desktop SIL')).not.toContain('unbound');
    expect(cell('Static Air Temp', 'Bench HIL').textContent).toBe('+ Bind');
    expect(cell('Static Air Temp', 'Flight software').textContent).toContain('Not bound');
    press('Resolve');
    expect(document.activeElement).toBe(cell('Static Air Temp', 'Bench HIL'));
    enter('Static Air Temp', 'Bench HIL', 'ADAHRS_L_SAT');
    // What is not said of the variable is not an error, and the line says so apart.
    expect(result().textContent).toBe('✓ Ready.');
    expect(screen.getByRole('button', { name: /not checked/ })).toBeTruthy();
    expect(head('Bench HIL')).toContain('0 unbound');
    expect(cell('Static Air Temp', 'Bench HIL').textContent).toContain('type not stated');
    expect(pendingChanges(now)).toEqual(design);
    expect(now.signalBindings).toHaveLength(5);
  });

  it('is reached from another LRU, past a filter and a hidden column', () => {
    setup(mockup(), 'FCC-A');
    choose();
    fireEvent.click(within(screen.getByRole('group', { name: 'Columns' })).getByRole('button', { name: 'Bench HIL' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Role' })).getByRole('button', { name: 'Receives' }));
    press('Resolve');
    expect(screen.getByRole('grid', { name: 'Signal bindings of ADAHRS-L' })).toBeTruthy();
    expect(document.activeElement).toBe(cell('Static Air Temp', 'Bench HIL'));
  });

  it('steps through the reasons, the errors first', () => {
    // The desktop bindings of the FCC are no longer needed once it runs on the bench, where it has none.
    setup(mockup((p) => ({ ...p, configurations: p.configurations!.map((c) => (c.id === BENCH ? { ...c, lrus: { ...c.lrus, [FCCA]: HIL } } : c)), signalBindings: [...p.signalBindings!, bind(HIL, 'ICD-DEV-0009', CAS, 'lost')] })));
    choose();
    const step = () => document.querySelector('.bd-step span')!.textContent;
    const count = Number(step()!.split(' of ')[1]);
    expect(count).toBeGreaterThan(2);
    expect(step()).toBe(`1 of ${count}`);
    expect(result().textContent).toContain('has no name for it');
    for (let i = 1; i < count; i++) press('Next reason');
    expect(step()).toBe(`${count} of ${count}`);
    expect(result().textContent).toContain('set aside');
    expect((screen.getByRole('button', { name: 'Next reason' }) as HTMLButtonElement).disabled).toBe(true);
    // Set aside is below the grid.
    press('Resolve');
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Set aside' }));
  });

  it('works out the result when something changed, and not at each key', () => {
    setup();
    choose();
    const calls = vi.mocked(resolver.resolve).mock.calls.length;
    fireEvent.keyDown(cell('Static Air Temp', 'Bench HIL'), { key: 'Enter' });
    const box = document.querySelector('tbody input') as HTMLInputElement;
    for (const value of ['A', 'AD', 'ADA']) fireEvent.change(box, { target: { value } });
    fireEvent.click(cell('Calibrated Airspeed', 'Bench HIL'));
    press('Check connections');
    expect(vi.mocked(resolver.resolve).mock.calls.length).toBe(calls + 1); // leaving the box bound ADA
  });
});

describe('a cell', () => {
  it('shows what is wrong with a binding by itself where no configuration is chosen', () => {
    setup(mockup((p) => ({ ...p, signalBindings: p.signalBindings!.map((b) => (b.path === 'ADAHRS_L_CAS' ? { ...b, unit: 'furlong' } : b)) })));
    expect(cell('Calibrated Airspeed', 'Bench HIL').textContent).toContain('unit not known');
    choose();
    expect(cell('Calibrated Airspeed', 'Bench HIL').textContent).toContain('unit not known');
  });

  it('shows the allowance for rounding that the resolver has', () => {
    // 65535 as a uint16 in a unit that converts in floating point.
    setup(mockup((p) => ({ ...p, signals: p.signals.map((s) => (s.id === CAS ? { ...s, type: 'uint' as const, min: 0, max: 65535 } : s)), signalBindings: p.signalBindings!.map((b) => (b.path === 'ADAHRS_L_CAS' ? { ...b, type: 'uint16', unit: 'kt', conversion: { scale: 1.0000000000000002, offset: 0 } } : b)) })));
    expect(cell('Calibrated Airspeed', 'Bench HIL').textContent).not.toContain('range too small');
  });
});

describe('Check connections', () => {
  it('lists errors, warnings and what is not checked by LRU, and leads to the cell', () => {
    setup(mockup(), 'FCC-A');
    choose();
    press('Check connections');
    const list = () => within(screen.getByRole('region', { name: 'Check connections' }));
    expect(list().getByText(/^Error: 1 · Warning: \d+ · Not checked: \d+ · Note: \d+\. Symbols are not checked\.$/)).toBeTruthy();
    expect(list().getByText(/^ADAHRS-L \(\d+\)$/)).toBeTruthy();
    fireEvent.click(list().getByRole('button', { name: /Resolve: ADAHRS-L sends \[Static Air Temp\]/ }));
    expect(document.activeElement).toBe(cell('Static Air Temp', 'Bench HIL'));
  });
});

describe('where each finding is mended', () => {
  it('has a place for every code that the resolver knows', () => {
    const union = /export type Code =([^;]+);/.exec(readFileSync('src/webview/lib/bindings/resolve/types.ts', 'utf8'))![1];
    const codes = [...union.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(20);
    expect(Object.keys(LEADS).sort()).toEqual([...codes].sort());
    expect(LEADS['written-twice']).toBe('cell');
  });

  it('leads a binding that no column shows to Set aside, and a retired target to the targets', () => {
    const p = mockup();
    const d = { level: 'warning' as const, record: p.signalBindings![0].id, message: '' };
    expect(leadOf(p, { ...d, code: 'target-gone' })).toBe('aside');
    expect(leadOf(p, { ...d, code: 'source-not-named' })).toBe('aside');
    expect(leadOf(p, { ...d, code: 'target-gone', record: BENCH })).toBe('configuration');
    const retired = { ...p, targets: p.targets!.map((t) => (t.id === HIL ? { ...t, retired: true } : t)) };
    expect(leadOf(retired, { ...d, code: 'unbound', target: HIL })).toBe('target');
    expect(leadOf(retired, { ...d, code: 'set-aside', target: HIL })).toBe('target');
  });

  it('opens the configurations', () => {
    setup(mockup((p) => ({ ...p, configurations: p.configurations!.map((c) => (c.id === BENCH ? { ...c, lrus: { ...c.lrus, 'ICD-DEV-0009': 'off' } } : c)), signalBindings: [...p.signalBindings!, bind(HIL, ADL, SAT, 'sat', { unit: '°C' })] })));
    choose();
    expect(result().textContent).toContain('Take it out of the configuration');
    press('Resolve');
    expect(screen.getByRole('dialog', { name: 'Configurations' })).toBeTruthy();
  });

  it('opens the targets for a retired one', () => {
    setup(mockup((p) => ({ ...p, targets: p.targets!.map((t) => (t.id === HIL ? { ...t, retired: true } : t)) })));
    choose();
    press('Resolve');
    expect(screen.getByRole('button', { name: 'Manage targets' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('leads to Routing for what is missing there', () => {
    // FCC-A receives the temp, and nobody publishes it.
    const p = mockup((x) => ({ ...x, roles: { ...x.roles, 'ICD-MSG-0001': { 'FCC-A': 'S', 'FCC-B': 'S' } } }));
    setup(p, 'FCC-A');
    choose();
    expect(result().textContent).toContain('which nobody publishes');
    press('Resolve');
    expect(window.location.hash).toBe('#/routing/ICD-MSG-0001');
  });

  it('lists a binding whose target is gone under Set aside, where it can be removed', () => {
    setup(mockup((p) => ({ ...p, signalBindings: [...p.signalBindings!, bind('ICD-TGT-999999', ADL, CAS, 'orphan')] })));
    const aside = () => within(screen.getByRole('region', { name: 'Set aside' }));
    expect(aside().getByRole('heading', { name: 'Its target is not there (1)' })).toBeTruthy();
    fireEvent.click(aside().getByRole('button', { name: /^Remove: / }));
    expect(now.signalBindings!.map((b) => b.path)).not.toContain('orphan');
  });

  it('calls an LRU that is gone by its last name, with its ID', () => {
    const p = mockup((x) => ({ ...x, signalBindings: [...x.signalBindings!, bind(HIL, 'ICD-DEV-0009', CAS, 'lost')] }));
    setup({ ...p, removedIds: { 'ICD-DEV-0009': 'ADAHRS-X' } });
    expect(screen.getByRole('heading', { name: 'The LRU ADAHRS-X (ICD-DEV-0009) is gone (1)' })).toBeTruthy();
  });

  it('removes one of two bindings of a value in the inspector', () => {
    setup(mockup((p) => ({ ...p, signalBindings: [...p.signalBindings!, bind(HIL, ADL, CAS, 'second', { unit: 'kt' })] })));
    choose();
    act(() => cell('Calibrated Airspeed', 'Bench HIL').focus());
    expect(cell('Calibrated Airspeed', 'Bench HIL').textContent).toContain('bound more than once');
    press('Remove the binding second');
    expect(cell('Calibrated Airspeed', 'Bench HIL').textContent).not.toContain('bound more than once');
  });
});

describe('the preview', () => {
  it('shows publisher, frame and receiver with what each runs as, and switches between receivers', () => {
    setup();
    expect(within(preview()).getByText('Choose or make a configuration.')).toBeTruthy();
    choose();
    act(() => cell('Calibrated Airspeed', 'Bench HIL').focus());
    expect(nodes()).toEqual(['Publisher · Bench HIL | ADAHRS_L_CAS | ADAHRS-L', 'CAN-A · ICD-PHY-0001-F1 | Frame ID 0x100 · 50 Hz', 'Receiver · hardware | FCC-A · CAN1']);
    fireEvent.change(screen.getByRole('combobox', { name: 'Receiver' }), { target: { value: '1' } });
    expect(nodes()[2]).toBe('Receiver · hardware | FCC-B · CAN1');
    act(() => cell('Static Air Temp', 'Bench HIL').focus());
    expect(nodes()[0]).toBe('Publisher · Bench HIL | Not bound | ADAHRS-L');
  });

  it('shows a received value from both sides', () => {
    setup(mockup(), 'FCC-A');
    choose(DESKTOP);
    act(() => cell('Calibrated Airspeed', 'Desktop SIL').focus());
    expect(nodes()[0]).toBe('Publisher · Desktop SIL | model.cas_mps | ADAHRS-L');
    expect(nodes()[2]).toBe('Receiver · Flight software | calibratedAirspeed_mps | FCC-A');
  });
});

describe('Export connection plan', () => {
  it('saves the plan as the other exports are saved, and says so when it is not ready', async () => {
    const save = vi.spyOn(saveFiles, 'saveBytes').mockResolvedValue({ outcome: 'saved' });
    setup();
    expect((screen.getByRole('button', { name: 'Export connection plan' }) as HTMLButtonElement).disabled).toBe(true);
    choose();
    press('Export connection plan');
    const bytes = (i: number) => new TextDecoder().decode(save.mock.calls[i][1]);
    expect([save.mock.calls[0][0], bytes(0), save.mock.calls[0][2]]).toEqual(['icd-connections-HIL-bench-01.json', connectionPlan(now, BENCH).text, 'application/json']);
    expect(await screen.findByText(/^Saved .* It says that it is not ready: 1 error\. Resolve it before it is used\.$/)).toBeTruthy();
    enter('Static Air Temp', 'Bench HIL', 'sat');
    press('Export connection plan');
    expect(await screen.findByText('Saved icd-connections-HIL-bench-01.json. It holds 1 signal binding that is not saved yet.')).toBeTruthy();
    expect(JSON.parse(bytes(1)).ready).toBe(true);
    save.mockResolvedValue({ outcome: 'cancelled' });
    press('Export connection plan');
    expect(await screen.findByText('icd-connections-HIL-bench-01.json was not saved: cancelled.')).toBeTruthy();
    save.mockResolvedValue({ outcome: 'failed', message: 'The folder is read-only.' });
    press('Export connection plan');
    expect(await screen.findByText('icd-connections-HIL-bench-01.json could not be saved. The folder is read-only.')).toBeTruthy();
  });

  it('waits while a large folder is still being checked', () => {
    const value = { project: mockup(), source: { unchecked: true } } as unknown as ReturnType<typeof useProject>;
    render(<Ctx.Provider value={value}><ExportPlan configuration={value.project.configurations![0]} onSaid={() => {}} /></Ctx.Provider>);
    expect(screen.getByRole('button', { name: 'Export connection plan' }).closest('fieldset')!.disabled).toBe(true);
  });
});

describe('Routing and back', () => {
  it('keeps the LRU, filter, selection and configuration', async () => {
    render(<ProjectProvider initial={mockup()}><Spy /><Shell /></ProjectProvider>);
    act(() => navigate('software'));
    choose();
    const lru = (name: string) => within(screen.getByRole('group', { name: 'LRU' })).getByRole('button', { name });
    fireEvent.click(lru('FCC-A'));
    fireEvent.click(within(screen.getByRole('group', { name: 'Role' })).getByRole('button', { name: 'Receives' }));
    act(() => cell('Calibrated Airspeed', 'Bench HIL').focus());
    const kept = () => {
      expect(lru('FCC-A').getAttribute('aria-pressed')).toBe('true');
      expect((screen.getByRole('combobox', { name: 'Configuration' }) as HTMLSelectElement).value).toBe(BENCH);
      expect(within(screen.getByRole('group', { name: 'Role' })).getByRole('button', { name: 'Receives' }).getAttribute('aria-pressed')).toBe('true');
      expect(cell('Calibrated Airspeed', 'Bench HIL').getAttribute('aria-selected')).toBe('true');
    };
    kept();
    act(() => navigate('routing', 'ICD-MSG-0001'));
    act(() => travel(1));
    act(() => navigate('routing', 'ICD-MSG-0001'));
    // And by the menu, whose address names no LRU.
    act(() => navigate('software'));
    kept();
    expect(sub(now)).toMatch(/^ICD-SUB-/);
    void at;
  });
});
