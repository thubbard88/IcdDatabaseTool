import { bindingEffect } from '../../core/bindings/follow';
import { nameWhere } from '../../core/bindings/pathText';
import { freeCode } from '../../core/stored/requirementCodes';
import type { Device, DeviceType, Port, PortType, Project } from '../../core/model/types';
import { copyOf, hasRates, keyed, NEW_TYPE, portProblems, typeOfDraft, typeProblemsOf, type LruDraft } from './addLru';
import { interfaceFit, portsNamed, type InterfaceFit } from '../../core/replaceInterface';
import { freshId, readNumber } from './addSignal';
import { analogItems } from '../../core/analog';
import { compareDesigns } from '../../core/changes';
import type { Finding } from '../../core/checks';
import { codegenBuses, generateHeader, headerFileName } from '../../core/codegen';
import { deviceMessages, type DeviceMessage } from '../../core/coverage';
import { editTransmission, handOver } from '../../core/designEdits';
import { deviceNameProblem, IDENTITY_FIELDS, POWER_FIELDS, setDevicePower, setDeviceText, type DeviceText, type PowerField } from '../../core/deviceEdit';
import { readPins, sameType, wireProblem } from '../../core/hardware';
import { effectOf, type Effect } from './guided/review';
import { applyReviewed, statesOf, type Applied, type Confirmed as ConfirmedSteps, type Problem, type Step, type StepState } from './guided/steps';
import { isPositive } from '../../core/inputFaults';
import { routeChanges, saveType, type RouteChange } from '../../core/interfaces';
import { busVariant, directionOf, endpointsOf, gaps, portLabel, typeOf, type Endpoint } from '../../core/ports';
import { carriesChannels, carriesFrames, carriesLevels } from '../../core/protocols';
import { rename, renameProblem } from '../../core/rename';
import { signalRequirements } from '../../core/requirements';
import { busByName, list, messageById, plural, roleOf, signalById } from '../../core/routing';
import { samplingMethods, setDeviceSampling } from '../../core/sampling';
import { analogOf, pathsOf } from '../../core/shared';
import { realizationText } from '../../core/sources';
import { missingParts } from '../../core/targets';
import { delayText, marginText } from '../../core/timing';
import { keepRemoved, draftId, usedIds } from '../../core/usedIds';
import { discreteEnds } from '../../core/bindings/discretes';

/**
 * The draft behind Replace on a device: other hardware in the same place. Every
 * connection the device has is given to a port of the new hardware, taken off,
 * or left open on purpose. A port is only suggested for what it can do, never
 * for its name or its place in a list, and only when nothing else would fit.
 */

export type StepId = 1 | 2 | 3 | 4 | 5;
export const STEPS: Step<StepId>[] = [
  { id: 1, label: 'Replacement' }, { id: 2, label: 'Hardware ports' }, { id: 3, label: 'Connections' }, { id: 4, label: 'Sampling and records' }, { id: 5, label: 'Review' },
];

/** What becomes of a connection that gets no port. No port has such a key. */
export const LEAVE = '+leave';
export const TAKE_OFF = '+off';

export type Fact = DeviceText | PowerField;
const FACTS: { field: Fact; label: string; power: boolean }[] = [
  ...IDENTITY_FIELDS.map(([field, label]) => ({ field, label, power: false })), ...POWER_FIELDS.map(([field, label]) => ({ field, label, power: true })),
];

export interface ReplaceDraft {
  /** Permanent ID of the device that gets other hardware. */
  old: string;
  /** Chosen once, when the draft is started. */
  ids: { device: string; type: string };
  /** Whether the installed position stays the device it is, or a new device takes its place. */
  identity: '' | 'keep' | 'new';
  /** The new device. */
  device: { name: string; title: string };
  typeId: LruDraft['typeId'];
  type: LruDraft['type'];
  ports: LruDraft['ports'];
  /** By Connection.key: the key of a port of the new hardware, LEAVE, TAKE_OFF, or '' where it was taken back. */
  map: Record<string, string>;
  /** `leftOpen` when it was accepted. */
  openOk?: string;
  /** Only what was typed. The rest is as the device has it. */
  sampling: { rateHz?: string; method?: string };
  facts: Partial<Record<Fact, string>>;
  /** The type that the values and records were checked against. */
  checkedFor?: string;
}

export interface ReplaceStart {
  /** Device.uid */
  device?: string;
}

const NO_TYPE: Pick<ReplaceDraft, 'typeId' | 'type' | 'ports'> = { typeId: '', type: { name: '', manufacturer: '', partNumber: '', revision: '' }, ports: [] };
export const newReplacement = (p: Project, { device = '' }: ReplaceStart = {}): ReplaceDraft =>
  ({ old: device, ids: { device: draftId(p, 'devices'), type: draftId(p, 'deviceTypes') }, identity: '', device: { name: '', title: '' }, ...NO_TYPE, map: {}, sampling: {}, facts: {} });

