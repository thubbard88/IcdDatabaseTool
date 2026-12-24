-- Stands in for Wireshark, to run a dissector without it: only what the generated code calls, with the checks that
-- Wireshark 4.4 makes in epan/wslua. It shows what the script does, not that Wireshark takes it.
-- wireshark_stub.lua <dissector.lua> <frames.lua>; frames.lua returns { { id =, extended =, data = {}, sent = }, ... }.
if not math.type then print("Lua 5.3 or later is needed") os.exit(3) end

local seen, protos, tables, out = {}, {}, {}, {}
local function name_ok(s) assert(s:match("^[%w_%-%.]+$") and not s:match("%.%.") and not s:match("^%.") and not s:match("%.$"), "bad name " .. s) end

local function integer(signed)
    return { new = function(low, high)
        assert(math.type(low) == "integer" and low >= 0 and low < 1 << 32 and math.type(high) == "integer" and high >= 0 and high < 1 << 32)
        return { wide = signed and "int64" or "uint64", text = string.format(signed and "%d" or "%s", signed and (high << 32 | low) or (function()
            local n = high << 32 | low
            if n >= 0 then return n end
            local q = (n >> 1) // 5
            return string.format("%d%d", q, n - q * 10)
        end)()) }
    end }
end
Int64, UInt64 = integer(true), integer(false)
base = { DEC = 1 }
expert = { group = { MALFORMED = 1, PROTOCOL = 2 }, severity = { ERROR = 1, WARN = 2, NOTE = 3 } }

local function field(type)
    return function(abbr, name, _, values)
        name_ok(abbr)
        assert(not seen[abbr], abbr .. " twice")
        assert(name ~= "", "empty name")
        for k, v in pairs(values or {}) do assert(math.type(k) == "integer" and _G.type(v) == "string") end
        seen[abbr] = true
        return { abbr = abbr, type = type }
    end
end
ProtoField = { string = field("string"), int64 = field("int64"), uint64 = field("uint64"), float = field("float"), double = field("double"), bool = field("bool") }
ProtoExpert = { new = function(abbr, text, group, severity)
    name_ok(abbr)
    assert(not seen[abbr] and text ~= "" and group and severity)
    seen[abbr] = true
    return { expert = abbr }
end }
function Proto(name, about)
    name_ok(name)
    assert(name == name:lower() and about ~= "" and not protos[name] and not protos["about " .. about], "protocol twice: " .. name)
    protos[name], protos["about " .. about] = true, true
    return { proto = name }
end
DissectorTable = { get = function(name)
    assert(name == "can.id" or name == "can.extended_id")
    tables[name] = tables[name] or {}
    return { add = function(_, id, proto) assert(proto.dissector and math.type(id) == "integer" and not tables[name][id]) tables[name][id] = proto end }
end }

local function tvb_of(data, sent)
    local tvb = { reported_len = function() return sent end, len = function() return #data end }
    return setmetatable(tvb, { __call = function(_, first, size)
        first, size = first or 0, size or #data
        assert(first >= 0 and first + size <= #data, "outside the bytes")
        return { range = true, uint = function() assert(size >= 1 and size <= 4) local n = 0 for i = 1, size do n = n << 8 | data[first + i] end return n end }
    end })
end

local current
local function has(list, x) for _, y in ipairs(list) do if x == y then return true end end return false end
local function text_of(kind, v)
    if kind == "int64" or kind == "uint64" then assert(v.wide == kind, "wrong integer") return v.text end
    if kind == "bool" then assert(type(v) == "boolean") return v and "1" or "0" end
    if kind == "string" then assert(type(v) == "string") return v end
    assert(math.type(v) == "float")
    return string.format("%.17g", v)
end
local function item()
    local t = {}
    function t:add(what, range, value)
        if what.range then assert(type(range) == "string") return item() end
        if what.proto then return item() end
        assert(has(current.fields, what), "not registered")
        if not (type(range) == "table" and range.range) then value = range end
        out[#out + 1] = what.abbr .. "=" .. text_of(what.type, value)
        return item()
    end
    function t:set_text(s) assert(type(s) == "string") return t end
    function t:append_text(s) assert(type(s) == "string") return t end
    function t:set_generated() return t end
    function t:add_proto_expert_info(e, s)
        assert(has(current.experts, e) and type(s) == "string")
        out[#out + 1] = e.expert .. "=" .. s
        return t
    end
    return t
end

dofile(arg[1])
for _, f in ipairs(dofile(arg[2])) do
    current = assert(tables[f.extended and "can.extended_id" or "can.id"][f.id], "no dissector for the ID")
    out = {}
    current.dissector(tvb_of(f.data, f.sent or #f.data), { cols = { info = { append = function(_, s) assert(type(s) == "string") end } } }, item())
    print(table.concat(out, "\t"))
end
