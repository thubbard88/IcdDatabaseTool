import { describe, expect, it } from 'vitest';
import { suggestFor } from '../src/webview/lib/suggestMappings';
import { sampleProject } from '../src/webview/model/sample';

const CAS = 'ICD-SIG-0611';

describe('Suggest names', () => {
  it('takes only an instance off the name of an LRU', () => {
    const p = sampleProject();
    const named = (id: string) => suggestFor({ ...p, mappings: [], devices: p.devices.map((d) => (d.id === 'ADC-1' ? { ...d, id } : d)), roles: Object.fromEntries(Object.entries(p.roles).map(([m, r]) => [m, Object.fromEntries(Object.entries(r).map(([d, x]) => [d === 'ADC-1' ? id : d, x]))])) as typeof p.roles }, CAS).find((x) => x.device === id)!.variable;
    expect(['DCU', 'EICAS', 'FCC-B', 'ADC-12', 'ADC2'].map(named).map((v) => v.split(/_(?:in|out)\./)[0])).toEqual(['dcu', 'eicas', 'fcc', 'adc', 'adc']);
  });
});
