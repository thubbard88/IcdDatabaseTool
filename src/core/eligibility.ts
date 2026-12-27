import type { AnalogChannel, Bus, Device, Frame, Message, Project, Realization, Signal } from './model/types';
import { channelsOf } from './analogPolicy';
import { fieldRef } from './analogEdit';
import type { Place, Target } from './places';
import { barred, connectionsOf, pathsBetween, wrongPort } from './connections';
import { frameName, frameProblem, labelDoubt, frameAddress, layoutSignals, placeOf } from './frames';
import { wrongPortText } from './instances/inputPorts';
import type { DefinitionRevision, Encoding, InterfaceOutput } from './instances/types';
import { busByName, deviceById, devicesWith, messageById, realizationsOf, signalById } from './lookup';
import { isNumeric } from './newSignal';
import { once } from './once';
import { endpointsOf, listenersOn, portLabel, portsDiffer, receives, wiringFaults, type Endpoint } from './ports';
import { addressProblem, addressWords, carriesChannels, carriesLevels, packingStyle, payloadRule, protocolNames, scheduleRule, settingProblem, valueOf, wireParts, hasFraming } from './protocols';
import { list } from './routing';
import { isMismatch } from './expected/compare';
import { differs, differsFrom, wireAt, type Wire } from './expected/shown';
import { verdictIn } from './expected/source';

/**
 * The one place that decides whether a message is completely defined, and whether an LRU can subscribe to it on a path
 * (issue 307). Lists, Checks and everything that makes a subscription ask here. Nothing of it is stored.
 *
 * It asks only whether things are stated. Whether they are right, such as whether a range fits its bits or a rate meets
 * a need, is for Checks: a message that falls short of a requirement is still available.
 */

export type Layer = 'logical' | 'physical';

/** Where something is mended. */
export type Address = Place;

export type Field =
  | 'signals' | 'type' | 'unit' | 'range' | 'resolution' | 'rate' | 'values'
  | 'frame' | 'address' | 'payload' | 'position' | 'scaling' | 'sdi' | 'ssm' | 'framing' | 'channel' | 'activeState';

/** Something that is not stated, and has to be: unknown, which is not the same as a field that does not apply. */
export interface Missing {
  layer: Layer;
  field: Field;
  /** The signal or frame that lacks it. Empty for the message as a whole. */
  about: string;
  /** What is said of it: "has no range". */
  lacks: string;
  at: Address;
}

export interface NotApplicable { layer: Layer; field: Field; about: string; why: string }

export interface DefinitionState {
  complete: boolean;
  missing: Missing[];
  notApplicable: NotApplicable[];
  /** Of the packing that was judged. Absent where nothing says it. */
  protocol?: string;
}

/** One way a message is packed: on a bus, or in a revision of its description. */
export type PackingRef = { realization: string } | { definition: string; encoding: string };

/** A message of the project, or a revision of its definition, which can be asked about before any LRU sends it. */
export type Describable = Pick<Message, 'id' | 'name' | 'signalIds'> | DefinitionRevision;

type Found = Pick<DefinitionState, 'missing' | 'notApplicable' | 'protocol'>;
/** The signals, by ID, whose words or frames say how often they are sent, and in what steps. */
interface Packed { rate: ReadonlySet<string>; step: ReadonlySet<string> }

const given = (text: string | undefined) => !!text?.trim();
const finite = (n: number | undefined): n is number => n !== undefined && Number.isFinite(n);
const nameOf = (p: Project, id: string) => signalById(p, id)?.name ?? id;

// ---------------------------------------------------------------------------
// Logical

/**
 * What the aircraft requires of a rate or a resolution is not part of a definition: a supplier's document does not hold it.
 * So where a signal states none, the rate and the step of its words or frames in this packing answer that point. They stay
 * what they are, specified: nothing takes them for a requirement. A signal with neither lacks it.
 */
