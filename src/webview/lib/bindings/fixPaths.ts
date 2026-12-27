import { alike, namedDesign } from '../../../storage/names';
import { keptToShow, recordsBehind } from '../../../storage/records';
import { emptyProject, isEmptyDesign } from '../../../core/model/empty';
import type { Device, Project, SignalBinding, SoftwareMapping } from '../../../core/model/types';
import type { Records } from '../instances/types';
import { busByName, devicesWith, messageById, messageIdsByDevice, realizationsOf, signalById } from '../lookup';
import { once } from '../once';
import { typeOf } from '../ports';
import { subscriptionOf } from '../sources';
import { placeOf, type NameRecord } from './paths';
import { idOf } from './resolve/values';
import { signalThen } from './successor';
import { signalVariables } from '../discreteVariables';

/**
 * Writing the physical path into a name at the edit that would change it (docs/design/signal-bindings.md, section 4,
 * "Names without a path"). A flight software variable or signal binding without a path is read by the paths there are.
 * Where an edit changes that answer, the answer of before is written into the record in the same edit, so that no name
 * goes to another path by itself. Every edit passes here, in model/store.tsx, and so does a project that is opened.
 *
 * What the edit leaves alone stays the same object, and a project in which no answer changes is given back as it is.
 */

type Named = SoftwareMapping | SignalBinding;
/** What the rule says of a record: its path, or that it has none. None and several are the same here, as both hand out nothing. */
type Answer = { frameId: string; port?: string; subscriptionId?: string; messageId?: string } | 'none';

const isOpen = (x: Named): boolean => x.frameId === undefined && !x.unassigned && x.signalId !== undefined && (x as SignalBinding).discreteId === undefined;

function answerOf(p: Project, record: NameRecord): Answer {
  const place = placeOf(p, record);
  return place.at === 'path' ? place.path : 'none';
}
/** What a record says itself, or what the rule says of it. A path that is gone is still its path. */
const saidBy = (p: Project, x: Named): Answer =>
  (x.frameId !== undefined ? { frameId: x.frameId, port: x.port, subscriptionId: x.subscriptionId } : x.unassigned ? 'none' : answerOf(p, x));

// ---------------------------------------------------------------------------
// The same LRU, port and record in two versions

const byUid = once((devices: Device[]) => new Map(devices.map((d) => [idOf(d), d])));
const byName = once((devices: Device[]) => new Map(devices.map((d) => [d.id, d])));
/** By permanent ID, as a signal binding says it, or by name, as a variable does. */
const lruOf = (p: Project, ref: string): Device | undefined => byUid(p.devices).get(ref) ?? byName(p.devices).get(ref);
/** The LRU of before that this one is. One that had no permanent ID yet is known by its name. */
function wasOf(before: Project, d: Device): Device | undefined {
  const same = byUid(before.devices).get(idOf(d));
  if (same) return same;
  const named = byName(before.devices).get(d.id);
  return named?.uid === undefined ? named : undefined;
}

/** Where a port of before is now, by its ID, or while it had none by its name or its place. */
function portNow(was: Device, port: string, now: Device): number {
  const byId = now.ports.findIndex((x) => x.id === port);
  if (byId >= 0) return byId;
  const at = was.ports.findIndex((x) => x.id === undefined && x.name === port);
  if (at < 0) return -1;
  const same = now.ports.indexOf(was.ports[at]);
  if (same >= 0) return same;
  const called = now.ports.findIndex((x) => x.name === port);
  if (called >= 0 || now.ports.length !== was.ports.length) return called;
  // Another name in its place is a new name for it, unless it is that of another port, which has only moved up.
  return was.ports.some((x) => x.name === now.ports[at].name) ? -1 : at;
}

/** Other hardware in the place of an LRU, or another LRU in its place: its ports are other records, and what it is wired to is not. */
const isReplaced = (was: Device, now: Device) => was.typeId !== now.typeId || idOf(was) !== idOf(now);

function sameAnswer(a: Answer, b: Answer, was: Device | undefined, now: Device | undefined): boolean {
  if (a === 'none' || b === 'none') return a === b;
  if (a.frameId !== b.frameId || (a.port === undefined) !== (b.port === undefined)) return false;
  if (a.port === b.port || !was || !now) return a.port === b.port;
  const at = portNow(was, a.port!, now);
  if (at >= 0) return (now.ports[at].id ?? now.ports[at].name) === b.port;
  return isReplaced(was, now);
}

