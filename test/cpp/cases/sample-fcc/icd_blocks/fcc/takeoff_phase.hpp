// Block fcc/takeoff_phase. Generated from working copy on baseline 1.0. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::fcc::takeoff_phase {

// Arms the autofeather for takeoff. It stays armed when one engine loses power, as that is when it must act.
// Low-level requirement FCC-LLR-021: Arm after 1 s of takeoff power on both engines
// Low-level requirement FCC-LLR-022: Stay armed when one engine alone loses power
// High-level requirement FCC-HLR-03: Feather the propeller of a failed engine at takeoff
class Block final {
  struct In {
    const float& torque_left;  // %
    const float& torque_right;  // %
    const bool& on_ground;
  };
  struct Out {
    bool& autofeather_arm;
  };

 public:
  /** The active leaf state. NotStarted before the first step. */
  enum class State : std::uint32_t {
    NotStarted = 0,
    Ground = 1,  // "Ground" (ICD-BLK-100004-S100000)
    Takeoff_Confirming = 2,  // "Confirming" in "Takeoff" (ICD-BLK-100004-S100003)
    Takeoff_Armed = 3,  // "Armed" in "Takeoff" (ICD-BLK-100004-S100004)
    Airborne = 4,  // "Airborne" (ICD-BLK-100004-S100002)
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
  /** The out port autofeather_arm, which keeps its value until an action sets it (R16). */
  bool out_autofeather_arm = false;
  /** duration() number 1 of transition ICD-BLK-100004-T100001: 52 is 51 steps after the first true one, 1 s at a step of 0.02 s. It stops there. */
  std::uint32_t held_ICD_BLK_100004_T100001_1 = 0U;
  void start(const In& in);
  void enter_Ground(const In& in);
  bool leave_Ground(const In& in);
  bool leave_Takeoff(const In& in);
  void count_Takeoff_Confirming(const In& in);
  void enter_Takeoff_Confirming(const In& in);
  bool leave_Takeoff_Confirming(const In& in);
  void enter_Takeoff_Armed(const In& in);
  void enter_Airborne(const In& in);
  bool leave_Airborne(const In& in);
};

}  // namespace icd_blocks::fcc::takeoff_phase
