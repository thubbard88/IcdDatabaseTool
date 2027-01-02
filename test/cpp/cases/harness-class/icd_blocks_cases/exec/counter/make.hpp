// What the test of block exec/counter needs from hand code. Written by hand, as a team writes it.
#pragma once

#include "hand.hpp"
#include "icd_blocks_test/exec/counter_test.hpp"

namespace icd_blocks_cases::exec::counter::icd_case {

inline auto make() { return demo::Counter{}; }

struct Calls {
  demo::Five read_step;
};

}  // namespace icd_blocks_cases::exec::counter::icd_case
