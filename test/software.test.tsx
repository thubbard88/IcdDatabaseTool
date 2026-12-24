import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SaveBar } from '../src/webview/components/SaveBar';
import { Software } from '../src/webview/screens/Software';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { SoftwareMapping } from '../src/webview/model/types';

afterEach(cleanup);
let stored: SoftwareMapping[] = [];
function Spy() {
  stored = useProject().saved.mappings;
  return null;
}
const setup = () => render(<ProjectProvider><Spy /><SaveBar /><Software param="FCC-A" /></ProjectProvider>);

describe('Software screen', () => {
  it('shows coverage for FCC-A', () => {
    setup();
    expect(screen.getByTestId('coverage-total').textContent).toBe('5 of 16');
    expect(screen.getByTestId('cov-AirData_Status').textContent).toBe('3 / 6');
    expect(screen.getByTestId('cov-FCC_ModeCmd').textContent).toBe('2 / 2');
  });

  it('adds and removes a mapping when editing', () => {
    setup();
    const input = screen.getByLabelText('Software variable for [Mach] in AirData_Status') as HTMLInputElement;
    expect(input.placeholder).toBe('Not mapped');
    fireEvent.change(input, { target: { value: 'adc_in.mach' } });
    expect(screen.getByTestId('coverage-total').textContent).toBe('6 of 16');
    expect(screen.getByTestId('cov-AirData_Status').textContent).toBe('4 / 6');
    fireEvent.change(screen.getByLabelText('Software variable for [Mach] in AirData_Status'), { target: { value: '' } });
    expect(screen.getByTestId('coverage-total').textContent).toBe('5 of 16');
  });

  const mach = () => screen.getByLabelText('Software variable for [Mach] in AirData_Status') as HTMLInputElement;
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
  const off = (name: string) => button(name).getAttribute('aria-disabled') === 'true';
  const hasMach = () => stored.some((m) => m.device === 'FCC-A' && m.signalId === 'ICD-SIG-0613');
  /** Types into a box as a user would: focus stays in it between keystrokes. */
  const type = (el: HTMLInputElement, ...values: string[]) => {
    el.focus();
    for (const value of values) fireEvent.change(el, { target: { value } });
  };

  it('keeps edits unsaved until Save', () => {
    setup();
    expect(off('Save')).toBe(true);
    expect(off('Undo')).toBe(true);
    expect(off('Discard changes')).toBe(true);
    type(mach(), 'adc_in.mach');
    expect(screen.getByText('Unsaved changes · 1 edit')).toBeTruthy();
    expect(hasMach()).toBe(false);
    fireEvent.click(button('Save'));
    expect(hasMach()).toBe(true);
    expect(screen.getByText('No unsaved changes')).toBeTruthy();
    expect(off('Save')).toBe(true);
    expect(mach().value).toBe('adc_in.mach');
  });

  it('Discard changes throws away every unsaved edit', () => {
    setup();
    type(mach(), 'adc_in.mach');
    type(screen.getByLabelText('Software type for [Mach] in AirData_Status') as HTMLInputElement, 'float32');
    type(screen.getByLabelText('Software variable for [Calibrated Airspeed] in AirData_Status') as HTMLInputElement, 'renamed');
    expect(screen.getByText('Unsaved changes · 3 edits')).toBeTruthy();
    fireEvent.click(button('Discard changes'));
    fireEvent.click(button('Discard 3 unsaved edits'));
    expect(mach().value).toBe('');
    expect((screen.getByLabelText('Software variable for [Calibrated Airspeed] in AirData_Status') as HTMLInputElement).value).toBe('adc_in.cas_kt');
    expect(screen.getByTestId('coverage-total').textContent).toBe('5 of 16');
    expect(hasMach()).toBe(false);
    expect(off('Discard changes')).toBe(true);
  });

  it('Undo steps back one box at a time, treating typing in one box as one step', () => {
    setup();
    type(mach(), 'a', 'ad', 'adc');
    const kind = () => screen.getByLabelText('Software type for [Mach] in AirData_Status') as HTMLInputElement;
    type(kind(), 'f', 'float32');
    expect(screen.getByText('Unsaved changes · 2 edits')).toBeTruthy();
    fireEvent.click(button('Undo'));
    expect(kind().value).toBe('');
    expect(mach().value).toBe('adc');
    fireEvent.click(button('Undo'));
    expect(mach().value).toBe('');
    expect(off('Undo')).toBe(true);
    expect(off('Save')).toBe(true);
  });
});
