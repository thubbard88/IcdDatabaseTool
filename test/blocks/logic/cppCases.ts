import { caseType } from '../../../src/core/blocks/logic/cases';
import { CPP_TYPES, cppType } from '../../../src/core/blocks/logic/cpp';
import type { At, Control } from '../../../src/core/blocks/logic/definition';
import { ELEMENTS, type ElementOptions } from '../../../src/core/blocks/logic/elements';
import { logicFaults, prepare } from '../../../src/core/blocks/logic/rules';
import type { BaseType, DataType, Enumeration, LogicElement, NumberType, Scalar } from '../../../src/core/blocks/logic/types';
import { carried, holds, isEnumeration, isFloat, isInteger, isNumberType, typeName } from '../../../src/core/blocks/logic/values';
import { atPlace, rowsOf } from './logicTrace';
import { type AnyDefinition, optionsOf, same as equal } from './ofCase';

/**
 * What scripts/logicCpp.mjs compares: the C++ of each element with its cases, which are worked out by hand, and with the
 * evaluator for limits and random values. All comes from the cases in the definitions, so a new element is compared without
 * a word here. Each is tried with every type that it takes.
 */
export interface CppCase {
  kind: string;
  /** What is tried, for a message. */
  title: string;
  /** What has to come out was worked out by hand. If not, it comes from the evaluator. */
  byHand: boolean;
  types: BaseType[];
  gives: BaseType;
  /** The C++ function, which goes through all rows. */
  code(name: string): string;
  /** What goes in, row by row, and what has to come out. */
  rows(): Rows;
}
interface Rows { in: Scalar[][]; out: Scalar[] }

const NUMBERS = Object.keys(CPP_TYPES).filter((t) => t !== 'boolean') as NumberType[];

/** The same numbers on every run. */
export function random(seed: number) {
  let s = seed;
  return (below: number) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % below; };
}
type Random = ReturnType<typeof random>;

const bitsOf = (type: string) => Number(type.replace(/\D/g, ''));
const asInteger = (type: string, n: bigint): Scalar => { const held = type.startsWith('u') ? BigInt.asUintN(bitsOf(type), n) : BigInt.asIntN(bitsOf(type), n); return bitsOf(type) === 64 ? held : Number(held); };

