import { settled } from '../../storage/names';
import type { AnalogChannel, AnalogEnd, AnalogReceiverEnd, AnalogSourceEnd, Bus, Project, Realization, Signal } from '../model/types';
import { endKind, unitOf } from './analog';
import { channelsOf } from './analogPolicy';
import { attachDevice, busNameProblem, detachDevice, diagramFor } from './busEdit';
import { nameAdvice } from './codeNames';
import { carriesChannels } from './protocols';
import { busByName, messageById, publishersOf, severalPublishers, signalById, subscribersOf } from './routing';
import { channelIds, keepRemoved, nextId } from './usedIds';

/**
 * Editing analog channels. Each field is described once, in words and parts,
 * and one form edits them all. Clearing a field removes it, so that what is
 * not known reads as not stated and never as zero.
 */

export interface FieldPart {
  /** Property of the value, or '' when the value is this one part. */
  name: string;
  label: string;
  type: 'number' | 'whole' | 'text' | 'choice' | 'yesno';
  options?: readonly (readonly [value: string, label: string])[];
  optional?: boolean;
  min?: number;
  /** The value has to be above `min`, not at it. */
  above?: boolean;
  unit?: string;
}

export interface AnalogField {
  /** Unique within its end: "errors.gain". */
  key: string;
  label: string;
  parts: FieldPart[];
  /** It always has a value, so it can be changed and not cleared. */
  required?: boolean;
  help?: string;
}

export interface FieldGroup {
  title: string;
  fields: AnalogField[];
}

/** 'channel', 'source', or the device of a receiver end after 'receiver:'. */
export type Side = 'channel' | 'source' | `receiver:${string}`;
export const receiverSide = (device: string): Side => `receiver:${device}`;
/** How a field is named in a link: "receiver:DCU/errors.gain". */
export const fieldRef = (side: Side, key: string) => `${side}/${key}`;

const BASIS = [['datasheet', 'Datasheet'], ['measured', 'Measured'], ['assumed', 'Assumed']] as const;
const basis: FieldPart = { name: 'basis', label: 'Basis', type: 'choice', options: BASIS };
const ref: FieldPart = { name: 'ref', label: 'Reference', type: 'text', optional: true };
const stated = (key: string, label: string, unit: string, help?: string, signed = false): AnalogField => ({ key, label, help, parts: [{ name: 'value', label: 'Value', type: 'number', unit, ...(signed ? {} : { min: 0 }) }, basis, ref] });
const span = (key: string, label: string, help?: string): AnalogField => ({ key, label, help, parts: [{ name: 'nominal', label: 'Nominal', type: 'number', unit: 'ms', min: 0, optional: true }, { name: 'worst', label: 'Worst', type: 'number', unit: 'ms', min: 0 }, basis, ref] });
const one = (key: string, label: string, part: Omit<FieldPart, 'name' | 'label'>, more: Partial<AnalogField> = {}): AnalogField => ({ key, label, parts: [{ name: '', label, ...part }], ...more });
const term = (key: string, label: string, elec: string, drift = false, help?: string): AnalogField => {
  const per = drift ? '/°C' : '';
  const options = [['LSB', 'LSB'], ...(drift ? [] : [['%FS', '% of range']]), ['ppmFS', 'ppm of range'], ['abs', elec]].map(([v, l]) => [v + per, l + (drift ? ' per °C' : '')] as const);
  return { key: `errors.${key}`, label, help, parts: [{ name: 'value', label: 'Value', type: 'number', min: 0 }, { name: 'unit', label: 'Unit', type: 'choice', options }, basis, ref] };
};

export function channelFields(c: AnalogChannel, engUnit: string): FieldGroup[] {
  const elec = unitOf(c);
  const point = (name: string, label: string, unit: string): FieldPart => ({ name, label, type: 'number', unit });
  return [{
    title: 'Wire and scaling',
    fields: [
      one('quantity', 'Carried as', { type: 'choice', options: [['voltage', 'Voltage'], ['current', 'Current']] }, { required: true }),
      { key: 'scaling', label: 'Scaling', help: 'Two points of the straight line between the value and the wire.', parts: [point('engLow', 'Low value', engUnit), point('elecLow', 'is', elec), point('engHigh', 'High value', engUnit), point('elecHigh', 'is', elec)] },
      one('description', 'Description', { type: 'text' }),
      one('cable.description', 'Cable', { type: 'text' }, { help: 'Type, length, and where the shield is grounded.' }),
      stated('cable.resistanceOhm', 'Cable resistance', 'ohms', 'Out and back.'),
      one('code.name', 'Name in code', { type: 'text' }, { help: 'Made from the signal name when it is not stated.' }),
    ],
  }];
}

