import type { Configuration, Device, Project, SignalBinding, SymbolList, Target } from '../../../../core/model/types';
import { deviceById } from '../../lookup';
import { joins } from '../../ports';
import { isBuiltIn } from '../data';
import { discreteEnds, discreteGone, type DiscreteEnds, type DiscreteGone } from '../discretes';
import { judge } from '../symbols';
import type { Use } from './collisions';
import { compare, type Add } from './diagnostics';
import { namesOf } from './observers';
import { busId } from './routes';
import type { Code, DiscreteConnection, Lru } from './types';
import { idOf } from './values';

/**
 * The discretes of the design in one configuration: who sets each one and who reads it, what the software of either
 * calls it, and what records it. A discrete has no frame, type or unit, so nothing is converted.
 */

interface Discretes {
  p: Project;
  /** Those that are for a discrete, and the names of the design in the same form. */
  bindings: readonly SignalBinding[];
  configuration: Configuration;
  targets: Target[];
  lrus: Map<string, Lru>;
  software: Map<string, Target>;
  symbolLists: readonly SymbolList[];
  /** Names that are written or read, for the collisions. */
  uses: Use[];
  add: Add;
}

export function connectDiscretes(o: Discretes): DiscreteConnection[] {
  const { p, lrus, add } = o;
  const byEnd = new Map<string, SignalBinding[]>();
  for (const b of [...o.bindings].sort((a, b) => compare(a.id, b.id))) {
    const key = JSON.stringify([b.target, b.device, b.discreteId]);
    byEnd.set(key, [...(byEnd.get(key) ?? []), b]);
  }
  const namesAt = (target: string, lru: string, discrete: string) => byEnd.get(JSON.stringify([target, lru, discrete])) ?? [];
  const recorders = [...new Set(o.configuration.observers ?? [])].sort(compare).flatMap((id) => o.targets.filter((t) => t.id === id && t.kind === 'observer'));
  const out: DiscreteConnection[] = [];

  for (const [, ends] of [...discreteEnds(p)].sort(([a], [b]) => compare(a, b))) {
    const [from, to] = [deviceById(p, ends.from), deviceById(p, ends.to)];
    if (!from || !to) continue;
    const runs = (d: Device) => lrus.get(idOf(d))!.runs;
    if (runs(from) === 'off' && runs(to) === 'off') continue;
    const id = ends.discrete.id;
    const made: DiscreteConnection = {
      discrete: id, bus: busId(p, ends.link), from: idOf(from), to: idOf(to),
      activeState: ends.discrete.activeState, unpoweredSource: ends.discrete.unpoweredSource,
      complete: false, external: runs(to) === 'hardware', physical: runs(from) === 'hardware' && runs(to) === 'hardware',
      variables: [], unnamed: [], observed: [],
    };
    let sound = true;
    for (const [device, access] of [[from, 'read'], [to, 'write']] as const) {
      const lru = idOf(device);
      const t = o.software.get(lru);
      if (!t) continue;
      const cell = { lru, discrete: id, target: t.id };
      const what = `${device.id} ${access === 'read' ? 'sets' : 'reads'} ${ends.discrete.name} on ${ends.link}`;
      const all = namesAt(t.id, lru, id);
      const [b] = all;
      if (!b) {
        made.unnamed.push({ lru, target: t.id, reason: 'not-entered' });
        add({ code: 'unbound', level: 'warning', record: id, ...cell, message: `${what}, and ${t.name} has no name for it there. Enter one.` });
        continue;
      }
      if (all.length > 1) {
        sound = false;
        add({ code: 'duplicate-binding', level: 'error', record: all[1].id, ...cell, message: `${what}, and ${t.name} has ${all.length} names for it: ${all.map((x) => x.path).join(' and ')}. Remove all but one.` });
      }
      if (!b.path.trim()) {
        add({ code: 'path-empty', level: 'error', record: b.id, ...cell, message: `${what}, and ${t.name} has a binding without a name. Enter what the endpoint calls it.` });
        continue;
      }
      made.variables.push({ id: b.id, lru, target: t.id, access, path: b.path });
      o.uses.push({ target: t, name: b.path, access, record: b.id, key: `discrete ${id} ${lru}`, cell: { lru, discrete: id }, ...(access === 'write' ? { source: from.id } : {}), what: `${device.id}, ${ends.discrete.name}` });
    }
    const wired = joins(p, from, to, ends.link).length > 0;
    const about = { record: id, lru: idOf(to), discrete: id };
    if (!wired) add({ code: 'discrete-not-wired', level: 'warning', ...about, message: `${ends.discrete.name}: ${from.id} and ${to.id} are not both wired to ${ends.link}. Give each a port on the link.` });
    if (runs(from) === 'off') add({ code: 'source-off', level: 'warning', ...about, message: `${to.id} reads ${ends.discrete.name} from ${from.id}, which is off. Turn it on in the configuration, or turn ${to.id} off.` });
    made.complete = sound && wired && runs(from) !== 'off' && runs(to) !== 'off' && !made.unnamed.length && made.variables.length === [from, to].filter((d) => runs(d) === 'software').length;
    observe(o, ends, made, recorders, namesAt);
    out.push(made);
  }
  return out;
}

