// Block guard_overflow. Generated from baseline B1, revision r1, checksum abc. Do not edit.
//
// The elements are worked out in this order, and each has a comment with its name and ID. One step is 1 s.
#include "icd_blocks/guard_overflow.hpp"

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

namespace icd_blocks::guard_overflow {

void Block::init() {
}

void Block::step(const In& in, const Out& out) {
  // Subtract "diff" (ICD-BLK-200002-E100000): −
  const std::int8_t diff = static_cast<std::int8_t>(static_cast<std::uint32_t>(in.a) - static_cast<std::uint32_t>(in.b));
  // Abs "size" (ICD-BLK-200002-E100001): |x|
  const std::int8_t size = (diff < 0 ? static_cast<std::int8_t>(0U - static_cast<std::uint32_t>(diff)) : diff);
  // Constant "most" (ICD-BLK-200002-E100002): 100
  const std::int8_t most = static_cast<std::int8_t>(100);
  // Comparison "over" (ICD-BLK-200002-E100003): >
  const bool over = (size > most);
  // Constant "least" (ICD-BLK-200002-E100004): -100
  const std::int8_t least = static_cast<std::int8_t>(-100);
  // Comparison "above" (ICD-BLK-200002-E100005): >
  const bool above = (diff > most);
  // Comparison "below" (ICD-BLK-200002-E100006): <
  const bool below = (diff < least);
  // Constant "zero" (ICD-BLK-200002-E100007): 0
  const std::int8_t zero = static_cast<std::int8_t>(0);
  // Comparison "a_neg" (ICD-BLK-200002-E100008): <
  const bool a_neg = (in.a < zero);
  // Comparison "b_neg" (ICD-BLK-200002-E100009): <
  const bool b_neg = (in.b < zero);
  // Comparison "diff_neg" (ICD-BLK-200002-E100010): <
  const bool diff_neg = (diff < zero);
  // XOR "unlike" (ICD-BLK-200002-E100011): XOR
  const bool unlike = static_cast<bool>(a_neg ^ b_neg);
  // XOR "turned" (ICD-BLK-200002-E100012): XOR
  const bool turned = static_cast<bool>(a_neg ^ diff_neg);
  // AND "overflow" (ICD-BLK-200002-E100013): AND
  const bool overflow = (unlike && turned);
  // OR "bad" (ICD-BLK-200002-E100014): OR
  const bool bad = (above || below || overflow);
  // Out ports
  out.without = over;
  out.guarded = bad;
}

}  // namespace icd_blocks::guard_overflow
