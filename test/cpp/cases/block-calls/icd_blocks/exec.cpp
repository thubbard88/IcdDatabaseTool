// The calling code of block exec. Generated from working copy on baseline B1. Do not edit.
#include "icd_blocks/exec.hpp"
#include "icd_blocks/exec/monitor.hpp"

namespace icd_blocks::exec {

Block::Block(const Parts& parts) : parts_(parts) {}

void Block::init() {
  signals_.alarm = bool{};
  signals_.high = bool{true};
  signals_.limited = std::int32_t{7};
  signals_.smooth = std::int32_t{};
  counters_.guidance = 1;
  counters_.monitor = 2;
  parts_.filter.init();
  children_.guidance.init();
  children_.modes.init();
}

void Block::step(const Inputs& in, Outputs& out) {
  // 1 filter
  parts_.filter.step({in.altitude}, {signals_.smooth}, {});
  // 2 guidance: every 2 steps, first at step 2
  if (counters_.guidance == 0) {
    children_.guidance.step({signals_.smooth, parts_.filter_read_clock}, {signals_.limited});
    counters_.guidance = 2;
  }
  --counters_.guidance;
  // 3 modes
  children_.modes.step({signals_.limited}, {signals_.high});
  // 4 monitor: every 4 steps, first at step 3
  if (counters_.monitor == 0) {
    ::icd_blocks::exec::monitor::Block::step({in.altitude, signals_.high}, {signals_.alarm}, {});
    counters_.monitor = 4;
  }
  --counters_.monitor;
  out.alarm = signals_.alarm;
  out.active = signals_.high;
}

bool Block::stateFault() const {
  return children_.guidance.stateFault();
}

}  // namespace icd_blocks::exec
