import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/core/stored/names';
import { Shell } from '../src/webview/App';
import { currentRoute, navigate } from '../src/webview/lib/router';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/core/model/types';
import { ADAHRS, CAS, described, installed } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/* The workspace Descriptions (#313). */

const saved = (p: Project) => named(fromFiles(toFiles(p)));
const show = (p: Project, ...to: Parameters<typeof navigate>) => { act(() => navigate(...to)); return render(<ProjectProvider initial={p}><Shell /></ProjectProvider>); };
const open = (p: Project, tab = 'overview') => show(p, 'descriptions', undefined, { type: ADAHRS, tab });
const main = () => within(screen.getByRole('main', { hidden: false }).querySelector<HTMLElement>('.desc-main')!);
const tile = (label: string) => [...document.querySelectorAll('.desc-tiles .stat')].find((x) => x.querySelector('.label')!.textContent === label)!.querySelector('.value')!.textContent;
const line = () => screen.getByLabelText('Progress').textContent;
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const table = (name: string) => screen.getByRole('table', { name });

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('a description with no aircraft', () => {
  it('shows complete after save and reopen, and names nothing that needs a bus', () => {
    open(saved(described()), 'sends');
    expect(tile('Part number')).toBe('AH-100');
    expect(tile('Times installed')).toBe('0');
    expect(line()).toContain('Sends 2, all complete');
    expect(within(table('Definition complete')).getAllByText('Complete')).toHaveLength(2);
    expect(document.body.textContent).not.toMatch(/ready to be subscribed/i);
    expect(screen.queryByLabelText(/bus|receiver/i)).toBeNull();
  });

  it('keeps the header in every section', () => {
    open(described());
    for (const section of [/^Physical ports/, /^Sends/, 'Overview']) {
      press(section);
      expect([tile('Part number'), tile('Manufacturer'), tile('Times installed')]).toEqual(['AH-100', 'Example Avionics', '0']);
    }
  });

  it('shows one section at a time, and leaves the others drawn', () => {
    open(described());
    const shown = () => ['Part', 'Physical ports', 'Sends'].filter((name) => screen.queryByRole('heading', { name, level: 2 }));
    expect(shown()).toEqual(['Part']);
    press(/^Sends/);
    expect(shown()).toEqual(['Sends']);
    // A rule of the style sheet for the class would show it again.
    for (const x of document.querySelectorAll('.desc-main [hidden]')) expect(x.getAttribute('class')).toBeNull();
    expect(document.querySelectorAll('.desc-main [hidden] h2').length).toBeGreaterThan(1);
  });

  it('lists each port with protocol, direction and speed', () => {
    open(described(), 'ports');
    const row = within(table('Physical ports')).getByText('A429-TX1').closest('tr')!;
    expect(row.textContent).toMatch(/ARINC 429Transmit100 kbit\/s/);
  });

  it('groups what is sent by port, then word or frame, then signal, with the required figures named by their columns', () => {
    open(described(), 'sends');
    expect(screen.getByRole('region', { name: 'Port A429-TX1' })).toBeTruthy();
    const words = within(screen.getByRole('region', { name: 'Port A429-TX1' })).getByRole('table', { name: 'Words of ARINC 429' });
    expect(words.textContent).toMatch(/206.*50 Hz.*\[Calibrated Airspeed\] bits 11–29/s);
    const signals = table('Signals of AirData');
    expect(within(signals).getAllByRole('columnheader').map((x) => x.textContent)).toEqual(expect.arrayContaining(['Required range', 'Required resolution', 'Required rate', 'Specified delay']));
    expect(within(signals).getByText('[Calibrated Airspeed]').closest('tr')!.textContent).toMatch(/0 to 512 kt.*0.0625 kt.*40 Hz.*50 ms/);
    expect(within(signals).getByText('[Mach]').closest('tr')!.textContent).toContain('no unit is stated');
  });

  it('gives the bit positions of a field once, whatever its note says of them', () => {
    open(described(), 'sends');
    const words = within(screen.getByRole('region', { name: 'Port A429-TX1' })).getByRole('table', { name: 'Words of ARINC 429' });
    expect(words.textContent).toContain('Label bits 1–8');
    expect(words.textContent).not.toContain('bits 0–7');
  });

  it('names what comes with the installed LRU once', () => {
    open(described());
    expect(main().getAllByText(/Wait for the bus, receivers and end-to-end delay/)).toHaveLength(1);
  });
});

