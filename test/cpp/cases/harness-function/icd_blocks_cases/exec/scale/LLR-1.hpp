// Cases of requirement LLR-1 of block exec/scale. Written by hand, as a team writes it.
#pragma once

#include <cmath>

#include "icd_blocks_test/exec/scale_test.hpp"

namespace icd_blocks_cases::exec::scale::icd_case {

inline std::vector<Case> cases_LLR_1() {
  return {
      {"in range", {
          {Inputs{in::value{2.0f}, in::gain{1.5}, in::offsets{{1, 2, 3}}, in::mode{types::Mode::Active}, in::handle{nullptr}},
           Expected{out::level{{3.0f, 1, types::Mode::Active}, 0.001}, out::shifted{{2, 3, 4}}, out::ratio{1.333, 0.001}, out::active{true}}},
          {Inputs{in::value{-2.0f}, in::gain{2}, in::offsets::all(0), in::mode{types::Mode::Standby}, in::handle{nullptr}},
           Expected{out::level{icd_test::unchecked}, out::shifted::all(1), out::ratio{-1}, out::active{false}}},
      }},
      {"nothing in: the ratio is a NaN", {
          {Inputs{in::value{0}, in::gain{0}, in::offsets::all(0), in::mode{types::Mode::Standby}, in::handle{nullptr}},
           Expected{out::level{{0, 1, types::Mode::Standby}}, out::shifted::all(1), out::ratio{NAN, 0.0, icd_test::nanEqual}, out::active{false}}},
      }},
  };
}

}  // namespace icd_blocks_cases::exec::scale::icd_case
