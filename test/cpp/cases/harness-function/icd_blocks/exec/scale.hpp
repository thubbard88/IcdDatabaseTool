// Block exec/scale. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <array>
#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::exec::scale {

// Low-level requirement LLR 3/a: Nothing is checked yet
// Low-level requirement LLR-1: Scale the value by "gain" & <limit> ? ?/
// Low-level requirement LLR-2
class Block {
  struct Ports_98bcf108 {};
  struct In {
    const float& value;  // m
    const double& gain;
    const std::array<std::int16_t, 3>& offsets;
    const types::Mode& mode;
    const types::Handle& handle;
  };
  struct Out {
    types::Level& level;
    std::array<std::int16_t, 3>& shifted;
    double& ratio;
    bool& active;
    types::Handle& same_handle;
  };

 public:
  Block() = delete;
  /** Hand code defines this. It keeps nothing between steps: what has to be kept is a class block. */
  static void step(const In& in, const Out& out, Ports_98bcf108);
};

}  // namespace icd_blocks::exec::scale
