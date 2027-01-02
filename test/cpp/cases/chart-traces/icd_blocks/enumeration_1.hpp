// Block enumeration_1. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::enumeration_1 {

class Block final {
  struct In {
    const types::Mode& wanted;
  };
  struct Out {
    types::Mode& mode;
    types::Mode& echo;
  };

 public:
  /** The active leaf state. NotStarted before the first step. */
  enum class State : std::uint32_t {
    NotStarted = 0,
    Waiting = 1,  // "Waiting" (S1)
    Running = 2,  // "Running" (S2)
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
  /** The out port echo, which keeps its value until an action sets it (R16). */
  types::Mode out_echo = types::Mode::Failed;
  /** The out port mode, which keeps its value until an action sets it (R16). */
  types::Mode out_mode = types::Mode::Standby;
  void start(const In& in);
  void enter_Waiting(const In& in);
  bool leave_Waiting(const In& in);
  void enter_Running(const In& in);
  bool leave_Running(const In& in);
  void during_Running(const In& in);
};

}  // namespace icd_blocks::enumeration_1
