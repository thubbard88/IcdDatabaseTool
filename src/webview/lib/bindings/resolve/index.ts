import type { Project, Target } from '../../../../core/model/types';
import { withBusTypes } from '../../../../core/protocols';
import { allTargets, listsOf, ofDiscretes, ofSignals, type Integration } from '../data';
import { designAlone } from '../designAlone';
import { lastName } from '../follow';
import type { SignalPath } from '../paths';
import { findBinding, namesIn, type Found, type Loose, type Names } from './bind';
import { collisions, type Use } from './collisions';
import { readConfiguration } from './configuration';
import { convert } from './convert';
import { connectDiscretes, discretesAside } from './discretes';
import { collector, sortedBy, type Add } from './diagnostics';
import { observe } from './observers';
import { buildPlan } from './plan';
import { carries, isTwice, liveAt, liveRoute, lruOfName, required } from './routes';
import { openText, setAside } from './setAside';
import { checkSymbols } from './symbols';
import type { Diagnostic, Resolved, Variable } from './types';
import { calledAt, pathCell, pathsAt, valuesOf, whereText, type Value } from './values';
import { namesInDesign } from '../discretes';

export type * from './types';
export { RANGE_ROUNDING } from './convert';

/**
 * The resolver of signal bindings: one function, without side effects, from a design, the integration data and a
 * configuration to what is connected and what is wrong (docs/design/signal-bindings.md, section 8). The page, the check
 * and the export show parts of this one result. The design may be the working copy or a baseline, as it is read.
 * The files beside this one are the steps of that section.
 */
export function resolve(design: Project, data: Integration, configurationId: string): Resolved {
  const p = designAlone(design);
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
  // By ID, so that the order of the lists in the project shows nowhere.
  const values = sortedBy(valuesOf(p), (v) => v.key);
  const names = namesIn(p, signalBindings);
  const said = new Set<Loose>();
  const asides = { p, bindings: signalBindings, names, values, targets, said, add };
  const discreteBindings = ofDiscretes(data);
  const inDesign = namesInDesign(p);
  const configuration = configurations.find((c) => c.id === configurationId);
  if (!configuration) {
    setAside({ ...asides, runs: () => undefined, recording: new Set() });
    discretesAside({ p, bindings: discreteBindings, targets, recording: new Set(), add });
    add({ code: 'configuration-gone', level: 'error', record: configurationId, message: 'That configuration is not there. Choose another, or make one.' });
    return { lrus: [], variables: [], frames: [], deliveries: [], external: [], observations: [], discretes: [], recording: [], diagnostics: list(), ready: false, observersReady: false };
  }
  const { lrus, software } = readConfiguration(p, configuration, targets, add);
  const variables: Variable[] = [];
  const uses: Use[] = [];
  /** By the key of the path. */
  const byPath = new Map<string, string>();

  const on = (name: string) => lrus.get(lruOfName(p, name))?.runs !== 'off';

  for (const v of values) {
    checkRoute(p, v, on, add);
    const target = software.get(v.lru);
    if (!target) continue;
    for (const path of pathsAt(p, v)) {
      const live = liveAt(p, v, path, on);
      if (!live) continue;
      if (isTwice(live.carrier, v.signal.id)) {
        add({ code: 'field-twice', level: 'warning', record: path.frameId, ...pathCell(path), message: `${v.device.id}: ${v.signal.name} is in the layout of ${path.frameId} twice. The first place is taken. Remove the other.` });
      }
      const found = findBinding(p, v, path, target, names, add);
      if (!found) { unnamed(p, v, path, target, names, said, add); continue; }
      const variable = variableOf(p, v, path, target, found, add);
      variables.push(variable);
      byPath.set(path.key, variable.id);
      if (!variable.path.trim()) continue;
      const source = v.subscription === undefined ? undefined : [...(liveRoute(p, path.messageId, v.device.id, on)?.sources ?? [])].sort().join(' and ') || 'nobody';
      uses.push({ target, name: variable.path, access: variable.access, type: variable.type, record: found.record, key: path.key, cell: pathCell(path), source, what: calledAt(p, v, path) });
    }
  }
  const discretes = connectDiscretes({ p, bindings: [...discreteBindings, ...inDesign], configuration, targets, lrus, software, symbolLists: listsOf(data).symbolLists, uses, add });
  collisions(uses, add);
  checkSymbols(uses, listsOf(data).symbolLists, add);
  const plan = buildPlan(p, values, lrus, byPath, add);
  const observations = observe({ p, configuration, targets, values, bindings: listsOf(data).signalBindings, symbolLists: listsOf(data).symbolLists, names, lrus, software, add });
  const recording = new Set(configuration.observers ?? []);
  setAside({ ...asides, runs: (lru) => software.get(lru)?.id, recording });
  // A name of the design is a matter of the design, unless it is the one that runs here.
  discretesAside({ p, bindings: [...discreteBindings, ...inDesign.filter((b) => software.get(b.device)?.id === b.target)], targets, recording, add });
  const diagnostics = list();
  const failed = (observer: boolean) => diagnostics.some((d) => d.level === 'error' && !!d.observer === observer);
  return {
    configuration: configuration.id,
    lrus: sortedBy(lrus.values(), (x) => x.id),
    variables: sortedBy(variables, (x) => x.lru, (x) => x.signal, (x) => x.subscription, (x) => x.frame, (x) => x.port),
    ...plan,
    observations,
    discretes,
    recording: [...recording].sort(),
    diagnostics,
    ready: !failed(false),
    observersReady: !failed(true),
  };
}

