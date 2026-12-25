import { devicePairs, flipped } from '../../../storage/names';
import { recordsBehind } from '../../../storage/records';
import type { Project, SignalBinding } from '../../model/types';
import type { Subscription } from '../instances/types';
import { once } from '../once';
import { plural } from '../routing';
import { allTargets, tidied } from './data';
import { viaGone } from './observed';
import { keyOf as valueKey, valuesOfDevice } from './resolve/values';
import type { ValueRow } from './rows';

/**
 * Signal bindings beside edits of the design (docs/design/signal-bindings.md, sections 4 and 11). An edit that replaces
 * a thing carries the bindings along, here. One that removes a thing changes none of them: a binding whose value is not
 * in the design is set aside. That is worked out each time and never stored, so Undo or a merge attaches it again.
 */

/** What a binding is attached to, its field apart. `device` is the permanent ID. */
export interface ValueKey {
  device: string;
  signalId: string;
  subscriptionId?: string;
}
export interface Value extends ValueKey { row: ValueRow }

export const keyOf = (x: ValueKey): string => valueKey(x.device, x.signalId, x.subscriptionId);
const placeOf = (target: string, x: ValueKey) => `${target} ${keyOf(x)}`;

/** What an LRU that is gone was last called: by the last commit, what was removed since, or the old names. */
export function lastName(p: Project, id: string): string | undefined {
  const was = new Map([...flipped(p.oldNames?.devices), ...Object.entries(p.removedIds ?? {}), ...devicePairs(p.committed)]).get(id);
  return was === id ? undefined : was;
}

const known = once((_: Project) => new Map<string, Map<string, Value>>());
/** The values of one LRU, by key. */
export function valuesOf(p: Project, device: string): Map<string, Value> {
  const all = known(p);
  let mine = all.get(device);
  if (!mine) {
    const lru = p.devices.find((d) => (d.uid ?? d.id) === device);
    mine = new Map((lru ? valuesOfDevice(p, lru) : []).map((v): [string, Value] => {
      const x: Value = { device, signalId: v.signal.id, ...(v.subscription === undefined ? {} : { subscriptionId: v.subscription }), row: v.row };
      return [keyOf(x), x];
    }));
    all.set(device, mine);
  }
  return mine;
}

/** Those of a target that is there and not retired. A retired target is kept and hidden. */
export function bindingsInUse(p: Project): SignalBinding[] {
  if (!p.signalBindings?.length) return [];
  const shown = new Set(allTargets(p).filter((t) => !t.retired).map((t) => t.id));
  return p.signalBindings.filter((b) => shown.has(b.target));
}

const atPlace = once((p: Project) => new Map(bindingsInUse(p).map((b) => [placeOf(b.target, b), b])));
/** Another binding of the same target that is attached where this one would be. */
export const occupantOf = (p: Project, b: SignalBinding, at: ValueKey): SignalBinding | undefined => {
  const x = atPlace(p).get(placeOf(b.target, at));
  return x && x.id !== b.id ? x : undefined;
};

export type Reason = 'replaced' | 'taken' | 'source-gone' | 'signal-gone' | 'not-handled' | 'lru-gone' | 'target-gone';
export interface Aside {
  binding: SignalBinding;
  reason: Reason;
  /** The signal that took the place of its own. */
  successor?: string;
  /** Values that it can go to at one press, and that no other binding of its target has. */
  to: Value[];
  /** Where those are taken, by whom. */
  occupied: { value: Value; by: SignalBinding }[];
}

/** Why a binding is set aside, or undefined while its value is in the design. */
export function asideOf(p: Project, b: SignalBinding): Aside | undefined {
  const values = valuesOf(p, b.device);
  if (values.has(keyOf(b))) return undefined;
  const made = (reason: Reason, more: Partial<Aside> = {}): Aside => ({ binding: b, reason, to: [], occupied: [], ...more });
  if (!p.devices.some((d) => (d.uid ?? d.id) === b.device)) return made('lru-gone');
  const signal = p.signals.find((s) => s.id === b.signalId);
  if (!signal) return made('signal-gone');
  let successor = signal.retiredBy;
  const seen = new Set([signal.id]);
  for (let next = successor; next && !seen.has(next); next = p.signals.find((s) => s.id === next)?.retiredBy) { seen.add(next); successor = next; }
  const sent = b.subscriptionId === undefined;
  const places = [...values.values()].filter((v) => (successor
    ? v.signalId === successor && v.subscriptionId === b.subscriptionId
    : !sent && v.signalId === b.signalId && v.subscriptionId !== undefined));
  const occupied = places.flatMap((value) => { const by = occupantOf(p, b, value); return by ? [{ value, by }] : []; });
  const to = places.filter((v) => !occupantOf(p, b, v));
  const reason: Reason = places.length && !to.length ? 'taken' : successor ? 'replaced' : places.length ? 'source-gone' : 'not-handled';
  return made(reason, { to, occupied, ...(successor ? { successor } : {}) });
}

