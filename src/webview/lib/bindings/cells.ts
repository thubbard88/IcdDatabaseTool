import type { Project } from '../../model/types';
import { openVariables, type OpenVariable } from '../sources';
import { bindingsOf, valueOf } from './bound';
import type { Column } from './columns';
import { noteOf, RANK } from './findings';
import { viaGone, wirePaths, type WirePath } from './observed';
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
  /** The path it is recorded from is gone or not chosen, and these are the ones there are. */
  vias?: WirePath[];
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
      const records = !!run?.resolved.recording.includes(c.target);
      // What is wrong with recording is for the column of the recorder; all else for that of what runs here.
      const mine = !run ? [] : records ? (found.get(key) ?? []).filter((d) => d.observer && d.target === c.target)
        : c.target === run.target ? (found.get(key) ?? []).filter((d) => !d.observer && (d.target === undefined || d.target === c.target)) : [];
      // With a configuration, a value is needed in the column of what runs here and nowhere else.
      const needed = run ? mine.some((d) => d.code === 'unbound') : c.needed;
      const bound = c.bound(p, row);
      if (!path && !bound) return { state: needed ? 'needed' : 'unneeded', path };
      const unnamed = c.key === 'fsw' ? open.find((x) => x.mapping === row.mapping) : undefined;
      if (unnamed) return { state: 'problem', path, note: 'does not say which source', open: unnamed };
      carried ??= placesOf(p, row).length > 0;
      if (!carried) return { state: 'problem', path, note: 'no frame carries it' };
      const said: Said[] = mine.filter((d) => d.code !== 'unbound' && d.level !== 'note').map((d) => ({ code: d.code, level: d.level, say: d.message }));
      const binding = bindingsOf(p, c.target, row)[0];
      if (binding && !records && viaGone(p, binding, row)) said.push({ code: 'via-gone', level: 'error', say: `${row.device}, ${row.signal.name} in ${c.name} is read from a path that does not carry it any more. Choose one that does.` });
      if (bound && !records && !(run && c.target === run.target && looked.has(key))) {
        const what = `${row.device}, ${row.signal.name} in ${c.name}`;
        if (bound.count > 1) said.push({ code: 'duplicate-binding', level: 'error', say: `${what} has ${bound.count} bindings, as after a Git merge. Remove all but one.` });
        said.push(...convert(row.signal, bound.bound, bound.kind).problems.map((x) => ({ code: x.code, level: x.level, say: `${what} ${x.text}` })));
      }
      const [worst] = said.sort((a, b) => RANK[a.level] - RANK[b.level]);
      if (!worst) return { state: 'bound', path };
      const lost = said.some((x) => x.code === 'via-gone' || x.code === 'path-not-chosen');
      return { state: worst.level === 'not-checked' ? 'unchecked' : 'problem', path, note: noteOf(worst.code, !!bound?.bound.type?.trim()), say: worst.say, ...(lost ? { vias: wirePaths(p, row) } : {}) };
    })];
  }));
}
