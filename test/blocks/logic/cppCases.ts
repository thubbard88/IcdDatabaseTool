import { CPP_TYPES } from '../../../src/core/blocks/logic/cpp';
import type { At, Definition } from '../../../src/core/blocks/logic/definition';
import { definitionOf, ELEMENTS, type ElementOptions } from '../../../src/core/blocks/logic/elements';
import { logicProblems, prepare } from '../../../src/core/blocks/logic/rules';
import type { NumberType, Scalar, Shape, Source, ValueType } from '../../../src/core/blocks/logic/types';
import { holds, isFloat, isInteger } from '../../../src/core/blocks/logic/values';
import { DIAGRAMS } from './diagrams';

/**
 * What scripts/logicCpp.mjs compares: the C++ of each element with the evaluator. The elements come from the diagrams of
 * the traces, so a new element is compared as soon as it has a trace. Each is tried with every type that it takes.
 */
export interface CppCase {
  kind: string;
  /** What is tried, for a message. */
  title: string;
  types: ValueType[];
  gives: ValueType;
  /** The C++ function, which goes through all rows. */
  code(name: string): string;
  /** What goes in, row by row, and what has to come out. */
  rows(): { in: Scalar[][]; out: Scalar[] };
}

const NUMBERS = Object.keys(CPP_TYPES).filter((t) => t !== 'boolean') as NumberType[];

/** The same numbers on every run. */
function random(seed: number) {
  let s = seed;
  return (below: number) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % below; };
}
type Random = ReturnType<typeof random>;

const bitsOf = (type: ValueType) => Number(type.replace(/\D/g, ''));
const asInteger = (type: ValueType, n: bigint): Scalar => { const held = type.startsWith('u') ? BigInt.asUintN(bitsOf(type), n) : BigInt.asIntN(bitsOf(type), n); return bitsOf(type) === 64 ? held : Number(held); };

/** The values at which something can go wrong. */
export function limits(type: ValueType): Scalar[] {
  if (type === 'boolean') return [false, true];
  if (isFloat(type)) {
    const [most, least, one] = type === 'float32' ? [(2 - 2 ** -23) * 2 ** 127, 2 ** -149, 1 + 2 ** -23] : [Number.MAX_VALUE, Number.MIN_VALUE, 1 + Number.EPSILON];
    const sizes = [0, 0.1, 0.5, 1, one, 1.5, 3, 16777216, 1e10, most, least, Infinity].map((x) => (type === 'float32' ? Math.fround(x) : x));
    return [...sizes, ...sizes.map((x) => -x), NaN];
  }
  const top = 1n << BigInt(type.startsWith('u') ? bitsOf(type) : bitsOf(type) - 1), bottom = type.startsWith('u') ? 0n : -top;
  return [...new Set([bottom, bottom + 1n, bottom + 5n, 0n, 1n, 2n, 3n, 5n, 100n, top / 2n, top - 2n, top - 1n, -1n, -3n, -100n].map((n) => asInteger(type, n)))];
}

const word = new DataView(new ArrayBuffer(8));
function any(type: ValueType, next: Random): Scalar {
  if (type === 'boolean') return next(2) === 1;
  for (let i = 0; i < 4; i++) word.setUint16(i * 2, next(65536));
  if (type === 'float64') return next(2) ? word.getFloat64(0) : (next(2_000_001) - 1_000_000) / 1000;
  if (type === 'float32') return next(2) ? word.getFloat32(0) : Math.fround((next(2_000_001) - 1_000_000) / 1000);
  return asInteger(type, word.getBigUint64(0));
}

/** All limits with each other, or as many of them as fit, and then random ones. */
function rowsFor(types: readonly ValueType[], next: Random): Scalar[][] {
  const near = types.map(limits), all = near.reduce((n, l) => n * l.length, 1);
  const crossed = Array.from({ length: Math.min(all, 1200) }, (_, i) => { let rest = all > 1200 ? next(all) : i; return near.map((l) => { const v = l[rest % l.length]; rest = Math.floor(rest / l.length); return v; }); });
  return types.length ? [...crossed, ...Array.from({ length: 300 }, () => types.map((t) => any(t, next)))] : [[]];
}