function logicalOf(p: Project, message: Describable, packed?: Packed): Found {
  const out: Found = { missing: [], notApplicable: [] };
  const ids = [...new Set(message.signalIds)];
  if (!ids.length) out.missing.push({ layer: 'logical', field: 'signals', about: '', lacks: 'it has no signals', at: definitionAt(p, message) });
  for (const id of ids) {
    const s = signalById(p, id);
    const about = s?.name ?? id;
    const lacks = (field: Field, what: string) => out.missing.push({ layer: 'logical', field, about, lacks: what, at: { screen: 'signals', param: id, target: { field } } });
    const not = (field: Field, why: string) => out.notApplicable.push({ layer: 'logical', field, about, why });
    if (!s) lacks('type', 'has no definition');
    else signalState(s, lacks, not, packed);
  }
  return out;
}

function signalState(s: Signal, lacks: (field: Field, what: string) => void, not: (field: Field, why: string) => void, packed?: Packed) {
  if (!s.type) lacks('type', 'has no type');
  if (isNumeric(s.type)) {
    // The model does not tell a number without a unit from one whose unit nobody has given, so a unit is never asked for.
    if (!given(s.unit)) not('unit', 'no unit is stated, as for a number that has none');
    if (!(finite(s.min) && finite(s.max)) && !given(s.range)) lacks('range', 'has no range');
    if (!given(s.resolution) && packed?.step.has(s.id)) not('resolution', 'none is required, and its word or frame says in what steps it is sent');
    else if (!given(s.resolution) || Number(s.resolution) <= 0) lacks('resolution', 'has no resolution');
  } else if (s.type) {
    for (const f of ['unit', 'range', 'resolution'] as const) not(f, `${s.type === 'bool' ? 'a bool' : 'an enumeration'} has none`);
    if (s.type === 'enum' && !s.enumValues?.some((v) => !v.reserved)) lacks('values', 'has no values');
  }
  if (s.onChange) return;
  if (s.rateHz === undefined && packed?.rate.has(s.id)) not('rate', 'none is required, and its word or frame says how often it is sent');
  else if (!(finite(s.rateHz) && s.rateHz > 0)) lacks('rate', 'has no rate');
}

// ---------------------------------------------------------------------------
// Physical

/** Where the fields of one frame are mended. */
type FrameAt = (field: Field, frame?: Frame, signalId?: string) => Address;

const onBus = (r: Realization): FrameAt => (field, f, signal) => ({
  screen: 'messages', param: r.messageId,
  target: { realization: r.id, ...(f ? { frame: f.id } : {}), ...(signal ? { signal } : {}), box: field === 'position' || field === 'sdi' || field === 'ssm' || field === 'scaling' ? 'layout' : field },
});

