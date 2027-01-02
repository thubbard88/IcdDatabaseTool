// What a case of block exec/counter is made of. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include "icd_blocks_test/harness.hpp"
#include "icd_blocks/exec/counter.hpp"

namespace icd_blocks_cases::exec::counter::icd_case {

namespace types = ::icd_blocks::types;

/** One for each port. */
namespace tags {
struct enable;
struct total;
struct steps;
}  // namespace tags

namespace in {
using enable = ::icd_test::Value<bool, ::icd_blocks_cases::exec::counter::icd_case::tags::enable>;
}  // namespace in

namespace out {
using total = ::icd_test::Exact<::std::int32_t, ::icd_blocks_cases::exec::counter::icd_case::tags::total>;
using steps = ::icd_test::Exact<::std::uint32_t, ::icd_blocks_cases::exec::counter::icd_case::tags::steps>;
}  // namespace out

/** The values of all in ports in one step, in this order. */
struct Inputs {
  explicit Inputs(const in::enable& a1)
      : p1(a1) {}
  in::enable p1;  // enable
};

/** What is expected of the out ports after one step, in this order. */
struct Expected {
  explicit Expected(const out::total& a1, const out::steps& a2)
      : p1(a1), p2(a2) {}
  out::total p1;  // total
  out::steps p2;  // steps
};

/** One call of the block. `check`, where given, is a function of yours that says whether the step was right. */
struct Step {
  Step(const Inputs& inputs, const Expected& expected, bool (*checkAfter)() = nullptr) : in(inputs), out(expected), check(checkAfter) {}
  Inputs in;
  Expected out;
  bool (*check)();
};

/** init() comes before the first step. */
struct Case {
  const char* name;
  std::vector<Step> steps;
};

}  // namespace icd_blocks_cases::exec::counter::icd_case
