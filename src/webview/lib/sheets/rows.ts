import { NOT_ASSIGNED } from '../softwareCsv';
import type { AnalogChannel, AnalogEnd, Frame, Project, Realization } from '../../../core/model/types';
import type { FrameAssignment, RevisionHead } from '../instances/types';
import { contactIds } from '../connectorFace';
import { connectorLibrary, findType } from '../connectorTypes';
import { signalVariables } from '../discreteVariables';
import { codeEntries, frameAddress } from '../frames';
import { busByName, messageById, signalById } from '../lookup';
import { carriesFrames } from '../../../core/protocols';
import { recordsBehind } from '../../../storage/records';
import { SHEETS, type Column, type SheetKey } from './columns';
import { heldOf, revisionName } from './held';

/** An ICD as rows of the sheets, by column key and with the values as stored. The order is that of the project. */

export type Row = Record<string, unknown>;
type Obj = Record<string, unknown>;

export const at = (record: unknown, path: string): unknown => path.split('.').reduce<unknown>((x, k) => (typeof x === 'object' && x !== null ? (x as Obj)[k] : undefined), record);

/** The record with one value set, or taken away when it is undefined. What is left empty by that goes too. */
export function put<T>(record: T, path: string, value: unknown): T {
  const [k, ...rest] = path.split('.');
  const o = { ...(record as Obj) };
  const v = rest.length ? put(o[k] ?? {}, rest.join('.'), value) : value;
  if (v === undefined || (rest.length && !Object.keys(v as Obj).length)) delete o[k];
  else o[k] = v;
  return o as T;
}

const own = (columns: readonly Column[], record: unknown): Row => Object.fromEntries(columns.flatMap((c) => { const v = c.path === undefined ? undefined : at(record, c.path); return v === undefined ? [] : [[c.key, v]]; }));

/** The columns of version 1. */
const plain = (columns: readonly Column[]) => columns.filter((c) => !c.since);

const FIGURES = SHEETS.find((s) => s.key === 'figures')!.columns.find((c) => c.key === 'figure')!.choices!.map(([v]) => v);
/** The delays, which have a longest value and perhaps a usual one. */
export const isSpan = (figure: string) => figure.endsWith('Ms');

