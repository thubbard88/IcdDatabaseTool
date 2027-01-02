// Cases of requirement "LLR 3/a" of block exec/scale. This one has a step that looks at nothing, so it is not run.
#pragma once

#include "icd_blocks_test/exec/scale_test.hpp"

namespace icd_blocks_cases::exec::scale::icd_case {

inline std::vector<Case> cases_LLR_3_a_8a9620() {
  return {
      {"<to do> & \"checked\" later", {
          {Inputs{in::value{1}, in::gain{1}, in::offsets::all(0), in::mode{types::Mode::Standby}, in::handle{nullptr}},
           Expected{out::level{icd_test::unchecked}, out::shifted{icd_test::unchecked}, out::ratio{icd_test::unchecked}, out::active{icd_test::unchecked}}},
      }},
  };
}

}  // namespace icd_blocks_cases::exec::scale::icd_case
