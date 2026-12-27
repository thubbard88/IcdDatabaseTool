import type { Device, Project } from '../../../core/model/types';
import { once } from '../once';
import { plural } from '../routing';
import { readerOf, rowsOfLru, type Cell } from './cells';
import { columnOfTarget, type Column } from './columns';
import { runsAs } from './configurations';
import { allTargets } from './data';
import { idOf } from './resolve/values';
import { isNoPath, type GridRow } from './rows';

/**
 * The only place that counts which variables a software endpoint has, and which are open. The page of an LRU, the page of
 * an endpoint and the list of endpoints all ask here, so that they say the same.
 *
 * What an LRU sends is counted in signals: one that is sent on two buses is one, and is filled once each of its paths has
 * a name. What it receives is counted in paths, as each needs a name of its own. A signal that nothing carries cannot
 * have a name, and is only in `noPath`. Whether a path is open is what its cell on Signal bindings says.
 */
export interface Tally {
  total: number;
  /** Every path of it has a name. */
  filled: number;
  /** A path of it needs a name and has none. Not the rest of `total`: where the LRU does not run as the endpoint, nothing is open. */
  open: number;
}

/**
 * What the configuration says of the LRU, seen from the endpoint: it runs `here`, is real `hardware`, is `off`, or runs as
 * an `other` endpoint. `none`: no configuration is given. A recorder is `here` where the configuration has it on, and else `none`.
 */
export type RunsHere = 'here' | 'hardware' | 'off' | 'other' | 'none';

export interface EndpointCount extends Tally {
  /** The LRU, by permanent ID and by name. */
  lru: string;
  name: string;
  /** Of `total`, `filled` and `open`. `both` where the LRU sends and receives: then say the two apart, as `countText` does. */
  unit: 'signals' | 'paths' | 'both';
  /** In signals, the discretes that it sets among them. */
  sends: Tally;
  /** In paths, the discretes that it reads among them. */
  receives: Tally;
  /** The same as `open`, but each path of a signal that is sent for itself: the number that Signal bindings shows. */
  openPaths: number;
  /** How many variables there are. The same name on several paths of a signal that is sent is one. */
  variables: number;
  /** Signals that nothing carries yet. They are in no other number. */
  noPath: number;
  runs: RunsHere;
}

export interface EndpointCounts {
  /** By permanent ID, every LRU, in the order of the project. */
  lrus: Map<string, EndpointCount>;
  totals: Tally & { openPaths: number; variables: number; /** LRUs that have a variable. */ lrus: number };
}

function runsOf(p: Project, target: string, lru: string, configurationId?: string): RunsHere {
  const c = p.integrationNewer === undefined ? p.configurations?.find((x) => x.id === configurationId) : undefined;
  if (!c) return 'none';
  if (allTargets(p).find((t) => t.id === target)?.kind === 'observer') return c.observers?.includes(target) ? 'here' : 'none';
  const as = runsAs(c, lru);
  return as === target ? 'here' : as === 'hardware' || as === 'off' ? as : 'other';
}

/**
 * The same for any choice of rows, as those of one message: each unit is a signal that is sent with all its paths, or one
 * path that is received. What cannot have a name of this endpoint is left out.
 */
export function countUnits(p: Project, column: Column, units: readonly GridRow[][], cellOf: (row: GridRow, column: Column) => Cell): Tally & { openPaths: number; variables: number } {
  const t = allTargets(p).find((x) => x.id === column.target)!;
  // What is retired is hidden everywhere, and a recorder may leave signals out: nothing of them is open.
  const counts = !t.retired && t.kind !== 'observer';
  const out = { total: 0, filled: 0, open: 0, openPaths: 0, variables: 0 };
  for (const rows of units) {
    if (isNoPath(rows[0])) continue;
    const cells = rows.map((row) => cellOf(row, column));
    const open = counts ? cells.filter((x) => x.state === 'needed').length : 0;
    out.total += 1;
    if (cells.every((x) => x.path)) out.filled += 1;
    if (open) out.open += 1;
    out.openPaths += open;
    out.variables += new Set(cells.flatMap((x) => x.path || [])).size;
  }
  return out;
}

/**
 * How many variables a list of names is, as `countUnits` counts them: the same name on several paths of a signal that is
 * sent is one, and each path that is received has its own.
 */
export const variablesAmong = (names: readonly { device: string; signalId?: string; discreteId?: string; subscriptionId?: string; frameId?: string; port?: string; path: string }[]): number =>
  new Set(names.map((x) => JSON.stringify([x.device, x.signalId, x.discreteId, x.path, ...(x.subscriptionId === undefined ? [] : [x.subscriptionId, x.frameId, x.port])]))).size;

