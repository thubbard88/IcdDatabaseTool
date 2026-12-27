import type { Device, Message, Project, Realization } from '../model/types';
import { pathsTo, sendsBy, sentBy, takesBy } from '../connections';
import { devicesWith, messagesAt, realizationsOf, roleOf } from '../lookup';
import { once } from '../once';
import { endpointsOf, portLabel, receives, sends, wiringFaults, type Endpoint } from '../ports';
import { withBusTypes } from '../protocols';
import { seenAlone } from '../seenAlone';
import { subscriptionOf, takesOpen } from '../sources';
import { designAlone } from './designAlone';
import { carriersOf, portId } from './resolve/routes';
import { idOf, keyOf, valuesOfDevice, type Value } from './resolve/values';

/**
 * The physical paths of a project (docs/design/signal-bindings.md, section 4): for each value of each LRU, the frames or
 * analog channels it is sent in, or those that bring it to each of its ports. Which values there are is that of the
 * resolver, which connections there are is that of connections.ts, and nothing here looks at a configuration.
 *
 * The project has to be in the form the program works on, with names. The stored form, the last commit among it, is
 * refused: a bus is not found there by what refers to it, a port that does not fit it would pass, and paths that are
 * none would be listed. Read it with `named` or `namedDesign` of core/stored/names.ts.
 */

/** What names one path, in the words a record stores it in. `device` and `signalId` are permanent IDs. */
export interface PathAt {
  device: string;
  signalId: string;
  /** Set for a value that is received. */
  subscriptionId?: string;
  /** The frame, or the analog channel. */
  frameId: string;
  /** The port of the receiver: its ID, or its name while it has none. Only for a value that is received. */
  port?: string;
}

export interface SignalPath extends PathAt {
  /** The same exactly when the path is. */
  key: string;
  /** The rest is what the design says of it now, for display. None of it is stored in a record. */
  messageId: string;
  /** The realization that has the frame. */
  transmission: string;
  /** By name. */
  bus: string;
  portName?: string;
  channel?: true;
}

/** A value with its paths. None: nothing carries it, which the page shows as one line. */
export interface ValuePaths { value: Value; paths: SignalPath[] }

/** A port counts only for a value that is received. */
export const pathKey = (at: PathAt): string =>
  JSON.stringify([at.device, at.signalId, at.subscriptionId ?? '', at.frameId, (at.subscriptionId && at.port) || '']);

function pathsOf(p: Project, v: { lru: string; device: Device; signalId: string; subscription?: string; messages: Pick<Message, 'id'>[] }): SignalPath[] {
  const out = new Map<string, SignalPath>();
  const { signalId } = v;
  const at = { device: v.lru, signalId, ...(v.subscription === undefined ? {} : { subscriptionId: v.subscription }) };
  const add = (path: Omit<SignalPath, 'key' | 'device' | 'signalId' | 'subscriptionId'>) => {
    const made = { ...at, ...path };
    const key = pathKey(made);
    // A signal that is in a frame twice is one path.
    if (!out.has(key)) out.set(key, { key, ...made });
  };
  for (const { id: messageId } of v.messages) {
    const ways = v.subscription === undefined
      ? sentBy(p, messageId, v.device.id).map((realization) => ({ realization, to: undefined }))
      : pathsTo(p, messageId, v.device.id);
    for (const { realization, to } of ways) {
      for (const c of carriersOf(p, realization)) {
        if (!c.signals.includes(signalId)) continue;
        const path = { frameId: c.id, messageId, transmission: realization.id, bus: realization.bus, ...(c.channel ? { channel: true as const } : {}) };
        if (!to) add(path);
        else for (const e of to) add({ ...path, port: portId(p, e), portName: e.name });
      }
    }
  }
  return [...out.values()];
}

/** As the resolver reads a design: with its records, which say by which subscription a value is received. */
const read = (p: Project): { p: Project } => ({ p: designAlone(p) });

