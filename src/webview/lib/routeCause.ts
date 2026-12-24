import type { DeviceType, Project } from '../model/types';
import { attachDevice, portNames } from './busEdit';
import { pathsTo } from './connections';
import { singleTransmitter } from './protocols';
import { typeOf } from './ports';
import { busByName, busScreen, busesOf, deviceById, isAttached, list, messageById, realizationsOf, routingIssues, sendingBuses } from './routing';

/** Why a receiver does not get a message, in the words of the finding on Checks, and what would bring it there. */
export interface RouteCause {
  /** The first sentences name the buses and the port that is not there. */
  text: string;
  /** A new port with this name, on this bus, brings the message. */
  attach: { bus: string; port: string }[];
  /** Its LRU type has no free port for these buses that the message would arrive at. */
  full?: { type: DeviceType; buses: string[] };
}

/** Undefined where Checks finds nothing wrong at this receiver. */
export function causeOf(p: Project, messageId: string, receiver: string): RouteCause | undefined {
  const [m, d] = [messageById(p, messageId), deviceById(p, receiver)];
  if (!m || !d) return undefined;
  const issues = routingIssues(p, [m]);
  const own = issues.find((x) => x.kind === 'undelivered' && x.about === receiver);
  if (!own) return undefined;
  // It arrives, only at the wrong port.
  if (own.settled) return { text: own.detail, attach: [] };
  const [on, sending] = [busesOf(realizationsOf(p, m.id)), sendingBuses(p, m.id)];
  const unsent = issues.filter((x) => x.kind === 'no-publisher' || x.kind === 'publisher-off-bus').map((x) => x.detail);
  if (!on.length) return { text: [...unsent.slice(0, 1), `${m.name} is not on a bus yet.`].join(' '), attach: [] };
  if (!sending.length) return { text: [...unsent, own.detail].join(' '), attach: [] };
  const off = sending.filter((bus) => !isAttached(d, bus));
  const text = on.some((bus) => isAttached(d, bus)) ? own.detail : `${m.name} is sent on ${list(sending)}. ${receiver} has no port on ${sending.length > 1 ? 'any of them' : sending[0]}.`;
  const here = off.filter((bus) => busScreen(p, bus) === 'buses');
  // Tried out, so that nothing is offered that leaves the error as it is.
  const attach = here.flatMap((bus) => {
    const role = singleTransmitter(busByName(p, bus)!.protocol) ? 'Receiver' as const : undefined;
    const port = portNames(p, receiver, bus).find((name) => pathsTo(attachDevice(p, bus, receiver, name, role), messageId, receiver).length);
    return port ? [{ bus, port }] : [];
  });
  const type = typeOf(p, d);
  const left = here.filter((bus) => !attach.some((x) => x.bus === bus));
  return { text, attach, ...(type && left.length ? { full: { type, buses: left } } : {}) };
}
