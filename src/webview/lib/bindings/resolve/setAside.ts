import type { Project, SignalBinding, Target } from '../../../../core/model/types';
import { deviceById, signalById } from '../../lookup';
import { whyGone } from '../follow';
import { FLIGHT, SIMULATION, type Loose, type Names } from './bind';
import { compare, type Add } from './diagnostics';
import { carriersOf, subscriptionById } from './routes';
import type { Diagnostic, SetAside } from './types';
import { idOf, whereText, type Value } from './values';

/**
 * Step 10: the names that are on no path of this design, whatever the configuration, and those that nobody has assigned.
 * For a recorder that is on, each is a value that is no longer recorded. Nothing else would say so, so it is an error.
 */

const WHY: Record<Exclude<SetAside, 'discrete-gone' | 'discrete-rewired'>, string> = {
  'lru-gone': 'the LRU is not in this design',
  'signal-gone': 'the signal is not in this design',
  'subscription-gone': 'the source it was for is gone',
  'not-sent': 'the LRU no longer sends the signal',
  'not-received': 'the LRU no longer receives the signal from that source',
  'not-handled': 'the LRU neither sends nor receives the signal now',
  'frame-gone': 'that frame is not in this design',
  'not-carried': 'that frame no longer carries the signal',
  'port-gone': 'that frame no longer comes by that port',
  'not-chosen': 'that path is not chosen in Routing',
};

/** What nobody has said of a name, and what it could be for. A path that only a fault in the wiring takes away is named too. */
export function openText({ name, place }: Loose, target: string): string {
  const choices = 'choices' in place ? place.choices.map(whereText).sort() : [];
  const missing = [...('missing' in place ? place.missing ?? [] : [])].sort((a, b) => compare(whereText(a), whereText(b)));
  return [
    choices.length ? `${name} of ${target} is not assigned to a path, and could be for ${choices.join(' or ')}.` : `${name} of ${target} is not assigned to a path, and no frame or channel brings the signal there.`,
    ...missing.map((x) => `It may be for ${whereText(x)}, which does not work: ${x.reason}`),
    choices.length ? 'Assign it.' : missing.length ? 'Correct the wiring.' : 'Put the signal in a frame, in Messages.',
  ].join(' ');
}

export interface Asides {
  p: Project;
  bindings: readonly SignalBinding[];
  names: Names;
  values: Value[];
  targets: Target[];
  /** The target that an LRU runs as. */
  runs: (lru: string) => string | undefined;
  /** The observers that are on. */
  recording: ReadonlySet<string>;
  /** Those that were reported at a path that needs a name. */
  said: ReadonlySet<Loose>;
  add: Add;
}

export function setAside({ p, bindings, names, values, targets, runs, recording, said, add }: Asides): void {
  const devices = new Map(p.devices.map((d) => [idOf(d), d]));
  const called = new Map(targets.map((t) => [t.id, t.name]));
  const whose = (lru: string, signal: string) => `${devices.get(lru)?.id ?? lru}, ${signalById(p, signal)?.name ?? signal}`;
  for (const b of bindings) {
    if (called.has(b.target)) continue;
    add({ code: 'target-gone', level: 'warning', record: b.id, lru: b.device, signal: b.signalId, subscription: b.subscriptionId, frame: b.frameId, port: b.port, target: b.target, message: `${whose(b.device, b.signalId)}, ${b.path}: the binding is for ${b.target}, an endpoint that is not there. Restore the endpoint, or remove the binding.` });
  }

  /** By LRU and signal: the subscriptions of its values, undefined for one that is sent. */
  const there = new Map<string, (string | undefined)[]>();
  const at = (lru: string, signal: string) => JSON.stringify([lru, signal]);
  for (const v of values) there.set(at(v.lru, v.signal.id), [...(there.get(at(v.lru, v.signal.id)) ?? []), v.subscription]);
  const buses = new Map(p.realizations.flatMap((r) => carriersOf(p, r).map((c) => [c.id, r.bus] as const)));
  /** "ICD-PHY-0301-F1 on CAN-A at CAN1", as far as the design still has it. */
  const oldPath = (lru: string, frame: string, port: string | undefined) => {
    const bus = buses.get(frame);
    const name = port && (devices.get(lru)?.ports.find((x) => x.id === port)?.name ?? port);
    return `${frame}${bus ? ` on ${bus}` : ''}${name ? ` at ${name}` : ''}`;
  };

  for (const x of names.loose) {
    const { of, lru, signal } = x;
    const target = called.get(x.target);
    // A name of the design is a matter of the design, unless it is the one that runs here.
    if (said.has(x) || target === undefined || ((x.target === FLIGHT || x.target === SIMULATION) && runs(lru) !== x.target)) continue;
    const observed: Pick<Diagnostic, 'level' | 'observer'> = recording.has(x.target) ? { level: x.binding?.optional ? 'warning' : 'error', observer: true } : { level: 'warning' };
    const cell = { ...observed, record: x.record, lru, signal, subscription: of.subscriptionId, frame: of.frameId, port: of.port, target: x.target };
    const who = whose(lru, signal);
    const has = there.get(at(lru, signal)) ?? [];
    const isThere = has.includes(of.subscriptionId) || (!x.binding && of.subscriptionId === undefined && has.length > 0);
    if (isThere && of.frameId === undefined) {
      add({ code: 'path-not-assigned', ...cell, message: `${who}: ${openText(x, target)}` });
      continue;
    }
    if (of.subscriptionId === undefined && of.frameId === undefined && has.length) {
      add({ code: 'source-not-named', ...cell, message: `${who}, ${x.name}: the ${target} binding names no source. Move it to the source it is for.` });
      continue;
    }
    const reason: Exclude<SetAside, 'discrete-gone' | 'discrete-rewired'> = !devices.has(lru) ? 'lru-gone' : !signalById(p, signal) ? 'signal-gone'
      : !isThere ? (of.subscriptionId === undefined ? (x.binding || of.frameId !== undefined ? 'not-sent' : 'not-handled') : subscriptionById(p, of.subscriptionId)?.device !== lru ? 'subscription-gone' : 'not-received')
        : !buses.has(of.frameId!) ? 'frame-gone' : goneBy(whyGone(p, { ...of, device: deviceById(p, of.device)?.uid ?? of.device, signalId: signal }));
    const was = of.frameId === undefined ? '' : ` was for ${oldPath(lru, of.frameId, of.port)}. It`;
    add({ code: 'set-aside', ...cell, reason, message: `${who}, ${x.name}: the ${target} ${x.binding ? 'binding' : 'variable'}${was} is set aside, because ${WHY[reason]}. ${reason === 'not-chosen' ? 'Choose the path again, assign the name to another, or remove it.' : 'Assign it to a path again, or remove it.'}` });
  }
}
const goneBy = (why: string): 'not-carried' | 'not-chosen' | 'port-gone' => (why === 'frame-gone' ? 'not-carried' : why === 'not-chosen' ? 'not-chosen' : 'port-gone');
