import { calledBy, elementsOf, storedType } from '../../../core/blocks/logic/edit';
import { definitionOf } from '../../../core/blocks/logic/elements';
import type { DataType, Value } from '../../../core/blocks/logic/types';
import { isEnumeration } from '../../../core/blocks/logic/values';
import { portsInOrder } from '../../../core/blocks/find';
import type { Project, SoftwareBlock } from '../../../core/model/types';
import { typeWords } from '../blocks/words';

/** What the screen of a logic block calls things. No ID is ever shown. */

/**
 * Each element and port of a logic block, by its ID. An element is called by its name, or else by its face. Two that would be
 * called the same get a number, in the order of their IDs.
 */
export function namesIn(p: Project, block: SoftwareBlock): Map<string, string> {
  const out = new Map<string, string>(portsInOrder(block).map((x) => [x.id, x.name]));
  const used = new Map<string, number>();
  for (const e of elementsOf(block)) {
    const name = calledBy(p, e);
    const n = (used.get(name) ?? 0) + 1;
    used.set(name, n);
    out.set(e.id, n > 1 ? `${name} (${n})` : name);
  }
  return out;
}

/** "double[3], m", in the words of the ports. */
export const shapeWords = (p: Project, shape: DataType | undefined): string => (shape ? typeWords(p, storedType(shape)) : 'not known');

/** The value of a line in words: true, 2.5, Active, [1, 2]. */
export function valueText(shape: DataType | undefined, value: Value): string {
  const one = (v: unknown): string => {
    const base = shape?.base;
    if (base && isEnumeration(base)) return base.values.find((x) => Number(x.number) === Number(v))?.name ?? String(v);
    return String(v);
  };
  return Array.isArray(value) ? `[${value.map(one).join(', ')}]` : one(value);
}

/** What the definition calls an element, also when the kind is unknown. */
export const elementName = (e: { kind: string }): string => definitionOf(e)?.name ?? `Unknown element "${e.kind}"`;

/** The port of an element in words: "port 1 (set)". */
export function portWords(e: { kind: string }, at: number): string {
  const name = definitionOf(e)?.portNames?.[at - 1];
  return name ? `port ${at} (${name})` : `port ${at}`;
}
