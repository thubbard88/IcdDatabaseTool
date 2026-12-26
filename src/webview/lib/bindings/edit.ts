import type { Configuration, Project, SignalBinding, SymbolList, Target } from '../../model/types';
import { NUMBERS, type Numbers } from '../newNumbers';
import { placeOf } from './paths';
import { fileName } from './symbols';
import { allTargets, byId, isBuiltIn, BUILT_IN_TARGETS, noDiscretes, tidied, type IntegrationKey } from './data';

/**
 * The only place that changes integration data. Each function gives the project with the edit made, or says why it is
 * not made; the one that was given is left as it is, so Undo takes it back like any other edit. A field given as
 * undefined is taken out. What the design holds, such as whether a value is there to be bound, is not looked at: a
 * binding whose value is gone is kept and set aside.
 */

export type Edited = { project: Project; id: string; refused?: never } | { refused: string; project?: never; id?: never };

const NEWER = 'The integration data was made by a newer version of ICD Workbench, so it can be looked at here and not changed. Update the extension.';
const gone = (what: string) => `That ${what} is not there any more.`;

type Rec = { id: string };
const listOf = <T extends Rec>(p: Project, key: IntegrationKey): T[] => (p[key] ?? []) as unknown as T[];
/** The project with one list changed, or the one given when nothing is different. */
function put(p: Project, key: IntegrationKey, id: string, next: Rec | undefined): Edited {
  const list = listOf<Rec>(p, key);
  const had = list.find((x) => x.id === id);
  if (JSON.stringify(had) === JSON.stringify(next)) return { project: p, id };
  const others = list.filter((x) => x.id !== id);
  return { project: tidied({ ...p, [key]: next ? byId([...others, next]) : others }), id };
}
const without = <T extends object>(x: T): T => Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined && v !== '' && v !== false && !(Array.isArray(v) && !v.length))) as T;
const take = (prefix: string, have: Rec[], numbers: Numbers) => numbers.take(prefix, new Set(have.map((x) => x.id)));

/* ---------- Signal bindings ---------- */

/**
 * How a recorder's binding begins where nothing says more, as one typed in a cell or read from a CSV. From the wire it
 * works whether the LRU is software or real hardware.
 */
export const OBSERVED = { point: 'wire', sample: 'update' } satisfies Partial<SignalBinding>;
export const isObserver = (p: Project, target: string): boolean => allTargets(p).find((t) => t.id === target)?.kind === 'observer';

function bindingProblem(p: Project, b: SignalBinding): string | undefined {
  const target = allTargets(p).find((t) => t.id === b.target);
  if (!target) return gone('endpoint');
  const not = b.discreteId === undefined ? undefined : noDiscretes(target.id);
  if (not) return not;
  if (isBuiltIn(target.id)) return `The names of ${target.name} are part of the design, and are edited there.`;
  if (!b.path) return 'Give a name: what the endpoint calls this signal.';
  if (!/^ICD-DEV-\d+$/.test(b.device) || !(b.signalId || b.discreteId)) return 'A binding is for one signal or discrete at one LRU.';
  if (b.discreteId !== undefined && (b.type || b.unit || b.conversion || b.requirement)) return 'A discrete has no type, unit or requirement text for software.';
  if (target.kind === 'observer' && (!b.point || b.sample === undefined)) return `${target.name} records, so a binding needs to say where it records and how often.`;
  if (typeof b.sample === 'object' && !(Number.isFinite(b.sample.rateHz) && b.sample.rateHz > 0)) return 'A rate is a number above 0, in Hz.';
  if (b.conversion && !(Number.isFinite(b.conversion.scale) && Number.isFinite(b.conversion.offset))) return 'A conversion needs a number for the scale and for the offset.';
  return undefined;
}

