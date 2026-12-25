import type { AnalogChannel, Configuration, Device, Project, Realization, SignalBinding, Target } from '../../../model/types';
import { scalingLine } from '../../analog';
import { connectionsOf, sentBy } from '../../connections';
import { list } from '../../routing';
import { findBinding, type Index } from './bind';
import { convert } from './convert';
import { compare, sortedBy, type Add } from './diagnostics';
import { busId, carriersOf, liveRoute, lruOfName, type Carrier } from './routes';
import type { Code, Level, Lru, Observation, Read } from './types';
import type { Value } from './values';

/**
 * Step 9: what the observers that the configuration lists record. An observer only reads. It adds nothing to variables,
 * frames or deliveries, and what is wrong with it is marked, so that it leaves alone whether the connections are ready.
 */

export interface Observing {
  p: Project;
  configuration: Configuration;
  targets: Target[];
  values: Value[];
  index: Index;
  lrus: Map<string, Lru>;
  software: Map<string, Target>;
  add: Add;
}

interface Way { r: Realization; c: Carrier }

/** The frames and channels that carry a value to somebody who is on, from somebody who is on. */
function waysOf(p: Project, v: Value, on: (name: string) => boolean): { ways: Way[]; sources: string[] } {
  const ways = new Map<string, Way>();
  const take = (r: Realization) => {
    for (const c of carriersOf(p, r)) if (c.signals.includes(v.signal.id)) ways.set(`${r.id} ${c.id}`, { r, c });
  };
  let sources = on(v.device.id) ? [v.device.id] : [];
  if (v.subscription !== undefined) {
    const route = liveRoute(p, v.messages[0].id, v.device.id, on);
    sources = route?.sources ?? [];
    // With several that publish it, which one is read cannot be told.
    if (route && sources.length === 1 && on(v.device.id)) for (const path of route.paths) take(path.realization);
  } else if (sources.length) {
    for (const m of v.messages) {
      const routes = connectionsOf(p, m.id).routes.filter((x) => on(x.receiver));
      for (const r of sentBy(p, m.id, v.device.id)) {
        if (routes.some((x) => x.paths.some((path) => path.realization === r && path.from.some((e) => e.device === v.device.id)))) take(r);
      }
    }
  }
  return { ways: [...ways].sort(([a], [b]) => compare(a, b)).map(([, w]) => w), sources };
}

/** The names of a binding: the one used now, and the earlier ones. */
export const namesOf = (b: Pick<SignalBinding, 'path' | 'alternates'>): string[] => [b.path, ...(b.alternates ?? [])].filter((x) => x.trim());

const channelOf = ({ channel }: Carrier): Pick<Observation, 'channel' | 'quantity' | 'scaling'> => {
  if (!channel) return {};
  const line = scalingLine(channel) ? channel.scaling! : undefined;
  return { channel: true, quantity: channel.quantity as AnalogChannel['quantity'], ...(line ? { scaling: { engLow: line.engLow, engHigh: line.engHigh, elecLow: line.elecLow, elecHigh: line.elecHigh } } : {}) };
};

export function observe(o: Observing): Observation[] {
  const { p, configuration: c, targets, values, index, lrus } = o;
  const add: Add = (d) => o.add({ ...d, observer: true });
  const on = (name: string) => lrus.get(lruOfName(p, name))?.runs !== 'off';
  const out: Observation[] = [];

  for (const id of [...new Set(c.observers ?? [])].sort(compare)) {
    const t = targets.find((x) => x.id === id);
    const at = { record: c.id, target: id };
    if (!t || t.kind !== 'observer') {
      add({ code: 'target-gone', level: 'error', ...at, message: t ? `${c.name} records with ${t.name}, which does not record. Take it out of the configuration.` : `${c.name} records with ${id}, a target that is not there. Take it out of the configuration.` });
      continue;
    }
    if (t.retired) add({ code: 'target-retired', level: 'warning', ...at, message: `${c.name} records with ${t.name}, which is retired. Restore it, or take it out of the configuration.` });

    // How many bindings have each name, also those that are set aside: a name is one channel of the recording.
    const named = new Map<string, number>();
    for (const own of index.values()) for (const b of own) if (b.target === id) for (const name of new Set(namesOf(b))) named.set(name, (named.get(name) ?? 0) + 1);

    for (const v of values) {
      const found = findBinding(p, v, t, index, add);
      if (found) observeValue(o, t, v, found.bound as SignalBinding, named, add, on, out);
    }
  }
  return sortedBy(out, (x) => x.target, (x) => x.lru, (x) => x.signal, (x) => x.subscription, (x) => x.id, (x) => x.transmission, (x) => x.frame);
}

