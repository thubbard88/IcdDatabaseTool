import type { Configuration, Project, SignalBinding, Target } from '../../../core/model/types';
import { once } from '../once';
import { list } from '../routing';
import { signalBindingsOf } from './bound';
import { columnsOf, type Column } from './columns';
import { endpointCounts, variablesAmong } from './counts';
import { allTargets, BUILT_IN_TARGETS, isBuiltIn, ofDiscretes } from './data';
import { discreteGone, namesInDesign } from './discretes';
import { addBindings, addTarget, isObserver, OBSERVED, type Edited } from './edit';
import { inDesign } from './fill';
import { givenPortIds } from './fixPaths';
import { movedTarget } from './targetList';
import { listWords, symbolListOf } from './symbols';
import { pathByKey, placeRecords, type PathAt } from './paths';
import type { MappingField } from './ofSource';
import { NUMBERS, type Numbers } from '../newNumbers';
import { signalVariables } from '../discreteVariables';

/**
 * Software endpoints: what the screen calls a target (issue #373). The common ones, the key made from a name, adding
 * several in one edit, and what the list of all of them says.
 */

/** How a program runs: a software target with `names` lru or target, or an observer. */
export type How = 'lru' | 'target' | 'recorder';
export const HOW: Record<How, string> = { lru: 'Separate program in each LRU', target: 'One program for all LRUs', recorder: 'Recorder, only records' };
export const howOf = (t: Target): How => (t.kind === 'observer' ? 'recorder' : t.names === 'target' ? 'target' : 'lru');

export const COMMON_ENDPOINTS: readonly { name: string; how: How }[] = [
  { name: 'SIL', how: 'lru' },
  { name: 'SIL, whole aircraft', how: 'target' },
  { name: 'HIL', how: 'target' },
  { name: 'Iron bird', how: 'lru' },
  { name: 'Integration bench', how: 'target' },
  { name: 'Recorder', how: 'recorder' },
];

export const tagOf = (t: Target): 'in the ICD' | 'beside the ICD' | 'retired' => (t.retired ? 'retired' : isBuiltIn(t.id) ? 'in the ICD' : 'beside the ICD');

/** Letters, digits and _, made from the name, and none that is taken (whatever its case). */
export function keyFor(name: string, taken: Iterable<string>): string {
  const base = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'endpoint';
  const used = new Set([...taken].map((x) => x.toLowerCase()));
  let key = base;
  for (let i = 2; used.has(key); i++) key = `${base}_${i}`;
  return key;
}

export interface NewEndpoint {
  name: string;
  key: string;
  how: How;
  /** The ID of the endpoint whose names it starts with. Without one it starts empty. */
  from?: string;
}

/** Why each cannot be added, and by which of its boxes, against those there are and the ones before it in the list. */
export function problemsOf(p: Project, list: readonly NewEndpoint[]): ({ of: 'name' | 'key'; why: string } | undefined)[] {
  const names = new Set(allTargets(p).map((t) => t.name));
  const keys = new Set(allTargets(p).map((t) => t.key!.toLowerCase()));
  return list.map((x) => {
    const [name, key] = [x.name.trim(), x.key.trim()];
    const ofName = !name ? 'Give a name.' : names.has(name) ? `An endpoint called ${name} is there already.` : undefined;
    const ofKey = !/^\w+$/.test(key) ? 'A key is letters, digits and _.' : keys.has(key.toLowerCase()) ? `The key ${key} is used already.` : undefined;
    names.add(name);
    keys.add(key.toLowerCase());
    return ofName ? { of: 'name', why: ofName } : ofKey ? { of: 'key', why: ofKey } : undefined;
  });
}

/* ---------- Start from the names of another ---------- */

type CopiedName = Pick<SignalBinding, 'device' | 'signalId' | 'subscriptionId' | 'discreteId' | 'field' | 'frameId' | 'port' | 'path' | 'type' | 'unit' | 'conversion'> & {
  /** What only a recorder says, for a copy that is a recorder too. */
  recorded?: Pick<SignalBinding, 'point' | 'sample' | 'optional' | 'alternates'>;
};

interface Names {
  names: CopiedName[];
  /** Names that are on no path, or of a discrete that is set aside, so nothing says where the copy would go. */
  noPath: number;
  /** Names that share their path or discrete with another one, as after a Git merge. Nothing says which of them is right. */
  several: number;
}

const readNames = once((_p: Project) => new Map<string, Names>());

