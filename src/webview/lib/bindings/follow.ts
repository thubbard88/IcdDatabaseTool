import { devicePairs, flipped } from '../../../storage/names';
import { recordsBehind } from '../../../storage/records';
import type { Project, Realization, SignalBinding, SoftwareMapping } from '../../../core/model/types';
import { deviceById, signalById } from '../lookup';
import { once } from '../once';
import { list, plural } from '../routing';
import { signalBindingsOf } from './bound';
import { allTargets, tidied } from './data';
import { discreteGone, discreteNames } from './discretes';
import { fixPaths } from './fixPaths';
import { pathByKey, pathKey, pathsOfLru, placeOf, placeRecords, type NameRecord, type Place, type SignalPath } from './paths';
import { carriersOf } from './resolve/routes';
import { keyOf as valueKey, valuesOfDevice } from './resolve/values';
import type { ValueRow } from './rows';
import { ofDiscrete, signalVariables } from '../discreteVariables';

/**
 * Names beside edits of the design (docs/design/signal-bindings.md, sections 4 and 11): signal bindings, and the variables
 * of flight software. Only an LRU that is replaced carries its bindings along, here. Any other edit changes none of them: a
 * name whose path is not in the design is set aside. That is worked out each time and never stored, so Undo or a merge
 * attaches it again.
 */

/** Where a name belongs: a value, and its path where it is said. `device` is the permanent ID. */
export interface ValueKey {
  device: string;
  signalId: string;
  subscriptionId?: string;
  frameId?: string;
  port?: string;
}
export interface Value extends ValueKey { row: ValueRow; unassigned?: true }
/** A path that a name can go to. */
export interface Free extends Value { frameId: string; path: SignalPath }

const ofValue = (x: ValueKey): string => valueKey(x.device, x.signalId, x.subscriptionId);
export const keyOf = (x: ValueKey): string => (x.frameId === undefined ? ofValue(x) : pathKey({ ...x, frameId: x.frameId }));

/** What an LRU that is gone was last called: by the last commit, what was removed since, or the old names. */
export function lastName(p: Project, id: string): string | undefined {
  const was = new Map([...flipped(p.oldNames?.devices), ...Object.entries(p.removedIds ?? {}), ...devicePairs(p.committed)]).get(id);
  return was === id ? undefined : was;
}

const known = once((_: Project) => new Map<string, Map<string, Value>>());
/** The values of one LRU, by key, whether or not anything carries them. */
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

const freeAt = once((_: Project) => new Map<string, Map<string, Free>>());
/** The paths of one LRU, by key. */
export function placesOf(p: Project, device: string): Map<string, Free> {
  const all = freeAt(p);
  let mine = all.get(device);
  if (!mine) {
    mine = new Map(pathsOfLru(p, device).flatMap(({ value, paths }) => paths.map((path): [string, Free] => [path.key, {
      device: path.device, signalId: path.signalId, ...(path.subscriptionId === undefined ? {} : { subscriptionId: path.subscriptionId }),
      frameId: path.frameId, ...(path.port === undefined ? {} : { port: path.port }), row: value.row, path,
    }])));
    all.set(device, mine);
  }
  return mine;
}

/** Those of a target that is there and not retired. A retired target is kept and hidden. */
export const bindingsInUse = once((p: Project): SignalBinding[] => {
  const all = signalBindingsOf(p);
  if (!all.length) return [];
  const shown = new Set(allTargets(p).filter((t) => !t.retired).map((t) => t.id));
  return all.every((b) => shown.has(b.target)) ? all : all.filter((b) => shown.has(b.target));
});

/** Another name of the same target that is where this one would be. */
export function occupantOf<R extends NameRecord = SignalBinding>(p: Project, b: R, at: ValueKey): R | undefined {
  if (at.frameId === undefined) return undefined;
  const all = (b.target === undefined ? p.mappings : signalBindingsOf(p)) as readonly NameRecord[];
  return placeRecords(p, all).on.get(keyOf(at))?.find((x) => x !== b && x.target === b.target && !sameId(x, b)) as R | undefined;
}
const sameId = (a: NameRecord, b: NameRecord) => 'id' in a && 'id' in b && a.id === b.id;

