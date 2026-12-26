import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordsBehind } from '../src/storage/records';
import { FillMany } from '../src/webview/components/bindings/FillMany';
import { columnsOf } from '../src/webview/lib/bindings/columns';
import { readCsv } from '../src/webview/lib/bindings/csv';
import { filled, fillResult, type NameSource } from '../src/webview/lib/bindings/fillMany';
import { patternName } from '../src/webview/lib/bindings/namePattern';
import { spotsOf } from '../src/webview/lib/bindings/fill';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project, Signal, SignalBinding } from '../src/webview/model/types';
import { airData, ADL, bind, HIL, SIL, TARGETS } from './bindingsResolverFixture';

/* Issue #373, A6: many variables of one endpoint at one LRU at once. */

let store: ReturnType<typeof useProject>;
const Grab = () => { store = useProject(); return null; };
beforeEach(() => { localStorage.clear(); });
afterEach(cleanup);

/** ADAHRS-L sends `n` signals to FCC-A, each on CAN-A and on CAN-B. */
function twoBuses(n: number): Project {
  const base = airData();
  const signals: Signal[] = Array.from({ length: n }, (_, i) => ({ id: `ICD-SIG-9${String(i).padStart(3, '0')}`, name: `[Value ${i}]`, type: 'float', unit: 'kt', min: 0, max: 100 }));
  const ids = signals.map((s) => s.id);
  const [first] = base.realizations;
  const layout = first.frames[0].layout!;
  const fields = ids.map((signalId, i) => ({ ...layout.fields[0], signalId, tag: `V${i}`, name: `v${i}`, start: 4 * i, code: { name: `v${i}`, value: 'float', raw: 'float' } }));
  const frames = (id: string) => [{ ...first.frames[0], id: `${id}-F1`, layout: { ...layout, total: 4 * n, perRow: 4 * n, fields } }];
  const p: Project = {
    ...base, signals,
    buses: [...base.buses, { ...base.buses[0], name: 'CAN-B' }],
    devices: base.devices.map((d) => ({ ...d, ports: [...d.ports, { id: 'P2', name: 'CAN2', bus: 'CAN-B' }] })),
    messages: [{ ...base.messages[0], signalIds: ids }],
    realizations: [{ ...first, frames: frames(first.id) }, { ...first, id: 'ICD-PHY-0009', bus: 'CAN-B', frames: frames('ICD-PHY-0009') }],
    targets: TARGETS,
  };
  return { ...p, records: recordsBehind(p) };
}

const open = (p: Project, device: string, endpoint = SIL, onClose = vi.fn()) => {
  render(<ProjectProvider initial={p}><Grab /><FillMany device={device} endpoint={endpoint} onClose={onClose} /></ProjectProvider>);
  return onClose;
};
const type = (label: string, value: string) => fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const status = () => screen.getByRole('status').textContent;
const apply = () => screen.getByRole<HTMLButtonElement>('button', { name: /^Apply/ });
const names = () => (store.project.signalBindings ?? []).map((b) => b.path);
const column = (p: Project, t: string) => columnsOf(p).find((c) => c.target === t)!;
/** One name on one path of the first signal. */
const withOne = (p: Project, device: string, path: string, t = SIL): Project => {
  const uid = p.devices.find((d) => d.id === device)!.uid!;
  const [x] = spotsOf(p, device);
  const more: Partial<SignalBinding> = { frameId: x.on.frameId, port: x.on.port, ...(x.on.subscriptionId ? { subscriptionId: x.on.subscriptionId } : {}) };
  return { ...p, signalBindings: [bind(t, uid, x.on.signalId, path, more)] };
};

describe('a receiver with 32 paths of which 1 has a name', () => {
  it('makes 31 from a pattern, and one Undo takes them back', () => {
    const p = withOne(twoBuses(16), 'FCC-A', 'had');
    const onClose = open(p, 'FCC-A');
    type('Pattern', 'sil.{lru}.{signal}_{bus}');
    expect(status()).toBe('31 variables to make. 1 path has one already. Nothing is changed yet.');
    expect(within(screen.getByRole('table', { name: 'Names to make' })).getAllByRole('row')).toHaveLength(32);
    const one = screen.getByRole<HTMLInputElement>('checkbox', { name: /One name for both buses/ });
    expect(one.disabled).toBe(true);
    expect(one.closest('label')!.textContent).toContain('not for FCC-A: it receives');
    expect(names()).toEqual(['had']);
    click('Apply 31 variables');
    expect(names()).toHaveLength(32);
    expect(names()).toContain('sil.fcc_a.value_15_can_b');
    expect(store.project.signalBindings!.every((b) => b.type === 'float32')).toBe(true);
    expect(onClose).toHaveBeenCalledWith('Made 31 variables of Desktop SIL at FCC-A. Undo takes them all back.');
    act(() => store.undo());
    expect(names()).toEqual(['had']);
  });

  it('is told that two paths cannot write one variable', () => {
    open(twoBuses(16), 'FCC-A');
    type('Pattern', 'sil.{signal}');
    expect(apply().disabled).toBe(true);
    expect(document.body.textContent).toContain('Refused: Two paths cannot write one variable. sil.value_0 would also be the name of');
    expect(status()).toContain('32 names refused.');
    click('Add {bus} to tell them apart');
    expect(apply().textContent).toBe('Apply 32 variables');
  });
});

