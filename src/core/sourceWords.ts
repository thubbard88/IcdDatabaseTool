import type { Project, SourceNeed } from './model/types';
import { messageById, realizationById } from './lookup';
import { list } from './routing';
import { messageText, realizationText } from './sources';
import { LOSS_KINDS, type AskedNeed, type Loss, type LossResult, type NeedProblem, type NeedResult, type SourceState, type Unknown } from './sourceLoss';

/**
 * What a result of sourceLoss.ts is said with (issue #406, section 4 of docs/design/source-loss.md), for the screen, Checks
 * and the command line. Never "fault tolerant", "safe", "fail-operational" or "independent" alone.
 */

/** Stands beside every result: it is no more than what the project models. */
export const AS_MODELLED = 'Goes by the modelled connections only. This is no safety analysis.';

export const STATE_WORDS: Record<SourceState, string> = { met: 'met', 'not met': 'not met', unknown: 'unknown' };

const sourcesWord = (n: number) => (n === 1 ? 'source' : 'sources');
const count = (x: { sure: number; possible: number }) => (x.sure === x.possible ? `${x.sure}` : `${x.sure} to ${x.possible}`);

const KIND_WORDS = { lru: 'LRU', bus: 'bus', connection: 'connection' } as const;

/** What a need asks, as sentences. */
export function needText(n: AskedNeed): string {
  const kinds = n.losses ?? LOSS_KINDS;
  return [
    `Needs ${n.nominal} ${sourcesWord(n.nominal)}${n.separateBuses ? ', each on a bus of its own,' : ''} and ${n.minimum} after any one loss.`,
    ...(!kinds.length ? ['No loss is looked at.'] : kinds.length < LOSS_KINDS.length ? [`Losses looked at: ${list(kinds.map((k) => KIND_WORDS[k]))}.`] : []),
  ].join(' ');
}

/** "CAN-A", or "the connection of ADC-L CAN 1 to CAN-A". */
export const lossName = (l: Loss): string => (l.kind === 'connection' ? `the connection of ${l.device} ${l.name} to ${l.bus}` : l.id);
/** "the loss of CAN-A" */
export const lossText = (l: Loss): string => `the loss of ${lossName(l)}`;

/** "2 of 3 sources left after the loss of CAN-A, as modelled". The 3 are those that bring the signal while nothing is lost. */
export function leftText(r: NeedResult, x: LossResult): string {
  const all = r.nominal.surviving.length + r.nominal.doubtful.length;
  return `${count(x)} of ${all} ${sourcesWord(all)} left after ${lossText(x.loss)}, as modelled`;
}

/** The delivery while nothing is lost. */
export function nominalText({ nominal: x }: NeedResult): string {
  const from = [...x.surviving, ...x.doubtful];
  if (!from.length) return 'With nothing lost: no source.';
  return `With nothing lost: ${count(x)} ${sourcesWord(x.possible)}, from ${list(from)}.${x.doubtful.length ? ` Not sure of ${list(x.doubtful)}.` : ''}`;
}

/** Why it is not known, for the signal that goes by `name`. The project gives the names of frames and messages. */
export function unknownText(p: Project, name: string, u: Unknown): string {
  if (u.kind === 'forwards') return `${u.source} receives ${name} from ${list(u.from)} as well, so it may only pass it on. If it makes the value itself, say so with a reason in the need.`;
  if (u.kind === 'frame') return `No frame of ${list(u.realizations.map((id) => { const r = realizationById(p, id); return r ? realizationText(p, r) : id; }))} says that it holds ${name}.`;
  return `Several LRUs publish ${list(u.messages.map((id) => { const m = messageById(p, id); return m ? messageText(p, m) : id; }))}, so nobody can tell which of them sends it.`;
}

/** Why a need cannot be judged. */
export function problemText(n: Pick<SourceNeed, 'signalId' | 'receiver' | 'nominal' | 'minimum'>, problem: NeedProblem): string {
  if (problem === 'signal') return `The signal ${n.signalId} does not exist.`;
  if (problem === 'receiver') return `The LRU ${n.receiver} does not exist.`;
  if (problem === 'counts') return `${n.nominal} sources, and ${n.minimum} left after a loss, make no sense together. Both have to be whole numbers from 1 up, and the second no higher than the first.`;
  return 'This LRU has more than one need for this signal. Keep one of them.';
}
