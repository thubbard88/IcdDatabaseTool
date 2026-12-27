import { recordProblems } from '../stored/validate';
import { builtInProtocols } from '../protocols';
import type { BusType, ConnectorType, DeviceType, Project, Signal } from '../model/types';
import { subsystemId } from '../editMessage';
import { SPEC } from '../editSignal';
import { FIELDS, quoted, type Table } from '../fieldWords';
import { BUILT_IN_TYPES } from '../connectorTypes';
import { hardwareIds, hardwareWith } from '../instances/hardware';
import { hardwareProblems } from '../instances/hardwareChecks';
import { edit, revisionSum, type AnyRevision } from '../instances/edit';
import type { DefinitionRevision, Edited, InstanceDesign, InterfaceRevision, NewId, Origin, RevisionHead } from '../instances/types';
import { plainName } from '../newSignal';
import { list } from '../routing';
import { canonical } from '../sha256';
import { usedIds } from '../usedIds';
import { contentsOf, libraryIdsOf, signalsIn, withIds, type LibraryPackage, type Packed, type PackedDefinition, type PackedInterface } from './package';

/** Taking a package into a project: what it would do, and doing it. See docs/design/supplier-libraries.md. */

export type RowState = 'new' | 'same' | 'used' | 'conflict' | 'missing' | 'incompatible';
export interface Row {
  kind: 'Description' | 'Message definition' | 'Signal' | 'LRU type' | 'Bus type' | 'Connector type' | 'Package';
  name: string;
  /** In the package. */
  id: string;
  /** In the project. */
  is?: string;
  state: RowState;
  text?: string;
  /** The package states a figure for this signal that the project does not take as required: a new signal has none, or another one stays. */
  untaken?: 'new' | 'kept';
}
export const STOPS: RowState[] = ['conflict', 'missing', 'incompatible'];

/** What an import has to know of a project beside its records. */
export interface Around {
  namespace?: string;
  /** Every ID it ever gave out. */
  used: ReadonlySet<string>;
  subsystemId: (name: string) => string;
}
export const aroundOf = (p: Project): Around => ({ namespace: p.library?.namespace, used: usedIds(p), subsystemId: (name) => subsystemId(p, name) });

export interface Imported extends Edited {
  rows: Row[];
  /** The revision of the interface that the package is for, in the project. */
  revision?: string;
}

const same = (a: unknown, b: unknown) => canonical(a ?? null) === canonical(b ?? null);
const local = (id: string) => id.slice(id.indexOf('/') + 1);
const PORT = ['protocol', 'variant', 'direction', 'rates', 'capacity', 'resource'] as const;
const RULES = ['base', 'maxPayloadBytes', 'overheadBits', 'bitsPerByte', 'address'] as const;
/** The fields in which two records differ, in words. */
const differ = <T extends object>(table: Table, a: T, b: T, keys: readonly (keyof T)[]) => keys.filter((k) => !same(a[k], b[k])).map((k) => quoted(table, String(k)));
const contentOf = (r: AnyRevision): Record<string, unknown> => {
  const { id: _i, label: _l, state: _s, released: _r, basedOn: _b, origin: _o, ...x } = r;
  // How this project read a workbook is not in a package.
  const { subsystemId: _folder, aside: _aside, supplierSheets: _sheets, ...content } = x as Record<string, unknown>;
  return content;
};

/** The ports of a type that a package needs and that this one lacks or has otherwise. */
const portsOff = (needed: DeviceType, has: DeviceType) => needed.ports.flatMap((x) => {
  const own = has.ports.find((y) => y.id === x.id);
  if (!own) return [`it has no port ${x.id}`];
  const off = differ(FIELDS.deviceTypes.ports.parts, x, own, PORT);
  return off.length ? [`port ${x.id} differs in ${list(off)}`] : [];
});

/**
 * The rate, step, accuracy and end-to-end limit of a signal are what an aircraft requires of it. Those of a package are of the supplier's project,
 * so they are taken only when a person says so, and never put on a signal that the project has.
 */
