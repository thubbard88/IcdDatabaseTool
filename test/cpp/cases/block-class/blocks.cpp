#include "blocks.hpp"

#include "icd_blocks/exec/user.hpp"

void Filter::init() {
  held_ = 0.0;
  steps_ = 0;
}

void Filter::step(const In& in, const Out& out, Ports_ac5e4868) {
  held_ += (in.altitude - held_) / 2.0;
  ++steps_;
  out.smooth = held_ + in.queue.number;
}

bool Filter::read_clock(const std::uint32_t& scale, std::uint64_t& ticks) {
  ticks = steps_ * scale;
  return steps_ > 0;
}

void Logger::init() { count_ = 0; }

void Logger::step(const In& in, const Out& out, Ports_0b397996) {
  std::uint64_t ticks = 0;
  if (in.read_clock.read_clock(1, ticks)) ++count_;
  out.count = count_;
}

void Beeper::beep(const std::int32_t& count) { total += count; }

namespace icd_blocks::exec::user {

void Block::step(const In& in, const Out& out, Ports_c646ca27) {
  std::uint64_t ticks = 0;
  if (in.read_clock.read_clock(100, ticks)) in.beep.beep(3);
  out.time = ticks;
}

}  // namespace icd_blocks::exec::user
