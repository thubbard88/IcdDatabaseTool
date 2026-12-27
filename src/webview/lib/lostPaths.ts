import type { Device, Project, Realization } from '../../core/model/types';
import { recordsBehind } from '../../storage/records';
import { bindingsInUse } from './bindings/follow';
import { placeRecords, type NameRecord } from './bindings/paths';
import { carriersOf } from './bindings/resolve/routes';
import { connectionsOf, takesBy } from './connections';
import { availability, type Reason } from './eligibility';
import { busByName, deviceById, realizationsOf } from './lookup';
import { once } from './once';
import { endpointsOf, listenersOn } from './ports';
import { withBusTypes } from '../../core/protocols';
import { subscriptionOf } from './sources';
import { signalVariables } from './discreteVariables';

/**
 * Paths by which a receiver was to get a message and does not, while another path still brings it (issue 360). Routing
 * and the delays pass over such a path, as the message arrives, so nothing else says that the redundancy is gone.
 *
 * Nothing stored lists the paths a receiver is meant to have, so a path is called lost only where a record says so:
 * - `chosen`: the subscription names the path. Then only the paths it names count, and nothing below is asked.
 * - `named`: software has a name for a signal on that path, which is set aside now.
 * - `wired`: the receiver is wired to the bus and may take the message there, but no sender gets it onto the bus.
 *
 * The ports of a need do not say it: they are where a message may be received, not where it has to be. Nor does the
 * sender: that it sends on a bus too makes nobody a receiver there.
 */
export interface LostPath {
  messageId: string;
  /** Device.id */
  receiver: string;
  subscription: string;
  realization: Realization;
  known: 'chosen' | 'named' | 'wired';
  /** The ports it was to arrive at, by ID, and by name as far as the LRU still has them. */
  ports: { id: string; name?: string }[];
  /** The names that say it, for `named`. */
  names: string[];
  /** The realizations that still bring the message. Never empty: without any, Routing says that nothing does. */
  by: Realization[];
  /** Why it does not arrive, and where that is mended: what Receives says of the same path. */
  reasons: Reason[];
}

const NONE: readonly LostPath[] = [];
const keyOf = (messageId: string, receiver: string) => JSON.stringify([messageId, receiver]);

export const lostPathsOf = once((p: Project): LostPath[] => withBusTypes(p.busTypes, () => find(p)));
const byReceiver = once((p: Project) => {
  const out = new Map<string, LostPath[]>();
  for (const x of lostPathsOf(p)) { const key = keyOf(x.messageId, x.receiver); out.set(key, [...(out.get(key) ?? []), x]); }
  return out;
});
export const lostPathsTo = (p: Project, messageId: string, receiver: string): readonly LostPath[] => byReceiver(p).get(keyOf(messageId, receiver)) ?? NONE;

interface Gone { port: string; name: string }
/** Names on a path that the design has not, by subscription and realization. */
function namesGone(p: Project): Map<string, Map<Realization, Gone[]>> {
  const out = new Map<string, Map<Realization, Gone[]>>();
  // In stored form, with IDs for names, paths cannot be listed.
  if (p.devices.some((d) => d.name !== undefined)) return out;
  const gone = [
    ...placeRecords(p, signalVariables(p)).off.map(({ record: m, place }) => ({ record: m as NameRecord, place, name: m.variable?.trim() || m.simulation?.trim() })),
    ...placeRecords(p, bindingsInUse(p)).off.map(({ record: b, place }) => ({ record: b as NameRecord, place, name: b.path?.trim() })),
  ].filter((x) => x.place.at === 'gone' && x.name && x.record.subscriptionId !== undefined && x.record.port !== undefined);
  if (!gone.length) return out;
  const carriers = new Map(p.realizations.flatMap((r) => carriersOf(p, r).map((c) => [c.id, { r, signals: c.signals }] as const)));
  for (const { record, name } of gone) {
    const c = carriers.get(record.frameId!);
    // A frame that no longer carries the signal is a matter of the frame.
    if (!c?.signals.includes(record.signalId!)) continue;
    let own = out.get(record.subscriptionId!);
    if (!own) out.set(record.subscriptionId!, (own = new Map()));
    own.set(c.r, [...(own.get(c.r) ?? []), { port: record.port!, name: name! }]);
  }
  return out;
}

function find(p: Project): LostPath[] {
  // With one way out for each message there is nothing to lose beside another.
  if (!p.messages.some((m) => realizationsOf(p, m.id).length > 1)) return [];
  const named = namesGone(p);
  const chosen = new Map(recordsBehind(p).subscriptions.flatMap((s) => (s.bindings?.length ? [[s.id, s.bindings] as const] : [])));
  return p.messages.flatMap(({ id: messageId }): LostPath[] => {
    // On a bus that is not in the project there is nothing to connect, and Checks names the reference.
    const sent = realizationsOf(p, messageId).filter((r) => busByName(p, r.bus));
    if (sent.length < 2) return [];
    return connectionsOf(p, messageId).routes.flatMap(({ receiver, paths }): LostPath[] => {
      const by = paths.map((x) => x.realization);
      const device = deviceById(p, receiver);
      const subscription = subscriptionOf(p, messageId, receiver);
      if (!by.length || !device || subscription === undefined) return [];
      return sent.filter((r) => !by.includes(r)).flatMap((realization): LostPath[] => {
        const found = knownBy(p, device, realization, chosen.get(subscription), named.get(subscription)?.get(realization) ?? []);
        if (!found) return [];
        return [{ messageId, receiver, subscription, realization, ...found, by, reasons: availability(p, receiver, messageId, realization.id).reasons }];
      });
    });
  });
}

function knownBy(p: Project, device: Device, r: Realization, chosen: { realizationId: string; port: string }[] | undefined, names: Gone[]): Pick<LostPath, 'known' | 'ports' | 'names'> | undefined {
  const portOf = (id: string) => { const name = device.ports.find((x) => (x.id ?? x.name) === id)?.name; return { id, ...(name === undefined ? {} : { name }) }; };
  const ports = (ids: string[]) => [...new Set(ids)].map(portOf);
  if (chosen) {
    const here = chosen.filter((b) => b.realizationId === r.id);
    return here.length ? { known: 'chosen', ports: ports(here.map((b) => b.port)), names: [] } : undefined;
  }
  // A port at which its interface no longer takes the message is none that it was to arrive at.
  const ends = endpointsOf(p, device);
  const still = names.filter(({ port }) => { const e = ends.find((x) => portOfEnd(device, x) === port); return !e || takesBy(p, device, e, r); });
  if (still.length) return { known: 'named', ports: ports(still.map((x) => x.port)), names: [...new Set(still.map((x) => x.name))].sort() };
  const listening = listenersOn(p, device, r.bus).filter((e) => takesBy(p, device, e, r));
  return listening.length ? { known: 'wired', ports: ports(listening.map((e) => portOfEnd(device, e))), names: [] } : undefined;
}
const portOfEnd = (d: Device, e: { index?: number; name: string }) => d.ports[e.index ?? -1]?.id ?? e.name;
