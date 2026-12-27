/** Built-in header templates for code generation. Read only in the UI. */

export type CodeLanguage = 'c' | 'cpp';

export interface CodeTemplate {
  id: string;
  lang: CodeLanguage;
  name: string;
  text: string;
}

const C_TEMPLATE = `/* {{ bus.name }} messages. Generated from {{ icd.source }}. Do not edit.
 * Decoded contents, not a wire image: unpack field by field. */
#ifndef ICD_{{ bus.ident }}_H
#define ICD_{{ bus.ident }}_H

#include <stdbool.h>
#include <stdint.h>
{% for f in includes %}
#include "{{ f }}"
{% endfor %}

{% for e in enums %}
{% if e.payload %}
typedef {{ e.payload }}_t {{ bus.ident }}_{{ e.name }}_t;
{% for v in e.values %}
#define {{ bus.ident }}_{{ e.name | snake | upper }}_{{ v.name }} {{ e.payload | snake | upper }}_{{ v.name }}
{% endfor %}
{% else %}
typedef enum {
{% for v in e.values %}
    {{ bus.ident }}_{{ e.name | snake | upper }}_{{ v.name }} = {{ v.value }},
{% endfor %}
} {{ bus.ident }}_{{ e.name }}_t;
{% endif %}

{% endfor %}
{% for m in messages %}
/* {{ m.icd_id }}, {{ m.rate_hz }} Hz, {{ m.bytes }} bytes */
{% for s in m.shares %}
/* {{ s }} Check the SDI where the word is decoded. */
{% endfor %}
#define {{ bus.ident }}_{{ m.name | upper }}_ID {{ m.id }}u

{% if m.payload %}
typedef {{ m.payload }}_t {{ bus.ident }}_{{ m.name }}_t;
{% else %}
typedef struct {
{% for f in m.fields %}
    {{ f.type }} {{ f.name }}; /* {{ f.note }} */
{% endfor %}
} {{ bus.ident }}_{{ m.name }}_t;
{% endif %}

{% endfor %}
{% for m in analog %}
/* {{ m.icd_id }}, analog channels */
typedef struct {
{% for f in m.fields %}
    {{ f.type }} {{ f.name }}; /* {{ f.note }} */
{% endfor %}
} {{ bus.ident }}_{{ m.name }}_t;

{% for e in m.ends %}
/* {{ e.icd_id }}, {{ e.kind }} of {{ e.device }} */
#define {{ bus.ident }}_{{ e.name | upper }}_BITS {{ e.bits }}
#define {{ bus.ident }}_{{ e.name | upper }}_CODE_MIN {{ e.code_min }}
#define {{ bus.ident }}_{{ e.name | upper }}_CODE_MAX {{ e.code_max }}
#define {{ bus.ident }}_{{ e.name | upper }}_SCALE ({{ e.scale }}) /* {{ e.unit }} per count */
#define {{ bus.ident }}_{{ e.name | upper }}_OFFSET ({{ e.offset }}) /* {{ e.unit }} */
{% if e.invalid_below %}
#define {{ bus.ident }}_{{ e.name | upper }}_INVALID_BELOW {{ e.invalid_below }}
{% endif %}
{% if e.invalid_above %}
#define {{ bus.ident }}_{{ e.name | upper }}_INVALID_ABOVE {{ e.invalid_above }}
{% endif %}

{% if e.is_input %}
static inline double {{ bus.ident }}_{{ e.name }}_to_eng({{ e.raw }} raw)
{
    return {{ bus.ident }}_{{ e.name | upper }}_SCALE * (double)raw + {{ bus.ident }}_{{ e.name | upper }}_OFFSET;
}

static inline bool {{ bus.ident }}_{{ e.name }}_in_range({{ e.raw }} raw)
{
{% if e.in_range %}
    return {{ e.in_range }};
{% else %}
    (void)raw;
    return true;
{% endif %}
}

{% else %}
/* Nearest code, ties away from zero, held to the output limits. Not a number gives the lowest code. */
static inline {{ e.raw }} {{ bus.ident }}_{{ e.name }}_from_eng(double value)
{
    const double code = (value - {{ bus.ident }}_{{ e.name | upper }}_OFFSET) / {{ bus.ident }}_{{ e.name | upper }}_SCALE;
    if (!(code > (double){{ e.limit_min }})) { return {{ e.limit_min }}; }
    if (code >= (double){{ e.limit_max }}) { return {{ e.limit_max }}; }
    return ({{ e.raw }})(code < 0.0 ? code - 0.5 : code + 0.5);
}

{% endif %}
{% endfor %}
{% endfor %}
#endif
`;

