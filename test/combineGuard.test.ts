import { afterEach, expect, it, vi } from 'vitest';
import { combine, newCombination, planOf, withPairs, withPorts, withSetting } from '../src/webview/lib/combine';
import { toInstances } from '../src/webview/lib/instances/form';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import { copy, giver } from './instances/fixtures';
import { ADC1, ADC2, ADC3, STATUS, threeCopies } from './instances/threeCopies';

/* The last guard of Combine LRUs. No edit is known that gets as far as this, so one of the steps is made to do something wrong. */

let fault: ((d: InstanceDesign) => void) | undefined;
vi.mock('../src/webview/lib/instances/consolidate', async (original) => {
  const real = await original<typeof import('../src/webview/lib/instances/consolidate')>();
  return {
    ...real,
    consolidate: (...args: Parameters<typeof real.consolidate>) => {
      const made = real.consolidate(...args);
      if (!fault || made.problems.length) return made;
      const design = copy(made.design);
      fault(design);
      return { ...made, design };
    },
  };
});
afterEach(() => { fault = undefined; });

const d = toInstances(threeCopies());
const x = withSetting(withPairs(d, withPorts(d, { ...newCombination({ model: ADC1 }), others: [ADC2, ADC3], typeName: 'ADC-500', name: 'Air data' })), STATUS[0], 'address', true);
const REFUSED = 'This would change more than names, so it is not done.';

it('goes through when every step does what it should', () => {
  expect(combine(x)(d, giver()).problems).toEqual([]);
});
it.each<[string, (y: InstanceDesign) => void]>([
  ['the wiring of another LRU', (y) => { y.devices.find((z) => z.id === 'ICD-DEV-0004')!.ports.find((z) => z.name === 'CAN9')!.bus = ''; }],
  ['the name of a message that is not listed', (y) => { y.definitions.find((z) => z.id === 'ICD-DEF-0164')!.revisions[0].name += '_X'; }],
  ['a requirement of a message that is shared', (y) => { const m = y.messages.find((z) => z.id === STATUS[0])!; y.definitions.flatMap((z) => z.revisions).find((z) => z.id === m.definition)!.requirements = [{ id: 'SYS-9', title: 'x' }]; }],
])('changes nothing when a step also changed %s', (_what, change) => {
  fault = change;
  expect(planOf(d, x, giver()).problems[4].map((p) => p.text)).toEqual([REFUSED]);
  const made = combine(x)(d, giver());
  expect(made.problems).toEqual([REFUSED]);
  expect(made.design).toBe(d);
});
