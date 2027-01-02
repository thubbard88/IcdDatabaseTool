import { logicCode } from '../../../src/core/blocks/generate/logic';
import { typesHeader } from '../../../src/core/blocks/generate/types';
import { MODE } from '../../../src/core/blocks/logic/cases';
import { startLogic, stepLogic } from '../../../src/core/blocks/logic/evaluate';
import { logicOf } from '../../../src/core/blocks/logic/record';
import type { DataType, Logic, Scalar, Source, Value } from '../../../src/core/blocks/logic/types';
import { isEnumeration } from '../../../src/core/blocks/logic/values';
import { stepTimeOf } from '../../../src/core/blocks/order';
import type { BlockPort, BlockType, DataType as StoredType, LogicElement as StoredElement, Project, SoftwareBlock } from '../../../src/core/model/types';
import { HEAD, toBits } from '../logic/cppCases';
import { DIAGRAMS } from '../logic/diagrams';
import { blockId, program } from './programs';

/**
 * Logic diagrams as records of a project, their generated files, and a C++ program that runs them. The expected results come
 * from the evaluator, on the same records, or from a trace.
 */

const SOURCE = 'baseline B1, revision r1, checksum abc';

const STORED: Record<string, string> = { boolean: 'bool', float32: 'float', float64: 'double' };
export const stored = ({ base, length, unit }: DataType): StoredType => ({
  base: isEnumeration(base) ? base.id : STORED[base] ?? base, ...(length === undefined ? {} : { length }), ...(unit === undefined ? {} : { unit }),
});
const ENUM: BlockType = { id: MODE.id, name: MODE.name, kind: 'enum', base: MODE.base, values: MODE.values.map((v, i) => ({ ...v, place: i + 1 })) };

/** A diagram as a root block. The names of its elements and out ports in the diagram are names in the record. */
export function blockOf(n: number, name: string, logic: Logic, dt: number): SoftwareBlock {
  const ports = [...logic.inputs.map((x) => ({ x, direction: 'in' as const })), ...logic.outputs.map((x) => ({ x, direction: 'out' as const }))];
  const portId = new Map(ports.map(({ x }, i) => [x.id, `${blockId(n)}-P${100000 + i}`]));
  // An ID that ends like one of a record keeps its number, and so its place in the order.
  const elementId = new Map(logic.elements.map((e, i) => [e.id, `${blockId(n)}-${/^E\d{6}$/.test(e.id) ? e.id : `E${100000 + i}`}`]));
  const from = (s: Source) => ('port' in s ? portId.get(s.port)! : elementId.get(s.element)!);
  const end = (to: string) => logic.lines.find((l) => 'port' in l.to && l.to.port === to);
  return {
    id: blockId(n), name, kind: 'logic', rateHz: 1 / dt,
    ports: ports.map(({ x, direction }, i): BlockPort => {
      const line = direction === 'out' ? end(x.id) : undefined;
      return { id: portId.get(x.id)!, name: x.name, place: i + 1, direction, ...(x.type && { type: stored(x.type) }), ...(line && { from: from(line.from) }) };
    }),
    logic: {
      elements: logic.elements.map(({ id, name: own, ...options }) => {
        const fed = logic.lines.flatMap((l) => ('element' in l.to && l.to.element === id ? [[String(l.to.at), from(l.from)]] : []));
        const type = (options as { type?: DataType }).type;
        return { id: elementId.get(id)!, name: own ?? id, ...options, ...(type && { type: stored(type) }), ...(fed.length && { from: Object.fromEntries(fed) }) } as StoredElement;
      }),
    },
  };
}

export interface Item { name: string; logic: Logic; dt: number }
export const projectOf = (items: readonly Item[]): Project => program(items.map((x, i) => blockOf(i + 1, x.name, x.logic, x.dt)), [ENUM]);

/** types.hpp, and the header and code of each block. */
export function filesOfBlocks(p: Project, ids: readonly string[]): Record<string, string> {
  const files: Record<string, string> = { 'icd_blocks/types.hpp': typesHeader(p, ids, SOURCE).text };
  for (const id of ids) {
    const made = logicCode(p, id, SOURCE);
    if ('leftOut' in made) throw new Error(made.leftOut);
    const name = p.blocks!.find((b) => b.id === id)!.name;
    files[`icd_blocks/${name}.hpp`] = made.header;
    files[`icd_blocks/${name}.cpp`] = made.code;
  }
  return files;
}

/** Rows of one diagram: the values of the in ports and of the out ports, by the name of the port. */
export interface Row { in: Record<string, Value>; out: Record<string, Value> }

/** What the evaluator gives for these values, step by step, on the records of the block. */
export function evaluate(p: Project, n: number, inputs: readonly Record<string, Value>[]): Row[] {
  const logic = logicOf(p, blockId(n)), dt = stepTimeOf(p, blockId(n))!;
  const idOf = new Map([...logic.inputs, ...logic.outputs].map((x) => [x.name, x.id]));
  let memory = startLogic(logic, dt);
  return inputs.map((row) => {
    const now = stepLogic(logic, memory, Object.fromEntries(Object.entries(row).map(([name, v]) => [idOf.get(name)!, v])), dt);
    memory = now.memory;
    return { in: row, out: Object.fromEntries(logic.outputs.map((x) => [x.name, now.outputs[x.id]])) };
  });
}

const size = (lists: readonly { length: number }[]) => lists.reduce((n, x) => n + x.length, 0);
const listOf = (v: Value): readonly Scalar[] => (Array.isArray(v) ? v : [v as Scalar]);

/** A diagram and what it has to give. The first `restart` rows run without init(), on a block as it is after its construction. Then init() is called, and all rows are run from the start. */
export interface Run { rows: Row[]; restart: number }

