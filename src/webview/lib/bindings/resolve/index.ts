import { recordsBehind } from '../../../../storage/records';
import type { Project, Target } from '../../../model/types';
import { connectionsOf } from '../../connections';
import { withBusTypes } from '../../protocols';
import { allTargets, listsOf, ofSignals, type Integration } from '../data';
import { lastName } from '../follow';
import { findBinding, indexBindings, type Found } from './bind';
import { collisions, type Use } from './collisions';
import { readConfiguration } from './configuration';
import { convert } from './convert';
import { collector, sortedBy, type Add } from './diagnostics';
import { observe } from './observers';
import { buildPlan } from './plan';
import { carries, liveRoute, lruOfName, required } from './routes';
import { setAside } from './setAside';
import type { Diagnostic, Lru, Resolved, Variable } from './types';
import { valuesOf, type Value } from './values';

export type * from './types';
export { RANGE_ROUNDING } from './convert';

/**
 * The resolver of signal bindings: one function, without side effects, from a design, the integration data and a
 * configuration to what is connected and what is wrong (docs/design/signal-bindings.md, section 8). The page, the check
 * and the export show parts of this one result. The design may be the working copy or a baseline, as it is read.
 * The files beside this one are the steps of that section.
 */
export function resolve(design: Project, data: Integration, configurationId: string): Resolved {
  const p = design.records ? design : { ...design, records: recordsBehind(design) };
  const found = withBusTypes(p.busTypes, () => resolved(p, data, configurationId));
  return { ...found, diagnostics: found.diagnostics.map((d) => byName(p, d)) };
}

/** The steps have only the ID of an LRU that is gone. A sentence for a person says what it was called. */
function byName(p: Project, d: Diagnostic): Diagnostic {
  if (!d.lru || p.devices.some((x) => (x.uid ?? x.id) === d.lru)) return d;
  const name = lastName(p, d.lru);
  return name ? { ...d, message: d.message.replaceAll(d.lru, name) } : d;
}

function resolved(p: Project, data: Integration, configurationId: string): Resolved {
  const { add, list } = collector();
  const signalBindings = ofSignals(data);
  const { configurations } = listsOf(data);
  const targets = allTargets(data);
  const values = valuesOf(p);
  setAside(p, signalBindings, values, targets, add);
  const configuration = configurations.find((c) => c.id === configurationId);
  if (!configuration) {
    add({ code: 'configuration-gone', level: 'error', record: configurationId, message: 'That configuration is not there. Choose another, or make one.' });
    return { lrus: [], variables: [], frames: [], deliveries: [], external: [], observations: [], recording: [], diagnostics: list(), ready: false, observersReady: false };
  }
  const { lrus, software } = readConfiguration(p, configuration, targets, add);
  const index = indexBindings(signalBindings);
  const variables: Variable[] = [];
  const uses: Use[] = [];
  const byValue = new Map<string, string>();

  const on = (name: string) => lrus.get(lruOfName(p, name))?.runs !== 'off';

  for (const v of values) {
    const needed = routesTaken(p, v, lrus, add);
    const target = software.get(v.lru);
    if (!needed || !target) continue;
    const found = findBinding(p, v, target, index, add);
    if (!found) { unbound(p, v, target, add); continue; }
    const variable = variableOf(v, target, found, add);
    variables.push(variable);
    byValue.set(v.key, variable.id);
    if (!variable.path.trim()) continue;
    const source = v.subscription === undefined ? undefined : [...(liveRoute(p, v.messages[0].id, v.device.id, on)?.sources ?? [])].sort().join(' and ') || 'nobody';
    uses.push({
      target, path: variable.path, access: variable.access, record: found.mapping ? v.signal.id : found.id, lru: v.lru, signal: v.signal.id,
      subscription: v.subscription, mapping: found.mapping, source, what: `${v.device.id}, ${v.signal.name}`,
    });
  }
  collisions(uses, add);
  const plan = buildPlan(p, values, lrus, byValue, add);
  const observations = observe({ p, configuration, targets, values, index, lrus, software, add });
  const diagnostics = list();
  const failed = (observer: boolean) => diagnostics.some((d) => d.level === 'error' && !!d.observer === observer);
  return {
    configuration: configuration.id,
    lrus: sortedBy(lrus.values(), (x) => x.id),
    variables: sortedBy(variables, (x) => x.lru, (x) => x.signal, (x) => x.subscription),
    ...plan,
    observations,
    recording: [...(configuration.observers ?? [])].sort(),
    diagnostics,
    ready: !failed(false),
    observersReady: !failed(true),
  };
}

