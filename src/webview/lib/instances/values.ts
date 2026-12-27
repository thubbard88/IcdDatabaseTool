import type { Bus, Frame } from '../../../core/model/types';
import { addressWords } from '../../../core/protocols';
import { list } from '../routing';
import type { DefinitionRevision, EncodingFrame, FrameAssignment, InstanceDesign, InterfaceInput, InterfaceOutput, InterfaceRevision, PublishedMessage, Setting, Subscription, Transmission } from './types';

/** Finding the shared records behind an installation, and what a value is there and where it is from. */

export const definitionRevision = (d: InstanceDesign, id: string): DefinitionRevision | undefined => d.definitions.flatMap((x) => x.revisions).find((r) => r.id === id);
export const interfaceRevision = (d: InstanceDesign, id: string | undefined): InterfaceRevision | undefined => d.interfaces.flatMap((x) => x.revisions).find((r) => r.id === id);
export const messageOf = (d: InstanceDesign, id: string): PublishedMessage | undefined => d.messages.find((m) => m.id === id);
export const deviceOf = (d: InstanceDesign, id: string | undefined) => d.devices.find((x) => x.id === id);

/** One input takes one source, so an input that has one is taken. */
export const inputIsTaken = (sources: Subscription[]): boolean => sources.length >= 1;

/** What a device is called on screen. */
export const deviceName = (d: InstanceDesign, id: string): string => deviceOf(d, id)?.name ?? id;
/** "ADC-L.AirData_Status". For display: nothing refers to it. */
export const messageLabel = (d: InstanceDesign, m: PublishedMessage): string => {
  const name = definitionRevision(d, m.definition)?.name ?? m.id;
  return m.publisher ? `${deviceName(d, m.publisher)}.${name}` : name;
};

/** "revision 1.1 (ID 0x2A8)": a revision of a definition with the ID or label that the message has in it. */
export function revisionWithId(d: InstanceDesign, revisionId: string, messageId?: string): string {
  const revision = definitionRevision(d, revisionId);
  const address = addressIn(d, revisionId, messageId);
  return `revision ${revision?.label ?? revisionId}${address ? ` (${address})` : ''}`;
}

/**
 * "revision 1.1 (ID 0x2A8) at Attitude; it accepts revision 1.0 (ID 0x190)": what an input is given and does not take. An
 * input can accept a definition of another name, which is then named. Without `ids` where the text says the fields itself.
 */
export function notAccepted(d: InstanceDesign, input: InterfaceInput, m: PublishedMessage, { at = '', ids = true } = {}): string {
  const text = (id: string) => (ids ? revisionWithId(d, id, m.id) : `revision ${definitionRevision(d, id)?.label ?? id}`);
  const own = d.definitions.find((x) => x.revisions.some((r) => r.id === m.definition));
  const takes = input.accepts.map((id) => { const r = definitionRevision(d, id); return `${r && !own?.revisions.includes(r) ? `${r.name} ` : ''}${text(id)}`; });
  return `${text(m.definition)}${at}; it accepts ${list(takes) || 'none'}`;
}

const wordFor = (address: string, bus?: Bus) => `${bus ? addressWords(bus).noun : /^0x/i.test(address) ? 'ID' : 'label'} ${address}`;
/**
 * "ID 0x2A8" or "label 203": the first frame of each transmission of a message as it is sent, so with the ID of its own
 * where the LRU has one. For another revision than that of the message, or without a transmission, what the definition says.
 */
export function addressIn(d: InstanceDesign, revisionId: string, messageId?: string): string | undefined {
  const own = messageId !== undefined && messageOf(d, messageId)?.definition === revisionId;
  const encodings = definitionRevision(d, revisionId)?.encodings ?? [];
  const firstOf = (frames: (Pick<Frame, 'address'> | undefined)[]) => frames.map((f) => f?.address?.trim()).find(Boolean);
  const sent = d.realizations.filter((r) => r.messageId === messageId && !r.example).flatMap((r) => {
    const bus = d.buses.find((b) => b.id === r.bus || b.name === r.bus);
    // Another definition has packings of its own: of those, one with labels for a bus that has labels, and one with IDs for any other.
    const alike = () => encodings.find((e) => bus && e.frames.some((f) => !!f.address && /^0x/i.test(f.address) !== !!addressWords(bus).isName));
    const address = firstOf(own ? r.frames.map((f) => effectiveFrame(d, r, f)) : (encodings.find((e) => e.id === r.encodingId) ?? alike())?.frames ?? []);
    return address ? [wordFor(address, bus)] : [];
  });
  if (sent.length) return [...new Set(sent)].join(' and ');
  const address = firstOf(encodings.flatMap((e) => e.frames));
  return address && wordFor(address);
}

