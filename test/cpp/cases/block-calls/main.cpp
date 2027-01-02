// Ten steps of the program, then init() and three steps more, which have to be the first three again.
#include <cstdint>
#include <iostream>

#include "hand.hpp"

int main() {
  Filter filter;
  icd_blocks::exec::Block program{{filter, filter}};
  icd_blocks::exec::Block::Outputs out;
  auto run = [&](std::int32_t steps) {
    for (step_now = 1; step_now <= steps; ++step_now) {
      program.step({20 * step_now}, out);
      std::cout << step_now << " out " << out.alarm << ' ' << out.active << '\n';
    }
  };
  run(10);
  program.init();
  std::cout << "init\n";
  run(3);
}
