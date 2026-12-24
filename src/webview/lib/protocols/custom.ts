import type { BusType } from '../../model/types';
import { bitLayout, kbit, numberAddress, oneRate, orderNotRecorded, parsePercent, rateText, sizeText, speed } from './read';
import { known, unassessed, type AddressRule, type Defaults, type ProtocolEntry, type Setting } from './types';

/**
 * Registry entries for the bus types a project defines itself. What the type does not say is left out of its entry, so
 * that every figure resting on it is reported as not assessed. Nothing is filled in with a usual value here.
 */

/** Text of a setting nobody has given a value. */
export const NOT_SET = 'Not set';
export const LOAD_LIMIT = 'Load limit';

export type Stereotype = 'shared' | 'single-sender' | 'time-triggered' | 'point-to-point';

/** What a type can start from besides a protocol: who may send, and what decides when. */
export const STEREOTYPES: Record<Stereotype, { label: string; text: string; order: (name: string) => string }> = {
  shared: {
    label: 'Shared bus', text: 'Any device may send. Which frame goes first is not described, so delays are estimates.',
    order: (name) => `The bus type ${name} does not say which frame goes first, so there is no priority to set.`,
  },
  'single-sender': {
    label: 'Single-sender link', text: 'One device sends and the others receive. The order of its frames is not described, so delays are estimates.',
    order: () => 'The one sender decides the order, which is not recorded here, so there is no priority to set.',
  },
  'time-triggered': {
    label: 'Time-triggered bus', text: 'Frames are sent when a schedule says so. The schedule is not described, so delays are not worked out.',
    order: () => '',
  },
  'point-to-point': {
    label: 'Point-to-point serial', text: 'Two devices, joined by a serial line. The order of the frames is not described, so delays are estimates.',
    order: () => 'Each sender decides the order of its frames, which is not recorded here, so there is no priority to set.',
  },
};
export const stereotypeOf = (base: string) => (Object.hasOwn(STEREOTYPES, base) ? STEREOTYPES[base as Stereotype] : undefined);

/** The text a new bus starts with: "5 ms", or that nobody has given a value. */
export const settingText = (s: BusType['settings'][number]): string => (s.value?.trim() ? `${s.value.trim()}${s.unit?.trim() ? ` ${s.unit.trim()}` : ''}` : NOT_SET);
export const isNotSet = (text: string) => /^\s*(not set)?\s*$/i.test(text);

/** A setting with a unit holds a number. It is told when it does not, but nothing is worked out from it. */
function ownSetting(s: BusType['settings'][number]): Setting {
  const unit = s.unit?.trim();
  return {
    label: s.name, initial: settingText(s), description: s.description,
    ...(unit ? {
      stored: (bus) => {
        const text = bus.settings.find(([l]) => l === s.name)?.[1].trim() ?? '';
        const number = text.endsWith(unit) ? text.slice(0, -unit.length) : '';
        return isNotSet(text) || /^[-+]?\d+(\.\d+)?\s*$/.test(number) ? undefined : `Enter a number in ${unit}, for example 5 ${unit}.`;
      },
    } : {}),
  };
}

/** The settings of the protocol a type follows, with the type's own values, and then those the type adds. The load limit stays last. */
function defaults(type: BusType, from: Defaults | undefined): Defaults {
  const rateLabel = from?.rateLabel ?? 'Bit rate';
  const base = from?.settings ?? [{ label: rateLabel, initial: NOT_SET, reader: speed('Enter a speed, for example 500 kbit/s.') }, { label: LOAD_LIMIT, initial: NOT_SET }];
  const of = (label: string) => type.settings.find((s) => s.name === label);
  const kept = base.map((s): Setting => { const own = of(s.label); return own ? { ...s, initial: settingText(own), description: own.description ?? s.description } : s; });
  const added = type.settings.filter((s) => !base.some((b) => b.label === s.name)).map(ownSetting);
  const settings = [...kept.filter((s) => s.label !== LOAD_LIMIT), ...added, ...kept.filter((s) => s.label === LOAD_LIMIT)];
  const text = (label: string) => settings.find((s) => s.label === label)?.initial ?? '';
  return {
    prefix: `${type.name.replace(/[^A-Za-z0-9]+/g, '').toUpperCase() || 'BUS'}-`,
    bitRate: settings.find((s) => s.label === rateLabel)?.reader?.read(text(rateLabel)) as number | undefined,
    loadLimitPct: parsePercent(text(LOAD_LIMIT)), color: type.color, fill: type.fill, rateLabel, settings,
  };
}