/** The C++ that reads the in ports of all runs from a file, and writes the out ports to another. */
export function mainOf(p: Project, runs: readonly Run[]) {
  // Typed lists, as random diagrams with vectors of 64 give millions of values.
  const inputs: BigUint64Array[] = [], wants: Uint8Array[] = [];
  /** Where each value of `want` stands, for a message. */
  const names: ((at: number) => string)[] = [];
  const functions = runs.map(({ rows, restart }, i) => {
    const block = p.blocks!.find((b) => b.id === blockId(i + 1))!;
    const logic = logicOf(p, block.id);
    const ports = (list: Logic['inputs']) => list.map((x) => ({ name: x.name, type: x.type!, count: x.type!.length ?? 1 }));
    const ins = ports(logic.inputs), outs = ports(logic.outputs);
    const done = [...rows.slice(0, restart), ...rows];
    const wide = (list: typeof ins) => list.reduce((n, x) => n + x.count, 0);
    const input = new BigUint64Array(done.length * wide(ins)), want = new Uint8Array(done.length * wide(outs));
    let [a, b] = [0, 0];
    for (const row of done) {
      for (const port of ins) for (const v of listOf(row.in[port.name])) input[a++] = toBits(port.type.base, v);
      for (const port of outs) for (const value of listOf(row.out[port.name])) want[b++] = value ? 1 : 0;
    }
    inputs.push(input);
    wants.push(want);
    const slots = outs.flatMap((x) => Array.from({ length: x.count }, (_, k) => `${x.name}[${k}]`));
    names.push((at) => { const k = Math.floor(at / slots.length); return `${block.name}, step ${k + 1}${restart && k >= restart ? ' (with the rows after init)' : ''}, ${slots[at % slots.length]}`; });
    const cpp = (t: DataType) => (isEnumeration(t.base) ? `icd_blocks::types::${t.base.name}` : stored(t).base.replace(/^u?int\d+$/, 'std::$&_t'));
    const decl = (t: DataType) => (t.length === undefined ? cpp(t) : `std::array<${cpp(t)}, ${t.length}>`);
    const read = ins.map((x, n) => (x.type.length === undefined
      ? `    const ${decl(x.type)} a${n} = get<${cpp(x.type)}>(*in++);`
      : `    ${decl(x.type)} a${n}{};\n    for (auto& x : a${n}) { x = get<${cpp(x.type)}>(*in++); }`));
    const write = outs.map((x, n) => (x.type.length === undefined ? `    *out++ = put(b${n});` : `    for (const bool x : b${n}) { *out++ = put(x); }`));
    return [
      `static void run_${i}(const std::uint64_t*& in, std::uint64_t*& out) {`,
      `  icd_blocks::${block.name}::Block block;`,
      ...(restart ? [] : ['  block.init();']),
      `  for (std::size_t row = 0; row < ${restart + rows.length}U; ++row) {`,
      ...(restart ? [`    if (row == ${restart}U) { block.init(); }`] : []),
      ...read,
      ...outs.map((x, n) => `    ${decl(x.type)} b${n}{};`),
      `    block.step({${ins.map((_, n) => `a${n}`).join(', ')}}, {${outs.map((_, n) => `b${n}`).join(', ')}});`,
      ...write,
      '  }',
      '}',
    ].join('\n');
  });
  const source = `${p.blocks!.map((b) => `#include "icd_blocks/${b.name}.cpp"`).join('\n')}
${HEAD}
${functions.join('\n\n')}

int main(int argc, char** argv) {
  if (argc != 3) { return 2; }
  std::FILE* from = std::fopen(argv[1], "rb");
  std::FILE* to = std::fopen(argv[2], "wb");
  if (from == nullptr || to == nullptr) { return 2; }
  std::vector<std::uint64_t> in(${size(inputs)}U), out(${size(wants)}U);
  if (std::fread(in.data(), sizeof(std::uint64_t), in.size(), from) != in.size()) { return 3; }
  const std::uint64_t* a = in.data();
  std::uint64_t* b = out.data();
${runs.map((_, i) => `  run_${i}(a, b);`).join('\n')}
  if (std::fwrite(out.data(), sizeof(std::uint64_t), out.size(), to) != out.size()) { return 3; }
  return std::fclose(from) == 0 && std::fclose(to) == 0 ? 0 : 3;
}
`;
  const input = new BigUint64Array(size(inputs));
  inputs.reduce((at, x) => { input.set(x, at); return at + x.length; }, 0);
  /** The first places where the program differs from what is expected. */
  const check = (output: BigUint64Array): string[] => {
    if (output.length !== size(wants)) return [`The program wrote ${output.length} values, and not ${size(wants)}.`];
    const wrong: string[] = [];
    let at = 0;
    for (const [i, want] of wants.entries()) for (let k = 0; k < want.length && wrong.length < 20; k++, at++) {
      if (output[at] !== BigInt(want[k])) wrong.push(`${names[i](k)}: ${want[k] === 1} is expected.`);
    }
    return wrong;
  };
  return { source, input, check, values: size(wants) };
}

/** The diagrams of the traces, with the time of a step of each trace. */
export const traceItems = (dtOf: (name: string) => number): Item[] => Object.entries(DIAGRAMS).map(([name, logic]) => ({ name: name.replaceAll('-', '_'), logic, dt: dtOf(name) }));

/** The program of these diagrams, run on the rows that `runs` gives. */
export function programOf(items: readonly Item[], runs: (p: Project) => Run[]) {
  const p = projectOf(items);
  return { files: filesOfBlocks(p, items.map((_, i) => blockId(i + 1))), made: mainOf(p, runs(p)) };
}
