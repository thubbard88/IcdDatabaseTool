import type { AnalogChannel, Configuration, Project, SignalBinding, SymbolList, Target } from '../../../model/types';
import { scalingLine } from '../../analog';
import { list } from '../../routing';
import type { SignalPath } from '../paths';
import { judge } from '../symbols';
import { findBinding, isValue, type Names } from './bind';
import { convert } from './convert';
import { compare, sortedBy, type Add } from './diagnostics';
import { busId, liveAt, liveRoute, lruOfName, type Carrier } from './routes';
import type { Code, Level, Lru, Observation, Read } from './types';
import { calledAt, pathCell, pathsAt, whereText, type Value } from './values';

/**
 * Step 9: what the observers that the configuration lists record. An observer only reads. It adds nothing to variables,
 * frames or deliveries, and what is wrong with it is marked, so that it leaves alone whether the connections are ready.
 */

export interface Observing {
  p: Project;
  configuration: Configuration;
  targets: Target[];
  values: Value[];
  bindings: readonly SignalBinding[];
  symbolLists: readonly SymbolList[];
  names: Names;
  lrus: Map<string, Lru>;
  software: Map<string, Target>;
  add: Add;
}

/** The names of a binding: the one used now, and the earlier ones. */
export const namesOf = (b: Pick<SignalBinding, 'path' | 'alternates'>): string[] => [b.path, ...(b.alternates ?? [])].filter((x) => x.trim());

const channelOf = ({ channel }: Carrier): Pick<Observation, 'channel' | 'quantity' | 'scaling'> => {
  if (!channel) return {};
  const line = scalingLine(channel) ? channel.scaling! : undefined;
  return { channel: true, quantity: channel.quantity as AnalogChannel['quantity'], ...(line ? { scaling: { engLow: line.engLow, engHigh: line.engHigh, elecLow: line.elecLow, elecHigh: line.elecHigh } } : {}) };
};

export function observe(o: Observing): Observation[] {
  const { p, configuration: c, targets, values, bindings, names, lrus } = o;
  const add: Add = (d) => o.add({ ...d, observer: true });
  const on = (name: string) => lrus.get(lruOfName(p, name))?.runs !== 'off';
  const out: Observation[] = [];

  for (const id of [...new Set(c.observers ?? [])].sort(compare)) {
    const t = targets.find((x) => x.id === id);
    const at = { record: c.id, target: id };
    if (!t || t.kind !== 'observer') {
      add({ code: 'target-gone', level: 'error', ...at, message: t ? `${c.name} records with ${t.name}, which does not record. Take it out of the configuration.` : `${c.name} records with ${id}, an endpoint that is not there. Take it out of the configuration.` });
      continue;
    }
    if (t.retired) add({ code: 'target-retired', level: 'warning', ...at, message: `${c.name} records with ${t.name}, which is retired. Restore it, or take it out of the configuration.` });

    // How many bindings have each name, also those that are set aside: a name is one channel of the recording.
    const named = new Map<string, number>();
    for (const b of bindings) if (b.target === id && isValue(b)) for (const name of new Set(namesOf(b))) named.set(name, (named.get(name) ?? 0) + 1);

    // Those that are on no path are said in setAside.ts.
    for (const v of values) for (const path of pathsAt(p, v)) {
      const b = findBinding(p, v, path, t, names, add)?.binding;
      if (b) observePath(o, t, v, path, b, named, add, on, out);
    }
  }
  return sortedBy(out, (x) => x.target, (x) => x.lru, (x) => x.signal, (x) => x.subscription, (x) => x.frame, (x) => x.port, (x) => x.id);
}