/** Step 3 for one value, and whether it needs a variable: something that is on takes it, or it takes it from something that is. */
function routesTaken(p: Project, v: Value, lrus: Map<string, Lru>, add: Add): boolean {
  const on = (name: string) => lrus.get(lruOfName(p, name))?.runs !== 'off';
  if (lrus.get(v.lru)!.runs === 'off') return false;
  if (v.subscription === undefined) {
    return v.messages.some((m) => connectionsOf(p, m.id).routes.some((r) => on(r.receiver) && r.paths.some((x) => carries(p, x.realization, v.signal.id))));
  }
  const message = v.messages[0];
  const route = liveRoute(p, message.id, v.device.id, on);
  if (!route) return false;
  const level = required(p, v) ? 'error' as const : 'warning' as const;
  const cell = { record: v.subscription, lru: v.lru, signal: v.signal.id, subscription: v.subscription };
  const what = `${v.device.id} receives ${v.signal.name} in ${message.name}`;
  if (!route.named.length) {
    add({ code: 'no-publisher', level, ...cell, message: `${what}, which nobody publishes. Choose its publisher in Routing.` });
    return true;
  }
  // Those that are on; where none is, all of them.
  const from = [...(route.sources.length ? route.sources : route.named)].sort().join(' and ');
  if (route.sources.length > 1) add({ code: 'publisher-not-settled', level: 'error', ...cell, message: `${what}, which ${from} publish. Keep one of them in Routing, or turn the others off in the configuration.` });
  if (!route.sources.length) {
    add({ code: 'source-off', level, ...cell, message: `${what} from ${from}, which is off. Turn it on in the configuration, or turn ${v.device.id} off.` });
    return false;
  }
  const paths = route.paths.filter((x) => carries(p, x.realization, v.signal.id));
  if (!paths.length) add({ code: 'no-path', level, ...cell, message: `${what} from ${from}, and no frame carries it there. Put it in a frame on a bus of both, in Routing.` });
  if (paths.length > 1) add({ code: 'several-paths', level: 'note', ...cell, message: `${what} by ${paths.length} paths. The ICD does not say which the software takes.` });
  return true;
}

function unbound(p: Project, v: Value, t: Target, add: Add): void {
  add({
    code: 'unbound', level: required(p, v) ? 'error' : 'warning', record: v.signal.id, lru: v.lru, signal: v.signal.id, subscription: v.subscription, target: t.id,
    message: `${v.device.id} ${v.subscription === undefined ? 'sends' : 'receives'} ${v.signal.name} and ${t.name} has no name for it. Enter a path.`,
  });
}

function variableOf(v: Value, t: Target, found: Found, add: Add): Variable {
  const { bound, kind, id } = found;
  const made = convert(v.signal, bound, kind);
  const cell = { record: found.mapping ? v.signal.id : id, lru: v.lru, signal: v.signal.id, subscription: v.subscription, target: t.id };
  for (const x of made.problems) add({ code: x.code, level: x.level, ...cell, message: `${v.device.id}, ${v.signal.name} in ${t.name} ${x.text}` });
  const read = v.subscription === undefined;
  const line = read ? made.toIcd : made.fromIcd;
  return {
    id, lru: v.lru, signal: v.signal.id, ...(read ? {} : { subscription: v.subscription }), target: t.id, access: read ? 'read' : 'write', path: bound.path,
    ...(bound.type ? { type: bound.type } : {}), ...(made.unit ? { unit: made.unit } : {}), ...(v.signal.unit ? { icdUnit: v.signal.unit } : {}),
    ...(line ? (read ? { toIcd: line } : { fromIcd: line }) : {}), basis: made.basis,
  };
}
