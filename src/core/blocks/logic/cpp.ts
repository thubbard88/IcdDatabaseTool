import type { BaseType, IntegerType, Scalar, ValueType } from './basics';
import { isEnumeration, isInteger, written } from './values';

/** What the translations of the elements to C++17 share (#448). They need <cstdint> and <cmath>. */

export const CPP_TYPES: Record<ValueType, string> = {
  boolean: 'bool', float32: 'float', float64: 'double',
  int8: 'std::int8_t', int16: 'std::int16_t', int32: 'std::int32_t', int64: 'std::int64_t',
  uint8: 'std::uint8_t', uint16: 'std::uint16_t', uint32: 'std::uint32_t', uint64: 'std::uint64_t',
};

/** The name of a type in C++. An enumeration is known to all generated code under this name. */
export const cppType = (type: BaseType): string => (isEnumeration(type) ? `types::${type.name}` : CPP_TYPES[type]);

/** A value that the type holds, written so that C++ reads exactly this value, in exactly this type. */
export function literal(type: BaseType, value: Scalar): string {
  if (isEnumeration(type)) return `${cppType(type)}::${type.values.find((v) => written(type.base, v.number) === value)!.name}`;
  if (type === 'boolean') return String(value);
  if (isInteger(type)) {
    // C++ reads a minus as an operation on the number after it, and no signed type holds the size of the smallest int64.
    const text = value === -(2n ** 63n) ? '-9223372036854775807 - 1' : `${value}${type.startsWith('u') ? 'U' : ''}`;
    return `static_cast<${CPP_TYPES[type]}>(${text})`;
  }
  // The shortest text that gives the same number again. A float32 was rounded before, so it is read back as it is.
  const digits = Object.is(value, -0) ? '-0' : String(value);
  const text = `${/[.e]/.test(digits) ? digits : `${digits}.0`}${type === 'float32' ? 'F' : ''}`;
  return text.startsWith('-') ? `(${text})` : text;
}

/**
 * Arithmetic on integers that wraps around. In C++ an overflow of a signed type is undefined behaviour, and a type smaller
 * than int is computed as int: 65535 * 65535 in uint16_t overflows there too. So it is computed in an unsigned type of 32
 * or 64 bits, which wraps by rule. The way back to a smaller or a signed type keeps the low bits. From C++20 on that is a
 * rule, and in C++17 the compiler says so: GCC, Clang and MSVC do.
 */
export function wrapping(type: IntegerType, v: readonly string[], of: (...wide: string[]) => string): string {
  const wide = type.endsWith('64') ? 'std::uint64_t' : 'std::uint32_t';
  return `static_cast<${CPP_TYPES[type]}>(${of(...v.map((x) => `static_cast<${wide}>(${x})`))})`;
}

/** An operation that C++ writes between its two values. */
export const between = (sign: '+' | '-' | '*') => (a: string, b: string, type: BaseType): string =>
  (isInteger(type) ? wrapping(type, [a, b], (x, y) => `${x} ${sign} ${y}`) : `(${a} ${sign} ${b})`);

/** The smaller or the larger of two values. A NaN wins over every number, which std::min and std::fmin do not promise. */
export const oneOf = (sign: '<' | '>') => (a: string, b: string, type: BaseType): string =>
  (isInteger(type) ? `(${a} ${sign} ${b} ? ${a} : ${b})` : `(${a} ${sign} ${b} || std::isnan(${a}) ? ${a} : ${b})`);

/**
 * How generated code compares two values, for logic and charts. What C++ gives for a NaN is what compareNan in values.ts
 * says: only != is true. Another answer is changed here and there.
 */
export const compareCpp = (op: string, a: string, b: string): string => `(${a} ${op} ${b})`;

/**
 * Lines for each generated .cpp file, after its includes, so that it computes the same numbers as the diagram. A product
 * and a sum must not become one operation: GCC does that on ARM unless it is told not to. Clang with -ffp-contract=fast
 * ignores every line in a file, so the build has to pass -ffp-contract=off, as BUILD.bazel does.
 * (a + b) - b must not become a: GCC tells by a macro that it may do that, and clang tells nothing but follows the pragma.
 */
export const EXACT_CPP: readonly string[] = [
  '// Same numbers as the diagram. No -ffast-math, and no flag that is a part of it: not every one is found below.',
  '// Build with -ffp-contract=off: the pragmas ask for it too, but clang ignores them with -ffp-contract=fast.',
  '#include <cfloat>',
  '#if defined(__FAST_MATH__) || (defined(__FINITE_MATH_ONLY__) && __FINITE_MATH_ONLY__)',
  '#error "Build this file without -ffast-math and -ffinite-math-only."',
  '#endif',
  '#if defined(__ASSOCIATIVE_MATH__)',
  '#error "Build this file without -funsafe-math-optimizations and -fassociative-math."',
  '#endif',
  '#if defined(__clang__)',
  '#pragma clang fp contract(off) reassociate(off)',
  '#elif defined(__GNUC__)',
  '#pragma GCC optimize("fp-contract=off")',
  '#endif',
  'static_assert(FLT_EVAL_METHOD == 0, "float and double have to be computed in their own size");',
];
