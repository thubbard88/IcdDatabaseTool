import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Software } from '../src/webview/screens/Software';
import { ProjectProvider } from '../src/webview/model/store';

afterEach(cleanup);
const setup = () => render(<ProjectProvider><Software /></ProjectProvider>);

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
});
