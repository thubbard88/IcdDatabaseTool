/** The block header. A function block, a class block, a drawn block or inner parent, and a root parent have one form each. */
export const HEADER_TEMPLATE = `{{ banner }}
#pragma once

{% for s in standard %}
#include {{ s }}
{% endfor %}
{% for i in includes %}
#include {{ i }}
{% endfor %}

namespace {{ namespace }} {

{% for c in comments %}
{{ c }}
{% endfor %}
{% if isFunction %}
class Block {
  struct {{ tag }} {};
  struct In {
{% for m in inMembers %}
    {{ m }}
{% endfor %}
  };
  struct Out {
{% for m in outMembers %}
    {{ m }}
{% endfor %}
  };

 public:
{% for l in stepLines %}
{{ l }}
{% endfor %}
  Block() = delete;
  /** Hand code defines this. It keeps nothing between steps: what has to be kept is a class block. */
  static void step(const In& in, const Out& out, {{ tag }});
};
{% elif isClass %}
class Block {
 protected:
  struct {{ tag }} {};
  struct In {
{% for m in inMembers %}
    {{ m }}
{% endfor %}
  };
  struct Out {
{% for m in outMembers %}
    {{ m }}
{% endfor %}
  };
  Block() = default;
  ~Block() = default;
  Block(const Block&) = default;
  Block& operator=(const Block&) = default;

 public:
{% for l in stepLines %}
{{ l }}
{% endfor %}
  /** Hand code defines these two, with "final" on its class and "override" on each. */
  virtual void init() = 0;
  virtual void step(const In& in, const Out& out, {{ tag }}) = 0;
};
{% elif isRoot %}
class Block final {
 public:
  struct Inputs {
{% for m in inMembers %}
    {{ m }}
{% endfor %}
  };
  struct Outputs {
{% for m in outMembers %}
    {{ m }}
{% endfor %}
  };
{% for l in publicLines %}
{{ l }}
{% endfor %}
  void init();
  void step(const Inputs& in, Outputs& out);
{% if privateLines %}

 private:
{% for l in privateLines %}
{{ l }}
{% endfor %}
{% endif %}
};
{% elif isDrawn %}
class Block final {
  struct In {
{% for m in inMembers %}
    {{ m }}
{% endfor %}
  };
  struct Out {
{% for m in outMembers %}
    {{ m }}
{% endfor %}
  };

 public:
{% for l in publicLines %}
{{ l }}
{% endfor %}
  void init();
  void step(const In& in, const Out& out);
{% if privateLines %}

 private:
{% for l in privateLines %}
{{ l }}
{% endfor %}
{% endif %}
};
{% endif %}

}  // namespace {{ namespace }}
`;