/** What the layout of frames, their IDs and their sizes lack. `bus` is absent in a description whose protocol nothing says. */
function framesState(p: Project, ids: string[], frames: Frame[], bus: Bus | undefined, at: FrameAt, open: ReadonlySet<string> = new Set()): Found & { packed: Packed } {
  const [rate, step] = [new Set<string>(), new Set<string>()];
  const out: Found & { packed: Packed } = { missing: [], notApplicable: [], packed: { rate, step } };
  const lacks = (field: Field, about: string, what: string, f?: Frame, signal?: string) => out.missing.push({ layer: 'physical', field, about, lacks: what, at: at(field, f, signal) });
  const not = (field: Field, about: string, why: string) => out.notApplicable.push({ layer: 'physical', field, about, why });
  if (!frames.length) {
    lacks('frame', '', 'it has no frame');
    return out;
  }
  const { noun } = addressWords(bus);
  const called = (f: Frame) => (frames.length === 1 ? '' : frameName(bus, f) || f.id);
  // On a protocol that addresses nothing there is no ID to ask for.
  const addressed = !!bus && addressProblem(bus, '0').status !== 'none';
  const payload = bus && valueOf(payloadRule(bus.protocol));
  const parts = (bus && valueOf(scheduleRule(bus.protocol))?.parts)?.filter((x) => x.stated) ?? [];
  if (bus && !addressed) not('address', '', `${bus.protocol} frames have no ID`);
  for (const f of frames) {
    const about = called(f);
    if (bus && addressed) {
      if (!frameAddress(bus, f)?.trim() && !labelDoubt(bus, f)) {
        if (open.has('address')) not('address', about, `the ${noun} is set on the installed LRU`);
        else lacks('address', about, `${about ? 'has' : 'it has'} no ${noun}`, f);
      } else {
        const wrong = frameProblem(bus, f);
        if (wrong) lacks('address', about, `${about ? 'has' : 'it has'} no usable ${noun}: ${wrong.replace(/\.$/, '')}`, f);
      }
    }
    if (payload && !payload.fixed && f.payloadBytes === undefined) lacks('payload', about, `${about ? 'has' : 'it has'} no payload length`, f);
    // Parts that the protocol names, such as SDI and SSM, apply to a word whose layout lists them. What they mean then has to be said.
    for (const part of f.layout ? parts : []) {
      const covering = f.layout!.fields.filter((x) => x.start < part.start + part.len && x.start + x.len > part.start);
      const own = covering.filter((x) => !x.signalId);
      if (!own.length) not(part.stated!, about, covering.length ? 'its bits carry data' : 'the word lists none');
      else if (!own.some((x) => given(x.detail))) lacks(part.stated!, about, `${about ? 'does' : 'it does'} not say what its ${part.stated!.toUpperCase()} bits mean`, f);
    }
  }
  // The settings of the bus that the frame format rests on, as of a serial byte.
  const garbled = bus?.settings.some(([label, text]) => settingProblem(bus, label, text));
  const framing = garbled ? wireParts(bus!, frames[0]) : undefined;
  if (framing?.status === 'unassessed' && hasFraming(bus!.protocol)) out.missing.push({ layer: 'physical', field: 'framing', about: '', lacks: `the framing of ${bus!.name} is not known: ${framing.reason.replace(/\.$/, '')}`, at: { screen: 'buses', param: bus!.name } });
  // A word of a number always has its scale written down. Elsewhere a count without one is a step of one.
  const written = !bus || packingStyle(bus) === 'words';
  for (const id of ids) {
    const about = nameOf(p, id);
    const s = signalById(p, id);
    if (frames.some((f) => f.rateHz > 0 && (f.signalIds?.includes(id) ?? (frames.length === 1 || layoutSignals(f.layout).includes(id))))) rate.add(id);
    const places = frames.flatMap((f) => { const x = placeOf(f.layout, id); return x && (x.code?.bitLength ?? x.field.len) > 0 ? [{ ...x, f }] : []; });
    if (places.some(({ code }) => code && code.scale !== 0 && (code.scale !== undefined || !written))) step.add(id);
    // With one frame it is that frame; otherwise the first one without a layout is where it can be put.
    const where = places[0]?.f ?? frames.find((f) => !f.layout) ?? frames[0];
    // A link cannot name a signal that the frame does not carry yet.
    if (!places.length) lacks('position', about, 'has no bits', where);
    // The raw count of a bool or an enumeration is its value.
    else if (!s || !isNumeric(s.type)) not('scaling', about, 'its raw count is its value');
    else if (!places.some((x) => x.code && x.code.scale !== 0)) lacks('scaling', about, 'has no scaling', where, id);
  }
  return out;
}

const straight = (c: AnalogChannel) => !!c.scaling && Object.values(c.scaling).every(Number.isFinite) && c.scaling.engLow !== c.scaling.engHigh && c.scaling.elecLow !== c.scaling.elecHigh;

