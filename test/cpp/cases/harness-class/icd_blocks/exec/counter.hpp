// Block exec/counter. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"
#include "icd_blocks/exec/calls.hpp"

namespace icd_blocks::exec::counter {

// Low-level requirement LLR-7: Add the step while enabled
class Block {
 protected:
  struct Ports_afe47e74 {};
  struct In {
    const bool& enable;
    ::icd_blocks::exec::calls::Call_read_step& read_step;
  };
  struct Out {
    std::int32_t& total;
    std::uint32_t& steps;
  };
  Block() = default;
  ~Block() = default;
  Block(const Block&) = default;
  Block& operator=(const Block&) = default;

 public:
  /** Seconds from one step of this block to the next. In the diagram it runs at 8 Hz. */
  static constexpr double kStepSeconds = 0.125;
  /** Hand code defines these two, with "final" on its class and "override" on each. */
  virtual void init() = 0;
  virtual void step(const In& in, const Out& out, Ports_afe47e74) = 0;
};

}  // namespace icd_blocks::exec::counter