export function endFields(side: 'source' | 'receiver', c: AnalogChannel, e: AnalogEnd, ports: string[]): FieldGroup[] {
  const elec = unitOf(c);
  const converter = e.kind === 'converter';
  const source = side === 'source';
  const f = e.filter;
  const kinds = (['converter', 'direct'] as const).map((k) => [k, endKind(side, { kind: k })] as const);
  const electrical: AnalogField[] = [
    one('kind', 'Kind', { type: 'choice', options: kinds }, { required: true }),
    one('port', 'Port', { type: 'choice', options: [...new Set([...ports, ...(e.port ? [e.port] : [])])].map((x) => [x, x] as const) }),
    one('wiring', 'Wiring', { type: 'choice', options: [['differential', 'Differential'], ['single-ended', 'Single-ended']] }, { required: true }),
    { key: 'pins', label: 'Pins', parts: [{ name: 'connector', label: 'Connector', type: 'text' }, { name: 'high', label: 'High', type: 'text' }, { name: 'low', label: 'Low', type: 'text', optional: true }, { name: 'shield', label: 'Shield', type: 'text', optional: true }] },
    { key: 'range', label: 'Range at the pins', parts: [{ name: 'low', label: 'Low', type: 'number', unit: elec }, { name: 'high', label: 'High', type: 'number', unit: elec }] },
    stated('impedanceOhm', source ? 'Output impedance' : 'Input impedance', 'ohms'),
    ...(source && c.quantity === 'current' ? [stated('complianceV', 'Compliance voltage', 'V', 'Largest voltage the output can drive.')] : []),
    ...(!source && c.quantity === 'current' ? [stated('senseOhm', 'Sense resistor', 'ohms')] : []),
    one('description', 'Description', { type: 'text' }),
  ];
  const timing: AnalogField[] = !converter ? [span('responseMs', 'Response')] : source ? [
    one('updateRateHz', 'Update rate', { type: 'number', unit: 'Hz', min: 0, above: true }),
    span('transferMs', 'Transfer to the converter'), span('convertMs', 'Conversion'), span('settleMs', 'Settling'),
  ] : [
    one('sampleRateHz', 'Sample rate', { type: 'number', unit: 'Hz', min: 0, above: true }),
    one('trigger', 'Conversion started by', { type: 'choice', options: [['free-running', 'Its own schedule, read later by software'], ['software', 'The software cycle that uses it']] }),
    one('channelsInScan', 'Channels in the scan', { type: 'whole', min: 1 }, { help: '1 when the converter is not shared.' }),
    span('muxMs', 'Multiplexer settling'), span('acquireMs', 'Acquisition'), span('convertMs', 'Conversion'), span('transferMs', 'Transfer to software'),
  ];
  const filter: AnalogField[] = [
    { key: 'filter', label: source ? 'Output filter' : converter ? 'Anti-alias filter' : 'Input filter', parts: [{ name: 'response', label: 'Response', type: 'choice', options: [['none', 'No filter'], ['butterworth', 'Butterworth'], ['other', 'Other']] }, { name: 'order', label: 'Order', type: 'whole', min: 1, optional: true }] },
    ...(f && f.response !== 'none' ? [stated('filter.cutoffHz', 'Filter cutoff', 'Hz'), ...(f.response === 'butterworth' && f.order === 1 ? [] : [span('filter.delayMs', 'Filter delay')])] : []),
    ...(f && !source && converter ? [stated('filter.requiredRejectionDb', 'Required attenuation', 'dB', 'What the project asks for at the lowest frequency that aliases. Leave it out if there is no such requirement.')] : []),
  ];
  const faults: AnalogField[] = source ? [
    one('unpowered', 'When unpowered', { type: 'choice', options: [['zero', 'Output goes to zero'], ['open', 'Output is open']] }),
    ...(converter ? [one('clamp', 'Held to the range of the signal', { type: 'yesno' })] : []),
  ] : [
    one('openInput', 'With the wire open', { type: 'choice', options: [['low', 'Reads the low end of its range'], ['high', 'Reads the high end of its range'], ['floating', 'Floats']] }),
    one('invalidBelow', 'Invalid below', { type: 'number', unit: elec }), one('invalidAbove', 'Invalid above', { type: 'number', unit: elec }),
    one('onInvalid', 'What it does then', { type: 'text' }),
  ];
  const errors: AnalogField[] = [
    term('offset', 'Offset', elec), term('gain', 'Gain', elec, false, 'At full scale.'), term('linearity', 'Linearity', elec),
    ...(converter ? [term('dnl', 'Differential non-linearity', elec, false, 'Checked against 1 LSB. Not part of the total.'), term('reference', 'Reference', elec, false, 'At full scale.')] : []),
    term('noise', 'Noise, RMS', elec), term('offsetDrift', 'Offset drift', elec, true), term('gainDrift', 'Gain drift', elec, true), ...(converter ? [term('referenceDrift', 'Reference drift', elec, true)] : []),
    { key: 'errors.tempC', label: 'Operating temperature', help: 'And the temperature the other figures are stated at.', parts: [{ name: 'min', label: 'Lowest', type: 'number', unit: '°C' }, { name: 'max', label: 'Highest', type: 'number', unit: '°C' }, { name: 'statedAt', label: 'Stated at', type: 'number', unit: '°C' }] },
    ...(converter ? [stated('errors.enob', 'Effective number of bits', 'bits', 'Shown for reference. No check uses it.')] : []),
  ];
  return [
    { title: 'Electrical', fields: electrical },
    ...(converter ? [{ title: 'Converter', fields: [{ key: 'converter', label: 'Bits and coding', parts: [{ name: 'bits', label: 'Bits', type: 'whole', min: 1 }, { name: 'coding', label: 'Coding', type: 'choice', options: [['unsigned', 'Unsigned'], ['twos-complement', 'Two’s complement']] }, { name: 'description', label: 'Part', type: 'text', optional: true }] } satisfies AnalogField] }] : []),
    { title: 'Timing', fields: timing }, { title: 'Filter', fields: filter }, { title: 'Faults', fields: faults },
    // A load is where the value is judged, so it has no errors of its own.
    ...(source || converter ? [{ title: 'Errors', fields: errors }] : []),
  ];
}

