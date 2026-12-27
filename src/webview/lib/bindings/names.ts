import type { Project, SignalBinding } from '../../../core/model/types';
import { inFileName } from '../baselines';
import { csvRows } from '../csv';
import { signalById } from '../lookup';
import { once } from '../once';
import { plural } from '../routing';
import { sha256 } from '../sha256';
import { separatorOf } from '../sheets/files';
import { sameUnit } from '../units';
import { allTargets, ofSignals } from './data';
import { renameBindings, type Renames } from './edit';
import { keyOf, valuesOf } from './follow';
import { placeOf } from './paths';
import { compare } from './resolve/diagnostics';
import { busId, carriersOf } from './resolve/routes';

/**
 * Names in flight-test files (docs/design/signal-bindings.md, section 9): the catalogue of one recorder, and the lookup
 * of its names among the channels of a recording. The page and the command line tool both come here.
 */

export const FORMAT = 'icd-workbench-names';
export const FORMAT_VERSION = 1;

export interface Entry {
  primary: string;
  alternates: string[];
  lru: string;
  signal: string;
  /** The path that the names are for, by ID, as far as the binding says it. `bus` is there while the design has the frame. */
  subscription?: string;
  bus?: string;
  frame?: string;
  port?: string;
  unit?: string;
  type?: string;
  optional: boolean;
}
export interface Catalogue {
  format: typeof FORMAT;
  formatVersion: typeof FORMAT_VERSION;
  target: { id: string; key: string };
  /** By binding ID. */
  names: Record<string, Entry>;
  /** Of all of the above, as compact JSON. It is the identity of the catalogue. */
  sha256: string;
}

const hashOf = ({ format, formatVersion, target, names }: Omit<Catalogue, 'sha256'>): string =>
  sha256(new TextEncoder().encode(JSON.stringify({ format, formatVersion, target, names })));

const NEWER = 'The software endpoints and signal bindings of this project were made by a newer version of ICD Workbench, and are not read here.';

/** What is said beside a catalogue of the names that it does not have, or nothing. */
export const unassignedText = (unassigned: number): string =>
  (unassigned ? `${plural(unassigned, 'name')} ${unassigned === 1 ? 'is not assigned to a path and is' : 'are not assigned to a path and are'} left out.` : '');

const transmissions = once((p: Project) => new Map(p.realizations.flatMap((r) => carriersOf(p, r).map((c) => [c.id, r.bus] as const))));

/**
 * Every binding of the recorder, also those that are set aside: old recordings are still to be read. One that nobody has
 * assigned to a path is left out, since what its channel is cannot be told, and `unassigned` counts them.
 */
export function catalogueOf(p: Project, targetId: string): { name: string; catalogue: Catalogue; text: string; unassigned: number } {
  if (p.integrationNewer !== undefined) throw new Error(NEWER);
  const t = allTargets(p).find((x) => x.id === targetId && x.kind === 'observer');
  if (!t) throw new Error(`There is no recorder ${targetId}.`);
  const all = ofSignals(p).filter((b) => b.target === t.id && (b.field ?? 'value') === 'value').sort((a, b) => compare(a.id, b.id));
  const placed = all.map((b) => ({ b, place: placeOf(p, b) }));
  // Without a path of its own, a name is open while its LRU has the value. Where that is gone it is set aside.
  const isOpen = ({ b, place }: (typeof placed)[number]) => b.frameId === undefined && place.at !== 'path' && (!!b.unassigned || valuesOf(p, b.device).has(keyOf({ device: b.device, signalId: b.signalId, ...(b.subscriptionId === undefined ? {} : { subscriptionId: b.subscriptionId }) })));
  const own = placed.filter((x) => !isOpen(x));
  const names = Object.fromEntries(own.map(({ b, place }): [string, Entry] => {
    const { frameId: frame, port } = place.at === 'path' ? place.path : b;
    const bus = frame === undefined ? undefined : transmissions(p).get(frame);
    const path = { ...(b.subscriptionId === undefined ? {} : { subscription: b.subscriptionId }), ...(bus === undefined ? {} : { bus: busId(p, bus) }), ...(frame === undefined ? {} : { frame }), ...(port === undefined ? {} : { port }) };
    // A binding that states no unit means the ICD unit.
    const unit = b.unit || signalById(p, b.signalId)?.unit;
    return [b.id, { primary: b.path, alternates: b.alternates ?? [], lru: b.device, signal: b.signalId, ...path, ...(unit ? { unit } : {}), ...(b.type ? { type: b.type } : {}), optional: !!b.optional }];
  }));
  const made = { format: FORMAT, formatVersion: FORMAT_VERSION, target: { id: t.id, key: t.key! }, names } as const;
  const catalogue: Catalogue = { ...made, sha256: hashOf(made) };
  return { name: `icd-names-${inFileName(t.key!)}.json`, catalogue, text: `${JSON.stringify(catalogue, null, 1)}\n`, unassigned: all.length - own.length };
}