/** By permanent ID and by name: a binding says the one, a flight software variable in memory the other. */
const devices = once((p: Project) => {
  // Every way in comes through here. Only the stored form has a `name` beside the ID.
  if (p.devices.some((d) => d.name !== undefined)) throw new Error('These paths cannot be listed: the project is in stored form, with IDs for names. Read it with named() or namedDesign() of storage/names.ts first.');
  return new Map(p.devices.flatMap((d): [string, Device][] => [[d.id, d], [idOf(d), d]]));
});

interface OfLru {
  values: ValuePaths[];
  bySignal: Map<string, ValuePaths[]>;
  byValue: Map<string, ValuePaths>;
  byKey: Map<string, SignalPath>;
}

const carried = once((_p: Project) => new Map<Device, Map<string, SignalPath[]>>());
/** The paths of each value of one LRU. They rest on the connections alone, so an edit of a signal or a name leaves them. */
function pathsOfValues(project: Project, device: Device, values: Value[]): ValuePaths[] {
  const p = seenAlone(project);
  const all = carried(p);
  let own = all.get(device);
  if (!own) all.set(device, (own = new Map()));
  return values.map((value) => {
    const key = `${value.key} ${value.messages.map((m) => m.id).join(' ')}`;
    let paths = own.get(key);
    if (!paths) own.set(key, (paths = pathsOf(p, { ...value, signalId: value.signal.id })));
    return { value, paths };
  });
}

const known = once((_p: Project) => new Map<Device, OfLru>());
function ofLru(project: Project, lru: string): OfLru | undefined {
  const { p } = read(project);
  const device = devices(p).get(lru);
  if (!device) return undefined;
  const all = known(p);
  let own = all.get(device);
  if (!own) {
    const values = withBusTypes(p.busTypes, () => pathsOfValues(p, device, valuesOfDevice(p, device)));
    own = { values, bySignal: new Map(), byValue: new Map(), byKey: new Map() };
    for (const x of values) {
      const same = own.bySignal.get(x.value.signal.id);
      if (same) same.push(x); else own.bySignal.set(x.value.signal.id, [x]);
      own.byValue.set(x.value.key, x);
      for (const path of x.paths) own.byKey.set(path.key, path);
    }
    all.set(device, own);
  }
  return own;
}

/** The values of one LRU, by permanent ID or name, each with its paths. */
export const pathsOfLru = (p: Project, lru: string): ValuePaths[] => ofLru(p, lru)?.values ?? [];

/** The paths of one value. */
export function pathsOfValue(p: Project, value: { device: string; signalId: string; subscriptionId?: string }): SignalPath[] {
  const own = ofLru(p, value.device);
  const device = devices(p).get(value.device);
  return (device && own?.byValue.get(keyOf(idOf(device), value.signalId, value.subscriptionId))?.paths) || [];
}

/**
 * The paths of the value that a message brings an LRU, or takes from it, looked for by themselves: mappingFor asks for
 * them, and the values are worked out with it. For a signal that is sent they are those of all its messages.
 */
export function pathsByMessage(project: Project, lru: string, signalId: string, messageId: string): SignalPath[] {
  const { p } = read(project);
  const device = devices(p).get(lru);
  if (!device) return [];
  const sent = roleOf(p, messageId, device.id) === 'P';
  const subscription = sent ? undefined : subscriptionOf(p, messageId, device.id);
  if (!sent && subscription === undefined) return [];
  const all = byMessage(p);
  const key = keyOf(idOf(device), signalId, subscription);
  let own = all.get(key);
  if (!own) {
    const messages = sent ? messagesAt(p, device.id).filter((m) => m.signalIds.includes(signalId) && roleOf(p, m.id, device.id) === 'P') : [{ id: messageId }];
    all.set(key, own = withBusTypes(p.busTypes, () => pathsOf(p, { lru: idOf(device), device, signalId, subscription, messages })));
  }
  return own;
}
const byMessage = once((_p: Project) => new Map<string, SignalPath[]>());

