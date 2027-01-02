#include "trim_law.hpp"

#include <algorithm>

namespace puffin {

namespace {
constexpr float kGain = 0.5F;  // deg of trim for each degree of pitch change.
constexpr float kFullGainKt = 150.0F;  // Above this the same trim does more, so the gain falls.
constexpr float kMostTrim = 15.0F;  // deg, the range of the signal Pitch Trim Command.
}  // namespace

void TrimLaw::init() { trim_ = 0.0F; }

void TrimLaw::step(const In& in, const Out& out, Ports_5bdc748b) {
  // From the generated header, which has it from the rate in the diagram.
  constexpr auto kStep = static_cast<float>(kStepSeconds);  // s
  if (in.on_ground) {
    trim_ = 0.0F;
  } else {
    const float gain = in.airspeed > kFullGainKt ? kGain * kFullGainKt / in.airspeed : kGain;
    trim_ = std::clamp(trim_ - gain * in.pitch_rate * kStep, -kMostTrim, kMostTrim);
  }
  out.trim_command = trim_;
}

}  // namespace puffin