export const setAside = once((p: Project): Aside[] => bindingsInUse(p).flatMap((b) => asideOf(p, b) ?? []));

/** Those for a target that is not there, which only a merge leaves behind. They can only be removed. */
export const untargeted = once((p: Project): Aside[] => {
  const known = new Set(allTargets(p).map((t) => t.id));
  return (p.signalBindings ?? []).filter((b) => !known.has(b.target)).map((binding) => ({ binding, reason: 'target-gone', to: [], occupied: [] }));
});

// ---------------------------------------------------------------------------
// Replacing

export interface Moves {
  /** Permanent IDs of LRUs, from the old one to the one that takes its place. */
  devices?: ReadonlyMap<string, string>;
  /** Subscription IDs likewise. */
  subscriptions?: ReadonlyMap<string, string>;
}

/**
 * The bindings and configurations of what was replaced, as those of what took its place. Every edit that replaces an LRU
 * or the source of an input goes through here. A binding does not move to where one of its target already is: it stays,
 * and is set aside. The same project where nothing changes.
 */
export function carried(p: Project, { devices = new Map(), subscriptions = new Map() }: Moves): Project {
  const turned = (b: SignalBinding): SignalBinding => {
    const device = devices.get(b.device) ?? b.device;
    const subscriptionId = b.subscriptionId === undefined ? undefined : subscriptions.get(b.subscriptionId) ?? b.subscriptionId;
    return device === b.device && subscriptionId === b.subscriptionId ? b : { ...b, device, ...(subscriptionId === undefined ? {} : { subscriptionId }) };
  };
  const all = p.signalBindings ?? [];
  const next = all.map(turned);
  const taken = new Set(all.filter((b, i) => next[i] === b).map((b) => placeOf(b.target, b)));
  const signalBindings = next.map((b, i) => (b !== all[i] && taken.has(placeOf(b.target, b)) ? all[i] : b));
  const configurations = (p.configurations ?? []).map((c) => {
    const moving = Object.keys(c.lrus).filter((d) => devices.has(d) && devices.get(d) !== d && !(devices.get(d)! in c.lrus));
    return moving.length ? { ...c, lrus: Object.fromEntries(Object.entries(c.lrus).map(([d, x]) => [moving.includes(d) ? devices.get(d)! : d, x])) } : c;
  });
  const bound = signalBindings.some((b, i) => b !== all[i]);
  const configured = configurations.some((c, i) => c !== p.configurations![i]);
  return bound || configured ? tidied({ ...p, ...(bound ? { signalBindings } : {}), ...(configured ? { configurations } : {}) }) : p;
}

/**
 * For an edit of the records of the design: where an input of an LRU lost one source and got another in the same edit,
 * that is another source for it, and its bindings go along.
 */
export function sourcesFollowed(before: Project, after: Project): Project {
  if (!after.signalBindings?.length) return after;
  const [was, is] = [recordsBehind(before).subscriptions, recordsBehind(after).subscriptions];
  if (was === is) return after;
  const only = (xs: Subscription[], others: Subscription[]) => {
    const ids = new Set(others.map((s) => s.id));
    const out = new Map<string, string[]>();
    for (const s of xs) if (s.input !== undefined && !ids.has(s.id)) out.set(`${s.device} ${s.input}`, [...(out.get(`${s.device} ${s.input}`) ?? []), s.id]);
    return out;
  };
  const came = only(is, was);
  const subscriptions = new Map([...only(was, is)].flatMap(([input, [old, ...more]]) => {
    const now = came.get(input);
    return !more.length && now?.length === 1 ? [[old, now[0]] as const] : [];
  }));
  return subscriptions.size ? carried(after, { subscriptions }) : after;
}

// ---------------------------------------------------------------------------
// What an edit does, in words

