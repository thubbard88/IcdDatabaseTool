import type { Project, Signal } from '../../model/types';
import { unfitFor } from '../editSignal';
import { signalById } from '../lookup';
import { signalRequirements } from '../requirements';
import { list, plural, subscribersOf } from '../routing';
import { signalVariables } from '../discreteVariables';
import { allTargets } from './data';
import { asideOf, bindingsInUse } from './follow';
import type { NameRecord } from './paths';

/** What goes from a replaced signal to the one that takes its place, and what does not, in words for the form that asks (issue 385). */
export interface ReplacedWhat {
  messages: string[];
  receivers: string[];
  /** "ahrs.pitch of AHRS-1 in Bench HIL". A recorder channel is one too. */
  names: string[];
  requirements: string[];
  /** Each with why, and what to do about it. */
  left: string[];
}

export function replacedWhat(before: Project, after: Project): ReplacedWhat {
  const out: ReplacedWhat = { messages: [], receivers: [], names: [], requirements: [], left: [] };
  const by = new Map(after.signals.flatMap((s): [string, { old: Signal; now: Signal }][] => {
    const old = s.retiredBy ? signalById(before, s.id) : undefined;
    const now = s.retiredBy ? signalById(after, s.retiredBy) : undefined;
    return old && !old.retiredBy && now ? [[s.id, { old, now }]] : [];
  }));
  if (!by.size) return out;
  const messages = before.messages.filter((m) => m.signalIds.some((id) => by.has(id)));
  out.messages = [...new Set(messages.map((m) => m.name))];
  out.receivers = [...new Set(messages.flatMap((m) => subscribersOf(before, m)))];

  const lru = new Map(before.devices.map((d) => [d.uid ?? d.id, d.id]));
  const say = (endpoint: string, was: NameRecord & { signalId?: string }, now: NameRecord & { signalId?: string } | undefined, name: string) => {
    const pair = by.get(was.signalId!)!;
    const text = `${name} of ${lru.get(was.device) ?? was.device} in ${endpoint}`;
    if (!now || now.signalId === was.signalId) { out.left.push(`${text}. It was made for ${unfitFor(pair.old, pair.now) ?? 'the old signal'}. It is kept and set aside. Move it on Software when it fits.`); return; }
    if (asideOf(after, now) && asideOf(before, was)) { out.left.push(`${text}. It has no path in the design, before and after. It is kept and set aside.`); return; }
    out.names.push(text);
  };
  const next = new Map((after.signalBindings ?? []).map((b) => [b.id, b]));
  const called = new Map(allTargets(before).map((t) => [t.id, t.name ?? t.id]));
  const builtIn = allTargets(before);
  // Variables have no ID. A replacement leaves them in their order.
  const at = new Map(before.mappings.map((m, i) => [m, i]));
  for (const m of signalVariables(before)) {
    if (!by.has(m.signalId!)) continue;
    const now = after.mappings[at.get(m)!];
    if (m.variable) say(builtIn.find((t) => t.key === 'fsw')?.name ?? 'Flight software', m, now, m.variable);
    if (m.simulation) say(builtIn.find((t) => t.key === 'sim')?.name ?? 'Simulation', m, now, m.simulation);
  }
  for (const b of bindingsInUse(before)) if (by.has(b.signalId)) say(called.get(b.target) ?? b.target, b, next.get(b.id), b.path);

  const numbered: string[] = [];
  for (const [id, { old }] of by) {
    out.requirements.push(...(old.requirements ?? []).map((r) => r.id));
    if (signalRequirements(before, id).length) numbered.push(old.name);
  }
  if (numbered.length) out.left.push(`The numbers of the generated requirements of ${numbered.length > 3 ? plural(numbered.length, 'signal') : list(numbered)}. They hold the number of the signal, so they are new.`);
  return out;
}