/** Every name is in one of the three, so that what a copy leaves out can be said. */
function namesOf(p: Project, c: Column): Names {
  const known = readNames(p);
  let out = known.get(c.target);
  if (out) return out;
  out = { names: [], noPath: offPath(p).get(c.target) ?? 0, several: 0 };
  const add = <T,>(here: T[], copied: (x: T) => CopiedName) => {
    if (here.length > 1) out!.several += here.length;
    else if (here.length) out!.names.push(copied(here[0]));
  };
  const at = ({ device, signalId, subscriptionId, frameId, port }: PathAt) => ({ device, signalId, frameId, ...(subscriptionId === undefined ? {} : { subscriptionId }), ...(port === undefined ? {} : { port }) });
  if (inDesign(c)) {
    const field = c.fields[0].key as MappingField;
    for (const [key, all] of placeRecords(p, signalVariables(p)).on) {
      add(all.filter((m) => m[field]), (m) => ({ ...at(pathByKey(p, key)!), path: m[field]!, ...(field === 'variable' ? { type: m.type || undefined, unit: m.unit } : {}) }));
    }
    const discretes = new Map<string, SignalBinding[]>();
    for (const b of namesInDesign(p)) if (b.target === c.target && !discreteGone(p, b)) discretes.set(b.id, [...(discretes.get(b.id) ?? []), b]);
    for (const all of discretes.values()) add(all, ({ device, signalId, discreteId, path }) => ({ device, signalId, discreteId, path }));
  } else {
    const records = isObserver(p, c.target);
    const recorded = ({ point, sample, optional, alternates }: SignalBinding) => (records ? { recorded: { ...(point ? { point } : {}), ...(sample === undefined ? {} : { sample }), optional, alternates } } : {});
    for (const [key, all] of placeRecords(p, signalBindingsOf(p)).on) {
      add(all.filter((b) => b.target === c.target), (b) => ({ ...at(pathByKey(p, key)!), path: b.path, type: b.type, unit: b.unit, conversion: b.conversion, ...recorded(b) }));
    }
    const discretes = new Map<string, SignalBinding[]>();
    for (const b of ofDiscretes(p)) {
      if (b.target !== c.target || discreteGone(p, b)) continue;
      const key = JSON.stringify([b.device, b.discreteId]);
      discretes.set(key, [...(discretes.get(key) ?? []), b]);
    }
    for (const all of discretes.values()) add(all, (b) => ({ device: b.device, signalId: b.signalId, discreteId: b.discreteId, field: b.field, path: b.path, ...recorded(b) }));
  }
  known.set(c.target, out);
  return out;
}

export interface Source { id: string; name: string; count: number }
/** The endpoints that have names to start from, each with how many variables. */
export function startSources(p: Project): Source[] {
  return columnsOf(p).flatMap((c) => {
    const n = namesOf(p, c);
    const count = n.names.length + n.several + n.noPath;
    // Variables, as the page of the endpoint counts them, and each name that the copy will say it leaves out.
    return count ? [{ id: c.target, name: c.name, count: variablesAmong(n.names) + n.several + n.noPath }] : [];
  });
}

export interface CopyPlan extends Names {
  /** Names that the new endpoint can have only once, and that are used more often. */
  twice: number;
}

/** What a new endpoint that runs like this gets from another. */
export function copyPlan(p: Project, from: string, how: How): CopyPlan {
  const c = columnsOf(p).find((x) => x.target === from);
  if (!c) return { names: [], noPath: 0, several: 0, twice: 0 };
  const all = namesOf(p, c);
  if (how === 'lru') return { ...all, twice: 0 };
  // One program: a name belongs to one LRU. A recorder: a name is one channel, so to one value.
  const owner = (x: CopiedName) => (how === 'target' ? x.device : JSON.stringify([x.device, x.signalId, x.subscriptionId, x.discreteId]));
  const called = (x: CopiedName) => [x.path, ...((how === 'recorder' && x.recorded?.alternates) || [])];
  const owners = new Map<string, Set<string>>();
  for (const x of all.names) for (const name of called(x)) (owners.get(name) ?? owners.set(name, new Set()).get(name)!).add(owner(x));
  const had = new Set<string>();
  const names = all.names.filter((x) => {
    if (called(x).some((name) => owners.get(name)!.size > 1)) return false;
    if (how !== 'recorder') return true;
    const first = !called(x).some((name) => had.has(name));
    if (first) called(x).forEach((name) => had.add(name));
    return first;
  });
  return { ...all, names, twice: variablesAmong(all.names) - variablesAmong(names) };
}

/** All of them, with the names they start from, in one edit, so that one Undo takes them back. The design is not changed. */
export function addEndpoints(p: Project, list: readonly NewEndpoint[], numbers: Numbers = NUMBERS): { project: Project; ids: string[]; refused?: never } | { refused: string; project?: never; ids?: never } {
  let project = p;
  const ids: string[] = [];
  const names: Omit<SignalBinding, 'id'>[] = [];
  for (const { name, key, how, from } of list) {
    const made = addTarget(project, { name: name.trim(), key: key.trim(), kind: how === 'recorder' ? 'observer' : 'software', names: how === 'lru' ? 'lru' : 'target' }, numbers);
    if (made.refused !== undefined) return { refused: made.refused };
    project = made.project;
    ids.push(made.id);
    if (!from) continue;
    // Read from the project as it was, which has not got the new ones.
    for (const { recorded, ...x } of copyPlan(p, from, how).names) {
      names.push({ ...x, ...(how === 'recorder' ? { ...OBSERVED, ...recorded } : {}), target: made.id });
    }
  }
  if (names.length) project = givenPortIds(p, addBindings(project, names, numbers).project);
  return { project, ids };
}

