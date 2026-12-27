import { designRead, instancesOf, withDesign } from '../../src/core/stored/records';
import { named, stored } from '../../src/core/stored/names';
import { usesHardware } from '../../src/core/instances/hardware';
import { toMessages } from '../../src/core/instances/form';
import type { InstanceDesign } from '../../src/core/instances/types';
import type { Project } from '../../src/core/model/types';
import { copy, storedSample } from './fixtures';

/** A project as it is opened, with these records and nothing pending. */
export function projectOf(given: InstanceDesign): Project {
  // Every device that was stored has a code.
  const d = { ...given, devices: given.devices.map((x) => ({ ...x, code: x.code ?? x.name })) };
  const plain = toMessages(copy(d));
  const p = withDesign(named({ ...storedSample(), ...plain, committed: plain, history: [], baselines: [] }), d);
  // With shared hardware the description of an LRU says what its records are, so it has to be there.
  if (usesHardware(d)) return { ...p, committed: designRead(instancesOf(stored(p))) as Project['committed'] };
  return { ...p, committed: { ...toMessages(copy(d)), records: p.records } as Project['committed'] };
}

/** With IDs in the order in which they first appear, so that two designs made with other numbers can be compared. */
export function renumbered<T>(x: T): T {
  const seen = new Map<string, string>();
  return JSON.parse(JSON.stringify(x).replace(/ICD-[A-Z]+-[\w.-]+/g, (id) => { if (!seen.has(id)) seen.set(id, `#${seen.size}`); return seen.get(id)!; })) as T;
}