describe('a sender on two buses', () => {
  it('needs a name for each path without the choice, and gets one for both with it', () => {
    open(twoBuses(3), 'ADAHRS-L');
    type('Pattern', 'sil.{signal}');
    expect(apply().disabled).toBe(true);
    expect(status()).toContain('6 names refused.');
    const one = screen.getByRole('checkbox', { name: 'One name for both buses of a signal that is sent' });
    fireEvent.click(one);
    expect(status()).toBe('3 variables to make. Nothing is changed yet.');
    // The bus is left out of a pattern that has it.
    type('Pattern', 'sil.{signal}_{bus}');
    click('Apply 3 variables');
    expect(names().sort()).toEqual([0, 0, 1, 1, 2, 2].map((i) => `sil.value_${i}`));
    expect(store.project.signalBindings!.every((b) => b.device === ADL && b.type === 'float32' && b.unit === 'kt')).toBe(true);
    act(() => store.undo());
    expect(names()).toEqual([]);
    fireEvent.click(one);
    click('Apply 6 variables');
    expect(new Set(names()).size).toBe(6);
  });

  it('gives the open path the name that the other has', () => {
    open(withOne(twoBuses(2), 'ADAHRS-L', 'mine'), 'ADAHRS-L');
    type('Pattern', 'sil.{signal}');
    fireEvent.click(screen.getByRole('checkbox', { name: /One name for both/ }));
    expect(document.body.textContent).toContain('As it is called on CAN-A');
    click('Apply 2 variables');
    expect(names().sort()).toEqual(['mine', 'mine', 'sil.value_1', 'sil.value_1']);
  });
});

describe('the other ways', () => {
  it('takes a pasted column in the order of the listed rows', () => {
    open(withOne(twoBuses(2), 'FCC-A', 'had'), 'FCC-A');
    click('A pasted column');
    type('Names, one on each line, in the order of the rows below', 'a\t1\n\nc\nd\ne\n');
    expect(status()).toContain('2 variables to make.');
    expect(status()).toContain('2 pasted lines without a row.');
    expect(screen.getAllByRole<HTMLInputElement>('textbox', { name: /^Name for / }).map((x) => x.value)).toEqual(['a', '', 'c']);
    expect(names()).toEqual(['had']);
    click('Apply 2 variables');
    expect(names().sort()).toEqual(['a', 'c', 'had']);
  });

  it('copies the names of another endpoint for the same paths, Flight software too', () => {
    const start = withOne(twoBuses(2), 'FCC-A', 'from_sil');
    const p = { ...start, signalBindings: start.signalBindings!.map((b) => ({ ...b, type: 'float64', unit: 'm/s', conversion: { scale: 2, offset: 0 } })) };
    open(p, 'FCC-A', HIL);
    click('Another endpoint');
    fireEvent.change(screen.getByRole('combobox', { name: 'Names of' }), { target: { value: SIL } });
    expect(status()).toBe('1 variable to make. Desktop SIL has no name for 3 paths. Nothing is changed yet.');
    click('Apply 1 variable');
    const made = store.project.signalBindings!.find((b) => b.target === HIL)!;
    expect([made.path, made.type, made.unit, made.conversion]).toEqual(['from_sil', 'float64', 'm/s', { scale: 2, offset: 0 }]);
    cleanup();
    const fsw: Project = { ...twoBuses(2), mappings: [] };
    const [x] = spotsOf(fsw, 'FCC-A');
    open({ ...fsw, mappings: [{ device: 'FCC-A', signalId: x.on.signalId, variable: 'adc.cas', type: 'double', requirement: '', frameId: x.on.frameId, port: x.on.port, subscriptionId: x.on.subscriptionId }] }, 'FCC-A');
    click('Another endpoint');
    fireEvent.change(screen.getByRole('combobox', { name: 'Names of' }), { target: { value: column(fsw, 'ICD-TGT-0001').target } });
    click('Apply 1 variable');
    expect(store.project.signalBindings![0]).toMatchObject({ path: 'adc.cas', type: 'double', target: SIL });
  });

  it('renames where paths with a name are asked for too, and keeps the rest of the binding', () => {
    const start = withOne(twoBuses(1), 'FCC-A', 'old');
    const p = { ...start, signalBindings: start.signalBindings!.map((b) => ({ ...b, requirement: 'BR-1' })) };
    open(p, 'FCC-A');
    type('Pattern', '{signal}_{bus}');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Only paths without a variable in Desktop SIL' }));
    expect(status()).toBe('2 variables to make. 1 of them takes the place of a name. Nothing is changed yet.');
    expect(document.body.textContent).toContain('Now old');
    click('Apply 2 variables');
    expect(names().sort()).toEqual(['value_0_can_a', 'value_0_can_b']);
    expect(store.project.signalBindings!.find((b) => b.id === p.signalBindings[0].id)).toMatchObject({ requirement: 'BR-1', path: 'value_0_can_a' });
  });

  it('reads only the rows of the chosen endpoint from a CSV file', () => {
    const p = twoBuses(1);
    const [x] = spotsOf(p, 'FCC-A');
    const row = (key: string, path: string) => [x.on.signalId, x.on.frameId, x.on.port, key, path].join(',');
    const text = ['signal_id,frame,port,target,path', row('sil', 'a'), row('hil', 'b'), row('nobody', 'c')].join('\n');
    const read = readCsv(p, 'FCC-A', text, SIL);
    expect(read.changes.map((c) => c.target)).toEqual(['Desktop SIL']);
    expect(read.refused.map((r) => r.why)).toEqual(['No target has the key nobody.']);
    expect(read.note).toBe('1 row is for other endpoints and is not read.');
    expect(read.project.signalBindings!.map((b) => b.target)).toEqual([SIL]);
    expect(readCsv(p, 'FCC-A', 'signal_id,variable\nx,y', SIL).refused[0].why).toContain('no column target');
    open(p, 'FCC-A');
    click('A CSV file');
    expect(screen.getByRole('button', { name: 'Choose a CSV file...' })).toBeTruthy();
  });

  it('closes with Close and with Escape', () => {
    const onClose = open(twoBuses(1), 'FCC-A');
    click('Close');
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Pattern' }), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(patternName('a.{signal}_{port}.{bus}', 'FCC-A', spotsOf(twoBuses(1), 'FCC-A')[0], true)).toBe('a.value_0');
  });
});

