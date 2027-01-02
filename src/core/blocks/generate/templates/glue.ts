/** exec.cpp: the calling code of a parent block. The lines are made in ../glue.ts. */
export const GLUE_TEMPLATE = `{{ banner }}
{% for i in includes %}
#include {{ i }}
{% endfor %}

namespace {{ namespace }} {

{% for l in constructor %}
{{ l }}

{% endfor %}
void Block::init() {
{% for l in init %}
{{ l }}
{% endfor %}
}

void Block::step({{ inputs }}) {
{% for l in step %}
{{ l }}
{% endfor %}
}
{% for f in functions %}

{{ f.head }} {
{{ f.body }}
}
{% endfor %}

}  // namespace {{ namespace }}
`;