function observePath(o: Observing, t: Target, v: Value, path: SignalPath, b: SignalBinding, named: Map<string, number>, add: Add, on: (name: string) => boolean, out: Observation[]): void {
  const { p, lrus } = o;
  const cell = { record: b.id, ...pathCell(path), target: t.id };
  const what = `${calledAt(p, v, path)} in ${t.name}`;
  const say = (code: Code, level: Level, text: string) => add({ code, level, ...cell, message: `${what} ${text}` });
  /** It cannot be recorded. Where the binding is optional that is a warning. */
  const cannot = (code: Code, text: string) => say(code, b.optional ? 'warning' : 'error', text);

  for (const name of new Set(namesOf(b))) {
    if ((named.get(name) ?? 0) > 1) say('channel-twice', 'error', `uses the name ${name}, which another binding of ${t.name} uses too. Give each path a name of its own.`);
  }
  const made = convert(v.signal, b, 'binding');
  for (const x of made.problems) say(x.code, x.level, x.text);
  const own = o.symbolLists.find((x) => x.id === t.id);
  // A recorder only reads, and one of its names in the list is enough.
  if (own) for (const x of judge(own, namesOf(b), b.type, false)) add({ code: x.code, level: 'warning', ...cell, name: b.path, message: `${what} ${x.text}` });
  const point = b.point ?? 'wire';
  const sample = b.sample ?? 'update';
  const live = liveAt(p, v, path, on);
  /** Why nothing comes by this path. That another path has the value is no help. */
  const noSource = () => {
    if (!on(v.device.id)) return `has nothing to record: ${v.device.id} is off.`;
    const sources = v.subscription === undefined ? [v.device.id] : liveRoute(p, path.messageId, v.device.id, on)?.sources ?? [];
    if (!sources.length) return 'has nothing to record: nobody who is on publishes it.';
    // Which one is read cannot be told.
    if (sources.length > 1) return `has nothing to record: ${list([...sources].sort())} publish it. Keep one of them.`;
    return live ? undefined : `has nothing to record: ${whereText(path)} brings it to nobody who is on.`;
  };
  const channel = live ? channelOf(live.carrier) : {};
  const common: Omit<Observation, 'point'> = {
    id: b.id, target: t.id, lru: v.lru, signal: v.signal.id, ...(v.subscription === undefined ? {} : { subscription: v.subscription }), frame: path.frameId, ...(path.port === undefined ? {} : { port: path.port }),
    path: b.path, ...(b.type ? { type: b.type } : {}), ...(made.unit ? { unit: made.unit } : {}), ...(v.signal.unit ? { icdUnit: v.signal.unit } : {}),
    ...(made.fromIcd ? { fromIcd: made.fromIcd } : {}), basis: made.basis, sample, ...(b.optional ? { optional: true as const } : {}),
  };
  const faster = () => {
    const source = live?.carrier.frame?.rateHz;
    if (typeof sample === 'object' && source && sample.rateHz > source) say('faster-than-source', 'note', `is recorded at ${sample.rateHz} Hz and sent at ${source} Hz, so samples repeat.`);
  };

  if (point === 'variable') {
    if (lrus.get(v.lru)!.runs === 'hardware') return cannot('no-read-path', `is read inside ${v.device.id}, which is real hardware, and nothing is assumed about its inside. Record it from the wire.`);
    const found = readOf(o, v, path);
    if (typeof found === 'string') return cannot('observer-no-source', found);
    // The variable of a sender is there whether or not anybody receives the frame.
    const no = v.subscription === undefined ? undefined : noSource();
    if (no) return cannot('observer-no-source', no);
    if (!b.path.trim()) return;
    faster();
    out.push({ ...common, point, reads: found, ...(path.channel ? { channel: true as const } : {}) });
    return;
  }

  const no = noSource();
  if (no || !live) return cannot('observer-no-source', no!);
  say('tap-not-shown', 'not-checked', `is taken from ${path.bus}, and the ICD does not show that ${t.name} is wired there. If it should, make the recorder a receiver of it, on its Receives page.`);
  if (!b.path.trim()) return;
  faster();
  out.push({ ...common, point, transmission: path.transmission, bus: busId(p, path.bus), ...channel });
}

/** The variable that the software of the LRU has for a path, or why there is none. */
function readOf({ p, lrus, software, names }: Observing, v: Value, path: SignalPath): Read | string {
  const { device } = v;
  if (lrus.get(v.lru)!.runs === 'off') return `has nothing to record: ${device.id} is off.`;
  const t = software.get(v.lru);
  if (!t) return `has nothing to record: ${device.id} runs as no endpoint that is there.`;
  // What is wrong with the variable is said where it is connected.
  const found = findBinding(p, v, path, t, names, () => {});
  if (!found?.bound.path.trim()) return `has nothing to read: ${t.name}, which ${device.id} runs as, has no name for it there.`;
  const made = convert(v.signal, found.bound, found.kind);
  if (!made.toIcd) return `cannot read ${found.bound.path} of ${t.name}, whose unit cannot be converted.`;
  return {
    id: found.id, target: t.id, path: found.bound.path,
    ...(found.bound.type ? { type: found.bound.type } : {}), ...(made.unit ? { unit: made.unit } : {}), toIcd: made.toIcd, basis: made.basis,
  };
}
