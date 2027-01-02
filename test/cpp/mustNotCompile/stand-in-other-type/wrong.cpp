// STAND-IN: uses another type for the output. It must not compile.
#include "block.hpp"

void standIn::step(const Input& in, int& out) {
  out = in.enabled ? 2 * in.speed : 0;
}
