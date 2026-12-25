import type { Bus, DeviceType, Frame, PortType, Project } from '../../model/types';
import { editRecords } from '../editRecords';
import { encodingProtocols } from '../eligibility';
import { edit } from '../instances/edit';
import { pinInterface, publishDefinition, publishOutput, setValue, transmit, upgrade } from '../instances/installations';
import { nextLabel } from '../instances/labels';
import { editInterface, reviseFrom } from '../instances/revisions';
import { ownEffect, trialIds } from '../instances/sharedEdit';
import { changeSource, subscribe } from '../instances/subscriptions';
import type { Edited, Encoding, InstalledDevice, InstalledPort, InstanceDesign, InterfaceContent, InterfaceInput, InterfaceRevision, NewId, Note } from '../instances/types';
import { definitionRevision, deviceName, deviceOf, inputIsTaken, interfaceRevision, messageLabel } from '../instances/values';
import { endpointsOf, transmitterFault, transmittersOn, wiringFaults } from '../ports';
import { addressesClash, addressWords, portFits, singleTransmitter } from '../protocols';
import { frameAddress } from '../onWire';
import { sentUnder, strapOf } from '../expected/strapped';
import { list } from '../routing';
import { newUnavailable, refusal } from '../subscribeGuard';
import { acceptsMessage } from '../expected/source';

/**
 * One message from one LRU to others on one bus (issue 370, J1 and J3): which edits follow, in words and as one edit. The
 * words are written by the steps of the edit itself, so what is shown is what is applied.
 */

/** A definition that exists, or the edit of the form of a frame or word. 'new' while that form is not complete. */
export type What = { definition: string } | { enter: (d: InstanceDesign, newId: NewId) => Edited } | 'new';
export interface Between {
  /** Permanent ID of the LRU that sends. */
  from: string;
  /** Permanent IDs of the receivers. None: it is sent, and who reads it comes later. */
  to: string[];
  /** Bus.id */
  bus: string;
  /** Bus.id of each further bus that it goes out on. A receiver takes it on those of all these that it is on, and on `bus` where it is on none. */
  more?: string[];
  what: What;
}
export interface Carried extends Edited {
  /** What is sent and who reads it. */
  does: string[];
  /** What has to change for that. */
  also: string[];
  /** DefinitionRevision.id of the message. */
  definition?: string;
}
export type Way = 'send' | 'receive';

/** Ends the edit. What it says is for the reader. */
class Refused extends Error {}
const refuse = (text: string): never => { throw new Refused(text); };

const typeOf = (d: InstanceDesign, x: InstalledDevice): DeviceType | undefined => d.deviceTypes?.find((t) => t.id === x.typeId);
const portTypeOf = (d: InstanceDesign, x: InstalledDevice, port: InstalledPort): PortType | undefined => typeOf(d, x)?.ports.find((t) => t.id === port.portId);
const against = (way: Way) => (way === 'send' ? 'Receive' : 'Transmit');
/** Whether the port sends, or receives, as things are. A role narrows a port that could do both. */
const does = (type: PortType | undefined, port: Pick<InstalledPort, 'role'>, way: Way): boolean =>
  type?.direction !== against(way) && port.role !== (way === 'send' ? 'Receiver' : 'Transmitter');

export interface PortWay {
  /** InstalledPort.id. Absent: a port that the LRU gets for this. */
  port?: string;
  /** PortType.id, for a port of the hardware that the LRU has no entry for. */
  portId?: string;
  name: string;
  /** Its direction has to become both. */
  turn: boolean;
  /** It is on no bus yet. */
  wire: boolean;
}

/** The next name after one that is there: "A429 RX2" after "A429 RX1". */
function nextPort(taken: string[], like: string): string {
  const [, start, end] = /^(.*?)(\d*)$/s.exec(like)!;
  let n = end ? Number(end) + 1 : 2;
  while (taken.some((x) => x.toLowerCase() === `${start}${n}`.toLowerCase())) n++;
  return `${start}${n}`;
}

