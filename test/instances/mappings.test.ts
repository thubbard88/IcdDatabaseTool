import { describe, expect, it } from 'vitest';
import { withDesign } from '../../src/storage/records';
import { existingMessage, newDraft, reviewOf } from '../../src/webview/lib/addSignalReview';
import { coverage, deviceMessages } from '../../src/webview/lib/coverage';
import { endToEnd } from '../../src/webview/lib/endToEnd';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { signalTrace, softwareFor, withoutVariable } from '../../src/webview/lib/signalCatalogue';
import { applyCsv, CSV_HEADER, mappingsToCsv } from '../../src/webview/lib/softwareCsv';
import { fillMappings, suggestFor } from '../../src/webview/lib/suggestMappings';
import { sampleProject } from '../../src/webview/model/sample';
import type { Project, SoftwareMapping } from '../../src/webview/model/types';
import { copy, threeAdcs } from './fixtures';

const s = threeAdcs();
const cas = s.d.signals.find((x) => x.name === '[Calibrated Airspeed]')!.id;
const open = (d: InstanceDesign): Project => withDesign(sampleProject(), d);
const base = open(s.d);
const sub = (i: number) => s.d.subscriptions.find((x) => x.messageId === s.messages[i] && x.device === s.fccs[1])!.id;
const [fromL, fromC] = [sub(0), sub(1)];
const map = (variable: string, subscriptionId?: string): SoftwareMapping => ({ device: 'FCC-2', signalId: cas, variable, type: 'float32', requirement: '', ...(subscriptionId ? { subscriptionId } : {}) });
const withMappings = (...mappings: SoftwareMapping[]): Project => ({ ...base, mappings });
const variables = (p: Project) => softwareFor(p, cas).filter((u) => u.device === 'FCC-2').map((u) => [u.source, u.mapping?.variable]);

describe('a variable for one of two sources', () => {
  it('counts for that one only', () => {
    for (const p of [withMappings(map('l', fromL)), withMappings(map('l'))]) {
      expect(coverage(p, 'FCC-2')).toEqual({ mapped: 1, total: 12 });
      expect(deviceMessages(p, 'FCC-2').map((m) => m.mapped)).toEqual([1, 0]);
      expect(variables(p)).toEqual([['ADC-L', 'l'], ['ADC-C', undefined]]);
    }
  });
  it('is a use of its own, with its own message, and only where there are two', () => {
    const uses = softwareFor(base, cas);
    expect(uses.map((u) => [u.device, u.source, u.subscriptionId, u.messages.map((m) => m.id)]).filter(([d]) => d === 'FCC-2')).toEqual([['FCC-2', 'ADC-L', fromL, [s.messages[0]]], ['FCC-2', 'ADC-C', fromC, [s.messages[1]]]]);
    expect(uses.filter((u) => ['FCC-1', 'FCC-4'].includes(u.device) && u.source !== undefined)).toEqual([]);
    expect(softwareFor(sampleProject(), cas).some((u) => 'subscriptionId' in u)).toBe(false);
  });
  it('is named where the other one is missing', () => {
    const p = withMappings(map('l', fromL));
    const software = endToEnd(p, signalTrace(p, cas)!).find((x) => x.key === 'software');
    expect(JSON.stringify(software)).toContain('No software variable in FCC-2 from ADC-C.');
    expect(JSON.stringify(software)).not.toContain('FCC-2 from ADC-L');
  });
  it('is apart from what the LRU sends of the same definition', () => {
    const d = copy(s.d);
    d.messages[2].publisher = s.fccs[1];
    const p = { ...open(d), mappings: [map('out'), map('l', fromL)] };
    expect(new Map(variables(p) as [string, string][])).toEqual(new Map([['ADC-L', 'l'], ['ADC-C', undefined], [undefined, 'out']]));
  });
});

