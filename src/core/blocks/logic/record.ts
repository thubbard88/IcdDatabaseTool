import type { DataType as StoredType, Design } from '../../model/types';
import { blockById } from '../find';
import { enumerationOf, typeById, valueTypeOf } from '../types';
import type { BaseType, DataType, Logic, LogicElement, LogicLine, Source } from './types';

type WithBlocks = Pick<Design, 'blocks' | 'blockTypes'>;

/** A type that a logic block does not know, such as a struct, has only its name, and one that is gone not even that. typeWrong says so. */
const typed = (p: WithBlocks, type: StoredType): DataType => ({
  ...type, base: valueTypeOf(p, type) ?? enumerationOf(p, type) ?? { id: type.base, name: typeById(p, type.base)?.name } as BaseType,
});

/**
 * The logic diagram of a block with its ports and their types, as logicFaults and stepLogic take it. The lines are in the field
 * `from` of each element and out port, and have the IDs that linesOf gives them. Call ports carry no value and are left out.
 */
export function logicOf(p: WithBlocks, blockId: string): Logic {
  const block = blockById(p, blockId);
  const ports = (block?.ports ?? []).filter((x) => !x.call);
  const stored = block?.logic?.elements ?? [];
  const elements = new Set(stored.map((e) => e.id));
  const source = (id: string): Source => (elements.has(id) ? { element: id } : { port: id });
  const side = (direction: 'in' | 'out') => ports.filter((x) => x.direction === direction);
  const given = (direction: 'in' | 'out') => side(direction).map(({ id, name, type }) => ({ id, name, ...(type && { type: typed(p, type) }) }));
  return {
    inputs: given('in'), outputs: given('out'),
    // The options are as they were written, by hand too. The faults look at each of them.
    elements: stored.map(({ from: _, type, ...e }) => ({ ...e, ...(type && { type: typed(p, type) }) }) as LogicElement),
    lines: [
      ...stored.flatMap((e) => Object.entries(e.from ?? {}).map(([port, from]): LogicLine => ({
        id: `${e.id}.${port}`, from: source(from), to: { element: e.id, at: /^[1-9]\d*$/.test(port) ? Number(port) : NaN },
      }))),
      ...side('out').flatMap((x): LogicLine[] => (x.from === undefined ? [] : [{ id: x.id, from: source(x.from), to: { port: x.id } }])),
    ],
  };
}
