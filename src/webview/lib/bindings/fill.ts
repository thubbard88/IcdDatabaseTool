import type { Project, SignalBinding, Target } from '../../../core/model/types';
import { mappingFor } from '../sources';
import { withVariables, type VariableWrite } from '../softwareCsv';
import { bindingsAt, valueOf } from './bound';
import type { Column } from './columns';
import { discreteEnds } from './discretes';
import { allTargets } from './data';
import { addBinding, changeBinding, isObserver, OBSERVED } from './edit';
import { asideOf, bindingsInUse } from './follow';
import { givenPortIds } from './fixPaths';
import type { MappingField } from './ofSource';
import { pathsOfValue, type SignalPath } from './paths';
import { idOf, keyOf, valuesOf } from './resolve/values';
import { rowText, valueRows, type ValueRow } from './rows';
import { discreteRows } from './discretes';
import { signalVariables, variablesOfDiscrete } from '../discreteVariables';

/**
 * What copying from a like LRU and the suggestions share: the paths of an LRU, which names are taken where one is used
 * once, and how several bindings are written in one edit. Nothing here overwrites what is there, and every name that is
 * written says its path.
 */

/** One path of a value of an LRU. */
export interface Spot {
  /** The row of the value, as that of this path alone: its key and its flight software variable are those of the path. */
  row: ValueRow;
  on: SignalPath;
  /** "CAN-A at CAN1", where the value has several paths and that has to be said. */
  where?: string;
  /** The signal, its source and, where needed, the path, in a sentence. */
  text: string;
}

export function spotsOf(p: Project, device: string): Spot[] {
  return valueRows(p, device).flatMap((row) => {
    const paths = pathsOfValue(p, valueOf(p, row));
    const said = paths.map((x) => `${x.bus}${x.portName ? ` at ${x.portName}` : ''}`);
    return paths.map((on, i): Spot => {
      const where = paths.length < 2 ? undefined : said.indexOf(said[i]) === said.lastIndexOf(said[i]) ? said[i] : `${said[i]} in ${on.frameId}`;
      return { row: { ...row, key: on.key, mapping: mappingFor(p, on) }, on, ...(where ? { where } : {}), text: rowText(row) + (where ? ` by ${where}` : '') };
    });
  });
}

export interface Made {
  row: ValueRow;
  /** The name. */
  path: string;
  /** The path it is for. Without one it is the only one of the row. */
  on?: SignalPath;
  where?: string;
  type?: string;
  unit?: string;
  conversion?: SignalBinding['conversion'];
}

export const conversionText = ({ scale, offset }: NonNullable<Made['conversion']>): string => `× ${scale} + ${offset}`;

/** Whether the names of a column are in the design, as flight software variables. */
export const inDesign = (c: Column): boolean => c.fields[0].key === 'variable' || c.fields[0].key === 'simulation';

/** What the target calls a path. */
export const nameAt = (p: Project, c: Column, on: SignalPath): string =>
  (inDesign(c) ? mappingFor(p, on)?.[c.fields[0].key as MappingField] : bindingsAt(p, c.target, on)[0]?.path) ?? '';
/** Whether the target has something for the path already, which then stays as it is. */
export const isBound = (p: Project, c: Column, on: SignalPath): boolean => !!nameAt(p, c, on) || (!inDesign(c) && !!bindingsAt(p, c.target, on).length);

export const targetOf = (p: Project, c: Column): Target => allTargets(p).find((t) => t.id === c.target)!;

/** A value that has a path. `one` tells the variables apart: one variable of the design can hold two values. */
export interface User { who: string; writes: boolean; one: unknown }

/**
 * The paths that are there already where a binding at this LRU would use them: those of the LRU, or of the whole target
 * where one program holds all. The same spaces as the resolver's (lib/bindings/resolve/collisions.ts): a value that is
 * received is written into its path, one that is sent is read from it.
 */
