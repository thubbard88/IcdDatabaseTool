import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { designOf } from '../src/storage/migrate';
import { EMPTY } from '../src/storage/repository';
import { referenceProblems } from '../src/storage/validate';
import { Shell } from '../src/webview/App';
import { pendingItems } from '../src/webview/lib/changes';
import { runChecks } from '../src/webview/lib/checks';
import { variablesAside } from '../src/webview/lib/bindings/follow';
import { NEW_SUBSYSTEM, addMessage, addSubsystem, addToMessage, deleteMessage, deleteSubsystem, messageForm, messageProblems, messageReferences, takeOut } from '../src/webview/lib/editMessage';
import { remove } from '../src/webview/lib/removeRealization';
import { nextId } from '../src/webview/lib/usedIds';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { stored, named } from '../src/storage/names';
import { jsonRepository } from './present';

const AIR = 'ICD-MSG-0142';
const CREW = 'ICD-MSG-0170';
const NEW = 'ICD-MSG-100000';
const CAS = 'ICD-SIG-0611';
const clean = (): Project => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)) }; };
const msg = (p: Project, id: string) => p.messages.find((m) => m.id === id)!;

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const open = (p: Project, id?: string) => {
  window.location.hash = id ? `#/messages/${id}` : '#/messages';
  return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>);
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const reload = async (p: Project) => {
  const dir = mkdtempSync(join(tmpdir(), 'icd-edit-message-'));
  try {
    await jsonRepository(dir).save(p, EMPTY);
    return named((await jsonRepository(dir).load())!.project);
  } finally { rmSync(dir, { recursive: true, force: true }); }
};

describe('a new message', () => {
  it('is created with its subsystem, filled, saved, reloaded and listed in Changes', async () => {
    open(clean());
    press('Quick add: basics only');
    press('Create message');
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
    expect(store.dirty).toBe(false);
    type('Name', 'Fuel_Status');
    type('Subsystem', NEW_SUBSYSTEM);
    type('Name of the new subsystem', 'Fuel');
    type('Description', 'Fuel on board.');
    press('Create message');
    expect(store.edits).toBe(1);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Fuel_Status');
    press('Add or remove signals');
    press('Add [Mach]');
    const want = { id: NEW, name: 'Fuel_Status', subsystemId: 'fuel', description: 'Fuel on board.', signalIds: ['ICD-SIG-0613'], requirements: [] };
    const back = await reload(store.project);
    expect(msg(back, NEW)).toEqual(want);
    expect(back.subsystems.at(-1)).toEqual({ id: 'fuel', name: 'Fuel' });
    expect(pendingItems(back).map((i) => [i.id, i.kind])).toEqual([['fuel', 'added'], [NEW, 'added']]);
    expect(referenceProblems(back)).toEqual([]);
  });

  it('works in a project that has none', () => {
    const p = { ...clean(), messages: [], subsystems: [], realizations: [], roles: {} };
    open({ ...p, committed: designOf(stored(p)) });
    press('Quick add: basics only');
    type('Name', 'First');
    type('Name of the new subsystem', 'Main');
    press('Create message');
    expect(store.project.messages).toHaveLength(1);
    expect(store.project.subsystems).toEqual([{ id: 'main', name: 'Main' }]);
  });

  it('needs a name no other message has', () => {
    const p = clean();
    const f = { ...messageForm(p), subsystem: 'air' };
    expect(messageProblems(p, f).name).toMatch(/Give/);
    expect(messageProblems(p, { ...f, name: 'airdata status' }).name).toContain(AIR);
    expect(messageProblems(p, { ...f, name: 'Airdata_status' }, AIR)).toEqual({});
    expect(addMessage(p, { ...f, name: 'AirData_Status' })).toBe(p);
  });
});

it('edits name, description and subsystem as one step', async () => {
  open(clean(), AIR);
  press('Edit message');
  type('Name', 'AirData_Main');
  type('Subsystem', 'flight');
  type('Description', '');
  press('Apply');
  expect(store.edits).toBe(1);
  const back = await reload(store.project);
  expect(msg(back, AIR)).toMatchObject({ name: 'AirData_Main', subsystemId: 'flight' });
  expect(msg(back, AIR)).not.toHaveProperty('description');
  expect(pendingItems(back).map((i) => [i.id, i.kind])).toEqual([[AIR, 'modified']]);
});

