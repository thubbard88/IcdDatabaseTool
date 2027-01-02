// The call ports of block exec/stage/keeper. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"

namespace icd_blocks::exec::stage::keeper::calls {

class Call_read {
 public:
  virtual bool read(const std::int32_t& scale, std::uint64_t& ticks) = 0;

 protected:
  ~Call_read() = default;
};

class Call_poke {
 public:
  virtual std::int32_t poke(const std::int32_t& value) = 0;

 protected:
  ~Call_poke() = default;
};

}  // namespace icd_blocks::exec::stage::keeper::calls
