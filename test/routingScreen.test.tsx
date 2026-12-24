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

  it('cycles a cell through none, PUB and SUB and updates the checks live', () => {
    renderScreen();
    expect(checks().getByText('Published but no device subscribes.')).toBeTruthy();

    fireEvent.click(cell(/^DCU no role Crew_Alerts$/));
    const pub = cell(/^DCU publishes Crew_Alerts on /);
    expect(pub.textContent).toContain('PUB');
    expect(checks().getByText('2 publishers. A logical message needs exactly one.')).toBeTruthy();

    fireEvent.click(pub);
    const sub = cell(/^DCU subscribes Crew_Alerts on /);
    expect(sub.textContent).toContain('SUB');
    expect(checks().queryByText('2 publishers. A logical message needs exactly one.')).toBeNull();
    expect(checks().queryByText('Published but no device subscribes.')).toBeNull();

    fireEvent.click(sub);
    expect(cell(/^DCU no role Crew_Alerts$/).textContent).toContain('–');
    expect(checks().getByText('Published but no device subscribes.')).toBeTruthy();
  });

  it('flags a role with no carrier bus', () => {
    renderScreen();
    fireEvent.click(cell(/^ADC-1 no role Crew_Alerts$/));
    const c = cell(/^ADC-1 publishes Crew_Alerts on no bus$/);
    expect(c.textContent).toContain('no bus');
    expect(checks().getByText('ADC-1 is on no bus that carries this message.')).toBeTruthy();
  });
});