/** A series in which each value often stays for some steps, so that a time is reached. It begins with the first or the last limit, for a boolean false or true. */
function series(types: readonly ValueType[], next: Random, begin: 0 | -1): Scalar[][] {
  const now = types.map((t) => limits(t).at(begin)!);
  return Array.from({ length: 1500 }, (_, row) => types.map((t, i) => { if (row > 0 && next(5) === 0) now[i] = next(2) ? limits(t)[next(limits(t).length)] : any(t, next); return now[i]; }));
}

const names = (types: readonly ValueType[]) => types.map((_, i) => `v${i + 1}`);
const reads = (types: readonly ValueType[]) => types.map((t, i) => `    const ${CPP_TYPES[t]} v${i + 1} = get<${CPP_TYPES[t]}>(in[row * ${types.length} + ${i}]);`);

function caseOf(d: Definition<ElementOptions>, at: At<ElementOptions>, gives: ValueType, same: boolean, begin: 0 | -1): CppCase {
  const { types } = at, { cpp, memory } = d;
  const title = `${d.kind} ${JSON.stringify(at.options, (_, v) => (typeof v === 'bigint' ? `${v}` : Object.is(v, -0) ? '-0' : v))}${at.place ? ` at place ${at.place + 1}` : ''} of (${types.join(', ')})${same ? ', all ports the same' : ''}${memory ? ` at ${at.dt} s, begins with ${types.map((t) => String(limits(t).at(begin))).join(', ')}` : ''}`;
  // A compiler warns when one integer is compared with itself. Then each port gets a name of its own, as the generator (#449) has to do.
  const copied = same && isInteger(types[0]);
  const v = same && !copied ? types.map(() => 'v1') : names(types);
  const open = (name: string) => `static void ${name}(${types.length ? '' : '[[maybe_unused]] '}const std::uint64_t* in, std::size_t rows, std::uint64_t* out) {`;
  const loop = ['  for (std::size_t row = 0; row < rows; ++row) {', ...(same ? reads(types.slice(0, 1)).map((l) => l.replace('* 1 ', `* ${types.length} `)) : reads(types)), ...(copied ? types.slice(1).map((t, i) => `    const ${CPP_TYPES[t]} v${i + 2} = v1;`) : [])];
  const code = (name: string) => {
    if ('expression' in cpp) {
      const text = cpp.expression(v, at);
      // The expression has to have just the type of the result, so that it can go on into the next one.
      return [open(name), ...loop, `    static_assert(std::is_same<std::decay_t<decltype(${text})>, ${CPP_TYPES[gives]}>::value, "type");`, `    const ${CPP_TYPES[gives]} result = ${text};`, '    out[row] = put(result);', '  }', '}'].join('\n');
    }
    const field = (n: string) => `m_${n}`;
    return [
      open(name), ...cpp.fields(at).map((f) => `  ${f.type} ${field(f.name)} = ${f.start};`), ...loop, `    ${CPP_TYPES[gives]} result{};`,
      ...[...cpp.lines(cpp.after ? [] : v, 'result', field, at), ...(cpp.after?.(v, field, at) ?? [])].map((l) => `    ${l}`),
      '    out[row] = put(result);', '  }', '}',
    ].join('\n');
  };
  const rows = () => {
    const next = random(title.length + types.length * 7);
    const given = (memory ? series(types, next, begin) : rowsFor(types, next)).map((r) => (same ? r.map(() => r[0]) : r));
    let held = memory?.start(at.options, at.dt);
    return { in: given, out: given.map((r) => { const y = d.evaluate(memory?.delayed ? [] : r, at, held); if (memory) held = memory.next(r, at, held); return y; }) };
  };
  return { kind: d.kind, title, types: [...types], gives, code, rows };
}

