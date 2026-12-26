import type { Project } from '../../model/types';
import { plural } from '../routing';
import { allTargets } from './data';
import type { Code, Diagnostic, Level } from './resolve';

/** What the page says of the resolver's diagnostics, and where each of them is mended. */

/**
 * Where a person mends what is found: in a cell of the grid, under Edit configurations, on the page Endpoints, in
 * Routing, or in Set aside below the grid. Every code has a place.
 */
export type Where = 'cell' | 'configuration' | 'target' | 'routing' | 'aside';

export const LEADS: Record<Code, Where> = {
  'configuration-gone': 'configuration',
  'lru-gone': 'configuration',
  'target-gone': 'configuration', // of a binding: aside
  'target-retired': 'target',
  'target-is-observer': 'configuration',
  'no-publisher': 'routing',
  'no-path': 'routing',
  'publisher-not-settled': 'routing',
  'source-off': 'configuration',
  unbound: 'cell',
  'duplicate-binding': 'cell',
  'source-not-named': 'cell', // of a binding: aside
  'path-not-assigned': 'cell',
  'field-twice': 'routing',
  'path-empty': 'cell',
  'type-not-checked': 'cell',
  'type-mismatch': 'cell',
  'range-too-small': 'cell',
  'unit-not-stated': 'cell',
  'unit-unknown': 'cell',
  'unit-incompatible': 'cell',
  'signal-without-unit': 'cell',
  'written-twice': 'cell',
  'read-and-written': 'cell',
  'frame-not-received': 'routing',
  'frame-not-encoded': 'routing',
  'analog-not-encoded': 'routing',
  'set-aside': 'aside', // of a retired target, whose bindings are not listed: target
  'observer-no-source': 'cell',
  'no-read-path': 'cell',
  'tap-not-shown': 'routing',
  'channel-twice': 'cell',
  'faster-than-source': 'cell',
  'discrete-not-stored': 'cell',
  'discrete-not-wired': 'routing', // Under Discretes
  'name-not-listed': 'cell',
  'name-read-only': 'cell',
  'name-type-differs': 'cell',
};

export function leadOf(p: Project, d: Diagnostic): Where {
  if ((d.code === 'target-gone' || d.code === 'source-not-named') && p.signalBindings?.some((b) => b.id === d.record)) return 'aside';
  // A retired target has no column, and what is set aside of it is not listed.
  const where = LEADS[d.code];
  if ((where === 'cell' || where === 'aside') && d.target && allTargets(p).find((t) => t.id === d.target)?.retired) return 'target';
  return where;
}

/** A few words for a cell, beside the path. The sentence of the diagnostic says the rest. */
export function noteOf(code: Code, typed: boolean): string {
  const words: Partial<Record<Code, string>> = {
    'no-publisher': 'nobody publishes it',
    'no-path': 'no frame carries it',
    'publisher-not-settled': 'several LRUs publish it',
    'source-off': 'its source is off',
    'duplicate-binding': 'bound more than once',
    'source-not-named': 'does not say which source',
    'path-not-assigned': 'not assigned to a path',
    'field-twice': 'twice in its frame',
    'path-empty': 'no name',
    'type-not-checked': typed ? 'type not checked' : 'type not stated',
    'type-mismatch': 'type does not fit',
    'range-too-small': 'range too small for the type',
    'unit-not-stated': 'unit not stated',
    'unit-unknown': 'unit not known',
    'unit-incompatible': 'units do not match',
    'signal-without-unit': 'the signal has no unit',
    'written-twice': 'written twice',
    'read-and-written': 'read and written',
    'observer-no-source': 'nothing to record',
    'no-read-path': 'cannot read inside hardware',
    'tap-not-shown': 'wiring not checked',
    'channel-twice': 'name used twice',
    'discrete-not-wired': 'not wired',
    'name-not-listed': 'not in the list of names',
    'name-read-only': 'read-only in the list',
    'name-type-differs': 'type differs from the list',
  };
  return words[code] ?? '';
}

export const LEVEL_WORD: Record<Level, string> = { error: 'Error', warning: 'Warning', note: 'Note', 'not-checked': 'Not checked' };
export const RANK: Record<Level, number> = { error: 0, warning: 1, 'not-checked': 2, note: 3 };

/** Those the result line steps through: the errors first, those of connections before those of recorders, then the warnings. */
export const openOf = (all: Diagnostic[]): Diagnostic[] => all.filter((d) => d.level === 'error' || d.level === 'warning').sort((a, b) => RANK[a.level] - RANK[b.level] || Number(!!a.observer) - Number(!!b.observer));

/** "2 notes and 1 not checked", or nothing. */
export function otherWords(all: Diagnostic[]): string {
  const [notes, unchecked] = (['note', 'not-checked'] as const).map((level) => all.filter((d) => d.level === level).length);
  return [notes ? plural(notes, 'note') : '', unchecked ? `${unchecked} not checked` : ''].filter(Boolean).join(' and ');
}
