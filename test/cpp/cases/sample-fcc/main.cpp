// The program of the sample aircraft (samples/puffin-p212): the generated code with the hand code of its three code blocks.
// Each line shows what leaves the program after a time in one situation. The block runs at 50 Hz, so 50 steps are 1 s.
#include <cstdio>

#include "altitude_select.hpp"
#include "icd_blocks/fcc.hpp"
#include "trim_law.hpp"

namespace {

using Fcc = icd_blocks::fcc::Block;

void run(Fcc& fcc, const Fcc::Inputs& in, Fcc::Outputs& out, int steps, const char* what) {
  for (int i = 0; i < steps; ++i) fcc.step(in, out);
  std::printf("%-44s arm=%d trim=%6.2f deg limit=%6.2f %%\n", what, out.feather_arm ? 1 : 0, static_cast<double>(out.pitch_trim), static_cast<double>(out.torque_limit));
}

}  // namespace

int main() {
  puffin::AltitudeSelect altitude_select;
  puffin::TrimLaw trim_law;
  Fcc fcc({{altitude_select}, trim_law});
  fcc.init();

  Fcc::Inputs in;
  Fcc::Outputs out;
  in.on_ground = true;
  in.air_temp = 15.0F;
  run(fcc, in, out, 10, "on the ground, engines idle");

  in.torque_left = 90.0F;
  in.torque_right = 90.0F;
  run(fcc, in, out, 50, "takeoff power for 1 s");
  run(fcc, in, out, 2, "takeoff power for a little more than 1 s");

  // Airborne at 12 000 ft and 200 kt. The left engine fails.
  in.on_ground = false;
  in.torque_left = 5.0F;
  in.alt_left = 12000.0F;
  in.alt_right = 12000.0F;
  in.air_temp = -9.0F;
  in.airspeed = 200.0F;
  run(fcc, in, out, 25, "one engine fails after liftoff");

  in.pitch_rate = 2.0F;
  run(fcc, in, out, 25, "pitch rate 2 deg/s for 0.5 s more");
  in.pitch_rate = 0.0F;

  // The left engine runs again, and both levers are back: climb power.
  in.torque_left = 65.0F;
  in.torque_right = 65.0F;
  run(fcc, in, out, 5, "both engines at climb power, 65 %");

  // The right unit is wrong. For 2 s the altitude is held, then the higher one is taken, as the fault stays.
  in.alt_right = 12500.0F;
  run(fcc, in, out, 50, "right altitude 500 ft high for 1 s");
  run(fcc, in, out, 100, "right altitude 500 ft high for 3 s");
  in.alt_left = 20000.0F;
  in.alt_right = 20000.0F;
  run(fcc, in, out, 50, "both agree again at 20 000 ft");

  // Landing clears the fault.
  in.on_ground = true;
  in.alt_left = 100.0F;
  in.alt_right = 100.0F;
  in.air_temp = 15.0F;
  run(fcc, in, out, 20, "landed");

  in.on_ground = false;
  in.alt_left = 20000.0F;
  in.alt_right = 20000.0F;
  in.air_temp = -24.0F;
  run(fcc, in, out, 20, "in flight again at 20 000 ft");

  fcc.init();
  run(fcc, in, out, 1, "after init(), the start again");
  return 0;
}
