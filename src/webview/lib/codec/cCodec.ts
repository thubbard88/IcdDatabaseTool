import { busNamespace, comment } from '../codegen';
import { refusedName } from '../codeNames';
import { FILTERS } from '../jinja';
import type { CodeRange } from '../../../core/model/types';
import { bitCounts, isPlain, mayBeInvalid, rangeCounts, typeCounts, type Counts, type WireBus, type WireField, type WireFrame } from './wireFrames';

/** Writes the wire codecs of a bus in C99 that is also C++. What the code does is in docs/wire-codecs.md. */

export interface CodecOptions {
  /** What happens to an engineering value out of range that is to be sent. */
  outOfRange: 'refuse' | 'clip';
  /** The label in bits 1 to 8 of an ARINC 429 word: as it is sent, or turned round for a card that turns it back. */
  label: 'sent' | 'number';
}
export const DEFAULT_CODEC: CodecOptions = { outOfRange: 'refuse', label: 'sent' };

export const optionsText = (o: CodecOptions, protocol: string) =>
  [`values out of range are ${o.outOfRange === 'clip' ? 'clipped' : 'refused'}`, ...(protocol === 'ARINC 429' ? [`label ${o.label === 'sent' ? 'as sent' : 'as a number'}`] : [])].join(', ');

export const codecFileName = (busName: string, end: '.h' | '.c' | '_vectors.json') => `icd_${busNamespace(busName)}_codec${end}`;

/** Macros of the headers that the code includes, which a member cannot be called. */
const MACROS = /^(NULL|offsetof|EOF|(U?INT|FLT|DBL|LDBL|DECIMAL|PTRDIFF|SIZE|SIG_ATOMIC|WCHAR|WINT|ICD_WIRE)_\w+)$/;

const say = (s: string) => comment(s).replace(/\/\*/g, '/ *').replace(/\?(?=\?)/g, '? ');
const upper = (s: string) => s.toUpperCase();
const enumMacro = (prefix: string, type: string, value: string) => `${upper(prefix)}_${upper(String(FILTERS.snake(type)))}_${value}`;
const frameMacro = (prefix: string, f: WireFrame) => upper(`${prefix}_${f.name}`);
const FUNCTIONS = ['to_raw', 'pack', 'unpack', 'from_raw', 'encode', 'decode'] as const;