/** Step 3 for one value that is received: whether its route is settled, and anything brings it. */
function checkRoute(p: Project, v: Value, on: (name: string) => boolean, add: Add): void {
  if (v.subscription === undefined || !on(v.device.id)) return;
  const message = v.messages[0];
  const route = liveRoute(p, message.id, v.device.id, on);
  if (!route) return;
  const level = required(p, v) ? 'error' as const : 'warning' as const;
  const cell = { record: v.subscription, lru: v.lru, signal: v.signal.id, subscription: v.subscription };
  const what = `${v.device.id} receives ${v.signal.name} in ${message.name}`;
  if (!route.named.length) {
    add({ code: 'no-publisher', level, ...cell, message: `${what}, which nobody publishes. Choose its publisher in Routing.` });
    return;
  }
  // Those that are on; where none is, all of them.
  const from = [...(route.sources.length ? route.sources : route.named)].sort().join(' and ');
  if (route.sources.length > 1) add({ code: 'publisher-not-settled', level: 'error', ...cell, message: `${what}, which ${from} publish. Keep one of them in Routing, or turn the others off in the configuration.` });
  if (!route.sources.length) {
    add({ code: 'source-off', level, ...cell, message: `${what} from ${from}, which is off. Turn it on in the configuration, or turn ${v.device.id} off.` });
    return;
  }
  if (!route.paths.some((x) => carries(p, x.realization, v.signal.id))) add({ code: 'no-path', level, ...cell, message: `${what} from ${from}, and no frame carries it there. Put it in a frame on a bus of both, in Messages.` });
}

/** A path that needs a name and has none. The name of another path is not taken for it, and one that nobody has assigned is said. */
function unnamed(p: Project, v: Value, path: SignalPath, t: Target, names: Names, said: Set<Loose>, add: Add): void {
  const level = required(p, v, path) ? 'error' as const : 'warning' as const;
  const cell = { ...pathCell(path), target: t.id };
  const what = `${v.device.id} ${v.subscription === undefined ? 'sends' : 'receives'} ${v.signal.name} in ${whereText(path)}`;
  const waiting = names.waiting(t.id, path);
  for (const x of waiting) said.add(x);
  if (waiting.length) add({ code: 'path-not-assigned', level, record: waiting[0].record, ...cell, message: `${what}. ${waiting.map((x) => openText(x, t.name!)).join(' ')}` });
  else add({ code: 'unbound', level, record: v.signal.id, ...cell, message: `${what}, and ${t.name} has no name for it there. Enter one.` });
}

function variableOf(p: Project, v: Value, path: SignalPath, t: Target, found: Found, add: Add): Variable {
  const { bound, kind, id } = found;
  const made = convert(v.signal, bound, kind);
  const cell = { record: found.record, ...pathCell(path), target: t.id };
  for (const x of made.problems) add({ code: x.code, level: x.level, ...cell, message: `${calledAt(p, v, path)} in ${t.name} ${x.text}` });
  const read = v.subscription === undefined;
  const line = read ? made.toIcd : made.fromIcd;
  return {
    id, lru: v.lru, signal: v.signal.id, ...(read ? {} : { subscription: v.subscription }), frame: path.frameId, ...(read ? {} : { port: path.port }), target: t.id, access: read ? 'read' : 'write', path: bound.path,
    ...(bound.type ? { type: bound.type } : {}), ...(made.unit ? { unit: made.unit } : {}), ...(v.signal.unit ? { icdUnit: v.signal.unit } : {}),
    ...(line ? (read ? { toIcd: line } : { fromIcd: line }) : {}), basis: made.basis,
  };
}
