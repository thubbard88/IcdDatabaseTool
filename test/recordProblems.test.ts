// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { recordProblems } from '../src/storage/validate';
import { toInstances } from '../src/webview/lib/instances/form';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import { sampleDesign, threeAdcs, withConfiguration } from './instances/fixtures';

describe('references between the records of format 4', () => {
  const start = () => withConfiguration().d;
  const problems = (change: (d: InstanceDesign) => void) => { const d = start(); change(d); return recordProblems(d).map((x) => `${x.item}: ${x.text}`); };
  it('are right in a design made by the editors', () => {
    for (const d of [start(), threeAdcs().d, toInstances(sampleDesign())]) expect(recordProblems(d)).toEqual([]);
  });
  it.each<[string, (d: InstanceDesign) => void, RegExp]>([
    ['a definition twice', (d) => { d.definitions.push(d.definitions[0]); }, /ICD-DEF-5001: More than one definition has this ID/],
    ['a subscription twice', (d) => { d.subscriptions.push(d.subscriptions[0]); }, /ICD-SUB-.*More than one subscription has this ID/],
    ['a port twice', (d) => { d.devices[0].ports.push(d.devices[0].ports[0]); }, /FCC-1: More than one port has the ID P1/],
    ['a label twice', (d) => { d.definitions[0].revisions.push({ ...d.definitions[0].revisions[0], id: 'ICD-DEF-5001-R9' }); }, /ICD-DEF-5001: More than one revision has the label 1\.2/],
    ['no revision', (d) => { d.definitions[0].revisions = []; }, /ICD-DEF-5001: Has no revision/],
    ['a revision made from one that is gone', (d) => { d.definitions[0].revisions[0].basedOn = 'ICD-DEF-5001-R0'; }, /Refers to revision ICD-DEF-5001-R0/],
    ['an output of a definition that is gone', (d) => { d.interfaces[0].revisions[0].outputs[0].definition = 'ICD-DEF-1-R1'; }, /Refers to definition revision ICD-DEF-1-R1/],
    ['an output with an encoding that is gone', (d) => { d.interfaces[0].revisions[0].outputs[0].encodings = ['E']; }, /Refers to encoding E,/],
    ['an input that accepts what is gone', (d) => { d.interfaces[0].revisions[0].inputs[0].accepts = ['ICD-DEF-1-R1']; }, /Refers to definition revision ICD-DEF-1-R1/],
    ['an interface for hardware that is gone', (d) => { d.interfaces[0].revisions[0].typeIds = ['ICD-LRU-1']; }, /Refers to LRU type ICD-LRU-1/],
    ['a port type that is gone', (d) => { d.interfaces[0].revisions[0].inputs[0].ports = ['CAN9']; }, /Refers to port type CAN9/],
    ['a frame that the encoding does not have', (d) => { d.realizations[0].frames[0].of = 'F9'; }, /Refers to frame F9/],
    ['a definition nobody publishes, with a signal that is gone', (d) => { d.definitions.push({ id: 'ICD-DEF-9', revisions: [{ ...d.definitions[0].revisions[0], id: 'ICD-DEF-9-R1', signalIds: ['ICD-SIG-1'] }] }); }, /ICD-DEF-9-R1: Refers to signal ICD-SIG-1/],
  ])('name %s', (_what, change, wanted) => {
    expect(problems(change).join('\n')).toMatch(wanted);
  });
});
