import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { currentRoute, navigate, parseHash } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { named } from '../src/storage/names';
import { designOfStored, kept, opened } from '../src/storage/records';
import { releaseAll } from '../src/webview/lib/instances/revisions';
import { ADAHRS, described, installed } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/* Needs, revisions, and what the parts "LRU types" and "Interfaces" of the screen devices could do (#313). */

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const saved = (p: Project) => named(fromFiles(toFiles(p)));
const show = (p: Project, ...to: Parameters<typeof navigate>) => { act(() => navigate(...to)); return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
const open = (p: Project, tab: string) => show(p, 'descriptions', undefined, { type: ADAHRS, tab });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const set = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const design = () => designOfStored(kept(store.project));
const interfaceOf = (p: Project) => designOfStored(kept(p)).interfaces.find((x) => x.revisions.some((r) => r.typeIds.includes(ADAHRS)))!;
const inputs = () => interfaceOf(store.project).revisions.at(-1)!.inputs;
const section = () => screen.getByRole('group', { name: 'Section' });
const title = () => screen.getByRole('heading', { level: 1 }).textContent;

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('what an LRU needs', () => {
  it('is added, changed and removed before anything sends it, and comes back after save and reopen', () => {
    open(described(), 'needs');
    const before = inputs().length;
    press('Add an input');
    press('Choose a message that is described already');
    press('Add the input');
    expect(screen.getByRole('alert').textContent).toContain('Give the input a name.');
    set(/^Name of input/, 'Gear position');
    press('Add the input');
    expect(inputs()).toHaveLength(before + 1);
    expect(inputs().at(-1)).toMatchObject({ name: 'Gear position', required: true, accepts: [], ports: [] });
    expect(designOfStored(kept(saved(store.project))).interfaces).toEqual(design().interfaces);
    press('Edit input Gear position');
    const form = screen.getByRole('form', { name: 'Edit an input' });
    fireEvent.click(within(form).getByRole('checkbox', { name: 'Required' }));
    const port = within(form).getAllByRole('checkbox')[1];
    fireEvent.click(port);
    press('Change the input');
    expect(inputs().at(-1)!.required).toBe(false);
    expect(inputs().at(-1)!.ports).toHaveLength(1);
    const row = within(screen.getByRole('table', { name: 'Needs' })).getByText('Gear position').closest('tr')!;
    expect(row.textContent).toMatch(/Optional.*No message chosen yet/);
    // A click takes the focus in a browser, which ends the run of keystrokes that is one step of Undo.
    (document.activeElement as HTMLElement).blur();
    press('Remove input Gear position');
    expect(inputs()).toHaveLength(before);
    act(() => store.undo());
    expect(inputs().map((x) => x.name)).toContain('Gear position');
  });

  it('shows what a change reaches before it is applied, where LRUs are installed', () => {
    const p = installed();
    const r = interfaceOf(p).revisions.at(-1)!;
    open(p, 'needs');
    expect(r.state).toBe('working');
    const before = store.project;
    press('Add an input');
    press('Choose a message that is described already');
    set(/^Name of input/, 'Another');
    press('Add the input');
    expect(store.project).toBe(before);
    press(/^Change( all \d+)?$/);
    expect(inputs().at(-1)!.name).toBe('Another');
  });
});

describe('a released revision', () => {
  it('keeps its inputs, and says why', () => {
    const p = described();
    const d = designOfStored(kept(p));
    const own = interfaceOf(p).revisions.at(-1)!;
    const done = releaseAll(d, [...new Set([...own.outputs.map((o) => o.definition), ...own.inputs.flatMap((i) => i.accepts), own.id])], 'A. Reviewer', '2026-12-25');
    expect(done.problems).toEqual([]);
    open(named(opened({ ...kept(p), ...done.design })), 'needs');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add an input' }).disabled).toBe(true);
    expect(document.getElementById('desc-needs-released')!.textContent).toContain('released');
    expect(screen.queryByRole('button', { name: /^Edit input/ })).toBeNull();
  });
});

describe('the sections', () => {
  it('keep a form that is open, and return each to where it was scrolled', () => {
    open(described(), 'needs');
    press('Add an input');
    press('Choose a message that is described already');
    set(/^Name of input/, 'Half typed');
    const scroll = vi.mocked(window.scrollTo);
    Object.defineProperty(window, 'scrollY', { value: 340, configurable: true });
    fireEvent.click(within(section()).getByRole('button', { name: /^Sends/ }));
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(within(section()).getByRole('button', { name: /^Needs/ }));
    expect(screen.getByLabelText<HTMLInputElement>(/^Name of input/).value).toBe('Half typed');
    expect(scroll).toHaveBeenLastCalledWith(0, 340);
    // Another description would drop it, so that is asked.
    fireEvent.click(within(screen.getByRole('navigation', { name: 'LRU descriptions' })).getAllByRole('button')[1]);
    expect(screen.getByRole('alertdialog')).toBeTruthy();
  });

  it('say what comes next where every definition is complete', () => {
    open(described(), 'overview');
    expect(screen.getByText('Next: install and connect.')).toBeTruthy();
    press('Install it and connect its ports');
    expect(currentRoute().screen).toBe('devices');
  });
});

describe('the addresses of LRU types and Interfaces', () => {
  const at = (hash: string) => { const { screen: s, target } = parseHash(hash); return [s, target]; };

  it('lead to the description', () => {
    expect(at('#/devices?show=types')).toEqual(['descriptions', { show: 'types' }]);
    expect(at('#/devices?show=interfaces')).toEqual(['descriptions', { show: 'interfaces' }]);
    expect(at(`#/devices?type=${ADAHRS}`)).toEqual(['descriptions', { type: ADAHRS }]);
    expect(at('#/devices?interface=a&revision=b')).toEqual(['descriptions', { interface: 'a', revision: 'b' }]);
    // The page of one LRU stays.
    expect(at(`#/devices/FCC?type=${ADAHRS}`)[0]).toBe('devices');
    expect(at('#/devices?device=x')[0]).toBe('devices');
  });

  it('open the matching section', () => {
    const p = described();
    const own = interfaceOf(p);
    show(p, 'devices', undefined, { type: ADAHRS });
    expect(screen.getByRole('table', { name: 'Physical ports' })).toBeTruthy();
    act(() => navigate('devices', undefined, { interface: own.id, revision: own.revisions[0].id }));
    expect(screen.getByRole('heading', { name: 'Revisions', level: 2 })).toBeTruthy();
    expect(screen.getByRole('table', { name: `Outputs of ${own.revisions[0].label}` })).toBeTruthy();
    expect(title()).toContain('LRU description');
    act(() => navigate('devices', undefined, { show: 'interfaces' }));
    expect(screen.getByRole('heading', { name: 'Revisions', level: 2 })).toBeTruthy();
    act(() => navigate('devices', undefined, { show: 'types' }));
    expect(screen.getByRole('table', { name: 'Physical ports' })).toBeTruthy();
  });

  it('are offered no longer on the installed LRUs, which link to the descriptions', () => {
    show(described(), 'devices');
    expect(screen.queryByRole('button', { name: 'LRU types' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Interfaces' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Combine LRUs' })).toBeTruthy();
    fireEvent.click(within(screen.getByRole('main')).getByRole('link', { name: 'LRU descriptions' }));
    expect(currentRoute().screen).toBe('descriptions');
  });
});