function channelsState(p: Project, ids: string[], r: Realization): Found {
  const out: Found = { missing: [], notApplicable: [{ layer: 'physical', field: 'address', about: '', why: 'a channel has no message ID' }] };
  for (const id of ids) {
    const about = nameOf(p, id);
    const mine = channelsOf(p, r).filter((c) => c.signalId === id);
    const target = (more: Target) => ({ screen: 'analog' as const, param: r.bus, target: { realization: r.id, ...more } });
    if (!mine.length) out.missing.push({ layer: 'physical', field: 'channel', about, lacks: 'has no channel', at: target({ signal: id }) });
    else if (signalById(p, id)?.type === 'bool') out.notApplicable.push({ layer: 'physical', field: 'scaling', about, why: 'a bool has no numeric scaling' });
    else if (!mine.some(straight)) out.missing.push({ layer: 'physical', field: 'scaling', about, lacks: 'has no scaling', at: target({ channel: mine[0].id, field: fieldRef('channel', 'scaling') }) });
  }
  return out;
}

function realizationState(p: Project, ids: string[], r: Realization): Found & { packed?: Packed } {
  const bus = busByName(p, r.bus);
  if (!bus) return { missing: [{ layer: 'physical', field: 'frame', about: '', lacks: `${r.bus} is not in the project`, at: { screen: 'messages', param: r.messageId, target: { realization: r.id } } }], notApplicable: [] };
  const protocol = bus.protocol;
  // One wire carries one state, and no record says which signal that would be.
  if (carriesLevels(bus)) return { protocol, missing: ids.map((id) => ({ layer: 'physical' as const, field: 'activeState' as const, about: nameOf(p, id), lacks: 'has no active state, as a discrete line carries no messages', at: { screen: 'discretes' as const, param: bus.name } })), notApplicable: [{ layer: 'physical', field: 'address', about: '', why: 'a discrete line has no message ID' }] };
  return { protocol, ...(carriesChannels(bus) ? channelsState(p, ids, r) : framesState(p, ids, r.frames, bus, onBus(r))) };
}

// ---------------------------------------------------------------------------
// Physical, in a description: a packing that no bus carries need not exist

/** Looked up once for a version of the project: a list asks this for every message. */
const records = once((p: Project) => ({
  definitions: new Map(p.records?.messages.map((m) => [m.id, m.definition])),
  revisions: new Map(p.records?.definitions.flatMap((d) => d.revisions.map((r) => [r.id, r] as const))),
}));
const revisionOf = (p: Project, m: Describable): DefinitionRevision | undefined =>
  ('encodings' in m ? m : records(p).revisions.get(records(p).definitions.get(m.id) ?? ''));
const ownerOf = (p: Project, revision: string) => p.records?.definitions.find((d) => d.revisions.some((r) => r.id === revision));

export function definitionAt(p: Project, m: Describable, field?: Field, frame?: string): Address {
  const revision = revisionOf(p, m);
  const owner = revision && ownerOf(p, revision.id);
  if (!owner) return { screen: 'messages', param: m.id };
  return { screen: 'messages', target: { definition: owner.id, revision: revision!.id, ...(field ? { box: field } : {}), ...(frame ? { packing: frame } : {}) } };
}

/** The outputs of interfaces that offer a revision, with the protocols of the ports each of them names. */
const offers = (p: Project, definition: string): { output: InterfaceOutput; protocols: string[] }[] =>
  (p.records?.interfaces ?? []).flatMap((i) => i.revisions).flatMap((r) => r.outputs.filter((o) => o.definition === definition).map((output) => ({
    output,
    protocols: (p.deviceTypes ?? []).filter((t) => r.typeIds.includes(t.id)).flatMap((t) => t.ports).filter((x) => output.ports.includes(x.id)).map((x) => x.protocol),
  })));

/** A protocol as a bus, for the rules that ask a bus for it, where a description has none. */
export const asBus = (protocol: string): Bus => ({ name: protocol, id: protocol, protocol, kind: protocol, settings: [['Identifier length', '29-bit']], color: '', fill: '', diagram: { kind: 'link', route: 'straight' } });
const onlyChannels = (protocols: string[]) => protocols.length > 0 && protocols.every((x) => carriesChannels({ protocol: x }));

/**
 * One packing of a description, by its own protocol: that of the buses that carry it, else the one it is named after,
 * else that of the ports it is offered on. Where those leave several, one under which it is complete is taken, as no
 * record says which of them it is for.
 */
