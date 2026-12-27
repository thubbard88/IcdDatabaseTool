import type { AnalogEnd, AnalogReceiverEnd, AnalogSourceEnd, Bus, CodeRange, Frame, Message, Project, Realization, Signal, SoftwareMapping } from '../../../core/model/types';
import { conversionOf } from '../analog';
import { codeName } from '../analogCode';
import { instanceCodes } from '../codeInstances';
import { channelsOf } from '../analogPolicy';
import { leftOutOf, variablesAt, type LeftOut } from '../bindings/pathVariables';
import type { SignalPath } from '../bindings/paths';
import { byteOrderOf } from '../byteOrder';
import { enumClash, enumEntries, namedEnum, sameEnum } from '../codeEnums';
import { busIdent, frameCodeName, frameNames, generateHeader, type Definition } from '../codegen';
import { codeSpan } from '../encoding';
import { codeEntries } from '../frames';
import { messageById, rolesOf, signalById } from '../lookup';
import { carriesChannels } from '../../../core/protocols';
import { carrierBuses, list } from '../routing';
import { messageText } from '../sources';
import { refusedInMatlab, simulinkUnit } from './matlab';

/**
 * What each message on a bus becomes in Simulink, and why one cannot become anything. The rules of the C header hold here
 * too, because code generated from a model uses the same names, and those of MATLAB come on top. Names are compared over
 * the whole project: the objects of all exports end up side by side in one workspace or dictionary.
 */

export interface Element { name: string; type: string; unit: string; min?: number; max?: number; text: string }
export interface BusObject { name: string; text: string; elements: Element[] }
export interface EnumType { name: string; signal: Signal; members: { name: string; value: number; meaning: string }[] }
/** Where a raw count is on the wire and what it stands for. */
export interface WireField {
  object: string; element: string; device: string; startBit?: number; bitOrigin?: number; bitLength: number; scale: number; offset: number;
  /** Of the frame, or of the converter. */
  rateHz?: number;
  /** Empty when the value is inside one byte, or the bus sends whole words. */
  order: string; numbering: string; invalid: number[]; reserved: CodeRange[];
}
export interface SignalUse { element: string; signal: Signal; unit: string }

/** A frame, or a message on an analog link. */
export interface Part {
  id: string;
  title: string;
  bus: Bus;
  message: Message | undefined;
  messageId: string;
  realization?: Realization;
  frame?: Frame;
  /** Empty when it can be exported. */
  notes: string[];
  values?: BusObject;
  /** One for a frame. On an analog link one for each LRU with a converter, since each has counts of its own. */
  raw: { device: string; object: BusObject }[];
  wire: WireField[];
  uses: SignalUse[];
  enums: EnumType[];
  /** LRUs that send or receive it on this bus. */
  roles: { device: string; role: 'P' | 'S' }[];
}

const TYPES: Record<string, string> = {
  float: 'single', double: 'double', bool: 'boolean', u8: 'uint8', u16: 'uint16', u32: 'uint32', u64: 'uint64', i8: 'int8', i16: 'int16', i32: 'int32', i64: 'int64',
};
const LIMITS: Record<string, [number, number]> = Object.fromEntries([8, 16, 32, 64].flatMap((n) => [[`uint${n}`, [0, 2 ** n - 1]], [`int${n}`, [-(2 ** (n - 1)), 2 ** (n - 1) - 1]]]));
const enumName = (type: string) => `ICD_${type}`;

/** Description, name and ID of a signal, with its unit in the words of the ICD. */
const signalText = (s: Signal, unit: string) => [`${s.name} (${s.id})${unit ? `, in ${unit}` : ''}.`, s.description ?? ''].join(' ').trim();

