// Block exec. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include "icd_blocks/types.hpp"

namespace icd_blocks::exec {

class Block final {
 public:
  struct Inputs {
    double altitude{};  // ft
  };
  struct Outputs {
  };
  void init();
  void step(const Inputs& in, Outputs& out);
};

}  // namespace icd_blocks::exec