/**
 * How an LRU gets at a bus: a port on it that can do this, one that can be made to do both, a free port, or a new one, in
 * that order. `named` are the ports that its description has for the message. A text says why there is no way.
 */
export function portFor(p: Project, d: InstanceDesign, device: InstalledDevice, bus: Bus, way: Way, named: string[] = []): PortWay | string {
  const one = singleTransmitter(bus.protocol);
  if (one && way === 'send') {
    const other = transmittersOn(p, bus).find((e) => e.device !== deviceName(d, device.id));
    if (other) return transmitterFault(bus, other);
  }
  const first = <T,>(all: T[], id: (x: T) => string | undefined) => all.find((x) => named.includes(id(x) ?? '')) ?? all[0];
  let here = device.ports.filter((x) => x.bus === bus.id);
  const shown = p.devices.find((x) => (x.uid ?? x.id) === device.id);
  const ends = shown ? endpointsOf(p, shown) : [];
  // What is wrong with a port on the bus is told now, and not when everything is filled in.
  const wrong = here.map((x) => ends.flatMap((e) => (e.bus === bus.name && e.name === x.name ? wiringFaults(p, e, bus.name) : []))[0]);
  if (here.length && wrong.every((x) => x)) return wrong[0]!;
  here = here.filter((_, i) => !wrong[i]);
  const ready = first(here.filter((x) => does(portTypeOf(d, device, x), x, way)), (x) => x.portId);
  if (ready) return { port: ready.id, name: ready.name, turn: false, wire: false };
  // On a bus with one transmitter, a port is for one direction.
  const turned = one ? undefined : first(here, (x) => x.portId);
  if (turned) return { port: turned.id, name: turned.name, turn: true, wire: false };

  const free = ends.filter((e) => !e.bus && !e.missing && e.type && portFits(bus.protocol, e.type) && !wiringFaults(p, { ...e, role: undefined }, bus.name).length);
  const own = (e: (typeof free)[number]) => (e.index === undefined ? undefined : device.ports[e.index]);
  const type = typeOf(d, device);
  const can = (e: (typeof free)[number]) => does(type?.ports.find((t) => t.id === e.portId), own(e) ?? {}, way);
  const fits = first(free.filter(can), (e) => e.portId) ?? (one ? undefined : first(free, (e) => e.portId));
  if (fits) return { port: own(fits)?.id, portId: fits.portId, name: fits.name, turn: !can(fits), wire: true };

  // One that the hardware got a moment ago, for another LRU of it in the same edit.
  const known = new Set(ends.map((e) => e.portId));
  const added = type?.ports.find((t) => !known.has(t.id) && t.protocol === bus.protocol && does(t, {}, way) && !device.ports.some((x) => x.portId === t.id));
  if (added) return { portId: added.id, name: added.id, turn: false, wire: true };

  const alike = (type?.ports ?? []).filter((x) => x.protocol === bus.protocol);
  const like = alike.filter((x) => x.direction !== against(way)).at(-1)?.id ?? (one ? `${bus.protocol.replace(/[^A-Za-z0-9]/g, '')} ${way === 'send' ? 'TX' : 'RX'}0` : alike.at(-1)?.id ?? `${bus.protocol.replace(/\s/g, '')}0`);
  return { name: nextPort([...(type?.ports ?? []).map((x) => x.id), ...device.ports.map((x) => x.name)], like), turn: false, wire: true };
}

/** The description of the hardware of an LRU that is installed without one. One only: which of several is meant is for a person. */
export function describedBy(d: InstanceDesign, device: InstalledDevice): InterfaceRevision | undefined {
  const all = device.typeId === undefined ? [] : d.interfaces.flatMap((x) => (x.revisions.at(-1)!.typeIds.includes(device.typeId!) ? [x.revisions.at(-1)!] : []));
  return all.length === 1 ? all[0] : undefined;
}
const OUTSIDE: Note['kind'][] = ['output gone', 'input gone', 'source not accepted', 'choose'];

