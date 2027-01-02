// Block fault_monitor. Generated from baseline B1, revision r1, checksum abc. Do not edit.
#pragma once

#include <array>
#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::fault_monitor {

class Block final {
  struct In {
    const double& a;  // deg
    const double& b;  // deg
    const bool& reset;
  };
  struct Out {
    bool& over_now;
    bool& fault_out;
  };

 public:
  void init();
  void step(const In& in, const Out& out);

 private:
  // On delay "held" (ICD-BLK-200001-E100004): on 2 s. 2 s is reached 4 steps of 0.5 s after a change
  std::uint32_t held_count = static_cast<std::uint32_t>(0U);
  // Latch "fault" (ICD-BLK-200001-E100005): latch
  bool fault_on = false;
};

}  // namespace icd_blocks::fault_monitor
