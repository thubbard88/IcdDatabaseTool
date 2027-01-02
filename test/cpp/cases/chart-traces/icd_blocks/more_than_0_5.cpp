// Block more_than_0_5. Generated from working copy on baseline B1. Do not edit.
#include "icd_blocks/more_than_0_5.hpp"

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

namespace icd_blocks::more_than_0_5 {

// One step goes through the active states from the outermost inwards, and takes at most one transition. Each state gives:
// the transitions that leave it, then its during actions, then its inner transitions. A transition of an outer state is in
// one function, which each case of its substates calls. Nothing is repeated or looped over.

void Block::init() {
  state_ = State::NotStarted;
  stateFault_ = false;
  out_done = false;
  held_ICD_BLK_000001_T000001_1 = 0U;
}

void Block::step(const In& in, const Out& out) {
  switch (state_) {
    case State::NotStarted:
      start(in);
      break;
    case State::Wait:
      count_Wait(in);
      // "Wait" (ICD-BLK-000001-S000001)
      if (leave_Wait(in)) break;
      break;
    case State::Ready:
      break;
    default:  // No state of the chart: the memory was damaged, so none of it is used. This step is a first step.
      init();
      stateFault_ = true;
      start(in);
      break;
  }
  out.done = out_done;
}

// The first step only goes in (R2, R3).
void Block::start(const In& in) {
  enter_Wait(in);
  state_ = State::Wait;
}

// The times of "Wait" (ICD-BLK-000001-S000001), before any transition is looked at (R19).
void Block::count_Wait(const In& in) {
  // transition ICD-BLK-000001-T000001: duration(a, sec) > 2
  if (in.a) {
    if (held_ICD_BLK_000001_T000001_1 < 6U) ++held_ICD_BLK_000001_T000001_1;
  } else {
    held_ICD_BLK_000001_T000001_1 = 0U;
  }
}

// Entering "Wait" (ICD-BLK-000001-S000001): its times start, then its entry actions.
void Block::enter_Wait(const In& in) {
  // transition ICD-BLK-000001-T000001: duration(a, sec) > 2
  held_ICD_BLK_000001_T000001_1 = 0U;
  if (in.a) held_ICD_BLK_000001_T000001_1 = 1U;
}

// The transitions that leave "Wait" (ICD-BLK-000001-S000001), by their order. True when one is taken.
bool Block::leave_Wait(const In& in) {
  // Transition ICD-BLK-000001-T000001, order 1, from "Wait" to "Ready":
  //   duration(a, sec) > 2
  if (held_ICD_BLK_000001_T000001_1 >= 6U) {
    // enters "Ready" (ICD-BLK-000001-S000002)
    enter_Ready(in);
    state_ = State::Ready;
    return true;
  }
  return false;
}

// Entering "Ready" (ICD-BLK-000001-S000002): its times start, then its entry actions.
void Block::enter_Ready(const In&) {
  out_done = true;
}

}  // namespace icd_blocks::more_than_0_5

#if defined(__GNUC__)
#pragma GCC diagnostic pop
#endif
