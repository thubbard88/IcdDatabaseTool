// The hand code of the code blocks, and small stand-ins for the chart and the logic block, which have no generator yet.
// Every block writes down that it ran, and what it read.
#pragma once

#include <cstdint>

#include "icd_blocks/exec.hpp"

/** The step of the root that runs now, for the lines that the blocks write. */
extern std::int32_t step_now;

class Filter final : public icd_blocks::exec::filter::Block, public icd_blocks::exec::filter::calls::Call_read_clock {
 public:
  void init() override;
  void step(const In& in, const Out& out, Ports_8d10b5b8) override;
  std::int32_t read_clock(const std::int32_t& offset) override;

 private:
  std::int32_t held_ = 0;
  std::int32_t steps_ = 0;
};