const isText = (x: unknown): x is string => typeof x === 'string';
const isEntry = (x: unknown): x is Entry => {
  const e = x as Entry;
  return !!e && isText(e.primary) && Array.isArray(e.alternates) && e.alternates.every(isText)
    && [e.unit, e.type].every((y) => y === undefined || isText(y));
};

/** A catalogue file. `edited` where its content is not that of its checksum. */
export function readCatalogue(text: string): { catalogue: Catalogue; edited: boolean } {
  let c: Catalogue;
  try { c = JSON.parse(text.replace(/^\uFEFF/, '')) as Catalogue; } catch { throw new Error('This is not a catalogue of names: it is not JSON.'); }
  if (c?.format !== FORMAT) throw new Error('This is not a catalogue of names made by ICD Workbench.');
  if (c.formatVersion !== FORMAT_VERSION) throw new Error(`The catalogue has format version ${c.formatVersion}, and this version reads ${FORMAT_VERSION}.`);
  if (!isText(c.target?.id) || !c.names || typeof c.names !== 'object' || !Object.values(c.names).every(isEntry)) throw new Error('The catalogue is not complete: it needs its endpoint (target), and a primary name and alternates for each binding.');
  return { catalogue: c, edited: hashOf(c) !== c.sha256 };
}

export interface Channel {
  name: string;
  unit?: string;
  type?: string;
  row: number;
}

/**
 * The channels of a recording: text with a name on each line, or CSV with a name and, if wanted, unit and type. A first
 * row that names a column `name` is the heading.
 */
export function readChannels(text: string): Channel[] {
  const plain = text.replace(/^\uFEFF/, '');
  const { rows, open } = csvRows(plain, separatorOf(plain)[0]);
  if (open !== undefined) throw new Error(`A quotation mark is opened in row ${open} of the channel list and never closed.`);
  const head = (rows[0] ?? []).map((x) => x.trim().toLowerCase());
  const headed = head.includes('name');
  const [name, unit, type] = headed ? ['name', 'unit', 'type'].map((x) => head.indexOf(x)) : [0, 1, 2];
  return rows.map((cells, i) => ({ cells, row: i + 1 })).slice(headed ? 1 : 0)
    .filter(({ cells }) => cells[name]?.trim())
    .map(({ cells, row }) => ({ name: cells[name].trim(), ...(cells[unit]?.trim() ? { unit: cells[unit].trim() } : {}), ...(cells[type]?.trim() ? { type: cells[type].trim() } : {}), row }));
}

const NUMBER = /^(u?)int(8|16|32|64)$/;
/** Whether every value of a channel of one type is a value of the other. */
function fitsType(channel: string, expected: string): boolean {
  if (channel === expected) return true;
  const [, unsigned, bits] = NUMBER.exec(channel) ?? [];
  if (expected === 'float64') return channel === 'float32' || (!!bits && Number(bits) <= 32);
  if (expected === 'float32') return !!bits && Number(bits) <= 16;
  const [, expectedUnsigned, expectedBits] = NUMBER.exec(expected) ?? [];
  if (!bits || !expectedBits) return false;
  if (unsigned === expectedUnsigned) return Number(bits) <= Number(expectedBits);
  return !!unsigned && Number(bits) < Number(expectedBits);
}

