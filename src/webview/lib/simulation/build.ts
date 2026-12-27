import { recordsBehind } from '../../../storage/records';
import type { Bus, Device, Frame, Message, Project, Realization, Signal, SoftwareMapping } from '../../../core/model/types';
import { GENERATOR } from '../baselines';
import { leftOutOf, leftOutText, variablesAt } from '../bindings/pathVariables';
import { busBounds, type BusBound } from '../busBound';
import { connectionsOf } from '../connections';
import { variablesOfDiscrete } from '../discreteVariables';
import { frameAddress, frameName, frameProblem, frameSignals, parseAddress } from '../frames';
import { delayFaults, isPositive } from '../inputFaults';
import type { DefinitionRevision, InterfaceRevision, Records } from '../instances/types';
import { deviceById, devicesWith, messagesAt, realizationsOf, signalById } from '../lookup';
import { directionOf, endpointsOf, protocolOf, typeOf, type Endpoint } from '../ports';
import { carriesChannels, carriesFrames, payloadProblem, payloadRule, sendMs, valueOf, withBusTypes } from '../../../core/protocols';
import { busByName, plural, realizationsOn } from '../routing';
import { methodChoice } from '../sampling';
import { once } from '../once';
import { ownUnit } from '../softwareUnit';
import { estimateMs, untimedReason } from '../timing';
import { encodingsOf, type Described } from './encodings';
import { FORMAT, FORMAT_VERSION, type FrameEntry, type Lru, type MessageEntry, type PathVariable, type PortRef, type SignalEntry, type SimulationFile, type Source, type SubscriptionEntry, type TransmissionEntry, type Variable } from './file';
import { Gaps } from './gaps';
import { readOnLoss, readTime } from './words';

/** Makes the file for simulation. docs/design/simulation.md says why it is as it is. */

