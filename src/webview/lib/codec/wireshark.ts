import { busNamespace } from '../codegen';
import type { Bus } from '../../model/types';
import { runs } from './cCodec';
import { byCount, cleanText, incompleteText, type Identity } from './text';
import { isPlain, type WireBus, type WireField } from './wireFrames';

/**
 * Writes a Wireshark dissector in Lua for the frames of a CAN or CAN FD bus. The frames are a table, and RUNTIME below is
 * what works on it. It judges a frame as the C code does. What it covers is in docs/wire-codecs.md.
 */

/** Goes up with every change to what is generated from the same design. */
export const WIRESHARK_VERSION = 1;
export const wiresharkFileName = (busName: string) => `icd_${busNamespace(busName)}_wireshark.lua`;
export const hasDissector = (bus: Pick<Bus, 'protocol'>) => bus.protocol === 'CAN' || bus.protocol === 'CAN FD';

/** Filter names have no capitals before the first dot. */
const protoName = (bus: string, frame: string) => `icd_${busNamespace(bus)}_${frame}`.toLowerCase();

/** The bus, if its protocol has a dissector. That IDs and names differ, also without capitals, is a rule of `wireFrames`. */
export const dissectable = (w: WireBus): WireBus => (w.problems.length || hasDissector(w) ? w
  : { ...w, frames: [], refused: [], problems: [`Dissectors are made for CAN and CAN FD. ${w.bus} is ${w.protocol}, and the design does not say how a capture holds its words.`] });

const text = (s: string) => `"${[...cleanText(s)].map((c) => {
  const n = c.codePointAt(0)!;
  return c === '"' || c === '\\' ? `\\${c}` : n < 127 ? c : `\\u{${n.toString(16)}}`;
}).join('')}"`;
const real = (n: number) => { const s = String(n === 0 ? 0 : n); return /[.e]/.test(s) ? s : `${s}.0`; };

function fieldText(x: WireField): string {
  const at = x.bits.map((p) => Math.floor(p / 8));
  const first = Math.min(...at);
  return `{ ${[
    `name = ${text(x.name)}`, `title = ${text(x.title || x.name)}`, ...(x.unit ? [`unit = ${text(x.unit)}`] : []), `first = ${first}`, `size = ${Math.max(...at) - first + 1}`,
    `bits = ${x.bits.length}`, `pieces = { ${runs(x.bits, 8).map((r) => `{ ${r.unit}, ${r.at}, ${r.from}, ${r.len} }`).join(', ')} }`,
    `raw = ${text(x.raw.kind === 'float' ? x.raw.type : x.raw.kind)}`, `value = ${text(x.value.kind === 'real' ? x.value.type : x.value.kind)}`,
    `scale = ${real(x.scale)}`, `offset = ${real(x.offset)}`, ...(isPlain(x) ? ['plain = true'] : []),
    ...(x.range ? [`low = ${x.range.from}`, `high = ${x.range.to}`] : x.limits ? [`low = ${real(x.limits.min)}`, `high = ${real(x.limits.max)}`] : []),
    ...(x.values ? [`values = { ${byCount(x).map((v) => `[${v.count}] = ${text(v.name)}`).join(', ')} }`] : []),
    `invalid = { ${x.invalid.join(', ')} }`, `reserved = { ${x.reserved.map((r) => `{ ${r.from}, ${r.to} }`).join(', ')} }`,
  ].join(', ')} }`;
}

export function wiresharkScript(w: WireBus, id: Identity): string {
  return [
    '-- Wireshark dissector. Do not edit.',
    ...[...incompleteText(w), `${w.bus} (${w.protocol})`, `Source: ${id.source}`, `Generator: ${id.generator}`, 'Needs Wireshark 4.4 or later. What it shows: docs/wire-codecs.md of ICD Workbench.'].map((l) => `-- ${cleanText(l)}`.trimEnd()), '',
    ...(w.refused.length ? ['if not os.getenv("ICD_WIRE_ALLOW_INCOMPLETE") then', '    error("This dissector is incomplete and not for integration. The reasons are at the top of the file.")', 'end', ''] : []),
    `local SOURCE = ${text(id.source)}`, `local GENERATOR = ${text(id.generator)}`, '',
    'local FRAMES = {',
    ...w.frames.flatMap((f) => [
      '    {', `        proto = ${text(protoName(w.bus, f.name))}, title = ${text(f.title)}, about = ${text(`${w.bus} ${f.title} (${f.frameId})`)},`,
      `        id = ${f.address}, extended = ${!!f.extended}, bytes = ${f.bytes},`, '        fields = {', ...f.fields.map((x) => `            ${fieldText(x)},`), '        },', '    },',
    ]),
    '}', '', RUNTIME.trim(), '',
  ].join('\n');
}

