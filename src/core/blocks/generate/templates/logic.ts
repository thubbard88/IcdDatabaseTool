/** The .cpp file of a logic block. generate/logic.ts writes the lines of init and step. */
export const LOGIC_TEMPLATE = `{{ banner }}
//
// The elements are worked out in this order, and each has a comment with its name and ID.{% if dt %} One step is {{ dt }} s.{% endif %}

#include "{{ header }}"

#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>

{% for l in exact %}
{{ l }}
{% endfor %}

namespace {{ namespace }} {

void Block::init() {
{% for l in init %}
{{ l }}
{% endfor %}
}

void Block::step(const In& in, const Out& out) {
{% for l in step %}
{{ l }}
{% endfor %}
}

}  // namespace {{ namespace }}
`;