type Obj = Record<string, unknown>;
export const valueOf = (node: unknown, key: string): unknown => key.split('.').reduce<unknown>((n, k) => (typeof n === 'object' && n !== null ? (n as Obj)[k] : undefined), node);

/** What the boxes of a field hold at first. A part with nothing stated is empty, except a choice with only one sensible answer to change. */
export function toText(f: AnalogField, value: unknown): Record<string, string> {
  return Object.fromEntries(f.parts.map((part) => {
    const v = part.name ? (value as Obj | undefined)?.[part.name] : value;
    return [part.name, v === undefined ? '' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v)];
  }));
}

/** Reads the boxes. A problem names the part to fix. Parts the form does not show, such as a filter's cutoff, are kept. */
export function fromText(f: AnalogField, text: Record<string, string>, old: unknown): { value: unknown } | { problem: string; part: string } {
  const out: Obj = typeof old === 'object' && old !== null ? { ...(old as Obj) } : {};
  let whole: unknown;
  for (const part of f.parts) {
    const raw = (text[part.name] ?? '').trim();
    const fail = (problem: string) => ({ problem, part: part.name });
    const name = part.name ? `${f.label}, ${part.label.toLowerCase()}` : f.label;
    let v: unknown;
    if (!raw) {
      if (!part.optional) return fail(part.type === 'choice' || part.type === 'yesno' ? `Choose a value for ${name}.` : `Enter a value for ${name}.`);
    } else if (part.type === 'number' || part.type === 'whole') {
      const n = Number(raw.replace(/−/g, '-'));
      if (!Number.isFinite(n)) return fail(`${name} has to be a number.`);
      if (part.type === 'whole' && !Number.isInteger(n)) return fail(`${name} has to be a whole number.`);
      if (part.min !== undefined && (part.above ? n <= part.min : n < part.min)) return fail(`${name} has to be ${part.above ? 'above' : 'at least'} ${part.min}.`);
      v = n;
    } else if (part.type === 'yesno') v = raw === 'yes';
    else v = raw;
    if (!part.name) whole = v;
    else if (v === undefined) delete out[part.name];
    else out[part.name] = v;
  }
  // A name it has already is let be; Checks reports it.
  const bad = f.key === 'code.name' && typeof whole === 'string' && whole !== old ? nameAdvice(whole) : undefined;
  if (bad) return { problem: bad, part: f.parts[0].name };
  if (!f.parts[0].name) return { value: whole };
  const n = out as Record<string, number>;
  if (f.key === 'range' && !(n.high > n.low)) return { problem: 'The high end has to be above the low end.', part: 'high' };
  if (f.key === 'scaling' && n.engLow === n.engHigh) return { problem: 'The two values have to differ.', part: 'engHigh' };
  if (f.key === 'scaling' && n.elecLow === n.elecHigh) return { problem: 'The two electrical values have to differ.', part: 'elecHigh' };
  if (f.key === 'converter' && n.bits > 32) return { problem: 'Up to 32 bits can be worked with.', part: 'bits' };
  if (f.key === 'errors.tempC' && n.min > n.max) return { problem: 'The highest temperature is below the lowest.', part: 'max' };
  if (n.nominal !== undefined && n.nominal > n.worst) return { problem: 'The nominal is longer than the worst.', part: 'nominal' };
  // With no filter there is nothing for a cutoff or a delay to describe. An attenuation the project asks for still stands.
  if (f.key === 'filter' && out.response === 'none') return { value: { response: 'none', ...(out.requiredRejectionDb ? { requiredRejectionDb: out.requiredRejectionDb } : {}) } };
  return { value: out };
}

