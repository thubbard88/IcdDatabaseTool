import type { Project } from '../../../core/model/types';
import { once } from '../once';
import { openVariables, type OpenVariable } from '../sources';
import { valueOf } from './bound';
import { isObserver } from './edit';
import { judge, symbolListOf } from './symbols';
import { discreteRows } from './discretes';
import type { Column } from './columns';
import { noteOf, RANK } from './findings';
import { placesOf } from './places';
import type { Diagnostic, Level, Resolved } from './resolve';
import { convert } from './resolve/convert';
import { keyOf } from './resolve/values';
import { resolvedFor } from './resolved';
import { isDiscrete, isNoPath, pathRows, type AnyRow, type DiscreteRow, type GridRow, type ValueRow } from './rows';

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

/** Of names that are on no path. They are listed at the head of their signal or under Set aside, and say nothing of the cells. */
const APART = new Set<Diagnostic['code']>(['set-aside', 'path-not-assigned']);

interface Said { code: Diagnostic['code']; level: Level; say: string }

/** Whether what was found is of this row. What says no path is of every path of its value. */
export function isOf(x: object, row: ValueRow): boolean {
  const { frame, port } = x as { frame?: string; port?: string };
  return !row.path || ((frame === undefined || frame === row.path.frameId) && (port === undefined || port === row.path.port));
}

/**
 * The cell of each column, by row. In the column of the target that runs, what is wrong is what the resolver says. What
 * it did not look at, and every cell without a configuration, is checked by itself with the resolver's own functions.
 */
/** The cell of a discrete. As for a signal, one that the flight software has no name for is open where no configuration is chosen. */
function discreteCell(p: Project, row: DiscreteRow, c: Column, run?: Run): Cell {
  const path = c.read(p, row, c.fields[0].key);
  const records = !!run?.resolved.recording.includes(c.target);
  const mine = (run?.resolved.diagnostics ?? []).filter((d) => d.lru === run!.lru && d.discrete === row.discrete.id && !APART.has(d.code)
    && (records ? d.observer && d.target === c.target : c.target === run!.target && !d.observer && d.target === c.target));
  const bound = c.bound(p, row);
  if (!bound) return { state: (run ? mine.some((d) => d.code === 'unbound') : c.needed) ? 'needed' : 'unneeded', path };
  const said: Said[] = mine.filter((d) => d.code !== 'unbound' && d.level !== 'note').map((d) => ({ code: d.code, level: d.level, say: d.message }));
  const list = symbolListOf(p, c.target);
  if (list && !mine.some((d) => d.name !== undefined)) said.push(...judge(list, [path, ...((bound.bound as { alternates?: string[] }).alternates ?? [])], undefined, !isObserver(p, c.target) && row.role === 'Receives').map((x) => ({ code: x.code, level: 'warning' as const, say: `${row.device}, ${row.discrete.name} in ${c.name} ${x.text}` })));
  if (bound.count > 1 && !said.some((x) => x.code === 'duplicate-binding')) said.push({ code: 'duplicate-binding', level: 'error', say: `${row.device}, ${row.discrete.name} in ${c.name} has ${bound.count} ${row.mapping && (c.key === 'fsw' || c.key === 'simulation') ? 'variables' : 'bindings'}, as after a Git merge. Remove all but one.` });
  const [worst] = said.sort((a, b) => RANK[a.level] - RANK[b.level]);
  if (!worst) return { state: 'bound', path };
  return { state: worst.level === 'not-checked' ? 'unchecked' : 'problem', path, note: noteOf(worst.code, false), say: worst.say };
}

