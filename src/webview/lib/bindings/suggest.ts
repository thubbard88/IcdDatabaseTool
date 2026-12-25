import type { Project, Signal } from '../../model/types';
import { softwareFor } from '../signalCatalogue';
import { suggestFor } from '../suggestMappings';
import { bindingsOf } from './bound';
import type { Column } from './columns';
import { isBound, pathIn, takenPaths, targetOf, written, type Made } from './fill';
import { valuesOf } from './resolve/values';
import { rowText, valueRows, type ValueRow } from './rows';

/**
 * Suggested bindings of one target for the values of one LRU that have none, each with the reason for it. Names follow
 * lib/suggestMappings.ts, which "Fill names" uses; unlike there, a name that is taken is not numbered but refused.
 */

export interface Candidate extends Made { why: string }
export interface Suggested {
  row: ValueRow;
  /** At least one. The first whose name is free comes first. */
  candidates: [Candidate, ...Candidate[]];
}
export interface Suggestions {
  rows: Suggested[];
  /** Values without a binding for which no name can be proposed. */
  none: { what: string; why: string }[];
  /** Who has each name that cannot be used. */
  taken: Map<string, string>;
}

const bindingOf = (p: Project, c: Column, row: ValueRow) => bindingsOf(p, c.target, row)[0];

/** The name that "Fill names" would give the value, were nothing named and nothing taken. */
function patternOf(p: Project, c: Column, row: ValueRow, signal: Signal): Candidate | undefined {
  const use = softwareFor(p, signal.id).find((u) => u.device === row.device && u.messages.some((m) => m.id === row.messages[0].id));
  if (!use) return undefined;
  // This value alone: what the LRU also sends of the signal is not what it receives.
  const own = { ...use, mapping: undefined, messages: row.messages, roles: [row.role === 'Sends' ? 'Publishes' as const : 'Receives' as const] };
  const s = suggestFor(p, signal.id, new Set(), [own])[0];
  if (c.fields[0].key === 'simulation') return s?.simulation ? { row, path: s.simulation, why: 'The usual name of a simulation signal: sender, signal and unit.' } : undefined;
  return s?.variable ? { row, path: s.variable, type: s.type, why: `The usual pattern: ${row.role === 'Sends' ? 'the LRU' : 'the sender'}, ${row.role === 'Sends' ? 'out' : 'in'}, the signal and its unit.` } : undefined;
}

/** Whether the name holds the name of that LRU, however it is written: FCC-L in plant.fcc_l.mode_cmd. */
function namesLru(path: string, lru: string): boolean {
  const parts = lru.match(/[a-z0-9]+/gi);
  return !!parts && new RegExp(`(^|[^a-z0-9])${parts.join('[^a-z0-9]*')}($|[^a-z0-9])`, 'i').test(path);
}

export function suggestions(p: Project, c: Column, device: string): Suggestions {
  const target = targetOf(p, c);
  const taken = takenPaths(p, c, device);
  const out: Suggestions = { rows: [], none: [], taken };
  const everyValue = valuesOf(p);
  for (const row of valueRows(p, device)) {
    if (isBound(p, c, row)) continue;
    const candidates: Candidate[] = [];
    /** Names of another LRU that hold its own name: they come after the ones that do not. */
    const theirs = new Set<string>();
    // What the target calls the same signal at another LRU, on the same side. Where one program holds all, that name is taken.
    if (target.names !== 'target' && c.fields[0].key !== 'simulation') {
      for (const v of everyValue) {
        if (v.device.id === device || v.signal.id !== row.signal.id || v.row.role !== row.role) continue;
        const path = pathIn(p, c, v.row);
        if (!path) continue;
        const b = bindingOf(p, c, v.row);
        if (namesLru(path, v.device.id)) theirs.add(path);
        candidates.push({ row, path, type: c.fields.some((f) => f.key === 'type') ? c.read(p, v.row, 'type') || undefined : undefined, unit: c.key === 'fsw' ? v.row.mapping?.unit : b?.unit, conversion: b?.conversion, why: `${c.name} calls it this at ${v.device.id}.` });
      }
    }
    const variable = row.mapping?.variable;
    if (variable && c.fields[0].key !== 'variable') {
      candidates.push({ row, path: variable, type: c.fields.some((f) => f.key === 'type') ? row.mapping!.type || undefined : undefined, ...(c.key !== 'simulation' && row.mapping!.unit ? { unit: row.mapping!.unit } : {}), why: 'The flight software variable of this value.' });
    }
    const pattern = patternOf(p, c, row, row.signal);
    if (pattern) candidates.push(pattern);
    // One entry for each name, the free ones first.
    const unique = candidates.filter((x, i) => candidates.findIndex((y) => y.path === x.path) === i)
      .sort((a, b) => Number(theirs.has(a.path)) - Number(theirs.has(b.path)));
    const [first, ...more] = [...unique.filter((x) => !taken.has(x.path)), ...unique.filter((x) => taken.has(x.path))];
    // A type that is stated already stays.
    const type = c.fields.some((f) => f.key === 'type') ? c.read(p, row, 'type') : '';
    const typed = (x: Candidate) => (type ? { ...x, type } : x);
    if (first) out.rows.push({ row, candidates: [typed(first), ...more.map(typed)] });
    else out.none.push({ what: rowText(row), why: 'No name can be made while a message has more than one publisher, and nothing else names it.' });
  }
  // Two values that the design has one name for get one suggestion.
  for (const x of written(p, c, out.rows.map((r) => r.candidates[0])).skipped) {
    out.rows.splice(out.rows.findIndex((r) => r.row.key === x.row.key), 1);
    out.none.push({ what: rowText(x.row), why: `${c.name} has one name for what ${device} sends and receives of this signal.` });
  }
  return out;
}

/** Why each of the chosen names cannot be used, by row: taken, or chosen for two values. */
export function refusedNames(s: Suggestions, chosen: Candidate[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const x of chosen) {
    const has = s.taken.get(x.path);
    const others = chosen.filter((y) => y !== x && y.path === x.path);
    if (has) out.set(x.row.key, `${x.path} is the name of ${has} already.`);
    else if (others.length) out.set(x.row.key, `${x.path} would also be the name of ${others.map((y) => rowText(y.row)).join(' and ')}.`);
  }
  return out;
}
