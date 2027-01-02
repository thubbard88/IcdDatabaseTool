// The corrected twin of wrong.cpp. It must compile.
#include "icd_blocks/exec/nav_filter.hpp"

void call(const double& pitch, const std::array<std::uint8_t, 4>& flags, double& alt) {
  icd_blocks::exec::nav_filter::Block::step({pitch, flags}, {alt}, {});
}