/** What each recorder takes of one discrete: the wire, or the variable of the software at its end. */
function observe({ p, lrus, symbolLists, add }: Discretes, ends: DiscreteEnds, made: DiscreteConnection, recorders: Target[], namesAt: (target: string, lru: string, discrete: string) => SignalBinding[]): void {
  const id = ends.discrete.id;
  for (const t of recorders) {
    const own = symbolLists.find((x) => x.id === t.id);
    for (const lru of [made.from, made.to]) {
      const all = namesAt(t.id, lru, id);
      const [b] = all;
      if (!b) continue;
      const device = p.devices.find((d) => idOf(d) === lru)!.id;
      const what = `${device}, ${ends.discrete.name} in ${t.name}`;
      const say = (code: Code, level: 'error' | 'warning' | 'not-checked', text: string) => add({ code, level, record: b.id, lru, discrete: id, target: t.id, observer: true, message: `${what} ${text}` });
      const cannot = (code: Code, text: string) => say(code, b.optional ? 'warning' : 'error', text);
      if (all.length > 1) say('duplicate-binding', 'error', `has ${all.length} bindings. Remove all but one.`);
      // As for a signal: a recorder only reads, and one of its names in the list is enough.
      if (own) for (const x of judge(own, namesOf(b), undefined, false)) add({ code: x.code, level: 'warning', record: b.id, lru, discrete: id, target: t.id, observer: true, name: b.path, message: `${what} ${x.text}` });
      const point = b.point ?? 'wire';
      const reads = point === 'variable' ? made.variables.find((v) => v.lru === lru)?.id : undefined;
      if (lrus.get(lru)!.runs === 'off') { cannot('observer-no-source', `has nothing to record: ${device} is off.`); continue; }
      if (point === 'variable') {
        if (lrus.get(lru)!.runs === 'hardware') { cannot('no-read-path', `is read inside ${device}, which is real hardware, and nothing is assumed about its inside. Record it from the wire.`); continue; }
        if (reads === undefined) { cannot('observer-no-source', `has nothing to read: what ${device} runs as has no name for it.`); continue; }
      } else {
        if (lrus.get(made.from)!.runs === 'off') { cannot('observer-no-source', `has nothing to record: ${ends.from}, which sets it, is off.`); continue; }
        say('tap-not-shown', 'not-checked', `is taken from ${ends.link}, and the ICD does not show that ${t.name} is wired there.`);
      }
      if (!b.path.trim()) { cannot('path-empty', 'has a binding without a name.'); continue; }
      made.observed.push({ id: b.id, target: t.id, lru, path: b.path, point, sample: b.sample ?? 'update', ...(reads === undefined ? {} : { reads }), ...(b.optional ? { optional: true as const } : {}) });
    }
  }
}

const WHY: Record<DiscreteGone, string> = {
  'lru-gone': 'the LRU is not in this design',
  'discrete-gone': 'the discrete is not in this design',
  'discrete-rewired': 'the discrete no longer joins this LRU',
};

/** The names of discretes that are on no row, as setAside.ts says those of signals. */
export function discretesAside({ p, bindings, targets, recording, add }: { p: Project; bindings: readonly SignalBinding[]; targets: Target[]; recording: ReadonlySet<string>; add: Add }): void {
  for (const b of bindings) {
    const reason = discreteGone(p, b);
    const t = targets.find((x) => x.id === b.target);
    const lru = p.devices.find((d) => idOf(d) === b.device)?.id ?? b.device;
    const who = `${lru}, ${discreteEnds(p).get(b.discreteId!)?.discrete.name ?? b.discreteId}`;
    const cell = { record: b.id, lru: b.device, discrete: b.discreteId, target: b.target };
    if (!t) add({ code: 'target-gone', level: 'warning', ...cell, message: `${who}, ${b.path}: the binding is for ${b.target}, an endpoint that is not there. Restore the endpoint, or remove the binding.` });
    else if (reason) {
      const observed = recording.has(t.id) ? { level: b.optional ? 'warning' as const : 'error' as const, observer: true as const } : { level: 'warning' as const };
      add({ code: 'set-aside', ...observed, ...cell, reason, message: `${who}, ${b.path}: the ${t.name} ${isBuiltIn(t.id) ? 'variable' : 'binding'} is set aside, because ${WHY[reason]}. Move it to another discrete, or remove it.` });
    }
  }
}
