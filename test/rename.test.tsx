import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { fromFiles, toFiles } from '../src/storage/jsonFiles';
import { designOf } from '../src/storage/migrate';
import { named, stored } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { commitChanges, historyOf, pendingChanges } from '../src/webview/lib/changes';
import { runChecks } from '../src/webview/lib/checks';
import { generateHeader } from '../src/webview/lib/codegen';
import { currentName } from '../src/webview/lib/currentName';
import { changeId } from '../src/webview/lib/diff';
import { busLoad } from '../src/webview/lib/busLoad';
import { acceptWarning, sortFindings } from '../src/webview/lib/dispositions';
import { rename, renameProblem } from '../src/webview/lib/rename';
import { projectRequirements } from '../src/webview/lib/requirements';
import { mergeProjects } from '../src/webview/lib/commits';
import { SCREENS } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { formatAnswers } from './formatAnswers';

const clean = (): Project => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)), commitDraft: '' }; };
const commit = (p: Project, author = 'me') => commitChanges(p, pendingChanges(p).map(changeId), { message: 'Why', author, date: '2026-01-02T03:04:05Z' });
const reload = (p: Project) => named(fromFiles(toFiles(p)));
const both = (p: Project) => rename(rename(p, 'devices', 'FCC-A', 'FLIGHT-1'), 'buses', 'CAN-A', 'BUS-ONE');
const ids = (p: Project) => projectRequirements(p).map((r) => r.id);

