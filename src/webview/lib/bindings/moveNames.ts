import type { Project, SignalBinding, SoftwareMapping } from '../../../core/model/types';
import { deviceById, messageById } from '../lookup';
import { list, publishersOf } from '../routing';
import { allTargets, BUILT_IN_TARGETS } from './data';
import { addBinding, changeBinding, moveBindings, removeBindings, swapBindings, type Many } from './edit';
import { portWithId } from './fixPaths';
import { matchAt, occupantOf } from './follow';
import { pathKey, placeRecords, type SignalPath } from './paths';
import { isBinding, targetOf, type Name, type Waiting } from './waiting';
import { signalVariables, variablesOfDiscrete } from '../discreteVariables';

/**
 * Moving, assigning and removing names, whether of flight software or of another target. Each is one ordinary edit of the
 * project it is given, which Undo takes back. A name never takes the place of another: it stays where it is, and that is said.
 */

/** Where a name goes: a path, or a value whose path is still to be assigned. */
export interface To { device: string; signalId: string; subscriptionId?: string; frameId?: string; port?: string; unassigned?: boolean }
export interface Move { name: Name; to: To }

const TAKEN = 'Another name of its endpoint is there already.';
const lruName = (p: Project, uid: string) => p.devices.find((d) => (d.uid ?? d.id) === uid)?.id ?? uid;
const at = (p: Project, m: SoftwareMapping, to: To): SoftwareMapping => {
  const { subscriptionId: _s, frameId: _f, port: _p, unassigned: _u, ...rest } = m;
  return {
    ...rest, device: lruName(p, to.device), signalId: to.signalId, ...(to.subscriptionId === undefined ? {} : { subscriptionId: to.subscriptionId }),
    ...(to.frameId === undefined ? {} : { frameId: to.frameId }), ...(to.port === undefined ? {} : { port: to.port }), ...(to.unassigned ? { unassigned: true as const } : {}),
  };
};

/** The project in which every port that is written has an ID, and the same places with it. */
function withPorts<T extends { to: To }>(p: Project, moves: T[]): { project: Project; moves: T[] } {
  let project = p;
  const ids = new Map<string, string | undefined>();
  const next = moves.map((m) => {
    if (m.to.port === undefined) return m;
    const key = JSON.stringify([m.to.device, m.to.port]);
    if (!ids.has(key)) { const made = portWithId(project, m.to.device, m.to.port); project = made.project; ids.set(key, made.port); }
    const port = ids.get(key);
    return port === m.to.port ? m : { ...m, to: { ...m.to, port } };
  });
  return { project, moves: next };
}

export function moveNames(p: Project, all: Move[]): Many {
  const { project: ready, moves } = withPorts(p, all);
  const made = moveBindings(ready, moves.flatMap(({ name, to }) => (isBinding(name) ? [{ id: name.id, to: { ...to, ...(to.unassigned ? { unassigned: true as const } : { unassigned: undefined }) } }] : [])));
  let { done, refused } = made;
  const on = placeRecords(ready, signalVariables(ready)).on;
  const [next, taken] = [new Map<Name, SoftwareMapping>(), new Set<string>()];
  const there = new Set<Name>(p.mappings);
  for (const { name, to } of moves) {
    if (isBinding(name)) continue;
    if (!there.has(name)) { refused = 'That variable is not there any more.'; continue; }
    if (to.frameId !== undefined) {
      const key = pathKey({ ...to, frameId: to.frameId });
      if (taken.has(key) || on.get(key)?.some((x) => x !== name)) { refused = TAKEN; continue; }
      taken.add(key);
    }
    next.set(name, at(ready, name, to));
    done += 1;
  }
  const project = next.size ? { ...made.project, mappings: made.project.mappings.map((m) => next.get(m) ?? m) } : made.project;
  return { project: done ? project : p, done, ...(refused ? { refused } : {}) };
}

/** A name of a discrete to another discrete of its LRU. A variable takes its simulation name along. */
export function moveToDiscrete(p: Project, name: Name, discreteId: string): Many {
  if (isBinding(name)) {
    const made = changeBinding(p, name.id, { discreteId });
    return made.refused === undefined ? { project: made.project, done: 1 } : { project: p, done: 0, refused: made.refused };
  }
  if (!p.mappings.includes(name)) return { project: p, done: 0, refused: 'That variable is not there any more.' };
  if (variablesOfDiscrete(p, name.device, discreteId).length) return { project: p, done: 0, refused: TAKEN };
  return { project: { ...p, mappings: p.mappings.map((m) => (m === name ? { ...m, discreteId } : m)) }, done: 1 };
}

export function removeNames(p: Project, names: Name[]): Many {
  const made = removeBindings(p, names.flatMap((x) => (isBinding(x) ? [x.id] : [])));
  const gone = new Set<Name>(names.filter((x) => !isBinding(x)));
  const mappings = made.project.mappings.filter((m) => !gone.has(m));
  const n = made.project.mappings.length - mappings.length;
  return n ? { ...made, project: { ...made.project, mappings }, done: made.done + n } : made;
}

