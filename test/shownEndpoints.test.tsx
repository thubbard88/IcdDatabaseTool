import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { named } from '../src/storage/names';
import { SaveBar } from '../src/webview/components/SaveBar';
import { addConfiguration, addTarget } from '../src/webview/lib/bindings/edit';
import { inView, rememberShown, rememberedShown, whereRuns, withShown } from '../src/webview/lib/bindings/shown';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { Devices } from '../src/webview/screens/Devices';
import { fromFiles, toFiles } from './present';

/* Several endpoints side by side on the page of an LRU, and choosing among many (issue 373, A5). */

let store: ReturnType<typeof useProject>;
function Watch() { store = useProject(); return null; }
beforeEach(() => { window.location.hash = ''; });
afterEach(cleanup);

const uid = (p: Project, name: string) => p.devices.find((d) => d.id === name)!.uid!;
/** The sample with SIL, HIL, Iron bird, Bench and a recorder. Desktop SIL runs ADC-1 as SIL; HIL full runs it as HIL; the iron bird has it as hardware. */
function many(): { p: Project; ids: Record<string, string> } {
  let p = named(fromFiles(toFiles(sampleProject())));
  const ids: Record<string, string> = { fsw: 'ICD-TGT-fsw' };
  for (const [key, name] of [['sil', 'SIL'], ['hil', 'HIL rig'], ['iron', 'Iron bird'], ['bench', 'Bench'], ['fti', 'Recorder']]) {
    const made = addTarget(p, { key, name, kind: key === 'fti' ? 'observer' : 'software', names: key === 'fti' ? 'target' : 'lru' });
    p = made.project!;
    ids[key] = made.id!;
  }
  const config = (name: string, lrus: Record<string, string>, fallback = 'hardware') => { p = addConfiguration(p, { name, default: fallback, lrus }).project!; };
  config('Desktop SIL', { [uid(p, 'ADC-1')]: ids.sil });
  config('HIL full', { [uid(p, 'ADC-1')]: ids.hil });
  config('Iron', { [uid(p, 'EICAS')]: ids.iron });
  return { p, ids };
}
const page = (p: Project, name = 'ADC-1') => render(<ProjectProvider initial={p}><Watch /><SaveBar /><Devices param={uid(p, name)} target={undefined} /></ProjectProvider>);
const panel = () => within(document.getElementById('lru-variables')!);
const button = (name: string | RegExp) => panel().getByRole('button', { name });
const press = (el: HTMLElement) => act(() => { el.focus(); fireEvent.click(el); });
const key = (k: string) => act(() => { fireEvent.keyDown(document.activeElement!, { key: k }); });
const tickOf = (name: string) => panel().getByRole('checkbox', { name: new RegExp(`^${name}`) }) as HTMLInputElement;
const chips = () => [...document.querySelectorAll('.ep-chip')].map((x) => x.firstChild!.textContent!.trim());
const heads = () => [...document.querySelectorAll('#lru-variables [data-head]')].map((x) => x.querySelector('.ep-of')!.textContent);
const menu = () => panel().queryByRole('group', { name: 'Choose endpoints' });
const open = () => press(button('Choose endpoints'));

describe('which endpoints are shown', () => {
  it('lets the last columns make room, and has what left first again once the new ones are gone', () => {
    const made = withShown(['a', 'b', 'c', 'd'], ['e']);
    expect([made.out, inView(made.chosen, ['a', 'b', 'c', 'd', 'e'])]).toEqual([['d'], ['a', 'b', 'c', 'e']]);
    expect(inView(made.chosen, ['a', 'b', 'c', 'd'])).toEqual(['d', 'a', 'b', 'c']);
    expect(withShown(['a'], ['b'])).toMatchObject({ out: [], left: [] });
    const six = withShown(['a', 'b'], ['1', '2', '3', '4', '5', '6']);
    expect([six.added, six.left, six.out]).toEqual([['1', '2', '3', '4'], ['5', '6'], ['a', 'b']]);
    expect(withShown(['a'], ['a']).added).toEqual([]);
  });

  it('is kept for each data folder', () => {
    rememberShown('one', ['a']);
    rememberShown('two', ['b']);
    rememberShown('one', ['c']);
    expect([rememberedShown('one'), rememberedShown('two'), rememberedShown('three')]).toEqual([['c'], ['b'], undefined]);
  });

  it('says where an endpoint runs an LRU', () => {
    const { p, ids } = many();
    const at = (t: string) => whereRuns(p, ids[t], uid(p, 'ADC-1'), 'ADC-1');
    expect(['sil', 'hil', 'iron', 'bench', 'fti'].map(at)).toEqual(['Runs ADC-1 in Desktop SIL', 'Runs ADC-1 in HIL full', 'ADC-1 is hardware there', 'Not run at ADC-1', 'Recorder']);
  });
});