let store: ReturnType<typeof useProject>;
const Grab = () => { store = useProject(); return null; };
const go = (hash: string) => act(() => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); });
const open = (hash: string, p: Project) => { go(hash); return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
afterEach(cleanup);

describe('renaming', () => {
  it('is one change to one value for each, and survives a save', () => {
    const p = both(clean());
    expect(pendingChanges(p).map((c) => [changeId(c), c.before, c.after])).toEqual([
      ['devices/ICD-DEV-0004/name', 'FCC-A', 'FLIGHT-1'], ['buses/ICD-BUS-0001/name', 'CAN-A', 'BUS-ONE'],
    ]);
    expect(reload(p)).toEqual(p);
    expect(pendingChanges(rename(rename(p, 'devices', 'FLIGHT-1', 'FCC-A'), 'buses', 'BUS-ONE', 'CAN-A'))).toEqual([]);
  });

  it('leaves loads, checks and requirement IDs as they were, and shows the new name everywhere else', () => {
    const [before, after] = [clean(), both(clean())];
    const swap = (x: unknown) => JSON.stringify(x).replaceAll('FCC-A', 'FLIGHT-1').replaceAll('CAN-A', 'BUS-ONE');
    expect(after.buses.map((b) => busLoad(after, b).text)).toEqual(before.buses.map((b) => busLoad(before, b).text));
    expect(runChecks(after).findings.map(({ id, level }) => [id, level])).toEqual(JSON.parse(swap(runChecks(before).findings.map(({ id, level }) => [id, level]))));
    expect(ids(after)).toEqual(ids(before));
    expect(ids(after).some((x) => x.includes('-CAN-A-FCC-A-'))).toBe(true);
    const text = projectRequirements(after).map((r) => r.text).join('\n');
    expect(text).toMatch(/FLIGHT-1 shall receive .* on BUS-ONE/);
    expect(text).not.toMatch(/FCC-A|CAN-A/);
    const header = JSON.stringify(generateHeader(after, 'BUS-ONE', 'c', 'values'));
    expect(header).toContain('BUS-ONE');
    expect(header).not.toMatch(/CAN-A|can_a|CAN_A/);
    // Nothing the screens read holds the old name, except the codes that requirement IDs are made of.
    const { committed: _c, history: _h, baselines: _b, oldNames: _o, removedIds: _r, lastChanged: _l, ...seen } = after;
    const strip = (xs: { code?: string }[]) => xs.map(({ code: _code, ...x }) => x);
    const all = JSON.stringify({ ...seen, devices: strip(seen.devices), buses: strip(seen.buses) });
    expect([...new Set(all.match(/[^"]*(FCC-A|CAN-A)[^"]*/g) ?? [])]).toEqual([]);
  });

  it('reaches every report, header and CSV, and renaming back gives back every one of them', () => {
    const [before, after] = [reload(clean()), reload(both(clean()))];
    const { baselines: _b, history: _h, names: _n, design: _d, pending: _p, ...outputs } = formatAnswers(after);
    // Requirement IDs keep the code.
    const text = JSON.stringify(outputs).replace(/(HLR|LLR)-\d+-[A-Z0-9.-]+/g, '');
    expect(text.match(/.{0,60}\b(FCC-A|CAN-A)\b.{0,40}/)?.[0]).toBeUndefined();
    expect(text.match(/.{0,60}ICD-DEV-\d+.{0,40}/)?.[0]).toBeUndefined();
    expect(text.split('FLIGHT-1').length).toBeGreaterThan(50);
    expect(formatAnswers(reload(rename(rename(after, 'devices', 'FLIGHT-1', 'FCC-A'), 'buses', 'BUS-ONE', 'CAN-A')))).toEqual(formatAnswers(before));
  });

  it('gives a new record of the old name a code of its own, so that no requirement ID is used twice', () => {
    const p = reload(rename(clean(), 'buses', 'CAN-A', 'BUS-ONE'));
    open('#/buses', p);
    press('Add bus or link');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'CAN-A' } });
    press('Create bus');
    expect(store.project.buses.map((b) => [b.name, b.code])).toEqual(expect.arrayContaining([['BUS-ONE', 'CAN-A'], ['CAN-A', 'CAN-A-2']]));
  });

  it('keeps an accepted warning accepted', () => {
    const p = clean();
    const about = runChecks(p).findings.find((f) => f.id === 'unmapped:FCC-A')!;
    const q = acceptWarning(p, about, 'Second build', 'me', '2026-01-01');
    const now = (x: Project) => sortFindings(runChecks(x), x.dispositions).accepted.map((a) => a.finding.id);
    expect(now(q)).toEqual(['unmapped:FCC-A']);
    expect(now(reload(both(q)))).toEqual(['unmapped:FLIGHT-1']);
  });

  it('is refused where the name would mean something else, and says why', () => {
    const p = clean();
    const why = (to: string, q = p) => renameProblem(q, 'devices', 'FCC-A', to);
    expect(why(' ')).toBe('Give the device a name.');
    expect(why('fcc-b')).toBe('A device named FCC-B already exists.');
    expect(why('a b')).toMatch(/^Use letters/);
    expect(why('constructor')).toMatch(/cannot be used/);
    expect(why('ICD-DEV-0009')).toMatch(/looks like an ID/);
    expect([why('FCC-A'), why('fcc-a')]).toEqual([undefined, undefined]);
    // Something already refers to a device that is not there: it must not start to mean this one.
    const dangling = { ...p, mappings: [...p.mappings, { device: 'GONE', signalId: 'ICD-SIG-0611', variable: '', type: '', requirement: '' }] };
    expect(why('GONE', dangling)).toMatch(/already uses the name GONE for something else/);
    expect(rename(dangling, 'devices', 'FCC-A', 'GONE')).toBe(dangling);
    // A word in the interface column of a pin.
    expect(renameProblem(p, 'buses', 'CAN-A', 'Power')).toMatch(/Connector.*already uses the name Power/);
  });
});

