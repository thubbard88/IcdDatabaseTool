import type { Project, Signal } from '../../../core/model/types';
import { softwareFor } from '../signalCatalogue';
import { suggestFor } from '../suggestMappings';
import { mappingFor } from '../sources';
import { deviceById } from '../lookup';
import { bindingsAt } from './bound';
import type { Column } from './columns';
import { inDesign, isBound, nameAt, spotsOf, takenPaths, targetOf, type Made, type Spot } from './fill';
import { alikePaths } from './like';
import { rowText, type ValueRow } from './rows';

/**
 * Suggested bindings of one target for the paths of one LRU that have none, each with the reason for it. Names follow
 * lib/suggestMappings.ts, which "Fill names" uses; unlike there, a name that is taken is not numbered but refused. The
 * name of a sibling path is shown as an example, and never filled in.
 */

export interface Candidate extends Made { why: string }
export interface Suggested {
  row: ValueRow;
  /** "CAN-A at CAN1", where the value has several paths. */
  where?: string;
  /** What another path of the same value is called. */
  example?: string;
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

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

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
  const here = deviceById(p, device)!;
  const spots = spotsOf(p, device);
  const elsewhere = new Map<string, Spot[]>();
  const spotsAt = (lru: string) => elsewhere.get(lru) ?? elsewhere.set(lru, spotsOf(p, lru)).get(lru)!;
  const signalsAt = new Map(p.devices.map((d) => [d.id, new Set(p.messages.filter((m) => p.roles[m.id]?.[d.id]).flatMap((m) => m.signalIds))]));
  const bindingOf = (x: Spot) => (inDesign(c) ? undefined : bindingsAt(p, c.target, x.on)[0]);
  const typed = c.fields.some((f) => f.key === 'type');
  for (const spot of spots) {
    const { row, on, where } = spot;
    if (isBound(p, c, on)) continue;
    const siblings = spots.filter((x) => x.on.key !== on.key && x.on.signalId === on.signalId && x.on.subscriptionId === on.subscriptionId);
    const candidates: Candidate[] = [];
    /** Names of another LRU that hold its own name: they come after the ones that do not. */
    const theirs = new Set<string>();
    const make = (x: Omit<Candidate, 'row' | 'on' | 'where'>) => candidates.push({ row, on, ...(where ? { where } : {}), ...x });
    // What the target calls the same signal at another LRU, on the same side. Where one program holds all, that name is taken.
    if (target.names !== 'target' && c.fields[0].key !== 'simulation') {
      for (const d of p.devices) {
        if (d.id === device || !signalsAt.get(d.id)!.has(row.signal.id)) continue;
        for (const x of spotsAt(d.id)) {
          if (x.row.signal.id !== row.signal.id || x.row.role !== row.role) continue;
          // Where the value comes by several paths, only the like one says anything about this one.
          if (siblings.length && !alikePaths(p, d, x.on, here, on)) continue;
          const path = nameAt(p, c, x.on);
          if (!path) continue;
          const b = bindingOf(x);
          if (namesLru(path, d.id)) theirs.add(path);
          make({ path, type: typed ? (inDesign(c) ? x.row.mapping?.type : b?.type) || undefined : undefined, unit: c.key === 'fsw' ? x.row.mapping?.unit : b?.unit, conversion: b?.conversion, why: `${c.name} calls it this at ${d.id}.` });
        }
      }
    }
    const variable = row.mapping?.variable;
    if (variable && c.fields[0].key !== 'variable') {
      make({ path: variable, type: typed ? row.mapping!.type || undefined : undefined, ...(c.key !== 'simulation' && row.mapping!.unit ? { unit: row.mapping!.unit } : {}), why: 'The flight software variable of this path.' });
    }
    const pattern = patternOf(p, c, row, row.signal);
    if (pattern) {
      // Each path that is received is written into a name of its own.
      // A recorder uses a name once, also for what is sent.
      const several = siblings.length > 0 && (row.role === 'Receives' || target.kind === 'observer');
      const port = several && siblings.some((x) => x.on.bus === on.bus) ? `_${slug(on.portName ?? on.port ?? '')}` : '';
      make(several ? { path: `${pattern.path}_${slug(on.bus)}${port}`, type: pattern.type, why: `${pattern.why.slice(0, -1)}, and the bus: each path needs a name of its own.` } : { path: pattern.path, type: pattern.type, why: pattern.why });
    }
    // One entry for each name, the free ones first.
    const unique = candidates.filter((x, i) => candidates.findIndex((y) => y.path === x.path) === i)
      .sort((a, b) => Number(theirs.has(a.path)) - Number(theirs.has(b.path)));
    const [first, ...more] = [...unique.filter((x) => !taken.has(x.path)), ...unique.filter((x) => taken.has(x.path))];
    // A type that is stated already stays.
    const stated = typed ? (inDesign(c) ? mappingFor(p, on)?.type : '') : '';
    const keeping = (x: Candidate) => (stated ? { ...x, type: stated } : x);
    const named = siblings.find((x) => nameAt(p, c, x.on));
    const example = named ? `${nameAt(p, c, named.on)} is its name by ${named.where ?? named.on.bus}.` : undefined;
    if (first) out.rows.push({ row, ...(where ? { where } : {}), ...(example ? { example } : {}), candidates: [keeping(first), ...more.map(keeping)] });
    else out.none.push({ what: spot.text, why: example ?? 'No name can be made while a message has more than one publisher, and nothing else names it.' });
  }
  return out;
}

/** Why each of the chosen names cannot be used, by row: taken, or chosen for two values. */
export function refusedNames(s: Suggestions, chosen: Candidate[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const x of chosen) {
    if (!x.path.trim()) continue;
    const has = s.taken.get(x.path);
    const others = chosen.filter((y) => y !== x && y.path === x.path);
    if (has) out.set(x.row.key, `${x.path} is the name of ${has} already.`);
    else if (others.length) out.set(x.row.key, `${x.path} would also be the name of ${others.map((y) => rowText(y.row) + (y.where ? ` by ${y.where}` : '')).join(' and ')}.`);
  }
  return out;
}
