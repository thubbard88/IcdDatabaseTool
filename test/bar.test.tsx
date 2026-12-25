import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sidebarTree, type Node } from '../src/extension/sidebarTree';
import { Shell } from '../src/webview/App';
import { sortFindings, tally } from '../src/webview/lib/dispositions';
import { LAYERS } from '../src/webview/lib/philosophy';
import { GROUPS, SCREENS } from '../src/webview/lib/screens';
import { checksOf, healthNow } from '../src/webview/lib/shared';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import { openScreen } from './bar';

const open = (hash: string) => { window.location.hash = hash; render(<ProjectProvider initial={sampleProject()}><Shell /></ProjectProvider>); };
const nav = (name: string) => within(screen.getByRole('navigation', { name }));
const links = (name: string) => nav(name).getAllByRole('link').map((x) => x.textContent);
const heading = () => screen.getAllByRole('heading', { level: 1 })[0].textContent;
const namesOf = (g: (typeof GROUPS)[number]) => [...g.screens, ...(g.parts ?? [])].map((x) => x.label);

describe('the one list of screens', () => {
  it('is the six workspaces, each with its screens', () => {
    expect(GROUPS.map((g) => [g.label, namesOf(g)])).toEqual([
      ['Descriptions', ['LRU descriptions', 'LRU types', 'Interfaces']],
      ['Aircraft', ['Installed LRUs', 'Connections', 'Discretes', 'Analog I/O', 'Topology']],
      ['Catalogue', ['Signals', 'Messages', 'Routing']],
      ['Analysis', ['End to end', 'Health', 'Checks', 'Timing']],
      ['Software', ['Signal bindings', 'Requirements', 'Code']],
      ['Release', ['Changes', 'Baselines']],
    ]);
  });

  it('holds every screen once', () => {
    expect(new Set(SCREENS.map((s) => s.id)).size).toBe(20);
    expect(SCREENS).toHaveLength(20);
  });

  it('gives the bar its groups, order and names', () => {
    open('#/signals');
    expect(links('Groups of screens')).toEqual(GROUPS.map((g) => g.label));
    for (const g of GROUPS) {
      fireEvent.click(nav('Groups of screens').getByRole('link', { name: g.label }));
      expect(links('Screens')).toEqual(namesOf(g));
    }
  });

  it('gives the side bar the same', () => {
    const kids = (n: Node) => n.children?.() ?? [];
    const [about, ...groups] = kids(sidebarTree(sampleProject()).find((n) => n.id === 'screens')!);
    expect(about.open).toEqual({ screen: 'philosophy' });
    expect(groups.map((g) => [g.label, kids(g).map((n) => n.label)])).toEqual(GROUPS.map((g) => [g.label, namesOf(g)]));
    expect(groups.flatMap((g, i) => kids(g).slice(0, GROUPS[i].screens.length)).map((n) => n.open!.screen)).toEqual(SCREENS.slice(1).map((s) => s.id).filter((id) => id !== 'connectors'));
  });

  it('gives Philosophy the same, by layer', () => {
    const inGroups = (...ids: string[]) => GROUPS.filter((g) => ids.includes(g.id)).flatMap((g) => g.screens.map((s) => s.id));
    expect(LAYERS.flatMap((l) => l.screens)).toEqual([...inGroups('catalogue'), ...inGroups('aircraft'), ...inGroups('software')]);
  });

  it('is what the README says', () => {
    const rows = [...readFileSync('README.md', 'utf8').matchAll(/^\| \*\*([\w ]+)\*\* \| ([^|]+) \| [^|]+ \|$/gm)].filter(([, name]) => GROUPS.some((g) => g.label === name)).map(([, name, screens]) => [name, screens.split(', ')]);
    expect(rows).toEqual(GROUPS.map((g) => [g.label, namesOf(g)]));
  });
});

