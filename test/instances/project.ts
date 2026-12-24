import { withDesign } from '../../src/storage/records';
import { named } from '../../src/storage/names';
import { toMessages } from '../../src/webview/lib/instances/form';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import type { Project } from '../../src/webview/model/types';
import { copy, storedSample } from './fixtures';

/** A project as it is opened, with these records and nothing pending. */
export function projectOf(given: InstanceDesign): Project {
  // Every device that was stored has a code.
  const d = { ...given, devices: given.devices.map((x) => ({ ...x, code: x.code ?? x.name })) };
  const plain = toMessages(copy(d));
  const p = withDesign(named({ ...storedSample(), ...plain, committed: plain, history: [], baselines: [] }), d);
  return { ...p, committed: { ...toMessages(copy(d)), records: p.records } as Project['committed'] };
}

/** With IDs in the order in which they first appear, so that two designs made with other numbers can be compared. */
export function renumbered<T>(x: T): T {
  const seen = new Map<string, string>();
  return JSON.parse(JSON.stringify(x).replace(/ICD-[A-Z]+-[\w.-]+/g, (id) => { if (!seen.has(id)) seen.set(id, `#${seen.size}`); return seen.get(id)!; })) as T;
}
