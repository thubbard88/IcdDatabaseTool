import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';
import { busLoad } from '../src/webview/lib/busLoad';
import { busByName } from '../src/webview/lib/routing';
import { ProjectProvider } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import { Connections } from '../src/webview/screens/Connections';

afterEach(cleanup);

const renderAt = (param?: string) =>
  render(
    <ProjectProvider>
      <Connections param={param} />
    </ProjectProvider>,
  );

describe('busLoad on the sample project', () => {
  const p = sampleProject();
  const text = (name: string) => busLoad(p, busByName(p, name)!);
  it('matches the design load percentages', () => {
    expect(text('CAN-A').text).toBe('9.8%');
    expect(text('A429-TX3').text).toBe('4.7%');
    expect(text('ETH-AV1').text).toBe('under 0.1%');
    expect(text('RS422-M1').text).toBe('0%');
  });
  it('reports details', () => {
    // The design says "from 2 publishers"; ADC-1, FCC-A and DCU all publish on CAN-A.
    expect(text('CAN-A').basis).toBe('5 messages from 3 publishers');
    // 49 150 bit/s is 49.2 kbit/s, as the design shows.
    expect(text('CAN-A').detail).toBe('49.2 of 500 kbit/s, worst-case bit stuffing');
    expect(text('A429-TX3').detail).toBe('130 words/s × 36 bit times of 100 kbit/s');
    expect(text('ETH-AV1').detail).toBe('10.4 kbit/s of 100 Mbit/s, including headers and frame gap');
  });
});

describe('Buses screen', () => {
  it('lists every bus but the discrete links', () => {
    renderAt();
    const group = screen.getByRole('group', { name: 'Buses' });
    const names = within(group).getAllByRole('button').map((b) => b.textContent);
    expect(names).toHaveLength(4);
    expect(names.join(' ')).not.toContain('DISC-J4');
    expect(names[3]).toContain('115200 baud · provisional');
  });

  it('selects CAN-A by default and shows LRU traffic', () => {
    renderAt();
    expect(screen.getByRole('heading', { name: 'CAN-A · settings' })).toBeTruthy();
    expect(screen.getByText('Publishes 1, receiver of 4')).toBeTruthy();
    expect(screen.getByText('Receiver of 5')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'AirData_Status' }).getAttribute('href')).toBe('#/messages/ICD-MSG-0142');
    expect(screen.getByLabelText('Bit rate')).toHaveProperty('value', '500 kbit/s');
  });

  it('honours param and shows port roles', () => {
    renderAt('A429-TX3');
    const list = screen.getByRole('list');
    expect(within(list).getByText('Transmitter')).toBeTruthy();
    expect(within(list).getByText('Receiver')).toBeTruthy();
    expect(screen.getByText('4.68%')).toBeTruthy();
  });

  it('warns when one LRU is attached', () => {
    renderAt();
    fireEvent.click(screen.getByRole('button', { name: /RS422-M1/ }));
    expect(screen.getByText('Only one LRU is attached. A link needs at least two.')).toBeTruthy();
    expect(screen.getByText('No messages are assigned to this bus yet.')).toBeTruthy();
    expect(screen.getByText('No messages yet')).toBeTruthy();
  });
});
