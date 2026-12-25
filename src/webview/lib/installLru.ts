import { keptDesign } from '../../storage/records';
import { editRecords } from './editRecords';
import type { Bus, Device, DeviceType, Frame, PortType, Project } from '../model/types';
import type { Finding } from './checks';
import { deviceNameProblem, freePlace } from './deviceEdit';
import { addressProblem, addressTwins, frameAddress, parseAddress } from './frames';
import { wireProblem } from './guided/hardware';
import { effectOf, type Effect } from './guided/review';
import { applyReviewed, statesOf, type Applied, type Confirmed as ConfirmedSteps, type Problem, type Step, type StepState } from './guided/steps';
import { inputIsTaken } from './instances/decisions';
import { install, publishOutput, setValue, transmit, wire } from './instances/installations';
import { subscribe } from './instances/subscriptions';
import type { DefinitionRevision, Edited, Encoding, InstanceDesign, InterfaceInput, InterfaceOutput, InterfaceRevision, NewId, Note } from './instances/types';
import { permits } from './instances/inputPorts';
import { definitionRevision, deviceName, inputsOf, interfaceRevision, messageLabel } from './instances/values';
import { endpointsOf } from './ports';
import { sharesName, sourceLabel } from './instances/installed';
import { arrivalAt, sourceText, triedOut, wiresFor, type Arrival, type WireOffer } from './routeCause';
import { addressWords, carriesFrames, portFits } from './protocols';
import { draftId, usedIds } from './usedIds';
import { withoutUnavailable } from './subscribeGuard';
import { acceptsDefinition, acceptsMessage } from './expected/source';

/**
 * The draft behind "Install from an interface": one or more LRUs of one kind. The interface says what each sends and
 * needs. What differs from one to the next is asked: its name, its channel, its wiring, its sources and who reads it.
 * Devices and buses are held by ID, as in the records that this makes.
 */

export type StepId = 1 | 2 | 3 | 4;
export const STEPS: Step<StepId>[] = [{ id: 1, label: 'Interface and LRUs' }, { id: 2, label: 'Wiring' }, { id: 3, label: 'Sends and reads' }, { id: 4, label: 'Review' }];

/** What one LRU does with one output. */
export interface SendForm {
  /** An optional output is sent only when this is set. */
  on?: boolean;
  /** PortType.id of each port it is sent through. Not given: the first that is wired. */
  ports?: string[];
  /** Not given: the first that the interface offers. */
  encoding?: string;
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
  /** Free ports of LRUs that are there, to be wired along with it: Bus.id by `wireKey`. See `alsoWired`. */
  also?: Record<string, string>;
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
export const another = (p: Project, d: InstallDraft): InstallDraft => ({ ...d, lrus: [...d.lrus, blank(p, { title: d.lrus.at(-1)?.title ?? '' })] });

/** The draft with an interface, and its hardware where there is only one. What was said of outputs and inputs belongs to the one before. */
export function withInterface(p: Project, d: InstallDraft, revision: string): InstallDraft {
  const types = hardwareOf(p, revision);
  const typeId = types.some((t) => t.id === d.typeId) ? d.typeId : types.length === 1 ? types[0].id : '';
  return { ...d, revision, typeId, lrus: d.lrus.map((x) => ({ ...x, sends: {}, sources: {}, wires: typeId === d.typeId ? x.wires : {} })) };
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
export function lookUp(p: Project, x: InstallDraft): Setup {
  const d = keptDesign(p);
  return { p, d, own: interfaceRevision(d, x.revision), type: p.deviceTypes?.find((t) => t.id === x.typeId), bus: (id) => p.buses.find((b) => b.id === id) };
}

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
      buses: p.buses.filter((b) => carriesFrames(b) && portFits(b.protocol, port)).map((bus) => { const why = wireProblem(free, end, bus.name); return { bus, ...(why ? { why } : {}) }; }),
    };
  });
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
export const portsUsed = (at: Setup, x: LruForm, o: InterfaceOutput): string[] => {
  const can = portsFor(at, x, o);
  const said = sendOf(x, o.id).ports;
  return said ? can.filter((id) => said.includes(id)) : can.slice(0, 1);
};

