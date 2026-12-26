import type { Project, SignalBinding } from '../../model/types';
import { once } from '../once';
import { mappingFor } from '../sources';
import { bindingsAt } from './bound';
import type { Column } from './columns';
import { inDesign, isBound, nameAt, pathUsers, spotsOf, written, type Made, type Spot } from './fill';
import { PLACEHOLDERS, patternName, patternProblem, softwareType, variableProblem } from './namePattern';
import type { MappingField } from './ofSource';
import { rowText } from './rows';

/**
 * Names of one endpoint for many paths of one LRU at once (issue 373, A6): from a pattern, a pasted column, or the names
 * of another endpoint for the same paths. A plan lists what would be written and writes nothing. Copy from a like LRU
 * (like.ts) and a CSV file (csv.ts) have their own.
 */

export type NameSource =
  | { from: 'pattern'; pattern: string }
  /** One for each row, in their order. */
  | { from: 'paste'; lines: string[] }
  | { from: 'endpoint'; column: Column };

export interface Choices {
  /** Paths that have a name keep it, and are not listed. */
  onlyOpen: boolean;
  /** With a pattern: a signal that is sent by several paths gets one name for all of them. */
  oneName: boolean;
}

/** What can be typed over in the preview. */
export type Edits = Record<string, Partial<Record<'path' | 'type' | 'unit', string>>>;

/** A row of the preview: one name, for one path or for all paths of a signal that is sent. */
export interface Planned {
  /** The key of its first path. */
  key: string;
  /** The paths that get the name. */
  spots: [Spot, ...Spot[]];
  /** Empty where the source has none for this row. */
  path: string;
  type?: string;
  unit?: string;
  conversion?: SignalBinding['conversion'];
  /** The names that the paths have now, where it takes their place. */
  was?: string;
  /** The name is the one that another path of the signal has, and this is that path. */
  asOn?: string;
}

export interface FillPlan {
  rows: Planned[];
  /** Paths that are left out because they have a name. */
  already: number;
  /** Paths for which the other endpoint has no name. */
  none: number;
  /** Pasted lines for which there is no row. */
  over: number;
}

const spotsIn = once((_: Project) => new Map<string, Spot[]>());
const spots = (p: Project, device: string): Spot[] => {
  const all = spotsIn(p);
  return all.get(device) ?? all.set(device, spotsOf(p, device)).get(device)!;
};

/** What a path is by, for people: "CAN-A", or "CAN-A at CAN1" where the bus alone does not say it. */
export const byText = (x: Spot): string => x.where ?? x.on.bus;
const sent = (x: Spot) => x.on.subscriptionId === undefined;
/** The paths of one value that is sent may have one name: each reads it. A value that is received is written. */
const sameSent = (a: Spot, b: Spot) => sent(a) && sent(b) && a.on.signalId === b.on.signalId;

export function fillPlan(p: Project, c: Column, device: string, source: NameSource, { onlyOpen, oneName }: Choices): FillPlan {
  const out: FillPlan = { rows: [], already: 0, none: 0, over: 0 };
  if (source.from === 'pattern' && patternProblem(source.pattern)) return out;
  const together = oneName && source.from === 'pattern';
  const groups = new Map<string, Spot[]>();
  for (const x of spots(p, device)) {
    const key = together && sent(x) ? x.on.signalId : x.on.key;
    const own = groups.get(key);
    if (own) own.push(x); else groups.set(key, [x]);
  }
  const has = (f: string) => c.fields.some((x) => x.key === f);
  for (const all of groups.values()) {
    const open = onlyOpen ? all.filter((x) => !isBound(p, c, x.on)) : all;
    out.already += all.length - open.length;
    if (!open.length) continue;
    const spot = open[0];
    const { signal, mapping } = spot.row;
    const had = inDesign(c) ? undefined : bindingsAt(p, c.target, spot.on)[0];
    let path = '';
    let asOn: string | undefined;
    let stated: { type?: string; unit?: string; conversion?: SignalBinding['conversion'] } = {};
    if (source.from === 'pattern') {
      // Another path of the signal is named already: that name is the one for both.
      const named = open.length < all.length ? all.filter((x) => nameAt(p, c, x.on)) : [];
      if (new Set(named.map((x) => nameAt(p, c, x.on))).size === 1) {
        path = nameAt(p, c, named[0].on);
        asOn = byText(named[0]);
      } else path = patternName(source.pattern, device, all[0], together && all.length > 1);
    } else if (source.from === 'paste') {
      path = source.lines[out.rows.length]?.trim() ?? '';
    } else {
      const from = source.column;
      path = nameAt(p, from, spot.on);
      if (!path) { out.none += open.length; continue; }
      if (inDesign(from)) stated = from.fields[0].key === 'variable' ? { type: mapping?.type, unit: mapping?.unit } : {};
      else stated = bindingsAt(p, from.target, spot.on)[0] ?? {};
    }
    // What the flight software states of a path, or the binding that is there, stays.
    const design = inDesign(c) ? mapping : undefined;
    const type = has('type') ? design?.type || had?.type || stated.type || mapping?.type || softwareType(signal) : undefined;
    const numeric = signal.type === 'float' || signal.type === 'uint';
    const unit = !has('unit') ? undefined : had ? had.unit : design?.unit || stated.unit || (numeric ? mapping?.unit || signal.unit : '') || undefined;
    const conversion = inDesign(c) || had ? undefined : stated.conversion;
    const was = [...new Set(open.map((x) => nameAt(p, c, x.on)).filter((x) => x && x !== path))].join(', ');
    out.rows.push({ key: spot.on.key, spots: open as [Spot, ...Spot[]], path, type, unit, ...(conversion ? { conversion } : {}), ...(was ? { was } : {}), ...(asOn ? { asOn } : {}) });
  }
  if (source.from === 'paste') out.over = Math.max(0, source.lines.length - out.rows.length);
  return out;
}

