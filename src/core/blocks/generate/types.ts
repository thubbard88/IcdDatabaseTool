import { comment } from '../../codegen';
import { refusedName } from '../../codeNames';
import { BASIC_TYPES, type BlockType, type DataType, type Project } from '../../model/types';
import { renderTemplate } from '../../jinja';
import { once } from '../../once';
import { expressionRefusal, headerRefusal } from '../edit';
import { blocksOf, childrenOf, rootOf } from '../find';
import { holdsItself } from '../types';
import { TYPES_TEMPLATE } from './templates/types';

/**
 * icd_blocks/types.hpp (section 6 of docs/design/software-blocks.md): every struct and enumeration once, each after those that
 * it uses, then by name. A type that exists in hand-written code is used and never generated, and held against what is recorded.
 *
 * After a Git merge a type can hold itself, or a type that is gone. It is then left out with a sentence, and all that uses it.
 */

const ID_ORDER = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
export const byPlace = <T extends { id: string; place: number }>(list: readonly T[]): T[] => [...list].sort((a, b) => a.place - b.place || ID_ORDER(a, b));
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Macros that the headers of generated files can bring in: a name of C, of POSIX or of GNU C++. With the library of clang, <array>
 * alone brings in most of them. An exact list, so that a name such as ERROR or SIGNAL stays free.
 */
const MACROS = new RegExp(`^(${[
  'NULL|EOF|errno|assert|offsetof|stdin|stdout|stderr|unix|linux|BUFSIZ|FILENAME_MAX|FOPEN_MAX|TMP_MAX|RAND_MAX|EXIT_(SUCCESS|FAILURE)|SEEK_(SET|CUR|END)|CLOCKS_PER_SEC',
  '(U?INT(_FAST|_LEAST)?\\d+|U?INTPTR|U?INTMAX|PTRDIFF|SIZE|SIG_ATOMIC|WCHAR|WINT)_(MIN|MAX|C)|CHAR_BIT|(S|U)?CHAR_(MIN|MAX)|U?(SHRT|INT|LONG|LLONG)_(MIN|MAX)|(BIG|LITTLE|PDP)_ENDIAN|BYTE_ORDER',
  'NAN|INFINITY|HUGE(_VAL[FL]?)?|MAXFLOAT|DOMAIN|SING|OVERFLOW|UNDERFLOW|PLOSS|TLOSS|math_errhandling|MATH_ERRNO|MATH_ERREXCEPT|FP_(NAN|INFINITE|ZERO|NORMAL|SUBNORMAL|ILOGB0|ILOGBNAN)',
  'M_(E|PI|PI_2|PI_4|1_PI|2_PI|2_SQRTPI|LN2|LN10|LOG2E|LOG10E|SQRT2|SQRT1_2)|FLT_(RADIX|ROUNDS|EVAL_METHOD)|DECIMAL_DIG|(FLT|DBL|LDBL)_(MIN|MAX|EPSILON|DIG|MANT_DIG|DECIMAL_DIG|TRUE_MIN|HAS_SUBNORM|(MIN|MAX)_(10_)?EXP)',
  'SIG(ABRT|ALRM|BUS|CHLD|CONT|FPE|HUP|ILL|INT|IO|KILL|PIPE|PROF|QUIT|SEGV|STOP|SYS|TERM|TRAP|TSTP|TTIN|TTOU|URG|USR1|USR2|VTALRM|WINCH|XCPU|XFSZ|_DFL|_ERR|_IGN)|NSIG',
  'E(2BIG|ACCES|ADDRINUSE|ADDRNOTAVAIL|AFNOSUPPORT|AGAIN|ALREADY|BADF|BADMSG|BUSY|CANCELED|CHILD|CONNABORTED|CONNREFUSED|CONNRESET|DEADLK|DESTADDRREQ|DOM|DQUOT|EXIST|FAULT|FBIG|HOSTDOWN|HOSTUNREACH|IDRM|ILSEQ|INPROGRESS|INTR|INVAL|IO|ISCONN|ISDIR|LOOP|MFILE|MLINK|MSGSIZE|MULTIHOP|NAMETOOLONG|NETDOWN|NETRESET|NETUNREACH|NFILE|NOBUFS|NODATA|NODEV|NOENT|NOEXEC|NOLCK|NOLINK|NOMEM|NOMSG|NOPROTOOPT|NOSPC|NOSR|NOSTR|NOSYS|NOTBLK|NOTCONN|NOTDIR|NOTEMPTY|NOTRECOVERABLE|NOTSOCK|NOTSUP|NOTTY|NXIO|OPNOTSUPP|OVERFLOW|OWNERDEAD|PERM|PIPE|PROTO|PROTONOSUPPORT|PROTOTYPE|RANGE|REMOTE|ROFS|SHUTDOWN|SPIPE|SRCH|STALE|TIME|TIMEDOUT|TXTBSY|USERS|WOULDBLOCK|XDEV)',
].join('|')})$`);
/** Macros with parameters. They only replace a name with "(" behind it, which is the name of a call. */
const CALL_MACROS = /^(major|minor|makedev|alloca|howmany|hton(l|ll|s)|ntoh(l|ll|s)|va_(arg|copy|end|start)|getc|putc|getchar|putchar|sigmask)$/;
/** Why a call port cannot have this name, beside what holds for every name. */
export const callNameRefusal = (name: string): string | undefined => (CALL_MACROS.test(name) ? 'it is a macro of the C library on some systems' : undefined);