/** What a record is for beside its path, and what tells two of one value apart. */
const valueOf = (lru: string, x: Named) => JSON.stringify([lru, x.signalId]);
const keyOf = (lru: string, x: Named) => JSON.stringify([lru, x.signalId, x.subscriptionId, x.frameId, x.port]);
const isBinding = (x: Named): x is SignalBinding => 'target' in x;

/** Finds the record of before that one is now. A binding has an ID. A variable has none, and is known by what it is for. */
function finder(before: Project, after: Project): (x: Named) => Named | undefined {
  const same = new Set<Named>([...signalVariables(before), ...(before.signalBindings ?? [])]);
  let ids: Map<string, SignalBinding> | undefined;
  let variables: { left: Map<string, SoftwareMapping[]>; elsewhere: Map<string, SoftwareMapping[]>; exact: Map<string, SoftwareMapping> } | undefined;
  /** The LRU a variable is at, by the ID that it has now. */
  const lruIn = (p: Project, m: SoftwareMapping) => { const d = lruOf(p, m.device); return (d && (p === after ? wasOf(before, d) ?? d : d)) ?? { id: m.device } as Device; };
  const add = (to: Map<string, SoftwareMapping[]>, key: string, m: SoftwareMapping) => { const own = to.get(key); if (own) own.push(m); else to.set(key, [m]); };
  const index = () => {
    const now = new Set(signalVariables(after).map((m) => keyOf(idOf(lruIn(after, m)), m)));
    const out = { left: new Map<string, SoftwareMapping[]>(), elsewhere: new Map<string, SoftwareMapping[]>(), exact: new Map<string, SoftwareMapping>() };
    for (const m of signalVariables(before)) {
      const lru = idOf(lruIn(before, m));
      const key = keyOf(lru, m);
      if (!out.exact.has(key)) out.exact.set(key, m);
      if (now.has(key)) continue;
      add(out.left, valueOf(lru, m), m);
      add(out.elsewhere, m.signalId, m);
    }
    return out;
  };
  return (x) => {
    if (same.has(x)) return x;
    if (isBinding(x)) return (ids ??= new Map((before.signalBindings ?? []).map((b) => [b.id, b]))).get(x.id);
    variables ??= index();
    const lru = idOf(lruIn(after, x));
    const exact = variables.exact.get(keyOf(lru, x));
    if (exact) return exact;
    // It got a source or lost its path, or it went along with its LRU to another ID.
    const own = variables.left.get(valueOf(lru, x)) ?? [];
    const from = own.length ? own : (variables.elsewhere.get(x.signalId) ?? []).filter((m) => m.variable === x.variable && m.type === x.type);
    const closer = [from.filter((m) => m.subscriptionId === x.subscriptionId && m.variable === x.variable), from.filter((m) => m.subscriptionId === x.subscriptionId), from.filter((m) => m.variable === x.variable), from];
    return closer.find((xs) => xs.length === 1)?.[0];
  };
}

// ---------------------------------------------------------------------------
// Which LRUs an edit can touch

const portsChosen = once((r: Records) => new Map(r.realizations.map((x) => [x.id, x.port])));
const heardBy = once((r: Records) => {
  const out = new Map<string, Records['subscriptions']>();
  for (const s of r.subscriptions) { const own = out.get(s.device); if (own) own.push(s); else out.set(s.device, [s]); }
  return out;
});
const interfacesIn = once((r: Records) => new Map(r.interfaces.flatMap((x) => x.revisions.map((y) => [y.id, y.inputs] as const))));
const definitionsIn = once((r: Records) => new Map(r.messages.map((m) => [m.id, m.definition] as const)));
/** Every message of one definition, whatever its revision: they are the sources of one value. */
const sourcesIn = once((r: Records) => {
  const of = new Map(r.definitions.flatMap((d) => d.revisions.map((x) => [x.id, d.id] as const)));
  const count = new Map<string, number>();
  for (const m of r.messages) { const d = of.get(m.definition); if (d !== undefined) count.set(d, (count.get(d) ?? 0) + 1); }
  return new Map(r.messages.map((m) => { const d = of.get(m.definition); return [m.id, d !== undefined && count.get(d)! > 1 ? d : undefined] as const; }));
});
const wiredTo = once((p: Project) => {
  const out = new Map<string, unknown[]>();
  for (const d of p.devices) for (const bus of new Set(d.ports.map((x) => x.bus))) { const own = out.get(bus); const says = [idOf(d), d.typeId, d.ports]; if (own) own.push(says); else out.set(bus, [says]); }
  return out;
});
/** What is sent on each bus, and by and to whom. It matters only where a port can handle so many messages and no more. */
const loadOf = once((p: Project) => {
  const out = new Map<string, unknown[]>();
  if (p.deviceTypes?.some((t) => t.ports.some((x) => x.capacity !== undefined))) {
    for (const r of p.realizations) { const says = [r.messageId, r.example, p.roles[r.messageId]]; const own = out.get(r.bus); if (own) own.push(says); else out.set(r.bus, [says]); }
  }
  return out;
});

