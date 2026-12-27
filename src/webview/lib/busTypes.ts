import type { Bus, BusType, BusTypeSetting, Project } from '../../core/model/types';
import { builtInProtocols, defaultsOf, isKnownProtocol, kindText, valueOf, withBusTypes } from '../../core/protocols';
import { framingGaps, isNotSet, LOAD_LIMIT, settingText, stereotypeOf } from '../../core/protocols/custom';
import { parseAddress, parseBitRate, parsePercent, rateText } from '../../core/protocols/read';
import { plural } from './routing';
import { typedProblem } from './typedSetting';

/** Bus types a project defines itself: the form for one, and adding, changing and deleting them. All functions return a new project. */

export { isNotSet, STEREOTYPES, stereotypeOf } from '../../core/protocols/custom';

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const busTypeOf = (p: Project, name: string): BusType | undefined => (p.busTypes ?? []).find((t) => t.name === name);

// ---------------------------------------------------------------------------
// The form

export interface SettingDraft {
  key: number;
  name: string;
  unit: string;
  value: string;
  description: string;
  /** One the rules read, or that every bus has. It cannot be renamed or taken out. */
  fixed: boolean;
}

/** A type as typed: numbers are text until they can be read. */
export interface BusTypeDraft {
  name: string;
  description: string;
  base: string;
  settings: SettingDraft[];
  maxPayload: string;
  overhead: string;
  bitsPerByte: string;
  /** '' while nobody has said. */
  address: '' | 'number' | 'text' | 'none';
  noun: string;
  max: string;
  color: string;
}

let nextKey = 0;
export const settingDraft = (s: Partial<BusTypeSetting> = {}, fixed = false): SettingDraft => ({ key: ++nextKey, name: s.name ?? '', unit: s.unit ?? '', value: s.value ?? '', description: s.description ?? '', fixed });

/** Settings that come with a start, and cannot be left out. */
function given(base: string): SettingDraft[] {
  const from = stereotypeOf(base) ? undefined : withBusTypes(undefined, () => valueOf(defaultsOf(base)));
  return (from?.settings.map((s) => ({ name: s.label, value: s.initial })) ?? [{ name: 'Bit rate' }, { name: LOAD_LIMIT }]).map((s) => settingDraft(s, true));
}

/** Told apart from the colours the protocols have. */
const COLOR = '#c792ea';

/** A new type, starting from a stereotype or a protocol. */
export function newBusType(base: string, name = ''): BusTypeDraft {
  const from = stereotypeOf(base) ? undefined : withBusTypes(undefined, () => valueOf(defaultsOf(base)));
  return { name, description: '', base, settings: given(base), maxPayload: '', overhead: '', bitsPerByte: '', address: '', noun: '', max: '', color: from?.color ?? COLOR };
}

/** The draft for another start. What was typed stays, except the settings that came with the old start. */
export function startFrom(d: BusTypeDraft, base: string): BusTypeDraft {
  const next = newBusType(base);
  const own = d.settings.filter((s) => !s.fixed && !next.settings.some((x) => same(x.name, s.name)));
  return { ...d, base, settings: [...next.settings, ...own], color: d.color === newBusType(d.base).color ? next.color : d.color };
}

const text = (n: number | undefined) => (n === undefined ? '' : String(n));
export function draftOfType(t: BusType): BusTypeDraft {
  const fixed = given(t.base).map((s) => { const own = t.settings.find((x) => x.name === s.name); return own ? settingDraft(own, true) : s; });
  return {
    name: t.name, description: t.description ?? '', base: t.base,
    settings: [...fixed, ...t.settings.filter((s) => !fixed.some((x) => x.name === s.name)).map((s) => settingDraft(s))],
    maxPayload: text(t.maxPayloadBytes), overhead: text(t.overheadBits), bitsPerByte: text(t.bitsPerByte),
    address: t.address?.kind ?? '', noun: t.address?.noun ?? '', max: text(t.address?.max), color: t.color,
  };
}