function address(type: BusType): AddressRule | undefined {
  const noun = type.address?.noun?.trim() || 'frame ID';
  if (type.address?.kind === 'number') return numberAddress(noun, '0x0001', () => type.address?.max ?? 0xffffffff);
  return type.address?.kind === 'text'
    ? { noun, title: noun[0].toUpperCase() + noun.slice(1), placeholder: '', problem: () => undefined, of: (f) => ({ text: f.address?.trim() || undefined, name: f.label }), clash: (a, b) => a.trim() === b.trim() }
    : undefined;
}

/** What the type has to say before the length of a frame is known. */
export function framingGaps(type: BusType): string[] {
  return [...(type.overheadBits === undefined ? ['the overhead of a frame'] : []), ...(type.bitsPerByte === undefined ? ['the bits sent for each payload byte'] : [])];
}

export function entryOf(type: BusType, protocol: (name: string) => ProtocolEntry | undefined): ProtocolEntry {
  const { name } = type;
  const says = (what: string) => `The bus type ${name} does not say ${what}.`;
  const like = stereotypeOf(type.base);
  if (!like) {
    const from = protocol(type.base);
    // Made by a newer version, from a protocol there is nothing about here.
    if (!from) return { name, screen: 'buses', carries: 'frames', defaults: defaults(type, undefined), because: () => `The bus type ${name} follows ${type.base}, which this version does not know.` };
    return {
      ...from, name, defaults: defaults(type, from.defaults),
      kind: (bus) => (from.kind?.(bus) ?? name).replace(type.base, name),
      assumption: from.assumption && ((bus) => `Worked out as ${type.base}. ${from.assumption!(bus)}`),
      // A port for the protocol it was copied from is a port for something else.
      ports: { ...from.ports, accepts: undefined },
    };
  }
  const gaps = framingGaps(type);
  const why = gaps.length ? `The bus type ${name} does not give ${gaps.join(' or ')}` : undefined;
  const entry: ProtocolEntry = {
    name, screen: 'buses', carries: 'frames', defaults: defaults(type, undefined),
    kind: (bus) => (bus.bitRate ? `${name}, ${rateText(bus.bitRate)}` : name),
    conflict: () => why,
    payload: { limit: () => (type.maxPayloadBytes === undefined ? unassessed(says('how large a payload can be')) : known({ bytes: type.maxPayloadBytes, why: `a ${name} frame` })), mayBeEmpty: true },
    wire: (bus, f) => (why ? unassessed(`${why}.`) : known(oneRate(bus, 'Frame', type.overheadBits! + (f.payloadBytes ?? 0) * type.bitsPerByte!))),
    load: undefined,
    loadText: { row: sizeText, total: (bus, l) => `${kbit(l.bitsPerSecond)} of ${kbit(bus.bitRate!)} kbit/s, with ${type.overheadBits} overhead bits a frame` },
    assumption: () => `Assumes ${type.overheadBits} bits of overhead a frame and ${type.bitsPerByte} bits for each payload byte, as the bus type says.`,
    singleTransmitter: type.base === 'single-sender',
    packing: { style: 'bits', note: `The bus type ${name} sets no byte order, so this proposal uses little-endian, with bit 0 the least significant bit of byte 0. Confirm it with every unit.` },
    drawing: { layout: bitLayout },
    ports: {},
    because: (key) => (key === 'delay' ? `Frames on ${name} wait for their place in a schedule, which the bus type does not describe.` : key === 'address' ? says('how frames are addressed') : undefined),
  };
  if (type.base !== 'time-triggered') entry.delay = orderNotRecorded(like.order(name));
  if (type.address) entry.address = address(type);
  return entry;
}
