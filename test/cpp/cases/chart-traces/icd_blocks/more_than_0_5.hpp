// Block more_than_0_5. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::more_than_0_5 {

class Block final {
  struct In {
    const bool& a;
  };
  struct Out {
    bool& done;
  };

 public:
  /** The active leaf state. NotStarted before the first step. */
  enum class State : std::uint32_t {
    NotStarted = 0,
    Wait = 1,  // "Wait" (ICD-BLK-000001-S000001)
    Ready = 2,  // "Ready" (ICD-BLK-000001-S000002)
  };
  State state() const { return state_; }
  /** True once the memory held no state of the chart, until init() is called. That step began the chart again, as after init(). */
  bool stateFault() const { return stateFault_; }
  void init();
  void step(const In& in, const Out& out);

 private:
  /** The active leaf state. */
  State state_ = State::NotStarted;
  /** Set when state_ held no state of the chart, and init() and start() were run because of it. */
  bool stateFault_ = false;
  /** The out port done, which keeps its value until an action sets it (R16). */
  bool out_done = false;
  /** duration() number 1 of transition ICD-BLK-000001-T000001: 6 is 5 steps after the first true one, 2 s at a step of 0.5 s. It stops there. */
  std::uint32_t held_ICD_BLK_000001_T000001_1 = 0U;
  void start(const In& in);
  void count_Wait(const In& in);
  void enter_Wait(const In& in);
  bool leave_Wait(const In& in);
  void enter_Ready(const In& in);
};

}  // namespace icd_blocks::more_than_0_5
