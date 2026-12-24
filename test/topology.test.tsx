import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import { busSummary, linkEnds, pathD, topology } from '../src/webview/lib/topology';
import { Topology } from '../src/webview/screens/Topology';

afterEach(cleanup);

const p = sampleProject();
const g = topology(p);
const lineFor = (bus: string, label?: string) => g.lines.filter((l) => l.bus === bus && (!label || l.label?.startsWith(label)));

describe('topology geometry', () => {
  it('places cards at device.diagram', () => {
    expect(g.cards.find((c) => c.id === 'EICAS')).toMatchObject({ x: 1176, y: 216 });
  });

  it('drops from each attached device to a bar on the card centre line', () => {
    expect(lineFor('CAN-A').map((l) => pathD(l.points))).toEqual([
      'M 260 304 L 260 376', // ADC-1, above
      'M 580 304 L 580 376', // FCC-A
      'M 900 304 L 900 376', // FCC-B
      'M 580 416 L 580 488', // DCU, below the bar
    ]);
    expect(lineFor('ETH-AV1').map((l) => pathD(l.points))).toEqual([
      'M 1276 304 L 1276 648', // EICAS
      'M 580 576 L 580 648', // DCU
    ]);
  });

  it('routes an over link up to y=168 and down onto the receiver with an arrow', () => {
    const [l] = lineFor('A429-TX3');
    expect(l.arrow).toBe(true);
    expect(l.points).toEqual([[260, 216], [260, 168], [1276, 168], [1276, 211]]);
    expect(g.labels.find((x) => x.bus === 'A429-TX3')).toMatchObject({ x: 648, y: 140, w: 240, text: 'A429-TX3 · ARINC 429, high speed' });
  });

  it('draws a straight link between facing card edges, transmitter from the discrete link', () => {
    expect(linkEnds(p, p.buses.find((b) => b.name === 'DISC-J4')!)).toMatchObject({ from: { id: 'FCC-A' }, to: { id: 'FCC-B' } });
    const [l] = lineFor('DISC-J4');
    expect(l.points).toEqual([[680, 260], [795, 260]]);
    expect(g.labels.find((x) => x.bus === 'DISC-J4')).toMatchObject({ x: 704, y: 232, w: 72 });
  });

  it('draws a stub as a dashed box with a dashed line to its device', () => {
    expect(g.boxes.find((x) => x.bus === 'RS422-M1')).toMatchObject({ kind: 'stub', x: 64, y: 512, w: 296, summary: 'RS-422 · draft, 1 device' });
    const [l] = lineFor('RS422-M1');
    expect(l).toMatchObject({ dashed: true, points: [[360, 532], [480, 532]] });
  });

  it('summarises bars from the model', () => {
    expect(busSummary(p, p.buses[0])).toBe('CAN, 500 kbit/s · 4 devices · 5 messages');
    expect(g.boxes.find((x) => x.bus === 'ETH-AV1')!.summary).toBe('Ethernet, 100 Mbit/s · 2 devices · 1 message');
  });

  it('follows the model when a device moves', () => {
    const moved = { ...p, devices: p.devices.map((d) => (d.id === 'EICAS' ? { ...d, diagram: { x: 1000, y: 100 } } : d)) };
    const [l] = topology(moved).lines.filter((x) => x.bus === 'A429-TX3');
    expect(l.points).toEqual([[260, 216], [260, 52], [1100, 52], [1100, 95]]);
  });

  it('bounds enclose everything with padding', () => {
    expect(g.bounds).toEqual({ x: 40, y: 116, w: 1360, h: 596 });
  });
});

describe('Topology screen', () => {
  it('links cards and buses, and lists buses in a text alternative', () => {
    render(<ProjectProvider><Topology param="CAN-A" /></ProjectProvider>);
    expect(screen.getByRole('link', { name: /ADC-1\s*Air data computer/ }).getAttribute('href')).toBe('#/devices/ADC-1');
    const can = screen.getAllByRole('link', { name: 'CAN-A' });
    expect(can[0].getAttribute('href')).toBe('#/buses/CAN-A');
    expect(can[0].getAttribute('aria-current')).toBe('true');
    expect(screen.getByRole('link', { name: 'A429-TX3 · ARINC 429, high speed' }).getAttribute('href')).toBe('#/buses/A429-TX3');
    const alt = screen.getByTestId('topology-text').textContent!;
    expect(alt).toContain('CAN-A: CAN, 500 kbit/s. Shared by ADC-1, FCC-A, FCC-B and DCU.');
    expect(alt).toContain('A429-TX3: ARINC 429, high speed. Link from ADC-1 to EICAS.');
    expect(alt).toContain('RS422-M1: RS-422, 115200 baud. Draft. Attached to DCU.');
    expect(screen.getByTestId('topology-canvas').style.width).toBe('1360px');
  });
});
