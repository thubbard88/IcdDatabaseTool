import type { Project, Signal, SignalBinding } from '../../../core/model/types';
import { same } from '../diff';
import { signalById } from '../lookup';
import type { Integration } from './data';

/**
 * Names of a signal that another took the place of. The binding goes to the new signal and is one record, so it is edited,
 * removed, exported and merged as any other. A design from before the replacement does not have the new signal. There the
 * same record is read as that of the signal it had then. That is worked out each time and never stored (issue 385).
 */

/** What a name of the old signal was made for that the new one is not, so that it would read another value. Undefined where it reads the same. */
export const unfitFor = (old: Signal, now: Signal): string | undefined => (old.type !== now.type ? `type ${old.type}`
  : old.unit !== now.unit ? old.unit ?? 'no unit'
    : old.type === 'enum' && !same(old.enumValues, now.enumValues) ? 'the old values' : undefined);

/**
 * The signal that a design of before has in the place of one it does not have, and how many replacements lie between. `now`
 * knows what replaced what. A signal of another type, unit or values was not handed the names, so the way ends there.
 */
export function signalThen(now: Project, then: Project, id: string): { id: string; steps: number } | undefined {
  const seen = new Set<string>();
  for (let s = signalById(now, id); s && !seen.has(s.id);) {
    if (signalById(then, s.id)) return { id: s.id, steps: seen.size };
    seen.add(s.id);
    const old: Signal | undefined = s.replaces === undefined ? undefined : signalById(now, s.replaces);
    s = old && !unfitFor(old, s) ? old : undefined;
  }
  return undefined;
}

/** The other way: the signal that the names of this one were handed to, or itself. */
export function signalNow(p: Project, id: string): string {
  const seen = new Set<string>();
  for (let s = signalById(p, id); s && !seen.has(s.id);) {
    seen.add(s.id);
    const next: Signal | undefined = s.retiredBy === undefined ? undefined : signalById(p, s.retiredBy);
    if (!next || unfitFor(s, next)) return s.id;
    s = next;
  }
  return id;
}

/**
 * The integration data of `now` as a design from before reads it: the name of a new signal is that of the one it replaced.
 * A name that the old signal has itself, as after a merge, goes before one that came from a later signal.
 */
export function integrationThen(now: Project, then: Project): Integration {
  const all = now.signalBindings ?? [];
  const moved = all.flatMap((b, i) => {
    if (b.signalId === undefined || signalById(then, b.signalId)) return [];
    const was = signalThen(now, then, b.signalId);
    return was ? [{ b, i, was }] : [];
  }).sort((x, y) => x.was.steps - y.was.steps);
  if (!moved.length) return now;
  const at = (b: SignalBinding, signalId = b.signalId) => JSON.stringify([b.target, b.device, signalId, b.subscriptionId, b.field ?? 'value']);
  const there = new Map<string, SignalBinding[]>();
  const add = (key: string, b: SignalBinding) => { const own = there.get(key); if (own) own.push(b); else there.set(key, [b]); };
  const going = new Set(moved.map((x) => x.i));
  all.forEach((b, i) => { if (!going.has(i)) add(at(b), b); });
  const signalBindings = [...all];
  let earlier: { key: string; b: SignalBinding }[] = [];
  moved.forEach(({ b, i, was }, n) => {
    // Those of one step are of one signal. Two of them for one path are a mistake that is to be seen, as it is today.
    if (n && moved[n - 1].was.steps !== was.steps) { for (const x of earlier) add(x.key, x.b); earlier = []; }
    const key = at(b, was.id);
    // One that says no path can be on any of them.
    if (there.get(key)?.some((x) => x.frameId === undefined || b.frameId === undefined || (x.frameId === b.frameId && x.port === b.port))) return;
    signalBindings[i] = { ...b, signalId: was.id };
    earlier.push({ key, b });
  });
  return { ...now, signalBindings };
}