/** The frames that have names C and C++ both take, each used once. The others are refused. */
export function withUsableNames(w: WireBus): WireBus {
  const prefix = `icd_${busNamespace(w.bus)}`;
  const taken = new Map<string, string>();
  const out: WireBus = { ...w, frames: [], refused: [...w.refused] };
  for (const f of w.frames) {
    const reasons: string[] = [];
    const members = new Set<string>();
    for (const x of f.fields) for (const name of [x.name, ...(mayBeInvalid(x) ? [`${x.name}_valid`] : [])]) {
      const why = refusedName(name, true) ?? (MACROS.test(name) ? 'it is a macro of the C library' : undefined);
      if (why) reasons.push(`${name} cannot be used as a name in C and C++: ${why}.`);
      if (members.has(name)) reasons.push(`Two members would be named ${name}.`);
      members.add(name);
    }
    const mine = new Map<string, string>();
    const declare = (symbol: string, as: string) => {
      const other = taken.get(symbol) ?? mine.get(symbol);
      if (other !== undefined && other !== as) reasons.push(`${symbol} is already declared by ${other}.`);
      mine.set(symbol, as);
    };
    for (const end of ['raw_t', 'eng_t', ...FUNCTIONS]) declare(`${prefix}_${f.name}_${end}`, f.frameId);
    for (const end of ['ID', 'EXTENDED', 'BYTES', 'LABEL']) declare(`${frameMacro(prefix, f)}_${end}`, f.frameId);
    for (const x of f.fields) if (x.value.kind === 'enum') {
      const as = `enumeration ${x.value.type}: ${x.raw.type} ${JSON.stringify(x.values)}`;
      declare(`${prefix}_${x.value.type}_enum_t`, as);
      for (const v of x.values!) declare(enumMacro(prefix, x.value.type, v.name), as);
      if (new Set(x.values!.map((v) => v.name)).size < x.values!.length) reasons.push(`${x.value.type} has two values with the same name.`);
    }
    if (reasons.length) out.refused.push({ frameId: f.frameId, messageId: f.messageId, title: f.title, reasons: [...new Set(reasons)] });
    else { mine.forEach((as, symbol) => taken.set(symbol, as)); out.frames.push(f); }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Literals and types

const C_TYPES: Record<string, string> = { u8: 'uint8_t', u16: 'uint16_t', u32: 'uint32_t', u64: 'uint64_t', i8: 'int8_t', i16: 'int16_t', i32: 'int32_t', i64: 'int64_t', float: 'float', double: 'double', bool: 'bool' };
const wide = (type: string) => type.endsWith('64');

/** A count as a constant that compares with a value of this type without a change of sign. */
function lit(n: bigint | number, type: string): string {
  const v = BigInt(n);
  const bits = wide(type) ? 64 : 32;
  if (type.startsWith('u')) return `UINT${bits}_C(${v})`;
  if (v === -(2n ** BigInt(bits - 1))) return `(-INT${bits}_C(${-(v + 1n)}) - 1)`;
  return v < 0n ? `-INT${bits}_C(${-v})` : `INT${bits}_C(${v})`;
}
/** The shortest text that reads as the same double. */
function real(n: number): string {
  if (Object.is(n, -0)) return '0.0';
  const s = String(n);
  return /[.e]/.test(s) ? s : `${s}.0`;
}
const hex = (n: bigint) => `0x${n.toString(16).toUpperCase()}`;
const mask = (bits: number) => 2n ** BigInt(bits) - 1n;

/** `x` is one of these counts. Leaves out what is true of every value of the type, which compilers warn about. */
function among(x: string, ranges: CodeRange[], type: string): string {
  const all = typeCounts(type);
  return ranges.map(({ from, to }) => {
    if (from === to) return `${x} == ${lit(from, type)}`;
    const parts = [...(BigInt(from) > all.from ? [`${x} >= ${lit(from, type)}`] : []), ...(BigInt(to) < all.to ? [`${x} <= ${lit(to, type)}`] : [])];
    return parts.length > 1 ? `(${parts.join(' && ')})` : parts[0] ?? 'true';
  }).join(' || ');
}
/** `x` is outside these counts, or '' when its type cannot be. */
function outside(x: string, c: Counts, type: string): string {
  const all = typeCounts(type);
  return [...(c.from > all.from ? [`${x} < ${lit(c.from, type)}`] : []), ...(c.to < all.to ? [`${x} > ${lit(c.to, type)}`] : [])].join(' || ');
}
const singles = (f: WireField): CodeRange[] => [...new Set(f.values!.map((v) => v.count))].map((n) => ({ from: n, to: n }));
const codes = (f: WireField): CodeRange[] => [...f.invalid.map((n) => ({ from: n, to: n })), ...f.reserved];

// ---------------------------------------------------------------------------
// Bits

interface Run { /** Byte of the payload, or 0 in a word. */ unit: number; /** Lowest bit in it. */ at: number; /** Lowest bit of the value. */ from: number; len: number }

/** The pieces of a value that lie together in one unit, which is a byte or a word. */
export function runs(bits: number[], unitBits: number): Run[] {
  const out: Run[] = [];
  bits.forEach((p, from) => {
    const unit = Math.floor(p / unitBits);
    const at = p % unitBits;
    const last = out[out.length - 1];
    if (last && last.unit === unit && last.at + last.len === at) last.len += 1;
    else out.push({ unit, at, from, len: 1 });
  });
  return out;
}
const shift = (x: string, by: number, way: '<<' | '>>') => (by ? `(${x} ${way} ${by})` : x);

const isWord = (f: WireFrame) => f.protocol === 'ARINC 429';
const bitsType = (f: WireField) => (f.bits.length > 32 ? 'uint64_t' : 'uint32_t');
const bitsLit = (f: WireField, n: bigint) => `UINT${f.bits.length > 32 ? 64 : 32}_C(${hex(n)})`;

/** What goes into one unit from the values v0, v1 and so on. */
const piece = (i: number, r: Run) => shift(`((uint32_t)${shift(`v${i}`, r.from, '>>')} & UINT32_C(${hex(mask(r.len))}))`, r.at, '<<');
/** What comes out of one unit for a value. */
const taken = (f: WireField, unit: string, r: Run) => shift(`((${bitsType(f)})${shift(unit, r.at, '>>')} & ${bitsLit(f, mask(r.len))})`, r.from, '<<');

// ---------------------------------------------------------------------------
// The two files

export function cHeader(w: WireBus, identity: string[]): string {
  const prefix = `icd_${busNamespace(w.bus)}`;
  const guard = `${upper(prefix)}_CODEC_H`;
  const out: string[] = [...top(w, identity), `#ifndef ${guard}`, `#define ${guard}`, ''];
  if (w.refused.length) out.push('#ifndef ICD_WIRE_ALLOW_INCOMPLETE', '#error "This codec is incomplete and not for integration. The reasons are at the top of the file."', '#endif', '');
  // The functions have the names of C in C++ too.
  out.push(STATUS, '#ifdef __cplusplus', 'extern "C" {', '#endif', '');
  const enums = new Map(w.frames.flatMap((f) => f.fields).filter((x) => x.value.kind === 'enum').map((x) => [x.value.type, x]));
  for (const [type, x] of enums) {
    out.push(`typedef ${C_TYPES[x.raw.type]} ${prefix}_${type}_enum_t;`, ...x.values!.map((v) => `#define ${enumMacro(prefix, type, v.name)} ${lit(v.count, x.raw.type)}`), '');
  }
  for (const f of w.frames) {
    const name = `${prefix}_${f.name}`;
    const macro = frameMacro(prefix, f);
    out.push(`/* ${say(`${f.title}. ${f.icdId}, ${isWord(f) ? '32-bit word' : `${f.bytes} bytes`}`)} */`);
    if (isWord(f)) out.push(`#define ${macro}_LABEL UINT32_C(${hex(BigInt(f.address))}) /* octal ${f.address.toString(8).padStart(3, '0')} */`);
    else out.push(`#define ${macro}_ID UINT32_C(${hex(BigInt(f.address))})`, `#define ${macro}_EXTENDED ${f.extended ? 1 : 0}`, `#define ${macro}_BYTES ${f.bytes}u`);
    out.push('', '/* Counts, as on the bus. */', 'typedef struct {', ...f.fields.map((x, i) => `    ${C_TYPES[x.raw.type]} ${x.name}; /* ${say(rawNote(f, x, i))} */`), `} ${name}_raw_t;`);
    out.push('', '/* Engineering values. */', 'typedef struct {', ...f.fields.flatMap((x) => [
      `    ${engType(prefix, x)} ${x.name};${x.unit ? ` /* ${say(x.unit)} */` : ''}`, ...(mayBeInvalid(x) ? [`    bool ${x.name}_valid; /* false: ${x.name} has no meaning */`] : []),
    ]), `} ${name}_eng_t;`, '');
    out.push(...FUNCTIONS.flatMap((fn) => [...(fn === 'unpack' || fn === 'decode' ? unchecked(f) : []), `${signature(name, f, fn)};`]), '');
  }
  out.push('#ifdef __cplusplus', '}', '#endif', '', `#endif /* ${guard} */`, '');
  return out.join('\n');
}

export function cSource(w: WireBus, options: CodecOptions, identity: string[]): string {
  const prefix = `icd_${busNamespace(w.bus)}`;
  const body = w.frames.flatMap((f) => [
    `/* ${say(f.title)} */`, '',
    ...toRaw(prefix, f, options), ...pack(prefix, f, options), ...unpack(prefix, f, options), ...fromRaw(prefix, f), ...through(prefix, f),
  ]).join('\n');
  // Only what is called, because compilers warn about the rest.
  const helpers = HELPERS(options.outOfRange === 'clip').filter(([name]) => body.includes(`${name}(`)).map(([, text]) => text);
  const floats = w.frames.some((f) => f.fields.some((x) => x.raw.kind === 'float' || x.value.kind === 'real' || !isPlain(x)));
  return [
    ...top(w, identity), `#include "${codecFileName(w.bus, '.h')}"`, '', ...(floats ? ['#include <float.h>'] : []), ...(/memcpy\(/.test(helpers.join()) ? ['#include <string.h>'] : []), '',
    ...(floats ? [FLOAT_CHECK] : []), ...helpers, body, '',
  ].join('\n').replace(/\n{3,}/g, '\n\n');
}

function top(w: WireBus, identity: string[]): string[] {
  const lines = [`Wire codecs for ${w.bus} (${w.protocol}). Do not edit.`, ...identity, 'What the functions do, and what is left to you: docs/wire-codecs.md of ICD Workbench.'];
  if (w.refused.length) lines.unshift('INCOMPLETE. NOT FOR INTEGRATION.', 'Left out:', ...w.refused.map((r) => `  ${r.title} (${r.frameId}): ${r.reasons.join(' ')}`), '');
  return ['/*', ...lines.map((l) => ` * ${say(l)}`.trimEnd()), ' */', ''];
}

const engType = (prefix: string, x: WireField) => (x.value.kind === 'enum' ? `${prefix}_${x.value.type}_enum_t` : C_TYPES[x.value.type]);

function rawNote(f: WireFrame, x: WireField, i: number): string {
  const n = x.bits.length;
  const [low, high] = [x.bits[0], x.bits[n - 1]].map((p) => (isWord(f) ? `bit ${p + 1}` : `byte ${Math.floor(p / 8)} bit ${p % 8}`));
  const counts = (r: CodeRange) => (r.from === r.to ? `${r.from}` : `${r.from} to ${r.to}`);
  return [
    `field ${i}`, n === 1 ? low : `${n} bits, lowest in ${low}, highest in ${high}`, ...(x.order ? [`${x.order}-endian`] : []),
    ...(isPlain(x) ? [] : [`${x.scale}${x.unit ? ` ${x.unit}` : ''} per count`]), ...(x.offset ? [`offset ${x.offset}`] : []), ...(x.range ? [`range ${counts(x.range)}`] : []),
    ...(x.invalid.length ? [`invalid ${x.invalid.join(', ')}`] : []), ...(x.reserved.length ? [`reserved ${x.reserved.map(counts).join(', ')}`] : []),
  ].join('; ');
}

/** What a decoder of a word leaves to whoever calls it. */
const unchecked = (f: WireFrame): string[] => (f.shares ?? []).map((s) => `/* ${say(`${s} This function does not check it.`)} */`);

function signature(name: string, f: WireFrame, fn: (typeof FUNCTIONS)[number]): string {
  const [out, input] = isWord(f) ? ['uint32_t *word', 'uint32_t word'] : ['uint8_t *data, size_t size', 'const uint8_t *data, size_t size'];
  const args = {
    to_raw: `const ${name}_eng_t *eng, ${name}_raw_t *raw, uint16_t *field`,
    pack: `const ${name}_raw_t *raw, ${out}, uint16_t *field`,
    unpack: `${input}, ${name}_raw_t *raw`,
    from_raw: `const ${name}_raw_t *raw, ${name}_eng_t *eng, uint16_t *field`,
    encode: `const ${name}_eng_t *eng, ${out}, uint16_t *field`,
    decode: `${input}, ${name}_eng_t *eng, uint16_t *field`,
  }[fn];
  return `icd_wire_status_t ${name}_${fn}(${args})`;
}

const fail = (at: number | 'ICD_WIRE_NO_FIELD', status: string) => `return icd_end(field, ${typeof at === 'number' ? `${at}u` : at}, ICD_WIRE_${status});`;
const done = fail('ICD_WIRE_NO_FIELD', 'OK');
const none = (names: string[]) => `    if (${names.map((n) => `${n} == NULL`).join(' || ')}) { ${fail('ICD_WIRE_NO_FIELD', 'NULL')} }`;
const refuseIf = (test: string, at: number, status: string, indent = '    ') => (test ? [`${indent}if (${test}) { ${fail(at, status)} }`] : []);

function toRaw(prefix: string, f: WireFrame, options: CodecOptions): string[] {
  const name = `${prefix}_${f.name}`;
  const out = [signature(name, f, 'to_raw'), '{', `    ${name}_raw_t out;`];
  const checked = f.fields.some((x) => usesHelper(x));
  if (checked) out.push('    icd_wire_status_t status;');
  out.push(none(['eng', 'raw']));
  f.fields.forEach((x, i) => {
    const codesOf = codes(x);
    const lines = countOf(x, i, options.outOfRange === 'clip');
    if (codesOf.length) lines.push(...refuseIf(among(`out.${x.name}`, codesOf, x.raw.type), i, 'RESERVED'));
    if (x.values) lines.push(...refuseIf(x.value.kind === 'bool' ? '' : `!(${among(`out.${x.name}`, singles(x), x.raw.type)})`, i, 'UNDEFINED'));
    if (!mayBeInvalid(x)) { out.push(...lines); return; }
    out.push(
      `    if (!eng->${x.name}_valid) {`,
      x.invalid.length ? `        out.${x.name} = ${lit(x.invalid[0], x.raw.type)};` : `        ${fail(i, 'NO_INVALID')}`,
      '    } else {', ...lines.map((l) => `    ${l}`), '    }',
    );
  });
  return [...out, '    *raw = out;', `    ${done}`, '}', ''];
}

const usesHelper = (x: WireField) => x.raw.kind === 'float' || (!x.values && !(x.value.kind === 'integer' && isPlain(x)));

/** Sets the count of one field from its engineering value. */
function countOf(x: WireField, i: number, clip: boolean): string[] {
  const raw = C_TYPES[x.raw.type];
  const [from, to] = [`eng->${x.name}`, `out.${x.name}`];
  if (x.value.kind === 'bool') return [`    ${to} = (${raw})(${from} ? 1 : 0);`];
  if (x.raw.kind === 'float') {
    const most = x.raw.type === 'float' ? 'FLT_MAX' : 'DBL_MAX';
    const [lo, hi] = x.limits ? [real(x.limits.min), real(x.limits.max)] : [`-${most}`, most];
    return [`    status = icd_to_${x.raw.type}((double)${from}, ${real(x.offset)}, ${real(x.scale)}, ${lo}, ${hi}, &${to});`, ...refuseStatus(i)];
  }
  if (x.values) {
    // The value can be of a wider type than the count, so it is compared before it is made narrower.
    const type = x.value.kind === 'enum' ? x.raw.type : x.value.type;
    return [...(type === x.raw.type ? [] : refuseIf(outside(from, clamp(bitCounts(x), type), type), i, 'UNDEFINED')), `    ${to} = (${raw})${from};`];
  }
  const range = rangeCounts(x);
  if (!usesHelper(x)) {
    const type = x.value.type;
    if (!clip) return [...refuseIf(outside(from, range, type), i, 'RANGE'), `    ${to} = (${raw})${from};`];
    const [low, high] = [outside(from, { ...range, to: typeCounts(type).to }, type), outside(from, { ...range, from: typeCounts(type).from }, type)];
    return [`    ${to} = (${raw})(${low ? `${low} ? ${lit(range.from, type)} : ` : ''}${high ? `${high} ? ${lit(range.to, type)} : ` : ''}${from});`];
  }
  return [
    '    {', '        int64_t count;',
    `        status = icd_to_count((double)${from}, ${real(x.offset)}, ${real(x.scale)}, ${lit(range.from, 'i64')}, ${lit(range.to, 'i64')}, &count);`,
    ...refuseStatus(i).map((l) => `    ${l}`), `        ${to} = (${raw})count;`, '    }',
  ];
}
const refuseStatus = (i: number) => [`    if (status != ICD_WIRE_OK) { return icd_end(field, ${i}u, status); }`];
const clamp = (c: Counts, type: string): Counts => { const t = typeCounts(type); return { from: c.from > t.from ? c.from : t.from, to: c.to < t.to ? c.to : t.to }; };

function pack(prefix: string, f: WireFrame, options: CodecOptions): string[] {
  const name = `${prefix}_${f.name}`;
  const word = isWord(f);
  const macro = frameMacro(prefix, f);
  const out = [signature(name, f, 'pack'), '{'];
  const values = f.fields.map((x, i) => {
    const from = `raw->${x.name}`;
    const n = x.bits.length;
    if (x.raw.kind === 'float') return `    v${i} = icd_bits_of_${x.raw.type}(${from});`;
    const cast = `(${bitsType(x)})${from}`;
    return `    v${i} = ${x.raw.kind === 'signed' && n < (n > 32 ? 64 : 32) ? `${cast} & ${bitsLit(x, mask(n))}` : cast};`;
  });
  out.push(...f.fields.map((x, i) => `    ${bitsType(x)} v${i};`), ...(word ? ['    uint32_t all;'] : []), none(['raw', word ? 'word' : 'data']));
  if (!word) out.push(`    if (size < ${macro}_BYTES) { ${fail('ICD_WIRE_NO_FIELD', 'LENGTH')} }`);
  out.push(...f.fields.flatMap((x, i) => (x.raw.kind === 'float' ? [] : refuseIf(outside(`raw->${x.name}`, bitCounts(x), x.raw.type), i, 'RANGE'))), ...values);
  const unitOf = (unit: number) => f.fields.flatMap((x, i) => runs(x.bits, word ? 32 : 8).filter((r) => r.unit === unit).map((r) => piece(i, r)));
  if (word) {
    out.push(`    all = UINT32_C(${hex(labelByte(f, options))});`, ...unitOf(0).map((x) => `    all |= ${x};`), `    if (icd_odd_ones(all) ${f.parity!.kind === 'odd' ? '==' : '!='} 0u) { all |= UINT32_C(${hex(1n << BigInt(f.parity!.bit))}); }`, '    *word = all;');
  } else for (let b = 0; b < f.bytes; b++) {
    const parts = unitOf(b);
    out.push(parts.length ? `    data[${b}] = (uint8_t)(${parts.join(' | ')});` : `    data[${b}] = 0u;`);
  }
  return [...out, `    ${done}`, '}', ''];
}

/** Bits 1 to 8 of the word. */
export function labelByte(f: WireFrame, options: CodecOptions): bigint {
  if (options.label === 'number') return BigInt(f.address);
  return f.label!.reduce((n, at, i) => n | (((BigInt(f.address) >> BigInt(i)) & 1n) << BigInt(at)), 0n);
}

function unpack(prefix: string, f: WireFrame, options: CodecOptions): string[] {
  const name = `${prefix}_${f.name}`;
  const word = isWord(f);
  const out = [...unchecked(f), signature(name, f, 'unpack'), '{', ...f.fields.map((x, i) => `    ${bitsType(x)} v${i};`)];
  const stop = (test: string, status: string) => out.push(`    if (${test}) { return ICD_WIRE_${status}; }`);
  stop(word ? 'raw == NULL' : 'data == NULL || raw == NULL', 'NULL');
  if (word) {
    stop(`icd_odd_ones(word) ${f.parity!.kind === 'odd' ? '==' : '!='} 0u`, 'PARITY');
    stop(`(word & UINT32_C(0xFF)) != UINT32_C(${hex(labelByte(f, options))})`, 'LABEL');
  } else stop(`size != ${frameMacro(prefix, f)}_BYTES`, 'LENGTH');
  f.fields.forEach((x, i) => out.push(`    v${i} = ${runs(x.bits, word ? 32 : 8).map((r) => taken(x, word ? 'word' : `data[${r.unit}]`, r)).join(' | ')};`));
  f.fields.forEach((x, i) => {
    const type = C_TYPES[x.raw.type];
    if (x.raw.kind === 'float') { out.push(`    raw->${x.name} = icd_${x.raw.type}_of_bits(v${i});`); return; }
    if (x.raw.kind === 'unsigned') { out.push(`    raw->${x.name} = (${type})v${i};`); return; }
    // Written so that no step leaves the range of its type.
    const signed = x.bits.length > 32 ? 'int64_t' : 'int32_t';
    const n = x.bits.length;
    out.push(`    raw->${x.name} = (${type})(v${i} > ${bitsLit(x, mask(n - 1))} ? -(${signed})(${bitsLit(x, mask(n))} - v${i}) - 1 : (${signed})v${i});`);
  });
  return [...out, '    return ICD_WIRE_OK;', '}', ''];
}

function fromRaw(prefix: string, f: WireFrame): string[] {
  const name = `${prefix}_${f.name}`;
  const usesReal = f.fields.some((x) => x.raw.kind === 'float');
  const out = [signature(name, f, 'from_raw'), '{', `    ${name}_eng_t out;`, ...(usesReal ? ['    icd_wire_status_t status;', '    double value;'] : []), none(['raw', 'eng'])];
  f.fields.forEach((x, i) => {
    const [from, to] = [`raw->${x.name}`, `out.${x.name}`];
    const type = engType(prefix, x);
    const lines: string[] = [];
    if (x.raw.kind === 'float') {
      const most = x.raw.type === 'float' ? 'FLT_MAX' : 'DBL_MAX';
      const [lo, hi] = x.limits ? [real(x.limits.min), real(x.limits.max)] : [`-${most}`, most];
      lines.push(`    status = icd_from_real((double)${from}, ${real(x.scale)}, ${real(x.offset)}, ${lo}, ${hi}, ${x.value.type === 'float' ? 'FLT_MAX' : 'DBL_MAX'}, &value);`, ...refuseStatus(i), `    ${to} = (${type})value;`);
    } else {
      if (x.values) lines.push(...refuseIf(`!(${among(from, singles(x), x.raw.type)})`, i, 'UNDEFINED'));
      else lines.push(...refuseIf(outside(from, rangeCounts(x), x.raw.type), i, 'RANGE'));
      lines.push(x.value.kind === 'bool' ? `    ${to} = ${from} != ${lit(0, x.raw.type)};`
        : isPlain(x) ? `    ${to} = (${type})${from};` : `    ${to} = (${type})icd_from_count((double)${from}, ${real(x.scale)}, ${real(x.offset)});`);
    }
    if (!mayBeInvalid(x)) { out.push(...lines); return; }
    out.push(
      `    out.${x.name}_valid = !(${among(from, codes(x), x.raw.type)});`, `    if (!out.${x.name}_valid) {`, `        ${to} = ${x.value.kind === 'bool' ? 'false' : `(${type})0`};`,
      '    } else {', ...lines.map((l) => `    ${l}`), '    }',
    );
  });
  return [...out, '    *eng = out;', `    ${done}`, '}', ''];
}

/** Both layers in one call. */
function through(prefix: string, f: WireFrame): string[] {
  const name = `${prefix}_${f.name}`;
  const data = isWord(f) ? 'word' : 'data, size';
  const both = (first: string, second: string) => ['{', `    ${name}_raw_t raw;`, `    const icd_wire_status_t status = ${name}_${first};`, first.startsWith('unpack') ? '    if (status != ICD_WIRE_OK) { return icd_end(field, ICD_WIRE_NO_FIELD, status); }' : '    if (status != ICD_WIRE_OK) { return status; }', `    return ${name}_${second};`, '}', ''];
  return [signature(name, f, 'encode'), ...both('to_raw(eng, &raw, field)', `pack(&raw, ${data}, field)`), ...unchecked(f), signature(name, f, 'decode'), ...both(`unpack(${data}, &raw)`, 'from_raw(&raw, eng, field)')];
}

// ---------------------------------------------------------------------------
// Fixed text

const STATUS = `#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* The same in every codec, so that several can be used together. */
#ifndef ICD_WIRE_STATUS
#define ICD_WIRE_STATUS
typedef enum {
    ICD_WIRE_OK = 0,
    ICD_WIRE_NULL = 1,       /* a pointer is NULL */
    ICD_WIRE_LENGTH = 2,     /* the wrong number of bytes */
    ICD_WIRE_PARITY = 3,     /* a word with the wrong parity */
    ICD_WIRE_LABEL = 4,      /* a word with another label */
    ICD_WIRE_RANGE = 5,      /* a value out of range */
    ICD_WIRE_NAN = 6,        /* not a number */
    ICD_WIRE_UNDEFINED = 7,  /* a count that the enumeration does not list */
    ICD_WIRE_RESERVED = 8,   /* a value that would be sent as an invalid or reserved count */
    ICD_WIRE_NO_INVALID = 9  /* marked as not valid, and there is no count that says so */
} icd_wire_status_t;
/* No field in particular was refused. */
#define ICD_WIRE_NO_FIELD UINT16_C(0xFFFF)
#endif

/* Unless a function returns ICD_WIRE_OK, it writes nothing but *field, which can be NULL. */
`;

const FLOAT_CHECK = `#if FLT_RADIX != 2 || FLT_MANT_DIG != 24 || FLT_MAX_EXP != 128 || DBL_MANT_DIG != 53 || DBL_MAX_EXP != 1024
#error "This code needs IEEE 754 float and double."
#endif
#if defined(__FAST_MATH__) || (defined(__FINITE_MATH_ONLY__) && __FINITE_MATH_ONLY__)
#error "This code needs arithmetic that respects NaN. Compile it without -ffast-math."
#endif
`;

/** The volatile steps keep a compiler from joining them into one, which would round differently from one target to the next. */
const HELPERS = (clip: boolean): [name: string, text: string][] => {
  const low = clip ? '*out = lo; return ICD_WIRE_OK;' : 'return ICD_WIRE_RANGE;';
  const high = clip ? '*out = hi; return ICD_WIRE_OK;' : 'return ICD_WIRE_RANGE;';
  const toReal = (type: 'float' | 'double', most: string): [string, string] => [`icd_to_${type}`, `static icd_wire_status_t icd_to_${type}(double value, double offset, double scale, double lo, double hi, ${type} *out)
{
    volatile double x = value - offset;
    volatile ${type} near;
    if (value != value) { return ICD_WIRE_NAN; }
    x = x / scale;
    if (x < -${most}) { ${low.replace('= lo', `= (${type})lo`)} }
    if (x > ${most}) { ${high.replace('= hi', `= (${type})hi`)} }
    near = (${type})x;
    if ((double)near < lo) { ${low.replace('= lo', `= (${type})lo`)} }
    if ((double)near > hi) { ${high.replace('= hi', `= (${type})hi`)} }
    *out = near;
    return ICD_WIRE_OK;
}
`];
  const bits = (type: 'float' | 'double', n: 32 | 64): [string, string][] => [[`icd_bits_of_${type}`, `static uint${n}_t icd_bits_of_${type}(${type} value)
{
    uint${n}_t bits;
    (void)memcpy(&bits, &value, sizeof bits);
    return bits;
}
`], [`icd_${type}_of_bits`, `static ${type} icd_${type}_of_bits(uint${n}_t bits)
{
    ${type} value;
    (void)memcpy(&value, &bits, sizeof value);
    return value;
}
`]];
  return [
    ['icd_end', `static icd_wire_status_t icd_end(uint16_t *field, uint16_t at, icd_wire_status_t status)
{
    if (field != NULL) { *field = at; }
    return status;
}
`],
    ['icd_odd_ones', `/* 1 when an odd number of bits is set. */
static uint32_t icd_odd_ones(uint32_t x)
{
    x ^= x >> 16;
    x ^= x >> 8;
    x ^= x >> 4;
    x ^= x >> 2;
    x ^= x >> 1;
    return x & UINT32_C(1);
}
`],
    ['icd_to_count', `/* The nearest count, ties away from zero. */
static icd_wire_status_t icd_to_count(double value, double offset, double scale, int64_t lo, int64_t hi, int64_t *out)
{
    const double limit = 9007199254740992.0;
    volatile double x = value - offset;
    int64_t count;
    double rest;
    if (value != value) { return ICD_WIRE_NAN; }
    x = x / scale;
    if (x <= -limit) { ${low} }
    if (x >= limit) { ${high} }
    count = (int64_t)x;
    rest = x - (double)count;
    if (rest >= 0.5) { count += 1; }
    if (rest <= -0.5) { count -= 1; }
    if (count < lo) { ${low} }
    if (count > hi) { ${high} }
    *out = count;
    return ICD_WIRE_OK;
}
`],
    ['icd_from_count', `static double icd_from_count(double count, double scale, double offset)
{
    volatile double x = count * scale;
    x = x + offset;
    return x;
}
`],
    toReal('float', 'FLT_MAX'), toReal('double', 'DBL_MAX'),
    ['icd_from_real', `static icd_wire_status_t icd_from_real(double raw, double scale, double offset, double lo, double hi, double most, double *out)
{
    volatile double x = raw * scale;
    if (raw != raw) { return ICD_WIRE_NAN; }
    if (raw < lo || raw > hi) { return ICD_WIRE_RANGE; }
    x = x + offset;
    if (x < -most || x > most) { return ICD_WIRE_RANGE; }
    *out = x;
    return ICD_WIRE_OK;
}
`],
    ...bits('float', 32), ...bits('double', 64),
  ];
};
