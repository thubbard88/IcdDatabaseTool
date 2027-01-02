// Block inner_1. Generated from working copy on baseline B1. Do not edit.
#include "icd_blocks/inner_1.hpp"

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

namespace icd_blocks::inner_1 {

// One step goes through the active states from the outermost inwards, and takes at most one transition. Each state gives:
// the transitions that leave it, then its during actions, then its inner transitions. A transition of an outer state is in
// one function, which each case of its substates calls. Nothing is repeated or looped over.

void Block::init() {
  state_ = State::NotStarted;
  stateFault_ = false;
  out_at = static_cast<std::int32_t>(0);
  out_gone = static_cast<std::int32_t>(0);
  out_inside = static_cast<std::int32_t>(0);
  out_mode = static_cast<std::int32_t>(0);
  out_seen = static_cast<std::int32_t>(0);
}

void Block::step(const In& in, const Out& out) {
  switch (state_) {
    case State::NotStarted:
      start(in);
      break;
    case State::A_B:
      // "A" (ICD-BLK-000001-S000001)
      if (leave_A(in)) break;
      during_A(in);
      if (inner_A(in)) break;
      // "B" in "A" (ICD-BLK-000001-S000002)
      during_A_B(in);
      break;
    case State::A_C:
      // "A" (ICD-BLK-000001-S000001)
      if (leave_A(in)) break;
      during_A(in);
      if (inner_A(in)) break;
      // "C" in "A" (ICD-BLK-000001-S000003)
      if (leave_A_C(in)) break;
      during_A_C(in);
      break;
    case State::D:
      // "D" (ICD-BLK-000001-S000004)
      if (leave_D(in)) break;
      break;
    default:  // No state of the chart: the memory was damaged, so none of it is used. This step is a first step.
      init();
      stateFault_ = true;
      start(in);
      break;
  }
  out.at = out_at;
  out.gone = out_gone;
  out.inside = out_inside;
  out.mode = out_mode;
  out.seen = out_seen;
}

// The first step only goes in (R2, R3).
void Block::start(const In& in) {
  enter_A_B(in);
  state_ = State::A_B;
}

// The transitions that leave "A" (ICD-BLK-000001-S000001), by their order. True when one is taken.
bool Block::leave_A(const In& in) {
  // Transition ICD-BLK-000001-T000002, order 1, from "A" to "D":
  //   leave
  if (in.leave) {
    exitTo(0U, in);  // leaves all but the 0 outermost active states
    // enters "D" (ICD-BLK-000001-S000004)
    enter_D(in);
    state_ = State::D;
    return true;
  }
  return false;
}

// The inner transitions "A" (ICD-BLK-000001-S000001), by their order. True when one is taken.
bool Block::inner_A(const In& in) {
  // Transition ICD-BLK-000001-T000001 (inner), order 1, from "A" to "C":
  //   go
  if (in.go) {
    exitTo(1U, in);  // leaves all but the 1 outermost active states
    // enters "C" in "A" (ICD-BLK-000001-S000003)
    enter_A_C(in);
    state_ = State::A_C;
    return true;
  }
  return false;
}

// The during actions of "A" (ICD-BLK-000001-S000001).
void Block::during_A(const In& in) {
  out_seen = in.n;
}

// Entering "B" in "A" (ICD-BLK-000001-S000002): its times start, then its entry actions.
void Block::enter_A_B(const In&) {
  out_mode = static_cast<std::int32_t>(1);
}

// The during actions of "B" in "A" (ICD-BLK-000001-S000002).
void Block::during_A_B(const In& in) {
  out_inside = in.n;
}

// Entering "C" in "A" (ICD-BLK-000001-S000003): its times start, then its entry actions.
void Block::enter_A_C(const In& in) {
  out_at = in.n;
  out_mode = static_cast<std::int32_t>(2);
}

// The transitions that leave "C" in "A" (ICD-BLK-000001-S000003), by their order. True when one is taken.
bool Block::leave_A_C(const In& in) {
  // Transition ICD-BLK-000001-T000003, order 1, from "C" to "B":
  //   back
  if (in.back) {
    exitTo(1U, in);  // leaves all but the 1 outermost active states
    // enters "B" in "A" (ICD-BLK-000001-S000002)
    enter_A_B(in);
    state_ = State::A_B;
    return true;
  }
  return false;
}

// The during actions of "C" in "A" (ICD-BLK-000001-S000003).
void Block::during_A_C(const In& in) {
  out_inside = in.n;
}

// The exit actions of "C" in "A" (ICD-BLK-000001-S000003).
void Block::exit_A_C(const In& in) {
  out_gone = in.n;
}

// Entering "D" (ICD-BLK-000001-S000004): its times start, then its entry actions.
void Block::enter_D(const In&) {
  out_mode = static_cast<std::int32_t>(3);
}

// The transitions that leave "D" (ICD-BLK-000001-S000004), by their order. True when one is taken.
bool Block::leave_D(const In& in) {
  // Transition ICD-BLK-000001-T000004, order 1, from "D" to "A":
  //   !leave
  if (!in.leave) {
    // enters "A" (ICD-BLK-000001-S000001), then "B" in "A" (ICD-BLK-000001-S000002)
    enter_A_B(in);
    state_ = State::A_B;
    return true;
  }
  return false;
}

// The exit actions from the leaf outwards (R11), until only `remain` states are left active.
void Block::exitTo(std::uint32_t remain, const In& in) {
  switch (state_) {
    case State::A_C:
      if (remain <= 1U) exit_A_C(in);
      break;
    default:  // no exit action in this state
      break;
  }
}

}  // namespace icd_blocks::inner_1

#if defined(__GNUC__)
#pragma GCC diagnostic pop
#endif