/** Sets or, with undefined, removes what is at a path. A parent left with nothing in it goes too. */
function put(node: Obj, [head, ...rest]: string[], value: unknown): Obj {
  const next = rest.length ? put((node[head] as Obj) ?? {}, rest, value) : value;
  const { [head]: _old, ...others } = node;
  if (next === undefined || (rest.length && !Object.keys(next as Obj).length)) return others;
  return head in node ? { ...node, [head]: next } : { ...others, [head]: next };
}

const editRealization = (p: Project, id: string, change: (r: Realization) => Realization): Project => ({ ...p, realizations: p.realizations.map((r) => (r.id === id ? change(r) : r)) });
const editChannel = (p: Project, id: string, change: (c: AnalogChannel) => AnalogChannel): Project => {
  const r = p.realizations.find((x) => x.channels?.some((c) => c.id === id));
  return r ? editRealization(p, r.id, (x) => ({ ...x, channels: x.channels!.map((c) => (c.id === id ? change(c) : c)) })) : p;
};

export const endAt = (c: AnalogChannel, side: Side): AnalogChannel | AnalogSourceEnd | AnalogReceiverEnd | undefined =>
  (side === 'channel' ? c : side === 'source' ? c.source : c.receivers.find((r) => receiverSide(r.device) === side));

export const setAnalogField = (p: Project, channelId: string, side: Side, key: string, value: unknown): Project => editChannel(p, channelId, (c) => {
  const set = <T,>(node: T) => put(node as Obj, key.split('.'), value) as T;
  if (side === 'channel') return set(c);
  if (side === 'source') return { ...c, source: set(c.source) };
  return { ...c, receivers: c.receivers.map((r) => (receiverSide(r.device) === side ? set(r) : r)) };
});

export const setAccuracy = (p: Project, signalId: string, accuracy: number | undefined): Project => ({ ...p, signals: p.signals.map((s) => (s.id === signalId ? put(s as unknown as Obj, ['accuracy'], accuracy) as unknown as Signal : s)) });

/** Accuracy can be filled in beside the budget. One that is already part of the committed signal is changed with the signal. */
export const accuracyFixed = (p: Project, signalId: string) => p.committed.signals.find((s) => s.id === signalId)?.accuracy !== undefined;

export const isNumeric = (s: Signal | undefined) => s?.type === 'float' || s?.type === 'uint';

