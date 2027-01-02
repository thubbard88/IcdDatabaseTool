// The calling code of block fcc. Generated from working copy on baseline 1.0. Do not edit.
#include "icd_blocks/fcc.hpp"
#include "icd_blocks/fcc/torque_schedule.hpp"

namespace icd_blocks::fcc {

Block::Block(const Parts& parts) : parts_(parts), children_{::icd_blocks::fcc::air_data::Block{parts.air_data}, ::icd_blocks::fcc::takeoff_phase::Block{}} {}

void Block::init() {
  signals_.altitude = float{};
  signals_.feather_arm = bool{};
  signals_.limit = float{};
  signals_.trim_command = float{};
  counters_.air_data = 0;
  counters_.torque_schedule = 0;
  children_.air_data.init();
  children_.takeoff_phase.init();
  parts_.trim_law.init();
}

void Block::step(const Inputs& in, Outputs& out) {
  // in and out hold ports of the ICD. The code that fills them from the decoded bus messages is not generated.
  // 1 air_data: every 5 steps, first at step 1
  if (counters_.air_data == 0) {
    children_.air_data.step({in.alt_left, in.alt_right, in.on_ground}, {signals_.altitude});
    counters_.air_data = 5;
  }
  --counters_.air_data;
  // 2 takeoff_phase
  children_.takeoff_phase.step({in.torque_left, in.torque_right, in.on_ground}, {signals_.feather_arm});
  // 3 trim_law
  parts_.trim_law.step({in.airspeed, in.pitch_rate, in.on_ground}, {signals_.trim_command}, {});
  // 4 torque_schedule: every 5 steps, first at step 1
  if (counters_.torque_schedule == 0) {
    ::icd_blocks::fcc::torque_schedule::Block::step({signals_.altitude, in.air_temp}, {signals_.limit}, {});
    counters_.torque_schedule = 5;
  }
  --counters_.torque_schedule;
  out.pitch_trim = signals_.trim_command;
  out.torque_limit = signals_.limit;
  out.feather_arm = signals_.feather_arm;
}

bool Block::stateFault() const {
  return children_.takeoff_phase.stateFault();
}

}  // namespace icd_blocks::fcc
