import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { allTargets } from '../src/webview/lib/bindings/data';
import { endpointCounts } from '../src/webview/lib/bindings/counts';
import { addEndpoints } from '../src/webview/lib/bindings/endpoints';
import { designSum } from '../src/webview/lib/commits';
import { navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { fromFiles, toFiles } from './present';

let now: Project;
function Spy() {
  now = useProject().project;
  return null;
}
const sample = () => named(fromFiles(toFiles(sampleProject())));
const open = (p: Project = sample(), hash = '#/endpoints') => {
  window.location.hash = hash;
  return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>);
};
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const rows = () => within(screen.getByRole('table', { name: 'Software endpoints' })).getAllByRole('row').slice(1);
const row = (name: string) => rows().find((r) => within(r).queryByRole('link', { name }))!;
const cells = (name: string) => [...row(name).querySelectorAll('th, td')].map((x) => x.textContent);
const names = () => rows().map((r) => r.querySelector('a')!.textContent);
const own = () => allTargets(now).filter((t) => !['ICD-TGT-0001', 'ICD-TGT-0002'].includes(t.id));
beforeEach(() => { window.location.hash = ''; localStorage.clear(); sessionStorage.clear(); });
afterEach(cleanup);

describe('Software › Endpoints', () => {
  it('adds several at once, with the names of another, and one Undo takes all back', () => {
    const p = sample();
    open(p);
    click('+ Add endpoint…');
    for (const name of ['SIL', 'SIL, whole aircraft', 'HIL', 'Iron bird']) click(`+ ${name}`);
    expect((screen.getByLabelText('Key of new endpoint 2') as HTMLInputElement).value).toBe('sil_whole_aircraft');
    expect((screen.getByLabelText('How new endpoint 2 runs') as HTMLSelectElement).value).toBe('target');
    const from = screen.getByLabelText('Start new endpoint 1 from') as HTMLSelectElement;
    expect([...from.options].map((o) => o.textContent)).toEqual(['Empty', expect.stringMatching(/^The names of Flight software \(\d+ variables?\)$/), expect.stringMatching(/^The names of Simulation \(\d+ variables?\)$/)]);
    fireEvent.change(from, { target: { value: 'ICD-TGT-0001' } });
    expect(screen.getByText(/\d+ variables are copied\./)).toBeTruthy();
    expect(now.targets).toBeUndefined();
    click('Add 4 endpoints and show them');
    expect(own().map((t) => [t.name, t.key])).toEqual([['SIL', 'sil'], ['SIL, whole aircraft', 'sil_whole_aircraft'], ['HIL', 'hil'], ['Iron bird', 'iron_bird']]);
    expect(now.signalBindings!.length).toBeGreaterThan(4);
    expect(designSum(now)).toBe(designSum(p));
    expect(cells('SIL').join(' ')).toMatch(/beside the ICD.*Separate program in each LRU \d+ at \d+ LRUs? Not counted No configuration/);
    expect(screen.queryByRole('region', { name: 'Add software endpoints' })).toBeNull();
    click('Undo');
    expect(own()).toEqual([]);
    expect(now.signalBindings).toBeUndefined();
  });

  it('adds a suggested one in three clicks, and shows one that exists as there', () => {
    open();
    click('+ Add endpoint…');
    click('+ HIL');
    click('Add 1 endpoint and show it');
    expect(names()).toContain('HIL');
    click('+ Add endpoint…');
    expect((screen.getByRole('button', { name: /HIL is there/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('finds, orders, and counts what is open where a configuration runs it', () => {
    const made = addEndpoints(sample(), [{ name: 'SIL', key: 'sil', how: 'lru' }]);
    const sil = made.ids![0];
    const p: Project = { ...made.project!, configurations: [{ id: 'ICD-CFG-100000', name: 'Desktop SIL', default: sil, lrus: {} }] };
    open(p);
    const n = endpointCounts(p, sil, 'ICD-CFG-100000').totals.open;
    expect(n).toBeGreaterThan(0);
    expect(cells('SIL').slice(-3)).toEqual(['None', `${n} in Desktop SIL`, 'Desktop SIL']);
    fireEvent.change(screen.getByLabelText('Find an endpoint'), { target: { value: 'fsw' } });
    expect(names()).toEqual(['Flight software']);
    fireEvent.change(screen.getByLabelText('Find an endpoint'), { target: { value: '' } });
    click('Move SIL earlier');
    expect(names()).toEqual(['Flight software', 'SIL', 'Simulation']);
  });

  it('retires and restores without losing a variable, and deletes only an empty one', () => {
    const made = addEndpoints(sample(), [{ name: 'SIL', key: 'sil', how: 'lru', from: 'ICD-TGT-0001' }, { name: 'HIL', key: 'hil', how: 'target' }]);
    const [sil, hil] = made.ids!;
    const p = made.project!;
    const one: Project = { ...p, signalBindings: p.signalBindings!.slice(0, 1) };
    open(one);
    fireEvent.click(screen.getByRole('link', { name: 'SIL' }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('SIL');
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    const before = now.signalBindings;
    click('Details of SIL');
    click('Retire, keeps 1 variable');
    expect(now.targets!.find((t) => t.id === sil)!.retired).toBe(true);
    act(() => navigate('endpoints'));
    expect(cells('SIL').join(' ')).toContain('1, kept and hidden');
    fireEvent.click(screen.getByRole('link', { name: 'SIL' }));
    click('Restore');
    expect(now.signalBindings).toEqual(before);
    expect(now.targets!.find((t) => t.id === sil)!.retired).toBeUndefined();
    act(() => navigate('endpoints', hil));
    click('Details of HIL');
    click('Delete');
    expect(screen.getByRole('table', { name: 'Software endpoints' })).toBeTruthy();
    expect(now.targets!.map((t) => t.id)).toEqual([sil]);
  });

  it('says that an endpoint is not there, and has nothing to press for Flight software', () => {
    open(sample(), '#/endpoints/ICD-TGT-999999');
    expect(screen.getByText(/is not an endpoint in this project/)).toBeTruthy();
    act(() => navigate('endpoints', 'ICD-TGT-0001'));
    expect(screen.queryByRole('button', { name: /^Retire|^Delete/ })).toBeNull();
  });

  it('can be reached from Signal bindings', () => {
    open(sample(), '#/software/ADC-1');
    fireEvent.click(screen.getByRole('link', { name: 'Manage endpoints' }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Software endpoints');
  });
});
