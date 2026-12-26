import { projectWith } from '../editRecords';
import type { Project } from '../../model/types';
import { touchedMessages } from './touched';
import { trialIds } from './sharedEdit';
import type { InstanceDesign } from './types';
import { upgradeWith } from './upgrade';
import { deviceName } from './values';

/** What the upgrade of one LRU reaches: who receives what it sends and would change, and the names bound to that. */
export interface LruAffected { receivers: string[]; bindings: number }

/**
 * For each of the LRUs, by permanent ID. One trial of all of them says which messages change; what of that is one LRU's
 * is read from the project as it is. Where the trial is refused, all that an LRU sends counts as changed.
 */
export function affectedByLru(d: InstanceDesign, p: Project, devices: string[], revisionId: string): Map<string, LruAffected> {
  const trial = devices.length ? upgradeWith(d, devices, revisionId, {}, trialIds()) : undefined;
  const changed = trial && !trial.problems.length ? touchedMessages(p, projectWith(p, trial.design)) : undefined;
  const signals = new Map(p.messages.map((m) => [m.id, m.signalIds]));
  const names = new Map(p.devices.flatMap((x): [string, string][] => [[x.id, x.uid ?? x.id], [x.uid ?? x.id, x.uid ?? x.id]]));
  return new Map(devices.map((id) => {
    const sent = d.messages.filter((m) => m.publisher === id && (!changed || changed.has(m.id))).map((m) => m.id);
    const read = d.subscriptions.filter((s) => sent.includes(s.messageId));
    const subscribed = new Set(read.map((s) => s.id));
    const own = new Set(sent.flatMap((m) => signals.get(m) ?? []));
    const bindings = [...(p.signalBindings ?? []), ...p.mappings].filter((b) => (b.subscriptionId === undefined
      ? names.get(b.device) === id && b.signalId !== undefined && own.has(b.signalId)
      : subscribed.has(b.subscriptionId))).length;
    return [id, { receivers: [...new Set(read.map((s) => deviceName(d, s.device)))], bindings }];
  }));
}
