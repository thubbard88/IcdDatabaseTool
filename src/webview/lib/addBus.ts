import type { Bus, Device, PortType, Project } from '../../core/model/types';
import { freshId } from './addSignal';
import { busNameProblem, isBusProtocol, suggestBusName } from '../../core/busEdit';
import { isNotSet } from '../../core/busTypes';
import type { Finding } from '../../core/checks';
import { NOT_SET, portKey, unstage, wireProblem, withStaged, type StagedEdit } from '../../core/hardware';
import { effectOf, type Effect } from './guided/review';
import { applyReviewed, statesOf, type Applied, type Confirmed, type Problem, type Step, type StepState } from './guided/steps';
import { rateSetting } from '../../core/interfaces';
import { newPortOf } from '../../core/newPort';
import { busVariant, directionOf, endpointsOf, gaps, portLabel, receives, sends, typeOf, type Endpoint } from '../../core/ports';
import { busProtocols, defaultsOf, delayRule, notAssessed, payloadLimit, portFits, singleTransmitter, valueOf, withBusTypes } from '../../core/protocols';
import { busByName, deviceById, list } from '../../core/routing';
import { offersOn, withMessages, type Offer } from '../../core/unsent';
import { draftId, usedIds } from '../../core/usedIds';
import { typedProblem } from '../../core/typedSetting';

/**
 * The draft behind Buses, Add bus: a new bus with its settings,
 * and the free ports that are wired to it. A port in use is never moved, and a
 * port that does not exist is never made up.
 */

export type StepId = 1 | 2 | 3 | 4;
export const STEPS: Step<StepId>[] = [{ id: 1, label: 'Protocol and settings' }, { id: 2, label: 'Ports' }, { id: 3, label: 'Connectivity' }, { id: 4, label: 'Review' }];

export interface Wire {
  device: string;
  /** See `portKey`. */
  port: string;
}

export interface BusDraft {
  /** Bus.id, chosen once when the draft is started. */
  id: string;
  name: string;
  /** Somebody typed the name, so it does not follow the protocol. */
  named: boolean;
  protocol: string;
  /** Text by label. Blank means not known. */
  settings: Record<string, string>;
  wires: Wire[];
  /** Hardware that was missing. */
  staged: StagedEdit[];
  /** Messages of described ports that are not to be put on the bus, by `Offer.key`. All others are. */
  leftOff?: string[];
}

/** What a draft can start with, for a caller that knows what the bus is for. */
export interface BusStart {
  protocol?: string;
  bitRate?: number;
  variant?: string;
  /** Ports that are proposed. They can be left out again. */
  wires?: Wire[];
}

const usual = (protocol: string) => valueOf(defaultsOf(protocol));
export const usualSettings = (protocol: string): Record<string, string> => Object.fromEntries((usual(protocol)?.settings ?? []).map((s) => [s.label, isNotSet(s.initial) ? '' : s.initial]));

export function newBus(p: Project, { protocol: wanted, bitRate, variant, wires = [] }: BusStart = {}): BusDraft {
  const fits = wanted !== undefined && isBusProtocol(wanted);
  const protocol = fits ? wanted : busProtocols()[0];
  const settings = usualSettings(protocol);
  const rate = usual(protocol)?.rateLabel;
  if (fits && rate && bitRate) settings[rate] = rateSetting(protocol, bitRate);
  if (fits && variant && 'Variant' in settings) settings.Variant = variant;
  return { id: draftId(p, 'buses'), name: suggestBusName(p, protocol), named: false, protocol, settings, wires, staged: [] };
}

/** Another protocol has its own settings. The ports chosen stay, and one that does not fit is said so. */
export const withProtocol = (p: Project, d: BusDraft, protocol: string): BusDraft => ({ ...d, protocol, settings: usualSettings(protocol), ...(d.named ? {} : { name: suggestBusName(p, protocol) }) });

