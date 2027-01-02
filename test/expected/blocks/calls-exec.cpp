// The calling code of block exec. Generated from a test. Do not edit.
#include "icd_blocks/exec.hpp"

namespace icd_blocks::exec {

Block::Block(const Parts& parts) : parts_(parts) {}

void Block::init() {
  signals_.alarm = bool{};
  signals_.baro_alt = double{0.0};
  signals_.mode = types::Mode::Standby;
  signals_.nav_state = types::NavState{};
  last_.baro_alt = double{0.0};
  counters_.monitor = 1;
  parts_.nav_filter.init();
  children_.monitor.init();
  children_.modes.init();
}

void Block::step(const Inputs& in, Outputs& out) {
  // in and out hold ports of the ICD. The code that fills them from the decoded bus messages is not generated.
  // 1 nav_filter
  parts_.nav_filter.step({in.pitch, types::icd_detail::initial_Queue()}, {signals_.baro_alt, signals_.nav_state}, {});
  // 2 monitor: every 4 steps, first at step 2
  if (counters_.monitor == 0) {
    children_.monitor.step({last_.baro_alt}, {signals_.alarm});
    counters_.monitor = 4;
  }
  --counters_.monitor;
  // 3 modes
  children_.modes.step({signals_.alarm}, {signals_.mode});
  out.alarm = signals_.alarm;
  last_.baro_alt = signals_.baro_alt;
}

bool Block::stateFault() const {
  return children_.modes.stateFault();
}

}  // namespace icd_blocks::exec
