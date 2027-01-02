// Block modes_0_03. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::modes_0_03 {

class Block final {
  struct In {
    const bool& run;
    const bool& bad;
    const float& level;
  };
  struct Out {
    std::int32_t& mode;
    bool& lamp;
  };

 public:
  /** The active leaf state. NotStarted before the first step. */
  enum class State : std::uint32_t {
    NotStarted = 0,
    Off = 1,  // "Off" (ICD-BLK-000001-S000001)
    On_Low = 2,  // "Low" in "On" (ICD-BLK-000001-S000003)
    On_High = 3,  // "High" in "On" (ICD-BLK-000001-S000004)
    Fault = 4,  // "Fault" (ICD-BLK-000001-S000005)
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
  /** The out port lamp, which keeps its value until an action sets it (R16). */
  bool out_lamp = false;
  /** The out port mode, which keeps its value until an action sets it (R16). */
  std::int32_t out_mode = static_cast<std::int32_t>(0);
  /** duration() number 1 of transition ICD-BLK-000001-T000002: 5 is 4 steps after the first true one, 0.1 s at a step of 0.03 s. It stops there. */
  std::uint32_t held_ICD_BLK_000001_T000002_1 = 0U;
  /** Steps since "High" in "On" (ICD-BLK-000001-S000004) was entered, for after(): it stops at 9, 0.25 s at a step of 0.03 s. */
  std::uint32_t since_On_High = 0U;
  /** Steps since "Fault" (ICD-BLK-000001-S000005) was entered, for after(): it stops at 9, 0.25 s at a step of 0.03 s. */
  std::uint32_t since_Fault = 0U;
  void start(const In& in);
  void enter_Off(const In& in);
  bool leave_Off(const In& in);
  void count_On(const In& in);
  void enter_On(const In& in);
  bool leave_On(const In& in);
  void enter_On_Low(const In& in);
  bool leave_On_Low(const In& in);
  void count_On_High(const In& in);
  void enter_On_High(const In& in);
  bool leave_On_High(const In& in);
  void count_Fault(const In& in);
  void enter_Fault(const In& in);
  bool leave_Fault(const In& in);
};

}  // namespace icd_blocks::modes_0_03
