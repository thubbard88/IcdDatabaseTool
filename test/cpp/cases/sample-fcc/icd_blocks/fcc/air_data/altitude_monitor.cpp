// Block fcc/air_data/altitude_monitor. Generated from working copy on baseline 1.0. Do not edit.
//
// The elements are worked out in this order, and each has a comment with its name and ID. One step is 0.1 s.
#include "icd_blocks/fcc/air_data/altitude_monitor.hpp"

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

namespace icd_blocks::fcc::air_data::altitude_monitor {

void Block::init() {
  on_delay_100003_count = static_cast<std::uint32_t>(0U);
  landed_known = false;
  landed_before = false;
  fault_on = false;
}

void Block::step(const In& in, const Out& out) {
  // Subtract (ICD-BLK-100002-E100000): −
  const float subtract_100000 = (in.alt_left - in.alt_right);
  // Abs (ICD-BLK-100002-E100001): |x|
  const float abs_100001 = std::fabs(subtract_100000);
  // Comparison "too_far" (ICD-BLK-100002-E100002): > 200
  const float too_far_value = 200.0F;
  const bool too_far = (abs_100001 > too_far_value);
  // On delay (ICD-BLK-100002-E100003): on 2 s. 2 s is reached 20 steps of 0.1 s after a change
  bool on_delay_100003{};
  if (!too_far) { on_delay_100003_count = 0U; } else if (on_delay_100003_count < static_cast<std::uint32_t>(21U)) { ++on_delay_100003_count; }
  on_delay_100003 = on_delay_100003_count >= static_cast<std::uint32_t>(21U);
  // Edge detect "landed" (ICD-BLK-100002-E100004): rising edge
  bool landed{};
  landed = landed_known && !landed_before && in.on_ground;
  landed_known = true;
  landed_before = in.on_ground;
  // Latch "fault" (ICD-BLK-100002-E100005): latch
  bool fault{};
  fault_on = !landed && (on_delay_100003 || fault_on);
  fault = fault_on;
  // Out ports
  out.differs = too_far;
  out.disagree = fault;
}

}  // namespace icd_blocks::fcc::air_data::altitude_monitor
