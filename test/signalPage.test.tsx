import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { Signals } from '../src/webview/screens/Signals';

// The page of one signal (#306).

const CAS = 'ICD-SIG-0611';
const open = (p: Project = sampleProject()) => {
  window.location.hash = `#/signals/${CAS}`;
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  return render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
};
const section = (name: string) => screen.getByRole('heading', { name }).closest('section')!;
const delayTo = (receiver: string) => within(within(section('End-to-end delay')).getByRole('article', { name: new RegExp(`^To ${receiver} on CAN-A`) }));
const part = (receiver: string, label: string) => delayTo(receiver).getByText(label, { selector: 'dt' }).parentElement!;
const value = (receiver: string, label: string) => part(receiver, label).querySelector('dd')!.textContent;
const href = (within_: HTMLElement, name: string) => within(within_).getByRole('link', { name }).getAttribute('href');

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the page of a signal', () => {
  it('has a bindings section that says what a binding is, with a row for each path', () => {
    open();
    expect(screen.queryByRole('heading', { name: 'Software variables' })).toBeNull();
    const panel = section('Signal bindings');
    expect(panel.textContent).toContain('A signal binding is the name a program uses for this signal at one LRU');
    expect(within(panel).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['LRU', 'Bus and frame', 'Port where received', 'Flight software', 'Simulation']);
    const rows = within(panel).getAllByRole('row').slice(1);
    const fccA = rows.filter((r) => r.querySelector('th')!.textContent!.startsWith('FCC-A'));
    expect(fccA.map((r) => r.querySelectorAll('td')[0].textContent)).toEqual([expect.stringMatching(/^CAN-A 0x/)]);
    expect(fccA[0].querySelectorAll('td')[1].textContent).not.toBe('Sent, not received');
    expect(href(fccA[0], 'adc_in.cas_kt')).toMatch(/^#\/software\/FCC-A~ICD-SIG-0611\?message=/);
  });

  it('says where a name is not assigned to one of several paths', () => {
    const p = sampleProject();
    // The sample sends the signal on two buses. A name that says no path is for both.
    open({ ...p, mappings: [...p.mappings, { device: 'ADC-1', signalId: CAS, variable: 'cas_out', type: '', requirement: '' }] });
    const panel = section('Signal bindings');
    const rows = within(panel).getAllByRole('row').slice(1);
    const sender = rows.filter((r) => r.querySelector('th a')?.textContent === 'ADC-1');
    expect(sender.length).toBe(2);
    for (const r of sender) {
      expect(within(r).getByRole('link', { name: 'cas_out' })).toBeTruthy();
      expect(within(r).getByText('Not assigned to a path')).toBeTruthy();
    }
    // FCC-A has one path, so its name needs no mark.
    expect(rows.find((r) => r.querySelector('th a')?.textContent === 'FCC-A')!.textContent).not.toContain('Not assigned');
  });

  it('has the interfaces and the bindings before the delay', () => {
    open();
    const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    const at = (t: string) => titles.indexOf(t);
    expect(at('Description')).toBeGreaterThanOrEqual(0);
    expect(at('Description')).toBeLessThan(at('Where it is implemented'));
    expect(at('Where it is implemented')).toBeLessThan(at('Signal bindings'));
    expect(at('Signal bindings')).toBeLessThan(at('End-to-end delay'));
  });

  it('links each part of the delay to where it is entered, or says it is worked out', () => {
    open();
    for (const label of ['Specified delay', 'Wait for the bus', 'Transmission Time', 'Wait until FCC-A reads', 'Reconstruction delay', 'End-to-end limit']) {
      expect(within(part('FCC-A', label)).getAllByRole('link').length).toBeGreaterThan(0);
    }
    for (const label of ['Wait for the bus', 'Transmission Time', 'Reconstruction delay', 'Slowest modelled delay']) expect(part('FCC-A', label).textContent).toMatch(/[Ww]orked out/);
    expect(href(part('FCC-A', 'Transmission Time'), 'Bit rate of CAN-A')).toBe('#/buses/CAN-A');
  });

  it('opens the editor of the signal at the specified delay', () => {
    open();
    fireEvent.click(within(part('FCC-A', 'Specified delay')).getByRole('link', { name: 'Change the specified delay' }));
    expect((document.activeElement as HTMLInputElement).closest('label')!.textContent).toMatch(/^Specified delay/);
  });

  it('explains the wait for the bus beside the number, with a link to the frames', () => {
    open();
    const wait = part('FCC-A', 'Wait for the bus');
    expect(value('FCC-A', 'Wait for the bus')).toMatch(/^up to [\d.]+ ms$/);
    expect(wait.textContent).toContain('The time the frame sits ready in ADC-1 until CAN-A is free, worked out from the other frames on the bus and its bit rate');
    fireEvent.click(within(wait).getByRole('link', { name: 'Frames on CAN-A' }));
    expect(screen.getByRole('heading', { name: 'Load of CAN-A' })).toBeTruthy();
  });

  it('calls it Transmission Time and gives it one value', () => {
    open();
    expect(value('FCC-A', 'Transmission Time')).toMatch(/^[\d.]+ ms$/);
    const table = within(screen.getByRole('region', { name: 'Delay by receiver' }));
    const head = table.getByRole('columnheader', { name: 'Transmission Time' });
    const index = [...head.parentElement!.children].indexOf(head);
    for (const row of table.getAllByRole('row').slice(1)) expect(row.children[index].textContent).toMatch(/^[\d.]+ ms$/);
    expect(screen.queryByText('Transmission', { exact: true })).toBeNull();
  });

  it('shows how the wait for the receiver is set', () => {
    open();
    const wait = part('FCC-A', 'Wait until FCC-A reads');
    const rate = sampleProject().devices.find((d) => d.id === 'FCC-A')!.sampling!.rateHz!;
    expect(wait.textContent).toContain(`FCC-A reads what it has received at ${rate} Hz, one sample rate for the whole LRU.`);
    expect(href(wait, 'Change the sample rate of FCC-A')).toBe('#/devices/FCC-A?receiver=FCC-A');
  });

  it('says that the sample rate is not set, and leads there', () => {
    const p = sampleProject();
    render(<ProjectProvider initial={{ ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, sampling: undefined } : d)) }}><Signals param={CAS} /></ProjectProvider>);
    const wait = part('FCC-A', 'Wait until FCC-A reads');
    expect(wait.textContent).toContain('FCC-A has no sample rate, so this wait is not known.');
    expect(within(wait).getByRole('link', { name: 'Set the sample rate of FCC-A: set the sampling of FCC-A' })).toBeTruthy();
  });
});
