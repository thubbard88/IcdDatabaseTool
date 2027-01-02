// Hand code of the blocks: two class blocks and a call out of the program. Written by hand.
#pragma once

#include <cstdint>

#include "icd_blocks/exec/calls.hpp"
#include "icd_blocks/exec/filter.hpp"
#include "icd_blocks/exec/filter/calls.hpp"
#include "icd_blocks/exec/logger.hpp"

/** Provides a call, so it derives from the class of that call too. */
class Filter final : public icd_blocks::exec::filter::Block, public icd_blocks::exec::filter::calls::Call_read_clock {
 public:
  void init() override;
  void step(const In& in, const Out& out, Ports_e61592cf) override;
  bool read_clock(const std::uint32_t& scale, std::uint64_t& ticks) override;

 private:
  double held_ = 0.0;
  std::uint64_t steps_ = 0;
};

class Logger final : public icd_blocks::exec::logger::Block {
 public:
  void init() override;
  void step(const In& in, const Out& out, Ports_0b397996) override;

 private:
  std::uint32_t count_ = 0;
};

class Beeper final : public icd_blocks::exec::calls::Call_beep {
 public:
  void beep(const std::int32_t& count) override;
  std::int32_t total = 0;
};