export type Reason = 'replaced' | 'taken' | 'source-gone' | 'frame-gone' | 'port-gone' | 'not-chosen' | 'unassigned' | 'signal-gone' | 'not-handled' | 'lru-gone' | 'target-gone' | 'discrete-gone' | 'discrete-rewired';
export interface Aside<R extends NameRecord = SignalBinding> {
  binding: R;
  reason: Reason;
  /** The signal that took the place of its own. */
  successor?: string;
  /**
   * The paths that it can go to at one press, and that no other name of its target has: the likeliest first. Its own old
   * path is in the record. It never goes to one by itself, however few there are.
   */
  to: Free[];
  /** Where those are taken, by whom. */
  occupied: { value: Free; by: R }[];
}

/** Every frame and analog channel by ID, with the transmission that has it. */
const carriers = once((p: Project) => new Map(p.realizations.flatMap((r) => carriersOf(p, r).map((c): [string, { r: Realization; signals: string[] }] => [c.id, { r, signals: c.signals }]))));

/** Why a path is not there, although the LRU has the value. */
export function whyGone(p: Project, b: NameRecord & { signalId: string }): Reason {
  const c = carriers(p).get(b.frameId!);
  if (!c?.signals.includes(b.signalId)) return 'frame-gone';
  const chosen = b.subscriptionId === undefined ? undefined : recordsBehind(p).subscriptions.find((s) => s.id === b.subscriptionId)?.bindings;
  if (chosen?.length && !chosen.some((x) => x.realizationId === c.r.id && x.port === b.port)) {
    const port = p.devices.find((d) => (d.uid ?? d.id) === b.device || d.id === b.device)?.ports.find((x) => x.id === b.port);
    if (port?.bus === c.r.bus) return 'not-chosen';
  }
  return 'port-gone';
}

/** Those that are likest to the old path first: the same frame, then the same transmission, then as the design has them. */
const nearest = (b: NameRecord, places: Free[]): Free[] => {
  const of = (x: Free) => (x.frameId === b.frameId ? (x.port === b.port ? 0 : 1) : b.frameId?.startsWith(`${x.path.transmission}-`) ? 2 : 3);
  return b.frameId === undefined ? places : [...places].sort((x, y) => of(x) - of(y));
};

/**
 * Why a name is set aside, or undefined while it has a place in the design. One from before that says no path has its
 * place at its value: where that has several paths, the page asks which one it is for (`placeOf` in paths.ts).
 */
export function asideOf<R extends NameRecord = SignalBinding>(p: Project, b: R): Aside<R> | undefined {
  const place = placeOf(p, b);
  if (place.at === 'path') return undefined;
  const lru = p.devices.find((d) => (d.uid ?? d.id) === b.device) ?? deviceById(p, b.device);
  const made = (reason: Reason, more: Partial<Aside<R>> = {}): Aside<R> => ({ binding: b, reason, to: [], occupied: [], ...more });
  if (!lru) return made('lru-gone');
  const { signalId } = b;
  if (signalId === undefined) return undefined;
  const at = { device: lru.uid ?? lru.id, signalId, ...(b.subscriptionId === undefined ? {} : { subscriptionId: b.subscriptionId }) };
  // A variable that names no source can be for any value of its signal, and waits for a person to say which.
  const there = valuesOf(p, at.device).has(ofValue(at)) || (b.target === undefined && b.subscriptionId === undefined
    && [...valuesOf(p, at.device).values()].some((v) => v.signalId === signalId));
  // A variable that names no source has its place wherever placeOf finds it one.
  if (b.frameId === undefined && !b.unassigned && (there || place.at === 'several' || (place.at === 'none' && place.missing))) return undefined;
  const all = [...placesOf(p, at.device).values()];
  const offered = (reason: Reason, places: Free[], more: Partial<Aside<R>> = {}): Aside<R> => {
    const occupied = places.flatMap((value) => { const by = occupantOf(p, b, value); return by ? [{ value, by }] : []; });
    return made(reason, { to: nearest(b, places.filter((v) => !occupied.some((o) => o.value === v))), occupied, ...more });
  };
  if (b.unassigned && place.at === 'unassigned' && (there || place.choices.length)) {
    const keys = new Set(place.choices.map((x) => x.key));
    return offered('unassigned', all.filter((v) => keys.has(v.path.key)));
  }
  if (there) return offered(whyGone(p, { ...b, signalId }), all.filter((v) => ofValue(v) === ofValue(at)));
  const signal = signalById(p, signalId);
  if (!signal) return made('signal-gone');
  let successor = signal.retiredBy;
  const seen = new Set([signal.id]);
  for (let next = successor; next && !seen.has(next); next = signalById(p, next)?.retiredBy) { seen.add(next); successor = next; }
  const sent = b.subscriptionId === undefined;
  const instead = (v: ValueKey) => (successor
    ? v.signalId === successor && v.subscriptionId === b.subscriptionId
    : !sent && v.signalId === signalId && v.subscriptionId !== undefined);
  let places = all.filter(instead);
  // The successor in the same frame, at the same port, is the one.
  const same = successor ? places.filter((v) => v.frameId === b.frameId && v.port === b.port) : [];
  if (same.length) places = same;
  const { to, occupied } = offered('taken', places);
  const reason: Reason = places.length && !to.length ? 'taken' : successor ? 'replaced' : [...valuesOf(p, at.device).values()].some(instead) ? 'source-gone' : 'not-handled';
  return made(reason, { to, occupied, ...(successor ? { successor } : {}) });
}