export function collect(p: Project, source: string): Part[] {
  const parts: Part[] = [];
  const codes = instanceCodes(p);
  /** Enumerations by the name they have in a layout. */
  const known = new Map<string, { signal: Signal; parts: Set<Part>; clash?: string }>();

  const engineering = (part: Part, name: string, type: string, signal: Signal | undefined, unitText: string | undefined, text: string): Element => {
    const unit = unitText || signal?.unit || '';
    const numeric = !type.startsWith('Enum: ') && type !== 'boolean';
    const { min, max } = signal && numeric ? signal : ({} as Partial<Signal>);
    if (signal && numeric && unitText && signal.unit && unitText !== signal.unit && (simulinkUnit(unitText) ?? unitText) !== (simulinkUnit(signal.unit) ?? signal.unit))
      part.notes.push(`${name} is in ${unitText} in the layout, but ${signal.name} is in ${signal.unit}, so its range would be wrong.`);
    if (min !== undefined && max !== undefined && min > max) part.notes.push(`The range of ${signal!.name} runs from ${min} down to ${max}.`);
    const limits = LIMITS[type];
    if (limits && [min, max].some((x) => x !== undefined && (x < limits[0] || x > limits[1]))) part.notes.push(`The range of ${signal!.name} does not fit ${type}, the type of ${name}.`);
    if (signal) part.uses.push({ element: name, signal, unit });
    return { name, type, unit: numeric ? simulinkUnit(unit) ?? '' : '', min, max, text: signal ? signalText(signal, unit) : `${text}${unit ? `, in ${unit}` : ''}. Not a signal of the ICD: it belongs to the protocol or the layout.` };
  };

  const checkNames = (part: Part) => {
    for (const o of [part.values!, ...part.raw.map((x) => x.object)]) {
      const why = refusedInMatlab(o.name);
      if (why) part.notes.push(`${o.name} cannot be the name of a bus object: ${why}.`);
    }
    for (const name of new Set([part.values!, ...part.raw.map((x) => x.object)].flatMap((o) => o.elements.map((e) => e.name)))) {
      const why = refusedInMatlab(name);
      if (why) part.notes.push(`${name || '(blank)'} cannot be the name of a bus element: ${why}.`);
    }
    for (const e of part.enums) {
      const why = refusedInMatlab(e.name);
      if (why) part.notes.push(`${e.name} cannot be the name of an enumeration: ${why}.`);
      for (const m of e.members) {
        // A new definition in a dictionary starts with a value enum1, which is taken out once the others are in.
        const bad = m.name === 'enum1' ? 'Simulink uses that name itself' : refusedInMatlab(m.name);
        if (bad) part.notes.push(`${e.name}: ${m.name || '(blank)'} cannot be the name of a value: ${bad}.`);
      }
      if (new Set(e.members.map((m) => m.value)).size < e.members.length) part.notes.push(`${e.name} has two names for one value, so Simulink could not tell which is meant.`);
    }
  };

  const frame = (part: Part, r: Realization, f: Frame, names: ReturnType<typeof frameNames>) => {
    const { bus } = part;
    const layout = f.layout!;
    const base = `${busIdent(bus.name)}_${names.get(f.id)?.name ?? frameCodeName(r, f, part.message?.name ?? r.messageId)}`;
    const about = `${part.title} on ${bus.name} (${f.id}). ${source}.`;
    const values: BusObject = { name: base, text: `Engineering values of ${about}`, elements: [] };
    const raw: BusObject = { name: `${base}_raw`, text: `Raw counts of ${about} The place of each on the wire is not part of this object.`, elements: [] };
    for (const field of layout.fields) for (const c of codeEntries(field)) {
      const signalId = c.signalId ?? field.signalId;
      const signal = signalById(p, signalId ?? '');
      const typeOf = (type: string) => {
        if (Object.hasOwn(TYPES, type)) return TYPES[type];
        const own = namedEnum(p, type, signalId)?.signal;
        if (!own) { part.notes.push(`${field.name} has type ${type}, which cannot be exported.`); return type; }
        const first = known.get(type) ?? { signal: own, parts: new Set<Part>() };
        known.set(type, first);
        first.parts.add(part);
        if (!sameEnum(first.signal, own)) first.clash ??= enumClash(type, first.signal, own);
        if (!part.enums.some((e) => e.name === enumName(type)))
          part.enums.push({ name: enumName(type), signal: first.signal, members: enumEntries(own).map((v) => ({ ...v, meaning: own.enumValues!.find((x) => x.value === v.value && x.name === v.name)!.meaning })) });
        return `Enum: ${enumName(type)}`;
      };
      const { start, width } = codeSpan(layout, field, c);
      const [scale, offset] = [c.scale ?? 1, c.offset ?? 0];
      const counts = typeOf(c.raw);
      const bits = Number(/^u?int(\d+)$/.exec(counts)?.[1] ?? NaN);
      if (width > bits) part.notes.push(`${field.name} has ${width} bits, which ${counts} does not hold.`);
      values.elements.push(engineering(part, c.name, typeOf(c.value), signal, c.unit, field.name));
      raw.elements.push({ name: c.name, type: counts, unit: '', text: `Raw count of ${signal ? `${signal.name} (${signal.id})` : field.name}. Value = ${scale} * count + ${offset}.` });
      const order = byteOrderOf(bus, layout, field, c);
      part.wire.push({
        object: raw.name, element: c.name, device: '', startBit: start + layout.origin, bitOrigin: layout.origin, bitLength: width, scale, offset, rateHz: f.rateHz,
        order: !order ? '' : order.state === 'known' ? order.order : order.state === 'no-order' ? 'not recorded' : 'not settled', numbering: order?.state === 'known' ? order.numbering ?? '' : '', invalid: c.invalid ?? [], reserved: c.reserved ?? [],
      });
    }
    part.values = values;
    part.raw = [{ device: '', object: raw }];
  };

  const analog = (part: Part, r: Realization, ids: Set<string>) => {
    const { bus } = part;
    // As in the C header, where one definition is sent by several LRUs.
    const base = [busIdent(bus.name), part.message?.name ?? r.messageId, ...(codes.has(r.messageId) ? [codes.get(r.messageId)] : [])].join('_');
    const about = `${part.title} on ${bus.name} (${r.id}). ${source}.`;
    part.values = { name: base, text: `Engineering values of ${about}`, elements: [] };
    const taken = new Map<string, string>();
    for (const c of channelsOf(p, r).filter((x) => ids.has(x.id))) {
      const s = signalById(p, c.signalId)!;
      const name = codeName(c, s);
      const twin = taken.get(name);
      if (twin) part.notes.push(`${twin} and ${s.name} would both be named ${name}.`);
      taken.set(name, s.name);
      part.values.elements.push(engineering(part, name, 'double', s, undefined, ''));
      for (const e of [c.source as AnalogEnd, ...c.receivers].filter((x) => x.kind === 'converter')) {
        const { codes, scale, offset } = conversionOf(c, e)!;
        let own = part.raw.find((x) => x.device === e.device);
        if (!own) part.raw.push((own = { device: e.device, object: { name: `${base}_${busIdent(e.device)}_raw`, text: `Converter counts in ${e.device} of ${about}`, elements: [] } }));
        if (own.object.elements.some((x) => x.name === name)) { part.notes.push(`${e.device} has two converters for ${s.name}.`); continue; }
        const type = `${codes.min < 0 ? '' : 'u'}int${[8, 16, 32].find((w) => codes.bits <= w)}`;
        own.object.elements.push({ name, type, unit: '', min: codes.min, max: codes.max, text: `Converter count of ${s.name} (${s.id}). Value = ${scale} * count + ${offset}.` });
        part.wire.push({ object: own.object.name, element: name, device: e.device, bitLength: codes.bits, scale, offset, rateHz: (e as Partial<AnalogSourceEnd>).updateRateHz ?? (e as Partial<AnalogReceiverEnd>).sampleRateHz, order: '', numbering: '', invalid: [], reserved: [] });
      }
    }
  };

  for (const bus of p.buses) {
    const realizations = p.realizations.filter((r) => r.bus === bus.name && !r.example);
    if (!realizations.length) continue;
    const header = generateHeader(p, bus.name, 'c', 'values');
    const names = frameNames(p, bus.name);
    const definitions = new Map<string, Definition[]>();
    for (const d of header.definitions) definitions.set(d.realizationId, [...(definitions.get(d.realizationId) ?? []), d]);
    for (const r of realizations) {
      const message = messageById(p, r.messageId);
      const mine = definitions.get(r.id) ?? [];
      const start = (id: string, title: string, about: Definition[]): Part => {
        const part: Part = {
          id, title, bus, message, messageId: r.messageId, realization: r, raw: [], wire: [], uses: [], enums: [], notes: [...header.problems, ...about.filter((d) => d.state !== 'included').flatMap((d) => (d.notes.length ? d.notes : ['It cannot be generated.']))],
          roles: rolesOf(p, r.messageId).flatMap(([device, role]) => (carrierBuses(p, r.messageId, device).includes(bus.name) ? [{ device, role }] : [])),
        };
        parts.push(part);
        return part;
      };
      if (carriesChannels(bus)) {
        // Without a converter at either end there is no software and nothing to define.
        if (!mine.length) continue;
        const part = start(r.id, message ? messageText(p, message) : r.messageId, mine);
        if (!part.notes.length) { analog(part, r, new Set(mine.map((d) => d.frameId))); checkNames(part); }
        continue;
      }
      for (const f of r.frames) {
        const about = mine.filter((d) => d.frameId === f.id);
        const part = start(f.id, about[0]?.title ?? (message ? messageText(p, message) : r.messageId), about);
        part.frame = f;
        if (!part.notes.length) { frame(part, r, f, names); checkNames(part); }
      }
    }
  }

  // In a file system that ignores case, as on Windows and macOS, two such names are one.
  const owners = new Map<string, Map<string, { name: string; what: string; parts: Set<Part> }>>();
  const claim = (name: string, owner: string, what: string, part: Part) => {
    const all = owners.get(name.toLowerCase()) ?? new Map<string, { name: string; what: string; parts: Set<Part> }>();
    owners.set(name.toLowerCase(), all);
    const one = all.get(owner) ?? { name, what, parts: new Set<Part>() };
    all.set(owner, one);
    one.parts.add(part);
  };
  for (const part of parts) {
    if (!part.values) continue;
    for (const [i, o] of [part.values, ...part.raw.map((x) => x.object)].entries()) claim(o.name, `${part.id}/${i}`, `${part.title} on ${part.bus.name} (${part.id})`, part);
    for (const e of part.enums) claim(e.name, `enum/${e.name}`, `the enumeration of ${e.signal.name}`, part);
  }
  for (const all of owners.values()) {
    if (all.size < 2) continue;
    const names = [...new Set([...all.values()].map((x) => x.name))];
    const text = `${list([...all.values()].map((x) => x.what))} would ${names.length === 1 ? `all be named ${names[0]}` : `be named ${list(names)}, which differ only in case`}.`;
    for (const part of new Set([...all.values()].flatMap((x) => [...x.parts]))) part.notes.push(text);
  }
  for (const { clash, parts: used } of known.values()) if (clash) for (const part of used) part.notes.push(clash);
  for (const part of parts) part.notes = [...new Set(part.notes)];
  return parts;
}

