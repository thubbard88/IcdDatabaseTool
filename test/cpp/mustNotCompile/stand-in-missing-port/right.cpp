// STAND-IN: the corrected twin of wrong.cpp. It must compile.
#include "block.hpp"

void standIn::step(const Input& in, Output& out) {
  out.active = in.enabled;
  out.command = in.enabled ? 2 * in.speed : 0;
}
