// A free function that uses `In`. It must not compile.
#include "icd_blocks/exec/nav_filter.hpp"

namespace icd_blocks::exec::nav_filter {

struct Mine { double pitch; };

double peek(const In& in) { return in.pitch; }

}  // namespace icd_blocks::exec::nav_filter
