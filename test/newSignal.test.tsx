import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EMPTY } from '../src/storage/repository';
import { Shell } from '../src/webview/App';
import { pendingItems } from '../src/core/changes';
import { runChecks } from '../src/core/checks';
import { addSignal, bracketed, emptyForm, formProblems, nextSignalId, signalOf, type SignalForm } from '../src/core/newSignal';
import { sampleProject } from '../src/webview/model/sample';
import { Changes } from '../src/webview/screens/Changes';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/core/model/types';
import { named } from '../src/core/stored/names';
import { checksum } from '../src/core/sha256';
import { jsonRepository } from './present';

const p = sampleProject();
const form = (x: Partial<SignalForm> = {}): SignalForm => ({ ...emptyForm(), type: 'float' as const, name: 'Total Air Temp', ...x });
const problems = (x: Partial<SignalForm>, q: Project = p) => formProblems(q, form(x));
const value = (v: string, name: string, reserved = false) => ({ value: v, name, meaning: '', reserved });

describe('names', () => {
  it('are stored in brackets, typed or not', () => {
    for (const typed of ['Total Air Temp', '[Total Air Temp]', '  [ Total  Air Temp ] ', '[Total Air Temp']) expect(bracketed(typed)).toBe('[Total Air Temp]');
    expect(problems({ name: '[]' }).name).toMatch(/Give the signal a name/);
    expect(problems({ name: '[A] [B]' }).name).toMatch(/brackets/);
  });

  it('are unique whatever the case, spacing or brackets, retired signals included', () => {
    for (const typed of ['[Calibrated Airspeed]', 'calibrated airspeed', 'Calibrated_Airspeed']) expect(problems({ name: typed }).name).toContain('ICD-SIG-0611');
    const retired: Project = { ...p, signals: p.signals.map((s) => (s.name === '[Mach]' ? { ...s, retiredBy: 'ICD-SIG-0611' } : s)) };
    expect(problems({ name: 'mach' }, retired).name).toMatch(/retired/);
    expect(addSignal(retired, form({ name: 'mach' }))).toBe(retired);
  });
});

describe('IDs', () => {
  const extra = (id: string) => ({ ...p.signals[0], id });
  it('are none ever used: retired, committed, baselined or removed', () => {
    expect(nextSignalId(p)).toBe('ICD-SIG-100000');
    expect(nextSignalId({ ...p, signals: [...p.signals, { ...extra('ICD-SIG-100000'), retiredBy: 'ICD-SIG-0611' }] })).toBe('ICD-SIG-100001');
    expect(nextSignalId({ ...p, committed: { ...p.committed, signals: [extra('ICD-SIG-100000')] } })).toBe('ICD-SIG-100001');
    expect(nextSignalId({ ...p, baselines: [{ label: 'X', state: 'Released', snapshot: { ...p.committed, signals: [extra('ICD-SIG-100000')] } }] })).toBe('ICD-SIG-100001');
    expect(nextSignalId({ ...p, history: [{ rev: 'r', message: 'm', changes: [{ path: ['signals', 'ICD-SIG-100000'], before: {} }] }] })).toBe('ICD-SIG-100001');
  });
});

describe('the definition', () => {
  it('writes the range as text from the same entries as the numbers', () => {
    expect(signalOf(form({ unit: '°C', min: '-100', max: '60', resolution: '0.25', rateHz: '5', latencyMs: '200' }), 'X')).toEqual({
      id: 'X', name: '[Total Air Temp]', type: 'float', unit: '°C', range: '−100 to 60', min: -100, max: 60, resolution: '0.25', rateHz: 5, latencyMs: 200,
    });
  });

  it('leaves out what is blank or does not belong to the type', () => {
    expect(signalOf(form(), 'X')).toEqual({ id: 'X', name: '[Total Air Temp]', type: 'float' });
    expect(signalOf(form({ type: 'bool', unit: 'kt', min: '1', max: '2', update: 'change', rateHz: '5' }), 'X')).toEqual({ id: 'X', name: '[Total Air Temp]', type: 'bool', range: 'false, true', onChange: true });
    expect(problems({ type: 'bool', min: 'abc' })).toEqual({});
  });

  it('refuses numbers that are wrong, beside the field', () => {
    expect(problems({ min: '5', max: '1' })).toEqual({ max: 'The maximum, 1, must be above the minimum, 5.' });
    expect(Object.keys(problems({ min: '5' }))).toEqual(['max']);
    expect(Object.keys(problems({ max: '5' }))).toEqual(['min']);
    expect(Object.keys(problems({ min: 'low', max: '1', resolution: '0', rateHz: '0', latencyMs: '-1' }))).toEqual(['min', 'resolution', 'rateHz', 'latencyMs']);
    expect(Object.keys(problems({ min: '0', max: '1', resolution: '2' }))).toEqual(['resolution']);
    expect(Object.keys(problems({ type: 'uint', min: '-1', max: '1.5' }))).toEqual(['min', 'max']);
  });

  it('keeps enumeration values and refuses doubles', () => {
    const s = signalOf(form({ type: 'enum', enumValues: [value('0', 'Off'), value('1', 'On'), value('3', 'Spare', true)] }), 'X');
    expect(s.range).toBe('Off, On');
    expect(s.enumValues).toEqual([{ value: 0, name: 'Off', meaning: '' }, { value: 1, name: 'On', meaning: '' }, { value: 3, name: 'Spare', meaning: '', reserved: true }]);
    expect(Object.keys(problems({ type: 'enum', enumValues: [value('0', 'Off'), value('0', 'off'), value('x', '')] }))).toEqual([
      'enumValues.1.value', 'enumValues.1.name', 'enumValues.2.value', 'enumValues.2.name',
    ]);
    expect(problems({ type: 'enum', enumValues: [value('0', 'Spare', true)] }).enumValues).toMatch(/not reserved/);
  });
});

