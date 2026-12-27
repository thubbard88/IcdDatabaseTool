import { recordsBehind } from '../../../../storage/records';
import type { AnalogChannel, Device, Frame, Project, Realization } from '../../../../core/model/types';
import { connectionsOf, pathsBetween, sentBy, type Route } from '../../connections';
import { codeEntries, frameSignals } from '../../frames';
import type { Records } from '../../instances/types';
import { busByName, deviceById } from '../../lookup';
import { once } from '../../once';
import type { Endpoint } from '../../ports';
import { compare } from './diagnostics';
import type { SignalPath } from '../paths';
import { idOf, type Value } from './values';

/** Step 3: the routes of connections.ts, as the file for simulation takes them, and what each realization carries. */

/** A frame, or an analog channel. */
export interface Carrier { id: string; frame?: Frame; channel?: AnalogChannel; signals: string[] }

const carried = once((_p: Project) => new Map<Realization, Carrier[]>());
export function carriersOf(p: Project, r: Realization): Carrier[] {
  const all = carried(p);
  let own = all.get(r);
  if (!own) {
    all.set(r, (own = [
      ...r.frames.map((frame): Carrier => ({ id: frame.id, frame, signals: frameSignals(p, r, frame).signalIds })),
      ...(r.channels ?? []).map((channel): Carrier => ({ id: channel.id, channel, signals: [channel.signalId] })),
    ]));
  }
  return own;
}
export const carries = (p: Project, r: Realization, signal: string): boolean => carriersOf(p, r).some((c) => c.signals.includes(signal));

const routesBy = once((_p: Project) => new Map<string, Map<string, Route>>());
export function routeTo(p: Project, messageId: string, receiver: string): Route | undefined {
  const all = routesBy(p);
  let own = all.get(messageId);
  if (!own) all.set(messageId, (own = new Map(connectionsOf(p, messageId).routes.map((r) => [r.receiver, r]))));
  return own.get(receiver);
}

/**
 * A route as a configuration has it: publishers that are off are left out, with the paths that only they have. `named` is
 * who Routing says publishes it, `sources` those of them that are on. With one of those left the route is settled.
 */
export function liveRoute(p: Project, messageId: string, receiver: string, on: (name: string) => boolean): (Route & { named: string[] }) | undefined {
  const route = routeTo(p, messageId, receiver);
  if (!route) return undefined;
  const sources = route.sources.filter(on);
  const paths = sources.length === route.sources.length ? route.paths
    : pathsBetween(p, messageId, sources.flatMap((name) => deviceById(p, name) ?? []), deviceById(p, receiver)!);
  return { ...route, named: route.sources, sources, paths };
}

/**
 * What a path is in a configuration: its realization and carrier, where somebody who is on sends it there and somebody
 * who is on gets it. Undefined where it is not live. No other path is looked at.
 */
export function liveAt(p: Project, v: Value, path: SignalPath, on: (name: string) => boolean): { realization: Realization; carrier: Carrier } | undefined {
  if (!on(v.device.id)) return undefined;
  const isIt = (r: Realization) => r.id === path.transmission && r.bus === path.bus;
  let realization: Realization | undefined;
  if (path.subscriptionId === undefined) {
    const r = sentBy(p, path.messageId, v.device.id).find(isIt);
    if (connectionsOf(p, path.messageId).routes.some((x) => on(x.receiver) && x.paths.some((y) => y.realization === r && y.from.some((e) => e.device === v.device.id)))) realization = r;
  } else {
    realization = liveRoute(p, path.messageId, v.device.id, on)?.paths.find((x) => isIt(x.realization) && x.to.some((e) => portId(p, e) === path.port))?.realization;
  }
  const carrier = realization && carriersOf(p, realization).find((c) => c.id === path.frameId);
  return realization && carrier && { realization, carrier };
}

/** Whether a layout has a signal in more than one place. The codecs take the first. */
export const isTwice = ({ frame }: Carrier, signal: string): boolean =>
  (frame?.layout?.fields ?? []).reduce((n, f) => n + (codeEntries(f).filter((c) => c.signalId === signal).length || Number(f.signalId === signal)), 0) > 1;

export const busId = (p: Project, name: string): string => busByName(p, name)?.id ?? name;
/** The ID of a port in its LRU. One that was never saved has none yet, and is called by its name. */
export const portId = (p: Project, e: Endpoint): string => deviceById(p, e.device)?.ports[e.index ?? -1]?.id ?? e.name;
export const portsOf = (p: Project, ends: Endpoint[], of: Device): string[] =>
  [...new Set(ends.filter((e) => e.device === of.id).map((e) => portId(p, e)))].sort(compare);
export const lruOfName = (p: Project, name: string): string => { const d = deviceById(p, name); return d ? idOf(d) : name; };

const interfaces = once((r: Records) => ({
  revisions: new Map(r.interfaces.flatMap((x) => x.revisions.map((y) => [y.id, y] as const))),
  subscriptions: new Map(r.subscriptions.map((s) => [s.id, s])),
  messages: new Map(r.messages.map((m) => [m.id, m])),
}));
export const subscriptionById = (p: Project, id: string) => interfaces(recordsBehind(p)).subscriptions.get(id);
/** Whether the interface of an LRU requires what a value belongs to, or one path of it. Without an interface everything is required. */
export function required(p: Project, v: Value, path?: SignalPath): boolean {
  const { revisions, messages, subscriptions } = interfaces(recordsBehind(p));
  const own = revisions.get(v.device.interfaceRevision ?? '');
  if (!own) return true;
  if (v.subscription !== undefined) {
    const input = subscriptions.get(v.subscription)?.input;
    return own.inputs.find((i) => i.id === input)?.required ?? true;
  }
  return v.messages.filter((m) => !path || m.id === path.messageId).some((m) => own.outputs.find((o) => o.id === messages.get(m.id)?.output)?.required ?? true);
}
