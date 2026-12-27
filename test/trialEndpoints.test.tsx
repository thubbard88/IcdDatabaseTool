import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { FillMany } from '../src/webview/components/bindings/FillMany';
import { columnOfTarget } from '../src/webview/lib/bindings/columns';
import { endpointCountAt } from '../src/webview/lib/bindings/counts';
import { addBinding, addConfiguration, addTarget, changeConfiguration, OBSERVED } from '../src/webview/lib/bindings/edit';
import { writeNames } from '../src/webview/lib/bindings/entry';
import { leadOf } from '../src/webview/lib/bindings/findings';
import { BUILT_IN_TARGETS } from '../src/webview/lib/bindings/data';
import { discreteRows } from '../src/webview/lib/bindings/discretes';
import { discretesLeft, filled, fillResult, type NameSource } from '../src/webview/lib/bindings/fillMany';
import { resolvedFor } from '../src/webview/lib/bindings/resolved';
import { convert } from '../src/webview/lib/bindings/resolve/convert';
import { pathRows } from '../src/webview/lib/bindings/rows';
import { discreteVariables } from '../src/webview/lib/discreteVariables';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { fromFiles, toFiles } from './present';

/* Issue #381, B1 to B7: what a trial of the software endpoints found. */

let store: ReturnType<typeof useProject>;
function Grab() { store = useProject(); return null; }
beforeEach(() => { window.location.hash = ''; localStorage.clear(); sessionStorage.clear(); });
afterEach(cleanup);

const [FSW, SIM] = BUILT_IN_TARGETS.map((t) => t.id);
const uid = (p: Project, name: string) => p.devices.find((d) => d.id === name)!.uid!;
/** SIL runs every LRU in Desktop SIL, HIL does in Bench, and the recorder is on in Desktop SIL. */
function start() {
  const p = named(fromFiles(toFiles(sampleProject())));
  const sil = addTarget(p, { key: 'sil', name: 'SIL', kind: 'software', names: 'lru' });
  const hil = addTarget(sil.project!, { key: 'hil', name: 'HIL', kind: 'software', names: 'lru' });
  const fti = addTarget(hil.project!, { key: 'fti', name: 'Recorder', kind: 'observer', names: 'target' });
  const desktop = addConfiguration(fti.project!, { name: 'Desktop SIL', default: sil.id!, lrus: {}, observers: [fti.id!] });
  const bench = addConfiguration(desktop.project!, { name: 'Bench', default: 'hardware', lrus: { [uid(p, 'FCC-A')]: hil.id! } });
  return { p: bench.project!, sil: sil.id!, hil: hil.id!, fti: fti.id!, desktop: desktop.id!, bench: bench.id! };
}
const column = (p: Project, id: string) => columnOfTarget(p, id)!;
const all = { onlyOpen: true, oneName: false };
const pattern = (text: string): NameSource => ({ from: 'pattern', pattern: text });
const plan = (p: Project, target: string, device: string, source: NameSource, choices = all) => fillResult(p, column(p, target), device, source, choices, {}, {});
const names = (p: Project, target: string) => (p.signalBindings ?? []).filter((b) => b.target === target).map((b) => b.path).sort();

it('B1: the same unit on both sides needs no conversion', () => {
  const made = convert({ id: 'S', name: 'Fuel flow', type: 'float', unit: 'widgets' } as never, { path: 'a', type: 'float32', unit: ' widgets ' }, 'binding');
  expect(made.problems.map((x) => x.code)).not.toContain('unit-unknown');
  expect(made.toIcd).toEqual({ scale: 1, offset: 0 });
  const other = convert({ id: 'S', name: 'Fuel flow', type: 'float', unit: 'widgets' } as never, { path: 'a', type: 'float32', unit: 'kg/h' }, 'binding');
  expect(other.problems.map((x) => x.code)).toContain('unit-unknown');
});

