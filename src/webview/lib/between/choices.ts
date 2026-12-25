import type { Bus, Project } from '../../model/types';
import type { InstanceDesign, InstalledDevice, InterfaceInput, InterfaceRevision } from '../instances/types';
import { definitionRevision, deviceName, deviceOf, inputIsTaken, interfaceRevision } from '../instances/values';
import { expectedText } from '../expected/carriers';
import { acceptsDefinition } from '../expected/source';
import { keptDesign } from '../../../storage/records';
import { sentUnder, strapOf } from '../expected/strapped';
import { usesInstances } from '../instances/shown';
import { carriesFrames, packingStyle } from '../protocols';
import { describedBy, packingFor, portFor, type Way } from './plan';

/** The address of the form on a page of its own, below Messages. No message ID has a colon in it. */
export const SEND_MESSAGE = 'send:definition';

/** Whether a project has definitions to choose from that one of before does not have. */
export const canSend = (p: Project): boolean => usesInstances(keptDesign(p));

/* What the form of one message between LRUs offers, with a default for each question and a reason beside what does not fit. */

export interface Offer {
  id: string;
  label: string;
  /** Why it cannot be chosen. */
  why?: string;
}
export interface Group { title: string; offers: Offer[] }

const specOf = (d: InstanceDesign, x: InstalledDevice): InterfaceRevision | undefined => interfaceRevision(d, x.interfaceRevision) ?? describedBy(d, x);

/** What an LRU has to have changed to take part on this bus, in a few words. */
function atBus(p: Project, d: InstanceDesign, x: InstalledDevice, bus: Bus, way: Way): { note?: string; why?: string } {
  const how = portFor(p, d, x, bus, way);
  if (typeof how === 'string') return { why: how };
  if (how.wire) return { note: how.port === undefined && how.portId === undefined ? 'needs a new port' : `${how.name} is free` };
  return how.turn ? { note: `${how.name} only ${way === 'send' ? 'receives' : 'transmits'}` } : {};
}

/** Whether the form can enter a frame or word for this bus. */
export const entersOn = (bus: Bus | undefined): 'word' | 'frame' | undefined =>
  !bus ? undefined : packingStyle(bus) === 'words' ? 'word' : bus.protocol === 'CAN' || bus.protocol === 'CAN FD' ? 'frame' : undefined;

/** Inputs of an LRU that wait for a source, each with the definitions they take. */
const waiting = (d: InstanceDesign, id: string) => {
  const x = deviceOf(d, id);
  return (x && specOf(d, x)?.inputs.filter((i) => {
    const sources = d.subscriptions.filter((s) => s.device === id && s.input === i.id);
    const strap = strapOf(x, i);
    // What comes under another ID than its own is not what it waits for.
    return !inputIsTaken(sources) || (strap !== undefined && sources.every((s) => sentUnder(d, s.messageId, strap) === false));
  })) ?? [];
};

/** What an LRU describes that it sends, and what it sends without that. */
const sendsOf = (d: InstanceDesign, id: string): string[] => {
  const x = deviceOf(d, id);
  return [...new Set([...((x && specOf(d, x)?.outputs.map((o) => o.definition)) ?? []), ...d.messages.filter((m) => m.publisher === id).map((m) => m.definition)])];
};
/** Of these definitions, those that an input takes without naming them: they are the same on the wire. */
const alikeFor = (d: InstanceDesign, id: string, input: InterfaceInput, definitions: string[]) => definitions.filter((x) => !input.accepts.includes(x) && acceptsDefinition(d, input, deviceOf(d, id), x));

/** The LRUs to choose from: those that are on a bus with the others first. With a bus, by that one, and with what each lacks. */
export function lrusFor(p: Project, d: InstanceDesign, way: Way, others: string[], bus?: Bus, definition?: string): Group[] {
  const theirs = new Set(others.flatMap((id) => deviceOf(d, id)?.ports.flatMap((x) => (x.bus ? [x.bus] : [])) ?? []));
  const near: Offer[] = [], far: Offer[] = [];
  for (const x of d.devices.filter((y) => !others.includes(y.id))) {
    const at = bus && atBus(p, d, x, bus, way);
    const spec = definition === undefined || way === 'send' ? undefined : specOf(d, x);
    const unread = spec && !spec.inputs.some((i) => acceptsDefinition(d, i, x, definition!)) ? 'no input accepts it yet' : undefined;
    const notes = [at?.note, unread].filter(Boolean).join(', ');
    const here = x.ports.some((y) => (bus ? y.bus === bus.id : theirs.has(y.bus)));
    (here ? near : far).push({ id: x.id, label: `${deviceName(d, x.id)}${notes ? `: ${notes}` : ''}`, ...(at?.why ? { why: at.why } : {}) });
  }
  return [
    { title: bus ? `On ${bus.name}` : `On a bus with ${others.map((id) => deviceName(d, id)).join(', ')}`, offers: near },
    { title: bus ? `Not on ${bus.name}` : 'Other LRUs', offers: far },
  ].filter((g) => g.offers.length);
}

