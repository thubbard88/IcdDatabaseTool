import { describe, expect, it } from 'vitest';
import { named } from '../src/storage/names';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { errorCount, runChecks, warningCount } from '../src/webview/lib/checks';
import { fromFiles, toFiles } from './present';

const report = runChecks(sampleProject());
const find = (r: ReturnType<typeof runChecks>, item: string) => r.findings.filter((f) => f.item === item);

describe('sample project', () => {
  it('has 3 errors, 16 warnings and 1 note', () => {
    expect(errorCount(report)).toBe(3);
    expect(warningCount(report)).toBe(16);
    expect(report.findings).toHaveLength(20);
  });
  it('errors come before warnings', () => {
    expect(report.findings.map((f) => f.level)).toEqual(['Error', 'Error', 'Error', ...Array(16).fill('Warning'), 'Info']);
  });
  it('FCC_ModeCmd: EICAS on no bus that carries it', () => {
    // That it is not defined yet is a finding of its own (#307).
    const f = find(report, 'FCC_ModeCmd').filter((x) => x.rule !== 'subscription-unavailable');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: 'Error', where: 'routing', text: 'EICAS is a receiver of it, but is on no bus that carries this message.' });
  });
  it('AirData_Status on CAN-A: 3 signals 1.3 ms past their 40 ms end-to-end limit', () => {
    const f = find(report, 'AirData_Status on CAN-A')[0];
    expect(f).toMatchObject({ level: 'Error', where: 'timing', text: '3 signals to FCC-A can arrive 1.3 ms past their 40 ms end-to-end limit, by estimate.' });
    // FCC-B has no sampling rate, so it is reported as open, not as late.
    expect(f.devices).toEqual(['FCC-A']);
  });
  it('AirData_Status on A429-TX3: 2 signals 1.4 ms past', () => {
    const f = find(report, 'AirData_Status on A429-TX3')[0];
    expect(f).toMatchObject({ level: 'Error', where: 'timing' });
    expect(f.text).toMatch(/^2 signals can arrive 1\.4 ms past /);
    expect(f.devices).toEqual(['EICAS']);
  });
  it('Crew_Alerts has no subscriber', () => {
    const f = find(report, 'Crew_Alerts');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: 'Warning', where: 'routing', text: 'Published on ETH-AV1 but no LRU is a receiver of it.' });
  });
  it('RS422-M1 has only one LRU', () => {
    expect(find(report, 'RS422-M1')[0]).toMatchObject({ level: 'Warning', where: 'buses', devices: ['DCU'], text: 'Only one LRU is attached. A link needs at least two.' });
  });
  it('12 ports have no connector pins', () => {
    const f = report.findings.find((x) => x.where === 'connectors')!;
    expect(f.level).toBe('Warning');
    expect(f.text).toBe('12 ports have no connector pins yet.');
    expect(f.devices).toEqual(['ADC-1', 'FCC-B', 'EICAS', 'DCU', 'SPT-L', 'PTA']);
  });
  it('FCC-A: 11 of 16 signals not mapped', () => {
    expect(find(report, 'FCC-A')[0]).toMatchObject({ level: 'Warning', where: 'software', text: '11 of 16 signals are not mapped to Flight software.' });
  });
  // Not the rate of every periodic signal: EICAS is only on A429-TX3, where no label carries [Air Data Valid].
  it('rules pass, for buses and for analog links', () => {
    expect(report.passing).toEqual([
      'Every reference points to a record that exists',
      'Signal names and IDs are unique',
      'No signal has a minimum above its maximum',
      'No message holds a retired signal',
      'Every message has exactly one publisher',
      'No fields overlap in any frame or word',
      'Every frame and field fits its payload',
      'Every field assessed holds its signal’s full range and resolution',
      'Every name can be used in code',
      'Every frame ID set is valid and used once',
      'Every frame is sent often enough for the specified delay of its signals',
      'Every analog link has one channel for each signal and no frames',
      'Every signal on an analog link is a number',
      'Every analog channel joins the publisher to receivers on its link',
      'The ends of every analog channel are wired the same way',
      'Every analog scaling covers its signal’s range',
      'Every analog signal fits the range of each end',
      'Every analog converter resolves its signal finely enough',
      'No analog converter can miss codes',
      'Every analog signal is converted at least as fast as it needs',
      'Every A/D input samples faster than twice its signal’s bandwidth',
      'Every analog converter can keep its schedule',
      'Every anti-alias filter suits its sample rate and signal',
      'Every D/A output settles within its update period',
      'Every analog source is updated often enough for the specified delay of its signal',
      'Every bus is under its load limit',
      'No pin is used twice',
    ]);
  });
});

