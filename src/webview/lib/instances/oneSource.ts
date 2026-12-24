import { keyOf, same } from '../diff';
import { inputIsTaken } from './decisions';
import type { InstanceDesign, Subscription } from './types';

type Heard = Pick<InstanceDesign, 'subscriptions' | 'mappings' | 'devices' | 'messages' | 'definitions'>;

/**
 * An input takes one source. Where two people gave one input different sources, or one gave it another source while the
 * other changed a variable of the source it had, only one of the two can stay. Gives, for each such input, the paths of
 * all that goes along with the choice: the subscriptions, and the variables that hold what they bring.
 */
export function sourceUnits(base: Heard, local: Heard, disk: Heard): string[][][] {
  if (same(base.subscriptions, local.subscriptions) && same(base.subscriptions, disk.subscriptions)) return [];
  const versions = [base, local, disk];
  // Without an interface there is no input to fill twice. Such a receiver only counts for the variables of the source it had.
  const inputOf = (s: Subscription) => JSON.stringify(s.input === undefined ? [s.device, null, s.id] : [s.device, s.input]);
  const byInput = versions.map((d) => {
    const out = new Map<string, Set<string>>();
    for (const s of d.subscriptions) { const k = inputOf(s); out.set(k, (out.get(k) ?? new Set()).add(s.id)); }
    return out;
  });
  const there = [local, disk].map((d) => new Set(d.devices.map((x) => x.id)));
  const variables = versions.map((d) => new Map(d.mappings.map((x) => [keyOf('mappings', x), x])));
  const groups: { device: string; ids: Set<string>; clash: boolean }[] = [];
  for (const k of new Set(byInput.flatMap((x) => [...x.keys()]))) {
    const [device] = JSON.parse(k) as [string];
    // A receiver that one of the two took out has no input to fill. What is wrong then is said by the checks.
    if (!there.every((x) => x.has(device))) continue;
    const [was, own, theirs] = byInput.map((x) => x.get(k) ?? new Set<string>());
    const moved = [own, theirs].map((x) => !same([...x].sort(), [...was].sort()));
    // The other person changed a variable of a source that is no longer the one of this input.
    const edited = (now: Set<string>, other: number) => [...new Set([...variables[0].keys(), ...variables[other].keys()])].some((key) => {
      const [a, b] = [variables[0].get(key), variables[other].get(key)];
      const source = (a ?? b)!.subscriptionId;
      return source !== undefined && was.has(source) && !now.has(source) && !same(a, b);
    });
    const [differ, taken] = [!same([...own].sort(), [...theirs].sort()), inputIsTaken(local.subscriptions.filter((s) => own.has(s.id)))];
    // Both changed it: one of the two took the source away, or theirs would stand beside ours.
    let clash = differ && (moved[0] && moved[1] ? !own.size || !theirs.size || taken : moved[0] ? edited(own, 2) : edited(theirs, 1));
    const ids = new Set([...was, ...own, ...theirs]);
    // A source can have gone from one input to another: then both inputs are one choice, also where only one of them clashes.
    for (let i = groups.length - 1; i >= 0; i--) if ([...groups[i].ids].some((id) => ids.has(id))) { groups[i].ids.forEach((id) => ids.add(id)); clash ||= groups[i].clash; groups.splice(i, 1); }
    groups.push({ device, ids, clash });
  }
  const byId = versions.map((d) => new Map(d.subscriptions.map((x) => [x.id, x])));
  // One took a source away that the other moved to another input: its variables go along with that as well.
  const torn = (id: string) => { const [was, own, theirs] = byId.map((x) => x.get(id)); return !same(was?.input, own?.input) && !same(was?.input, theirs?.input) && !same(own?.input, theirs?.input); };
  const units = groups.filter((x) => x.clash || [...x.ids].some(torn));
  if (!units.length) return [];

  const signals = versions.map((d) => {
    const held = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, r.signalIds] as const)));
    return new Map(d.messages.map((m) => [m.id, held.get(m.definition) ?? []]));
  });
  return units.map(({ device, ids }) => {
    const [brought, elsewhere] = [new Set<string>(), new Set<string>()];
    versions.forEach((d, i) => {
      for (const s of d.subscriptions) if (s.device === device) for (const x of signals[i].get(s.messageId) ?? []) (ids.has(s.id) ? brought : elsewhere).add(x);
      for (const m of d.messages) if (m.publisher === device || m.publishersToSettle?.includes(device)) for (const x of signals[i].get(m.id) ?? []) elsewhere.add(x);
    });
    // A variable that names no source is for the only one that brings its signal.
    const goes = versions.flatMap((d) => d.mappings.filter((x) => x.device === device && (x.subscriptionId === undefined ? brought.has(x.signalId) && !elsewhere.has(x.signalId) : ids.has(x.subscriptionId))));
    return [...[...ids].map((id) => ['subscriptions', id]), ...[...new Set(goes.map((x) => keyOf('mappings', x)!))].map((key) => ['mappings', key])];
  });
}