/** The rules of the names of a recorder: a name is one channel of its recordings, so it stands for one value. */
function namesProblem(all: readonly SignalBinding[], b: SignalBinding): string | undefined {
  if (!b.path.trim()) return 'The primary name cannot be empty.';
  const own = b.alternates ?? [];
  if (own.some((x) => !x.trim())) return 'An alternate name cannot be empty.';
  const names = [b.path, ...own];
  const twice = names.find((x, i) => names.indexOf(x) !== i);
  if (twice !== undefined) return `${twice} is there already. An alternate name differs from the primary one and from the other alternates.`;
  const taken = all.find((x) => x.id !== b.id && x.target === b.target && [x.path, ...(x.alternates ?? [])].some((n) => names.includes(n)));
  if (!taken) return undefined;
  const name = names.find((n) => n === taken.path || taken.alternates?.includes(n));
  return `Another binding of this recorder uses the name ${name}.`;
}
const namesOfBinding = (b: SignalBinding) => JSON.stringify([b.path, b.alternates ?? []]);

export function addBinding(p: Project, fields: Omit<SignalBinding, 'id'>, numbers: Numbers = NUMBERS): Edited {
  if (p.integrationNewer !== undefined) return { refused: NEWER };
  const next: SignalBinding = without({ ...fields, id: take('ICD-BND-', p.signalBindings ?? [], numbers) });
  const refused = bindingProblem(p, next) ?? (isObserver(p, next.target) ? namesProblem(p.signalBindings ?? [], next) : undefined);
  return refused ? { refused } : put(p, 'signalBindings', next.id, next);
}

/**
 * Many at once, as when a new endpoint starts with the names of another. The list is sorted once, so that thousands stay
 * fast. One that breaks a rule is left out.
 */
export function addBindings(p: Project, list: Omit<SignalBinding, 'id'>[], numbers: Numbers = NUMBERS): Many {
  if (p.integrationNewer !== undefined) return { project: p, done: 0, refused: NEWER };
  const all = [...(p.signalBindings ?? [])];
  const used = new Set(all.map((x) => x.id));
  const targets = new Map(allTargets(p).map((t) => [t.id, t]));
  /** The names each recorder has, each of which is one channel. */
  const channels = new Set(all.flatMap((b) => (targets.get(b.target)?.kind === 'observer' ? [b.path, ...(b.alternates ?? [])].map((n) => JSON.stringify([b.target, n])) : [])));
  let done = 0;
  let refused: string | undefined;
  for (const fields of list) {
    const next: SignalBinding = without({ ...fields, id: numbers.take('ICD-BND-', used) });
    const own = targets.get(next.target)?.kind === 'observer' ? [next.path, ...(next.alternates ?? [])].map((n) => JSON.stringify([next.target, n])) : [];
    const why = bindingProblem(p, next) ?? (own.some((n) => channels.has(n)) ? `Another binding of this recorder uses the name ${next.path}.` : undefined);
    if (why) { refused = why; continue; }
    used.add(next.id);
    own.forEach((n) => channels.add(n));
    all.push(next);
    done += 1;
  }
  return { project: done ? tidied({ ...p, signalBindings: all }) : p, done, ...(refused ? { refused } : {}) };
}

/** Also moves a binding to another value: it keeps its ID. */
export function changeBinding(p: Project, id: string, patch: Partial<Omit<SignalBinding, 'id'>>): Edited {
  if (p.integrationNewer !== undefined) return { refused: NEWER };
  const had = p.signalBindings?.find((x) => x.id === id);
  if (!had) return { refused: gone('signal binding') };
  // One that a file holds without them is completed, so that it can be changed.
  const next = without({ ...(isObserver(p, had.target) ? OBSERVED : {}), ...had, ...patch, id });
  // Only what is read from the wire has a path.
  if (next.point === 'variable') delete next.via;
  // Names are looked at where they change, so that what a merge has left can still be mended piece by piece.
  const refused = bindingProblem(p, next) ?? (isObserver(p, next.target) && namesOfBinding(next) !== namesOfBinding(had) ? namesProblem(p.signalBindings!, next) : undefined);
  return refused ? { refused } : put(p, 'signalBindings', id, next);
}

export function removeBinding(p: Project, id: string): Edited {
  if (p.integrationNewer !== undefined) return { refused: NEWER };
  return p.signalBindings?.some((x) => x.id === id) ? put(p, 'signalBindings', id, undefined) : { refused: gone('signal binding') };
}

export type Renames = { id: string; path: string; alternates: string[] }[];