/** The value of a path, for a name that nobody has assigned to one: it goes there as it is, and is still to be assigned. */
const unpathed = ({ device, signalId, subscriptionId, row }: Free, b: SignalBinding): Value => ({ device, signalId, ...(subscriptionId === undefined ? {} : { subscriptionId }), row, ...(b.unassigned ? { unassigned: true } : {}) });
/**
 * Where a binding of a replaced signal goes at one press, alone or with all others: to the same path, or to the only one of
 * the successor. One that has no path yet goes to the value where that has several, and is assigned there.
 */
export function toSuccessor({ binding: b, reason, to }: Aside): Value | undefined {
  if (reason !== 'replaced' || !to.length) return undefined;
  if (to.length === 1 && !b.unassigned) return to[0];
  return b.frameId === undefined && to.every((v) => ofValue(v) === ofValue(to[0])) ? unpathed(to[0], b) : undefined;
}

const asideAmong = <R extends NameRecord>(p: Project, all: readonly R[]): Aside<R>[] => placeRecords(p, all).off.flatMap(({ record }) => asideOf(p, record) ?? []);
export const setAside = once((p: Project): Aside[] => [...asideAmong(p, bindingsInUse(p)), ...discreteNamesInUse(p).flatMap((binding): Aside[] => {
  const reason = discreteGone(p, binding);
  return reason ? [{ binding, reason, to: [], occupied: [] }] : [];
})]);
const discreteNamesInUse = (p: Project): SignalBinding[] => {
  const shown = new Set(allTargets(p).filter((t) => !t.retired).map((t) => t.id));
  return discreteNames(p).filter((b) => shown.has(b.target));
};
/** The same for the variables of flight software. */
export const variablesAside = once((p: Project): Aside<SoftwareMapping>[] => [...asideAmong(p, signalVariables(p)), ...p.mappings.filter(ofDiscrete).flatMap((binding): Aside<SoftwareMapping>[] => {
  const reason = discreteGone(p, binding);
  return reason ? [{ binding, reason, to: [], occupied: [] }] : [];
})]);

/** Those for a target that is not there, which only a merge leaves behind. They can only be removed. */
export const untargeted = once((p: Project): Aside[] => {
  const known = new Set(allTargets(p).map((t) => t.id));
  return [...signalBindingsOf(p), ...discreteNames(p)].filter((b) => !known.has(b.target)).map((binding) => ({ binding, reason: 'target-gone', to: [], occupied: [] }));
});

// ---------------------------------------------------------------------------
// Replacing an LRU

export interface Moves {
  /** Permanent IDs of LRUs, from the old one to the one that takes its place. */
  devices?: ReadonlyMap<string, string>;
  /** Subscription IDs likewise. They hold the ID of the LRU. */
  subscriptions?: ReadonlyMap<string, string>;
}

/**
 * The bindings and configurations of an LRU that was replaced, as those of the one that took its place. Nothing else
 * carries a binding along. Its path stays: a transmission keeps its ID, and a port that a name is for keeps its own. A
 * binding does not move to where one of its target already is: it stays, and is set aside. The same project where nothing
 * changes.
 */
