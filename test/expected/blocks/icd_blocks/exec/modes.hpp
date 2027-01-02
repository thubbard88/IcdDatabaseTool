// Block exec/modes. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include "icd_blocks/types.hpp"

namespace icd_blocks::exec::modes {

class Block final {
  struct In {
    const bool& alarm;
  };
  struct Out {
    types::Mode& mode;
  };

 public:
  void init();
  void step(const In& in, const Out& out);
};

}  // namespace icd_blocks::exec::modes
