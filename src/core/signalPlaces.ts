import type { Device, Message, Project, Realization, Signal } from './model/types';
import type { AnalogDelay } from './analogDelay';
import { connectionsOf, receiversOf } from './connections';
import { deliveriesOf, type Delivery } from './delivered';
import type { ReceiverDelay } from './endToEndDelay';
import type { Target } from '../webview/lib/router';
import { deviceById, publishersOf, realizationsOf, subscribersOf } from './routing';
import { analogOf, pathsOf } from './shared';
import { sourceOf } from './sources';
import { selectPath } from './timingSelection';

/** Every way a signal takes: the messages that carry it, and each frame or analog channel they put it in. */

export interface Carried {
  message: Message;
  /** There should be one. */
  publishers: string[];
  subscribers: string[];
  /** Who sends it, where several LRUs send the same message definition. */
  source?: string;
  /** Subscribers that no bus or link brings it to. */
  lost: string[];
  places: Delivery[];
  /** On a bus, but nothing there holds the signal. */
  without: Realization[];
}

export function carriedBy(p: Project, s: Signal): Carried[] {
  return p.messages.filter((m) => m.signalIds.includes(s.id)).map((message) => {
    const places = deliveriesOf(p, message.id, s);
    const source = sourceOf(p, message.id);
    return {
      message, publishers: publishersOf(p, message), subscribers: subscribersOf(p, message), places, ...(source === undefined ? {} : { source }),
      lost: connectionsOf(p, message.id).routes.filter((r) => !r.paths.length).map((r) => r.receiver),
      without: realizationsOf(p, message.id).filter((r) => !places.some((d) => d.realization.id === r.id)),
    };
  });
}

export interface Chosen {
  carried: Carried;
  place: Delivery;
  /** Nobody chose it: there is no other. */
  only: boolean;
}

/** The address of one frame or channel, to select it by. */
export const pathTo = (s: Signal, c: Carried, d: Delivery): Target => ({ signal: s.id, message: c.message.id, realization: d.realization.id, ...(d.frame ? { frame: d.frame.id } : { channel: d.channel!.id }) });

/**
 * The place an address names. With none named it is the only one there is,
 * and with several there is no answer: which publisher and which encoding are
 * meant is for the reader to say.
 */
export function chosenPlace(all: Carried[], t: Target): Chosen | undefined {
  const places = all.flatMap((carried) => carried.places.map((place) => ({ carried, place })));
  const at = t.frame ?? t.channel;
  if (t.message || t.realization || at) {
    const fit = places.filter(({ carried, place }) => (!t.message || carried.message.id === t.message) && (!t.realization || place.realization.id === t.realization) && (!at || place.key === at));
    return fit.length === 1 ? { ...fit[0], only: false } : undefined;
  }
  const real = places.filter((x) => !x.place.realization.example);
  return all.length === 1 && real.length === 1 ? { ...real[0], only: true } : undefined;
}

export interface Reach {
  receiver: string;
  device?: Device;
  delay?: ReceiverDelay | AnalogDelay;
  /** Why there is no delay. */
  why?: string;
}

/** Each LRU that gets the signal in this place, with its delay. An example is not part of the design, so it reaches nobody. */
export function reachOf(p: Project, s: Signal, { place: { realization: r, frame, channel } }: Chosen): Reach[] {
  if (r.example) return [];
  const mine = pathsOf(p).filter((x) => x.signal.id === s.id && x.realization.id === r.id);
  const analog = channel && analogOf(p).find((x) => x.channel === channel)?.results;
  const reached = receiversOf(p, r).filter((d) => !channel || channel.receivers.some((e) => e.device === d));
  return reached.map((receiver) => {
    const at = { receiver, device: deviceById(p, receiver) };
    if (channel) {
      const delay = analog?.find((x) => x.receiver === receiver);
      return delay ? { ...at, delay } : { ...at, why: 'The delay of this channel is not worked out.' };
    }
    const found = selectPath(p, mine, undefined, { realization: r.id, frame: frame!.id, signal: s.id, receiver });
    return found && 'result' in found ? { ...at, delay: found.result } : { ...at, why: found?.problem };
  });
}
