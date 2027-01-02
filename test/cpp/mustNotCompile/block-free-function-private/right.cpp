// The corrected twin of wrong.cpp. It must compile.
#include "icd_blocks/exec/nav_filter.hpp"

namespace icd_blocks::exec::nav_filter {

struct Mine { double pitch; };

double peek(const Mine& in) { return in.pitch; }

}  // namespace icd_blocks::exec::nav_filter
