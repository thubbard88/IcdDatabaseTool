/**
 * Which names can stand in a generated header. The one place that decides it:
 * the header generator leaves out what this refuses, the forms ask it before a
 * name is taken, and Checks reports names that came in some other way.
 */

const C_KEYWORDS = ['auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum', 'extern', 'float', 'for', 'goto', 'if', 'inline', 'int', 'long', 'register', 'restrict', 'return', 'short', 'signed', 'sizeof', 'static', 'struct', 'switch', 'typedef', 'union', 'unsigned', 'void', 'volatile', 'while', 'bool', 'true', 'false'];
const CPP_KEYWORDS = ['alignas', 'alignof', 'and', 'asm', 'catch', 'class', 'compl', 'concept', 'constexpr', 'decltype', 'delete', 'explicit', 'export', 'friend', 'mutable', 'namespace', 'new', 'noexcept', 'not', 'nullptr', 'operator', 'or', 'private', 'protected', 'public', 'requires', 'template', 'this', 'throw', 'try', 'typeid', 'typename', 'using', 'virtual', 'xor', 'static_assert', 'thread_local', 'kId'];

/** A value of an enumeration stands behind a prefix in C, but on its own in C++. Everything else stands on its own in both. */
export type NameUse = 'symbol' | 'value';

/** Why the header of one language cannot use a name, or undefined when it can. */
export function refusedName(name: string, cpp: boolean, use: NameUse = 'symbol'): string | undefined {
  if (!name) return 'it is blank';
  if (!/^[A-Za-z0-9_]+$/.test(name)) return 'it may only hold the letters A to Z, digits and underscores';
  if (use === 'value' && !cpp) return undefined;
  if (/^[0-9]/.test(name)) return 'it starts with a digit';
  if (C_KEYWORDS.includes(name)) return 'it is a reserved word in C';
  if (cpp && CPP_KEYWORDS.includes(name)) return 'it is a reserved word in the C++ header';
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
  const plain = name.trim().replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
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
