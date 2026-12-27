import type { Bus, CodeField, EnumValue, Frame, LayoutField, Project, Realization, Signal } from '../../../core/model/types';
import { instanceCodes } from '../codeInstances';
import { usableName } from '../codeNames';
import { codeEntries } from '../frames';
import { parseAddress } from '../../../core/protocols/read';
import { devicesOn, messageById, realizationsOn, signalById } from '../routing';

/**
 * What a DBC file calls the records of a project. The export writes these names and the import looks records up by them,
 * so that a file that was exported is recognised. Records are told apart by ID: two with one name get two names here.
 */

/** Attributes of our own, that lead back to the permanent IDs. */
export const OWN_ID = { node: 'IcdDevice', message: 'IcdFrame', signal: 'IcdSignal' } as const;

/** Letters, digits and underscores, not starting with a digit. */
export function ident(name: string): string {
  const plain = name.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  return /^[A-Za-z]/.test(plain) ? plain : `N${plain ? `_${plain}` : ''}`;
}
export const alike = (a: string, b: string) => ident(a).toLowerCase() === ident(b).toLowerCase();

/** A name nobody in `taken` has, ignoring case, and takes it. */
export function apart(name: string, more: string, taken: Set<string>): string {
  let out = taken.has(name.toLowerCase()) ? `${name}_${more}` : name;
  for (let n = 2; taken.has(out.toLowerCase()); n++) out = `${name}_${more}_${n}`;
  taken.add(out.toLowerCase());
  return out;
}

/** One value in a frame: a signal, or a field that is only on the wire. */
export interface Entry {
  name: string;
  field: LayoutField;
  code?: CodeField;
  signal?: Signal;
}
export function entriesOf(p: Project, f: Frame): Entry[] {
  const taken = new Set<string>();
  return (f.layout?.fields ?? []).flatMap((field) => {
    const codes = codeEntries(field);
    return (codes.length ? codes : [undefined]).map((code): Entry => {
      const signal = signalById(p, code?.signalId ?? field.signalId ?? '');
      return { name: apart(ident(code?.name ?? signal?.name ?? field.name), '2', taken), field, ...(code ? { code } : {}), ...(signal ? { signal } : {}) };
    });
  });
}

export interface FrameEntry {
  r: Realization;
  f: Frame;
  /** What the file calls it. */
  name: string;
  id?: number;
}
/** Every frame on a bus, with a name of its own. The message of one LRU among several that send the same has the name it has in code: AirData_Status_ADC_L. */
export function framesOn(p: Project, bus: string): FrameEntry[] {
  const taken = new Set<string>();
  const codes = instanceCodes(p);
  return realizationsOn(p, bus).flatMap((r) => r.frames.map((f, i): FrameEntry => {
    const id = parseAddress(f.address);
    const name = f.code?.name ?? `${messageById(p, r.messageId)?.name ?? r.messageId}${r.frames.length > 1 ? `_F${i + 1}` : ''}${codes.has(r.messageId) ? `_${codes.get(r.messageId)}` : ''}`;
    return { r, f, name: apart(ident(name), id === undefined ? 'no_ID' : id.toString(16).toUpperCase(), taken), ...(id === undefined ? {} : { id }) };
  }));
}

/** Every device on a bus by the name the file has for it. */
export function nodesOn(p: Project, bus: Bus): Map<string, string> {
  const taken = new Set<string>();
  return new Map(devicesOn(p, bus.name).map((d) => [d.id, apart(ident(d.id), '2', taken)]));
}

/** A text that cannot be the name of a value in code gets a name made from it, and stays as its meaning. */
export function enumValue(value: number, text: string, taken: Set<string>): EnumValue {
  const made = usableName(text) ?? 'Value';
  const name = taken.has(made.toLowerCase()) || !usableName(text) ? `${made}_${String(value).replace('-', 'm')}` : made;
  taken.add(name.toLowerCase());
  return { value, name, meaning: name === text ? '' : text };
}
export function enumText(v: EnumValue): string {
  const made = usableName(v.meaning) ?? 'Value';
  return v.meaning && (v.name === made || v.name === `${made}_${String(v.value).replace('-', 'm')}`) ? v.meaning : v.name;
}

/** A backslash before a quotation mark, or at the end, would hide where a text ends in the file. */
export const safeText = (text: string) => text.replace(/\\(?="|$)/g, '\\ ');