export function carried(p: Project, { devices = new Map(), subscriptions = new Map() }: Moves): Project {
  const turned = (b: SignalBinding): SignalBinding => {
    const device = devices.get(b.device) ?? b.device;
    const subscriptionId = b.subscriptionId === undefined ? undefined : subscriptions.get(b.subscriptionId) ?? b.subscriptionId;
    return device === b.device && subscriptionId === b.subscriptionId ? b : { ...b, device, ...(subscriptionId === undefined ? {} : { subscriptionId }) };
  };
  const all = p.signalBindings ?? [];
  const next = all.map(turned);
  const at = (b: SignalBinding) => `${b.target} ${b.discreteId ?? ''} ${ofValue(b)}`;
  const staying = new Map<string, SignalBinding[]>();
  all.forEach((b, i) => { if (next[i] !== b) return; const own = staying.get(at(b)); if (own) own.push(b); else staying.set(at(b), [b]); });
  // One that says no path can be on any of them.
  const taken = (b: SignalBinding) => staying.get(at(b))?.some((x) => x.frameId === undefined || b.frameId === undefined || (x.frameId === b.frameId && x.port === b.port));
  const signalBindings = next.map((b, i) => (b !== all[i] && taken(b) ? all[i] : b));
  const configurations = (p.configurations ?? []).map((c) => {
    const moving = Object.keys(c.lrus).filter((d) => devices.has(d) && devices.get(d) !== d && !(devices.get(d)! in c.lrus));
    return moving.length ? { ...c, lrus: Object.fromEntries(Object.entries(c.lrus).map(([d, x]) => [moving.includes(d) ? devices.get(d)! : d, x])) } : c;
  });
  const bound = signalBindings.some((b, i) => b !== all[i]);
  const configured = configurations.some((c, i) => c !== p.configurations![i]);
  return bound || configured ? tidied({ ...p, ...(bound ? { signalBindings } : {}), ...(configured ? { configurations } : {}) }) : p;
}

// ---------------------------------------------------------------------------
// What an edit does, in words

/** "14 signal bindings in 3 targets", and "Bench HIL 6, Desktop SIL 6, FTI 2". */
function byTarget(p: Project, bindings: SignalBinding[]) {
  const counts = allTargets(p).map((t) => [t.name!, bindings.filter((b) => b.target === t.id).length] as const).filter(([, n]) => n);
  return { many: `${plural(bindings.length, 'signal binding')} in ${plural(counts.length, 'endpoint')}`, each: counts.map(([name, n]) => `${name} ${n}`).join(', ') };
}

/** Names that an edit takes the path from: each with the one it had, and those it can be moved to. */
export interface Lost<R extends NameRecord = SignalBinding> { record: R; from?: SignalPath; to: Free[] }

/** Where each name belongs, for whoever asks for all of them in two versions. */
const placesAmong = (p: Project, all: readonly NameRecord[]) => {
  const { on, off } = placeRecords(p, all);
  return new Map<NameRecord, Place>([
    ...[...on].flatMap(([key, records]) => records.map((r): [NameRecord, Place] => [r, { at: 'path', path: pathByKey(p, key)! }])),
    ...off.map(({ record, place }): [NameRecord, Place] => [record, place]),
  ]);
};
const placesOfBindings = once((p: Project) => placesAmong(p, bindingsInUse(p)));
const placesOfVariables = once((p: Project) => placesAmong(p, signalVariables(p)));
const placeIn = (p: Project, r: NameRecord): Place => (r.target === undefined ? placesOfVariables : placesOfBindings)(p).get(r) ?? placeOf(p, r);

/** Whether a name has its path no longer. `now` is the same record after the edit. */
function lostBy<R extends NameRecord>(before: Project, after: Project, record: R, now: R): Lost<R> | undefined {
  const was = placeIn(before, record);
  if (was.at !== 'path') {
    const aside = asideOf(after, now);
    return aside && aside.reason !== 'unassigned' && !asideOf(before, record) ? { record: now, to: aside.to } : undefined;
  }
  // One that says no path is given the one it had, before the edit counts.
  const { device, signalId, subscriptionId, frameId, port } = was.path;
  const same = now.device === record.device && now.signalId === record.signalId && (now.subscriptionId === record.subscriptionId || now.subscriptionId === subscriptionId);
  const fixed: R = now.frameId === undefined && !now.unassigned && same ? { ...now, device, signalId, ...(subscriptionId === undefined ? {} : { subscriptionId }), frameId, ...(port === undefined ? {} : { port }) } : now;
  if (fixed.frameId === undefined ? !asideOf(after, fixed) : placeIn(after, fixed).at === 'path') return undefined;
  return { record: now, from: was.path, to: asideOf(after, fixed)?.to ?? [] };
}

