import type { Project, Signal } from '../../model/types';
import { hasWords, wordsOf } from '../catalogue';
import { once } from '../once';
import type { Target as LinkTarget } from '../router';
import { lostVariables } from '../sources';
import { placeOfName, searchNames, whereOf, type SoftwareName } from '../softwareNames';
import { bindingsOf } from './bound';
import { SIMULATION } from './columns';
import { allTargets, BUILT_IN_TARGETS, isBuiltIn } from './data';
import { valueRows, type ValueRow } from './rows';

/**
 * The search over all LRUs on Signal bindings: signal names and IDs, what every target calls a value, and requirement
 * IDs. A hit is a row of one LRU, or a name in the design that has no row any more (lib/softwareNames.ts).
 */

export interface Found {
  key: string;
  /** What matched, and what that is. */
  text: string;
  what: string;
  signal: Signal;
  /** "FCC-2", or "FCC-2 from ADC-C" where the LRU has the signal from several sources. */
  where: string;
  /** False when Signal bindings has no row for it. It leads to the list of names without a value, where that has it. */
  handled: boolean;
  screen: 'software' | 'signals';
  param: string;
  target?: LinkTarget;
  /** The column of the grid that has what matched. */
  col: string;
}

const [FSW] = BUILT_IN_TARGETS;

/** Every row of every LRU. Made only once something is searched for. */
const everyRow = once((p: Project): ValueRow[] => p.devices.flatMap((d) => valueRows(p, d.id)));

/** Where a row is, and how it is told from the others of its signal in the LRU. */
function placeOfRow(p: Project, rows: ValueRow[]) {
  const alike = new Map<string, ValueRow[]>();
  for (const r of rows) {
    const key = JSON.stringify([r.device, r.signal.id]);
    alike.set(key, [...(alike.get(key) ?? []), r]);
  }
  return (row: ValueRow) => {
    const same = alike.get(JSON.stringify([row.device, row.signal.id]))!;
    const several = same.filter((r) => r.role === 'Receives').length > 1;
    return {
      where: row.device + (several && row.from !== undefined ? ` from ${row.from}` : ''),
      handled: true, screen: 'software' as const, param: `${row.device}~${row.signal.id}`, signal: row.signal,
      ...(same.length > 1 ? { target: { message: row.messages[0].id } } : {}),
    };
  };
}

const WHAT: Record<SoftwareName['kind'], string> = { variable: 'Variable', 'software requirement': 'Requirement', 'simulation signal': 'Simulation signal' };

export function searchAll(p: Project, search: string): Found[] {
  const words = wordsOf(search);
  if (!words.length) return [];
  const whole = search.trim().toLowerCase();
  const rows = everyRow(p);
  const at = placeOfRow(p, rows);
  const levels: Found[][] = [[], [], []];
  /** Rows that are listed already, so that the signal's own name does not list them again. */
  const listed = new Set<string>();
  const add = (hit: Found) => {
    const text = hit.text.toLowerCase();
    levels[text === whole ? 0 : text.includes(whole) ? 1 : 2].push(hit);
  };

  for (const n of searchNames(p, search)) {
    // A name whose value is gone is dealt with in the list of the LRU that has it, where that lists it.
    const lost = n.handled ? undefined : n.devices.find((d) => p.devices.some((x) => x.id === d) && lostVariables(p, d).some((x) => x.mapping === n.mapping));
    const place = lost === undefined ? placeOfName(n) : { screen: 'software' as const, param: lost, target: { show: 'lost' as const } };
    add({
      key: JSON.stringify(['name', n.kind, n.text, n.devices[0], n.signal.id, n.mapping.subscriptionId ?? '']),
      text: n.text, what: WHAT[n.kind], signal: n.signal, where: whereOf(n), handled: n.handled,
      ...place, col: n.kind === 'simulation signal' ? SIMULATION.key : FSW.key,
    });
    for (const r of rows) if (n.devices.includes(r.device) && r.signal.id === n.signal.id && (n.source === undefined || r.messages.some((m) => m.id === n.message))) listed.add(r.key);
  }

  const targets = allTargets(p).filter((t) => !isBuiltIn(t.id) && !t.retired);
  if (p.signalBindings?.length) {
    for (const row of rows) {
      for (const t of targets) {
        for (const b of bindingsOf(p, t.id, row)) {
          for (const [text, what] of [[b.path, `${t.name} path`], ...(b.alternates ?? []).map((x) => [x, `${t.name} earlier name`] as const), [b.requirement, `${t.name} requirement`]] as const) {
            if (!text || !hasWords(`${text}\n${row.device}\n${row.from ?? ''}\n${row.signal.name}\n${row.signal.id}`.toLowerCase(), words)) continue;
            // Words that are all in the signal's name are for its own hit, not for each of its bindings.
            if (hasWords(`${row.signal.name}\n${row.signal.id}\n${row.device}\n${row.from ?? ''}`.toLowerCase(), words)) continue;
            add({ key: JSON.stringify([b.id, what, row.key]), text, what, ...at(row), col: t.id });
            listed.add(row.key);
          }
        }
      }
    }
  }

  for (const row of rows) {
    if (listed.has(row.key)) continue;
    const { signal } = row;
    if (!hasWords(`${signal.name}\n${signal.id}\n${row.device}\n${row.from ?? ''}`.toLowerCase(), words)) continue;
    // A search for an LRU alone would list everything it has.
    if (!words.some((w) => `${signal.name}\n${signal.id}`.toLowerCase().includes(w))) continue;
    add({ key: JSON.stringify(['signal', row.key]), text: signal.id.toLowerCase().includes(whole) ? signal.id : signal.name, what: 'Signal', ...at(row), col: FSW.key });
  }
  return levels.flat();
}