export function cellsOf(p: Project, device: string, rows: AnyRow[], columns: Column[], run?: Run): Map<string, Cell[]> {
  const open = openVariables(p, device);
  const found = new Map<string, Diagnostic[]>();
  for (const d of run?.resolved.diagnostics ?? []) {
    if (d.lru !== run!.lru || !d.signal || APART.has(d.code)) continue;
    const key = keyOf(d.lru, d.signal, d.subscription);
    found.set(key, [...(found.get(key) ?? []), d]);
  }
  const looked = new Map<string, Resolved['variables']>();
  for (const v of run?.resolved.variables ?? []) {
    if (v.lru !== run!.lru) continue;
    const key = keyOf(v.lru, v.signal, v.subscription);
    looked.set(key, [...(looked.get(key) ?? []), v]);
  }
  return new Map(rows.map((row) => {
    if (isDiscrete(row)) return [row.key, columns.map((c) => discreteCell(p, row, c, run))];
    let carried: boolean | undefined;
    const value = valueOf(p, row);
    const key = keyOf(value.device, value.signalId, value.subscriptionId);
    const here = (found.get(key) ?? []).filter((d) => isOf(d, row));
    return [row.key, columns.map((c): Cell => {
      const path = c.read(p, row, c.fields[0].key);
      // Nothing can be entered. A name that is there waits.
      if (isNoPath(row)) return { state: 'unneeded', path, ...(path ? { note: 'no path yet' } : {}) };
      const records = !!run?.resolved.recording.includes(c.target);
      // What is wrong with recording is for the column of the recorder; all else for that of what runs here.
      const mine = !run ? [] : records ? here.filter((d) => d.observer && d.target === c.target)
        : c.target === run.target ? here.filter((d) => !d.observer && (d.target === undefined || d.target === c.target)) : [];
      // With a configuration, a value is needed in the column of what runs here and nowhere else.
      const needed = run ? mine.some((d) => d.code === 'unbound') : c.needed;
      const bound = c.bound(p, row);
      if (!path && !bound) return { state: needed ? 'needed' : 'unneeded', path };
      const unnamed = c.key === 'fsw' ? open.find((x) => x.mapping === row.mapping) : undefined;
      if (unnamed) return { state: 'problem', path, note: 'does not say which source', open: unnamed };
      carried ??= !!row.path || placesOf(p, row).length > 0;
      if (!carried) return { state: 'problem', path, note: 'no frame carries it' };
      const what = `${row.device}, ${row.signal.name} in ${c.name}`;
      const said: Said[] = mine.filter((d) => d.code !== 'unbound' && d.level !== 'note').map((d) => ({ code: d.code, level: d.level, say: d.message }));
      if (bound && !records && !(run && c.target === run.target && looked.get(key)?.some((v) => isOf(v, row)))) {
        if (bound.count > 1) said.push({ code: 'duplicate-binding', level: 'error', say: `${what} has ${bound.count} bindings, as after a Git merge. Remove all but one.` });
        said.push(...convert(row.signal, bound.bound, bound.kind).problems.map((x) => ({ code: x.code, level: x.level, say: `${what} ${x.text}` })));
      }
      // Where the resolver has said nothing of it, the list of names is asked here. A recorder only reads.
      const list = symbolListOf(p, c.target);
      if (list && bound && !mine.some((d) => d.name !== undefined)) {
        const { path: now, type, alternates } = bound.bound as { path: string; type?: string; alternates?: string[] };
        const recorder = isObserver(p, c.target);
        said.push(...judge(list, [now, ...(recorder ? alternates ?? [] : [])], type, !recorder && row.role === 'Receives').map((x) => ({ code: x.code, level: 'warning' as const, say: `${what} ${x.text}` })));
      }
      if (bound && c.key === 'fsw' && bound.count > 1 && !said.some((x) => x.code === 'duplicate-binding')) said.push({ code: 'duplicate-binding', level: 'error', say: `${what} has ${bound.count} variables, as after a Git merge. Remove all but one.` });
      const [worst] = said.sort((a, b) => RANK[a.level] - RANK[b.level]);
      if (!worst) return { state: 'bound', path };
      return { state: worst.level === 'not-checked' ? 'unchecked' : 'problem', path, note: noteOf(worst.code, !!bound?.bound.type?.trim()), say: worst.say };
    })];
  }));
}

/** Every row of one LRU, by name: its paths, and its discretes after them. */
export const rowsOfLru = (p: Project, device: string): GridRow[] => [...pathRows(p, device), ...discreteRows(p, device)];

/**
 * The cells of any LRU, by row and column, for a page that shows several of them. Those of an LRU are worked out when the
 * first of them is asked for. What a newer version made is not looked at with a configuration.
 */
export function cellReader(p: Project, columns: Column[], configurationId?: string): (row: GridRow, column: Column) => Cell {
  const resolved = configurationId !== undefined && p.integrationNewer === undefined && p.configurations?.some((c) => c.id === configurationId) ? resolvedFor(p, configurationId) : undefined;
  const byLru = new Map<string, Map<string, Cell[]>>();
  return (row, column) => {
    let own = byLru.get(row.device);
    if (!own) {
      const lru = p.devices.find((d) => d.id === row.device);
      byLru.set(row.device, (own = cellsOf(p, row.device, rowsOfLru(p, row.device), columns, resolved && runOf(resolved, lru?.uid ?? row.device))));
    }
    return own.get(row.key)![columns.findIndex((c) => c.key === column.key)];
  };
}

const readers = once((_: Project) => new Map<string, ReturnType<typeof cellReader>>());
/** The same for the one column of a target, once for each version of the project: the page of an endpoint counts by the cells that it shows. */
export function readerOf(p: Project, column: Column, configurationId?: string): ReturnType<typeof cellReader> {
  const all = readers(p);
  const key = JSON.stringify([column.target, configurationId ?? '']);
  let own = all.get(key);
  if (!own) all.set(key, (own = cellReader(p, [column], configurationId)));
  return own;
}
