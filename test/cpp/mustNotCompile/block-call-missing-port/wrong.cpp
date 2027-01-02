// A caller leaves out a port. It must not compile.
#include "icd_blocks/exec/nav_filter.hpp"

void call(const double& pitch, const std::array<std::uint8_t, 4>& flags, double& alt) {
  static_cast<void>(flags);
  icd_blocks::exec::nav_filter::Block::step({pitch}, {alt}, {});
}
