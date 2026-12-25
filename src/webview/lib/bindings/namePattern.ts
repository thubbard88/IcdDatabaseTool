import type { Project, Signal } from '../../model/types';
import type { Column } from './columns';
import { isBound, spotsOf, takenPaths } from './fill';
import { rowKeyOf } from './rows';
import type { Suggestions } from './suggest';

/**
 * Names for many paths of one LRU at once, made from a pattern such as `eicas_{signal}_{bus}`. Only a path without a
 * name is given one. The type and the unit come from the ICD. It gives what the suggestions give, so that one preview
 * shows, refuses and writes both.
 */

/** What a pattern can hold, each in lower case with underscores. */
export const PLACEHOLDERS = ['signal', 'bus', 'lru', 'from', 'port', 'unit', 'message'] as const;
export const DEFAULT_PATTERN = '{lru}_{signal}_{bus}';

const slug = (text: string) => text.replace(/°/g, 'deg').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();
/** The software type that holds a signal of each kind. */
export const SOFTWARE_TYPES: Record<Signal['type'], string> = { float: 'float32', bool: 'bool', enum: 'uint8', uint: 'uint16' };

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
    const type = c.fields.some((f) => f.key === 'type') ? row.mapping?.type || SOFTWARE_TYPES[row.signal.type] : undefined;
    const unit = c.fields.some((f) => f.key === 'unit') ? row.mapping?.unit || row.signal.unit || undefined : undefined;
    out.rows.push({ row, ...(where ? { where } : {}), candidates: [{ row, on, ...(where ? { where } : {}), path, type, unit, why: '' }] });
  }
  return out;
}