describe('a CSV file for one endpoint at one LRU', () => {
  it('does not write Simulation where Flight software is asked for, and says so', () => {
    const p = airData();
    const text = `signal_id,variable,type,requirement,simulation\n${p.signals[0].id},a,float32,,s`;
    const fsw = readCsv(p, 'FCC-A', text, 'ICD-TGT-0001');
    expect(fsw.project.mappings).toMatchObject([{ variable: 'a' }]);
    expect(fsw.project.mappings[0].simulation).toBeUndefined();
    expect(fsw.note).toContain('1 name of Simulation is not read.');
    const sim = readCsv(p, 'FCC-A', text, 'ICD-TGT-0002');
    expect(sim.project.mappings).toMatchObject([{ variable: '', simulation: 's' }]);
    expect(readCsv(p, 'FCC-A', text).project.mappings).toMatchObject([{ variable: 'a', simulation: 's' }]);
  });

  it('leaves the rows of other LRUs, and counts them', () => {
    const p: Project = { ...airData(), targets: TARGETS };
    const text = ['lru,signal_id,target,path', ...['FCC-A', 'FCC-B'].map((x) => `${x},${p.signals[0].id},sil,a`)].join('\n');
    const read = readCsv(p, 'FCC-A', text, SIL);
    expect(read.changes.map((c) => c.lru)).toEqual(['FCC-A']);
    expect(read.note).toBe('1 row is for other LRUs and is not read.');
    expect(readCsv(p, 'FCC-A', text).changes).toHaveLength(2);
  });
});

it('stays quick for 300 paths', () => {
  const p = twoBuses(150);
  const source: NameSource = { from: 'pattern', pattern: 'sil.{signal}_{bus}' };
  const choices = { onlyOpen: true, oneName: false };
  let at = performance.now();
  const { ready } = fillResult(p, column(p, SIL), 'FCC-A', source, choices, {}, {});
  const preview = performance.now() - at;
  at = performance.now();
  const next = filled(p, column(p, SIL), ready);
  const write = performance.now() - at;
  expect(next.signalBindings).toHaveLength(300);
  at = performance.now();
  open(p, 'FCC-A');
  const drawn = performance.now() - at;
  console.log(`300 paths: preview ${preview.toFixed(0)} ms, write ${write.toFixed(0)} ms, drawn ${drawn.toFixed(0)} ms`);
  expect(preview).toBeLessThan(2000);
  expect(write).toBeLessThan(3000);
  expect(within(screen.getByRole('table', { name: 'Names to make' })).getAllByRole('row')).toHaveLength(101);
  click('Show all 300 (200 more)');
  expect(within(screen.getByRole('table', { name: 'Names to make' })).getAllByRole('row')).toHaveLength(301);
});
