import type { Project, Signal, SoftwareMapping } from './model/types';
import { wordsOf, hasWords } from './catalogue';
import { messageById, messagesAt, signalById } from './lookup';
import { once } from './once';
import { list, publishersOf } from './routing';
import type { Target } from '../webview/lib/router';
import { messageOf, otherSources, sourceOf } from './sources';
import { signalVariables } from './discreteVariables';

/** What people type on Signal bindings, to go from it to the signal: variables, software requirements and simulation signals. */

export type SoftwareNameKind = 'variable' | 'software requirement' | 'simulation signal';

export interface SoftwareName {
  kind: SoftwareNameKind;
  text: string;
  signal: Signal;
  /** One LRU, or all that share a simulation signal. */
  devices: string[];
  /** Who sends it, where the name is for one of several sources, and Message.id of what they send. */
  source?: string;
  message?: string;
  /** The first mapping that has it. */
  mapping: SoftwareMapping;
  /** False when Signal bindings has no row for it, as the LRU does not handle the signal any more. */
  handled: boolean;
  /** To search: the name, and who has it. */
  hay: string;
}

export const softwareNames = once((p: Project): SoftwareName[] => {
  const out: SoftwareName[] = [];
  const handled = new Map<string, Set<string>>();
  const handles = (device: string, signalId: string) => {
    let ids = handled.get(device);
    if (!ids) handled.set(device, (ids = new Set(messagesAt(p, device).flatMap((m) => m.signalIds))));
    return ids.has(signalId);
  };
  // One simulation signal stands in for the signal in every LRU, and is one thing to find.
  const shared = new Map<string, SoftwareName>();
  for (const mapping of signalVariables(p)) {
    const signal = signalById(p, mapping.signalId);
    if (!signal) continue;
    const { device } = mapping;
    const message = mapping.subscriptionId === undefined ? undefined : messageOf(p, mapping.subscriptionId);
    const sent = message === undefined ? undefined : messageById(p, message);
    // Instances of one definition say their source anyway. Another message does where the LRU has the signal from several.
    const source = sent === undefined ? undefined : sourceOf(p, sent.id)
      ?? (otherSources(p, device, signal.id).includes(sent) ? list(publishersOf(p, sent)) || 'nobody' : undefined);
    const add = (kind: SoftwareNameKind, given: string | undefined) => {
      const text = given?.trim();
      if (!text) return;
      const key = kind === 'simulation signal' ? JSON.stringify([signal.id, message, text]) : undefined;
      const known = key === undefined ? undefined : shared.get(key);
      const here = handles(device, signal.id);
      if (known) {
        known.devices.push(device);
        known.hay += `\n${device.toLowerCase()}`;
        if (here && !known.handled) Object.assign(known, { mapping, handled: true });
        return;
      }
      const name: SoftwareName = { kind, text, signal, devices: [device], ...(source === undefined ? {} : { source, message }), mapping, handled: here, hay: [text, device, source ?? ''].join('\n').toLowerCase() };
      if (key !== undefined) shared.set(key, name);
      out.push(name);
    };
    add('variable', mapping.variable);
    add('software requirement', mapping.requirement);
    // The same word twice for one LRU and signal is one answer.
    if (mapping.simulation?.trim() !== mapping.variable.trim()) add('simulation signal', mapping.simulation);
  }
  return out;
});

const some = (devices: string[]) => (devices.length > 3 ? `${devices.slice(0, 2).join(', ')} and ${devices.length - 2} more` : list(devices));
/** "FCC-2", or "FCC-2 from ADC-C" where the name is for one of several sources. */
export const whereOf = (n: SoftwareName) => some(n.devices) + (n.source === undefined ? '' : ` from ${n.source}`);
/** "variable air_1.cas_kt in FCC-1" */
export const nameText = (n: SoftwareName) => `${n.kind} ${n.text} in ${whereOf(n)}`;

/** The row on Signal bindings, or the signal where there is none. */
export const placeOfName = (n: SoftwareName): { screen: 'software' | 'signals'; param: string; target?: Target } => (n.handled
  ? { screen: 'software', param: `${n.mapping.device}~${n.signal.id}`, ...(n.message === undefined ? {} : { target: { message: n.message } }) }
  : { screen: 'signals', param: n.signal.id });

const NONE: SoftwareName[] = [];
const bySignal = once((all: SoftwareName[]) => {
  const out = new Map<string, SoftwareName[]>();
  for (const n of all) { const same = out.get(n.signal.id); if (same) same.push(n); else out.set(n.signal.id, [n]); }
  return out;
});
export const namesOfSignal = (p: Project, signalId: string): SoftwareName[] => bySignal(softwareNames(p)).get(signalId) ?? NONE;

/** The names that hold every word, those that are the search or begin with it first. */
export function searchNames(p: Project, search: string): SoftwareName[] {
  const words = wordsOf(search);
  if (!words.length) return [];
  const whole = search.trim().toLowerCase();
  const levels: SoftwareName[][] = [[], [], []];
  for (const n of softwareNames(p)) {
    if (!hasWords(`${n.hay}\n${n.signal.name.toLowerCase()}\n${n.signal.id.toLowerCase()}`, words)) continue;
    const text = n.text.toLowerCase();
    levels[text === whole ? 0 : text.includes(whole) ? 1 : 2].push(n);
  }
  return levels.flat();
}