/** What an element takes and gives: the types of its values for one place, and that of the result. Nothing when the rules refuse it. */
function shapesFor(options: ElementOptions, fed: readonly Shape[]): { types: ValueType[]; gives: ValueType } | undefined {
  const inputs = fed.map((s, i) => ({ id: `p${i}`, name: `p${i}`, ...s }));
  const logic = { inputs, outputs: [], elements: [{ id: 'e', ...options }], lines: inputs.map((p, i) => ({ id: p.id, from: { port: p.id }, to: { element: 'e', at: i + 1 } })) };
  if (logicProblems(logic, 0.5).length) return undefined;
  const together = definitionOf(options)!.gathers && fed.length === 1;
  return { types: together ? Array.from({ length: fed[0].length ?? 1 }, () => fed[0].type) : fed.map((s) => s.type), gives: prepare(logic).shapes.get('e')!.type };
}

/** What the traces do not need: gates with few and many ports, and options at the limits of each type. */
function more(): [ElementOptions, Shape[]][] {
  const gates = ELEMENTS.filter((d) => d.ports === 'inputs').flatMap(({ kind }) => [1, 2, 3, 8].map((inputs): [ElementOptions, Shape[]] => [{ kind, inputs } as ElementOptions, Array.from({ length: inputs }, () => ({ type: 'boolean' }))]));
  return [...gates, ...[...NUMBERS, 'boolean' as const].flatMap((type) => limits(type).filter((v) => typeof v !== 'number' || Number.isFinite(v)).flatMap((value): [ElementOptions, Shape[]][] => [
    [{ kind: 'constant', type, value }, []],
    [{ kind: 'unit-delay', type, start: value }, [{ type }]],
    ...(typeof value === 'boolean' ? [] : [[{ kind: 'multiply', by: value }, [{ type }]] as [ElementOptions, Shape[]]]),
    ...(isFloat(type) && (value as number) > 0 ? (['==', '!='] as const).map((op): [ElementOptions, Shape[]] => [{ kind: 'compare', op, tolerance: value as number }, [{ type }, { type }]]) : []),
  ]))];
}

export function cases(): CppCase[] {
  const drawn = Object.values(DIAGRAMS).flatMap(({ logic }) => {
    const { feeds, shapes } = prepare(logic);
    const shapeOf = (s: Source): Shape => { const { type, length } = 'port' in s ? logic.inputs.find((p) => p.id === s.port)! : shapes.get(s.element)!; return { type, length }; };
    return logic.elements.map(({ id, name: _, ...options }): [ElementOptions, Shape[]] => [options as ElementOptions, feeds.get(id)!.map((s) => shapeOf(s!))]);
  });
  // By what is tried, and not by the C++: when that forgets an option, two cases have the same C++, and one of them is wrong.
  const found = new Map<string, CppCase>();
  const add = (options: ElementOptions, fed: Shape[]) => {
    const shapes = shapesFor(options, fed), d = definitionOf(options)!;
    if (!shapes) return;
    const { types, gives } = shapes, places = d.ports === 0 && 'value' in options && Array.isArray(options.value) ? options.value.length : 1;
    for (let place = 0; place < places; place++) for (const dt of d.time ? [0.5, 0.3] : [0.5]) {
      const at = { options, types, place, dt };
      // Two lines from one source are a normal thing to draw: a != a finds a NaN.
      const twice = types.length > 1 && !d.memory && types.every((t) => t === types[0]);
      for (const same of twice ? [false, true] : [false]) for (const begin of d.memory ? [0, -1] as const : [0] as const) { const c = caseOf(d, at, gives, same, begin); found.set(`${begin} ${c.title}`, c); }
    }
  };
  for (const [options, fed] of [...drawn, ...more()]) {
    add(options, fed);
    // The same with every other type of number.
    if (fed.some((s) => s.type !== 'boolean')) for (const type of NUMBERS) add('type' in options ? { ...options, type } as ElementOptions : options, fed.map((s) => (s.type === 'boolean' ? s : { ...s, type })));
  }
  return [...found.values()];
}