const CPP_TEMPLATE = `// {{ bus.name }} messages. Generated from {{ icd.source }}. Do not edit.
// Decoded contents, not a wire image: unpack field by field.
#pragma once

#include <cstdint>
{% for f in includes %}
#include "{{ f }}"
{% endfor %}

namespace icd {
namespace {{ bus.namespace }} {

{% for e in enums %}
{% if e.payload %}
using {{ e.name }} = ::icd::payload::{{ e.payload }};
{% else %}
enum class {{ e.name }} : std::uint8_t {
{% for v in e.values %}
    {{ v.name }} = {{ v.value }},
{% endfor %}
};
{% endif %}

{% endfor %}
{% for m in messages %}
// {{ m.icd_id }}, {{ m.rate_hz }} Hz, {{ m.bytes }} bytes
{% for s in m.shares %}
// {{ s }} Check the SDI where the word is decoded.
{% endfor %}
{% if m.payload %}
struct {{ m.name }} : ::icd::payload::{{ m.payload }} {
    static constexpr std::uint32_t kId = {{ m.id }};
};
{% else %}
struct {{ m.name }} {
    static constexpr std::uint32_t kId = {{ m.id }};

{% for f in m.fields %}
    {{ f.type }} {{ f.name }}{}; // {{ f.note }}
{% endfor %}
};
{% endif %}

{% endfor %}
{% for m in analog %}
// {{ m.icd_id }}, analog channels
struct {{ m.name }} {
{% for f in m.fields %}
    {{ f.type }} {{ f.name }}{}; // {{ f.note }}
{% endfor %}
};

{% for e in m.ends %}
// {{ e.icd_id }}, {{ e.kind }} of {{ e.device }}
namespace {{ e.name }} {
inline constexpr int kBits = {{ e.bits }};
inline constexpr {{ e.raw }} kCodeMin = {{ e.code_min }};
inline constexpr {{ e.raw }} kCodeMax = {{ e.code_max }};
inline constexpr double kScale = {{ e.scale }}; // {{ e.unit }} per count
inline constexpr double kOffset = {{ e.offset }}; // {{ e.unit }}
{% if e.invalid_below %}
inline constexpr {{ e.raw }} kInvalidBelow = {{ e.invalid_below }};
{% endif %}
{% if e.invalid_above %}
inline constexpr {{ e.raw }} kInvalidAbove = {{ e.invalid_above }};
{% endif %}

{% if e.is_input %}
constexpr double toEng({{ e.raw }} raw) { return kScale * static_cast<double>(raw) + kOffset; }

constexpr bool inRange([[maybe_unused]] {{ e.raw }} raw)
{
{% if e.in_range %}
    return {{ e.in_range }};
{% else %}
    return true;
{% endif %}
}
{% else %}
// Nearest code, ties away from zero, held to the output limits. Not a number gives the lowest code.
constexpr {{ e.raw }} fromEng(double value)
{
    const double code = (value - kOffset) / kScale;
    if (!(code > static_cast<double>({{ e.limit_min }}))) { return {{ e.limit_min }}; }
    if (code >= static_cast<double>({{ e.limit_max }})) { return {{ e.limit_max }}; }
    return static_cast<{{ e.raw }}>(code < 0.0 ? code - 0.5 : code + 0.5);
}
{% endif %}
} // namespace {{ e.name }}

{% endfor %}
{% endfor %}
} // namespace {{ bus.namespace }}
} // namespace icd
`;

/** The headers that those of the buses include for the structs that installations share. */
export const PAYLOAD_TEMPLATES: Record<CodeLanguage, string> = {
  c: `/* {{ title }}. Generated from {{ icd.source }}. Do not edit.
 * Decoded contents, not a wire image: unpack field by field. Addresses and rates are in the headers of the buses. */
#ifndef {{ guard }}
#define {{ guard }}

#include <stdbool.h>
#include <stdint.h>
{% for f in includes %}
#include "{{ f }}"
{% endfor %}

{% for e in enums %}
{% if e.payload %}
typedef {{ e.payload }}_t {{ e.name }}_t;
{% for v in e.values %}
#define {{ e.name | snake | upper }}_{{ v.name }} {{ e.payload | snake | upper }}_{{ v.name }}
{% endfor %}
{% else %}
typedef enum {
{% for v in e.values %}
    {{ e.name | snake | upper }}_{{ v.name }} = {{ v.value }},
{% endfor %}
} {{ e.name }}_t;
{% endif %}

{% endfor %}
{% for m in messages %}
/* {{ m.icd_id }}, {{ m.bytes }} bytes */
typedef struct {
{% for f in m.fields %}
    {{ f.type }} {{ f.name }}; /* {{ f.note }} */
{% endfor %}
} {{ m.name }}_t;

{% endfor %}
#endif
`,
  cpp: `// {{ title }}. Generated from {{ icd.source }}. Do not edit.
// Decoded contents, not a wire image: unpack field by field. Addresses and rates are in the headers of the buses.
#pragma once

#include <cstdint>
{% for f in includes %}
#include "{{ f }}"
{% endfor %}

namespace icd {
namespace payload {

{% for e in enums %}
{% if e.payload %}
using {{ e.name }} = {{ e.payload }};
{% else %}
enum class {{ e.name }} : std::uint8_t {
{% for v in e.values %}
    {{ v.name }} = {{ v.value }},
{% endfor %}
};
{% endif %}

{% endfor %}
{% for m in messages %}
// {{ m.icd_id }}, {{ m.bytes }} bytes
struct {{ m.name }} {
{% for f in m.fields %}
    {{ f.type }} {{ f.name }}{}; // {{ f.note }}
{% endfor %}
};

{% endfor %}
} // namespace payload
} // namespace icd
`,
};

export const BUILTIN_TEMPLATES: readonly CodeTemplate[] = [
  { id: 'c', lang: 'c', name: 'default_c.h.j2', text: C_TEMPLATE },
  { id: 'cpp', lang: 'cpp', name: 'default_cpp.hpp.j2', text: CPP_TEMPLATE },
];

export function defaultTemplate(lang: CodeLanguage): CodeTemplate {
  return BUILTIN_TEMPLATES.find((t) => t.lang === lang)!;
}

export function isBuiltin(id: string): boolean {
  return BUILTIN_TEMPLATES.some((t) => t.id === id);
}
