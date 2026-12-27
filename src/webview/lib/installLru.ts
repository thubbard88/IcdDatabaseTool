import { keptDesign } from '../../core/stored/records';
import { busEdit, newBus, type BusDraft } from './addBus';
import { suggestBusName } from '../../core/busEdit';
import { editRecords } from '../../core/editRecords';
import type { Bus, Device, DeviceType, Frame, PortType, Project } from '../../core/model/types';
import type { Finding } from '../../core/checks';
import { deviceNameProblem, freePlace } from '../../core/deviceEdit';
import { addressProblem, addressTwins, frameAddress, parseAddress } from '../../core/frames';
import { unstage, wireProblem, withStaged, type InputAt, type StagedEdit } from '../../core/hardware';
import { asBus, encodingProtocols } from '../../core/eligibility';
import { wirePort } from '../../core/interfaces';
import { busProtocols, defaultsOf, valueOf } from '../../core/protocols';
import { newPortOf } from '../../core/newPort';
import { effectOf, type Effect } from './guided/review';
import { applyReviewed, statesOf, type Applied, type Confirmed as ConfirmedSteps, type Problem, type Step, type StepState } from './guided/steps';
import { inputIsTaken } from '../../core/instances/decisions';
import { install, publishOutput, setValue, transmit, wire } from '../../core/instances/installations';
import { subscribe } from '../../core/instances/subscriptions';
import type { DefinitionRevision, Edited, Encoding, InstanceDesign, InterfaceInput, InterfaceOutput, InterfaceRevision, NewId, Note } from '../../core/instances/types';
import { permits } from '../../core/instances/inputPorts';
import { definitionRevision, deviceName, inputsOf, interfaceRevision, messageLabel } from '../../core/instances/values';
import { endpointsOf, transmittersOn } from '../../core/ports';
import { setStrapped, sharesName, sourceLabel } from '../../core/instances/installed';
import { arrivalAt, sourceText, triedOut, wiresFor, type Arrival, type WireOffer } from '../../core/routeCause';
import { addressWords, carriesFrames, portFits } from '../../core/protocols';
import { list } from '../../core/routing';
import { draftId, usedIds } from '../../core/usedIds';
import { withoutUnavailable } from '../../core/subscribeGuard';
import { acceptsDefinition, acceptsMessage, lookupOf } from '../../core/expected/source';
import { permitted } from '../../core/installPermit';
import { typedProblem } from '../../core/typedSetting';

/**
 * The draft behind "Install from an interface": one or more LRUs of one kind. The interface says what each sends and
 * needs. What differs from one to the next is asked: its name, its channel, its wiring, its sources and who reads it.
 * Devices and buses are held by ID, as in the records that this makes.
 */

export type StepId = 1 | 2 | 3 | 4;
export const STEPS: Step<StepId>[] = [{ id: 1, label: 'Description and LRUs' }, { id: 2, label: 'Wiring' }, { id: 3, label: 'Sends and reads' }, { id: 4, label: 'Review' }];

/** What one LRU does with one output. */
export interface SendForm {
  /** An optional output is sent only when this is set. */
  on?: boolean;
  /** PortType.id of each port it is sent through. Not given: every wired port that has a packing for its bus. One for each bus in any case. */
  ports?: string[];
  /** By PortType.id. Not given: the first that the interface offers for the protocol of the bus. */
  encodings?: Record<string, string>;
  /** Address set for this LRU, by `addressKey`. Blank is that of the definition. */
  addresses: Record<string, string>;
  /** Who reads it: a device, and its input where it has an interface. See `readerKey`. */
  readers: string[];
}
export interface LruForm {
  /** Permanent ID the device will get. */
  id: string;
  name: string;
  title: string;
  channel: string;
  /** Bus.id by PortType.id. */
  wires: Record<string, string>;
  /** By InterfaceOutput.id. */
  sends: Record<string, SendForm>;
  /** What each input reads, by InterfaceInput.id: a message, or an output of an LRU of this draft. See `ownSource`. */
  sources: Record<string, string>;
  /** The ID that it is strapped to, by InterfaceInput.id. */
  strapped?: Record<string, string>;
}
export interface InstallDraft {
  /** InterfaceRevision.id */
  revision: string;
  /** DeviceType.id */
  typeId: string;
  subsystem: string;
  /** Name of the redundancy group, or '' for none. */
  group: string;
  lrus: LruForm[];
  /**
   * Free ports of LRUs that are there, to be wired along with it: Bus.id by `wireKey`, or `!` and the Bus.id where it
   * was said not to. A receiver gets a free port without being said here. See `alsoWired`.
   */
  also?: Record<string, string>;
  /** Buses and ports that did not exist, made with the LRUs. */
  staged?: StagedEdit[];
  /** Outputs, by InterfaceOutput.id, whose address the description is to let each LRU set. See `permitted`. */
  permit?: string[];
}
export interface InstallStart {
  revision?: string;
  name?: string;
  title?: string;
}

export const addressKey = (port: string, frame: string) => `${port} ${frame}`;
export const readerKey = (device: string, input?: string) => (input === undefined ? device : `${device} ${input}`);
export const ownSource = (lru: string, output: string) => `${lru} ${output}`;
const NO_SEND: SendForm = { addresses: {}, readers: [] };
export const sendOf = (x: LruForm, output: string): SendForm => x.sends[output] ?? NO_SEND;
export const nameOf = (x: LruForm, i: number) => x.name.trim() || `LRU ${i + 1}`;

/** Interface revisions that an LRU can be installed from, newest of each first. */
export const installable = (d: InstanceDesign): InterfaceRevision[] => d.interfaces.flatMap((x) => [...x.revisions].reverse().filter((r) => r.typeIds.some((id) => d.deviceTypes?.some((t) => t.id === id))));
/** The interfaces there are for one type of hardware, each by its newest revision. */
export const interfacesOf = (p: Project, typeId: string): InterfaceRevision[] => {
  if (!p.records?.interfaces.length) return [];
  const d = keptDesign(p);
  const fit = installable(d).filter((r) => r.typeIds.includes(typeId));
  return d.interfaces.flatMap((x) => fit.find((r) => x.revisions.includes(r)) ?? []);
};
export const canInstall = (p: Project): boolean => !!p.records?.interfaces.length && installable(keptDesign(p)).length > 0;

const blank = (p: Project, part: Partial<LruForm> = {}): LruForm => ({ id: draftId(p, 'devices'), name: '', title: '', channel: '', wires: {}, sends: {}, sources: {}, ...part });
/** Another one like the last. Its name, channel, wiring, sources and readers are its own. */
export const another = (p: Project, d: InstallDraft): InstallDraft => onlyBuses(p, { ...d, lrus: [...d.lrus, blank(p, { title: d.lrus.at(-1)?.title ?? '' })] }, d.lrus.length);