const portName = (p: Project, device: string, stem: string) => {
  const taken = new Set(p.devices.find((d) => d.id === device)?.ports.map((x) => x.name.toLowerCase()));
  for (let n = 1; ; n++) if (!taken.has(`${stem}${n}`.toLowerCase())) return `${stem}${n}`;
};
const stemOf = (side: 'source' | 'receiver', kind: AnalogEnd['kind']) => (side === 'source' ? (kind === 'converter' ? 'AOUT' : 'OUT') : kind === 'converter' ? 'AIN' : 'IN');

/** Attaches a device to the link unless it is on it already. Returns the port it uses. */
function join(p: Project, bus: string, device: string, side: 'source' | 'receiver', kind: AnalogEnd['kind']): { project: Project; port: string } {
  const at = p.devices.find((d) => d.id === device)?.ports.find((x) => x.bus === bus);
  if (at) return { project: p, port: at.name };
  const port = portName(p, device, stemOf(side, kind));
  return { project: attachDevice(p, bus, device, port, side === 'source' ? 'Transmitter' : 'Receiver'), port };
}

export interface NewLink {
  name: string;
  messageId: string;
  quantity: AnalogChannel['quantity'];
  wiring: AnalogEnd['wiring'];
  source: AnalogEnd['kind'];
  receivers: { device: string; kind: AnalogEnd['kind'] }[];
}

/** Messages a link can be made for: one publisher, and a numeric signal. */
export const linkable = (p: Project) => p.messages.filter((m) => publishersOf(p, m).length === 1 && m.signalIds.some((id) => isNumeric(signalById(p, id))));

export function linkProblem(p: Project, x: NewLink): string | undefined {
  const m = messageById(p, x.messageId);
  if (!m) return 'Choose a message.';
  const pubs = publishersOf(p, m);
  if (pubs.length !== 1) return `${m.name} needs exactly one publisher. Set it on Routing.`;
  if (!m.signalIds.some((id) => isNumeric(signalById(p, id)))) return `${m.name} has no signal of type float or uint.`;
  if (!x.receivers.length) return subscribersOf(p, m).length ? 'Choose at least one receiver.' : `Nothing subscribes to ${m.name}. Set it on Routing.`;
  return busNameProblem(p, x.name);
}

/** A draft link with a port on each LRU and one channel for each numeric signal. Nothing electrical is filled in: it has to be stated. */
export function addAnalogLink(p: Project, x: NewLink): Project {
  if (linkProblem(p, x)) return p;
  const m = messageById(p, x.messageId)!;
  const [publisher] = publishersOf(p, m); // linkProblem saw to it that there is exactly one.
  const name = x.name.trim();
  const bus: Bus = { name, id: nextId(p, 'buses'), protocol: 'Analog', kind: `Analog, ${x.quantity}`, settings: [], draft: true, color: '#c9b79c', fill: '#1f2126', diagram: x.receivers.length > 1 ? diagramFor(p) : { kind: 'link', route: 'straight' } };
  let q: Project = settled({ ...p, buses: [...p.buses, bus] });
  const place = (device: string, side: 'source' | 'receiver', kind: AnalogEnd['kind']) => { const j = join(q, name, device, side, kind); q = j.project; return { device, port: j.port, kind, wiring: x.wiring }; };
  const source: AnalogSourceEnd = place(publisher, 'source', x.source);
  const receivers: AnalogReceiverEnd[] = x.receivers.map((r) => place(r.device, 'receiver', r.kind));
  const id = nextId(p, 'realizations');
  const channelId = channelIds(p, id);
  const channels = m.signalIds.filter((s) => isNumeric(signalById(p, s))).map((signalId): AnalogChannel => ({ id: channelId(), signalId, quantity: x.quantity, source: { ...source }, receivers: receivers.map((r) => ({ ...r })) }));
  return { ...q, realizations: [...q.realizations, { id, messageId: m.id, bus: name, title: `${name} · analog · ${id}`, frames: [], channels }] };
}

/** Numeric signals of the message that no channel of this realization carries. */
export const openSignals = (p: Project, r: Realization): Signal[] => (messageById(p, r.messageId)?.signalIds ?? []).filter((id) => !channelsOf(p, r).some((c) => c.signalId === id)).map((id) => signalById(p, id)).filter((s): s is Signal => !!s && isNumeric(s));

