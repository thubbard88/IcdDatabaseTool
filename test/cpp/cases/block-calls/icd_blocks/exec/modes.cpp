// Block exec/modes. Generated from working copy on baseline B1. Do not edit.
//
// The elements are worked out in this order, and each has a comment with its name and ID. One step is 0.01 s.
#include "icd_blocks/exec/modes.hpp"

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

namespace icd_blocks::exec::modes {

void Block::init() {
}

void Block::step(const In& in, const Out& out) {
  // Comparison "over" (ICD-BLK-200007-E100001): > 120
  const std::int32_t over_value = static_cast<std::int32_t>(120);
  const bool over = (in.command > over_value);
  // Out ports
  out.high = over;
}

}  // namespace icd_blocks::exec::modes