function protocolsFor(p: Project, revision: DefinitionRevision, e: Encoding) {
  const mine = offers(p, revision.id).filter((x) => x.output.encodings.includes(e.id));
  const used = new Set(p.records?.realizations.filter((r) => r.encodingId === e.id).map((r) => r.bus));
  const carried = p.buses.find((b) => used.has(b.id))?.protocol;
  const named = protocolNames().find((x) => x.toLowerCase() === e.name?.trim().toLowerCase());
  const ports = [...new Set(mine.flatMap((x) => x.protocols))].filter((x) => !carriesChannels({ protocol: x }));
  const one = carried ?? named;
  return { mine, candidates: one !== undefined ? [one] : ports };
}

/** The protocols that a packing of a description may be for. One: it is known. Several or none: no record says which. */
export const encodingProtocols = (p: Project, revision: DefinitionRevision, e: Encoding): string[] => protocolsFor(p, revision, e).candidates;

function encodingState(p: Project, revision: DefinitionRevision, e: Encoding): Found & { packed: Packed } {
  const { mine, candidates: known } = protocolsFor(p, revision, e);
  const candidates = known.length ? known : [undefined];
  const open = new Set<string>(mine.length && mine.every((x) => x.output.configurable.includes('address')) ? ['address'] : []);
  const at: FrameAt = (field, f) => definitionAt(p, revision, field, f?.id ?? e.id);
  const judged = candidates.map((protocol): Found & { packed: Packed } => ({ ...(protocol === undefined ? {} : { protocol }), ...framesState(p, [...new Set(revision.signalIds)], e.frames as Frame[], protocol === undefined ? undefined : asBus(protocol), at, open) }));
  const best = nearest(judged);
  if (candidates.length > 1 && best.missing.length) delete best.protocol;
  return best;
}

/** The one that is nearest to complete, as that is the one to go on with. */
const nearest = <T extends Found>(all: T[]): T => all.reduce((a, b) => (b.missing.length < a.missing.length ? b : a));

/** Every packing of a message: where it is sent, and what its revision holds. */
export function packingsOf(p: Project, message: Describable): PackingRef[] {
  const revision = revisionOf(p, message);
  return [
    ...('encodings' in message ? [] : realizationsOf(p, message.id).map((r) => ({ realization: r.id }))),
    ...(revision?.encodings.map((e) => ({ definition: revision.id, encoding: e.id })) ?? []),
  ];
}

function physicalOf(p: Project, message: Describable, packing: PackingRef | undefined): Found & { packed?: Packed } {
  const ids = [...new Set(message.signalIds)];
  const revision = revisionOf(p, message);
  if (packing && 'realization' in packing) {
    const r = p.realizations.find((x) => x.id === packing.realization);
    if (r) return realizationState(p, ids, r);
  } else if (packing) {
    const own = records(p).revisions.get(packing.definition);
    const e = own?.encodings.find((x) => x.id === packing.encoding);
    if (own && e) return encodingState(p, own, e);
  }
  // Where the pins and the scaling of an analog signal are kept is the link, so a description cannot hold them.
  const analog = !!revision && onlyChannels(offers(p, revision.id).flatMap((x) => x.protocols));
  return {
    missing: analog ? [] : [{ layer: 'physical', field: 'frame', about: '', lacks: 'it has no frame', at: definitionAt(p, message, 'frame') }],
    notApplicable: analog ? [{ layer: 'physical', field: 'channel', about: '', why: 'the channel and scaling come with the installed LRU' }] : [],
  };
}

const state = (logical: Found, physical: Found): DefinitionState => {
  const missing = [...logical.missing, ...physical.missing];
  return { complete: !missing.length, missing, notApplicable: [...logical.notApplicable, ...physical.notApplicable], ...(physical.protocol === undefined ? {} : { protocol: physical.protocol }) };
};

const judge = (p: Project, message: Describable, physical: Found & { packed?: Packed }): DefinitionState => state(logicalOf(p, message, physical.packed), physical);

