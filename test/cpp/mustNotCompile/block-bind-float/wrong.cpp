// Binds an in port to a `float&`. It must not compile.
#include "icd_blocks/exec/nav_filter.hpp"

void icd_blocks::exec::nav_filter::Block::step(const In& in, const Out& out, Ports_21734e3c) {
  float& seen = in.pitch;
  out.alt = seen + in.flags[0];
}
