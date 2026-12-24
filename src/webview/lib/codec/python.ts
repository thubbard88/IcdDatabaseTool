import { busNamespace } from '../codegen';
import { refusedName } from '../codeNames';
import { labelByte, runs, type CodecOptions } from './cCodec';
import { byCount, cleanText, incompleteText, type Identity } from './text';
import { bitCounts, isPlain, mayBeInvalid, rangeCounts, type WireBus, type WireField, type WireFrame } from './wireFrames';

/**
 * Writes the wire codecs of a bus as one Python module. The names of the design become classes, functions and
 * attributes; everything else about a frame is a table, and RUNTIME below is what works on it. It gives the results of
 * the C code. The rules are in docs/wire-codecs.md.
 */

/** Goes up with every change to what is generated from the same design. */
export const PYTHON_VERSION = 1;
export const pythonFileName = (busName: string) => `icd_${busNamespace(busName)}_codec.py`;

const KEYWORDS = new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '));
/** Names that Python has without an import. An enumeration of the design becomes a class, which would hide one. */
const BUILT_IN = new Set(`
  abs aiter all anext any ascii bin bool breakpoint bytearray bytes callable chr classmethod compile complex copyright credits delattr dict dir divmod enumerate eval exec exit
  filter float format frozenset getattr globals hasattr hash help hex id input int isinstance issubclass iter len license list locals map max memoryview min next
  object oct open ord pow print property quit range repr reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip Ellipsis NotImplemented
`.trim().split(/\s+/));
/** What an integer and an enumeration of Python have already, which a value cannot be called. */
const ENUM_HAS = new Set('mro name value real imag numerator denominator conjugate bit_length bit_count to_bytes from_bytes as_integer_ratio is_integer'.split(' '));

type Use = 'member' | 'class' | 'value';
/** Why Python cannot use a name, or undefined when it can. An attribute stands behind a dot, so it hides no built-in name. */
function refusedPython(name: string, use: Use): string | undefined {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return refusedName(name, false) ?? 'it is not a name';
  if (KEYWORDS.has(name)) return 'it is a reserved word in Python';
  if (name.startsWith('__')) return 'Python changes names that start with two underscores';
  if (use === 'class' && (BUILT_IN.has(name) || /(Error|Exception|Warning|Exit|Interrupt|Iteration|Group)$/.test(name))) return 'it is a built-in name of Python';
  if (use === 'value' && (ENUM_HAS.has(name) || /^_.*_$/.test(name))) return 'an enumeration of Python has it already';
  return undefined;
}

const FUNCTIONS = ['to_raw', 'pack', 'unpack', 'from_raw', 'encode', 'decode'] as const;