/** A start for a type that buses here already have, though nobody has said what it is: their settings, without their values. */
export function draftForUnknown(p: Project, name: string): BusTypeDraft {
  const d = newBusType('shared', name);
  const bus = p.buses.find((b) => b.protocol === name);
  const own = (bus?.settings ?? []).map(([l]) => l).filter((l) => !d.settings.some((s) => same(s.name, l)));
  return { ...d, settings: [...d.settings, ...own.map((l) => settingDraft({ name: l }))], ...(bus && /^#[0-9a-f]{6}$/i.test(bus.color) ? { color: bus.color } : {}) };
}

/** A dark ground in the same hue, as the protocols have. */
function fillOf(color: string): string {
  const ground = [0x17, 0x18, 0x1c];
  return `#${ground.map((g, i) => Math.round(g + (parseInt(color.slice(1 + 2 * i, 3 + 2 * i), 16) - g) * 0.2).toString(16).padStart(2, '0')).join('')}`;
}

export function busTypeNameProblem(p: Project, name: string, was?: string): string | undefined {
  const n = name.trim();
  if (!n) return 'Give the bus type a name.';
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._/+-]*$/.test(n)) return 'Use letters, digits, spaces and . _ / + - in the name, starting with a letter or digit.';
  const taken = [...builtInProtocols(), ...(p.busTypes ?? []).map((t) => t.name).filter((x) => x !== was)].find((x) => same(x, n));
  return taken && `There is already a bus type ${taken}.`;
}

export interface ReadBusType {
  type: BusType;
  problems: string[];
  /** What is not worked out for buses of this type, because the type leaves it open. */
  open: string[];
}

/** The type as typed, and why it cannot be saved as it stands. A blank box is not a problem: it means not known. */
export function readBusType(p: Project, d: BusTypeDraft, was?: string): ReadBusType {
  const problems: string[] = [];
  const say = (x: string | undefined) => { if (x) problems.push(x); };
  const name = d.name.trim();
  say(busTypeNameProblem(p, name, was));

  const number = (label: string, value: string, ok: (n: number) => boolean, hint: string): number | undefined => {
    if (!value.trim()) return undefined;
    const n = /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
    if (ok(n)) return n;
    problems.push(`${label}: ${hint}`);
    return undefined;
  };
  const whole = (most: number) => (n: number) => Number.isInteger(n) && n <= most;

  const settings = d.settings.map((s): BusTypeSetting => ({ name: s.name.trim(), ...(s.unit.trim() ? { unit: s.unit.trim() } : {}), ...(isNotSet(s.value) ? {} : { value: s.value.trim() }), ...(s.description.trim() ? { description: s.description.trim() } : {}) }));
  if (settings.some((s) => !s.name)) problems.push('Give every setting a name, or remove it.');
  for (const s of settings.filter((x, i) => x.name && settings.findIndex((y) => same(x.name, y.name)) < i)) problems.push(`There are two settings named ${s.name}.`);

  const type: BusType = { name, ...(d.description.trim() ? { description: d.description.trim() } : {}), base: d.base, settings, color: d.color, fill: fillOf(d.color) };
  // Values are held to what a bus is held to.
  const bus = { name, protocol: type.name || 'x', settings: settings.map((s): [string, string] => [s.name, settingText(s)]) };
  withBusTypes([{ ...type, name: bus.protocol }], () => {
    for (const [label, value] of bus.settings) if (!isNotSet(value)) { const why = typedProblem(bus, label, value); if (why) problems.push(`${label}: ${why}`); }
  });

  if (stereotypeOf(d.base)) {
    type.maxPayloadBytes = number('Largest payload', d.maxPayload, (n) => whole(1e9)(n) && n > 0, 'Enter a whole number of bytes above zero.');
    type.overheadBits = number('Overhead of a frame', d.overhead, whole(1e9), 'Enter a whole number of bits, zero or more.');
    type.bitsPerByte = number('Bits for each payload byte', d.bitsPerByte, (n) => n >= 8 && n <= 1000, 'Enter a number from 8 up.');
    if (d.address) {
      const max = d.address === 'number' && d.max.trim() ? parseAddress(d.max) : undefined;
      if (d.address === 'number' && d.max.trim() && (max === undefined || max > 0xffffffff)) problems.push('Largest ID: Enter a number up to 0xFFFFFFFF, in a form such as 0x7FF or 63.');
      type.address = { kind: d.address, ...(d.noun.trim() && d.address !== 'none' ? { noun: d.noun.trim() } : {}), ...(max === undefined ? {} : { max }) };
    }
  }
  return { type: Object.fromEntries(Object.entries(type).filter(([, v]) => v !== undefined)) as unknown as BusType, problems, open: stereotypeOf(d.base) ? openOf(type) : [] };
}

