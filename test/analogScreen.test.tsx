import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named, stored } from '../src/storage/names';
import { designOf } from '../src/storage/migrate';
import { Shell } from '../src/webview/App';
import { setAnalogField, addReceiver, receiverSide } from '../src/webview/lib/analogEdit';
import { candidateOf, release } from '../src/webview/lib/baselines';
import { commitChanges, discardChanges, fieldOf, natureOf, pendingChanges, pendingItems } from '../src/webview/lib/changes';
import { impactOf } from '../src/webview/lib/impact';
import { topology } from '../src/webview/lib/topology';
import { changeId } from '../src/webview/lib/diff';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { A, analogProject, B, channelOf, editChannel, editReceiver, surfaceSignal, trimSignal } from './analogFixture';
import { fromFiles, toFiles } from './present';
import { snapshotRead } from '../src/storage/records';

let project: Project;
const Grab = () => { project = useProject().project; return null; };
const open = (p: Project, hash: string) => { window.location.hash = hash; render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); };
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const p = analogProject();
const DCU = receiverSide('DCU');

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('Analog I/O screen', () => {
  it('shows bits, both code sizes, the noise-free step and the budget as separate figures', () => {
    open(p, '#/analog/ANA-SPL');
    const input = within(screen.getByRole('region', { name: 'A/D input of DCU' }));
    const figure = (label: string) => input.getByText(label).parentElement!.textContent!.slice(label.length);
    expect(['Bits', 'One code, V', 'One code, in the signal', 'Noise-free step'].map(figure)).toEqual(['12', '0.001221 V', '0.01831 deg', '0.06042 deg']);
    const budget = within(screen.getByRole('region', { name: 'Error terms to DCU' }));
    expect(budget.getByRole('row', { name: /^Worst case/ }).textContent).toContain('0.8968 deg');
    expect(budget.getByRole('row', { name: /^Root sum of squares/ }).textContent).toContain('0.2888 deg');
    expect(screen.getByText('Over the accuracy at the worst case, within it as a root sum of squares.')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'What DCU reads' })).getAllByRole('row')).toHaveLength(6);
  });

  it('chooses nothing by itself, and says what an address names that is not there', () => {
    open(p, '#/analog');
    expect(screen.getByText('Choose a link to see its channels.')).toBeTruthy();
    fireEvent.click(button(/^ANA-TRIM/));
    expect(screen.getByRole('heading', { name: trimSignal.name })).toBeTruthy();
    cleanup();
    open(p, '#/analog/CAN-A');
    expect(screen.getByRole('alert').textContent).toMatch(/CAN-A is not an analog link\. Nothing was opened/);
    cleanup();
    open(p, `#/analog/ANA-SPL?channel=${A}&receiver=FCC-A`);
    expect(screen.getAllByRole('alert').map((x) => x.textContent).join()).toMatch(/FCC-A has no receiver end on ICD-PHY-0308-A1/);
  });

  it('opens a missing figure from the budget, checks it, stores it once and gives the focus back', () => {
    const q = editReceiver(p, A, { errors: { ...channelOf(p, A).receivers[0].errors, gain: undefined } });
    open(q, '#/analog/ANA-SPL');
    const budget = () => within(screen.getByRole('region', { name: 'Error terms to DCU' }));
    fireEvent.click(budget().getByRole('button', { name: 'Not stated: enter gain of DCU' }));
    const form = screen.getByRole('form', { name: 'Gain of DCU' });
    expect(document.activeElement).toBe(within(form).getByLabelText('Value'));
    fireEvent.click(within(form).getByRole('button', { name: 'Apply' }));
    expect(within(form).getByRole('alert').textContent).toBe('Enter a value for Gain, value.');
    fireEvent.change(within(form).getByLabelText('Value'), { target: { value: '0' } });
    fireEvent.change(within(form).getByLabelText('Unit'), { target: { value: '%FS' } });
    fireEvent.change(within(form).getByLabelText('Basis'), { target: { value: 'datasheet' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Apply' }));
    expect(channelOf(project, A).receivers[0].errors!.gain).toEqual({ value: 0, unit: '%FS', basis: 'datasheet' });
    // A stated zero reads 0, not as a gap.
    expect(budget().getByRole('row', { name: /^Gain DCU 0 %FS/ })).toBeTruthy();
    expect(screen.getByText(/Unsaved changes · 1 edit/)).toBeTruthy();
  });

  it('cancels with Escape and returns to the value', () => {
    open(p, '#/analog/ANA-SPL');
    fireEvent.click(button('0 to 5 V: change range at the pins of DCU'));
    const form = screen.getByRole('form', { name: 'Range at the pins of DCU' });
    fireEvent.change(within(form).getByLabelText('High, V'), { target: { value: '10' } });
    fireEvent.keyDown(form, { key: 'Escape' });
    expect(document.activeElement).toBe(button('0 to 5 V: change range at the pins of DCU'));
    expect(channelOf(project, A).receivers[0].range).toEqual({ low: 0, high: 5 });
  });

  it('opens the field a link from another screen names', () => {
    const q = editReceiver(p, A, { convertMs: undefined });
    open(q, `#/signals/${surfaceSignal.id}`);
    fireEvent.click(within(screen.getByRole('region', { name: 'Delay terms to DCU' })).getByRole('link', { name: 'Not stated' }));
    expect(screen.getByRole('form', { name: 'Conversion of DCU' })).toBeTruthy();
  });

  it('leads from what is not known to the field that would settle it', () => {
    const q = editChannel(editReceiver(p, A, { openInput: undefined, converter: undefined }), A, ({ scaling: _gone, ...c }) => c);
    open(q, '#/analog/ANA-SPL');
    const form = (name: string) => expect(screen.getByRole('form', { name })).toBeTruthy();
    const table = () => within(screen.getByRole('region', { name: 'Analog channels' }));
    fireEvent.click(table().getByRole('button', { name: 'Not stated: enter the bits of DCU' }));
    form('Bits and coding of DCU');
    fireEvent.keyDown(screen.getByRole('form', { name: 'Bits and coding of DCU' }), { key: 'Escape' });
    // Asked for again, it opens again.
    fireEvent.click(table().getByRole('button', { name: 'Not stated: enter the bits of DCU' }));
    form('Bits and coding of DCU');
    fireEvent.click(within(screen.getByRole('region', { name: 'What DCU reads' })).getByRole('button', { name: 'Not stated: enter what is missing for Wire open' }));
    form('With the wire open of DCU');
    cleanup();
    open(q, '#/messages/ICD-MSG-0163');
    fireEvent.click(table().getAllByRole('link', { name: 'Not stated: enter the scaling' })[0]);
    expect(screen.getByRole('form', { name: /^Scaling/ })).toBeTruthy();
  });

  it('adds a link end to end, and removes it again', () => {
    open(p, '#/analog');
    fireEvent.click(button('Add analog link'));
    fireEvent.click(button('Create link'));
    expect(screen.getByText('Choose a message.')).toBeTruthy();
    type('Message', 'ICD-MSG-0161');
    type('Name of the link', 'ANA-X');
    fireEvent.click(screen.getByLabelText('FCC-B'));
    fireEvent.click(button('Create link'));
    expect(project.buses.at(-1)).toMatchObject({ name: 'ANA-X', protocol: 'Analog', draft: true });
    const c = project.realizations.at(-1)!.channels![0];
    expect(c.receivers.map((r) => r.device)).toEqual(['FCC-A']);
    expect(button('Not stated: enter scaling of ' + project.signals.find((s) => s.id === c.signalId)!.name)).toBeTruthy();
    fireEvent.click(button('Add FCC-B as an analog load'));
    expect(channelOf(project, c.id).receivers[1]).toMatchObject({ device: 'FCC-B', kind: 'direct' });
    fireEvent.click(button('Delete channel'));
    fireEvent.click(button('Delete'));
    fireEvent.click(button('Delete link ANA-X'));
    fireEvent.click(button('Delete'));
    expect(project.buses.some((b) => b.name === 'ANA-X')).toBe(false);
  });

  it('leaves a removed channel without an error page, even when a link led to it', () => {
    open(p, `#/analog/ANA-SPL?realization=ICD-PHY-0308&channel=${A}`);
    fireEvent.click(button('Delete channel'));
    fireEvent.click(button('Delete'));
    expect(screen.queryByText('This record cannot be opened')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Channels on ANA-SPL' })).toBeTruthy();
  });

  it('is linked from Messages, Buses and the signal page', () => {
    open(p, '#/messages/ICD-MSG-0163');
    expect(within(screen.getByRole('region', { name: 'Analog channels' })).getByRole('link', { name: surfaceSignal.name }).getAttribute('href')).toContain(`channel=${A}`);
    expect(screen.queryByRole('table', { name: /^Frames of/ })).toBeNull();
    act(() => { window.location.hash = '#/buses/ANA-SPL'; window.dispatchEvent(new HashChangeEvent('hashchange')); });
    expect(screen.getByRole('link', { name: 'Open it on Analog I/O' })).toBeTruthy();
  });
});

describe('analog content in changes', () => {
  const base: Project = { ...p, committed: { ...stored(p).committed, signals: stored(p).signals, realizations: stored(p).realizations } };
  const line = (x: Project) => pendingItems(x).filter((i) => i.collection === 'realizations').flatMap((i) => i.changes).map((c) => [fieldOf(c), c.before, c.after]);
  it('shows one figure as one line, a basis alone too', () => {
    expect(line(setAnalogField(base, A, DCU, 'converter', { ...channelOf(base, A).receivers[0].converter, bits: 14 }))).toEqual([['ICD-PHY-0308-A1 · DCU · converter.bits', 12, 14]]);
    const z = channelOf(base, B).source.impedanceOhm!;
    expect(line(setAnalogField(base, B, 'source', 'impedanceOhm', { ...z, basis: 'measured' }))).toEqual([['ICD-PHY-0309-A1 · source · impedanceOhm.basis', z.basis, 'measured']]);
  });
  it('knows what kind of change it is and who it reaches', () => {
    const bits = setAnalogField(base, A, DCU, 'converter', { bits: 14, coding: 'unsigned' });
    expect(natureOf(pendingChanges(bits).find((c) => c.path.includes('bits'))!)).toBe('Encoding');
    expect(natureOf(pendingChanges(setAnalogField(base, A, DCU, 'sampleRateHz', 500)).find((c) => c.path.includes('sampleRateHz'))!)).toBe('Rate and timing');
    const items = pendingItems(bits).filter((i) => i.id === 'ICD-PHY-0308');
    expect(impactOf(bits, items).devices.map((d) => d.id).sort()).toEqual(['DCU', 'SPT-L']);
  });
  it('commits, discards, releases and exports with the rest', () => {
    const edited = setAnalogField(base, A, DCU, 'sampleRateHz', 500);
    const ids = pendingChanges(edited).filter((c) => c.path.includes(A)).map(changeId);
    expect(ids).toHaveLength(1);
    expect(channelOf(discardChanges(edited, ids), A)).toEqual(channelOf(base, A));
    const committed = commitChanges(edited, ids, { message: 'Slower', author: 'me', date: '2026-01-01' });
    const rate = (d: Pick<Project, 'realizations'>) => d.realizations.find((r) => r.id === 'ICD-PHY-0308')!.channels![0].receivers[0].sampleRateHz;
    expect(rate(committed.committed)).toBe(500);
    expect(named(fromFiles(toFiles(committed)))).toEqual(committed);
    // A release needs a design with no errors, which the sample has for reasons of its own.
    const clean = structuredClone(committed);
    delete clean.roles['ICD-MSG-0150'].EICAS;
    clean.signals.forEach((s) => delete s.latencyMs);
    const ready = { ...clean, committed: designOf(stored(clean)) };
    const { project: released, error } = release(ready, candidateOf(ready), '9.0', 'me', '2026-01-02');
    expect(error).toBeUndefined();
    expect(rate(snapshotRead(released.baselines[0])!)).toBe(500);
    expect(rate(snapshotRead(named(fromFiles(toFiles(released))).baselines[0])!)).toBe(500);
  });
});

describe('several receivers on one link', () => {
  it('draws an arrow to each', () => {
    const roles = { ...p.roles, 'ICD-MSG-0163': { ...p.roles['ICD-MSG-0163'], EICAS: 'S' as const } };
    const q = addReceiver({ ...p, roles }, A, 'EICAS', 'converter');
    expect(topology(q).lines.filter((l) => l.bus === 'ANA-SPL').map((l) => l.label).sort()).toEqual(['From SPT-L to DCU over ANA-SPL', 'From SPT-L to EICAS over ANA-SPL']);
  });
});

it('no new text or name uses the short names of converters', () => {
  const src = join(__dirname, '../src/webview');
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /analog/i.test(join(dir, e.name).slice(src.length)) ? [join(dir, e.name)] : []));
  const mine = files(src);
  expect(mine.length).toBeGreaterThan(12);
  // The sample has an air data computer called ADC-1, which is not a converter.
  for (const f of mine) expect(readFileSync(f, 'utf8').replace(/ADC-\d/g, ''), f).not.toMatch(/ADC|DAC|(\b|_)(adc|dac)(\b|_)/);
});
