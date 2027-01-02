// Block exec/monitor. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::exec::monitor {

class Block {
  struct Ports_02b63ad9 {};
  struct In {
    const std::int32_t& raw;
    const std::int32_t& state;
  };
  struct Out {
    bool& alarm;
  };

 public:
  Block() = delete;
  /** Hand code defines this. It keeps nothing between steps: what has to be kept is a class block. */
  static void step(const In& in, const Out& out, Ports_02b63ad9);
};

}  // namespace icd_blocks::exec::monitor