/** Another device: what was said about the first does not hold for it. */
export const withDevice = (d: ReplaceDraft, old: string): ReplaceDraft => ({ ...d, old, identity: '', device: { name: '', title: '' }, map: {}, openOk: undefined, sampling: {}, facts: {}, checkedFor: undefined });
/** Another type has other ports, so no connection is carried over. */
export const withType = (d: ReplaceDraft, typeId: string): ReplaceDraft => ({ ...d, typeId, map: {}, openOk: undefined });
export const withTypeCopy = (d: ReplaceDraft, t: DeviceType): ReplaceDraft => ({ ...d, ...copyOf(t), map: {}, openOk: undefined });

export const deviceOf = (p: Project, d: ReplaceDraft): Device | undefined => p.devices.find((x) => x.uid === d.old);
export const nameOfReplaced = (p: Project, d: ReplaceDraft) => deviceOf(p, d)?.id;
/** Permanent ID of the device that is there afterwards. */
export const resultId = (d: ReplaceDraft) => (d.identity === 'new' ? d.ids.device : d.old);

// ---------------------------------------------------------------------------
// What the device has

export interface Connection {
  /** Holds as long as the port keeps its name and its bus. */
  key: string;
  end: Endpoint;
  bus: string;
  /** Names of what it sends and receives there. */
  sends: string[];
  receives: string[];
  /** Only a bus with frames can be taken off here: a discrete or an analog link is one record with its ends. */
  removable: boolean;
}

const unique = <T,>(xs: T[]) => [...new Set(xs)];
/** What a device sends and receives over one bus, of whatever kind the bus is. */
function traffic(p: Project, device: string, bus: string): { sends: string[]; receives: string[] } {
  const sends: string[] = [];
  const receives: string[] = [];
  for (const r of p.realizations) {
    if (r.bus !== bus || r.example) continue;
    if (r.channels) {
      for (const c of r.channels) {
        const name = signalById(p, c.signalId)?.name ?? c.signalId;
        if (c.source.device === device) sends.push(name);
        if (c.receivers.some((e) => e.device === device)) receives.push(name);
      }
      continue;
    }
    const role = roleOf(p, r.messageId, device);
    if (role) (role === 'P' ? sends : receives).push(messageById(p, r.messageId)?.name ?? r.messageId);
  }
  for (const l of p.discreteLinks) {
    if (l.bus !== bus) continue;
    if (l.from === device) sends.push(...l.discretes.map((x) => x.name));
    if (l.to === device) receives.push(...l.discretes.map((x) => x.name));
  }
  return { sends: unique(sends), receives: unique(receives) };
}