/** The values at which something can go wrong. */
export function limits(given: BaseType): Scalar[] {
  const type = carried(given);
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
export function any(given: BaseType, next: Random): Scalar {
  // Mostly a value that has a name, and sometimes a number that hand code has put there.
  if (isEnumeration(given) && next(4)) return asInteger(given.base, BigInt(given.values[next(given.values.length)].number));
  const type = carried(given);
  if (type === 'boolean') return next(2) === 1;
  for (let i = 0; i < 4; i++) word.setUint16(i * 2, next(65536));
  if (type === 'float64') return next(2) ? word.getFloat64(0) : (next(2_000_001) - 1_000_000) / 1000;
  if (type === 'float32') return next(2) ? word.getFloat32(0) : Math.fround((next(2_000_001) - 1_000_000) / 1000);
  return asInteger(type, word.getBigUint64(0));
}

/** All limits with each other, or as many of them as fit, and then random ones. */
function rowsFor(types: readonly BaseType[], next: Random): Scalar[][] {
  const near = types.map(limits), all = near.reduce((n, l) => n * l.length, 1);
  const crossed = Array.from({ length: Math.min(all, 1200) }, (_, i) => { let rest = all > 1200 ? next(all) : i; return near.map((l) => { const v = l[rest % l.length]; rest = Math.floor(rest / l.length); return v; }); });
  return types.length ? [...crossed, ...Array.from({ length: 300 }, () => types.map((t) => any(t, next)))] : [[]];
}

/** A series in which each value often stays for some steps, so that a time is reached. It begins with the first or the last limit, for a boolean false or true. */
function series(types: readonly BaseType[], next: Random, begin: 0 | -1): Scalar[][] {
  const now = types.map((t) => limits(t).at(begin)!);
  return Array.from({ length: 1500 }, (_, row) => types.map((t, i) => { if (row > 0 && next(5) === 0) now[i] = next(2) ? limits(t)[next(limits(t).length)] : any(t, next); return now[i]; }));
}

const names = (types: readonly BaseType[]) => types.map((_, i) => `v${i + 1}`);
const reads = (types: readonly BaseType[]) => types.map((t, i) => `    const ${cppType(t)} v${i + 1} = get<${cppType(t)}>(in[row * ${types.length} + ${i}]);`);

/** For a message: short, and with every value as it is. */
const shownOptions = ({ kind: _, ...options }: ElementOptions) => JSON.stringify(options, (_key, v) => (typeof v === 'object' && v !== null && 'id' in v ? (v as Enumeration).name : v));

interface How { same?: boolean; begin?: 0 | -1; says?: string; rows?: Rows }

function caseOf(d: AnyDefinition, at: At<ElementOptions>, gives: BaseType, { same = false, begin = 0, says, rows: byHand }: How): CppCase {
  const { types } = at, { cpp, memory } = d;
  const from = byHand ? `, its case "${says}"` : memory ? `, begins with ${types.map((t) => String(limits(t).at(begin))).join(', ')}` : '';
  const title = `${d.kind} ${shownOptions(at.options)}${at.place ? ` at place ${at.place + 1}` : ''} of (${types.map(typeName).join(', ')})${same ? ', all ports the same' : ''}${memory ? ` at ${at.dt} s` : ''}${from}`;
  // A compiler warns when one integer is compared with itself. Then each port gets a name of its own, as the generator (#449) has to do.
  const copied = same && (isInteger(types[0]) || isEnumeration(types[0]));
  const v = same && !copied ? types.map(() => 'v1') : names(types);
  const open = (name: string) => `static void ${name}(${types.length ? '' : '[[maybe_unused]] '}const std::uint64_t* in, std::size_t rows, std::uint64_t* out) {`;
  const loop = ['  for (std::size_t row = 0; row < rows; ++row) {', ...(same ? reads(types.slice(0, 1)).map((l) => l.replace('* 1 ', `* ${types.length} `)) : reads(types)), ...(copied ? types.slice(1).map((t, i) => `    const ${cppType(t)} v${i + 2} = v1;`) : [])];
  const code = (name: string) => {
    if ('expression' in cpp) {
      // Without const: in the static_assert below, GCC sees through it and warns of v1 >= 0 in an unsigned type. In the line after it, it does not.
      const own = cpp.own?.(at), text = cpp.expression(v, at, 'own');
      // The expression has to have just the type of the result, so that it can go on into the next one.
      return [open(name), ...loop, ...(own === undefined ? [] : [`    ${cppType(types[0])} own = ${own};`]), `    static_assert(std::is_same<std::decay_t<decltype(${text})>, ${cppType(gives)}>::value, "type");`, `    const ${cppType(gives)} result = ${text};`, '    out[row] = put(result);', '  }', '}'].join('\n');
    }
    const field = (n: string) => `m_${n}`;
    return [
      open(name), ...cpp.fields(at).map((f) => `  ${f.type} ${field(f.name)} = ${f.start};`), ...loop, `    ${cppType(gives)} result{};`,
      ...[...cpp.lines(cpp.after ? [] : v, 'result', field, at), ...(cpp.after?.(v, field, at) ?? [])].map((l) => `    ${l}`),
      '    out[row] = put(result);', '  }', '}',
    ].join('\n');
  };
  const rows = () => {
    if (byHand) return byHand;
    const next = random(title.length + types.length * 7);
    const given = (memory ? series(types, next, begin) : rowsFor(types, next)).map((r) => (same ? r.map(() => r[0]) : r));
    let held = memory?.start(at.options, at.dt);
    return { in: given, out: given.map((r) => { const y = d.evaluate(memory?.delayed ? [] : r, at, held); if (memory) held = memory.next(r, at, held); return y; }) };
  };
  return { kind: d.kind, title, byHand: !!byHand, types: [...types], gives, code, rows };
}

/** What an element takes and gives: the types of its values for one place, and that of the result. Nothing when the rules refuse it. */
function shapesFor(d: AnyDefinition, options: ElementOptions, fed: readonly DataType[]): { types: BaseType[]; gives: DataType } | undefined {
  const inputs = fed.map((type, i) => ({ id: `p${i}`, name: `p${i}`, type }));
  const logic = { inputs, outputs: [], elements: [{ id: 'e', ...options } as LogicElement], lines: inputs.map((p, i) => ({ id: p.id, from: { port: p.id }, to: { element: 'e', at: i + 1 } })) };
  if (logicFaults(logic, 0.5).length) return undefined;
  const together = d.gathers && fed.length === 1;
  return { types: together ? Array.from({ length: fed[0].length ?? 1 }, () => fed[0].base) : fed.map((s) => s.base), gives: prepare(logic).shapes.get('e')! };
}

/** The rows of a case at one place. */
function rowsAt(d: AnyDefinition, c: AnyDefinition['cases'][number], place: number): Rows {
  const rows = rowsOf(c), together = d.gathers && c.in.length === 1;
  return { in: rows.map((r) => (together && Array.isArray(r.in[0]) ? [...r.in[0] as readonly Scalar[]] : r.in.map((v) => atPlace(v, place)))), out: rows.map((r) => atPlace(r.out, place)) };
}

const isWrittenIn = (v: unknown): v is string | readonly string[] => typeof v === 'string' || Array.isArray(v);
/** A value as a person writes it into an element. Nothing for one that cannot be written. */
function asText(type: BaseType, v: Scalar): string | undefined {
  if (isEnumeration(type)) return type.values.find((x) => x.number === String(v))?.id;
  return typeof v === 'number' && !Number.isFinite(v) ? undefined : Object.is(v, -0) ? '-0' : String(v);
}
/** The options of a case, and the same with every other type of number, and with the limits of the type as each written value. An option that is text, and no choice from a list, is a written value. */
export function* variants(d: AnyDefinition, options: ElementOptions, fed: readonly DataType[]): Generator<[ElementOptions, DataType[]]> {
  const own = (options as { type?: DataType }).type, controls = d.controls as Record<string, Control | undefined>;
  const numbers = [...(own ? [own] : []), ...fed].filter((t) => isNumberType(t.base));
  for (const base of numbers.length ? NUMBERS : [undefined]) {
    const as = (t: DataType): DataType => (base && isNumberType(t.base) ? { ...t, base } : t);
    const typed = { ...options, ...(own && { type: as(own) }) } as ElementOptions, feeds = fed.map(as);
    yield [typed, feeds];
    const type = (own ? as(own) : feeds[0])?.base;
    for (const field of Object.keys(typed)) {
      const now = (typed as Record<string, unknown>)[field];
      if (field === 'kind' || type === undefined || !isWrittenIn(now) || controls[field]?.choices) continue;
      for (const v of limits(type)) { const text = asText(type, v); if (text !== undefined) yield [{ ...typed, [field]: Array.isArray(now) ? [text] : text } as ElementOptions, feeds]; }
    }
  }
}

export function cases(): CppCase[] {
  // By what is tried, and not by the C++: when that forgets an option, two cases have the same C++, and one of them is wrong.
  const found = new Map<string, CppCase>();
  const keep = (c: CppCase) => { if (!found.has(c.title)) found.set(c.title, c); };
  for (const d of ELEMENTS as readonly AnyDefinition[]) {
    const add = (options: ElementOptions, fed: DataType[]) => {
      const shapes = shapesFor(d, options, fed);
      if (!shapes) return;
      const { types, gives } = shapes;
      // Written values can differ from place to place.
      const places = Object.values(options).some((v) => Array.isArray(v) && v.length > 1) ? gives.length ?? 1 : 1;
      for (let place = 0; place < places; place++) for (const dt of d.time ? [0.5, 0.3] : [0.5]) {
        const at = { options, types, place, dt };
        // Two lines from one source are a normal thing to draw: a != a finds a NaN.
        const twice = types.length > 1 && !d.memory && types.every((t) => t === types[0]);
        for (const same of twice ? [false, true] : [false]) for (const begin of d.memory ? [0, -1] as const : [0] as const) keep(caseOf(d, at, gives.base, { same, begin }));
      }
    };
    for (const c of d.cases) {
      const options = optionsOf(d, c), fed = c.in.map(caseType), shapes = shapesFor(d, options, fed);
      if (!shapes) throw new Error(`The case "${c.says}" of ${d.kind} is refused by the rules.`);
      for (let place = 0; place < (shapes.gives.length ?? 1); place++) keep(caseOf(d, { options, types: shapes.types, place, dt: c.dt ?? 1 }, shapes.gives.base, { says: c.says, rows: rowsAt(d, c, place) }));
      for (const [o, f] of variants(d, options, fed)) add(o, f);
    }
    if (d.ports === 'inputs') for (const inputs of [1, 2, 3, 8]) add({ kind: d.kind, inputs } as ElementOptions, Array.from({ length: inputs }, () => ({ base: 'boolean' })));
  }
  return [...found.values()];
}

/** The enumerations that the cases use, as the generated types.hpp has them. */
function enumerations(all: readonly CppCase[]): string {
  const used = new Map(all.flatMap((c) => [...c.types, c.gives]).filter(isEnumeration).map((e) => [e.id, e]));
  return [...used.values()].map((e) => `namespace types { enum class ${e.name} : ${CPP_TYPES[e.base]} { ${e.values.map((v) => `${v.name} = ${v.number}`).join(', ')} }; }`).join('\n');
}

/** A value as 64 bits, the way the program reads and writes it. */
export function toBits(given: BaseType, v: Scalar): bigint {
  const type = carried(given);
  if (type === 'float64') { word.setFloat64(0, v as number); return word.getBigUint64(0); }
  if (type === 'float32') { word.setFloat32(0, v as number); return BigInt(word.getUint32(0)); }
  return BigInt.asUintN(64, BigInt(v));
}
function fromBits(given: BaseType, n: bigint): Scalar {
  const type = carried(given);
  if (type === 'boolean') return n !== 0n;
  if (type === 'float64') { word.setBigUint64(0, n); return word.getFloat64(0); }
  if (type === 'float32') { word.setUint32(0, Number(n)); return word.getFloat32(0); }
  return asInteger(type, n);
}

export const HEAD = `#include <cmath>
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
  const source = `${HEAD}${enumerations(all)}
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
      const wrong = rows[i].out.findIndex((v, r) => !holds(c.gives, v) || !equal(v, got[r]));
      return wrong < 0 ? [] : [`${c.title}\n  row ${wrong + 1}, (${rows[i].in[wrong].join(', ')}): ${c.byHand ? 'worked out by hand is' : 'the evaluator gives'} ${rows[i].out[wrong]}, the C++ gives ${got[wrong]}`];
    });
  };
  return { source, input, check, cases: all.length, byHand: all.filter((c) => c.byHand).length, rows: count, kinds: new Set(all.map((c) => c.kind)).size, elements: ELEMENTS.length };
}
