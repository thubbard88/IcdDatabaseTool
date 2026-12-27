import type { Bus, Device, Frame, Project, Signal } from '../../../core/model/types';
import type { DefinitionRevision, Encoding, FrameAssignment, InstalledDevice, InstanceDesign, InterfaceInput, PublishedMessage, Transmission } from '../instances/types';
import { frameOver } from '../instances/values';
import { permits } from '../instances/inputPorts';
import { once as memo } from '../once';
import { frameAddress, isNumeric, layoutSignals, placeOf } from '../onWire';
import { addressChange, addressesClash, addressWords, protocolNames } from '../../../core/protocols';
import { compareOnWire, isCompared, isMismatch, unstatedRows, type WireComparison } from './compare';

/**
 * Whether what an LRU sends is what an input expects (issue 370). An input names the revisions it can read. Another one
 * that is the same on the wire is as good. And a revision that it names can still come under another ID, where the sender
 * sets one of its own. This is the one place that decides it: lists, edits and Checks ask here.
 */

/** Of a design in stored form, or of the records of a project: buses are referred to by ID in both. */
export type WireDesign = Pick<InstanceDesign, 'definitions' | 'messages' | 'realizations'> & { signals: readonly Signal[]; buses: readonly Bus[] };
/** The receiver, with its ports by the ID of the bus. */
export type Unit = Pick<InstalledDevice, 'strapped'> & { ports: readonly { bus: string; portId?: string }[] };

/** One way that a message is sent, held against what the input expects. */
export interface PathCompared {
  /** The ID was not compared, as nobody has said which one this unit has. */
  open: boolean;
  /** Transmission.id. Absent for a message that is on no bus. */
  realization?: string;
  bus: Bus;
  expected: DefinitionRevision;
  compared: WireComparison;
}
export interface Verdict {
  /** The input names the revision, or all that reaches the unit is the same on the wire. */
  accepted: boolean;
  by?: 'name' | 'wire';
  /** What was compared. Empty where nothing could be: no shared signal, or no frame on either side. */
  paths: PathCompared[];
}

/** Finds records of a design that does not change. Whoever asks about many messages makes one, and hands it in. */
export interface Lookup {
  message: (id: string) => PublishedMessage | undefined;
  revision: (id: string) => DefinitionRevision | undefined;
  sent: (messageId: string) => readonly Transmission[];
  /** The messages that go on a bus with this shared frame. */
  using: (frame: string, bus: string) => readonly { messageId: string; frame: FrameAssignment }[];
  /** Two revisions of one definition. */
  siblings: (a: string, b: string) => boolean;
}
const push = <T>(all: Map<string, T[]>, key: string, x: T) => { const own = all.get(key); if (own) own.push(x); else all.set(key, [x]); };
export function lookupOf(d: WireDesign): Lookup {
  const messages = new Map(d.messages.map((m) => [m.id, m]));
  const revisions = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, r] as const)));
  const owner = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, x.id] as const)));
  const sent = new Map<string, Transmission[]>();
  let used: Map<string, { messageId: string; frame: FrameAssignment }[]> | undefined;
  const uses = () => {
    if (used) return used;
    used = new Map();
    for (const r of d.realizations) if (!r.example) for (const frame of r.frames) push(used, `${r.bus} ${frame.of}`, { messageId: r.messageId, frame });
    return used;
  };
  for (const r of d.realizations) push(sent, r.messageId, r);
  return { message: (id) => messages.get(id), revision: (id) => revisions.get(id), sent: (id) => sent.get(id) ?? [], using: (frame, bus) => uses().get(`${bus} ${frame}`) ?? [], siblings: (a, b) => owner.get(a) === owner.get(b) };
}
/** For one question, also about a design that is being edited: nothing is kept. */
const once = (d: WireDesign): Lookup => ({
  message: (id) => d.messages.find((m) => m.id === id),
  revision: (id) => { for (const x of d.definitions) for (const r of x.revisions) if (r.id === id) return r; return undefined; },
  sent: (id) => d.realizations.filter((r) => r.messageId === id),
  using: (of, bus) => d.realizations.filter((r) => !r.example && r.bus === bus).flatMap((r) => r.frames.filter((f) => f.of === of).map((frame) => ({ messageId: r.messageId, frame }))),
  siblings: (a, b) => d.definitions.some((x) => [a, b].every((id) => x.revisions.some((r) => r.id === id))),
});

/** Whether each unit has an ID of its own at the input. A label is the same for all of them. */
const isStrapped = (input: InterfaceInput, bus: Bus) => !!input.configurable?.includes('address') && !addressWords(bus).isName;

/** The frames that this unit expects: with the ID that it is strapped to, where each has its own. */
function framesFor(input: InterfaceInput, unit: Unit | undefined, bus: Bus, frames: Frame[]): { frames: Frame[]; open: boolean } {
  if (!isStrapped(input, bus)) return { frames, open: false };
  const own = unit?.strapped?.find((x) => x.input === input.id)?.address;
  // One ID does not say which of several frames it is of.
  return own?.trim() && frames.length === 1 ? { frames: [{ ...frames[0], ...addressChange(bus, frames[0], own) }], open: false } : { frames, open: true };
}

