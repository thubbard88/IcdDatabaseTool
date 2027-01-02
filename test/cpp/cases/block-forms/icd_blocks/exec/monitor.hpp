// Block exec/monitor. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include "icd_blocks/types.hpp"

namespace icd_blocks::exec::monitor {

class Block final {
  struct In {
    const double& value;  // ft
  };
  struct Out {
    bool& alarm;
  };

 public:
  void init();
  void step(const In& in, const Out& out);
};

}  // namespace icd_blocks::exec::monitor
