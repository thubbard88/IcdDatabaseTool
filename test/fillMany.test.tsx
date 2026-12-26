import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keptDesign, recordsBehind } from '../src/storage/records';
import { FillMany } from '../src/webview/components/bindings/FillMany';
import { columnsOf } from '../src/webview/lib/bindings/columns';
import { readCsv } from '../src/webview/lib/bindings/csv';
import { filled, fillResult, type Edits, type NameSource } from '../src/webview/lib/bindings/fillMany';
import { patternName } from '../src/webview/lib/bindings/namePattern';
import { spotsOf } from '../src/webview/lib/bindings/fill';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project, Signal, SignalBinding } from '../src/webview/model/types';
import { checksum } from '../src/webview/lib/sha256';
import { Software } from '../src/webview/screens/Software';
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
    expect(read.refused.map((r) => r.why)).toEqual(['No endpoint has the key nobody.']);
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

/** Without what is typed or ticked: the plan of one source, for the endpoint, at FCC-A or another LRU. */
const every = { onlyOpen: false, oneName: false };
const resultOf = (p: Project, t: string, source: NameSource, { device = 'FCC-A', choices = every, edits = {} as Edits } = {}) => fillResult(p, column(p, t), device, source, choices, edits, {});
/** A binding of SIL for each path of an LRU. */
const bound = (p: Project, device: string, make: (i: number) => Partial<SignalBinding>, t = SIL): Project => ({
  ...p,
  signalBindings: spotsOf(p, device).map(({ on }, i) => bind(t, on.device, on.signalId, `old_${i}`, { frameId: on.frameId, port: on.port, ...(on.subscriptionId ? { subscriptionId: on.subscriptionId } : {}), ...make(i) })),
});

describe('what the preview shows is what is written', () => {
  it('shows the name that a typed one takes the place of, also where the pattern gave the same name', () => {
    open(withOne(twoBuses(1), 'FCC-A', 'value_0_can_a'), 'FCC-A');
    type('Pattern', '{signal}_{bus}');
    fireEvent.click(screen.getByRole('checkbox', { name: /^Only paths without/ }));
    expect(document.body.textContent).toContain('Stays as it is');
    fireEvent.change(screen.getAllByRole('textbox', { name: /^Name for / })[0], { target: { value: 'mine' } });
    expect(document.body.textContent).toContain('Now value_0_can_a');
    expect(status()).toContain('1 of them takes the place of a name.');
  });

  it('refuses the old name of a path whose own new name is refused', () => {
    const p = bound(twoBuses(2), 'FCC-A', () => ({}));
    const four = resultOf(p, SIL, { from: 'paste', lines: ['old_3', 'old_0', '', ''] });
    expect([...four.refused.keys()]).toHaveLength(2);
    expect(four.ready).toEqual([]);
    // An exchange is no collision.
    expect(resultOf(p, SIL, { from: 'paste', lines: ['old_1', 'old_0'] }).ready).toHaveLength(2);
  });

  it('keeps type, unit, conversion, requirement and note of each binding that gets one name for both buses', () => {
    const p = bound(twoBuses(1), 'ADAHRS-L', (i) => (i ? { type: 'float64', unit: 'm/s', conversion: { scale: 2, offset: 1 }, requirement: 'R', note: 'N' } : {}));
    const { ready } = resultOf(p, SIL, { from: 'pattern', pattern: 'sil.{signal}' }, { device: 'ADAHRS-L', choices: { onlyOpen: false, oneName: true } });
    expect(filled(p, column(p, SIL), ready).signalBindings).toEqual(p.signalBindings!.map((b) => ({ ...b, path: 'sil.value_0' })));
  });

  it('gives the open path type, unit and conversion of the path whose name it gets', () => {
    const base = twoBuses(1);
    const one = withOne(base, 'ADAHRS-L', 'mine');
    const p = { ...one, signalBindings: one.signalBindings!.map((b) => ({ ...b, type: 'float64', unit: 'm/s', conversion: { scale: 2, offset: 1 } })) };
    const { ready } = resultOf(p, SIL, { from: 'pattern', pattern: 'x' }, { device: 'ADAHRS-L', choices: { onlyOpen: true, oneName: true } });
    expect(filled(p, column(p, SIL), ready).signalBindings!.find((b) => b.id !== one.signalBindings![0].id)).toMatchObject({ path: 'mine', type: 'float64', unit: 'm/s', conversion: { scale: 2, offset: 1 } });
  });

  it('shows a conversion that comes along, and leaves it out where another unit is typed', () => {
    open(bound(twoBuses(1), 'FCC-A', () => ({ unit: 'm/s', conversion: { scale: 2, offset: 1 } })), 'FCC-A', HIL);
    click('Another endpoint');
    fireEvent.change(screen.getByRole('combobox', { name: 'Names of' }), { target: { value: SIL } });
    expect(screen.getAllByText('× 2 + 1')).toHaveLength(2);
    fireEvent.change(screen.getAllByRole('textbox', { name: /^Unit for / })[0], { target: { value: 'kt' } });
    expect(screen.getAllByText('× 2 + 1')).toHaveLength(1);
    click('Apply 2 variables');
    expect(store.project.signalBindings!.filter((b) => b.target === HIL).map((b) => [b.unit, b.conversion])).toEqual([['kt', undefined], ['m/s', { scale: 2, offset: 1 }]]);
  });

  it('says that Flight software cannot keep a stated conversion, and does not choose one of several bindings', () => {
    const p = bound(twoBuses(1), 'FCC-A', () => ({ conversion: { scale: 2, offset: 1 } }));
    open(p, 'FCC-A', 'ICD-TGT-0001');
    click('Another endpoint');
    fireEvent.change(screen.getByRole('combobox', { name: 'Names of' }), { target: { value: SIL } });
    expect(document.body.textContent).toContain('Flight software cannot keep the conversion × 2 + 1');
    const [first] = p.signalBindings!;
    const merged = { ...p, signalBindings: [...p.signalBindings!, { ...first, id: 'ICD-BND-999999', path: 'other' }] };
    const { ready, refused } = resultOf(merged, HIL, { from: 'endpoint', column: column(merged, SIL) });
    expect(ready).toHaveLength(1);
    expect([...refused.values()][0]).toContain('Desktop SIL has several bindings here');
  });

  it('takes the unit of the ICD, and not that of Flight software, where the other endpoint states none', () => {
    const base = bound(twoBuses(1), 'FCC-A', () => ({ unit: undefined }));
    const p: Project = { ...base, mappings: spotsOf(base, 'FCC-A').map(({ on }) => ({ device: 'FCC-A', signalId: on.signalId, variable: `v_${on.frameId.slice(-4, -3)}`, simulation: `s_${on.frameId}`, unit: 'm/s', type: 'double', requirement: '', frameId: on.frameId, port: on.port, subscriptionId: on.subscriptionId })) };
    for (const t of [SIL, 'ICD-TGT-0002']) expect(resultOf(p, HIL, { from: 'endpoint', column: column(p, t) }).ready.map((x) => x.unit)).toEqual(['kt', 'kt']);
    expect(resultOf(p, HIL, { from: 'endpoint', column: column(p, 'ICD-TGT-0001') }).ready.map((x) => x.unit)).toEqual(['m/s', 'm/s']);
    // Simulation as the goal keeps the variable beside it.
    const sim = column(p, 'ICD-TGT-0002');
    const next = filled(p, sim, resultOf(p, sim.target, { from: 'endpoint', column: column(p, SIL) }).ready);
    expect(next.mappings).toEqual(p.mappings.map((m, i) => ({ ...m, simulation: `old_${i}` })));
  });

  it('draws a row that is refused also after the first hundred', () => {
    const p = withOne(twoBuses(60), 'FCC-A', 'value_59_can_b');
    open(p, 'FCC-A');
    type('Pattern', '{signal}_{bus}');
    expect(status()).toContain('1 name refused.');
    expect(document.body.textContent).toContain('Refused: value_59_can_b is the name of');
  });
});