/** What a type leaves open, each as a sentence about its buses. */
export function openOf(t: BusType): string[] {
  if (!stereotypeOf(t.base)) return [];
  const gaps = framingGaps(t);
  return [
    ...(gaps.length ? [`Load and delay are not worked out without ${gaps.join(' and ')}.`] : []),
    ...(t.base === 'time-triggered' ? ['Delays are not worked out, because the schedule is not described.'] : []),
    ...(t.maxPayloadBytes === undefined ? ['Payload sizes are not checked, and frames are not proposed, without the largest payload.'] : []),
    ...(t.address ? [] : ['Frame IDs are not checked, and no header is generated, until it is said how frames are addressed.']),
    ...(t.address?.kind === 'text' || t.address?.kind === 'none' ? ['No header is generated, because it declares a number for each frame.'] : []),
  ];
}

export const baseText = (t: Pick<BusType, 'base'>) => stereotypeOf(t.base)?.label ?? `Follows ${t.base}`;

// ---------------------------------------------------------------------------
// The project

/** A bus after its type was made or changed: settings the type now has are added, and nothing the bus holds is lost. */
function follow(bus: Bus, t: BusType, was: BusType | undefined): Bus {
  const d = valueOf(defaultsOf(t.name));
  if (!d) return bus;
  const colored = !was || bus.color === was.color ? { color: t.color, fill: t.fill } : {};
  const next: Bus = { ...bus, ...colored, protocol: t.name, settings: [...bus.settings] };
  for (const s of d.settings.filter((x) => !bus.settings.some(([l]) => l === x.label))) {
    // A rate or limit the bus already has goes before the usual one of its type.
    const stored = s.label === d.rateLabel ? bus.bitRate && rateText(bus.bitRate) : s.label === LOAD_LIMIT ? bus.loadLimitPct && `${bus.loadLimitPct}%` : undefined;
    const at = next.settings.findIndex(([l]) => l === LOAD_LIMIT);
    next.settings.splice(at < 0 || s.label === LOAD_LIMIT ? next.settings.length : at, 0, [s.label, stored || s.initial]);
    if (s.label === d.rateLabel && !stored) next.bitRate = parseBitRate(s.initial);
    if (s.label === LOAD_LIMIT && !stored) next.loadLimitPct = parsePercent(s.initial);
  }
  return { ...next, kind: kindText(next) };
}

/** Adds a type, or puts it in the place of the one named `was`, and takes the buses and ports that have it along. */
export function saveBusType(p: Project, t: BusType, was?: string): Project {
  if (busTypeNameProblem(p, t.name, was)) return p;
  const old = was === undefined ? undefined : busTypeOf(p, was);
  const types = old ? p.busTypes!.map((x) => (x === old ? t : x)) : [...(p.busTypes ?? []), t];
  const name = old?.name ?? t.name;
  return withBusTypes(types, () => ({
    ...p, busTypes: types,
    buses: p.buses.map((b) => (b.protocol === name ? follow(b, t, old) : b)),
    ...(p.deviceTypes ? { deviceTypes: name === t.name ? p.deviceTypes : p.deviceTypes.map((d) => ({ ...d, ports: d.ports.map((x) => (x.protocol === name ? { ...x, protocol: t.name } : x)) })) } : {}),
  }));
}

/** What still has a type. It can be deleted only when this is empty. */
export function busTypeInUse(p: Project, name: string): string[] {
  const buses = p.buses.filter((b) => b.protocol === name).map((b) => b.name);
  const ports = (p.deviceTypes ?? []).flatMap((t) => t.ports.filter((x) => x.protocol === name)).length;
  return [...(buses.length ? [`${buses.join(', ')} ${buses.length === 1 ? 'has' : 'have'} it`] : []), ...(ports ? [`${plural(ports, 'port')} of LRU types ${ports === 1 ? 'has' : 'have'} it`] : [])];
}

export function removeBusType(p: Project, name: string): Project {
  if (!busTypeOf(p, name) || busTypeInUse(p, name).length) return p;
  const { busTypes = [], ...rest } = p;
  const left = busTypes.filter((t) => t.name !== name);
  return left.length ? { ...rest, busTypes: left } : rest;
}

/** Names buses or ports have that neither the project nor this version says anything about. */
export const unknownTypes = (p: Project): string[] =>
  [...new Set([...p.buses.map((b) => b.protocol), ...(p.deviceTypes ?? []).flatMap((t) => t.ports.map((x) => x.protocol))])].filter((x) => !isKnownProtocol(x));