/** Puts each port that the interface uses on its bus where only one fits. Two ports of an LRU are not put on the same one. LRUs before `from` stay as they are. */
function onlyBuses(p: Project, x: InstallDraft, from = 0): InstallDraft {
  let next = x;
  x.lrus.forEach(({ id }, i) => {
    if (i < from) return;
    const at = lookUp(p, next);
    for (const { port } of wiringOf(at, next, next.lrus[i]).filter((w) => w.sends.length || w.reads.length)) {
      const lru = next.lrus[i];
      const fit = wiringOf(at, next, lru).find((w) => w.port.id === port.id)!.buses.filter((b) => !b.why);
      if (fit.length !== 1 || lru.wires[port.id] || Object.values(lru.wires).includes(fit[0].bus.id)) continue;
      next = { ...next, lrus: next.lrus.map((l) => (l.id === id ? { ...l, wires: { ...l.wires, [port.id]: fit[0].bus.id } } : l)) };
    }
  });
  return next;
}
/** The draft on other hardware. That has other ports, so what was wired is not carried over. What the LRU is follows it, unless somebody typed that. */
export function withHardware(p: Project, d: InstallDraft, typeId: string): InstallDraft {
  const name = (id: string) => p.deviceTypes?.find((t) => t.id === id)?.name ?? '';
  return onlyBuses(p, { ...d, typeId, lrus: d.lrus.map((l) => ({ ...l, title: !l.title.trim() || l.title === name(d.typeId) ? name(typeId) : l.title, wires: {}, sends: {} })) });
}

/** The draft with an interface, and its hardware where there is only one. What was said of outputs and inputs belongs to the one before. */
export function withInterface(p: Project, d: InstallDraft, revision: string): InstallDraft {
  const types = hardwareOf(p, revision);
  const typeId = types.some((t) => t.id === d.typeId) ? d.typeId : types.length === 1 ? types[0].id : '';
  const { permit: _of, ...rest } = d;
  const next = { ...rest, revision, lrus: d.lrus.map((x) => ({ ...x, sends: {}, sources: {} })) };
  return typeId === d.typeId ? next : withHardware(p, next, typeId);
}
export function newInstall(p: Project, { revision, name = '', title = '' }: InstallStart = {}): InstallDraft {
  const all = installable(keptDesign(p));
  const d: InstallDraft = { revision: '', typeId: '', subsystem: '', group: '', lrus: [blank(p, { name, title })] };
  const start = revision ?? (all.length === 1 ? all[0].id : undefined);
  return start ? withInterface(p, d, start) : d;
}

export const hardwareOf = (p: Project, revision: string): DeviceType[] => {
  const r = interfaceRevision(keptDesign(p), revision);
  return (p.deviceTypes ?? []).filter((t) => r?.typeIds.includes(t.id));
};

/** The draft with what it names looked up. */
export interface Setup {
  p: Project;
  d: InstanceDesign;
  own?: InterfaceRevision;
  type?: DeviceType;
  bus: (id: string | undefined) => Bus | undefined;
}
export function lookUp(base: Project, x: InstallDraft): Setup {
  const { p, revision } = readyFor(base, x);
  const d = keptDesign(p);
  return { p, d, own: interfaceRevision(d, revision), type: p.deviceTypes?.find((t) => t.id === x.typeId), bus: (id) => p.buses.find((b) => b.id === id) };
}

// ---------------------------------------------------------------------------
// What the draft makes on the way

/** The LRUs that are chosen to read something. */
const receiversOf = (x: InstallDraft): string[] => [...new Set(x.lrus.flatMap((l) => Object.values(l.sends).flatMap((s) => s.readers.map((r) => r.split(' ')[0]))))];
/** What is staged and still used: a new bus that no port was left on is not made, nor a new port for one, or for LRUs of which none reads any more. */
export const stagedEdits = (x: InstallDraft): StagedEdit[] => {
  const used = new Set(x.lrus.flatMap((l) => Object.values(l.wires)));
  const reads = new Set(receiversOf(x));
  return (x.staged ?? []).filter((e) => (e.kind === 'bus' ? used.has(e.uid!) : e.kind !== 'port' || !e.forBus || (used.has(e.forBus.id) && e.forBus.devices.some((id) => reads.has(id)))));
};

/** A port added to a type is given to the receivers of the draft that are of that type, so that it can be wired. Other LRUs of the type stay as they are. */
function withAddedPorts(before: Project, after: Project, receivers: string[]): Project {
  const added = new Map((after.deviceTypes ?? []).flatMap((t) => {
    const was = before.deviceTypes?.find((y) => y.id === t.id);
    const ports = was ? t.ports.filter((q) => !was.ports.some((y) => y.id === q.id)) : [];
    return ports.length ? [[t.id, ports] as const] : [];
  }));
  if (!added.size) return after;
  return { ...after, devices: after.devices.map((d) => {
    if (!receivers.includes(d.uid ?? d.id)) return d;
    const more = (added.get(d.typeId ?? '') ?? []).filter((t) => !d.ports.some((q) => q.portId === t.id));
    return more.length ? { ...d, ports: [...d.ports, ...more.map((t) => ({ name: t.id, portId: t.id, bus: '' }))] } : d;
  }) };
}

/** The project with what the draft has staged. */
export function stagedOn(p: Project, x: InstallDraft): Project {
  const edits = stagedEdits(x);
  if (!edits.length) return p;
  const receivers = receiversOf(x);
  return triedOut(p, `staged ${JSON.stringify([edits, receivers])}`, () => withAddedPorts(p, withStaged(p, edits).project, receivers));
}

/** The same with what the description is to permit, and the revision that the LRUs are installed from. */
function readyFor(base: Project, x: InstallDraft): { p: Project; revision: string } {
  const p = stagedOn(base, x);
  if (!x.permit?.length) return { p, revision: x.revision };
  const project = triedOut(p, JSON.stringify(['permit', x.revision, x.permit]), () => permitted(p, keptDesign(p), x.revision, x.permit!));
  const before = new Set(p.records?.interfaces.flatMap((i) => i.revisions).map((r) => r.id));
  return { p: project, revision: project.records?.interfaces.flatMap((i) => i.revisions).find((r) => !before.has(r.id))?.id ?? x.revision };
}
export const withPermit = (x: InstallDraft, output: string, on: boolean): InstallDraft => {
  const { permit = [], ...rest } = x;
  const left = on ? [...new Set([...permit, output])] : permit.filter((id) => id !== output);
  return left.length ? { ...rest, permit: left } : rest;
};
/** The draft as it is once it was applied: what it had to make is there. */
export const afterInstall = (p: Project, x: InstallDraft): InstallDraft => {
  const { permit: _made, ...rest } = x;
  return { ...rest, revision: p.devices.find((d) => x.lrus.some((l) => l.id === d.uid))?.interfaceRevision ?? x.revision };
};

/** The protocol of a bus made for this port, where one can be made. */
export function busProtocolFor(port: PortType): string | undefined {
  const all = busProtocols();
  return port.variant && all.includes(port.variant) && portFits(port.variant, port) ? port.variant : all.find((x) => x === port.protocol);
}

const runs = (b: BusDraft) => {
  const { name, protocol, settings } = busEdit(b) as Extract<StagedEdit, { kind: 'bus' }>;
  return !Object.entries(settings).some(([label, value]) => typedProblem({ name, protocol, settings: Object.entries(settings) }, label, value));
};
/** A new bus for one port of one LRU, with the settings of the port's protocol. */
export function withNewBus(at: Setup, x: InstallDraft, lru: string, port: PortType): InstallDraft {
  const protocol = busProtocolFor(port);
  if (!protocol) return x;
  const make = (bitRate?: number) => newBus(at.p, { protocol, bitRate, variant: port.variant });
  const usual = valueOf(defaultsOf(protocol))?.bitRate;
  // The first rate of the port that such a bus can run at. With none, the usual one stays, and the port says why it does not fit.
  const bitRate = port.rates?.length && usual && !port.rates.includes(usual) ? port.rates.find((rate) => runs(make(rate))) : undefined;
  const bus = make(bitRate);
  return {
    ...x, staged: [...stagedEdits(x), busEdit(bus)],
    lrus: x.lrus.map((l) => (l.id === lru ? { ...l, wires: { ...l.wires, [port.id]: bus.id } } : l)),
  };
}

