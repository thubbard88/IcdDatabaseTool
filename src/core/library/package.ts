import { packageShapeProblems } from '../stored/validate';
import type { BusType, ConnectorType, DeviceType, LibrarySource, Requirement, Signal } from '../model/types';
import { inFileName } from '../baselines';
import type { AnyRevision } from '../instances/edit';
import { BUILT_IN_TYPES } from '../connectorTypes';
import { hardwareWith } from '../instances/hardware';
import type { DefinitionContent, InstanceDesign, InterfaceContent } from '../instances/types';
import { cryptoRandom } from '../newNumbers';
import { canonical, checksum } from '../sha256';

/**
 * A released interface as a file for other projects: docs/design/supplier-libraries.md. Every ID in it has the namespace
 * of the project it is from. Nothing here changes a project.
 */

export const KIND = 'icd-workbench-library';
export const FORMAT = 1;
export const EXTENSION = '.icdlib.json';

interface PackedHead { id: string; label: string; basedOn?: string; /** Not by whom: the file goes to other companies. */ released: { date: string } }
export type PackedInterface = PackedHead & InterfaceContent;
export type PackedDefinition = PackedHead & Omit<DefinitionContent, 'subsystemId' | 'aside' | 'requirements'> & { requirements?: Requirement[]; /** Its name, as a subsystem is a folder of one project. */ subsystem: string };
export interface Packed<R> { id: string; revisions: R[] }
export interface LibraryPackage {
  kind: string;
  format: number;
  package: { /** Its revision. */ interface: string; name: string; version: string; supplier: string; source?: string };
  dependencies: { id: string; name: string }[];
  content: { interfaces: Packed<PackedInterface>[]; definitions: Packed<PackedDefinition>[]; signals: Signal[]; deviceTypes: DeviceType[]; busTypes: BusType[]; /** Those of the project that its connectors have. Absent without any. */ connectorTypes?: ConnectorType[] };
  hash: string;
}

/** "Example Avionics" gives "example-avionics-482137". The number tells two projects of one supplier apart. */
export const newNamespace = (supplier: string, random = cryptoRandom): string =>
  `${supplier.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-|-$/g, '') || 'library'}-${100_000 + random(900_000)}`;
export const namespaceOf = (id: string) => id.slice(0, id.indexOf('/'));

/** What packages call a signal or an LRU type of this project. One that starts with "/" is its own. */
export const libraryIdsOf = (x: { id: string; libraryIds?: string[] }, namespace: string | undefined): string[] =>
  (x.libraryIds ?? [`/${x.id}`]).flatMap((id) => (!id.startsWith('/') ? [id] : namespace === undefined ? [] : [namespace + id]));

/** A revision with those it was made from, the first one first. */
export function chainOf<R extends { id: string; basedOn?: string }>(revisions: R[], id: string): R[] {
  const out: R[] = [];
  for (let r = revisions.find((x) => x.id === id); r && !out.includes(r); r = revisions.find((x) => x.id === r!.basedOn)) out.unshift(r);
  return out;
}

const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
export const hashOf = ({ hash: _hash, ...rest }: LibraryPackage) => checksum(rest);

export interface Exported { problems: string[]; pack?: LibraryPackage; text: string; file: string }