/** The packing of a definition for a bus of this protocol. Of several, one that is in `first`. */
export const packingFor = (p: Project, d: InstanceDesign, definition: string, bus: Bus, first: string[] = []): Encoding | undefined => {
  const r = definitionRevision(d, definition);
  const all = (r?.encodings ?? []).filter((e) => e.frames.length).sort((a, b) => Number(first.includes(b.id)) - Number(first.includes(a.id)));
  const made = (protocol: string) => all.find((e) => encodingProtocols(p, r!, e).includes(protocol));
  // A frame of classic CAN can go on a CAN FD bus.
  return r && (made(bus.protocol) ?? (bus.protocol === 'CAN FD' ? made('CAN') : undefined)
    // One that names no protocol is judged by what it is sent on, and by nothing while it is not.
    ?? (all.length === 1 && !encodingProtocols(p, r, all[0]).length ? all[0] : undefined));
};

const names = (d: InstanceDesign, ids: string[]) => list(ids.map((id) => deviceName(d, id)));
const NEW = 'the new message';

/** The whole edit, step by step on what the one before left. */
function carry(p: Project, before: InstanceDesign, x: Between, newId: NewId): Carried {
  let d = before;
  const notes: Note[] = [];
  const said: { does: string[]; also: string[] } = { does: [], also: [] };
  const also = (text: string) => { if (!said.also.includes(text)) said.also.push(text); };
  const run = (step: (d: InstanceDesign, newId: NewId) => Edited): Edited => {
    const next = step(d, newId);
    if (next.problems.length) refuse(next.problems.join(' '));
    d = next.design;
    notes.push(...next.notes);
    return next;
  };

  /** What is entered makes a message with its signals. The description that the form makes for it is not wanted: where it belongs is decided here. */
  const enter = (): string => {
    if (typeof x.what === 'object' && 'definition' in x.what) return definitionRevision(d, x.what.definition) ? x.what.definition : refuse('That message is no longer in the project. Choose another.');
    const known = new Set(d.definitions.map((y) => y.id));
    const interfaces = d.interfaces;
    if (x.what === 'new') {
      run((y, give) => edit(y, (next) => {
        const id = give('definition');
        next.definitions.push({ id, revisions: [{ id: give('revision', id), label: '1.0', state: 'working', name: NEW, subsystemId: '', signalIds: [], requirements: [], encodings: [{ id: give('encoding', id), name: bus.protocol, frames: [{ id: give('encodingFrame', id), rateHz: 1 }] }] }] });
      }));
    } else {
      run(x.what.enter);
      d = { ...d, interfaces };
    }
    return d.definitions.find((y) => !known.has(y.id))?.revisions[0].id ?? refuse('No message was made.');
  };

  /** Makes the port ready, and gives its ID. */
  const open = (device: string, way: Way, named: string[], bus: Bus): string => {
    const at = deviceOf(d, device)!;
    // The project is that of before: an earlier step can only have wired or turned a port of another LRU, or this very one.
    const how = portFor(p, d, at, bus, way, named);
    if (typeof how === 'string') return refuse(how);
    const name = deviceName(d, device);
    const type = typeOf(d, at);
    const made = how.port === undefined && how.portId === undefined;
    const others = !type ? [] : d.devices.filter((y) => y.id !== device && y.typeId === type.id).map((y) => y.id);
    const shared = others.length ? ` ${names(d, others)} ${others.length === 1 ? 'is' : 'are'} of this hardware too.` : '';
    const portId = how.port === undefined ? how.portId ?? (type ? how.name : undefined) : at.ports.find((y) => y.id === how.port)!.portId;
    const had = type?.ports.find((y) => y.id === portId);
    let id = how.port;
    run((y) => edit(y, (next) => {
      const mine = next.devices.find((z) => z.id === device)!;
      const hardware = next.deviceTypes?.find((t) => t.id === mine.typeId);
      if (made && hardware) hardware.ports.push({ id: how.name, protocol: bus.protocol, direction: singleTransmitter(bus.protocol) ? (way === 'send' ? 'Transmit' : 'Receive') : 'Bidirectional', ...(bus.bitRate ? { rates: [bus.bitRate] } : {}) });
      if (how.turn) { const z = hardware?.ports.find((t) => t.id === portId); if (z?.direction === against(way)) z.direction = 'Bidirectional'; }
      if (id === undefined) {
        id = `P${Math.max(0, ...mine.ports.map((z) => Number(/^P(\d+)$/.exec(z.id)?.[1] ?? 0))) + 1}`;
        mine.ports.push({ id, name: how.name, bus: '', ...(portId === undefined ? {} : { portId }) });
      }
      const port = mine.ports.find((z) => z.id === id)!;
      port.bus = bus.id;
      if (how.turn) delete port.role;
    }));
    if (made) also(`${type ? `${type.name} gets` : `${name} gets`} a new port ${how.name}, as ${name} has none free for ${bus.name}. Check that the hardware has it.${shared}`);
    if (how.wire) also(`Port ${how.name} of ${name} is wired to ${bus.name}.`);
    if (how.turn && had?.direction === against(way)) also(`Port ${had.id} of ${type!.name}: from ${had.direction} to Bidirectional.${shared}${releasedOn(type!.id)}`);
    else if (how.turn) also(`Port ${how.name} of ${name} sends and receives.`);
    return id!;
  };
  const releasedOn = (typeId: string) => {
    const all = d.interfaces.flatMap((y) => y.revisions).filter((r) => r.state === 'released' && r.typeIds.includes(typeId)).map((r) => `${r.name} ${r.label}`);
    return all.length ? ` ${list(all)} ${all.length === 1 ? 'is' : 'are'} released for it.` : '';
  };

  /**
   * Has the specification of an LRU say something. A released revision stays, and only this LRU moves to the new one.
   * False where the LRU has no specification and gets none.
   */
  const specify = (device: string, has: (r: InterfaceRevision) => boolean, change: (c: InterfaceContent, alone: boolean) => InterfaceContent, what: (r: InterfaceRevision, others: string) => string): boolean => {
    const name = deviceName(d, device);
    const own = interfaceRevision(d, deviceOf(d, device)!.interfaceRevision);
    const from = own ?? describedBy(d, deviceOf(d, device)!);
    if (!from) return false;
    const [was, lines, noted] = [d, said.also.length, notes.length];
    let to = from;
    if (!has(from) && from.state === 'released') {
      const owner = d.interfaces.find((y) => y.revisions.some((r) => r.id === from.id))!;
      const newest = owner.revisions.at(-1)!;
      if (newest.state === 'working') to = newest;
      else {
        const label = nextLabel(owner.revisions, from.label);
        run((y, give) => reviseFrom(y, from.id, label, give));
        to = d.interfaces.find((y) => y.id === owner.id)!.revisions.at(-1)!;
      }
      also(`${from.name} ${from.label} is released and stays. ${to === newest ? `${name} moves to revision ${to.label}, which is there already.` : `Revision ${to.label} is made from it, and ${name} moves to it.`}`);
    }
    const others = d.devices.filter((y) => y.interfaceRevision === to.id && y.id !== device).map((y) => y.id);
    if (!has(to)) {
      run((y, give) => editInterface(y, to.id, (c) => change(c, !others.length), give));
      also(what(to, others.length ? ` It is optional, as ${names(d, others)} ${others.length === 1 ? 'has' : 'have'} this specification too.` : ''));
    }
    if (own && own.id !== to.id) run((y, give) => upgrade(y, [device], to.id, give));
    if (!own) {
      const { notes: left } = run((y, give) => pinInterface(y, device, to.id, give));
      const outside = left.filter((n) => n.device === device && OUTSIDE.includes(n.kind)).length;
      if (outside) {
        // Its older messages would each become an error. That is a step of its own, and not of this one.
        d = was; said.also.length = lines; notes.length = noted;
        also(`${name} stays without a specification: ${outside} of the messages it has ${outside === 1 ? 'does' : 'do'} not fit ${from.name} ${from.label}.`);
        return false;
      }
      also(`${name} is put on ${to.name} ${to.label}, the specification of its hardware.`);
    }
    return true;
  };

  const bus = p.buses.find((b) => b.id === x.bus)!;
  const buses = [bus, ...(x.more ?? []).filter((id) => id !== x.bus).map((id) => p.buses.find((b) => b.id === id)!)];
  try {
    if (!deviceOf(d, x.from)) refuse('Choose the LRU that sends it.');
    if (x.to.some((id) => !deviceOf(d, id))) refuse('Choose the LRU that receives it.');
    if (x.to.includes(x.from)) refuse(`${deviceName(d, x.from)} cannot receive what it sends itself.`);
    if (buses.some((b) => !b)) refuse('Choose the bus.');
    const definition = enter();
    const revision = definitionRevision(d, definition)!;
    const title = x.what === 'new' ? NEW : `${revision.name} ${revision.label}`;

    // The sender, on each bus.
    const sender = deviceName(d, x.from);
    // A receiver can be strapped to an ID of its own. It is then sent under that one, a second time where it has to be.
    const strapped = x.to.map((id) => (interfaceRevision(d, deviceOf(d, id)!.interfaceRevision)?.inputs ?? []).filter((i) => i.accepts.includes(definition)).flatMap((i) => strapOf(deviceOf(d, id), i) ?? [])[0]);
    /** One frame, on a bus where each frame has an ID that can be another one. */
    const shared = (on: Bus) => { const frames = addressWords(on).isName ? [] : packingFor(p, d, definition, on)?.frames ?? []; return frames.length === 1 ? frameAddress(on, frames[0] as Frame) ?? '' : undefined; };
    const usual = shared(bus);
    const strap = usual === undefined ? undefined : strapped.find((y) => y);
    // One without an ID of its own waits for that of the definition.
    if (strap !== undefined && strapped.some((y) => !addressesClash(bus, y ?? usual!, strap))) refuse(`${names(d, x.to)} do not wait for the same ID. Send it to them one after the other.`);
    const elsewhere = (m: { id: string }) => strap !== undefined && sentUnder(d, m.id, strap) === false;
    const instances = () => d.messages.filter((m) => m.publisher === x.from && m.definition === definition);
    const again = instances().length > 0 && instances().every(elsewhere);
    /** It needs an ID of its own on this bus. */
    const owned = (on: Bus) => { const its = strap === undefined ? undefined : shared(on); return its !== undefined && !addressesClash(on, its, strap!); };
    const offered = (r: InterfaceRevision | undefined) => r?.outputs.find((o) => o.definition === definition && !instances().some((m) => m.output === o.id && elsewhere(m)));
    const described = () => offered(interfaceRevision(d, deviceOf(d, x.from)!.interfaceRevision) ?? describedBy(d, deviceOf(d, x.from)!));
    const sent = () => { const all = instances().filter((m) => !elsewhere(m)); return all.find((m) => m.output !== undefined && m.output === described()?.id) ?? all[0]; };
    const fresh: Bus[] = [];
    for (const on of buses) {
      // What is there stays as it is.
      if (d.realizations.some((r) => r.messageId === sent()?.id && r.bus === on.id)) { said.does.push(`${sender} sends ${title} on ${on.name} already.`); continue; }
      const packing = x.what === 'new' || !('definition' in x.what) ? revision.encodings[0] : packingFor(p, d, definition, on, described()?.encodings);
      if (!packing) return { ...refusedBy(`${title} has no ${on.protocol} packing, so it cannot go on ${on.name}. Add one under Descriptions, or choose another bus.`, before), definition };
      const out = open(x.from, 'send', described()?.ports ?? [], on);
      const outPort = deviceOf(d, x.from)!.ports.find((y) => y.id === out)!;
      const portId = outPort.portId;
      const own = owned(on);
      const says = specify(x.from,
        (r) => { const o = offered(r); return !!o && o.encodings.includes(packing.id) && (portId === undefined || o.ports.includes(portId)) && (!own || o.configurable.includes('address')); },
        (c, alone) => {
          const o = offered(c as InterfaceRevision);
          const configurable = [...new Set([...(o?.configurable ?? []), ...(own ? ['address' as const] : [])])];
          const more = <T,>(all: T[], y: T | undefined) => (y === undefined || all.includes(y) ? all : [...all, y]);
          return { ...c, outputs: o ? c.outputs.map((y) => (y === o ? { ...o, ports: more(o.ports, portId), encodings: more(o.encodings, packing.id), configurable } : y))
            : [...c.outputs, { id: '', definition, required: alone, ports: more([], portId), encodings: [packing.id], configurable }] };
        },
        (r, others) => `${r.name} ${r.label} sends ${title}${again ? ' a second time' : ''} through ${outPort.name}${own ? ', with an ID that each LRU sets' : ''}.${others}`);
      if (!sent()) { const output = says ? described()!.id : undefined; run((y, give) => (output === undefined ? publishDefinition(y, x.from, definition, give) : publishOutput(y, x.from, output, give))); }
      run((y, give) => transmit(y, sent()!.id, { bus: on.id, port: out, encodingId: packing.id }, give));
      if (own) run((y) => setValue(y, y.realizations.at(-1)!.frames[0].id, 'address', { address: strap }));
      fresh.push(on);
      said.does.push(`${sender} sends ${title} ${again ? 'a second time ' : ''}on ${on.name}, through ${outPort.name}${own ? `, under ${strap} for ${names(d, x.to)}` : ''}.`);
    }
    const message = sent()!;

    // Each receiver. There can be none yet.
    if (!x.to.length) said.does.push('Nobody receives it yet.');
    for (const id of x.to) {
      const name = deviceName(d, id);
      const has = d.subscriptions.find((s) => s.device === id && s.messageId === message.id);
      if (has && !fresh.length) refuse(`${name} receives ${messageLabel(d, message)} already.`);
      /** It reads the one under another ID, which is not meant for it. */
      const old = has || strap === undefined ? undefined : d.subscriptions.find((s) => s.device === id && instances().some((m) => m.id === s.messageId && elsewhere(m)));
      const family = new Set(d.definitions.find((y) => y.revisions.some((r) => r.id === definition))!.revisions.map((r) => r.id));
      const free = (i: InterfaceInput) => (has ?? old ? i.id === (has ?? old)!.input : !inputIsTaken(d.subscriptions.filter((s) => s.device === id && s.input === i.id)));
      /** By the name of the revision, or as it is the same on the wire. */
      const takes = (i: InterfaceInput) => i.accepts.includes(definition) || acceptsMessage(d, i, deviceOf(d, id), message.id);
      const reads = (r: InterfaceRevision | undefined) => r?.inputs.filter(takes) ?? [];
      const now = interfaceRevision(d, deviceOf(d, id)!.interfaceRevision) ?? describedBy(d, deviceOf(d, id)!);
      const taken = reads(now).find((i) => !free(i));
      if (!has && taken && !reads(now).some(free)) {
        const source = d.messages.find((m) => m.id === d.subscriptions.find((s) => s.device === id && s.input === taken.id)?.messageId);
        refuse(`${taken.name} of ${name} has a source already${source ? `, ${messageLabel(d, source)}` : ''}. Change the source under Receives of ${name}.`);
      }
      const mine = buses.filter((b) => deviceOf(d, id)!.ports.some((y) => y.bus === b.id));
      let input: InterfaceInput | undefined;
      const at: string[] = [];
      for (const on of mine.length ? mine : [bus]) {
        const opened = open(id, 'receive', reads(now).filter(free).flatMap((i) => i.ports), on);
        const port = deviceOf(d, id)!.ports.find((y) => y.id === opened)!;
        const arrives = (i: InterfaceInput) => !i.ports.length || port.portId === undefined || i.ports.includes(port.portId);
        /** The input that is to read it: the one of the bus before, else one that accepts it, else one that accepts another revision of it. */
        const meant = (c: InterfaceContent) => {
          const all = c.inputs.filter(free);
          return all.find((i) => i.id === input?.id) ?? all.find((i) => takes(i) && arrives(i)) ?? all.find(takes) ?? all.find((i) => i.accepts.some((a) => family.has(a)));
        };
        let had: InterfaceInput | undefined;
        const spec = specify(id,
          (r) => { had = meant(r); return !!had && takes(had) && arrives(had); },
          (c, alone) => {
            const i = meant(c);
            if (i) return { ...c, inputs: c.inputs.map((y) => (y === i ? { ...i, accepts: takes(i) ? i.accepts : [...i.accepts, definition], ports: arrives(i) ? i.ports : [...i.ports, port.portId!] } : y)) };
            const called = (n: number): string => { const text = n > 1 ? `${revision.name} ${n}` : revision.name; return c.inputs.some((y) => y.name.trim().toLowerCase() === text.toLowerCase()) ? called(n + 1) : text; };
            return { ...c, inputs: [...c.inputs, { id: '', name: called(1), accepts: [definition], required: alone, ports: port.portId === undefined ? [] : [port.portId] }] };
          },
          (r, others) => (had ? `Input ${had.name} of ${r.name} ${r.label} takes ${title} at ${port.name}.` : `${r.name} ${r.label} needs ${title} at ${port.name}.${others}`));
        input = spec ? meant(interfaceRevision(d, deviceOf(d, id)!.interfaceRevision)!) : undefined;
        at.push(port.name);
      }
      if (old) run((y) => changeSource(y, old.id, message.id));
      else if (!has) run((y) => subscribe(y, { messageId: message.id, device: id, ...(input ? { input: input.id } : {}) }));
      said.does.push(`${name} receives it at ${list(at)}${input && input.name !== revision.name ? `, for ${input.name}` : ''}${old ? ', in place of the one it reads now' : ''}.`);
    }
    if (x.what !== 'new' && 'enter' in x.what) {
      const { clashes } = ownEffect(before, d, message.id);
      if (clashes.length) refuse(clashes.join(' '));
    }
    // What the steps did besides: nothing is applied that is not said.
    for (const y of d.signals.filter((z) => !before.signals.some((b) => b.id === z.id))) also(`${y.name} is a new signal.`);
    for (const y of d.subsystems.filter((z) => !before.subsystems.some((b) => b.id === z.id))) also(`${y.name} is a new subsystem.`);
    for (const m of d.messages) {
      const was = before.messages.find((y) => y.id === m.id);
      const now = definitionRevision(d, m.definition);
      if (!was && m.id !== message.id) also(`${messageLabel(d, m)} is a new message too, as the specification of ${deviceName(d, m.publisher!)} requires it. It is on no bus yet.`);
      else if (was && was.definition !== m.definition) also(`${messageLabel(d, m)} moves from revision ${definitionRevision(before, was.definition)?.label} to ${now?.label}.`);
    }
    for (const n of notes) if (n.kind === 'value lost' || n.kind === 'encoding gone') also(n.text);
    return { design: d, problems: [], notes, ...said, definition };
  } catch (e) {
    if (e instanceof Refused) return refusedBy(e.message, before);
    throw e;
  }
}
const refusedBy = (text: string, design: InstanceDesign): Carried => ({ design, problems: [text], notes: [], does: [], also: [] });

/** The one edit. */
export const betweenEdit = (p: Project, x: Between) => (d: InstanceDesign, newId: NewId): Edited => carry(p, d, x, newId);

export interface Plan extends Carried {
  /** The project with it. The same object while it cannot be done, or is not complete. */
  project: Project;
}
/** What follows from a choice, before anything is changed. */
export function planBetween(p: Project, d: InstanceDesign, x: Between): Plan {
  const made = carry(p, d, x, trialIds());
  if (made.problems.length || x.what === 'new') return { ...made, project: p };
  const { project, result } = editRecords(p, () => made);
  // The store refuses these too. Told here, they are known before Apply.
  const refused = result.problems.length ? result.problems : newUnavailable(p, project).map(refusal);
  return refused.length ? { ...made, problems: refused, project: p } : { ...made, project };
}
