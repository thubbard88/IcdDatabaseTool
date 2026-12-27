import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/core/stored/names';
import { designOfStored, kept } from '../src/core/stored/records';
import { Shell } from '../src/webview/App';
import { navigate } from '../src/webview/lib/router';
import { emptyProject } from '../src/core/model/empty';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { PortType, Project } from '../src/core/model/types';
import { described } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/* What a bought LRU expects to receive is entered before anybody sends it (issue #370, job J2). */

let store: ReturnType<typeof useProject>;
let steps: string[] = [];
function Spy() { store = useProject(); return null; }
const design = (p = store.project) => designOfStored(kept(p));
const show = (p: Project, ...to: Parameters<typeof navigate>) => { act(() => navigate(...to)); return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
/** Everything a person clicks or chooses is counted. What is typed is what only they can know. */
const press = (name: string | RegExp, within_: HTMLElement = document.body) => { steps.push(`press ${name}`); fireEvent.click(within(within_).getByRole('button', { name })); };
const form = () => screen.getByRole('form', { name: /^Enter what it expects on/ });
const type = (label: string | RegExp, value: string) => fireEvent.change(within(form()).getByLabelText(label), { target: { value } });

const part = (...ports: PortType[]): Project => ({ ...emptyProject(), deviceTypes: [{ id: 'ICD-LRU-0001', name: 'Radio altimeter', ports }] }) as Project;
const RX: PortType = { id: 'RX1', protocol: 'ARINC 429', direction: 'Receive' };
const CAN: PortType = { id: 'CAN1', protocol: 'CAN', direction: 'Bidirectional' };

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; steps = []; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const number = () => {
  type('Name of the new signal', 'Radio Height'); type('Type', 'float'); type('Unit, if it has one', 'ft'); type('Minimum', '0'); type('Maximum', '2500');
  type('Rate (Hz)', '20');
  type('Name of the new message', 'RadioHeight'); type('Name of the new subsystem', 'Radio');
};

describe('what an LRU expects', () => {
  it('is entered in one form, in 3 clicks, with no sender', () => {
    show(part({ id: 'TX1', protocol: 'ARINC 429', direction: 'Transmit' }, RX), 'descriptions', undefined, { type: 'ICD-LRU-0001', tab: 'overview' });
    press(/^Needs/);
    press('Add a need');
    expect((within(form()).getByLabelText('Port') as HTMLSelectElement).value).toBe('RX1');
    type('Label, octal', '164'); type('SDI, bits 9–10', '01 = this unit'); type('First data bit', '13'); type('Scale, per count', '0.125');
    number();
    expect(within(form()).getByRole('region', { name: 'What will be created' }).textContent).toContain('the need RadioHeight at RX1, required');
    press('Apply', form());
    expect(steps).toHaveLength(3);
    const d = design();
    expect(d.interfaces).toHaveLength(1);
    const [r] = d.interfaces[0].revisions;
    expect(r.outputs).toEqual([]);
    expect(r.inputs).toMatchObject([{ name: 'RadioHeight', required: true, ports: ['RX1'], accepts: [d.definitions[0].revisions[0].id] }]);
    // Nothing that nobody asked for.
    expect([d.devices, d.messages, d.buses, d.subscriptions]).toEqual([[], [], [], []]);
    expect(within(screen.getByRole('table', { name: 'Needs' })).getByText(/RadioHeight 1.0, nobody sends it yet/)).toBeTruthy();
    act(() => navigate('messages'));
    expect(screen.getByRole('navigation', { name: 'Project tree' }).textContent).toMatch(/RadioHeight · expected by .+, nobody sends it yet/);
    // Saved and reopened it is the same, and one Undo takes all of it back.
    expect(design(named(fromFiles(toFiles(store.project)))).interfaces).toEqual(d.interfaces);
    act(() => store.undo());
    expect([design().interfaces, design().definitions, design().signals]).toEqual([[], [], []]);
  });

  it('takes limits and an ID of each unit under More, and a second frame into the same message', () => {
    show(part(CAN), 'descriptions', undefined, { type: 'ICD-LRU-0001', tab: 'needs' });
    press('Add a need');
    type('Frame ID', '0x321'); type('Start bit, from 0', '0'); type('Length in bits', '16'); type('Scale, per count', '0.125');
    number();
    type('Slowest rate it needs (Hz)', '10'); type('Times out after (ms)', '150');
    fireEvent.click(within(form()).getByLabelText('ID set on each unit'));
    press('Apply and add another', form());
    expect(design().interfaces[0].revisions[0].inputs).toMatchObject([{ minRateHz: 10, timeoutMs: 150, configurable: ['address'] }]);
    type('Frame ID', '0x322'); type('Rate (Hz)', '20'); type('Name of the new signal', 'Height Rate'); type('Type', 'float'); type('Minimum', '0'); type('Maximum', '100');
    type('Start bit, from 0', '0'); type('Length in bits', '16'); type('Scale, per count', '1');
    press('Apply', form());
    const d = design();
    expect([d.definitions.length, d.interfaces[0].revisions[0].inputs.length]).toEqual([1, 1]);
    expect(d.definitions[0].revisions[0].encodings[0].frames.map((f) => f.address)).toEqual(['0x321', '0x322']);
    expect(screen.getByRole('table', { name: 'Needs' }).textContent).toContain('at least 10 Hz, times out after 150 ms, ID set on each unit');
  });

  it('is not asked for where no port can receive, and says where one is made', () => {
    show(part({ id: 'TX1', protocol: 'ARINC 429', direction: 'Transmit' }), 'descriptions', undefined, { type: 'ICD-LRU-0001', tab: 'needs' });
    expect(document.body.textContent).toContain('No port of Radio altimeter can receive. Make one bidirectional under Physical ports.');
    expect((screen.getByRole('button', { name: 'Add a need' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('link', { name: 'Physical ports' })).toBeTruthy();
  });

  it('can still be a message that is described already, and the list says which nobody sends', () => {
    show(described(), 'descriptions', undefined, { type: 'ICD-LRU-0001', tab: 'needs' });
    press('Add a need');
    press('Choose a message that is described already', form());
    const accepts = within(screen.getByRole('form', { name: 'New need' })).getByLabelText(/^Accepts at need/);
    const options = [...accepts.querySelectorAll('option')].map((o) => o.textContent);
    expect(options).toContain('BaroSetting 1.0, working, expected by ADAHRS, nobody sends it yet');
    expect(options).toContain('AirData 1.0, working');
  });
});