const idOf = (d: Device) => d.uid ?? d.id;
const byId = <T extends { id: string }>(xs: T[]) => [...xs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
const finite = (n: number | undefined) => n !== undefined && Number.isFinite(n);
const only = <K extends string, T>(key: K, value: T | undefined) => (value === undefined || value === '' ? {} : { [key]: value }) as { [k in K]?: T };

interface Known {
  definitions: Map<string, DefinitionRevision & { of: string }>;
  interfaces: Map<string, InterfaceRevision & { of: string }>;
  /** DefinitionRevision.id by message. */
  definitionOf: Map<string, string>;
  /** By device. */
  subscriptions: Map<string, Records['subscriptions']>;
}
const known = once((r: Records): Known => ({
  definitions: new Map(r.definitions.flatMap((d) => d.revisions.map((x) => [x.id, { ...x, of: d.id }] as const))),
  interfaces: new Map(r.interfaces.flatMap((d) => d.revisions.map((x) => [x.id, { ...x, of: d.id }] as const))),
  definitionOf: new Map(r.messages.map((m) => [m.id, m.definition])),
  subscriptions: r.subscriptions.reduce((all, s) => { const own = all.get(s.device); if (own) own.push(s); else all.set(s.device, [s]); return all; }, new Map<string, Records['subscriptions']>()),
}));
interface BusFacts { bounds: Map<string, BusBound>; encoding: (frameId: string) => Described }
/** Asked for again by the file of every LRU. It rests on the bus types of the project alone, which simulationFile sets. */
const busFacts = once((_p: Project) => new Map<Bus, BusFacts>());
function factsOf(p: Project, bus: Bus): BusFacts {
  const all = busFacts(p);
  let own = all.get(bus);
  if (!own) all.set(bus, (own = { bounds: busBounds(p, bus), encoding: encodingsOf(p, bus) }));
  return own;
}

interface Context extends Known { p: Project; gaps: Gaps }

/** What a file is about. Everything in it is found from these. */
interface Scope { lru?: Device; devices: Device[]; messages: Message[]; buses: Bus[] }

function scopeOf(p: Project, lru: Device | undefined): Scope {
  if (!lru) return { devices: p.devices, messages: p.messages, buses: p.buses };
  const messages = messagesAt(p, lru.id);
  const ends = new Set([lru, ...messages.flatMap((m) => { const from = devicesWith(p, m.id, 'P'); return from.includes(lru) ? [...from, ...devicesWith(p, m.id, 'S')] : from; })]);
  const buses = new Set([...lru.ports.map((x) => x.bus), ...messages.flatMap((m) => realizationsOf(p, m.id).map((r) => r.bus))]);
  return { lru, devices: p.devices.filter((d) => ends.has(d)), messages, buses: p.buses.filter((b) => buses.has(b.name)) };
}

/** The file for the whole system, or for one LRU, given by its name. */
export function simulationFile(p: Project, source: Source, lruName?: string): SimulationFile {
  const lru = lruName === undefined ? undefined : deviceById(p, lruName);
  if (lruName !== undefined && !lru) throw new Error(`There is no LRU ${lruName}.`);
  return withBusTypes(p.busTypes, () => {
    const c: Context = { p, gaps: new Gaps(), ...known(recordsBehind(p)) };
    const s = scopeOf(p, lru);
    const signals = [...new Set(s.messages.flatMap((m) => m.signalIds))].flatMap((id) => signalById(p, id) ?? []);
    const made = {
      lrus: byId(s.devices.map((d) => lruOf(c, s, d))),
      buses: byId(s.buses.map((b) => ({
        id: b.id, name: b.name, protocol: b.protocol, ...(b.draft ? { draft: true as const } : {}),
        ...(carriesFrames(b) ? { bitRate: isPositive(b.bitRate) ? b.bitRate : c.gaps.open('bit-rate', 'bus', b.id) } : {}),
        settings: b.settings.map(([name, value]) => ({ name, value })),
      }))),
      signals: byId(signals.map((x) => signalOf(c, x))),
      messages: byId(s.messages.map((m) => messageOf(c, m))),
      transmissions: byId(s.buses.flatMap((b) => transmissionsOn(c, s, b))),
      subscriptions: byId(s.messages.flatMap((m) => subscriptionsTo(c, s, m))),
    };
    leftOut(c, s);
    return { format: FORMAT, formatVersion: FORMAT_VERSION, generator: GENERATOR, source, scope: lru ? { kind: 'lru', lru: idOf(lru) } : { kind: 'system' }, ...made, notModelled: c.gaps.list() };
  });
}

/** The bytes of the file. */
export const simulationText = (f: SimulationFile): string => `${JSON.stringify(f, null, 1)}\n`;

const DIRECTION = { Transmit: 'transmit', Receive: 'receive', Bidirectional: 'both' } as const;
/** The ID of a port in its LRU. One that was never saved has none yet, and is called by its name. */
const portId = (p: Project, e: Endpoint) => deviceById(p, e.device)?.ports[e.index ?? -1]?.id ?? e.name;
const portRefs = (p: Project, es: Endpoint[]): PortRef[] => es.map((e) => ({ lru: idOf(deviceById(p, e.device)!), port: portId(p, e) }));

function lruOf({ p, gaps, subscriptions, interfaces }: Context, s: Scope, d: Device): Lru {
  const id = idOf(d);
  const peer = !!s.lru && s.lru !== d;
  const known = new Set(s.buses.map((b) => b.name));
  const type = typeOf(p, d);
  const own = interfaces.get(d.interfaceRevision ?? '');
  // A port that only the type of the LRU has is not wired, and nothing has been entered for it.
  const ports = endpointsOf(p, d).filter((e) => e.index !== undefined && (!peer || known.has(e.bus))).map((e) => {
    const direction = directionOf(e);
    const ref = `${id}/${portId(p, e)}`;
    return {
      id: portId(p, e), name: e.name, ...(e.bus && known.has(e.bus) ? { bus: busByName(p, e.bus)!.id } : {}),
      protocol: protocolOf(p, e) ?? gaps.open('port-protocol', 'port', ref),
      direction: direction ? DIRECTION[direction] : gaps.open('port-direction', 'port', ref),
    };
  });
  if (!peer) for (const x of own?.inputs ?? []) if (!subscriptions.get(id)?.some((y) => y.input === x.id)) gaps.open('input-open', 'lru', id, `${x.name}${x.required ? ', which is required' : ''}.`);
  return {
    id, name: d.id, ...only('title', d.title), ...(peer ? { peer: true as const } : {}),
    ...(type ? { type: { id: type.id, name: type.name } } : {}),
    ...(own ? { interface: { id: own.of, name: own.name, revision: own.label, revisionId: own.id } } : {}),
    ...(d.redundancy ? { redundancy: { group: d.redundancy.group, channel: d.redundancy.channel } } : {}),
    ports, ...(s.messages.some((m) => readersOf(p, s, m).includes(d)) ? { sampling: samplingOf(p, gaps, d) } : {}),
  };
}

/** The LRUs that read a message, as far as the file is about them. */
const readersOf = (p: Project, s: Scope, m: Message): Device[] =>
  devicesWith(p, m.id, 'S').filter((d) => !s.lru || d === s.lru || devicesWith(p, m.id, 'P').includes(s.lru));

function samplingOf(p: Project, gaps: Gaps, d: Device): Lru['sampling'] {
  const id = idOf(d);
  const { method, source, id: asked } = methodChoice(p, d);
  const rate = d.sampling?.rateHz;
  if (method && source === 'default') gaps.open('sampling-method', 'lru', id, `Nobody has chosen a method. ${method.label} is assumed.`);
  return {
    method: method && !delayFaults(method).length ? { id: method.id, label: method.label, basis: source === 'default' ? 'assumed' : 'stated', delay: { nominal: method.delay.nominal, worst: method.delay.worst } }
      : gaps.open('sampling-method', 'lru', id, method ? `The delay of ${method.label} cannot be right.` : `The method "${asked}" is not in the ICD.`),
    rateHz: isPositive(rate) ? rate : gaps.open('sampling-rate', 'lru', id, rate === undefined ? undefined : `It is ${rate} Hz.`),
  };
}

function signalOf({ gaps }: Context, s: Signal): SignalEntry {
  const text = (x: string | undefined) => x?.trim() || undefined;
  const [stale, loss, valid] = [text(s.staleAfter), text(s.valueOnLoss), text(s.validWhen)];
  if (valid) gaps.open('valid-when', 'signal', s.id, valid);
  if (s.onChange) gaps.open('on-change', 'signal', s.id);
  return {
    id: s.id, name: s.name, type: s.type, ...only('unit', s.unit), ...(finite(s.min) ? { min: s.min } : {}), ...(finite(s.max) ? { max: s.max } : {}),
    ...(s.enumValues ? { values: s.enumValues.map((v) => ({ value: v.value, name: v.name, ...(v.reserved ? { reserved: true as const } : {}) })) } : {}),
    ...(isPositive(s.rateHz) ? { neededRateHz: s.rateHz } : {}), ...(s.onChange ? { onChange: true as const } : {}),
    ...(finite(s.bandwidthHz) ? { bandwidthHz: s.bandwidthHz } : {}), ...(isPositive(s.maxRate) ? { maxChangePerSecond: s.maxRate } : {}),
    specifiedDelay: isPositive(s.latencyMs) ? { ms: s.latencyMs, basis: 'stated' } : gaps.open('specified-delay', 'signal', s.id),
    ...(isPositive(s.endToEndMs) ? { endToEndLimitMs: s.endToEndMs } : {}),
    ...only('validWhen', valid),
    stale: { ...only('text', stale), afterMs: stale === undefined ? gaps.open('stale-after', 'signal', s.id) : readTime(stale) ?? gaps.open('stale-after-words', 'signal', s.id, stale) },
    loss: { ...only('text', loss), use: loss === undefined ? gaps.open('value-on-loss', 'signal', s.id) : readOnLoss(loss, s) ?? gaps.open('value-on-loss-words', 'signal', s.id, loss) },
  };
}

/** An older reader finds no variable for a signal whose paths have their own, and not a wrong one. */
function variablesOf({ p }: Context, d: Device, m: Message): { variables: Variable[]; variablesByPath?: PathVariable[] } {
  const variables: Variable[] = [];
  const byPath: PathVariable[] = [];
  for (const signal of m.signalIds) {
    const s = signalById(p, signal);
    const entry = (x: SoftwareMapping): Variable => ({ signal, variable: x.variable, type: x.type, ...only('unit', s && ownUnit(s, x)), ...only('simulation', x.simulation) });
    const { one, each } = variablesAt(p, d.id, signal, [m.id]);
    if (one?.variable) variables.push(entry(one));
    for (const { path, mapping } of each ?? []) if (mapping?.variable) byPath.push({ ...entry(mapping), frame: path.frameId, ...(path.channel ? { channel: true as const } : {}), ...only('port', path.port) });
  }
  return { variables, ...(byPath.length ? { variablesByPath: byPath } : {}) };
}

const publisherOf = (p: Project, m: Message): Device | undefined => { const all = devicesWith(p, m.id, 'P'); return all.length === 1 ? all[0] : undefined; };

function openPublisher({ p, gaps }: Context, m: Message): null {
  const names = devicesWith(p, m.id, 'P').map((d) => d.id);
  return gaps.open('publisher', 'message', m.id, names.length ? `${names.join(', ')} are named.` : 'Nobody is named.');
}

function messageOf(c: Context, m: Message): MessageEntry {
  const { p, gaps } = c;
  const publisher = publisherOf(p, m);
  const def = c.definitions.get(c.definitionOf.get(m.id) ?? '');
  const here = m.signalIds.filter((id) => signalById(p, id) ?? gaps.open('missing-record', 'signal', id, `In ${m.name}, ${m.id}.`));
  return {
    id: m.id, name: m.name, definition: def ? { id: def.of, revision: def.label, revisionId: def.id } : gaps.open('missing-record', 'message', m.id, 'Its definition.'),
    publisher: publisher ? idOf(publisher) : openPublisher(c, m),
    signals: [...new Set(here)], ...(publisher ? variablesOf(c, publisher, m) : { variables: [] }),
  };
}

function transmissionsOn(c: Context, s: Scope, bus: Bus): TransmissionEntry[] {
  const { p, gaps } = c;
  const messages = new Set(s.messages.map((m) => m.id));
  const own = realizationsOn(p, bus.name).filter((r) => messages.has(r.messageId));
  return own.map((r) => {
    for (const x of carriesChannels(bus) ? r.channels ?? [] : []) gaps.open('analog', 'analog-channel', x.id);
    const from = connectionsOf(p, r.messageId).sent.find((x) => x.realization === r)?.senders ?? [];
    return { id: r.id, message: r.messageId, bus: bus.id, from: portRefs(p, from), frames: r.frames.map((f) => frameOf(c, bus, r, f)) };
  });
}

function frameOf({ p, gaps }: Context, bus: Bus, r: Realization, f: Frame): FrameEntry {
  const facts = factsOf(p, bus);
  const bound = facts.bounds.get(f.id);
  const encoding = facts.encoding(f.id);
  const open = (code: Parameters<Gaps['open']>[0], detail?: string) => gaps.open(code, 'frame', f.id, detail);
  const text = frameAddress(bus, f);
  const wrong = frameProblem(bus, f);
  const number = parseAddress(text);
  const bytes = valueOf(payloadRule(bus.protocol))?.fixed?.bytes ?? f.payloadBytes;
  const size = payloadProblem(bus, f.payloadBytes);
  const { signalIds, ambiguous } = frameSignals(p, r, f);
  return {
    id: f.id, ...only('name', frameName(bus, f)),
    ...(wrong ? { address: open('frame-address', wrong) } : text === undefined ? {} : { address: { text, ...(number === undefined ? {} : { number }) } }),
    rateHz: isPositive(f.rateHz) ? f.rateHz : open('frame-rate'),
    jitterMs: f.jitterMs !== undefined && finite(f.jitterMs) && f.jitterMs >= 0 ? f.jitterMs : open('frame-jitter', f.jitterMs === undefined ? undefined : `It is ${f.jitterMs} ms, which cannot be right.`),
    payloadBytes: bytes === undefined || size ? open('frame-size', size) : bytes,
    signals: ambiguous ? open('frame-signals') : [...new Set(signalIds)].filter((id) => signalById(p, id)),
    busTime: busTimeOf(p, bus, f, bound) ?? open('bus-time', bound?.status === 'overload' ? bound.reason : untimedReason(p, bus, f)),
    encoding: 'fields' in encoding ? encoding : open(encoding.code, encoding.reasons.join(' ')),
  };
}

function busTimeOf(p: Project, bus: Bus, f: Frame, bound: BusBound | undefined): FrameEntry['busTime'] {
  if (!bound || bound.status === 'overload' || untimedReason(p, bus, f)) return null;
  const transmissionMs = sendMs(bus, [f]);
  const worstMs = bound.ms ?? estimateMs(p, bus);
  return finite(transmissionMs) && finite(worstMs) ? { transmissionMs, worstMs, basis: bound.status === 'bounded' ? 'bounded' : 'estimated' } : null;
}

function subscriptionsTo(c: Context, s: Scope, m: Message): SubscriptionEntry[] {
  const { p, gaps } = c;
  const publisher = publisherOf(p, m);
  return readersOf(p, s, m).map((d) => {
    const lru = idOf(d);
    const record = c.subscriptions.get(lru)?.find((x) => x.messageId === m.id);
    const id = record?.id ?? `${m.id}/${lru}`;
    const input = c.interfaces.get(d.interfaceRevision ?? '')?.inputs.find((x) => x.id === record?.input);
    const paths = (connectionsOf(p, m.id).routes.find((x) => x.receiver === d.id)?.paths ?? [])
      .map((x) => ({ id: x.realization.id, from: portRefs(p, x.from), to: portRefs(p, x.to) }));
    if (!paths.length) gaps.open('no-delivery', 'subscription', id, `${d.id}, ${m.name}${publisher ? ` from ${publisher.id}` : ''}.`);
    if (paths.length > 1) gaps.open('path-choice', 'subscription', id);
    return {
      id, lru, message: m.id, source: publisher ? idOf(publisher) : openPublisher(c, m),
      ...(input ? { input: { id: input.id, name: input.name, required: input.required } } : {}),
      paths: byId(paths).map(({ id: transmission, from, to }) => ({ transmission, from, to })), ...variablesOf(c, d, m),
    };
  });
}

/** What the ICD has and the file has no place for. */
function leftOut({ p, gaps }: Context, s: Scope): void {
  const ends = (l: Project['discreteLinks'][number]) => !s.lru || l.from === s.lru.id || l.to === s.lru.id;
  for (const l of p.discreteLinks.filter(ends)) for (const x of l.discretes) {
    const named = [l.from, l.to].filter((d) => !s.lru || d === s.lru.id).flatMap((d) => variablesOfDiscrete(p, d, x.id).map((m) => `${m.variable || m.simulation} on ${d}`));
    gaps.open('discrete', 'discrete', x.id, `${x.name}, ${l.from} to ${l.to}.${named.length ? ` Its software variables are left out too: ${named.join(', ')}.` : ''}`);
  }
  for (const x of leftOutOf(p)) {
    const d = s.devices.find((y) => y.id === x.device);
    // Of the other end in a file for one LRU, only what is about the messages in it.
    if (d && (!s.lru || d === s.lru || s.messages.some((m) => (x.why === 'none' ? m.id === x.path.messageId : m.signalIds.includes(x.signalId))))) gaps.open(x.why === 'none' ? 'path-variable' : 'variable-path', 'lru', idOf(d), leftOutText(p, x));
  }
  if (!s.lru) return;
  const messages = new Set(s.messages.map((m) => m.id));
  for (const b of s.buses) {
    const others = realizationsOn(p, b.name).filter((r) => !messages.has(r.messageId)).flatMap((r) => r.frames).length;
    if (others) gaps.open('other-frames', 'bus', b.id, `${plural(others, 'other frame')}.`);
  }
}