/**
 * The names of several bindings in one edit, as an import of names does. They are held against the names as they all are
 * afterwards, so that two can exchange theirs. One that breaks a rule keeps the names it has.
 */
export function renameBindings(p: Project, renames: Renames) {
  const had = new Map((p.signalBindings ?? []).map((b) => [b.id, b]));
  const next = new Map(renames.flatMap((r): [string, SignalBinding][] => {
    const b = had.get(r.id);
    if (!b) return [];
    const made = without({ ...b, path: r.path, alternates: r.alternates });
    return namesOfBinding(made) === namesOfBinding(b) ? [] : [[r.id, made]];
  }));
  const refused: { id: string; why: string }[] = [];
  if (p.integrationNewer !== undefined) return { project: p, changes: [], refused: [{ id: '', why: NEWER }] };
  for (let again = true; again;) {
    again = false;
    const all = [...had.values()].map((b) => next.get(b.id) ?? b);
    for (const [id, b] of next) {
      const why = namesProblem(all, b);
      if (!why) continue;
      refused.push({ id, why: `${had.get(id)!.path}: ${why}` });
      next.delete(id);
      again = true;
      break;
    }
  }
  const changes = [...next.values()].map((b) => ({ id: b.id, was: had.get(b.id)!, now: b }));
  const project = next.size ? tidied({ ...p, signalBindings: byId(p.signalBindings!.map((b) => next.get(b.id) ?? b)) }) : p;
  return { project, changes, refused };
}

/* ---------- Many at once, for what is set aside (lib/bindings/follow.ts) ---------- */

export type Many = { project: Project; done: number; refused?: string };

/** What says where a binding belongs. */
type At = Pick<SignalBinding, 'device' | 'signalId' | 'subscriptionId' | 'frameId' | 'port' | 'unassigned' | 'via'>;
const atOf = ({ device, signalId, subscriptionId, frameId, port, unassigned, via }: At) => ({ device, signalId, subscriptionId, frameId, port, unassigned, via });
/** Where a binding is, as one text for each target and place. One that says no path is where the design says it belongs. */
function placeIn(p: Project, x: SignalBinding, to?: Omit<At, 'via'>): string {
  const place = !to && x.frameId === undefined && !x.unassigned ? placeOf(p, x) : undefined;
  const { frameId, port } = to ?? (place?.at === 'path' ? place.path : x);
  const { device, signalId, subscriptionId } = to ?? x;
  // Those that nobody has assigned do not stand in each other's way.
  return JSON.stringify([x.target, device, signalId, subscriptionId ?? '', frameId ?? '', port ?? '', frameId === undefined && (to ?? x).unassigned ? x.id : '']);
}

/** Each to another path, keeping its ID. One whose new path has a binding of its target is left as it is. */
export function moveBindings(p: Project, moves: { id: string; to: Omit<At, 'via'> }[]): Many {
  if (p.integrationNewer !== undefined) return { project: p, done: 0, refused: NEWER };
  const next = new Map((p.signalBindings ?? []).map((b) => [b.id, b]));
  const places = new Map<string, string>();
  for (const b of next.values()) places.set(placeIn(p, b), b.id);
  let done = 0;
  let refused: string | undefined;
  for (const { id, to } of moves) {
    const b = next.get(id);
    if (!b) { refused = gone('signal binding'); continue; }
    const there = placeIn(p, b, to);
    const by = places.get(there);
    if (by !== undefined && by !== id) { refused = 'Another binding of this endpoint is there already.'; continue; }
    const made = without({ ...(isObserver(p, b.target) ? OBSERVED : {}), ...b, ...atOf(to) });
    const why = bindingProblem(p, made);
    if (why) { refused = why; continue; }
    const was = placeIn(p, b);
    if (places.get(was) === id) places.delete(was);
    places.set(there, id);
    next.set(id, made);
    done += 1;
  }
  return { project: done ? tidied({ ...p, signalBindings: [...next.values()] }) : p, done, ...(refused ? { refused } : {}) };
}

