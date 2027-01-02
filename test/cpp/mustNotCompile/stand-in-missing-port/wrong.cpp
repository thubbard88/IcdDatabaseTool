// STAND-IN: leaves out the output port. It must not compile.
#include "block.hpp"

void standIn::step(const Input& in) {
  static_cast<void>(in);
}
