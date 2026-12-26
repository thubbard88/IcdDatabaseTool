import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { placeIn } from '../src/extension/lastPlace';
import { Shell } from '../src/webview/App';
import { StepOf, type Step } from '../src/webview/components/workflow/StepOf';
import { parseHash } from '../src/webview/lib/router';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';

/* Issue 307, part 1: the six workspaces, the addresses of before, and the step label. */

const open = (hash: string, project = sampleProject()) => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  window.location.hash = hash;
  render(<ProjectProvider initial={project}><Shell /></ProjectProvider>);
};
const nav = (name: string) => within(screen.getByRole('navigation', { name }));
const at = () => [
  nav('Groups of screens').queryByRole('link', { current: true })?.textContent,
  nav('Screens').queryByRole('link', { current: 'page' })?.textContent,
];
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** Every screen as 0.0.28 addressed it, with the parameters and targets it takes, and where it is now. */
const OLD: [hash: string, workspace: string, name: string][] = [
  ['#/signals', 'Catalogue', 'Signals'],
  ['#/signals?show=unused', 'Catalogue', 'Signals'],
  ['#/signals/ICD-SIG-0611', 'Catalogue', 'Signals'],
  ['#/signals/add-signal?show=new', 'Catalogue', 'Signals'],
  ['#/messages', 'Catalogue', 'Messages'],
  ['#/messages/ICD-MSG-0142', 'Catalogue', 'Messages'],
  ['#/messages/add%3Amessage?show=new', 'Catalogue', 'Messages'],
  ['#/routing', 'Catalogue', 'Routing'],
  ['#/devices', 'Aircraft', 'Installed LRUs'],
  ['#/devices/FCC-A', 'Aircraft', 'Installed LRUs'],
  ['#/devices/FCC-A?port=CAN1', 'Aircraft', 'Installed LRUs'],
  ['#/devices/FCC-A%20CAN1', 'Aircraft', 'Installed LRUs'],
  ['#/devices/FCC-A?show=ports', 'Aircraft', 'Installed LRUs'],
  ['#/devices/FCC-A?show=published', 'Aircraft', 'Installed LRUs'],
  ['#/devices/FCC-A?receiver=FCC-A', 'Aircraft', 'Installed LRUs'],
  ['#/devices?device=FCC-A', 'Aircraft', 'Installed LRUs'],
  ['#/devices/add%3Alru?show=new', 'Aircraft', 'Installed LRUs'],
  ['#/devices/replace%3Alru?show=new&device=FCC-A', 'Aircraft', 'Installed LRUs'],
  ['#/devices/combine%3Alrus?show=new&device=FCC-A', 'Aircraft', 'Installed LRUs'],
  ['#/devices?show=types', 'Descriptions', 'LRU descriptions'],
  ['#/devices?type=ICD-LRU-0001', 'Descriptions', 'LRU descriptions'],
  ['#/devices?show=interfaces', 'Descriptions', 'LRU descriptions'],
  ['#/devices?interface=ICD-IFC-0001&revision=r1', 'Descriptions', 'LRU descriptions'],
  ['#/buses', 'Aircraft', 'Connections'],
  ['#/buses/CAN-A', 'Aircraft', 'Connections'],
  ['#/buses/add%3Abus?show=new', 'Aircraft', 'Connections'],
  ['#/buses/import%3Adbc?show=new', 'Aircraft', 'Connections'],
  ['#/connectors', 'Aircraft', 'Connections'],
  ['#/connectors/FCC-A', 'Aircraft', 'Connections'],
  ['#/discretes', 'Aircraft', 'Discretes'],
  ['#/analog', 'Aircraft', 'Analog I/O'],
  ['#/topology', 'Aircraft', 'Topology'],
  ['#/topology/ICD-MSG-0142?publisher=FCC-A', 'Aircraft', 'Topology'],
  ['#/health', 'Analysis', 'Health'],
  ['#/health?verdict=Failed', 'Analysis', 'Health'],
  ['#/checks', 'Analysis', 'Checks'],
  ['#/timing', 'Analysis', 'Timing'],
  ['#/timing?tab=sampling', 'Analysis', 'Timing'],
  ['#/timing?show=report', 'Analysis', 'Timing'],
  ['#/timing/fix%3Alatency?show=new&signal=ICD-SIG-0611', 'Analysis', 'Timing'],
  ['#/software', 'Software', 'Signal bindings'],
  ['#/software/FCC-A', 'Software', 'Signal bindings'],
  ['#/software/FCC-A~ICD-SIG-0611', 'Software', 'Signal bindings'],
  ['#/software?show=files', 'Software', 'Signal bindings'],
  ['#/requirements', 'Software', 'Requirements'],
  ['#/code', 'Software', 'Code'],
  ['#/code/CAN-A?show=simulation', 'Software', 'Code'],
  ['#/changes', 'Release', 'Changes'],
  ['#/baselines', 'Release', 'Baselines'],
  ['#/baselines/files', 'Release', 'Baselines'],
  ['#/baselines?show=compare', 'Release', 'Baselines'],
  ['#/baselines/prepare%3Arelease?show=new', 'Release', 'Baselines'],
  ['#/baselines/import%3Aspreadsheet?show=new', 'Release', 'Baselines'],
];

