import type { Project } from '../../core/model/types';
import { hasDelay, worstFirst, type ReceiverDelay } from './endToEndDelay';
import { frameName, frameSignals } from './frames';
import { notAssessed } from './framing';
import { invalidInput, limitFaults } from './inputFaults';
import { carriesChannels } from '../../core/protocols';
import type { Target } from './router';
import { busByName, deviceById, messageById, receiversOn, signalById } from './routing';
import { fromSource, realizationText } from './sources';
import { untimedReason, type TimingPath } from './timing';

/** Finding the path a link points at. A link that no longer fits is explained, never swapped for another path. */

export interface PathRef {
  realization: string;
  frame: string;
  signal: string;
  receiver: string;
}

export const refOf = (r: ReceiverDelay): PathRef => ({ realization: r.path.realization.id, frame: r.path.frame.id, signal: r.path.signal.id, receiver: r.receiver });
export const refKey = (r: PathRef) => [r.realization, r.frame, r.signal, r.receiver].join('|');
export const findResult = (results: ReceiverDelay[], ref: PathRef) => results.find((r) => refKey(refOf(r)) === refKey(ref));

export type Selection =
  | { result: ReceiverDelay; /** Set when nobody chose this path: why it is the one shown. */ note?: string }
  | { problem: string; choices: ReceiverDelay[] };

/** Least budget left first. The sort is stable, so equal ones keep path order. */
export const byUrgency = (results: ReceiverDelay[]) => [...results].sort(worstFirst);

/** Offered when nobody chose: the first path that is late, else one sent too slowly, else the one with the least left or the longest delay. */
function offer(results: ReceiverDelay[], among: string): Selection {
  const late = results.find((r) => r.late);
  const slow = results.find((r) => r.path.slow);
  const result = late ?? slow ?? byUrgency(results)[0];
  const why = late ? (late.status === 'overloaded' ? 'the first path with no finite delay' : 'the first path over its end-to-end limit') : slow ? 'the first path sent too slowly for its specified delay' : result.limitMs === undefined ? 'the path with the longest delay' : 'the path with the smallest margin';
  return { result, note: `Default selection${among}: ${why}.` };
}

type Wanted = Pick<Target, 'realization' | 'frame' | 'signal' | 'receiver'>;

/** Why no path fits, starting from the widest record that fails. */
function whyNot(p: Project, w: Wanted, param: string | undefined): string {
  const signal = w.signal ? signalById(p, w.signal) : undefined;
  if (w.signal && !signal) return `Signal ${w.signal} is not in this project.`;
  const r = w.realization ? p.realizations.find((x) => x.id === w.realization) : undefined;
  if (w.realization && !r) return `${w.realization} is not on a bus in this project.`;
  if (r?.example) return `${r.id} is an example layout, so it is not timed.`;
  const holder = r ?? p.realizations.find((x) => x.frames.some((f) => f.id === w.frame));
  const frame = holder?.frames.find((f) => f.id === w.frame);
  if (w.frame && !frame) return `Frame ${w.frame} is not in ${r ? r.id : 'this project'}.`;
  const bus = holder && busByName(p, holder.bus);
  if (signal && frame && !frameSignals(p, holder!, frame).signalIds.includes(signal.id)) return `${signal.name} is not carried in ${frameName(bus, frame) || frame.id}.`;
  if (w.receiver && !deviceById(p, w.receiver)) return `LRU ${w.receiver} is not in this project.`;
  if (signal && !hasDelay(signal)) return `${signal.name} has no specified delay, so its delay is not worked out.`;
  if (holder && !bus) return `${holder.id} is on ${holder.bus}, which is not in this project.`;
  if (bus && carriesChannels(bus)) return `${holder!.id} is on ${bus.name}, an analog link. Its delay has no frame to compare: see the tables below, and Analog I/O for every term.`;
  if (bus && notAssessed(bus)) return `${notAssessed(bus)}, so nothing on it can be timed.`;
  const why = frame && bus && untimedReason(p, bus, frame);
  if (why) return `${why}, so it cannot be timed.`;
  const [limit] = signal ? limitFaults(signal) : [];
  if (limit) return `${invalidInput(limit)}.`;
  const message = holder && messageById(p, holder.messageId);
  if (message && bus) {
    const reached = receiversOn(p, message, bus.name);
    if (w.receiver && !reached.includes(w.receiver)) return `${w.receiver} does not receive ${realizationText(p, { messageId: message.id, bus: bus.name })}. Check the route in Routing.`;
    if (!reached.length) return `No LRU receives ${realizationText(p, { messageId: message.id, bus: bus.name })}. Check the route in Routing.`;
  }
  if (!w.signal && param) return `${param} is not a signal in this project.`;
  if (signal) return `${signal.name}${holder ? fromSource(p, holder.messageId) : ''}${w.receiver ? ` to ${w.receiver}` : ''} has no path with a delay to show. Check that a frame carries it and that an LRU receives it.`;
  return 'No path fits this link.';
}

/** The path to show: the one named, one offered by default and labelled so, or an explanation with the valid choices. */
export function selectPath(p: Project, paths: TimingPath[], param?: string, target?: Target): Selection | undefined {
  const results = paths.flatMap((x) => x.results);
  const { realization, frame, receiver } = target ?? {};
  const wanted: Wanted = { realization, frame, receiver, signal: target?.signal ?? param };
  const named = Object.values(wanted).some(Boolean);
  if (!named) return results.length ? offer(results, '') : undefined;
  const fits = (r: ReceiverDelay, keys: (keyof Wanted)[]) => { const ref = refOf(r); return keys.every((k) => !wanted[k] || ref[k] === wanted[k]); };
  const found = results.filter((r) => fits(r, ['realization', 'frame', 'signal', 'receiver']));
  if (found.length === 1) return { result: found[0] };
  if (found.length) return offer(found, `, from ${found.length} that fit this link`);
  const near = [(['signal'] as const), (['frame'] as const), (['realization'] as const), (['receiver'] as const)].map((keys) => (wanted[keys[0]] ? results.filter((r) => fits(r, [...keys])) : [])).find((x) => x.length);
  return { problem: whyNot(p, wanted, param), choices: byUrgency(near ?? results) };
}
