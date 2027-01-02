// Block enumeration_1. Generated from working copy on baseline B1. Do not edit.
#include "icd_blocks/enumeration_1.hpp"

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

namespace icd_blocks::enumeration_1 {

// One step goes through the active states from the outermost inwards, and takes at most one transition. Each state gives:
// the transitions that leave it, then its during actions, then its inner transitions. A transition of an outer state is in
// one function, which each case of its substates calls. Nothing is repeated or looped over.

void Block::init() {
  state_ = State::NotStarted;
  stateFault_ = false;
  out_echo = types::Mode::Failed;
  out_mode = types::Mode::Standby;
}

void Block::step(const In& in, const Out& out) {
  switch (state_) {
    case State::NotStarted:
      start(in);
      break;
    case State::Waiting:
      // "Waiting" (S1)
      if (leave_Waiting(in)) break;
      break;
    case State::Running:
      // "Running" (S2)
      if (leave_Running(in)) break;
      during_Running(in);
      break;
    default:  // No state of the chart: the memory was damaged, so none of it is used. This step is a first step.
      init();
      stateFault_ = true;
      start(in);
      break;
  }
  out.echo = out_echo;
  out.mode = out_mode;
}

// The first step only goes in (R2, R3).
void Block::start(const In& in) {
  enter_Waiting(in);
  state_ = State::Waiting;
}

// Entering "Waiting" (S1): its times start, then its entry actions.
void Block::enter_Waiting(const In&) {
  out_mode = types::Mode::Standby;
}

// The transitions that leave "Waiting" (S1), by their order. True when one is taken.
bool Block::leave_Waiting(const In& in) {
  // Transition T1, order 1, from "Waiting" to "Running":
  //   wanted == Mode::Active
  if (in.wanted == types::Mode::Active) {
    // enters "Running" (S2)
    enter_Running(in);
    state_ = State::Running;
    return true;
  }
  return false;
}

// Entering "Running" (S2): its times start, then its entry actions.
void Block::enter_Running(const In&) {
  out_mode = types::Mode::Active;
}

// The transitions that leave "Running" (S2), by their order. True when one is taken.
bool Block::leave_Running(const In& in) {
  // Transition T2, order 1, from "Running" to "Waiting":
  //   wanted != Mode::Active && wanted != Mode::Failed
  if ((in.wanted != types::Mode::Active) && (in.wanted != types::Mode::Failed)) {
    // enters "Waiting" (S1)
    enter_Waiting(in);
    state_ = State::Waiting;
    return true;
  }
  return false;
}

// The during actions of "Running" (S2).
void Block::during_Running(const In& in) {
  out_echo = in.wanted;
}

}  // namespace icd_blocks::enumeration_1

#if defined(__GNUC__)
#pragma GCC diagnostic pop
#endif