describe('the addresses of before', () => {
  it.each(OLD)('opens %s under %s, %s', (hash, workspace, name) => {
    // The parts LRU types and Interfaces of the screen devices are the workspace Descriptions now.
    expect(parseHash(hash).screen).toBe(workspace === 'Descriptions' ? 'descriptions' : hash.split(/[/?]/)[1]);
    open(hash);
    expect(at()).toEqual([workspace, name]);
  });

  it('opens Philosophy, which is in no workspace', () => {
    open('#/philosophy');
    expect(at()[0]).toBeUndefined();
    expect(within(screen.getByRole('banner')).getByRole('link', { name: 'Philosophy', current: 'page' })).toBeTruthy();
  });

  it.each(OLD)('keeps %s as the place where VS Code left the project', (hash) => {
    const { screen: id, param, target } = parseHash(hash);
    const kept = placeIn(sampleProject(), { screen: id, param, target });
    expect(kept?.screen).toBe(id);
    // A record that the sample has stays named. A guided workflow is no record: what is kept of one is its screen.
    if (target?.show !== 'new') expect(kept?.param === undefined).toBe(param === undefined);
  });
});

describe('the workspace Descriptions', () => {
  it('is what the workspace leads back to', () => {
    open('#/devices?show=interfaces');
    fireEvent.click(nav('Groups of screens').getByRole('link', { name: 'Catalogue' }));
    fireEvent.click(nav('Groups of screens').getByRole('link', { name: 'Descriptions' }));
    expect(at()).toEqual(['Descriptions', 'LRU descriptions']);
  });
});

describe('the focus after a link inside a page', () => {
  const follow = (link: HTMLElement) => { link.focus(); fireEvent.click(link); };
  const title = () => screen.getByRole('heading', { level: 1 });
  const onPage = (name: string) => within(document.getElementById('content')!).getAllByRole('link', { name })[0];

  it.each([
    ['#/devices', 'FCC-A'],
    ['#/devices/FCC-A', 'ADC-1'],
  ])('goes from %s by the link %s to the title of the new page', (hash, name) => {
    open(hash);
    follow(onPage(name));
    expect(document.activeElement).toBe(title());
  });

  it('goes to the row of the bus that the link names, with its settings under it', () => {
    open('#/devices/FCC-A');
    follow(onPage('CAN-A'));
    expect(document.activeElement?.textContent).toMatch(/^CAN-A/);
    expect(document.activeElement?.closest('tr')?.nextElementSibling?.textContent).toMatch(/^CAN-A · settings/);
  });

  it('stays on a link of the bars, which is still there', () => {
    open('#/signals');
    const link = nav('Screens').getByRole('link', { name: 'Routing' });
    follow(link);
    expect(document.activeElement).toBe(link);
  });

  it('is left alone on the page that opens first', () => {
    open('#/devices/FCC-A');
    expect(document.activeElement).toBe(document.body);
  });
});

it('gives Messages of an empty project a title', () => {
  open('#/messages', emptyProject());
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Messages');
});

it.each<[Step, string]>([[1, 'Describe the LRU'], [2, 'Install and connect'], [3, 'Subscribe'], [4, 'Analyse']])('says that step %i of 4 is %s', (step, name) => {
  render(<StepOf step={step} />);
  expect(document.body.textContent).toBe(`Step ${step} of 4 ${name}`);
});
