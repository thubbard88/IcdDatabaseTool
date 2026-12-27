import type { Device, Project } from './model/types';
import { pairsBetween } from './connections';
import { frameSignals } from './frames';
import { busByName, deviceOf, devicesWith, messagesWith, roleOf, signalById } from './lookup';
import type { Endpoint } from './ports';
import { withBusTypes } from './protocols';

/**
 * Which receivers still get a signal from enough independent sources after one LRU, bus or connection is lost
 * (issue #406, docs/design/source-loss.md). It goes by the connections that are modelled, and by nothing else: no
 * power, no common software, no voter, no time.
 *
 * The project is not changed for a loss. Each way that a source has to the receiver is a list of what it needs, and a
 * loss takes out the ways that need it. So only what a loss touches is looked at, and a loss never adds a way.
 */

export type LossKind = 'lru' | 'bus' | 'connection';
export const LOSS_KINDS: readonly LossKind[] = ['lru', 'bus', 'connection'];

/** What is lost. A connection is one port of one LRU, with its wire to the bus. LRUs and buses go by name, as everywhere in the core. */
export type Loss =
  | { kind: 'lru' | 'bus'; id: string }
  | { kind: 'connection'; device: string; /** Port.id, or its name while it has none. */ port: string; name: string; bus: string };

/** What one receiver needs of one signal. */
export interface SourceNeed {
  signalId: string;
  /** An LRU, by permanent ID or by name. */
  receiver: string;
  /** Independent sources while nothing is lost. */
  nominal: number;
  /** Independent sources that have to be left after any one of the losses. From 1 up to `nominal`. */
  minimum: number;
  /** While nothing is lost, `nominal` sources each arrive by a bus that none of the others needs. */
  separateBuses?: boolean;
  /** Which losses are looked at. Without it all of them. An empty list: only the nominal delivery. */
  losses?: LossKind[];
  /** LRUs that receive the signal and send it, and of which somebody states that they make the value themselves. */
  own?: { device: string; reason: string }[];
}

/** `unknown`: the project does not show whether there are enough. It is no pass. */
export type SourceState = 'met' | 'not met' | 'unknown';

/** The sources of a receiver, with or without a loss. By the name of the LRU that publishes. */
export interface Standing {
  state: SourceState;
  /** They deliver the signal. */
  surviving: string[];
  /** They may, but the project does not show that they do. */
  doubtful: string[];
  /** At least this many are independent, and at most `possible`. */
  sure: number;
  possible: number;
}
export interface LossResult extends Standing {
  loss: Loss;
  /** Sources that nothing brings any more. More than one: what is lost is what they shared. */
  lost: string[];
}

/** Why something is not known. */
export type Unknown =
  /** The source also receives this signal, from these LRUs. It may only pass it on. */
  | { kind: 'forwards'; source: string; from: string[] }
  /** Several frames, and none says that it holds the signal. */
  | { kind: 'frame'; source: string; realizations: string[] }
  /** Several LRUs publish the message, so nobody can tell which of them sends it. */
  | { kind: 'publishers'; source: string; messages: string[] };

export type NeedProblem = 'signal' | 'receiver' | 'counts' | 'twice';
export interface NeedResult {
  need: SourceNeed;
  /** The worst of the nominal delivery and the losses that are looked at. */
  state: SourceState;
  /** Why the need cannot be judged. Nothing else is worked out then. */
  problems: NeedProblem[];
  nominal: Standing;
  /** Publishers that the receiver is to get it from, and that nothing brings to it. */
  undelivered: string[];
  /** One for each loss that touches a source. Any other loss leaves the nominal delivery as it is. */
  losses: LossResult[];
  /** The losses that two or more sources depend on, of every kind, also of those that are not looked at. */
  shared: LossResult[];
  unknown: Unknown[];
}

/** The same exactly when the loss is. */
export const lossKey = (l: Loss): string => (l.kind === 'connection' ? `connection ${l.device} ${l.port}` : `${l.kind} ${l.id}`);

/** One way of a source to a receiver. */
interface Way {
  source: string;
  bus: string;
  /** Keys of what it needs. */
  through: Set<string>;
  messageId: string;
  realizationId: string;
  /** Several LRUs publish the message. */
  several: boolean;
  /** No frame says that it holds the signal, though one of them may. */
  unclear: boolean;
}
const certain = (w: Way) => !w.several && !w.unclear;

/** An LRU that receives the signal from another one, and sends it as well. */
interface Reads { from: string; by: string; ways: Way[] }

function add<K, V>(all: Map<K, V[]>, key: K, value: V) {
  const have = all.get(key);
  if (have) have.push(value); else all.set(key, [value]);
}