/** Takes back a port that was added, and what rests on it. */
export const takeBack = (p: Project, x: InstallDraft, e: StagedEdit): InstallDraft => { const all = stagedEdits(x); return { ...x, staged: unstage(p, all, all.indexOf(e)) }; };

export const busField = (id: string) => `bus-${id}`;
export const renameNewBus = (x: InstallDraft, id: string, name: string): InstallDraft =>
  ({ ...x, staged: x.staged?.map((e) => (e.kind === 'bus' && e.uid === id ? { ...e, name } : e)) });

// ---------------------------------------------------------------------------
// Wiring

/** The LRUs of the draft as they will be, only to judge the wiring of each beside the others. */
function asDevices({ type, bus }: Setup, x: InstallDraft): Device[] {
  return x.lrus.map((l) => ({
    id: l.name.trim() || l.id, uid: l.id, title: l.title, typeId: type?.id, diagram: { x: 0, y: 0 },
    ports: (type?.ports ?? []).flatMap((t) => { const b = bus(l.wires[t.id]); return b ? [{ name: t.id, portId: t.id, bus: b.name }] : []; }),
  }));
}
export interface PortWiring {
  port: PortType;
  /** What the interface uses it for, by name. */
  sends: string[];
  reads: string[];
  buses: { bus: Bus; why?: string }[];
}
/** Every port of one LRU that a bus can be wired to, with the buses there are for it. */
export function wiringOf(at: Setup, x: InstallDraft, lru: LruForm): PortWiring[] {
  const { p, d, own, type } = at;
  const devices = asDevices(at, x);
  const me = devices.find((y) => y.uid === lru.id)!;
  const seen: Project = { ...p, devices: [...p.devices, ...devices] };
  return (type?.ports ?? []).filter((port) => carriesFrames(port)).map((port) => {
    // The port as if it were free: another bus can be chosen for it at any time.
    const free: Project = { ...seen, devices: seen.devices.map((y) => (y === me ? { ...me, ports: me.ports.filter((q) => q.portId !== port.id) } : y)) };
    const end = endpointsOf(free, free.devices.at(p.devices.length + devices.indexOf(me))!).find((e) => e.portId === port.id)!;
    return {
      port,
      sends: (own?.outputs ?? []).filter((o) => o.ports.includes(port.id)).map((o) => definitionRevision(d, o.definition)?.name ?? o.id),
      reads: (own?.inputs ?? []).filter((i) => port.direction !== 'Transmit' && permits(i, { portId: port.id })).map((i) => i.name),
      // Every bus of the family is listed, so that one that does not fit is named with its reason.
      buses: p.buses.filter((b) => carriesFrames(b) && (portFits(b.protocol, port) || portFits(b.protocol, { protocol: port.protocol, variant: b.protocol }))).map((bus) => { const why = wireProblem(free, end, bus.name); return { bus, ...(why ? { why } : {}) }; }),
    };
  });
}

/** Why buses are ruled out, in short: ports and buses with the same reason make one line. */
export function ruledOut(at: Setup, wiring: PortWiring[]): { ports: string[]; buses: string[]; why: string }[] {
  const of = (port: PortType, bus: Bus, why: string) => (!portFits(bus.protocol, port) ? `${bus.protocol}, the port is ${port.protocol}`
    : port.direction === 'Transmit' && transmittersOn(at.p, bus).length ? 'another LRU transmits there already' : why);
  const lines: { ports: string[]; buses: string[]; why: string }[] = [];
  for (const { port, buses } of wiring) {
    const mine = new Map<string, string[]>();
    for (const { bus, why } of buses) if (why) { const text = of(port, bus, why); mine.set(text, [...(mine.get(text) ?? []), bus.name]); }
    for (const [why, names] of mine) {
      const same = lines.find((x) => x.why === why && x.buses.join() === names.join());
      if (same) same.ports.push(port.id); else lines.push({ ports: [port.id], buses: names, why });
    }
  }
  return lines;
}

// ---------------------------------------------------------------------------
// What is sent

export interface SentFrame {
  key: string;
  /** As this LRU sends it. */
  frame: Frame;
  /** Address of the definition. */
  shared?: string;
  /** Who else has this address on the bus. */
  clash?: string;
  /** An address that nobody has there, to offer in place of one that clashes. */
  free?: string;
  /** What is wrong with the address typed. */
  problem?: string;
}
export interface Sent {
  lru: LruForm;
  output: InterfaceOutput;
  revision: DefinitionRevision;
  port: string;
  bus: Bus;
  encoding: Encoding;
  frames: SentFrame[];
  /** Whether an address can be typed: the interface lets an LRU set its own, and it is no part of the layout. */
  canSet: boolean;
}

export const isSent = (x: LruForm, o: InterfaceOutput) => o.required || !!sendOf(x, o.id).on;
/** Ports it can be sent through: those the interface names, that are wired, and that can send. */
export const portsFor = ({ type }: Setup, x: LruForm, o: InterfaceOutput): string[] => (type?.ports ?? []).filter((t) => o.ports.includes(t.id) && x.wires[t.id] && t.direction !== 'Receive').map((t) => t.id);
/** The packings of an output that a bus of this protocol can take. One that says no protocol can be tried anywhere. */
export function fittingEncodings({ p, d }: Setup, o: InterfaceOutput, bus: Bus): Encoding[] {
  const revision = definitionRevision(d, o.definition);
  return o.encodings.flatMap((id) => {
    const e = revision?.encodings.find((y) => y.id === id);
    if (!e) return [];
    const protocols = encodingProtocols(p, revision!, e);
    return !protocols.length || protocols.includes(bus.protocol) ? [e] : [];
  });
}
/** How it is packed on this port: what was chosen, or the first that fits its bus. */
export function encodingFor(at: Setup, x: LruForm, o: InterfaceOutput, port: string): string {
  const said = sendOf(x, o.id).encodings?.[port];
  const bus = at.bus(x.wires[port]);
  return (said && o.encodings.includes(said) ? said : bus && fittingEncodings(at, o, bus)[0]?.id) || o.encodings[0];
}
export const portsUsed = (at: Setup, x: LruForm, o: InterfaceOutput): string[] => {
  const can = portsFor(at, x, o);
  const said = sendOf(x, o.id).ports;
  const used = can.filter((id) => { const bus = at.bus(x.wires[id]); return said ? said.includes(id) : !!bus && fittingEncodings(at, o, bus).length > 0; });
  // Two ports on one bus would send it there twice.
  return used.filter((id, i) => used.findIndex((y) => x.wires[y] === x.wires[id]) === i);
};
/** The ports it is sent through with one ticked or not. Ticked, it takes the place of another port on the same bus. */
export const withPort = (at: Setup, x: LruForm, o: InterfaceOutput, port: string, on: boolean): string[] => {
  const rest = portsUsed(at, x, o).filter((id) => id !== port && !(on && x.wires[id] === x.wires[port]));
  return on ? [...rest, port] : rest;
};

