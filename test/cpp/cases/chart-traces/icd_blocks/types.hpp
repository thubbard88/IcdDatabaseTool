// The types of the blocks. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>

namespace icd_blocks::types {

enum class Mode : std::uint8_t {
  Standby = 1,
  Active = 2,
  Failed = 200,
};

}  // namespace icd_blocks::types