/** The ways of a signal to each LRU, each worked out once for all needs. */
function waysIn(p: Project) {
  const losses = new Map<string, Loss>();
  const known = new Map<string, { ways: Way[]; publishers: string[] }>();
  const keep = (loss: Loss) => { const key = lossKey(loss); if (!losses.has(key)) losses.set(key, loss); return key; };
  const connection = (d: Device, e: Endpoint) => keep({ kind: 'connection', device: d.id, port: (e.index === undefined ? undefined : d.ports[e.index].id) ?? e.name, name: e.name, bus: e.bus });

  const waysTo = (signalId: string, receiver: Device) => {
    const key = JSON.stringify([signalId, receiver.id]);
    const have = known.get(key);
    if (have) return have;
    const ways: Way[] = [];
    const publishers = new Set<string>();
    for (const m of messagesWith(p, signalId)) {
      if (roleOf(p, m.id, receiver.id) !== 'S') continue;
      const from = devicesWith(p, m.id, 'P');
      const byName = new Map(from.map((d) => [d.id, d]));
      for (const d of from) publishers.add(d.id);
      for (const x of pairsBetween(p, m.id, from, receiver)) {
        const { realization: r } = x;
        if (!busByName(p, r.bus)) continue;
        const frames = r.frames.map((f) => frameSignals(p, r, f));
        const holds = frames.some((f) => f.signalIds.includes(signalId))
          || !!r.channels?.some((c) => c.signalId === signalId && c.receivers.some((e) => e.device === receiver.id));
        const unclear = !holds && frames.some((f) => f.ambiguous);
        if (!holds && !unclear) continue;
        const through = new Set([
          keep({ kind: 'lru', id: x.from.device }), connection(byName.get(x.from.device)!, x.from),
          keep({ kind: 'bus', id: r.bus }), connection(receiver, x.to),
        ]);
        ways.push({ source: x.from.device, bus: r.bus, through, messageId: m.id, realizationId: r.id, several: from.length > 1, unclear });
      }
    }
    const made = { ways, publishers: [...publishers] };
    known.set(key, made);
    return made;
  };
  return { losses, placeOf: new Map(p.devices.map((d, i) => [d.id, i])), waysTo };
}

/** As many of these sources as can each have a bus that no other one of them has. */
function onOwnBuses(sources: Map<string, Way[]>): number {
  const taken = new Map<string, string>();
  const place = (source: string, tried: Set<string>): boolean => sources.get(source)!.some(({ bus }) => {
    if (tried.has(bus)) return false;
    tried.add(bus);
    const other = taken.get(bus);
    if (other !== undefined && !place(other, tried)) return false;
    taken.set(bus, source);
    return true;
  });
  return [...sources.keys()].filter((s) => place(s, new Set())).length;
}

const worst = (states: SourceState[]): SourceState => (states.includes('not met') ? 'not met' : states.includes('unknown') ? 'unknown' : 'met');

