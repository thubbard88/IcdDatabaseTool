// Block wide_1. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::wide_1 {

class Block final {
  struct In {
    const std::uint64_t& count;
    const std::int64_t& offset;
  };
  struct Out {
    std::uint64_t& held;
    std::int64_t& seen;
  };

 public:
  /** The active leaf state. NotStarted before the first step. */
  enum class State : std::uint32_t {
    NotStarted = 0,
    Low = 1,  // "Low" (S1)
    High = 2,  // "High" (S2)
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
  /** The out port held, which keeps its value until an action sets it (R16). */
  std::uint64_t out_held = static_cast<std::uint64_t>(0U);
  /** The out port seen, which keeps its value until an action sets it (R16). */
  std::int64_t out_seen = static_cast<std::int64_t>(0);
  void start(const In& in);
  void enter_Low(const In& in);
  bool leave_Low(const In& in);
  void enter_High(const In& in);
  bool leave_High(const In& in);
  void during_High(const In& in);
};

}  // namespace icd_blocks::wide_1