/** The package of a released interface revision. The same revision, supplier, source and choice always give the same text. `requirements` puts in the IDs and links of the requirements that its messages and signals name. */
export function exportPackage(d: InstanceDesign, revisionId: string, from: LibrarySource, source = '', requirements = false): Exported {
  const problems = new Set<string>();
  const failed = (): Exported => ({ problems: [...problems], text: '', file: '' });
  const own = d.interfaces.find((x) => x.revisions.some((r) => r.id === revisionId));
  const main = own?.revisions.find((r) => r.id === revisionId);
  if (!own || !main) { problems.add(`There is no description revision ${revisionId}.`); return failed(); }
  if (main.state !== 'released') { problems.add(`${main.name} ${main.label} is not released. Only a released revision can be exported, because its content is final.`); return failed(); }

  const revisionName = (r: AnyRevision) => r.origin?.id ?? `${from.namespace}/${r.id}`;
  const home = namespaceOf(revisionName(main));
  const nameOf = (x: { id: string; libraryIds?: string[] }) => { const ids = libraryIdsOf(x, from.namespace); return ids.find((id) => namespaceOf(id) === home) ?? ids[0]; };
  const label = (r: AnyRevision) => r.origin?.label ?? r.label;
  /** The revisions of one record that go along, and what it and its parts are called. */
  const owners = new Map<string, { id: string; name: string; revisions: AnyRevision[] }>();
  const take = (all: { id: string; revisions: AnyRevision[] }[], id: string) => {
    const owner = all.find((x) => x.revisions.some((r) => r.id === id));
    if (!owner) { problems.add(`${id} is named and does not exist.`); return; }
    const chain = chainOf(owner.revisions, id);
    const had = owners.get(owner.id);
    const name = had?.name ?? (chain[0].origin ? chain[0].origin.id.replace(/-R\d+$/, '') : `${from.namespace}/${owner.id}`);
    const depth = new Map([...(had?.revisions ?? []), ...chain].map((r) => [r, chainOf(owner.revisions, r.id).length]));
    owners.set(owner.id, { id: owner.id, name, revisions: [...depth.keys()].sort((a, b) => depth.get(a)! - depth.get(b)! || byId({ id: revisionName(a) }, { id: revisionName(b) })) });
  };
  const part = (id: string) => {
    const owner = [...owners.values()].find((x) => id.startsWith(`${x.id}-`));
    if (!owner) { problems.add(`${id} does not begin with the ID of the record it is in, so it cannot be told apart in a package.`); return id; }
    return owner.name + id.slice(owner.id.length);
  };
  const revisions = new Map([...d.definitions, ...d.interfaces].flatMap((x) => (x.revisions as AnyRevision[]).map((r) => [r.id, r] as const)));
  const ref = (id: string) => { const r = revisions.get(id); return r ? revisionName(r) : id; };
  const head = (r: AnyRevision): PackedHead => {
    if (r.state !== 'released' || !r.released) problems.add(`${r.name} ${r.label} is not released.`);
    return { id: revisionName(r), label: label(r), ...(r.basedOn === undefined ? {} : { basedOn: ref(r.basedOn) }), released: { date: r.released?.date ?? '' } };
  };

  // None and not told are the same in a file, so that one without them does not claim that there are none.
  const cited = (xs: Requirement[] | undefined) => (requirements && xs?.length ? { requirements: xs } : {});

  take(d.interfaces, revisionId);
  const interfaces = owners.get(own.id)!.revisions as (AnyRevision & InterfaceContent)[];
  for (const r of interfaces) for (const id of [...r.outputs.map((o) => o.definition), ...r.inputs.flatMap((i) => i.accepts)]) take(d.definitions, id);
  const definitions = [...owners.values()].filter((x) => x.id !== own.id) as (Packed<AnyRevision & DefinitionContent> & { name: string })[];

  const used = new Set(definitions.flatMap((x) => x.revisions.flatMap((r) => [...r.signalIds, ...signalsIn(r)])));
  for (const r of interfaces) for (const m of (r.hardware?.analog ?? []).flatMap((x) => x.modes)) if (m.scaling) used.add(m.scaling.signalId);
  const signals = new Map(d.signals.map((s) => [s.id, s]));
  const signal = (id: string) => { const s = signals.get(id); if (!s) problems.add(`The signal ${id} is named and does not exist.`); return s ? nameOf(s) : id; };
  /** The nearest signal it replaced that goes along. One in between that was never released stays out. */
  const replaced = (s: Signal): string | undefined => {
    const seen = new Set<string>();
    for (let id = s.replaces; id !== undefined && !seen.has(id); id = signals.get(id)?.replaces) { if (used.has(id)) return signal(id); seen.add(id); }
    return undefined;
  };
  const types = [...new Set(interfaces.flatMap((r) => r.typeIds))].flatMap((id) => { const t = d.deviceTypes?.find((x) => x.id === id); if (!t) problems.add(`The LRU type ${id} is named and does not exist.`); return t ?? []; });
  const protocols = new Set(types.flatMap((t) => t.ports.map((x) => x.protocol)));

  const shells = new Set(interfaces.flatMap((r) => (r.hardware?.connectors ?? []).map((c) => c.type)));
  const connectorTypes = d.connectorTypes.filter((t) => shells.delete(t.id)).sort(byId);
  for (const id of shells) if (!BUILT_IN_TYPES.some((t) => t.id === id)) problems.add(`The connector type ${id} is named and does not exist.`);

  const content: LibraryPackage['content'] = {
    interfaces: [{ id: owners.get(own.id)!.name, revisions: interfaces.map((r): PackedInterface => ({
      ...head(r), name: r.name, description: r.description, typeIds: r.typeIds.map((id) => { const t = types.find((x) => x.id === id); return t ? nameOf(t) : id; }),
      outputs: r.outputs.map((o) => ({ ...o, id: part(o.id), definition: ref(o.definition), encodings: o.encodings.map(part) })),
      inputs: r.inputs.map((i) => ({ ...i, id: part(i.id), accepts: i.accepts.map(ref), ...(i.resolution ? { resolution: i.resolution.map((x) => ({ ...x, signalId: signal(x.signalId) })) } : {}) })),
      ...(r.hardware ? { hardware: hardwareWith(r.hardware, { part, signal }) } : {}),
    })) }],
    definitions: definitions.map((x) => ({ id: x.name, revisions: x.revisions.map((r): PackedDefinition => ({
      ...head(r), name: r.name, description: r.description, subsystem: d.subsystems.find((s) => s.id === r.subsystemId)?.name ?? r.subsystemId, ...withIds(r, signal, part), ...cited(r.requirements),
    })) })).sort(byId),
    signals: [...used].flatMap((id) => { const s = signals.get(id); if (!s) return []; const { libraryIds: _l, retiredBy: _r, owner: _o, requirements: own, ...rest } = s; return [{ ...rest, ...cited(own), id: nameOf(s), replaces: replaced(s) }]; }).sort(byId),
    deviceTypes: types.map(({ libraryIds: _l, portChanges: _p, ...t }) => ({ ...t, id: nameOf({ id: t.id, libraryIds: _l }) })).sort(byId),
    busTypes: (d.busTypes ?? []).filter((t) => protocols.has(t.name)).sort((a, b) => (a.name < b.name ? -1 : 1)),
    ...(connectorTypes.length ? { connectorTypes } : {}),
  };
  if (problems.size) return failed();
  const given = source.trim();
  const body = {
    kind: KIND, format: FORMAT, content,
    package: { interface: revisionName(main), name: main.name, version: label(main), ...(main.origin ? { supplier: main.origin.supplier, source: main.origin.source } : { supplier: from.supplier, ...(given ? { source: given } : {}) }) },
    dependencies: contentsOf(content).filter((x) => x.id !== revisionName(main)).sort(byId), hash: '',
  };
  // Through its canonical text, so that the order of keys and an absent value never show.
  const pack = JSON.parse(canonical(body)) as LibraryPackage;
  pack.hash = hashOf(pack);
  return { problems: [], pack, text: `${JSON.stringify(pack, null, 2)}\n`, file: `${inFileName(`${main.name}-${label(main)}`)}${EXTENSION}` };
}