/** Every transmission of the draft, with the addresses that would collide on its bus. */
export function sentBy(at: Setup, x: InstallDraft): Sent[] {
  const { p, d, own, bus } = at;
  const all = x.lrus.flatMap((lru) => (own?.outputs ?? []).filter((o) => isSent(lru, o)).flatMap((output): Sent[] => {
    const revision = definitionRevision(d, output.definition);
    const form = sendOf(lru, output.id);
    if (!revision) return [];
    return portsUsed(at, lru, output).flatMap((port): Sent[] => {
      const on = bus(lru.wires[port]);
      const encoding = revision.encodings.find((e) => e.id === encodingFor(at, lru, output, port));
      if (!on || !encoding) return [];
      const canSet = output.configurable.includes('address') && !addressWords(on).isName;
      return [{
        lru, output, revision, port, bus: on, encoding, canSet,
        frames: encoding.frames.map((f) => {
          const key = addressKey(port, f.id);
          const typed = canSet ? form.addresses[key]?.trim() : undefined;
          const problem = typed ? addressProblem(on, typed) : undefined;
          return { key, frame: typed ? { ...f, address: typed } : f, shared: frameAddress(on, f), ...(problem ? { problem } : {}) };
        }),
      }];
    });
  }));
  const there = new Map<string, { f: Frame; who: string }[]>();
  for (const b of new Set(all.map((s) => s.bus))) {
    there.set(b.id, [
      ...p.realizations.filter((r) => r.bus === b.name && !r.example).flatMap((r) => { const m = d.messages.find((y) => y.id === r.messageId); return r.frames.map((f) => ({ f, who: m ? messageLabel(d, m) : r.id })); }),
      ...all.filter((s) => s.bus === b).flatMap((s) => s.frames.map((y) => ({ f: y.frame, who: `${s.lru.name.trim() || s.lru.id}.${s.revision.name}` }))),
    ].filter((y) => frameAddress(b, y.f)));
  }
  for (const s of all) {
    const others = there.get(s.bus.id)!;
    for (const y of s.frames) {
      // Two LRUs that send the shared frame hold the same object, so the own entry is left out by place and not by frame.
      const mine = others.findIndex((o) => o.f === y.frame && o.who === `${s.lru.name.trim() || s.lru.id}.${s.revision.name}`);
      const rest = others.filter((_, i) => i !== mine).map((o) => ({ ...o, f: { ...o.f } }));
      const twins = frameAddress(s.bus, y.frame) ? addressTwins(s.bus, rest, y.frame) : [];
      if (!twins.length) continue;
      y.clash = [...new Set(twins.map((t) => t.who))].join(', ');
      if (s.canSet) y.free = freeAddress(s.bus, rest.map((o) => o.f), y.frame);
    }
  }
  return all;
}
/** The next number that no frame on the bus has. */
function freeAddress(bus: Bus, others: Frame[], f: Frame): string | undefined {
  const text = frameAddress(bus, f) ?? '';
  const from = parseAddress(text);
  if (from === undefined) return undefined;
  for (let n = from + 1; n <= from + others.length + 1; n++) {
    const address = /^0x/i.test(text) ? `0x${n.toString(16).toUpperCase().padStart(text.length - 2, '0')}` : String(n);
    if (!addressProblem(bus, address) && !addressTwins(bus, others.map((o) => ({ f: o })), { ...f, address }).length) return address;
  }
  return undefined;
}

export interface Choice {
  key: string;
  label: string;
  /** Whether it arrives, as things are wired and with what the draft wires. */
  reached: boolean;
  /** Names of the buses that it arrives on. */
  by: string[];
  /** Why not, in a few words, and in full where Checks says more. */
  why?: string;
  detail?: string;
  /** Where a list has it. It stays there when a port is wired from the list. 'port': on the bus, but not with the port that takes it. */
  place: 'reached' | 'port' | 'away';
  /** A source: with the bus it is on and what becomes of it. */
  text: string;
  /** Ports of a reader that is there which the draft can wire, or does. Only for one that is chosen. */
  wires: (WireOffer & { on: boolean })[];
  /** A reader with an interface: the names of the LRU and of its input. */
  reader?: { lru: string; input: string };
}
const choice = (key: string, label: string, x: Arrival, wires: Choice['wires'] = [], place: Choice['place'] = x.by.length ? 'reached' : x.wrong ? 'port' : 'away'): Choice =>
  ({ key, label, reached: !!x.by.length, by: x.by, ...(x.why ? { why: x.why } : {}), ...(x.detail ? { detail: x.detail } : {}), place, text: sourceText(label, x), wires });
const reachedFirst = (xs: Choice[]) => [...xs.filter((c) => c.reached), ...xs.filter((c) => !c.reached)];

export const wireKey = (x: Pick<WireOffer, 'device' | 'port'>) => `${x.device} ${x.port}`;
/** The ports of a reader that is there which what it reads may arrive at. */
function portsToRead({ d }: Setup, device: string, input: string | undefined) {
  const dev = d.devices.find((y) => y.id === device);
  const own = input === undefined ? undefined : inputsOf(d, device).find((y) => y.id === input);
  const types = d.deviceTypes?.find((t) => t.id === dev?.typeId)?.ports ?? [];
  return { dev, own, ports: (dev?.ports ?? []).filter((q) => permits(own, q) && types.find((t) => t.id === q.portId)?.direction !== 'Transmit') };
}

export interface Wired { device: string; port: string; bus: string }
/**
 * What the draft wires of LRUs that are there, only for a reader that is chosen on that bus: the free ports that were
 * ticked, and for every other such bus one free port that takes it, unless that was said not to.
 */
export function alsoWired(at: Setup, x: InstallDraft, sent: Sent[]): Wired[] {
  const out: Wired[] = Object.entries(x.also ?? {}).flatMap(([key, bus]) => {
    const [device, port] = key.split(' ');
    const free = at.d.devices.find((y) => y.id === device)?.ports.some((q) => q.id === port && !q.bus);
    const used = sent.some((s) => s.bus.id === bus && sendOf(s.lru, s.output.id).readers.some((r) => r.split(' ')[0] === device));
    return free && used ? [{ device, port, bus }] : [];
  });
  // Each wire is put on as it is chosen, so that the next is judged beside it.
  let q = at.p;
  const put = (w: Wired) => {
    const name = nameIn(q, w.device);
    const dev = q.devices.find((y) => y.id === name);
    const record = at.d.devices.find((y) => y.id === w.device)?.ports.find((y) => y.id === w.port);
    const end = dev && record && endpointsOf(q, dev).find((e) => !e.bus && (record.portId ? e.portId === record.portId : e.name === record.name));
    const bus = at.bus(w.bus);
    if (!end || !bus || wireProblem(q, end, bus.name)) return false;
    q = wirePort(q, end, bus.name);
    return true;
  };
  out.forEach(put);
  const kept = keptFor(at, x);
  for (const s of sent) {
    for (const key of sendOf(s.lru, s.output.id).readers) {
      const [device, input] = key.split(' ');
      const { ports } = portsToRead(at, device, input);
      if (ports.some((p) => p.bus === s.bus.id || out.some((w) => w.device === device && w.port === p.id && w.bus === s.bus.id))) continue;
      if (ports.some((p) => x.also?.[wireKey({ device, port: p.id })] === `!${s.bus.id}`)) continue;
      // The new port that was made for the bus comes first, and is not taken for another one.
      const free = ports.filter((p) => !p.bus && !out.some((w) => w.device === device && w.port === p.id));
      const found = [...free.filter((p) => kept(device, p.id) === s.bus.id), ...free.filter((p) => !kept(device, p.id))].find((p) => put({ device, port: p.id, bus: s.bus.id }));
      if (found) out.push({ device, port: found.id, bus: s.bus.id });
    }
  }
  return out;
}