export const nameOfBus = (d: BusDraft) => d.name.trim();
export const sameWire = (a: Wire, b: Wire) => a.device === b.device && a.port === b.port;
export const busEdit = (d: BusDraft): StagedEdit => ({ kind: 'bus', name: nameOfBus(d), protocol: d.protocol, uid: d.id, settings: Object.fromEntries(Object.entries(d.settings).map(([k, v]) => [k, isNotSet(v) ? NOT_SET : v.trim()])) });
const wireEdit = (d: BusDraft, w: Wire): StagedEdit => ({ kind: 'wire', ...w, bus: nameOfBus(d) });

/** The edits that make the bus and its connections, in order. The wires among them say which ports are on it. */
export const editsOf = (d: BusDraft): StagedEdit[] => [...d.staged, busEdit(d), ...d.wires.map((w) => wireEdit(d, w))];
/** The project with the hardware the draft has staged, but without the bus. */
export const hardwareOf = (p: Project, d: BusDraft): Project => withStaged(p, d.staged).project;

// ---------------------------------------------------------------------------
// Checking

export const settingField = (label: string) => `setting-${label}`;
export const wireField = (w: Wire) => `wire-${w.device}-${w.port}`;

export function settingProblems(p: Project, d: BusDraft): Problem[] {
  return withBusTypes(p.busTypes, () => {
    const name = busNameProblem(p, d.name);
    const out: Problem[] = name ? [{ field: 'name', text: name }] : [];
    if (!isBusProtocol(d.protocol)) return [...out, { field: 'protocol', text: `${d.protocol} is not a protocol a bus can be made with here. Choose another.` }];
    const bus = { name: nameOfBus(d), protocol: d.protocol, settings: Object.entries(d.settings) };
    for (const [label, text] of Object.entries(d.settings)) {
      const why = isNotSet(text) ? undefined : typedProblem(bus, label, text);
      if (why) out.push({ field: settingField(label), text: `${label}: ${why}` });
    }
    return out;
  });
}

export function wireProblems(p: Project, d: BusDraft): Problem[] {
  const edits = editsOf(d);
  return withStaged(p, edits).problems.flatMap(({ index, text }): Problem[] => {
    const e = edits[index];
    if (index < d.staged.length) return [{ field: `staged-${index}`, text: `A staged definition no longer fits: ${text}` }];
    return e.kind === 'wire' ? [{ field: wireField(e), text }] : [];
  });
}

export function problemsByStep(p: Project, d: BusDraft): Record<1 | 2 | 3, Problem[]> {
  const one = settingProblems(p, d);
  // Without a bus every wire would fail for that reason, and not for its own.
  return { 1: one, 2: one.length ? [] : wireProblems(p, d), 3: [] };
}

function inputs(d: BusDraft, step: StepId): Record<string, string> {
  return {
    ...(step >= 2 ? { 'the protocol': d.protocol, 'the settings': JSON.stringify(d.settings) } : {}),
    ...(step >= 3 ? { 'the connections': JSON.stringify([d.wires, d.staged]) } : {}),
  };
}
export const confirmBus = (_p: Project, d: BusDraft, step: StepId, so: Confirmed<StepId>): Confirmed<StepId> => ({ ...so, [step]: inputs(d, step) });
export const busStates = (p: Project, d: BusDraft, so: Confirmed<StepId>, problems = problemsByStep(p, d)): Record<StepId, StepState> => statesOf(STEPS, so, (step) => inputs(d, step), problems);

// ---------------------------------------------------------------------------
// Ports

export interface PortOption {
  end: Endpoint;
  wire: Wire;
  chosen: boolean;
  /** Why it cannot be wired to this bus. */
  why?: string;
  /** Capabilities nobody has defined. The connection then rests on something not confirmed. */
  open: string[];
}