/** Whether a message is defined in one of its packings. Without a packing, only a description whose signals need none is complete. */
export const definitionState = (p: Project, message: Describable, packing?: PackingRef): DefinitionState =>
  judge(p, message, physicalOf(p, message, packing));

/** "Logical: [Mach] has no range. Physical: it has no frame ID." Signals that lack the same are told together. */
export function missingText(missing: Missing[]): string {
  return (['logical', 'physical'] as const).flatMap((layer) => {
    // Several things that one signal or frame has not got are told in one: "has no range or rate".
    const each = new Map<string, string[]>();
    const put = (to: Map<string, string[]>, key: string, x: string) => { const own = to.get(key); if (own) own.push(x); else to.set(key, [x]); };
    for (const x of missing) if (x.layer === layer) put(each, x.about, x.lacks);
    if (!each.size) return [];
    const groups = new Map<string, string[]>();
    for (const [about, all] of each) {
      const nouns = all.flatMap((x) => (x.startsWith('has no ') ? [x.slice(7)] : []));
      const said = about && nouns.length > 1 ? [`has no ${nouns.slice(0, -1).join(', ')} or ${nouns.at(-1)}`, ...all.filter((x) => !x.startsWith('has no '))] : all;
      for (const lacks of said) put(groups, lacks, about);
    }
    const said = [...groups].map(([lacks, about]) => {
      const names = [...new Set(about.filter(Boolean))];
      if (!names.length) return lacks;
      // "has no range" reads for one, "have no range" for several.
      const verb = names.length > 1 ? lacks.replace(/^has /, 'have ').replace(/^does /, 'do ').replace(/ its /, ' their ') : lacks;
      return `${names.length > 2 ? `${names.length} signals` : list(names)} ${verb}`;
    });
    return said.length ? [`${layer === 'logical' ? 'Logical' : 'Physical'}: ${said.join('; ')}.`] : [];
  }).join(' ');
}

// ---------------------------------------------------------------------------
// Available to one receiver

export type ReasonKind = 'incomplete' | 'ports' | 'revision' | 'connection';

export interface Reason {
  kind: ReasonKind;
  /** A whole sentence, or for `incomplete` one for each layer. */
  text: string;
  /** Where it is mended. */
  at: Address;
  /** For `incomplete`. */
  missing?: Missing[];
  /** For `revision`: what is sent beside what is expected. */
  wire?: Wire;
}

export interface Availability {
  available: boolean;
  /** Why not. Empty when it is available. */
  reasons: Reason[];
  /** Realization.id of every path on which it is available. */
  paths: string[];
}

/** Judged once for a version of the project and its bus types: many receivers share a realization. */
const judged = once((_p: Project) => new Map<string, DefinitionState>());
function onPath(p: Project, m: Message, r: Realization): DefinitionState {
  const key = `${m.id} ${r.id} ${r.bus}`;
  const known = judged(p);
  let s = known.get(key);
  if (!s) known.set(key, (s = judge(p, m, realizationState(p, [...new Set(m.signalIds)], r))));
  return s;
}

/** The words for a state, which many receivers of one message share. */
const worded = new WeakMap<DefinitionState, string>();
function incomplete(s: DefinitionState): Reason[] {
  if (s.complete) return [];
  let text = worded.get(s);
  if (text === undefined) worded.set(s, (text = missingText(s.missing)));
  return [{ kind: 'incomplete', text, at: s.missing[0].at, missing: s.missing }];
}

