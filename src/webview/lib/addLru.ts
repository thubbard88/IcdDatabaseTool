import type { Device, DeviceType, PortType, Project } from '../../core/model/types';
import { freshId, readNumber } from './addSignal';
import type { Finding } from '../../core/checks';
import { deviceNameProblem } from '../../core/deviceEdit';
import { NEW_SUBSYSTEM, subsystemId, subsystemProblem } from '../../core/editMessage';
import { editProblem, unstage, wireProblem, withStaged, type StagedEdit } from '../../core/hardware';
import { effectOf, type Effect } from './guided/review';
import { applyReviewed, statesOf, type Applied, type Confirmed as ConfirmedSteps, type Problem, type Step, type StepState } from './guided/steps';
import { delayFaults, faultSentence, isPositive } from '../../core/inputFaults';
import { parseRates, ratesProblem, ratesText, routeChanges, type RouteChange } from '../../core/interfaces';
import { busVariant, endpointsOf, gaps, type Endpoint } from '../../core/ports';
import { carriesFrames, portFits } from '../../core/protocols';
import { busByName, deviceById, devicesOn } from '../../core/routing';
import { methodChoice, methodLabel, samplingMethods } from '../../core/sampling';
import { draftId, usedIds } from '../../core/usedIds';

/**
 * The draft behind Devices, Add LRU: a new device, the hardware it is, and
 * what its ports are wired to. What the hardware can do is said of its type;
 * the wiring belongs to this one device. A type that exists is used as it is:
 * nothing here can change it, or another device of that type.
 */

export type StepId = 1 | 2 | 3 | 4;
export const STEPS: Step<StepId>[] = [{ id: 1, label: 'LRU and type' }, { id: 2, label: 'Ports' }, { id: 3, label: 'Sampling and wiring' }, { id: 4, label: 'Review' }];

export const NEW_TYPE = '+';

/** A port of a new type, as typed. */
export interface PortForm {
  /** Stays when the port gets another ID. */
  key: string;
  id: string;
  protocol: string;
  variant: string;
  direction: '' | NonNullable<PortType['direction']>;
  rates: string;
  electrical: string;
  connectorPins: string;
  capacity: string;
  resource: string;
}

export interface LruDraft {
  /** Chosen once, when the draft is started. */
  ids: { device: string; type: string };
  device: { name: string; title: string; /** Subsystem.id, or NEW_SUBSYSTEM. */ subsystem: string; newSubsystem: string; /** Used where the type gives no part number. */ hardwarePart: string };
  /** DeviceType.id, or NEW_TYPE. */
  typeId: string;
  /** The new type. */
  type: { name: string; manufacturer: string; partNumber: string; revision: string };
  ports: PortForm[];
  sampling: { rateHz: string; method: string };
  /** Bus of each port that is wired, by PortForm.key, or by PortType.id where the type exists already. */
  wires: Record<string, string>;
  /** Buses that were missing, with the wires of other devices on them. */
  staged: StagedEdit[];
}

/** The part of a draft that says which type the device is, for any workflow that asks for one. */
export type TypeForm = Pick<LruDraft, 'typeId' | 'type' | 'ports'> & { ids: { type: string } };

/** What a draft can start with. */
export interface LruStart {
  name?: string;
  typeId?: string;
}

export const newLru = (p: Project, { name = '', typeId = '' }: LruStart = {}): LruDraft => ({
  ids: { device: draftId(p, 'devices'), type: draftId(p, 'deviceTypes') },
  device: { name, title: '', subsystem: '', newSubsystem: '', hardwarePart: '' },
  typeId, type: { name: '', manufacturer: '', partNumber: '', revision: '' }, ports: [], sampling: { rateHz: '', method: '' }, wires: {}, staged: [],
});

const nextKey = (ports: PortForm[]) => `#${Math.max(0, ...ports.map((x) => Number(x.key.slice(1)))) + 1}`;
export const blankPort = (ports: PortForm[]): PortForm =>
  ({ key: nextKey(ports), id: '', protocol: '', variant: '', direction: '', rates: '', electrical: '', connectorPins: '', capacity: '', resource: '' });
/** Another port that can do the same. Its ID and pins are its own. */
export const portLike = (ports: PortForm[], x: PortForm): PortForm => ({ ...x, key: nextKey(ports), id: '', connectorPins: '' });

