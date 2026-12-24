import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Connections } from '../src/webview/components/devices/Connections';
import { runChecks } from '../src/webview/lib/checks';
import { deviceConnections, sides } from '../src/webview/lib/deviceConnections';
import { flowsOf, isOpen } from '../src/webview/lib/flows';
import { navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { ProjectProvider } from '../src/webview/model/store';
import type { Device, Project } from '../src/webview/model/types';
import { Devices } from '../src/webview/screens/Devices';
import { manyDevices } from './largeProject';

const deviceOf = (p: Project, id: string) => p.devices.find((d) => d.id === id)!;
const of = (p: Project, id: string) => deviceConnections(p, deviceOf(p, id));
/** The project with the ports of one LRU changed. */
const wired = (p: Project, id: string, ports: (d: Device) => Device['ports']): Project => ({ ...p, devices: p.devices.map((d) => (d.id === id ? { ...d, ports: ports(d) } : d)) });
const show = (p: Project, id: string) => render(<ProjectProvider initial={p}><Connections device={deviceOf(p, id)} /></ProjectProvider>);
const text = () => screen.getByRole('heading', { name: 'Connections' }).closest('section')!.textContent!;

/** ADC-1 and so many displays on CAN-A that all read what it sends there. */
function partners(n: number): Project {
  const p = sampleProject();
  const [status] = p.messages.filter((m) => m.name === 'AirData_Status');
  const names = Array.from({ length: n }, (_, i) => `DISPLAY-${i + 1}`);
  return {
    ...p, roles: { ...p.roles, [status.id]: { 'ADC-1': 'P', ...Object.fromEntries(names.map((x) => [x, 'S' as const])) } },
    devices: [...p.devices, ...names.map((id, i) => ({ id, uid: `ICD-DEV-9${i}`, title: 'Display', diagram: { x: 0, y: 0 }, ports: [{ name: 'CAN1', bus: 'CAN-A' }] }))],
  };
}

describe('what an LRU is connected to', () => {
  it.each([['the sample', sampleProject()], ['the redundant example', redundantExample()], ['40 partners', partners(40)], ['many devices', manyDevices(60, 12, 150)]])('is what Topology and Routing say, for every LRU of %s', (_, p) => {
    const flows = flowsOf(p);
    for (const d of p.devices) {
      const c = deviceConnections(p, d);
      const drawn = c.ports.flatMap((x) => x.partners.flatMap((y) => [...y.to.map((m) => `${m.id} ${d.id} ${y.device.id} ${x.end.bus}`), ...y.from.map((m) => `${m.id} ${y.device.id} ${d.id} ${x.end.bus}`)]));
      const mine = flows.filter((f) => f.publisher === d.id || f.receiver === d.id);
      expect(new Set(drawn), d.id).toEqual(new Set(mine.flatMap((f) => f.buses.map((bus) => `${f.message.id} ${f.publisher} ${f.receiver} ${bus}`))));
      const open = c.open.flatMap((x) => x.from.map((from) => `${x.message.id} ${from} ${x.to}`));
      expect(new Set(open), d.id).toEqual(new Set(mine.filter(isOpen).map((f) => `${f.message.id} ${f.publisher} ${f.receiver}`)));
      expect(c.ports).toHaveLength(d.ports.length);
    }
  });

  it('gives the reason that Checks gives', () => {
    const cut = redundantExample();
    const p = wired(cut, 'FCC-2', (d) => d.ports.map((x, i) => (i ? x : { ...x, bus: '' })));
    const [lost] = of(p, 'FCC-2').open;
    expect(lost).toMatchObject({ from: ['ADC-L'], to: 'FCC-2' });
    expect(runChecks(p).findings.filter((f) => f.rule === 'routing-undelivered').map((f) => f.text)).toEqual([lost.reason]);
    // Its publisher shows it as well, with the same reason.
    expect(of(p, 'ADC-L').open).toEqual([lost]);
  });

  it('tells apart an LRU without a message, one with a message that is not delivered, and nobody', () => {
    const p = sampleProject();
    const can = of(p, 'ADC-1').ports.find((x) => x.end.bus === 'CAN-A')!;
    expect([can.partners.map((x) => x.device.id), can.failing, can.silent]).toEqual([['FCC-A', 'FCC-B'], [], ['DCU']]);
    // EICAS subscribes to what FCC-A sends on CAN-A, and gets a port there that can only send.
    const q = wired(p, 'EICAS', (d) => [...d.ports, { name: 'CAN9', bus: 'CAN-A', role: 'Transmitter' }]);
    expect(of(q, 'FCC-A').ports.find((x) => x.end.bus === 'CAN-A')!.failing).toEqual(['EICAS']);
    const alone = { ...p, devices: p.devices.map((d) => (d.id === 'ADC-1' ? d : { ...d, ports: [] })) };
    show(alone, 'ADC-1');
    expect(text()).toContain('No other LRU is on CAN-A.');
  });

  it('counts discretes, and names links that no port is on', () => {
    const p = sampleProject();
    const [link] = p.discreteLinks;
    expect(of(p, link.from).ports.find((x) => x.end.bus === link.bus)!.partners).toMatchObject([{ device: { id: link.to }, discretesTo: link.discretes.length, discretesFrom: 0 }]);
    const q = wired(p, link.from, (d) => d.ports.filter((x) => x.bus !== link.bus));
    expect(of(q, link.from).loose).toEqual([link.bus]);
    show(q, link.from);
    expect(text()).toContain(`1 discrete link of ${link.from} is on none of its ports: ${link.bus}.`);
  });

  it('puts one port on the right, and shares several out', () => {
    const [many] = [of(manyDevices(60, 12, 150), 'ADC-1').ports];
    expect(sides(many.slice(0, 1), 6)).toEqual([[], many.slice(0, 1)]);
    const [left, right] = sides(many, 6);
    expect(left.length).toBeGreaterThan(0);
    expect(new Set([...left, ...right])).toEqual(new Set(many));
  });
});

describe('the drawing', () => {
  it('has the ports, buses, LRUs and messages as links, and the direction in words', () => {
    show(sampleProject(), 'ADC-1');
    const at = (name: string) => screen.getAllByRole('link', { name })[0].getAttribute('href');
    expect([at('CAN1'), at('CAN-A'), at('FCC-A')]).toEqual([expect.stringMatching(/^#\/devices\/.*\?port=CAN1$/), '#/buses/CAN-A', '#/devices/FCC-A']);
    const on = within(screen.getByRole('list', { name: 'Exchanges with ADC-1 on CAN-A' }));
    expect(on.getAllByText('2 messages sent')).toHaveLength(2);
    expect(on.getAllByRole('link', { name: 'AirData_Rates', hidden: true })[0].getAttribute('href')).toMatch(/^#\/messages\/ICD-MSG-/);
    expect(text()).toContain('1 message sent: AirData_Status');
  });

  it('shows a port that is not wired, an error with its reason, and which redundant LRU is which', () => {
    const p = wired(redundantExample(), 'FCC-2', (d) => d.ports.map((x, i) => (i ? x : { ...x, bus: '' })));
    show(p, 'FCC-2');
    expect(text()).toContain('CAN1Not wired');
    expect(text()).toContain('ADC, channel C');
    const lost = within(screen.getByRole('group', { name: 'Not delivered' }));
    expect(lost.getByRole('heading').textContent).toBe('Not delivered: 1 message to 1 LRU');
    expect(lost.getByText('Error')).toBeTruthy();
    expect(lost.getByRole('listitem').textContent).toContain('ADC-L.AirData_Status from ADC-L to FCC-2.');
    expect(lost.getByRole('listitem').textContent).toContain('Wire FCC-2 CAN1 to CAN-A.');
  });

  it.each([1, 6, 40])('stays short with %i partners', (n) => {
    show(partners(n), 'ADC-1');
    const shown = () => within(screen.getByRole('list', { name: 'Exchanges with ADC-1 on CAN-A' })).getAllByRole('link', { name: /^DISPLAY-/ }).length;
    const total = of(partners(n), 'ADC-1').ports.find((x) => x.end.bus === 'CAN-A')!.partners.length;
    if (total <= 6) { expect(shown()).toBeLessThanOrEqual(n); expect(screen.queryByRole('button', { name: /^Show all/ })).toBeNull(); return; }
    expect(shown()).toBeLessThanOrEqual(6);
    fireEvent.click(screen.getByRole('button', { name: `Show all ${total} LRUs on CAN-A` }));
    expect(shown()).toBe(n);
  });
});

describe('the page of an LRU', () => {
  const page = (p: Project, id: string) => { navigate('devices', id); return render(<ProjectProvider initial={p}><Devices param={id} /></ProjectProvider>); };
  it('starts with the drawing, installed from an interface or not, and does not list the types of the project', () => {
    for (const [p, id] of [[sampleProject(), 'FCC-A'], [redundantExample(), 'FCC-2']] as const) {
      const { unmount } = page(p, id);
      const panels = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
      expect(panels.slice(0, 2)).toEqual(['Connections', `${id} · ports`]);
      expect(panels).not.toContain('LRU types');
      expect(screen.getByRole('link', { name: 'All LRU types' }).getAttribute('href')).toBe('#/devices?show=types');
      unmount();
    }
  });
  it('opens the editor of its own type only, and says whom a change reaches', () => {
    page(redundantExample(), 'FCC-2');
    fireEvent.click(screen.getByRole('button', { name: 'Edit this type' }));
    const panel = screen.getByRole('heading', { name: 'LRU type (hardware): FCC-700' }).closest('section')!;
    expect(panel.textContent).toContain('A change here reaches 4 LRUs: FCC-1, FCC-2, FCC-3 and FCC-4.');
    expect(screen.queryByRole('table', { name: 'LRU types' })).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('heading', { name: /^LRU type/ })).toBeNull();
  });
  it('leads to the list of types on the catalogue, which says what they are', () => {
    render(<ProjectProvider initial={redundantExample()}><Devices target={{ show: 'types' }} /></ProjectProvider>);
    const panel = screen.getByRole('heading', { name: 'LRU types' }).closest('section')!;
    expect(panel.textContent).toContain('it is not a connection between LRUs');
    expect(within(panel).getByRole('table', { name: 'LRU types' })).toBeTruthy();
  });
});
