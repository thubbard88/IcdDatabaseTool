// The call ports of block exec/echo. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include "icd_blocks/types.hpp"

namespace icd_blocks::exec::echo::calls {

class Call_ping {
 public:
  virtual void ping(const types::Mode& mode) = 0;

 protected:
  ~Call_ping() = default;
};

}  // namespace icd_blocks::exec::echo::calls