export type NewPort = Extract<StagedEdit, { kind: 'port' }>;
export const portField = (e: NewPort) => `port-${e.typeId}-${e.forBus?.id}`;
const newPorts = (x: InstallDraft): NewPort[] => stagedEdits(x).flatMap((e) => (e.kind === 'port' ? [e] : []));
/** The bus that a port of an LRU was added for in this draft. */
function keptFor(at: Setup, x: InstallDraft): (device: string, port: string) => string | undefined {
  const made = newPorts(x);
  return (device, port) => {
    if (!made.length) return undefined;
    const dev = at.d.devices.find((y) => y.id === device);
    const { portId } = dev?.ports.find((y) => y.id === port) ?? {};
    return portId === undefined ? undefined : made.find((e) => e.typeId === dev!.typeId && e.port.id.trim() === portId)?.forBus?.id;
  };
}
/** The new ports that are shown at this reader: those of its hardware, at the first LRU of it that is chosen. */
export function newPortsAt(at: Setup, x: InstallDraft, readers: string[], key: string): NewPort[] {
  const typeOf = (k: string) => at.d.devices.find((y) => y.id === k.split(' ')[0])?.typeId;
  const type = typeOf(key);
  return type === undefined || readers.find((k) => typeOf(k) === type) !== key ? [] : newPorts(x).filter((e) => e.typeId === type);
}
/** Whether a wire that is listed at a reader is told by the line of its new port already. */
export const toldByPort = (at: Setup, shown: NewPort[], w: Pick<WireOffer, 'device' | 'port' | 'bus'>): boolean =>
  shown.some((e) => e.forBus?.id === w.bus && at.d.devices.find((y) => y.id === w.device)?.ports.find((q) => q.id === w.port)?.portId === e.port.id.trim());
export const changePort = (x: InstallDraft, e: NewPort, part: Partial<PortType>): InstallDraft =>
  ({ ...x, staged: stagedEdits(x).map((y) => (y === e ? { ...e, port: { ...e.port, ...part } } : y)) });

/** Every port that chosen readers lack and that can be added, one for each hardware and bus. */
export function missingPorts(at: Setup, x: InstallDraft, sent: Sent[] = sentBy(at, x)): (Lacking & { typeId: string })[] {
  const seen = new Set<string>();
  return x.lrus.flatMap((l) => (at.own?.outputs ?? []).filter((o) => isSent(l, o)).flatMap((o) => sendOf(l, o.id).readers.flatMap((key) => lacking(at, x, sent, l, o, key)))).flatMap((m) => {
    const typeId = at.d.devices.find((y) => y.id === m.device)?.typeId;
    const key = `${typeId} ${m.bus.id}`;
    if (m.why || typeId === undefined || seen.has(key)) return [];
    seen.add(key);
    return [{ ...m, typeId }];
  });
}
/** Gives the readers the ports that they lack, each filled in from its bus. Without `which`, all of them. */
export function withNewPorts(p: Project, x: InstallDraft, which: (m: Lacking) => boolean = () => true): InstallDraft {
  let next = x;
  // Each is judged with the one before in place, so that two of them do not get one name.
  for (;;) {
    const at = lookUp(p, next);
    const m = missingPorts(at, next).find(which);
    const made = m && newPortOf(at.p, m.name, m.bus, 'Receive');
    if (!m || !made) return next;
    const devices = at.d.devices.filter((y) => y.typeId === made.typeId).map((y) => y.id);
    const edits = stagedEdits(next);
    const there = edits.find((e): e is NewPort => e.kind === 'port' && e.typeId === made.typeId && e.forBus?.id === m.bus.id);
    const inputs = [...(there?.inputs ?? []), ...(m.names ? [m.names] : [])];
    next = { ...next, staged: there ? edits.map((e) => (e === there ? { ...there, inputs } : e)) : [...edits, { kind: 'port', ...made, forBus: { id: m.bus.id, devices }, ...(inputs.length ? { inputs } : {}) }] };
  }
}
/** Sets who reads an output. A new port is no longer named at an input that nobody is chosen at. */
export function withReaders(x: InstallDraft, lru: string, output: string, readers: string[]): InstallDraft {
  const lrus = x.lrus.map((l) => (l.id === lru ? { ...l, sends: { ...l.sends, [output]: { ...sendOf(l, output), readers } } } : l));
  const read = new Set(lrus.flatMap((l) => Object.values(l.sends).flatMap((s) => s.readers.map((k) => k.split(' ')[1]))));
  return { ...x, lrus, ...(x.staged ? { staged: x.staged.map((e) => (e.kind === 'port' && e.inputs?.some((i) => !read.has(i.input)) ? { ...e, inputs: e.inputs.filter((i) => read.has(i.input)) } : e)) } : {}) };
}
/** Chooses more readers like those that are chosen. They get the ports they lack, except for a bus where one that was chosen before lacks one still. */
export function withAlike(p: Project, x: InstallDraft, lru: string, output: string, keys: string[]): InstallDraft {
  const open = new Set(missingPorts(lookUp(p, x), x).map((m) => m.bus.id));
  const more = new Set(keys.map((k) => k.split(' ')[0]));
  const chosen = sendOf(x.lrus.find((l) => l.id === lru)!, output).readers;
  return withNewPorts(p, withReaders(x, lru, output, [...chosen, ...keys]), (m) => more.has(m.device) && !open.has(m.bus.id));
}

export interface Lacking { device: string; name: string; bus: Bus; /** Why no port can be added here, and what to do. Not given: a port added to its type would take it. */ why?: string; /** Its input names the ports it arrives at, so the new one has to be named there too. */ names?: InputAt; /** The new port that is there for the bus already, and only has to be named. */ port?: string }
/** Buses that a chosen reader is not on and has no free port for, nor a new one. */
export function lacking(at: Setup, x: InstallDraft, sent: Sent[], lru: LruForm, o: InterfaceOutput, key: string): Lacking[] {
  if (!sendOf(lru, o.id).readers.includes(key)) return [];
  const [device, input] = key.split(' ');
  const { dev, own, ports } = portsToRead(at, device, input);
  if (!dev) return [];
  const also = alsoWired(at, x, sent).filter((w) => w.device === device);
  const made = newPorts(x).filter((e) => e.typeId === dev.typeId);
  const spec = interfaceRevision(at.d, dev.interfaceRevision);
  /** Whether the LRU has a port that would do, which only the input does not name. Then its hardware needs no other one. */
  const atHand = (bus: Bus) => dev.ports.some((q) => {
    const t = at.d.deviceTypes?.find((y) => y.id === dev.typeId)?.ports.find((y) => y.id === q.portId);
    const on = q.bus || also.find((w) => w.port === q.id)?.bus;
    return !!t && t.direction !== 'Transmit' && portFits(bus.protocol, t) && (!on || on === bus.id);
  });
  return [...new Set(sent.filter((s) => s.lru === lru && s.output === o).map((s) => s.bus))]
    .filter((bus) => !made.some((e) => e.forBus?.id === bus.id && (!own?.ports?.length || e.inputs?.some((i) => i.input === own.id))) && !ports.some((p) => p.bus === bus.id || also.some((w) => w.bus === bus.id && w.port === p.id) || x.also?.[wireKey({ device, port: p.id })] === `!${bus.id}`))
    .map((bus) => {
      const there = made.find((e) => e.forBus?.id === bus.id);
      const type = at.d.deviceTypes?.find((t) => t.id === dev.typeId);
      const state = (id: string) => {
        const [port, described] = [dev.ports.find((q) => q.portId === id), type?.ports.find((t) => t.id === id)];
        const on = port && (port.bus || also.find((w) => w.port === port.id)?.bus);
        return !port ? `${id} is not there` : on ? `${id} is wired to ${at.bus(on)?.name ?? on}` : described && !portFits(bus.protocol, described) ? `${id} is ${described.protocol}` : `${id} does not fit`;
      };
      const why = !type ? 'It has no LRU type to add a port to. Choose one under Installed LRUs.'
        : own?.ports?.length && (spec?.state === 'released' || (!there && atHand(bus))) ? `${own.name} arrives at ${either(own.ports)} only, and ${list(own.ports.map(state))}. To let it arrive elsewhere, change its ports under Needs in the description.` : undefined;
      return { device, name: nameIn(at.p, device), bus, ...(why ? { why } : own?.ports?.length && spec ? { names: { revision: spec.id, input: own.id } } : {}), ...(there ? { port: there.port.id } : {}) };
    });
}
const either = (xs: string[]) => xs.join(' or ');
/** The same input of the other LRUs of its kind, for each input that one of them is chosen at. An LRU that is chosen at any input is left out. */
export function alike(choices: Choice[], chosen: string[]): { input: string; keys: string[]; lrus: string[] }[] {
  const taken = new Set(chosen.map((k) => k.split(' ')[0]));
  return [...new Set(chosen.flatMap((k) => k.split(' ')[1] ?? []))].flatMap((id) => {
    const rest = choices.filter((c) => c.reader && c.key.split(' ')[1] === id && !taken.has(c.key.split(' ')[0]));
    return rest.length > 1 ? [{ input: rest[0].reader!.input, keys: rest.map((c) => c.key), lrus: rest.map((c) => c.reader!.lru) }] : [];
  });
}

