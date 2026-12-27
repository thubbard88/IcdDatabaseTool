import type { Project, Signal } from '../../core/model/types';
import type { ScreenId } from './checks';
import { carriesChannels } from '../../core/protocols';
import { publishersOf, subscribersOf } from './routing';
import { calledWithSource, messageText, publishedBy, realizationText } from './sources';
import { userOf, type Implementation, type SignalTrace } from './signalCatalogue';

/**
 * Whether a signal is defined all the way through: specified, carried by a
 * message, placed on a bus that reaches every receiver, and given a software
 * variable and a simulation signal in every LRU that handles it.
 */

export type StageKey = 'definition' | 'logical' | 'physical' | 'software' | 'simulation';
export type StageState = 'complete' | 'partial' | 'missing' | 'na';

export interface Stage {
  key: StageKey;
  label: string;
  /** Two or three letters for the catalogue column. */
  short: string;
  state: StageState;
  /** Items in place out of items needed, e.g. LRUs with a variable. */
  done: number;
  total: number;
  /** What is still missing, in plain words. Empty when complete. */
  gaps: string[];
  /** Where to go to fill the gaps. */
  fix?: { screen: ScreenId; param?: string; label: string };
}

const STAGES: { key: StageKey; label: string; short: string }[] = [
  { key: 'definition', label: 'Definition', short: 'Def' },
  { key: 'logical', label: 'Logical', short: 'Log' },
  { key: 'physical', label: 'Physical', short: 'Phy' },
  { key: 'software', label: 'Software variable', short: 'SW' },
  { key: 'simulation', label: 'Simulation signal', short: 'Sim' },
];

/** What a complete definition of a signal states, each with whether it does and what to say when it does not. */
function specification(s: Signal): [boolean, string][] {
  const spec: [boolean, string][] = [[!!s.description?.trim(), 'No description of what the signal is.']];
  if (s.type === 'float' || s.type === 'uint') spec.push([!!s.range, 'No functional range.'], [!!s.resolution, 'No required resolution.']);
  if (s.type === 'enum') spec.push([!!s.enumValues?.length, 'No enum values.']);
  spec.push([s.onChange === true || s.rateHz !== undefined, 'No required rate.'], [s.latencyMs !== undefined, 'No specified delay.']);
  return spec;
}
export const definitionGaps = (s: Signal) => specification(s).filter(([ok]) => !ok).map(([, text]) => text);

export function endToEnd(p: Project, trace: SignalTrace): Stage[] {
  const s = trace.signal;
  const make = (key: StageKey, checks: [boolean, string][], fix?: Stage['fix']): Stage => {
    const gaps = checks.filter(([ok]) => !ok).map(([, text]) => text);
    const done = checks.length - gaps.length;
    const state: StageState = gaps.length === 0 ? 'complete' : done === 0 ? 'missing' : 'partial';
    return { ...STAGES.find((x) => x.key === key)!, state, done, total: checks.length, gaps, fix: gaps.length ? fix : undefined };
  };
  if (trace.status === 'Retired') return STAGES.map((x) => ({ ...x, state: 'na', done: 0, total: 0, gaps: [] }));

  const definition = make('definition', specification(s));

  const messages = trace.messages;
  const logical = make('logical', messages.length === 0
    ? [[false, 'Not in any logical message.']]
    : messages.flatMap((m): [boolean, string][] => {
      const pubs = publishersOf(p, m).length;
      return [
        [pubs === 1, pubs === 0 ? `${messageText(p, m)} has no publishing LRU.` : `${messageText(p, m)} has ${pubs} publishing LRUs; it needs exactly one.`],
        [subscribersOf(p, m).length > 0, `${messageText(p, m)} has no receiver.`],
      ];
    }),
    // Receives of an LRU is where a receiver of a sent message is chosen. Publishers are settled on Routing.
    messages.every((m) => publishersOf(p, m).length === 1) && messages.length
      ? { screen: 'devices', label: 'Open Installed LRUs' } : { screen: 'routing', label: 'Open Routing' });

  const at = (i: Implementation) => { const from = publishedBy(p, i.message) ?? i.source; return i.bus.name + (from === undefined ? '' : ` from ${from}`); };
  const real = trace.implementations.filter((i) => !i.realization.example);
  const physical = make('physical', messages.length === 0
    ? [[false, 'Nothing to place on a bus until a message carries it.']]
    : messages.flatMap((m): [boolean, string][] => {
      const impls = real.filter((i) => i.message.id === m.id);
      if (impls.length === 0) return [[false, `${messageText(p, m)} is not on any bus.`]];
      const reached = new Set(impls.flatMap((i) => i.receivers.map((r) => r.device)));
      return [
        ...impls.map((i): [boolean, string] => [
          !!i.field || !!i.channel || i.realization.frames.some((f) => f.signalIds?.includes(s.id)),
          carriesChannels(i.bus) ? `No analog channel for it on ${at(i)}.` : `No bit position for it in ${realizationText(p, { messageId: m.id, bus: i.bus.name })}.`,
        ]),
        ...impls.filter((i) => i.rateOk === false).map((i): [boolean, string] => [false, `Sent at ${i.sentHz} Hz on ${at(i)}; it needs ${s.rateHz} Hz.`]),
        ...impls.filter((i) => i.timing?.late).map((i): [boolean, string] => [false, i.timing!.status === 'overloaded' ? `No limit can be put on its delay on ${at(i)}.` : `Misses its end-to-end limit on ${at(i)}.`]),
        ...impls.filter((i) => i.timing?.slow).map((i): [boolean, string] => [false, `Updated too slowly on ${at(i)} for its specified delay of ${s.latencyMs} ms.`]),
        ...subscribersOf(p, m).map((d): [boolean, string] => [reached.has(d), `${d} receives ${messageText(p, m)} but no bus carries it there.`]),
      ];
    }), { screen: 'messages', param: messages[0]?.id, label: messages.length ? `Open ${calledWithSource(p, messages[0])}` : 'Open Messages' });

  const lrus = trace.byPath;
  const none: [boolean, string][] = [[false, 'No LRU publishes or receives it yet.']];
  /** Signal bindings at the first LRU that lacks the name. */
  const bindingsFor = (lacks: (u: (typeof lrus)[number]) => boolean): Stage['fix'] => {
    const first = lrus.find(lacks);
    return first && { screen: 'software', param: `${first.device}~${s.id}`, label: 'Open Signal bindings' };
  };
  const software = make('software', lrus.length === 0 ? none
    : lrus.map((u) => [!!u.mapping?.variable, `No software variable in ${userOf(u)}.`]), bindingsFor((u) => !u.mapping?.variable));
  const simulation = make('simulation', lrus.length === 0 ? none
    : lrus.map((u) => [!!u.mapping?.simulation, `No simulation signal for ${userOf(u)}.`]), bindingsFor((u) => !u.mapping?.simulation));

  return [definition, logical, physical, software, simulation];
}

export const isComplete = (stages: Stage[]) => stages.every((x) => x.state === 'complete');
/** Stages complete, for sorting: fewest first. */
export const completeCount = (stages: Stage[]) => stages.filter((x) => x.state === 'complete').length;
