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

{% for e in enums %}
typedef enum {
{% for v in e.values %}
    {{ bus.ident }}_{{ e.name | snake | upper }}_{{ v.name }} = {{ v.value }},
{% endfor %}
} {{ bus.ident }}_{{ e.name }}_t;

{% endfor %}
{% for m in messages %}
/* {{ m.icd_id }}, {{ m.rate_hz }} Hz, {{ m.bytes }} bytes */
#define {{ bus.ident }}_{{ m.name | upper }}_ID {{ m.id }}u

typedef struct {
{% for f in m.fields %}
    {{ f.type }} {{ f.name }}; /* {{ f.note }} */
{% endfor %}
} {{ bus.ident }}_{{ m.name }}_t;

{% endfor %}
#endif
`;

const CPP_TEMPLATE = `// {{ bus.name }} messages. Generated from {{ icd.source }}. Do not edit.
// Decoded contents, not a wire image: unpack field by field.
#pragma once

#include <cstdint>

namespace icd {
namespace {{ bus.ident | lower }} {

{% for e in enums %}
enum class {{ e.name }} : std::uint8_t {
{% for v in e.values %}
    {{ v.name }} = {{ v.value }},
{% endfor %}
};

{% endfor %}
{% for m in messages %}
// {{ m.icd_id }}, {{ m.rate_hz }} Hz, {{ m.bytes }} bytes
struct {{ m.name }} {
    static constexpr std::uint32_t kId = {{ m.id }};

{% for f in m.fields %}
    {{ f.type }} {{ f.name }}{}; // {{ f.note }}
{% endfor %}
};

{% endfor %}
} // namespace {{ bus.ident | lower }}
} // namespace icd
`;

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