/** The one takes the place of the other: each gets the path of the other. */
export function swapNames(p: Project, a: Name, b: Name): Many {
  if (isBinding(a) && isBinding(b)) return swapBindings(p, a.id, b.id);
  if (isBinding(a) || isBinding(b)) return { project: p, done: 0, refused: 'The two names are of different endpoints.' };
  const place = (m: SoftwareMapping): To => ({ ...m, device: deviceById(p, m.device)?.uid ?? m.device });
  // One that says no path gets the one that it is on.
  const on = [...placeRecords(p, signalVariables(p)).on].find(([, all]) => all.includes(b))?.[0];
  const path = on === undefined ? undefined : JSON.parse(on) as string[];
  const { project, moves: [to] } = withPorts(p, [{ to: path ? { device: path[0], signalId: path[1], ...(path[2] ? { subscriptionId: path[2] } : {}), frameId: path[3], ...(path[4] ? { port: path[4] } : {}) } : place(b) }]);
  return { project: { ...project, mappings: project.mappings.map((m) => (m === a ? at(p, a, to.to) : m === b ? at(p, b, place(a)) : m)) }, done: 2 };
}

/** One name for every path of a value that is sent, each a record of its own. Only what a person asks for. */
export function onEveryPath(p: Project, { record, choices }: Waiting): Many {
  const [first, ...more] = choices;
  if (!first || choices.some((x) => x.subscriptionId !== undefined)) return { project: p, done: 0, refused: 'Only a value that is sent can have one name on every path.' };
  const made = moveNames(p, [{ name: record, to: first }]);
  if (made.refused !== undefined) return { ...made, project: p, done: 0 };
  let { project } = made;
  for (const to of more) {
    if (!isBinding(record)) { project = { ...project, mappings: [...project.mappings, at(p, record, to)] }; continue; }
    const { id: _id, unassigned: _u, via: _v, ...fields } = record;
    const added = addBinding(project, { ...fields, frameId: to.frameId } as Omit<SignalBinding, 'id'>);
    if (added.refused !== undefined) return { project: p, done: 0, refused: added.refused };
    project = added.project;
  }
  return { project, done: choices.length };
}
/** Whether that is offered: for a value that is sent, no path of which is taken. A recorder needs a name for each. */
export const canBeEverywhere = (p: Project, x: Waiting): boolean =>
  x.choices.length > 1 && x.free.length === x.choices.length && x.choices.every((c) => c.subscriptionId === undefined)
  && allTargets(p).find((t) => t.id === targetOf(x.record))?.kind !== 'observer';

/** For one press: the names that have exactly one free path on a bus, or from a source. The rest stays, and is assigned one by one. */
export interface Together { by: 'bus' | 'source'; name: string; moves: { name: Name; to: SignalPath }[]; left: number }
export function together(p: Project, waiting: Waiting[]): Together[] {
  const one = (by: Together['by'], name: string, fits: (path: SignalPath) => boolean): Together => {
    const taken = new Set<string>();
    const moves = waiting.flatMap(({ record, free }) => {
      const [to, ...more] = free.filter(fits);
      const key = to && `${targetOf(record)} ${to.key}`;
      if (!to || more.length || taken.has(key)) return [];
      taken.add(key);
      return [{ name: record, to }];
    });
    return { by, name, moves, left: waiting.length - moves.length };
  };
  const free = waiting.flatMap((x) => x.free);
  const sender = (path: SignalPath) => (path.subscriptionId === undefined ? undefined : fromOf(p, path.messageId));
  // By source only where a name could be from several: else it says nothing that the bus does not.
  const several = waiting.some((x) => new Set(x.free.map((path) => path.subscriptionId)).size > 1);
  const sources = several ? [...new Set(free.flatMap((path) => sender(path) ?? []))] : [];
  return [...[...new Set(free.map((x) => x.bus))].map((bus) => one('bus', bus, (x) => x.bus === bus)), ...sources.map((name) => one('source', name, (x) => sender(x) === name))]
    .filter((x) => x.moves.length).sort((a, b) => b.moves.length - a.moves.length);
}
const fromOf = (p: Project, messageId: string) => { const m = messageById(p, messageId); return m && (list(publishersOf(p, m)) || undefined); };

/** Where each finds its path at another LRU (`matchAt`), for variables of flight software as well. */
export function matchNames(p: Project, names: Name[], device: string): Move[] {
  const as = names.map((x, i): SignalBinding => (isBinding(x) ? x : { ...x, id: `v${i}`, target: BUILT_IN_TARGETS[0].id, path: x.variable } as unknown as SignalBinding));
  const of = new Map(as.map((x, i) => [x.id, names[i]]));
  return matchAt(p, as, device).flatMap(({ id, to }) => { const name = of.get(id)!; return !isBinding(name) && occupantOf(p, name, to) ? [] : [{ name, to }]; });
}
