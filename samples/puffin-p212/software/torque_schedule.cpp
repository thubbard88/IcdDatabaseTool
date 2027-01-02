// Made-up sample code of the Puffin P-212. The code of block fcc/torque_schedule, a function block.
#include <algorithm>

#include "icd_blocks/fcc/torque_schedule.hpp"

void icd_blocks::fcc::torque_schedule::Block::step(const In& in, const Out& out, Ports_a0451f26) {
  const float standard = 15.0F - 0.0019812F * in.altitude;  // degC, standard atmosphere below 36 000 ft
  const float high = std::max(in.altitude - 10000.0F, 0.0F);
  const float hot = std::max(in.air_temp - (standard + 15.0F), 0.0F);
  out.limit = std::clamp(100.0F - 2.0F * high / 1000.0F - 0.5F * hot, 0.0F, 120.0F);
}
