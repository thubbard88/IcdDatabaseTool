/**
 * Which names can stand in a generated header. The one place that decides it:
 * the header generator leaves out what this refuses, the forms ask it before a
 * name is taken, and Checks reports names that came in some other way.
 */

/** Keywords of C11 and those C23 adds, so that a header does not stop compiling with a newer compiler. */
const C_KEYWORDS = new Set(`
  auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while
  _Alignas _Alignof _Atomic _Bool _Complex _Generic _Imaginary _Noreturn _Static_assert _Thread_local
  alignas alignof bool constexpr false nullptr static_assert thread_local true typeof typeof_unqual _BitInt _Decimal128 _Decimal32 _Decimal64
`.trim().split(/\s+/));
/** Keywords of C++ up to C++26, the operators that are spelled as words, and the constant the header puts in every struct. */
const CPP_KEYWORDS = new Set(`
  asm auto bool break case catch char char8_t char16_t char32_t class concept const consteval constexpr constinit const_cast continue contract_assert co_await co_return co_yield decltype default delete do double dynamic_cast
  else enum explicit export extern false float for friend goto if inline int long mutable namespace new noexcept nullptr operator private protected public register reinterpret_cast requires return
  short signed sizeof static static_assert static_cast struct switch template this thread_local throw true try typedef typeid typename union unsigned using virtual void volatile wchar_t while alignas alignof
  and and_eq bitand bitor compl not not_eq or or_eq xor xor_eq
  kId
`.trim().split(/\s+/));

/**
 * A value of an enumeration stands behind a prefix in C, but on its own in C++. What a bus name becomes is a namespace
 * in C++, and the prefix of every name in C. Everything else stands on its own in both.
 */
export type NameUse = 'symbol' | 'value' | 'namespace' | 'prefix';

/** Why the header of one language cannot use a name, or undefined when it can. */
export function refusedName(name: string, cpp: boolean, use: NameUse = 'symbol'): string | undefined {
  if (!name) return 'it is blank';
  if (!/^[A-Za-z0-9_]+$/.test(name)) return 'it may only hold the letters A to Z, digits and underscores';
  if (use === 'value' && !cpp) return undefined;
  if (/^[0-9]/.test(name)) return 'it starts with a digit';
  if (use === 'prefix') return undefined;
  if (use === 'namespace') {
    if (name === 'std') return 'it hides the C++ library';
    // Compilers take typeof as a word of their own unless told not to. A word that only C reserves is free here.
    return CPP_KEYWORDS.has(name) || name === 'typeof' ? 'it is a reserved word in C++' : undefined;
  }
  if (C_KEYWORDS.has(name)) return 'it is a reserved word in C';
  if (cpp && CPP_KEYWORDS.has(name)) return 'it is a reserved word in the C++ header';
  return undefined;
}

export interface NameFault {
  why: string;
  /** The C header can use it. */
  cppOnly: boolean;
}

/** What is wrong with a name in either language. */
export function nameFault(name: string, use: NameUse = 'symbol'): NameFault | undefined {
  const c = refusedName(name, false, use);
  const why = c ?? refusedName(name, true, use);
  return why === undefined ? undefined : { why, cppOnly: c === undefined };
}

/** A name close to this one that can be used. Only ever offered, never put in its place. */
export function usableName(name: string): string | undefined {
  const plain = name.trim().replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|(?<!_)_+$/g, '');
  if (!plain) return undefined;
  if (/^[0-9]/.test(plain)) return `N${plain}`;
  return nameFault(plain) ? `${plain}_` : plain;
}

export const faultText = (name: string, f: NameFault) => `${name || '(blank)'} cannot be used as a name in ${f.cppOnly ? 'C++ code' : 'code'}: ${f.why}.`;

/** What to say at the field where the name is typed, or undefined when it can be used. */
export function nameAdvice(name: string, use: NameUse = 'symbol'): string | undefined {
  const fault = nameFault(name, use);
  if (!fault) return undefined;
  const other = usableName(name);
  return faultText(name, fault) + (other ? ` Try ${other}.` : '');
}
