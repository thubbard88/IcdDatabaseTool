import type { Place } from '../places';
import type { EffectivePolicy, Rules } from '../releasePolicy';

/** What core/releaseEvaluation.ts finds about a candidate for release, and a release keeps. */

export interface Reason {
  /** The rule and the permanent IDs of what it is about. A rename does not change it. */
  key: string;
  rule: keyof Rules | 'files' | 'errors' | 'standing' | 'recheck' | 'policy';
  effect: 'blocks' | 'reported' | 'optional' | 'accepted';
  /** Known to be wrong, or not known to be right. */
  nature: 'failing' | 'unassessed';
  item: string;
  text: string;
  /** What to do about it. */
  mend: string;
  place?: Place;
}

export interface Evaluation {
  policy: { number: number; preset: EffectivePolicy['preset']; checksum: string } | null;
  candidate: { revision: string; checksum: string };
  /** Null for a first release: then there was nothing to compare with, which is no pass. */
  base: { label: string; checksum: string } | null;
  result: 'passes' | 'blocked';
  reasons: Reason[];
}