/** The project with the LRUs of the draft wired and sending, and nobody reading yet. What cannot decide a delivery is left out, so that no field of the draft that is still open stops it. */
function wiredUp(at: Setup, x: InstallDraft, sent: Sent[]): Project {
  const also = alsoWired(at, x, sent);
  const bare: InstallDraft = {
    revision: x.revision, typeId: x.typeId, subsystem: '', group: '',
    lrus: x.lrus.map((l) => ({
      id: l.id, name: l.id, title: l.id, channel: '', wires: l.wires, sources: {},
      sends: Object.fromEntries(Object.entries(l.sends).map(([k, s]) => [k, { on: s.on, ports: s.ports, encodings: s.encodings, addresses: {}, readers: [] }])),
    })),
  };
  return triedOut(at.p, JSON.stringify([bare, also]), () => editRecords(at.p, (d, newId) => installAll({ ...at, d }, bare, newId, also)).project);
}
const nameIn = (p: Project, id: string) => p.devices.find((y) => (y.uid ?? y.id) === id)?.id ?? id;
const draftMessage = (p: Project, lru: string, output: string) => keptDesign(p).messages.find((m) => m.publisher === lru && m.output === output)?.id ?? '';

/** Whether an input takes a message of the draft, as it is sent there: by the revision, or as it is the same on the wire. */
function takesDraft(p: Project) {
  const d = keptDesign(p);
  const look = lookupOf(d);
  return (input: InterfaceInput, device: string | undefined, messageId: string, definition: string) =>
    (look.message(messageId) ? acceptsMessage(d, input, d.devices.find((y) => y.id === device), messageId, look) : acceptsDefinition(d, input, undefined, definition, look));
}

/** LRUs that are there and could read an output, those that it reaches first. */
export function readersFor(at: Setup, x: InstallDraft, sent: Sent[], lru: LruForm, o: InterfaceOutput): Choice[] {
  const p = wiredUp(at, x, sent);
  const also = { ...Object.fromEntries(Object.entries(x.also ?? {}).filter(([, bus]) => bus.startsWith('!'))), ...Object.fromEntries(alsoWired(at, x, sent).map((w) => [wireKey(w), w.bus])) };
  const kept = keptFor(at, x);
  return readersIn(at.d, p, o.definition, draftMessage(p, lru.id, o.id), { also, chosen: sendOf(lru, o.id).readers })
    .map((c) => ({ ...c, wires: c.wires.filter((w) => [undefined, w.bus].includes(kept(w.device, w.port))) }));
}
/** The LRUs that are not among these readers: none of their inputs that accept it is free. */
export function without(at: Setup, choices: Choice[]): string[] {
  const there = new Set(choices.map((c) => c.key.split(' ')[0]));
  return at.d.devices.filter((x) => !there.has(x.id)).map((x) => deviceName(at.d, x.id));
}
/** LRUs of a design that could read a message with this definition, by the wiring of a project that has the message. */
export function readersIn(d: InstanceDesign, p: Project, definition: string, messageId: string, wiring?: { also: Record<string, string>; chosen: string[] }): Choice[] {
  const names = new Map(p.devices.map((y) => [y.uid ?? y.id, y.id]));
  const takes = takesDraft(p);
  return reachedFirst(d.devices.flatMap((dev): Choice[] => {
    const name = deviceName(d, dev.id);
    const here = names.get(dev.id) ?? dev.id;
    const one = (key: string, label: string, i?: InterfaceInput) => {
      const arrival = arrivalAt(p, messageId, here, i, '');
      // With `!` before the bus, it was said not to be wired. It stays listed, so that it can be ticked again.
      const listed = Object.entries(wiring?.also ?? {}).flatMap(([k, said]) => {
        const bus = said.replace('!', '');
        const port = dev.ports.find((q) => k === wireKey({ device: dev.id, port: q.id }) && !q.bus && permits(i, q));
        const on = p.buses.find((b) => b.id === bus)?.name;
        return port && on && arrival.on.includes(on) ? [{ device: dev.id, port: port.id, bus, text: `Wire ${port.name} of ${here} to ${on} as well`, on: said === bus }] : [];
      });
      if (!wiring?.chosen.includes(key)) return choice(key, label, arrival);
      const wires = [...listed, ...wiresFor(p, messageId, here, i).filter((w) => !listed.some((x) => x.port === w.port && x.bus === w.bus)).map((w) => ({ ...w, on: false }))];
      if (!listed.some((x) => x.on)) return choice(key, label, arrival, wires);
      const before = dev.ports.some((q) => q.bus && arrival.on.includes(p.buses.find((b) => b.id === q.bus)?.name ?? ''));
      return choice(key, label, arrival, wires, before ? 'port' : 'away');
    };
    if (!interfaceRevision(d, dev.interfaceRevision)) return [one(readerKey(dev.id), name)];
    return inputsOf(d, dev.id).filter((i) => takes(i, dev.id, messageId, definition) && !inputIsTaken(d.subscriptions.filter((s) => s.device === dev.id && s.input === i.id)))
      .map((i) => ({ ...one(readerKey(dev.id, i.id), `${name}, ${i.name}`, i), reader: { lru: name, input: i.name } }));
  }));
}
/** What an input of one LRU can read: messages that are there, and what the others of this draft send. */
export function sourcesFor(at: Setup, x: InstallDraft, sent: Sent[], lru: LruForm, input: InterfaceInput): Choice[] {
  const { d, own } = at;
  const p = wiredUp(at, x, sent);
  const takes = takesDraft(p);
  const arrival = (messageId: string) => arrivalAt(p, messageId, nameIn(p, lru.id), input, nameOf(lru, x.lrus.indexOf(lru)));
  return reachedFirst([
    ...d.messages.filter((m) => m.publisher !== undefined && acceptsMessage(d, input, undefined, m.id)).map((m) => choice(m.id, sharesName(d, m) ? sourceLabel(d, m) : messageLabel(d, m), arrival(m.id))),
    ...x.lrus.filter((y) => y !== lru).flatMap((y) => (own?.outputs ?? []).filter((o) => isSent(y, o) && takes(input, lru.id, draftMessage(p, y.id, o.id), o.definition)).map((o) =>
      choice(ownSource(y.id, o.id), `${nameOf(y, x.lrus.indexOf(y))}.${definitionRevision(d, o.definition)?.name ?? o.id}`, arrival(draftMessage(p, y.id, o.id))))),
  ]);
}

