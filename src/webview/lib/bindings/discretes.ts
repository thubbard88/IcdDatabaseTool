import type { Discrete, Project, SignalBinding } from '../../model/types';
import { deviceById } from '../lookup';
import { once } from '../once';
import { isBuiltIn, ofDiscretes } from './data';
import type { DiscreteRow } from './rows';

/**
 * Discretes on Signal bindings (docs/design/signal-bindings.md, step 10): a row at the LRU that sets each one and at the
 * LRU that reads it. A name is for the discrete at one LRU, so it says `device` and `discreteId` and nothing of a signal
 * or a path. It is set aside where the discrete is gone, or the LRU is no longer one of its ends.
 */

export interface DiscreteEnds {
  discrete: Discrete;
  /** The discrete link, by name. */
  link: string;
  /** By name. */
  from: string;
  to: string;
}

export const discreteEnds = once((p: Project): Map<string, DiscreteEnds> =>
  new Map(p.discreteLinks.flatMap((l) => l.discretes.map((discrete): [string, DiscreteEnds] => [discrete.id, { discrete, link: l.bus, from: l.from, to: l.to }]))));

const uidOf = (p: Project, device: string) => deviceById(p, device)?.uid ?? device;

const rows = once((_: Project) => new Map<string, DiscreteRow[]>());
/** The rows of one LRU, by name, in the order of the links. */
export function discreteRows(p: Project, device: string): DiscreteRow[] {
  const all = rows(p);
  let own = all.get(device);
  if (!own) {
    all.set(device, (own = !deviceById(p, device) ? [] : [...discreteEnds(p).values()].flatMap(({ discrete, link, from, to }): DiscreteRow[] => {
      if (from !== device && to !== device) return [];
      const sends = from === device;
      const other = sends ? to : from;
      const key = JSON.stringify([device, discrete.id]);
      return [{
        key, value: key, device, discrete, role: sends ? 'Sends' : 'Receives', link, to: other, ...(sends ? {} : { from: other }),
        where: `${link} · ${sends ? 'to' : 'from'} ${other}`, among: 1, messages: [],
      }];
    })));
  }
  return own;
}

/** What a binding of a discrete says of where it belongs. It has no `signalId`, which the type does not tell. */
export const discreteAt = (p: Project, row: DiscreteRow) => ({ device: uidOf(p, row.device), discreteId: row.discrete.id }) as Pick<SignalBinding, 'device' | 'signalId' | 'subscriptionId' | 'discreteId'>;

const index = once((p: Project): Map<string, SignalBinding[]> => {
  const out = new Map<string, SignalBinding[]>();
  for (const b of ofDiscretes(p)) {
    const key = JSON.stringify([b.target, b.device, b.discreteId]);
    const own = out.get(key);
    if (own) own.push(b); else out.set(key, [b]);
  }
  return out;
});
/** The bindings of one target for one discrete at one LRU: one, or several after a Git merge. */
export const bindingsOfDiscrete = (p: Project, target: string, row: DiscreteRow): SignalBinding[] =>
  index(p).get(JSON.stringify([target, uidOf(p, row.device), row.discrete.id])) ?? [];

export type DiscreteGone = 'lru-gone' | 'discrete-gone' | 'discrete-rewired';
/** Why a name of a discrete is on no row, or undefined while it is on one. */
export function discreteGone(p: Project, b: Pick<SignalBinding, 'device' | 'discreteId'>): DiscreteGone | undefined {
  const lru = p.devices.find((d) => (d.uid ?? d.id) === b.device);
  if (!lru) return 'lru-gone';
  const at = discreteEnds(p).get(b.discreteId!);
  if (!at) return 'discrete-gone';
  return at.from === lru.id || at.to === lru.id ? undefined : 'discrete-rewired';
}

/** Those that are on a row, or not, among the bindings in a column. */
export const discreteNames = (p: Project): SignalBinding[] => ofDiscretes(p).filter((b) => !isBuiltIn(b.target));