describe('failing rules', () => {
  const mod = (fn: (p: Project) => void) => { const p = sampleProject(); fn(p); return runChecks(p); };
  it('minimum above maximum, written by hand in the files', () => {
    const found = (min: number, max: number, more: Partial<Project['signals'][number]> = {}) => {
      const p = sampleProject();
      const q = named(fromFiles(toFiles({ ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, min, max, ...more })) })));
      return runChecks(q).findings.filter((f) => f.rule === 'range');
    };
    expect(found(450, 30)).toEqual([expect.objectContaining({ id: 'range:ICD-SIG-0611', level: 'Error', text: 'The minimum, 450, is above the maximum, 30.', targets: [expect.objectContaining({ screen: 'signals', param: 'ICD-SIG-0611' })] })]);
    expect(found(30, 450)).toEqual([]);
    expect(found(0, 0)).toEqual([]);
    expect(found(450, 30, { retiredBy: 'ICD-SIG-0612' })).toEqual([]);
  });

  it('duplicate signal names and ids', () => {
    const r = mod((p) => { p.signals.push({ ...p.signals[0], id: 'NEW' }); p.signals.push({ ...p.signals[1], name: 'other' }); });
    expect(r.passing).not.toContain('Signal names and IDs are unique');
    expect(r.findings.filter((f) => f.where === 'signals').map((f) => f.item).sort()).toEqual(['ICD-SIG-0612', '[Calibrated Airspeed]'].sort());
  });
  it('a retired signal sharing a name is not a duplicate (sample)', () => {
    expect(report.passing).toContain('Signal names and IDs are unique');
  });
  it('message with no publisher', () => {
    const r = mod((p) => { p.roles['ICD-MSG-0150'] = {}; });
    expect(r.passing).not.toContain('Every message has exactly one publisher');
    expect(r.findings.some((f) => f.item === 'FCC_ModeCmd' && f.text === 'No LRU publishes this message.')).toBe(true);
  });
  it('message with two publishers', () => {
    const r = mod((p) => { p.roles['ICD-MSG-0143']['FCC-A'] = 'P'; });
    expect(r.passing).not.toContain('Every message has exactly one publisher');
    expect(r.findings.find((f) => f.item === 'AirData_Rates')!.text).toBe('2 LRUs publish this message. It needs exactly one.');
  });
  it('overlapping layout fields', () => {
    const r = mod((p) => { p.realizations[0].frames[0].layout!.fields[1].start = 10; });
    expect(r.passing).not.toContain('No fields overlap in any frame or word');
    expect(r.findings.find((f) => f.where === 'messages')).toMatchObject({ item: 'AirData_Status on CAN-A', record: 'ICD-PHY-0301', level: 'Error', text: '[Calibrated Airspeed] and [Baro Altitude] overlap.' });
  });
  it('field too narrow for the range', () => {
    const r = mod((p) => { p.realizations[0].frames[0].layout!.fields[0].len = 8; });
    expect(r.passing).not.toContain('Every field assessed holds its signal’s full range and resolution');
    expect(r.findings.find((f) => f.item === '[Calibrated Airspeed] on CAN-A')!.text).toMatch(/^The field does not hold it: it needs [\d.]+ kt but the highest it can hold is 15\.9375 kt\.$/);
  });
  it('field without code is unassessed, not passed', () => {
    const r = mod((p) => { p.realizations[0].frames[0].layout!.fields[0].code = undefined; p.realizations[0].frames[0].layout!.fields[0].len = 1; });
    expect(r.unassessed.some((u) => u.item === '[Calibrated Airspeed] on CAN-A' && u.text.includes('no code entry'))).toBe(true);
  });
  it('over-limit bus', () => {
    const r = mod((p) => { p.buses[0].loadLimitPct = 5; });
    expect(r.passing).not.toContain('Every bus is under its load limit');
    const f = r.findings.find((x) => x.item === 'CAN-A' && x.where === 'buses')!;
    expect(f).toMatchObject({ level: 'Error', text: 'Load is 9.8%, over the 5% limit.' });
    expect(f.devices).toEqual(['ADC-1', 'FCC-A', 'FCC-B', 'DCU']);
  });
  it('duplicate pin names', () => {
    const r = mod((p) => { p.connectors[0].pins['4'] = ['CAN1_H', 'CAN-A', '', '', '']; });
    expect(r.passing).not.toContain('No pin is used twice');
    expect(r.findings.find((f) => f.where === 'connectors' && f.level === 'Error')!.item).toBe('FCC-A J1 CAN1_H');
  });
  it('LRU on no carrier bus', () => {
    const r = mod((p) => { p.roles['ICD-MSG-0170']['FCC-A'] = 'S'; });
    expect(r.findings.some((f) => f.item === 'Crew_Alerts' && f.text === 'FCC-A is a receiver of it, but is on no bus that carries this message.')).toBe(true);
  });
  it('fully mapped LRU is not flagged', () => {
    const r = mod((p) => {
      p.mappings = p.messages.flatMap((m) => m.signalIds.map((s) => ({ device: 'FCC-A', signalId: s, variable: 'v', type: 't', requirement: 'r' })));
    });
    expect(r.findings.some((f) => f.where === 'software')).toBe(false);
  });
  it('no mapping at all is not flagged', () => {
    expect(mod((p) => { p.mappings = []; }).findings.some((f) => f.where === 'software')).toBe(false);
  });
});

describe('empty project parts', () => {
  const empty = (): Project => ({ ...sampleProject(), signals: [], messages: [], devices: [], buses: [], realizations: [], roles: {}, mappings: [], connectors: [], discreteLinks: [] });
  it('fully empty has no findings and every rule passes', () => {
    const r = runChecks(empty());
    expect(r.findings).toEqual([]);
    // Rules with nothing to judge do not claim a pass.
    expect(r.passing).toHaveLength(11);
    expect(r.passing).not.toContain('Every field assessed holds its signal’s full range and resolution');
  });
  it('no realizations: no timing or overlap findings, but routing errors remain', () => {
    const p = sampleProject(); p.realizations = [];
    const r = runChecks(p);
    expect(r.findings.some((f) => f.where === 'timing')).toBe(false);
    expect(r.findings.some((f) => f.where === 'routing' && f.level === 'Error')).toBe(true);
  });
  it('no devices: buses with no LRUs warn about attachment', () => {
    const p = sampleProject(); p.devices = [];
    expect(runChecks(p).findings.filter((f) => f.where === 'buses')).toHaveLength(4);
  });
  it('counts on an empty report', () => {
    expect(errorCount({ findings: [] })).toBe(0);
    expect(warningCount({ findings: [] })).toBe(0);
  });
});
