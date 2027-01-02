// Calls the function blocks as the calling code does, with braces in the order of the ports.
#include <iostream>

#include "icd_blocks/exec.hpp"
#include "icd_blocks/exec/gaps.hpp"
#include "icd_blocks/exec/mix.hpp"

namespace types = icd_blocks::types;

int main() {
  const icd_blocks::exec::Block::Inputs in{};
  const icd_blocks::exec::Block::Outputs outputs{};
  std::cout << in.pitch << ' ' << static_cast<int>(in.flags[3]) << ' ' << static_cast<int>(in.reason) << ' ' << in.value << ' ' << in.state.altitude << ' ' << in.vector.at[2] << '\n';
  std::cout << static_cast<int>(outputs.mode) << ' ' << outputs.least << '\n';

  const types::NavState first{};
  std::cout << first.altitude << ' ' << static_cast<int>(first.flags[0]) << ' ' << static_cast<int>(first.mode) << ' ' << static_cast<long long>(first.wide) << ' ' << first.gain << ' ' << first.big << ' '
            << first.state.only_here << ' ' << first.many[1].at[1] << '\n';

  const double pitch = 1.5;
  const nav::Item item{42};
  const types::ItemRef ref = &item;
  const std::int32_t number = 7;
  const types::Mode mode = types::Mode::Active;
  types::NavState state;
  types::Vector vector{};
  icd_blocks::exec::mix::Block::step({pitch, in.flags, in.reason, in.state, ref, number, mode}, {state, vector}, {});
  std::cout << state.altitude << ' ' << static_cast<int>(state.flags[1]) << ' ' << static_cast<int>(state.mode) << ' ' << state.gain << ' ' << state.big << ' ' << vector.at[1] << '\n';

  std::int32_t value = 5, one = 0, two = -1;
  icd_blocks::exec::gaps::Block::step({value}, {one, two}, {});
  std::cout << value << ' ' << one << ' ' << two << '\n';
}
