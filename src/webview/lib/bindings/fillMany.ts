import type { Project, SignalBinding } from '../../model/types';
import { once } from '../once';
import { mappingFor } from '../sources';
import { bindingsAt } from './bound';
import { bindingsHere, type Column } from './columns';
import { noDiscretes } from './data';
import { discreteRows } from './discretes';
import { changeBinding, isObserver, renameBindings, type Renames } from './edit';
import { conversionText, inDesign, isBound, nameAt, pathUsers, spotsOf, written, type Made, type Spot } from './fill';
import { newTypeAndUnit, PLACEHOLDERS, patternName, patternProblem, variableProblem } from './namePattern';
import type { MappingField } from './ofSource';
import { rowKeyOf, rowText, subjectOf, type DiscreteRow } from './rows';

/**
 * Names of one endpoint for many paths of one LRU at once (issue 373, A6): from a pattern, a pasted column, or the names
 * of another endpoint for the same paths. Discretes are named along with the paths. A plan lists what would be written and writes nothing. Copy from a like LRU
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
  /** The rows that are named, by key, as where a page lists some of them. Without it, every path. */
  listed?: Set<string>;
}

/** What can be typed over in the preview. */
export type Edits = Record<string, Partial<Record<'path' | 'type' | 'unit', string>>>;

/** A discrete of the LRU, which has no path. */
export interface DiscreteSpot { row: DiscreteRow; on?: never; where?: never; text: string }
/** What a name is for. */
export type Named = Spot | DiscreteSpot;

/** Why a column takes no name of a discrete, or undefined where it takes them. Fill many asks here and nowhere else. */
export const discretesRefused = (target: string): string | undefined => noDiscretes(target);

/** The discretes that a way of Fill many leaves out, by name, and why. `like` and `suggest` have no name for one. */
export function discretesLeft(p: Project, c: Column, device: string, way: string): { names: string[]; why: string } | undefined {
  const refused = discretesRefused(c.target);
  const none = way === 'like' ? 'A like LRU gives a discrete no name.' : way === 'suggest' ? 'No name is suggested for a discrete.' : undefined;
  if (!refused && !none) return undefined;
  const names = discreteRows(p, device).filter((x) => refused || !boundAt(p, c, { row: x, text: '' })).map((x) => x.discrete.name);
  return names.length ? { names, why: refused ?? `${none} Use A pattern or A pasted column.` } : undefined;
}

/** A row of the preview: one name, for one path, for all paths of a signal that is sent, or for one discrete. */
export interface Planned {
  /** The key of its first path. */
  key: string;
  /** The paths that get the name, or the discrete. */
  spots: [Named, ...Named[]];
  /** Empty where the source has none for this row. */
  path: string;
  type?: string;
  unit?: string;
  conversion?: SignalBinding['conversion'];
  /** What the binding or the variable that is there states, which stays and is not offered for a change. */
  keeps?: { type: boolean; unit: boolean };
  /** The names that the paths have now, where it takes their place. */
  was?: string;
  /** Its paths have this name now, so nothing is written. */
  stays?: boolean;
  /** The name is the one that another path of the signal has, and this is that path. */
  asOn?: string;
  /** What of the other endpoint does not come along. */
  lost?: string;
  /** Why the source gives no name. One can be typed all the same. */
  unclear?: string;
}

export interface FillPlan {
  rows: Planned[];
  /** Paths that are left out because they have a name. */
  already: number;
  /** Paths for which the other endpoint has no name. */
  none: number;
  /** The same two of discretes. */
  alreadyDiscretes: number;
  noneDiscretes: number;
  /** Pasted lines for which there is no row. */
  over: number;
}

const spotsIn = once((_: Project) => new Map<string, Spot[]>());
const pathSpots = (p: Project, device: string): Spot[] => {
  const all = spotsIn(p);
  return all.get(device) ?? all.set(device, spotsOf(p, device)).get(device)!;
};
/** Every path, and after them the discretes where the column takes them. */
const spots = (p: Project, c: Column, device: string): Named[] => [
  ...pathSpots(p, device),
  ...(discretesRefused(c.target) ? [] : discreteRows(p, device).map((row): DiscreteSpot => ({ row, text: rowText(row) }))),
];