describe('the signals in a message', () => {
  it('does not claim that existing frames carry one that was added', () => {
    const p = addToMessage(clean(), AIR, 'ICD-SIG-0621');
    expect(msg(p, AIR).signalIds).toContain('ICD-SIG-0621');
    expect(p.realizations.find((r) => r.id === 'ICD-PHY-0301')!.frames[0].signalIds).not.toContain('ICD-SIG-0621');
    expect(runChecks(p).findings.some((f) => f.rule === 'not-carried' && f.text.includes('[Airspeed Rate]'))).toBe(true);
    expect(addToMessage(p, AIR, 'ICD-SIG-0614')).toBe(p);
  });

  it('taking one out asks first, then takes it out of the frames and sets its variables aside', () => {
    open(clean(), AIR);
    press('Add or remove signals');
    press('Take [Calibrated Airspeed] out');
    const box = screen.getByRole('alertdialog');
    expect(box.textContent).toContain('FCC-A, FCC-B and EICAS will no longer receive it');
    expect(box.textContent).toContain('CAN-A (ICD-PHY-0301-F1)');
    expect(box.textContent).toMatch(/A429-TX3, label 206 \(ICD-PHY-0302-F1\).*leaves the frame with no signals/);
    expect(box.textContent).toContain('1 software variable will be set aside: adc_in.cas_kt of FCC-A. It is kept.');
    expect(store.dirty).toBe(false);
    press('Confirm');
    expect(store.edits).toBe(1);
    const p = store.project;
    expect(JSON.stringify([p.messages, p.realizations])).not.toContain(CAS);
    expect(p.signals.some((s) => s.id === CAS)).toBe(true);
    // No name is lost, and none is attached.
    const names = (q: Project) => q.mappings.filter((m) => m.signalId === CAS).map((m) => m.variable);
    expect(names(p)).toEqual(names(clean()));
    expect(variablesAside(p).filter((x) => x.binding.signalId === CAS)).toHaveLength(names(p).length);
    // Nothing else moved.
    const fields = (q: Project) => q.realizations[0].frames[0].layout!.fields.filter((f) => f.signalId !== CAS);
    expect(fields(p)).toEqual(fields(clean()));
  });

  it('keeps the rest of a field that holds several signals', () => {
    const x = takeOut(clean(), AIR, 'ICD-SIG-0615')!;
    const field = x.project.realizations.find((r) => r.id === 'EXAMPLE-SER')!.frames[0].layout!.fields.find((f) => f.tag === 'STS')!;
    expect(field.name).toBe('[Source Select]');
    expect(field.code).toMatchObject([{ name: 'source_select', signalId: 'ICD-SIG-0616' }]);
    expect(x.frames.some((f) => f.shared.includes('[Air Data Valid] + [Source Select]'))).toBe(true);
  });
});

describe('deleting a message', () => {
  it('is refused with the list of what refers to it', () => {
    const p = clean();
    open(p, AIR);
    press('Delete message');
    const box = screen.getByRole('alertdialog', { name: 'AirData_Status cannot be deleted' });
    for (const text of ['It is on CAN-A (ICD-PHY-0301)', 'It is on ETH-AV1 (EXAMPLE-ETH) (example)', 'ADC-1 publishes it', 'EICAS is a receiver of it']) expect(within(box).getByRole('link', { name: text })).toBeTruthy();
    expect(within(box).queryByRole('button', { name: 'Confirm deletion' })).toBeNull();
    expect(deleteMessage(p, AIR)).toBe(p);
  });

  it('works once nothing does, and its ID is never given out again', () => {
    let p = remove(clean(), 'ICD-PHY-0307');
    p = { ...p, roles: { ...p.roles, [CREW]: { EICAS: '' } } };
    expect(messageReferences(p, CREW)).toEqual([]);
    open(p);
    press('Crew_Alerts');
    press('Delete message');
    press('Confirm deletion');
    expect(msg(store.project, CREW)).toBeUndefined();
    expect(store.project.roles).not.toHaveProperty(CREW);
    expect(referenceProblems(store.project)).toEqual([]);
    expect(nextId(store.project, 'messages')).toBe(NEW);
    expect(screen.queryByText(/is no longer in this project/)).toBeNull();
  });
});

describe('subsystems', () => {
  it('are added and renamed, and only an empty one is deleted', async () => {
    open(clean());
    press('Subsystems');
    type('New subsystem', 'air DATA');
    press('Add subsystem');
    expect(screen.getByRole('alert').textContent).toMatch(/already exists/);
    type('New subsystem', 'Fuel');
    press('Add subsystem');
    press('Rename Air data');
    type('New name of Air data', 'Air data and temperature');
    press('Apply name');
    expect((screen.getByRole('button', { name: 'Delete Flight controls' }) as HTMLButtonElement).disabled).toBe(true);
    press('Delete Engine control (EEC)');
    const back = await reload(store.project);
    expect(back.subsystems.map((s) => [s.id, s.name])).toEqual([['air', 'Air data and temperature'], ['flight', 'Flight controls'], ['crew', 'Crew alerting'], ['fuel', 'Fuel']]);
    expect(pendingItems(back).map((i) => [i.id, i.kind]).sort()).toEqual([['air', 'modified'], ['eec', 'removed'], ['fuel', 'added']]);
  });

  it('do not take over the ID of one that is gone', () => {
    const p = deleteSubsystem(addSubsystem(clean(), 'Fuel'), 'fuel');
    expect(addSubsystem(p, 'Fuel').subsystems.at(-1)!.id).toBe('fuel-2');
    expect(deleteSubsystem(p, 'air')).toBe(p);
  });
});
