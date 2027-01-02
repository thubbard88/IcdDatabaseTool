import type { Chart } from '../../src/core/blocks/chart/types';
import type { DataType as HeldType, Logic, LogicPort, Source } from '../../src/core/blocks/logic/types';
import { isEnumeration } from '../../src/core/blocks/logic/values';
import type { BlockEnumValue, BlockPort, BlockType, DataType, LogicElement, SoftwareBlock } from '../../src/core/model/types';
import { shapeProblems } from '../../src/core/stored/validate';

/** The way back from what the evaluators take to the records, for tests: a chart or a logic diagram as a block of a program. */

export interface Program { blocks: SoftwareBlock[]; blockTypes: BlockType[] }
export const ROOT = 'ICD-BLK-200001';
export const INSIDE = 'ICD-BLK-200002';

/** Gives each short ID of a test a whole one. The same one for the same text. Numbers go up, so the order by ID stays. */
function numbers(ids: readonly string[], letter: string, of = INSIDE): Map<string, string> {
  return new Map([...new Set(ids)].sort().map((id, i) => [id, `${of}-${letter}${300001 + i}`]));
}
const WORDS: Record<string, string> = { boolean: 'bool', float32: 'float', float64: 'double' };
const word = (type: string) => WORDS[type] ?? type;

interface AnyEnumeration { id: string; name: string; base: string; values: readonly { id: string; name: string; number: string }[] }
/** The enumerations as records, and the new ID of each and of its values. */
function enumerations(all: readonly AnyEnumeration[]) {
  const ids = new Map<string, string>();
  const blockTypes = [...new Map(all.map((e) => [e.id, e])).values()].map((e, i): BlockType => {
    const id = `ICD-BTY-${300001 + i}`;
    ids.set(e.id, id);
    const values = e.values.map((v, n): BlockEnumValue => { ids.set(v.id, `${id}-V${300001 + n}`); return { id: ids.get(v.id)!, name: v.name, place: n + 1, number: v.number }; });
    return { id, name: e.name, kind: 'enum', base: e.base, values };
  });
  return { ids, blockTypes };
}

/** The block inside a root that has the rate, as it comes out of a file. The test fails when a file could not hold it. */
function program(block: SoftwareBlock, blockTypes: BlockType[], dt: number | undefined): Program {
  const root: SoftwareBlock = { id: ROOT, name: 'exec', kind: 'parent', ports: [], ...(dt === undefined ? {} : { rateHz: 1 / dt }) };
  const made = JSON.parse(JSON.stringify({ blocks: [root, block], blockTypes })) as Program;
  const wrong = [...shapeProblems('blocks', made.blocks), ...shapeProblems('blockTypes', made.blockTypes)];
  if (wrong.length) throw new Error(JSON.stringify(wrong[0]));
  return made;
}

/** @param dt The step time. The rate that gives it is that of the root. */
export function storedChart(chart: Chart, dt?: number): Program {
  const { ids, blockTypes } = enumerations(chart.ports.flatMap((p) => (p.enumeration ? [{ ...p.enumeration, base: p.type }] : [])));
  const port = numbers(chart.ports.map((p) => p.id), 'P');
  const state = numbers(chart.states.map((s) => s.id), 'S'), move = numbers(chart.transitions.map((t) => t.id), 'T');
  const idOf = new Map(chart.ports.map((p) => [p.name, port.get(p.id)!]));
  const ports = chart.ports.map(({ id, name, direction, type, unit, enumeration, initial }, i): BlockPort => ({
    id: port.get(id)!, name, place: i + 1, direction, type: { base: enumeration ? ids.get(enumeration.id)! : word(type), unit }, initial: initial && (ids.get(initial) ?? initial),
  }));
  const states = chart.states.map((s) => {
    const actions = (list: typeof s.entry, first: number) => list?.map((a, i) => ({ ...a, id: `${state.get(s.id)}-A${first + i}`, port: idOf.get(a.port)! }));
    return { ...s, id: state.get(s.id)!, outer: s.outer && state.get(s.outer), start: s.start && state.get(s.start), entry: actions(s.entry, 310001), during: actions(s.during, 320001), exit: actions(s.exit, 330001) };
  });
  const transitions = chart.transitions.map((t) => ({ ...t, id: move.get(t.id)!, from: state.get(t.from)!, to: state.get(t.to)!, units: t.units && Object.fromEntries(Object.entries(t.units).map(([id, u]) => [port.get(id)!, u])) }));
  return program({ id: INSIDE, name: 'inside', kind: 'chart', parent: ROOT, ports, chart: { start: chart.start && state.get(chart.start), states, transitions } }, blockTypes, dt);
}

/** As `storedChart`. `ids` has the new ID of each port. */
export function storedLogic(logic: Logic, dt?: number): Program & { ids: Map<string, string> } {
  const typesOf = [...logic.inputs, ...logic.outputs, ...logic.elements].flatMap((x) => ('type' in x && x.type ? [x.type as HeldType] : []));
  const { ids: known, blockTypes } = enumerations(typesOf.flatMap(({ base }) => (isEnumeration(base) ? [base] : [])));
  const port = numbers([...logic.inputs, ...logic.outputs].map((p) => p.id), 'P'), element = numbers(logic.elements.map((e) => e.id), 'E');
  const typed = ({ base, ...more }: HeldType): DataType => ({ ...more, base: isEnumeration(base) ? known.get(base.id)! : word(base) });
  const from = (s: Source) => ('port' in s ? port.get(s.port)! : element.get(s.element)!);
  const asPort = (direction: 'in' | 'out') => (p: LogicPort, i: number): BlockPort => ({
    id: port.get(p.id)!, name: p.name, place: i + 1, direction, type: p.type && typed(p.type),
    from: direction === 'out' ? logic.lines.flatMap((l) => ('port' in l.to && l.to.port === p.id ? [from(l.from)] : []))[0] : undefined,
  });
  const elements = logic.elements.map((e): LogicElement => {
    const own = { ...e } as unknown as LogicElement & { type?: HeldType };
    return {
      ...own, id: element.get(e.id)!, type: own.type && typed(own.type), value: own.value?.map((v) => known.get(v) ?? v), start: own.start && (known.get(own.start) ?? own.start),
      from: Object.fromEntries(logic.lines.flatMap((l) => ('element' in l.to && l.to.element === e.id ? [[String(l.to.at), from(l.from)]] : []))),
    };
  });
  return { ...program({ id: INSIDE, name: 'inside', kind: 'logic', parent: ROOT, ports: [...logic.inputs.map(asPort('in')), ...logic.outputs.map(asPort('out'))], logic: { elements } }, blockTypes, dt), ids: port };
}
