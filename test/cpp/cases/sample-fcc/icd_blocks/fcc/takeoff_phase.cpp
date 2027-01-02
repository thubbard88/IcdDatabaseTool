// Block fcc/takeoff_phase. Generated from working copy on baseline 1.0. Do not edit.
#include "icd_blocks/fcc/takeoff_phase.hpp"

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

namespace icd_blocks::fcc::takeoff_phase {

// One step goes through the active states from the outermost inwards, and takes at most one transition. Each state gives:
// the transitions that leave it, then its during actions, then its inner transitions. A transition of an outer state is in
// one function, which each case of its substates calls. Nothing is repeated or looped over.

void Block::init() {
  state_ = State::NotStarted;
  stateFault_ = false;
  out_feather_arm = false;
  held_ICD_BLK_100004_T100001_1 = 0U;
}

void Block::step(const In& in, const Out& out) {
  switch (state_) {
    case State::NotStarted:
      start(in);
      break;
    case State::Ground:
      // "Ground" (ICD-BLK-100004-S100000)
      if (leave_Ground(in)) break;
      break;
    case State::Takeoff_Confirming:
      count_Takeoff_Confirming(in);
      // "Takeoff" (ICD-BLK-100004-S100001)
      if (leave_Takeoff(in)) break;
      // "Confirming" in "Takeoff" (ICD-BLK-100004-S100003)
      if (leave_Takeoff_Confirming(in)) break;
      break;
    case State::Takeoff_Armed:
      // "Takeoff" (ICD-BLK-100004-S100001)
      if (leave_Takeoff(in)) break;
      break;
    case State::Airborne:
      // "Airborne" (ICD-BLK-100004-S100002)
      if (leave_Airborne(in)) break;
      break;
    default:  // No state of the chart: the memory was damaged, so none of it is used. This step is a first step.
      init();
      stateFault_ = true;
      start(in);
      break;
  }
  out.feather_arm = out_feather_arm;
}

// The first step only goes in (R2, R3).
void Block::start(const In& in) {
  enter_Ground(in);
  state_ = State::Ground;
}

// Entering "Ground" (ICD-BLK-100004-S100000): its times start, then its entry actions.
void Block::enter_Ground(const In&) {
  out_feather_arm = false;
}

// The transitions that leave "Ground" (ICD-BLK-100004-S100000), by their order. True when one is taken.
bool Block::leave_Ground(const In& in) {
  // Transition ICD-BLK-100004-T100000, order 1, from "Ground" to "Takeoff":
  //   on_ground && torque_left > 60 && torque_right > 60
  if (in.on_ground && (in.torque_left > 60.0F) && (in.torque_right > 60.0F)) {
    // enters "Takeoff" (ICD-BLK-100004-S100001), then "Confirming" in "Takeoff" (ICD-BLK-100004-S100003)
    enter_Takeoff_Confirming(in);
    state_ = State::Takeoff_Confirming;
    return true;
  }
  return false;
}

// The transitions that leave "Takeoff" (ICD-BLK-100004-S100001), by their order. True when one is taken.
bool Block::leave_Takeoff(const In& in) {
  // Transition ICD-BLK-100004-T100002, order 1, from "Takeoff" to "Ground":
  //   on_ground && torque_left < 40 && torque_right < 40
  if (in.on_ground && (in.torque_left < 40.0F) && (in.torque_right < 40.0F)) {
    // enters "Ground" (ICD-BLK-100004-S100000)
    enter_Ground(in);
    state_ = State::Ground;
    return true;
  }
  // Transition ICD-BLK-100004-T100003, order 2, from "Takeoff" to "Airborne":
  //   !on_ground && torque_left < 40 && torque_right < 40
  if (!in.on_ground && (in.torque_left < 40.0F) && (in.torque_right < 40.0F)) {
    // enters "Airborne" (ICD-BLK-100004-S100002)
    enter_Airborne(in);
    state_ = State::Airborne;
    return true;
  }
  return false;
}

// The times of "Confirming" in "Takeoff" (ICD-BLK-100004-S100003), before any transition is looked at (R19).
void Block::count_Takeoff_Confirming(const In& in) {
  // transition ICD-BLK-100004-T100001: duration(torque_left > 60 && torque_right > 60, sec) > 1
  if ((in.torque_left > 60.0F) && (in.torque_right > 60.0F)) {
    if (held_ICD_BLK_100004_T100001_1 < 52U) ++held_ICD_BLK_100004_T100001_1;
  } else {
    held_ICD_BLK_100004_T100001_1 = 0U;
  }
}

// Entering "Confirming" in "Takeoff" (ICD-BLK-100004-S100003): its times start, then its entry actions.
void Block::enter_Takeoff_Confirming(const In& in) {
  // transition ICD-BLK-100004-T100001: duration(torque_left > 60 && torque_right > 60, sec) > 1
  held_ICD_BLK_100004_T100001_1 = 0U;
  if ((in.torque_left > 60.0F) && (in.torque_right > 60.0F)) held_ICD_BLK_100004_T100001_1 = 1U;
  out_feather_arm = false;
}

// The transitions that leave "Confirming" in "Takeoff" (ICD-BLK-100004-S100003), by their order. True when one is taken.
bool Block::leave_Takeoff_Confirming(const In& in) {
  // Transition ICD-BLK-100004-T100001, order 1, from "Confirming" to "Armed":
  //   duration(torque_left > 60 && torque_right > 60, sec) > 1
  if (held_ICD_BLK_100004_T100001_1 >= 52U) {
    // enters "Armed" in "Takeoff" (ICD-BLK-100004-S100004)
    enter_Takeoff_Armed(in);
    state_ = State::Takeoff_Armed;
    return true;
  }
  return false;
}

// Entering "Armed" in "Takeoff" (ICD-BLK-100004-S100004): its times start, then its entry actions.
void Block::enter_Takeoff_Armed(const In&) {
  out_feather_arm = true;
}

// Entering "Airborne" (ICD-BLK-100004-S100002): its times start, then its entry actions.
void Block::enter_Airborne(const In&) {
  out_feather_arm = false;
}

// The transitions that leave "Airborne" (ICD-BLK-100004-S100002), by their order. True when one is taken.
bool Block::leave_Airborne(const In& in) {
  // Transition ICD-BLK-100004-T100004, order 1, from "Airborne" to "Ground":
  //   on_ground
  if (in.on_ground) {
    // enters "Ground" (ICD-BLK-100004-S100000)
    enter_Ground(in);
    state_ = State::Ground;
    return true;
  }
  return false;
}

}  // namespace icd_blocks::fcc::takeoff_phase

#if defined(__GNUC__)
#pragma GCC diagnostic pop
#endif
