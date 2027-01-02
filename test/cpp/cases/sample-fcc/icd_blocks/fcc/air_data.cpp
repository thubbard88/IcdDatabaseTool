// The calling code of block fcc/air_data. Generated from working copy on baseline 1.0. Do not edit.
#include "icd_blocks/fcc/air_data.hpp"

namespace icd_blocks::fcc::air_data {

Block::Block(const Parts& parts) : parts_(parts) {}

void Block::init() {
  signals_.altitude = float{};
  signals_.differs = bool{};
  signals_.disagree = bool{};
  children_.altitude_monitor.init();
  parts_.altitude_select.init();
}

void Block::step(const In& in, const Out& out) {
  // 1.1 altitude_monitor
  children_.altitude_monitor.step({in.alt_left, in.alt_right, in.on_ground}, {signals_.differs, signals_.disagree});
  // 1.2 altitude_select
  parts_.altitude_select.step({in.alt_left, in.alt_right, signals_.differs, signals_.disagree}, {signals_.altitude}, {});
  out.altitude = signals_.altitude;
}

}  // namespace icd_blocks::fcc::air_data
