import type { Bus, Device, Frame, Project, Signal } from '../../model/types';
import type { DefinitionRevision, Encoding, InstalledDevice, InstanceDesign, InterfaceInput, PublishedMessage, Transmission } from '../instances/types';
import { frameOver } from '../instances/values';
import { once as memo } from '../once';
import { addressChange, addressWords, protocolNames } from '../protocols';
import { compareOnWire, isCompared, type WireComparison } from './compare';

/**
 * Whether what an LRU sends is what an input expects (issue 370). An input names the revisions it can read. Another one
 * that is the same on the wire is as good. And a revision that it names can still come under another ID, where the sender
 * sets one of its own. This is the one place that decides it: lists, edits and Checks ask here.
 */

/** Of a design in stored form, or of the records of a project: buses are referred to by ID in both. */
export type WireDesign = Pick<InstanceDesign, 'definitions' | 'messages' | 'realizations'> & { signals: readonly Signal[]; buses: readonly Bus[] };
/** The receiver, with its ports by the ID of the bus. */
export type Unit = Pick<InstalledDevice, 'strapped'> & { ports: readonly { bus: string }[] };

/** One way that a message is sent, held against what the input expects. */
export interface PathCompared {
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
  /** Two revisions of one definition. */
  siblings: (a: string, b: string) => boolean;
}
export function lookupOf(d: WireDesign): Lookup {
  const messages = new Map(d.messages.map((m) => [m.id, m]));
  const revisions = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, r] as const)));
  const owner = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, x.id] as const)));
  const sent = new Map<string, Transmission[]>();
  for (const r of d.realizations) { const own = sent.get(r.messageId); if (own) own.push(r); else sent.set(r.messageId, [r]); }
  return { message: (id) => messages.get(id), revision: (id) => revisions.get(id), sent: (id) => sent.get(id) ?? [], siblings: (a, b) => owner.get(a) === owner.get(b) };
}
/** For one question, also about a design that is being edited: nothing is kept. */
const once = (d: WireDesign): Lookup => ({
  message: (id) => d.messages.find((m) => m.id === id),
  revision: (id) => { for (const x of d.definitions) for (const r of x.revisions) if (r.id === id) return r; return undefined; },
  sent: (id) => d.realizations.filter((r) => r.messageId === id),
  siblings: (a, b) => d.definitions.some((x) => [a, b].every((id) => x.revisions.some((r) => r.id === id))),
});

/** The frames that this unit expects: with the ID that it is strapped to, where each has its own. */
function framesFor(input: InterfaceInput, unit: Unit | undefined, bus: Bus, frames: Frame[]): { frames: Frame[]; open: boolean } {
  if (!input.configurable?.includes('address') || frames.length !== 1 || addressWords(bus).isName) return { frames, open: false };
  const own = unit?.strapped?.find((x) => x.input === input.id)?.address;
  return own?.trim() ? { frames: [{ ...frames[0], ...addressChange(bus, frames[0], own) }], open: false } : { frames, open: true };
}

/** The bus an encoding is made for, by its name or by where it is sent. Undefined where nothing says it. */
const protocolOf = (d: WireDesign, e: Encoding): string | undefined =>
  protocolNames().find((x) => x.toLowerCase() === e.name?.trim().toLowerCase()) ?? d.buses.find((b) => d.realizations.some((r) => r.encodingId === e.id && r.bus === b.id))?.protocol;

const least = (all: PathCompared[]) => all.reduce((a, b) => (b.compared.rows.filter((x) => !x.same).length < a.compared.rows.filter((x) => !x.same).length ? b : a));

function comparedWith(d: WireDesign, input: InterfaceInput, unit: Unit | undefined, bus: Bus, sent: Frame[], revisions: DefinitionRevision[], look: Lookup, own: DefinitionRevision, only?: string): PathCompared | undefined {
  if (!sent.length || !isCompared(bus)) return undefined;
  const all = revisions.flatMap((expected) => expected.encodings.filter((e) => e.frames.length && (only === undefined || e.id === only)).flatMap((e): PathCompared[] => {
    const made = only === undefined ? protocolOf(d, e) : bus.protocol;
    if (made !== undefined && made !== bus.protocol) return [];
    const { frames, open } = framesFor(input, unit, bus, e.frames);
    const whole = compareOnWire(sent, frames, { bus, signals: d.signals, exactRate: only === undefined && look.siblings(own.id, expected.id) });
    // Nobody has said which ID this unit has, so none is wrong.
    const rows = open ? whole.rows.filter((x) => x.field !== 'address') : whole.rows;
    return rows.length ? [{ bus, expected, compared: { rows, equal: rows.every((x) => x.same) } }] : [];
  }));
  return all.length ? least(all) : undefined;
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
  const here = all.filter((r) => unit?.ports.some((p) => p.bus === r.bus));
  const paths = (here.length ? here : all).flatMap((r): PathCompared[] => {
    const bus = d.buses.find((b) => b.id === r.bus);
    const x = bus && comparedWith(d, input, unit, bus, wholeFrames(r, own), expected, look, own, named ? r.encodingId : undefined);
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
  if (!v) known.set(key, (v = verdictOn(d, input, { strapped: device.strapped, ports: device.ports.map((x) => ({ bus: ids.get(x.bus) ?? '' })) }, messageId, look)));
  return v;
}