// ---------------------------------------------------------------------------
// Checking

export const lruField = (x: LruForm, part: string) => `lru-${x.id}-${part}`;

function headProblems(at: Setup, x: InstallDraft): Problem[] {
  const out: Problem[] = [];
  const add = (field: string, text: string | undefined) => void (text && out.push({ field, text }));
  if (!x.revision) add('revision', 'Choose the description.');
  else if (!at.own) add('revision', 'That description is no longer in the project. Choose another.');
  else if (!at.type || !at.own.typeIds.includes(at.type.id)) add('typeId', 'Choose the hardware it runs on.');
  if (x.subsystem && !at.p.subsystems.some((s) => s.id === x.subsystem)) add('subsystem', 'That subsystem is no longer in the project. Choose another.');
  const names = new Map<string, number>();
  const channels = new Map<string, number>();
  x.lrus.forEach((l, i) => {
    const name = l.name.trim().toLowerCase();
    add(lruField(l, 'name'), deviceNameProblem(at.p, l.name) ?? (names.has(name) ? `LRU ${names.get(name)! + 1} is called ${l.name.trim()} too.` : undefined));
    if (name && !names.has(name)) names.set(name, i);
    if (!l.title.trim()) add(lruField(l, 'title'), `Say what ${nameOf(l, i)} is.`);
    const channel = l.channel.trim().toLowerCase();
    if (!x.group.trim()) return;
    if (!channel) add(lruField(l, 'channel'), `Say which channel of ${x.group.trim()} ${nameOf(l, i)} is.`);
    else if (channels.has(channel)) add(lruField(l, 'channel'), `${nameOf(x.lrus[channels.get(channel)!], channels.get(channel)!)} is channel ${l.channel.trim()} already.`);
    else channels.set(channel, i);
  });
  return out;
}
const wireProblems = (at: Setup, x: InstallDraft): Problem[] => x.lrus.flatMap((l) => {
  const ports = wiringOf(at, x, l);
  return Object.entries(l.wires).flatMap(([port, id]): Problem[] => {
    const why = ports.find((y) => y.port.id === port)?.buses.find((b) => b.bus.id === id);
    return why?.why ? [{ field: lruField(l, `wire-${port}`), text: why.why }] : why ? [] : [{ field: lruField(l, `wire-${port}`), text: `${l.name.trim()} ${port} cannot be wired to that bus. Choose another.` }];
  });
});
const sendProblems = (at: Setup, x: InstallDraft): Problem[] => sentBy(at, x).flatMap((s) => s.frames.flatMap((f) => (f.problem ? [{ field: lruField(s.lru, f.key), text: `${s.lru.name.trim()}: ${f.problem}` }] : [])));

const strapProblems = (at: Setup, x: InstallDraft): Problem[] => x.lrus.flatMap((l) => {
  const bus = at.p.buses.find((b) => Object.values(l.wires).includes(b.id ?? '') && !addressWords(b).isName) ?? asBus('CAN');
  return (at.own?.inputs ?? []).flatMap((i) => { const text = l.strapped?.[i.id]?.trim(); const why = text && addressProblem(bus, text); return why ? [{ field: lruField(l, `strap-${i.id}`), text: why }] : []; });
});

function stagedProblems(p: Project, x: InstallDraft): Problem[] {
  const edits = stagedEdits(x);
  return withStaged(p, edits).problems.map(({ index, text }) => { const e = edits[index]; return { ...(e.kind === 'bus' ? { field: busField(e.uid!) } : e.kind === 'port' ? { field: portField(e) } : {}), text }; });
}

export function installProblems(p: Project, x: InstallDraft): Record<1 | 2 | 3, Problem[]> {
  const at = lookUp(p, x);
  const one = headProblems(at, x);
  // A new bus that cannot be made would make every port on it wrong for that reason.
  const made = stagedProblems(p, x);
  const ofPort = (y: Problem) => !!y.field?.startsWith('port-');
  const buses = made.filter((y) => !ofPort(y));
  const two = one.length ? [] : buses.length ? buses : wireProblems(at, x);
  return { 1: one, 2: two, 3: one.length || two.length ? [] : [...made.filter(ofPort), ...sendProblems(at, x), ...strapProblems(at, x)] };
}

function inputs(p: Project, x: InstallDraft, step: StepId): Record<string, string> {
  const own = interfaceRevision(keptDesign(p), x.revision);
  return {
    ...(step >= 2 ? { 'the description': JSON.stringify(own), 'the hardware': x.typeId, 'the list of LRUs': x.lrus.map((l) => l.id).join() } : {}),
    ...(step >= 3 ? { 'the wiring': JSON.stringify([x.lrus.map((l) => l.wires), ...(x.staged?.length ? [stagedEdits(x)] : [])]) } : {}),
  };
}
export type Confirmed = ConfirmedSteps<StepId>;
export const confirmInstall = (p: Project, x: InstallDraft, step: StepId, so: Confirmed): Confirmed => ({ ...so, [step]: inputs(p, x, step) });
export const installStates = (p: Project, x: InstallDraft, so: Confirmed, problems = installProblems(p, x)): Record<StepId, StepState> => statesOf(STEPS, so, (step) => inputs(p, x, step), problems);

// ---------------------------------------------------------------------------
// The edit

/** Makes everything in the draft, as one edit of the records. Stops at the first thing that is refused. */
export function installAll(at: Setup, x: InstallDraft, newId: NewId, also?: ReturnType<typeof alsoWired>): Edited {
  let design = at.d;
  const notes: Note[] = [];
  const problems: string[] = [];
  const run = (edit: (d: InstanceDesign) => Edited) => {
    if (problems.length) return;
    const done = edit(design);
    design = done.design;
    problems.push(...done.problems);
    notes.push(...done.notes);
  };
  const sent = sentBy(at, x);
  const messageOf = (lru: string, output: string) => design.messages.find((m) => m.publisher === lru && m.output === output)?.id ?? '';
  const placed: Device[] = [];
  for (const l of x.lrus) {
    const diagram = freePlace({ devices: [...at.p.devices, ...placed], buses: at.p.buses });
    placed.push({ id: l.id, title: '', ports: [], diagram });
    const own: NewId = (kind, within) => (kind === 'device' ? l.id : newId(kind, within));
    run((d) => install(d, {
      name: l.name.trim(), title: l.title.trim(), typeId: x.typeId, interfaceRevision: at.own?.id ?? x.revision, ...(x.subsystem ? { subsystemId: x.subsystem } : {}),
      ...(x.group.trim() ? { redundancy: { group: x.group.trim(), channel: l.channel.trim() } } : {}), diagram,
    }, own));
    for (const [port, bus] of Object.entries(l.wires)) run((d) => wire(d, l.id, d.devices.find((y) => y.id === l.id)!.ports.find((q) => q.portId === port)?.id ?? port, bus));
    for (const o of at.own?.outputs ?? []) if (!o.required && isSent(l, o)) run((d) => publishOutput(d, l.id, o.id, newId));
    for (const s of sent.filter((y) => y.lru === l)) {
      run((d) => transmit(d, messageOf(l.id, s.output.id), { bus: s.bus.id, port: d.devices.find((y) => y.id === l.id)!.ports.find((q) => q.portId === s.port)!.id, encodingId: s.encoding.id }, newId));
      const frames = design.realizations.at(-1)?.frames ?? [];
      s.frames.forEach((f, i) => { const address = f.frame.address; if (address !== s.encoding.frames[i].address) run((d) => setValue(d, frames[i].id, 'address', { address })); });
    }
  }
  for (const w of also ?? alsoWired(at, x, sent)) run((d) => wire(d, w.device, w.port, w.bus));
  for (const l of x.lrus) for (const o of at.own?.outputs ?? []) {
    if (isSent(l, o)) for (const key of sendOf(l, o.id).readers) { const [device, input] = key.split(' '); run((d) => subscribe(d, { messageId: messageOf(l.id, o.id), device, ...(input ? { input } : {}) })); }
  }
  for (const l of x.lrus) for (const i of at.own?.inputs ?? []) {
    const strap = l.strapped?.[i.id]?.trim();
    if (strap && i.configurable?.includes('address')) run((d) => setStrapped(d, l.id, i.id, strap));
    const [source, output] = (l.sources[i.id] ?? '').split(' ');
    if (source) run((d) => subscribe(d, { messageId: output ? messageOf(source, output) : source, device: l.id, input: i.id }));
  }
  return problems.length ? { design: at.d, problems, notes: [] } : { design, problems, notes };
}