export interface DeviceOption {
  device: Device;
  /** Ports that are chosen or can be. */
  ports: PortOption[];
  /** Ports that cannot be. */
  ruledOut: PortOption[];
  /** Why nothing is known about other ports. */
  unknown?: string;
}

/** Every device with its ports, each judged with the bus and the other connections in place. */
export function deviceOptions(p: Project, d: BusDraft): DeviceOption[] {
  return withBusTypes(p.busTypes, () => {
    const edits = editsOf(d);
    const { project, problems } = withStaged(p, edits);
    const failed = new Map(problems.flatMap(({ index, text }) => { const e = edits[index]; return e.kind === 'wire' && index > d.staged.length ? [[wireField(e), text] as const] : []; }));
    const chosen = new Set(d.wires.map(wireField));
    const bus = nameOfBus(d);
    const variant = busVariant(busByName(project, bus));
    return project.devices.map((device): DeviceOption => {
      const all = endpointsOf(project, device).map((end): PortOption => {
        const wire = { device: device.id, port: portKey(end) };
        const on = chosen.has(wireField(wire));
        const why = on ? failed.get(wireField(wire)) : wireProblem(project, end, bus);
        return { end, wire, chosen: on, ...(why ? { why } : {}), open: gaps(end, variant) };
      });
      const type = typeOf(project, device);
      const unknown = !type ? `${device.id} has no LRU type, so which other ports it has is not known.` : type.ports.length ? undefined : `${type.name}, the LRU type of ${device.id}, lists no ports.`;
      return { device, ports: all.filter((x) => x.chosen || !x.why), ruledOut: all.filter((x) => !x.chosen && x.why), ...(unknown ? { unknown } : {}) };
    });
  });
}

/**
 * Why the ports of a device cannot be changed in this draft. `seen` is the project without what a calling draft has
 * staged: hardware that is still being defined there is changed there, so that the two do not disagree.
 */
export function definedElsewhere(base: Project, seen: Project, device: Device): string | undefined {
  const waiting = base.devices.filter((x) => !deviceById(seen, x.id));
  if (waiting.some((x) => x.id === device.id)) return `${device.id} is being defined in the draft this bus is for. Change its ports there.`;
  const twin = device.typeId === undefined ? undefined : waiting.find((x) => x.typeId === device.typeId);
  return twin && `${twin.id}, which is being defined in the draft this bus is for, is the same LRU type. Finish that first.`;
}

/** Takes wires away whose port is no longer there, and says which. */
function withoutLost(p: Project, d: BusDraft): { draft: BusDraft; lost: Wire[] } {
  const hardware = hardwareOf(p, d);
  const there = (w: Wire) => { const x = deviceById(hardware, w.device); return !!x && endpointsOf(hardware, x).some((e) => portKey(e) === w.port); };
  const lost = d.wires.filter((w) => !there(w));
  return { draft: lost.length ? { ...d, wires: d.wires.filter(there) } : d, lost };
}
/** Takes a staged definition back, and with it the connections that rest on it. */
export const takeBack = (p: Project, d: BusDraft, index: number): BusDraft => withoutLost(p, { ...d, staged: unstage(p, d.staged, index) }).draft;

