import { once } from '../../core/once';
import { deviceOf, roleOf } from '../../core/lookup';
import { sourceLoss, type NeedResult, type SourceState } from '../../core/sourceLoss';
import { STATE_WORDS } from '../../core/sourceWords';
import type { LossKind, Project, Signal } from '../../core/model/types';

/** Every need of a project judged, by its ID. Worked out once for each version of the project. */
export const judgedNeeds = once((p: Project): Map<string, NeedResult> => new Map(sourceLoss(p, p.sourceNeeds ?? []).map((r) => [r.need.id!, r])));

/** The signals that an LRU receives, in the order of the project. `lru` is its name. */
export function signalsReceived(p: Project, lru: string): Signal[] {
  const ids = new Set(p.messages.flatMap((m) => (roleOf(p, m.id, lru) === 'S' ? m.signalIds : [])));
  return p.signals.filter((s) => ids.has(s.id));
}

/** A signal in running text is in brackets. Many names have them already. */
export const inText = (name: string): string => (name.startsWith('[') ? name : `[${name}]`);

/** The name of an LRU, or what stands for it where it is not there. */
export const lruName = (p: Project, ref: string): string => deviceOf(p, ref)?.id ?? ref;

/** The kinds of loss, as the boxes of the form name them. */
export const KIND_WORDS: Record<LossKind, string> = { lru: 'an LRU', bus: 'a bus', connection: 'a connection' };

export const TONE: Record<SourceState, string> = { met: 'ok', 'not met': 'error', unknown: 'warn' };
/** A state as a badge says it. */
const BADGES: Record<SourceState, string> = { met: 'Met', 'not met': 'Not met', unknown: 'Unknown' };
export const badge = (s: SourceState): string => BADGES[s];