/** The bus an encoding is made for, by its name or by where it is sent. Undefined where nothing says it. */
const protocolOf = (d: WireDesign, e: Encoding): string | undefined =>
  protocolNames().find((x) => x.toLowerCase() === e.name?.trim().toLowerCase()) ?? d.buses.find((b) => d.realizations.some((r) => r.encodingId === e.id && r.bus === b.id))?.protocol;

/** The signals of which the frames do not say where they are and how they are coded. With one of them, nobody can say that another message is the same. */
const unstatedIn = (d: WireDesign, r: DefinitionRevision, frames: Frame[]) => r.signalIds.filter((id) => !frames.some((f) => {
  if (!f.layout || !layoutSignals(f.layout).includes(id)) return false;
  const s = d.signals.find((x) => x.id === id);
  return !s || !isNumeric(s.type) || !!placeOf(f.layout, id)?.code;
}));

/** One of the ways that an input can read a path. */
interface Candidate { path: PathCompared; whole: boolean; encoding: string }
/**
 * The one that fits. If none does, the one that says most about why: one that states everything before one that does not,
 * and of those the one with the fewest differences. The order in which an input names its revisions says nothing (issue 374).
 */
function nearest(all: Candidate[]): PathCompared {
  const rank = ({ path: { compared: { equal, rows } }, whole }: Candidate) => {
    const [wrong, unknown] = [rows.filter(isMismatch).length, rows.filter((x) => x.unassessed !== undefined).length];
    return [equal ? 0 : 1, whole ? 0 : 1, unknown ? 1 : 0, wrong, unknown, -rows.length];
  };
  const id = (c: Candidate) => `${c.path.expected.id} ${c.encoding}`;
  const [best] = all.map((c) => ({ c, by: rank(c) })).sort((a, b) => a.by.map((x, i) => x - b.by[i]).find((x) => x !== 0) ?? (id(a.c) < id(b.c) ? -1 : 1));
  return best.c.path;
}

function comparedWith(d: WireDesign, input: InterfaceInput, unit: Unit | undefined, bus: Bus, sent: Frame[], revisions: DefinitionRevision[], look: Lookup, own: DefinitionRevision, only?: string): PathCompared | undefined {
  if (!sent.length || !isCompared(bus)) return undefined;
  const all = revisions.flatMap((expected) => expected.encodings.filter((e) => e.frames.length && (only === undefined || e.id === only)).flatMap((e): Candidate[] => {
    const made = only === undefined ? protocolOf(d, e) : bus.protocol;
    if (made !== undefined && made !== bus.protocol) return [];
    const { frames, open } = framesFor(input, unit, bus, e.frames);
    const at = { bus, signals: d.signals, oneRecord: only !== undefined, exactRate: only === undefined && look.siblings(own.id, expected.id) };
    const { rows: told } = compareOnWire(sent, frames, at);
    // Nobody has said which ID this unit has, so none is wrong.
    const compared = open ? told.filter((x) => x.field !== 'address') : told;
    // Of the revision that the input names itself, what is not stated is not stated for the sender either.
    const unstated = only === undefined ? unstatedIn(d, expected, frames) : [];
    const rows = [...compared, ...unstatedRows(unstated, (id) => own.signalIds.includes(id), sent, frames, compared, at)];
    return compared.length ? [{ path: { bus, expected, open, compared: { rows, equal: rows.every((x) => x.same) } }, whole: !unstated.length, encoding: e.id }] : [];
  }));
  return all.length ? nearest(all) : undefined;
}

/**
 * An input that names the definition reads each LRU that sends it. Where another LRU has the ID of the definition on the
 * same bus already, this one has to have its own, so that ID is what comes at the input, and not a mistake.
 */
function withOwnIds(e: Encoding | undefined, r: Transmission, bus: Bus, look: Lookup): Encoding | undefined {
  const ids = (e?.frames ?? []).map((shared) => {
    const own = r.frames.find((f) => f.of === shared.id)?.address;
    const its = frameAddress(bus, shared) ?? '';
    const taken = own !== undefined && look.using(shared.id, bus.id).some((x) => x.messageId !== r.messageId && (x.frame.address === undefined || addressesClash(bus, x.frame.address, its)));
    return taken ? { ...shared, address: own } : shared;
  });
  return e && { ...e, frames: ids };
}

const wholeFrames = (r: Transmission, base: DefinitionRevision | undefined): Frame[] => {
  const shared = new Map(base?.encodings.find((e) => e.id === r.encodingId)?.frames.map((f) => [f.id, f]));
  return r.frames.flatMap((f) => frameOver(f.of === undefined ? undefined : shared.get(f.of), f) ?? []);
};

