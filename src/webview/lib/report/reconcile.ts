import type { Message, Project } from '../../../core/model/types';
import type { AnalogDelay } from '../analogDelay';
import { pathsTo, type Path } from '../connections';
import type { ReceiverDelay } from '../endToEndDelay';
import { frameName, frameSignals } from '../frames';
import { notAssessed } from '../framing';
import { invalidInput, limitFaults } from '../inputFaults';
import { evaluateRoute } from '../interfaces';
import { carriesChannels } from '../../../core/protocols';
import { busByName, busesOf, list, publishersOf, realizationsOf, routingIssues, signalById, subscribersOf, type RoutingIssue } from '../routing';
import { untimedReason } from '../timing';

/**
 * Holds what was asked for against what could be modelled. Each signal of each
 * message is one subscription for each LRU that subscribes to it. It either has
 * a modelled path or it appears here with every reason why not.
 */

export interface Subscription {
  signalId: string;
  signal: string;
  messageId: string;
  message: string;
  /** The LRU it is from. */
  publisher: string;
  receiver: string;
  /** Has at least one modelled path. */
  modelled: boolean;
  /** Buses it is modelled on, or those that carry the message when it is not modelled. */
  buses: string[];
  /** Why there is no modelled path. Empty when there is one. */
  reasons: string[];
  /** Other routes that carry it and could not be timed, although one route is modelled. */
  routesLeftOut: string[];
}

export const subscriptionKey = (messageId: string, signalId: string, receiver: string) => [messageId, signalId, receiver].join('|');

const sentence = (text: string) => text.trim().replace(/\.$/, '');

/** Why the message does not reach this receiver at all, or undefined when it does. */
function noRoute(p: Project, m: Message, receiver: string, buses: string[], issues: RoutingIssue[]): string | undefined {
  if (!publishersOf(p, m).length) return 'No LRU publishes the message';
  if (!buses.length) return 'The message is not put on any bus';
  if (pathsTo(p, m.id, receiver).length) return undefined;
  const why = issues.find((i) => i.messageId === m.id && i.kind === 'undelivered' && i.about === receiver)?.text ?? 'the publisher cannot send to it.';
  const route = evaluateRoute(p, m.id, receiver);
  return `No route. ${sentence(why)}. Route status: ${route.status.toLowerCase()}${route.missing.length ? `. To do: ${sentence(route.missing.join(' '))}` : ''}`;
}

/** The frames or analog channels that bring one signal to a receiver, and what keeps them from being timed. */
function carriers(p: Project, signalId: string, receiver: string, paths: Path[]): { carried: boolean; faults: string[] } {
  const faults: string[] = [];
  let carried = false;
  for (const { realization: r } of paths) {
    const bus = busByName(p, r.bus);
    if (!bus) { faults.push(`${r.bus} is not in the project`); continue; }
    if (carriesChannels(bus)) {
      if (!r.channels?.length) faults.push(`${r.id} on ${r.bus} has no channels`);
      for (const c of r.channels?.filter((x) => x.signalId === signalId) ?? []) {
        carried = true;
        if (!c.receivers.some((x) => x.device === receiver)) faults.push(`${c.id} on ${r.bus} has no input at ${receiver}`);
      }
      continue;
    }
    if (!r.frames.length) faults.push(`${r.id} on ${r.bus} has no frames`);
    for (const f of r.frames) {
      const name = frameName(bus, f) || f.id;
      const member = frameSignals(p, r, f);
      if (member.ambiguous) { faults.push(`${name} on ${r.bus} does not say which signals it carries`); continue; }
      if (!member.signalIds.includes(signalId)) continue;
      carried = true;
      const why = notAssessed(bus);
      if (why) faults.push(why);
      if (!(f.rateHz > 0)) faults.push(`${name} on ${bus.name} has no valid rate`);
      const untimed = why || !(f.rateHz > 0) ? undefined : untimedReason(p, bus, f);
      if (untimed) faults.push(untimed);
      const signal = signalById(p, signalId);
      const [limit] = signal ? limitFaults(signal) : [];
      if (limit) faults.push(invalidInput(limit));
    }
  }
  return { carried, faults: [...new Set(faults)] };
}

export function reconcile(p: Project, results: ReceiverDelay[], analog: AnalogDelay[] = []): Subscription[] {
  const modelled = new Map<string, Set<string>>();
  const note = (messageId: string, signalId: string, receiver: string, bus: string) => {
    const key = subscriptionKey(messageId, signalId, receiver);
    modelled.set(key, (modelled.get(key) ?? new Set()).add(bus));
  };
  for (const r of results) note(r.path.message.id, r.path.signal.id, r.receiver, r.path.bus.name);
  for (const r of analog) note(r.item.realization.messageId, r.channel.signalId, r.receiver, r.item.bus.name);
  const issues = routingIssues(p);
  return p.messages.flatMap((m) => {
    const buses = busesOf(realizationsOf(p, m.id));
    const publisher = list(publishersOf(p, m)) || 'No publisher';
    return subscribersOf(p, m).flatMap((receiver) => {
      const unreachable = noRoute(p, m, receiver, buses, issues);
      const paths = unreachable ? [] : pathsTo(p, m.id, receiver);
      const usable = busesOf(paths);
      return m.signalIds.map((signalId): Subscription => {
        const signal = signalById(p, signalId);
        const on = modelled.get(subscriptionKey(m.id, signalId, receiver));
        const { carried, faults } = carriers(p, signalId, receiver, paths);
        const reasons: string[] = [];
        if (!on) {
          if (!signal) reasons.push(`Signal ${signalId} is not in the catalogue`);
          else if (signal.latencyMs === undefined && signal.endToEndMs === undefined) reasons.push('Neither a specified delay nor an end-to-end limit is set');
          if (unreachable) reasons.push(unreachable);
          else if (!carried && !faults.length) reasons.push(`No ${usable.every((b) => { const at = busByName(p, b); return !!at && carriesChannels(at); }) ? 'channel' : 'frame'} on ${list(usable)} carries it`);
          reasons.push(...faults);
          if (!reasons.length) reasons.push('The timing model gave no result for it');
        }
        return {
          signalId, signal: signal?.name ?? signalId, messageId: m.id, message: m.name, publisher, receiver, modelled: !!on,
          buses: on ? [...on] : usable.length ? usable : buses, reasons, routesLeftOut: on ? faults : [],
        };
      });
    });
  });
}
