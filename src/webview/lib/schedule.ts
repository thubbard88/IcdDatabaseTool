import type { Bus, Frame, Message, Project, Realization } from '../model/types';
import { frameGap, framesOf } from './busLoad';
import { receiversOf, sendersOf } from './connections';
import { frameSignals } from './frames';
import { portLabel, transmittersOn } from './ports';
import { loadOf, scheduleRule, valueOf, withBusTypes, type ScheduleId, type ScheduleRule } from './protocols';
import { deviceById, list, messageById, publishersOf, realizationsOn, subscribersOf } from './routing';

/** The frames of a bus one by one, for a protocol that lists them so: see ScheduleRule. */

export interface ScheduleRow {
  realization: Realization;
  frame: Frame;
  message: Message;
  id: ScheduleId;
  signals: string[];
  /** The data does not say which signals it carries. */
  ambiguous: boolean;
  senders: string[];
  receivers: string[];
  rateHz?: number;
  /** Share of the bus, by all who send it. Undefined when that is not known; `gap` then says why. */
  pct?: number;
  gap?: string;
  /** Other frames here with the same identifier and source. */
  twins: number;
}

/** Something about who sends on the bus that keeps its load from being verified. */
export interface SenderProblem { level: 'error' | 'warn'; text: string; todo: string; devices: string[] }

export interface Schedule {
  rule: ScheduleRule;
  rows: ScheduleRow[];
  senders: string[];
  receivers: string[];
  problems: SenderProblem[];
  /** Frames sent each second, by all who send them. */
  perSecond: number;
  /** Different identifiers among the rows. */
  ids: number;
  /** Rows whose identifier cannot be used. */
  doubtful: number;
}

const unique = <T>(xs: T[]) => [...new Set(xs)];
const here = (p: Project, bus: Bus) => realizationsOn(p, bus.name).filter((r) => r.frames.length && messageById(p, r.messageId));

/**
 * Who sends this here. Two transmitters on one bus rule each other out, so that nobody counts as able to send: then it is
 * each of them that publishes the message.
 */
const sendersHere = (p: Project, bus: Bus, r: Realization): string[] => {
  const can = sendersOf(p, r);
  const ports = transmittersOn(p, bus);
  return can.length || ports.length < 2 ? can : publishersOf(p, messageById(p, r.messageId)!).filter((d) => ports.some((x) => x.device === d));
};
const receiversHere = (p: Project, bus: Bus, r: Realization): string[] => {
  const can = receiversOf(p, r);
  return can.length || transmittersOn(p, bus).length < 2 ? can : subscribersOf(p, messageById(p, r.messageId)!).filter((d) => deviceById(p, d)?.ports.some((x) => x.bus === bus.name));
};

/** Whoever the ports, the messages or the settings of a bus with one transmitter say that it is, where they do not agree on one. */
export function senderProblems(p: Project, bus: Bus): SenderProblem[] {
  const rule = valueOf(scheduleRule(bus.protocol));
  if (!rule) return [];
  const ports = transmittersOn(p, bus);
  const on = here(p, bus);
  const devices = unique([...ports.map((x) => x.device), ...on.flatMap((r) => sendersHere(p, bus, r))]);
  const out: SenderProblem[] = [];
  if (devices.length > 1 || ports.length > 1) {
    const named = [...ports.map(portLabel), ...devices.filter((d) => !ports.some((x) => x.device === d))];
    out.push({ level: 'error', devices, text: `${list(named)} all transmit on ${bus.name}, which takes one transmitter.`.replace(' all ', named.length === 2 ? ' both ' : ' all '), todo: 'Make the others receivers, or detach them under Attached devices.' });
  } else if (!devices.length) out.push({ level: 'warn', devices: [], text: `No transmitter of ${bus.name} is known.`, todo: 'Attach the LRU that sends here, as Transmitter, under Attached devices.' });
  const told = bus.settings.find(([l]) => l === rule.senderSetting)?.[1].trim();
  const words = (s: string) => ` ${s.toLowerCase()} `;
  if (told && devices.length && !devices.some((d) => words(told).split(/[\s,;()/]+/).join(' ').includes(words(d)))) {
    out.push({ level: 'warn', devices, text: `The setting ${rule.senderSetting} says ${told}, but the ports and messages say ${list(devices)}.`, todo: 'Correct the setting above, or the ports under Attached devices.' });
  }
  for (const r of on) {
    if (!devices.length || sendersHere(p, bus, r).length) continue;
    const m = messageById(p, r.messageId)!;
    const pubs = publishersOf(p, m);
    out.push({
      level: 'warn', devices: pubs, text: pubs.length ? `Nobody sends ${m.name} here: ${list(pubs)} ${pubs.length > 1 ? 'publish' : 'publishes'} it and cannot transmit on ${bus.name}.` : `Nobody publishes ${m.name}, so who sends its ${rule.unit}s is not known.`,
      todo: 'Choose its publisher in Routing.',
    });
  }
  return out;
}

export const scheduleOf = (p: Project, bus: Bus): Schedule | undefined => withBusTypes(p.busTypes, () => {
  const rule = valueOf(scheduleRule(bus.protocol));
  if (!rule) return undefined;
  const on = here(p, bus);
  const rows = on.flatMap((r) => {
    const sent = framesOf(p, bus, r);
    const [senders, receivers] = [sendersHere(p, bus, r), receiversHere(p, bus, r)];
    return r.frames.map((f): ScheduleRow => {
      const load = loadOf(bus, sent.filter((x) => x === f));
      const gap = frameGap(p, bus, r, f) ?? (load.status === 'known' ? undefined : load.reason.replace(/\.$/, ''));
      const { signalIds, ambiguous } = frameSignals(p, r, f);
      return {
        realization: r, frame: f, message: messageById(p, r.messageId)!, id: rule.idOf(f), signals: signalIds, ambiguous: !!ambiguous, senders, receivers, twins: 0,
        ...(f.rateHz > 0 && Number.isFinite(f.rateHz) ? { rateHz: f.rateHz } : {}), ...(gap ? { gap } : load.status === 'known' ? { pct: load.value.pct } : {}),
      };
    });
  });
  const count = new Map<string, number>();
  // Words with one label are told apart by the source in them, where that is recorded.
  const key = ({ id }: ScheduleRow) => (!id.doubt && id.text ? `${id.text}/${id.source ?? ''}` : undefined);
  for (const row of rows) { const k = key(row); if (k) count.set(k, (count.get(k) ?? 0) + 1); }
  for (const row of rows) row.twins = (count.get(key(row) ?? '') ?? 1) - 1;
  // Those that cannot be read come last, in the order of the project.
  rows.sort((a, b) => (a.id.order ?? Infinity) - (b.id.order ?? Infinity) || (a.id.source ?? '').localeCompare(b.id.source ?? ''));
  return {
    rule, rows, perSecond: on.flatMap((r) => framesOf(p, bus, r)).reduce((n, f) => n + f.rateHz, 0), senders: unique([...on.flatMap((r) => sendersHere(p, bus, r)), ...transmittersOn(p, bus).map((x) => x.device)]), receivers: unique(on.flatMap((r) => receiversHere(p, bus, r))),
    problems: senderProblems(p, bus), ids: new Set(rows.flatMap((r) => (!r.id.doubt && r.id.text ? [r.id.text] : []))).size, doubtful: rows.filter((r) => r.id.doubt || !r.id.text).length,
  };
});
