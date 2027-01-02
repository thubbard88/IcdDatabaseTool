#include "altitude_select.hpp"

namespace puffin {

void AltitudeSelect::init() { held_ = 0.0F; }

void AltitudeSelect::step(const In& in, const Out& out, Ports_e1c05640) {
  // `differs` is true at once, so a bad value does not move the mean during the 2 s before `disagree`.
  if (!in.differs && !in.disagree) held_ = 0.5F * (in.alt_left + in.alt_right);
  out.altitude = held_;
}

}  // namespace puffin
