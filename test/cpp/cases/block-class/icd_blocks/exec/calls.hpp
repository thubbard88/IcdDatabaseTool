// The call ports of block exec. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::exec::calls {

class Call_beep {
 public:
  virtual void beep(const std::int32_t& count) = 0;

 protected:
  ~Call_beep() = default;
};

}  // namespace icd_blocks::exec::calls