export type NewPort = Extract<StagedEdit, { kind: 'port' }>;
export interface AddedPort { edit: NewPort; device: string; /** Why it cannot be made as it is. */ problem?: string }
/** The ports that the draft adds to hardware, each at the LRU that it was asked for. */
export function addedPorts(p: Project, d: BusDraft): AddedPort[] {
  const { problems } = withStaged(p, d.staged);
  return d.staged.flatMap((edit, i) => {
    if (edit.kind !== 'port' || !edit.forBus) return [];
    const problem = problems.find((x) => x.index === i)?.text;
    return [{ edit, device: edit.forBus.devices[0], ...(problem ? { problem } : {}) }];
  });
}
/** Gives an LRU a port for the bus, filled in from that, and wires it. On a bus with one transmitter it receives once somebody sends. */
export function withNewPort(p: Project, d: BusDraft, device: string): BusDraft {
  const { project, bus, ends } = connected(p, d, false);
  const made = bus && newPortOf(project, device, bus, !singleTransmitter(bus.protocol) ? 'Bidirectional' : ends.some((e) => directionOf(e) === 'Transmit') ? 'Receive' : 'Transmit');
  if (!made) return d;
  return { ...d, staged: [...d.staged, { kind: 'port', ...made, forBus: { id: d.id, devices: [device] } }], wires: [...d.wires, { device, port: made.port.id }] };
}
/** Changes a port that the draft adds, and with its name the wires of every LRU of that hardware. */
export function changePort(p: Project, d: BusDraft, edit: NewPort, part: Partial<PortType>): BusDraft {
  const port = { ...edit.port, ...part };
  const mine = new Set(hardwareOf(p, d).devices.filter((x) => x.typeId === edit.typeId).map((x) => x.id));
  return { ...d, staged: d.staged.map((e) => (e === edit ? { ...edit, port } : e)), wires: d.wires.map((w) => (w.port === edit.port.id && mine.has(w.device) ? { ...w, port: port.id } : w)) };
}

/** Takes what another workflow made for this one. A port that it wired to this bus is one of its connections. */
export function takeMade(d: BusDraft, edits: StagedEdit[]): BusDraft {
  const mine = (e: StagedEdit): e is Extract<StagedEdit, { kind: 'wire' }> => e.kind === 'wire' && e.bus === nameOfBus(d);
  const wires = edits.filter(mine).map(({ device, port }): Wire => ({ device, port }));
  return { ...d, staged: [...d.staged, ...edits.filter((e) => !mine(e))], wires: [...d.wires, ...wires.filter((w) => !d.wires.some((x) => sameWire(x, w)))] };
}

// ---------------------------------------------------------------------------
// What it comes to

export interface Connected {
  project: Project;
  bus?: Bus;
  ends: Endpoint[];
  /** What the described ports of the draft can send on it. */
  offers: Offer[];
}
/**
 * The project with the bus, the ports on it, and on it what those ports are described to send. `send` is off where the
 * bus is made for another draft, which takes the bus and its wires only.
 */
export function connected(p: Project, d: BusDraft, send = true): Connected {
  const wired = withStaged(p, editsOf(d)).project;
  const name = nameOfBus(d);
  const offers = send && busByName(wired, name) ? offersOn(wired, name, d.wires) : [];
  const project = offers.length ? withMessages(wired, name, d.wires, d.leftOff) : wired;
  const bus = project.buses.find((b) => b.id === d.id) ?? busByName(project, name);
  return { project, bus, offers, ends: bus ? project.devices.flatMap((x) => endpointsOf(project, x)).filter((e) => e.bus === bus.name) : [] };
}

/** What keeps the bus from passing anything as it is wired. */
export function looseEnds({ bus, ends }: Connected): string[] {
  if (!bus) return [];
  const n = new Set(ends.map((e) => e.device)).size;
  if (n < 2) return [n ? `Only ${ends[0].device} is connected. A link needs at least two LRUs.` : 'Nothing is connected. A link needs at least two LRUs.'];
  const silent = ends.filter((e) => directionOf(e) === undefined).map(portLabel);
  return [
    ...(ends.some(sends) ? [] : ['Every connected port can only receive, so nothing can be sent.']),
    ...(ends.some(receives) ? [] : ['Every connected port can only transmit, so nothing is received.']),
    ...(silent.length ? [`Whether ${list(silent)} ${silent.length === 1 ? 'sends or receives' : 'send or receive'} is not defined.`] : []),
  ];
}

/** Free ports of the bus's protocol that stay as they are. */
export const freePorts = (p: Project, d: BusDraft): string[] => {
  const { project } = connected(p, d);
  return withBusTypes(p.busTypes, () => project.devices.flatMap((x) => endpointsOf(project, x)).filter((e) => !e.bus && e.type && portFits(d.protocol, e.type)).map(portLabel));
};