export function pathUsers(p: Project, c: Column, device: string): Map<string, User[]> {
  const everywhere = targetOf(p, c).names === 'target';
  const out = new Map<string, User[]>();
  const add = (path: string, user: User) => { if (path) out.set(path, [...(out.get(path) ?? []), user]); };
  const lru = p.devices.find((d) => d.id === device);
  const field = c.fields[0].key;
  if (field === 'variable' || field === 'simulation') {
    // A name of the design, kept by the name of the LRU.
    const rows = new Map<string, ValueRow[]>();
    for (const m of signalVariables(p)) {
      if (!(everywhere || m.device === device) || !m[field]) continue;
      const of = rows.get(m.device) ?? rows.set(m.device, valueRows(p, m.device)).get(m.device)!;
      const roles = new Set(of.filter((r) => r.mapping === m).map((r) => r.role));
      const who = `${m.device}, ${p.signals.find((s) => s.id === m.signalId)?.name ?? m.signalId}`;
      // One that says its path says whether it is received.
      if (m.frameId !== undefined) { add(m[field]!, { who, writes: m.subscriptionId !== undefined, one: m }); continue; }
      if (roles.has('Sends') || !roles.size) add(m[field]!, { who, writes: false, one: m });
      if (roles.has('Receives')) add(m[field]!, { who, writes: true, one: m });
    }
    for (const d of p.devices) if (everywhere || d.id === device) for (const row of discreteRows(p, d.id)) for (const m of variablesOfDiscrete(p, d.id, row.discrete.id)) add(m[field] ?? '', { who: `${d.id}, ${row.discrete.name}`, writes: row.role === 'Receives', one: m });
    return out;
  }
  const uid = lru ? idOf(lru) : device;
  const values = new Map(valuesOf(p).map((v) => [keyOf(v.lru, v.signal.id, v.subscription), v]));
  for (const b of bindingsInUse(p)) {
    if (b.target !== c.target || (!everywhere && b.device !== uid) || asideOf(p, b)) continue;
    const of = values.get(keyOf(b.device, b.signalId, b.subscriptionId));
    const at = b.discreteId === undefined ? undefined : discreteEnds(p).get(b.discreteId);
    const own = p.devices.find((d) => idOf(d) === b.device)?.id;
    const who = of ? `${of.device.id}, ${of.signal.name}` : at && own ? `${own}, ${at.discrete.name}` : b.device;
    const writes = at ? at.to === own : b.subscriptionId !== undefined;
    add(b.path, { who, writes, one: b });
    // A recorder records under these too. They stay when the name changes, so they are never freed.
    if (isObserver(p, c.target)) for (const x of b.alternates ?? []) add(x, { who, writes, one: {} });
  }
  return out;
}

/** The paths that a suggestion does not use, each with who has it: stricter than the resolver, as names are made up there. */
export const takenPaths = (p: Project, c: Column, device: string): Map<string, string> =>
  new Map([...pathUsers(p, c, device)].map(([path, users]) => [path, users[0].who]));

/**
 * Each binding, into the path that is empty, or with `replace` also in place of the name that is there. One that cannot
 * be written is left out, and given back. The same project where none can be written.
 */
export function written(p: Project, c: Column, made: Made[], replace = false): { project: Project; done: number; skipped: Made[] } {
  let project = p;
  let done = 0;
  const skipped: Made[] = [];
  const variables: VariableWrite[] = [];
  const taken = new Set<string>();
  for (const x of made) {
    const paths = x.on ? [x.on] : pathsOfValue(p, valueOf(p, x.row));
    const on = paths.length === 1 ? paths[0] : undefined;
    if (!on || taken.has(on.key) || (!replace && isBound(project, c, on))) { skipped.push(x); continue; }
    if (inDesign(c)) {
      const had = mappingFor(p, on);
      const more = (f: 'type' | 'unit') => (x[f] && c.fields.some((y) => y.key === f) && !had?.[f] ? { [f]: x[f] } : {});
      variables.push({ device: x.row.device, signalId: x.row.signal.id, path: on, had, change: { [c.fields[0].key]: x.path, ...more('type'), ...more('unit') } });
    } else if (replace && bindingsAt(project, c.target, on).length) {
      // The binding stays, with all that it states, and says its path from now on. Of several, as after a Git merge, none is chosen.
      const [had, ...more] = bindingsAt(project, c.target, on);
      const r = more.length ? undefined : changeBinding(project, had.id, { path: x.path, frameId: on.frameId, ...(on.port === undefined ? {} : { port: on.port }), unassigned: undefined, via: undefined });
      if (!r || r.refused !== undefined) { skipped.push(x); continue; }
      project = r.project;
    } else {
      const { type, unit, conversion } = x;
      const at = { device: on.device, signalId: on.signalId, ...(on.subscriptionId === undefined ? {} : { subscriptionId: on.subscriptionId }), frameId: on.frameId, ...(on.port === undefined ? {} : { port: on.port }) };
      const r = addBinding(project, { target: c.target, ...at, path: x.path, type, unit, ...(conversion ? { conversion: { ...conversion } } : {}), ...(isObserver(p, c.target) ? OBSERVED : {}) });
      if (r.refused !== undefined) { skipped.push(x); continue; }
      project = r.project;
    }
    taken.add(on.key);
    done += 1;
  }
  if (variables.length) project = withVariables(project, variables);
  return { project: done ? givenPortIds(p, project) : p, done, skipped };
}