/** What a path is by, for people: "CAN-A", or "CAN-A at CAN1" where the bus alone does not say it. */
export const byText = (x: Named): string => (x.on ? x.where ?? x.on.bus : x.row.link);
const sent = (x: Named) => (x.on ? x.on.subscriptionId === undefined : x.row.role === 'Sends');
/** The paths of one value that is sent may have one name: each reads it. A value that is received is written. */
const sameSent = (a: Named, b: Named) => !!a.on && !!b.on && sent(a) && sent(b) && a.on.signalId === b.on.signalId;
const nameOf = (p: Project, c: Column, x: Named): string => (x.on ? nameAt(p, c, x.on) : c.read(p, x.row, c.fields[0].key));
const boundAt = (p: Project, c: Column, x: Named): boolean => (x.on ? isBound(p, c, x.on) : !!c.bound(p, x.row));
const bindingsFor = (p: Project, c: Column, x: Named) => (x.on ? bindingsAt(p, c.target, x.on) : bindingsHere(p, c.target, x.row));

type Stated = Pick<SignalBinding, 'type' | 'unit' | 'conversion'>;
const recordAt = (p: Project, c: Column, x: Spot): Stated | undefined => (inDesign(c) ? mappingFor(p, x.on) : bindingsAt(p, c.target, x.on)[0]);

export function fillPlan(p: Project, c: Column, device: string, source: NameSource, { onlyOpen, oneName, listed }: Choices): FillPlan {
  const out: FillPlan = { rows: [], already: 0, none: 0, alreadyDiscretes: 0, noneDiscretes: 0, over: 0 };
  if (source.from === 'pattern' && patternProblem(source.pattern)) return out;
  const together = oneName && source.from === 'pattern' && !isObserver(p, c.target);
  const groups = new Map<string, Named[]>();
  for (const x of spots(p, c, device)) {
    const key = !x.on ? x.row.key : together && sent(x) ? x.on.signalId : x.on.key;
    const own = groups.get(key);
    if (own) own.push(x); else groups.set(key, [x]);
  }
  const has = (f: string) => c.fields.some((x) => x.key === f);
  for (const all of groups.values()) {
    const asked = listed ? all.filter((x) => listed.has(x.on ? rowKeyOf(x.on) : x.row.key)) : all;
    const open = onlyOpen ? asked.filter((x) => !boundAt(p, c, x)) : asked;
    out[all[0].on ? 'already' : 'alreadyDiscretes'] += asked.length - open.length;
    if (!open.length) continue;
    const [first] = open;
    if (!first.on) {
      let name = '';
      let why: string | undefined;
      if (source.from === 'pattern') name = patternName(source.pattern, device, first);
      else if (source.from === 'paste') name = source.lines[out.rows.length]?.trim() ?? '';
      else {
        name = nameOf(p, source.column, first);
        if (!name) { out.noneDiscretes += 1; continue; }
        if (!inDesign(source.column) && bindingsFor(p, source.column, first).length > 1) {
          name = '';
          why = `${source.column.name} has several bindings here, as after a Git merge. Remove all but one.`;
        }
      }
      // A discrete has no type and no unit.
      out.rows.push({ key: first.row.key, spots: [first], path: name, keeps: { type: true, unit: true }, ...(why ? { unclear: why } : {}) });
      continue;
    }
    const spot = first;
    const paths = open as Spot[];
    const { signal, mapping } = spot.row;
    const had = inDesign(c) ? undefined : paths.map((x) => bindingsAt(p, c.target, x.on)[0]).find(Boolean);
    let path = '';
    let asOn: string | undefined;
    let lost: string | undefined;
    let unclear: string | undefined;
    let stated: Stated = {};
    const given = newTypeAndUnit(signal, mapping);
    /** The unit where nothing is stated. */
    const icd = given.unit && signal.unit;
    let assumed = given.unit;
    if (source.from === 'pattern') {
      // Another path of the signal is named already: that name is the one for both.
      const named = open.length < all.length ? (all as Spot[]).filter((x) => nameAt(p, c, x.on)) : [];
      if (new Set(named.map((x) => nameAt(p, c, x.on))).size === 1) {
        path = nameAt(p, c, named[0].on);
        asOn = byText(named[0]);
        // One variable has one type and one unit.
        stated = recordAt(p, c, named[0]) ?? {};
        assumed = stated.conversion ? undefined : icd;
      } else path = patternName(source.pattern, device, all[0], together && all.length > 1);
    } else if (source.from === 'paste') {
      path = source.lines[out.rows.length]?.trim() ?? '';
    } else {
      const from = source.column;
      path = nameAt(p, from, spot.on);
      if (!path) { out.none += open.length; continue; }
      if (!inDesign(from) && bindingsAt(p, from.target, spot.on).length > 1) {
        path = '';
        unclear = `${from.name} has several bindings here, as after a Git merge. Remove all but one.`;
      } else {
        // A name of Simulation states neither, and is in the unit of the ICD.
        stated = from.fields[0].key === 'simulation' ? {} : recordAt(p, from, spot) ?? {};
        assumed = stated.conversion ? undefined : icd;
        if (stated.conversion && inDesign(c)) lost = `${c.name} cannot keep the conversion ${conversionText(stated.conversion)}.`;
      }
    }
    // What the flight software states of a path, or the binding that is there, stays.
    const design = inDesign(c) ? mapping : undefined;
    const type = !has('type') ? undefined : had ? had.type : design?.type || stated.type || given.type;
    const unit = !has('unit') ? undefined : had ? had.unit : design?.unit || stated.unit || assumed;
    const conversion = inDesign(c) ? undefined : (had ?? stated).conversion;
    const keeps = { type: !!(had || design?.type), unit: !!(had || design?.unit) };
    out.rows.push({
      key: spot.on.key, spots: paths as [Spot, ...Spot[]], path, type, unit, keeps,
      ...(conversion ? { conversion } : {}), ...(asOn ? { asOn } : {}), ...(lost ? { lost } : {}), ...(unclear ? { unclear } : {}),
    });
  }
  if (source.from === 'paste') out.over = Math.max(0, source.lines.length - out.rows.length);
  return out;
}

