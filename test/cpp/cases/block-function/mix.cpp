// Hand code of the function block exec/mix, with the name in full.
#include "icd_blocks/exec/mix.hpp"

void icd_blocks::exec::mix::Block::step(const In& in, const Out& out, Ports_12d4019e) {
  out.nav_state = types::NavState{};
  out.nav_state.altitude = in.pitch + in.state.altitude;
  out.nav_state.flags = in.flags;
  out.nav_state.mode = in.types;
  out.nav_state.gain = static_cast<float>(in.std);
  out.nav_state.big = in.item == nullptr ? 0u : static_cast<std::uint64_t>(in.item->number);
  out.nav_state.state = in.state;
  if (in.reason == types::Reason::Lost) out.nav_state.mode = types::Mode::Standby;
  out.vector = types::Vector{{in.state.flags[0] * 1.0f, 0.5f, 0.25f}};
}
