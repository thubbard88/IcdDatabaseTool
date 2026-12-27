import type { Project, SourceNeed } from './model/types';
import { messageById, realizationById } from './lookup';
import { list } from './routing';
import { messageText, realizationText } from './sources';
import { LOSS_KINDS, type AskedNeed, type Loss, type LossResult, type NeedProblem, type NeedResult, type SourceState, type Standing, type Unknown } from './sourceLoss';

/**
 * What a result of sourceLoss.ts is said with (issue #406, section 4 of docs/design/source-loss.md), for the screen, Checks
 * and the command line. Never "fault tolerant", "safe", "fail-operational" or "independent" alone.
 */

/** Stands beside every result: it is no more than what the project models. */
export const AS_MODELLED = 'Goes by the modelled connections only. This is no safety analysis.';

/** What the two numbers of a need are about. Said beside AS_MODELLED where no other text says it. */
export const COUNTS_SOURCES = 'Counts independent sources. One source is one LRU.';

export const STATE_WORDS: Record<SourceState, string> = { met: 'met', 'not met': 'not met', unknown: 'unknown' };

const sourcesWord = (n: number) => (n === 1 ? 'source' : 'sources');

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

/** LRUs that bring the signal, whether or not each of them counts as a source of its own. */
const bringing = (x: Standing): string[] => [...x.surviving, ...x.doubtful];
/**
 * The number that the state was judged by, where it is not simply that of the LRUs that bring the signal: some may only
 * pass it on, or share a bus where each needs its own. Then both numbers are said. Undefined where each LRU counts.
 */
function countText(x: Standing, ownBuses: boolean): string | undefined {
  const all = bringing(x).length;
  if (x.sure === x.possible && x.possible === all) return undefined;
  const amount = x.sure === x.possible ? (x.possible < all ? `at most ${x.possible}` : `${x.possible}`) : x.sure ? `${x.sure} to ${x.possible}` : `at most ${x.possible}`;
  const [is, their] = x.possible === 1 ? ['is', 'its'] : ['are', 'their'];
  const shares = ownBuses && x.possible < all;
  const what = !shares ? `${is} independent` : `${x.sure < x.possible ? `${is} independent and ` : ''}by a bus of ${their} own`;
  return `${all} ${all === 1 ? 'LRU brings' : 'LRUs bring'} it, and ${amount} of them ${what}`;
}

/** The loss that leaves the fewest sources first, by what the state is judged by. */
export const byFewest = (a: Standing, b: Standing): number => a.possible - b.possible || a.sure - b.sure;

/** "2 of 3 sources left after the loss of CAN-A, as modelled". The 3 are those that bring the signal while nothing is lost. `lost` names several losses that leave the same. */
export function leftText(r: NeedResult, x: LossResult, lost = lossName(x.loss)): string {
  const count = countText(x, false);
  if (count) return `After the loss of ${lost}, ${count}, as modelled`;
  const all = bringing(r.nominal).length;
  return `${x.possible} of ${all} ${sourcesWord(all)} left after the loss of ${lost}, as modelled`;
}

/** "With nothing lost, 3 LRUs bring it, and at most 2 of them by a bus of their own, as modelled". */
export function nothingLostText({ need, nominal: x }: NeedResult): string {
  const count = countText(x, !!need.separateBuses);
  return count ? `With nothing lost, ${count}, as modelled` : `With nothing lost: ${x.possible || 'no'} ${x.possible > 1 ? 'sources' : 'source'}, as modelled`;
}
/** The same, with the LRUs that bring it. */
export function nominalText(r: NeedResult): string {
  const [from, { doubtful }] = [bringing(r.nominal), r.nominal];
  return `${nothingLostText(r)}${from.length ? `: ${list(from)}` : ''}.${doubtful.length ? ` Not sure of ${list(doubtful)}.` : ''}`;
}

const RANK: Record<SourceState, number> = { 'not met': 0, unknown: 1, met: 2 };
/** What is left after the loss that leaves the least. Empty where no loss is looked at, which needText says. */
export function worstText(r: NeedResult): string {
  const [worst] = [...r.losses].sort((a, b) => RANK[a.state] - RANK[b.state] || byFewest(a, b));
  if (worst) return `Worst loss: ${leftText(r, worst)}.`;
  return r.need.losses?.length === 0 ? '' : 'No single loss takes a source away, as modelled.';
}

/** A statement of a person, shown as one. */
export const ownText = (lru: string, reason: string): string => `${lru} makes the value itself, as a person states: ${reason}`;

/** A loss that two or more sources depend on. */
export const sharedText = (r: NeedResult, x: LossResult): string =>
  `Shared: ${lossText(x.loss)} hits ${[...x.lost, ...x.doubtful.filter((s) => !r.nominal.doubtful.includes(s))].join(', ')}.`;

/** Why it is not known, for the signal that goes by `name`. The project gives the names of frames and messages. */
export function unknownText(p: Project, name: string, u: Unknown): string {
  if (u.kind === 'forwards') return `${u.source} receives ${name} from ${list(u.from)} as well, so it may only pass it on. If it makes the value itself, say so with a reason in the need.`;
  if (u.kind === 'frame') return `No frame of ${list(u.realizations.map((id) => { const r = realizationById(p, id); return r ? realizationText(p, r) : id; }))} says that it holds ${name}. Say in the frames which one does.`;
  return `Several LRUs publish ${list(u.messages.map((id) => { const m = messageById(p, id); return m ? messageText(p, m) : id; }))}, so nobody can tell which of them sends it. Leave one of them as the sender.`;
}

const SETTLE: Record<Unknown['kind'], string> = {
  forwards: 'Open the need on the page of the signal, under Sources, and say with a reason which of these LRUs make the value themselves.',
  frame: 'Say in the frames which one holds the signal.', publishers: 'Leave one LRU as the sender of each message.',
};
/** What a person does about a need of which it is not known whether it is met. */
export const settleText = (unknown: Unknown[]): string => [...(['forwards', 'frame', 'publishers'] as const).filter((k) => unknown.some((u) => u.kind === k)).map((k) => SETTLE[k]), 'Or change the connections.'].join(' ');

/** Why a need cannot be judged. */
export function problemText(n: Pick<SourceNeed, 'signalId' | 'receiver' | 'nominal' | 'minimum'>, problem: NeedProblem): string {
  if (problem === 'signal') return `The signal ${n.signalId} does not exist.`;
  if (problem === 'receiver') return `The LRU ${n.receiver} does not exist.`;
  if (problem === 'counts') return `${n.nominal} sources, and ${n.minimum} left after a loss, make no sense together. Both have to be whole numbers from 1 up, and the second no higher than the first.`;
  return 'This LRU has more than one need for this signal. Keep one of them.';
}