/** The one takes the place of the other: each gets the path of the other. */
export function swapBindings(p: Project, id: string, other: string): Many {
  const [a, b] = [id, other].map((x) => p.signalBindings?.find((y) => y.id === x));
  if (!a || !b) return { project: p, done: 0, refused: gone('signal binding') };
  const first = changeBinding(p, a.id, atOf(b));
  if (first.refused !== undefined) return { project: p, done: 0, refused: first.refused };
  const second = changeBinding(first.project, b.id, atOf(a));
  return second.refused !== undefined ? { project: p, done: 0, refused: second.refused } : { project: second.project, done: 2 };
}

export function removeBindings(p: Project, ids: string[]): Many {
  let project = p;
  let done = 0;
  let refused: string | undefined;
  for (const id of ids) {
    const made = removeBinding(project, id);
    if (made.refused !== undefined) refused = made.refused;
    else { project = made.project; done += 1; }
  }
  return { project, done, ...(refused ? { refused } : {}) };
}

/* ---------- Targets ---------- */

/** Against the other targets: two columns are told apart by their heading, and quick entry by the key. */
function targetProblem(p: Project, t: Target): string | undefined {
  if (!t.name?.trim()) return 'Give a name.';
  if (!/^\w+$/.test(t.key ?? '')) return 'A key is letters, digits and _.';
  const others = allTargets(p).filter((x) => x.id !== t.id);
  if (others.some((x) => x.key!.toLowerCase() === t.key!.toLowerCase())) return `Another endpoint has the key ${t.key}.`;
  if (others.some((x) => x.name === t.name)) return `Another endpoint is called ${t.name}.`;
  if (t.kind === 'observer' && t.names !== 'target') return 'An endpoint that records is one program, so a name is used once in it.';
  return undefined;
}

export function addTarget(p: Project, fields: Omit<Target, 'id' | 'place'> & { place?: number }, numbers: Numbers = NUMBERS): Edited {
  if (p.integrationNewer !== undefined) return { refused: NEWER };
  const place = fields.place ?? Math.max(0, ...allTargets(p).map((t) => t.place ?? 0)) + 1;
  const next: Target = without({ ...fields, place, id: take('ICD-TGT-', p.targets ?? [], numbers) });
  const refused = targetProblem(p, next);
  return refused ? { refused } : put(p, 'targets', next.id, next);
}

/** Of a target that is built in only the name, key and place, and it is stored only while one of them is another. */
export function changeTarget(p: Project, id: string, patch: Partial<Omit<Target, 'id' | 'kind'>>): Edited {
  if (p.integrationNewer !== undefined) return { refused: NEWER };
  const had = allTargets(p).find((t) => t.id === id);
  if (!had) return { refused: gone('endpoint') };
  const builtIn = BUILT_IN_TARGETS.find((t) => t.id === id);
  if (builtIn && Object.keys(patch).some((k) => !['name', 'key', 'place'].includes(k))) return { refused: `Of ${had.name} only the name, the key and the place can be changed.` };
  const next: Target = without({ ...had, ...patch, id });
  const refused = targetProblem(p, next);
  if (refused) return { refused };
  if (!builtIn) return put(p, 'targets', id, next);
  const changed = (['key', 'name', 'place'] as const).filter((k) => next[k] !== undefined && next[k] !== builtIn[k]);
  // What a newer version wrote there beside these stays.
  const { key: _k, name: _n, kind: _d, names: _s, place: _p, ...more } = next;
  return put(p, 'targets', id, changed.length || Object.keys(more).length > 1 ? { ...more, ...Object.fromEntries(changed.map((k) => [k, next[k]])) } : undefined);
}

/** Only one that nothing is entered for. One that is in use is retired, which keeps what it holds. */
export function removeTarget(p: Project, id: string): Edited {
  if (p.integrationNewer !== undefined) return { refused: NEWER };
  if (isBuiltIn(id)) return { refused: 'An endpoint that is built in cannot be removed.' };
  const had = p.targets?.find((t) => t.id === id);
  if (!had) return { refused: gone('endpoint') };
  const bound = p.signalBindings?.filter((b) => b.target === id).length ?? 0;
  if (bound) return { refused: `${had.name} has ${bound === 1 ? 'a signal binding' : `${bound} signal bindings`}. Retire it, which keeps them, or remove them first.` };
  const used = p.configurations?.find((c) => c.default === id || Object.values(c.lrus).includes(id) || c.observers?.includes(id));
  if (used) return { refused: `The configuration ${used.name} uses ${had.name}. Retire it, or take it out of the configuration first.` };
  // Its list of names goes with it, in the same act.
  const r = put(p, 'targets', id, undefined);
  return r.project ? put(r.project, 'symbolLists', id, undefined) : r;
}

