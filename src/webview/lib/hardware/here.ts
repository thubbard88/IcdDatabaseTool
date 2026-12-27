import { same } from '../../../core/diff';
import { editRecords } from '../../../core/editRecords';
import { WIRE_FIELD, type Part, type Side } from '../../../core/instances/hardware';
import { fieldsHere, hardwareUsers, setHere, takeBack, type FieldHere } from '../../../core/instances/hardwareUse';
import type { Say } from '../../../core/instances/hardwareWrite';
import { EditRefused } from '../../../core/instances/refused';
import { inTurn } from '../../../core/instances/sharedEdit';
import type { HardwareUse, InterfaceRevision } from '../../../core/instances/types';
import { interfaceRevision } from '../../../core/instances/values';
import type { Project } from '../../../core/model/types';
import type { Target } from '../../../core/places';
import { list, plural } from '../../../core/routing';
import { typedBefore } from '../router';
import { refTo } from '../../../core/stored/names';
import { designOfStored, keptToShow } from '../../../core/stored/records';

/**
 * Hardware of an installed LRU that its description says, for the editors of discretes, analog channels and connectors
 * (issue 408). They show whole values by name. What is from the description, and who else has it, is looked up here.
 */

/** Where a use is, by the names on the screen. */
export type Spot = { kind: 'analog'; channel: string; side: Side; device: string } | { kind: 'discrete'; bus: string; side: Side; device: string; /** Discrete.id, of the one that is chosen on this link. */ shown?: string } | { kind: 'connector'; device: string; ref: string };

export interface Here {
  /** As `usesOf` has it, in what is stored. */
  at: string;
  /** The same by the names on the screen. */
  spot: Spot;
  /** The name of the LRU. */
  device: string;
  use: HardwareUse;
  revision?: InterfaceRevision;
  /** InterfaceDefinition.id */
  owner?: string;
  /** Undefined where the use leads nowhere, which is an error in Checks. */
  part?: Part;
  mode?: { id: string; name: string };
  modes: { id: string; name: string }[];
  fields: ReadonlyMap<string, FieldHere>;
}

const NOTHING: ReadonlyMap<string, FieldHere> = new Map();
const design = (p: Project) => designOfStored(keptToShow(p));

function useAt(p: Project, x: Spot): { use: HardwareUse; at: string } | undefined {
  const unit = p.devices.find((d) => d.id === x.device);
  if (!unit) return undefined;
  const ref = refTo(unit.uid ?? unit.id);
  if (x.kind === 'connector') {
    const use = p.connectors.find((c) => c.dev === x.device && c.ref === x.ref)?.use;
    return use && { use, at: `connectors/${ref}|${x.ref}` };
  }
  if (x.kind === 'discrete') {
    const l = p.discreteLinks.find((y) => y.bus === x.bus);
    const use = x.side === 'source' ? l?.sourceUse : l?.receiverUse;
    const bus = p.buses.find((b) => b.name === x.bus);
    return use && bus && { use, at: `discreteLinks/${refTo(bus.id)}/${x.side}` };
  }
  for (const r of p.realizations) {
    const c = r.channels?.find((y) => y.id === x.channel);
    if (!c) continue;
    const use = x.side === 'source' ? c.source.use : c.receivers.find((e) => e.device === x.device)?.use;
    return use && { use, at: `realizations/${r.id}/${c.id}/${x.side === 'source' ? 'source' : `receivers/${ref}`}` };
  }
  return undefined;
}

/** Worked out once for each version of a project: finding a place goes through the whole design. */
const known = new WeakMap<Project, Map<string, Here>>();
/** What the description says at a place, and what is set there. Undefined where the LRU has all of it for itself. */
export function hereOf(p: Project, x: Spot): Here | undefined {
  const found = useAt(p, x);
  if (!found) return undefined;
  const all = known.get(p) ?? new Map<string, Here>();
  known.set(p, all);
  const is = all.get(found.at) ?? readHere(p, x, found);
  all.set(found.at, is);
  return is;
}
function readHere(p: Project, x: Spot, found: { use: HardwareUse; at: string }): Here {
  const d = design(p);
  const revision = interfaceRevision(d, p.devices.find((y) => y.id === x.device)!.interfaceRevision);
  const owner = revision && d.interfaces.find((y) => y.revisions.includes(revision))?.id;
  const said = fieldsHere(d, found.at);
  return {
    ...found, spot: x, device: x.device, revision, owner, part: said?.part, modes: said?.modes ?? [], mode: said?.modes.find((m) => m.id === said.mode),
    fields: said ? new Map(said.fields.map((f) => [f.field, f])) : NOTHING,
  };
}