describe('the bar', () => {
  it('opens in each group the screen that was last used there', () => {
    open('#/signals');
    openScreen('Connections');
    openScreen('Routing');
    fireEvent.click(nav('Groups of screens').getByRole('link', { name: 'Aircraft' }));
    expect(nav('Screens').getByRole('link', { current: 'page' }).textContent).toBe('Connections');
    fireEvent.click(nav('Groups of screens').getByRole('link', { name: 'Catalogue' }));
    expect(nav('Screens').getByRole('link', { current: 'page' }).textContent).toBe('Routing');
  });

  it('says how much is wrong, whatever group is open', () => {
    const p = sampleProject();
    const { errors, warnings } = tally(sortFindings(checksOf(p), p.dispositions));
    const failed = healthNow(p).rows.reduce((n, r) => n + r.counts.Failed, 0);
    expect(errors && warnings && failed).toBeTruthy();
    for (const hash of ['#/philosophy', '#/signals', '#/connectors', '#/checks', '#/code', '#/baselines']) {
      open(hash);
      const counts = within(screen.getByRole('group', { name: 'Open problems' }));
      expect(counts.getByRole('link', { name: `Checks: ${errors} open errors, ${warnings} open warnings` }).textContent).toContain(`${errors} errors`);
      expect(counts.getByRole('link', { name: `Health: ${failed} failed` })).toBeTruthy();
      cleanup();
    }
  });

  it('leads to Interfaces and LRU types by name', () => {
    open('#/buses');
    fireEvent.click(nav('Groups of screens').getByRole('link', { name: 'Descriptions' }));
    fireEvent.click(nav('Screens').getByRole('link', { name: 'LRU types' }));
    expect(nav('Screens').getByRole('link', { current: 'page' }).textContent).toBe('LRU types');
    expect(screen.getByRole('button', { name: 'LRU types' }).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(nav('Screens').getByRole('link', { name: 'Interfaces' }));
    expect(nav('Screens').getByRole('link', { current: 'page' }).textContent).toBe('Interfaces');
    expect(screen.getByRole('button', { name: 'Interfaces' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('begins with a link past the bars, which leaves the address alone', () => {
    open('#/signals');
    const first = document.querySelector<HTMLElement>('a, button, input')!;
    expect(first.textContent).toBe('Skip to content');
    fireEvent.click(first);
    expect(document.activeElement!.contains(screen.getByRole('main'))).toBe(true);
    expect(window.location.hash).toBe('#/signals');
  });
});

describe('the search box in the bar', () => {
  const box = () => screen.getByRole('combobox', { name: 'Find anything' }) as HTMLInputElement;
  const type = (value: string) => fireEvent.change(box(), { target: { value } });
  const press = (key: string) => fireEvent.keyDown(box(), { key });
  const found = () => within(screen.getByRole('listbox', { name: 'Found', hidden: true }));
  const options = () => found().queryAllByRole('option').map((x) => x.firstElementChild!.textContent);

  it.each([['mach', '[Mach]', '#/signals/ICD-SIG-0613'], ['FCC-A', 'FCC-A', '#/devices/FCC-A'], ['adc_in.cas_kt', 'adc_in.cas_kt', '#/software']])('finds %s from any screen, and Enter opens it', (text, first, hash) => {
    open('#/baselines');
    type(text);
    expect(options()[0]).toBe(first);
    press('Enter');
    expect(window.location.hash).toMatch(new RegExp(`^${hash}`));
    expect(box().value).toBe('');
    expect(options()).toEqual([]);
  });

  it('goes through what was found with the arrows', () => {
    open('#/signals');
    type('ad');
    const second = options()[1];
    press('ArrowDown');
    const on = found().getByRole('option', { selected: true });
    expect(on.firstElementChild!.textContent).toBe(second);
    expect(box().getAttribute('aria-activedescendant')).toBe(on.id);
    press('ArrowUp');
    press('ArrowUp');
    expect(found().getAllByRole('option').at(-1)!.getAttribute('aria-selected')).toBe('true');
    press('Escape');
    expect(options()).toEqual([]);
    expect(box().value).toBe('ad');
  });

  it('says when nothing matches', () => {
    open('#/signals');
    type('nothing like this');
    expect(screen.getByText(/^Nothing matches “nothing like this”/).getAttribute('role')).toBe('status');
    press('Enter');
    expect(window.location.hash).toBe('#/signals');
  });

  it('moves the focus to the page that was opened', async () => {
    open('#/baselines');
    act(() => box().focus());
    type('mach');
    press('Enter');
    await waitFor(() => expect(document.activeElement).not.toBe(box()));
    expect(document.activeElement!.closest('.work')).toBeTruthy();
    expect(heading()).toContain('Mach');
  });
});
