// Block inner_times_0_1. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::inner_times_0_1 {

class Block final {
  struct In {
    const std::int32_t& n;
    const bool& go;
  };
  struct Out {
    std::int32_t& mode;
    std::int32_t& entered;
  };

 public:
  /** The active leaf state. NotStarted before the first step. */
  enum class State : std::uint32_t {
    NotStarted = 0,
    A_B_C = 1,  // "C" in "B" in "A" (ICD-BLK-000001-S000003)
    A_B_D = 2,  // "D" in "B" in "A" (ICD-BLK-000001-S000004)
    E = 3,  // "E" (ICD-BLK-000001-S000005)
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
  /** The out port entered, which keeps its value until an action sets it (R16). */
  std::int32_t out_entered = static_cast<std::int32_t>(0);
  /** The out port mode, which keeps its value until an action sets it (R16). */
  std::int32_t out_mode = static_cast<std::int32_t>(0);
  /** duration() number 1 of transition ICD-BLK-000001-T000001: 4 is 3 steps after the first true one, 0.25 s at a step of 0.1 s. It stops there. */
  std::uint32_t held_ICD_BLK_000001_T000001_1 = 0U;
  /** Steps since "A" (ICD-BLK-000001-S000001) was entered, for after(): it stops at 10, 1 s at a step of 0.1 s. */
  std::uint32_t since_A = 0U;
  /** Steps since "D" in "B" in "A" (ICD-BLK-000001-S000004) was entered, for after(): it stops at 2, 0.2 s at a step of 0.1 s. */
  std::uint32_t since_A_B_D = 0U;
  void start(const In& in);
  void count_A(const In& in);
  void enter_A(const In& in);
  bool leave_A(const In& in);
  bool inner_A(const In& in);
  void enter_A_B(const In& in);
  void enter_A_B_C(const In& in);
  void count_A_B_D(const In& in);
  void enter_A_B_D(const In& in);
  bool leave_A_B_D(const In& in);
  void enter_E(const In& in);
};

}  // namespace icd_blocks::inner_times_0_1
