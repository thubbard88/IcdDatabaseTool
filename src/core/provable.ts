import { delayField, fieldRef } from './analogEdit';
import type { AnalogDelay } from './analogDelay';
import { isLimit } from './analogPolicy';
import { priorityOf } from './busBound';
import { frameGap } from './busLoad';
import { sendersOf } from './connections';
import type { ReceiverDelay } from './endToEndDelay';
import { addressProblem, frameAddress, parseAddress } from './frames';
import type { Bus, Frame, Project, Realization } from './model/types';
import type { Place } from './places';
import { builtInProtocols, carriesChannels, carriesLevels, delayRule, payloadLimit, valueOf, withBusTypes } from './protocols';
import { list, messageById, plural, realizationsOn } from './routing';

/**
 * What turns "by estimate" into a limit: the figure that a person can enter, and where. A bus whose order of frames cannot be
 * recorded has none, and then that is said, with what is left. One text for the screens, `release check` and the checker.
 */
export interface Way {
  text: string;
  /** The very field. Absent where there is nothing to enter. */
  place?: Place;
}

/** What is left where a bus has nothing to enter. */
export const OTHER_CONNECTION = 'another connection (a CAN bus, where frame IDs set the order, or a bus that carries only this frame)';
/** The rule in the release policy that such a path is held by. */
export const RULE_LEFT = { estimated: 'the rule for estimates under Own rules of the release policy', unassessed: 'the rule for critical paths without a result under Own rules of the release policy' };

/** The protocols with nothing to enter for the order of their frames: "ARINC 429, Ethernet and RS-422". */
export const withoutOrder = (): string[] => withBusTypes(undefined, () => builtInProtocols().filter((n) => valueOf(delayRule(n))?.kind === 'unknown').sort());

/** What to do about the reason in a release policy. Where nothing can be entered it names both ways that are left. */
export const mendOf = (way: Way, rule: keyof typeof RULE_LEFT): string => (way.place ? way.text : `${way.text} What is left is ${OTHER_CONNECTION}, or ${RULE_LEFT[rule]}.`);
/** Whether a reason leaves the release policy as a way out, so that a screen can lead to it. The form of a reason is held by the server, so it has no field for that. */
export const leavesPolicy = (mend: string): boolean => Object.values(RULE_LEFT).some((x) => mend.includes(x));

/** The way for a delay that is an estimate, or undefined for one that is not. */
export function wayToLimit(p: Project, r: ReceiverDelay | AnalogDelay): Way | undefined {
  if (!r.byEstimate) return undefined;
  return 'kind' in r ? analogWay(r) : withBusTypes(p.busTypes, () => busWay(p, r.path.bus, r.path.bound.status === 'unknown' ? r.path.bound.reason : ''));
}

/** A bus type that says nothing about the order at all gives no delay, whatever is entered for its frames. Undefined for all others. */
export function noDelayOn(p: Project, bus: Bus): Way | undefined {
  return withBusTypes(p.busTypes, () => (!carriesChannels(bus) && !carriesLevels(bus) && delayRule(bus.protocol).status === 'unassessed' ? { text: `Nothing that can be entered for ${bus.protocol} gives a delay on ${bus.name}.` } : undefined));
}

/** Goes through the frames in the order in which boundsOn() in busBound.ts does, so that it names what holds up the limit now. */
function busWay(p: Project, bus: Bus, reason: string): Way {
  const all = realizationsOn(p, bus.name).flatMap((r) => r.frames.map((f) => ({ r, f })));
  const named = ({ r, f }: { r: Realization; f: Frame }) => `frame ${f.id} of ${messageById(p, r.messageId)?.name ?? r.messageId}`;
  const at = ({ r, f }: { r: Realization; f: Frame }, box?: string): Place => ({ screen: 'messages', param: r.messageId, target: { realization: r.id, frame: f.id, ...(box ? { box } : {}) } });
  const priorities = valueOf(delayRule(bus.protocol))?.kind === 'priority';
  // First, as no other figure helps then.
  if (!priorities && all.length > 1) return { text: `The order in which ${bus.name} sends its frames cannot be recorded for ${bus.protocol}, so this stays an estimate whatever is entered.` };

  const unsized = all.find(({ r, f }) => frameGap(p, bus, r, f));
  if (unsized) return { text: `Enter the payload size of ${named(unsized)}.`, place: at(unsized, 'payload') };
  const most = valueOf(payloadLimit(bus));
  const large = most && all.find(({ f }) => (f.payloadBytes ?? 0) > most.bytes);
  if (large) return { text: `Make the payload of ${named(large)} fit into ${most.bytes} bytes.`, place: at(large, 'payload') };
  const shared = all.find(({ r }) => sendersOf(p, r).length > 1);
  if (shared) return { text: `Give each of ${list(sendersOf(p, shared.r))} a frame of its own in the place of ${named(shared)}.`, place: at(shared) };
  const id = (f: Frame) => frameAddress(bus, f);
  const misfit = all.find(({ f }) => parseAddress(id(f)) !== undefined && addressProblem(bus, id(f)));
  if (misfit) return { text: `Correct the frame ID of ${named(misfit)}. ${addressProblem(bus, id(misfit.f))}`, place: at(misfit, 'address') };
  const open = all.filter(({ f }) => parseAddress(id(f)) === undefined);
  if (open.length) return { text: `Enter the frame ID of ${named(open[0])}.${open.length > 1 ? ` ${plural(open.length, 'frame')} on ${bus.name} have none, and each of them needs one.` : ''}`, place: at(open[0], 'address') };
  const twice = all.find(({ f }, i) => all.slice(0, i).some((x) => priorityOf(bus, x.f) === priorityOf(bus, f)));
  if (twice) return { text: `Give ${named(twice)} another frame ID. Another frame on ${bus.name} has the same.`, place: at(twice, 'address') };
  return { text: reason, place: { screen: 'buses', param: bus.name } };
}

function analogWay(r: AnalogDelay): Way {
  const loose = r.terms.filter((t) => t.basis && t.basis !== 'derived' && !isLimit(t.basis));
  const [t] = loose;
  const at = delayField(r.channel, t.end, t.device, t.key);
  return {
    text: `Give the ${t.label.toLowerCase()} of ${t.device} as a datasheet limit; it is ${t.basis} now.${loose.length > 1 ? ` The same goes for ${plural(loose.length - 1, 'other figure')} on this path.` : ''} A measured figure is not enough, as it shows what one unit did.`,
    place: { screen: 'analog', param: r.item.bus.name, target: { realization: r.item.realization.id, channel: r.channel.id, receiver: r.receiver, ...(at ? { field: fieldRef(at.side, at.key) } : {}) } },
  };
}