/** A value as 64 bits, the way the program reads and writes it. */
function toBits(type: ValueType, v: Scalar): bigint {
  if (type === 'float64') { word.setFloat64(0, v as number); return word.getBigUint64(0); }
  if (type === 'float32') { word.setFloat32(0, v as number); return BigInt(word.getUint32(0)); }
  return BigInt.asUintN(64, BigInt(v));
}
function fromBits(type: ValueType, n: bigint): Scalar {
  if (type === 'boolean') return n !== 0n;
  if (type === 'float64') { word.setBigUint64(0, n); return word.getFloat64(0); }
  if (type === 'float32') { word.setUint32(0, Number(n)); return word.getFloat32(0); }
  return asInteger(type, n);
}

const HEAD = `#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <type_traits>
#include <vector>

template <class T> T get(std::uint64_t bits) { return static_cast<T>(bits); }
template <> bool get<bool>(std::uint64_t bits) { return bits != 0U; }
template <> double get<double>(std::uint64_t bits) { double v; std::memcpy(&v, &bits, sizeof v); return v; }
template <> float get<float>(std::uint64_t bits) { const std::uint32_t low = static_cast<std::uint32_t>(bits); float v; std::memcpy(&v, &low, sizeof v); return v; }
template <class T> std::uint64_t put(T v) { return static_cast<std::uint64_t>(v); }
template <> std::uint64_t put<double>(double v) { std::uint64_t bits; std::memcpy(&bits, &v, sizeof v); return bits; }
template <> std::uint64_t put<float>(float v) { std::uint32_t bits; std::memcpy(&bits, &v, sizeof v); return bits; }
`;

/** The program, what it reads, and a check of what it writes. */
export function program() {
  const all = cases(), rows = all.map((c) => c.rows());
  const source = `${HEAD}
${all.map((c, i) => `// ${c.title}\n${c.code(`case_${i}`)}`).join('\n\n')}

struct Case { void (*run)(const std::uint64_t*, std::size_t, std::uint64_t*); std::size_t ports; std::size_t rows; };
static const Case CASES[] = {
${all.map((c, i) => `  {case_${i}, ${c.types.length}, ${rows[i].in.length}},`).join('\n')}
};

int main(int argc, char** argv) {
  if (argc != 3) { return 2; }
  std::FILE* from = std::fopen(argv[1], "rb");
  std::FILE* to = std::fopen(argv[2], "wb");
  if (from == nullptr || to == nullptr) { return 2; }
  for (const Case& c : CASES) {
    std::vector<std::uint64_t> in(c.ports * c.rows), out(c.rows);
    if (std::fread(in.data(), sizeof(std::uint64_t), in.size(), from) != in.size()) { return 3; }
    c.run(in.data(), c.rows, out.data());
    if (std::fwrite(out.data(), sizeof(std::uint64_t), out.size(), to) != out.size()) { return 3; }
  }
  return std::fclose(from) == 0 && std::fclose(to) == 0 ? 0 : 3;
}
`;
  const input = BigUint64Array.from(all.flatMap((c, i) => rows[i].in.flatMap((r) => r.map((v, p) => toBits(c.types[p], v)))));
  const count = rows.reduce((n, r) => n + r.in.length, 0);
  /** The cases that differ, each with its first row that does. */
  const check = (output: BigUint64Array): string[] => {
    if (output.length !== count) return [`The program wrote ${output.length} results, and not ${count}.`];
    let at = 0;
    return all.flatMap((c, i) => {
      const got = rows[i].out.map(() => fromBits(c.gives, output[at++]));
      // No element can tell 0 from -0, and all NaN are the same.
      const wrong = rows[i].out.findIndex((v, r) => !holds(c.gives, v) || !(v === got[r] || (Number.isNaN(v) && Number.isNaN(got[r]))));
      return wrong < 0 ? [] : [`${c.title}\n  row ${wrong + 1}, (${rows[i].in[wrong].join(', ')}): the evaluator gives ${rows[i].out[wrong]}, the C++ gives ${got[wrong]}`];
    });
  };
  return { source, input, check, cases: all.length, rows: count, kinds: new Set(all.map((c) => c.kind)).size, elements: ELEMENTS.length };
}