describe('Signals, Quick add', () => {
  let store: ReturnType<typeof useProject>;
  function Spy() { store = useProject(); return null; }
  const open = () => {
    window.location.hash = '#/signals';
    render(<ProjectProvider initial={sampleProject()}><Spy /><Shell /></ProjectProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Quick add: basics only' }));
    return screen.getByRole('form', { name: 'Add a signal: basics only' });
  };
  const type = (label: string, text: string) => fireEvent.change(screen.getByLabelText(label), { target: { value: text } });
  const create = () => fireEvent.click(screen.getByRole('button', { name: 'Create' }));

  it('creates the signal as one edit, opens its page with what is missing, and Undo removes it', () => {
    open();
    type('Name', 'Total Air Temp'); type('Type', 'float');
    type('Minimum', '-100');
    type('Maximum', '60');
    create();
    expect(store.project.signals.at(-1)).toEqual({ id: 'ICD-SIG-100000', name: '[Total Air Temp]', type: 'float', range: '−100 to 60', min: -100, max: 60 });
    expect(store.edits).toBe(1);
    expect(screen.getByRole('heading', { level: 1, name: '[Total Air Temp]' })).toBeTruthy();
    expect(screen.getByText('No required resolution.')).toBeTruthy();
    expect(screen.getByText('No required rate.')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Signal catalogue' }));
    expect(screen.getByRole('button', { name: '[Total Air Temp]' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Undo/ }));
    expect(screen.queryByRole('button', { name: '[Total Air Temp]' })).toBeNull();
    expect(store.project.signals).toEqual(p.signals);
    expect(store.dirty).toBe(false);
  });

  it('refuses a duplicate name and a minimum above the maximum beside the field, and creates nothing', () => {
    open();
    type('Name', 'calibrated airspeed');
    type('Minimum', '10');
    type('Maximum', '1');
    create();
    const name = screen.getByLabelText('Name');
    const max = screen.getByLabelText('Maximum');
    const described = (el: HTMLElement) => document.getElementById(el.getAttribute('aria-describedby')!)!.textContent;
    expect(described(name)).toContain('already exists as ICD-SIG-0611');
    expect(described(max)).toContain('must be above the minimum');
    expect(document.activeElement).toBe(name);
    expect(store.dirty).toBe(false);
    type('Name', 'Total Air Temp'); type('Type', 'float');
    create();
    expect(document.activeElement).toBe(max);
    expect(store.project.signals).toHaveLength(p.signals.length);
    type('Maximum', '100');
    create();
    expect(store.project.signals.at(-1)!.name).toBe('[Total Air Temp]');
  });

  it.each([
    ['Escape', () => fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'Escape' })],
    ['Cancel', () => fireEvent.click(within(screen.getByRole('form', { name: 'Add a signal: basics only' })).getByRole('button', { name: 'Cancel' }))],
  ])('starts in the name; %s closes it, changes nothing and returns to the button', (_n, close) => {
    open();
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
    type('Name', 'Total Air Temp'); type('Type', 'float');
    close();
    expect(screen.queryByRole('form', { name: 'Add a signal: basics only' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Quick add: basics only' }));
    expect(store.dirty).toBe(false);
  });

  it('takes enumeration values', () => {
    open();
    type('Name', 'Probe Mode');
    type('Type', 'enum');
    fireEvent.click(screen.getByRole('button', { name: 'Add value' }));
    type('Name of value 1', 'Off');
    fireEvent.click(screen.getByRole('button', { name: 'Add value' }));
    create();
    expect(document.activeElement).toBe(screen.getByLabelText('Name of value 2'));
    type('Name of value 2', 'On');
    create();
    expect(store.project.signals.at(-1)!.enumValues!.map((v) => [v.value, v.name])).toEqual([[0, 'Off'], [1, 'On']]);
  });
});

it('is still there after Save and a reload, and is listed in Changes as added', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'icd-new-signal-'));
  try {
    const q = addSignal(p, form({ type: 'enum', update: 'change', latencyMs: '40', description: 'What it is.', enumValues: [value('0', 'Off'), value('1', 'Spare', true)] }));
    await jsonRepository(dir).save(q, EMPTY);
    const back = named((await jsonRepository(dir).load())!.project);
    expect(back.signals.at(-1)).toEqual(q.signals.at(-1));
    const had = new Set(pendingItems(p).map((x) => checksum(x)));
    const item = pendingItems(back).filter((x) => !had.has(checksum(x)));
    expect(item).toHaveLength(1);
    expect(JSON.stringify(item[0])).toContain('ICD-SIG-100000');
    expect(item[0].kind).toBe('added');
    render(<ProjectProvider initial={back}><Changes /></ProjectProvider>);
    expect(screen.getAllByText(/Total Air Temp/).length).toBeGreaterThan(0);
    const errors = (x: Project) => runChecks(x).findings.filter((f) => f.level === 'Error').length;
    expect(errors(back)).toBe(errors(p));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