/** Every port that is wired. One that is free has nothing to carry over. */
export function connectionsOf(p: Project, device: Device): Connection[] {
  const seen = new Map<string, number>();
  return endpointsOf(p, device).filter((e) => e.bus).map((end) => {
    const bus = busByName(p, end.bus);
    const base = `${end.name}|${bus?.id ?? end.bus}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { key: n > 1 ? `${base}|${n}` : base, end, bus: end.bus, ...traffic(p, device.id, end.bus), removable: !bus || carriesFrames(bus) };
  });
}

export interface Inventory {
  connections: Connection[];
  free: string[];
  messages: DeviceMessage[];
  mappings: { signal: string; variable: string; requirement: string; where?: string }[];
  /** Requirements that its messages and its software mappings name. */
  requirements: string[];
  discretes: string[];
  channels: string[];
  connectors: { ref: string; pins: number }[];
  /** Other devices that are the same type now. */
  others: string[];
}

export function inventoryOf(p: Project, device: Device): Inventory {
  const messages = deviceMessages(p, device.id);
  const mine = p.mappings.filter((m) => m.device === device.id);
  return {
    connections: connectionsOf(p, device), free: endpointsOf(p, device).filter((e) => !e.bus).map((e) => e.name), messages,
    mappings: mine.map((m) => ({ signal: (m.discreteId === undefined ? signalById(p, m.signalId) : discreteEnds(p).get(m.discreteId)?.discrete)?.name ?? m.signalId ?? m.discreteId, variable: m.variable, requirement: m.requirement ?? '', where: m.discreteId === undefined ? nameWhere(p, m) : undefined })),
    requirements: unique([...messages.flatMap((m) => m.message.requirements.map((r) => r.id)), ...mine.map((m) => m.requirement)].filter(Boolean)),
    discretes: p.discreteLinks.filter((l) => l.from === device.id || l.to === device.id).flatMap((l) => l.discretes.map((x) => `${x.name} on ${l.bus}`)),
    channels: analogItems(p).filter(({ channel: c }) => c.source.device === device.id || c.receivers.some((e) => e.device === device.id)).map((x) => `${x.signal?.name ?? x.channel.signalId} on ${x.realization.bus}`),
    connectors: p.connectors.filter((c) => c.dev === device.id).map((c) => ({ ref: c.ref, pins: Object.keys(c.pins).length })),
    others: sameType(p, device.id),
  };
}

// ---------------------------------------------------------------------------
// Which port can take which connection

export interface PortOption {
  key: string;
  port: PortType;
  /** Why the port cannot take the connection. */
  why?: string;
  /** What is not known about the port, or about what the connection needs. */
  open: string[];
}

export type ConnectionState = 'mapped' | 'taken off' | 'left open' | 'unresolved' | 'incompatible';
export interface Mapping {
  connection: Connection;
  chosen: string;
  /** Every port, judged with the other connections in place. */
  options: PortOption[];
  state: ConnectionState;
  /** What is wrong with the choice. */
  problem?: string;
  /** The choice is the only port that can take it, and nothing about that is open. */
  only: boolean;
}

/** The project with only these connections on the new hardware. */
function trial(p: Project, d: ReplaceDraft, old: Device, type: DeviceType, on: { port: PortType; connection: Connection }[]): { project: Project; device: Device } {
  const ports = on.map(({ port, connection: { end, bus } }): Port => ({ name: port.id, bus, portId: port.id, ...(end.role ? { role: end.role } : {}) }));
  const device: Device = { ...old, typeId: type.id, ports };
  return { project: { ...(d.typeId === type.id ? p : saveType(p, type)), devices: p.devices.map((x) => (x === old ? device : x)) }, device };
}

/** Which way data goes over a connection, as far as anything says. What the old hardware could do besides is not needed. */
function needOf({ end, sends, receives }: Connection): { send: boolean; receive: boolean } {
  const way = directionOf(end);
  return { send: way === 'Transmit' || sends.length > 0, receive: way === 'Receive' || receives.length > 0 };
}

function judge(p: Project, d: ReplaceDraft, old: Device, type: DeviceType, connection: Connection, port: PortType, others: { port: PortType; connection: Connection }[]): Omit<PortOption, 'key'> {
  const taken = others.find((x) => x.port.id === port.id);
  const { project, device } = trial(p, d, old, type, others.filter((x) => x !== taken));
  const { end, bus, sends, receives } = connection;
  const own = endpointsOf(project, device).find((e) => e.portId === port.id && e.index === undefined);
  const at: Endpoint = { ...(own ?? { device: old.id, name: port.id, bus: '', portId: port.id, type: port }), ...(end.role ? { role: end.role } : {}) };
  const need = needOf(connection);
  const says = (names: string[], does: string) => (names.length ? `${old.id} ${does} ${list(names)} on ${bus}` : `${portLabel(end)} ${does} on ${bus}`);
  const why = !busByName(p, bus) ? `${bus} is not in this project.`
    : wireProblem(project, at, bus)
      ?? (port.direction === 'Receive' && need.send ? `${port.id} can only receive, but ${says(sends, 'sends')}.`
        : port.direction === 'Transmit' && need.receive ? `${port.id} can only transmit, but ${says(receives, 'receives')}.`
          // Last, so that a port that could never take it says why.
          : taken && `${port.id} is given to ${taken.connection.end.name} on ${taken.connection.bus}. A port can be used once.`);
  const open = gaps(at, busVariant(busByName(p, bus)));
  if (!need.send && !need.receive && port.direction !== 'Bidirectional' && port.direction) open.push('which way the connection is used');
  return { port, ...(why ? { why } : {}), open };
}

/** Everything about a draft that the ports depend on. Undefined while there is no device, or no type with usable ports. */
function setting(p: Project, d: ReplaceDraft) {
  const old = deviceOf(p, d);
  const type = typeOfDraft(p, d);
  if (!old || !type || portProblems(d).length) return undefined;
  return { old, type, connections: connectionsOf(p, old), ports: keyed(p, d) };
}

/** The choices made, with one that names a port that is gone read as none. */
const choiceOf = (d: ReplaceDraft, key: string, ports: { key: string }[]) => {
  const x = d.map[key] ?? '';
  return x === LEAVE || x === TAKE_OFF || ports.some((y) => y.key === x) ? x : '';
};

/**
 * The port for each connection that nobody has decided on yet, where what the hardware can do leaves no choice: one port fits,
 * nothing about it is open, and no other connection has it or could go nowhere else either.
 */
export function suggestions(p: Project, d: ReplaceDraft): Record<string, string> {
  const s = setting(p, d);
  if (!s) return {};
  const alone = s.connections.map((c) => ({ key: c.key, fit: s.ports.flatMap(({ key, port }) => { const x = judge(p, d, s.old, s.type, c, port, []); return x.why ? [] : [{ key, sure: !x.open.length }]; }) }));
  const taken = new Set(s.connections.map((c) => choiceOf(d, c.key, s.ports)));
  return Object.fromEntries(alone.flatMap(({ key, fit }) => {
    if (d.map[key] !== undefined || fit.length !== 1 || !fit[0].sure || taken.has(fit[0].key)) return [];
    const rival = alone.some((x) => x.key !== key && x.fit.length === 1 && x.fit[0].key === fit[0].key);
    return rival ? [] : [[key, fit[0].key]];
  }));
}

/** On opening the step: what is certain is filled in. A choice that was made, or taken back, stays. */
export const withSuggestions = (p: Project, d: ReplaceDraft): ReplaceDraft => {
  const found = suggestions(p, d);
  return Object.keys(found).length ? { ...d, map: { ...d.map, ...found } } : d;
};

/** A draft is replaced on every edit and never changed, so what was worked out for one holds as long as the project does. */
const worked = new WeakMap<ReplaceDraft, { p: Project; mappings: Mapping[] }>();
export function mappingsOf(p: Project, d: ReplaceDraft): Mapping[] {
  const had = worked.get(d);
  if (had?.p === p) return had.mappings;
  const mappings = workOut(p, d);
  worked.set(d, { p, mappings });
  return mappings;
}

function workOut(p: Project, d: ReplaceDraft): Mapping[] {
  const s = setting(p, d);
  if (!s) return [];
  const portOf = (key: string) => s.ports.find((x) => x.key === key)?.port;
  return s.connections.map((connection): Mapping => {
    const chosen = choiceOf(d, connection.key, s.ports);
    const others = s.connections.flatMap((c) => { const port = c.key === connection.key ? undefined : portOf(choiceOf(d, c.key, s.ports)); return port ? [{ port, connection: c }] : []; });
    const options = s.ports.map(({ key, port }) => ({ key, ...judge(p, d, s.old, s.type, connection, port, others) }));
    const mine = options.find((o) => o.key === chosen);
    const what = `${connection.end.name} on ${connection.bus}`;
    const problem = mine ? mine.why
      : chosen === TAKE_OFF ? (connection.removable ? undefined : `${what} is part of a link with its own record. Delete that link first, or leave the connection open.`)
        : chosen ? undefined : `${what} has no place yet. Choose a port, or say that it ${connection.removable ? 'is taken off or ' : ''}stays open.`;
    const state = problem && mine ? 'incompatible' : mine ? 'mapped' : chosen === TAKE_OFF ? 'taken off' : chosen === LEAVE ? 'left open' : options.some((o) => !o.why) ? 'unresolved' : 'incompatible';
    const only = !!mine && !mine.why && !mine.open.length && s.ports.every(({ key, port }) => key === chosen || !!judge(p, d, s.old, s.type, connection, port, []).why);
    return { connection, chosen, options, state, ...(problem ? { problem } : {}), only };
  });
}

/** What is left open on purpose, as the text that is accepted. Undefined when nothing is. */
export function leftOpen(p: Project, d: ReplaceDraft): string | undefined {
  const left = mappingsOf(p, d).filter((m) => m.state === 'left open');
  return left.length ? JSON.stringify([d.typeId, ...left.map((m) => m.connection.key)]) : undefined;
}

// ---------------------------------------------------------------------------
// Values and records that were entered for the old hardware

export interface FactRow {
  field: Fact;
  label: string;
  /** As the device has it now. */
  was: string;
  value: string;
  /** The new type says it, so that a value on the device itself would not be used. */
  fromType?: string;
}

/** What is recorded on the device about its hardware. What is not recorded is left out. */
export function factRows(p: Project, d: ReplaceDraft): FactRow[] {
  const old = deviceOf(p, d);
  const type = typeOfDraft(p, d);
  if (!old) return [];
  const given: Partial<Record<Fact, string>> = { supplier: type?.manufacturer?.trim() || undefined, hardwarePart: type?.partNumber?.trim() || undefined };
  return FACTS.flatMap(({ field, label, power }): FactRow[] => {
    const was = (power ? old.power?.[field as PowerField] : old[field as DeviceText]) ?? '';
    const from = given[field];
    return was ? [{ field, label, was, value: from ? '' : d.facts[field] ?? was, ...(from ? { fromType: from } : {}) }] : [];
  });
}

export const rateOf = (p: Project, d: ReplaceDraft) => d.sampling.rateHz ?? String(deviceOf(p, d)?.sampling?.rateHz ?? '');
export const methodIn = (p: Project, d: ReplaceDraft) => d.sampling.method ?? deviceOf(p, d)?.sampling?.method ?? '';

/** Records that stay as they are although they were entered for the old hardware. Each has to be looked at. */
export function recordNotes(p: Project, d: ReplaceDraft): string[] {
  const old = deviceOf(p, d);
  const type = typeOfDraft(p, d);
  if (!old || !type) return [];
  const out: string[] = [];
  for (const { connection: { end, bus }, options, chosen, state } of mappingsOf(p, d)) {
    const port = options.find((o) => o.key === chosen)?.port;
    for (const c of p.connectors.filter((x) => x.dev === old.id)) {
      const pins = Object.entries(c.pins).filter(([, pin]) => pin[1] === bus).map(([n]) => n);
      if (!pins.length) continue;
      const at = `${c.ref} ${pins.length === 1 ? 'pin' : 'pins'} ${list(pins)}`;
      if (state === 'taken off') out.push(`${at} ${pins.length === 1 ? 'stays' : 'stay'} assigned to ${bus}, although ${end.name} is taken off it.`);
      if (!port) continue;
      const has = readPins(port.connectorPins);
      if (!has) out.push(`${bus} is on ${at}. ${type.name} does not say which pins ${port.id} uses, so that is not confirmed.`);
      else if (pins.some((n) => !has.has(`${c.ref.toUpperCase()} ${n}`) && !has.has(` ${n}`))) out.push(`${bus} is on ${at}, but ${port.id} of ${type.name} uses ${port.connectorPins}. The pins are not moved.`);
    }
  }
  const { discretes, channels, mappings } = inventoryOf(p, old);
  if (discretes.length) out.push(`The electrical data of ${list(discretes)} was entered for the old hardware.`);
  if (channels.length) out.push(`The range, converter, errors and rates of ${list(channels)} were entered for the old hardware.`);
  if (mappings.length) out.push(`${plural(mappings.length, 'software mapping')} ${mappings.length === 1 ? 'names a variable' : 'name variables'} of the software that ran on the old hardware.`);
  return out;
}

// ---------------------------------------------------------------------------
// Checking

function startProblems(p: Project, d: ReplaceDraft): Problem[] {
  const old = deviceOf(p, d);
  if (!old) return [{ field: 'old', text: d.old ? 'The LRU to replace is no longer in the project. Choose another.' : 'Choose the LRU to replace.' }];
  const out = typeProblemsOf(p, d);
  if (!d.identity) out.push({ field: 'identity-keep', text: `Say whether ${old.id} stays the same LRU, or a new one takes its place.` });
  if (d.identity === 'keep' && d.typeId && d.typeId === old.typeId) out.push({ field: 'typeId', text: `${old.id} is of that type already. Choose another type, or let a new LRU take its place.` });
  if (d.identity === 'new') {
    const name = d.device.name.trim();
    const bad = name.toLowerCase() === old.id.toLowerCase() ? `Requirements and earlier releases mean the old LRU by ${old.id}. Give the new one a name of its own.` : deviceNameProblem(p, name) ?? renameProblem(p, 'devices', old.id, name);
    if (bad) out.push({ field: 'name', text: bad });
    if (!(d.device.title.trim() || old.title)) out.push({ field: 'title', text: 'Say what the new LRU is.' });
  }
  return out;
}

export const mapField = (key: string) => `map-${key}`;

function mapProblems(p: Project, d: ReplaceDraft): Problem[] {
  const out = mappingsOf(p, d).flatMap((m): Problem[] => (m.problem ? [{ field: mapField(m.connection.key), text: m.problem }] : []));
  const left = leftOpen(p, d);
  if (left && left !== d.openOk) out.push({ field: 'openOk', text: 'Confirm that the design is incomplete until the open connections are mended.' });
  return out;
}

function recordProblems(p: Project, d: ReplaceDraft): Problem[] {
  const out: Problem[] = [];
  const hz = readNumber(rateOf(p, d));
  const method = methodIn(p, d);
  if (hz !== undefined && !isPositive(hz)) out.push({ field: 'rateHz', text: 'The read rate must be a number above zero. Leave it blank if it is not known.' });
  if (method && !samplingMethods(p).some((m) => m.id === method)) out.push({ field: 'method', text: 'That sampling method is not in the project. Choose another.' });
  if (d.checkedFor !== checkedText(p, d)) out.push({ field: 'checked', text: 'Look over the values and records for the new hardware, then confirm it.' });
  return out;
}

/** What is confirmed in step 4: these values and records, for this hardware. */
export const checkedText = (p: Project, d: ReplaceDraft) => JSON.stringify([d.typeId, rateOf(p, d), methodIn(p, d), factRows(p, d).map((x) => [x.field, x.value]), recordNotes(p, d)]);

export function problemsByStep(p: Project, d: ReplaceDraft): Record<1 | 2 | 3 | 4, Problem[]> {
  const [one, two] = [startProblems(p, d), portProblems(d)];
  const ready = !!deviceOf(p, d) && !!typeOfDraft(p, d) && !two.length;
  return { 1: one, 2: two, 3: ready ? mapProblems(p, d) : [], 4: ready ? recordProblems(p, d) : [] };
}

/** What each step was decided on. */
function inputs(p: Project, d: ReplaceDraft, step: StepId): Record<string, string> {
  const old = deviceOf(p, d);
  const type = typeOfDraft(p, d);
  const known = p.deviceTypes?.some((t) => t.id === d.typeId);
  return {
    'the device': d.old,
    ...(step >= 2 ? { 'the LRU type': d.typeId } : {}),
    // The ports of a new type are what step 2 is for, so only those of a type that exists can change under it.
    ...(step >= 3 || (step === 2 && known) ? { 'the ports of the new hardware': JSON.stringify(type?.ports) } : {}),
    ...(old && interfaceFit(p, d.old, type) ? { 'the description of the device': JSON.stringify(interfaceFit(p, d.old, type)) } : {}),
    ...(step === 3 && old ? { 'the connections of the device': JSON.stringify(connectionsOf(p, old).map((c) => [c.key, c.end.type, c.end.role, c.sends, c.receives, busByName(p, c.bus)?.settings])) } : {}),
    ...(step === 4 && old ? { 'the values of the device': JSON.stringify([old.sampling, factRows(p, d).map((x) => x.was)]), 'the connections': JSON.stringify(d.map) } : {}),
  };
}

export type Confirmed = ConfirmedSteps<StepId>;
export const confirmReplacement = (p: Project, d: ReplaceDraft, step: StepId, so: Confirmed): Confirmed => ({ ...so, [step]: inputs(p, d, step) });
export const replaceStates = (p: Project, d: ReplaceDraft, so: Confirmed, problems = problemsByStep(p, d)): Record<StepId, StepState> => statesOf(STEPS, so, (step) => inputs(p, d, step), problems);

// ---------------------------------------------------------------------------
// The change

/** A name that is not in `taken`, whatever its case. */
function apart(name: string, taken: Set<string>): string {
  let text = name;
  for (let n = 1; taken.has(text.toLowerCase()); n++) text = n > 1 ? `${name} (old ${n})` : `${name} (old)`;
  taken.add(text.toLowerCase());
  return text;
}

/**
 * The ports of the device on the new hardware. A connection left open keeps its bus and refers to a port that the new type does not have,
 * so that nothing is sent or received through it, and Checks says so, until it is mended.
 */
function portsAfter(p: Project, d: ReplaceDraft, old: Device, type: DeviceType): { ports: Port[]; names: { was: string; bus: string; now: string }[] } {
  const taken = new Set(type.ports.map((x) => x.id.toLowerCase()));
  const names: { was: string; bus: string; now: string }[] = [];
  const byId = portsNamed(p, d.old);
  const ports = mappingsOf(p, d).flatMap(({ connection: { end, bus }, chosen, options }): Port[] => {
    if (chosen === TAKE_OFF) return [];
    const port = options.find((o) => o.key === chosen)?.port;
    const name = port?.id ?? apart(end.name, taken);
    names.push({ was: end.name, bus, now: name });
    // What is sent and read there names the port by its ID, so the connection keeps it.
    const id = end.index === undefined ? undefined : old.ports[end.index]?.id;
    return [{ name, bus, portId: name, ...(end.role ? { role: end.role } : {}), ...(id !== undefined && byId.has(id) ? { id } : {}) }];
  });
  return { ports, names };
}

/** The same place under a new name and a new permanent ID. Everything that referred to the old device refers to the new one, but what was accepted about the old one is not accepted for the new. */
function asNewDevice(p: Project, old: Device, uid: string, name: string, title: string): Project {
  const q = rename(p, 'devices', old.id, name);
  if (q === p) return p;
  const codes = new Set([...p.devices, ...p.committed.devices].flatMap((x) => [x.code ?? x.name ?? x.id]));
  let code = name;
  if (p.requirementIds) code = freeCode(p, 'devices')(name);
  else for (let n = 2; codes.has(code); n++) code = `${name}-${n}`;
  return keepRemoved(p, { ...handOver(q, old.uid!, uid), devices: q.devices.map((x) => (x.uid === old.uid ? { ...x, uid, code, title: title || x.title } : x)), ...(p.dispositions ? { dispositions: p.dispositions } : {}) });
}

/** The project with only the identity changed. What is measured against it shows the new hardware and not the new name. */
const withIdentity = (p: Project, d: ReplaceDraft): Project => {
  const old = deviceOf(p, d);
  return old && d.identity === 'new' && !startProblems(p, d).some((x) => x.field === 'name') ? asNewDevice(p, old, d.ids.device, d.device.name.trim(), d.device.title.trim()) : p;
};

/** The project with the replacement made. The type it had, and every other device, stay as they are. */
export function replaced(p: Project, d: ReplaceDraft): Project {
  const old = deviceOf(p, d);
  const type = typeOfDraft(p, d);
  if (!old || !type) return p;
  const { ports, names } = portsAfter(p, d, old, type);
  let q = p.deviceTypes?.some((t) => t.id === type.id) ? p : saveType(p, type);
  q = { ...q, devices: q.devices.map((x) => (x === old ? { ...x, typeId: type.id, ports } : x)) };
  // An analog end names its port.
  const nameOf = (port: string, bus: string) => (names.find((x) => x.was === port && x.bus === bus) ?? names.find((x) => x.was === port))?.now ?? port;
  const turn = <E extends { device: string; port?: string }>(e: E, bus: string): E => {
    const now = e.device === old.id && e.port ? nameOf(e.port, bus) : e.port;
    return now === e.port ? e : { ...e, port: now };
  };
  q = editTransmission(q, (r) => !!r.channels, (r) => {
    const channels = r.channels!.map((c) => {
      const [source, receivers] = [turn(c.source, r.bus), c.receivers.map((e) => turn(e, r.bus))];
      return source === c.source && receivers.every((e, i) => e === c.receivers[i]) ? c : { ...c, source, receivers };
    });
    return channels.some((c, i) => c !== r.channels![i]) ? { ...r, channels } : r;
  });
  for (const { field, value } of factRows(p, d)) q = POWER_FIELDS.some(([x]) => x === field) ? setDevicePower(q, old.id, field as PowerField, value) : setDeviceText(q, old.id, field as DeviceText, value);
  const [rateHz, method] = [readNumber(rateOf(p, d)), methodIn(p, d)];
  if (rateHz !== old.sampling?.rateHz || method !== (old.sampling?.method ?? '')) q = setDeviceSampling(q, old.id, { rateHz: isPositive(rateHz) ? rateHz : null, method });
  return withIdentity(q, d);
}

// ---------------------------------------------------------------------------
// Review

export interface DelayChange { key: string; signal: string; message: string; receiver: string; before: string; after: string }

function margins(p: Project): Map<string, Omit<DelayChange, 'before' | 'after'> & { text: string }> {
  const all = [...pathsOf(p).map((x) => ({ x, part: x.frame.id })), ...analogOf(p).map((x) => ({ x, part: x.channel.id }))];
  return new Map(all.flatMap(({ x, part }) => x.results.map((r) => {
    const key = [x.realization.id, part, x.signal.id, r.receiver].join('|');
    return [key, { key, signal: x.signal.name, message: realizationText(p, { messageId: x.message.id, bus: x.bus.name }), receiver: r.receiver, text: r.limitMs === undefined ? `Delay ${delayText(r)}` : marginText(r) }] as const;
  })));
}

/** Timing margins that differ between two versions, or delays where a signal has no limit. */
export function delayChanges(p: Project, next: Project): DelayChange[] {
  const [was, now] = [margins(p), margins(next)];
  return unique([...was.keys(), ...now.keys()]).flatMap((key) => {
    const [a, b] = [was.get(key), now.get(key)];
    if (a?.text === b?.text) return [];
    const { text: _text, ...rest } = (b ?? a)!;
    return [{ ...rest, before: a?.text ?? 'Not delivered', after: b?.text ?? 'Not delivered' }];
  });
}

export interface RequirementChanges { added: string[]; removed: string[]; changed: string[]; same: number }

export function requirementChanges(p: Project, next: Project, signals: string[]): RequirementChanges {
  const of = (q: Project) => new Map(signals.flatMap((id) => signalRequirements(q, id)).map((r) => [r.id, JSON.stringify([r.text, r.allocatedTo])]));
  const [was, now] = [of(p), of(next)];
  const both = [...now.keys()].filter((id) => was.has(id));
  const changed = both.filter((id) => was.get(id) !== now.get(id));
  return { added: [...now.keys()].filter((id) => !was.has(id)), removed: [...was.keys()].filter((id) => !now.has(id)), changed, same: both.length - changed.length };
}

/** Generated headers whose content differs. */
export function headerChanges(p: Project, next: Project, buses: string[]): string[] {
  const made = new Set(codegenBuses(p).map((b) => b.name));
  const text = (q: Project, bus: string) => JSON.stringify(generateHeader(q, bus, 'c', 'values').context);
  return buses.filter((bus) => made.has(bus) && text(p, bus) !== text(next, bus)).map((bus) => headerFileName(bus, 'c'));
}

export interface ReplaceReview extends Effect<StepId> {
  candidate: Project;
  blocking: { step: StepId; problem: Problem }[];
  old?: Device;
  device?: Device;
  type?: DeviceType;
  oldType?: DeviceType;
  mappings: Mapping[];
  /** For an LRU that has an interface. */
  fit?: InterfaceFit;
  /** Ports of the new hardware that stay free. */
  free: string[];
  inventory?: Inventory;
  notes: string[];
  routes: RouteChange[];
  delays: DelayChange[];
  requirements: RequirementChanges;
  /** Header files that would be generated differently, and how many the device has a part in. */
  headers: string[];
  headersOf: number;
}

const STEP_OF: Record<string, StepId> = { interface: 3, transmitters: 3, 'lone-device': 3, reference: 3, 'invalid-input': 4, latency: 4, 'instance-hardware': 1, 'instance-group': 1, 'instance-sending-port': 3 };

export function reviewReplacement(p: Project, d: ReplaceDraft): ReplaceReview {
  const problems = problemsByStep(p, d);
  const candidate = replaced(p, d);
  const old = deviceOf(p, d);
  const device = candidate.devices.find((x) => x.uid === resultId(d));
  const type = typeOfDraft(p, d);
  const same = withIdentity(p, d);
  const mappings = mappingsOf(p, d);
  const inventory = old && inventoryOf(p, old);
  const mine = (f: Finding) => !!device && (f.devices.includes(device.id) || f.item.startsWith(`${device.id} `));
  const effect = effectOf(same, candidate, (f: Finding) => (mine(f) ? (f.rule.startsWith('routing-') ? 3 : STEP_OF[f.rule]) : undefined));
  const buses = unique(mappings.map((m) => m.connection.bus));
  return {
    // Against the project as it is: a new LRU is what bindings go along to.
    ...effect, items: compareDesigns(p, candidate), bindings: bindingEffect(p, candidate),
    // What was measured against may hold a device that is not in the project yet, and cannot be opened.
    added: effect.added.map((x) => (x.target && missingParts(p, x.target).length ? { ...x, target: undefined } : x)),
    candidate, old, device, type, fit: old && interfaceFit(p, d.old, type), oldType: old && typeOf(p, old), mappings, inventory,
    blocking: ([1, 2, 3, 4] as const).flatMap((step) => problems[step].map((problem) => ({ step, problem }))),
    free: type ? type.ports.filter((x) => !device?.ports.some((y) => y.portId === x.id)).map((x) => x.id) : [],
    notes: recordNotes(p, d), routes: routeChanges(same, candidate), delays: delayChanges(same, candidate),
    requirements: requirementChanges(p, candidate, unique(inventory?.messages.flatMap((m) => m.signals.map((s) => s.signal.id)) ?? [])),
    headers: headerChanges(p, candidate, buses), headersOf: codegenBuses(p).filter((b) => buses.includes(b.name)).length,
  };
}

/** The changed project, or why the draft cannot be applied to the project as it is now. */
export const applyReplacement = (same: boolean, p: Project, d: ReplaceDraft, accepted?: string): Applied => applyReviewed(same, () => reviewReplacement(p, d), accepted);

/** Whether the replacement is in the project, and was not undone. */
export const isReplaced = (live: Project, d: ReplaceDraft): boolean =>
  live.devices.some((x) => x.uid === resultId(d) && x.typeId === (typeOfDraft(live, d)?.id ?? d.ids.type)) && (d.identity !== 'new' || !live.devices.some((x) => x.uid === d.old));

/** Moves a draft to another version of the same project. */
export function rebaseReplacement(p: Project, d: ReplaceDraft): { draft: ReplaceDraft; notes: string[] } {
  const used = usedIds(p);
  const notes: string[] = [];
  const renew = (id: string, kind: 'devices' | 'deviceTypes', what: string, matters: boolean) => {
    if (!used.has(id)) return id;
    const next = freshId(p, kind);
    if (matters) notes.push(`${id} was taken in the meantime. ${what} is now ${next}.`);
    return next;
  };
  const old = deviceOf(p, d);
  const type = typeOfDraft(p, d);
  const [connections, ports] = [old && connectionsOf(p, old), type && keyed(p, d)];
  const map = Object.fromEntries(Object.entries(d.map).filter(([key, to]) => {
    if (connections && !connections.some((c) => c.key === key)) {
      if (to) notes.push(`${old!.id} is no longer wired at ${key.split('|')[0]} as it was. What you chose for that connection is left out.`);
      return false;
    }
    if (!to || to === LEAVE || to === TAKE_OFF || !ports || ports.some((x) => x.key === to)) return true;
    notes.push(`${type!.name} has no port ${to} any more. Choose again what takes ${key.split('|')[0]}.`);
    return false;
  }));
  return { draft: { ...d, map, ids: { device: renew(d.ids.device, 'devices', 'The new LRU', d.identity === 'new'), type: renew(d.ids.type, 'deviceTypes', 'The new type', d.typeId === NEW_TYPE) } }, notes };
}

/** What a port or a connection does, in one line. */
export const portText = (x: PortType) => [x.protocol, x.variant, x.direction ?? 'direction not defined', hasRates(x.protocol) && !x.rates?.length ? 'rates not defined' : ''].filter(Boolean).join(', ');
export const kindOfBus = (p: Project, bus: string) => { const b = busByName(p, bus); return !b ? 'Not in this project' : carriesLevels(b) ? 'Discrete link' : carriesChannels(b) ? 'Analog link' : b.protocol; };
