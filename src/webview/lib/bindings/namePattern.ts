import type { Project, Signal } from '../../model/types';
import { refusedName } from '../codeNames';
import { fits } from '../units';
import type { Column } from './columns';
import { isBound, spotsOf, takenPaths } from './fill';
import { rowKeyOf } from './rows';
import { refusedNames, type Suggestions } from './suggest';

/**
 * Names for many paths of one LRU at once, made from a pattern such as `eicas_{signal}_{bus}`. Only a path without a
 * name is given one. The type and the unit come from the ICD. It gives what the suggestions give, so that one preview
 * shows, refuses and writes both.
 */

/** What a pattern can hold, each in lower case with underscores. */
export const PLACEHOLDERS = ['signal', 'bus', 'lru', 'from', 'port', 'unit', 'message'] as const;
export const DEFAULT_PATTERN = '{lru}_{signal}_{bus}';

const slug = (text: string) => text.replace(/°/g, 'deg').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();
const SOFTWARE_TYPES: Record<Signal['type'], string> = { float: 'float32', bool: 'bool', enum: 'uint8', uint: 'uint16' };
/** The software type for a signal: the usual one of its kind, or for whole numbers the first that holds all its values. */
export function softwareType(s: Signal): string {
  const usual = SOFTWARE_TYPES[s.type];
  const values = s.type === 'enum' ? (s.enumValues ?? []).map((v) => v.value) : s.type === 'uint' ? [s.min, s.max].filter((x) => x !== undefined) : [];
  if (!values.length) return usual;
  return [usual, 'uint16', 'int16', 'uint32', 'int32', 'uint64', 'int64'].find((t) => fits(t, Math.min(...values), Math.max(...values)) === 'fits') ?? usual;
}

/** Why a variable of flight software cannot be called this in C, or undefined. A member of a struct or an array is one too: adc_in.cas[2]. */
export function variableProblem(path: string): string | undefined {
  const why = path.split('.').map((part) => refusedName(part.replace(/(\[\d+\])+$/, ''), false)).find(Boolean);
  return why && `${path} cannot be a name in C: ${why}.`;
}

/** Why the pattern cannot be used, or undefined. */
export function patternProblem(pattern: string): string | undefined {
  if (!pattern.trim()) return 'Type a pattern.';
  const unknown = [...pattern.matchAll(/\{([^{}]*)\}/g)].find((m) => !(PLACEHOLDERS as readonly string[]).includes(m[1]));
  return unknown ? `${unknown[0]} is not known. Use ${PLACEHOLDERS.map((x) => `{${x}}`).join(', ')}.` : undefined;
}

/** @param only the rows to name, by row key: those that are listed on the page. Without it, every path. */
export function patternNames(p: Project, c: Column, device: string, pattern: string, only?: Set<string>): Suggestions {
  const out: Suggestions = { rows: [], none: [], taken: takenPaths(p, c, device) };
  if (patternProblem(pattern)) return out;
  for (const { row, on, where } of spotsOf(p, device)) {
    if ((only && !only.has(rowKeyOf(on))) || isBound(p, c, on)) continue;
    const words: Record<(typeof PLACEHOLDERS)[number], string> = {
      signal: row.signal.name, bus: on.bus, lru: device, from: row.from ?? device, port: on.portName ?? '', unit: row.signal.unit ?? '',
      message: row.messages.find((m) => m.id === on.messageId)?.name ?? row.messages[0].name,
    };
    const path = pattern.trim().replace(/\{(\w+)\}/g, (_, k: (typeof PLACEHOLDERS)[number]) => slug(words[k]));
    const type = c.fields.some((f) => f.key === 'type') ? row.mapping?.type || softwareType(row.signal) : undefined;
    const unit = c.fields.some((f) => f.key === 'unit') ? row.mapping?.unit || (['float', 'uint'].includes(row.signal.type) ? row.signal.unit : '') || undefined : undefined;
    out.rows.push({ row, ...(where ? { where } : {}), candidates: [{ row, on, ...(where ? { where } : {}), path, type, unit, why: '' }] });
  }
  return out;
}

/** The word that tells apart most of the paths that the pattern gives one name, such as `{from}` for what two LRUs send. Undefined when none helps. */
export function wordToAdd(p: Project, c: Column, device: string, pattern: string, only?: Set<string>): string | undefined {
  const refused = (x: string) => { const s = patternNames(p, c, device, x, only); return refusedNames(s, s.rows.map((r) => r.candidates[0])).size; };
  let least = refused(pattern);
  if (!least) return undefined;
  let best: string | undefined;
  for (const word of PLACEHOLDERS.map((x) => `{${x}}`).filter((x) => !pattern.includes(x))) {
    const n = refused(`${pattern.trim()}_${word}`);
    if (n < least) { least = n; best = word; }
  }
  return best;
}
