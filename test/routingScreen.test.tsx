import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ProjectProvider } from '../src/webview/model/store';
import { Routing } from '../src/webview/screens/Routing';

afterEach(cleanup);

const renderScreen = () =>
  render(
    <ProjectProvider>
      <Routing />
    </ProjectProvider>,
  );

const checks = () => within(screen.getByRole('list', { name: 'Open checks' }));
const cell = (re: RegExp) => screen.getByRole('button', { name: re });

describe('Routing screen', () => {
  it('shows carrier buses in full', () => {
    renderScreen();
    expect(cell(/^ADC-1 publishes AirData_Status on /).textContent).toContain('CAN-A and A429-TX3');
  });

  it('offers the three roles under Edit and updates the checks live', () => {
    renderScreen();
    const choose = (at: RegExp, role: string) => { fireEvent.click(cell(at)); fireEvent.click(cell(new RegExp(`^${role}$`))); };
    fireEvent.click(cell(/^Edit$/));
    expect(checks().getByText('Published but no device subscribes.')).toBeTruthy();

    choose(/^DCU no role Crew_Alerts$/, 'Publish');
    fireEvent.click(cell(/^Set to Publish$/));
    expect(cell(/^DCU publishes Crew_Alerts on /).textContent).toContain('PUB');
    expect(checks().getByText('2 publishers. A logical message needs exactly one.')).toBeTruthy();

    choose(/^DCU publishes Crew_Alerts on /, 'Subscribe');
    fireEvent.click(cell(/^Set to Subscribe$/));
    expect(cell(/^DCU subscribes Crew_Alerts on /).textContent).toContain('SUB');
    expect(checks().queryByText('2 publishers. A logical message needs exactly one.')).toBeNull();
    expect(checks().queryByText('Published but no device subscribes.')).toBeNull();

    choose(/^DCU subscribes Crew_Alerts on /, 'None');
    fireEvent.click(cell(/^Remove the role$/));
    expect(cell(/^DCU no role Crew_Alerts$/).textContent).toContain('–');
  });

  it('shows a role that nothing carries as pending', () => {
    renderScreen();
    fireEvent.click(cell(/^Edit$/));
    fireEvent.click(cell(/^ADC-1 no role Crew_Alerts$/));
    fireEvent.click(cell(/^Subscribe$/));
    const c = cell(/^ADC-1 subscribes Crew_Alerts, pending: no wiring carries it/);
    expect(c.textContent).toContain('pending');
    expect(c.textContent).not.toContain('Realized');
    expect(checks().getByText('ADC-1 is on no bus that carries this message.')).toBeTruthy();
  });
});
