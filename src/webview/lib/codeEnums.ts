import type { Project, Signal } from '../../core/model/types';

/** Which signal's enumeration a type name in a layout stands for, and whether that can be told. */

const squash = (name: string) => name.replace(/[^A-Za-z0-9]/g, '').toLowerCase();

/** What a header declares of it. */
export const enumEntries = (s: Signal) => (s.enumValues ?? []).filter((v) => !v.reserved).map((v) => ({ name: v.name, value: v.value }));
const text = (s: Signal) => JSON.stringify(enumEntries(s).map((v) => [v.value, v.name]).sort((a, b) => Number(a[0]) - Number(b[0]) || (a[1] < b[1] ? -1 : 1)));
/** One declaration does for both. */
export const sameEnum = (a: Signal, b: Signal) => a === b || text(a) === text(b);
/** The same one under the same name. Two that only happen to have the same values are not. */
export const sameNamedEnum = (a: Signal, b: Signal) => squash(a.name) === squash(b.name) && sameEnum(a, b);

export interface NamedEnum {
  signal: Signal;
  /** Another signal that the type could as well mean, with other values. */
  rival?: Signal;
}

/** The enumeration that a field of a signal gets for a type. The field's own signal goes first, also when it is retired. */
export function namedEnum(p: Project, type: string, signalId: string | undefined): NamedEnum | undefined {
  const own = p.signals.find((s) => s.id === signalId && s.enumValues?.length);
  if (own && squash(own.name) === squash(type)) return { signal: own };
  const [signal, ...more] = p.signals.filter((s) => s.enumValues?.length && !s.retiredBy && squash(s.name) === squash(type));
  return signal && { signal, rival: [...(own ? [own] : []), ...more].find((s) => !sameEnum(s, signal)) };
}

export function enumClash(type: string, a: Signal, b: Signal): string {
  const old = [a, b].find((s) => s.retiredBy);
  const what = old ? `${old.id} is retired: use ${old.retiredBy} in its place.` : 'Give one of them another name, also as the type in its layouts, or use one signal for both.';
  return `${type} would stand for two enumerations with different values, of ${a.name} (${a.id}) and of ${b.name} (${b.id}). ${what}`;
}
