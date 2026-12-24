import { describe, expect, it } from 'vitest';
import { sampleProject } from '../src/webview/model/sample';
import { coverage, deviceMessages } from '../src/webview/lib/coverage';

const p = sampleProject();

describe('coverage', () => {
  it('FCC-A is 5 of 16', () => {
    expect(coverage(p, 'FCC-A')).toEqual({ mapped: 5, total: 16 });
  });
  it('per message: 3/6, 0/3, 2/2, 0/2, 0/2, 0/1', () => {
    const dm = deviceMessages(p, 'FCC-A');
    expect(dm.map((m) => [m.message.name, m.mapped, m.signals.length])).toEqual([
      ['AirData_Status', 3, 6], ['AirData_Rates', 0, 3], ['FCC_ModeCmd', 2, 2], ['SurfacePos_Left', 0, 2], ['SurfacePos_Right', 0, 2], ['PitchTrim_Cmd', 0, 1],
    ]);
    expect(dm.map((m) => m.role)).toEqual(['S', 'S', 'P', 'S', 'S', 'P']);
  });
  it('buses per message', () => {
    const dm = deviceMessages(p, 'FCC-A');
    expect(dm[0].buses).toEqual(['CAN-A']);
    expect(deviceMessages(p, 'ADC-1')[0].buses).toEqual(['CAN-A', 'A429-TX3']);
  });
  it('mapping attaches to the signal', () => {
    const s = deviceMessages(p, 'FCC-A')[0].signals[0];
    expect(s.mapping?.variable).toBe('adc_in.cas_kt');
    expect(deviceMessages(p, 'FCC-A')[0].signals[3].mapping).toBeUndefined();
  });
  it('a device with mappings only counts its own', () => {
    expect(coverage(p, 'FCC-B')).toEqual({ mapped: 0, total: 15 });
  });
  it('device with no roles or unknown device', () => {
    expect(coverage(p, 'nope')).toEqual({ mapped: 0, total: 0 });
    expect(deviceMessages(p, 'nope')).toEqual([]);
  });
  it('message with no signals counts zero', () => {
    expect(coverage(p, 'EICAS').total).toBe(6 + 2 + 0);
  });
  it('dangling signal ids are skipped', () => {
    const q = sampleProject();
    q.messages[0].signalIds.push('missing');
    expect(coverage(q, 'FCC-A').total).toBe(16);
  });
  it('empty project', () => {
    expect(coverage({ ...p, messages: [], roles: {}, mappings: [] }, 'FCC-A')).toEqual({ mapped: 0, total: 0 });
  });
});