export interface ChangedNames { aside: Lost[]; along: SignalBinding[]; variables: Lost<SoftwareMapping>[] }
/** What an edit sets aside, with old and new paths side by side, and what goes along, from one version of the project to the next. */
export function changedNames(before: Project, after: Project): ChangedNames {
  return { ...changedOfTargets(before, after), variables: changedVariables(before, after) };
}
function changedOfTargets(before: Project, after: Project): Omit<ChangedNames, 'variables'> {
  const out: Omit<ChangedNames, 'variables'> = { aside: [], along: [] };
  if (before === after) return out;
  const was = new Map(bindingsInUse(before).map((b) => [b.id, b]));
  for (const b of bindingsInUse(after)) {
    const old = was.get(b.id);
    if (!old) continue;
    const lost = lostBy(before, after, old, b);
    if (lost) { out.aside.push(lost); continue; }
    if (old === b) continue;
    const [x, y] = [placeIn(before, old), placeIn(after, b)];
    if (x.at === 'path' && y.at === 'path' ? x.path.key !== y.path.key : ofValue(old) !== ofValue(b)) out.along.push(b);
  }
  const held = new Map(discreteNamesInUse(before).map((b) => [b.id, b]));
  for (const b of discreteNamesInUse(after)) {
    const old = held.get(b.id);
    if (!old || discreteGone(before, old)) continue;
    if (discreteGone(after, b)) out.aside.push({ record: b, to: [] });
    else if (old.device !== b.device) out.along.push(b);
  }
  return out;
}
function changedVariables(before: Project, after: Project): Lost<SoftwareMapping>[] {
  if (before === after) return [];
  let written: Project | undefined;
  const discretes = lostDiscretes(before, after);
  return [...variablePairs(before, after).flatMap(([m, at, moved]) => {
    // One without a path that went to another LRU has its old path written into it, as the edit itself does.
    const now = moved && after.mappings[at].frameId === undefined ? (written ??= fixPaths(after, before)).mappings[at] : after.mappings[at];
    return lostBy(before, after, m, now) ?? [];
  }), ...discretes];
}
/** The variables of discretes that were on a row, and are on none now. */
function lostDiscretes(before: Project, after: Project): Lost<SoftwareMapping>[] {
  const aside = variablesAside(after).filter((x) => ofDiscrete(x.binding));
  if (!aside.length) return [];
  const was = new Set(before.mappings.filter((m) => ofDiscrete(m) && !discreteGone(before, m)).map((m) => `${deviceById(before, m.device)?.uid ?? m.device}|${m.discreteId}`));
  return aside.flatMap(({ binding: m }) => (was.has(`${deviceById(after, m.device)?.uid ?? m.device}|${m.discreteId}`) ? [{ record: m, to: [] }] : []));
}

/**
 * Each variable of before with where it is now in the list of after. A variable has no ID, so it is known by what it says,
 * the closest first. `moved` is one of an LRU that another took the place of, under another ID.
 */
function variablePairs(before: Project, after: Project): [SoftwareMapping, number, boolean][] {
  const uid = (p: Project, m: SoftwareMapping) => deviceById(p, m.device)?.uid ?? m.device;
  const ids = (p: Project) => new Set(p.devices.map((d) => d.uid ?? d.id));
  const [had, has] = [ids(before), ids(after)];
  // Those of an LRU that only one of the two versions has are looked for among each other.
  const lru = (p: Project, m: SoftwareMapping, other: Set<string>) => { const id = uid(p, m); return other.has(id) ? id : ''; };
  type Says = (m: SoftwareMapping) => unknown[] | undefined;
  const loose: Says = (m) => [m.signalId, m.variable];
  const ways: [Says, Says][] = [
    [(m) => [m.signalId, m.variable, m.subscriptionId, m.frameId, m.port], (m) => [m.signalId, m.variable, m.subscriptionId, m.frameId, m.port]],
    // It got another source, as one of another LRU has.
    [(m) => (m.frameId === undefined ? undefined : [m.signalId, m.variable, m.frameId, m.port]), (m) => [m.signalId, m.variable, m.frameId, m.port]],
    // Its signal was replaced by another.
    [(m) => (m.frameId === undefined ? undefined : [m.variable, m.frameId, m.port]), (m) => [m.variable, m.frameId, m.port]],
    // One that said no path can have been given a source or a path by the edit.
    [(m) => (m.frameId === undefined ? loose(m) : undefined), loose],
  ];
  const out: [SoftwareMapping, number, boolean][] = [];
  const used = new Set<number>();
  let left = signalVariables(before);
  for (const [was, is] of ways) {
    if (!left.length) break;
    const free = new Map<string, number[]>();
    after.mappings.forEach((m, i) => {
      const says = used.has(i) || ofDiscrete(m) ? undefined : is(m);
      if (!says) return;
      const key = JSON.stringify([lru(after, m, had), ...says]);
      const same = free.get(key);
      if (same) same.push(i); else free.set(key, [i]);
    });
    left = left.filter((m) => {
      const says = was(m);
      const at = says && free.get(JSON.stringify([lru(before, m, has), ...says]))?.shift();
      if (at === undefined) return true;
      used.add(at);
      out.push([m, at, !has.has(uid(before, m))]);
      return false;
    });
  }
  // As the design had them, which is the order they are named in.
  const order = new Map(before.mappings.map((m, i) => [m, i]));
  return out.sort((x, y) => order.get(x[0])! - order.get(y[0])!);
}

