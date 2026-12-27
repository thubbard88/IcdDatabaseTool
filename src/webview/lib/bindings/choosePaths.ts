import type { Project } from '../../../core/model/types';
import { pathsTo } from '../connections';
import { editRecords } from '../editRecords';
import { bindPaths } from '../instances/subscriptions';
import type { ReceiverBinding } from '../instances/types';
import { deviceById } from '../lookup';
import { withBusTypes } from '../../../core/protocols';
import { subscriptionOf } from '../sources';
import { recordsBehind } from '../../../storage/records';
import { portWithId } from './fixPaths';
import type { Many } from './edit';
import { carriersOf, portId } from './resolve/routes';
import type { Name } from './waiting';

/** The paths by which a receiver takes a message, and the choice among them that Subscription.bindings holds. */

export interface ReceiverPath {
  key: string;
  realization: string;
  bus: string;
  /** Its ID, or its name while it has none. */
  port: string;
  portName: string;
  frames: string[];
  chosen: boolean;
  /** Chosen, and yet the wiring does not give it. */
  gone?: true;
}
export interface ReceiverPaths {
  subscription: string;
  /** Whether some are chosen. Without, every path that the wiring gives counts. */
  named: boolean;
  paths: ReceiverPath[];
}
const keyOf = (realization: string, port: string) => JSON.stringify([realization, port]);

export function receiverPaths(project: Project, messageId: string, receiver: string): ReceiverPaths | undefined {
  const p = project.records ? project : { ...project, records: recordsBehind(project) };
  const device = deviceById(p, receiver);
  const subscription = subscriptionOf(p, messageId, receiver);
  if (!device || subscription === undefined) return undefined;
  const chosen = p.records!.subscriptions.find((s) => s.id === subscription)?.bindings ?? [];
  // What the wiring gives, whatever was chosen.
  const open: Project = { ...p, records: { ...p.records!, subscriptions: p.records!.subscriptions.map((s) => (s.id === subscription ? { ...s, bindings: undefined } : s)) } };
  const is = (r: string, port: string) => !chosen.length || chosen.some((b) => b.realizationId === r && b.port === port);
  const paths = withBusTypes(p.busTypes, () => pathsTo(open, messageId, device.id).flatMap(({ realization: r, to }) => to.map((e): ReceiverPath => {
    const port = portId(p, e);
    return { key: keyOf(r.id, port), realization: r.id, bus: r.bus, port, portName: e.name, frames: carriersOf(p, r).map((c) => (c.frame?.address ? `${c.frame.address}` : c.id)), chosen: is(r.id, port) };
  })));
  const all = [...new Map(paths.map((x) => [x.key, x])).values()];
  for (const b of chosen) {
    if (all.some((x) => x.realization === b.realizationId && x.port === b.port)) continue;
    const r = p.realizations.find((x) => x.id === b.realizationId);
    all.push({ key: keyOf(b.realizationId, b.port), realization: b.realizationId, bus: r?.bus ?? b.realizationId, port: b.port, portName: device.ports.find((x) => x.id === b.port)?.name ?? b.port, frames: [], chosen: true, gone: true });
  }
  return { subscription, named: chosen.length > 0, paths: all };
}

/** The project with these paths chosen, or with none, so that the wiring decides again. */
export function choosePaths(p: Project, messageId: string, receiver: string, paths: Pick<ReceiverPath, 'realization' | 'port'>[]): { project: Project; refused?: string } {
  const subscription = subscriptionOf(p, messageId, receiver);
  if (subscription === undefined) return { project: p, refused: `${receiver} is not a receiver of this message.` };
  let project = p;
  const bindings = paths.map(({ realization, port }): ReceiverBinding => {
    const made = portWithId(project, receiver, port);
    project = made.project;
    return { realizationId: realization, port: made.port! };
  });
  const made = editRecords(project, (d) => bindPaths(d, subscription, bindings));
  const [refused] = made.result.problems;
  return refused ? { project: p, refused } : { project: made.project };
}

/** The path of a name taken again, beside those that are chosen in Routing, so that the name is back at its place. */
export function chooseAgain(p: Project, x: Name): Many {
  const r = p.realizations.find((y) => carriersOf(p, y).some((c) => c.id === x.frameId));
  const lru = p.devices.find((d) => (d.uid ?? d.id) === x.device || d.id === x.device);
  const all = r && lru && receiverPaths(p, r.messageId, lru.id);
  const own = all?.paths.find((y) => y.realization === r!.id && y.port === x.port);
  if (!own) return { project: p, done: 0, refused: 'The wiring does not give that path any more.' };
  const made = choosePaths(p, r!.messageId, lru!.id, all!.paths.filter((y) => (y.chosen && !y.gone) || y === own));
  return made.refused === undefined ? { project: made.project, done: 1 } : { project: p, done: 0, refused: made.refused };
}