describe('two people', () => {
  it('rename a device and edit it without a conflict', () => {
    const base = clean();
    const mine = rename(base, 'devices', 'FCC-A', 'FLIGHT-1');
    const theirs = { ...base, devices: base.devices.map((d) => (d.id === 'FCC-A' ? { ...d, title: 'New title', ports: d.ports.slice(1) } : d)), roles: { ...base.roles, 'ICD-MSG-0170': { ...base.roles['ICD-MSG-0170'], 'FCC-A': 'S' as const } } };
    for (const [a, b] of [[mine, theirs], [theirs, mine], [commit(mine), theirs], [mine, commit(theirs)], [commit(mine), commit(theirs)]]) {
      const { merged, conflicts } = mergeProjects(base, a, b);
      expect(conflicts).toEqual([]);
      const p = named(merged);
      expect(p.devices.find((d) => d.id === 'FLIGHT-1')).toMatchObject({ title: 'New title', uid: 'ICD-DEV-0004' });
      expect(p.roles['ICD-MSG-0170']['FLIGHT-1']).toBe('S');
      expect(JSON.stringify(p.roles)).not.toContain('FCC-A');
    }
  });
  it('are asked when both give it another name', () => {
    const base = clean();
    const { conflicts } = mergeProjects(base, rename(base, 'devices', 'FCC-A', 'X1'), rename(base, 'devices', 'FCC-A', 'X2'));
    expect(conflicts).toMatchObject([{ path: ['devices', 'ICD-DEV-0004', 'name'], base: 'FCC-A', local: 'X1', disk: 'X2' }]);
  });
});

describe('on the screens', () => {
  it('Devices renames in one Undo step, stays on the device, and says so', () => {
    const p = clean();
    open('#/devices/FCC-A', p);
    press('Rename FCC-A');
    const form = screen.getByRole('form', { name: 'Rename FCC-A' });
    const box = within(form).getByRole('textbox');
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: 'fcc-b' } });
    fireEvent.submit(form);
    expect(within(form).getByRole('alert').textContent).toMatch(/FCC-B already exists/);
    expect(store.edits).toBe(0);
    fireEvent.change(box, { target: { value: 'FLIGHT-1' } });
    fireEvent.submit(form);
    expect(store.edits).toBe(1);
    expect(screen.getByText('Renamed FCC-A to FLIGHT-1.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Rename FLIGHT-1' })).toBeTruthy();
    expect(screen.getByText(/IDs of requirements call it FCC-A/)).toBeTruthy();
    act(() => store.undo());
    expect(screen.getByRole('button', { name: 'Rename FCC-A' })).toBeTruthy();
    expect(store.project).toBe(p);
  });
  it.each([['#/buses/CAN-A', 'Rename bus', 'CAN-A'], ['#/discretes/DISC-J4', 'Rename link DISC-J4', 'DISC-J4'], ['#/analog/ANA-SPL', 'Rename link ANA-SPL', 'ANA-SPL']])('%s renames too', (hash, button, name) => {
    open(hash, clean());
    press(button);
    const form = screen.getByRole('form', { name: `Rename ${name}` });
    fireEvent.change(within(form).getByRole('textbox'), { target: { value: 'RENAMED' } });
    fireEvent.submit(form);
    expect(store.edits).toBe(1);
    expect(screen.getByText(`Renamed ${name} to RENAMED.`)).toBeTruthy();
    expect(screen.queryByText(/not a bus|is not a discrete|is not an analog/)).toBeNull();
    expect(store.project.buses.filter((b) => b.name === 'RENAMED')).toHaveLength(1);
  });
  it('shows the new name on every screen, and nowhere an ID in place of a name', () => {
    const p = both(clean());
    for (const { id } of SCREENS) {
      const { container } = open(`#/${id}`, p);
      // Requirement IDs keep the code. Changes and Baselines show what was before, and the ID of what changed.
      const text = (container.textContent ?? '').replace(/(HLR|LLR)-\d+-[A-Z0-9.-]+/g, '');
      if (id !== 'changes' && id !== 'baselines' && id !== 'devices' && id !== 'buses' && id !== 'philosophy') expect(text.match(/.{0,30}\b(FCC-A|CAN-A)\b.{0,20}/)?.[0], id).toBeUndefined();
      if (id !== 'changes' && id !== 'devices' && id !== 'baselines') expect(text.match(/.{0,30}ICD-DEV-\d+.{0,20}/)?.[0], id).toBeUndefined();
      cleanup();
    }
  });
  it('Changes lists one item for each, and says what happens to generated code', () => {
    open('#/changes', rename(clean(), 'buses', 'CAN-A', 'BUS-ONE'));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Review 1 changed item');
    expect(screen.getByText(/CAN-A is now called BUS-ONE.*generated code/)).toBeTruthy();
  });
});