export type Found =
  | { status: 'resolved'; name: string; channel: Channel; as: 'primary' | 'alternate'; checked: boolean }
  /** `candidates` are the channels of that name, by their rows in the list. */
  | { status: 'ambiguous'; name: string; candidates: Channel[] }
  | { status: 'incompatible'; name: string; channel: Channel; why: string }
  | { status: 'missing'; tried: string[] };

/**
 * One binding in one recording. The first of its names that is there decides, whatever the order of the channels; only a
 * name that is not there leads to the next. Names are compared letter by letter. Nothing is guessed.
 */
export function lookup(entry: Pick<Entry, 'primary' | 'alternates' | 'unit' | 'type'>, channels: ReadonlyMap<string, Channel[]>): Found {
  const tried = [entry.primary, ...entry.alternates];
  for (const [i, name] of tried.entries()) {
    const matches = channels.get(name);
    if (!matches?.length) continue;
    if (matches.length > 1) return { status: 'ambiguous', name, candidates: matches };
    const [channel] = matches;
    if (entry.unit && channel.unit && !sameUnit(channel.unit, entry.unit)) return { status: 'incompatible', name, channel, why: `it is in ${channel.unit}, and ${entry.unit} is expected` };
    if (entry.type && channel.type && !fitsType(channel.type, entry.type)) return { status: 'incompatible', name, channel, why: `it is a ${channel.type}, and ${entry.type} is expected` };
    const checked = (!entry.unit || !!channel.unit) && (!entry.type || !!channel.type);
    return { status: 'resolved', name, channel, as: i === 0 ? 'primary' : 'alternate', checked };
  }
  return { status: 'missing', tried };
}

export interface Looked { id: string; entry: Entry; found: Found; level: 'ok' | 'warning' | 'error' }

/** Every binding of a catalogue in one channel list, by ID. */
export function resolveNames(c: Catalogue, channels: Channel[]): Looked[] {
  const byName = new Map<string, Channel[]>();
  for (const x of channels) byName.set(x.name, [...(byName.get(x.name) ?? []), x]);
  return Object.entries(c.names).sort(([a], [b]) => compare(a, b)).map(([id, entry]) => {
    const found = lookup(entry, byName);
    const level = found.status === 'resolved' ? 'ok' : found.status === 'missing' && entry.optional ? 'warning' : 'error';
    return { id, entry, found, level };
  });
}

/** "ADC_L_CAS_KTS, the primary name", or what stands in the way. */
export function foundText(found: Found): string {
  if (found.status === 'resolved') return `Resolved: ${found.name}, ${found.as === 'primary' ? 'the primary name' : 'an alternate name'}, ${found.checked ? 'checked' : 'not checked, because the list does not state all of its unit and type'}`;
  if (found.status === 'ambiguous') return `Ambiguous: ${found.name} is in the list ${found.candidates.length} times, in rows ${found.candidates.map((x) => x.row).join(', ')}`;
  if (found.status === 'incompatible') return `Incompatible: ${found.name} in row ${found.channel.row}: ${found.why}`;
  return `Missing: none of ${found.tried.join(', ')} is in the list`;
}

/** What Import names would change: only the primary name and the alternates, of bindings that are found by their ID. */
export function importNames(p: Project, targetId: string, text: string) {
  const { catalogue, edited } = readCatalogue(text);
  if (catalogue.target.id !== targetId) throw new Error(`This catalogue is of another recorder, ${catalogue.target.key}.`);
  const unknown: { id: string; why: string }[] = [];
  const renames: Renames = [];
  for (const [id, e] of Object.entries(catalogue.names).sort(([a], [b]) => compare(a, b))) {
    const b = p.signalBindings?.find((x): x is SignalBinding => x.id === id && x.target === targetId);
    if (!b) unknown.push({ id, why: `${e.primary}: this recorder has no binding ${id}.` });
    else renames.push({ id, path: e.primary, alternates: e.alternates });
  }
  const made = renameBindings(p, renames);
  return { project: made.project, changes: made.changes, refused: [...made.refused, ...unknown], edited };
}
