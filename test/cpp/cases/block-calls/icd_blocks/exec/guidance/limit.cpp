// Block exec/guidance/limit. Generated from working copy on baseline B1. Do not edit.
#include "icd_blocks/exec/guidance/limit.hpp"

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

// A condition of the diagram can be one that is always true or always false, such as x == x for a whole number. GCC and
// clang warn of it. That is switched off from here to the end of this file, and for no other file.
#if defined(__GNUC__)
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wtype-limits"
#pragma GCC diagnostic ignored "-Wtautological-compare"
#endif

namespace icd_blocks::exec::guidance::limit {

// One step goes through the active states from the outermost inwards, and takes at most one transition. Each state gives:
// the transitions that leave it, then its during actions, then its inner transitions. A transition of an outer state is in
// one function, which each case of its substates calls. Nothing is repeated or looped over.

void Block::init() {
  state_ = State::NotStarted;
  stateFault_ = false;
  out_limited = static_cast<std::int32_t>(7);
}

void Block::step(const In& in, const Out& out) {
  switch (state_) {
    case State::NotStarted:
      start(in);
      break;
    case State::Low:
      // "Low" (ICD-BLK-200005-S100001)
      if (leave_Low(in)) break;
      break;
    case State::High:
      // "High" (ICD-BLK-200005-S100002)
      if (leave_High(in)) break;
      break;
    default:  // No state of the chart: the memory was damaged, so none of it is used. This step is a first step.
      init();
      stateFault_ = true;
      start(in);
      break;
  }
  out.limited = out_limited;
}

// The first step only goes in (R2, R3).
void Block::start(const In& in) {
  enter_Low(in);
  state_ = State::Low;
}

// Entering "Low" (ICD-BLK-200005-S100001): its times start, then its entry actions.
void Block::enter_Low(const In&) {
  out_limited = static_cast<std::int32_t>(100);
}

// The transitions that leave "Low" (ICD-BLK-200005-S100001), by their order. True when one is taken.
bool Block::leave_Low(const In& in) {
  // Transition ICD-BLK-200005-T100001, order 1, from "Low" to "High":
  //   wanted > 150
  if (in.wanted > static_cast<std::int32_t>(150)) {
    // enters "High" (ICD-BLK-200005-S100002)
    enter_High(in);
    state_ = State::High;
    return true;
  }
  return false;
}

// Entering "High" (ICD-BLK-200005-S100002): its times start, then its entry actions.
void Block::enter_High(const In&) {
  out_limited = static_cast<std::int32_t>(150);
}

// The transitions that leave "High" (ICD-BLK-200005-S100002), by their order. True when one is taken.
bool Block::leave_High(const In& in) {
  // Transition ICD-BLK-200005-T100002, order 1, from "High" to "Low":
  //   wanted <= 150
  if (in.wanted <= static_cast<std::int32_t>(150)) {
    // enters "Low" (ICD-BLK-200005-S100001)
    enter_Low(in);
    state_ = State::Low;
    return true;
  }
  return false;
}

}  // namespace icd_blocks::exec::guidance::limit

#if defined(__GNUC__)
#pragma GCC diagnostic pop
#endif