/** Windows keeps these for devices: no file can have one of them, with any ending and in any case. */
const DEVICES = /^(aux|con|prn|nul|(com|lpt)[1-9])$/i;

/**
 * Why generated C++ cannot use a name of a block, port, type, member or value, or undefined when it can. `file`: files have
 * the name too, as they have that of a block.
 */
export function cppNameRefusal(name: string, file = false): string | undefined {
  if (file && DEVICES.test(name)) return 'Windows can make no file with this name';
  const why = refusedName(name, true);
  if (why) return why;
  if (name.includes('__') || /^_[A-Z]/.test(name)) return 'C++ keeps such names for the compiler';
  return MACROS.test(name) ? 'it is a macro of the C++ library' : undefined;
}

/** A line of a comment. A line break, a sign that changes the direction of text, or ??/ (an old way to write \) would end the comment, or be refused by a compiler. */
export const commentLine = (text: string): string => comment(text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ')).replace(/\?\?\//g, '? ?/').trimEnd();

/** The first lines of each file. No time, no person, no path. `source` is the text of icd.source. */
export const banner = (what: string, source: string): string => `// ${commentLine(what)}. Generated from ${commentLine(source)}. Do not edit.`;

export const isBasic = (base: string): boolean => (BASIC_TYPES as readonly string[]).includes(base);

const INTS: Record<string, [bigint, bigint]> = Object.fromEntries([8, 16, 32, 64].flatMap((bits) => {
  const half = 1n << BigInt(bits - 1);
  return [[`int${bits}`, [-half, half - 1n]], [`uint${bits}`, [0n, half * 2n - 1n]]];
}));

const basicText = (base: string): string => (base in INTS ? `std::${base}_t` : base);

/** The C++ type of a port, member or parameter. Only for a type that `typeReport` does not refuse. */
export function cppType(p: Project, type: DataType, types = typeReport(p)): string {
  const one = isBasic(type.base) ? basicText(type.base) : `types::${types.byId.get(type.base)!.name}`;
  return type.length === undefined ? one : `std::array<${one}, ${type.length}>`;
}

/** A whole number as C++ writes it. The smallest int64 has no literal of its own. */
function whole(n: bigint, unsigned: boolean): string {
  if (n === INTS.int64[0]) return `${n + 1n} - 1`;
  return unsigned || n > INTS.int64[1] ? `${n}u` : String(n);
}

/** A number as it is stored, as a literal of this basic type, or undefined when it does not fit. */
function literal(base: string, text: string): string | undefined {
  if (base === 'bool') return text === 'true' || text === 'false' ? text : undefined;
  const range = INTS[base];
  if (range) {
    if (!/^-?\d{1,20}$/.test(text)) return undefined;
    const n = BigInt(text);
    return n < range[0] || n > range[1] ? undefined : whole(n, false);
  }
  if (text.length > 100 || !/^-?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(text)) return undefined;
  const n = base === 'float' ? Math.fround(Number(text)) : Number(text);
  // One that is too small becomes 0, and compilers refuse that as they refuse one that is too large.
  if (!Number.isFinite(n) || (n === 0 && /[1-9]/.test(text.split(/[eE]/)[0]))) return undefined;
  const written = /[.eE]/.test(text) ? text : `${text}.0`;
  return base === 'float' ? `${written}f` : written;
}

/** Whether a length is one that an array can have. */
const lengthFault = (type: DataType): boolean => type.length !== undefined && !(Number.isInteger(type.length) && type.length >= 1 && type.length <= 65_535);

/** Why generated code cannot use this type at a port, member or parameter: "has no type yet", or undefined when it can. */
export function typeUseFault(type: DataType | undefined, types: TypeReport): string | undefined {
  if (!type) return 'has no type yet';
  if (lengthFault(type)) return 'has an array length that is not a whole number from 1 to 65535';
  if (isBasic(type.base)) return undefined;
  const held = types.byId.get(type.base);
  if (!held) return 'has a type that is gone';
  return types.bad.has(held.id) ? `uses type ${held.name}, which cannot be generated` : undefined;
}

/**
 * The value of a port or member before anything sets it, as C++. `text` undefined: `{}`, which is zero, false, or what the
 * type itself says. `stored` is `initial` of the record. Only for a type that `typeUseFault` does not refuse.
 */
export function initialOf(p: Project, type: DataType, stored: string | undefined, types = typeReport(p)): { text?: string } | { why: string } {
  const array = type.length !== undefined;
  const one = (): { text?: string } | { why: string } => {
    if (isBasic(type.base)) {
      if (stored === undefined) return {};
      const text = literal(type.base, stored);
      return text === undefined ? { why: `has a first value that is no ${type.base}` } : { text };
    }
    const held = types.byId.get(type.base)!;
    if (held.kind === 'enum') {
      const values = held.values ?? [];
      const value = stored === undefined ? values.find((v) => BigInt(v.number) === 0n) : values.find((v) => v.id === stored);
      if (!value) return { why: stored === undefined ? `needs a first value, as ${held.name} has no value with the number 0` : `has a first value that ${held.name} does not have` };
      // An array of the value with the number 0 is all zeros.
      return array && stored === undefined ? {} : { text: `types::${held.name}::${value.name}` };
    }
    if (stored !== undefined) return { why: `cannot have a first value, as ${held.name} is no number` };
    return held.initial === undefined ? {} : { text: `types::icd_detail::initial_${held.name}()` };
  };
  const found = one();
  if ('why' in found || found.text === undefined || !array) return found;
  return { text: `types::icd_detail::filled<${cppType(p, { base: type.base }, types)}, ${type.length}>(${found.text})` };
}

export interface TypeReport {
  byId: Map<string, BlockType>;
  /** The types that can be generated, each after those that it uses, then by name. */
  order: BlockType[];
  /** By ID: why a type cannot be generated, as a whole sentence. */
  bad: Map<string, string>;
}

const CPP_NAME = { opaque: /^(const )?[A-Za-z_][\w:<>, ]*\**$/, other: /^(?!const )[A-Za-z_][\w:<>, ]*$/ };

function twice(names: readonly string[]): string | undefined {
  const seen = new Set<string>();
  return names.find((n) => seen.size === seen.add(n).size);
}

/** What is wrong with a type by itself, without the types that it uses. */
function ownFault(t: BlockType): string | undefined {
  const name = cppNameRefusal(t.name);
  if (name) return `Its name cannot be used in C++: ${name}.`;
  // A type `types` would hide the namespace `types` from all types after it.
  if (['std', 'icd_blocks', 'icd_detail', 'types'].includes(t.name)) return 'Its name is used by the generated code.';
  const existing = t.kind === 'opaque' || t.header !== undefined || t.cppName !== undefined;
  if (existing) {
    if (t.kind === 'opaque' && !t.cppName) return 'It has no C++ name.';
    if (t.kind !== 'opaque' && (!t.header || !t.cppName)) return 'A type that exists in code needs both a header and a C++ name.';
    const header = t.header ? headerRefusal(t.header) : undefined;
    if (header) return header;
    if (!(t.kind === 'opaque' ? CPP_NAME.opaque : CPP_NAME.other).test(t.cppName!)) return 'Its C++ name cannot be used.';
    const initial = t.initial === undefined ? undefined : expressionRefusal(t.initial);
    if (initial) return initial;
  }
  const entries = byPlace<{ id: string; name: string; place: number }>((t.kind === 'enum' ? t.values : t.kind === 'struct' ? t.members : undefined) ?? []);
  for (const x of entries) {
    const why = cppNameRefusal(x.name);
    if (why) return `${x.name} cannot be used as a name in C++: ${why}.`;
  }
  const double = twice(entries.map((x) => x.name));
  if (double) return `It has two entries with the name ${double}.`;
  if (t.kind === 'enum') {
    const range = INTS[t.base ?? ''];
    if (!range) return 'It has no whole number type below it.';
    if (!t.values?.length) return 'It has no value.';
    for (const v of byPlace(t.values)) if (!/^-?\d{1,20}$/.test(v.number) || BigInt(v.number) < range[0] || BigInt(v.number) > range[1]) return `The number of value ${v.name} does not fit in ${t.base}.`;
    if (twice(t.values.map((v) => String(BigInt(v.number))))) return 'Two of its values have one number.';
  }
  return undefined;
}

export const typeReport = once((p: Project): TypeReport => {
  // Of two with one ID, which only damaged data has, the first counts, as in `typeById`.
  const byId = new Map<string, BlockType>();
  for (const t of p.blockTypes ?? []) if (!byId.has(t.id)) byId.set(t.id, t);
  const all = [...byId.values()].sort((a, b) => byText(a.name, b.name) || ID_ORDER(a, b));
  const report: TypeReport = { byId, order: [], bad: new Map() };
  const named = new Map<string, number>();
  for (const t of all) named.set(t.name, (named.get(t.name) ?? 0) + 1);
  const uses = (t: BlockType) => [...new Set((t.kind === 'struct' ? t.members ?? [] : []).map((m) => m.type.base).filter((b) => !isBasic(b)))];
  /** By ID: the types that wait for this one. */
  const waiting = new Map<string, string[]>();
  const left = new Map<string, number>();
  for (const t of all) {
    const own = named.get(t.name)! > 1 ? `Two types have the name ${t.name}.` : ownFault(t);
    if (own) report.bad.set(t.id, `Type ${t.name} is not generated. ${own}`);
    const needed = uses(t).filter((id) => byId.has(id));
    left.set(t.id, needed.length);
    for (const id of needed) waiting.set(id, [...(waiting.get(id) ?? []), t.id]);
  }
  // Each type after those that it uses, and of those that are ready the first by name.
  const ready = all.filter((t) => !left.get(t.id));
  const done = new Set<string>();
  while (ready.length) {
    const t = ready.shift()!;
    done.add(t.id);
    if (!report.bad.has(t.id)) {
      let why: string | undefined;
      for (const m of t.kind === 'struct' ? byPlace(t.members ?? []) : []) {
        const fault = typeUseFault(m.type, report);
        if (fault) { why = `Member ${m.name} ${fault}.`; break; }
        if (t.cppName !== undefined) continue;
        const initial = initialOf(p, m.type, m.initial, report);
        if ('why' in initial) { why = `Member ${m.name} ${initial.why}.`; break; }
      }
      if (why) report.bad.set(t.id, `Type ${t.name} is not generated. ${why}`);
      else report.order.push(t);
    }
    for (const id of waiting.get(t.id) ?? []) {
      left.set(id, left.get(id)! - 1);
      if (left.get(id)) continue;
      const next = byId.get(id)!;
      const at = ready.findIndex((x) => byText(x.name, next.name) > 0);
      ready.splice(at < 0 ? ready.length : at, 0, next);
    }
  }
  for (const t of all) {
    if (done.has(t.id) || report.bad.has(t.id)) continue;
    report.bad.set(t.id, `Type ${t.name} is not generated. ${holdsItself(p, t.id) ? 'It holds itself.' : 'It uses a type that holds itself.'}`);
  }
  return report;
});

/** The types that the programs of these roots use, also through their members. */
function typesUsed(p: Project, rootIds: readonly string[], types: TypeReport): Set<string> {
  const roots = new Set(rootIds);
  const left: (DataType | undefined)[] = [];
  for (const b of blocksOf(p)) {
    if (!roots.has(rootOf(p, b.id)?.id ?? '')) continue;
    for (const x of b.ports) left.push(x.type, x.call?.returns, ...(x.call?.parameters.map((a) => a.type) ?? []));
    left.push(...(b.logic?.elements.map((e) => e.type) ?? []));
  }
  const used = new Set<string>();
  while (left.length) {
    const t = types.byId.get(left.pop()?.base ?? '');
    if (!t || used.has(t.id)) continue;
    used.add(t.id);
    left.push(...(t.members?.map((m) => m.type) ?? []));
  }
  return used;
}

/** A C++ name from the root, but for a type that is a word of the language, such as `void*`. */
const fromRoot = (cppName: string): string => cppName.replace(/^(const )?(?!(const|void|bool|char|wchar_t|char8_t|char16_t|char32_t|short|int|long|float|double|signed|unsigned|auto)\b)/, '$1::');

/** The lines of one type. */
function linesFor(p: Project, t: BlockType, types: TypeReport): string[] {
  const lines = t.description ? t.description.split('\n').map((l) => commentLine(`// ${l}`)) : [];
  const note = (text: string | undefined) => (text ? `  // ${commentLine(text)}` : '');
  if (t.cppName === undefined) {
    if (t.kind === 'enum') {
      lines.push(`enum class ${t.name} : ${basicText(t.base!)} {`);
      for (const v of byPlace(t.values!)) lines.push(`  ${v.name} = ${whole(BigInt(v.number), false)},${note(v.description)}`);
    } else {
      lines.push(`struct ${t.name} {`);
      for (const m of byPlace(t.members ?? [])) {
        const initial = initialOf(p, m.type, m.initial, types) as { text?: string };
        lines.push(`  ${cppType(p, m.type, types)} ${m.name}${initial.text === undefined ? '{}' : ` = ${initial.text}`};${note(m.type.unit)}`);
      }
    }
    lines.push('};');
    return lines;
  }
  const name = `types::${t.name}`;
  const check = (condition: string, message: string) => lines.push(`static_assert(${condition}, "${message}");`);
  lines.push(`using ${t.name} = ${fromRoot(t.cppName)};`);
  if (t.kind === 'opaque') check(`std::is_default_constructible_v<${name}> && std::is_copy_assignable_v<${name}>`, `${t.name} needs a default constructor and copy assignment`);
  if (t.kind === 'enum') {
    const base = basicText(t.base!);
    check(`std::is_same_v<std::underlying_type_t<${name}>, ${base}>`, `${t.name} does not have ${base} below it`);
    for (const v of byPlace(t.values!)) check(`static_cast<${base}>(${name}::${v.name}) == ${whole(BigInt(v.number), t.base!.startsWith('u'))}`, `${t.name}::${v.name} does not have the number ${v.number}`);
  }
  if (t.kind === 'struct') {
    for (const m of byPlace(t.members ?? [])) check(`std::is_same_v<decltype(${name}::${m.name}), ${cppType(p, m.type, types)}>`, `${t.name}::${m.name} does not have the recorded type`);
  }
  // In a function of its own, so that the expression means the same wherever the value is used.
  if (t.initial !== undefined) lines.push(`namespace icd_detail { inline types::${t.name} initial_${t.name}() { return ${t.initial}; } }`);
  return lines;
}

/** icd_blocks/types.hpp for the programs of these root blocks. A type that cannot be generated is named in `leftOut`. */
export function typesHeader(p: Project, rootIds: readonly string[], source: string): { text: string; leftOut: { type: string; reason: string }[] } {
  const types = typeReport(p);
  const used = typesUsed(p, rootIds, types);
  const order = types.order.filter((t) => used.has(t.id));
  const dataTypes = [
    ...order.flatMap((t) => (t.members ?? []).map((m) => m.type)),
    ...blocksOf(p).filter((b) => rootIds.includes(rootOf(p, b.id)?.id ?? '')).flatMap((b) => b.ports.flatMap((x) => [x.type, x.call?.returns, ...(x.call?.parameters.map((a) => a.type) ?? [])])),
  ].filter((t): t is DataType => t !== undefined);
  const array = dataTypes.some((t) => t.length !== undefined);
  const ints = dataTypes.some((t) => t.base in INTS) || order.some((t) => t.kind === 'enum');
  const standard = [array && 'array', array && 'cstddef', ints && 'cstdint', order.some((t) => t.cppName !== undefined) && 'type_traits'].filter(Boolean);
  const headers = [...new Set(order.flatMap((t) => (t.header ? [/^<.*>$/.test(t.header) ? t.header : `"${t.header}"`] : [])))].sort(byText);
  const text = renderTemplate(TYPES_TEMPLATE, {
    banner: banner('The types of the blocks', source),
    standard: standard.map((s) => `<${s}>`),
    headers,
    array,
    types: order.map((t) => ({ lines: linesFor(p, t, types) })),
  });
  const leftOut = [...used].filter((id) => types.bad.has(id)).map((id) => ({ type: id, reason: types.bad.get(id)! })).sort((a, b) => byText(a.reason, b.reason));
  return { text, leftOut };
}

/** All blocks of one program, from its root inwards. */
export function programOf(p: Project, rootId: string): string[] {
  const out = [rootId];
  const seen = new Set(out);
  for (let i = 0; i < out.length; i++) for (const c of childrenOf(p, out[i])) if (!seen.has(c.id)) { seen.add(c.id); out.push(c.id); }
  return out;
}