/**
 * Everything that the paths of one LRU are worked out from. It may say too much, and then a place is looked up that has
 * not changed. It must not say too little: test/fixPaths.test.ts holds it against looking up every place.
 */
function basisOf(p: Project, r: Records, d: Device): unknown[] {
  const lru = idOf(d);
  const messages = [...new Set(messageIdsByDevice(p).get(d.id) ?? [])];
  const buses = new Set<string>();
  const of = messages.map((id) => {
    const sent = realizationsOf(p, id);
    for (const x of sent) buses.add(x.bus);
    return [
      id, messageById(p, id)?.signalIds.filter((s) => signalById(p, s)), p.roles[id], sent, sent.map((x) => portsChosen(r).get(x.id)), definitionsIn(r).get(id), sourcesIn(r).get(id),
      devicesWith(p, id, 'P').map((x) => [idOf(x), x.typeId, x.ports, typeOf(p, x)?.ports]),
    ];
  });
  const wires = [...buses].map((bus) => [bus, busByName(p, bus), wiredTo(p).get(bus), loadOf(p).get(bus)]);
  return [d.id, d.typeId, d.ports, typeOf(p, d)?.ports, d.interfaceRevision, interfacesIn(r).get(d.interfaceRevision ?? ''), heardBy(r).get(lru), of, wires, p.busTypes];
}

const MATTERS = ['devices', 'deviceTypes', 'buses', 'busTypes', 'signals', 'messages', 'realizations', 'roles', 'records'] as const satisfies readonly (keyof Project)[];

/** Whether the paths of an LRU can differ between two versions. */
function toucher(before: Project, after: Project): (was: Device | undefined, now: Device | undefined) => boolean {
  if (MATTERS.every((k) => before[k] === after[k])) return () => false;
  let records: [Records, Records] | undefined;
  const known = new Map<Device, boolean>();
  return (was, now) => {
    if (!was || !now) return was !== now;
    let out = known.get(now);
    if (out === undefined) {
      records ??= [recordsBehind(before), recordsBehind(after)];
      known.set(now, out = !alike(basisOf(before, records[0], was), basisOf(after, records[1], now)));
    }
    return out;
  };
}

// ---------------------------------------------------------------------------
// The one function

/** A record of a signal that took the place of another, as that of the one that the design of before has. Its path is the same. */
function asThen<T extends Named | undefined>(after: Project, before: Project, x: T): T {
  if (x?.signalId === undefined || signalById(before, x.signalId)) return x;
  const was = signalThen(after, before, x.signalId);
  return was ? { ...x, signalId: was.id } : x;
}

/** The answer for a record as the design of before had it, or undefined for one that is new. */
function answerBefore(before: Project, had: Named | undefined, x: Named, was: Device | undefined): Answer | undefined {
  if (!had) return undefined;
  if (!isOpen(had)) return saidBy(before, had);
  // Somebody can have said more in it, such as its source. Then it is that which is read.
  const lru = was && idOf(was);
  const here = lru !== undefined && (had.subscriptionId === x.subscriptionId || x.subscriptionId === undefined || (heardBy(recordsBehind(before)).get(lru) ?? []).some((s) => s.id === x.subscriptionId));
  return answerOf(before, here ? { ...x, device: lru } : had);
}

interface Written<T extends Named> { was: T; is: T; port?: { of: Device; name: string } }

/**
 * The project after an edit, with the path of before in each record whose path the edit would change. Of several versions
 * of before, as when the edits of two people are put together, each record is held against the first that has it.
 */