const formOf = (x: PortType, key: string): PortForm => ({
  key, id: x.id, protocol: x.protocol, variant: x.variant ?? '', direction: x.direction ?? '', rates: ratesText(x.rates), electrical: x.electrical ?? '', connectorPins: x.connectorPins ?? '',
  capacity: x.capacity === undefined ? '' : String(x.capacity), resource: x.resource ?? '',
});

/** A new type that starts as a copy of one that exists. That one is not touched. */
export const copyOf = (t: DeviceType): Pick<LruDraft, 'typeId' | 'type' | 'ports'> =>
  ({ typeId: NEW_TYPE, ports: t.ports.map((x, i) => formOf(x, `#${i + 1}`)), type: { name: t.name, manufacturer: t.manufacturer ?? '', partNumber: t.partNumber ?? '', revision: '' } });

/** The draft with such a copy. */
export function withCopy(d: LruDraft, t: DeviceType): LruDraft {
  const copy = copyOf(t);
  const { ports } = copy;
  return {
    ...d, ...copy,
    wires: Object.fromEntries(ports.flatMap((x) => (d.wires[x.id] ? [[x.key, d.wires[x.id]]] : []))),
  };
}

/** What is blank is left out, so that not known is stored as absent. */
const given = <T extends object>(x: T): Partial<T> => Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined && v !== '')) as Partial<T>;
const trimmed = <T extends object>(x: T): T => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])) as T;

/** Whether a rate says anything about a port: a discrete or an analog one has none. */
export const hasRates = (protocol: string) => carriesFrames({ protocol });

function portOf(form: PortForm): PortType {
  const { key: _key, id, protocol, direction, rates, capacity, ...text } = trimmed(form);
  const bps = hasRates(protocol) ? parseRates(rates) : undefined;
  const most = readNumber(capacity);
  return { id, protocol, ...given({ ...text, direction: direction || undefined, rates: bps?.length ? bps : undefined, capacity: most !== undefined && Number.isFinite(most) ? most : undefined }) };
}

/** The type the device is an installation of. Undefined while none is chosen. */
export function typeOfDraft(p: Project, d: TypeForm): DeviceType | undefined {
  if (d.typeId !== NEW_TYPE) return (p.deviceTypes ?? []).find((t) => t.id === d.typeId);
  const { name, ...rest } = trimmed(d.type);
  return { id: d.ids.type, name, ...given(rest), ports: d.ports.map(portOf) };
}

/** Its ports, with the key each is wired by. */
export const keyed = (p: Project, d: TypeForm): { key: string; port: PortType }[] =>
  (d.typeId === NEW_TYPE ? d.ports.map((x) => ({ key: x.key, port: portOf(x) })) : (typeOfDraft(p, d)?.ports ?? []).map((port) => ({ key: port.id, port })));

export const nameOfLru = (d: LruDraft) => d.device.name.trim();

/** The edits that make the device, in order. */
export function editsOf(p: Project, d: LruDraft): StagedEdit[] {
  const f = trimmed(d.device);
  const type = typeOfDraft(p, d);
  const made = f.subsystem === NEW_SUBSYSTEM ? subsystemId(p, f.newSubsystem) : undefined;
  const subsystem = made ?? f.subsystem;
  const hz = readNumber(d.sampling.rateHz);
  return [
    ...(made ? [{ kind: 'subsystem' as const, id: made, name: f.newSubsystem }] : []),
    ...(d.typeId === NEW_TYPE && type ? [{ kind: 'type' as const, type, fresh: true as const }] : []),
    { kind: 'device', id: f.name, title: f.title, typeId: type?.id ?? '', uid: d.ids.device, ...(subsystem ? { subsystemId: subsystem } : {}), ...(f.hardwarePart && !type?.partNumber ? { hardwarePart: f.hardwarePart } : {}) },
    ...(hz !== undefined || d.sampling.method ? [{ kind: 'sampling' as const, device: f.name, ...(hz === undefined ? {} : { rateHz: hz }), method: d.sampling.method }] : []),
    ...d.staged,
    ...keyed(p, d).flatMap(({ key, port }): StagedEdit[] => (d.wires[key] ? [{ kind: 'wire', device: f.name, port: port.id, bus: d.wires[key] }] : [])),
  ];
}