export const edited = (rows: Planned[], edits: Edits): Planned[] => rows.map((x) => (edits[x.key] ? { ...x, ...edits[x.key] } : x));

/** Whether writing the row changes a name. Without this one that stays as it is would be counted. */
const changes = (p: Project, c: Column, x: Planned) => x.spots.some((s) => nameAt(p, c, s.on) !== x.path);

const called = (x: Planned) => {
  const s = x.spots[0];
  return rowText(s.row) + (x.spots.length === 1 && s.where ? ` by ${s.where}` : '');
};

/**
 * Why each of the chosen rows cannot be written, by its key. A name that is taken, or chosen twice, is refused and not
 * numbered. `share`: two paths of one signal that is sent may have one name.
 */
export function fillRefused(p: Project, c: Column, device: string, chosen: Planned[], share: boolean): Map<string, string> {
  const users = pathUsers(p, c, device);
  const records = (x: Spot): unknown[] => (inDesign(c) ? [mappingFor(p, x.on)] : bindingsAt(p, c.target, x.on));
  // Those that get a new name no longer hold their old one.
  const renamed = new Set(chosen.filter((x) => x.path.trim()).flatMap((x) => x.spots.flatMap(records)));
  const byName = new Map<string, Planned[]>();
  for (const x of chosen) {
    if (!x.path.trim()) continue;
    const own = byName.get(x.path);
    if (own) own.push(x); else byName.set(x.path, [x]);
  }
  const all = spots(p, device);
  const out = new Map<string, string>();
  const twoWrite = 'Two paths cannot write one variable. ';
  for (const x of chosen) {
    if (!x.path.trim()) continue;
    const [spot] = x.spots;
    const invalid = c.fields[0].key === ('variable' satisfies MappingField) ? variableProblem(x.path) : undefined;
    const siblings = share ? all.filter((s) => sameSent(s, spot)).flatMap(records) : [];
    const taken = users.get(x.path)?.find((u) => !renamed.has(u.one) && !siblings.includes(u.one));
    const others = byName.get(x.path)!.filter((y) => y !== x && !(share && sameSent(y.spots[0], spot)));
    const writes = (y: Planned) => !sent(y.spots[0]) && y.spots[0].on.signalId === spot.on.signalId;
    if (invalid) out.set(x.key, invalid);
    else if (!inDesign(c) && x.spots.some((s) => bindingsAt(p, c.target, s.on).length > 1)) out.set(x.key, `${c.name} has several bindings here, as after a Git merge. Remove all but one.`);
    else if (taken) out.set(x.key, `${x.path} is the name of ${taken.who} already.`);
    else if (others.length) out.set(x.key, `${!sent(spot) && others.some(writes) ? twoWrite : ''}${x.path} would also be the name of ${others.map(called).join(' and ')}.`);
  }
  return out;
}

/** The plan as it stands with what was typed over and ticked off: what is refused, and what is written. */
export function fillResult(p: Project, c: Column, device: string, source: NameSource, choices: Choices, edits: Edits, off: Record<string, boolean>) {
  const plan = fillPlan(p, c, device, source, choices);
  const rows = edited(plan.rows, edits);
  const chosen = rows.filter((x) => !off[x.key]);
  const refused = fillRefused(p, c, device, chosen, source.from !== 'pattern' || choices.oneName);
  const ready = chosen.filter((x) => x.path.trim() && !refused.has(x.key) && changes(p, c, x));
  return { plan, rows, refused, ready };
}

/** The project with the rows written, in one edit. */
export function filled(p: Project, c: Column, rows: Planned[]): Project {
  const made = rows.flatMap((x) => x.spots.filter((s) => nameAt(p, c, s.on) !== x.path).map((s): Made =>
    ({ row: s.row, on: s.on, path: x.path, type: x.type, unit: x.unit, ...(x.conversion ? { conversion: x.conversion } : {}) })));
  return written(p, c, made, true).project;
}

/** The word that tells apart most of the paths that the pattern gives one name, such as `{from}` for what two LRUs send. Undefined when none helps. */
export function wordToAdd(p: Project, c: Column, device: string, pattern: string, choices: Choices): string | undefined {
  const count = (x: string) => fillResult(p, c, device, { from: 'pattern', pattern: x }, choices, {}, {}).refused.size;
  let least = count(pattern);
  if (!least) return undefined;
  let best: string | undefined;
  for (const word of PLACEHOLDERS.map((x) => `{${x}}`).filter((x) => !pattern.includes(x))) {
    const n = count(`${pattern.trim()}_${word}`);
    if (n < least) { least = n; best = word; }
  }
  return best;
}
