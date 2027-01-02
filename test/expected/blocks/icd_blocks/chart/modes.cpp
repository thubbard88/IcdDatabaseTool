// Block exec/modes. Generated from working copy on baseline B1. Do not edit.
#include "icd_blocks/exec/modes.hpp"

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

namespace icd_blocks::exec::modes {

// One step goes through the active states from the outermost inwards, and takes at most one transition. Each state gives:
// the transitions that leave it, then its during actions, then its inner transitions. A transition of an outer state is in
// one function, which each case of its substates calls. Nothing is repeated or looped over.

void Block::init() {
  state_ = State::NotStarted;
  stateFault_ = false;
  out_mode = types::Mode::Standby;
  held_ICD_BLK_100004_T100001_1 = 0U;
}

void Block::step(const In& in, const Out& out) {
  switch (state_) {
    case State::NotStarted:
      start(in);
      break;
    case State::Standby:
      count_Standby(in);
      // "Standby" (ICD-BLK-100004-S100001)
      if (leave_Standby(in)) break;
      break;
    case State::Active:
      // "Active" (ICD-BLK-100004-S100002)
      if (leave_Active(in)) break;
      during_Active(in);
      break;
    default:  // No state of the chart: the memory was damaged, so none of it is used. This step is a first step.
      init();
      stateFault_ = true;
      start(in);
      break;
  }
  out.mode = out_mode;
}

// The first step only goes in (R2, R3).
void Block::start(const In& in) {
  enter_Standby(in);
  state_ = State::Standby;
}

// The times of "Standby" (ICD-BLK-100004-S100001), before any transition is looked at (R19).
void Block::count_Standby(const In& in) {
  // transition ICD-BLK-100004-T100001: duration(alarm, sec) > 2
  if (in.alarm) {
    if (held_ICD_BLK_100004_T100001_1 < 202U) ++held_ICD_BLK_100004_T100001_1;
  } else {
    held_ICD_BLK_100004_T100001_1 = 0U;
  }
}

// Entering "Standby" (ICD-BLK-100004-S100001): its times start, then its entry actions.
void Block::enter_Standby(const In& in) {
  // transition ICD-BLK-100004-T100001: duration(alarm, sec) > 2
  held_ICD_BLK_100004_T100001_1 = 0U;
  if (in.alarm) held_ICD_BLK_100004_T100001_1 = 1U;
  out_mode = types::Mode::Standby;
}

// The transitions that leave "Standby" (ICD-BLK-100004-S100001), by their order. True when one is taken.
bool Block::leave_Standby(const In&) {
  // Transition ICD-BLK-100004-T100001, order 1, from "Standby" to "Active":
  //   duration(alarm, sec) > 2
  if (held_ICD_BLK_100004_T100001_1 >= 202U) {
    // enters "Active" (ICD-BLK-100004-S100002)
    state_ = State::Active;
    return true;
  }
  return false;
}

// The transitions that leave "Active" (ICD-BLK-100004-S100002), by their order. True when one is taken.
bool Block::leave_Active(const In& in) {
  // Transition ICD-BLK-100004-T100002, order 1, from "Active" to "Standby":
  //   !alarm
  if (!in.alarm) {
    // enters "Standby" (ICD-BLK-100004-S100001)
    enter_Standby(in);
    state_ = State::Standby;
    return true;
  }
  return false;
}

// The during actions of "Active" (ICD-BLK-100004-S100002).
void Block::during_Active(const In&) {
  out_mode = types::Mode::Active;
}

}  // namespace icd_blocks::exec::modes

#if defined(__GNUC__)
#pragma GCC diagnostic pop
#endif
