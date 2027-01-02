// Block fault_monitor. Generated from baseline B1, revision r1, checksum abc. Do not edit.
//
// The elements are worked out in this order, and each has a comment with its name and ID. One step is 0.5 s.
#include "icd_blocks/fault_monitor.hpp"

#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>

// Same numbers as the diagram. No -ffast-math, and no flag that is a part of it: not every one is found below.
// Build with -ffp-contract=off: the pragmas ask for it too, but clang ignores them with -ffp-contract=fast.
#include <cfloat>
#if defined(__FAST_MATH__) || (defined(__FINITE_MATH_ONLY__) && __FINITE_MATH_ONLY__)
#error "Build this file without -ffast-math and -ffinite-math-only."
#endif
#if defined(__ASSOCIATIVE_MATH__)
#error "Build this file without -funsafe-math-optimizations and -fassociative-math."
#endif
#if defined(__clang__)
#pragma clang fp contract(off) reassociate(off)
#elif defined(__GNUC__)
#pragma GCC optimize("fp-contract=off")
#endif
static_assert(FLT_EVAL_METHOD == 0, "float and double have to be computed in their own size");

namespace icd_blocks::fault_monitor {

void Block::init() {
  held_count = static_cast<std::uint32_t>(0U);
  fault_on = false;
}

void Block::step(const In& in, const Out& out) {
  // Subtract "diff" (ICD-BLK-200001-E100000): −
  const double diff = (in.a - in.b);
  // Abs "size" (ICD-BLK-200001-E100001): |x|
  const double size = std::fabs(diff);
  // Constant "limit" (ICD-BLK-200001-E100002): 5
  const double limit = 5.0;
  // Comparison "over" (ICD-BLK-200001-E100003): >
  const bool over = (size > limit);
  // On delay "held" (ICD-BLK-200001-E100004): on 2 s. 2 s is reached 4 steps of 0.5 s after a change
  bool held{};
  if (!over) { held_count = 0U; } else if (held_count < static_cast<std::uint32_t>(5U)) { ++held_count; }
  held = held_count >= static_cast<std::uint32_t>(5U);
  // Latch "fault" (ICD-BLK-200001-E100005): latch
  bool fault{};
  fault_on = !in.reset && (held || fault_on);
  fault = fault_on;
  // Out ports
  out.over_now = over;
  out.fault_out = fault;
}

}  // namespace icd_blocks::fault_monitor