/* ---------- Lists of names ---------- */

/** Reads or replaces the list of names of an endpoint. */
export function setSymbolList(p: Project, list: SymbolList): Edited {
  if (p.integrationNewer !== undefined) return { refused: NEWER };
  if (!allTargets(p).some((t) => t.id === list.id)) return { refused: gone('endpoint') };
  if (!list.symbols.length) return { refused: 'The list has no name in it.' };
  return put(p, 'symbolLists', list.id, { id: list.id, file: fileName(list.file), read: list.read, symbols: list.symbols } as SymbolList);
}

export function removeSymbolList(p: Project, id: string): Edited {
  if (p.integrationNewer !== undefined) return { refused: NEWER };
  return p.symbolLists?.some((x) => x.id === id) ? put(p, 'symbolLists', id, undefined) : { refused: gone('list of names') };
}

/* ---------- Configurations ---------- */

function configurationProblem(p: Project, c: Configuration): string | undefined {
  if (!c.name?.trim()) return 'Give a name.';
  if (p.configurations?.some((x) => x.id !== c.id && x.name === c.name)) return `Another configuration is called ${c.name}.`;
  return c.default ? undefined : 'Say what an LRU does that is not named: run as a software endpoint, be real hardware, or be off.';
}
const configuration = ({ observers, ...c }: Configuration): Configuration => ({ ...c, ...(observers?.length ? { observers } : {}) });

export function addConfiguration(p: Project, fields: Omit<Configuration, 'id'>, numbers: Numbers = NUMBERS): Edited {
  if (p.integrationNewer !== undefined) return { refused: NEWER };
  const next = configuration({ ...fields, id: take('ICD-CFG-', p.configurations ?? [], numbers) });
  const refused = configurationProblem(p, next);
  return refused ? { refused } : put(p, 'configurations', next.id, next);
}

export function changeConfiguration(p: Project, id: string, patch: Partial<Omit<Configuration, 'id'>>): Edited {
  if (p.integrationNewer !== undefined) return { refused: NEWER };
  const had = p.configurations?.find((x) => x.id === id);
  if (!had) return { refused: gone('configuration') };
  const next = configuration({ ...had, ...patch, id });
  const refused = configurationProblem(p, next);
  return refused ? { refused } : put(p, 'configurations', id, next);
}

export function removeConfiguration(p: Project, id: string): Edited {
  if (p.integrationNewer !== undefined) return { refused: NEWER };
  return p.configurations?.some((x) => x.id === id) ? put(p, 'configurations', id, undefined) : { refused: gone('configuration') };
}

/* ---------- Taking one unsaved edit back ---------- */

/** One record as it was in `saved`, whatever was done to it since: added, changed or removed. */
export function takeBack(p: Project, saved: Project, key: IntegrationKey, id: string): Edited {
  const was = listOf<Rec>(saved, key).find((x) => x.id === id);
  const of = key === 'signalBindings' ? (was as SignalBinding | undefined)?.target : key === 'symbolLists' ? id : undefined;
  if (was && of !== undefined && !allTargets(p).some((t) => t.id === of)) return { refused: 'Its endpoint was removed. Take that back first.' };
  if (!was && key === 'targets' && !isBuiltIn(id) && p.signalBindings?.some((b) => b.target === id)) return { refused: 'Signal bindings were entered for this endpoint. Take those back first.' };
  const r = put(p, key, id, was);
  // An endpoint that comes or goes takes its list of names along, as removeTarget does.
  if (key !== 'targets' || isBuiltIn(id) || !r.project || (was && p.targets?.some((x) => x.id === id))) return r;
  return put(r.project, 'symbolLists', id, listOf<Rec>(saved, 'symbolLists').find((x) => x.id === id));
}
