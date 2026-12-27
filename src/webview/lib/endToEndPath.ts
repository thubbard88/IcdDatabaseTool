import type { Message, Project, Signal } from '../../core/model/types';
import type { AnalogDelay } from './analogDelay';
import { pathsByMessage, type SignalPath } from './bindings/paths';
import type { ScreenId } from './checks';
import { connectionsOf, pathsTo } from './connections';
import { DELIVERY_VERDICT, worstVerdict, type Verdict } from './verdict';
import type { DeliveryRoute, DeliveryState } from './deliveries';
import { carriersOf, type Carrier } from './bindings/resolve/routes';
import { neededBy, timedOut } from './expected/limits';
import { deliveriesOf as signalRows, type ValueRow } from './delivered';
import type { ReceiverDelay } from './endToEndDelay';
import type { Target } from './router';
import { frameAddress, frameName } from './frames';
import { addressWords } from '../../core/protocols';
import { lostPathsTo, type LostPath } from './lostPaths';
import { publishersOf, subscribersOf } from './routing';
import { analogOf, deliveriesOf } from './shared';

/**
 * One signal of one installed LRU along one physical path, for the End to end screen (issue 321). It only picks and
 * joins: the deliveries, states and delays are those of Checks (`deliveriesOf` of shared.ts, which times with
 * Timing), the variables are those of the physical paths, and the rate, range and resolution rows are those of
 * delivered.ts. Nothing is worked out here.
 */

export interface LruSignal { signal: Signal; role: 'sends' | 'receives' }

/** The signals an LRU sends, then those it receives, each once. */
export function signalsOfLru(p: Project, device: string): LruSignal[] {
  const signalOf = new Map(p.signals.map((s) => [s.id, s]));
  const out = new Map<string, LruSignal>();
  for (const role of ['sends', 'receives'] as const) {
    for (const m of p.messages) {
      if (!(role === 'sends' ? publishersOf(p, m) : subscribersOf(p, m)).includes(device)) continue;
      for (const id of m.signalIds) {
        const signal = signalOf.get(id);
        if (signal && !signal.retiredBy && !out.has(id)) out.set(id, { signal, role });
      }
    }
  }
  return [...out.values()];
}

export interface Choice {
  key: string;
  signal: Signal;
  message: Message;
  sender?: string;
  /** Absent when no LRU subscribes. */
  receiver?: string;
  /** Absent when nothing brings the signal there. */
  route?: DeliveryRoute;
  /** The physical path at each end, which its variable belongs to. */
  tx?: SignalPath;
  rx?: SignalPath;
  /** It was to arrive this way too, and does not, while another way brings the message (lostPaths.ts). There is no `route`. */
  lost?: LostPath & { carrier: Carrier };
  /** As Checks has it. Absent without a receiver. */
  state?: DeliveryState;
  reasons: string[];
}

const carrierOf = (r: DeliveryRoute) => (r.frame ?? r.channel)!.id;
/** The ID of the frame or channel of a choice. */
export const frameOf = (c: Omit<Choice, 'key'>): string | undefined => (c.route ? carrierOf(c.route) : c.lost?.carrier.id ?? c.tx?.frameId);
/** The name of the port where it arrives, or was to. */
export const portOf = (c: Omit<Choice, 'key'>): string | undefined => c.rx?.portName ?? (c.lost && ([...new Set(c.lost.ports.flatMap((x) => x.name ?? []))].join(' and ') || undefined));
const keyOf = (c: Omit<Choice, 'key'>) => JSON.stringify([c.message.id, c.sender ?? '', c.receiver ?? '', frameOf(c) ?? '', portOf(c) ?? '']);

/** The address of a path, so that a link, Back and the way back from a repair find it again. */
export const targetOf = (c: Choice): Target => ({
  signal: c.signal.id, message: c.message.id, publisher: c.sender, receiver: c.receiver, frame: frameOf(c), port: portOf(c),
});