export function outputOf(d: InstanceDesign, m: PublishedMessage): InterfaceOutput | undefined {
  return interfaceRevision(d, deviceOf(d, m.publisher)?.interfaceRevision)?.outputs.find((x) => x.id === m.output);
}
export const inputsOf = (d: InstanceDesign, device: string): InterfaceInput[] => interfaceRevision(d, deviceOf(d, device)?.interfaceRevision)?.inputs ?? [];

/** The values that go with each setting. A layout is taken whole, with the size and the code settings that fit it. */
const FIELDS: Record<Setting, (keyof FrameAssignment & keyof Frame)[]> = {
  address: ['address', 'priority'],
  rate: ['rateHz', 'jitterMs'],
  layout: ['layout', 'payloadBytes', 'code'],
};
export const SETTINGS = Object.keys(FIELDS) as Setting[];
export type SettingValues = Partial<Pick<Frame, 'address' | 'priority' | 'rateHz' | 'jitterMs' | 'layout' | 'payloadBytes' | 'code'>>;
export const fieldsOf = (setting: Setting) => FIELDS[setting];

/**
 * What an installation may set. Its interface says so. An LRU that has none yet, as every migrated one, may set what an
 * interface for its hardware permits for the same definition revision: that is the one it can be given, and its values
 * then stay. With no such interface nothing is declared, so nothing.
 */
export function configurable(d: InstanceDesign, m: PublishedMessage | undefined): Setting[] {
  const device = m && deviceOf(d, m.publisher);
  if (!m || !device) return [];
  if (device.interfaceRevision !== undefined) return outputOf(d, m)?.configurable ?? [];
  if (device.typeId === undefined) return [];
  const offers = d.interfaces.flatMap((x) => x.revisions).filter((r) => r.typeIds.includes(device.typeId!)).flatMap((r) => r.outputs).filter((o) => o.definition === m.definition);
  return SETTINGS.filter((s) => offers.some((o) => o.configurable.includes(s)));
}

export function sharedFrame(d: InstanceDesign, r: Transmission, f: FrameAssignment): EncodingFrame | undefined {
  const m = messageOf(d, r.messageId);
  return m && definitionRevision(d, m.definition)?.encodings.find((e) => e.id === r.encodingId)?.frames.find((x) => x.id === f.of);
}

const present = <T extends object>(x: T): Partial<T> => Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined)) as Partial<T>;

/** The frame as it is sent: what is set here, and otherwise what the definition says. Undefined when it has no shared frame and does not hold everything itself. */
export function frameOver(base: EncodingFrame | undefined, f: FrameAssignment): Frame | undefined {
  const { of, ...own } = f;
  if (!base) return of === undefined && f.rateHz !== undefined ? (own as Frame) : undefined;
  return { ...base, ...present(own), id: f.id };
}
export const effectiveFrame = (d: InstanceDesign, r: Transmission, f: FrameAssignment): Frame | undefined => frameOver(sharedFrame(d, r, f), f);

export interface Effective<T> {
  value: T | undefined;
  /** What the definition says, whether or not it holds here. */
  inherited: T | undefined;
  from: 'definition' | 'installation';
}
/** One value of a frame, with where it is from. */
export function effective<K extends keyof SettingValues>(d: InstanceDesign, r: Transmission, f: FrameAssignment, key: K): Effective<SettingValues[K]> {
  const inherited = sharedFrame(d, r, f)?.[key] as SettingValues[K] | undefined;
  const own = f[key] as SettingValues[K] | undefined;
  return { value: own ?? inherited, inherited, from: own === undefined ? 'definition' : 'installation' };
}

/** The settings that a frame has of its own. */
export const setHere = (f: FrameAssignment): Setting[] => (f.of === undefined ? [] : SETTINGS.filter((s) => FIELDS[s].some((k) => f[k] !== undefined)));
/** Those of them that its interface does not permit. They are kept and count, and are an error. */
export const notPermitted = (d: InstanceDesign, r: Transmission, f: FrameAssignment): Setting[] => {
  const allowed = configurable(d, messageOf(d, r.messageId));
  return setHere(f).filter((s) => !allowed.includes(s));
};