describe('addresses', () => {
  it('that hold an earlier name or an ID open what it is called now', () => {
    const p = reload(commit(both(clean())));
    for (const ref of ['FCC-A', 'ICD-DEV-0004', 'FLIGHT-1']) expect(currentName(p, 'devices', ref)).toBe('FLIGHT-1');
    for (const ref of ['CAN-A', 'ICD-BUS-0001', 'BUS-ONE']) expect(currentName(p, 'buses', ref)).toBe('BUS-ONE');
    open('#/devices/FCC-A', p);
    expect(screen.getByRole('button', { name: 'Rename FLIGHT-1' })).toBeTruthy();
    go('#/buses/CAN-A');
    expect(screen.getByRole('heading', { name: 'BUS-ONE · settings' })).toBeTruthy();
    go('#/software/FCC-A~ICD-SIG-0611');
    expect(document.querySelector('tr.selected')?.getAttribute('data-signal')).toBe('ICD-SIG-0611');
    go('#/topology/CAN-A');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(historyOf(p, 'fcc-a').map((h) => h.rev)).toContain('r119');
  });
  it('mean what has the name today, and are never guessed', () => {
    const swapped = rename(rename(clean(), 'devices', 'FCC-A', 'FLIGHT-1'), 'devices', 'FCC-B', 'FCC-A');
    expect(currentName(swapped, 'devices', 'FCC-A')).toBe('FCC-A');
    expect(swapped.devices.find((d) => d.id === 'FCC-A')!.uid).toBe('ICD-DEV-0005');
    expect(currentName(swapped, 'devices', 'NOBODY')).toBe('NOBODY');
  });
  it('that lead nowhere say what is missing, on each screen that goes by one', () => {
    for (const s of ['devices', 'buses', 'software', 'connectors', 'topology', 'discretes', 'analog', 'code']) {
      const { container } = open(`#/${s}/NOBODY`, clean());
      expect(container.textContent, s).toMatch(/NOBODY is not /);
      cleanup();
    }
  });
});

describe('two people who each add one', () => {
  const add = (p: Project, name: string): Project => {
    const made = { id: name, title: name, ports: [{ name: 'P1', bus: 'CAN-A' }], diagram: { x: 0, y: 0 } };
    return named(stored({ ...p, devices: [...p.devices, made], roles: { ...p.roles, 'ICD-MSG-0170': { ...p.roles['ICD-MSG-0170'], [name]: 'S' } } }));
  };
  const base = clean();
  it('keep both devices, each with its own references, when both got the same ID', () => {
    const [mine, theirs] = [add(base, 'MINE'), add(base, 'THEIRS')];
    expect(mine.devices.at(-1)!.uid).toBe(theirs.devices.at(-1)!.uid);
    for (const [a, b] of [[mine, theirs], [commit(mine), theirs], [mine, commit(theirs)], [commit(mine), commit(theirs)]]) {
      const { merged, conflicts } = mergeProjects(base, a, b);
      expect(conflicts).toEqual([]);
      const p = reload(merged);
      expect(p.devices.slice(-2).map((d) => [d.id, d.uid]).sort()).toEqual([['MINE', 'ICD-DEV-100000'], ['THEIRS', 'ICD-DEV-0008']]);
      expect(p.roles['ICD-MSG-0170']).toMatchObject({ MINE: 'S', THEIRS: 'S' });
      expect(runChecks(p).findings.filter((f) => f.id.startsWith('history'))).toEqual([]);
    }
  });
  it('are asked about values, not about IDs, when both made the same device', () => {
    const { conflicts } = mergeProjects(base, add(add(base, 'OTHER'), 'SAME'), add(base, 'SAME'));
    expect(conflicts).toEqual([]);
    const { merged } = mergeProjects(base, add(add(base, 'OTHER'), 'SAME'), add(base, 'SAME'));
    expect(named(merged).devices.slice(-2).map((d) => [d.id, d.uid]).sort()).toEqual([['OTHER', 'ICD-DEV-100000'], ['SAME', 'ICD-DEV-0008']]);
  });
});
