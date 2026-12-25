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
    expect(within(screen.getByRole('row', { name: /ICD-SIG-0616/ })).getByText('On change')).toBeTruthy();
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
    expect(screen.getByText('No bit layout defined for this frame yet.')).toBeTruthy();
  });

  it('shows EEC collapsed and toggles subsystems', () => {
    renderAt();
    const eec = screen.getByRole('button', { name: /Engine control/ });
    expect(eec.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: /^Air data/ }));
    expect(screen.queryByRole('button', { name: 'AirData_Rates' })).toBeNull();
  });

  it('previews auto-assign, re-runs with replace, and applies', () => {
    renderAt('ICD-MSG-0150');
    fireEvent.click(screen.getByRole('button', { name: 'Auto-assign from requirements' }));
    const panel = screen.getByRole('region', { name: /Auto-assign preview/ });
    // Without replace, CAN-A is kept and EICAS cannot be reached.
    expect(within(panel).getByText(/No bus that FCC-A transmits on reaches EICAS/)).toBeTruthy();
    expect((within(panel).getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(panel).getByRole('checkbox', { name: 'Replace existing realizations on these buses' }));
    expect(within(panel).getByText('Proposed: 1 realization on CAN-A.')).toBeTruthy();
    expect(within(panel).getByText(/Warning: EICAS is a receiver but/)).toBeTruthy();
    expect(within(panel).getByText('CAN-A · frame ID not set · DLC 2 · transmitted at 20 Hz · ICD-PHY-0304')).toBeTruthy();
    expect(within(panel).getByRole('group', { name: 'Proposed fields on CAN-A' })).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    expect(screen.queryByRole('region', { name: /Auto-assign preview/ })).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Applied: ICD-PHY-0304.');
    expect(screen.getByText('CAN-A · frame ID not set · DLC 2 · transmitted at 20 Hz · ICD-PHY-0304')).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Fields' })).getByRole('button', { name: /\[Mode Valid\]/ })).toBeTruthy();
  });

  it('explains when there is nothing to assign, and discards', () => {
    renderAt('ICD-MSG-0170');
    fireEvent.click(screen.getByRole('button', { name: 'Auto-assign from requirements' }));
    expect(screen.getByText(/Crew_Alerts has no signals, so there is nothing to assign/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByRole('status').textContent).toMatch(/nothing changed/);
  });

  it('adds an empty realization on a bus the publisher transmits on', () => {
    renderAt('ICD-MSG-0161');
    fireEvent.click(screen.getByRole('button', { name: 'Add realization' }));
    const bus = screen.getByRole('combobox', { name: 'Bus' }) as HTMLSelectElement;
    expect([...bus.options].map((o) => o.value)).toEqual(['ETH-AV1', 'RS422-M1']);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Transmit rate (Hz)' }), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(screen.getByRole('status').textContent).toBe('Added ICD-PHY-100000.');
    const group = screen.getByRole('group', { name: 'Realizations' });
    expect(within(group).getByRole('button', { name: 'ETH-AV1' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('ETH-AV1 · message ID not set · 0 bytes · transmitted at 50 Hz · ICD-PHY-100000')).toBeTruthy();
  });
});