export function fixPaths(after: Project, ...before: Project[]): Project {
  const versions = before.filter((b) => b !== after);
  const open = [...signalVariables(after), ...(after.signalBindings ?? [])].filter(isOpen);
  if (!versions.length || !open.length) return after;
  const with_ = versions.map((p) => ({ p, find: finder(p, after), touched: toucher(p, after), variables: siblings(p, after) }));
  const written = new Map<Named, Written<Named>>();
  let taken: Set<string> | undefined;
  for (const x of open) {
    const now = lruOf(after, x.device);
    for (const { p, find, touched, variables } of with_) {
      const had = find(x);
      if (!had) continue;
      const was = now ? wasOf(p, now) : lruOf(p, x.device);
      if (had === x && !touched(was, now) && !variables(x, now)) break;
      const then = answerBefore(p, asThen(after, p, had), asThen(after, p, x), was);
      if (then === undefined || sameAnswer(then, answerOf(after, x), was ?? lruOf(p, had.device), now)) break;
      let is: Named = { ...x, unassigned: true };
      let port: Written<Named>['port'];
      if (then !== 'none') {
        const { via: _via, ...rest } = x as SignalBinding;
        const from = was ?? lruOf(p, had.device);
        const at = then.port !== undefined && from && now ? portNow(from, then.port, now) : -1;
        // A port that has no ID yet, here or where it was taken away.
        if (at >= 0 && now!.ports[at].id === undefined) port = { of: now!, name: now!.ports[at].name };
        const subscriptionId = x.subscriptionId ?? (then.subscriptionId === undefined ? undefined : (then.messageId !== undefined && now ? subscriptionOf(after, then.messageId, now.id) : undefined) ?? then.subscriptionId);
        const id = then.port === undefined ? undefined : at >= 0 ? now!.ports[at].id ?? then.port : from ? storedPort(p, from, then.port) : then.port;
        const made = { ...rest, ...(subscriptionId === undefined ? {} : { subscriptionId }), frameId: then.frameId, ...(id === undefined ? {} : { port: id }) } as Named;
        // A path has one variable. Where another names it already, this one waits, so that neither is lost.
        const lru = now ? idOf(now) : x.device;
        const idKey = isBinding(x) ? undefined : keyOf(lru, made);
        taken ??= new Set(signalVariables(after).map((m) => { const d = lruOf(after, m.device); return keyOf(d ? idOf(d) : m.device, m); }));
        if (idKey === undefined || !taken.has(idKey)) { is = made; if (idKey !== undefined) taken.add(idKey); } else port = undefined;
      }
      written.set(x, { was: x, is, ...(port ? { port } : {}) });
      break;
    }
  }
  if (!written.size) return after;
  const turned = <T extends Named>(xs: T[]): T[] => (xs.some((x) => written.has(x)) ? xs.map((x) => (written.get(x)?.is as T | undefined) ?? x) : xs);
  const next: Project = { ...after, mappings: turned(after.mappings), ...(after.signalBindings ? { signalBindings: turned(after.signalBindings) } : {}) };
  const waiting = new Map([...written.values()].flatMap((w) => (w.port ? [[w.is, w.port] as const] : [])));
  return waiting.size ? withPortIds(next, waiting) : next;
}

/** The ID under which a port is stored, for one that was made since the last save and has none in memory. */
export function storedPort(p: Project, d: Device, name: string): string {
  const at = d.ports.findIndex((x) => (x.id ?? x.name) === name);
  return at < 0 ? name : d.ports[at].id ?? storedIds(p, d)?.[at] ?? name;
}
const storedIds = (p: Project, d: Device) => keptToShow(p).devices.find((x) => x.id === idOf(d))?.ports.map((x) => x.id);

/**
 * For whoever writes a path into a record: the port by its ID, and the project in which the port has it. One that was
 * made since the last save has none yet, and gets the one it will be stored under.
 */
export function portWithId(p: Project, lru: string, port: string | undefined): { project: Project; port?: string } {
  const d = port === undefined ? undefined : lruOf(p, lru);
  const at = !d || d.ports.some((x) => x.id === port) ? -1 : d.ports.findIndex((x) => x.id === undefined && x.name === port);
  const id = at < 0 ? undefined : storedIds(p, d!)?.[at];
  if (id === undefined) return { project: p, ...(port === undefined ? {} : { port }) };
  return { project: { ...p, devices: p.devices.map((x) => (x === d ? { ...x, ports: x.ports.map((y, i) => (i === at ? { ...y, id } : y)) } : x)) }, port: id };
}

/** The project with IDs for the ports that these records are the first to name: those under which they will be stored. */
function withPortIds(p: Project, waiting: Map<Named, { of: Device; name: string }>): Project {
  const ids = new Map([...new Set([...waiting.values()].map((x) => x.of))].map((d) => [d, storedIds(p, d)]));
  const devices = p.devices.map((d) => { const own = ids.get(d); return own ? { ...d, ports: d.ports.map((x, i) => (x.id === undefined && own[i] !== undefined ? { ...x, id: own[i] } : x)) } : d; });
  const turn = <T extends Named>(x: T): T => {
    const port = waiting.get(x);
    const id = port && ids.get(port.of)?.[port.of.ports.findIndex((y) => y.id === undefined && y.name === port.name)];
    return id === undefined ? x : { ...x, port: id };
  };
  return { ...p, devices, mappings: p.mappings.map(turn), ...(p.signalBindings ? { signalBindings: p.signalBindings.map(turn) } : {}) };
}