/** "14 signal bindings in 3 targets", and "Bench HIL 6, Desktop SIL 6, FTI 2". */
function byTarget(p: Project, bindings: SignalBinding[]) {
  const counts = allTargets(p).map((t) => [t.name!, bindings.filter((b) => b.target === t.id).length] as const).filter(([, n]) => n);
  return { many: `${plural(bindings.length, 'signal binding')} in ${plural(counts.length, 'target')}`, each: counts.map(([name, n]) => `${name} ${n}`).join(', ') };
}

/** What would be set aside and what goes along, from one version of the project to the next. */
export function changedBindings(before: Project, after: Project): { aside: SignalBinding[]; along: SignalBinding[] } {
  if (before === after || !after.signalBindings?.length) return { aside: [], along: [] };
  const was = new Map(bindingsInUse(before).map((b) => [b.id, b]));
  const gone = new Set(setAside(before).map((x) => x.binding.id));
  const isGone = new Set(setAside(after).map((x) => x.binding.id));
  return {
    aside: setAside(after).map((x) => x.binding).filter((b) => was.has(b.id) && !gone.has(b.id)),
    along: bindingsInUse(after).filter((b) => !isGone.has(b.id) && was.has(b.id) && keyOf(was.get(b.id)!) !== keyOf(b)),
  };
}

/** Those of a recorder whose path on the bus no longer carries the value. They stay attached, and ask for another path. */
const offPath = once((p: Project): SignalBinding[] => bindingsInUse(p).filter((b) => {
  const value = b.via === undefined ? undefined : valuesOf(p, b.device).get(keyOf(b));
  return !!value && viaGone(p, b, value.row);
}));

/** The sentences for the preview of an edit. None where it touches no binding. */
export function bindingEffect(before: Project, after: Project): string[] {
  const { aside, along } = changedBindings(before, after);
  const out: string[] = [];
  if (aside.length) { const x = byTarget(after, aside); out.push(`${x.many} will be set aside: ${x.each}. ${aside.length === 1 ? 'It is' : 'They are'} kept.`); }
  if (along.length) { const x = byTarget(after, along); out.push(`${x.many} ${along.length === 1 ? 'goes' : 'go'} along to the new place: ${x.each}.`); }
  const had = new Set(before === after ? [] : offPath(before).map((b) => b.id));
  const lost = before === after ? [] : offPath(after).filter((b) => !had.has(b.id));
  if (lost.length) { const x = byTarget(after, lost); out.push(`${x.many} will lose the path ${lost.length === 1 ? 'it is' : 'they are'} recorded from: ${x.each}. ${lost.length === 1 ? 'It is' : 'They are'} kept, and ${lost.length === 1 ? 'asks' : 'ask'} for another path.`); }
  return out;
}

/** For the preview of deleting a signal, which no message carries any more: its bindings are set aside already, or will be. */
export function bindingsOfSignal(p: Project, id: string): string | undefined {
  const mine = bindingsInUse(p).filter((b) => b.signalId === id);
  if (!mine.length) return undefined;
  const x = byTarget(p, mine);
  return `${x.many} ${mine.length === 1 ? 'is' : 'are'} for this signal and will be set aside: ${x.each}. ${mine.length === 1 ? 'It is' : 'They are'} kept.`;
}

// ---------------------------------------------------------------------------
// Moving all of an LRU to another

/** The message of a subscription, from its ID: ICD-SUB-<message>-<LRU>. */
const sourceIn = (subscriptionId: string) => subscriptionId.slice(0, subscriptionId.lastIndexOf('-'));

/**
 * Where each of these finds its value at another LRU, by signal and by source. One whose value is not there, or has a
 * binding of its target already, is left out and stays set aside.
 */
export function matchAt(p: Project, bindings: SignalBinding[], device: string): { id: string; to: ValueKey }[] {
  const values = [...valuesOf(p, device).values()];
  const taken = new Set<string>();
  return bindings.flatMap((b) => {
    const to = values.find((v) => v.signalId === b.signalId && (b.subscriptionId === undefined
      ? v.subscriptionId === undefined
      : v.subscriptionId !== undefined && sourceIn(v.subscriptionId) === sourceIn(b.subscriptionId)));
    if (!to || occupantOf(p, b, to) || taken.has(placeOf(b.target, to))) return [];
    taken.add(placeOf(b.target, to));
    return [{ id: b.id, to }];
  });
}
