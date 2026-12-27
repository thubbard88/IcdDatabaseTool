import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Checks } from '../src/webview/screens/Checks';
import { ProjectProvider } from '../src/webview/model/store';

afterEach(cleanup);
const setup = () => render(<ProjectProvider><Checks /></ProjectProvider>);
const rows = () => within(screen.getAllByRole('table')[0]).getAllByRole('row').length - 1;

describe('Checks screen', () => {
  it('shows counts on the filter chips and all rows', () => {
    setup();
    expect(screen.getByRole('button', { name: 'All 20' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Errors 3' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Warnings 16' })).toBeTruthy();
    expect(rows()).toBe(20);
    expect(screen.getByText('27 rules')).toBeTruthy();
  });

  it('filters by level', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Errors 3' }));
    expect(screen.getByRole('button', { name: 'Errors 3' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'All 20' }).getAttribute('aria-pressed')).toBe('false');
    expect(rows()).toBe(3);
    fireEvent.click(screen.getByRole('button', { name: 'Warnings 16' }));
    expect(rows()).toBe(16);
    expect(screen.queryByText('EICAS is a receiver of it, but is on no bus that carries this message.')).toBeNull();
  });

  it('accepts a warning with a reason and moves it', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Accept warning for RS422-M1' }));
    fireEvent.change(screen.getByLabelText('Reason for accepting RS422-M1'), { target: { value: 'Second LRU later' } });
    // A decision is recorded with a name. There is no signed-in user in a test, so it has to be typed.
    expect((screen.getByRole('button', { name: 'Accept' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Accepted by'), { target: { value: 'reviewer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(screen.getByRole('button', { name: 'All 19' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Warnings 15' })).toBeTruthy();
    expect(screen.getByText(/Second LRU later/)).toBeTruthy();
  });
});