function judged(p: Project, { losses, placeOf, waysTo }: ReturnType<typeof waysIn>, need: SourceNeed, receiver: Device): NeedResult {
  const { ways, publishers } = waysTo(need.signalId, receiver);
  // In the order of the project, whatever order the messages are in.
  const found = new Map<string, Way[]>();
  for (const w of ways) add(found, w.source, w);
  const sources = new Map([...found].sort(([a], [b]) => placeOf.get(a)! - placeOf.get(b)!));

  // Whoever sends the signal and receives it as well may only pass it on. Followed back to where it can come from.
  const makes = new Set((need.own ?? []).map((x) => deviceOf(p, x.device)?.id));
  const reads = new Map<string, Reads[]>();
  const toFollow = [...sources.keys()];
  for (const by of toFollow) {
    if (reads.has(by)) continue;
    const from = new Map<string, Way[]>();
    if (!makes.has(by)) for (const w of waysTo(need.signalId, deviceOf(p, by)!).ways) add(from, w.source, w);
    reads.set(by, [...from].map(([source, own]) => ({ from: source, by, ways: own })));
    toFollow.push(...from.keys());
  }
  /** Every LRU that the value of a source can be from, itself included. */
  const origins = new Map([...sources.keys()].map((s) => {
    const all = new Set([s]);
    for (const x of all) for (const r of reads.get(x)!) all.add(r.from);
    return [s, all] as const;
  }));
  const readsAll = [...reads.values()].flat();

  /** At least this many of them have a value of their own: no two of those taken can have it from the same LRU. */
  const independent = (names: string[]): string[] => {
    const used = new Set<string>();
    return [...names].sort((a, b) => origins.get(a)!.size - origins.get(b)!.size).filter((s) => {
      const own = [...origins.get(s)!];
      if (own.some((x) => used.has(x))) return false;
      own.forEach((x) => used.add(x));
      return true;
    });
  };

  /** LRUs that no longer get the signal from one they read it from, or get it from one of those. What they send may be gone, or old. */
  const cutOff = (key: string): Set<string> => {
    const out = new Set<string>();
    for (const r of readsAll) {
      const left = r.ways.filter((w) => !w.through.has(key));
      if (left.length < r.ways.length && !left.some(certain)) out.add(r.by);
    }
    for (const x of out) for (const r of readsAll) if (r.from === x) out.add(r.by);
    return out;
  };

  const standing = (count: number, key?: string): Standing & { lost: string[] } => {
    const cut = key === undefined ? undefined : cutOff(key);
    const out = { surviving: [] as string[], doubtful: [] as string[], lost: [] as string[] };
    const left = new Map<string, Way[]>();
    for (const [source, all] of sources) {
      const now = key === undefined ? all : all.filter((w) => !w.through.has(key));
      if (now.length) left.set(source, now);
      (!now.length ? out.lost : now.some(certain) && !cut?.has(source) ? out.surviving : out.doubtful).push(source);
    }
    const alone = independent(out.surviving);
    // Buses of their own are asked of the nominal delivery. After a loss it is the number that counts.
    const apart = !!need.separateBuses && key === undefined;
    const sure = apart ? onOwnBuses(new Map(alone.map((s) => [s, left.get(s)!.filter(certain)]))) : alone.length;
    const possible = apart ? onOwnBuses(left) : left.size;
    return { state: sure >= count ? 'met' : possible < count ? 'not met' : 'unknown', ...out, sure, possible };
  };

  const { lost: _none, ...nominal } = standing(need.nominal);
  const touching = new Set([...ways, ...readsAll.flatMap((r) => r.ways)].flatMap((w) => [...w.through]));
  // Without the receiver itself there is nobody to need it.
  touching.delete(lossKey({ kind: 'lru', id: receiver.id }));
  const all = [...touching].map((key): LossResult => ({ loss: losses.get(key)!, ...standing(need.minimum, key) }))
    .sort((a, b) => LOSS_KINDS.indexOf(a.loss.kind) - LOSS_KINDS.indexOf(b.loss.kind));
  const lookedAt = all.filter((x) => (need.losses ?? LOSS_KINDS).includes(x.loss.kind));

  const unknown = [...sources].flatMap(([source, own]): Unknown[] => {
    const from = reads.get(source)!.map((r) => r.from);
    const doubt = own.some(certain) ? [] : own;
    const [frames, several] = [doubt.filter((w) => w.unclear), doubt.filter((w) => w.several)];
    return [
      ...(from.length ? [{ kind: 'forwards' as const, source, from }] : []),
      ...(frames.length ? [{ kind: 'frame' as const, source, realizations: [...new Set(frames.map((w) => w.realizationId))] }] : []),
      ...(several.length ? [{ kind: 'publishers' as const, source, messages: [...new Set(several.map((w) => w.messageId))] }] : []),
    ];
  });
  return {
    need, problems: [], nominal, losses: lookedAt, unknown,
    state: worst([nominal.state, ...lookedAt.map((x) => x.state)]),
    undelivered: publishers.filter((x) => !sources.has(x)),
    // What was in doubt before the loss does not count as hit by it.
    shared: all.filter((x) => x.lost.length + x.doubtful.filter((s) => !nominal.doubtful.includes(s)).length > 1),
  };
}

/** Judges each need, in the order given. The project has to be in the form the program works on, with names. */
export function sourceLoss(p: Project, needs: readonly SourceNeed[]): NeedResult[] {
  return withBusTypes(p.busTypes, () => {
    const known = waysIn(p);
    const receivers = needs.map((n) => deviceOf(p, n.receiver));
    const times = new Map<string, number>();
    const keys = needs.map((n, i) => { const key = JSON.stringify([n.signalId, receivers[i]?.id ?? n.receiver]); times.set(key, (times.get(key) ?? 0) + 1); return key; });
    return needs.map((need, i): NeedResult => {
      const receiver = receivers[i];
      const problems: NeedProblem[] = [
        ...(signalById(p, need.signalId) ? [] : ['signal' as const]), ...(receiver ? [] : ['receiver' as const]),
        ...(Number.isInteger(need.nominal) && Number.isInteger(need.minimum) && need.minimum >= 1 && need.minimum <= need.nominal ? [] : ['counts' as const]),
        ...(times.get(keys[i])! > 1 ? ['twice' as const] : []),
      ];
      if (receiver && !problems.length) return judged(p, known, need, receiver);
      return { need, state: 'unknown', problems, nominal: { state: 'unknown', surviving: [], doubtful: [], sure: 0, possible: 0 }, undelivered: [], losses: [], shared: [], unknown: [] };
    });
  });
}
