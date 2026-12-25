import type { Configuration, Project } from '../model/types';
import { choiceName, runsAs } from './bindings/configurations';
import { resolve, type Diagnostic, type Observation, type Resolved } from './bindings/resolve';
import type { Choice } from './endToEndPath';
import { list } from './routing';
import { subscriptionOf } from './sources';

/**
 * What takes part in one path of End to end under a configuration (issue 327): picked from the result of the resolver
 * of signal bindings, which is that of Signal bindings and of the connection plan. Nothing is connected or judged here.
 */

export interface End {
  role: 'Sender' | 'Receiver';
  /** Device.id */
  lru: string;
  /** "runs as Flight software", "is real hardware", "is off" */
  runs: string;
  /** Absent where the LRU is not software: it has no variable. */
  variable?: { path?: string };
}

export interface PartTaken {
  ends: End[];
  boundary: string;
  recording: string[];
  observed: { key: string; text: string; name: string }[];
  diagnostics: Diagnostic[];
}

/** The configuration resolved, once for a version of the project: another path asks the same result. */
const known = new WeakMap<Project, Map<string, Resolved>>();
export const isResolved = (p: Project, configuration: string): boolean => !!known.get(p)?.has(configuration);
export function resolvedOf(p: Project, configuration: string): Resolved {
  let all = known.get(p);
  if (!all) known.set(p, (all = new Map()));
  let found = all.get(configuration);
  if (!found) all.set(configuration, (found = resolve(p, p, configuration)));
  return found;
}

export function takesPart(p: Project, configuration: Configuration, c: Choice): PartTaken {
  const resolved = resolvedOf(p, configuration.id);
  const signal = c.signal.id;
  const frame = c.route?.frame?.id ?? c.route?.channel?.id ?? c.tx?.frameId;
  const port = c.rx?.port;
  const uidOf = (name: string | undefined) => (name === undefined ? undefined : p.devices.find((d) => d.id === name)?.uid ?? name);
  const [from, to] = [uidOf(c.sender), uidOf(c.receiver)];

  const end = (role: End['role'], name: string | undefined, lru: string | undefined): End[] => {
    if (!name || !lru) return [];
    const as = runsAs(configuration, lru);
    const software = resolved.lrus.find((x) => x.id === lru)?.runs === 'software';
    const variable = resolved.variables.find((v) => v.lru === lru && v.signal === signal && v.frame === frame
      && (role === 'Sender' ? v.subscription === undefined : v.subscription === c.rx?.subscriptionId && v.port === port));
    const runs = as === 'hardware' ? 'is real hardware' : as === 'off' ? 'is off' : `runs as ${choiceName(p, as)}`;
    return [{ role, lru: name, runs, ...(software ? { variable: { ...(variable?.path.trim() ? { path: variable.path } : {}) } } : {}) }];
  };

  const runsOf = (lru: string | undefined) => resolved.lrus.find((x) => x.id === lru)?.runs;
  const boundary = () => {
    const [a, b] = [runsOf(from), runsOf(to)];
    if (!c.receiver) return 'No LRU receives it, so there is nothing at the other end.';
    if (!c.route) return 'Nothing brings it to the receiver, so there is no boundary to show.';
    if (a === 'off' || b === 'off') return `${a === 'off' ? c.sender : c.receiver} is off: nothing crosses this path.`;
    const at = `${c.route.bus.name}${c.rx?.portName ? `, at ${c.rx.portName} of ${c.receiver}` : ''}`;
    if (a === 'hardware' && b === 'hardware') return `Both ends are real hardware: only the wiring of the aircraft, ${at}. No software of the configuration is on this path.`;
    if (a === 'hardware') return `${c.sender} is real hardware and ${c.receiver} is software: what ${c.receiver} receives comes off the wire of ${at}.`;
    if (b === 'hardware') return `${c.sender} is software and ${c.receiver} is real hardware: what ${c.sender} sends goes on to the wire of ${at}.`;
    return 'None: both ends are software.';
  };

  const nameOf = (o: Observation) => (o.point === 'wire' ? 'from the wire' : 'from the variable');
  const observed = resolved.observations
    .filter((o) => o.signal === signal && o.frame === frame && (o.lru === from ? o.subscription === undefined : o.lru === to && o.port === port))
    .map((o) => ({
      key: `${o.id} ${o.target} ${o.lru}`,
      text: `${choiceName(p, o.target).replace(/ \(records only\)$/, '')} records at ${p.devices.find((d) => (d.uid ?? d.id) === o.lru)?.id ?? o.lru}, ${nameOf(o)}`,
      name: o.path,
    }));
  const recording = resolved.recording.map((id) => choiceName(p, id).replace(/ \(records only\)$/, ''));

  // What is said of another source of the same signal is not said of this path.
  const subscription = c.receiver && subscriptionOf(p, c.message.id, c.receiver);
  const diagnostics = resolved.diagnostics.filter((d) => d.signal === signal && (d.lru === from || d.lru === to)
    && (d.frame === undefined || d.frame === frame) && (d.port === undefined || d.lru !== to || d.port === port)
    && (d.subscription === undefined || d.subscription === subscription));

  return { ends: [...end('Sender', c.sender, from), ...end('Receiver', c.receiver, to)], boundary: boundary(), recording, observed, diagnostics };
}

export const recordingText = (part: PartTaken) => (!part.recording.length ? 'No observer is on in this configuration.'
  : part.observed.length ? undefined : `${list(part.recording)} ${part.recording.length === 1 ? 'is' : 'are'} on, and ${part.recording.length === 1 ? 'records' : 'record'} nothing of this path.`);