describe('beside the ICD and in it', () => {
  it('changes nothing of the design for SIL, and one name in a whole aircraft is refused at a second LRU', () => {
    const p = airData();
    const next = filled(p, column({ ...p, targets: TARGETS }, SIL), []);
    expect(next).toBe(p);
    const all: Project = { ...p, targets: TARGETS };
    const sum = checksum(keptDesign(all));
    const hil = filled(all, column(all, HIL), resultOf(all, HIL, { from: 'pattern', pattern: '{signal}' }).ready);
    expect(hil.signalBindings).toHaveLength(2);
    expect(checksum(keptDesign(hil))).toBe(sum);
    const second = resultOf(hil, HIL, { from: 'pattern', pattern: '{signal}' }, { device: 'FCC-B' });
    expect([...second.refused.values()][0]).toContain('is the name of FCC-A, [Calibrated Airspeed] already');
    const fsw = column(all, 'ICD-TGT-0001');
    expect(checksum(keptDesign(filled(all, fsw, resultOf(all, fsw.target, { from: 'pattern', pattern: '{signal}' }).ready)))).not.toBe(sum);
  });

  it('leaves a name that waits for a path as it is', () => {
    const base = twoBuses(1);
    const [x] = spotsOf(base, 'FCC-A');
    const waits = [{ unassigned: true as const }, {}].map((more: Partial<SignalBinding>) => bind(SIL, 'ICD-DEV-0002', x.on.signalId, 'waits', more));
    for (const b of waits) {
      const p = { ...base, signalBindings: [b] };
      const next = filled(p, column(p, SIL), resultOf(p, SIL, { from: 'pattern', pattern: '{signal}_{bus}' }).ready);
      expect(next.signalBindings).toHaveLength(3);
      expect(next.signalBindings).toContainEqual(b);
    }
  });

  it('says why nothing can be filled where a newer version made the bindings', () => {
    open({ ...twoBuses(1), integrationNewer: 9 } as Project, 'FCC-A');
    for (const way of ['A pattern', 'Suggestions', 'A CSV file']) {
      click(way);
      expect(document.body.textContent).toContain('made by a newer version of ICD Workbench');
      expect(screen.queryByRole('button', { name: /^Apply|Choose a CSV/ })).toBeNull();
    }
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

it('names only the paths that the page lists, until all are asked for', () => {
  const p = twoBuses(2);
  window.location.hash = '#/software/FCC-A';
  render(<ProjectProvider initial={p}><Grab /><Software param="FCC-A" /></ProjectProvider>);
  fireEvent.change(screen.getByRole('combobox', { name: 'Bus' }), { target: { value: 'CAN-B' } });
  click('Fill many...');
  type('Pattern', '{signal}_{bus}');
  expect(screen.getByRole('button', { name: 'Apply 2 variables' })).toBeTruthy();
  const only = screen.getByRole('checkbox', { name: 'Only the 2 of 4 paths that the page lists' });
  fireEvent.click(only);
  click('Apply 4 variables');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Fill many...' }));
  expect(names()).toHaveLength(4);
});

it('stays quick and short while the pattern gives 300 paths one name', () => {
  const p = twoBuses(150);
  const at = performance.now();
  open(p, 'FCC-A');
  type('Pattern', 'x');
  expect(performance.now() - at).toBeLessThan(4000);
  expect(document.body.textContent).toContain('and 296 more');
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
