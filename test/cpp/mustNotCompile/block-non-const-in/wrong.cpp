// Takes the in ports as `In&`. It must not compile.
#include "icd_blocks/exec/nav_filter.hpp"

void icd_blocks::exec::nav_filter::Block::step(In& in, const Out& out, Ports_21734e3c) {
  out.alt = in.pitch + in.flags[0];
}
