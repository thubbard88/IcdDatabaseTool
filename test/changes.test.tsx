import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ProjectProvider } from '../src/webview/model/store';
import { Changes } from '../src/webview/screens/Changes';

const setup = () => render(<ProjectProvider><Changes /></ProjectProvider>);

describe('Changes', () => {
  afterEach(cleanup);
  it('rejects an empty message', () => {
    setup();
    fireEvent.change(screen.getByLabelText(/Change message/), { target: { value: '  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Commit 3 changes' }));
    expect(screen.getByRole('alert').textContent).toMatch(/change message/i);
    expect(screen.getByText('Review 3 changes')).toBeTruthy();
  });

  it('commits selected changes into history', () => {
    setup();
    fireEvent.click(screen.getByLabelText('Include Crew_Alerts in commit'));
    fireEvent.change(screen.getByLabelText(/Change message/), { target: { value: 'First line\nmore' } });
    fireEvent.click(screen.getByRole('button', { name: 'Commit 2 changes' }));
    expect(screen.getByText('r119')).toBeTruthy();
    expect(screen.getByText('First line')).toBeTruthy();
    expect(screen.getByText('Review 1 change')).toBeTruthy();
    expect(screen.queryByText('AirData_Status', { selector: 'span' })).toBeNull();
  });

  it('discards after confirmation and shows the empty state', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Discard selected' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm discard' }));
    expect(screen.getByText('No pending changes')).toBeTruthy();
  });
});
