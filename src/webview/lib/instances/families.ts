import { once } from '../once';
import type { InstanceDesign } from './types';
import { deviceName } from './values';

/** The messages that share a definition, for screens that list or draw them. A definition with one instance is in none of this. */

export interface Family {
  /** MessageDefinition.id */
  id: string;
  /** "AirData_Status" */
  name: string;
  /** "1.2", or "1.2, 1.3" while its LRUs use different ones. */
  revisions: string;
  /** Message.id, in the order of the project. */
  messages: string[];
}
export interface Member {
  family: Family;
  /** "ADC-L.AirData_Status". For display only. */
  label: string;
  /** Name of the LRU that publishes it. */
  publisher?: string;
  /** Label of the revision it uses. */
  revision: string;
}
export type Members = ReadonlyMap<string, Member>;

const NONE: Members = new Map();
const membersIn = once((d: InstanceDesign): Members => {
  const revisions = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, { owner: x.id, r }] as const)));
  const byOwner = new Map<string, InstanceDesign['messages']>();
  for (const m of d.messages) {
    const owner = revisions.get(m.definition)?.owner;
    if (owner === undefined) continue;
    const here = byOwner.get(owner);
    if (here) here.push(m); else byOwner.set(owner, [m]);
  }
  const out = new Map<string, Member>();
  for (const [id, messages] of byOwner) {
    if (messages.length < 2) continue;
    const used = messages.map((m) => revisions.get(m.definition)!.r);
    const family: Family = { id, name: used[0].name, revisions: [...new Set(used.map((r) => r.label))].join(', '), messages: messages.map((m) => m.id) };
    messages.forEach((m, i) => {
      const publisher = m.publisher === undefined ? undefined : deviceName(d, m.publisher);
      out.set(m.id, { family, publisher, revision: used[i].label, label: publisher === undefined ? `${used[i].name} (${m.id})` : `${publisher}.${used[i].name}` });
    });
  }
  return out;
});
/** By Message.id. Empty without shared definitions. */
export const membersOf = (d: InstanceDesign | undefined): Members => (d ? membersIn(d) : NONE);

/** What a message is called where others of its name can stand beside it. */
export const calledIn = (members: Members, m: { id: string; name: string }): string => members.get(m.id)?.label ?? m.name;
