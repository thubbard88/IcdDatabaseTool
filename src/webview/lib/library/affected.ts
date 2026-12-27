import { busLoad } from '../../../core/busLoad';
import { codegenBuses } from '../../../core/codegen';
import { asProject, trialIds } from '../../../core/instances/sharedEdit';
import { routeChanges } from '../../../core/interfaces';
import type { InstanceDesign } from '../../../core/instances/types';
import { upgradeWith, type Picks } from '../../../core/instances/upgrade';
import { definitionRevision, deviceName, messageLabel } from '../../../core/instances/values';
import { carriesChannels, withBusTypes } from '../../../core/protocols';
import { once } from '../../../core/once';
import { delayChanges, headerChanges, requirementChanges, type DelayChange, type RequirementChanges } from '../replaceLru';
import { list } from '../../../core/routing';
import { analogOf, pathsOf } from '../../../core/shared';

/** What moving LRUs to another revision does beyond the LRUs themselves. */
export interface Affected {
  /** Each message that is another revision afterwards, to each of its receivers. */
  routes: string[];
  /** Bus loads, as a rate shows there and not in the delays. */
  loads: string[];
  delays: DelayChange[];
  /** Software variables of those receivers and senders, and signals that have none yet. */
  mappings: string[];
  headers: string[];
  requirements: RequirementChanges;
}

const projectOf = once(asProject);

export const affectedBy = (before: InstanceDesign, after: InstanceDesign): Affected => withBusTypes(after.busTypes, () => compare(before, after));

function compare(before: InstanceDesign, after: InstanceDesign): Affected {
  const [p, q] = [projectOf(before), projectOf(after)];
  const earlier = new Map(before.messages.map((m) => [m.id, m]));
  const moved = after.messages.filter((m) => { const was = earlier.get(m.id); return was && was.definition !== m.definition; });
  const status = new Map(routeChanges(p, q).map((r) => [`${r.messageId}/${r.receiver}`, r]));
  const said = new Set<string>();
  const routes = moved.flatMap((m) => after.subscriptions.filter((s) => s.messageId === m.id).map((s) => {
    const to = deviceName(after, s.device);
    const change = status.get(`${m.id}/${to}`);
    said.add(`${m.id}/${to}`);
    const on = list(after.realizations.filter((r) => r.messageId === m.id).map((r) => after.buses.find((b) => b.id === r.bus)?.name ?? r.bus));
    return `${messageLabel(after, m)} to ${to}${on ? ` on ${on}` : ', on no bus'}${change && change.before !== change.after ? `: ${change.before} becomes ${change.after}` : ''}`;
  }));
  for (const [key, r] of status) if (!said.has(key)) routes.push(`${r.name} to ${r.receiver}: ${r.before === r.after ? `the buses that bring it change` : `${r.before} becomes ${r.after}`}`);

  const mappings: string[] = [];
  const touched = new Set<string>();
  const signal = (id: string) => after.signals.find((s) => s.id === id)?.name ?? id;
  for (const m of moved) {
    const [was, is] = [definitionRevision(before, earlier.get(m.id)!.definition)?.signalIds ?? [], definitionRevision(after, m.definition)?.signalIds ?? []];
    for (const id of [...was, ...is]) touched.add(id);
    for (const [device, subscription] of [...(m.publisher === undefined ? [] : [[m.publisher, undefined] as const]), ...after.subscriptions.filter((s) => s.messageId === m.id).map((s) => [s.device, s.id] as const)]) {
      const own = after.mappings.filter((x) => x.device === device && (x.subscriptionId === undefined || x.subscriptionId === subscription));
      const of = `${deviceName(after, device)}, ${messageLabel(after, m)}`;
      for (const id of new Set([...was, ...is])) {
        const x = own.find((y) => y.signalId === id);
        if (x) mappings.push(`${of}: ${x.variable || 'the variable'} for ${signal(id)} ${is.includes(id) ? (was.includes(id) ? 'stays. Check it against the new revision' : 'is there already') : 'has no signal any more'}.`);
        else if (!was.includes(id)) mappings.push(`${of}: ${signal(id)} is new and has no variable.`);
      }
    }
  }
  // Nothing else can change on the other buses.
  const carrying = new Set([...before.realizations, ...after.realizations].filter((r) => moved.some((m) => m.id === r.messageId)).map((r) => r.bus));
  const loads = q.buses.flatMap((b) => {
    const old = p.buses.find((x) => x.id === b.id);
    if (!old || !carrying.has(b.id) || carriesChannels(b)) return [];
    const [x, y] = [busLoad(p, old).text, busLoad(q, b).text];
    return x === y ? [] : [`${b.name}: ${x} becomes ${y}`];
  });
  return { routes, loads, delays: delayChanges(p, q), mappings, headers: headerChanges(p, q, codegenBuses(q).filter((b) => carrying.has(b.id)).map((b) => b.name)), requirements: requirementChanges(p, q, [...touched]) };
}

/** The parts of that work which take long in a large project. Their results are kept, so that `affectedBy` is quick after them. */
export const stepsBefore = (before: InstanceDesign, after: InstanceDesign): (() => unknown)[] => [before, after].flatMap((d) => [() => projectOf(d), () => pathsOf(projectOf(d)), () => analogOf(projectOf(d))])
  .map((work) => () => withBusTypes<unknown>(after.busTypes, work));

/** Every LRU that is on another revision of an interface, moved to this one. Nothing is moved when there is none. */
export function moveAll(d: InstanceDesign, revisionId: string, picks: Picks = {}): { devices: string[]; problems: string[]; design?: InstanceDesign } {
  const owner = d.interfaces.find((x) => x.revisions.some((r) => r.id === revisionId));
  const devices = d.devices.filter((x) => x.interfaceRevision !== revisionId && owner?.revisions.some((r) => r.id === x.interfaceRevision)).map((x) => x.id);
  if (!devices.length) return { devices, problems: [] };
  const { problems, design } = upgradeWith(d, devices, revisionId, picks, trialIds());
  return { devices, problems, ...(problems.length ? {} : { design }) };
}
