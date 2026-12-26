import type { Project, SignalBinding } from '../../model/types';
import { once } from '../once';
import { mappingFor } from '../sources';
import { bindingsAt } from './bound';
import type { Column } from './columns';
import { conversionText, inDesign, isBound, nameAt, pathUsers, spotsOf, written, type Made, type Spot } from './fill';
import { PLACEHOLDERS, patternName, patternProblem, softwareType, variableProblem } from './namePattern';
import type { MappingField } from './ofSource';
import { rowKeyOf, rowText } from './rows';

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
  /** The rows that are named, by key, as where a page lists some of them. Without it, every path. */
  listed?: Set<string>;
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

type Stated = Pick<SignalBinding, 'type' | 'unit' | 'conversion'>;
const recordAt = (p: Project, c: Column, x: Spot): Stated | undefined => (inDesign(c) ? mappingFor(p, x.on) : bindingsAt(p, c.target, x.on)[0]);

export function fillPlan(p: Project, c: Column, device: string, source: NameSource, { onlyOpen, oneName, listed }: Choices): FillPlan {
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
    const asked = listed ? all.filter((x) => listed.has(rowKeyOf(x.on))) : all;
    const open = onlyOpen ? asked.filter((x) => !isBound(p, c, x.on)) : asked;
    out.already += asked.length - open.length;
    if (!open.length) continue;
    const spot = open[0];
    const { signal, mapping } = spot.row;
    const had = inDesign(c) ? undefined : open.map((x) => bindingsAt(p, c.target, x.on)[0]).find(Boolean);
    let path = '';
    let asOn: string | undefined;
    let lost: string | undefined;
    let unclear: string | undefined;
    let stated: Stated = {};
    /** The unit where nothing is stated: that of the flight software variable of the path, else that of the ICD. Only a number has one. */
    const icd = signal.type === 'float' || signal.type === 'uint' ? signal.unit || undefined : undefined;
    let assumed = icd && (mapping?.unit || icd);
    if (source.from === 'pattern') {
      // Another path of the signal is named already: that name is the one for both.
      const named = open.length < all.length ? all.filter((x) => nameAt(p, c, x.on)) : [];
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
    const type = !has('type') ? undefined : had ? had.type : design?.type || stated.type || mapping?.type || softwareType(signal);
    const unit = !has('unit') ? undefined : had ? had.unit : design?.unit || stated.unit || assumed;
    const conversion = inDesign(c) ? undefined : (had ?? stated).conversion;
    const keeps = { type: !!(had || design?.type), unit: !!(had || design?.unit) };
    out.rows.push({
      key: spot.on.key, spots: open as [Spot, ...Spot[]], path, type, unit, keeps,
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
  const now = x.spots.map((s) => nameAt(p, c, s.on));
  const was = [...new Set(now.filter((n) => n && n !== name))].join(', ');
  if (was) next.was = was;
  if (name && now.every((n) => n === name)) next.stays = true;
  return next;
});

/** How many others a refusal names. */
const NAMED = 3;
const called = (x: Planned) => {
  const s = x.spots[0];
  return rowText(s.row) + (x.spots.length === 1 && s.where ? ` by ${s.where}` : '');
};

/**
 * Why each of the chosen rows cannot be written, by its key. A name that is taken, or chosen twice, is refused and not
 * numbered. `share`: two paths of one signal that is sent may have one name.
 */
function fillRefused(p: Project, c: Column, device: string, rows: Planned[], share: boolean): Map<string, string> {
  const users = pathUsers(p, c, device);
  const records = (x: Spot): unknown[] => (inDesign(c) ? [mappingFor(p, x.on)] : bindingsAt(p, c.target, x.on));
  const chosen = rows.map((x) => ({ x, name: x.path.trim() })).filter((x) => x.name);
  const byName = new Map<string, Planned[]>();
  for (const { x, name } of chosen) {
    const own = byName.get(name);
    if (own) own.push(x); else byName.set(name, [x]);
  }
  const bySignal = new Map<string, Spot[]>();
  if (share) for (const s of spots(p, device)) if (sent(s)) bySignal.set(s.on.signalId, [...(bySignal.get(s.on.signalId) ?? []), s]);
  const out = new Map<string, string>();
  for (const x of rows) if (x.unclear) out.set(x.key, x.unclear);
  for (const { x, name } of chosen) {
    const [spot] = x.spots;
    const invalid = c.fields[0].key === ('variable' satisfies MappingField) ? variableProblem(name) : undefined;
    const others = byName.get(name)!.filter((y) => y !== x && !(share && sameSent(y.spots[0], spot)));
    const writes = (y: Planned) => !sent(y.spots[0]) && y.spots[0].on.signalId === spot.on.signalId;
    if (invalid) out.set(x.key, invalid);
    else if (!inDesign(c) && x.spots.some((s) => bindingsAt(p, c.target, s.on).length > 1)) out.set(x.key, `${c.name} has several bindings here, as after a Git merge. Remove all but one.`);
    else if (others.length) out.set(x.key, `${!sent(spot) && others.some(writes) ? 'Two paths cannot write one variable. ' : ''}${name} would also be the name of ${others.slice(0, NAMED).map(called).join(' and ')}${others.length > NAMED ? ` and ${others.length - NAMED} more` : ''}.`);
  }
  // Those that get a new name no longer hold their old one. One that is refused does, which can refuse another in turn.
  for (let again = true; again;) {
    again = false;
    const renamed = new Set(chosen.filter(({ x }) => !out.has(x.key)).flatMap(({ x }) => x.spots.flatMap(records)));
    for (const { x, name } of chosen) {
      if (out.has(x.key)) continue;
      const [spot] = x.spots;
      const siblings = new Set(share && sent(spot) ? bySignal.get(spot.on.signalId)!.flatMap(records) : []);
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
  const made = rows.flatMap((x) => x.spots.filter((s) => nameAt(p, c, s.on) !== x.path.trim()).map((s): Made =>
    ({ row: s.row, on: s.on, path: x.path.trim(), type: x.type, unit: x.unit, ...(x.conversion ? { conversion: x.conversion } : {}) })));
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
