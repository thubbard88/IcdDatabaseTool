// Asks for the step time of a block that has no rate. It must not compile.
#include "icd_blocks/exec/nav_filter.hpp"
#include "icd_blocks/exec/uses.hpp"

static_assert(icd_blocks::exec::uses::Block::kStepSeconds == 0.02);

void icd_blocks::exec::nav_filter::Block::step(const In& in, const Out& out, Ports_21734e3c) {
  out.alt = in.pitch * kStepSeconds;
}