/** The frames that have names Python takes, each used once. The others are refused. */
export function withPythonNames(w: WireBus): WireBus {
  const taken = new Map([...OWN].map((x) => [x, 'the module itself']));
  const out: WireBus = { ...w, frames: [], refused: [...w.refused] };
  for (const f of w.frames) {
    const reasons: string[] = [];
    const check = (name: string, use: Use) => { const why = refusedPython(name, use); if (why) reasons.push(`${name} cannot be used as a name in Python: ${why}.`); };
    const members = new Set<string>();
    for (const x of f.fields) for (const name of [x.name, ...(mayBeInvalid(x) ? [`${x.name}_valid`] : [])]) {
      check(name, 'member');
      if (members.has(name)) reasons.push(`Two members would be named ${name}.`);
      members.add(name);
    }
    const mine = new Map<string, string>();
    const declare = (symbol: string, as: string) => {
      const other = taken.get(symbol) ?? mine.get(symbol);
      if (other !== undefined && other !== as) reasons.push(`${symbol} is already declared by ${other}.`);
      mine.set(symbol, as);
    };
    for (const end of ['raw', 'eng', ...FUNCTIONS]) { check(`${f.name}_${end}`, 'member'); declare(`${f.name}_${end}`, f.frameId); }
    for (const x of f.fields) if (x.value.kind === 'enum') {
      check(x.value.type, 'class');
      declare(x.value.type, `enumeration ${x.value.type}: ${JSON.stringify(x.values)}`);
      for (const v of x.values!) check(v.name, 'value');
      if (new Set(x.values!.map((v) => v.name)).size < x.values!.length) reasons.push(`${x.value.type} has two values with the same name.`);
    }
    if (reasons.length) out.refused.push({ frameId: f.frameId, messageId: f.messageId, title: f.title, reasons: [...new Set(reasons)] });
    else { mine.forEach((as, symbol) => taken.set(symbol, as)); out.frames.push(f); }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Literals. Text of the design is only ever a string or a comment.

const text = (s: string) => `"${[...cleanText(s)].map((c) => {
  const n = c.codePointAt(0)!;
  if (c === '"' || c === '\\') return `\\${c}`;
  return n < 127 ? c : n > 0xffff ? `\\U${n.toString(16).padStart(8, '0')}` : `\\u${n.toString(16).padStart(4, '0')}`;
}).join('')}"`;
const real = (n: number) => { const s = String(n === 0 ? 0 : n); return /[.e]/.test(s) ? s : `${s}.0`; };
const tuple = (items: string[]) => (items.length === 1 ? `(${items[0]},)` : `(${items.join(', ')})`);
const truth = (b: boolean) => (b ? 'True' : 'False');

function fieldText(f: WireFrame, x: WireField): string {
  const counts = x.raw.kind === 'float' ? undefined : rangeCounts(x);
  const can = x.raw.kind === 'float' ? undefined : bitCounts(x);
  return `WireField(${[
    `name=${text(x.name)}`, `title=${text(x.title)}`, `unit=${text(x.unit ?? '')}`, `signal_id=${text(x.signalId ?? '')}`,
    `bits=${x.bits.length}`, `pieces=${tuple(runs(x.bits, f.bytes * 8).map((r) => tuple([r.at, r.from, r.len].map(String))))}`,
    `raw=${text(x.raw.kind === 'float' ? x.raw.type : x.raw.kind)}`, `value=${text(x.value.kind === 'real' ? x.value.type : x.value.kind)}`,
    `scale=${real(x.scale)}`, `offset=${real(x.offset)}`, `plain=${truth(isPlain(x))}`,
    ...(counts ? [`low=${counts.from}`, `high=${counts.to}`, `least=${can!.from}`, `most=${can!.to}`]
      : x.limits ? [`low=${real(x.limits.min)}`, `high=${real(x.limits.max)}`] : [`low=-_MOST[${text(x.raw.type)}]`, `high=_MOST[${text(x.raw.type)}]`]),
    ...(x.values ? [`values={${byCount(x).map((v) => `${v.count}: ${text(v.name)}`).join(', ')}}`] : []),
    ...(x.invalid.length ? [`invalid=${tuple(x.invalid.map(String))}`] : []),
    ...(x.reserved.length ? [`reserved=${tuple(x.reserved.map((r) => `(${r.from}, ${r.to})`))}`] : []),
  ].join(', ')})`;
}

const pyType = (x: WireField) => (x.value.kind === 'bool' ? 'bool' : x.value.kind === 'real' ? 'float' : 'int');
const note = (parts: (string | undefined)[]) => { const s = parts.filter(Boolean).join('; '); return s ? `  # ${cleanText(s)}` : ''; };

function frameCode(f: WireFrame, options: CodecOptions): string[] {
  const n = f.name;
  const word = f.protocol === 'ARINC 429';
  const wire = word ? 'int' : 'bytes';
  const enums = f.fields.filter((x) => x.value.kind === 'enum');
  return [
    '', `FRAMES[${text(n)}] = WireFrame(`,
    `    name=${text(n)}, title=${text(f.title)}, protocol=${text(f.protocol)}, address=${f.address}, extended=${f.extended === undefined ? 'None' : truth(f.extended)}, bytes=${f.bytes}, rate_hz=${real(f.rateHz)},`,
    ...(word ? [`    label=0x${labelByte(f, options).toString(16).toUpperCase().padStart(2, '0')}, parity=(${f.parity!.bit}, ${f.parity!.kind === 'odd' ? 1 : 0}),`] : []),
    '    fields=(', ...f.fields.map((x) => `        ${fieldText(f, x)},`), '    ),', ')',
    ...(enums.length ? [`_ENUMS[${text(n)}] = {${enums.map((x) => `${text(x.name)}: ${x.value.type}`).join(', ')}}`] : []), '', '',
    '@dataclasses.dataclass', `class ${n}_raw:`, '    """Counts, as on the bus."""', '', ...f.fields.map((x) => `    ${x.name}: ${x.raw.kind === 'float' ? 'float' : 'int'}`), '', '',
    '@dataclasses.dataclass', `class ${n}_eng:`, '    """Engineering values."""', '',
    ...f.fields.flatMap((x) => [`    ${x.name}: ${pyType(x)}${note([x.unit, x.value.kind === 'enum' ? x.value.type : undefined])}`, ...(mayBeInvalid(x) ? [`    ${x.name}_valid: bool  # False: ${x.name} has no meaning`] : [])]), '', '',
    `def ${n}_to_raw(eng: ${n}_eng) -> ${n}_raw:`, `    return ${n}_raw(*_to_raw(FRAMES[${text(n)}], _own(eng, ${n}_eng)))`, '', '',
    `def ${n}_pack(raw: ${n}_raw) -> ${wire}:`, `    return ${word ? '_pack_word' : '_pack_bytes'}(FRAMES[${text(n)}], _own(raw, ${n}_raw))`, '', '',
    `def ${n}_unpack(${word ? 'word: int' : 'data: bytes'}) -> ${n}_raw:`, `    return ${n}_raw(*${word ? '_unpack_word' : '_unpack_bytes'}(FRAMES[${text(n)}], ${word ? 'word' : 'data'}))`, '', '',
    `def ${n}_from_raw(raw: ${n}_raw) -> ${n}_eng:`, `    return ${n}_eng(**_from_raw(FRAMES[${text(n)}], _own(raw, ${n}_raw)))`, '', '',
    `def ${n}_encode(eng: ${n}_eng) -> ${wire}:`, `    return ${n}_pack(${n}_to_raw(eng))`, '', '',
    `def ${n}_decode(${word ? 'word: int' : 'data: bytes'}) -> ${n}_eng:`, `    return ${n}_from_raw(${n}_unpack(${word ? 'word' : 'data'}))`, '',
  ];
}

export function pythonModule(w: WireBus, options: CodecOptions, id: Identity): string {
  const enums = new Map(w.frames.flatMap((f) => f.fields).filter((x) => x.value.kind === 'enum').map((x) => [x.value.type, x]));
  return [
    // Python looks for the encoding of a file in its first two lines, so no text of the design is there.
    '# Wire codecs. Do not edit.', '#',
    ...[...incompleteText(w), `${w.bus} (${w.protocol})`, `Source: ${id.source}`, `Generator: ${id.generator}`, `Options: ${id.options}`, 'What the functions do, and what is left to you: docs/wire-codecs.md of ICD Workbench.'].map((l) => `# ${cleanText(l)}`.trimEnd()), '',
    RUNTIME.trim(), '',
    `BUS = ${text(w.bus)}`, `PROTOCOL = ${text(w.protocol)}`, `SOURCE = ${text(id.source)}`, `GENERATOR = ${text(id.generator)}`, `OPTIONS = ${text(id.options)}`,
    `COMPLETE = ${truth(!w.refused.length)}`, `_CLIP = ${truth(options.outOfRange === 'clip')}`, '',
    'if not COMPLETE and "ICD_WIRE_ALLOW_INCOMPLETE" not in os.environ:',
    '    raise ImportError("This codec is incomplete and not for integration. The reasons are at the top of the file.")', '',
    ...[...enums].flatMap(([type, x]) => ['', `class ${type}(enum.IntEnum):`, ...x.values!.map((v) => `    ${v.name} = ${v.count}`), '']),
    ...w.frames.flatMap((f) => frameCode(f, options)),
  ].join('\n');
}

/** Fixed text. The order of the checks is that of the C code, so that the first fault is the same one. */
const RUNTIME = `
import dataclasses
import enum
import operator
import os
import struct
from typing import Any, Dict, List, Mapping, Optional, Tuple


class WireStatus(enum.IntEnum):
    """The numbers of the C code."""

    OK = 0
    LENGTH = 2  # the wrong number of bytes
    PARITY = 3  # a word with the wrong parity
    LABEL = 4  # a word with another label
    RANGE = 5  # a value out of range
    NAN = 6  # not a number
    UNDEFINED = 7  # a count that the enumeration does not list
    RESERVED = 8  # a value that would be sent as an invalid or reserved count
    NO_INVALID = 9  # marked as not valid, and there is no count that says so


class WireError(ValueError):
    """A value or data that is refused. A wrong type in Python is a TypeError."""

    def __init__(self, status: WireStatus, field: Optional[str] = None, index: Optional[int] = None) -> None:
        super().__init__(status, field, index)
        self.status = status
        self.field = field  # name of the field that was refused
        self.index = index  # its number, counted from 0

    def __str__(self) -> str:
        return self.status.name if self.field is None else "%s: %s" % (self.status.name, self.field)


@dataclasses.dataclass(frozen=True)
class WireField:
    name: str
    title: str
    unit: str
    signal_id: str
    bits: int
    pieces: Tuple[Tuple[int, int, int], ...]  # lowest bit in the frame, lowest bit in the value, number of bits
    raw: str  # unsigned, signed, float or double
    value: str  # integer, float, double, bool or enum
    scale: float  # engineering value = count * scale + offset
    offset: float
    plain: bool  # the engineering value is the count
    low: Any  # counts that may be sent, or raw values for a raw float
    high: Any
    least: int = 0  # counts that the bits can hold
    most: int = 0
    values: Optional[Mapping[int, str]] = None  # every count that has a meaning
    invalid: Tuple[int, ...] = ()
    reserved: Tuple[Tuple[int, int], ...] = ()


@dataclasses.dataclass(frozen=True)
class WireFrame:
    name: str
    title: str
    protocol: str
    address: int
    extended: Optional[bool]
    bytes: int
    rate_hz: float
    fields: Tuple[WireField, ...]
    label: int = 0  # bits 1 to 8 of a word
    parity: Tuple[int, int] = (0, 0)  # bit, and 1 for odd


FRAMES: Dict[str, WireFrame] = {}
_ENUMS: Dict[str, Dict[str, Any]] = {}
_MOST = {"float": 3.4028234663852886e38, "double": 1.7976931348623157e308}


def _own(value: Any, kind: Any) -> Any:
    if not isinstance(value, kind):
        raise TypeError("expected %s, not %s" % (kind.__name__, type(value).__name__))
    return value


def _real(value: Any, kind: str) -> float:
    if isinstance(value, (str, bytes, bytearray)):
        raise TypeError("expected a number, not %s" % type(value).__name__)
    try:
        number = float(value)
        return struct.unpack("<f", struct.pack("<f", number))[0] if kind == "float" else number
    except OverflowError:
        return float("inf") if value > 0 else float("-inf")


def _is_code(f: WireField, count: int) -> bool:
    return count in f.invalid or any(first <= count <= last for first, last in f.reserved)


def _limit(f: WireField, i: int, value: Any, low: bool) -> Any:
    if not _CLIP:
        raise WireError(WireStatus.RANGE, f.name, i)
    return f.low if low else f.high


def _raw_real(f: WireField, i: int, given: Any) -> float:
    value = _real(given, f.value)
    if value != value:
        raise WireError(WireStatus.NAN, f.name, i)
    x = (value - f.offset) / f.scale
    if x < -_MOST[f.raw]:
        return _limit(f, i, x, True)
    if x > _MOST[f.raw]:
        return _limit(f, i, x, False)
    x = _real(x, f.raw)
    if x < f.low:
        return _limit(f, i, x, True)
    if x > f.high:
        return _limit(f, i, x, False)
    return x


def _nearest(f: WireField, i: int, given: Any) -> int:
    """The nearest count, ties away from zero."""
    value = _real(given, f.value) if f.value != "integer" else _real(operator.index(given), "double")
    if value != value:
        raise WireError(WireStatus.NAN, f.name, i)
    x = (value - f.offset) / f.scale
    if x <= -9007199254740992.0:
        return _limit(f, i, x, True)
    if x >= 9007199254740992.0:
        return _limit(f, i, x, False)
    count = int(x)
    rest = x - count
    if rest >= 0.5:
        count += 1
    if rest <= -0.5:
        count -= 1
    return count


def _count(f: WireField, i: int, given: Any) -> int:
    if f.value == "bool":
        count = 1 if operator.index(given) else 0
    elif f.values is not None or (f.value == "integer" and f.plain):
        count = operator.index(given)
    else:
        count = _nearest(f, i, given)
    if f.values is None:
        if count < f.low:
            count = _limit(f, i, count, True)
        elif count > f.high:
            count = _limit(f, i, count, False)
    if _is_code(f, count):
        raise WireError(WireStatus.RESERVED, f.name, i)
    if f.values is not None and count not in f.values:
        raise WireError(WireStatus.UNDEFINED, f.name, i)
    return count


def _to_raw(frame: WireFrame, eng: Any) -> List[Any]:
    out: List[Any] = []
    for i, f in enumerate(frame.fields):
        given = getattr(eng, f.name)
        if f.raw in _MOST:
            out.append(_raw_real(f, i, given))
        elif (f.invalid or f.reserved) and not getattr(eng, f.name + "_valid"):
            if not f.invalid:
                raise WireError(WireStatus.NO_INVALID, f.name, i)
            out.append(f.invalid[0])
        else:
            out.append(_count(f, i, given))
    return out


def _from_raw(frame: WireFrame, raw: Any) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for i, f in enumerate(frame.fields):
        given = getattr(raw, f.name)
        if f.raw in _MOST:
            x = _real(given, f.raw)
            if x != x:
                raise WireError(WireStatus.NAN, f.name, i)
            if x < f.low or x > f.high:
                raise WireError(WireStatus.RANGE, f.name, i)
            x = x * f.scale + f.offset
            if x < -_MOST[f.value] or x > _MOST[f.value]:
                raise WireError(WireStatus.RANGE, f.name, i)
            out[f.name] = _real(x, f.value)
            continue
        count = operator.index(given)
        if f.invalid or f.reserved:
            out[f.name] = False if f.value == "bool" else 0.0 if f.value in _MOST else 0
            out[f.name + "_valid"] = not _is_code(f, count)
            if _is_code(f, count):
                continue
        if f.values is not None:
            if count not in f.values:
                raise WireError(WireStatus.UNDEFINED, f.name, i)
        elif count < f.low or count > f.high:
            raise WireError(WireStatus.RANGE, f.name, i)
        if f.value == "bool":
            out[f.name] = count != 0
        elif f.value == "enum":
            out[f.name] = _ENUMS[frame.name][f.name](count)
        elif f.value == "integer":
            out[f.name] = count if f.plain else int(float(count) * f.scale + f.offset)
        else:
            out[f.name] = _real(float(count) * f.scale + f.offset, f.value)
    return out


def _pack(frame: WireFrame, raw: Any) -> int:
    whole = 0
    for i, f in enumerate(frame.fields):
        given = getattr(raw, f.name)
        if f.raw in _MOST:
            code = "<f" if f.raw == "float" else "<d"
            bits = int.from_bytes(struct.pack(code, _real(given, f.raw)), "little")
        else:
            bits = operator.index(given)
            if bits < f.least or bits > f.most:
                raise WireError(WireStatus.RANGE, f.name, i)
        for at, start, size in f.pieces:
            whole |= ((bits >> start) & ((1 << size) - 1)) << at
    return whole


def _unpack(frame: WireFrame, whole: int) -> List[Any]:
    out: List[Any] = []
    for f in frame.fields:
        bits = 0
        for at, start, size in f.pieces:
            bits |= ((whole >> at) & ((1 << size) - 1)) << start
        if f.raw in _MOST:
            out.append(struct.unpack("<f" if f.raw == "float" else "<d", bits.to_bytes(f.bits // 8, "little"))[0])
        else:
            out.append(bits - (1 << f.bits) if f.raw == "signed" and bits >> (f.bits - 1) else bits)
    return out


def _pack_bytes(frame: WireFrame, raw: Any) -> bytes:
    return _pack(frame, raw).to_bytes(frame.bytes, "little")


def _unpack_bytes(frame: WireFrame, data: Any) -> List[Any]:
    data = memoryview(data).tobytes()
    if len(data) != frame.bytes:
        raise WireError(WireStatus.LENGTH)
    return _unpack(frame, int.from_bytes(data, "little"))


def _pack_word(frame: WireFrame, raw: Any) -> int:
    word = _pack(frame, raw) | frame.label
    bit, odd = frame.parity
    return word if bin(word).count("1") % 2 == odd else word | 1 << bit


def _unpack_word(frame: WireFrame, word: Any) -> List[Any]:
    word = operator.index(word)
    if word < 0 or word >> 32:
        raise WireError(WireStatus.LENGTH)
    if bin(word).count("1") % 2 != frame.parity[1]:
        raise WireError(WireStatus.PARITY)
    if word & 0xFF != frame.label:
        raise WireError(WireStatus.LABEL)
    return _unpack(frame, word)

`;

/** What the module has at its top level already. */
const OWN = new Set([
  ...[...RUNTIME.matchAll(/^(?:class |def |import )?([A-Za-z_]\w*)(?=[(:]| = |$)/gm)].map((m) => m[1]),
  'Any', 'Dict', 'List', 'Mapping', 'Optional', 'Tuple', 'BUS', 'PROTOCOL', 'SOURCE', 'GENERATOR', 'OPTIONS', 'COMPLETE', '_CLIP',
]);