// ---------------------------------------------------------------------------
// Checking

export function deviceProblems(p: Project, d: LruDraft): Problem[] {
  const out: Problem[] = [];
  const add = (field: string, text: string | undefined) => void (text && out.push({ field, text }));
  const f = d.device;
  add('name', deviceNameProblem(p, f.name));
  if (!f.title.trim()) add('title', 'Say what the LRU is.');
  if (f.subsystem === NEW_SUBSYSTEM) add('newSubsystem', subsystemProblem(p, f.newSubsystem));
  else if (f.subsystem && !p.subsystems.some((s) => s.id === f.subsystem)) add('subsystem', 'That subsystem is no longer in the project. Choose another.');
  return [...out, ...typeProblemsOf(p, d)];
}

/** Why the type of a draft cannot be used. */
export function typeProblemsOf(p: Project, d: TypeForm): Problem[] {
  const out: Problem[] = [];
  const add = (field: string, text: string | undefined) => void (text && out.push({ field, text }));
  const type = typeOfDraft(p, d);
  if (!d.typeId) add('typeId', 'Choose an LRU type, or define a new one.');
  else if (!type) add('typeId', 'That LRU type is no longer in the project. Choose another.');
  else if (d.typeId === NEW_TYPE) add('type-name', type.name ? editProblem(p, { kind: 'type', type: { ...type, ports: [] } }) : 'Give the type a name.');
  return out;
}

export const portField = (key: string, field: keyof PortForm) => `port-${key}-${field}`;

export function portProblems(d: TypeForm): Problem[] {
  if (d.typeId !== NEW_TYPE) return [];
  if (!d.ports.length) return [{ field: 'add-port', text: 'List at least one port. What is not known about it can stay blank.' }];
  const seen = new Map<string, string>();
  return d.ports.flatMap((x, i): Problem[] => {
    const id = x.id.trim();
    const name = id || `Port ${i + 1}`;
    const out: Problem[] = [];
    // Ports are found by name without regard to case, so two that differ only in that would be taken for each other.
    const twin = seen.get(id.toLowerCase());
    if (!id) out.push({ field: portField(x.key, 'id'), text: `${name} needs an ID, such as CAN1.` });
    else if (twin !== undefined) out.push({ field: portField(x.key, 'id'), text: `More than one port is called ${twin}. Give each its own ID.` });
    else seen.set(id.toLowerCase(), id);
    if (!x.protocol) out.push({ field: portField(x.key, 'protocol'), text: `${name}: choose the protocol.` });
    if (hasRates(x.protocol) && !parseRates(x.rates)) out.push({ field: portField(x.key, 'rates'), text: `${name}: ${ratesProblem(x.rates)}` });
    const most = readNumber(x.capacity);
    if (most !== undefined && !(Number.isInteger(most) && most > 0)) out.push({ field: portField(x.key, 'capacity'), text: `${name}: most messages must be a whole number above zero.` });
    return out;
  });
}

export const wireField = (key: string) => `wire-${key}`;

export function wiringProblems(p: Project, d: LruDraft): Problem[] {
  const out: Problem[] = [];
  const hz = readNumber(d.sampling.rateHz);
  if (hz !== undefined && !isPositive(hz)) out.push({ field: 'rateHz', text: 'The read rate must be a number above zero. Leave it blank if it is not known.' });
  if (d.sampling.method && !samplingMethods(p).some((m) => m.id === d.sampling.method)) out.push({ field: 'method', text: 'That sampling method is no longer in the project. Choose another.' });
  const edits = editsOf(p, d);
  const keys = keyed(p, d);
  for (const { index, text } of withStaged(p, edits).problems) {
    const e = edits[index];
    const at = d.staged.indexOf(e);
    if (at >= 0) out.push({ field: `staged-${at}`, text: `A staged definition no longer fits: ${text}` });
    else if (e.kind === 'wire') out.push({ field: wireField(keys.find((x) => x.port.id === e.port)!.key), text });
  }
  return out;
}

export function problemsByStep(p: Project, d: LruDraft): Record<1 | 2 | 3, Problem[]> {
  const [one, two] = [deviceProblems(p, d), portProblems(d)];
  // Without a device, or with two ports of one name, every wire would fail for that reason and not for its own.
  return { 1: one, 2: two, 3: one.length || two.length ? [] : wiringProblems(p, d) };
}

