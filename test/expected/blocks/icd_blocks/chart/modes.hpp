// Block exec/modes. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::exec::modes {

class Block final {
  struct In {
    const bool& alarm;
  };
  struct Out {
    types::Mode& mode;
  };

 public:
  /** The active leaf state. NotStarted before the first step. */
  enum class State : std::uint32_t {
    NotStarted = 0,
    Standby = 1,  // "Standby" (ICD-BLK-100004-S100001)
    Active = 2,  // "Active" (ICD-BLK-100004-S100002)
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
  /** The out port mode, which keeps its value until an action sets it (R16). */
  types::Mode out_mode = types::Mode::Standby;
  /** duration() number 1 of transition ICD-BLK-100004-T100001: 202 is 201 steps after the first true one, 2 s at a step of 0.01 s. It stops there. */
  std::uint32_t held_ICD_BLK_100004_T100001_1 = 0U;
  void start(const In& in);
  void count_Standby(const In& in);
  void enter_Standby(const In& in);
  bool leave_Standby(const In& in);
  bool leave_Active(const In& in);
  void during_Active(const In& in);
};

}  // namespace icd_blocks::exec::modes