/**
 * The project after names were written by path, as by an import: a port that was made since the last save has no ID, so a
 * record says it by its name. Such a record and the port get the ID under which the port will be stored.
 */
export function givenPortIds(before: Project, after: Project): Project {
  const had = new Set<Named>([...signalVariables(before), ...(before.signalBindings ?? [])]);
  const waiting = new Map<Named, { of: Device; name: string }>();
  for (const x of [...signalVariables(after), ...(after.signalBindings ?? [])]) {
    if (had.has(x) || x.port === undefined) continue;
    const of = lruOf(after, x.device);
    if (of?.ports.some((y) => y.id === undefined && y.name === x.port)) waiting.set(x, { of, name: x.port });
  }
  return waiting.size ? withPortIds(after, waiting) : after;
}

/** Whether another variable of the same signal and LRU came or went. One that names no source is for what the others leave. */
function siblings(before: Project, after: Project): (x: Named, now: Device | undefined) => boolean {
  if (before.mappings === after.mappings) return () => false;
  let changed: Set<string> | undefined;
  const find = () => {
    const [was, is] = [new Set(signalVariables(before)), new Set(signalVariables(after))];
    const at = (p: Project, m: SoftwareMapping) => { const d = lruOf(p, m.device); return valueOf(d ? idOf(d) : m.device, m); };
    return new Set([...signalVariables(before).filter((m) => !is.has(m)).map((m) => at(before, m)), ...signalVariables(after).filter((m) => !was.has(m)).map((m) => at(after, m))]);
  };
  return (x, now) => !isBinding(x) && x.subscriptionId === undefined && (changed ??= find()).has(valueOf(now ? idOf(now) : x.device, x));
}

// ---------------------------------------------------------------------------
// Opening

/** The design of the last commit as a project with names, in which paths can be read. None before the first commit. */
export function committedBefore(p: Project): Project | undefined {
  if (!p.committed || isEmptyDesign(p.committed)) return undefined;
  // Its own rule on requirement IDs or none, as for a baseline.
  const { requirementIds: _ids, ...none } = emptyProject();
  // Integration data is in no commit. Its names are held against the paths of the committed design as they are now.
  return { ...none, ...namedDesign(p.committed), committed: p.committed, oldNames: p.oldNames, removedIds: p.removedIds, ...(p.signalBindings ? { signalBindings: p.signalBindings } : {}) } as Project;
}

/**
 * A project as it is opened: what a script, a Git merge or an older version changed since the last commit is found, and no
 * name goes along with it. `before` is what was on screen until then, which knows more than the commit.
 */
export function openedPaths(p: Project, ...before: Project[]): Project {
  if (![...signalVariables(p), ...(p.signalBindings ?? [])].some(isOpen)) return p;
  const last = committedBefore(p);
  return fixPaths(p, ...before, ...(last ? [last] : []));
}

/** What opening wrote, for the save bar: how many names have their path now, and how many wait to be assigned. */
export function pathsWritten(before: Project, after: Project): string | undefined {
  const count = (which: (x: Named) => boolean) => {
    const of = (was: Named[], is: Named[]) => (was === is ? 0 : is.filter((x, i) => x !== was[i] && isOpen(was[i]) && which(x)).length);
    return of(before.mappings, after.mappings) + of(before.signalBindings ?? [], after.signalBindings ?? []);
  };
  const [kept, waits] = [count((x) => x.frameId !== undefined), count((x) => !!x.unassigned)];
  if (!kept && !waits) return undefined;
  const names = (n: number) => `${n} ${n === 1 ? 'name' : 'names'}`;
  return [
    'What signals go out on is not as in the last commit, and some names did not say which path they belong to.',
    ...(kept ? [`${names(kept)} of signals ${kept === 1 ? 'was' : 'were'} given the path ${kept === 1 ? 'it' : 'they'} had until then, so that ${kept === 1 ? 'it goes' : 'they go'} to no other.`] : []),
    ...(waits ? [`${names(waits)} of signals ${waits === 1 ? 'was' : 'were'} marked as not assigned, because the last commit had no path for ${waits === 1 ? 'it' : 'them'} or more than one, and now there is just one. Nobody has said that ${waits === 1 ? 'it belongs' : 'they belong'} there.`] : []),
    'No name was lost. Save to keep this.',
  ].join(' ');
}
