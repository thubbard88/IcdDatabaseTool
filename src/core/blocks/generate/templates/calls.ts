/** calls.hpp: one class with one function for each call port. Hand code derives from it. */
export const CALLS_TEMPLATE = `{{ banner }}
#pragma once

{% for s in standard %}
#include {{ s }}
{% endfor %}
#include "icd_blocks/types.hpp"

namespace {{ namespace }}::calls {
{% for c in calls %}

class Call_{{ c.name }} {
 public:
  virtual {{ c.result }} {{ c.name }}({{ c.parameters }}) = 0;

 protected:
  ~Call_{{ c.name }}() = default;
};
{% endfor %}

}  // namespace {{ namespace }}::calls
`;