/** Each way of one signal that begins or ends at this LRU. Two physical paths are two choices. */
export function choicesOf(p: Project, device: string, signalId: string): Choice[] {
  const signal = p.signals.find((s) => s.id === signalId);
  if (!signal) return [];
  const out = new Map<string, Choice>();
  const add = (c: Omit<Choice, 'key'>) => { const key = keyOf(c); out.set(key, { key, ...c }); };
  for (const d of deliveriesOf(p).signals) {
    if (d.signal.id !== signalId || (d.receiver !== device && !d.publishers.includes(device))) continue;
    const { message, receiver } = d;
    const senders = d.publishers.includes(device) ? [device] : d.publishers;
    const sent = senders.map((lru) => ({ lru, paths: pathsByMessage(p, lru, signalId, message.id) }));
    if (!d.routes.length) add({ signal, message, sender: senders[0], receiver, state: d.state, reasons: d.reasons });
    for (const route of d.routes) {
      const from = sent.find((x) => x.paths.some((t) => t.frameId === carrierOf(route))) ?? sent[0];
      const tx = from?.paths.find((t) => t.frameId === carrierOf(route));
      const received = pathsByMessage(p, receiver, signalId, message.id).filter((x) => x.frameId === carrierOf(route));
      for (const rx of received.length ? received : [undefined]) add({ signal, message, sender: from?.lru, receiver, route, tx, rx, state: route.state, reasons: route.reasons });
    }
    // After those that work, so that the page still opens on one of them.
    for (const lost of lostPathsTo(p, message.id, receiver)) {
      for (const carrier of carriersOf(p, lost.realization)) {
        if (!carrier.signals.includes(signalId)) continue;
        const from = sent.find((x) => x.paths.some((t) => t.frameId === carrier.id)) ?? sent[0];
        add({ signal, message, sender: from?.lru, receiver, tx: from?.paths.find((t) => t.frameId === carrier.id), lost: { ...lost, carrier }, state: 'disconnected', reasons: [] });
      }
    }
  }
  // What the LRU sends and nobody takes is a path too.
  for (const message of p.messages) {
    if (!message.signalIds.includes(signalId) || !publishersOf(p, message).includes(device)) continue;
    const mine = [...out.values()].filter((c) => c.message.id === message.id);
    const loose = pathsByMessage(p, device, signalId, message.id).filter((t) => !mine.some((c) => c.tx?.frameId === t.frameId));
    for (const tx of loose) add({ signal, message, sender: device, tx, reasons: [] });
    if (!mine.length && !loose.length) add({ signal, message, sender: device, reasons: [] });
  }
  return [...out.values()];
}

/** The bus of a choice, by name. */
export const busOf = (c: Choice): string | undefined => c.route?.bus.name ?? c.lost?.realization.bus ?? c.tx?.bus;

/** The ports of the sender by which this path leaves it, as connections.ts has them. None where nothing brings it. */
export function txPorts(p: Project, c: Choice): string {
  if (c.lost) return [...new Set(connectionsOf(p, c.message.id).sent.find((x) => x.realization === c.lost!.realization)?.senders.filter((e) => e.device === c.sender).map((e) => e.name))].join(' and ');
  if (!c.route || !c.receiver) return '';
  const ends = pathsTo(p, c.message.id, c.receiver).find((x) => x.realization === c.route!.realization)?.from ?? [];
  return [...new Set(ends.filter((e) => e.device === c.sender).map((e) => e.name))].join(' and ');
}

/** The frame or channel of a choice in words: "0x18F", "AirData · 0x18F". */
export function frameText(p: Project, c: Choice): string {
  const bus = p.buses.find((b) => b.name === busOf(c));
  const frame = c.route?.frame ?? c.lost?.carrier.frame ?? p.realizations.find((r) => r.id === c.tx?.transmission)?.frames.find((f) => f.id === c.tx?.frameId);
  if (frame && bus) {
    const name = frameName(bus, frame), address = frameAddress(bus, frame);
    // A word is called by its label, so the label is not said again.
    return (addressWords(bus).isName ? name || address : [...new Set([name, address])].filter(Boolean).join(' · ')) || frame.id;
  }
  const channel = c.route?.channel?.id ?? c.lost?.carrier.channel?.id ?? (c.tx?.channel ? c.tx.frameId : undefined);
  return channel ? `channel ${channel}` : '';
}

export const isAnalog = (r: ReceiverDelay | AnalogDelay): r is AnalogDelay => 'kind' in r;

/**
 * The rows of the Signals page for the frame or channel of this path: those of this receiver and this sender. They judge
 * what is sent. Where nothing arrives there is nothing to judge, so none of them is given, and never a pass. Of what no
 * LRU receives, only the rows that do not pass stay.
 */
/** The send rate at a receiver that stops waiting before the next frame comes. */
function lateFor(p: Project, c: Choice, row: ValueRow): ValueRow {
  const f = row.key === 'rate' && c.receiver ? c.route?.realization.frames.find((x) => x.id === frameOf(c)) : undefined;
  const late = f && timedOut(p, c.route!.realization, f.rateHz).find((x) => x.receiver === c.receiver);
  return late ? { ...row, verdict: 'fails', text: `${row.verdict === 'fails' ? `${row.text} ` : ''}${c.receiver} times out after ${late.timeoutMs} ms, before the next one comes.` } : row;
}

