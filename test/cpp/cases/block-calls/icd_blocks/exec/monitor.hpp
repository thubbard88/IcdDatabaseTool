// Block exec/monitor. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::exec::monitor {

class Block {
  struct Ports_a81582bc {};
  struct In {
    const std::int32_t& raw;
    const bool& high;
  };
  struct Out {
    bool& alarm;
  };

 public:
  /** Seconds from one step of this block to the next. In the diagram it runs at 25 Hz. */
  static constexpr double kStepSeconds = 0.04;
  Block() = delete;
  /** Hand code defines this. It keeps nothing between steps: what has to be kept is a class block. */
  static void step(const In& in, const Out& out, Ports_a81582bc);
};

}  // namespace icd_blocks::exec::monitor
