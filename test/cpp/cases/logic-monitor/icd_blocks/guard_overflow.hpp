// Block guard_overflow. Generated from baseline B1, revision r1, checksum abc. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::guard_overflow {

class Block final {
  struct In {
    const std::int8_t& a;
    const std::int8_t& b;
  };
  struct Out {
    bool& without;
    bool& guarded;
  };

 public:
  void init();
  void step(const In& in, const Out& out);
};

}  // namespace icd_blocks::guard_overflow