/** One value on a form. It can be several fields of the description, such as the response and the order of a filter. */
export interface SharedField {
  here: Here;
  keys: string[];
  label: string;
  /** Why nobody can change it here, such as the port. */
  fixed?: string;
}
export const ownAt = ({ here, keys }: SharedField): FieldHere[] => keys.flatMap((k) => { const f = here.fields.get(k); return f?.here ? [f] : []; });
/** What the description says, on one line. */
export function sharedText({ here, keys }: SharedField): string {
  const said = keys.flatMap((k) => { const f = here.fields.get(k); return f && f.shared !== undefined && f.shared !== null && f.shared !== '' ? [f.sharedText] : []; });
  return said.join(', ') || 'not stated';
}
/** The form of a value that was left to change the description, with what was typed in it. */
export interface TypedValue { spot: Spot; form: string; text: Record<string, string>; who?: 'here' | 'all'; reason: string }
export const formOf = ({ here, keys }: SharedField) => `${here.at} ${keys.join('|')}`;
/** What was typed for a value before the reader went to its description, once they are back. */
export function typedFor(x: SharedField | undefined): TypedValue | undefined {
  const was = x && (typedBefore() as TypedValue | undefined);
  return was?.form === (x && formOf(x)) ? was : undefined;
}
/** The address of what is on screen there, which the screens of analog links and discretes do not keep themselves. */
export const placeOf = (x: Spot): { param?: string; target?: Target } => (x.kind === 'discrete' ? { param: x.shown ?? x.bus } : x.kind === 'analog' ? { target: { channel: x.channel } } : { param: x.device });

export const revisionName = (h: Here) => (h.revision ? `${h.revision.name} ${h.revision.label}` : 'its description');
export const mayDiffer = ({ here, keys }: SharedField): boolean => !!here.part && keys.some((k) => here.part!.configurable.includes(k));

export interface Whom {
  /** Every LRU that a change for all reaches, by name, with this one. */
  all: string[];
  /** Those that have a value of their own there and keep it. */
  keep: string[];
  /** The value is of one mode. LRUs in another are not reached. */
  mode?: string;
}
/** Whom a change by way of the description reaches. */
export function whomOf(p: Project, { here, keys }: SharedField): Whom {
  if (!here.part || !here.revision) return { all: [here.device], keep: [] };
  const byMode = here.part.kind !== 'connector' && !keys.every((k) => WIRE_FIELD.test(k)) ? here.use.mode : undefined;
  const users = hardwareUsers(design(p), here.revision.id).parts.find((x) => x.part.id === here.part!.id)?.users.filter((u) => byMode === undefined || u.mode === byMode) ?? [];
  const own = users.filter((u) => u.at !== here.at && keys.every((k) => u.own.some((o) => o.field === k)));
  const names = (xs: typeof users) => [...new Set(xs.map((u) => u.name))];
  return { all: names(users.filter((u) => !own.includes(u))), keep: names(own), ...(byMode !== undefined && here.modes.length > 1 ? { mode: here.mode?.name } : {}) };
}
export const whomText = ({ all, keep, mode }: Whom): string =>
  `${plural(all.length, 'LRU')}: ${list(all)}.${mode ? ` It is for the mode ${mode} only.` : ''}${keep.length ? ` ${list(keep)} ${keep.length === 1 ? 'keeps what is set there' : 'keep what is set there'}.` : ''}`;

/** Why a change for all cannot be made, or undefined when it can. */
export const releasedText = ({ here }: SharedField): string | undefined => (here.revision?.state === 'released' ? `${revisionName(here)} is released and cannot be changed. Make a new revision, and move the LRUs to it.` : undefined);
export const barredText = (x: SharedField): string | undefined => (mayDiffer(x) ? undefined : `${revisionName(x.here)} does not let an LRU set "${x.label}" for itself. ${x.here.revision?.state === 'released' ? 'A new revision can allow it.' : 'Allow it there first.'}`);

/** Carries out an edit on a copy, so that a form can say why it is refused and keep what was typed. */
export function attempt(p: Project, change: (p: Project) => Project): { next: Project } | { why: string } {
  try { return { next: change(p) }; } catch (e) { if (e instanceof EditRefused) return { why: e.message }; throw e; }
}
const must = (p: Project, edit: Parameters<typeof editRecords>[1]): Project => { const { project, result } = editRecords(p, edit); if (result.problems.length) throw new EditRefused(result.problems.join(' ')); return project; };

/** The project with what is set here for this value taken back. */
export const takenBack = (p: Project, x: SharedField): Project => { const own = ownAt(x); return own.length ? must(p, (d, newId) => inTurn(own.map((f) => (y) => takeBack(y, x.here.at, f.field)))(d, newId)) : p; };

/**
 * One edit of a shared value. `change` gives the whole record its value. A value set here becomes that of all when the
 * change is for all, also where it stays the same, and gets the new reason when it is for this LRU.
 */
export function changeShared(p: Project, x: SharedField, change: (p: Project, say: Say) => Project, say: Say): Project {
  if (say.for === 'all') return change(takenBack(p, x), say);
  const next = change(p, say);
  const late = fieldsHere(design(next), x.here.at)?.fields.filter((f) => x.keys.includes(f.field) && f.here && f.here.reason !== say.reason.trim()) ?? [];
  return late.length ? must(next, (d, newId) => inTurn(late.map((f) => (y) => setHere(y, x.here.at, f.field, f.value, say.reason)))(d, newId)) : next;
}
export const unchanged = (a: unknown, b: unknown) => same(a ?? null, b ?? null);
