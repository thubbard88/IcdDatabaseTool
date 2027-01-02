// The call ports of block exec/filter. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::exec::filter::calls {

class Call_read_clock {
 public:
  virtual std::int32_t read_clock(const std::int32_t& offset) = 0;

 protected:
  ~Call_read_clock() = default;
};

}  // namespace icd_blocks::exec::filter::calls
