// Block inner_1. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::inner_1 {

class Block final {
  struct In {
    const std::int32_t& n;
    const bool& go;
    const bool& leave;
    const bool& back;
  };
  struct Out {
    std::int32_t& mode;
    std::int32_t& seen;
    std::int32_t& inside;
    std::int32_t& at;
    std::int32_t& gone;
  };

 public:
  /** The active leaf state. NotStarted before the first step. */
  enum class State : std::uint32_t {
    NotStarted = 0,
    A_B = 1,  // "B" in "A" (ICD-BLK-000001-S000002)
    A_C = 2,  // "C" in "A" (ICD-BLK-000001-S000003)
    D = 3,  // "D" (ICD-BLK-000001-S000004)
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
  /** The out port at, which keeps its value until an action sets it (R16). */
  std::int32_t out_at = static_cast<std::int32_t>(0);
  /** The out port gone, which keeps its value until an action sets it (R16). */
  std::int32_t out_gone = static_cast<std::int32_t>(0);
  /** The out port inside, which keeps its value until an action sets it (R16). */
  std::int32_t out_inside = static_cast<std::int32_t>(0);
  /** The out port mode, which keeps its value until an action sets it (R16). */
  std::int32_t out_mode = static_cast<std::int32_t>(0);
  /** The out port seen, which keeps its value until an action sets it (R16). */
  std::int32_t out_seen = static_cast<std::int32_t>(0);
  void start(const In& in);
  bool leave_A(const In& in);
  bool inner_A(const In& in);
  void during_A(const In& in);
  void enter_A_B(const In& in);
  void during_A_B(const In& in);
  void enter_A_C(const In& in);
  bool leave_A_C(const In& in);
  void during_A_C(const In& in);
  void exit_A_C(const In& in);
  void enter_D(const In& in);
  bool leave_D(const In& in);
  void exitTo(std::uint32_t remain, const In& in);
};

}  // namespace icd_blocks::inner_1
