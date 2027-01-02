// STAND-IN body, written by hand, that matches block.hpp.
// The name is written with the namespace (standIn::step). The compiler then refuses
// parameters that differ from the header, and does not make a second function.
#include "block.hpp"

void standIn::step(const Input& in, Output& out) {
  out.active = in.enabled;
  out.command = in.enabled ? 2 * in.speed : 0;
}
