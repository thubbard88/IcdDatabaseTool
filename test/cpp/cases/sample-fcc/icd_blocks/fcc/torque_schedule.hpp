// Block fcc/torque_schedule. Generated from working copy on baseline 1.0. Do not edit.
#pragma once

#include "icd_blocks/types.hpp"

namespace icd_blocks::fcc::torque_schedule {

// The highest torque that the engines may give at this altitude and temperature.
// Low-level requirement FCC-LLR-041: The torque limit falls with altitude and hot air
// High-level requirement FCC-HLR-05: Keep the engines inside their torque limit
class Block {
  struct Ports_a0451f26 {};
  struct In {
    const float& altitude;  // ft
    const float& air_temp;  // degC
  };
  struct Out {
    float& limit;  // %
  };

 public:
  /** Seconds from one step of this block to the next. In the diagram it runs at 10 Hz. */
  static constexpr double kStepSeconds = 0.1;
  Block() = delete;
  /** Hand code defines this. It keeps nothing between steps: what has to be kept is a class block. */
  static void step(const In& in, const Out& out, Ports_a0451f26);
};

}  // namespace icd_blocks::fcc::torque_schedule
