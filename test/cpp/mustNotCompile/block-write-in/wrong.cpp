// Writes to an in port. It must not compile.
#include "icd_blocks/exec/nav_filter.hpp"

void icd_blocks::exec::nav_filter::Block::step(const In& in, const Out& out, Ports_21734e3c) {
  in.pitch = 1.0;
  out.alt = in.pitch + in.flags[0];
}