const REQUIRED = ['rateHz', 'resolution', 'accuracy', 'endToEndMs'] as const;
const IDENTITY = SPEC.filter((k) => !(REQUIRED as readonly string[]).includes(k));
const FIGURE: Record<(typeof REQUIRED)[number], (s: Signal) => string> = {
  rateHz: (s) => `a rate of ${s.rateHz} Hz`, resolution: (s) => `a resolution of ${s.resolution}${s.unit ? ` ${s.unit}` : ''}`,
  accuracy: (s) => `an accuracy of ±${s.accuracy}${s.unit ? ` ${s.unit}` : ''}`, endToEndMs: (s) => `an end-to-end limit of ${s.endToEndMs} ms`,
};
const figures = (s: Signal, keys: readonly (typeof REQUIRED)[number][] = REQUIRED) => list(keys.filter((k) => s[k] !== undefined).map((k) => FIGURE[k](s)));
/** What a package states of a signal, and the project has otherwise or not at all. */
const differing = (s: Signal, had: Signal) => REQUIRED.filter((k) => s[k] !== undefined && s[k] !== had[k]);
export const statesRequired = (pack: LibraryPackage): boolean => pack.content.signals.some((s) => REQUIRED.some((k) => s[k] !== undefined));

/** Works out the whole import on a copy. Without a row that stops it, `design` has everything in it, and the same call applies it. */
export function importPackage(d: InstanceDesign, pack: LibraryPackage, around: Around, newId: NewId, { asRequired = false }: { asRequired?: boolean } = {}): Imported {
  const rows: Row[] = [];
  const { content: c } = pack;
  const listed = new Map(pack.dependencies.map((x) => [x.id, x.name]));
  const say = (kind: Row['kind'], x: { id: string; name: string }, state: RowState, text?: string, is?: string, untaken?: Row['untaken']) => { rows.push({ kind, id: x.id, name: x.name, state, ...(text ? { text } : {}), ...(is ? { is } : {}), ...(untaken ? { untaken } : {}) }); };
  const there = contentsOf(c).map((x) => x.id);
  // What is in the file and could not be taken has a row of its own that says why.
  const missing = new Set<string>(there);
  const lacks = (id: string) => { if (!missing.has(id)) { missing.add(id); say('Package', { id, name: listed.get(id) ?? id }, 'missing', 'It is needed and is not in the file. Ask the supplier for a complete package.'); } };
  const broken = (x: { id: string; name: string }, text: string) => say('Package', x, 'incompatible', text);

  const main = c.interfaces.flatMap((x) => x.revisions).find((r) => r.id === pack.package.interface);
  if (!main) lacks(pack.package.interface);
  for (const x of pack.dependencies) if (!there.includes(x.id)) lacks(x.id);
  for (const id of new Set([...there, ...c.interfaces.map((x) => x.id), ...c.definitions.map((x) => x.id)].filter((id, i, all) => all.indexOf(id) < i))) broken({ id, name: listed.get(id) ?? id }, 'It is in the file twice.');

  /** Library ID to the one in the project. */
  const ids = new Map<string, string>();
  // An older project has definitions that were made from its messages when it was opened, and never gave out their IDs.
  const placed = new Set<string>([d.signals, d.deviceTypes ?? [], d.definitions, d.interfaces].flatMap((xs) => xs.map((x) => x.id)));
  const numbers = new Set([...around.used].flatMap((id) => /^ICD-[A-Z]+-\d+/.exec(id)?.[0] ?? []));
  const place = (id: string, prefix: string, give: () => string): string => {
    let own = local(id);
    // It becomes the name of a file, so only one of the usual form is kept.
    if (!new RegExp(`^${prefix}\\d{4,9}$`).test(own) || around.used.has(own) || numbers.has(own) || placed.has(own)) do own = give(); while (placed.has(own));
    placed.add(own);
    ids.set(id, own);
    return own;
  };
  const known = <T extends { id: string; libraryIds?: string[] }>(xs: T[]) => new Map(xs.flatMap((x) => libraryIdsOf(x, around.namespace).map((id) => [id, x] as const)));
  /** Notes what a package calls a record that the project had already. */
  const link = (x: { id: string; libraryIds?: string[] }, id: string) => { x.libraryIds = [...(x.libraryIds ?? [`/${x.id}`]), id]; ids.set(id, x.id); };

  let revision: string | undefined;
  const done = edit(d, (next) => {
    const protocols = new Set<string>([...builtInProtocols(), ...c.busTypes.map((t) => t.name)]);
    for (const t of c.busTypes) busType(next, t);
    for (const t of c.connectorTypes ?? []) connectorType(next, t);

    const types = known(next.deviceTypes ?? []);
    for (const t of c.deviceTypes) {
      for (const x of t.ports) if (!protocols.has(x.protocol)) lacks(x.protocol);
      const had = types.get(t.id);
      if (had) {
        ids.set(t.id, had.id);
        const off = portsOff(t, had);
        const words = differ(FIELDS.deviceTypes, t, had, ['name', 'manufacturer', 'partNumber', 'revision']);
        if (off.length) say('LRU type', t, 'conflict', `${had.name} of the project is another version of it: ${list(off)}. Change it under Descriptions, or ask the supplier for a type of its own.`, had.id);
        else say('LRU type', t, 'same', words.length ? `Its ${list(words)} stays as the project has it.` : undefined, had.id);
        continue;
      }
      const named = next.deviceTypes?.filter((x) => plainName(x.name) === plainName(t.name)) ?? [];
      const twin = named.find((x) => !portsOff(t, x).length && !portsOff(x, t).length);
      if (twin) { link(twin, t.id); say('LRU type', t, 'used', 'The project has this type already, with the same ports. It is used.', twin.id); continue; }
      const { libraryIds: _l, ...rest } = t;
      const id = place(t.id, 'ICD-LRU-', () => newId('deviceType'));
      next.deviceTypes = [...(next.deviceTypes ?? []), { ...rest, id, libraryIds: [t.id] }];
      say('LRU type', t, 'new', named.length ? 'The project has another type of that name, with other ports. Both stay.' : undefined, id);
    }

    const signals = known(next.signals);
    const named = new Map<string, Signal[]>();
    const active = next.signals.filter((x) => !x.retiredBy);
    const old = new Set(active.flatMap((x) => x.replaces ?? []));
    const name = (s: Signal) => { const k = plainName(s.name); const xs = named.get(k); if (xs) xs.push(s); else named.set(k, [s]); };
    for (const s of active) name(s);
    const twinOf = (s: Signal, not: string | undefined) => named.get(plainName(s.name))?.find((x) => x.id !== not && !old.has(x.id));
    const add = (s: Signal) => { next.signals.push(s); if (s.replaces !== undefined) old.add(s.replaces); name(s); };
    // One that replaces another comes after it.
    const waiting = new Map(c.signals.map((s) => [s.id, s]));
    for (const first of c.signals) {
      const line: Signal[] = [];
      for (let s = waiting.get(first.id); s; s = s.replaces === undefined ? undefined : waiting.get(s.replaces)) { line.push(s); waiting.delete(s.id); }
      const end = line.at(-1);
      if (end?.replaces !== undefined && line.some((x) => x.id === end.replaces)) { for (const s of line) broken(s, 'It replaces a signal that replaces it.'); continue; }
      for (const s of line.reverse()) signal(signals, twinOf, add, s);
    }

    definitions(next);
    interfaces(next);
    const had = new Set(d.interfaces.flatMap((x) => x.revisions.map((r) => r.id)));
    const taken = new Map(next.interfaces.flatMap((x) => x.revisions.flatMap((r) => (had.has(r.id) ? [] : [[r.id, r] as const]))));
    for (const r of c.interfaces.flatMap((x) => x.revisions)) { const made = taken.get(ids.get(r.id) ?? ''); for (const wrong of made ? hardwareProblems(next, made) : []) broken({ id: r.id, name: `${r.name} ${r.label}` }, wrong); }
    if (rows.some((r) => STOPS.includes(r.state))) return ['The package does not fit this project.'];
    revision = main && ids.get(main.id);
    const before = new Set(recordProblems(d).map((x) => canonical(x)));
    for (const x of recordProblems(next)) if (!before.has(canonical(x))) broken({ id: x.item, name: x.item }, x.text);
    return rows.some((r) => STOPS.includes(r.state)) ? ['The parts of the package do not fit together.'] : [];
  });
  return { ...done, rows, ...(done.problems.length ? {} : { revision }) };

  function busType(next: InstanceDesign, t: BusType): void {
    const row = { id: t.name, name: t.name };
    if ((builtInProtocols() as string[]).includes(t.name)) { broken(row, 'It has the name of a protocol that the workbench knows.'); return; }
    const had = next.busTypes?.find((x) => x.name === t.name);
    const off = had ? differ(FIELDS.busTypes, t, had, RULES) : [];
    if (off.length) say('Bus type', row, 'conflict', `The project has a bus type of that name that differs in ${list(off)}. One of the two needs another name.`);
    else if (had) say('Bus type', row, 'same');
    else { next.busTypes = [...(next.busTypes ?? []), t]; say('Bus type', row, 'new'); }
  }

  /** Known by its ID, which the project gave it. */
  function connectorType(next: InstanceDesign, t: ConnectorType): void {
    const row = { id: t.id, name: t.label };
    if (BUILT_IN_TYPES.some((x) => x.id === t.id)) { broken(row, 'It has the ID of a connector type that the workbench knows.'); return; }
    const had = next.connectorTypes.find((x) => x.id === t.id);
    // Where its contacts are is what a pin goes by. What it is called is not.
    const off = had ? differ(FIELDS.connectorTypes, t, had, ['family', 'shape', 'rows', 'labels', 'list']) : [];
    if (off.length) say('Connector type', row, 'conflict', `The project has a connector type of that ID that differs in ${list(off)}. One of the two needs another ID.`);
    else if (had) say('Connector type', row, 'same');
    else { next.connectorTypes = [...next.connectorTypes, t]; say('Connector type', row, 'new'); }
  }

  /** What the project requires stays, whatever the package states. */
  function kept(s: Signal, had: Signal): string {
    const keys = differing(s, had);
    return keys.length ? `The package states ${figures(s, keys)} for it. The project keeps what it requires: ${figures(had, keys) || 'nothing'}.` : '';
  }

  function signal(all: Map<string, Signal>, twinOf: (s: Signal, not: string | undefined) => Signal | undefined, add: (s: Signal) => void, s: Signal): void {
    const replaces = s.replaces === undefined ? undefined : ids.get(s.replaces);
    if (s.replaces !== undefined && replaces === undefined) {
      if (there.includes(s.replaces) && !c.signals.some((x) => x.id === s.replaces)) broken(s, `It replaces ${s.replaces}, which is no signal.`);
      else lacks(s.replaces);
    }
    const had = all.get(s.id);
    if (had) {
      ids.set(s.id, had.id);
      const off = differ(FIELDS.signals, s, had, ['name', ...IDENTITY]);
      const words = (Object.keys(s) as (keyof Signal)[]).some((k) => !['id', 'name', 'replaces', 'libraryIds', 'retiredBy', ...SPEC].includes(k) && !same(s[k], had[k]));
      if (off.length) say('Signal', s, 'conflict', `The project has it with another ${list(off)}. A signal of a released description does not change: the supplier has to make a new signal, or the project's was changed.`, had.id);
      else say('Signal', s, 'same', [words ? 'Its description and other remarks stay as the project has them.' : '', kept(s, had)].filter(Boolean).join(' ') || undefined, had.id, differing(s, had).length ? 'kept' : undefined);
      return;
    }
    const twin = twinOf(s, replaces);
    if (twin) {
      const off = differ(FIELDS.signals, s, twin, IDENTITY);
      if (off.length) say('Signal', s, 'conflict', `The project has another signal of that name, which differs in ${list(off)}. Replace that one by a signal with these values first, or ask the supplier for another name.`, twin.id);
      else { link(twin, s.id); say('Signal', s, 'used', [differing(s, twin).length ? 'The project has this signal already. It is used.' : 'The project has this signal already, with the same specification. It is used.', kept(s, twin)].filter(Boolean).join(' '), twin.id, differing(s, twin).length ? 'kept' : undefined); }
      return;
    }
    const { libraryIds: _l, retiredBy: _r, replaces: _old, ...rest } = s;
    const id = place(s.id, 'ICD-SIG-', () => newId('signal'));
    const made: Signal = { ...rest, id, ...(replaces === undefined ? {} : { replaces }), libraryIds: [s.id] };
    const stated = REQUIRED.some((k) => s[k] !== undefined);
    if (!asRequired) for (const k of REQUIRED) delete made[k];
    add(made);
    say('Signal', s, 'new', [
      replaces === undefined ? '' : `It takes the place of ${replaces} in newer revisions. That one stays for the older ones.`,
      !stated ? '' : asRequired ? `Its ${figures(s)} ${REQUIRED.filter((k) => s[k] !== undefined).length > 1 ? 'are' : 'is'} taken as required by the aircraft, as you chose.` : `The package states ${figures(s)} for it. Not taken as required by the aircraft.`,
    ].filter(Boolean).join(' ') || undefined, id, stated && !asRequired ? 'new' : undefined);
  }

  function definitions(next: InstanceDesign): void {
    for (const x of c.definitions) {
      revisions(next.definitions, x, 'definition', 'ICD-DEF-', 'Message definition', (r: PackedDefinition, part, head): DefinitionRevision => {
        const of = (id: string) => { const own = ids.get(id); if (own === undefined) lacks(id); return own ?? id; };
        const { subsystem, id: _i, label: _l, released: _r, basedOn: _b, ...content } = r;
        for (const id of signalsIn(r)) if (!r.signalIds.includes(id) && ids.has(id)) broken({ id: r.id, name: `${r.name} ${r.label}` }, `A frame carries ${id}, which is no signal of the message.`);
        return { ...head, ...content, ...withIds(content, of, part), requirements: r.requirements ?? [], subsystemId: folder(next, subsystem) };
      });
    }
  }
  function interfaces(next: InstanceDesign): void {
    const of = (id: string) => { const own = ids.get(id); if (own === undefined) lacks(id); return own ?? id; };
    // The record in the package that a revision is of, for the encodings that an output names.
    const owner = new Map(c.definitions.flatMap((x) => x.revisions.map((r) => [r.id, x.id] as const)));
    for (const x of c.interfaces) {
      revisions(next.interfaces, x, 'interface', 'ICD-IFC-', 'Description', (r: PackedInterface, part, head): InterfaceRevision => {
        const { id: _i, label: _l, released: _r, basedOn: _b, ...content } = r;
        const encoding = (definition: string) => (id: string) => {
          const from = owner.get(definition);
          return from !== undefined && ids.has(from) && id.startsWith(`${from}-`) ? ids.get(from)! + id.slice(from.length) : id;
        };
        return {
          ...head, ...content, typeIds: r.typeIds.map(of),
          outputs: r.outputs.map((o) => ({ ...o, id: part(o.id), definition: of(o.definition), encodings: o.encodings.map(encoding(o.definition)) })),
          inputs: r.inputs.map((i) => ({ ...i, id: part(i.id), accepts: i.accepts.map(of), ...(i.resolution ? { resolution: i.resolution.map((x) => ({ ...x, signalId: of(x.signalId) })) } : {}) })),
          ...(r.hardware ? { hardware: hardwareWith(r.hardware, { part, signal: of }) } : {}),
        };
      });
    }
  }

  /** The subsystem of that name, or a new one. */
  function folder(next: InstanceDesign, name: string): string {
    const had = next.subsystems.find((s) => s.name.trim().toLowerCase() === name.trim().toLowerCase());
    if (had) return had.id;
    let id = around.subsystemId(name);
    while (next.subsystems.some((s) => s.id === id)) id += '-2';
    next.subsystems.push({ id, name: name.trim() || 'Library' });
    return id;
  }

  /** The revisions of one record: those the project has are compared, and the others are added as released. */
  function revisions<P extends PackedInterface | PackedDefinition, R extends AnyRevision>(all: { id: string; revisions: R[] }[], x: Packed<P>, record: 'definition' | 'interface', prefix: string, kind: Row['kind'], make: (r: P, part: (id: string) => string, head: RevisionHead) => R): void {
    const calls = (r: AnyRevision) => r.origin?.id ?? (around.namespace === undefined ? undefined : `${around.namespace}/${r.id}`);
    const packed = new Set(x.revisions.map((r) => r.id));
    const holders = all.filter((o) => o.revisions.some((r) => packed.has(calls(r) ?? '')));
    if (holders.length > 1) { say(kind, { id: x.id, name: x.revisions[0]?.name ?? x.id }, 'conflict', `Its revisions are in several records of the project: ${list(holders.map((o) => o.id))}.`); return; }
    let owner = holders[0];
    if (owner) ids.set(x.id, owner.id);
    else { owner = { id: place(x.id, prefix, () => newId(record)), revisions: [] }; all.push(owner); }
    const to = owner;
    const before = [...to.revisions];
    const mine = before.filter((r) => { const id = calls(r); return !r.origin && !(id !== undefined && packed.has(id)); });
    const partsOf = (rs: AnyRevision[]) => new Set(rs.flatMap((r) => ('encodings' in r ? r.encodings.flatMap((e) => [e.id, ...e.frames.map((f) => f.id)]) : [...[...r.outputs, ...r.inputs].map((y) => y.id), ...hardwareIds(r.hardware)])));
    const theirs = partsOf(before.filter((r) => !mine.includes(r)));
    const own = new Set([...partsOf(mine)].filter((id) => !theirs.has(id)));

    const earlier = new Set<string>();
    for (const r of x.revisions) {
      const row = { id: r.id, name: `${r.name} ${r.label}` };
      const part = (id: string) => {
        const rest = id.startsWith(`${x.id}-`) ? id.slice(x.id.length) : '';
        if (!/^(-[A-Za-z0-9]{1,20}){1,3}$/.test(rest)) { broken(row, `Its part ${id} has no ID that fits the record.`); return id; }
        return to.id + rest;
      };
      if (r.basedOn !== undefined && !earlier.has(r.basedOn)) { if (packed.has(r.basedOn)) broken(row, `It is made from ${r.basedOn}, which comes after it.`); else lacks(r.basedOn); }
      earlier.add(r.id);

      const had = before.find((y) => calls(y) === r.id);
      if (had) {
        ids.set(r.id, had.id);
        const [now, was] = [contentOf(make(r, part, had)), contentOf(had)];
        const [told, own] = [now, was].map((y) => (y.requirements as unknown[] | undefined)?.length ?? 0);
        // One of the two was exported without them.
        const off = differ((record === 'definition' ? FIELDS.definitions : FIELDS.interfaces).revisions.parts, now, was, [...new Set([...Object.keys(now), ...Object.keys(was)])].filter((k) => k !== 'requirements' || (told > 0 && own > 0)));
        if (off.length) say(kind, row, 'conflict', `The project has ${had.id} with the same library ID and another content. It differs in ${list(off)}. A released revision never changes, so ask the supplier for a new one.`, had.id);
        else say(kind, row, 'same', told && !own ? 'The project has it without the requirements that the file names. It stays so, as a released revision never changes.' : undefined, had.id);
        continue;
      }
      let id = to.id + (/-R\d{1,9}$/.exec(r.id)?.[0] ?? '-');
      if (id.endsWith('-') || around.used.has(id) || placed.has(id)) do id = newId('revision', to.id); while (placed.has(id));
      placed.add(id);
      ids.set(r.id, id);
      const taken = (l: string) => to.revisions.some((y) => y.label === l);
      let label = r.label;
      if (taken(label)) label = `${r.label} ${pack.package.supplier}`.trim();
      for (let n = 2; taken(label); n++) label = `${r.label} ${pack.package.supplier} ${n}`;
      const origin: Origin = { id: r.id, label: r.label, supplier: pack.package.supplier, ...(pack.package.source === undefined ? {} : { source: pack.package.source }), hash: pack.hash };
      const basedOn = r.basedOn === undefined ? undefined : ids.get(r.basedOn);
      const made = make(r, part, { id, label, state: 'released', ...(basedOn === undefined ? {} : { basedOn }), origin });
      const clash = [...partsOf([made])].filter((y) => own.has(y));
      if (clash.length) { say(kind, row, 'conflict', `The project gave ${list(clash)} to parts of its own revision ${list(mine.map((y) => y.label))}, and here they are something else. Remove that revision, if nothing uses it.`); continue; }
      made.released = { by: pack.package.supplier, ...r.released, checksum: revisionSum(made) };
      to.revisions.push(made);
      say(kind, row, 'new', label === r.label ? undefined : `The project has a revision ${r.label} of its own, so this one is called ${label}.`, id);
    }
  }
}