/** What each step was decided on. */
function inputs(p: Project, d: LruDraft, step: StepId): Record<string, string> {
  const type = typeOfDraft(p, d);
  return {
    ...(step >= 2 ? { 'the LRU type': d.typeId } : {}),
    // The ports of a new type are what step 2 is for, so only those of a type that exists can change under it.
    ...(step === 2 && d.typeId !== NEW_TYPE ? { 'the ports of the type': JSON.stringify(type?.ports) } : {}),
    ...(step >= 3 ? { 'the ports': JSON.stringify(type?.ports) } : {}),
  };
}

export type Confirmed = ConfirmedSteps<StepId>;
export const confirmLru = (p: Project, d: LruDraft, step: StepId, so: Confirmed): Confirmed => ({ ...so, [step]: inputs(p, d, step) });
export const lruStates = (p: Project, d: LruDraft, so: Confirmed, problems = problemsByStep(p, d)): Record<StepId, StepState> => statesOf(STEPS, so, (step) => inputs(p, d, step), problems);

// ---------------------------------------------------------------------------
// Wiring

/** Takes a bus that was made for this LRU. Its own ports are wired as if they had been chosen here. */
export function takeBus(d: LruDraft, edits: StagedEdit[]): LruDraft {
  const own = (e: StagedEdit) => e.kind === 'wire' && e.device === nameOfLru(d);
  const keyOf = (port: string) => (d.typeId === NEW_TYPE ? d.ports.find((x) => x.id.trim() === port)?.key : port);
  const wires = Object.fromEntries(edits.flatMap((e) => { const key = e.kind === 'wire' && own(e) ? keyOf(e.port) : undefined; return key && e.kind === 'wire' ? [[key, e.bus]] : []; }));
  return { ...d, staged: [...d.staged, ...edits.filter((e) => !own(e))], wires: { ...d.wires, ...wires } };
}

/** Takes a staged definition back. A port wired to a bus that goes with it is free again. */
export function takeBack(p: Project, d: LruDraft, index: number): LruDraft {
  const own = editsOf(p, { ...d, staged: [], wires: {} });
  const staged = unstage(withStaged(p, own).project, d.staged, index);
  const gone = new Set(d.staged.flatMap((e) => (e.kind === 'bus' && !staged.includes(e) ? [e.name] : [])));
  return { ...d, staged, wires: Object.fromEntries(Object.entries(d.wires).filter(([, bus]) => !gone.has(bus))) };
}

export interface BusChoice {
  bus: string;
  /** Why the port cannot be wired to it, in full. */
  why?: string;
}

export interface PortChoice {
  key: string;
  port: PortType;
  /** Buses of a protocol the port has. */
  buses: BusChoice[];
  chosen: string;
  /** Capabilities nobody has defined, that the chosen bus or any other rests on. */
  open: string[];
}

const endOf = (p: Project, device: string, port: string): Endpoint | undefined => {
  const d = deviceById(p, device);
  return d && endpointsOf(p, d).find((e) => e.portId === port);
};

/** Every port, with the buses it could be on, each judged with the other wires of the draft in place. */
export function portChoices(p: Project, d: LruDraft): PortChoice[] {
  const edits = editsOf(p, d);
  const device = nameOfLru(d);
  return keyed(p, d).map(({ key, port }) => {
    const { project } = withStaged(p, edits.filter((e) => !(e.kind === 'wire' && e.port === port.id)));
    const end = endOf(project, device, port.id);
    const chosen = d.wires[key] ?? '';
    const buses = !end || !hasRates(port.protocol) ? [] : project.buses.filter((b) => carriesFrames(b) && portFits(b.protocol, port)).map((b): BusChoice => {
      const why = wireProblem(project, end, b.name);
      return { bus: b.name, ...(why ? { why } : {}) };
    });
    return { key, port, buses, chosen, open: end ? gaps(end, busVariant(busByName(project, chosen))) : [] };
  });
}

// ---------------------------------------------------------------------------
// Review

export interface ReviewedPort {
  port: PortType;
  bus?: string;
  open: string[];
}

