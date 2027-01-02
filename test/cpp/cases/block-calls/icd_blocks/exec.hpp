// Block exec. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"
#include "icd_blocks/exec/filter.hpp"
#include "icd_blocks/exec/filter/calls.hpp"
#include "icd_blocks/exec/guidance.hpp"
#include "icd_blocks/exec/modes.hpp"

namespace icd_blocks::exec {

class Block final {
 public:
  struct Inputs {
    std::int32_t altitude{};
  };
  struct Outputs {
    bool alarm{};
    std::int32_t mode{};
  };
  struct Parts {
    ::icd_blocks::exec::filter::Block& filter;
    ::icd_blocks::exec::filter::calls::Call_read_clock& filter_read_clock;
  };
  explicit Block(const Parts& parts);
  void init();
  void step(const Inputs& in, Outputs& out);

 private:
  struct Signals {
    bool alarm{};
    std::int32_t limited = 7;
    std::int32_t smooth{};
    std::int32_t state = 1;
  };
  struct Children {
    ::icd_blocks::exec::guidance::Block guidance;
    ::icd_blocks::exec::modes::Block modes;
  };
  struct Counters {
    std::uint32_t guidance = 1;
    std::uint32_t monitor = 2;
  };
  Parts parts_;
  Signals signals_{};
  Children children_{};
  Counters counters_{};
};

}  // namespace icd_blocks::exec