export interface InstallReview extends Effect<StepId> {
  candidate: Project;
  blocking: { step: StepId; problem: Problem }[];
  sent: Sent[];
}
const STEP_OF: Record<string, StepId> = { interface: 2, transmitters: 2, 'lone-device': 2, address: 3, 'address-reused': 3 };

export function reviewInstall(p: Project, x: InstallDraft): InstallReview {
  const at = lookUp(p, x);
  const problems = installProblems(p, x);
  const blocking = ([1, 2, 3] as const).flatMap((step) => problems[step].map((problem) => ({ step, problem })));
  let candidate = p;
  if (!blocking.length) {
    const made = editRecords(at.p, (d, newId) => installAll({ ...at, d }, x, newId));
    candidate = made.project;
    blocking.push(...made.result.problems.map((text) => ({ step: 3 as const, problem: { text } })));
  }
  const { project, left } = withoutUnavailable(p, candidate);
  candidate = project;
  const names = new Set(x.lrus.map((l) => l.name.trim()));
  return { ...effectOf(p, candidate, (f: Finding) => (STEP_OF[f.rule] === 3 || f.devices.some((id) => names.has(id)) ? STEP_OF[f.rule] : undefined)), left, candidate, blocking, sent: sentBy(at, x) };
}
export const applyInstall = (same: boolean, p: Project, x: InstallDraft, accepted?: string): Applied => applyReviewed(same, () => reviewInstall(p, x), accepted);

/** Moves a draft to another version of the project. What it names and is gone is left out, and said. */
export function rebaseInstall(base: Project, was: InstallDraft): { draft: InstallDraft; notes: string[] } {
  const notes: string[] = [];
  const { x, p } = rebaseStaged(base, was, notes);
  const d = keptDesign(p);
  const used = usedIds(base);
  const renewed = new Map(x.lrus.map((l) => [l.id, used.has(l.id) ? draftId(p, 'devices') : l.id]));
  const devices = new Set(d.devices.map((y) => y.id));
  const messages = new Set(d.messages.map((m) => m.id));
  const buses = new Set(p.buses.map((b) => b.id));
  const lrus = x.lrus.map((l, i): LruForm => {
    const keep = <T,>(entries: [string, T][], ok: (v: T) => boolean, what: string) => Object.fromEntries(entries.filter(([, v]) => ok(v) || (notes.push(`${what} of ${nameOf(l, i)} is no longer in the project, and is left out.`), false)));
    return {
      ...l, id: renewed.get(l.id)!,
      wires: keep(Object.entries(l.wires), (b) => buses.has(b), 'A bus'),
      sources: Object.fromEntries(Object.entries(keep(Object.entries(l.sources), (s) => !s || renewed.has(s.split(' ')[0]) || messages.has(s), 'A source')).map(([k, s]) => { const [own, output] = s.split(' '); return [k, output ? ownSource(renewed.get(own)!, output) : s]; })),
      sends: Object.fromEntries(Object.entries(l.sends).map(([k, s]) => {
        const readers = s.readers.filter((r) => devices.has(r.split(' ')[0]));
        if (readers.length < s.readers.length) notes.push(`A receiver of ${nameOf(l, i)} is no longer in the project, and is left out.`);
        return [k, { ...s, readers }];
      })),
    };
  });
  const also = Object.entries(x.also ?? {}).filter(([key, bus]) => {
    if (bus.startsWith('!')) return buses.has(bus.slice(1));
    const [device, port] = key.split(' ');
    const free = buses.has(bus) && d.devices.find((y) => y.id === device)?.ports.some((q) => q.id === port && !q.bus);
    if (!free) notes.push(`A port of ${deviceName(d, device)} that was to be wired as well is no longer free, and is left as it is.`);
    return free;
  });
  return { draft: { ...x, lrus, ...(x.also ? { also: Object.fromEntries(also) } : {}) }, notes: [...new Set(notes)] };
}

/** What was staged and no longer fits is left out. A new bus whose ID or name is taken gets another. */
function rebaseStaged(p: Project, x: InstallDraft, notes: string[]): { x: InstallDraft; p: Project } {
  if (!x.staged?.length) return { x, p };
  const used = usedIds(p);
  const ids = new Map<string, string>();
  const renewed = x.staged.map((e) => {
    if (e.kind !== 'bus' || !used.has(e.uid!)) return e;
    ids.set(e.uid!, draftId(p, 'buses'));
    notes.push(`${e.uid} was taken in the meantime. The new bus is now ${ids.get(e.uid!)}.`);
    return { ...e, uid: ids.get(e.uid!) };
  });
  const named: StagedEdit[] = [];
  for (const e of renewed) {
    const now = withStaged(p, named).project;
    const twin = e.kind === 'bus' && now.buses.some((b) => b.name.toLowerCase() === e.name.trim().toLowerCase());
    const name = twin ? suggestBusName(now, e.protocol) : '';
    if (twin) notes.push(`The name ${e.name} was taken in the meantime. The new bus is now called ${name}.`);
    named.push(twin ? { ...e, name } : e);
  }
  const here = (v: string) => ids.get(v) ?? v;
  const also = x.also && Object.fromEntries(Object.entries(x.also).map(([k, v]) => [k, v.startsWith('!') ? `!${here(v.slice(1))}` : here(v)]));
  const moved: InstallDraft = { ...x, staged: named.map((e) => (e.kind === 'port' && e.forBus ? { ...e, forBus: { ...e.forBus, id: here(e.forBus.id) } } : e)), ...(also ? { also } : {}), lrus: x.lrus.map((l) => ({ ...l, wires: Object.fromEntries(Object.entries(l.wires).map(([k, v]) => [k, here(v)])) })) };
  const edits = stagedEdits(moved);
  const gone = new Set(withStaged(p, edits).problems.map(({ index, text }) => { notes.push(`${text} It is left out.`); return edits[index]; }));
  const draft = { ...moved, staged: edits.filter((e) => !gone.has(e)) };
  return { x: draft, p: stagedOn(p, draft) };
}