describe('B2: Fill many takes discretes', () => {
  it('names them from the pattern beside the paths, in one edit', () => {
    const { p, sil } = start();
    const made = plan(p, sil, 'FCC-A', pattern('{lru}_{signal}_{unit}'));
    const discretes = made.ready.filter((x) => !x.spots[0].on);
    expect(discretes.map((x) => x.path)).toEqual(['fcc_a_channel_a_healthy', 'fcc_a_channel_a_in_control']);
    const q = filled(p, column(p, sil), made.ready);
    expect(names(q, sil)).toContain('fcc_a_channel_a_healthy');
    expect(names(q, sil)).toHaveLength(made.ready.length);
    // Named ones are counted as such, and a second time nothing is made.
    const again = plan(q, sil, 'FCC-A', pattern('{lru}_{signal}_{unit}'));
    expect([again.plan.alreadyDiscretes, again.ready.length]).toEqual([2, 0]);
  });

  it('shows them in the preview, and Undo takes them back', () => {
    const { p, sil } = start();
    render(<ProjectProvider initial={p}><Grab /><FillMany device="FCC-A" endpoint={sil} onClose={vi.fn()} /></ProjectProvider>);
    const preview = screen.getByRole('table', { name: 'Names to make' });
    expect(within(preview).getByRole('checkbox', { name: 'Make [Channel A Healthy]' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Apply \d+ variables$/ }));
    expect(names(store.project, sil).some((x) => x.includes('channel_a_healthy'))).toBe(true);
    act(() => { store.undo(); });
    expect(names(store.project, sil)).toEqual([]);
  });

  it('says by name what a way leaves out, and leaves none out of Flight software', () => {
    const { p, sil } = start();
    const both = '[Channel A Healthy], [Channel A In Control]';
    expect(discretesLeft(p, column(p, sil), 'FCC-A', 'pattern')).toBeUndefined();
    expect(discretesLeft(p, column(p, sil), 'FCC-A', 'like')!.names.join(', ')).toBe(both);
    for (const id of [FSW, SIM]) expect(discretesLeft(p, column(p, id), 'FCC-A', 'pattern')).toBeUndefined();
    render(<ProjectProvider initial={p}><FillMany device="FCC-A" endpoint={FSW} onClose={vi.fn()} /></ProjectProvider>);
    expect(document.body.textContent).not.toContain('Left out');
    fireEvent.click(screen.getByRole('button', { name: 'A like LRU' }));
    expect(document.body.textContent).toContain(`Left out: ${both}. A like LRU gives a discrete no name.`);
  });

  it.each([['Flight software', FSW, 'variable'], ['Simulation', SIM, 'simulation']] as const)('names them for %s, with a preview and Undo (#338)', (_name, id, field) => {
    const { p } = start();
    render(<ProjectProvider initial={p}><Grab /><FillMany device="FCC-A" endpoint={id} onClose={vi.fn()} /></ProjectProvider>);
    fireEvent.change(screen.getByRole('textbox', { name: 'Pattern' }), { target: { value: '{lru}_{signal}_{bus}' } });
    const preview = screen.getByRole('table', { name: 'Names to make' });
    expect(within(preview).getByRole('checkbox', { name: 'Make [Channel A Healthy]' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Apply \d+ variables$/ }));
    const made = () => discreteVariables(store.project).filter((m) => m.device === 'FCC-A').map((m) => m[field]);
    expect(made()).toEqual(['fcc_a_channel_a_healthy_disc_j4', 'fcc_a_channel_a_in_control_disc_j4']);
    expect(plan(store.project, id, 'FCC-A', pattern('{signal}_{bus}')).plan.alreadyDiscretes).toBe(2);
    act(() => { store.undo(); });
    expect(store.project.mappings).toEqual(p.mappings);
  });

  it('lets two flight software variables of discretes change places, and refuses a name that is taken or merged twice (#338)', () => {
    const { p } = start();
    const rows = discreteRows(p, 'FCC-A');
    const listed = new Set(rows.map((r) => r.key));
    const paste = (q: Project, lines: string[]) => plan(q, FSW, 'FCC-A', { from: 'paste', lines }, { onlyOpen: false, oneName: false, listed } as never);
    let q = filled(p, column(p, FSW), paste(p, ['one', 'two']).ready);
    const swap = paste(q, ['two', 'one']);
    expect([swap.refused.size, swap.ready.length]).toEqual([0, 2]);
    expect(discreteVariables(filled(q, column(q, FSW), swap.ready)).map((m) => m.variable)).toEqual(['two', 'one']);
    expect([...paste(q, ['two', 'three']).refused.values()]).toEqual([]);
    const held = q.mappings.find((m) => m.device === 'FCC-A' && m.signalId && m.variable)!.variable;
    expect([...paste(q, [held, 'three']).refused.values()][0]).toContain(`${held} is the name of FCC-A, `);
    q = { ...q, mappings: [...q.mappings, { ...discreteVariables(q)[0], variable: 'other' } as never] };
    expect([...paste(q, ['four', 'five']).refused.values()]).toEqual(['Flight software has several variables here, as after a Git merge. Remove all but one.']);
  });
});

