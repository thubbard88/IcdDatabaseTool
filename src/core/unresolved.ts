import type { Deliveries, DeliveryRoute, DeliveryState, SignalDelivery } from './deliveries';
import { stateOf } from './deliveries';
import type { Outcome } from './endToEndDelay';
import { signalText } from './timing';
import type { PathRef } from './timingSelection';

/** Deliveries over a bus that are known to be late or without a limit on their delay, or that nobody can judge yet. */

const OPEN: readonly DeliveryState[] = ['overloaded', 'late', 'incomplete'];

export const isUnresolved = (o: Pick<Outcome, 'status' | 'late' | 'limitMs'>) => OPEN.includes(stateOf(o));

const refTo = (d: SignalDelivery, r: DeliveryRoute): PathRef | undefined => r.frame && { realization: r.realization.id, frame: r.frame.id, signal: d.signal.id, receiver: d.receiver };

/** The way a delivery is judged by, while that is over a bus and open. */
export function unresolvedRoute(d: SignalDelivery): PathRef | undefined {
  const way = d.signal.endToEndMs === undefined || !OPEN.includes(d.state) ? undefined : d.routes.find((r) => r.state === d.state);
  return way && refTo(d, way);
}

export interface Unresolved { ref: PathRef; /** The signal, with its source where it has several. */ name: string; message: string; bus: string; state: DeliveryState }

/** Every open way over a bus in the order of the messages, and how many open deliveries have none. */
export function unresolvedOf(ds: Deliveries): { refs: Unresolved[]; elsewhere: number } {
  const limited = ds.signals.filter((d) => d.signal.endToEndMs !== undefined);
  const refs = limited.flatMap((d) => d.routes.flatMap((r): Unresolved[] => {
    const ref = refTo(d, r);
    return ref && OPEN.includes(r.state) ? [{ ref, name: signalText(d), message: d.message.name, bus: r.bus.name, state: r.state }] : [];
  }));
  const elsewhere = limited.filter((d) => d.state === 'disconnected' || d.state === 'not carried' || (OPEN.includes(d.state) && !d.routes.some((r) => r.frame && OPEN.includes(r.state)))).length;
  return { refs, elsewhere };
}

/** The open one that comes after a path in the list, whether or not that is still open itself. */
export function nextUnresolved(ds: Deliveries, after: PathRef | undefined): Unresolved | undefined {
  const same = (a: PathRef, b: PathRef) => a.realization === b.realization && a.frame === b.frame && a.signal === b.signal && a.receiver === b.receiver;
  const all = ds.signals.flatMap((d) => d.routes.flatMap((r) => refTo(d, r) ?? []));
  const place = new Map(all.map((r, i) => [Object.values(r).join('|'), i]));
  const at = after ? all.findIndex((r) => same(r, after)) : -1;
  const open = unresolvedOf(ds).refs.filter((x) => !after || !same(x.ref, after));
  return open.find((x) => place.get(Object.values(x.ref).join('|'))! > at) ?? open[0];
}
