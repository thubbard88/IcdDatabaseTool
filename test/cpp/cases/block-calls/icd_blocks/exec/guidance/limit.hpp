// Block exec/guidance/limit. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::exec::guidance::limit {

class Block final {
  struct In {
    const std::int32_t& wanted;
  };
  struct Out {
    std::int32_t& limited;
  };

 public:
  /** The active leaf state. NotStarted before the first step. */
  enum class State : std::uint32_t {
    NotStarted = 0,
    Low = 1,  // "Low" (ICD-BLK-200005-S100001)
    High = 2,  // "High" (ICD-BLK-200005-S100002)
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
  /** The out port limited, which keeps its value until an action sets it (R16). */
  std::int32_t out_limited = static_cast<std::int32_t>(7);
  void start(const In& in);
  void enter_Low(const In& in);
  bool leave_Low(const In& in);
  void enter_High(const In& in);
  bool leave_High(const In& in);
};

}  // namespace icd_blocks::exec::guidance::limit