export function rowsOf(p: Project): Record<SheetKey, Row[]> {
  const d = recordsBehind(p);
  const { definitions, why, revision, message: published } = heldOf(p);
  const [subscription, transmission] = [new Map(d.subscriptions.map((s) => [s.id, s])), new Map(d.realizations.map((r) => [r.id, r]))];
  const listening = new Map(d.subscriptions.map((s) => [`${s.messageId}|${s.device}`, s]));
  const [device, byName] = [new Map(p.devices.map((x) => [x.uid ?? x.id, x])), new Map(p.devices.map((x) => [x.id, x]))];
  const interfaces = new Map(d.interfaces.flatMap((x) => x.revisions.map((r) => [r.id, r] as const)));
  const port = (lru: string | undefined, id: string | undefined) => { if (id === undefined) return undefined; const xs = device.get(lru ?? '')?.ports ?? []; const x = xs.find((y) => y.id === id); return x && xs.filter((y) => y.name.toLowerCase() === x.name.toLowerCase()).length === 1 ? x.name : id; };
  const input = (messageId: string, lru: string) => {
    const x = byName.get(lru);
    const id = listening.get(`${messageId}|${x?.uid ?? lru}`)?.input;
    const all = interfaces.get(x?.interfaceRevision ?? '')?.inputs ?? [];
    const name = all.find((i) => i.id === id)?.name;
    return name !== undefined && all.filter((i) => i.name.toLowerCase() === name.toLowerCase()).length === 1 ? name : id;
  };
  const source = (id: string | undefined) => { const m = id === undefined ? undefined : subscription.get(id)?.messageId; return id === undefined ? {} : { sourceId: m ?? id, source: device.get(published.get(m ?? '')?.publisher ?? '')?.id }; };
  const revised = (r: { id: string; name: string; label: string }) => ({ revision: r.id, revisionName: revisionName(r) });
  const head = (owner: string, r: RevisionHead): Row => ({ owner, id: r.id, state: r.state, releasedBy: r.released?.by, releasedOn: r.released?.date, checksum: r.released?.checksum, basedOn: r.basedOn });
  const defined = definitions.flatMap((x) => x.revisions.map((r) => ({ x, r })));
  const offered = d.interfaces.flatMap((x) => x.revisions.map((r) => ({ x, r })));
  const signal = (id: string) => ({ signalId: id, signal: signalById(p, id)?.name });
  const message = (id: string) => ({ messageId: id, message: messageById(p, id)?.name });
  const columns = Object.fromEntries(SHEETS.map((s) => [s.key, s.columns])) as Record<SheetKey, readonly Column[]>;
  const flat = (key: SheetKey, records: readonly unknown[] | undefined): Row[] => (records ?? []).map((r) => ({ id: (r as Obj).id, ...own(columns[key], r) }));
  const subsystem = (id: string | undefined) => p.subsystems.find((s) => s.id === id)?.name ?? id;
  const types = p.deviceTypes ?? [];
  const type = (id: string | undefined) => { const t = types.find((x) => x.id === id); return t && types.filter((x) => x.name === t.name).length === 1 ? t.name : id; };
  /** `mine` is what the LRU has set for itself, of a frame that is in a definition with rows of its own. */
  const frames = p.realizations.flatMap((r): { r: Realization; f: Frame; mine?: FrameAssignment }[] => (why.has(r.messageId) ? (transmission.get(r.id)?.frames ?? []).map((mine) => ({ r, mine, f: r.frames.find((f) => f.id === mine.id) ?? ({ id: mine.id } as Frame) })) : r.frames.map((f) => ({ r, f }))));
  const channels = p.realizations.flatMap((r) => (r.channels ?? []).map((c) => ({ r, c })));
  const ends = (c: AnalogChannel) => [{ end: 'source', e: c.source as AnalogEnd }, ...c.receivers.map((e) => ({ end: 'receiver', e: e as AnalogEnd }))];
  const figure = (from: unknown, name: string): Row[] => { const x = at(from, name) as Obj | undefined; return x === undefined ? [] : [{ figure: name, ...x, value: isSpan(name) ? x.worst : x.value }]; };
  /** The rows of the fields of a layout. */
  const fields = (f: Partial<Frame>, row: Row, cols: readonly Column[]): Row[] => (f.layout?.fields ?? []).flatMap((x) => {
    const entries = codeEntries(x);
    return (entries.length ? entries : [undefined]).map((code) => { const id = code?.signalId ?? x.signalId; return { ...row, start: x.start + f.layout!.origin, len: x.len, ...(id ? signal(id) : {}), ...own(cols, { ...x, code }) }; });
  });
  return {
    subsystems: flat('subsystems', p.subsystems),
    signals: flat('signals', p.signals),
    enums: p.signals.flatMap((s) => (s.enumValues ?? []).map((v) => ({ ...signal(s.id), value: v.value, ...own(columns.enums, v) }))),
    types: flat('types', types),
    typePorts: types.flatMap((t) => t.ports.map((x) => ({ type: type(t.id), id: x.id, ...own(columns.typePorts, x) }))),
    buses: flat('buses', p.buses),
    settings: p.buses.flatMap((b) => b.settings.map(([setting, value]) => ({ bus: b.name, setting, value }))),
    lrus: p.devices.map((d) => ({ ...own(columns.lrus, d), id: d.uid, name: d.id, subsystemId: subsystem(d.subsystemId), typeId: type(d.typeId), interfaceName: revisionName(interfaces.get(d.interfaceRevision ?? '')) })),
    // The place of a port gives its ID, unless one before it was taken out.
    ports: p.devices.flatMap((d) => { const moved = d.ports.some((x, i) => x.id !== undefined && x.id !== `P${i + 1}`); return d.ports.map((x) => ({ lru: d.id, ...own(columns.ports, x), id: moved ? x.id : undefined })); }),
    messages: p.messages.map((m) => {
      const { definition, output, code } = published.get(m.id) ?? {};
      return { id: m.id, ...own(columns.messages, m), subsystemId: subsystem(m.subsystemId), ...(why.has(m.id) ? { description: undefined, definition } : {}), output, code };
    }),
    members: p.messages.flatMap((m) => (why.has(m.id) ? [] : m.signalIds).map((s) => ({ ...message(m.id), ...signal(s) }))),
    requirements: [...p.messages.filter((m) => !why.has(m.id)), ...p.signals].flatMap((x) => (x.requirements ?? []).map((r) => ({ of: x.id, ofName: x.name, ...own(columns.requirements, r) }))),
    routing: p.messages.flatMap((m) => Object.entries(p.roles[m.id] ?? {}).flatMap(([lru, role]) => (role ? [{ ...message(m.id), lru: [lru], role, input: role === 'S' ? input(m.id, lru) : undefined }] : []))),
    // The title of any other is made from its data, so it would only be one more thing to disagree.
    transmissions: p.realizations.map((r) => ({ id: r.id, ...message(r.messageId), bus: r.bus, ...own(columns.transmissions, r), title: r.example ? r.title : undefined, port: port(published.get(r.messageId)?.publisher, transmission.get(r.id)?.port), encoding: why.has(r.messageId) ? transmission.get(r.id)?.encodingId : undefined })),
    frames: frames.map(({ r, f, mine }) => ({ id: f.id, transmission: r.id, ...message(r.messageId), bus: r.bus, ...(mine ? { ...own(columns.frames, mine), of: mine.of } : own(plain(columns.frames), f)) })),
    fields: frames.flatMap(({ r, f, mine }) => fields(mine ?? f, { frame: f.id, ...message(r.messageId), bus: r.bus, address: carriesFrames(busByName(p, r.bus) ?? { protocol: '' }) ? frameAddress(busByName(p, r.bus), f) : undefined }, mine ? columns.fields : plain(columns.fields))),
    software: signalVariables(p).map((m) => ({ lru: m.device, ...signal(m.signalId), ...own(columns.software, m), ...source(m.subscriptionId), ...(m.unassigned ? { frameId: NOT_ASSIGNED } : m.frameId === undefined ? {} : { frameId: m.frameId, ...(m.port === undefined ? {} : { port: m.port }) }) })),
    connectors: p.connectors.map((c) => ({ lru: c.dev, ...own(columns.connectors, c) })),
    pins: p.connectors.flatMap((c) => {
      // In the order of the contacts, and any that the type does not have after them.
      const t = findType(connectorLibrary(p), c.type);
      const order = t ? contactIds(t) : [];
      return [...order.filter((k) => Object.hasOwn(c.pins, k)), ...Object.keys(c.pins).filter((k) => !order.includes(k))].map((contact) => ({ lru: c.dev, connector: c.ref, contact, ...own(columns.pins, c.pins[contact]) }));
    }),
    discretes: p.discreteLinks.flatMap((l) => l.discretes.map((d) => ({ bus: l.bus, from: l.from, to: l.to, id: d.id, ...own(columns.discretes, d) }))),
    discreteSettings: p.discreteLinks.flatMap((l) => (['source', 'receiver'] as const).flatMap((end) => l[end].map(([setting, value]) => ({ bus: l.bus, end, setting, value })))),
    channels: channels.map(({ r, c }) => ({ id: c.id, transmission: r.id, ...message(r.messageId), bus: r.bus, ...signal(c.signalId), ...own(columns.channels, c) })),
    ends: channels.flatMap(({ c }) => ends(c).map(({ end, e }) => ({ channel: c.id, end, lru: e.device, ...own(columns.ends, e) }))),
    figures: channels.flatMap(({ c }) => [
      ...figure(c.cable, 'resistanceOhm').map((x) => ({ channel: c.id, end: 'cable', ...x })),
      ...ends(c).flatMap(({ end, e }) => FIGURES.flatMap((f) => figure(e, f)).map((x) => ({ channel: c.id, end, lru: e.device, ...x }))),
    ]),
    definitions: defined.map(({ x, r }) => ({ ...own(columns.definitions, r), ...head(x.id, r), subsystemId: subsystem(r.subsystemId) })),
    definitionSignals: defined.flatMap(({ r }) => r.signalIds.map((id) => ({ ...revised(r), ...signal(id) }))),
    definitionRequirements: defined.flatMap(({ r }) => r.requirements.map((y) => ({ ...revised(r), ...own(columns.definitionRequirements, y) }))),
    definitionFrames: defined.flatMap(({ r }) => r.encodings.flatMap((e) => (e.frames.length ? e.frames : [undefined]).map((f) => ({ ...revised(r), encoding: e.id, encodingName: e.name, id: f?.id, ...own(columns.definitionFrames, f) })))),
    definitionFields: defined.flatMap(({ r }) => r.encodings.flatMap((e) => e.frames).flatMap((f) => fields(f, { ...revised(r), frame: f.id }, columns.definitionFields))),
    interfaces: offered.map(({ x, r }) => ({ ...own(columns.interfaces, r), ...head(x.id, r) })),
    outputs: offered.flatMap(({ r }) => r.outputs.map((o) => ({ ...own(columns.outputs, o), ...revised(r), id: o.id, message: revisionName(revision.get(o.definition)) }))),
    inputs: offered.flatMap(({ r }) => r.inputs.map((i) => ({ ...own(columns.inputs, i), ...revised(r), id: i.id }))),
    paths: d.subscriptions.flatMap((s) => (s.bindings ?? []).map((b) => ({ ...message(s.messageId), lru: device.get(s.device)?.id ?? s.device, transmission: b.realizationId, port: port(s.device, b.port) }))),
  };
}