/** Whether a path goes by this part. */
const isIn = (part: Part, path: SignalPath) => path.transmission === part.realization?.id && (!part.frame || path.frameId === part.frame.id);
export interface Mapped { device: string; element: string; signal: Signal; m: SoftwareMapping; /** Where the variable is for this path alone. */ path?: SignalPath }
/**
 * What the software of these LRUs calls the signals of a part. One that reads a message definition from several LRUs has a
 * variable for each, and so has one whose paths have variables of their own.
 */
export const mappingsIn = (p: Project, part: Part, devices: string[]): Mapped[] => devices.flatMap((device) => part.uses.flatMap(({ element, signal }): Mapped[] => {
  const { one, each } = variablesAt(p, device, signal.id, [part.messageId]);
  if (one) return [{ device, element, signal, m: one }];
  return (each ?? []).flatMap(({ path, mapping }) => (mapping && isIn(part, path) ? [{ device, element, signal, m: mapping, path }] : []));
}));

/** What the file of a bus with these parts, or that of this LRU, leaves out of it: names on no path, and paths without a name beside one that has its own. */
export const notMapped = (p: Project, parts: Part[], lru?: string): LeftOut[] => leftOutOf(p).filter((x) => (lru === undefined || x.device === lru)
  && (x.why === 'none' ? parts.some((part) => isIn(part, x.path)) : lru !== undefined || parts.some((part) => part.uses.some((u) => u.signal.id === x.signalId) && part.roles.some((r) => r.device === x.device))));
