// Cases of requirement LLR-7 of block exec/counter. Written by hand, as a team writes it.
#pragma once

#include "hand.hpp"
#include "icd_blocks_test/exec/counter_test.hpp"

namespace icd_blocks_cases::exec::counter::icd_case {

// A case can count time as the block does.
using icd_blocks::exec::counter::Block;
static_assert(Block::kStepSeconds == 0.125);

inline bool askedOnce() {
  const int got = demo::asked;
  demo::asked = 0;
  return got == 1;
}

inline std::vector<Case> cases_LLR_7() {
  return {
      {"adds only while enabled", {
          {Inputs{in::enable{true}}, Expected{out::total{5}, out::steps{1}}, askedOnce},
          {Inputs{in::enable{false}}, Expected{out::total{5}, out::steps{2}}, askedOnce},
          {Inputs{in::enable{true}}, Expected{out::total{10}, out::steps{3}}, askedOnce},
      }},
      {"init() brings back the start", {
          {Inputs{in::enable{true}}, Expected{out::total{5}, out::steps{1}}},
      }},
  };
}

}  // namespace icd_blocks_cases::exec::counter::icd_case