describe('suggested names', () => {
  it('say the source, and give each its own simulation signal', () => {
    const mine = suggestFor(base, cas).filter((x) => x.device === 'FCC-2');
    expect(mine.map((x) => [x.variable, x.simulation, x.subscriptionId])).toEqual([
      ['adc_l_in.calibrated_airspeed_kt', 'sim/adcl/calibrated_airspeed_kt', fromL], ['adc_c_in.calibrated_airspeed_kt', 'sim/adcc/calibrated_airspeed_kt', fromC],
    ]);
  });
  it('fill what is missing and keep what is there', () => {
    const p = fillMappings(withMappings(map('mine', fromC)), [cas]);
    expect(variables(p)).toEqual([['ADC-L', 'adc_l_in.calibrated_airspeed_kt'], ['ADC-C', 'mine']]);
    expect(p.mappings.filter((m) => m.device === 'FCC-2').map((m) => m.subscriptionId)).toEqual([fromC, fromL]);
    expect(fillMappings(p, [cas])).toBe(p);
  });
});

describe('the CSV file', () => {
  const full = withMappings(map('l', fromL), map('c', fromC));
  it('brings back what it was made from, by source', () => {
    const text = mappingsToCsv(full, 'FCC-2');
    expect(text.split('\n')[0]).toBe([...CSV_HEADER, 'subscription'].join(','));
    // Into a project without them each gets its path.
    expect(applyCsv(withMappings(), 'FCC-2', text).mappings).toEqual(full.mappings.map((m) => expect.objectContaining({ ...m, frameId: expect.any(String) })));
    expect(applyCsv(full, 'FCC-2', text).mappings).toEqual(full.mappings);
  });
  it('skips a row that does not say which of two it is for, and one for a source that is not there', () => {
    const row = (sources: string) => applyCsv(full, 'FCC-2', `signal_id,variable${sources}`);
    expect(row(`\n${cas},x`)).toEqual({ mappings: full.mappings, applied: 0, skipped: 1 });
    expect(row(`,subscription\n${cas},x,ICD-SUB-0-0`)).toMatchObject({ applied: 0, skipped: 1 });
    expect(row(`,subscription\n${cas},x,${fromC}`).mappings.map((m) => m.variable)).toEqual(['l', 'x']);
  });
  it('needs no column where there is one source, and has none', () => {
    expect(mappingsToCsv(base, 'FCC-1').split('\n')[0]).toBe(CSV_HEADER.join(','));
    expect(applyCsv(base, 'FCC-1', `signal_id,variable\n${cas},x`)).toMatchObject({ applied: 1, skipped: 0 });
    const only = s.d.subscriptions.find((x) => x.device === s.fccs[0])!.id;
    const named = { ...base, mappings: [{ ...map('old', only), device: 'FCC-1' }] };
    expect(applyCsv(named, 'FCC-1', `signal_id,variable\n${cas},x`).mappings).toMatchObject([{ variable: 'x', subscriptionId: only }]);
  });
});

describe('what Add signal says is still to do', () => {
  const lacking = (p: Project) => withoutVariable(p, s.messages[0], cas).map((u) => [u.device, u.source]);
  it('names the source that has no variable, and not one that has', () => {
    const fcc2 = (p: Project) => lacking(p).filter(([d]) => d === 'FCC-2');
    expect(fcc2(withMappings())).toEqual([['FCC-2', 'ADC-L'], ['FCC-2', 'ADC-C']]);
    expect(fcc2(withMappings(map('l', fromL)))).toEqual([['FCC-2', 'ADC-C']]);
    expect(fcc2(withMappings(map('l', fromL), map('c', fromC)))).toEqual([]);
    expect(fcc2(withMappings(map('', fromL), map('c', fromC)))).toEqual([['FCC-2', 'ADC-L']]);
  });
  it('is in the review of a signal that joins a message of several LRUs', () => {
    const p = open(threeAdcs({ released: false }).d);
    const d = newDraft(p, s.messages[0]);
    const { unmapped } = reviewOf(p, { ...d, message: { ...d.message, ...existingMessage(p, s.messages[0]) }, signal: { ...d.signal, mode: 'new', name: '[New]', type: 'float' } });
    expect(unmapped).toEqual(expect.arrayContaining(['ADC-L', 'ADC-C', 'ADC-R', 'FCC-1', 'FCC-2 from ADC-L', 'FCC-2 from ADC-C', 'FCC-3 from ADC-C', 'FCC-3 from ADC-R', 'FCC-4']));
    expect(unmapped).toHaveLength(9);
  });
});
