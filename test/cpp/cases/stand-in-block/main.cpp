// STAND-IN test body: gives the block values and prints what comes out.
#include <iostream>

#include "block.hpp"

int main() {
  const standIn::Input inputs[] = {{1, true}, {5, false}, {-3, true}};
  for (const auto& in : inputs) {
    standIn::Output out{};
    standIn::step(in, out);
    std::cout << out.command << ' ' << out.active << '\n';
  }
}
