// Block exec/mix. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <array>
#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::exec::mix {

// Makes one state of all sources.
// Low-level requirement LLR-1: Mix the sources
class Block {
  struct Ports_12d4019e {};
  struct In {
    const double& pitch;  // deg
    const std::array<std::uint8_t, 4>& flags;
    const types::Reason& reason;
    const types::State& state;
    const types::ItemRef& item;
    const std::int32_t& std;
    const types::Mode& types;
  };
  struct Out {
    types::NavState& nav_state;
    types::Vector& vector;
  };

 public:
  Block() = delete;
  /** Hand code defines this. It keeps nothing between steps: what has to be kept is a class block. */
  static void step(const In& in, const Out& out, Ports_12d4019e);
};

}  // namespace icd_blocks::exec::mix
