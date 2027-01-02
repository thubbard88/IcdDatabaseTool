// Three steps with a call from outside between them, then init() and one step, which has to be the first again.
#include <cstdint>
#include <iostream>

#include "hand.hpp"

int main() {
  Keeper keeper;
  Relay relay;
  Echo echo;
  Horn horn;
  icd_blocks::exec::Block program{{horn, relay, {keeper, keeper, keeper}, echo, echo}};
  icd_blocks::exec::Block::Outputs out;
  auto run = [&](std::int32_t steps) {
    for (std::int32_t step = 1; step <= steps; ++step) {
      std::cout << "step " << step << '\n';
      program.step({step}, out);
      std::cout << "total " << out.total << '\n';
      std::cout << "poke " << program.poke(step) << '\n';
    }
  };
  program.init();
  run(3);
  program.init();
  run(1);
}
