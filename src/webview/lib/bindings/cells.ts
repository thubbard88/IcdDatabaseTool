import type { Project } from '../../model/types';
import { openVariables, type OpenVariable } from '../sources';
import { valueOf } from './bound';
import type { Column } from './columns';
import { noteOf, RANK } from './findings';
import { placesOf } from './places';
import type { Diagnostic, Level, Resolved } from './resolve';
import { convert } from './resolve/convert';
import { keyOf } from './resolve/values';
import type { ValueRow } from './rows';

/** The five states of a cell (section 11). Each is shown by an icon and words, never by colour alone. */
export type CellState = 'bound' | 'needed' | 'problem' | 'unchecked' | 'unneeded';

export const ICONS: Record<CellState, string> = { bound: '✓', needed: '+', problem: '⚠', unchecked: '?', unneeded: '—' };

export interface Cell {
  state: CellState;
  path: string;
  /** What is wrong with it, or what was not checked. */
  note?: string;
  /** The same as a sentence, with what to do about it. */
  say?: string;
  /** The variable names no source, and these are the ones it can be for. */
  open?: OpenVariable;
}

/** What the chosen configuration says of one LRU: what the resolver found, and the target that the LRU runs as. */
export interface Run {
  resolved: Resolved;
  /** Permanent ID. */
  lru: string;
  target?: string;
}

export function runOf(resolved: Resolved, lru: string): Run {
  return { resolved, lru, target: resolved.lrus.find((l) => l.id === lru)?.target };
}

interface Said { code: Diagnostic['code']; level: Level; say: string }

/**
 * The cell of each column, by row. In the column of the target that runs, what is wrong is what the resolver says. What
 * it did not look at, and every cell without a configuration, is checked by itself with the resolver's own functions.
 */
export function cellsOf(p: Project, device: string, rows: ValueRow[], columns: Column[], run?: Run): Map<string, Cell[]> {
  const open = openVariables(p, device);
  const found = new Map<string, Diagnostic[]>();
  for (const d of run?.resolved.diagnostics ?? []) {
    if (d.lru !== run!.lru || !d.signal || d.code === 'set-aside') continue;
    const key = keyOf(d.lru, d.signal, d.subscription);
    found.set(key, [...(found.get(key) ?? []), d]);
  }
  const looked = new Set((run?.resolved.variables ?? []).filter((v) => v.lru === run!.lru).map((v) => keyOf(v.lru, v.signal, v.subscription)));
  return new Map(rows.map((row) => {
    let carried: boolean | undefined;
    const value = valueOf(p, row);
    const key = keyOf(value.device, value.signalId, value.subscriptionId);
    return [row.key, columns.map((c): Cell => {
      const path = c.read(p, row, c.fields[0].key);
      const mine = run && c.target === run.target ? (found.get(key) ?? []).filter((d) => d.target === undefined || d.target === c.target) : [];
      // With a configuration, a value is needed in the column of what runs here and nowhere else.
      const needed = run ? mine.some((d) => d.code === 'unbound') : c.needed;
      const bound = c.bound(p, row);
      if (!path && !bound) return { state: needed ? 'needed' : 'unneeded', path };
      const unnamed = c.key === 'fsw' ? open.find((x) => x.mapping === row.mapping) : undefined;
      if (unnamed) return { state: 'problem', path, note: 'does not say which source', open: unnamed };
      carried ??= placesOf(p, row).length > 0;
      if (!carried) return { state: 'problem', path, note: 'no frame carries it' };
      const said: Said[] = mine.filter((d) => d.code !== 'unbound' && d.level !== 'note').map((d) => ({ code: d.code, level: d.level, say: d.message }));
      if (bound && !(run && c.target === run.target && looked.has(key))) {
        const what = `${row.device}, ${row.signal.name} in ${c.name}`;
        if (bound.count > 1) said.push({ code: 'duplicate-binding', level: 'error', say: `${what} has ${bound.count} bindings, as after a Git merge. Remove all but one.` });
        said.push(...convert(row.signal, bound.bound, bound.kind).problems.map((x) => ({ code: x.code, level: x.level, say: `${what} ${x.text}` })));
      }
      const [worst] = said.sort((a, b) => RANK[a.level] - RANK[b.level]);
      if (!worst) return { state: 'bound', path };
      return { state: worst.level === 'not-checked' ? 'unchecked' : 'problem', path, note: noteOf(worst.code, !!bound?.bound.type?.trim()), say: worst.say };
    })];
  }));
}
