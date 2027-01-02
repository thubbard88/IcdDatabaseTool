// The headers of the blocks that nobody writes code for, and of a root parent. Each is also compiled by itself. Their code
// comes with #434, #446 and #449, so nothing of it is called here.
#include <iostream>

#include "icd_blocks/exec.hpp"
#include "icd_blocks/exec/inner.hpp"
#include "icd_blocks/exec/modes.hpp"
#include "icd_blocks/exec/monitor.hpp"
#include "icd_blocks/exec/nav_filter.hpp"
#include "icd_blocks/exec/nav_filter/calls.hpp"

int main() {
  const icd_blocks::exec::Block::Inputs in{};
  const icd_blocks::exec::Block::Outputs out{};
  std::cout << in.pitch << ' ' << out.alarm << '\n';
}