function revisionReason(p: Project, m: Message, d: Device, path?: string): Reason[] {
  const definition = records(p).definitions.get(m.id);
  const owner = d.interfaceRevision === undefined ? undefined : p.records?.interfaces.find((x) => x.revisions.some((r) => r.id === d.interfaceRevision));
  const own = owner?.revisions.find((r) => r.id === d.interfaceRevision);
  if (!definition || !own || own.inputs.some((i) => verdictIn(p, i, d, m.id).accepted)) return [];
  const revision = records(p).revisions.get(definition);
  const wire = wireAt(p, d.id, m.id, undefined, path);
  const not = `No need of ${d.id} accepts ${revision ? `${revision.name} ${revision.label}` : m.name}`;
  const its = `${not}. Its description is ${own.name} ${own.label}`;
  if (differs(wire)) return [{ kind: 'revision', text: wire.rows.some(isMismatch) ? `${not}: ${differsFrom(wire)}` : `${its}, and ${differsFrom(wire)}`, at: wire.expected, wire }];
  return [{ kind: 'revision', text: `${its}.`, at: { screen: 'descriptions', target: { interface: owner!.id, revision: own.id, tab: 'needs' } } }];
}

/** Why the ports of the two cannot pass it on, on a bus that carries it and that both have a port on. */
function portReasons(p: Project, m: Message, d: Device, only: Realization[]): Reason[] {
  for (const r of only) {
    const mine = endpointsOf(p, d).filter((e) => e.bus === r.bus);
    const sent = connectionsOf(p, m.id).sent.find((x) => x.realization === r);
    const publishers = devicesWith(p, m.id, 'P').filter((x) => x !== d);
    const theirs = publishers.flatMap((x) => endpointsOf(p, x).filter((e) => e.bus === r.bus));
    if (!mine.length || !theirs.length) continue;
    const at = (e: Endpoint): Address => ({ screen: 'devices', param: e.device, target: { port: e.name } });
    const ports = (text: string, e: Endpoint): Reason[] => [{ kind: 'ports', text, at: at(e) }];
    // The sender's ports first: nobody gets what cannot leave.
    if (!sent?.senders.length) {
      const fault = theirs.flatMap((e) => wiringFaults(p, e, e.bus, m.id).map((text) => ({ text, e })))[0];
      if (fault) return ports(fault.text, fault.e);
      return ports(`${theirs.map(portLabel).join(' and ')} cannot send it on ${r.bus}.`, theirs[0]);
    }
    const listening = listenersOn(p, d, r.bus);
    if (!listening.length) {
      const fault = mine.flatMap((e) => (e.missing ? [{ text: `${portLabel(e)} is not a port of its LRU type.`, e }] : wiringFaults(p, e, e.bus, m.id).map((text) => ({ text, e }))))[0];
      if (fault) return ports(fault.text, fault.e);
      return ports(`${mine.map(portLabel).join(' and ')} ${mine.every((e) => !receives(e)) ? 'only transmits' : 'cannot receive it'}.`, mine[0]);
    }
    const from = sent.senders[0];
    const to = listening[0];
    const why = barred(p, m.id, from, to, r.bus);
    if (why) return ports(`It would arrive at ${to.name}. ${why.reason} ${why.step}`, to);
    if (listening.every((x) => sent.senders.every((y) => portsDiffer(y, x)))) return ports(`${portLabel(to)} is ${to.type?.variant}, and ${portLabel(from)} sends ${from.type?.variant}.`, to);
  }
  return [];
}

/** `elsewhere`: another path than those asked about brings the message, so the two are connected, and only this bus is meant. */
function connectionReason(p: Project, m: Message, d: Device, only: Realization[], elsewhere: boolean): Reason {
  const publishers = devicesWith(p, m.id, 'P').filter((x) => x !== d).map((x) => x.id);
  const connection = (text: string, at: Address): Reason => ({ kind: 'connection', text, at });
  if (!publishers.length) return connection(`No LRU publishes ${m.name}, so nothing connects it to ${d.id}.`, { screen: 'routing', param: m.id });
  if (!only.length) return connection(`${list(publishers)} ${publishers.length === 1 ? 'does' : 'do'} not send ${m.name} on any bus.`, { screen: 'messages', param: m.id });
  const buses = [...new Set(only.map((r) => r.bus))];
  if (elsewhere) {
    const on = list(buses);
    const joined = endpointsOf(p, d).some((e) => buses.includes(e.bus));
    const sends = connectionsOf(p, m.id).sent.some((x) => only.includes(x.realization) && x.senders.length);
    const [from, one] = [list(publishers), publishers.length === 1];
    return connection(!joined ? `${d.id} is not connected to ${on}, ${sends ? `where ${from} ${one ? 'sends' : 'send'} ${m.name} too` : `and ${from} cannot send ${m.name} there`}.`
      : !sends ? `${from} ${one ? 'is' : 'are'} not connected to ${on}, so ${m.name} does not reach ${d.id} there.`
        : `${d.id} does not get ${m.name} from ${from} on ${on}.`, { screen: 'buses', param: buses[0] });
  }
  return connection(`${d.id} is not connected to ${list(publishers)} on a bus that carries ${m.name}: it is sent on ${list(buses)}.`, { screen: 'buses', param: buses[0] });
}

