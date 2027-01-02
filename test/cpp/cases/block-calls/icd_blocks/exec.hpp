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
    bool active = true;
  };
  struct Parts {
    ::icd_blocks::exec::filter::Block& filter;
    ::icd_blocks::exec::filter::calls::Call_read_clock& filter_read_clock;
  };
  explicit Block(const Parts& parts);
  /** True once the memory of a chart in here, on any level, held no state of it, until init() is called. Ask it after each step. */
  bool stateFault() const;
  void init();
  void step(const Inputs& in, Outputs& out);

 private:
  struct Signals {
    bool alarm{};
    bool high = true;
    std::int32_t limited = 7;
    std::int32_t smooth{};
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
