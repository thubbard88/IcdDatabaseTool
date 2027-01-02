// Names the port tag of before a port was added, removed, renamed or changed. It must not compile.
#include "icd_blocks/exec/nav_filter.hpp"

void icd_blocks::exec::nav_filter::Block::step(const In& in, const Out& out, Ports_00000000) {
  out.alt = in.pitch + in.flags[0];
}
