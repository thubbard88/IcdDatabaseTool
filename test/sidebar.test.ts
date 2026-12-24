import { describe, expect, it } from 'vitest';
import { sidebarTree } from '../src/extension/sidebarTree';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import { SCREENS } from '../src/webview/lib/router';

describe('side bar tree', () => {
  const tree = sidebarTree(sampleProject());
  const section = (label: string) => tree.find((n) => n.label === label)!;

  it('lists every screen, in the same order as the nav', () => {
    expect(section('Screens').children!.map((n) => n.open!.screen)).toEqual(SCREENS.map((s) => s.id));
    expect(section('Screens').children!.map((n) => n.label)).toEqual(SCREENS.map((s) => s.label));
  });

  it('groups messages under their subsystems and opens the one selected', () => {
    const air = section('Messages').children!.find((n) => n.label === 'Air data')!;
    expect(air.children!.map((n) => n.label)).toEqual(['AirData_Status', 'AirData_Rates']);
    expect(air.children![0].open).toEqual({ screen: 'messages', param: 'ICD-MSG-0142' });
    expect(section('Messages').children!.find((n) => n.label === 'Engine control (EEC)')!.expanded).toBe(false);
  });

  it('opens devices, buses and signals on their own screens', () => {
    expect(section('Devices').children!.map((n) => n.open)).toContainEqual({ screen: 'devices', param: 'FCC-A' });
    expect(section('Buses').children!.find((n) => n.label === 'CAN-A')!.open).toEqual({ screen: 'buses', param: 'CAN-A' });
    expect(section('Buses').children!.find((n) => n.label === 'DISC-J4')!.open!.screen).toBe('discretes');
    expect(section('Signals').description).toBe('16');
    expect(section('Signals').children!.find((n) => n.description === 'ICD-SIG-0614 · retired')).toBeTruthy();
  });

  it('says so when the data cannot be read, rather than showing an empty project', () => {
    const broken = sidebarTree(undefined);
    expect(broken.map((n) => n.label)).toEqual(['Screens', 'The data could not be read']);
    expect(sidebarTree(emptyProject()).find((n) => n.label === 'Devices')!.description).toBe('0');
  });
});
