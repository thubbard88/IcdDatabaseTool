// Block modes_0_03. Generated from working copy on baseline B1. Do not edit.
#include "icd_blocks/modes_0_03.hpp"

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

namespace icd_blocks::modes_0_03 {

// One step goes through the active states from the outermost inwards, and takes at most one transition. Each state gives:
// the transitions that leave it, then its during actions, then its inner transitions. A transition of an outer state is in
// one function, which each case of its substates calls. Nothing is repeated or looped over.

void Block::init() {
  state_ = State::NotStarted;
  stateFault_ = false;
  out_lamp = false;
  out_mode = static_cast<std::int32_t>(0);
  held_ICD_BLK_000001_T000002_1 = 0U;
  since_On_High = 0U;
  since_Fault = 0U;
}

void Block::step(const In& in, const Out& out) {
  switch (state_) {
    case State::NotStarted:
      start(in);
      break;
    case State::Off:
      // "Off" (ICD-BLK-000001-S000001)
      if (leave_Off(in)) break;
      break;
    case State::On_Low:
      count_On(in);
      // "On" (ICD-BLK-000001-S000002)
      if (leave_On(in)) break;
      // "Low" in "On" (ICD-BLK-000001-S000003)
      if (leave_On_Low(in)) break;
      break;
    case State::On_High:
      count_On(in);
      count_On_High(in);
      // "On" (ICD-BLK-000001-S000002)
      if (leave_On(in)) break;
      // "High" in "On" (ICD-BLK-000001-S000004)
      if (leave_On_High(in)) break;
      break;
    case State::Fault:
      count_Fault(in);
      // "Fault" (ICD-BLK-000001-S000005)
      if (leave_Fault(in)) break;
      break;
    default:  // No state of the chart: the memory was damaged, so none of it is used. This step is a first step.
      init();
      stateFault_ = true;
      start(in);
      break;
  }
  out.lamp = out_lamp;
  out.mode = out_mode;
}

// The first step only goes in (R2, R3).
void Block::start(const In& in) {
  enter_Off(in);
  state_ = State::Off;
}

// Entering "Off" (ICD-BLK-000001-S000001): its times start, then its entry actions.
void Block::enter_Off(const In&) {
  out_lamp = false;
  out_mode = static_cast<std::int32_t>(0);
}

// The transitions that leave "Off" (ICD-BLK-000001-S000001), by their order. True when one is taken.
bool Block::leave_Off(const In& in) {
  // Transition ICD-BLK-000001-T000001, order 1, from "Off" to "On":
  //   run
  if (in.run) {
    // enters "On" (ICD-BLK-000001-S000002), then "Low" in "On" (ICD-BLK-000001-S000003)
    enter_On(in);
    enter_On_Low(in);
    state_ = State::On_Low;
    return true;
  }
  return false;
}

// The times of "On" (ICD-BLK-000001-S000002), before any transition is looked at (R19).
void Block::count_On(const In& in) {
  // transition ICD-BLK-000001-T000002: duration(bad, sec) >= 0.1
  if (in.bad) {
    if (held_ICD_BLK_000001_T000002_1 < 5U) ++held_ICD_BLK_000001_T000002_1;
  } else {
    held_ICD_BLK_000001_T000002_1 = 0U;
  }
}

// Entering "On" (ICD-BLK-000001-S000002): its times start, then its entry actions.
void Block::enter_On(const In& in) {
  // transition ICD-BLK-000001-T000002: duration(bad, sec) >= 0.1
  held_ICD_BLK_000001_T000002_1 = 0U;
  if (in.bad) held_ICD_BLK_000001_T000002_1 = 1U;
  out_lamp = true;
}

// The transitions that leave "On" (ICD-BLK-000001-S000002), by their order. True when one is taken.
bool Block::leave_On(const In& in) {
  // Transition ICD-BLK-000001-T000002, order 1, from "On" to "Fault":
  //   duration(bad, sec) >= 0.1
  if (held_ICD_BLK_000001_T000002_1 >= 5U) {
    // enters "Fault" (ICD-BLK-000001-S000005)
    enter_Fault(in);
    state_ = State::Fault;
    return true;
  }
  // Transition ICD-BLK-000001-T000003, order 2, from "On" to "Off":
  //   !run
  if (!in.run) {
    // enters "Off" (ICD-BLK-000001-S000001)
    enter_Off(in);
    state_ = State::Off;
    return true;
  }
  return false;
}

// Entering "Low" in "On" (ICD-BLK-000001-S000003): its times start, then its entry actions.
void Block::enter_On_Low(const In&) {
  out_mode = static_cast<std::int32_t>(1);
}

// The transitions that leave "Low" in "On" (ICD-BLK-000001-S000003), by their order. True when one is taken.
bool Block::leave_On_Low(const In& in) {
  // Transition ICD-BLK-000001-T000004, order 1, from "Low" to "High":
  //   level > 5.5
  if (in.level > 5.5F) {
    // enters "High" in "On" (ICD-BLK-000001-S000004)
    enter_On_High(in);
    state_ = State::On_High;
    return true;
  }
  return false;
}

// The times of "High" in "On" (ICD-BLK-000001-S000004), before any transition is looked at (R19).
void Block::count_On_High(const In&) {
  if (since_On_High < 9U) ++since_On_High;
}

// Entering "High" in "On" (ICD-BLK-000001-S000004): its times start, then its entry actions.
void Block::enter_On_High(const In&) {
  since_On_High = 0U;
  out_mode = static_cast<std::int32_t>(2);
}

// The transitions that leave "High" in "On" (ICD-BLK-000001-S000004), by their order. True when one is taken.
bool Block::leave_On_High(const In& in) {
  // Transition ICD-BLK-000001-T000005, order 1, from "High" to "Low":
  //   level <= 5.5 && after(0.25, sec)
  if ((in.level <= 5.5F) && (since_On_High >= 9U)) {
    // enters "Low" in "On" (ICD-BLK-000001-S000003)
    enter_On_Low(in);
    state_ = State::On_Low;
    return true;
  }
  return false;
}

// The times of "Fault" (ICD-BLK-000001-S000005), before any transition is looked at (R19).
void Block::count_Fault(const In&) {
  if (since_Fault < 9U) ++since_Fault;
}

// Entering "Fault" (ICD-BLK-000001-S000005): its times start, then its entry actions.
void Block::enter_Fault(const In&) {
  since_Fault = 0U;
  out_lamp = false;
  out_mode = static_cast<std::int32_t>(3);
}

// The transitions that leave "Fault" (ICD-BLK-000001-S000005), by their order. True when one is taken.
bool Block::leave_Fault(const In& in) {
  // Transition ICD-BLK-000001-T000006, order 1, from "Fault" to "Off":
  //   after(0.25, sec) && !run
  if ((since_Fault >= 9U) && !in.run) {
    // enters "Off" (ICD-BLK-000001-S000001)
    enter_Off(in);
    state_ = State::Off;
    return true;
  }
  return false;
}

}  // namespace icd_blocks::modes_0_03

#if defined(__GNUC__)
#pragma GCC diagnostic pop
#endif
