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

describe('the list Installed LRUs', () => {
  it('says which revision of its description each LRU has, and names the hardware revision as such (#381)', () => {
    const p = opened(installed());
    render(<ProjectProvider initial={p}><Devices target={undefined} /></ProjectProvider>);
    const text = within(table('LRUs')).getByRole('row', { name: /ADAHRS-L/ }).textContent;
    expect(text).toContain('ADAHRS interface 1.0');
    expect(text).toContain('ADAHRS, hardware revision A');
  });
});

describe('the page of an installed LRU', () => {
  it('names the pinned revision and who shares it, with no badge', () => {
    open(opened(installed()), 'ADAHRS-L');
    expect(screen.getByText('Step 2 of 4')).toBeTruthy();
    const text = document.body.textContent!;
    expect(text).toContain('Installed LRU of ADAHRS interface, revision 1.0');
    expect(text).toContain('ADAHRS-C and ADAHRS-R share this revision.');
    expect(screen.getByRole('link', { name: 'View description' }).getAttribute('href')).toMatch(/^#\/descriptions\?interface=.*&revision=/);
    // Nothing is marked as usual: one line says what the mark means, and no column or field has a badge.
    expect(text).toContain('Under Sends, a value marked set here is of this LRU alone. The others come from the description.');
    for (const t of ['Interfaces of ADAHRS-L', 'Sends']) expect(within(table(t)).getAllByRole('columnheader').map((x) => x.textContent).join(' ')).not.toMatch(/Inherited|Installation only/);
    expect(document.body.textContent).not.toMatch(/Configurable here|Installation only/);
  });

  it('has the inherited labels in one line, and says the pin once', () => {
    open(opened(installed()), 'ADAHRS-L');
    expect(within(table('Sends')).getByRole('row', { name: /AirData/ }).textContent).toContain('0206, 0203, 0205, 0213, 0270');
    expect(document.body.textContent).not.toMatch(/· inherited/);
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
    expect(row()).toContain('For label 20625 Hz set here Use specified 50 Hz');
    expect(row()).toContain('For label 203, label 205, label 213 and label 27050 Hz');

    press(`Use specified 50 Hz for ${frame}`);
    expect(sentBy(design, 'ADAHRS-L')[0].frames[0]).not.toHaveProperty('rateHz');
    expect(design).toEqual(before);
    expect(row()).toContain('50 Hz');
    expect(row()).not.toContain('set here');
    expect(row()).not.toContain('For label');
  });

  it('offers no rate where the description does not permit one', () => {
    const p = installed();
    const d = designOfStored(keptToShow(opened(p)));
    expect(d.interfaces[0].revisions[0].outputs[0].configurable).toContain('rate');
    for (const x of [...p.records!.interfaces]) for (const o of x.revisions.flatMap((r) => r.outputs)) o.configurable = [];
    open(opened(p), 'ADAHRS-L');
    expect(within(table('Sends')).queryByRole('button', { name: /^Set values/ })).toBeNull();
  });

  it('of a project without descriptions keeps what it had, with no word of one', () => {
    open(sampleProject(), 'ADC-1');
    expect(screen.getByText('Step 2 of 4')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'View description' })).toBeNull();
    expect(document.body.textContent).not.toContain('set here');
    expect(screen.getByRole('heading', { name: 'Messages' })).toBeTruthy();
  });
});