/** The buses, those that all of them are on first, also one that cannot be used, so that its reason is seen. What fits a message that a receiver waits for goes before the rest. */
export function busesFor(p: Project, d: InstanceDesign, from: string, to: string[]): (Offer & { on: number })[] {
  const all = [from, ...to].flatMap((id) => deviceOf(d, id) ?? []);
  const wanted = to.flatMap((id) => waiting(d, id).flatMap((i) => i.accepts));
  return p.buses.filter((b) => carriesFrames(b)).map((bus) => {
    const off = all.filter((x) => !x.ports.some((y) => y.bus === bus.id));
    const sender = deviceOf(d, from);
    // Another receiver can be on another bus, but one that is on this one has to be able to use it.
    const why = (sender && atBus(p, d, sender, bus, 'send').why) ?? to.flatMap((id) => { const x = deviceOf(d, id); return x && !off.includes(x) ? atBus(p, d, x, bus, 'receive').why ?? [] : []; })[0];
    const fits = wanted.some((id) => packingFor(p, d, id, bus));
    const turned = all.filter((x) => !off.includes(x) && atBus(p, d, x, bus, x.id === from ? 'send' : 'receive').note).length;
    return {
      id: bus.id, on: all.length - off.length, order: [off.length, why ? 1 : 0, fits ? 0 : 1, turned],
      label: `${bus.name}${off.length ? `: ${off.map((x) => deviceName(d, x.id)).join(', ')} ${off.length === 1 ? 'is' : 'are'} not on it` : ''}`, ...(why ? { why } : {}),
    };
  }).sort((a, b) => a.order.map((n, i) => n - b.order[i]).find((n) => n) ?? 0).map(({ order: _order, ...x }) => x);
}
/** The other buses that a message has a packing for. */
export const moreBuses = <T extends Offer>(p: Project, d: InstanceDesign, definition: string, bus: Bus, all: T[]): T[] =>
  all.filter((x) => { const other = p.buses.find((b) => b.id === x.id); return other && other.id !== bus.id && packingFor(p, d, definition, other); });
/** The bus to begin with: one that a receiver is on too. Without a receiver, one that the sender is on. */
export const firstBus = (offers: ReturnType<typeof busesFor>, to: string[]): string => offers.find((x) => !x.why && x.on > (to.length ? 1 : 0))?.id ?? '';

/** What can be sent there: what a receiver waits for, what the sender describes, and any other definition that fits the bus. */
export function messagesFor(p: Project, d: InstanceDesign, from: string, to: string[], bus: Bus): Group[] {
  const seen = new Set<string>();
  const label = (id: string) => { const r = definitionRevision(d, id)!; return `${r.name} ${r.label}`; };
  const offers = (ids: string[], more?: (id: string) => string): Offer[] => ids.flatMap((id) => {
    if (seen.has(id) || !packingFor(p, d, id, bus)) return [];
    seen.add(id);
    return [{ id, label: `${label(id)}${more?.(id) ?? ''}` }];
  });
  const sender = deviceOf(d, from);
  const own = sendsOf(d, from);
  const expected = to.flatMap((id) => { const inputs = waiting(d, id); return [{
    title: `${deviceName(d, id)} expects`,
    offers: [
      // What the sender has already goes first: nothing new is made for it.
      ...inputs.flatMap((i) => offers(alikeFor(d, id, i, own), () => `, the same on the wire as ${i.name} expects`)),
      ...offers(inputs.flatMap((i) => i.accepts), (def) => { const i = inputs.find((y) => y.accepts.includes(def))!; return i.name === definitionRevision(d, def)!.name ? '' : `, for ${i.name}`; }),
    ],
  }]; });
  return [
    ...expected,
    { title: `${sender ? deviceName(d, from) : 'The sender'} sends or describes`, offers: offers(own) },
    { title: 'Others in the project', offers: offers(d.definitions.flatMap((x) => x.revisions.map((r) => r.id)).sort((a, b) => label(a).localeCompare(label(b))), (id) => { const by = expectedText(d, id); return by ? `, ${by}` : ''; }) },
  ].filter((g) => g.offers.length);
}
export const NEW_MESSAGE = 'new';
/**
 * What to begin with: the one message that the receivers wait for, else the one that the sender describes and has on no bus
 * yet, else a new one. Several are for a person, and so is all of it without a receiver.
 */
export function firstMessage(d: InstanceDesign, groups: Group[], from: string, to: string[], bus: Bus): string {
  if (!to.length) return '';
  const offered = new Set(groups.flatMap((g) => g.offers.map((x) => x.id)));
  const only = (ids: string[]) => [...new Set(ids)].filter((id) => offered.has(id));
  const own = sendsOf(d, from).filter((id) => offered.has(id));
  const expected = only(to.flatMap((id) => waiting(d, id).flatMap((i) => { const alike = alikeFor(d, id, i, own); return alike.length ? alike : i.accepts; })));
  const sender = deviceOf(d, from);
  const unsent = only((sender && specOf(d, sender)?.outputs.map((o) => o.definition)) ?? []).filter((id) => !d.messages.some((m) => m.publisher === from && m.definition === id && d.realizations.some((r) => r.messageId === m.id)));
  const all = expected.length ? expected : unsent;
  return all.length === 1 ? all[0] : all.length || !entersOn(bus) ? '' : NEW_MESSAGE;
}