/** Every value of every LRU with its paths, in the order of the project. */
export const pathsOfProject = (p: Project): ValuePaths[] => (devices(p), whole(p).values);
const whole = once((p: Project) => ({ values: p.devices.flatMap((d) => pathsOfLru(p, idOf(d))) }));

/** The path with this key, where the design has it. */
export const pathByKey = (p: Project, key: string): SignalPath | undefined => ofLru(p, (JSON.parse(key) as string[])[0])?.byKey.get(key);

/**
 * What a record has that says where it belongs: a flight software variable or a signal binding. A variable has no
 * `target`. A record of a discrete has no `signalId`, and no path here.
 */
export interface NameRecord {
  device: string;
  signalId?: string;
  subscriptionId?: string;
  frameId?: string;
  port?: string;
  unassigned?: boolean;
  /** Only in a binding of an observer from before: the transmission it is read from. */
  via?: string;
  target?: string;
}

/** A path that would be there, did the ports at both ends fit the bus. It is no row. */
export interface Missing {
  frameId: string;
  bus: string;
  /** As in SignalPath, but also for a value that is sent. */
  port: string;
  portName: string;
  /** Why the port at fault does not fit, as Checks says it: this one, or that of the publisher at the other end. */
  reason: string;
}

/** Where a record belongs. */
export type Place =
  | { at: 'path'; path: SignalPath }
  /** It has a path that the design has not: it is set aside. */
  | { at: 'gone' }
  /** It has no path, and there is none it could have. */
  | { at: 'none'; missing?: Missing[] }
  /**
   * It has no path, and could have any of these. Also where there is one, and `missing` has others that a fault in the
   * wiring takes away: the name may have been meant for one of those.
   */
  | { at: 'several'; choices: SignalPath[]; missing?: Missing[] }
  /** Nobody has chosen one, and it takes none by itself, however many there are. */
  | { at: 'unassigned'; choices: SignalPath[] };

/** A port that takes part in a realization by design, at one end of it, and that the wiring alone keeps out. */
interface AtFault { port: string; portName: string; reason: string }

const faulted = once((_p: Project) => new Map<Device, Map<string, AtFault[]>>());
/** Those of one LRU for one realization. The same for every signal in its frames, so worked out once for all of them. */
function atFault(p: Project, device: Device, r: Realization, sent: boolean): AtFault[] {
  let all = faulted(p).get(device);
  if (!all) faulted(p).set(device, (all = new Map()));
  const key = `${sent ? 'P' : 'S'}${r.id}`;
  let known = all.get(key);
  if (known) return known;
  all.set(key, (known = []));
  const faultsOf = (e: Endpoint) => (e.missing ? [`${portLabel(e)} refers to a port its LRU type does not have.`] : wiringFaults(p, e, e.bus));
  const own = endpointsOf(p, device).filter((e) => e.bus === r.bus && (sent ? sends(e) && sendsBy(p, device, e, r) : receives(e) && takesBy(p, device, e, r)));
  // What a sender sends is its own frame, whoever can take it.
  const others = sent ? [] : devicesWith(p, r.messageId, 'P').flatMap((d) => endpointsOf(p, d).filter((e) => e.bus === r.bus && sends(e) && sendsBy(p, d, e, r))).map(faultsOf);
  if (!sent && !others.length) return known;
  // One publisher's port that is in order brings the frame.
  const theirs = others.every((x) => x.length) ? others.flat() : [];
  for (const e of own) {
    const faults = [...faultsOf(e), ...theirs];
    if (faults.length) known.push({ port: portId(p, e), portName: e.name, reason: [...new Set(faults)].join(' ') });
  }
  return known;
}

/**
 * The frames with a value that only the wiring keeps from being paths of it: that of a port of its LRU, or for a value
 * that is received that of the publisher at the other end. Both ends have a port on the bus. A port that may not take
 * part by design is no such fault: its direction, what its interface lets in, a port or path that is chosen.
 */
