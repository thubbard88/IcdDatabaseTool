// The hand code of the block, and the stand-in for its call, as a team writes them.
#pragma once

#include <cstdint>

#include "icd_blocks/exec/counter.hpp"

namespace demo {

class Counter final : public icd_blocks::exec::counter::Block {
 public:
  void init() override {
    total_ = 0;
    steps_ = 0;
  }
  void step(const In& in, const Out& out, Ports_afe47e74) override {
    const std::int32_t by = in.read_step.read_step();
    if (in.enable) total_ += by;
    out.total = total_;
    out.steps = ++steps_;
  }

 private:
  std::int32_t total_ = 0;
  std::uint32_t steps_ = 0;
};

/** How often the block asked for its step since the last check. */
inline int asked = 0;

class Five final : public icd_blocks::exec::calls::Call_read_step {
 public:
  std::int32_t read_step() override {
    ++asked;
    return 5;
  }
};

}  // namespace demo
