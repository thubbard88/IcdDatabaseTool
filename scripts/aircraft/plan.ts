import { busName, oneWay, portKind, protocolOf, signalName } from './names';
import type { Ana, Disc, Lru, Out, Read, System, Unit } from './spec';

/** What the tables add up to before anything is made: the buses, the ports of every LRU type and who reads what. */

export interface Placed { unit: Unit; lru: Lru; n: number; stage: number }
export interface Link { to: string; from: string; out: string; input: string; both: boolean }
export interface Wire { bus: string; sends: boolean; port: string }

export interface Plan {
  units: Unit[];
  lrus: Map<string, Placed>;
  links: Link[];
  discretes: Disc[];
  analog: { from: Placed; to: string[]; out: Out; bus: string; volts: [number, number] }[];
  /** Buses by name, in the order they are first needed. */
  buses: string[];
  /** Ports of each LRU, by name. */
  wires: Map<string, Wire[]>;
  /** Port IDs of each LRU type, in order. */
  types: Map<string, { id: string; protocol: string; sends: boolean }[]>;
}

export const outsOf = (x: Placed): Out[] => x.unit.outs.filter((o) => !(o.newer && x.lru.old));
export const discBus = (d: Disc) => `DISC-${d.from}-${d.to}`;

export function plan(stages: System[][], analog: Ana[], listens: { lru: string; bus: string }[] = []): Plan {
  const systems = stages.flat();
  const units = systems.flatMap((s) => s.units);
  const lrus = new Map<string, Placed>();
  stages.forEach((list, stage) => list.flatMap((s) => s.units).forEach((unit) => unit.lrus.forEach((lru, i) => {
    if (lrus.has(lru.name)) throw new Error(`Two LRUs are called ${lru.name}.`);
    lrus.set(lru.name, { unit, lru, n: i + 1, stage });
  })));
  const at = (name: string) => { const x = lrus.get(name); if (!x) throw new Error(`There is no LRU ${name}.`); return x; };
  const outAt = (lru: Placed, key: string) => { const o = outsOf(lru).find((x) => x.key === key); if (!o) throw new Error(`${lru.lru.name} has no output ${key}.`); return o; };

  const links: Link[] = systems.flatMap((s) => s.reads).flatMap((r: Read) => r.to.flatMap((to) => r.outs.map((out): Link => {
    const source = at(r.from);
    outAt(source, out);
    return { to: at(to).lru.name, from: r.from, out, input: `${r.as ?? r.from} ${out}`, both: !!r.both };
  })));

  const need = new Map<string, Map<string, boolean>>([...lrus.keys()].map((n) => [n, new Map()]));
  const buses = new Set<string>();
  const touch = (lru: string, bus: string, sends: boolean) => {
    buses.add(bus);
    const own = need.get(lru)!;
    own.set(bus, own.get(bus) === true || sends);
  };
  for (const [name, x] of lrus) for (const o of outsOf(x)) for (const v of o.via) if (protocolOf(v) !== 'Analog') touch(name, busName(v, x.n), true);
  for (const l of links) {
    const source = at(l.from);
    const out = outAt(source, l.out);
    if (protocolOf(out.via[0]) === 'Analog') continue;
    for (const v of l.both ? out.via : [out.via[0]]) touch(l.to, busName(v, source.n), false);
  }
  for (const x of listens) touch(at(x.lru).lru.name, x.bus, false);
  const discretes = systems.flatMap((s) => s.discretes ?? []);
  for (const d of discretes) { touch(at(d.from).lru.name, discBus(d), true); touch(at(d.to).lru.name, discBus(d), false); }
  const links429 = analog.map((a) => {
    const from = at(a.from);
    const out = outAt(from, a.out);
    const bus = busName(out.via[0], from.n);
    const readers = links.filter((l) => l.from === a.from && l.out === a.out);
    if (!readers.length) throw new Error(`Nobody reads the analog link of ${a.from} ${a.out}.`);
    touch(a.from, bus, true);
    for (const r of readers) touch(r.to, bus, false);
    return { from, to: readers.map((r) => r.to), out, bus, volts: a.volts };
  });

  // Ports of a type: as many of each kind as the LRU of that type that needs most.
  const most = new Map<string, Map<string, { n: number; protocol: string; sends: boolean }>>();
  const wires = new Map<string, Wire[]>();
  for (const [name, x] of lrus) {
    const count = new Map<string, number>();
    const own = [...need.get(name)!].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })).map(([bus, sends]): Wire => {
      const protocol = protocolOf(bus);
      const kind = portKind(protocol, sends);
      const n = (count.get(kind) ?? 0) + 1;
      count.set(kind, n);
      const of = most.get(x.unit.type) ?? most.set(x.unit.type, new Map()).get(x.unit.type)!;
      if ((of.get(kind)?.n ?? 0) < n) of.set(kind, { n, protocol, sends: oneWay(protocol) ? sends : true });
      return { bus, sends, port: `${kind}${/\d$|^A429|^DISC|^SER/.test(kind) ? ' ' : ''}${n}` };
    });
    wires.set(name, own);
  }
  const types = new Map([...most].map(([type, kinds]) => [type, [...kinds].sort(([a], [b]) => a.localeCompare(b)).flatMap(([kind, k]) =>
    Array.from({ length: k.n }, (_, i) => ({ id: `${kind}${/\d$|^A429|^DISC|^SER/.test(kind) ? ' ' : ''}${i + 1}`, protocol: k.protocol, sends: k.sends })))]));
  return { units, lrus, links, discretes, analog: links429, buses: [...buses], wires, types };
}

/** Every signal of the tables once, however many LRUs send it. Two rows of one name have to be the same row. */
export function signalsOf(units: Unit[]) {
  const out = new Map<string, { sig: Unit['outs'][number]['signals'][number]; subsystem: string }>();
  for (const u of units) for (const o of u.outs) for (const sig of o.signals) {
    const had = out.get(signalName(sig.name));
    if (had && had.sig !== sig) throw new Error(`Two different rows are called ${sig.name}.`);
    out.set(signalName(sig.name), { sig, subsystem: u.subsystem });
  }
  return out;
}
