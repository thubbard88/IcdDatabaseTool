// Block exec/gaps. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::exec::gaps {

// Is there a gap? ?/
// Ends with a backslash?/
// And with ? ?/
class Block {
  struct Ports_86712f44 {};
  struct In {
    const std::int32_t& value;
  };
  struct Out {
    std::int32_t& one;
    std::int32_t& two;
  };

 public:
  Block() = delete;
  /** Hand code defines this. */
  static void step(const In& in, const Out& out, Ports_86712f44);
};

}  // namespace icd_blocks::exec::gaps