/** Why no channel can be added: with none on the link to follow, its source has to be the one publisher. */
export function channelProblem(p: Project, r: Realization): string | undefined {
  const m = messageById(p, r.messageId);
  if (!m || r.channels?.length) return undefined;
  return publishersOf(p, m).length ? severalPublishers(p, m) : `${m.name} has no publisher. Set it on Routing.`;
}

/** Adds a channel for a signal, joined to the same LRUs as the others on the link. */
export function addChannel(p: Project, realizationId: string, signalId: string): Project {
  const r = p.realizations.find((x) => x.id === realizationId);
  if (!r || !openSignals(p, r).some((s) => s.id === signalId) || channelProblem(p, r)) return p;
  const like = r.channels?.[0];
  const m = messageById(p, r.messageId)!;
  const [publisher] = publishersOf(p, m);
  const bare = (e: AnalogEnd) => ({ device: e.device, ...(e.port ? { port: e.port } : {}), kind: e.kind, wiring: e.wiring });
  const channel: AnalogChannel = {
    id: channelIds(p, r.id)(), signalId, quantity: like?.quantity ?? (/current/i.test(busByName(p, r.bus)?.kind ?? '') ? 'current' : 'voltage'),
    source: like ? bare(like.source) : { device: publisher, kind: 'converter', wiring: 'differential' }, receivers: (like?.receivers ?? []).map(bare),
  };
  return editRealization(p, r.id, (x) => ({ ...x, channels: [...(x.channels ?? []), channel] }));
}

/** Subscribers of the message with no end on this channel. */
export const openReceivers = (p: Project, r: Realization, c: AnalogChannel): string[] => {
  const m = messageById(p, r.messageId);
  return m ? subscribersOf(p, m).filter((d) => !c.receivers.some((x) => x.device === d)) : [];
};

/** Adds a receiver end, and a port on the link when the LRU has none. */
export function addReceiver(p: Project, channelId: string, device: string, kind: AnalogEnd['kind']): Project {
  const r = p.realizations.find((x) => x.channels?.some((c) => c.id === channelId));
  const c = r?.channels?.find((x) => x.id === channelId);
  if (!r || !c || !openReceivers(p, r, c).includes(device)) return p;
  const { project, port } = join(p, r.bus, device, 'receiver', kind);
  return editChannel(project, channelId, (x) => ({ ...x, receivers: [...x.receivers, { device, port, kind, wiring: c.source.wiring }] }));
}

/** The port stays: it is a fact of the LRU, taken off on Devices or Buses. */
export const removeReceiver = (p: Project, channelId: string, device: string): Project => editChannel(p, channelId, (c) => ({ ...c, receivers: c.receivers.filter((r) => r.device !== device) }));

/** Takes the channel out, and the realization with its last one. */
export function removeChannel(p: Project, channelId: string): Project {
  const r = p.realizations.find((x) => x.channels?.some((c) => c.id === channelId));
  if (!r) return p;
  if (r.channels!.length === 1) return keepRemoved(p, { ...p, realizations: p.realizations.filter((x) => x.id !== r.id) });
  return keepRemoved(p, editRealization(p, r.id, (x) => ({ ...x, channels: x.channels!.filter((c) => c.id !== channelId) })));
}

/** Deletes a link with every channel on it. The messages and signals they carried stay. */
export function deleteAnalogLink(p: Project, name: string): Project {
  const link = busByName(p, name);
  if (!link || !carriesChannels(link)) return p;
  return removeAnalogLink(keepRemoved(p, { ...p, realizations: p.realizations.filter((r) => r.bus !== name) }), name);
}

/** Takes a link with no channels off its LRUs and out of the project. Pins that name it are left for the checks to point out. */
export function removeAnalogLink(p: Project, name: string): Project {
  const bus = busByName(p, name);
  if (!bus || !carriesChannels(bus) || p.realizations.some((r) => r.bus === name && !r.example)) return p;
  const off = p.devices.reduce((q, d) => detachDevice(q, name, d.id), p);
  return keepRemoved(p, { ...off, buses: off.buses.filter((b) => b.name !== name), realizations: off.realizations.filter((r) => r.bus !== name) });
}

const shown = (n: unknown) => String(n).replace(/^-/, '−');