describe('what is missing', () => {
  it('links to the box of a signal', () => {
    const p = described();
    const s = p.signals.find((x) => x.id === CAS)!;
    for (const q of [p.signals, p.committed.signals]) Object.assign(q.find((x) => x.id === CAS)!, { min: undefined, max: undefined, range: undefined });
    open(p, 'sends');
    expect(line()).toContain('Sends 2, 1 incomplete');
    fireEvent.click(within(table('Definition complete')).getByRole('link', { name: `${s.name} has no range` }));
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Minimum' }));
    // And back to the section the link was in.
    press('Back to the description');
    expect(currentRoute()).toMatchObject({ screen: 'descriptions', target: { type: ADAHRS, tab: 'sends' } });
    expect(screen.getByRole('heading', { name: 'Sends', level: 2 })).toBeTruthy();
  });

  it('opens the form of the definition at the ID of a frame', () => {
    const p = described();
    const frame = p.records!.definitions[0].revisions[0].encodings[1].frames[0];
    delete frame.address;
    // Where each LRU sets its own ID, the description is not asked for one.
    p.records!.interfaces[0].revisions[0].outputs.forEach((o) => { o.configurable = []; });
    open(p, 'sends');
    fireEvent.click(within(table('Definition complete')).getByRole('link', { name: /has no/ }));
    expect((document.activeElement as HTMLInputElement).value).toBe('');
    expect(document.activeElement!.closest('label')!.textContent).toMatch(/ID/);
  });

  it('names what has no box', () => {
    const p = described();
    const word = p.records!.definitions[0].revisions[0].encodings[0].frames[0];
    word.layout = undefined;
    open(p, 'sends');
    fireEvent.click(within(table('Definition complete')).getAllByRole('link', { name: /has no bits/ })[0]);
    expect(document.activeElement!.textContent).toMatch(/^Not stated in AirData 1.0: the bit positions.*no box for it/);
  });
});

describe('editing what there is', () => {
  it('keeps what is typed when the section changes', () => {
    open(described(), 'ports');
    press('Edit ports');
    fireEvent.change(screen.getByLabelText('Part number'), { target: { value: 'AH-200' } });
    press(/^Sends/);
    press(/^Physical ports/);
    expect((screen.getByLabelText('Part number') as HTMLInputElement).value).toBe('AH-200');
  });

  it('does not edit a released revision, and offers a new one', () => {
    const p = described();
    p.records!.interfaces[0].revisions[0].state = 'released';
    open(p);
    press('Change the specification, under Revisions');
    expect(screen.queryByRole('button', { name: /^Edit 1/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^New revision from/ })).toBeTruthy();
  });

  it('cannot delete a part that LRUs are of, and says why', () => {
    open(installed());
    expect((screen.getByRole('button', { name: 'Delete the part and ports' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/cannot be deleted while 3 LRUs are of it/)).toBeTruthy();
  });

  it('offers to say what a part without an interface sends', () => {
    const p = described();
    p.records!.interfaces = [];
    open(p);
    press('Say what it sends and needs');
    expect((screen.getByRole('textbox', { name: 'Name' }) as HTMLInputElement).value).toBe('ADAHRS');
    expect((screen.getByRole('checkbox', { name: /^ADAHRS/ }) as HTMLInputElement).checked).toBe(true);
  });
});