describe('B3: a recorder is filled like any endpoint, with each name once', () => {
  it('records each path and discrete under a name of its own', () => {
    const { p, fti } = start();
    const made = plan(p, fti, 'FCC-A', pattern('{lru}_{signal}_{bus}'));
    expect(made.refused.size).toBe(0);
    const q = filled(p, column(p, fti), made.ready);
    expect(names(q, fti)).toHaveLength(made.ready.length);
    expect(q.signalBindings!.every((b) => b.point === 'wire' && b.sample === 'update')).toBe(true);
  });

  it('shows doubles, also of one signal on two buses', () => {
    const { p, fti } = start();
    const made = plan(p, fti, 'ADC-1', pattern('{signal}'), { onlyOpen: true, oneName: true });
    expect(made.ready.every((x) => x.spots.length === 1)).toBe(true);
    expect([...made.refused.values()][0]).toMatch(/^A recorder uses a name once\. calibrated_airspeed would also be the name of/);
  });

  it('lets two names change places, and keeps the alternates', () => {
    const { p, fti } = start();
    const [a, b] = pathRows(p, 'ADC-1');
    const at = (r: typeof a, path: string, more = {}) => ({ target: fti, device: uid(p, 'ADC-1'), signalId: r.signal.id, frameId: r.path!.frameId, port: r.path!.port, path, ...OBSERVED, ...more });
    const q = addBinding(addBinding(p, at(a, 'one', { alternates: ['old_one'] })).project!, at(b, 'two')).project!;
    const rows = fillResult(q, column(q, fti), 'ADC-1', { from: 'paste', lines: ['two', 'one'] }, { onlyOpen: false, oneName: false, listed: new Set([a.key, b.key]) }, {}, {});
    expect(rows.ready).toHaveLength(2);
    const r = filled(q, column(q, fti), rows.ready);
    expect(names(r, fti)).toEqual(['one', 'two']);
    expect(r.signalBindings!.find((x) => x.path === 'two')!.alternates).toEqual(['old_one']);
  });

  it('is offered in the panel and on its page', () => {
    const { p, fti } = start();
    window.location.hash = `#/endpoints/${fti}`;
    render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Fill many…' })); });
    const list = screen.getByLabelText('For the software endpoint') as HTMLSelectElement;
    expect(list.selectedOptions[0].textContent).toBe('Recorder');
  });
});

it('B4: a typed name gets the type and unit that Fill many gives', () => {
  const { p, sil } = start();
  const rows = pathRows(p, 'ADC-1').filter((r) => ['[Calibrated Airspeed]', '[Air Data Valid]'].includes(r.signal.name) && r.path!.bus === 'CAN-A');
  const filledIn = filled(p, column(p, sil), plan(p, sil, 'ADC-1', pattern('a_{signal}_{bus}')).ready);
  for (const row of rows) {
    const typed = writeNames(p, [row], column(p, sil), 'path', 'typed', true).project!.signalBindings![0];
    const made = filledIn.signalBindings!.find((b) => b.signalId === row.signal.id && b.frameId === row.path!.frameId)!;
    expect([typed.type, typed.unit]).toEqual([made.type, made.unit]);
  }
  expect(filledIn.signalBindings!.map((b) => b.type)).not.toContain('bool');
});

it('B5: the page of an endpoint starts with a configuration that runs it, and keeps what is chosen there', () => {
  const { p, hil, desktop, bench } = start();
  localStorage.setItem('icd.configuration', JSON.stringify([desktop]));
  window.location.hash = `#/endpoints/${hil}`;
  render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
  const chosen = () => screen.getByLabelText('Count what is open for') as HTMLSelectElement;
  expect(chosen().value).toBe(bench);
  act(() => { fireEvent.change(chosen(), { target: { value: desktop } }); });
  expect(chosen().value).toBe(desktop);
});

it('B6: the head of a group says what is open in the configuration, and what is not needed there', () => {
  const { p, hil, bench } = start();
  // FCC-B is off, so nobody reads what only goes to it.
  const q = changeConfiguration(p, bench, { lrus: { ...p.configurations!.find((c) => c.id === bench)!.lrus, [uid(p, 'FCC-B')]: 'off' } }).project!;
  localStorage.setItem('icd.configuration', JSON.stringify([bench]));
  window.location.hash = `#/endpoints/${hil}?device=${uid(p, 'FCC-A')}`;
  render(<ProjectProvider initial={q}><Shell /></ProjectProvider>);
  const c = endpointCountAt(q, hil, uid(q, 'FCC-A'), bench)!;
  expect(c.total - c.filled - c.open).toBeGreaterThan(0);
  expect(document.querySelector('tr[data-line^="ep head"]')!.textContent).toContain(`${c.open} open in Bench, ${c.total - c.filled - c.open} not needed there`);
});

it('B7: a finding of a recorder names a page that there is, and leads to it', () => {
  const { p, fti, desktop } = start();
  const q = filled(p, column(p, fti), plan(p, fti, 'ADC-1', pattern('{signal}_{bus}')).ready);
  const found = resolvedFor(q, desktop).diagnostics.find((d) => d.code === 'tap-not-shown')!;
  expect(found.message).toContain('Who receives it is set on the page Routing.');
  expect(found.message).not.toContain('Receives page');
  expect(leadOf(q, found)).toBe('routing');
});
