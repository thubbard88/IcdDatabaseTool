import { describe, expect, it } from 'vitest';
import { connect, portsAgree, unconnected, type PortChoice } from '../src/webview/lib/connect';
import type { Project } from '../src/webview/model/types';
import { sampleProject } from '../src/webview/model/sample';
import { portsProject } from './portsProject';

const p = portsProject(sampleProject());
const at = (device: string, port: string, role?: PortChoice['role']): PortChoice => ({ device, port, role });
const NEW = { name: 'NEW-1', protocol: 'ARINC 429' };
const link = (a: PortChoice, b: PortChoice) => portsAgree(p, [a, b], NEW);
const wired = (q: Project, device: string) => q.devices.find((d) => d.id === device)!.ports;

describe('whether ports agree', () => {
  it('joins a transmitter and a receiver, and says why each line holds', () => {
    const a = link(at('A', 'OUT'), at('B', 'IN'));
    expect(a.reason).toBeUndefined();
    expect(a.lines.map((x) => x.state)).toEqual(['yes', 'yes', 'yes']);
    const q = connect(p, [at('A', 'OUT'), at('B', 'IN')], NEW);
    expect(q.buses.at(-1)!.name).toBe('NEW-1');
    expect(wired(q, 'A')).toEqual([{ name: 'OUT', bus: 'NEW-1', portId: 'OUT' }]);
  });
  it('refuses another protocol with the reason, and changes nothing', () => {
    expect(link(at('A', 'OUT'), at('C', 'C')).reason).toBe('C C is CAN, but NEW-1 is ARINC 429.');
    expect(connect(p, [at('A', 'OUT'), at('C', 'C')], NEW)).toBe(p);
  });
  it('refuses a speed that the other does not support, and takes the one both do', () => {
    expect(link(at('A', 'OUT'), at('S', 'IN')).reason).toContain('but S IN supports only 12.5 kbit/s.');
    expect(connect(p, [at('L', 'OUT'), at('S', 'IN')], NEW).buses.at(-1)!.bitRate).toBe(12500);
  });
  it('refuses two transmitters and two receivers', () => {
    expect(link(at('A', 'OUT'), at('A2', 'OUT')).reason).toContain('already has a transmitter, A OUT.');
    expect(link(at('B', 'IN'), at('S', 'IN')).reason).toContain('Both ports only receive');
  });
  it('refuses a second transmitter on a bus that has one, and a port that is wired', () => {
    const q = connect(p, [at('A', 'OUT'), at('B', 'IN')], NEW);
    expect(portsAgree(q, [at('A2', 'OUT')], { bus: 'NEW-1' }).reason).toContain('already has a transmitter');
    expect(portsAgree(q, [at('A', 'OUT')], { bus: 'NEW-1' }).reason).toBe('A OUT is already on NEW-1.');
  });
  it('says what a port does not state, and keeps the role given', () => {
    const ports = [at('N', 'TX9', 'Transmitter'), at('B', 'IN')];
    const a = portsAgree(p, ports, NEW);
    expect(a.reason).toBeUndefined();
    expect(a.lines.filter((x) => x.state === 'unknown').map((x) => x.text)).toContain('Protocol not stated for N TX9.');
    expect(wired(connect(p, ports, NEW), 'N')).toEqual([{ name: 'TX9', bus: 'NEW-1', role: 'Transmitter' }]);
  });
  it('asks for a name of a new port and a free name of a new link', () => {
    expect(link(at('N', ''), at('B', 'IN')).reason).toContain('Name the port');
    expect(portsAgree(p, [at('A', 'OUT'), at('B', 'IN')], { ...NEW, name: p.buses[0].name }).reason).toContain('already exists');
  });
  it('lists the ports on no bus', () => {
    expect(unconnected(p).some((e) => e.device === 'A')).toBe(true);
  });
});