/** What the workbench cannot work out for the bus as it is, and why. A new bus has no traffic, so its capacity is never among what is known. */
export function unavailable({ project, bus, ends }: Connected): { what: string; why: string }[] {
  if (!bus) return [];
  return withBusTypes(project.busTypes, () => {
    const out: { what: string; why: string }[] = [];
    const settings = notAssessed(bus);
    const order = delayRule(bus.protocol);
    const why = (more: string) => (settings ? `${settings}. ${more}` : more);
    const carries = project.realizations.some((r) => r.bus === bus.name);
    if (!carries) out.push({ what: 'Bus load', why: why('No message is assigned to it yet, so whether its capacity is enough is not known.') });
    if (bus.loadLimitPct === undefined) out.push({ what: 'Load limit', why: 'None is set, so a load is not judged until it is over 100%.' });
    if (!carries) out.push({ what: 'Message delay', why: why(order.status !== 'known' ? order.reason : order.value.kind === 'unknown' ? order.value.reason(bus) : 'No message is assigned to it yet.') });
    const most = payloadLimit(bus);
    if (most.status === 'unassessed') out.push({ what: 'Largest payload', why: most.reason });
    const unread = [...new Set(ends.filter(receives).map((e) => e.device))].filter((id) => !deviceById(project, id)?.sampling?.rateHz);
    if (unread.length) out.push({ what: `Delay at ${list(unread)}`, why: `How often ${unread.length === 1 ? 'it reads its' : 'they read their'} inputs is not known.` });
    for (const e of ends) { const open = gaps(e, busVariant(bus)); if (open.length) out.push({ what: `Whether ${portLabel(e)} fits`, why: `Not defined: ${list(open)}.` }); }
    return out;
  });
}

export interface BusReview extends Effect<StepId>, Connected {
  candidate: Project;
  blocking: { step: StepId; problem: Problem }[];
}

const STEP_OF: Record<string, StepId> = { interface: 2, transmitters: 2, 'lone-device': 2 };

export function reviewBus(p: Project, d: BusDraft, send = true): BusReview {
  const problems = problemsByStep(p, d);
  const got = connected(p, d, send);
  const own = new Set(d.wires.map((w) => w.device));
  const stepOf = (f: Finding) => (f.item === got.bus?.name ? STEP_OF[f.rule] ?? 1 : f.devices.some((x) => own.has(x)) ? STEP_OF[f.rule] : undefined);
  return { ...effectOf(p, got.project, stepOf), ...got, candidate: got.project, blocking: ([1, 2, 3] as const).flatMap((step) => problems[step].map((problem) => ({ step, problem }))) };
}

/** The changed project, or why the draft cannot be applied to the project as it is now. */
export const applyBus = (same: boolean, p: Project, d: BusDraft, accepted?: string, send = true): Applied => applyReviewed(same, () => reviewBus(p, d, send), accepted);

/** Moves a draft to another version of the same project. */
export function rebaseBus(p: Project, d: BusDraft): { draft: BusDraft; notes: string[] } {
  const notes: string[] = [];
  let id = d.id;
  if (usedIds(p).has(id)) {
    id = freshId(p, 'buses');
    notes.push(`${d.id} was taken in the meantime. The bus is now ${id}.`);
  }
  let { name } = d;
  if (!d.named && busNameProblem(p, name)) {
    name = suggestBusName(p, d.protocol);
    notes.push(`The name ${d.name} was taken in the meantime. The bus is now called ${name}.`);
  }
  const { draft, lost } = withoutLost(p, { ...d, id, name });
  if (lost.length) notes.push(`${list(lost.map((w) => `${w.device} ${w.port}`))} ${lost.length === 1 ? 'is' : 'are'} no longer in the project, and left out.`);
  return { draft, notes };
}
