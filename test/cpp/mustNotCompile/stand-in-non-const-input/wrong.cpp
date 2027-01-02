// STAND-IN: takes the input by non-const reference. It must not compile.
#include "block.hpp"

void standIn::step(Input& in, Output& out) {
  out.active = in.enabled;
  out.command = in.enabled ? 2 * in.speed : 0;
}
