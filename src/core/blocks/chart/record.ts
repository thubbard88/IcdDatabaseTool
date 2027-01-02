import type { DataType, Design } from '../../model/types';
import { blockById } from '../find';
import { isCount } from '../logic/shapeRules';
import { enumerationOf, isWrongEnumeration, typeById, valueTypeOf } from '../types';
import type { Chart, ChartPort, ChartState } from './types';
import { GONE_TYPE, NO_TYPE, WRONG_ENUMERATION, WRONG_LENGTH } from './values';

type WithBlocks = Pick<Design, 'blocks' | 'blockTypes'>;

/** A type that a chart cannot read or set keeps its name for the faults, with a word in front: a struct can be named "boolean". */
function typed(p: WithBlocks, type: DataType | undefined): Pick<ChartPort, 'type' | 'enumeration'> {
  if (!type) return { type: NO_TYPE };
  const held = typeById(p, type.base);
  const enumeration = enumerationOf(p, type);
  if (isWrongEnumeration(p, type)) return { type: WRONG_ENUMERATION };
  const word = valueTypeOf(p, type) ?? (held && `${held.kind === 'enum' ? 'enumeration' : held.kind} ${held.name}`);
  if (!word) return { type: GONE_TYPE };
  if (type.length !== undefined && !isCount(type.length)) return { type: WRONG_LENGTH };
  if (type.length !== undefined) return { type: `${word}[${type.length}]` };
  return enumeration ? { type: enumeration.base, enumeration } : { type: word };
}

/**
 * The chart of a block with its ports and their types, as chartFaults and stepChart take it. An action names its port by ID in
 * the record, and here by name. One that is gone stays an ID, which no port has as its name, so it is a fault. Call ports carry
 * no value and are left out, so an action that names one is a fault too. Without a chart it has no state, which is a fault too.
 */
export function chartOf(p: WithBlocks, blockId: string): Chart {
  const block = blockById(p, blockId);
  const ports = (block?.ports ?? []).filter((x) => !x.call);
  const names = new Map(block?.ports.map((x) => [x.id, x.name]));
  const named = (list: ChartState['entry']) => list?.map((a) => ({ ...a, port: names.get(a.port) ?? a.port }));
  const { start, states = [], transitions = [] } = block?.chart ?? {};
  return {
    ports: ports.map(({ id, name, direction, type, initial }) => ({ id, name, direction, ...typed(p, type), ...(type?.unit && { unit: type.unit }), ...(initial !== undefined && { initial }) })),
    states: states.map((s) => ({ ...s, entry: named(s.entry), during: named(s.during), exit: named(s.exit) })),
    transitions,
    ...(start !== undefined && { start }),
  };
}