function countLru(p: Project, column: Column, d: Device, configurationId?: string): EndpointCount {
  const { target } = column;
  const cellOf = readerOf(p, column, configurationId);
  const lru = idOf(d);
  const out: EndpointCount = {
    lru, name: d.id, unit: 'signals', total: 0, filled: 0, open: 0, sends: { total: 0, filled: 0, open: 0 }, receives: { total: 0, filled: 0, open: 0 },
    openPaths: 0, variables: 0, noPath: 0, runs: runsOf(p, target, lru, configurationId),
  };
  const units = new Map<string, GridRow[]>();
  for (const row of rowsOfLru(p, d.id)) {
    if (isNoPath(row)) { out.noPath += 1; continue; }
    const key = row.role === 'Sends' ? row.value : row.key;
    const own = units.get(key);
    if (own) own.push(row); else units.set(key, [row]);
  }
  const all = [...units.values()];
  for (const [into, role] of [[out.sends, 'Sends'], [out.receives, 'Receives']] as const) {
    const { openPaths, variables, ...own } = countUnits(p, column, all.filter(([x]) => x.role === role), cellOf);
    Object.assign(into, own);
    out.openPaths += openPaths;
    out.variables += variables;
  }
  for (const k of ['total', 'filled', 'open'] as const) out[k] = out.sends[k] + out.receives[k];
  out.unit = !out.receives.total ? 'signals' : out.sends.total ? 'both' : 'paths';
  return out;
}

const keyFor = (...x: (string | undefined)[]) => JSON.stringify(x.map((y) => y ?? ''));
const knownAt = once((_: Project) => new Map<string, EndpointCount>());
/**
 * The same for one LRU, by permanent ID, and nothing if either is not there. The page of an LRU asks for no more than
 * itself, so that it is quick after each name also where there are many LRUs.
 */
export function endpointCountAt(p: Project, target: string, lru: string, configurationId?: string): EndpointCount | undefined {
  const all = knownAt(p);
  const key = keyFor(target, lru, configurationId);
  let own = all.get(key);
  if (!own) {
    const column = columnOfTarget(p, target);
    const d = p.devices.find((x) => idOf(x) === lru);
    if (!column || !d) return undefined;
    all.set(key, (own = countLru(p, column, d, configurationId)));
  }
  return own;
}

function count(p: Project, target: string, configurationId?: string): EndpointCounts {
  const lrus = new Map<string, EndpointCount>();
  const totals = { total: 0, filled: 0, open: 0, openPaths: 0, variables: 0, lrus: 0 };
  if (!columnOfTarget(p, target)) return { lrus, totals };
  for (const d of p.devices) {
    const out = endpointCountAt(p, target, idOf(d), configurationId)!;
    for (const k of ['total', 'filled', 'open', 'openPaths', 'variables'] as const) totals[k] += out[k];
    if (out.variables) totals.lrus += 1;
    lrus.set(out.lru, out);
  }
  return { lrus, totals };
}

const known = once((_: Project) => new Map<string, EndpointCounts>());

/**
 * The variables of one endpoint at every LRU. With a configuration, a variable is open only where an LRU runs as the
 * endpoint. Without one, only those of Flight software are, as on Signal bindings. Worked out once for each version of
 * the project.
 */
export function endpointCounts(p: Project, target: string, configurationId?: string): EndpointCounts {
  const all = known(p);
  const key = keyFor(target, configurationId);
  let own = all.get(key);
  if (!own) all.set(key, (own = count(p, target, configurationId)));
  return own;
}

/** What is open in one configuration, over every endpoint that it runs: in all, and by the permanent ID of the LRU. */
export function openInConfiguration(p: Project, configurationId: string): { open: number; lrus: Map<string, number> } {
  const c = p.configurations?.find((x) => x.id === configurationId);
  const lrus = new Map<string, number>();
  let open = 0;
  const used = c && p.integrationNewer === undefined ? new Set(p.devices.map((d) => runsAs(c, idOf(d)))) : new Set<string>();
  for (const target of used) {
    for (const x of endpointCounts(p, target, configurationId).lrus.values()) {
      if (x.runs !== 'here') continue;
      lrus.set(x.lru, x.open);
      open += x.open;
    }
  }
  return { open, lrus };
}

/** "7 of 9 signals", "1 of 32 paths", or "2 of 3 signals sent and 1 of 32 paths received". */
export function countText(c: Pick<EndpointCount, 'unit' | 'sends' | 'receives'>): string {
  const of = (x: Tally, what: string) => `${x.filled} of ${plural(x.total, what)}`;
  return c.unit === 'both' ? `${of(c.sends, 'signal')} sent and ${of(c.receives, 'path')} received` : c.unit === 'signals' ? of(c.sends, 'signal') : of(c.receives, 'path');
}
/** "7 of 9 signals have a variable" */
export const haveText = (c: Pick<EndpointCount, 'unit' | 'sends' | 'receives' | 'total' | 'filled'>): string =>
  `${countText(c)} ${c.total === 1 || (c.unit !== 'both' && c.filled === 1) ? 'has' : 'have'} a variable`;
