import { describe, expect, it } from 'vitest';
import { named } from '../../src/storage/names';
import { keptDesign, withDesign } from '../../src/storage/records';
import { generateHeader } from '../../src/webview/lib/codegen';
import { simulinkFiles } from '../../src/webview/lib/simulink/files';
import { sampleProject } from '../../src/webview/model/sample';
import { redundantExample } from '../../src/webview/model/sampleRedundant';
import { copy } from './fixtures';

/* The MATLAB files where several LRUs send one message definition. */

const lru = (name: string) => simulinkFiles(redundantExample()).find((f) => f.kind === 'lru' && f.of === name)!;
const rows = (text: string, field: string) => { const from = text.indexOf(`icd.${field} = makeRows(`); return text.slice(from, text.indexOf('});', from)).split('\n').slice(1).map((l) => [...l.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1])).filter((r) => r.length); };

describe('an LRU that reads one definition from two others', () => {
  const file = lru('FCC-2');
  const text = file.make!();
  it('has bus objects for each source', () => {
    expect(file.ready).toBe(true);
    expect(file.parts.map((x) => x.title)).toEqual(expect.arrayContaining(['AirData_Status from ADC-L', 'AirData_Status from ADC-C']));
    for (const name of ['CAN_A_AirData_Status_ADC_L', 'CAN_B_AirData_Status_ADC_C']) for (const x of [`icd.values.${name} =`, `icd.raw.${name}_raw =`]) expect(text.split(x)).toHaveLength(2);
  });
  it('has the variable of each source with its own object', () => {
    const p = redundantExample();
    const own = p.mappings.filter((m) => m.device === 'FCC-2');
    const got = rows(text, 'mappings').map(([, object, , signal, variable]) => `${object} ${signal} ${variable}`);
    const sender = new Map(p.records!.subscriptions.map((s) => [s.id, p.records!.messages.find((m) => m.id === s.messageId)!.code]));
    expect(got.sort()).toEqual(own.map((m) => `CAN_${sender.get(m.subscriptionId!)!.at(-1) === 'L' ? 'A' : 'B'}_AirData_Status_${sender.get(m.subscriptionId!)} ${m.signalId} ${m.variable}`).sort());
    expect(new Set(own.map((m) => m.variable)).size).toBe(own.length);
  });
});

it('a message on an analog link is named after its LRU too, as in the C header', () => {
  const base = sampleProject();
  const d = copy(keptDesign(base));
  const bus = base.buses.find((b) => b.name === 'ANA-SPL')!;
  const { messageId } = base.realizations.find((r) => r.bus === bus.name)!;
  d.messages.find((m) => m.id === messageId)!.code = 'SPT_L';
  const p = named(withDesign(base, d));
  const [{ name }] = generateHeader(p, bus.name, 'c', 'values').context.analog;
  expect(name).toMatch(/_SPT_L$/);
  expect(simulinkFiles(p).find((f) => f.kind === 'bus' && f.of === bus.name)!.make!()).toContain(`icd.values.ANA_SPL_${name} =`);
});
