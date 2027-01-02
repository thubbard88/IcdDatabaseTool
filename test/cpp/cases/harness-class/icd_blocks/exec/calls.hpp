// The call ports of block exec. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::exec::calls {

class Call_read_step {
 public:
  virtual std::int32_t read_step() = 0;

 protected:
  ~Call_read_step() = default;
};

}  // namespace icd_blocks::exec::calls
