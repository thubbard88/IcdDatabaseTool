// Block exec/source. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::exec::source {

class Block {
  struct Ports_646b721c {};
  struct In {
    const std::int32_t& seed;
  };
  struct Out {
    types::Handle& made;
  };

 public:
  /** Seconds from one step of this block to the next. In the diagram it runs at 100 Hz. */
  static constexpr double kStepSeconds = 0.01;
  Block() = delete;
  /** Hand code defines this. It keeps nothing between steps: what has to be kept is a class block. */
  static void step(const In& in, const Out& out, Ports_646b721c);
};

}  // namespace icd_blocks::exec::source
