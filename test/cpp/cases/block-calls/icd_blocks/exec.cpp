// The calling code of block exec. Generated from working copy on baseline B1. Do not edit.
#include "icd_blocks/exec.hpp"
#include "icd_blocks/exec/monitor.hpp"

namespace icd_blocks::exec {

Block::Block(const Parts& parts) : parts_(parts) {}

void Block::init() {
  signals_.alarm = bool{};
  signals_.limited = std::int32_t{7};
  signals_.smooth = std::int32_t{};
  signals_.state = std::int32_t{1};
  counters_.guidance = 1;
  counters_.monitor = 2;
  parts_.filter.init();
  children_.guidance.init();
  children_.modes.init();
}

void Block::step(const Inputs& in, Outputs& out) {
  parts_.filter.step({in.altitude}, {signals_.smooth}, {});
  if (counters_.guidance == 0) {
    children_.guidance.step({signals_.smooth, parts_.filter_read_clock}, {signals_.limited});
    counters_.guidance = 2;
  }
  --counters_.guidance;
  children_.modes.step({signals_.limited}, {signals_.state});
  if (counters_.monitor == 0) {
    ::icd_blocks::exec::monitor::Block::step({in.altitude, signals_.state}, {signals_.alarm}, {});
    counters_.monitor = 4;
  }
  --counters_.monitor;
  out.alarm = signals_.alarm;
  out.mode = signals_.state;
}

}  // namespace icd_blocks::exec
