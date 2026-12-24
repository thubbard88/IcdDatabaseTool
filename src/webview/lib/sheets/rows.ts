import type { AnalogChannel, AnalogEnd, Project } from '../../model/types';
import { contactIds } from '../connectorFace';
import { connectorLibrary, findType } from '../connectorTypes';
import { codeEntries, frameAddress } from '../frames';
import { busByName, messageById, signalById } from '../lookup';
import { carriesFrames } from '../protocols';
import { SHEETS, type Column, type SheetKey } from './columns';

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

const FIGURES = SHEETS.find((s) => s.key === 'figures')!.columns.find((c) => c.key === 'figure')!.choices!.map(([v]) => v);
/** The delays, which have a longest value and perhaps a usual one. */
export const isSpan = (figure: string) => figure.endsWith('Ms');

export function rowsOf(p: Project): Record<SheetKey, Row[]> {
  const signal = (id: string) => ({ signalId: id, signal: signalById(p, id)?.name });
  const message = (id: string) => ({ messageId: id, message: messageById(p, id)?.name });
  const columns = Object.fromEntries(SHEETS.map((s) => [s.key, s.columns])) as Record<SheetKey, readonly Column[]>;
  const flat = (key: SheetKey, records: readonly unknown[] | undefined): Row[] => (records ?? []).map((r) => ({ id: (r as Obj).id, ...own(columns[key], r) }));
  const subsystem = (id: string | undefined) => p.subsystems.find((s) => s.id === id)?.name ?? id;
  const types = p.deviceTypes ?? [];
  const type = (id: string | undefined) => { const t = types.find((x) => x.id === id); return t && types.filter((x) => x.name === t.name).length === 1 ? t.name : id; };
  const frames = p.realizations.flatMap((r) => r.frames.map((f) => ({ r, f })));
  const channels = p.realizations.flatMap((r) => (r.channels ?? []).map((c) => ({ r, c })));
  const ends = (c: AnalogChannel) => [{ end: 'source', e: c.source as AnalogEnd }, ...c.receivers.map((e) => ({ end: 'receiver', e: e as AnalogEnd }))];
  const figure = (from: unknown, name: string): Row[] => { const x = at(from, name) as Obj | undefined; return x === undefined ? [] : [{ figure: name, ...x, value: isSpan(name) ? x.worst : x.value }]; };
  return {
    subsystems: flat('subsystems', p.subsystems),
    signals: flat('signals', p.signals),
    enums: p.signals.flatMap((s) => (s.enumValues ?? []).map((v) => ({ ...signal(s.id), value: v.value, ...own(columns.enums, v) }))),
    types: flat('types', types),
    typePorts: types.flatMap((t) => t.ports.map((x) => ({ type: type(t.id), id: x.id, ...own(columns.typePorts, x) }))),
    buses: flat('buses', p.buses),
    settings: p.buses.flatMap((b) => b.settings.map(([setting, value]) => ({ bus: b.name, setting, value }))),
    lrus: p.devices.map((d) => ({ ...own(columns.lrus, d), id: d.uid, name: d.id, subsystemId: subsystem(d.subsystemId), typeId: type(d.typeId) })),
    ports: p.devices.flatMap((d) => d.ports.map((x) => ({ lru: d.id, ...own(columns.ports, x) }))),
    messages: p.messages.map((m) => ({ id: m.id, ...own(columns.messages, m), subsystemId: subsystem(m.subsystemId) })),
    members: p.messages.flatMap((m) => m.signalIds.map((s) => ({ ...message(m.id), ...signal(s) }))),
    requirements: [...p.messages, ...p.signals].flatMap((x) => (x.requirements ?? []).map((r) => ({ of: x.id, ofName: x.name, ...own(columns.requirements, r) }))),
    routing: p.messages.flatMap((m) => Object.entries(p.roles[m.id] ?? {}).flatMap(([lru, role]) => (role ? [{ ...message(m.id), lru: [lru], role }] : []))),
    // The title of any other is made from its data, so it would only be one more thing to disagree.
    transmissions: p.realizations.map((r) => ({ id: r.id, ...message(r.messageId), bus: r.bus, ...own(columns.transmissions, r), title: r.example ? r.title : undefined })),
    frames: frames.map(({ r, f }) => ({ id: f.id, transmission: r.id, ...message(r.messageId), bus: r.bus, ...own(columns.frames, f) })),
    fields: frames.flatMap(({ r, f }) => (f.layout?.fields ?? []).flatMap((x) => {
      const row = { frame: f.id, ...message(r.messageId), bus: r.bus, address: carriesFrames(busByName(p, r.bus) ?? { protocol: '' }) ? frameAddress(busByName(p, r.bus), f) : undefined, start: x.start + f.layout!.origin, len: x.len };
      const entries = codeEntries(x);
      return (entries.length ? entries : [undefined]).map((code) => { const id = code?.signalId ?? x.signalId; return { ...row, ...(id ? signal(id) : {}), ...own(columns.fields, { ...x, code }) }; });
    })),
    software: p.mappings.map((m) => ({ lru: m.device, ...signal(m.signalId), ...own(columns.software, m) })),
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
  };
}

