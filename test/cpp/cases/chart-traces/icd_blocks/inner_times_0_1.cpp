// Block inner_times_0_1. Generated from working copy on baseline B1. Do not edit.
#include "icd_blocks/inner_times_0_1.hpp"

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

namespace icd_blocks::inner_times_0_1 {

// One step goes through the active states from the outermost inwards, and takes at most one transition. Each state gives:
// the transitions that leave it, then its during actions, then its inner transitions. A transition of an outer state is in
// one function, which each case of its substates calls. Nothing is repeated or looped over.

void Block::init() {
  state_ = State::NotStarted;
  stateFault_ = false;
  out_entered = static_cast<std::int32_t>(0);
  out_mode = static_cast<std::int32_t>(0);
  held_ICD_BLK_000001_T000001_1 = 0U;
  since_A = 0U;
  since_A_B_D = 0U;
}

void Block::step(const In& in, const Out& out) {
  switch (state_) {
    case State::NotStarted:
      start(in);
      break;
    case State::A_B_C:
      count_A(in);
      // "A" (ICD-BLK-000001-S000001)
      if (leave_A(in)) break;
      if (inner_A(in)) break;
      break;
    case State::A_B_D:
      count_A(in);
      count_A_B_D(in);
      // "A" (ICD-BLK-000001-S000001)
      if (leave_A(in)) break;
      if (inner_A(in)) break;
      // "D" in "B" in "A" (ICD-BLK-000001-S000004)
      if (leave_A_B_D(in)) break;
      break;
    case State::E:
      break;
    default:  // No state of the chart: the memory was damaged, so none of it is used. This step is a first step.
      init();
      stateFault_ = true;
      start(in);
      break;
  }
  out.entered = out_entered;
  out.mode = out_mode;
}

// The first step only goes in (R2, R3).
void Block::start(const In& in) {
  enter_A(in);
  enter_A_B(in);
  enter_A_B_C(in);
  state_ = State::A_B_C;
}

// The times of "A" (ICD-BLK-000001-S000001), before any transition is looked at (R19).
void Block::count_A(const In& in) {
  if (since_A < 10U) ++since_A;
  // transition ICD-BLK-000001-T000001: duration(go, sec) >= 0.25
  if (in.go) {
    if (held_ICD_BLK_000001_T000001_1 < 4U) ++held_ICD_BLK_000001_T000001_1;
  } else {
    held_ICD_BLK_000001_T000001_1 = 0U;
  }
}

// Entering "A" (ICD-BLK-000001-S000001): its times start, then its entry actions.
void Block::enter_A(const In& in) {
  since_A = 0U;
  // transition ICD-BLK-000001-T000001: duration(go, sec) >= 0.25
  held_ICD_BLK_000001_T000001_1 = 0U;
  if (in.go) held_ICD_BLK_000001_T000001_1 = 1U;
}

// The transitions that leave "A" (ICD-BLK-000001-S000001), by their order. True when one is taken.
bool Block::leave_A(const In& in) {
  // Transition ICD-BLK-000001-T000002, order 2, from "A" to "E":
  //   after(1, sec)
  if (since_A >= 10U) {
    // enters "E" (ICD-BLK-000001-S000005)
    enter_E(in);
    state_ = State::E;
    return true;
  }
  return false;
}

// The inner transitions "A" (ICD-BLK-000001-S000001), by their order. True when one is taken.
bool Block::inner_A(const In& in) {
  // Transition ICD-BLK-000001-T000001 (inner), order 1, from "A" to "D":
  //   duration(go, sec) >= 0.25
  if (held_ICD_BLK_000001_T000001_1 >= 4U) {
    // enters "B" in "A" (ICD-BLK-000001-S000002), then "D" in "B" in "A" (ICD-BLK-000001-S000004)
    enter_A_B(in);
    enter_A_B_D(in);
    state_ = State::A_B_D;
    return true;
  }
  return false;
}

// Entering "B" in "A" (ICD-BLK-000001-S000002): its times start, then its entry actions.
void Block::enter_A_B(const In& in) {
  out_entered = in.n;
}

// Entering "C" in "B" in "A" (ICD-BLK-000001-S000003): its times start, then its entry actions.
void Block::enter_A_B_C(const In&) {
  out_mode = static_cast<std::int32_t>(1);
}

// The times of "D" in "B" in "A" (ICD-BLK-000001-S000004), before any transition is looked at (R19).
void Block::count_A_B_D(const In&) {
  if (since_A_B_D < 2U) ++since_A_B_D;
}

// Entering "D" in "B" in "A" (ICD-BLK-000001-S000004): its times start, then its entry actions.
void Block::enter_A_B_D(const In&) {
  since_A_B_D = 0U;
  out_mode = static_cast<std::int32_t>(2);
}

// The transitions that leave "D" in "B" in "A" (ICD-BLK-000001-S000004), by their order. True when one is taken.
bool Block::leave_A_B_D(const In& in) {
  // Transition ICD-BLK-000001-T000003, order 1, from "D" to "C":
  //   after(0.2, sec)
  if (since_A_B_D >= 2U) {
    // enters "C" in "B" in "A" (ICD-BLK-000001-S000003)
    enter_A_B_C(in);
    state_ = State::A_B_C;
    return true;
  }
  return false;
}

// Entering "E" (ICD-BLK-000001-S000005): its times start, then its entry actions.
void Block::enter_E(const In&) {
  out_mode = static_cast<std::int32_t>(3);
}

}  // namespace icd_blocks::inner_times_0_1

#if defined(__GNUC__)
#pragma GCC diagnostic pop
#endif
