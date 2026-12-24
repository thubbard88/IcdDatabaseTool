import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { suggestFor } from '../src/webview/lib/suggestMappings';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { SoftwareMapping } from '../src/webview/model/types';
import { Signals } from '../src/webview/screens/Signals';

const CAS = 'ICD-SIG-0611';
let stored: SoftwareMapping[] = [];
function Seen() {
  stored = useProject().project.mappings;
  return null;
}
const open = () => {
  const before = sampleProject();
  render(<ProjectProvider initial={before}><Signals param={CAS} /><Seen /></ProjectProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Map variables' }));
  return before.mappings;
};
const box = (what: string, device: string) => screen.getByLabelText(`${what} for [Calibrated Airspeed] in ${device}`) as HTMLInputElement;
const type = (el: HTMLInputElement, value: string) => fireEvent.change(el, { target: { value } });
const suggest = () => fireEvent.click(screen.getByRole('button', { name: 'Suggest names' }));

describe('Suggest names', () => {
  it('fills empty boxes only, leaves requirements, and stores nothing until Apply', () => {
    const before = open();
    type(box('Software variable', 'ADC-1'), 'my_own_name');
    suggest();
    expect(box('Software variable', 'ADC-1').value).toBe('my_own_name');
    expect(box('Software variable', 'FCC-A').value).toBe('adc_in.cas_kt');
    expect(box('Software variable', 'EICAS').value).toBe('adc_in.calibrated_airspeed_kt');
    expect(box('Type', 'EICAS').value).toBe('float32');
    expect(box('Requirement', 'EICAS').value).toBe('');
    expect(screen.getByText(/^Filled \d+ boxes\. Not stored until you press Apply\.$/)).toBeTruthy();
    expect(stored).toEqual(before);
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(stored.find((m) => m.device === 'ADC-1' && m.signalId === CAS)).toMatchObject({ variable: 'my_own_name' });
  });

  it('follows a simulation name that was just typed', () => {
    open();
    for (const d of ['ADC-1', 'FCC-A', 'FCC-B', 'EICAS']) type(box('Simulation signal', d), '');
    type(box('Simulation signal', 'FCC-B'), 'model/airspeed');
    suggest();
    expect(['ADC-1', 'FCC-A', 'FCC-B', 'EICAS'].map((d) => box('Simulation signal', d).value)).toEqual(Array(4).fill('model/airspeed'));
  });

  it('does not bring back a name that was just cleared', () => {
    open();
    type(box('Software variable', 'FCC-A'), '');
    suggest();
    expect(box('Software variable', 'FCC-A').value).toBe('adc_in.calibrated_airspeed_kt');
  });

  it('says when there is nothing to fill, and is explained beside the button', () => {
    open();
    suggest();
    suggest();
    expect(screen.getByText('Nothing to fill. Every box it can fill has text.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'About Suggest names' })).toBeTruthy();
    expect(screen.getByText(/Suggest names fills empty boxes only\./)).toBeTruthy();
  });

  it('takes only an instance off the name of a device', () => {
    const p = sampleProject();
    const named = (id: string) => suggestFor({ ...p, mappings: [], devices: p.devices.map((d) => (d.id === 'ADC-1' ? { ...d, id } : d)), roles: Object.fromEntries(Object.entries(p.roles).map(([m, r]) => [m, Object.fromEntries(Object.entries(r).map(([d, x]) => [d === 'ADC-1' ? id : d, x]))])) as typeof p.roles }, CAS).find((x) => x.device === id)!.variable;
    expect(['DCU', 'EICAS', 'FCC-B', 'ADC-12', 'ADC2'].map(named).map((v) => v.split(/_(?:in|out)\./)[0])).toEqual(['dcu', 'eicas', 'fcc', 'adc', 'adc']);
  });
});
