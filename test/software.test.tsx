import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Software } from '../src/webview/screens/Software';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { SoftwareMapping } from '../src/webview/model/types';

afterEach(cleanup);
let stored: SoftwareMapping[] = [];
function Spy() {
  stored = useProject().project.mappings;
  return null;
}
const setup = () => render(<ProjectProvider><Spy /><Software /></ProjectProvider>);

describe('Software screen', () => {
  it('shows coverage for FCC-A', () => {
    setup();
    expect(screen.getByTestId('coverage-total').textContent).toBe('5 of 15');
    expect(screen.getByTestId('cov-AirData_Status').textContent).toBe('3 / 6');
    expect(screen.getByTestId('cov-FCC_ModeCmd').textContent).toBe('2 / 2');
  });

  it('adds and removes a mapping when editing', () => {
    setup();
    const input = screen.getByLabelText('Software variable for [Mach] in AirData_Status') as HTMLInputElement;
    expect(input.placeholder).toBe('Not mapped');
    fireEvent.change(input, { target: { value: 'adc_in.mach' } });
    expect(screen.getByTestId('coverage-total').textContent).toBe('6 of 15');
    expect(screen.getByTestId('cov-AirData_Status').textContent).toBe('4 / 6');
    fireEvent.change(screen.getByLabelText('Software variable for [Mach] in AirData_Status'), { target: { value: '' } });
    expect(screen.getByTestId('coverage-total').textContent).toBe('5 of 15');
  });

  const mach = () => screen.getByLabelText('Software variable for [Mach] in AirData_Status') as HTMLInputElement;
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
  const hasMach = () => stored.some((m) => m.device === 'FCC-A' && m.signalId === 'ICD-SIG-0613');

  it('keeps edits as a draft until Save', () => {
    setup();
    expect(button('Save').disabled).toBe(true);
    expect(button('Undo').disabled).toBe(true);
    expect(button('Cancel').disabled).toBe(true);
    fireEvent.change(mach(), { target: { value: 'adc_in.mach' } });
    expect(screen.getByText('1 unsaved change')).toBeTruthy();
    expect(hasMach()).toBe(false);
    fireEvent.click(button('Save'));
    expect(hasMach()).toBe(true);
    expect(screen.getByText('Saved 1 change.')).toBeTruthy();
    expect(button('Save').disabled).toBe(true);
    expect(mach().value).toBe('adc_in.mach');
  });

  it('Cancel throws away every unsaved edit', () => {
    setup();
    fireEvent.change(mach(), { target: { value: 'adc_in.mach' } });
    fireEvent.change(screen.getByLabelText('Software type for [Mach] in AirData_Status'), { target: { value: 'float32' } });
    fireEvent.change(screen.getByLabelText('Software variable for [Calibrated Airspeed] in AirData_Status'), { target: { value: 'renamed' } });
    expect(screen.getByText('2 unsaved changes')).toBeTruthy();
    fireEvent.click(button('Cancel'));
    expect(mach().value).toBe('');
    expect((screen.getByLabelText('Software variable for [Calibrated Airspeed] in AirData_Status') as HTMLInputElement).value).toBe('adc_in.cas_kt');
    expect(screen.getByTestId('coverage-total').textContent).toBe('5 of 15');
    expect(hasMach()).toBe(false);
    expect(screen.getByText('Changes discarded.')).toBeTruthy();
  });

  it('Undo steps back one cell at a time, treating typing in one cell as one step', () => {
    setup();
    fireEvent.change(mach(), { target: { value: 'a' } });
    fireEvent.change(mach(), { target: { value: 'ad' } });
    fireEvent.change(mach(), { target: { value: 'adc' } });
    const type = () => screen.getByLabelText('Software type for [Mach] in AirData_Status') as HTMLInputElement;
    fireEvent.change(type(), { target: { value: 'float32' } });
    fireEvent.click(button('Undo'));
    expect(type().value).toBe('');
    expect(mach().value).toBe('adc');
    fireEvent.click(button('Undo'));
    expect(mach().value).toBe('');
    expect(button('Undo').disabled).toBe(true);
    expect(button('Save').disabled).toBe(true);
  });

  it('an edit typed back to the saved value is not a change', () => {
    setup();
    const cas = () => screen.getByLabelText('Software variable for [Calibrated Airspeed] in AirData_Status');
    fireEvent.change(cas(), { target: { value: 'x' } });
    fireEvent.change(cas(), { target: { value: 'adc_in.cas_kt' } });
    expect(button('Save').disabled).toBe(true);
    expect(screen.getByText('No unsaved changes')).toBeTruthy();
  });
});
