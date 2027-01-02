#include "altitude_select.hpp"

#include <algorithm>

namespace puffin {

void AltitudeSelect::init() { altitude_ = 0.0F; }

void AltitudeSelect::step(const In& in, const Out& out, Ports_e1c05640) {
  if (in.disagree) {
    // Nobody knows which unit is wrong. The higher altitude gives the lower torque limit.
    altitude_ = std::max(in.alt_left, in.alt_right);
  } else if (!in.differs) {
    altitude_ = 0.5F * (in.alt_left + in.alt_right);
  }
  // Otherwise they differ for less than 2 s, and the last altitude stays.
  out.altitude = altitude_;
}

}  // namespace puffin