function observeValue(o: Observing, t: Target, v: Value, b: SignalBinding, named: Map<string, number>, add: Add, on: (name: string) => boolean, out: Observation[]): void {
  const { p, lrus } = o;
  const cell = { record: b.id, lru: v.lru, signal: v.signal.id, subscription: v.subscription, target: t.id };
  const what = `${v.device.id}, ${v.signal.name} in ${t.name}`;
  const say = (code: Code, level: Level, text: string) => add({ code, level, ...cell, message: `${what} ${text}` });
  /** It cannot be recorded. Where the binding is optional that is a warning. */
  const cannot = (code: Code, text: string) => say(code, b.optional ? 'warning' : 'error', text);

  for (const name of new Set(namesOf(b))) {
    if ((named.get(name) ?? 0) > 1) say('channel-twice', 'error', `uses the name ${name}, which another binding of ${t.name} uses too. Give each value a name of its own.`);
  }
  const made = convert(v.signal, b, 'binding');
  for (const x of made.problems) say(x.code, x.level, x.text);
  const point = b.point ?? 'wire';
  const sample = b.sample ?? 'update';
  const { ways, sources } = waysOf(p, v, on);
  const noSource = () => {
    if (v.subscription === undefined) return undefined;
    if (!sources.length) return 'has nothing to record: nobody who is on publishes it.';
    return sources.length > 1 ? `has nothing to record: ${list([...sources].sort())} publish it. Keep one of them.` : undefined;
  };

  const common: Omit<Observation, 'point'> = {
    id: b.id, target: t.id, lru: v.lru, signal: v.signal.id, ...(v.subscription === undefined ? {} : { subscription: v.subscription }),
    path: b.path, ...(b.type ? { type: b.type } : {}), ...(made.unit ? { unit: made.unit } : {}), ...(v.signal.unit ? { icdUnit: v.signal.unit } : {}),
    ...(made.fromIcd ? { fromIcd: made.fromIcd } : {}), basis: made.basis, sample, ...(b.optional ? { optional: true as const } : {}),
  };
  const faster = (rates: (number | undefined)[]) => {
    const source = Math.max(0, ...rates.filter((x): x is number => x !== undefined));
    if (typeof sample === 'object' && source && sample.rateHz > source) say('faster-than-source', 'note', `is recorded at ${sample.rateHz} Hz and sent at ${source} Hz, so samples repeat.`);
  };

  if (point === 'variable') {
    if (lrus.get(v.lru)!.runs === 'hardware') return cannot('no-read-path', `is read inside ${v.device.id}, which is real hardware, and nothing is assumed about its inside. Record it from the wire.`);
    const found = readOf(o, v);
    if (typeof found === 'string') return cannot('observer-no-source', found);
    const no = noSource();
    if (no) return cannot('observer-no-source', no);
    if (!b.path.trim()) return;
    faster(ways.map((w) => w.c.frame?.rateHz));
    out.push({ ...common, point, reads: found });
    return;
  }

  const no = noSource();
  if (no || !ways.length) return cannot('observer-no-source', no ?? (lrus.get(v.lru)!.runs === 'off' ? `has nothing to record: ${v.device.id} is off.` : 'has nothing to record: no frame or channel carries it to anybody who is on.'));
  const buses = (all: Way[]) => list([...new Set(all.map((w) => w.r.bus))]);
  const taken = b.via === undefined ? ways : ways.filter((w) => w.r.id === b.via);
  if (!taken.length) return cannot('via-gone', `is read from a path that does not carry it here any more. Choose one that does, on ${buses(ways)}.`);
  if (new Set(taken.map((w) => w.r.id)).size > 1) return cannot('path-not-chosen', `goes by several paths, on ${buses(taken)}. Choose the one to record.`);
  say('tap-not-shown', 'not-checked', `is taken from ${buses(taken)}, and the ICD does not show that ${t.name} is wired there. If it should, add the recorder to Routing as a receiver.`);
  if (!b.path.trim()) return;
  faster(taken.map((w) => w.c.frame?.rateHz));
  for (const { r, c } of taken) out.push({ ...common, point, transmission: r.id, frame: c.id, bus: busId(p, r.bus), ...channelOf(c) });
}

/** The variable that the software of the LRU has for a value, or why there is none. */
function readOf({ p, lrus, software, index }: Observing, v: Value): Read | string {
  const device: Device = v.device;
  if (lrus.get(v.lru)!.runs === 'off') return `has nothing to record: ${device.id} is off.`;
  const t = software.get(v.lru);
  if (!t) return `has nothing to record: ${device.id} runs as no target that is there.`;
  // What is wrong with the variable is said where it is connected.
  const found = findBinding(p, v, t, index, () => {});
  if (!found?.bound.path.trim()) return `has nothing to read: ${t.name}, which ${device.id} runs as, has no name for it.`;
  const made = convert(v.signal, found.bound, found.kind);
  if (!made.toIcd) return `cannot read ${found.bound.path} of ${t.name}, whose unit cannot be converted.`;
  return {
    id: found.id, target: t.id, path: found.bound.path,
    ...(found.bound.type ? { type: found.bound.type } : {}), ...(made.unit ? { unit: made.unit } : {}), toIcd: made.toIcd, basis: made.basis,
  };
}
