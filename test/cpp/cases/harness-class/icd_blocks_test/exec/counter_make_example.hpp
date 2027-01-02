// An example: what the test of block exec/counter needs from hand code. Every run writes this file again, so do not edit it here.
// Copy it to icd_blocks_cases/exec/counter/make.hpp, and write there what is shown below. That file is yours, and is never written over.
// While it is not there, the test runs nothing and says NOT RUN.
// For block ICD-BLK-200002. Keep this line: by it the file is found when the block is renamed.
#pragma once

#include "icd_blocks_test/exec/counter_test.hpp"

namespace icd_blocks_cases::exec::counter::icd_case {

// Give the object to test. Its class derives from ::icd_blocks::exec::counter::Block.
// One object is used for all cases. init() comes before each, and has to bring back the start.
// Make it "final", and write "override" on init and step. Include its header above.
// inline auto make() { return demo::Counter{}; }
// A stand-in of yours for each call that the block makes. A new one is made for each case.
// struct Calls {
//   YourStandIn read_step;  // derives from ::icd_blocks::exec::calls::Call_read_step
// };

}  // namespace icd_blocks_cases::exec::counter::icd_case
