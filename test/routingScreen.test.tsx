import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { wire } from '../src/webview/lib/instances/installations';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider } from '../src/webview/model/store';
import { Routing } from '../src/webview/screens/Routing';
import { done, threeAdcs } from './instances/fixtures';
import { withInputs } from './instances/withInputs';
import { WithView } from './instances/withView';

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

describe('several LRUs that publish one definition', () => {
  let now: InstanceDesign;
  beforeEach(() => act(() => navigate('routing')));
  const open = (d: InstanceDesign, props: { param?: string; target?: { message: string; device: string } } = {}) =>
    render(<WithView design={d} seen={(x) => { now = x; }}>{(v) => <Routing instances={v} {...props} />}</WithView>);
  const row = (name: string) => screen.getByRole('link', { name }).closest('tr')!;
  const head = () => cell(/^AirData_Status 1\.2$/);
  const cut = () => { const s = threeAdcs(); return { ...s, d: done(wire(s.d, s.adcs[1], 'P1', '')) }; };

  it('have a row each under one heading, with publisher and bus', () => {
    open(threeAdcs().d);
    expect(head().closest('tr')!.textContent).toContain('3 sources');
    expect(['L', 'C', 'R'].map((x) => row(`ADC-${x}.AirData_Status`).querySelector('th')!.textContent)).toEqual(['ADC-L CAN-A', 'ADC-C CAN-B', 'ADC-R CAN-C'].map((x) => expect.stringMatching(new RegExp(`^${x}ICD-MSG-\\d+$`))));
  });

  it('keep the row of ADC-C when it is disconnected, and that of ADC-L as it was', () => {
    open(cut().d);
    const c = within(row('ADC-C.AirData_Status'));
    for (const fcc of ['FCC-2', 'FCC-3']) expect(c.getByRole('button', { name: new RegExp(`^${fcc} subscribes ADC-C\\.AirData_Status, pending: no wiring carries it`) }).textContent).toContain('pending');
    const l = within(row('ADC-L.AirData_Status'));
    for (const fcc of ['FCC-1', 'FCC-2']) expect(l.getByRole('button', { name: new RegExp(`^${fcc} subscribes ADC-L\\.AirData_Status on CAN-A`) })).toBeTruthy();
    expect(row('ADC-C.AirData_Status').textContent).toContain('CAN-B');
  });

  it('mark a receiver in the row of each source it reads', () => {
    open(threeAdcs().d);
    for (const x of ['L', 'C']) expect(cell(new RegExp(`^FCC-2 subscribes ADC-${x}\\.`)).getAttribute('aria-label')).toContain('One of its 2 sources');
    expect(cell(/^FCC-1 subscribes ADC-L\./).getAttribute('aria-label')).not.toContain('sources');
  });

  it('fold, and still show what is not delivered', () => {
    open(cut().d);
    fireEvent.click(head());
    expect(head().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('link', { name: 'ADC-C.AirData_Status' })).toBeNull();
    const tr = head().closest('tr')!;
    expect(tr.textContent).toContain('3 sources · 2 not delivered');
    const at = (device: string) => { const i = [...document.querySelectorAll('thead [aria-colindex]')].find((x) => x.textContent === device)!.getAttribute('aria-colindex'); return tr.querySelector(`[aria-colindex="${i}"]`)!.textContent; };
    expect([at('FCC-1'), at('FCC-2'), at('FCC-3'), at('ADC-C')]).toEqual(['Reads 1', 'Reads 21 not delivered', 'Reads 21 not delivered', 'Publishes']);
    fireEvent.click(head());
    expect(row('ADC-C.AirData_Status')).toBeTruthy();
  });

  it('are passed with the arrow keys, their heading as well', () => {
    open(threeAdcs().d);
    act(() => head().focus());
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement!.getAttribute('aria-label')).toBe('ADC-L.AirData_Status');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(head());
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement!.tagName).toBe('TD');
  });

  it('are searched, and stand as columns when devices are the rows', () => {
    open(threeAdcs().d);
    fireEvent.change(screen.getByLabelText('Search messages'), { target: { value: 'adc-r' } });
    expect(head().closest('tr')!.textContent).toContain('1 of 3 sources');
    fireEvent.change(screen.getByLabelText('Search messages'), { target: { value: '' } });
    fireEvent.click(cell(/^Devices as rows$/));
    expect(head().closest('th')!.getAttribute('scope')).toBe('col');
    fireEvent.click(head());
    expect(screen.queryByRole('link', { name: 'ADC-L.AirData_Status' })).toBeNull();
    fireEvent.click(head());
    fireEvent.click(cell(/^Devices as rows$/));
  });

  it('unfold for a link to a cell', () => {
    const s = threeAdcs();
    const { rerender } = open(s.d);
    fireEvent.click(head());
    act(() => navigate('routing', s.messages[1], { message: s.messages[1], device: 'FCC-2' }));
    rerender(<WithView design={s.d}>{(v) => <Routing instances={v} param={s.messages[1]} target={{ message: s.messages[1], device: 'FCC-2' }} />}</WithView>);
    expect(row('ADC-C.AirData_Status').className).toBe('selected');
  });

  const set = (at: RegExp, role: string) => { fireEvent.click(cell(at)); fireEvent.click(cell(new RegExp(`^${role}$`))); };
  it('give a subscription to the input that fits, or ask which', () => {
    const s = withInputs();
    open(s.d);
    fireEvent.click(cell(/^Edit$/));
    set(/^FCC-1 no role ADC-R\./, 'Subscribe');
    expect(now.subscriptions.at(-1)).toMatchObject({ messageId: s.messages[2], device: s.fccs[0], input: 'ICD-IFC-0600-I2' });
    set(/^FCC-1 no role ADC-C\./, 'Subscribe');
    expect(screen.getByRole('group', { name: 'The role was not set' }).textContent).toContain('Every input of FCC-1 for it has a source');
    cleanup();
    const three = withInputs(3);
    open(three.d);
    fireEvent.click(cell(/^Edit$/));
    set(/^FCC-1 no role ADC-R\./, 'Subscribe');
    fireEvent.click(screen.getByRole('radio', { name: /^Air data 3/ }));
    fireEvent.click(cell(/^Assign$/));
    expect(now.subscriptions.at(-1)).toMatchObject({ device: three.fccs[0], input: 'ICD-IFC-0600-I3' });
  });

  it('take another publisher as an instance of its own', () => {
    open(threeAdcs().d);
    fireEvent.click(cell(/^Edit$/));
    set(/^FCC-4 no role ADC-L\./, 'Publish');
    expect(now.messages).toHaveLength(3);
    fireEvent.click(cell(/^Add AirData_Status from FCC-4$/));
    expect(now.messages).toHaveLength(4);
    expect(head().closest('tr')!.textContent).toContain('4 sources');
    expect(document.activeElement!.getAttribute('aria-label')).toMatch(/^FCC-4 publishes FCC-4\.AirData_Status, pending/);
  });

  it('are changed together, and what an interface does not permit is refused', () => {
    const s = withInputs();
    open(s.d);
    fireEvent.click(cell(/^Edit$/));
    fireEvent.click(cell(/^FCC-1 no role ADC-C\./), { ctrlKey: true });
    fireEvent.click(cell(/^FCC-1 no role ADC-R\./), { ctrlKey: true });
    const bar = within(screen.getByRole('group', { name: 'Change several roles' }));
    fireEvent.click(bar.getByRole('button', { name: 'Subscribe' }));
    expect(bar.getByText(/1 cell changes.*1 refused/)).toBeTruthy();
    fireEvent.click(bar.getByRole('button', { name: 'Set 1 cell to Subscribe' }));
    expect(now.subscriptions).toHaveLength(7);
    expect(screen.getByText(/^Set 1 cell to Subscribe\./)).toBeTruthy();
  });
});
