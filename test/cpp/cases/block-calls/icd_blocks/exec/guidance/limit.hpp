// Block exec/guidance/limit. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::exec::guidance::limit {

class Block final {
  struct In {
    const std::int32_t& wanted;
  };
  struct Out {
    std::int32_t& limited;
  };

 public:
  void init();
  void step(const In& in, const Out& out);
};

}  // namespace icd_blocks::exec::guidance::limit