/** The signal bindings alone. */
export function changedBindings(before: Project, after: Project): { aside: SignalBinding[]; along: SignalBinding[] } {
  const { aside, along } = changedOfTargets(before, after);
  return { aside: aside.map((x) => x.record), along };
}

/** At most this many variables are named in a sentence. */
const NAMED = 6;
/** The sentences for the preview of an edit, or with `made` for after it. None where it touches no name. */
export function bindingEffect(before: Project, after: Project, made = false): string[] {
  const { aside: lost, along, variables } = changedNames(before, after);
  const aside = lost.map((x) => x.record);
  const out: string[] = [];
  const verb = (n: number) => (!made ? 'will be' : n === 1 ? 'was' : 'were');
  if (aside.length) { const x = byTarget(after, aside); out.push(`${x.many} ${verb(aside.length)} set aside: ${x.each}. ${aside.length === 1 ? 'It is' : 'They are'} kept.`); }
  if (along.length) { const x = byTarget(after, along); out.push(`${x.many} ${made ? 'went' : along.length === 1 ? 'goes' : 'go'} along to the new place: ${x.each}.`); }
  if (variables.length) {
    const names = variables.map(({ record: m }) => `${m.variable || m.simulation || 'one without a name'} of ${m.device}`);
    const more = names.length - NAMED;
    out.push(`${plural(names.length, 'software variable')} ${verb(names.length)} set aside: ${more > 1 ? `${names.slice(0, NAMED).join(', ')} and ${more} more` : list(names)}. ${names.length === 1 ? 'It is' : 'They are'} kept.`);
  }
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
 * Where each of these finds its path at another LRU, by signal, frame and port, and by source. A port has an ID of its LRU
 * alone, so where that is another the frame has to come in at one port only. What another LRU sends is in other frames, so
 * there it has to be the only one. One whose path is not there, or has a binding of its target already, is left out and
 * stays set aside. One that nobody has assigned to a path finds its value, and is assigned there.
 */
export function matchAt(p: Project, bindings: SignalBinding[], device: string): { id: string; to: Value }[] {
  const bySignal = new Map<string, Free[]>();
  for (const v of placesOf(p, device).values()) { const own = bySignal.get(v.signalId); if (own) own.push(v); else bySignal.set(v.signalId, [v]); }
  const taken = new Set<string>();
  return bindings.flatMap((b) => {
    let fit = (bySignal.get(b.signalId) ?? []).filter((v) => (b.subscriptionId === undefined
      ? v.subscriptionId === undefined
      : v.subscriptionId !== undefined && sourceIn(v.subscriptionId) === sourceIn(b.subscriptionId)));
    if (b.frameId !== undefined) {
      const frame = fit.filter((v) => v.frameId === b.frameId);
      if (frame.length || b.subscriptionId !== undefined) fit = frame;
      const port = fit.filter((v) => v.port === b.port);
      if (port.length && b.subscriptionId !== undefined) fit = port;
    }
    const [to] = fit;
    if (to && b.frameId === undefined && (b.unassigned || fit.length > 1)) {
      const value = unpathed(to, b);
      const key = `${b.target} ${keyOf(value)}`;
      if (taken.has(key)) return [];
      taken.add(key);
      return [{ id: b.id, to: value }];
    }
    if (fit.length !== 1 || occupantOf(p, b, to) || taken.has(`${b.target} ${to.path.key}`)) return [];
    taken.add(`${b.target} ${to.path.key}`);
    return [{ id: b.id, to }];
  });
}