/** What comes to an input from a message that is there. Without a unit, wherever the message is sent. */
export function verdictOn(d: WireDesign, input: InterfaceInput, unit: Unit | undefined, messageId: string, look = once(d)): Verdict {
  const m = look.message(messageId);
  if (!m) return { accepted: false, paths: [] };
  const named = input.accepts.includes(m.definition);
  const strapped = !!input.configurable?.includes('address');
  const all = look.sent(m.id).filter((r) => !r.example);
  // The usual case costs nothing: the sender sets no value of its own, so what it sends is what the input names.
  const plain = (r: Transmission) => r.frames.every((f) => f.of !== undefined && Object.keys(f).length <= 2);
  if (named && !strapped && all.every(plain)) return { accepted: true, by: 'name', paths: [] };
  const own = look.revision(m.definition);
  if (!own) return { accepted: named, ...(named ? { by: 'name' as const } : {}), paths: [] };
  const expected = named ? [own] : input.accepts.flatMap((id) => look.revision(id) ?? []);
  if (!named && !expected.some((r) => r.signalIds.some((id) => own.signalIds.includes(id)))) return { accepted: false, paths: [] };
  // What reaches ports that the input takes is what counts, then what reaches the unit at all.
  const at = (ports: Unit['ports'] = []) => all.filter((r) => ports.some((p) => p.bus === r.bus));
  const [fits, any] = [at(unit?.ports.filter((p) => permits(input, p))), at(unit?.ports)];
  const here = fits.length ? fits : any;
  const paths = (here.length ? here : all).flatMap((r): PathCompared[] => {
    const bus = d.buses.find((b) => b.id === r.bus);
    const mine = named && bus && !strapped ? [{ ...own, encodings: own.encodings.flatMap((e) => (e.id === r.encodingId ? withOwnIds(e, r, bus, look) ?? [] : [])) }] : expected;
    const x = bus && comparedWith(d, input, unit, bus, wholeFrames(r, own), mine, look, own, named ? r.encodingId : undefined);
    return x ? [{ ...x, realization: r.id }] : [];
  });
  if (named) return { accepted: true, by: 'name', paths };
  return paths.length ? judged(paths) : definitionVerdict(d, input, unit, own.id, look);
}

const judged = (paths: PathCompared[]): Verdict => (paths.length > 0 && paths.every((x) => x.compared.equal) ? { accepted: true, by: 'wire', paths } : { accepted: false, paths });

/** The same for a revision of a definition that nobody sends yet: its frames against those that the input expects, for each protocol. */
export function definitionVerdict(d: WireDesign, input: InterfaceInput, unit: Unit | undefined, definition: string, look = once(d)): Verdict {
  if (input.accepts.includes(definition)) return { accepted: true, by: 'name', paths: [] };
  const own = look.revision(definition);
  const expected = input.accepts.flatMap((id) => look.revision(id) ?? []);
  if (!own || !expected.some((r) => r.signalIds.some((id) => own.signalIds.includes(id)))) return { accepted: false, paths: [] };
  return judged(own.encodings.flatMap((e) => {
    const protocol = protocolOf(d, e);
    const bus = d.buses.find((b) => b.protocol === protocol) ?? (protocol === undefined ? undefined : { name: protocol, id: protocol, protocol, kind: protocol, settings: [], color: '', fill: '', diagram: { kind: 'link', route: 'straight' } } satisfies Bus);
    return (bus && comparedWith(d, input, unit, bus, e.frames, expected, look, own)) ?? [];
  }));
}

export const acceptsMessage = (d: WireDesign, input: InterfaceInput, unit: Unit | undefined, messageId: string, look?: Lookup): boolean => verdictOn(d, input, unit, messageId, look).accepted;
export const acceptsDefinition = (d: WireDesign, input: InterfaceInput, unit: Unit | undefined, definition: string, look?: Lookup): boolean => definitionVerdict(d, input, unit, definition, look).accepted;

/** The same questions of a project on screen, where LRUs and buses go by name. Worked out once for a version of it. */
const onScreen = memo((p: Project) => {
  const d: WireDesign = { definitions: p.records?.definitions ?? [], messages: p.records?.messages ?? [], realizations: p.records?.realizations ?? [], signals: p.signals, buses: p.buses };
  const ids = new Map(p.buses.map((b) => [b.name, b.id]));
  return { d, look: lookupOf(d), ids, known: new Map<string, Verdict>() };
});
export function verdictIn(p: Project, input: InterfaceInput, device: Device, messageId: string): Verdict {
  const { d, look, ids, known } = onScreen(p);
  const key = JSON.stringify([device.id, device.interfaceRevision, input.id, messageId]);
  let v = known.get(key);
  if (!v) known.set(key, (v = verdictOn(d, input, { strapped: device.strapped, ports: device.ports.map((x) => ({ bus: ids.get(x.bus) ?? '', portId: x.portId })) }, messageId, look)));
  return v;
}