export interface LruReview extends Effect<StepId> {
  candidate: Project;
  blocking: { step: StepId; problem: Problem }[];
  device?: Device;
  type?: DeviceType;
  /** Other devices of the type. Nothing about them changes. */
  others: string[];
  ports: ReviewedPort[];
  /** Buses that a port is wired to, and who is on them already. */
  buses: { bus: string; with: string[]; ports: string[]; /** Devices that this draft wires to it too. */ also: string[] }[];
  routes: RouteChange[];
}

const STEP_OF: Record<string, StepId> = { interface: 3, transmitters: 3, 'lone-device': 3 };

export function reviewLru(p: Project, d: LruDraft): LruReview {
  const problems = problemsByStep(p, d);
  const candidate = withStaged(p, editsOf(p, d)).project;
  const device = candidate.devices.find((x) => x.uid === d.ids.device);
  const type = typeOfDraft(p, d);
  const ends = device ? endpointsOf(candidate, device) : [];
  const wired = [...new Set(ends.flatMap((e) => (e.bus ? [e.bus] : [])))];
  return {
    ...effectOf(p, candidate, (f: Finding) => (device && f.devices.includes(device.id) ? STEP_OF[f.rule] : undefined)), candidate, device, type,
    blocking: ([1, 2, 3] as const).flatMap((step) => problems[step].map((problem) => ({ step, problem }))),
    others: p.devices.filter((x) => x.typeId === type?.id).map((x) => x.id),
    ports: ends.flatMap((e) => (e.type ? [{ port: e.type, ...(e.bus ? { bus: e.bus } : {}), open: gaps(e, busVariant(busByName(candidate, e.bus))) }] : [])),
    buses: wired.map((bus) => ({ bus, with: devicesOn(p, bus).map((x) => x.id), ports: ends.filter((e) => e.bus === bus).map((e) => e.name), also: devicesOn(candidate, bus).filter((x) => x !== device && !devicesOn(p, bus).some((y) => y.id === x.id)).map((x) => x.id) })),
    routes: routeChanges(p, candidate),
  };
}

/** What the timing of this LRU rests on, in words. One that is not known says so. */
export function timingInputs(p: Project, d: LruDraft): { label: string; value: string; known: boolean }[] {
  const hz = readNumber(d.sampling.rateHz);
  const device = { sampling: { method: d.sampling.method } } as Device;
  const rated = isPositive(hz);
  const choice = methodChoice(p, device);
  const [bad] = choice.method ? delayFaults(choice.method) : [];
  return [
    { label: 'Reads its inputs at', value: rated ? `${hz} Hz` : 'Not known', known: rated },
    { label: 'Sampling method', value: bad ? `${methodLabel(choice)}. ${faultSentence(bad)}` : d.sampling.method ? methodLabel(choice) : `Not chosen. ${methodLabel(methodChoice(p, undefined))}, is used`, known: !!d.sampling.method && !bad },
  ];
}

/** The changed project, or why the draft cannot be applied to the project as it is now. */
export const applyLru = (same: boolean, p: Project, d: LruDraft, accepted?: string): Applied => applyReviewed(same, () => reviewLru(p, d), accepted);

/** Moves a draft to another version of the same project. An ID given to someone else in the meantime is replaced by a new one. */
export function rebaseLru(p: Project, d: LruDraft): { draft: LruDraft; notes: string[] } {
  const used = usedIds(p);
  const notes: string[] = [];
  const renew = (id: string, kind: 'devices' | 'deviceTypes', what: string, matters: boolean) => {
    if (!used.has(id)) return id;
    const next = freshId(p, kind);
    if (matters) notes.push(`${id} was taken in the meantime. ${what} is now ${next}.`);
    return next;
  };
  const type = d.typeId === NEW_TYPE ? undefined : typeOfDraft(p, d);
  const wires = Object.fromEntries(Object.entries(d.wires).filter(([port, bus]) => {
    if (!type || type.ports.some((x) => x.id === port)) return true;
    notes.push(`${type.name} has no port ${port} any more. It was to be wired to ${bus}, which is left out.`);
    return false;
  }));
  return { draft: { ...d, wires, ids: { device: renew(d.ids.device, 'devices', 'The LRU', true), type: renew(d.ids.type, 'deviceTypes', 'The new type', d.typeId === NEW_TYPE) } }, notes };
}