/** Everything a package holds, by ID and name. */
export const contentsOf = (c: LibraryPackage['content']): { id: string; name: string }[] => [
  ...[...c.interfaces, ...c.definitions].flatMap((x) => (x.revisions as (PackedHead & { name: string })[]).map((r) => ({ id: r.id, name: `${r.name} ${r.label}` }))),
  ...[...c.signals, ...c.deviceTypes, ...c.busTypes.map((t) => ({ id: t.name, name: t.name })), ...(c.connectorTypes ?? []).map((t) => ({ id: t.id, name: t.label }))].map(({ id, name }) => ({ id, name })),
];

type Coded = Pick<DefinitionContent, 'signalIds' | 'encodings'>;
/** The signals that frames and layouts name. */
export function signalsIn(r: Pick<DefinitionContent, 'encodings'>): string[] {
  const out: string[] = [];
  withIds({ signalIds: [], encodings: r.encodings }, (id) => { out.push(id); return id; }, (id) => id);
  return out;
}
/** The content of a definition with other IDs for its signals and for its own parts. */
export const withIds = (r: Coded, signal: (id: string) => string, part: (id: string) => string): Coded => ({
  signalIds: r.signalIds.map(signal),
  encodings: r.encodings.map((e) => ({ ...e, id: part(e.id), frames: e.frames.map((f) => ({
    ...f, id: part(f.id), ...(f.signalIds ? { signalIds: f.signalIds.map(signal) } : {}),
    ...(f.layout ? { layout: { ...f.layout, fields: f.layout.fields.map((x) => {
      const coded = <T extends { signalId?: string }>(c: T): T => (c.signalId ? { ...c, signalId: signal(c.signalId) } : c);
      return { ...coded(x), ...(x.code ? { code: Array.isArray(x.code) ? x.code.map(coded) : coded(x.code) } : {}) };
    }) } } : {}),
  })) })),
});

