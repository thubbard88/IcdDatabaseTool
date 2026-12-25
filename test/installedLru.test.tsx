import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { designOfStored, keptToShow } from '../src/storage/records';
import { named } from '../src/storage/names';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import { messageOf } from '../src/webview/lib/instances/values';
import { sampleProject } from '../src/webview/model/sample';
import { useInstances } from '../src/webview/model/instances';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { Devices } from '../src/webview/screens/Devices';
import { installed } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/* The page of one installed LRU (issue 314): the pinned revision, who owns each field, and Unconnected. */

afterEach(() => { cleanup(); window.location.hash = ''; });

let design: InstanceDesign;
function Watch() {
  design = useInstances().design;
  return null;
}
const opened = (p: Project) => named(fromFiles(toFiles(p)));
function open(p: Project, name: string) {
  const device = p.devices.find((d) => d.id === name)!;
  return render(<ProjectProvider initial={p}><Watch /><Devices param={device.uid ?? name} target={undefined} /></ProjectProvider>);
}
const table = (name: string) => screen.getByRole('table', { name });
const press = (name: string | RegExp) => act(() => { fireEvent.click(screen.getByRole('button', { name })); });
const sentBy = (d: InstanceDesign, name: string) => {
  const id = d.devices.find((x) => x.name === name)!.id;
  return d.realizations.filter((r) => messageOf(d, r.messageId)?.publisher === id);
};

describe('the page of an installed LRU', () => {
  it('names the pinned revision, who shares it, and who owns each field', () => {
    open(opened(installed()), 'ADAHRS-L');
    expect(screen.getByText('Step 2 of 4')).toBeTruthy();
    const text = document.body.textContent!;
    expect(text).toContain('Installed LRU of ADAHRS interface, revision 1.0');
    expect(text).toContain('ADAHRS-C and ADAHRS-R share this revision.');
    expect(screen.getByRole('link', { name: 'View description' }).getAttribute('href')).toMatch(/^#\/descriptions\?interface=.*&revision=/);
    const head = (t: string) => within(table(t)).getAllByRole('columnheader').map((x) => x.textContent);
    expect(head('Interfaces of ADAHRS-L')).toEqual(expect.arrayContaining(['PortInherited', 'Protocol, direction, ratesInherited', 'ConnectorInstallation only']));
    expect(head('Interfaces of ADAHRS-L')).toContain('Wired toInstallation only');
    expect(head('Sends')).toEqual(expect.arrayContaining(['MessageInherited', 'PackingInherited', 'PortInstallation only', 'BusInstallation only']));
    expect(within(table('Sends')).getAllByText('Configurable here').length).toBe(2);
  });

  it('marks Supplier and Hardware part by what the LRU type states', () => {
    const owner = (label: RegExp) => screen.getByText(label, { selector: '.field > span' }).parentElement!.querySelector('.owner')!.textContent;
    open(opened(installed()), 'ADAHRS-L');
    // Its type states a manufacturer and a part number.
    expect(owner(/^Supplier, from the LRU type$/)).toBe('Inherited');
    expect(owner(/^Hardware part, from the LRU type$/)).toBe('Inherited');
    for (const l of [/^Name$/, /^Title$/, /^Software part$/]) expect(owner(l)).toBe('Installation only');
    cleanup();
    // The type of the FCC states no manufacturer, so the supplier is entered on the LRU.
    open(opened(installed()), 'FCC-A');
    expect(owner(/^Supplier$/)).toBe('Installation only');
    expect(owner(/^Hardware part, from the LRU type$/)).toBe('Inherited');
  });

  it('has the inherited labels in one line, and says the pin once', () => {
    open(opened(installed()), 'ADAHRS-L');
    expect(within(table('Sends')).getByRole('row', { name: /AirData/ }).textContent).toContain('0206, 0203, 0205, 0213, 0270 · inherited Specified');
    expect(document.body.textContent!.match(/ADAHRS-C and ADAHRS-R share/g)).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: 'Shared interface' })).toBeNull();
    expect(screen.queryByText(/has the interface/)).toBeNull();
    press('Take the description off ADAHRS-L');
    expect(document.activeElement!.textContent).toContain('has no description any more');
  });

  it('reads Unconnected on a port that is not wired, and on no other', () => {
    open(opened(installed()), 'ADAHRS-L');
    const row = (port: string) => within(table('Interfaces of ADAHRS-L')).getByRole('combobox', { name: `Bus for ${port}` }).closest('tr')!;
    for (const port of ['A429-TX2', 'CAN1']) expect(within(row(port).cells[5]).getByText('Unconnected'), port).toBeTruthy();
    expect(within(row('A429-TX1').cells[5]).getByText('Connected')).toBeTruthy();
    expect(row('A429-TX1').cells[5].textContent).not.toContain('Unconnected');
  });

  it('sets a rate on one of three, leaves the description and the others, and goes back to inherited with nothing left', () => {
    open(opened(installed()), 'ADAHRS-L');
    const before = structuredClone(design);
    const [mine] = sentBy(design, 'ADAHRS-L');
    const frame = mine.frames[0].id;
    press(/^Set values of/);
    fireEvent.change(screen.getAllByRole('textbox', { name: /^Rate \(Hz\)/ })[0], { target: { value: '25' } });
    press('Set for ADAHRS-L');
    expect(sentBy(design, 'ADAHRS-L')[0].frames[0].rateHz).toBe(25);
    expect(design.definitions).toEqual(before.definitions);
    expect(design.interfaces).toEqual(before.interfaces);
    for (const other of ['ADAHRS-C', 'ADAHRS-R']) expect(sentBy(design, other), other).toEqual(sentBy(before, other));
    const row = () => within(table('Sends')).getByRole('row', { name: /AirData/ }).textContent!;
    // Two rates are sent now, so each says which words it is of.
    expect(row()).toContain('For label 20625 Hz set here Configured50 Hz Specified');
    expect(row()).toContain('For label 203, label 205, label 213 and label 27050 Hz · inherited Specified');

    press(`Use 50 Hz for ${frame}`);
    expect(sentBy(design, 'ADAHRS-L')[0].frames[0]).not.toHaveProperty('rateHz');
    expect(design).toEqual(before);
    expect(row()).toContain('50 Hz · inherited Specified');
    expect(row()).not.toContain('For label');
  });

  it('offers no rate where the description does not permit one', () => {
    const p = installed();
    const d = designOfStored(keptToShow(opened(p)));
    expect(d.interfaces[0].revisions[0].outputs[0].configurable).toContain('rate');
    for (const x of [...p.records!.interfaces]) for (const o of x.revisions.flatMap((r) => r.outputs)) o.configurable = [];
    open(opened(p), 'ADAHRS-L');
    expect(within(table('Sends')).queryByRole('button', { name: /^Set values/ })).toBeNull();
    expect(within(table('Sends')).queryByText('Configurable here')).toBeNull();
    expect(within(table('Sends')).getAllByText('Inherited').length).toBe(4);
  });

  it('of a project without descriptions keeps what it had, with nothing marked as inherited', () => {
    open(sampleProject(), 'ADC-1');
    expect(screen.getByText('Step 2 of 4')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'View description' })).toBeNull();
    expect(screen.queryByText('Inherited')).toBeNull();
    expect(screen.queryByText('Installation only')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Messages' })).toBeTruthy();
  });
});