/** Fixed text. The order of the checks is that of the C code, so that the first fault is the same one. */
const RUNTIME = `
local MOST = { float = 3.4028234663852886e38, double = 1.7976931348623157e308 }

local function real(x, kind)
    if kind == "float" then return (string.unpack("<f", string.pack("<f", x))) end
    return x
end

-- The bits of a value as one integer. With 64 bits an unsigned one can look negative.
local function bits_of(tvb, f)
    local bits = 0
    for _, p in ipairs(f.pieces) do
        bits = bits | (((tvb(p[1], 1):uint() >> p[2]) & ((1 << p[4]) - 1)) << p[3])
    end
    return bits
end

local function count_of(f, bits)
    if f.raw == "signed" and f.bits < 64 and bits >> (f.bits - 1) == 1 then return bits - (1 << f.bits) end
    return bits
end

local function below(f, a, b)
    if f.raw == "unsigned" then return math.ult(a, b) end
    return a < b
end

-- What a count says: its state, and its engineering value if it has one.
local function judge(f, count)
    for _, n in ipairs(f.invalid) do
        if count == n then return "invalid" end
    end
    for _, r in ipairs(f.reserved) do
        if not below(f, count, r[1]) and not below(f, r[2], count) then return "reserved" end
    end
    if f.values then
        if not f.values[count] then return "UNDEFINED" end
    elseif f.low and (below(f, count, f.low) or below(f, f.high, count)) then
        return "RANGE"
    end
    if f.value == "bool" then return "valid", count ~= 0 end
    if f.value == "enum" or (f.value == "integer" and f.plain) then return "valid", count end
    local x = (count + 0.0) * f.scale + f.offset
    if f.value == "integer" then return "valid", math.tointeger(x) end
    return "valid", real(x, f.value)
end

local function judge_real(f, raw)
    local most = MOST[f.raw]
    if raw ~= raw then return "NAN" end
    if raw < (f.low or -most) or raw > (f.high or most) then return "RANGE" end
    local x = raw * f.scale + f.offset
    if x < -MOST[f.value] or x > MOST[f.value] then return "RANGE" end
    return "valid", real(x, f.value)
end

local SAYS = {
    invalid = "not valid", reserved = "reserved", UNDEFINED = "not a value of the enumeration", RANGE = "out of range", NAN = "not a number",
}

-- An integer as Wireshark wants it for a field of 64 bits.
local function wide(kind, n)
    return kind.new(n & 0xFFFFFFFF, (n >> 32) & 0xFFFFFFFF)
end

local function register(frame)
    local proto = Proto(frame.proto, frame.about)
    local at = frame.proto .. "."
    -- A name in the design has no hyphen, so none of these is taken.
    local source = ProtoField.string(at .. "design-source", "Source")
    local status = ProtoField.string(at .. "codec-status", "Result of the codec")
    local refused = ProtoField.string(at .. "codec-field", "Refused field")
    local fields = { source, status, refused }
    for _, f in ipairs(frame.fields) do
        local integer = f.raw == "signed" and ProtoField.int64 or ProtoField.uint64
        if MOST[f.raw] then
            f.show_raw = ProtoField[f.raw](at .. f.name .. ".raw", "Raw value")
        else
            f.show_raw = integer(at .. f.name .. ".raw", "Count")
        end
        if MOST[f.value] then
            f.show = ProtoField[f.value](at .. f.name, f.title)
        elseif f.value == "bool" then
            f.show = ProtoField.bool(at .. f.name, f.title)
        elseif f.value == "integer" and not f.plain then
            f.show = ProtoField.int64(at .. f.name, f.title)
        else
            f.show = integer(at .. f.name, f.title, base.DEC, f.values)
        end
        f.show_state = ProtoField.string(at .. f.name .. ".state", "State")
        fields[#fields + 1] = f.show_raw
        fields[#fields + 1] = f.show
        fields[#fields + 1] = f.show_state
    end
    proto.fields = fields
    local wrong_length = ProtoExpert.new(at .. "wrong-length", "Wrong length", expert.group.MALFORMED, expert.severity.ERROR)
    local wrong_value = ProtoExpert.new(at .. "wrong-value", "Value refused", expert.group.PROTOCOL, expert.severity.WARN)
    local no_value = ProtoExpert.new(at .. "no-value", "No valid value", expert.group.PROTOCOL, expert.severity.NOTE)
    proto.experts = { wrong_length, wrong_value, no_value }

    function proto.dissector(tvb, pinfo, tree)
        local top = tree:add(proto, tvb())
        top:set_text(frame.about)
        top:add(source, SOURCE .. ", " .. GENERATOR):set_generated()
        pinfo.cols.info:append(" " .. frame.title)
        local sent, held = tvb:reported_len(), tvb:len()
        if sent ~= frame.bytes or held < frame.bytes then
            top:add(status, "LENGTH"):set_generated()
            local said = string.format("%d bytes were sent, but the design has %d. Nothing is decoded.", sent, frame.bytes)
            if sent == frame.bytes then said = string.format("The capture holds only %d of %d bytes. Nothing is decoded.", held, sent) end
            top:add_proto_expert_info(wrong_length, said)
            return
        end
        local first
        for _, f in ipairs(frame.fields) do
            local range = tvb(f.first, f.size)
            local bits = bits_of(tvb, f)
            local state, value, raw
            if MOST[f.raw] then
                if f.raw == "float" then raw = string.unpack("<f", string.pack("<I4", bits)) else raw = string.unpack("<d", string.pack("<i8", bits)) end
                state, value = judge_real(f, raw)
            else
                local count = count_of(f, bits)
                state, value = judge(f, count)
                raw = wide(f.raw == "signed" and Int64 or UInt64, count)
            end
            local item
            if state == "valid" then
                if f.value == "integer" or f.value == "enum" then value = f.plain and raw or wide(Int64, value) end
                item = top:add(f.show, range, value)
                if f.unit then item:append_text(" " .. f.unit) end
            else
                item = top:add(range, f.title .. ": " .. SAYS[state])
                if state == "invalid" or state == "reserved" then
                    item:add_proto_expert_info(no_value, f.title .. " is " .. SAYS[state])
                else
                    item:add_proto_expert_info(wrong_value, f.title .. " is " .. SAYS[state])
                    first = first or { state, f.name }
                end
            end
            item:add(f.show_raw, range, raw)
            item:add(f.show_state, range, state):set_generated()
        end
        top:add(status, first and first[1] or "OK"):set_generated()
        if first then top:add(refused, first[2]):set_generated() end
    end

    DissectorTable.get(frame.extended and "can.extended_id" or "can.id"):add(frame.id, proto)
end

for _, frame in ipairs(FRAMES) do register(frame) end
`;