describe('the menu Choose endpoints', () => {
  it('lists every endpoint with its count and where it runs, shows four at most, and changes nothing in the project', () => {
    const { p } = many();
    const view = page(p);
    open();
    expect(document.activeElement).toBe(panel().getByRole('searchbox', { name: 'Find an endpoint' }));
    const rows = within(menu()!).getAllByRole('listitem').map((x) => x.textContent);
    // Simulation is listed while it has names, as the sample has.
    expect(rows).toEqual([
      'Flight software in the ICDNoneNot run at ADC-1', 'Simulation in the ICDNoneNot run at ADC-1', 'SILNoneRuns ADC-1 in Desktop SIL', 'HIL rigNoneRuns ADC-1 in HIL full',
      'Iron birdNoneADC-1 is hardware there', 'BenchNoneNot run at ADC-1', 'RecorderNoneRecorder',
    ]);
    press(tickOf('HIL rig'));
    expect(menu()!.textContent).toContain('3 of 7 shown at ADC-1. Up to four fit side by side.');
    press(tickOf('Iron bird'));
    expect(menu()!.textContent).toContain('4 of 7 shown at ADC-1. Four fit side by side: untick one to show another.');
    expect(tickOf('Bench').getAttribute('aria-disabled')).toBe('true');
    press(tickOf('Bench'));
    expect(chips()).toEqual(['Flight software', 'SIL', 'HIL rig', 'Iron bird']);
    expect(heads()[1]).toBe('0 of 9 signals');
    expect(heads()[3]).toBe('ADC-1 is hardware there');
    expect(panel().getAllByRole('button', { name: /^No variable\. ADC-1 is hardware there, Iron bird for/ })).toHaveLength(9);
    expect(panel().queryByText(/^Iron bird: /)).toBeNull();
    press(tickOf('SIL'));
    press(tickOf('Bench'));
    expect(chips()).toEqual(['Flight software', 'HIL rig', 'Iron bird', 'Bench']);
    expect(store.dirty).toBe(false);
    expect(within(menu()!).getByRole('link', { name: 'Manage endpoints…' })).toBeTruthy();
    // Closed and opened again, the choice is as it was.
    view.unmount();
    page(p);
    expect(chips()).toEqual(['Flight software', 'HIL rig', 'Iron bird', 'Bench']);
  });

  it('works by keyboard: search, arrows, tick, Escape, and the focus back', () => {
    page(many().p);
    open();
    const search = panel().getByRole('searchbox');
    act(() => { fireEvent.change(search, { target: { value: 'i' } }); });
    expect(within(menu()!).getAllByRole('checkbox')).toHaveLength(6);
    key('ArrowDown');
    expect(document.activeElement).toBe(tickOf('Flight software'));
    key('ArrowDown');
    key('ArrowDown');
    key('ArrowDown');
    expect(document.activeElement).toBe(tickOf('HIL rig'));
    key('Enter');
    expect(chips()).toContain('HIL rig');
    key('End');
    key('ArrowUp');
    key('Home');
    key('ArrowUp');
    expect(document.activeElement).toBe(search);
    key('Escape');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(button('Choose endpoints'));
  });

  it('closes when the focus leaves it, and opens the form that adds endpoints from its foot, which gives the focus back', () => {
    page(many().p);
    open();
    act(() => { button('Fill many…').focus(); });
    expect(menu()).toBeNull();
    open();
    press(within(menu()!).getByRole('button', { name: '+ Add endpoint…' }));
    expect(menu()).toBeNull();
    const form = screen.getByRole('region', { name: 'Add software endpoints' });
    press(within(form).getByRole('button', { name: 'Close' }));
    expect(document.activeElement).toBe(button('Choose endpoints'));
  });

  it('shows what was added at once where four are shown, says what made room, and has it back after Undo', () => {
    page(many().p);
    open();
    press(tickOf('HIL rig'));
    press(tickOf('Bench'));
    key('Escape');
    press(button('+ Add endpoint…'));
    const form = within(screen.getByRole('region', { name: 'Add software endpoints' }));
    act(() => { fireEvent.change(form.getByLabelText('Or a name of your own'), { target: { value: 'Build B' } }); });
    press(form.getByRole('button', { name: 'Put on the list' }));
    press(form.getByRole('button', { name: 'Add 1 endpoint and show it' }));
    expect(chips()).toEqual(['Flight software', 'SIL', 'HIL rig', 'Build B']);
    expect(panel().getByText(/^Build B is shown now/).textContent).toBe('Build B is shown now. Four fit side by side, so Bench is not shown any more. No variable is lost. Choose endpoints shows others.');
    act(() => { store.undo(); });
    expect(chips()).toEqual(['Flight software', 'SIL', 'HIL rig', 'Bench']);
    expect(panel().queryByText(/is shown now/)).toBeNull();
  });
});
