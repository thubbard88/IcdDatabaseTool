import type { Project } from './model/types';
import { messageById } from './lookup';
import { LOSS_KINDS, type AskedNeed, type Loss, type LossResult, type NeedProblem, type NeedResult, type SourceState, type Unknown } from './sourceLoss';

/**
 * What a result of sourceLoss.ts is said with (issue #406, section 4 of docs/design/source-loss.md), for the screen, Checks
 * and the command line. Never "fault tolerant", "safe", "fail-operational" or "independent" alone.
 */

/** Stands beside every result. */
export const SOURCE_NOTE = 'Goes by the modelled connections only. This is no safety analysis.';

export const STATE_WORDS: Record<SourceState, string> = { met: 'met', 'not met': 'not met', unknown: 'unknown' };

const list = (all: readonly string[]) => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`);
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

/** "the loss of CAN-A" */
export const lossText = (l: Loss): string => (l.kind === 'connection' ? `the loss of the connection of ${l.device} port ${l.name} to ${l.bus}` : `the loss of ${l.id}`);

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

/** The project gives the names of the messages. */
export function unknownText(p: Project, u: Unknown): string {
  if (u.kind === 'forwards') return `${u.source} also receives this signal, from ${list(u.from)}. It may only pass it on.`;
  if (u.kind === 'frame') return `${u.source} sends it on a bus with several frames, and none says that it holds the signal.`;
  return `Several LRUs send ${list(u.messages.map((id) => messageById(p, id)?.name ?? id))}, so nobody can tell whether ${u.source} sends it.`;
}

export const PROBLEM_TEXT: Record<NeedProblem, string> = {
  signal: 'The signal is not in the project.',
  receiver: 'The LRU is not in the project.',
  counts: 'The numbers are not valid. After a loss: from 1 to the number with nothing lost.',
  twice: 'There are two needs for this signal and LRU.',
};