function missingOf(p: Project, v: Value, paths: SignalPath[]): (Missing & { transmission: string })[] {
  const sent = v.subscription === undefined;
  return v.messages.flatMap(({ id }) => realizationsOf(p, id).flatMap((r) => {
    const ports = atFault(p, v.device, r, sent);
    if (!ports.length) return [];
    const frames = carriersOf(p, r).filter((c) => c.signals.includes(v.signal.id));
    return ports.flatMap(({ port, portName, reason }) => frames.filter((c) => !paths.some((x) => x.frameId === c.id && (sent || x.port === port)))
      .map((c) => ({ frameId: c.id, bus: r.bus, port, portName, reason, transmission: r.id })));
  }));
}

/**
 * The paths that a record without one could belong to: those of its LRU, signal and source, and those that are missing
 * there. A variable that names no source can be for a value that is received as well (takesOpen in sources.ts).
 */
function choicesFor(project: Project, record: NameRecord, signalId: string): { choices: SignalPath[]; missing: (Missing & { transmission: string })[] } {
  const values = ofLru(project, record.device)?.bySignal.get(signalId) ?? [];
  const mine = record.target === undefined && record.subscriptionId === undefined
    ? values.filter((x) => x.value.messages.some((m) => takesOpen(project, x.value.device.id, signalId, m.id)))
    : values.filter((x) => x.value.subscription === record.subscriptionId);
  const { p } = read(project);
  return { choices: mine.flatMap((x) => x.paths), missing: withBusTypes(p.busTypes, () => mine.flatMap((x) => missingOf(p, x.value, x.paths))) };
}

/** Where a record belongs. With `frameId` it says so itself; without, the one rule of section 4 reads it. */
export function placeOf(p: Project, record: NameRecord): Place {
  const { signalId, subscriptionId, frameId, port } = record;
  if (signalId === undefined) return { at: 'none' };
  if (frameId !== undefined) {
    const device = devices(p).get(record.device);
    const path = device && ofLru(p, record.device)?.byKey.get(pathKey({ device: idOf(device), signalId, subscriptionId, frameId, port }));
    return path ? { at: 'path', path } : { at: 'gone' };
  }
  let { choices, missing } = choicesFor(p, record, signalId);
  if (record.unassigned) return { at: 'unassigned', choices };
  if (record.via !== undefined && (choices.length || missing.length)) {
    const by = choices.filter((x) => x.transmission === record.via);
    const lost = missing.filter((x) => x.transmission === record.via);
    // A transmission that does not bring it leaves the choice to a person, also among one.
    if (!by.length && !lost.length) return { at: 'unassigned', choices };
    [choices, missing] = [by, lost];
  }
  const less = missing.length ? { missing: missing.map(({ transmission: _of, ...rest }) => rest) } : {};
  if (!choices.length) return { at: 'none', ...less };
  return choices.length === 1 && !missing.length ? { at: 'path', path: choices[0] } : { at: 'several', choices, ...less };
}

/** Records by where they belong. */
export interface Placed<R extends NameRecord> {
  /** By the key of the path, of every target together. */
  on: Map<string, R[]>;
  /** Those that are on no path, each with why. */
  off: { record: R; place: Exclude<Place, { at: 'path' }> }[];
}

const placedIn = once((_p: Project) => new WeakMap<readonly NameRecord[], Placed<NameRecord>>());
/** Each record of a list, such as the variables or the bindings of the project, at its path. Worked out once for each of both. */
export function placeRecords<R extends NameRecord>(p: Project, records: readonly R[]): Placed<R> {
  const all = placedIn(designAlone(p));
  let own = all.get(records) as Placed<R> | undefined;
  if (!own) {
    own = { on: new Map(), off: [] };
    for (const record of records) {
      const place = placeOf(p, record);
      if (place.at !== 'path') { own.off.push({ record, place }); continue; }
      const same = own.on.get(place.path.key);
      if (same) same.push(record); else own.on.set(place.path.key, [record]);
    }
    all.set(records, own);
  }
  return own;
}
