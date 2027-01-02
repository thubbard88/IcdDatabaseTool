#include "hand.hpp"

#include <iostream>

#include "icd_blocks/exec/guidance/law.hpp"
#include "icd_blocks/exec/monitor.hpp"

std::int32_t step_now = 0;

void Filter::init() {
  held_ = 0;
  steps_ = 0;
}

void Filter::step(const In& in, const Out& out, Ports_8d10b5b8) {
  std::cout << step_now << " filter reads " << in.altitude << '\n';
  held_ = (held_ + in.altitude) / 2;
  ++steps_;
  out.smooth = held_;
}

std::int32_t Filter::read_clock(const std::int32_t& offset) {
  std::cout << step_now << " filter.read_clock " << offset << '\n';
  return steps_ + offset;
}

namespace icd_blocks::exec {

void guidance::law::Block::step(const In& in, const Out& out, Ports_322035e2) {
  std::cout << step_now << " law reads " << in.value << ' ' << in.previous << '\n';
  out.wanted = in.value + in.previous + in.read_clock.read_clock(100);
}

void guidance::limit::Block::init() {}

void guidance::limit::Block::step(const In& in, const Out& out) {
  std::cout << step_now << " limit reads " << in.wanted << '\n';
  out.limited = in.wanted > 150 ? 150 : in.wanted;
}

void modes::Block::init() {}

void modes::Block::step(const In& in, const Out& out) {
  std::cout << step_now << " modes reads " << in.command << '\n';
  out.state = in.command > 120 ? 2 : 1;
}

void monitor::Block::step(const In& in, const Out& out, Ports_02b63ad9) {
  std::cout << step_now << " monitor reads " << in.raw << ' ' << in.state << '\n';
  out.alarm = in.raw > 100 && in.state == 2;
}

}  // namespace icd_blocks::exec
