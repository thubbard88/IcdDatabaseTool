/** icd_blocks/types.hpp. The lines of each type are made in ../types.ts. */
export const TYPES_TEMPLATE = `{{ banner }}
#pragma once

{% for s in standard %}
#include {{ s }}
{% endfor %}
{% for h in headers %}
#include {{ h }}
{% endfor %}

namespace icd_blocks::types {
{% if array %}

namespace icd_detail {
/** An array with this value in each element. */
template <class T, std::size_t N>
std::array<T, N> filled(const T& value) {
  std::array<T, N> all{};
  all.fill(value);
  return all;
}
}  // namespace icd_detail
{% endif %}
{% for t in types %}

{% for line in t.lines %}
{{ line }}
{% endfor %}
{% endfor %}

}  // namespace icd_blocks::types
`;
