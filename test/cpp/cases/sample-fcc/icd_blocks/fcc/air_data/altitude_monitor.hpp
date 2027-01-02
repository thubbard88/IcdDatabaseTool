// Block fcc/air_data/altitude_monitor. Generated from working copy on baseline 1.0. Do not edit.
#pragma once

#include <array>
#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::fcc::air_data::altitude_monitor {

// Two altitudes that must agree. A difference of more than 200 ft for 2 s is a fault, which stays until the next landing.
// Low-level requirement FCC-LLR-011: The altitudes disagree when they differ by more than 200 ft
// Low-level requirement FCC-LLR-012: A disagreement of 2 s latches until the next landing
// High-level requirement FCC-HLR-02: Find a disagreement of the air data
class Block final {
  struct In {
    const float& alt_left;  // ft
    const float& alt_right;  // ft
    const bool& on_ground;
  };
  struct Out {
    bool& differs;
    bool& disagree;
  };

 public:
  void init();
  void step(const In& in, const Out& out);

 private:
  // On delay (ICD-BLK-100002-E100003): on 2 s. 2 s is reached 20 steps of 0.1 s after a change
  std::uint32_t on_delay_100003_count{};
  // Edge detect "landed" (ICD-BLK-100002-E100004): rising edge
  bool landed_known{};
  bool landed_before{};
  // Latch "fault" (ICD-BLK-100002-E100005): latch
  bool fault_on{};
};

}  // namespace icd_blocks::fcc::air_data::altitude_monitor