export function valueRowsOf(p: Project, c: Choice): ValueRow[] {
  if (!c.route && c.receiver) return [];
  const frame = frameOf(c);
  const needs = c.receiver ? neededBy(p, c.message.id, [c.receiver], c.signal) : undefined;
  const rows = (signalRows(p, c.message.id, needs?.signal ?? c.signal).find((d) => (d.frame ?? d.channel)?.id === frame)?.rows ?? []).map((r) => lateFor(p, c, r));
  // On an analog link there is a row for each LRU with a converter.
  return rows.filter((r) => c.route || r.verdict !== 'meets').filter((r) => !r.label.includes(' at ') || r.label.endsWith(` at ${c.receiver}`) || r.label.endsWith(` at ${c.sender}`));
}

/** Sent too slowly on an analog link, which no row of delivered.ts says. */
export const analogSlow = (p: Project, c: Choice) => !!c.route?.channel && !!analogOf(p).find((x) => x.channel === c.route!.channel)?.slow;

/**
 * What the whole path comes to. It passes only when the delivery is proven, or estimated and said so, and no need of
 * the signal fails or is open. A delay with nothing to hold it against is unassessed here, never a pass. The rounding
 * error is left out of what is open, as on the Signals page: an accuracy that nobody asks for leaves nothing open.
 */
export function verdictOf(c: Choice, rows: ValueRow[], slow: boolean): Verdict {
  const delivery = c.state && c.state !== 'no limit' ? DELIVERY_VERDICT[c.state] : 'Unassessed';
  return worstVerdict([delivery,
    ...(slow || rows.some((r) => r.verdict === 'fails') ? ['Failed' as const] : []),
    ...(rows.some((r) => r.verdict === 'unknown' && r.key !== 'error') ? ['Unassessed' as const] : [])]);
}

export interface Link { screen: ScreenId; param?: string; target?: Target; text: string }

const uidOf = (p: Project, name: string) => p.devices.find((d) => d.id === name)?.uid ?? name;
const FIELD_TEXT: Record<string, string> = {
  rateHz: 'Required rate', min: 'Required range', resolution: 'Required resolution', type: 'Type and values', accuracy: 'Required accuracy',
  maxRate: 'Fastest change', latencyMs: 'Specified delay', endToEndMs: 'End-to-end limit',
};
export const onSignal = (c: Choice, field: string): Link => ({ screen: 'signals', param: c.signal.id, target: { field }, text: `${FIELD_TEXT[field]} on the signal` });
export const onLru = (p: Project, name: string, what = name): Link => ({ screen: 'devices', param: uidOf(p, name), text: `Change on ${what}` });
export const onSampling = (p: Project, name: string): Link => ({ ...onLru(p, name), text: `Change how ${name} reads`, target: { receiver: name } });
export function onBus(c: Choice): Link {
  const bus = busOf(c);
  return c.route?.channel || c.lost?.carrier.channel ? { screen: 'analog', param: bus, text: `Open ${bus} in Analog I/O` }
    : bus ? { screen: 'buses', param: bus, text: `Open ${bus} in Connections` } : { screen: 'routing', param: c.message.id, text: 'Open in Routing' };
}

export interface Missing { text: string; link: Link }

/** Each input that is missing from this path, with where it is entered. Why a lost path does not arrive is in `lost.reasons`. */
export function missingOf(p: Project, c: Choice): Missing[] {
  const { signal, message, sender, receiver, route, state } = c;
  const routing: Link = { screen: 'routing', param: message.id, text: 'Open in Routing' };
  const packing: Link = { screen: 'messages', param: message.id, text: 'Open the message' };
  const out = new Map<string, Link>();
  if (!sender) out.set('No LRU sends this message', routing);
  // A receiver of a message that is sent is chosen on Receives of the LRU.
  if (!receiver) out.set('No LRU receives this message, so there is no end-to-end delay', sender ? { screen: 'devices', text: 'Choose a receiver on Installed LRUs' } : routing);
  if (state === 'disconnected' && !c.lost) out.set(`No bus brings it from ${sender ?? 'a sender'} to ${receiver}`, routing);
  if (state === 'not carried' || (!route && !c.tx && state !== 'disconnected')) out.set('No frame or channel carries the signal there', packing);
  if (signal.latencyMs === undefined) out.set('Specified delay not set', onSignal(c, 'latencyMs'));
  if (signal.endToEndMs === undefined) out.set('No end-to-end limit is set', onSignal(c, 'endToEndMs'));
  for (const text of [...c.reasons, ...(route?.result?.missing ?? [])]) {
    if (out.has(text)) continue;
    out.set(text, receiver && (/sampling/i.test(text) || text.startsWith(`${receiver} `)) ? onSampling(p, receiver)
      : /specified delay|latency/i.test(text) ? onSignal(c, 'latencyMs') : /end-to-end/i.test(text) ? onSignal(c, 'endToEndMs')
        : /frame|label|payload|layout/i.test(text) ? packing : onBus(c));
  }
  return [...out].map(([text, link]) => ({ text, link }));
}
