// Block exec. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <array>
#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::exec {

class Block final {
 public:
  struct Inputs {
    double pitch{};  // deg
    std::array<std::uint8_t, 4> flags = types::icd_detail::filled<std::uint8_t, 4>(9);
    types::Reason reason = types::Reason::None;
    std::int32_t value = -2147483648;
    types::State state = types::icd_detail::initial_State();
    types::Vector vector = types::icd_detail::initial_Vector();
    types::Raw raw{};
    types::Kind kind{};
  };
  struct Outputs {
    types::Mode mode = types::Mode::Standby;
    std::int64_t least = -9223372036854775807 - 1;
    float largest = 3.40282347e+38f;
  };
  void init();
  void step(const Inputs& in, Outputs& out);
};

}  // namespace icd_blocks::exec