/* ---------- The list of all ---------- */

export interface Variables { count: number; lrus: number }
/** How many variables each endpoint has, hidden ones and those that are set aside among them, and at how many LRUs. */
export const variablesOf = once((p: Project): Map<string, Variables> => {
  const of = new Map<string, { count: number; lrus: Set<string> }>();
  const add = (target: string, lru: string) => {
    const x = of.get(target) ?? of.set(target, { count: 0, lrus: new Set() }).get(target)!;
    x.count += 1;
    x.lrus.add(lru);
  };
  for (const b of p.signalBindings ?? []) add(b.target, b.device);
  for (const m of p.mappings) {
    if (m.variable) add(BUILT_IN_TARGETS[0].id, m.device);
    if (m.simulation) add(BUILT_IN_TARGETS[1].id, m.device);
  }
  return new Map(allTargets(p).map((t) => [t.id, { count: of.get(t.id)?.count ?? 0, lrus: of.get(t.id)?.lrus.size ?? 0 }]));
});

/** How many names of each endpoint are on no path, or of a discrete that is set aside. No cell shows them. */
const offPath = once((p: Project): Map<string, number> => {
  const of = new Map<string, number>();
  const add = (target: string) => of.set(target, (of.get(target) ?? 0) + 1);
  for (const { record } of placeRecords(p, signalBindingsOf(p)).off) add(record.target);
  for (const b of [...ofDiscretes(p), ...namesInDesign(p)]) if (discreteGone(p, b)) add(b.target);
  for (const { record } of placeRecords(p, signalVariables(p)).off) {
    if (record.variable) add(BUILT_IN_TARGETS[0].id);
    if (record.simulation) add(BUILT_IN_TARGETS[1].id);
  }
  return of;
});

/** What a person is told it has: the variables as counts.ts counts them, and `kept`, those beside them that no cell shows. */
export function variablesShown(p: Project, id: string): Variables & { kept: number } {
  const { variables: count, lrus } = endpointCounts(p, id).totals;
  // None is counted, and something is stored: it is said all the same, as it keeps the endpoint from being deleted.
  return { count, lrus, kept: count ? offPath(p).get(id) ?? 0 : variablesOf(p).get(id)!.count };
}

/** How many are open, for each configuration that runs it. Undefined where they are not counted. */
export function stillOpen(p: Project, t: Target): { open: number; in?: string }[] | undefined {
  if (t.retired || t.kind === 'observer') return undefined;
  const runs = runsIn(p, t.id);
  if (runs.length) return runs.map((c) => ({ open: endpointCounts(p, t.id, c.id).totals.open, in: c.name }));
  // Flight software is counted without a configuration too, as on Signal bindings.
  return t.id === BUILT_IN_TARGETS[0].id ? [{ open: endpointCounts(p, t.id).totals.open }] : undefined;
}

/** The configurations that run an LRU as this endpoint, or record with it. */
export function runsIn(p: Project, id: string): Configuration[] {
  return (p.configurations ?? []).filter((c) => c.observers?.includes(id) || Object.values(c.lrus).includes(id)
    || (c.default === id && p.devices.some((d) => c.lrus[d.uid ?? d.id] === undefined)));
}

/** Those of the list: all, the retired too. Simulation only while it has names. */
export const listedEndpoints = (p: Project): Target[] =>
  allTargets(p).filter((t) => t.id !== BUILT_IN_TARGETS[1].id || variablesOf(p).get(t.id)!.count > 0);

/** One step earlier or later in the list, past what the list leaves out. */
export function movedInList(p: Project, id: string, by: -1 | 1): Edited {
  const listed = listedEndpoints(p).map((t) => t.id);
  const other = listed[listed.indexOf(id) + by];
  if (other === undefined) return { project: p, id };
  let project = p;
  const order = () => allTargets(project).map((t) => t.id);
  for (let steps = Math.abs(order().indexOf(other) - order().indexOf(id)); steps > 0; steps--) {
    const r = movedTarget(project, id, by);
    if (r.refused !== undefined) return r;
    project = r.project;
  }
  return { project, id };
}

/** Which endpoints have their names checked against a list, for the line above what was found. */
export function checkedWords(p: Project): string {
  const lists = allTargets(p).filter((t) => !t.retired).flatMap((t) => { const list = symbolListOf(p, t.id); return list ? [`${t.name} (${listWords(list)})`] : []; });
  return lists.length ? `Names are checked against a list for ${list(lists)}. No other endpoint has a list.` : 'Symbols are not checked.';
}