/** A stated value in words, without its basis and reference, which are shown beside it. */
export function describeValue(f: AnalogField, value: unknown): string {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const units = (i: number) => (f.parts[i].unit ? ` ${f.parts[i].unit}` : '');
  const option = (i: number, x: unknown) => f.parts[i].options?.find(([o]) => o === x)?.[1] ?? String(x);
  if (f.key === 'scaling') return `${shown(v.engLow)}${units(0)} is ${shown(v.elecLow)}${units(1)}, ${shown(v.engHigh)}${units(2)} is ${shown(v.elecHigh)}${units(3)}`;
  if (f.key === 'range') return `${shown(v.low)} to ${shown(v.high)}${units(0)}`;
  if (f.key === 'errors.tempC') return `${shown(v.min)} to ${shown(v.max)} °C, stated at ${shown(v.statedAt)} °C`;
  if (f.key === 'converter') return [`${v.bits} bits`, option(1, v.coding).toLowerCase(), v.description].filter(Boolean).join(', ');
  if (f.key === 'filter') return [option(0, v.response), v.order === undefined ? '' : `order ${v.order}`].filter(Boolean).join(', ');
  if (f.key === 'pins') return [v.high, v.low, v.shield].filter(Boolean).map((x) => `${v.connector}-${x}`).join(', ');
  if ('worst' in v) return v.nominal === undefined ? `${shown(v.worst)} ms` : `${shown(v.nominal)} ms, ${shown(v.worst)} ms at worst`;
  if ('unit' in v) return `${shown(v.value)} ${option(1, v.unit)}`;
  if ('value' in v) return `${shown(v.value)}${units(0)}`;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return f.parts[0].type === 'choice' ? option(0, value) : `${shown(value)}${units(0)}`;
}

/** The field that holds a term of the delay or of the error budget. Undefined for one that is worked out. */
export const DELAY_FIELDS: Partial<Record<string, string>> = {
  update: 'updateRateHz', sourceTransfer: 'transferMs', sourceConvert: 'convertMs', settle: 'settleMs', sourceFilter: 'filter', sourceResponse: 'responseMs',
  filter: 'filter', mux: 'muxMs', acquire: 'acquireMs', sample: 'sampleRateHz', convert: 'convertMs', transfer: 'transferMs', response: 'responseMs',
};

/** Where to fill in a missing term of the delay: which end, and which of its fields. The LRU's own sampling is set on Devices. */
export function delayField(c: AnalogChannel, end: 'source' | 'receiver', device: string, key: string): { side: Side; key: string } | undefined {
  const side: Side = end === 'source' ? 'source' : receiverSide(device);
  const e = endAt(c, side) as AnalogReceiverEnd | undefined;
  if (key === 'read') return e?.trigger ? undefined : { side, key: 'trigger' };
  if (key === 'mux' && e?.channelsInScan === undefined) return { side, key: 'channelsInScan' };
  const field = DELAY_FIELDS[key];
  if (!field) return undefined;
  if (field !== 'filter' || !e?.filter) return { side, key: field };
  return { side, key: e.filter.response === 'butterworth' && e.filter.order === 1 ? 'filter.cutoffHz' : 'filter.delayMs' };
}

/** The same for a term of the error budget. */
export function budgetField(c: AnalogChannel, r: AnalogReceiverEnd, t: { end: 'source' | 'link' | 'receiver'; key: string; entered?: string }): { side: Side; key: string } | undefined {
  if (t.end === 'link') {
    if (!c.source.impedanceOhm) return { side: 'source', key: 'impedanceOhm' };
    if (!c.cable?.resistanceOhm) return { side: 'channel', key: 'cable.resistanceOhm' };
    const open = c.receivers.find((x) => (c.quantity === 'voltage' ? !x.impedanceOhm : !(x.senseOhm ?? x.impedanceOhm)));
    return open ? { side: receiverSide(open.device), key: c.quantity === 'voltage' ? 'impedanceOhm' : 'senseOhm' } : { side: 'channel', key: 'scaling' };
  }
  const side: Side = t.end === 'source' ? 'source' : receiverSide(r.device);
  const e = t.end === 'source' ? c.source : r;
  if (t.key === 'quantization') return { side, key: e.converter ? 'range' : 'converter' };
  if (!t.entered) return { side, key: `errors.${t.key}` };
  if (/Drift$/.test(t.key) && !e.errors?.tempC) return { side, key: 'errors.tempC' };
  return { side, key: e.range || e.kind === 'direct' ? 'converter' : 'range' };
}