/* ---------- Reading one, which can come from anywhere ---------- */

export const LIMITS = { bytes: 10 * 1024 * 1024, depth: 24, list: 20_000, text: 20_000 };
const NOT_A_KEY = new Set(['__proto__', 'constructor', 'prototype']);
const SHOWN = 5;

/** What no package has. It is looked for without calling itself, so that depth cannot exhaust the stack. */
function unsafe(value: unknown): string | undefined {
  const open: [unknown, number][] = [[value, 1]];
  while (open.length) {
    const [v, depth] = open.pop()!;
    if (typeof v === 'string' && v.length > LIMITS.text) return `It has a text of more than ${LIMITS.text} characters.`;
    if (typeof v !== 'object' || v === null) continue;
    if (depth > LIMITS.depth) return `It is nested more than ${LIMITS.depth} levels deep.`;
    const keys = Object.keys(v);
    if (keys.length > LIMITS.list) return `It has a list of more than ${LIMITS.list} entries.`;
    if (!Array.isArray(v)) for (const k of keys) if (NOT_A_KEY.has(k)) return `It has a field called ${k}, which no package has.`;
    for (const k of keys) open.push([(v as Record<string, unknown>)[k], depth + 1]);
  }
  return undefined;
}

/** A package from a text, or why it is not one. Whether it fits a project is for `previewImport`. */
export function readPackage(text: string): { pack: LibraryPackage; problems: [] } | { pack?: undefined; problems: string[] } {
  const no = (...problems: string[]) => ({ problems });
  if (text.length > LIMITS.bytes) return no(`It is larger than ${LIMITS.bytes / 1024 / 1024} MB.`);
  let v: unknown;
  try { v = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return no('It is not a JSON file, or not all of it is there.'); }
  const bad = unsafe(v);
  if (bad) return no(bad);
  const top = (v ?? {}) as Partial<LibraryPackage>;
  if (top.kind !== KIND) return no('It is not a library package of ICD Workbench.');
  if (typeof top.format === 'number' && top.format > FORMAT) return no(`It was made by a newer version of ICD Workbench (package format ${top.format}). Update the extension to import it.`);
  if (top.format !== FORMAT) return no('It has no package format that this version knows.');
  const shape = packageShapeProblems(v);
  if (shape.length) return no(...shape.slice(0, SHOWN).map((x) => `${x.path}: expected ${x.expected}, found ${x.actual}.`), ...(shape.length > SHOWN ? [`And ${shape.length - SHOWN} more.`] : []));
  const pack = v as LibraryPackage;
  if (pack.hash !== hashOf(pack)) return no('Its content does not fit its hash. It was damaged or changed after it was exported. Ask the supplier for it again.');
  return { pack, problems: [] };
}