/** Every transmission of the draft, with the addresses that would collide on its bus. */
export function sentBy(at: Setup, x: InstallDraft): Sent[] {
  const { p, d, own, bus } = at;
  const all = x.lrus.flatMap((lru) => (own?.outputs ?? []).filter((o) => isSent(lru, o)).flatMap((output): Sent[] => {
    const revision = definitionRevision(d, output.definition);
    const form = sendOf(lru, output.id);
    const encoding = revision?.encodings.find((e) => e.id === (form.encoding ?? output.encodings[0]));
    if (!revision || !encoding) return [];
    return portsUsed(at, lru, output).flatMap((port): Sent[] => {
      const on = bus(lru.wires[port]);
      if (!on) return [];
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
  /** Why not, in a few words, and in full where Checks says more. */
  why?: string;
  detail?: string;
  /** Where a list has it. It stays there when a port is wired from the list. 'port': on the bus, but not with the port that takes it. */
  place: 'reached' | 'port' | 'away';
  /** A source: with the bus it is on and what becomes of it. */
  text: string;
  /** Ports of a reader that is there which the draft can wire, or does. Only for one that is chosen. */
  wires: (WireOffer & { on: boolean })[];
}
const choice = (key: string, label: string, x: Arrival, wires: Choice['wires'] = [], place: Choice['place'] = x.by.length ? 'reached' : x.wrong ? 'port' : 'away'): Choice =>
  ({ key, label, reached: !!x.by.length, ...(x.why ? { why: x.why } : {}), ...(x.detail ? { detail: x.detail } : {}), place, text: sourceText(label, x), wires });
const reachedFirst = (xs: Choice[]) => [...xs.filter((c) => c.reached), ...xs.filter((c) => !c.reached)];

export const wireKey = (x: Pick<WireOffer, 'device' | 'port'>) => `${x.device} ${x.port}`;
/** What the draft wires of LRUs that are there: only free ports, and only for a reader that is chosen on that bus. */
export function alsoWired({ d }: Setup, x: InstallDraft, sent: Sent[]): { device: string; port: string; bus: string }[] {
  return Object.entries(x.also ?? {}).flatMap(([key, bus]) => {
    const [device, port] = key.split(' ');
    const free = d.devices.find((y) => y.id === device)?.ports.some((q) => q.id === port && !q.bus);
    const used = sent.some((s) => s.bus.id === bus && sendOf(s.lru, s.output.id).readers.some((r) => r.split(' ')[0] === device));
    return free && used ? [{ device, port, bus }] : [];
  });
}

/** The project with the LRUs of the draft wired and sending, and nobody reading yet. What cannot decide a delivery is left out, so that no field of the draft that is still open stops it. */
function wiredUp(at: Setup, x: InstallDraft, sent: Sent[]): Project {
  const also = alsoWired(at, x, sent);
  const bare: InstallDraft = {
    revision: x.revision, typeId: x.typeId, subsystem: '', group: '',
    lrus: x.lrus.map((l) => ({
      id: l.id, name: l.id, title: l.id, channel: '', wires: l.wires, sources: {},
      sends: Object.fromEntries(Object.entries(l.sends).map(([k, s]) => [k, { on: s.on, ports: s.ports, encoding: s.encoding, addresses: {}, readers: [] }])),
    })),
  };
  return triedOut(at.p, JSON.stringify([bare, also]), () => editRecords(at.p, (d, newId) => installAll({ ...at, d }, bare, newId, also)).project);
}
const nameIn = (p: Project, id: string) => p.devices.find((y) => (y.uid ?? y.id) === id)?.id ?? id;
const draftMessage = (p: Project, lru: string, output: string) => keptDesign(p).messages.find((m) => m.publisher === lru && m.output === output)?.id ?? '';

/** LRUs that are there and could read an output, those that it reaches first. */
export function readersFor(at: Setup, x: InstallDraft, sent: Sent[], lru: LruForm, o: InterfaceOutput): Choice[] {
  const p = wiredUp(at, x, sent);
  return readersIn(at.d, p, o.definition, draftMessage(p, lru.id, o.id), { also: x.also ?? {}, chosen: sendOf(lru, o.id).readers });
}
/** LRUs of a design that could read a message with this definition, by the wiring of a project that has the message. */
export function readersIn(d: InstanceDesign, p: Project, definition: string, messageId: string, wiring?: { also: Record<string, string>; chosen: string[] }): Choice[] {
  const names = new Map(p.devices.map((y) => [y.uid ?? y.id, y.id]));
  return reachedFirst(d.devices.flatMap((dev): Choice[] => {
    const name = deviceName(d, dev.id);
    const here = names.get(dev.id) ?? dev.id;
    const one = (key: string, label: string, i?: InterfaceInput) => {
      const arrival = arrivalAt(p, messageId, here, i, '');
      const done = Object.entries(wiring?.also ?? {}).flatMap(([k, bus]) => {
        const port = dev.ports.find((q) => k === wireKey({ device: dev.id, port: q.id }) && !q.bus && permits(i, q));
        const on = p.buses.find((b) => b.id === bus)?.name;
        return port && on && arrival.on.includes(on) ? [{ device: dev.id, port: port.id, bus, text: `Wire ${port.name} of ${here} to ${on} as well`, on: true }] : [];
      });
      if (!wiring?.chosen.includes(key)) return choice(key, label, arrival);
      const wires = [...done, ...wiresFor(p, messageId, here, i).map((w) => ({ ...w, on: false }))];
      if (!done.length) return choice(key, label, arrival, wires);
      const before = dev.ports.some((q) => q.bus && arrival.on.includes(p.buses.find((b) => b.id === q.bus)?.name ?? ''));
      return choice(key, label, arrival, wires, before ? 'port' : 'away');
    };
    if (!interfaceRevision(d, dev.interfaceRevision)) return [one(readerKey(dev.id), name)];
    return inputsOf(d, dev.id).filter((i) => acceptsDefinition(d, i, dev, definition) && !inputIsTaken(d.subscriptions.filter((s) => s.device === dev.id && s.input === i.id)))
      .map((i) => one(readerKey(dev.id, i.id), `${name}, ${i.name}`, i));
  }));
}
/** What an input of one LRU can read: messages that are there, and what the others of this draft send. */
export function sourcesFor(at: Setup, x: InstallDraft, sent: Sent[], lru: LruForm, input: InterfaceInput): Choice[] {
  const { d, own } = at;
  const p = wiredUp(at, x, sent);
  const arrival = (messageId: string) => arrivalAt(p, messageId, nameIn(p, lru.id), input, nameOf(lru, x.lrus.indexOf(lru)));
  return reachedFirst([
    ...d.messages.filter((m) => m.publisher !== undefined && acceptsMessage(d, input, undefined, m.id)).map((m) => choice(m.id, sharesName(d, m) ? sourceLabel(d, m) : messageLabel(d, m), arrival(m.id))),
    ...x.lrus.filter((y) => y !== lru).flatMap((y) => (own?.outputs ?? []).filter((o) => isSent(y, o) && acceptsDefinition(d, input, undefined, o.definition)).map((o) =>
      choice(ownSource(y.id, o.id), `${nameOf(y, x.lrus.indexOf(y))}.${definitionRevision(d, o.definition)?.name ?? o.id}`, arrival(draftMessage(p, y.id, o.id))))),
  ]);
}

// ---------------------------------------------------------------------------
// Checking

export const lruField = (x: LruForm, part: string) => `lru-${x.id}-${part}`;

function headProblems(at: Setup, x: InstallDraft): Problem[] {
  const out: Problem[] = [];
  const add = (field: string, text: string | undefined) => void (text && out.push({ field, text }));
  if (!x.revision) add('revision', 'Choose the interface.');
  else if (!at.own) add('revision', 'That interface is no longer in the project. Choose another.');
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

export function installProblems(p: Project, x: InstallDraft): Record<1 | 2 | 3, Problem[]> {
  const at = lookUp(p, x);
  const one = headProblems(at, x);
  const two = one.length ? [] : wireProblems(at, x);
  return { 1: one, 2: two, 3: one.length || two.length ? [] : sendProblems(at, x) };
}

function inputs(p: Project, x: InstallDraft, step: StepId): Record<string, string> {
  const own = interfaceRevision(keptDesign(p), x.revision);
  return {
    ...(step >= 2 ? { 'the interface': JSON.stringify(own), 'the hardware': x.typeId, 'the list of LRUs': x.lrus.map((l) => l.id).join() } : {}),
    ...(step >= 3 ? { 'the wiring': JSON.stringify(x.lrus.map((l) => l.wires)) } : {}),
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
      name: l.name.trim(), title: l.title.trim(), typeId: x.typeId, interfaceRevision: x.revision, ...(x.subsystem ? { subsystemId: x.subsystem } : {}),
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
    const made = editRecords(p, (d, newId) => installAll({ ...at, d }, x, newId));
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
export function rebaseInstall(p: Project, x: InstallDraft): { draft: InstallDraft; notes: string[] } {
  const d = keptDesign(p);
  const used = usedIds(p);
  const notes: string[] = [];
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
    const [device, port] = key.split(' ');
    const free = buses.has(bus) && d.devices.find((y) => y.id === device)?.ports.some((q) => q.id === port && !q.bus);
    if (!free) notes.push(`A port of ${deviceName(d, device)} that was to be wired as well is no longer free, and is left as it is.`);
    return free;
  });
  return { draft: { ...x, lrus, ...(x.also ? { also: Object.fromEntries(also) } : {}) }, notes: [...new Set(notes)] };
}
