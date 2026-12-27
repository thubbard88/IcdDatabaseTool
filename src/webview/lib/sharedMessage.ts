import { keptDesign } from '../../storage/records';
import type { Project } from '../../core/model/types';
import { reachOf, type Reach } from './instances/preview';
import { definitionRevision, deviceName, messageOf } from './instances/values';

/** The definition behind a message, and all that a change of it reaches. */
export interface SharedMessage {
  /** "AirData_Status 1.2" */
  name: string;
  released: boolean;
  /** Names of the LRUs that send it. */
  senders: string[];
  uses: Reach;
}
export function sharedIn(p: Project, messageId: string): SharedMessage | undefined {
  const d = keptDesign(p);
  const m = messageOf(d, messageId);
  const r = m && definitionRevision(d, m.definition);
  if (!r) return undefined;
  const uses = reachOf(d, r.id);
  return { name: `${r.name} ${r.label}`, released: r.state === 'released', senders: uses.installations.map((id) => deviceName(d, id)), uses };
}
