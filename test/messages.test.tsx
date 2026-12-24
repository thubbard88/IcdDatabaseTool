import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ProjectProvider } from '../src/webview/model/store';
import { Messages } from '../src/webview/screens/Messages';

const renderAt = (param?: string) =>
  render(
    <ProjectProvider>
      <Messages param={param} />
    </ProjectProvider>,
  );

describe('Messages screen', () => {
  it('shows AirData_Status with derived stats', () => {
    renderAt('ICD-MSG-0142');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('AirData_Status');
    expect(screen.getByText('Air data › AirData_Status · ICD-MSG-0142')).toBeTruthy();
    expect(screen.getByText('50 Hz', { selector: '.msg-stat-value' })).toBeTruthy();
    expect(screen.getByText('20 ms', { selector: '.msg-stat-value' })).toBeTruthy();
    expect(screen.getByText('Modified')).toBeTruthy();
    expect(screen.getByText('On change')).toBeTruthy();
    expect(screen.getByText('3 signals not yet mapped')).toBeTruthy();
  });

  it('lists realizations with examples and switches layout', () => {
    renderAt('ICD-MSG-0142');
    const group = screen.getByRole('group', { name: 'Realizations' });
    expect(within(group).getByRole('button', { name: 'ETH-AV1 (example)' })).toBeTruthy();
    expect(screen.getByText('Byte 7')).toBeTruthy();
    fireEvent.click(within(group).getByRole('button', { name: 'A429-TX3' }));
    expect(screen.getByText('Bits 32–1')).toBeTruthy();
    const fields = screen.getByRole('group', { name: 'Fields' });
    fireEvent.click(within(fields).getByRole('button', { name: /Parity/ }));
    expect(screen.getByText('bit 32 · odd')).toBeTruthy();
  });

  it('selects another message from the tree, with empty layout state', () => {
    renderAt();
    fireEvent.click(screen.getByRole('button', { name: 'AirData_Rates' }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('AirData_Rates');
    expect(screen.getByText('No bit layout defined for this realization yet.')).toBeTruthy();
  });

  it('shows EEC collapsed and toggles subsystems', () => {
    renderAt();
    const eec = screen.getByRole('button', { name: /Engine control/ });
    expect(eec.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: /^Air data/ }));
    expect(screen.queryByRole('button', { name: 'AirData_Rates' })).toBeNull();
  });
});
