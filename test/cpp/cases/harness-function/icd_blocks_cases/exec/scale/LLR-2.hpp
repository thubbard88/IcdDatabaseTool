// Cases of requirement LLR-2 of block exec/scale
// Written once. It is yours: add steps and cases.
//
// One step is one call of the block:  {Inputs{values of all in ports}, Expected{what is expected}},
//   {Inputs{in::value{…}, in::gain{…}, in::offsets{…}, in::mode{…}, in::handle{…}}, Expected{out::level{value, tolerance}, out::shifted{value}, out::ratio{value, tolerance}, out::active{value}}},
// An array is {{1, 2, 3}}, or ::all(value). For an out port that a step does not look at: {icd_test::unchecked}.
// A third entry of a step is a function of yours, bool (*)(), that says whether the step was right.
// A case without a step is reported as not run.
#pragma once

#include "icd_blocks_test/exec/scale_test.hpp"

namespace icd_blocks_cases::exec::scale::icd_case {

inline std::vector<Case> cases_LLR_2() {
  return {
      {"LLR-2", {
      }},
  };
}

}  // namespace icd_blocks_cases::exec::scale::icd_case