/**
 * Whether this LRU can subscribe to the message: defined by its sender, at a revision it accepts, and reaching it on a
 * connected and compatible path. With `path`, a Realization.id, on that path only.
 */
export function availability(p: Project, receiver: string, messageId: string, path?: string): Availability {
  const [m, d] = [messageById(p, messageId), deviceById(p, receiver)];
  // What is not there is refused by the edits themselves.
  if (!m || !d) return { available: false, reasons: [], paths: [] };
  const sent = realizationsOf(p, messageId).filter((r) => path === undefined || r.id === path);
  const sources = devicesWith(p, messageId, 'P').filter((x) => x !== d);
  const all = pathsBetween(p, messageId, sources, d).map((x) => x.realization);
  const paths = all.filter((r) => sent.includes(r));
  const revision = revisionReason(p, m, d, path);
  if (paths.length) {
    const states = paths.map((r) => onPath(p, m, r));
    const good = paths.filter((_, i) => states[i].complete);
    const reasons = [...revision, ...(good.length ? [] : incomplete(nearest(states)))];
    return { available: !reasons.length, reasons, paths: reasons.length ? [] : good.map((r) => r.id) };
  }
  // No path: the definition is judged where it is sent, and without that by its description.
  const packings = sent.length ? sent.map((r) => onPath(p, m, r)) : path === undefined ? packingsOf(p, m).map((x) => definitionState(p, m, x)) : [];
  const definition = packings.length ? nearest(packings) : definitionState(p, m);
  // That it is sent nowhere is a matter of the connection, not of a definition that lacks a frame.
  const own = state({ missing: definition.missing.filter((x) => packings.length || x.layer === 'logical'), notApplicable: [] }, { missing: [], notApplicable: [] });
  const wrong = wrongPort(p, messageId, receiver);
  const ports: Reason[] = wrong
    ? [{ kind: 'ports', text: wrongPortText({ ...wrong, reader: d.id, source: m.name }), at: { screen: 'devices', param: d.id, target: { port: (wrong.takes[0] ?? wrong.at[0]).name } } }]
    : portReasons(p, m, d, sent);
  return { available: false, reasons: [...incomplete(own), ...revision, ...(ports.length ? ports : [connectionReason(p, m, d, sent, all.length > 0)])], paths: [] };
}

/**
 * Subscriptions that are there and not available, one entry for a message, whoever receives it. They are kept. `said` tells
 * what is reported elsewhere, so that nothing is said twice.
 */
export function unavailableSubscriptions(p: Project, said: (messageId: string, receiver: string, kind: ReasonKind) => boolean = () => false): { message: Message; receivers: string[]; reasons: Reason[] }[] {
  return p.messages.flatMap((message) => {
    const receivers: string[] = [];
    const reasons = new Map<string, Reason>();
    for (const { id } of devicesWith(p, message.id, 'S')) {
      const open = availability(p, id, message.id).reasons.filter((x) => !said(message.id, id, x.kind));
      if (open.length) receivers.push(id);
      for (const x of open) reasons.set(x.text, x);
    }
    return receivers.length ? [{ message, receivers, reasons: [...reasons.values()] }] : [];
  });
}