/** The rows with what was typed over, each held against the names that its paths have now. */
const edited = (p: Project, c: Column, rows: Planned[], edits: Edits): Planned[] => rows.map((x) => {
  const { path = x.path, type, unit } = edits[x.key] ?? {};
  const next = { ...x, path };
  if (path !== x.path) { delete next.asOn; delete next.unclear; }
  if (type !== undefined && !x.keeps?.type) next.type = type;
  if (unit !== undefined && !x.keeps?.unit && unit !== (x.unit ?? '')) {
    next.unit = unit;
    // Its numbers are for the unit that it came with.
    delete next.conversion;
  }
  const name = path.trim();
  const now = x.spots.map((s) => nameOf(p, c, s));
  const was = [...new Set(now.filter((n) => n && n !== name))].join(', ');
  if (was) next.was = was;
  if (name && now.every((n) => n === name)) next.stays = true;
  return next;
});

/** How many others a refusal names. */
const NAMED = 3;
const called = (x: Planned) => {
  const s = x.spots[0];
  return rowText(s.row) + (x.spots.length === 1 && s.where ? ` by ${s.where}` : '') + (s.on ? '' : ` at ${s.row.device}`);
};

/**
 * Why each of the chosen rows cannot be written, by its key. A name that is taken, or chosen twice, is refused and not
 * numbered. `share`: two paths of one signal that is sent may have one name.
 */
