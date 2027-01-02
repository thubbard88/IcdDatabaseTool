/** The .cpp file of a chart block. The lines of each part are made in ../chart.ts. */
export const CHART_TEMPLATE = `{{ banner }}
#include "{{ header }}"

{% for line in exact %}
{{ line }}
{% endfor %}

// A condition of the diagram can be one that is always true or always false, such as x == x for a whole number. GCC and
// clang warn of it. That is switched off from here to the end of this file, and for no other file.
#if defined(__GNUC__)
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wtype-limits"
#pragma GCC diagnostic ignored "-Wtautological-compare"
#endif

namespace {{ namespace }} {

// One step goes through the active states from the outermost inwards, and takes at most one transition. Each state gives:
// the transitions that leave it, then its during actions, then its inner transitions. A transition of an outer state is in
// one function, which each case of its substates calls. Nothing is repeated or looped over.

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
{% for f in functions %}

{% for l in f.lines %}
{{ l }}
{% endfor %}
{% endfor %}

}  // namespace {{ namespace }}

#if defined(__GNUC__)
#pragma GCC diagnostic pop
#endif
`;
