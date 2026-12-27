import { saysPath } from '../core/bindings/data';
import type { Change } from '../core/diff';
import type { StoredProject } from '../core/stored/storedProject';
import { ProjectFileError } from './checked';

/**
 * What of a project an earlier version would misread, so that a project which holds any of it is stored in a newer form
 * and every other stays in the form it has. Asked of the design, of what is committed, of releases and of commits, as all
 * of them are read.
 */
interface Newer {
  /** The parts that can hold it, of the project or of its design, by their keys at the top. One for a list of its own, several for a field that is inside other records. */
  parts: readonly string[];
  /** Whether one of these parts does. It gets the whole part, such as all interfaces, to look inside as deep as it has to. Never asked of a part that is absent. */
  inPart(value: unknown, part: string): boolean;
  /** Whether a change in a commit does: `path` begins with one of these parts, and `before` and `after` are what stands there, a whole record or one field. Left out where no commit can hold it. */
  inChange?(c: Change): boolean;
}
type Obj = Record<string, unknown>;

function holds(content: object, { parts, inPart, inChange }: Newer): boolean {
  const { committed, baselines, history } = content as Partial<StoredProject>;
  const some = (d: unknown) => typeof d === 'object' && d !== null && parts.some((k) => (d as Obj)[k] !== undefined && inPart((d as Obj)[k], k));
  return some(content) || some(committed) || (baselines ?? []).some((b) => some(b.snapshot))
    || (!!inChange && (history ?? []).some((r) => (r.changes ?? []).some((c) => parts.includes(c.path[0]) && inChange(c))));
}

type Mapping = { unit?: string; discreteId?: string; frameId?: string; unassigned?: boolean };
/** Something in the record of a flight software variable. `fields` are those that a commit can change by themselves. */
function ofVariables(test: (m: Mapping) => boolean, fields: string[]): Newer {
  const newer = (m: unknown) => typeof m === 'object' && m !== null && test(m);
  const inPart = (v: unknown) => Array.isArray(v) && v.some(newer);
  return { parts: ['mappings'], inPart, inChange: (c) => fields.includes(c.path[2]) || [c.before, c.after].some(c.path.length === 1 ? inPart : newer) };
}
const PATHS = ofVariables((m) => !!m.unit || saysPath(m), ['unit', 'frameId', 'port', 'unassigned']);
const DISCRETES = ofVariables((m) => m.discreteId !== undefined, []);

/** Whether any flight software variable states a unit, a path, or that it has none. */
export const holdsPaths = (content: object): boolean => holds(content, PATHS);
/** Whether any flight software variable is one of a discrete (#338). */
export const holdsDiscretes = (content: object): boolean => holds(content, DISCRETES);

/** The hardware of a description, and what an LRU has of it (#408). */
const HARDWARE: ReadonlySet<string> = new Set(['hardware', 'use', 'sourceUse', 'receiverUse', 'fromWire', 'toWire']);
/** What lies on the way to one, in a list of records, a record or a part of one. Nothing else is gone through, as there are many frames and pins. */
const ON_THE_WAY = ['revisions', 'channels', 'source', 'receivers', 'discretes'];
function saysHardware(v: unknown): boolean {
  if (Array.isArray(v)) return v.some(saysHardware);
  if (typeof v !== 'object' || v === null) return false;
  for (const k of HARDWARE) if ((v as Obj)[k] !== undefined) return true;
  return ON_THE_WAY.some((k) => saysHardware((v as Obj)[k]));
}

/** From this form on a project says by name what is in it that earlier versions do not know: `needs`. */
export const NEEDS_FROM = 7;

/**
 * Every name that can stand in `needs`. Something new gets one entry here and a test, and no form of its own. A version
 * that does not know a name leaves the project alone, so a name has to be here before anything of it is stored, and what it
 * stands for is never made wider once a version with it is published.
 */
const NEEDS = {
  // It is no part of the design, so neither a commit nor the content of a release holds one.
  'release-policy': { parts: ['releasePolicy'], inPart: () => true, what: 'a release policy', harm: 'would not know it and release against it' },
  'shared-hardware': {
    parts: ['interfaces', 'realizations', 'discreteLinks', 'connectors'], inPart: saysHardware, inChange: (c) => c.path.some((k, i) => i > 1 && i % 2 === 0 && HARDWARE.has(k)) || [c.before, c.after].some((x) => saysHardware(x)),
    what: 'hardware that a description says for several LRUs', harm: 'would not find its values where they were, and lose them with the next save',
  },
} satisfies Record<string, Newer & { /** For the question before the first save. */ what: string; /** What an earlier version would do. */ harm: string }>;
export type Need = keyof typeof NEEDS;
const NAMES = Object.keys(NEEDS) as Need[];
/** For whoever asks a server. */
export const KNOWN_NEEDS: readonly string[] = NAMES;
export const needWords = (name: string): { what: string; harm: string } => NEEDS[name as Need];

/** The names for what this project holds, behind those that are stored: they stay, as what needed one may still be asked for. The very same list when none is new. */
export function needsOf(content: object, stored: readonly string[] = []): readonly string[] {
  const more = NAMES.filter((n) => !stored.includes(n) && holds(content, NEEDS[n]));
  return more.length ? [...stored, ...more] : stored;
}

/** The parts of a project that can take it to a newer form. */
export const RAISING: readonly string[] = [...new Set([PATHS, DISCRETES, ...Object.values(NEEDS)].flatMap((x: Newer) => x.parts))];

/** Names in `needs` that this version does not know. */
export const unknownNeeds = (names: readonly string[]): string[] => names.filter((n) => !(NAMES as string[]).includes(n));

/**
 * The names that a project says it needs, from what is stored as `needs`. Throws for one that is not known here, and for
 * what is no list of names. That it is missing counts only from the form that has it. Before it, a merge can have left it.
 */
export function readNeeds(value: unknown, format: number, where: string): readonly string[] {
  if (value === undefined && format < NEEDS_FROM) return [];
  if (!Array.isArray(value) || !value.every((x) => typeof x === 'string' && x !== '')) throw new ProjectFileError(`${where}: expected the list of what the project needs, as format ${NEEDS_FROM} has it, found ${value === undefined ? 'nothing' : 'something else'}.`);
  const names = value as string[];
  const other = unknownNeeds(names);
  if (other.length) throw new ProjectFileError(`This project holds ${other.join(', ')}, made by a newer version of ICD Workbench. This version does not know what that is, so it leaves the data alone. Update the extension to open it.`);
  return new Set(names).size === names.length ? names : [...new Set(names)];
}
