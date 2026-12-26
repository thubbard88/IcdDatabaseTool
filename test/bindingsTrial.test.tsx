// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreQuestion } from '../src/extension/keptWords';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { addBinding, addConfiguration, addTarget } from '../src/webview/lib/bindings/edit';
import { valuesOf, variablesAside } from '../src/webview/lib/bindings/follow';
import { formOf, replaceSignal } from '../src/webview/lib/editSignal';
import { plural } from '../src/webview/lib/routing';
import { belongTo, navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { made, seeded } from './integrationFixture';
import { fromFiles, toFiles } from './present';

/* Faults that a hands-on trial found on the page Signal bindings. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project, param?: string) => {
  act(() => navigate('software', param));
  return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const aside = () => screen.getByRole('region', { name: 'Set aside' });
const text = () => document.body.textContent!;
const sample = () => named(fromFiles(toFiles(sampleProject())));
const uid = (p: Project, name: string) => { const d = p.devices.find((x) => x.id === name)!; return d.uid ?? d.id; };
const cell = (signal: string, column: string) => screen.getByLabelText(new RegExp(`^${column} for \\[${signal}\\]( from [^:]+)?: `));
const enter = (signal: string, column: string, value: string) => {
  fireEvent.keyDown(cell(signal, column), { key: 'Enter' });
  const box = document.querySelector('tbody input') as HTMLInputElement;
  box.focus();
  fireEvent.change(box, { target: { value } });
  fireEvent.keyDown(box, { key: 'Enter' });
};
const CAS = 'Calibrated Airspeed';

/** Bench HIL, with a binding for each value of these LRUs that `of` picks. */
function bound(p: Project, lrus: string[], of: (signal: string) => boolean = () => true): Project {
  const n = seeded();
  const hil = made(addTarget(p, { key: 'hil', name: 'Bench HIL', kind: 'software', names: 'target' }, n));
  let q = hil.project;
  for (const lru of lrus) {
    [...valuesOf(q, uid(q, lru)).values()].filter((v) => of(v.row.signal.name)).forEach((v, i) => {
      q = made(addBinding(q, { target: hil.id, device: v.device, signalId: v.signalId, ...(v.subscriptionId ? { subscriptionId: v.subscriptionId } : {}), path: `hil.${lru}.${i}` }, n)).project;
    });
  }
  return q;
}
const replaced = () => {
  const p = bound(sample(), ['ADC-1'], (s) => s === `[${CAS}]`);
  const s = p.signals.find((x) => x.name === `[${CAS}]`)!;
  return { p, old: s.id, q: replaceSignal(p, s.id, { ...formOf(s), unit: 'm/s' }, 'ICD-SIG-0998') };
};

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('messages that are no longer true', () => {
  it('go with Undo: what was moved, what was removed, and the question', () => {
    const { q } = replaced();
    open(q, 'ADC-1');
    press(/^Move to \[/);
    expect(text()).toContain('Undo takes it back.');
    act(() => now.undo());
    expect(text()).not.toContain('Undo takes it back.');
    press(/^Remove: /);
    expect(text()).toContain('Removed 1 signal binding.');
    act(() => now.undo());
    expect(text()).not.toContain('Removed 1');
    cleanup();
    const p = bound(sample(), ['ADC-1']);
    open(p, 'ADC-1');
    act(() => now.update((x) => ({ ...x, devices: x.devices.filter((d) => d.id !== 'ADC-1') })));
    const n = p.signalBindings!.length;
    press(`Remove all ${n}`);
    expect(screen.getByRole('alertdialog').textContent).toContain(`Remove ${n} signal bindings?`);
    act(() => now.undo());
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(text()).not.toContain('set aside.');
  });

  it('count in the save bar what is set aside, also after Undo of a removal', () => {
    const p = bound(sample(), ['ADC-1']);
    const n = p.signalBindings!.length;
    open(p, 'ADC-1');
    act(() => now.update((x) => ({ ...x, devices: x.devices.filter((d) => d.id !== 'ADC-1') })));
    expect(text()).toContain(`${n} signal bindings and ${plural(variablesAside(now.project).length, 'software variable')} were set aside.`);
    act(() => now.update((x) => ({ ...x, signalBindings: x.signalBindings!.slice(1) })));
    expect(text()).toContain(`${n - 1} signal bindings and ${plural(variablesAside(now.project).length, 'software variable')} were set aside.`);
    act(() => now.undo());
    expect(text()).toContain(`${n} signal bindings and ${plural(variablesAside(now.project).length, 'software variable')} were set aside.`);
  });
});

describe('a replaced signal', () => {
  it('is named with the IDs, and Resolve on the empty cell goes to the binding that waits', () => {
    const { q, old } = replaced();
    const at = made(addConfiguration(q, { name: 'Bench', default: q.targets![0].id, lrus: {} }, seeded(100)));
    open(at.project, 'ADC-1');
    expect(within(aside()).getByRole('heading', { name: `[${CAS}] (${old}) was replaced by [${CAS}] (ICD-SIG-0998) (1)` })).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Configuration' }), { target: { value: at.id } });
    for (let i = 0; i < 40; i += 1) {
      const line = within(screen.getByRole('region', { name: 'Result' })).getByRole('status').textContent!;
      if (line.includes(`[${CAS}]`) && line.includes('has no name')) break;
      press('Next reason');
    }
    press('Resolve');
    expect(document.activeElement).toBe(within(aside()).getByRole('button', { name: /^Move to \[/ }));
  });
});

describe('Move to, where nothing is offered to press', () => {
  it('offers the same signal first, says when there is none, and keeps the others behind Other values', () => {
    const p = bound(sample(), ['ADC-1'], (s) => s === `[${CAS}]`);
    const gone = { ...p, signalBindings: p.signalBindings!.map((b) => ({ ...b, signalId: 'ICD-SIG-9999' })) };
    open(gone, 'ADC-1');
    expect(within(aside()).queryByRole('combobox', { name: /^Move to: / })).toBeNull();
    expect(aside().textContent).toContain('No value of ICD-SIG-9999 is free at ADC-1.');
    press(/^Other values: /);
    const select = within(aside()).getByRole('combobox', { name: /^Move to: / });
    expect(select.querySelector('optgroup')!.label).toBe('Other values');
  });
});

describe('names that are set aside', () => {
  it('stand in one list, those of flight software with those of targets, under a sentence that says what it is', () => {
    const { q } = replaced();
    const lost = { ...q, mappings: [...q.mappings, { device: 'ADC-1', signalId: 'ICD-SIG-9999', variable: 'was.here', type: '', requirement: '' }] };
    open(lost, 'ADC-1');
    expect(aside().textContent).toContain('Names of every LRU whose path is not in the design now.');
    expect(within(aside()).getByText('was.here')).toBeTruthy();
    expect(within(aside()).getByText('hil.ADC-1.0')).toBeTruthy();
  });
});

describe('a prefix typed in another column', () => {
  it('says visibly what it bound, shows a hidden column, and scrolls to the cell', async () => {
    const p = bound(sample(), []);
    open(p, 'FCC-A');
    const chip = () => within(screen.getByRole('group', { name: 'Columns' })).getByRole('button', { name: 'Bench HIL' });
    fireEvent.click(chip());
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function scrollIntoView() { scrolled.push(this); };
    enter(CAS, 'Flight software', 'hil:ADAHRS_L_CAS');
    await act(() => new Promise((done) => requestAnimationFrame(() => done(undefined))));
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    expect(screen.getByText('Bound for Bench HIL: ADAHRS_L_CAS.').className).toBe('bd-bound');
    expect(chip().getAttribute('aria-pressed')).toBe('true');
    expect(scrolled).toContain(cell(CAS, 'Bench HIL'));
    act(() => now.undo());
    expect(text()).not.toContain('Bound for');
  });
});

describe('an LRU that was deleted', () => {
  it('is called by its name in the result line', () => {
    const p = bound(sample(), ['ADC-1']);
    const id = uid(p, 'ADC-1');
    const at = made(addConfiguration(p, { name: 'Bench', default: 'hardware', lrus: {} }, seeded(100)));
    open({ ...at.project, devices: at.project.devices.filter((d) => d.id !== 'ADC-1'), removedIds: { [id]: 'ADC-1' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Configuration' }), { target: { value: at.id } });
    press('Check connections');
    const list = screen.getByRole('region', { name: 'Check connections' }).textContent!;
    expect(list).toContain('ADC-1, ');
    expect(list).not.toContain(id);
  });
});

describe('the question whether to restore', () => {
  it('counts signal bindings, and says Also only after something', () => {
    const stored = sample();
    const project = bound(stored, ['ADC-1'], (s) => s === `[${CAS}]`);
    const ask = (from: Project, to: Project) => restoreQuestion({ time: new Date(), edits: { stored: from, project: to } } as unknown as Parameters<typeof restoreQuestion>[0], 'here', false).detail;
    expect(ask(stored, project)).toContain('\n1 signal binding and 1 software endpoint\n');
    const both = ask(stored, { ...project, library: 'x' } as unknown as Project);
    expect(both).not.toContain('Also 1 signal binding\n');
    expect(ask(stored, { ...project, signals: project.signals.map((s, i) => (i ? s : { ...s, name: 'New' })) })).toContain('\nAlso 1 signal binding and 1 software endpoint\n');
  });
});

describe('the configuration', () => {
  it('is remembered when the workbench is opened again, and writes nothing to the project', () => {
    const at = made(addConfiguration(sample(), { name: 'Bench', default: 'hardware', lrus: {} }, seeded()));
    open(at.project);
    const box = () => screen.getByRole('combobox', { name: 'Configuration' }) as HTMLSelectElement;
    fireEvent.change(box(), { target: { value: at.id } });
    expect(now.edits).toBe(0);
    cleanup();
    belongTo({});
    open(at.project);
    expect(box().value).toBe(at.id);
    fireEvent.change(box(), { target: { value: '' } });
    cleanup();
    belongTo({});
    open(at.project);
    expect(box().value).toBe('');
  });
});

describe('Check connections', () => {
  it('is the main button only once it can be pressed', () => {
    const at = made(addConfiguration(sample(), { name: 'Bench', default: 'hardware', lrus: {} }, seeded()));
    open(at.project);
    const button = () => screen.getByRole('button', { name: 'Check connections' });
    expect(button().className).toBe('btn');
    fireEvent.change(screen.getByRole('combobox', { name: 'Configuration' }), { target: { value: at.id } });
    expect(button().className).toBe('btn primary');
  });
});