function fillRefused(p: Project, c: Column, device: string, rows: Planned[], share: boolean): Map<string, string> {
  const users = pathUsers(p, c, device);
  const recorder = isObserver(p, c.target);
  const records = (x: Named): unknown[] => (inDesign(c) && x.on ? [mappingFor(p, x.on)] : bindingsFor(p, c, x));
  const chosen = rows.map((x) => ({ x, name: x.path.trim() })).filter((x) => x.name);
  const byName = new Map<string, Planned[]>();
  for (const { x, name } of chosen) {
    const own = byName.get(name);
    if (own) own.push(x); else byName.set(name, [x]);
  }
  const bySignal = new Map<string, Spot[]>();
  const shares = share && !recorder;
  if (shares) for (const s of pathSpots(p, device)) if (sent(s)) bySignal.set(s.on.signalId, [...(bySignal.get(s.on.signalId) ?? []), s]);
  const out = new Map<string, string>();
  for (const x of rows) if (x.unclear) out.set(x.key, x.unclear);
  for (const { x, name } of chosen) {
    const [spot] = x.spots;
    const invalid = c.fields[0].key === ('variable' satisfies MappingField) ? variableProblem(name) : undefined;
    const others = byName.get(name)!.filter((y) => y !== x && !(shares && sameSent(y.spots[0], spot)));
    const writes = (y: Planned) => !sent(y.spots[0]) && subjectOf(y.spots[0].row).id === subjectOf(spot.row).id;
    if (invalid) out.set(x.key, invalid);
    else if (!inDesign(c) && x.spots.some((s) => bindingsFor(p, c, s).length > 1)) out.set(x.key, `${c.name} has several bindings here, as after a Git merge. Remove all but one.`);
    else if (others.length) out.set(x.key, `${recorder ? 'A recorder uses a name once. ' : !sent(spot) && others.some(writes) ? 'Two paths cannot write one variable. ' : ''}${name} would also be the name of ${others.slice(0, NAMED).map(called).join(' and ')}${others.length > NAMED ? ` and ${others.length - NAMED} more` : ''}.`);
  }
  // Those that get a new name no longer hold their old one. One that is refused does, which can refuse another in turn.
  for (let again = true; again;) {
    again = false;
    const renamed = new Set(chosen.filter(({ x }) => !out.has(x.key)).flatMap(({ x }) => x.spots.flatMap(records)));
    for (const { x, name } of chosen) {
      if (out.has(x.key)) continue;
      const [spot] = x.spots;
      const siblings = new Set(shares && spot.on && sent(spot) ? bySignal.get(spot.on.signalId)!.flatMap(records) : []);
      const taken = users.get(name)?.find((u) => !renamed.has(u.one) && !siblings.has(u.one));
      if (taken) { out.set(x.key, `${name} is the name of ${taken.who} already.`); again = true; }
    }
  }
  return out;
}

/** The plan as it stands with what was typed over and ticked off: what is refused, and what is written. */
export function fillResult(p: Project, c: Column, device: string, source: NameSource, choices: Choices, edits: Edits, off: Record<string, boolean>) {
  const plan = fillPlan(p, c, device, source, choices);
  const rows = edited(p, c, plan.rows, edits);
  const chosen = rows.filter((x) => !off[x.key]);
  const refused = fillRefused(p, c, device, chosen, source.from !== 'pattern' || choices.oneName);
  const ready = chosen.filter((x) => x.path.trim() && !refused.has(x.key) && !x.stays);
  return { plan, rows, refused, ready };
}

/** The project with the rows written, in one edit. */
export function filled(p: Project, c: Column, rows: Planned[]): Project {
  let project = p;
  let todo = rows.flatMap((x) => x.spots.filter((s) => nameOf(p, c, s) !== x.path.trim()).map((s) => ({ x, s })));
  if (isObserver(p, c.target)) {
    // The names of a recorder that change do so together, so that two can exchange theirs.
    const renames: Renames = [];
    todo = todo.filter(({ x, s }) => {
      const [had] = bindingsFor(p, c, s);
      if (!had) return true;
      if (s.on) project = changeBinding(project, had.id, { frameId: s.on.frameId, ...(s.on.port === undefined ? {} : { port: s.on.port }), unassigned: undefined }).project ?? project;
      renames.push({ id: had.id, path: x.path.trim(), alternates: had.alternates ?? [] });
      return false;
    });
    project = renameBindings(project, renames).project;
  }
  const made = todo.flatMap(({ x, s }): Made[] => (s.on
    ? [{ row: s.row, on: s.on, path: x.path.trim(), type: x.type, unit: x.unit, ...(x.conversion ? { conversion: x.conversion } : {}) }] : []));
  project = written(project, c, made, true).project;
  for (const { x, s } of todo) if (!s.on) project = c.write(project, s.row, c.fields[0].key, x.path.trim()).project ?? project;
  return project;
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
