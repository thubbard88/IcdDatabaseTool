import { recordsBehind } from '../../../storage/records';
import type { Device, Project } from '../../model/types';
import { pathsTo, sentBy } from '../connections';
import { once } from '../once';
import { withBusTypes } from '../protocols';
import { carriersOf, portId } from './resolve/routes';
import { idOf, keyOf, valuesOfDevice, type Value } from './resolve/values';

/**
 * The physical paths of a project (docs/design/signal-bindings.md, section 4): for each value of each LRU, the frames or
 * analog channels it is sent in, or those that bring it to each of its ports. Which values there are is that of the
 * resolver, which connections there are is that of connections.ts, and nothing here looks at a configuration.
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

function pathsOf(p: Project, v: Value): SignalPath[] {
  const out = new Map<string, SignalPath>();
  const signalId = v.signal.id;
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
const read = once((p: Project): { p: Project } => ({ p: p.records ? p : { ...p, records: recordsBehind(p) } }));

/** By permanent ID and by name: a binding says the one, a flight software variable in memory the other. */
const devices = once((p: Project) => new Map(p.devices.flatMap((d): [string, Device][] => [[d.id, d], [idOf(d), d]])));

interface OfLru {
  values: ValuePaths[];
  bySignal: Map<string, ValuePaths[]>;
  byValue: Map<string, ValuePaths>;
  byKey: Map<string, SignalPath>;
}

const known = once((_p: Project) => new Map<Device, OfLru>());
function ofLru(project: Project, lru: string): OfLru | undefined {
  const { p } = read(project);
  const device = devices(p).get(lru);
  if (!device) return undefined;
  const all = known(p);
  let own = all.get(device);
  if (!own) {
    const values = withBusTypes(p.busTypes, () => valuesOfDevice(p, device).map((value) => ({ value, paths: pathsOf(p, value) })));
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

/** Every value of every LRU with its paths, in the order of the project. */
export const pathsOfProject = (p: Project): ValuePaths[] => whole(p).values;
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

/** Where a record belongs. */
export type Place =
  | { at: 'path'; path: SignalPath }
  /** It has a path that the design has not: it is set aside. */
  | { at: 'gone' }
  /** It has no path, and there is none it could have. */
  | { at: 'none' }
  /** It has no path, and could have any of these. */
  | { at: 'several'; choices: SignalPath[] }
  /** Nobody has chosen one, and it takes none by itself, however many there are. */
  | { at: 'unassigned'; choices: SignalPath[] };

/**
 * The paths that a record without one could belong to: those of its LRU, signal and source. A variable that names no
 * source is for whoever shows it today (mappingFor in sources.ts), which can be a value that is received.
 * For such a variable the record has to be one of the project.
 */
function choicesFor(p: Project, record: NameRecord, signalId: string): SignalPath[] {
  const values = ofLru(p, record.device)?.bySignal.get(signalId) ?? [];
  const mine = record.target === undefined && record.subscriptionId === undefined
    ? values.filter((x) => x.value.row.mapping && !x.value.row.mapping.subscriptionId)
    : values.filter((x) => x.value.subscription === record.subscriptionId);
  return mine.flatMap((x) => x.paths);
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
  let choices = choicesFor(p, record, signalId);
  if (record.unassigned) return { at: 'unassigned', choices };
  if (record.via !== undefined && choices.length) {
    const by = choices.filter((x) => x.transmission === record.via);
    // A transmission that does not bring it leaves the choice to a person, also among one.
    if (!by.length) return { at: 'unassigned', choices };
    choices = by;
  }
  if (!choices.length) return { at: 'none' };
  return choices.length === 1 ? { at: 'path', path: choices[0] } : { at: 'several', choices };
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
  const all = placedIn(p);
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
